import crypto from "node:crypto";
import { NextRequest, NextResponse, after } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { recordAdReferral, respondToPatientMessage } from "@/lib/bot/respond";
import { raiseComplaintIfAny } from "@/lib/alerts/complaint";
import { raiseNewMessageAlert } from "@/lib/alerts/newMessage";
import { conversationKey, markConversationOptedOut } from "@/lib/bot/conversation";
import { attachTranscript, recordThreadMessage } from "@/lib/bot/thread";
import { attachInboundBytes } from "@/lib/bot/media";
import { confirmOptOut } from "@/lib/bot/optOutConfirm";
import { isOptOutReply } from "@/lib/patientMessaging";
import { transcribeAudioBytes } from "@/lib/bot/transcribe";
import { describeImageBytes } from "@/lib/bot/describeImage";
import { claimMediaTurn, joinsMediaBurst } from "@/lib/bot/burstGuard";
import { reportServerError } from "@/lib/server/reportError";
import { socialAddress } from "@/lib/socialAddress";
import { extractSocialMessages } from "@/lib/socialInbound";
import { fetchSocialMedia, fetchSocialProfile, pageForAccount, sendSocialTyping, type MetaSocialPage } from "@/lib/metaSocial";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Room for the reply to finish after Meta has had its 200 — same reason as the WhatsApp webhook. */
export const maxDuration = 300;

/**
 * Facebook Messenger and Instagram Direct, inbound.
 *
 * Instagram calls this address directly. Messenger cannot: Meta allows one address per kind of
 * webhook and the Page kind already points at the lead-forms function, which passes any chat
 * messages on to here byte for byte, signature included (functions/metaLeads.js).
 *
 * The order is the WhatsApp webhook's: opt-out first, then a redelivery check, then the thread,
 * then the answer in the background. The bot itself is the same one — `respondToPatientMessage`
 * with an `fb:` / `ig:` address — so every rule, price and safety line applies unchanged.
 */

type MetaConfig = { verifyToken?: string; waVerifyToken?: string; socialVerifyToken?: string; appSecret?: string; waAppSecret?: string };

async function metaConfig(): Promise<MetaConfig> {
  try {
    const snap = await adminDb().doc("meta_integrations/config").get();
    return (snap.exists ? snap.data() : {}) as MetaConfig;
  } catch {
    return {};
  }
}

/**
 * The app secret. The lead-forms function has verified every delivery with `appSecret` for months,
 * so it is known to be this app's; a new channel with no traffic yet is the safe place to use it.
 */
function appSecretOf(config: MetaConfig): string {
  return (process.env.META_APP_SECRET || config.appSecret || config.waAppSecret || "").trim();
}

function signatureMatches(rawBody: string, header: string | null, secret: string): boolean {
  const h = String(header || "");
  if (!h.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const given = h.slice(7);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given, "utf8"), Buffer.from(expected, "utf8"));
}

/** Meta's one-time handshake. Any of the app's verify tokens is accepted, so setup needs no new one. */
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const config = await metaConfig();
  const token = p.get("hub.verify_token") || "";
  const accepted = [process.env.META_SOCIAL_VERIFY_TOKEN, config.socialVerifyToken, config.verifyToken, config.waVerifyToken]
    .map((v) => String(v || "").trim())
    .filter(Boolean);
  if (p.get("hub.mode") === "subscribe" && token && accepted.includes(token)) {
    return new Response(p.get("hub.challenge") || "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403, headers: { "x-build": process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "unknown" } });
}

/** Has this exact message already been handled? Atomic claim, same collection as WhatsApp's. */
async function claimMessage(clinicId: string, messageId: string): Promise<boolean> {
  if (!messageId) return true;
  try {
    await adminClinicCollection(clinicId, "whatsapp_seen")
      .doc(messageId.replace(/[/\\]/g, "_").slice(0, 200))
      .create({ at: FieldValue.serverTimestamp() });
    return true;
  } catch (e) {
    const code = (e as { code?: number | string })?.code;
    const already = code === 6 || code === "already-exists" || /already exists/i.test(String((e as Error)?.message || ""));
    if (!already) console.warn("[meta-social] claim write failed, answering anyway:", e);
    return !already;
  }
}

async function recordDebug(clinicId: string, reason: string, raw: unknown): Promise<void> {
  if (!clinicId) {
    console.warn(`[meta-social] ${reason}`);
    return;
  }
  await adminClinicCollection(clinicId, "whatsapp_inbound_debug")
    .add({ reason: `social_${reason}`, raw: JSON.stringify(raw ?? null).slice(0, 4000), createdAt: FieldValue.serverTimestamp() })
    .catch(() => {});
}

/** The person's name, asked of Meta once per chat — the list shows it instead of a long id. */
async function profileOnce(page: MetaSocialPage, clinicId: string, address: string): Promise<{ name?: string; username?: string }> {
  try {
    const conv = await adminClinicDoc(clinicId, "whatsapp_conversations", conversationKey(address)).get();
    if (conv.exists && (conv.data()?.waName || conv.data()?.waUsername)) return {};
  } catch {
    /* ask anyway */
  }
  const p = await fetchSocialProfile(page, address);
  return { name: p.name || undefined, username: p.username || undefined };
}

const UNSUPPORTED_LABEL: Record<string, string> = {
  share: "🔗 شارك منشور",
  story_mention: "📣 عمل منشن للعيادة في ستوري",
  ig_reel: "🎬 شارك ريل",
  reel: "🎬 شارك ريل",
  fallback: "🔗 بعت لينك",
};

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const config = await metaConfig();
    const secret = appSecretOf(config);
    if (secret && !signatureMatches(rawBody, request.headers.get("x-hub-signature-256"), secret)) {
      // Visible, not silent: a wrong secret would otherwise look exactly like a quiet day.
      console.warn("[meta-social] bad signature — ignored");
      return NextResponse.json({ ok: true, ignored: "bad_signature" });
    }

    let body: unknown = null;
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = null;
    }
    const messages = extractSocialMessages(body);
    if (messages.length === 0) return NextResponse.json({ ok: true, ignored: "no_message" });

    let queued = 0;
    for (const msg of messages) {
      const page = await pageForAccount(msg.channel, msg.accountId);
      if (!page) {
        console.warn(`[meta-social] no clinic for ${msg.channel} account ${msg.accountId}`);
        continue;
      }
      const clinicId = page.clinicId;
      const address = socialAddress(msg.channel, msg.senderId);
      if (!address) continue;

      // Opened the chat from an ad, typed nothing yet: credit the ad, send nothing.
      if (msg.referralOnly) {
        if (msg.ad) await recordAdReferral(clinicId, address, "", msg.ad, "").catch((e) => console.warn("[meta-social] ad referral not recorded:", e));
        continue;
      }

      // Stop first, always — before the assistant is consulted.
      if (msg.text && isOptOutReply(msg.label || msg.text)) {
        await recordThreadMessage(clinicId, address, { direction: "in", author: "patient", text: msg.label || msg.text, messageId: msg.messageId, channel: msg.channel }).catch(() => "");
        await markConversationOptedOut(clinicId, address);
        await adminClinicCollection(clinicId, "messaging_opt_outs")
          .doc(conversationKey(address))
          .set({ phone: address, channel: msg.channel, reply: msg.text, matchedPatient: false, createdAt: FieldValue.serverTimestamp() })
          .catch(() => {});
        if (page.messaging) await confirmOptOut(clinicId, address, msg.text, msg.channel).catch(() => {});
        continue;
      }

      if (!(await claimMessage(clinicId, msg.messageId))) continue;

      const who = await profileOnce(page, clinicId, address);
      const receivedAt = Date.now();
      const shown = msg.unsupported ? UNSUPPORTED_LABEL[msg.unsupported] || `[${msg.unsupported}]` : msg.label || msg.text;
      const lineId = await recordThreadMessage(
        clinicId,
        address,
        {
          direction: "in",
          author: "patient",
          text: shown,
          media: msg.media,
          messageId: msg.messageId,
          channel: msg.channel,
          waName: who.name,
          waUsername: who.username,
        },
        receivedAt
      ).catch((e) => {
        console.warn("[meta-social] thread write failed:", e);
        return "";
      });
      if (msg.text) void raiseComplaintIfAny({ clinicId, phone: who.name || address, text: msg.text, chatId: conversationKey(address) });
      if (lineId) void raiseNewMessageAlert({ clinicId, who: who.name || address, text: shown, media: msg.media, chatId: conversationKey(address) });

      // Kept, shown to staff, not answered: a shared post or a story mention is not a question.
      if (msg.unsupported) continue;

      queued += 1;
      after(async () => {
        if (page.messaging) void sendSocialTyping(page, address).catch(() => {});

        // The file itself, copied into the clinic's storage (Meta's link expires).
        let bytes: { bytes: Buffer; mime: string } | null = null;
        if (msg.mediaUrl && msg.media && msg.media !== "location") {
          bytes = await fetchSocialMedia(msg.mediaUrl);
          if (bytes && lineId) {
            await attachInboundBytes({ clinicId, address, lineId, messageId: msg.messageId, bytes: bytes.bytes, mime: bytes.mime });
          }
        }
        if (!page.messaging) return; // kept for the desk; the clinic has not switched answering on

        if (!msg.text && joinsMediaBurst(msg.media)) {
          if (!(await claimMediaTurn(clinicId, conversationKey(address)))) return;
        }
        try {
          // Reading a voice note or a photo costs a credit: only when the bot may actually answer.
          const gate = await adminClinicDoc(clinicId, "settings", "whatsapp").get().catch(() => null);
          const conv = await adminClinicDoc(clinicId, "whatsapp_conversations", conversationKey(address)).get().catch(() => null);
          const cg = conv?.data() || {};
          const mayRead = gate?.data()?.botEnabled === true && cg.optedOut !== true && cg.botPaused !== true;

          let text = msg.text;
          let media: typeof msg.media = msg.media;
          if (mayRead && msg.media === "audio" && bytes && !text) {
            const t = await transcribeAudioBytes(clinicId, bytes.bytes, bytes.mime, msg.messageId);
            if (t.ok) {
              text = t.text;
              media = undefined;
              await attachTranscript(clinicId, address, lineId, t.text).catch(() => {});
            }
          }
          let mediaNote: Parameters<typeof respondToPatientMessage>[0]["mediaNote"];
          if (mayRead && msg.media === "image" && bytes && !text) {
            const d = await describeImageBytes(clinicId, bytes.bytes, bytes.mime, msg.messageId);
            if (d.ok) {
              mediaNote = { summary: d.summary, urgent: d.urgent, interest: d.interest || undefined, impression: d.impression, category: d.category };
              await recordThreadMessage(clinicId, address, {
                direction: "in",
                author: "system",
                text: `🖼️ وصف الصورة (للفريق): ${d.summary}${d.urgent ? " — ⚠️ يبدو عاجل" : ""}${d.impression ? `\nقراءة مبدئية: ${d.impression}` : ""}`,
                kind: "image_note",
                channel: msg.channel,
              }).catch(() => {});
            }
          }
          await respondToPatientMessage({
            clinicId,
            chatId: address,
            phone: "",
            messageId: msg.messageId || undefined,
            receivedAt: lineId && msg.text ? receivedAt : undefined,
            text,
            media,
            mediaNote,
            ad: msg.ad,
          });
        } catch (e) {
          reportServerError("[meta-social] Background reply failed:", e);
          await recordDebug(clinicId, "reply_failed", { address, text: msg.text.slice(0, 200) });
        }
      });
    }

    return NextResponse.json({ ok: true, handled: messages.length, queued });
  } catch (error) {
    reportServerError("[meta-social] Failed to handle payload:", error);
    return NextResponse.json({ ok: true, error: "handled" });
  }
}
