/**
 * A patient writing from Facebook Messenger or Instagram Direct.
 *
 * Neither channel ever shares a phone number. Meta names the sender by a page-scoped id (PSID on
 * Messenger, IGSID on Instagram): a long string of digits that reaches this one person from this
 * one page, and nothing else. So the address the rest of the system carries is the id with its
 * channel in front of it — `fb:1234…` or `ig:5678…` — and the conversation key swaps the colon
 * for an underscore, the same way WhatsApp's hidden senders get `uid_` and `lid_`.
 *
 * The prefix is the whole point: the digits inside are NOT a phone number. Putting them through
 * the phone reduction could land a stranger's Messenger chat on a real patient's WhatsApp thread.
 *
 * Pure, no imports: the webhook, the senders, the chat key, the screen and the tests read it.
 */

export type SocialChannel = "facebook" | "instagram";

const ADDRESS = /^(fb|ig):(\d{5,40})$/;
const KEY = /^(fb|ig)_(\d{5,40})$/;

export function socialAddress(channel: SocialChannel, id: string): string {
  const digits = String(id || "").replace(/\D/g, "");
  return digits ? `${channel === "instagram" ? "ig" : "fb"}:${digits}` : "";
}

/** `fb:123` or the stored key `fb_123` → its channel and Meta's id for the person. */
export function parseSocialAddress(value: unknown): { channel: SocialChannel; id: string } | null {
  if (typeof value !== "string") return null;
  const s = value.trim();
  const m = ADDRESS.exec(s) || KEY.exec(s);
  if (!m) return null;
  return { channel: m[1] === "ig" ? "instagram" : "facebook", id: m[2] };
}

export function isSocialAddress(value: unknown): boolean {
  return parseSocialAddress(value) !== null;
}

/** The conversation key for a social address (or key), or "" when the value is not one. */
export function socialKey(value: string): string {
  const p = parseSocialAddress(value);
  return p ? `${p.channel === "instagram" ? "ig" : "fb"}_${p.id}` : "";
}

/** What a list row shows when the chat has no name yet. */
export function socialChannelLabel(channel: SocialChannel, isAr: boolean): string {
  if (channel === "instagram") return isAr ? "إنستجرام" : "Instagram";
  return isAr ? "فيسبوك ماسنجر" : "Facebook Messenger";
}

/**
 * The longest text one message may carry: Messenger takes 2000 characters, Instagram 1000.
 * A longer reply is cut into pieces at line breaks rather than rejected whole.
 */
export function socialTextLimit(channel: SocialChannel): number {
  return channel === "instagram" ? 1000 : 2000;
}

export function splitForSocial(text: string, limit: number): string[] {
  const clean = String(text || "").trim();
  if (clean.length <= limit) return clean ? [clean] : [];
  const out: string[] = [];
  let rest = clean;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit * 0.5) cut = limit;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}
