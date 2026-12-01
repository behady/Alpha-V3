/**
 * Where a new patient came from: a clinic source ("Walk-in") or a Meta ad. Pure helpers, no I/O.
 *
 * A patient stores `referral` (always) and `referralAd` (only when an ad is known). Optional fields
 * are left out, never set to undefined: Firestore rejects an undefined value and kills the write.
 */
import { normalizeToE164AssumingCountry } from "../phoneNumber";

export type ReferralAd = { id?: string; name: string; campaignName?: string };
/** `lastSeen` is YYYY-MM-DD. `id` is the Meta ad id, or `name:<name>` when only a name is known. */
export type AdSource = { id: string; name: string; lastSeen: string };
export type SourceFields = { referral: string; referralAd?: ReferralAd };

export const META_ADS_SOURCE = "Meta ads";
export const WHATSAPP_SOURCE = "WhatsApp";
export const AD_OPTION_PREFIX = "ad:";

type LeadMeta = { adName?: string | null; adId?: string | null; sourceId?: string | null; campaignName?: string | null };
type ChatAd = { headline?: string; sourceId?: string } | null | undefined;

const clean = (v: string | null | undefined): string => (typeof v === "string" ? v.trim() : "");

/** The ad's headline; with none, "Ad …" plus the last six digits of its id; with nothing, "Ad". */
export function adDisplayName(name: string | null | undefined, id: string | null | undefined): string {
  const n = clean(name);
  if (n) return n;
  const i = clean(id);
  return i ? `Ad …${i.slice(-6)}` : "Ad";
}

export function adSourceLabel(name: string, isAr: boolean): string {
  return isAr ? `إعلان: ${name}` : `Ad: ${name}`;
}

export function adOptionValue(ad: { id?: string; name: string }): string {
  return AD_OPTION_PREFIX + (ad.id || "name:" + ad.name);
}

function makeAd(id: string, name: string, campaignName?: string): ReferralAd {
  const ad: ReferralAd = { name };
  if (id) ad.id = id;
  if (campaignName) ad.campaignName = campaignName;
  return ad;
}

/** The two fields a patient stores for a picked source option. */
export function sourceFields(choice: string, ads: AdSource[]): SourceFields {
  if (!choice.startsWith(AD_OPTION_PREFIX)) return { referral: choice };
  const key = choice.slice(AD_OPTION_PREFIX.length);
  const known = ads.find((a) => a.id === key);
  if (known) {
    return { referral: META_ADS_SOURCE, referralAd: makeAd(known.id.startsWith("name:") ? "" : known.id, known.name) };
  }
  if (key.startsWith("name:")) return { referral: META_ADS_SOURCE, referralAd: makeAd("", key.slice(5)) };
  return { referral: META_ADS_SOURCE, referralAd: makeAd(key, adDisplayName("", key)) };
}

/**
 * The option the edit screen should re-select for a stored patient. Always text: an old import may
 * have stored a number as the referral.
 */
export function optionValueFor(referral: string | undefined, referralAd: ReferralAd | undefined): string {
  if (referral === META_ADS_SOURCE && referralAd && (clean(referralAd.name) || clean(referralAd.id))) {
    return adOptionValue({ id: clean(referralAd.id) || undefined, name: referralAd.name });
  }
  return String(referral ?? "");
}

function chatAdFields(ad: ChatAd): SourceFields | null {
  const id = clean(ad?.sourceId);
  const headline = clean(ad?.headline);
  if (!id && !headline) return null;
  return { referral: META_ADS_SOURCE, referralAd: makeAd(id, adDisplayName(headline, id)) };
}

export function sourceForBotPatient(conv: { ad?: ChatAd } | null): SourceFields {
  return chatAdFields(conv?.ad) ?? { referral: WHATSAPP_SOURCE };
}

export function sourceForLead(lead: { source: string; meta?: LeadMeta | null }): SourceFields {
  const meta = lead.meta;
  const id = clean(meta?.adId) || clean(meta?.sourceId);
  const headline = clean(meta?.adName);
  if (lead.source !== META_ADS_SOURCE || (!id && !headline)) return { referral: lead.source };
  return {
    referral: META_ADS_SOURCE,
    referralAd: makeAd(id, adDisplayName(headline, id), clean(meta?.campaignName)),
  };
}

function dayMinus(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Distinct ads seen in the last `days` days, newest first. */
export function buildAdSources(
  seen: Array<{ id?: string | null; name?: string | null; day: string }>,
  today: string,
  days = 60,
): AdSource[] {
  const cutoff = dayMinus(today, days);
  const byId = new Map<string, AdSource>();
  for (const s of seen) {
    const id = clean(s.id);
    const name = clean(s.name);
    const key = id || (name ? "name:" + name : "");
    if (!key || !s.day || s.day < cutoff) continue;
    const prev = byId.get(key);
    if (!prev || s.day > prev.lastSeen) {
      byId.set(key, { id: key, name: adDisplayName(name || prev?.name, id), lastSeen: s.day });
    }
  }
  return [...byId.values()].sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0));
}

/** The shapes one number is stored in: +20…, 20…, 0… (de-duplicated, at most 3). */
export function phoneVariants(raw: string): string[] {
  const e164 = normalizeToE164AssumingCountry(raw);
  if (!e164) return [];
  const digits = e164.slice(1);
  const out = [e164, digits];
  if (digits.startsWith("20")) out.push("0" + digits.slice(2));
  return [...new Set(out)].slice(0, 3);
}

/** A best guess of a patient's source from their chat and leads: chat ad first, else the earliest lead. */
export function sourceHint(
  conv: { ad?: ChatAd } | null,
  leads: Array<{ source: string; meta?: LeadMeta | null; createdAtMs: number }>,
): SourceFields | null {
  const fromChat = chatAdFields(conv?.ad);
  if (fromChat) return fromChat;
  if (!leads.length) return null;
  const first = leads.reduce((a, b) => (b.createdAtMs < a.createdAtMs ? b : a));
  return sourceForLead(first);
}

/**
 * What the phone shortcut does with a hint: fill the select and say why, but only while no source is
 * chosen yet (a person's own choice is never overwritten). `null` = change nothing.
 */
export function applySourceHint(
  current: string,
  hint: SourceFields | null,
  isAr: boolean,
): { value: string; hintText: string } | null {
  if (current !== "" || !hint) return null;
  const value = optionValueFor(hint.referral, hint.referralAd);
  if (!value) return null;
  const ad = hint.referral === META_ADS_SOURCE ? hint.referralAd : undefined;
  const name = ad ? adDisplayName(ad.name, ad.id) : hint.referral;
  const hintText = ad ? (isAr ? `من إعلان: ${name}` : `From ad: ${name}`) : isAr ? `من العميل المحتمل: ${name}` : `From the lead: ${name}`;
  return { value, hintText };
}
