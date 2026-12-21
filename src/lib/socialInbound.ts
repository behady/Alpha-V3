import type { SocialChannel } from "@/lib/socialAddress";
import { parseMessengerReferral, type AdReferral } from "@/lib/bot/adReferral";

/**
 * Reading a Facebook Messenger / Instagram webhook delivery. Pure, so it can be tested without Meta.
 */

export type SocialMedia = "image" | "video" | "audio" | "document" | "sticker" | "location";

export interface SocialInbound {
  channel: SocialChannel;
  /** The Page id (Messenger) or Instagram account id the message was sent TO. */
  accountId: string;
  /** Meta's id for the person, for this Page only. */
  senderId: string;
  /** Meta's id for this message, used to refuse a redelivery. */
  messageId: string;
  /** What the engine reads: a tapped quick reply's id, else the typed words. */
  text: string;
  /** What the person actually saw or typed, for the thread staff read. */
  label?: string;
  media?: SocialMedia;
  mediaUrl?: string;
  /** Something we keep but do not answer: a shared post, a story mention, a reel. */
  unsupported?: string;
  /** The ad this chat was opened from (Messenger / Instagram ad referral). */
  ad?: AdReferral;
  /** A bare referral event: the person opened the chat from an ad and typed nothing yet. Recorded, never answered. */
  referralOnly?: boolean;
}

const ATTACHMENT: Record<string, SocialMedia> = { image: "image", video: "video", audio: "audio", file: "document", location: "location" };

/** Pull the messages out of a Messenger or Instagram delivery. Echoes, reads and reactions yield none. */
export function extractSocialMessages(body: unknown): SocialInbound[] {
  const out: SocialInbound[] = [];
  const b = (body || {}) as { object?: string; entry?: unknown[] };
  const channel: SocialChannel | null = b.object === "instagram" ? "instagram" : b.object === "page" ? "facebook" : null;
  if (!channel || !Array.isArray(b.entry)) return out;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Meta's payload, read defensively field by field
  for (const entry of b.entry as Array<Record<string, any>>) {
    const accountId = String(entry?.id || "");
    for (const ev of Array.isArray(entry?.messaging) ? entry.messaging : []) {
      const senderId = String(ev?.sender?.id || "");
      const m = ev?.message;
      const postback = ev?.postback;
      // Our own messages (and anything the Page itself sent) come back as echoes: not the patient.
      if (!senderId || senderId === accountId || m?.is_echo) continue;
      const ad = parseMessengerReferral(m?.referral ?? postback?.referral ?? ev?.referral) || undefined;
      const withAd = <T extends SocialInbound>(x: T): T => (ad ? { ...x, ad } : x);

      if (!m && !postback && ev?.referral) {
        if (ad) out.push({ channel, accountId, senderId, messageId: `ref_${senderId}_${ev?.timestamp || Date.now()}`, text: "", ad, referralOnly: true });
        continue;
      }

      if (postback && (postback.payload || postback.title)) {
        out.push(withAd({
          channel, accountId, senderId,
          messageId: String(postback.mid || `${senderId}_${ev?.timestamp || Date.now()}`),
          text: String(postback.payload || postback.title || "").trim(),
          label: String(postback.title || "").trim() || undefined,
        }));
        continue;
      }
      if (!m || m.is_deleted) continue;

      const messageId = String(m.mid || "");
      const typed = String(m.text || "").trim();
      const tapped = String(m?.quick_reply?.payload || "").trim();
      const att = Array.isArray(m.attachments) && m.attachments.length ? m.attachments[0] : null;
      let media: SocialMedia | undefined;
      let mediaUrl: string | undefined;
      let unsupported: string | undefined;
      if (att) {
        const type = String(att.type || "");
        media = ATTACHMENT[type];
        if (media === "image" && att?.payload?.sticker_id) media = "sticker";
        mediaUrl = typeof att?.payload?.url === "string" ? att.payload.url : undefined;
        if (!media) unsupported = type || "attachment";
      } else if (m.is_unsupported) {
        unsupported = "unsupported";
      }

      if (tapped) {
        out.push(withAd({ channel, accountId, senderId, messageId, text: tapped, label: typed || undefined }));
      } else if (typed || media || unsupported) {
        out.push(withAd({ channel, accountId, senderId, messageId, text: typed, media, mediaUrl, unsupported }));
      }
    }
  }
  return out;
}

