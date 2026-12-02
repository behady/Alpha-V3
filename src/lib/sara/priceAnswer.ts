import { foldName } from "./patientFile";

/**
 * What a treatment costs, on the standard list and on each company's list.
 *
 * A service carries its standard price and a price per list it was priced on; a company (payer)
 * points at one list. So "a crown on the AXA list" is the price stored under AXA's list, and when
 * nothing is stored there the answer is that it is not priced on that list, never a guess.
 */

type Row = Record<string, unknown>;

export type PriceLine = {
  service: string;
  standard: number;
  /** The company asked about, when one was. */
  company: string;
  /** Its list's price, or null when the treatment is not priced on that list. */
  companyPrice: number | null;
  otherLists: { list: string; price: number }[];
};

export type PriceAnswer = { matches: PriceLine[]; companyFound: boolean; companies: string[]; note: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Every word asked for is in the name; a plural the list does not use ("crowns") still finds it. */
export function nameMatches(name: string, query: string): boolean {
  const hay = foldName(name);
  const words = foldName(query).split(" ").filter(Boolean);
  return words.length > 0 && words.every((w) => hay.includes(w) || (w.length > 3 && w.endsWith("s") && hay.includes(w.slice(0, -1))));
}

export function buildPriceAnswer(args: {
  services: readonly Row[];
  lists: readonly { id: string; name: string }[];
  payers: readonly { id: string; name: string; priceListId?: string; format?: string }[];
  service: string;
  company?: string;
}): PriceAnswer {
  const listName = new Map(args.lists.map((l) => [l.id, l.name]));
  const asked = text(args.company).toLowerCase();
  const payer = asked ? args.payers.find((p) => p.name.toLowerCase().includes(asked) || p.id.toLowerCase().includes(asked)) : undefined;
  const payerList = payer?.priceListId || "";

  const matches = args.services
    .filter((s) => nameMatches(text(s.name), args.service))
    .slice(0, 8)
    .map((s): PriceLine => {
      const prices = s.prices && typeof s.prices === "object" ? (s.prices as Record<string, unknown>) : {};
      const onList = payerList && Object.prototype.hasOwnProperty.call(prices, payerList) ? num(prices[payerList]) : null;
      return {
        service: text(s.name),
        standard: num(s.price),
        company: payer?.name || "",
        companyPrice: payer ? onList : null,
        otherLists: Object.entries(prices)
          .filter(([id]) => id !== payerList)
          .map(([id, price]) => ({ list: listName.get(id) || args.payers.find((p) => p.priceListId === id)?.name || "Another list", price: num(price) })),
      };
    });

  const approvalsBased = !!payer?.format;
  const note = !asked
    ? "Standard = the clinic's normal price. Other lists are shown where the treatment was priced on them."
    : !payer
      ? "No company with that name is set up. List the companies and ask which one."
      : approvalsBased
        ? `${payer.name} works by approval papers: what the patient pays and what the company pays is written on each approval, so there is no fixed split to quote. The price here is what the treatment is charged at on its list.`
        : `${payer.name} is charged from its own price list. A treatment with no price on that list is not priced for this company yet.`;
  return { matches, companyFound: !asked || !!payer, companies: args.payers.filter((p) => p.id !== "private").map((p) => p.name), note };
}

export function priceDigest(a: PriceAnswer) {
  return {
    currency: "EGP",
    matching: a.matches.length,
    treatments: a.matches.map((m) => ({
      treatment: m.service,
      standardPrice: m.standard,
      ...(m.company ? { company: m.company, priceOnItsList: m.companyPrice === null ? "Not priced on this company's list" : m.companyPrice } : {}),
      ...(m.otherLists.length > 0 ? { otherLists: m.otherLists } : {}),
    })),
    ...(a.companyFound ? {} : { companies: a.companies }),
    notes: [a.matches.length === 0 ? "No treatment on the price list has that name. Say so and ask what it is called on the price list." : a.note, "This is the complete answer from the price list. Do not look it up again with another tool."],
  };
}
