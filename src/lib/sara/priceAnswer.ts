import { foldName } from "./patientFile";
import { serviceMenuFilter } from "../serviceMenu";
import { STANDARD_LIST_ID, type PriceList } from "../priceLists";
import { rankTreatments } from "./treatmentSearch";

/**
 * What a treatment costs, on the standard list and on every other list: a company's (insurer's)
 * list or a plain named list such as "VIP".
 *
 * A service carries its standard price and a price per list it was priced on; a company (payer)
 * points at one list. A list can also hold treatments of its OWN (`listId` on the service), hide
 * shared ones, or offer only what was priced on it — the same rules every chair-side picker runs
 * (`serviceMenu.ts`), so Sara never quotes a treatment the list does not offer.
 *
 * 2026-12-15: the list was looked up only through a company, so a list with no company behind it
 * ("VIP") did not exist for Sara, and she told the owner there was no such list while it sat on
 * the screen. Now a name is matched against companies AND lists, and every answer names the lists.
 */

type Row = Record<string, unknown>;

export type PriceLine = {
  service: string;
  /** The standard (clinic) price, or null for a treatment that exists on one list only. */
  standard: number | null;
  /** The company or list asked about, when one was. */
  company: string;
  /** The price on the list asked about, or null when it is not priced there. */
  companyPrice: number | null;
  /** The list asked about has no price of its own for it, so it is charged the standard price. */
  sameAsStandard?: boolean;
  /** The one list this treatment belongs to, when it is not on the standard menu. */
  onlyOnList?: string;
  otherLists: { list: string; price: number }[];
};

export type PriceAnswer = {
  matches: PriceLine[];
  companyFound: boolean;
  companies: string[];
  /** Every price list the clinic has, by name. */
  lists: string[];
  /** The list asked about, by name, when one was matched. */
  listAsked: string;
  /** The whole list was asked for (no treatment named). */
  wholeList: boolean;
  /** Nothing is named exactly that: these are the closest by meaning. */
  closestOnly: boolean;
  /** How many treatments matched before the cap. */
  total: number;
  note: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A word as the person may say it: "الحشو" for "حشو", "crowns" for "crown". */
function wordVariants(w: string): string[] {
  const out = [w];
  if (w.length > 3 && w.endsWith("s")) out.push(w.slice(0, -1));
  if (w.length > 3 && w.startsWith("ال")) out.push(w.slice(2));
  if (w.length > 4 && (w.endsWith("ات") || w.endsWith("ين"))) out.push(w.slice(0, -2));
  return out;
}

/** Every word asked for is in the name; a plural or "ال" the list does not use still finds it. */
export function nameMatches(name: string, query: string): boolean {
  const hay = foldName(name);
  const words = foldName(query).split(" ").filter(Boolean);
  return words.length > 0 && words.every((w) => wordVariants(w).some((v) => hay.includes(v)));
}

/** "Everything", "all", "كل" — the person wants the whole list, not one treatment. */
const ALL_WORDS = new Set(["all", "everything", "list", "prices", "كل", "الكل", "كله", "كلها", "الاسعار", "اسعار", "القائمه", "قائمه"]);
function asksForAll(query: string): boolean {
  const words = foldName(query).split(" ").filter(Boolean);
  return words.length === 0 || words.every((w) => ALL_WORDS.has(w));
}

/** The list a name points at: exact name first, then a name that contains it, then one it contains. */
function findList(lists: readonly PriceList[], asked: string): PriceList | undefined {
  const q = foldName(asked);
  if (!q) return undefined;
  const names = (l: PriceList) => [l.name, l.nameAr || "", l.id].map((n) => foldName(n)).filter(Boolean);
  return (
    lists.find((l) => names(l).some((n) => n === q)) ||
    lists.find((l) => names(l).some((n) => n.includes(q))) ||
    lists.find((l) => names(l).some((n) => n.length > 2 && q.includes(n)))
  );
}

const MAX_LINES = 60;

export function buildPriceAnswer(args: {
  services: readonly Row[];
  lists: readonly PriceList[];
  payers: readonly { id: string; name: string; priceListId?: string; format?: string }[];
  service: string;
  company?: string;
}): PriceAnswer {
  const lists = args.lists;
  const listById = new Map(lists.map((l) => [l.id, l]));
  const payerOfList = (id: string) => args.payers.find((p) => p.priceListId === id);
  const listLabel = (id: string) => listById.get(id)?.name || payerOfList(id)?.name || "Another list";

  const asked = text(args.company);
  const askedLow = asked.toLowerCase();
  // A company first (its list is what it is charged), then a list by its own name.
  let payer = askedLow ? args.payers.find((p) => p.id !== "private" && (p.name.toLowerCase().includes(askedLow) || p.id.toLowerCase().includes(askedLow))) : undefined;
  let list: PriceList | undefined;
  if (payer) list = payer.priceListId ? listById.get(payer.priceListId) : undefined;
  else if (asked) {
    list = findList(lists, asked);
    if (list) payer = payerOfList(list.id);
  }
  const targetId = payer?.priceListId || list?.id || "";
  const targetName = list?.name || payer?.name || "";
  const isStandard = targetId === STANDARD_LIST_ID;
  // A company's list, or a list that offers only what was priced on it: no price there = not priced.
  // A plain list of the older kind charges the standard price for a treatment it has no price for.
  const needsOwnPrice = !!payer || list?.ownMenuOnly === true || (!!targetId && !list);

  const offered = targetId && list ? serviceMenuFilter(lists, [], targetId) : null;
  const onStandardMenu = serviceMenuFilter(lists, [], STANDARD_LIST_ID);
  const wholeList = !!targetId && asksForAll(args.service);

  const onList = args.services.filter((s) => !offered || offered(s as { id: string }));
  // Exact words first; then treatments that MEAN the same («تلبيس» = «طربوش», "cap" = crown, typos).
  const spellings = text(args.service).split("|").map((x) => x.trim()).filter(Boolean);
  const exact = wholeList ? onList : onList.filter((s) => spellings.some((sp) => nameMatches([text(s.name), text(s.nameAr)].join(" "), sp)));
  const ranked = wholeList ? [] : rankTreatments(onList, args.service, 8).filter((r) => !exact.includes(r.row));
  const close = exact.length > 0 ? ranked.filter((r) => r.score >= 0.6).map((r) => r.row) : ranked.slice(0, 5).map((r) => r.row);
  const closestOnly = !wholeList && exact.length === 0 && close.length > 0;
  const all = [...exact, ...close];

  const matches = all.slice(0, wholeList ? MAX_LINES : 12).map((s): PriceLine => {
    const prices = s.prices && typeof s.prices === "object" ? (s.prices as Record<string, unknown>) : {};
    const own = text(s.listId);
    const base = num(s.price);
    const standardOk = onStandardMenu(s as { id: string });
    let companyPrice: number | null = null;
    let sameAsStandard = false;
    if (targetId) {
      if (own === targetId) companyPrice = base;
      else if (isStandard) companyPrice = standardOk ? base : null;
      else if (isNum(prices[targetId])) companyPrice = prices[targetId] as number;
      else if (!own && !needsOwnPrice) {
        companyPrice = base;
        sameAsStandard = true;
      }
    }
    const otherLists = [
      ...Object.entries(prices)
        .filter(([id, p]) => id !== targetId && id !== STANDARD_LIST_ID && isNum(p))
        .map(([id, p]) => ({ list: listLabel(id), price: p as number })),
      ...(own && own !== targetId ? [{ list: listLabel(own), price: base }] : []),
    ];
    return {
      service: text(s.name) || text(s.nameAr),
      standard: own ? null : base,
      company: targetName,
      companyPrice: targetId ? companyPrice : null,
      ...(sameAsStandard ? { sameAsStandard } : {}),
      ...(own ? { onlyOnList: listLabel(own) } : {}),
      otherLists,
    };
  });

  const found = !asked || !!targetId;
  const approvalsBased = !!payer?.format;
  const note = !asked
    ? "Standard = the clinic's normal price. Other lists are shown where the treatment was priced on them; a treatment with onlyOnList exists on that list alone."
    : !found
      ? "No company or price list with that name. Say which price lists and companies there are and ask which one."
      : approvalsBased
        ? `${payer!.name} works by approval papers: what the patient pays and what the company pays is written on each approval, so there is no fixed split to quote. The price here is what the treatment is charged at on its list.`
        : payer
          ? `${payer.name} is charged from its own price list. A treatment with no price on that list is not priced for this company yet.`
          : `These are the prices on the "${targetName}" list.${needsOwnPrice ? " A treatment not priced there is not offered on it." : " sameAsStandard = that list has no price of its own for it, so it is charged the standard price."}`;

  return {
    matches,
    companyFound: found,
    companies: args.payers.filter((p) => p.id !== "private").map((p) => p.name),
    lists: lists.map((l) => l.name),
    listAsked: targetName,
    wholeList,
    closestOnly,
    total: all.length,
    note,
  };
}

export function priceDigest(a: PriceAnswer) {
  const priceOn = (m: PriceLine) => (m.companyPrice === null ? (a.wholeList ? "Not priced" : "Not priced on this list") : m.companyPrice);
  return {
    currency: "EGP",
    priceLists: a.lists,
    ...(a.listAsked ? { listAsked: a.listAsked } : {}),
    matching: a.total,
    ...(a.total > a.matches.length ? { shown: a.matches.length } : {}),
    treatments: a.matches.map((m) => ({
      treatment: m.service,
      ...(m.standard === null ? { standardPrice: "Not on the standard list", onlyOnList: m.onlyOnList } : { standardPrice: m.standard }),
      ...(m.company ? { list: m.company, priceOnThisList: priceOn(m), ...(m.sameAsStandard ? { sameAsStandard: true } : {}) } : {}),
      ...(m.otherLists.length > 0 ? { otherLists: m.otherLists } : {}),
    })),
    ...(a.companyFound ? {} : { companies: a.companies }),
    notes: [
      ...(a.closestOnly ? ["No treatment is named exactly that, so these are the closest by meaning. Say they are the closest you found; if more than one could be it, ask which one they mean."] : []),
      a.matches.length === 0
        ? a.companyFound
          ? "Nothing on this price list is named or means that. Say so, and ask how it is written on the list or what the treatment is for."
          : a.note
        : a.note,
      ...(a.total > a.matches.length ? [`Only the first ${a.matches.length} of ${a.total} are shown; say so and offer to look up a specific treatment.`] : []),
      "This is the complete answer from the price lists. Do not look it up again with another tool.",
    ],
  };
}
