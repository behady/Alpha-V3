/**
 * The AI half of the WhatsApp weekly report: what people asked about, what worried them, what
 * turned them away, and a few tips. The model reads the week's chats; this file decides — in code
 * — what of its answer the owner is shown. A quote must really be in that chat, in the patient's
 * own words; an item with nothing to show for itself is dropped; counts can't exceed the chats read.
 *
 * The model never sees a chat id, a patient id, a name or a phone number: chats are numbered #1…#n
 * and long digit runs are masked.
 *
 * Pure. No React, no database.
 */

import { moneyFigures } from "@/lib/botPro/checks";
import { strayDrugNames } from "@/lib/bot/drugGuard";
import type { ReportChat } from "@/lib/whatsappReport/counts";

export type InsightQuote = { chatId: string; quote: string };
export type InsightItem = { label: string; count: number; chatIds: string[]; quotes: InsightQuote[] };
export type InsightTip = { text: string; chatIds: string[] };
export type Insights = { services: InsightItem[]; worries: InsightItem[]; turnOffs: InsightItem[]; tips: InsightTip[] };

export const LIST_MAX = 5;
export const TIPS_MAX = 3;
export const QUOTES_PER_ITEM = 2;
export const LABEL_MAX = 60;
export const TIP_MAX = 200;
export const QUOTE_MAX = 160;
const LINE_MAX = 400;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const str = (v: unknown): string => (typeof v === "string" ? squash(v) : "");

/** A chat line as the model sees it: phone-like digit runs masked, cut to 400 characters. */
export function maskLine(text: string): string {
  return squash(text).replace(/[0-9٠-٩+][0-9٠-٩ \-]{5,}[0-9٠-٩]/g, (m) => ((m.match(/[0-9٠-٩]/g) || []).length >= 7 ? "###" : m)).slice(0, LINE_MAX);
}

/** The report's answer allowance. Thinking counts against it: 200 chats overran 8,000. */
export const INSIGHT_MAX_TOKENS = 20_000;

/** `span` names what the chats cover: one week, or one part of a month read in parts. */
export function insightPrompt(chats: readonly ReportChat[], clinicName: string, span = "one week"): string {
  const blocks = chats.map((c, i) => {
    const lines = c.lines.map((l) => `${l.by === "patient" ? "patient" : "clinic"}: ${maskLine(l.text)}`).join("\n");
    return `#${i + 1}\n${lines}`;
  });
  return [
    `You are reading ${span} of WhatsApp chats between patients and the dental clinic "${clinicName}" in Egypt.`,
    "Patients write in Egyptian Arabic, often slang, sometimes Franco-Arabic. \"clinic\" lines are the clinic's bot or staff.",
    "",
    "Find, from the PATIENTS' side only:",
    "- services: the dental services people asked about (implants, braces, whitening, cleaning, fillings, root canal, crowns, check-up…).",
    "- worries: what made people hesitate or worry (price, pain, number of visits, time off work, safety, doctor's gender…).",
    "- turnOffs: what made people leave or refuse (too far / no branch near them, price too high, no suitable time, slow reply…).",
    "- tips: 2 or 3 short practical things the clinic could change next time, each based on several chats. No prices, no medicine names.",
    "",
    "Rules:",
    "- Labels: short Egyptian Arabic, at most 6 words. Tips: one Egyptian Arabic sentence.",
    "- count = how many different chats show it. chats = up to 10 example chat numbers (#n) that show it, not all of them.",
    "- quotes: up to 2 per item, copied EXACTLY from a patient line of that chat (a short part of the line is fine). Never quote a clinic line. Never rephrase.",
    "- At most 5 items per list, most common first. Leave a list empty rather than guess.",
    "",
    "Chats:",
    ...blocks,
  ].join("\n");
}

const itemSchema = {
  type: "object",
  properties: {
    label: { type: "string" },
    count: { type: "integer" },
    chats: { type: "array", items: { type: "integer" } },
    quotes: {
      type: "array",
      items: {
        type: "object",
        properties: { chat: { type: "integer" }, quote: { type: "string" } },
        required: ["chat", "quote"],
        additionalProperties: false,
      },
    },
  },
  required: ["label", "count", "chats", "quotes"],
  additionalProperties: false,
};

export const INSIGHT_SCHEMA = {
  type: "object",
  properties: {
    services: { type: "array", items: itemSchema },
    worries: { type: "array", items: itemSchema },
    turnOffs: { type: "array", items: itemSchema },
    tips: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, chats: { type: "array", items: { type: "integer" } } },
        required: ["text", "chats"],
        additionalProperties: false,
      },
    },
  },
  required: ["services", "worries", "turnOffs", "tips"],
  additionalProperties: false,
};

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function vetInsights(raw: unknown, chats: readonly ReportChat[]): Insights {
  const root = obj(raw);
  const idOf = (n: unknown): string | null => {
    const i = typeof n === "number" && Number.isInteger(n) ? n - 1 : -1;
    return i >= 0 && i < chats.length ? chats[i].chatId : null;
  };
  const ids = (v: unknown) => [...new Set(arr(v).map(idOf).filter((x): x is string => x !== null))];
  const patientSaid = (chatId: string, quote: string) => {
    const chat = chats.find((c) => c.chatId === chatId);
    return Boolean(chat?.lines.some((l) => l.by === "patient" && (squash(l.text).includes(quote) || maskLine(l.text).includes(quote))));
  };

  const items = (v: unknown, needQuote: boolean): InsightItem[] => {
    const out: InsightItem[] = [];
    for (const it of arr(v)) {
      const r = obj(it);
      const label = str(r.label).slice(0, LABEL_MAX);
      if (!label) continue;
      const quotes: InsightQuote[] = [];
      for (const q of arr(r.quotes)) {
        const qr = obj(q);
        const chatId = idOf(qr.chat);
        const quote = str(qr.quote);
        if (!chatId || !quote || quote.length > QUOTE_MAX || !patientSaid(chatId, quote)) continue;
        if (quotes.length < QUOTES_PER_ITEM) quotes.push({ chatId, quote });
      }
      const chatIds = [...new Set([...ids(r.chats), ...quotes.map((q) => q.chatId)])];
      if (needQuote ? quotes.length === 0 : chatIds.length === 0) continue;
      const claimed = typeof r.count === "number" && Number.isFinite(r.count) ? Math.round(r.count) : 0;
      const count = Math.min(Math.max(claimed, chatIds.length), chats.length);
      out.push({ label, count, chatIds, quotes });
    }
    return out.sort((a, b) => b.count - a.count).slice(0, LIST_MAX);
  };

  const tips: InsightTip[] = [];
  for (const t of arr(root.tips)) {
    const r = obj(t);
    const text = str(r.text);
    if (!text || text.length > TIP_MAX) continue;
    if (moneyFigures(text).length || strayDrugNames(text, "").length) continue;
    const chatIds = ids(r.chats);
    if (!chatIds.length) continue;
    tips.push({ text, chatIds });
  }

  return {
    services: items(root.services, false),
    worries: items(root.worries, true),
    turnOffs: items(root.turnOffs, true),
    tips: tips.slice(0, TIPS_MAX),
  };
}

// --- a month: read in parts, then one merged answer ------------------------------------------
//
// A busy month is too many chats for one read, so each part is read (and vetted) on its own. The
// merge call only groups the parts' items: it names which numbered items belong together and words
// a label. Counts are summed, quotes and chats are taken from the parts, all in code — so nothing the
// merge says can invent a number, a quote or a chat.

const LISTS = ["services", "worries", "turnOffs"] as const;
type ListName = (typeof LISTS)[number];

const flat = (parts: readonly Insights[], list: ListName) => parts.flatMap((p) => p[list]);
const flatTips = (parts: readonly Insights[]) => parts.flatMap((p) => p.tips);

export function mergePrompt(parts: readonly Insights[]): string {
  const block = (list: ListName) =>
    flat(parts, list)
      .map((it, i) => `${i + 1}. ${it.label} (${it.count} chats)${it.quotes.length ? ` — e.g. ${it.quotes.map((q) => `«${maskLine(q.quote)}»`).join(" ")}` : ""}`)
      .join("\n") || "(none)";
  const tips = flatTips(parts).map((t) => `- ${t.text}`).join("\n") || "(none)";
  return [
    "A dental clinic in Egypt had one month of WhatsApp chats with patients. The month was read in parts;",
    "below are each part's findings, numbered per list. Merge them into one answer for the whole month.",
    "",
    "Rules:",
    "- In each list, group the numbered items that mean the same thing (e.g. «زراعة» and «زرع أسنان»).",
    "  For each group give a short Egyptian Arabic label (at most 6 words) and `from` = the item numbers of THAT list.",
    "  Use each number at most once. At most 5 groups per list, the biggest first. Never invent an item.",
    "- tips: 2 or 3 short practical Egyptian Arabic sentences for next month, based on the merged lists.",
    "  `from` = the item numbers each tip rests on, per list. No prices, no medicine names.",
    "",
    "services (what people asked about):",
    block("services"),
    "",
    "worries (what made them hesitate):",
    block("worries"),
    "",
    "turnOffs (what made them leave):",
    block("turnOffs"),
    "",
    "tips the parts suggested:",
    tips,
  ].join("\n");
}

const groupSchema = {
  type: "object",
  properties: { label: { type: "string" }, from: { type: "array", items: { type: "integer" } } },
  required: ["label", "from"],
  additionalProperties: false,
};
const ints = { type: "array", items: { type: "integer" } };

export const MERGE_SCHEMA = {
  type: "object",
  properties: {
    services: { type: "array", items: groupSchema },
    worries: { type: "array", items: groupSchema },
    turnOffs: { type: "array", items: groupSchema },
    tips: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          from: { type: "object", properties: { services: ints, worries: ints, turnOffs: ints }, required: ["services", "worries", "turnOffs"], additionalProperties: false },
        },
        required: ["text", "from"],
        additionalProperties: false,
      },
    },
  },
  required: ["services", "worries", "turnOffs", "tips"],
  additionalProperties: false,
};

const uniq = <T,>(xs: T[]) => [...new Set(xs)];

function combine(label: string, sources: InsightItem[]): InsightItem {
  const quotes: InsightQuote[] = [];
  for (const q of sources.flatMap((x) => x.quotes)) if (quotes.length < QUOTES_PER_ITEM && !quotes.some((y) => y.chatId === q.chatId || y.quote === q.quote)) quotes.push(q);
  return { label, count: sources.reduce((n, x) => n + x.count, 0), chatIds: uniq(sources.flatMap((x) => x.chatIds)), quotes };
}

const tipOk = (text: string) => Boolean(text) && text.length <= TIP_MAX && !moneyFigures(text).length && !strayDrugNames(text, "").length;

/** The parts' items, grouped by the merge answer; or, with no usable answer, by identical label. */
export function mergeInsights(raw: unknown, parts: readonly Insights[]): Insights {
  const root = obj(raw);
  const answered = LISTS.some((l) => arr(root[l]).length > 0);
  const out: Insights = { services: [], worries: [], turnOffs: [], tips: [] };

  for (const list of LISTS) {
    const items = flat(parts, list);
    const groups: InsightItem[] = [];
    if (answered) {
      const used = new Set<number>();
      for (const g of arr(root[list])) {
        const r = obj(g);
        const label = str(r.label).slice(0, LABEL_MAX);
        const idx = arr(r.from).filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= items.length && !used.has(n));
        idx.forEach((n) => used.add(n));
        const sources = idx.map((n) => items[n - 1]);
        if (!label || !sources.length) continue;
        groups.push(combine(label, sources));
      }
    } else {
      const byLabel = new Map<string, InsightItem[]>();
      for (const it of items) byLabel.set(it.label, [...(byLabel.get(it.label) || []), it]);
      for (const [label, sources] of byLabel) groups.push(combine(label, sources));
    }
    out[list] = groups.filter((g) => list === "services" || g.quotes.length > 0).sort((a, b) => b.count - a.count).slice(0, LIST_MAX);
  }

  if (answered) {
    for (const t of arr(root.tips)) {
      const r = obj(t);
      const text = str(r.text);
      if (!tipOk(text)) continue;
      const from = obj(r.from);
      const chatIds = uniq(LISTS.flatMap((list) => arr(from[list]).flatMap((n) => {
        const it = typeof n === "number" ? flat(parts, list)[n - 1] : undefined;
        return it ? it.chatIds : [];
      })));
      if (chatIds.length) out.tips.push({ text, chatIds });
    }
  } else {
    out.tips = flatTips(parts).filter((t) => tipOk(t.text) && t.chatIds.length);
  }
  out.tips = out.tips.slice(0, TIPS_MAX);
  return out;
}
