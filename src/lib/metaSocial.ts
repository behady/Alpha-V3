import { adminDb } from "@/lib/firebaseAdmin";
import { parseSocialAddress, socialTextLimit, splitForSocial, type SocialChannel } from "@/lib/socialAddress";

/**
 * Facebook Messenger and Instagram Direct, per clinic.
 *
 * Both go through the clinic's Facebook Page. The Page is already linked to the clinic for lead
 * forms (`meta_pages/{pageId}`: clinicId, pageAccessToken, pageName — see
 * /api/admin/meta-connections); answering messages only adds a switch and the Instagram account
 * that hangs off the same Page:
 *
 *   meta_pages/{pageId}  { …, messaging: true, igUserId?, igUsername? }
 *
 * One send call serves both channels — Instagram messaging runs on the Messenger Platform, so a
 * reply to an Instagram user is the Page's own `/messages` call with their Instagram id.
 *
 * Meta does not charge for these messages. They follow the same 24-hour rule as WhatsApp: a reply
 * is allowed within a day of the person's last message, and there are no templates to reopen a
 * closed chat.
 */

const GRAPH = "https://graph.facebook.com/v23.0";

export interface MetaSocialPage {
  pageId: string;
  clinicId: string;
  pageName: string;
  pageAccessToken: string;
  igUserId: string;
  igUsername: string;
  /** The clinic switched on answering messages. Off: messages are still kept, never answered. */
  messaging: boolean;
}

function pageFromDoc(id: string, d: Record<string, unknown> | undefined): MetaSocialPage | null {
  if (!d || d.enabled === false) return null;
  const clinicId = typeof d.clinicId === "string" ? d.clinicId.trim() : "";
  const pageAccessToken = typeof d.pageAccessToken === "string" ? d.pageAccessToken.trim() : "";
  if (!clinicId || !pageAccessToken) return null;
  return {
    pageId: id,
    clinicId,
    pageName: String(d.pageName || ""),
    pageAccessToken,
    igUserId: typeof d.igUserId === "string" ? d.igUserId : "",
    igUsername: typeof d.igUsername === "string" ? d.igUsername : "",
    messaging: d.messaging === true,
  };
}

type CacheEntry = { page: MetaSocialPage | null; at: number };
const byAccount = new Map<string, CacheEntry>();
const byClinic = new Map<string, CacheEntry>();
const CACHE_MS = 60_000;

/**
 * The Page a webhook delivery belongs to. Messenger names the Page id; Instagram names the
 * Instagram account id, which is found on the Page that owns it.
 */
export async function pageForAccount(channel: SocialChannel, accountId: string): Promise<MetaSocialPage | null> {
  const id = String(accountId || "").trim();
  if (!id) return null;
  const cacheKey = `${channel}:${id}`;
  const hit = byAccount.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.page;

  let page: MetaSocialPage | null = null;
  try {
    if (channel === "facebook") {
      const snap = await adminDb().collection("meta_pages").doc(id).get();
      page = snap.exists ? pageFromDoc(snap.id, snap.data()) : null;
    } else {
      const snap = await adminDb().collection("meta_pages").where("igUserId", "==", id).limit(1).get();
      page = snap.empty ? null : pageFromDoc(snap.docs[0].id, snap.docs[0].data());
    }
  } catch (e) {
    console.warn("pageForAccount: lookup failed", e);
  }
  byAccount.set(cacheKey, { page, at: Date.now() });
  return page;
}

/** The clinic's Page with messaging switched on, or null — what every send goes through. */
export async function loadMetaSocialPage(clinicId: string, opts?: { includeOff?: boolean; fresh?: boolean }): Promise<MetaSocialPage | null> {
  const cid = String(clinicId || "").trim();
  if (!cid) return null;
  const cacheKey = `${cid}:${opts?.includeOff ? "all" : "on"}`;
  const hit = byClinic.get(cacheKey);
  if (!opts?.fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.page;

  let page: MetaSocialPage | null = null;
  try {
    const snap = await adminDb().collection("meta_pages").where("clinicId", "==", cid).limit(5).get();
    const pages = snap.docs.map((d) => pageFromDoc(d.id, d.data())).filter((p): p is MetaSocialPage => !!p);
    page = pages.find((p) => p.messaging) || (opts?.includeOff ? pages[0] || null : null);
  } catch (e) {
    console.warn("loadMetaSocialPage: read failed", e);
  }
  byClinic.set(cacheKey, { page, at: Date.now() });
  return page;
}

export function clearMetaSocialCache(): void {
  byAccount.clear();
  byClinic.clear();
}

export interface SocialSendResult {
  ok: boolean;
  messageId?: string;
  error?: string;
  /** Meta's error code: 10 / subcode 2018278 = outside the 24-hour window. */
  code?: number;
}

async function postMessage(page: MetaSocialPage, payload: Record<string, unknown>): Promise<SocialSendResult> {
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(page.pageId)}/messages?access_token=${encodeURIComponent(page.pageAccessToken)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as { message_id?: string; error?: { message?: string; code?: number; error_subcode?: number } };
    if (!res.ok || body.error) {
      return { ok: false, error: body.error?.message || `HTTP ${res.status}`, code: body.error?.code };
    }
    return { ok: true, messageId: body.message_id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send_failed" };
  }
}

/** Buttons the person can tap — Meta calls them quick replies. Up to 13, 20 characters each. */
export interface SocialQuickReply {
  id: string;
  title: string;
}

const clip = (v: string, n: number) => (v.length > n ? v.slice(0, n - 1) + "…" : v);

/**
 * Send text to a `fb:` / `ig:` address. A text longer than the channel allows goes as several
 * messages; quick replies ride on the last one, where they belong. Returns the last message's id.
 */
export async function sendSocialText(args: {
  page: MetaSocialPage;
  to: string;
  text: string;
  quickReplies?: SocialQuickReply[];
}): Promise<SocialSendResult> {
  const target = parseSocialAddress(args.to);
  if (!target) return { ok: false, error: "not_a_social_address" };
  const parts = splitForSocial(args.text, socialTextLimit(target.channel));
  if (parts.length === 0) return { ok: false, error: "empty_text" };

  let last: SocialSendResult = { ok: false, error: "nothing_sent" };
  for (let i = 0; i < parts.length; i++) {
    const message: Record<string, unknown> = { text: parts[i] };
    const isLast = i === parts.length - 1;
    if (isLast && args.quickReplies?.length) {
      message.quick_replies = args.quickReplies.slice(0, 13).map((q) => ({
        content_type: "text",
        title: clip(q.title.trim() || q.id, 20),
        payload: q.id.slice(0, 1000),
      }));
    }
    last = await postMessage(args.page, { recipient: { id: target.id }, messaging_type: "RESPONSE", message });
    if (!last.ok) return last;
  }
  return last;
}

/** A photo, file, voice note or video, by a link Meta fetches. */
export async function sendSocialAttachment(args: {
  page: MetaSocialPage;
  to: string;
  kind: "image" | "video" | "audio" | "document";
  url: string;
}): Promise<SocialSendResult> {
  const target = parseSocialAddress(args.to);
  if (!target) return { ok: false, error: "not_a_social_address" };
  const type = args.kind === "document" ? "file" : args.kind;
  return postMessage(args.page, {
    recipient: { id: target.id },
    messaging_type: "RESPONSE",
    message: { attachment: { type, payload: { url: args.url, is_reusable: false } } },
  });
}

/** "Seen" and "typing…" the moment a message lands. Best effort; never throws. */
export async function sendSocialTyping(page: MetaSocialPage, to: string): Promise<void> {
  const target = parseSocialAddress(to);
  if (!target) return;
  for (const action of ["mark_seen", "typing_on"]) {
    await postMessage(page, { recipient: { id: target.id }, sender_action: action }).catch(() => undefined);
  }
}

/** The person's name (and Instagram username), for the chat list. Empty strings when Meta says no. */
export async function fetchSocialProfile(page: MetaSocialPage, to: string): Promise<{ name: string; username: string }> {
  const target = parseSocialAddress(to);
  if (!target) return { name: "", username: "" };
  const fields = target.channel === "instagram" ? "name,username" : "first_name,last_name";
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(target.id)}?fields=${fields}&access_token=${encodeURIComponent(page.pageAccessToken)}`);
    const d = (await res.json().catch(() => ({}))) as { name?: string; username?: string; first_name?: string; last_name?: string };
    if (!res.ok) return { name: "", username: "" };
    const name = (d.name || [d.first_name, d.last_name].filter(Boolean).join(" ")).trim().slice(0, 80);
    return { name, username: String(d.username || "").trim().slice(0, 80) };
  } catch {
    return { name: "", username: "" };
  }
}

/** Download a file a person sent (Meta gives a short-lived link). Null on any failure. */
export async function fetchSocialMedia(url: string, maxBytes = 20 * 1024 * 1024): Promise<{ bytes: Buffer; mime: string } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > maxBytes) return null;
    return { bytes, mime: res.headers.get("content-type") || "application/octet-stream" };
  } catch {
    return null;
  }
}
