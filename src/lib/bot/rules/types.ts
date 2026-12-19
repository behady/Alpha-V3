/**
 * The Bot rules page: what the owner tells both WhatsApp brains, in one place.
 *
 * Facts and ready replies stay where they always were (settings/whatsapp.botFacts and
 * .botScripts); this doc holds what used to be scattered over the brief, the coaching box and the
 * learned Pro layer — offers with an end date, always-do lines, never-say phrases, when to send the
 * chat to the team, the tone and how prices are said.
 *
 * `cleanRules` is the one gate every read and write passes: lines are trimmed, deduplicated and
 * capped, and whatever did not fit is returned in `overflow` so the page can show it instead of
 * losing it silently. Nothing it returns holds `undefined` (Firestore rejects the write).
 */

export interface BotOffer {
  id: string;
  text: string;
  price?: string;
  /** YYYY-MM-DD, Cairo. The offer is active through this day. */
  endsOn: string;
  /** Messages sent as separate bubbles when a campaign chat starts while this offer runs. */
  welcome?: string[];
}

export type RulesTone = "warm" | "formal";
export type RulesPrices = "ranges" | "exact" | "consult";

export interface BotRules {
  offers: BotOffer[];
  alwaysDo: string[];
  neverSay: string[];
  handoffWhen: string[];
  tone: RulesTone;
  prices: RulesPrices;
  updatedAtMs?: number;
  updatedBy?: string;
}

export const RULE_LIMITS = {
  offers: 5,
  alwaysDo: { n: 15, chars: 200 },
  neverSay: { n: 20, chars: 120 },
  handoffWhen: { n: 10, chars: 200 },
  offerText: 500,
  // MAX_BUBBLES (lib/bot/bubbles) is 4: a fifth welcome line would be glued onto the fourth.
  welcome: { n: 4, chars: 1000 },
} as const;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Trimmed, unique, non-empty lines; too-long lines and lines past `n` go to overflow. */
function cleanLines(raw: unknown, limit: { n: number; chars: number }, overflow: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of Array.isArray(raw) ? raw : []) {
    const line = str(v);
    if (!line || seen.has(line)) continue;
    seen.add(line);
    if (line.length > limit.chars || out.length >= limit.n) {
      overflow.push(line);
      continue;
    }
    out.push(line);
  }
  return out;
}

function cleanOffer(raw: unknown, index: number): BotOffer | null {
  if (!isRecord(raw)) return null;
  const text = str(raw.text).slice(0, RULE_LIMITS.offerText).trim();
  const endsOn = str(raw.endsOn);
  if (!text || !DATE_KEY.test(endsOn)) return null;
  const offer: BotOffer = { id: str(raw.id) || `offer-${index + 1}`, text, endsOn };
  const price = str(raw.price);
  if (price) offer.price = price.slice(0, 60);
  const welcome = (Array.isArray(raw.welcome) ? raw.welcome : [])
    .map(str)
    .filter(Boolean)
    .map((w) => w.slice(0, RULE_LIMITS.welcome.chars))
    .slice(0, RULE_LIMITS.welcome.n);
  if (welcome.length) offer.welcome = welcome;
  return offer;
}

export function cleanRules(raw: unknown): { rules: BotRules; overflow: string[] } {
  const r = isRecord(raw) ? raw : {};
  const overflow: string[] = [];

  const offers: BotOffer[] = [];
  (Array.isArray(r.offers) ? r.offers : []).forEach((o, i) => {
    const offer = cleanOffer(o, i);
    if (!offer) return;
    if (offers.length >= RULE_LIMITS.offers) overflow.push(offer.text);
    else offers.push(offer);
  });

  const rules: BotRules = {
    offers,
    alwaysDo: cleanLines(r.alwaysDo, RULE_LIMITS.alwaysDo, overflow),
    neverSay: cleanLines(r.neverSay, RULE_LIMITS.neverSay, overflow),
    handoffWhen: cleanLines(r.handoffWhen, RULE_LIMITS.handoffWhen, overflow),
    tone: r.tone === "formal" ? "formal" : "warm",
    prices: r.prices === "exact" || r.prices === "consult" ? r.prices : "ranges",
  };
  if (typeof r.updatedAtMs === "number" && Number.isFinite(r.updatedAtMs)) rules.updatedAtMs = r.updatedAtMs;
  const by = str(r.updatedBy);
  if (by) rules.updatedBy = by;
  return { rules, overflow };
}
