/**
 * The marketing analysis's AI advice, the pure half: what Claude is shown, the request, and reading
 * its reply. adviceServer.ts makes the call and stores the result on the month doc.
 *
 * WHAT CLAUDE IS SHOWN: the whole-clinic slice of one month (no branches), every line picked field by
 * field so no patient list, name, id or phone can ride along (nor an ad's Meta id: two ads with the
 * same name are told apart as "Name (…123456)", the last 6 digits of each id), each ad flagged
 * `tooEarly` (its days counted from the first day it was seen in this month or any month before), and
 * the totals of the 6 months before. No build time and no day count: the hash of this input decides
 * whether the nightly job asks again, so it changes only when a number (or a too-early flag) does.
 *
 * Server-only (node:crypto). The page imports its types with `import type`.
 */
import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import type { AdLine, CampaignLine, Ladder, MonthAnalysis, SourceLine } from "./analysisTypes";

export type AdviceItem = { ar: string; en: string };

/** Stored on the month doc as `advice`. `writtenAt` is ms; `inputHash` is `adviceHash` of what Claude was shown. */
export type Advice = {
  happened: AdviceItem[];
  actions: AdviceItem[];
  warnings: AdviceItem[];
  model: string;
  writtenAt: number;
  inputHash: string;
};

/** Stored on the month doc as `advicePaused` while the advice cannot be written. */
export type AdvicePaused = "no_key" | "no_credit" | "no_clinic_credits";

/** An ad's people below this, or its days running below `TOO_EARLY_DAYS`: too early to judge. */
export const TOO_EARLY_PEOPLE = 20;
export const TOO_EARLY_DAYS = 14;
/** How many months before this one Claude sees the totals of. */
export const ADVICE_HISTORY_MONTHS = 6;
/** Longest list Claude may write for each part. */
export const ADVICE_LIMITS = { happened: 4, actions: 5, warnings: 5 } as const;

export type AdviceAd = Pick<AdLine, "name" | "firstSeen" | "ladder"> & { tooEarly: boolean };
export type AdviceCampaign = Pick<CampaignLine, "name" | "ladder"> & { ads: AdviceAd[] };
export type AdviceSource = Pick<SourceLine, "source" | "ladder"> & { campaigns: AdviceCampaign[] };
export type AdviceInput = {
  month: string;
  /** false while the month is still running: its numbers are "so far". */
  monthFinished: boolean;
  /** EGP, unless the ad account is in another currency with no rate set. */
  spendCurrency: string;
  metaConnected: boolean;
  totals: Ladder;
  returning: Ladder;
  newPatients: number;
  unknownSource: number;
  sources: AdviceSource[];
  history: Array<{ month: string; totals: Ladder }>;
};

/**
 * Only these fields of a past month are read (adviceServer loads no more): its totals, and its ad
 * lines for the day each ad was first seen. Without `sources`, only this month's first days are known.
 */
export type HistoryMonth = { month: string; all: { totals: Ladder; sources?: SourceLine[] } };

const DAY_MS = 86_400_000;
const dayMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** "2026-12-01" for "2026-11". */
export function nextMonthStart(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

/**
 * Whole days from `firstSeen` to today or the month's end, whichever is earlier. The nightly job runs
 * just after midnight, so today itself holds no data yet and is not counted; a finished month counts
 * through its last day.
 */
function daysRunning(firstSeen: string, month: string, today: string): number {
  const end = today < nextMonthStart(month) ? today : nextMonthStart(month);
  const days = Math.floor((dayMs(end) - dayMs(firstSeen)) / DAY_MS);
  return Number.isFinite(days) && days > 0 ? days : 0;
}

/** Ad key → the earliest day it was seen in any of these months. */
function firstSeenByAd(months: HistoryMonth[]): Map<string, string> {
  const earliest = new Map<string, string>();
  for (const m of months) {
    for (const s of m.all.sources ?? []) {
      for (const c of s.campaigns ?? []) {
        for (const a of c.ads ?? []) {
          const seen = earliest.get(a.key);
          if (a.key && a.firstSeen && (!seen || a.firstSeen < seen)) earliest.set(a.key, a.firstSeen);
        }
      }
    }
  }
  return earliest;
}

/** What Claude is shown for `current` (YYYY-MM) on Cairo day `today`, with the months before it from `history`. */
export function adviceInput(current: MonthAnalysis, history: HistoryMonth[], today: string): AdviceInput {
  const { month } = current;
  const earlier = history.filter((h) => h.month < month);
  // An ad that already ran last month is not new this month: its days count from the first day ever seen.
  const seenBefore = firstSeenByAd(earlier);
  // Ruling 52: no raw ad id is sent; ads that share a name get their id's last 6 digits after it.
  const sameName = new Map<string, number>();
  for (const s of current.all.sources) {
    for (const c of s.campaigns) for (const a of c.ads) sameName.set(a.name, (sameName.get(a.name) ?? 0) + 1);
  }
  const ad = (a: AdLine): AdviceAd => {
    const before = seenBefore.get(a.key);
    const firstSeen = before && (!a.firstSeen || before < a.firstSeen) ? before : a.firstSeen;
    return {
      name: a.adId && (sameName.get(a.name) ?? 0) > 1 ? `${a.name} (…${a.adId.slice(-6)})` : a.name,
      firstSeen,
      ladder: a.ladder,
      tooEarly: a.ladder.people < TOO_EARLY_PEOPLE || daysRunning(firstSeen, month, today) < TOO_EARLY_DAYS,
    };
  };
  const account = current.currency.account?.trim() || null;
  const foreign = account !== null && account.toUpperCase() !== "EGP" && current.currency.rate === null;
  return {
    month,
    monthFinished: today >= nextMonthStart(month),
    spendCurrency: foreign ? account : "EGP",
    metaConnected: current.metaConnected === true,
    totals: current.all.totals,
    returning: current.all.returning,
    newPatients: current.all.newPatients,
    unknownSource: current.all.unknownSource,
    sources: current.all.sources.map((s) => ({
      source: s.source,
      ladder: s.ladder,
      campaigns: s.campaigns.map((c) => ({ name: c.name, ladder: c.ladder, ads: c.ads.map(ad) })),
    })),
    history: earlier
      .sort((a, b) => (a.month < b.month ? -1 : 1))
      .slice(-ADVICE_HISTORY_MONTHS)
      .map((h) => ({ month: h.month, totals: h.all.totals })),
  };
}

/** No people at all (new or returning) and no spend: there is nothing for Claude to say, so no paid call. */
export function nothingToAdvise(input: AdviceInput): boolean {
  const spend = input.totals.spend;
  return input.totals.people === 0 && input.returning.people === 0 && !(spend !== null && spend > 0);
}

/** JSON with every object's keys sorted, so the same numbers always give the same text. */
function sortedJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : sortedJson(x))).join(",")}]`;
  if (v && typeof v === "object") {
    const entries = Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${sortedJson(x)}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** sha256 (hex) of the key-sorted JSON: equal for the same numbers in any key order. */
export function adviceHash(input: object): string {
  return createHash("sha256").update(sortedJson(input)).digest("hex");
}

const ITEM_SCHEMA = {
  type: "object",
  properties: { ar: { type: "string" }, en: { type: "string" } },
  required: ["ar", "en"],
  additionalProperties: false,
};

/**
 * The reply's shape (`output_config.format`). No `maxItems`: the API refuses it ("For 'array' type,
 * property 'maxItems' is not supported", 400) — the prompt asks for 4 / 5 / 5 and `parseAdvice` cuts
 * any longer list.
 */
export const ADVICE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    happened: { type: "array", items: ITEM_SCHEMA },
    actions: { type: "array", items: ITEM_SCHEMA },
    warnings: { type: "array", items: ITEM_SCHEMA },
  },
  required: ["happened", "actions", "warnings"],
  additionalProperties: false,
};

export const ADVICE_SYSTEM_PROMPT = `You are the marketing analyst of one dental clinic in Egypt. You read one month of the clinic's marketing numbers and write short advice for the clinic owner, who is not a marketer.

Write every item twice, with the same meaning: "ar" in Egyptian Arabic, the way an Egyptian clinic owner talks, and "en" in plain English.

The three lists:
- happened: up to 4 items — what happened this month.
- actions: up to 5 items — what to do next. Every action names its ad or source and the number behind it, for example "Braces offer: 20 people, 1 paid".
- warnings: up to 5 items — problems to watch. Leave it empty when there is nothing to warn about.

Rules:
- Use only numbers present in the input. Do not estimate, project or invent any number.
- An ad marked "tooEarly": true has fewer than 20 people or has run fewer than 14 days. Say it is too early to judge that ad; do not advise stopping or growing it.
- A missing cost is "spend": null. Never guess it, and never call an ad cheap or free because its cost is missing.
- "money" is everything those patients paid so far, in EGP — not only this month; it keeps growing as they keep paying.
- Because money is everything a month's people have paid so far, older months have had longer to pay and naturally show more money. Do not call a newer month's lower money a drop for that reason alone.
- Spend is in "spendCurrency". If that is not EGP, do not compare spend with money.
- If "monthFinished" is false the month is still running: its numbers are so far, not a whole month.

How to read the input:
- Each "ladder" counts people who reached each step or a later one: people → talkedBack → booked → came → paid. "hot", "warm" and "cold" are how promising the people looked, not steps.
- "totals" and "sources" hold new people only. "returning" holds people who were already patients; they are not in the totals.
- "sources" go source → campaigns → ads. "Ad not known" holds Meta ads people whose ad is not known. An ad's "firstSeen" is the first day it was seen, this month or before.
- "newPatients" is how many new people became patients; "unknownSource" is how many of them have no source written.
- "history" is the totals of the months before, oldest first.

Keep items short: one idea each, one or two short sentences. No greetings, no headings, no markdown.`;

/** The `messages.create` request for this input (adviceServer sends it; the smoke script checks it). */
export function adviceRequest(model: string, input: AdviceInput) {
  return {
    model,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: { type: "json_schema", schema: ADVICE_SCHEMA } },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: ADVICE_SYSTEM_PROMPT,
    messages: [{ role: "user", content: JSON.stringify(input) }],
  } satisfies Anthropic.Beta.MessageCreateParamsNonStreaming;
}

/** The reply's text: its text blocks joined (thinking and fallback blocks left out). */
export function replyText(message: Pick<Anthropic.Beta.BetaMessage, "content">): string {
  return message.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
}

/** One list of the reply: every item two non-blank strings (trimmed, nothing else kept), cut to `limit`. */
function readList(v: unknown, limit: number): AdviceItem[] | null {
  if (!Array.isArray(v)) return null;
  const items: AdviceItem[] = [];
  for (const raw of v) {
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    const ar = typeof o?.ar === "string" ? o.ar.trim() : "";
    const en = typeof o?.en === "string" ? o.en.trim() : "";
    if (!ar || !en) return null;
    items.push({ ar, en });
  }
  return items.slice(0, limit);
}

/** Claude's reply → the three lists, or null when anything in it is unreadable. */
export function parseAdvice(text: string): Pick<Advice, "happened" | "actions" | "warnings"> | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const o = data as Record<string, unknown>;
  const happened = readList(o.happened, ADVICE_LIMITS.happened);
  const actions = readList(o.actions, ADVICE_LIMITS.actions);
  const warnings = readList(o.warnings, ADVICE_LIMITS.warnings);
  if (!happened || !actions || !warnings) return null;
  return { happened, actions, warnings };
}
