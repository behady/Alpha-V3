import { NextRequest, NextResponse, after } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { conversationKey, markConversationOptedOut, markHumanActive } from "@/lib/bot/conversation";
import { isOptOutReply } from "@/lib/patientMessaging";
import { patientSendablePhone } from "@/lib/patientPhone";
import { findPatientByLid, learnPatientLid, lidChatFromEvent } from "@/lib/whatsappLid";
import { normalizeToE164AssumingCountry } from "@/lib/phoneNumber";
import { sendWapilotTyping } from "@/lib/whatsapp";
import { respondToPatientMessage } from "@/lib/bot/respond";
import { interceptStaffInbound } from "@/lib/bot/staffLine";
import { raiseComplaintIfAny } from "@/lib/alerts/complaint";
import { raiseNewMessageAlert } from "@/lib/alerts/newMessage";
import { attachTranscript, recordThreadMessage, updateThreadStatus } from "@/lib/bot/thread";
import { extractDeliveryAck } from "@/lib/bot/wapilotAck";
import { transcribeAudioBytes } from "@/lib/bot/transcribe";
import { describeImageBytes } from "@/lib/bot/describeImage";
import { extractInboundMedia, fetchInboundMediaBytes } from "@/lib/bot/wapilotMedia";
import { applyInboundOptOut } from "@/lib/optOutInbound";
import { confirmOptOut } from "@/lib/bot/optOutConfirm";
import { reportServerError } from "@/lib/server/reportError";
import { readStoredAd, type AdReferral } from "@/lib/bot/adReferral";
import { gradeLeadByPhone } from "@/lib/leads/gradeLeadServer";
import { claimMediaTurn, joinsMediaBurst } from "@/lib/bot/burstGuard";
import { INBOUND_DELIVERY_WINDOW_MS, claimOnce, inboundDeliveryKey } from "@/lib/bot/replyClaims";
import { fileHistoryIntoThreads } from "@/lib/bot/threadHistory";
import { readHistoryItems, type HistoryItem } from "@/lib/bot/threadHistoryPlan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Room for the after() grading call (a short wait plus one model read) once the response is out.
// Pro AI: a Pro turn may run its full 25 s and then fall back to the standard brain's own 25 s.
export const maxDuration = 120;

/**
 * Inbound WhatsApp replies from the gateway, for the one purpose of honouring "STOP".
 *
 * Every automated patient message now ends with a line telling the patient how to stop them (see
 * lib/patientMessaging). That line is only worth printing if this endpoint exists: a patient who
 * asks to be left alone and is messaged anyway reports the number, and a reported number is how a
 * clinic loses WhatsApp contact with all of its patients at once.
 *
 * Two things happen to an inbound message, in this order and never the other way round:
 *   1. Is it a stop request? If so it is acted on and nothing else happens.
 *   2. Otherwise, if the clinic has switched the assistant on, it may be answered — see
 *      lib/bot/respond, which re-checks every gate itself and is silent unless enabled.
 *
 * The order is the safety property. Answering "إيقاف" with a menu is how a patient who asked to
 * be left alone becomes a patient who reports the number.
 *
 * ── Routing ──────────────────────────────────────────────────────────────────────────────────
 * The clinic comes from the URL, not the payload: `?clinicId=<id>&token=<secret>`. The gateway's
 * webhook field takes a full URL, so pointing each clinic's instance at its own one costs nothing
 * and removes the need to work out which of the payload's ids identifies the tenant. It also
 * means this keeps working if the gateway changes its body format.
 *
 * ── Payload ──────────────────────────────────────────────────────────────────────────────────
 * The body shape is read defensively, because the gateway's field names are not documented
 * anywhere we control. The first live test failed exactly here: Wapilot is WAHA-shaped and wraps
 * the message in `payload`, which the original reader did not look inside, so a real stop request
 * was parsed as "no message" and silently did nothing. Hence `candidateMessages` below — every
 * known wrapper is tried rather than one assumed chain — and hence the diagnostic trail, so the
 * next unknown shape is a document that can be read rather than a guess.
 */

/** `201012345678@c.us`, `+20 101 234 5678`, `201012345678` — all the same person. */
function cleanPhone(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  return s.split("@")[0].trim();
}

function firstString(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function obj(v: unknown): Record<string, any> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : null;
}

/**
 * Every wrapper a gateway might put the message inside, outermost first.
 *
 * Listed rather than chained, because the chain was the bug: assuming `data` and falling back to
 * the root meant a body under `payload` matched nothing and reported "no message", which reads
 * identically to "no message arrived". Adding a name here is how this survives the next gateway.
 */
function candidateMessages(body: Record<string, any>): Record<string, any>[] {
  const out: Record<string, any>[] = [];
  const push = (v: unknown) => {
    const o = obj(v);
    if (o && !out.includes(o)) out.push(o);
  };

  // WAHA / Wapilot.
  push(body.payload);
  push(obj(body.payload)?.message);
  push(obj(body.payload)?._data);
  // Other flat gateways.
  push(body.data);
  push(obj(body.data)?.message);
  push(body.message);
  push(body.msg);
  // The message at the root.
  push(body);

  return out;
}

/**
 * Pull `{ phone, text }` out of whatever arrived.
 *
 * Returns null when nothing fits, which is the signal to record the body and move on.
 */
function extractReply(body: unknown): { phone: string; text: string } | null {
  const b = obj(body);
  if (!b) return null;

  // Meta Cloud API, which nests far enough to be worth its own branch.
  const metaMessage = obj(b?.entry?.[0]?.changes?.[0]?.value?.messages?.[0]);
  if (metaMessage) {
    const phone = cleanPhone(metaMessage.from);
    const text = firstString(obj(metaMessage.text)?.body, obj(metaMessage.button)?.text, metaMessage.body);
    if (phone && text) return { phone, text };
  }

  for (const m of candidateMessages(b)) {
    const rawSender = firstString(m.from, m.chat_id, m.chatId, m.author, m.sender, m.participant, m.number);
    // A lid keeps its suffix — `172357054414966@lid` stripped to bare digits is indistinguishable
    // from a (malformed) phone number, and stripping it here is exactly what silently disabled
    // the entire lid path on real traffic while every synthetic test passed.
    const phone = /@lid$/i.test(rawSender) ? rawSender : cleanPhone(rawSender);
    const text = firstString(
      typeof m.body === "string" ? m.body : "",
      typeof m.text === "string" ? m.text : "",
      obj(m.text)?.body,
      typeof m.message === "string" ? m.message : "",
      m.caption
    );
    if (phone && text) return { phone, text };
  }

  return null;
}

/**
 * Who sent this, when there are no words to go with it.
 *
 * `extractReply` deliberately demands both a sender and text, because a payload with one and not
 * the other used to mean "this is not a message". A voice note is exactly that payload — sender,
 * no text — so the two questions had to come apart before one could be answered without the
 * other.
 */
function extractSender(body: Record<string, any>): string {
  for (const m of candidateMessages(body)) {
    const raw = firstString(m.from, m.chat_id, m.chatId, m.author, m.sender, m.participant, m.number);
    if (raw) return /@lid$/i.test(raw) ? raw : cleanPhone(raw);
  }
  return "";
}

/**
 * A message the clinic itself sent must never be read as the patient opting out.
 *
 * Gateways commonly post both directions to the same webhook, and the outgoing copy carries the
 * patient's number as the chat it belongs to. Without this, the opt-out footer on an outgoing
 * message could opt the patient out the moment it was sent.
 */
function isFromMe(body: unknown): boolean {
  const b = obj(body);
  if (!b) return false;
  for (const m of candidateMessages(b)) {
    if (m.fromMe === true || m.fromMe === "true" || m.from_me === true || m.from_me === "true") return true;
    // whatsapp-web.js encodes direction in the message id itself (`true_<chat>_<hash>` = ours),
    // which survives even when a gateway's echo forgets to carry a fromMe flag.
    if (typeof m.id === "string" && m.id.startsWith("true_")) return true;
  }
  return false;
}

/**
 * A message the clinic typed on its own phone, as our gateway posts it — or null for anything else.
 *
 * Only our gateway's payloads qualify (`_data.chatId` is its mark): other gateways echo the
 * system's own sends here too, and filing those would double every message the system sent.
 */
function phoneSentItem(body: Record<string, any>): HistoryItem | null {
  const p = obj(body.payload);
  if (!p || !obj(p._data)?.chatId) return null;
  const [item] = readHistoryItems([
    {
      id: p.id,
      from: p.from,
      fromMe: true,
      body: typeof p.body === "string" ? p.body : "",
      type: p.type === "ptt" ? "audio" : p.type,
      timestamp: p.timestamp,
    },
  ]);
  return item || null;
}

/**
 * Write down what arrived when it could not be read.
 *
 * `console.warn` goes to a log that is awkward to reach, which is why the first failure took a
 * round trip through a real phone to diagnose. A document in the clinic's own data can be read
 * directly the next time something does not fire. Only written on failure and capped in size, so
 * this is a diagnostic trail rather than a transcript of everyone's messages.
 */
async function recordUnparsed(clinicId: string, body: unknown, reason: string): Promise<void> {
  try {
    await adminClinicCollection(clinicId, "whatsapp_inbound_debug").add({
      reason,
      raw: JSON.stringify(body ?? null).slice(0, 4000),
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch {
    // Diagnostics must never be the reason a webhook fails.
  }
}

export async function POST(request: NextRequest) {
  const clinicId = request.nextUrl.searchParams.get("clinicId")?.trim() || "";
  const token = request.nextUrl.searchParams.get("token")?.trim() || "";
  const expected = process.env.WHATSAPP_INBOUND_TOKEN?.trim() || "";

  // Fails closed. Without a secret configured, anyone who found the URL could switch a clinic's
  // patients out of their own appointment reminders — reversible by staff, but only once someone
  // notices, and "the reminders stopped" is exactly the failure nobody reports quickly.
  if (!expected || token !== expected) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  if (!clinicId) {
    return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  }

  try {
    const body = await request.json().catch(() => null);

    /*
     * Old messages from our own gateway: the chats WhatsApp copies onto a newly linked phone, and
     * messages that piled up while it was reconnecting. Filed onto the threads, never answered —
     * a patient's message from last month must not get a reply today.
     */
    if (obj(body)?.event === "messages.history") {
      const items = readHistoryItems(obj(obj(body)?.payload)?.messages);
      const filed = await fileHistoryIntoThreads(clinicId, items);
      return NextResponse.json({ ok: true, history: filed.written, chats: filed.addresses.length });
    }

    /*
     * A delivery report, before anything else.
     *
     * It has to come first because an ack carries `fromMe: true` and would otherwise be swallowed
     * by the outgoing-echo branch below, which would read it as the clinic's own message and
     * spend its time trying to learn a lid from a payload that has no text in it.
     */
    const ackBody = obj(body);
    if (ackBody) {
      const ack = extractDeliveryAck(ackBody, candidateMessages(ackBody));
      if (ack) {
        await updateThreadStatus(clinicId, ack.chatId, ack.messageId, ack.status).catch((e) =>
          console.warn("[whatsapp-inbound] status update failed:", e)
        );
        return NextResponse.json({ ok: true, ignored: "status", status: ack.status });
      }
    }

    if (isFromMe(body)) {
      /*
       * The clinic's own outgoing message, echoed back because `message.any` is enabled — and it
       * is enabled ON PURPOSE: this echo is the only place WhatsApp's lid privacy leaks. The
       * gateway names the chat it delivered into (a lid), and we know which patient we just sent
       * that exact text to. Matching the two is how a lid becomes a patient again — see
       * lib/whatsappLid for why the match must be unambiguous before it binds anything.
       */
      const b = obj(body);
      if (b) {
        // Typed on the clinic's phone, not sent by the system: our gateway only forwards those
        // (its own sends it recognises and drops), and marks its payloads with `_data.chatId`.
        // Onto the thread as a person's message, and the bot steps aside as it does when a
        // receptionist replies from the chat screen.
        const phoneSent = phoneSentItem(b);
        if (phoneSent) {
          const filed = await fileHistoryIntoThreads(clinicId, [phoneSent]).catch((e) => {
            console.warn("[whatsapp-inbound] phone-sent write failed:", e);
            return { written: 0, addresses: [] as string[] };
          });
          for (const address of filed.addresses) await markHumanActive(clinicId, address).catch(() => {});
        }
        for (const m of candidateMessages(b)) {
          const lid = lidChatFromEvent(m);
          const echoText = firstString(
            typeof m.body === "string" ? m.body : "",
            typeof m.text === "string" ? m.text : "",
            obj(m.text)?.body
          );
          if (lid && echoText) {
            const learned = await learnPatientLid(clinicId, lid, echoText);
            // A failed binding is recorded, because from outside it is indistinguishable from
            // the echo never arriving — and that distinction is exactly what took three round
            // trips through a real phone to establish for the inbound direction.
            if (learned.reason !== "learned" && learned.reason !== "already_known") {
              await recordUnparsed(clinicId, { lid, echo: echoText.slice(0, 200) }, `lid_${learned.reason}`);
            }
            return NextResponse.json({ ok: true, ignored: "outgoing", lid: learned.reason });
          }
        }
        // Filed above, and a phone chat has no lid to learn: nothing left to diagnose.
        if (phoneSent) return NextResponse.json({ ok: true, ignored: "outgoing", phoneSent: true });
        // An outgoing event we could not read a chat/body from — record a fingerprint of its
        // shape (keys only at each level), which is enough to extend the parser without ever
        // storing the clinic's own message content wholesale.
        await recordUnparsed(
          clinicId,
          { shape: Object.keys(b), inner: candidateMessages(b).map((m) => Object.keys(m).slice(0, 20)) },
          "outgoing_unreadable"
        );
      }
      return NextResponse.json({ ok: true, ignored: "outgoing" });
    }

    /*
     * A voice note or a photo is a message with no words in it.
     *
     * Until this, `extractReply` finding no text ended the request as "no_message" — so on a
     * Wapilot clinic a patient who recorded a voice note, which in Egypt is as common as typing,
     * was never answered at all. The media is looked for on the same candidate wrappers the text
     * was looked for on, and the sender is asked for separately, because the sender is the half
     * of the payload that is still there.
     */
    const parsedBody = obj(body);
    const media = parsedBody ? extractInboundMedia(candidateMessages(parsedBody)) : null;
    // The ad this chat started from — our own gateway puts it at `_data.ad` on the first message.
    let ad: AdReferral | undefined;
    if (parsedBody) {
      for (const m of candidateMessages(parsedBody)) {
        const found = readStoredAd(m.ad);
        if (found) {
          ad = found;
          break;
        }
      }
    }

    let reply = extractReply(body);
    if (!reply && media && parsedBody) {
      const sender = extractSender(parsedBody);
      if (sender) reply = { phone: sender, text: "" };
    }
    if (!reply) {
      // Not an error: most posts here are delivery receipts and presence updates. Recorded
      // anyway, because this is also what a changed payload format looks like, and the first
      // real stop request being silently unparsed is the failure that matters.
      await recordUnparsed(clinicId, body, "no_message");
      return NextResponse.json({ ok: true, ignored: "no_message" });
    }

    /*
     * Sort out WHO this is and WHERE a reply would go, once, before anything downstream.
     *
     * Two shapes arrive here. A plain number — `201551552440`, no plus — which the strict phone
     * rules refuse and the country-assuming conversion below repairs. And, since WhatsApp's
     * privacy rollout, `172357054414966@lid`: an anonymised id with NO phone anywhere in the
     * payload. A lid is a valid reply address (verified live — the gateway delivers to it) but
     * not an identity, so from here down the two travel separately: `chatId` is where words go,
     * `phone` is who this is, and either can exist without the other.
     */
    const isLid = /@lid$/i.test(reply.phone);
    const phone = isLid ? "" : normalizeToE164AssumingCountry(reply.phone);
    const chatId = isLid ? reply.phone : phone;
    if (!chatId) {
      await recordUnparsed(clinicId, { from: reply.phone }, "unusable_phone");
      return NextResponse.json({ ok: true, ignored: "unusable_phone" });
    }

    // The same message delivered again (the gateway re-sends when this request runs past its
    // fifteen seconds) is dropped here, before it is written, intercepted or answered a second
    // time. The first delivery is still running and will finish the job. See lib/bot/replyClaims.
    const inboundId = parsedBody ? firstString(...candidateMessages(parsedBody).map((m) => (typeof m.id === "string" ? m.id : ""))) : "";
    const deliveryKey = inboundDeliveryKey(inboundId);
    if (deliveryKey && !(await claimOnce(clinicId, deliveryKey, INBOUND_DELIVERY_WINDOW_MS))) {
      return NextResponse.json({ ok: true, ignored: "duplicate_delivery" });
    }

    // Into the chat thread before any decision about answering — received is received.
    // The clinic's own people are answered on the staff line and kept out of the inbox. Only
    // possible when the sender's phone is visible; a lid hides it, and that owner stays a stranger.
    if (
      phone &&
      (await interceptStaffInbound({
        clinicId,
        phone,
        text: reply.text,
        media: media?.kind,
        transcribe:
          media && media.kind === "audio"
            ? async () => {
                const got = await fetchInboundMediaBytes(clinicId, media);
                if (!got.ok) return "";
                const t = await transcribeAudioBytes(clinicId, got.bytes, got.mime, media.ref);
                return t.ok ? t.text : "";
              }
            : undefined,
      }))
    ) {
      return NextResponse.json({ ok: true, staffLine: true });
    }

    // The line's own time goes to the reply too: "did they write again since" is measured from it.
    const receivedAt = Date.now();
    const lineId = await recordThreadMessage(clinicId, chatId, {
      direction: "in",
      author: "patient",
      text: reply.text,
      media: media?.kind,
      // The id an old-chats copy will carry for this same message later, so it is not filed twice.
      messageId: inboundId || undefined,
      channel: "wapilot",
    }, receivedAt).catch((e) => {
      console.warn("[whatsapp-inbound] thread write failed:", e);
      return "";
    });
    if (reply.text) void raiseComplaintIfAny({ clinicId, phone: phone || chatId, text: reply.text, chatId: conversationKey(chatId) });
    if (lineId) void raiseNewMessageAlert({ clinicId, who: phone || chatId, text: reply.text || "", media: media?.kind, chatId: conversationKey(chatId) });

    // Opt-out first, always. A patient asking to be left alone must never be answered by the
    // assistant instead — that is the single most effective way to turn a stop request into a
    // spam report, which is the outcome this whole endpoint exists to avoid.
    if (phone && reply.text) {
      const result = await applyInboundOptOut({
        clinicId,
        phone,
        text: reply.text,
        channel: "whatsapp",
      });
      if (result.status !== "ignored") {
        if (result.status === "opted_out" || result.status === "unknown_number") await confirmOptOut(clinicId, chatId, reply.text, "wapilot");
        return NextResponse.json({ ok: true, result: result.status });
      }
    } else if (!phone && isOptOutReply(reply.text)) {
      // A stop request from behind a lid. If the lid has already been learned, the request lands
      // on the real patient record like any other; the conversation flag is the fallback for a
      // sender nobody has identified yet, and messaging_opt_outs keeps the human-readable trace
      // either way.
      const known = await findPatientByLid(clinicId, chatId);
      if (known) {
        const knownPhone = patientSendablePhone(known.data);
        if (knownPhone) {
          const result = await applyInboundOptOut({
            clinicId,
            phone: knownPhone,
            text: reply.text,
            channel: "whatsapp",
          });
          return NextResponse.json({ ok: true, result: result.status });
        }
      }
      await markConversationOptedOut(clinicId, chatId);
      await adminClinicCollection(clinicId, "messaging_opt_outs")
        .doc(conversationKey(chatId))
        .set({
          phone: chatId,
          channel: "whatsapp",
          reply: reply.text,
          matchedPatient: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      return NextResponse.json({ ok: true, result: "opted_out_lid" });
    }

    /*
     * Read the recording or the picture, but only for a message the assistant may actually answer.
     *
     * Each of these spends a credit and a Gemini call, so the gates are checked FIRST — the same
     * order the Meta channel settled on after billing clinics for answers that were then never
     * sent, to threads a human had taken over and to numbers that had said STOP.
     */
    /*
     * "Typing…", while the answer is being worked out.
     *
     * Not awaited: it is decoration in front of a real reply, and the reply must not wait on it.
     * On most gateways it does nothing — Wapilot publishes no typing endpoint — in which case no
     * request is made at all. See sendWapilotTyping.
     */
    void sendWapilotTyping(clinicId, chatId);

    let text = reply.text;
    let mediaKind = media?.kind as "audio" | "image" | undefined;
    let mediaNote: { summary: string; urgent: boolean; interest?: string; impression?: string; category?: "dental" | "document" | "other" } | undefined;

    // The second photo of an album and every one after it: on the thread (above), read by
    // nobody, answered by nobody — the first photo's answer was the answer. See lib/bot/burstGuard.
    // Voice notes are not an album: each one is read and answered (see joinsMediaBurst).
    if (media && !text && joinsMediaBurst(media.kind) && !(await claimMediaTurn(clinicId, conversationKey(chatId)))) {
      await adminClinicDoc(clinicId, "whatsapp_conversations", conversationKey(chatId)).set({ lastReason: "media_burst" }, { merge: true }).catch(() => {});
      return NextResponse.json({ ok: true, bot: "skipped", why: "media_burst" });
    }

    if (media && !text) {
      const gate = await adminClinicDoc(clinicId, "settings", "whatsapp").get().catch(() => null);
      const conv = await adminClinicDoc(clinicId, "whatsapp_conversations", conversationKey(chatId)).get().catch(() => null);
      const cg = conv?.data() || {};
      const mayRead = gate?.data()?.botEnabled === true && cg.optedOut !== true && cg.botPaused !== true;

      if (mayRead) {
        const got = await fetchInboundMediaBytes(clinicId, media);
        if (!got.ok) {
          // A gateway that says "image" and sends nothing is a configuration problem — usually
          // media download switched off on the instance — and it is invisible from the clinic's
          // side, so it goes where the other unreadable payloads go.
          await recordUnparsed(clinicId, { kind: media.kind, ref: media.ref, mime: media.mime }, `media_${got.reason}`);
        } else if (media.kind === "audio") {
          const t = await transcribeAudioBytes(clinicId, got.bytes, got.mime, media.ref);
          if (t.ok) {
            // The transcript IS the message from here on — triage, intents and booking all read
            // it as typed words, which is the whole point of transcribing it.
            text = t.text;
            mediaKind = undefined;
            // Under the voice note's own bubble, not as a second message.
            await attachTranscript(clinicId, chatId, lineId, t.text).catch(() => {});
          }
        } else {
          const d = await describeImageBytes(clinicId, got.bytes, got.mime, media.ref);
          if (d.ok) {
            // The description is for the team, never for the patient: a model's reading of a
            // swelling is exactly the message a clinic must never send.
            mediaNote = { summary: d.summary, urgent: d.urgent, interest: d.interest || undefined, impression: d.impression, category: d.category };
            await recordThreadMessage(clinicId, chatId, {
              direction: "in",
              author: "system",
              text: `🖼️ وصف الصورة (للفريق): ${d.summary}${d.urgent ? " — ⚠️ يبدو عاجل" : ""}${d.impression ? `\nقراءة مبدئية: ${d.impression}` : ""}`,
              kind: "image_note",
              channel: "wapilot",
            }).catch(() => {});
          }
        }
      }
    }

    // Not a stop request, so it may be a conversation. Off unless the clinic switched it on;
    // respondToPatientMessage re-checks every gate itself and stays silent by default.
    const bot = await respondToPatientMessage({
      clinicId,
      chatId,
      phone,
      messageId: inboundId || undefined,
      // Only a line that held the words from the start: a voice note's words reach the thread just
      // now, so a message that came while it was being transcribed was answered without them.
      receivedAt: lineId && reply.text ? receivedAt : undefined,
      text,
      media: mediaKind,
      mediaNote,
      ad,
    });

    // The lead behind this number, re-graded on what they just said — after the response has
    // gone back to the gateway, so it never holds the webhook. See lib/leads/gradeLeadServer.
    if (text.trim() && phone) after(() => gradeLeadByPhone(clinicId, phone, { trigger: "inbound", delayMs: 4000 }));

    return NextResponse.json({ ok: true, bot: bot.status, why: bot.reason });
  } catch (error) {
    reportServerError("[whatsapp-inbound] Failed to handle payload:", error);
    // Still 200: an error response makes the gateway redeliver, and redelivering a stop request
    // achieves nothing except another failed attempt.
    return NextResponse.json({ ok: true, error: "handled" });
  }
}

/**
 * Some gateways verify a webhook with a GET before they will save it, echoing a challenge
 * parameter. Answering that costs nothing and makes the URL paste-able into more dashboards.
 */
export async function GET(request: NextRequest) {
  const challenge = request.nextUrl.searchParams.get("hub.challenge") || request.nextUrl.searchParams.get("challenge");
  if (challenge) return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  return NextResponse.json({ ok: true });
}
