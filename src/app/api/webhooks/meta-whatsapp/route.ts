import crypto from "node:crypto";
import { NextRequest, NextResponse, after } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { respondToPatientMessage } from "@/lib/bot/respond";
import { interceptStaffInbound } from "@/lib/bot/staffLine";
import { raiseComplaintIfAny } from "@/lib/alerts/complaint";
import { raiseNewMessageAlert } from "@/lib/alerts/newMessage";
import { conversationKey, markConversationOptedOut } from "@/lib/bot/conversation";
import { metaInboundSender } from "@/lib/waUserId";
import { transcribeWhatsappAudio } from "@/lib/bot/transcribe";
import { describeWhatsappImage } from "@/lib/bot/describeImage";
import { loadMetaWhatsappConfig, sendMetaTypingIndicator } from "@/lib/metaWhatsapp";
import { attachTranscript, recordThreadMessage, updateThreadStatus } from "@/lib/bot/thread";
import { attachInboundMedia } from "@/lib/bot/media";
import { applyInboundOptOut } from "@/lib/optOutInbound";
import { confirmOptOut } from "@/lib/bot/optOutConfirm";
import { isOptOutReply } from "@/lib/patientMessaging";
import { clinicIdForPhoneNumberId } from "@/lib/metaWhatsapp";
import { reportServerError } from "@/lib/server/reportError";
import { parseMetaReferral, type AdReferral } from "@/lib/bot/adReferral";
import { gradeLeadByPhone } from "@/lib/leads/gradeLeadServer";
import { claimMediaTurn, joinsMediaBurst } from "@/lib/bot/burstGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/*
 * Room for the reply to finish AFTER the response has gone back to Meta.
 *
 * The webhook answers in milliseconds; the work scheduled with after() is what needs the budget,
 * and the model's slow tail is what it is spent on. Without this the platform default cuts the
 * background work off mid-turn and the patient gets nothing at all.
 */
export const maxDuration = 300;

/**
 * The official WhatsApp Cloud API inbound webhook.
 *
 * Distinct from `/api/webhooks/whatsapp-inbound`, which is Wapilot's. The two gateways will run
 * side by side through the migration — different clinics on different channels — so they get
 * different endpoints rather than one trying to guess which gateway called it.
 *
 * The reason this path exists at all: Meta's payload carries the sender's REAL phone number
 * (`value.messages[].from`), so every `@lid` contortion the Wapilot path needs — echo-learning,
 * self-identification, sending-to-a-lid-that-fails — is simply absent here. A patient is known
 * the instant they write.
 *
 * Order is the same safety property as the Wapilot side: opt-out is honoured before the assistant
 * is ever consulted, so "إيقاف" can never be answered with a menu.
 */

/**
 * The verify token Meta must present in its handshake.
 *
 * Environment variable when set; otherwise the same server-only Meta config document the leads
 * integration already keeps its secrets in. The fallback exists so activating this webhook does
 * not require anyone to touch the Vercel dashboard — the deploy pipeline is `git push`, and a
 * setup step that lives outside it is a setup step that gets missed.
 */
async function expectedVerifyToken(): Promise<string> {
  const fromEnv = process.env.META_WA_VERIFY_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const snap = await adminDb().doc("meta_integrations/config").get();
    const v = snap.exists ? snap.data()?.waVerifyToken : "";
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  }
}

/**
 * The app secret Meta signs every delivery with (X-Hub-Signature-256 over the raw body).
 *
 * Same doc as the verify token, same env-var escape hatch.
 *
 * Only `waAppSecret` counts — deliberately, and not because the leads webhook's `appSecret` is
 * probably the wrong one. It is probably the right one: both webhooks are meant to be the same
 * Meta app, and an app has one secret. But "probably" is the whole problem. That field is already
 * populated from the leads setup, so reading it here would switch verification on for a live
 * channel the moment this deploys, with nothing having tested that the two are in fact one app —
 * and the failure is silent and total: every inbound patient message answered 200 and dropped,
 * looking exactly like a quiet day. The same doc keeps `verifyToken` and `waVerifyToken` apart
 * for the same reason.
 *
 * So this stays open until someone runs scripts/set-wa-app-secret.mjs, which writes the field
 * this reads. Turning the check on is then one command and no deploy.
 */
async function configuredAppSecret(): Promise<string> {
  const fromEnv = process.env.META_WA_APP_SECRET?.trim();
  if (fromEnv) return fromEnv;
  try {
    const snap = await adminDb().doc("meta_integrations/config").get();
    const v = snap.exists ? snap.data()?.waAppSecret : "";
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Constant-time check of Meta's signature header — the twin of `verifyMetaSignature` in
 * functions/metaLeads.js. Without this check, anyone who learns the endpoint plus a
 * phone_number_id can forge inbound messages: trigger bot replies to arbitrary numbers, or
 * opt real patients out with a fake "إيقاف".
 */
function signatureMatches(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  const header = String(signatureHeader || "");
  if (!header.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const given = header.slice("sha256=".length);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given, "utf8"), Buffer.from(expected, "utf8"));
}

/** Meta verifies a webhook once with a GET carrying a challenge to echo back. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");

  const expected = await expectedVerifyToken();
  if (mode === "subscribe" && expected && token === expected) {
    return new Response(challenge || "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  // The deploy marker: which build is actually serving. Guessing at Vercel's rollout timing
  // has burned real debugging hours — a probe that "still fails" against a stale deploy reads
  // exactly like a broken fix. Poll this until it changes, then trust the next probe.
  return new Response("Forbidden", {
    status: 403,
    headers: { "x-build": process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "unknown" },
  });
}

/**
 * Has this exact WhatsApp message already been handled?
 *
 * Meta redelivers a webhook it did not get a prompt 200 for, and a redelivery carries the SAME
 * message id — so without this, one slow turn becomes two identical replies on the patient's
 * phone. The AI path can legitimately take ten seconds, which puts the whole webhook near Meta's
 * patience, so the guard is what makes waiting for a good answer safe.
 *
 * `create()` rather than `set()`: it fails if the document exists, which makes the check and the
 * claim one atomic operation. Two concurrent deliveries cannot both win.
 */
async function claimMessage(clinicId: string, messageId: string): Promise<boolean> {
  if (!messageId) return true; // nothing to dedupe on; better to answer than to drop
  try {
    await adminClinicCollection(clinicId, "whatsapp_seen")
      .doc(messageId.replace(/[/\\]/g, "_").slice(0, 200))
      .create({ at: FieldValue.serverTimestamp() });
    return true;
  } catch (e) {
    /*
     * Only ALREADY_EXISTS means somebody else has this message. Treating every error as a claim
     * meant one blip on the write path silently deleted a patient's message: no reply, no thread
     * line, and a 200 that stopped Meta ever retrying it. A duplicate answer is embarrassing; a
     * swallowed question is a lost patient, so anything else fails open.
     */
    const code = (e as { code?: number | string })?.code;
    const already = code === 6 || code === "already-exists" || /already exists/i.test(String((e as Error)?.message || ""));
    if (!already) console.warn("[meta-whatsapp] claim write failed, answering anyway:", e);
    return !already;
  }
}

interface InboundMessage {
  phoneNumberId: string;
  from: string;
  /**
   * The sender's number in international digits — EMPTY when WhatsApp hid it. A person who writes
   * by username arrives with no `from` at all, only Meta's user id; `from` above then holds that id,
   * which is still where the thread lives and where a reply goes (see lib/waUserId).
   */
  phone: string;
  userId?: string;
  username?: string;
  profileName?: string;
  text: string;
  fromMe: boolean;
  /** WhatsApp's own id for this message, used to refuse a redelivery. */
  messageId: string;
  /**
   * The message carried a photo, video, voice note or document instead of text.
   *
   * These used to be dropped on the floor: no text meant no reply AND no flag, so a photo of a
   * swollen face at 1am reached nobody and left no trace anyone would see. A caption is used as
   * the text when there is one; without a caption the assistant cannot read the message, which is
   * exactly why a person has to.
   */
  media?: "image" | "video" | "audio" | "document" | "sticker" | "location" | "contacts";
  /** The title of a tapped button or list row, when that is what the message was. */
  label?: string;
  /** Meta's id for the media object — the handle the bytes are fetched with, valid ~30 days. */
  mediaId?: string;
  mime?: string;
  /**
   * The ad or post this conversation started from. Meta attaches it to the FIRST message of a
   * Click-to-WhatsApp conversation only; every later message arrives bare, so it is stored on
   * the conversation the moment it is seen.
   */
  ad?: AdReferral;
  /**
   * Not a message at all: the person opened the chat (from an ad, typically) and has not typed
   * yet. Meta sends this only when the clinic switched on the welcome message in WhatsApp
   * Manager. It is the one chance to speak first — most ad clicks never type anything.
   */
  welcome?: boolean;
}

/** WhatsApp message types that carry no words the assistant can act on. */
const MEDIA_TYPES = ["image", "video", "audio", "document", "sticker", "location", "contacts"] as const;

/** Pull the messages out of Meta's nested change payload. Statuses and other changes yield none. */
function extractMessages(body: unknown): InboundMessage[] {
  const out: InboundMessage[] = [];
  const entries = (body as any)?.entry;
  if (!Array.isArray(entries)) return out;

  for (const entry of entries) {
    const changes = entry?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = change?.value;
      const phoneNumberId = String(value?.metadata?.phone_number_id || "").trim();
      const messages = value?.messages;
      if (!Array.isArray(messages)) continue; // status updates have no `messages`
      for (const m of messages) {
        // The phone when Meta shared it, else its user id for the sender. Demanding a phone here is
        // what kept every username-only sender out of the Chats page: no `from`, no message.
        const sender = metaInboundSender(m, value?.contacts);
        const from = sender.address;
        const who = {
          phone: sender.phone,
          userId: sender.userId || undefined,
          username: sender.username || undefined,
          profileName: sender.name || undefined,
        };
        // Interactive reply IDS before anything else: our buttons and list rows carry the same
        // digits a typed answer would be, so a tap and a keystroke are indistinguishable to the
        // conversation engine — the titles are only what the patient read.
        const type = String(m?.type || "");
        const ad = parseMetaReferral(m?.referral) || undefined;
        // The chat was opened and nothing typed yet. Carries the referral like a message does.
        if (type === "request_welcome" && from) {
          out.push({ phoneNumberId, from, ...who, text: "", fromMe: false, messageId: String(m?.id || ""), ad, welcome: true });
          continue;
        }
        const media = MEDIA_TYPES.includes(type as (typeof MEDIA_TYPES)[number])
          ? (type as InboundMessage["media"])
          : undefined;
        const text = String(
          m?.interactive?.button_reply?.id ??
            m?.interactive?.list_reply?.id ??
            m?.text?.body ??
            m?.button?.text ??
            m?.interactive?.list_reply?.title ??
            m?.interactive?.button_reply?.title ??
            // A captioned photo is a message with words in it, wherever WhatsApp puts them.
            m?.image?.caption ??
            m?.video?.caption ??
            m?.document?.caption ??
            ""
        ).trim();
        // Media with no caption still counts as a message: it needs an answer and a person, and
        // dropping it here is why photos of swollen faces reached nobody.
        const messageId = String(m?.id || "");
        // The media object sits under a key named after its type: m.image, m.audio, m.document…
        const mediaObj = media ? m?.[media] : undefined;
        const mediaId = typeof mediaObj?.id === "string" ? mediaObj.id : undefined;
        const mime = typeof mediaObj?.mime_type === "string" ? mediaObj.mime_type : undefined;
        // What the patient actually READ on the button they tapped — for the thread staff see.
        // The engine gets the id; a receptionist gets "الثلاثاء 8/9", not "d2026-09-08".
        const label = String(
          m?.interactive?.button_reply?.title ?? m?.interactive?.list_reply?.title ?? ""
        ).trim();
        if (from && (text || media)) {
          out.push({ phoneNumberId, from, ...who, text, fromMe: false, media, messageId, mediaId, mime, label: label || undefined, ad });
        }
      }
    }
  }
  return out;
}

/** The patient's message, into the chat thread staff read. Never allowed to fail the webhook. */
async function rememberInbound(clinicId: string, msg: InboundMessage, at: number = Date.now()): Promise<string> {
  return recordThreadMessage(clinicId, msg.from, {
    direction: "in",
    author: "patient",
    text: msg.label || msg.text,
    media: msg.media,
    messageId: msg.messageId,
    channel: "meta",
    waUserId: msg.userId,
    waUsername: msg.username,
    waName: msg.profileName,
  }, at).catch((e) => {
    console.warn("[meta-whatsapp] thread write failed:", e);
    return "";
  });
}

/**
 * The number this user id last wrote from, when the clinic already has a thread with them.
 *
 * Meta shares a person's number only for 30 days after the last contact (or while they are in the
 * contact book). A patient who has a username and comes back after a quiet month therefore arrives
 * as an id with no number — and would open a second, nameless chat beside their own. Every inbound
 * message files the id on its thread (thread.ts), so the id leads back to the number here.
 */
async function knownPhoneForUserId(clinicId: string, userId: string): Promise<string> {
  try {
    const snap = await adminClinicCollection(clinicId, "whatsapp_conversations").where("waUserId", "==", userId).limit(3).get();
    for (const doc of snap.docs) {
      // The hidden thread itself carries the id too; only a thread kept under a number answers this.
      if (doc.id.startsWith("uid_") || doc.id.startsWith("lid_")) continue;
      const digits = String(doc.data()?.phone || "").replace(/\D/g, "");
      if (digits.length >= 8) return digits;
    }
  } catch (e) {
    console.warn("[meta-whatsapp] user id lookup failed:", e);
  }
  return "";
}

/** Meta's sent/delivered/read/failed updates, onto the thread lines they belong to. */
async function recordStatuses(body: unknown): Promise<void> {
  const entries = (body as any)?.entry;
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    for (const change of entry?.changes || []) {
      const value = change?.value;
      const pid = String(value?.metadata?.phone_number_id || "").trim();
      const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
      if (statuses.length === 0) continue;
      const cid = await clinicIdForPhoneNumberId(pid);
      if (!cid) continue;
      for (const st of statuses) {
        const status = String(st?.status || "");
        const id = String(st?.id || "");
        // A message sent to a user id comes back with no `recipient_id`, only the id it went to.
        const to = String(st?.recipient_id || st?.recipient_user_id || "");
        const failed = status === "failed";
        const firstError = failed && Array.isArray(st?.errors) && st.errors.length ? st.errors[0] : undefined;
        if (failed && firstError) {
          await recordUnparsed(cid, { to, errors: st.errors }, `delivery_failed_${firstError?.code ?? "unknown"}`);
        }
        if (id && to && (status === "sent" || status === "delivered" || status === "read" || failed)) {
          await updateThreadStatus(
            cid,
            to,
            id,
            status as "sent" | "delivered" | "read" | "failed",
            firstError
              ? { code: firstError.code, message: firstError?.error_data?.details || firstError?.title || firstError?.message }
              : undefined
          ).catch((e) => console.warn("[meta-whatsapp] status update failed:", e));
        }
      }
    }
  }
}

async function recordUnparsed(clinicId: string, body: unknown, reason: string): Promise<void> {
  if (!clinicId) return;
  try {
    await adminClinicCollection(clinicId, "whatsapp_inbound_debug").add({
      reason: `meta_${reason}`,
      raw: JSON.stringify(body ?? null).slice(0, 4000),
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch {
    /* diagnostics must never fail the webhook */
  }
}

export async function POST(request: NextRequest) {
  try {
    // The signature covers the raw bytes, so the body must be read as text BEFORE any JSON
    // parsing — parse-then-restringify would never reproduce Meta's exact serialization.
    const rawBody = await request.text();

    const appSecret = await configuredAppSecret();
    if (appSecret) {
      if (!signatureMatches(rawBody, request.headers.get("x-hub-signature-256"), appSecret)) {
        // Still 200: Meta retries non-200 responses, and a forged payload retried is still forged.
        return NextResponse.json({ ok: true, ignored: "bad_signature" });
      }
    } else {
      // Processing unsigned is deliberate while the secret is not yet stored — but the gap must
      // stay visible in the logs until scripts/set-wa-app-secret.mjs has been run.
      console.warn("[meta-whatsapp] No app secret configured — accepting webhook WITHOUT signature verification");
    }

    let body: unknown = null;
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = null;
    }
    const messages = extractMessages(body);
    let queued = 0;
    let lastBot: Awaited<ReturnType<typeof respondToPatientMessage>> | null = null;

    // No messages is normal: most calls are delivery/read status updates. Every status moves the
    // ticks on the chat screen; a status carrying an error is a message Meta ACCEPTED and then
    // refused to deliver — the free-form-outside-the-window case — and without recording it,
    // "the API said ok" and "the patient got it" look identical. That exact gap cost a live
    // debugging round.
    await recordStatuses(body);
    if (messages.length === 0) {
      return NextResponse.json({ ok: true, ignored: "no_message" });
    }

    for (const msg of messages) {
      const clinicId = await clinicIdForPhoneNumberId(msg.phoneNumberId);
      if (!clinicId) {
        // A number we have not mapped to a clinic. Recorded globally-ish is impossible without a
        // clinic, so it goes to console — this only happens if a number is connected in Meta but
        // never saved in the app.
        console.warn(`[meta-whatsapp] No clinic for phone_number_id ${msg.phoneNumberId}`);
        continue;
      }

      // A hidden sender the clinic already knows by number: same person, same thread.
      if (!msg.phone && msg.userId) {
        const known = await knownPhoneForUserId(clinicId, msg.userId);
        if (known) {
          msg.from = known;
          msg.phone = known;
        }
      }

      // Opt-out first, always — before the assistant is consulted. With a phone this reaches the
      // patient's actual record; a hidden sender has no record to reach, so the stop is kept on
      // the conversation, which every sender checks (lib/messagingConsent).
      if (!msg.welcome && isOptOutReply(msg.text)) {
        await rememberInbound(clinicId, msg);
        if (!msg.phone) {
          await markConversationOptedOut(clinicId, msg.from);
          await adminClinicCollection(clinicId, "messaging_opt_outs")
            .doc(conversationKey(msg.from))
            .set({ phone: msg.from, channel: "whatsapp", reply: msg.text, matchedPatient: false, createdAt: FieldValue.serverTimestamp() });
          await confirmOptOut(clinicId, msg.from, msg.text, "meta");
          continue;
        }
        const r = await applyInboundOptOut({ clinicId, phone: msg.from, text: msg.text, channel: "whatsapp" });
        if (r.status === "opted_out" || r.status === "unknown_number") await confirmOptOut(clinicId, msg.from, msg.text, "meta");
        continue;
      }

      // A redelivery of something already answered. Claimed after the opt-out check so a repeated
      // "stop" is always honoured, and before the assistant so it can never answer twice.
      // Claimed BEFORE the response goes out, so a retry arriving while the first turn is still
      // being composed is refused rather than racing it.
      if (!(await claimMessage(clinicId, msg.messageId))) {
        lastBot = { status: "skipped", reason: "duplicate_delivery" };
        continue;
      }

      // The clinic's own people, before anything is written where the front desk reads. A staff
      // number is answered on the staff line and never enters the Chats inbox.
      // Staff are recognised by their number, so a hidden sender is never one of them.
      if (
        msg.phone &&
        (await interceptStaffInbound({
          clinicId,
          phone: `+${msg.phone}`,
          text: msg.text,
          media: msg.media,
          transcribe:
            msg.media === "audio" && msg.mediaId
              ? async () => {
                  const t = await transcribeWhatsappAudio(clinicId, msg.mediaId!);
                  return t.ok ? t.text : "";
                }
              : undefined,
        }))
      ) {
        lastBot = { status: "skipped", reason: "staff_line" };
        continue;
      }

      // Into the thread before anything decides whether to answer: a message the bot is switched
      // off for, or refuses to answer, is still a message the clinic received.
      // A welcome event is not something the person said, so it is not a patient line; the
      // attribution line respond.ts writes ("came from ad …") is the thread's record of it.
      // The line's own time goes to the reply too: "did they write again since" is measured from it.
      const receivedAt = Date.now();
      const lineId = msg.welcome ? "" : await rememberInbound(clinicId, msg, receivedAt);
      const whoLabel = msg.phone ? `+${msg.phone}` : msg.username ? `@${msg.username}` : msg.profileName || "WhatsApp";
      if (msg.text) void raiseComplaintIfAny({ clinicId, phone: whoLabel, text: msg.text, chatId: conversationKey(msg.from) });
      if (lineId) void raiseNewMessageAlert({ clinicId, who: msg.profileName || whoLabel, text: msg.text || "", media: msg.media, chatId: conversationKey(msg.from) });

      /*
       * Answering happens after the response, not before it.
       *
       * Meta is owed a prompt 200 and the assistant is not always quick: the model's latency has a
       * long tail (measured at 2.9s, 8.2s and 12.2s for the same question), and making the
       * webhook wait for it meant either discarding good answers at the timeout or holding Meta
       * long enough to be redelivered. Neither is necessary — the reply is sent through the Cloud
       * API as its own outbound call, so nothing about it needs to be in this response. Meta gets
       * its 200 immediately and the patient gets a real answer a few seconds later, which is what
       * a WhatsApp conversation looks like anyway.
       *
       * Safe only because the message id above is already claimed: a retry cannot start a second
       * copy of this work.
       */
      queued += 1;
      after(async () => {
        // Read ticks and "typing…" the moment the message lands: the reply may be seconds away.
        void loadMetaWhatsappConfig(clinicId)
          .then((cfg) => (cfg ? sendMetaTypingIndicator(cfg, msg.messageId) : undefined))
          .catch(() => {});
        // The photo or voice note itself, fetched from Meta and kept in the clinic's bucket.
        // Before the reply so the thread fills in quickly; its failure never blocks the answer.
        if (msg.mediaId && lineId) {
          await attachInboundMedia({
            clinicId,
            address: msg.from,
            lineId,
            mediaId: msg.mediaId,
            messageId: msg.messageId,
            mimeHint: msg.mime,
          }).catch((e) => console.warn("[meta-whatsapp] media fetch failed:", e));
        }
        /*
         * The second photo of an album, and every one after it. The file is on the thread by
         * now (above); nothing reads it and nobody answers it — the first photo's answer was the
         * answer. Stickers and locations are punctuation and never hold the slot.
         */
        // Voice notes are not an album: each one is read and answered (see joinsMediaBurst).
        if (!msg.text && joinsMediaBurst(msg.media)) {
          if (!(await claimMediaTurn(clinicId, conversationKey(msg.from)))) {
            await adminClinicDoc(clinicId, "whatsapp_conversations", conversationKey(msg.from)).set({ lastReason: "media_burst" }, { merge: true }).catch(() => {});
            return;
          }
        }
        try {
          /*
           * Reading costs money, so it happens only for a message the assistant may actually
           * answer. Transcription and photo description each spend a credit and a Gemini call,
           * and they ran BEFORE every gate — a clinic with the bot switched off, a number that
           * had said STOP, and a thread a human had taken over were all billed for answers that
           * were then never sent.
           */
          const gate = await adminClinicDoc(clinicId, "settings", "whatsapp").get().catch(() => null);
          const botOn = gate?.data()?.botEnabled === true;
          const convGate = await adminClinicDoc(clinicId, "whatsapp_conversations", conversationKey(msg.from)).get().catch(() => null);
          const cg = convGate?.data() || {};
          const mayRead = botOn && cg.optedOut !== true && cg.botPaused !== true;

          /*
           * A voice note is read before it is answered. The transcript is handled exactly as
           * typed text — triage, intents, booking — so a spoken "وشي وارم" reaches the emergency
           * path. Any failure keeps the old behaviour: an acknowledgement and a person.
           */
          let text = msg.text;
          let media = msg.media;
          if (mayRead && msg.media === "audio" && msg.mediaId && !text) {
            const t = await transcribeWhatsappAudio(clinicId, msg.mediaId);
            if (t.ok) {
              text = t.text;
              media = undefined;
              // Under the voice note's own bubble, not as a second message: one recording is one
              // line in the thread and one unread in the list.
              await attachTranscript(clinicId, msg.from, lineId, t.text).catch(() => {});
            }
          }
          /*
           * A photo is read for the people who will act on it: what it shows, whether it looks
           * urgent, what it is about. The patient still gets "we got your photo, someone will
           * look" — the description goes into the thread and the handoff, never to them.
           */
          let mediaNote: { summary: string; urgent: boolean; interest?: string; impression?: string; category?: "dental" | "document" | "other" } | undefined;
          if (mayRead && msg.media === "image" && msg.mediaId && !text) {
            const d = await describeWhatsappImage(clinicId, msg.mediaId);
            if (d.ok) {
              mediaNote = { summary: d.summary, urgent: d.urgent, interest: d.interest || undefined, impression: d.impression, category: d.category };
              await recordThreadMessage(clinicId, msg.from, {
                direction: "in",
                author: "system",
                text: `🖼️ وصف الصورة (للفريق): ${d.summary}${d.urgent ? " — ⚠️ يبدو عاجل" : ""}${d.impression ? `\nقراءة مبدئية: ${d.impression}` : ""}`,
                kind: "image_note",
                channel: "meta",
              }).catch(() => {});
            }
          }
          await respondToPatientMessage({
            clinicId,
            chatId: msg.from,
            phone: msg.phone,
            messageId: msg.messageId || undefined,
            // Only a line that held the words from the start: a voice note's words reach the thread
            // just now, so a message that came while it was being transcribed was answered without them.
            receivedAt: lineId && msg.text ? receivedAt : undefined,
            text,
            media,
            ad: msg.ad,
            welcome: msg.welcome,
            mediaNote,
          });
          // The lead behind this number, re-graded on what they just said. Waits a moment for
          // the bot's own lead write to land; the rules are free, the model reads once a day.
          if (text.trim() && msg.phone) void gradeLeadByPhone(clinicId, msg.from, { trigger: "inbound", delayMs: 4000 });
        } catch (e) {
          // Nothing is waiting on this promise any more, so an error here would otherwise vanish.
          reportServerError("[meta-whatsapp] Background reply failed:", e);
          await recordUnparsed(clinicId, { from: msg.from, text: msg.text.slice(0, 200) }, "reply_failed");
        }
      });
    }

    /*
     * The reply is no longer composed by the time this returns, so the outcome cannot ride on the
     * response any more. It is written to the conversation document instead — `lastReason` on
     * whatsapp_conversations/{phoneKey} — which is where a probe should read it from.
     *
     * `duplicate_delivery` is still reported here, because that decision IS made synchronously
     * and is the one a retry needs to see.
     */
    return NextResponse.json({
      ok: true,
      handled: messages.length,
      queued,
      ...(lastBot ? { bot: lastBot.status, why: lastBot.reason } : {}),
    });
  } catch (error) {
    reportServerError("[meta-whatsapp] Failed to handle payload:", error);
    // 200 regardless: Meta retries on non-200, and a retried message helps nothing.
    await recordUnparsed("", null, "exception");
    return NextResponse.json({ ok: true, error: "handled" });
  }
}
