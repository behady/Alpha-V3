/**
 * Raising or lowering a whole price list in one go — the yearly price rise, a company's new
 * contract, or an offer.
 *
 * The owner picks ONE list, says "raise 10%" or "lower 100", and sees every treatment on that
 * list as old → new before anything is written. This module is the arithmetic and the "which
 * treatments are on this list" rule behind that preview, kept pure so it is tested once and the
 * window only renders it.
 *
 * Which price a row changes is the same rule the list screen (PriceListWorkspace) already saves by:
 *   - Clinic prices (the Standard list) ARE the `price` field of every shared treatment.
 *   - A company list's own price for a shared treatment is `prices.<listId>`.
 *   - A treatment created on a list alone keeps its one price in `price`.
 * A shared treatment with no price of its own on a company list is NOT a row there: it is charged
 * the clinic price, so it moves when the clinic prices move. The preview counts those so the
 * window can say so instead of leaving the owner wondering where they went.
 *
 * Nothing already charged moves: notes, receipts, the ledger and saved plans hold their own copy
 * of the price. Only what is charged from now on reads the new number.
 */

import { STANDARD_LIST_ID, findPriceList, type PriceList } from "./priceLists";
import { ownedByAnotherList } from "./serviceMenu";

export type PriceChange = {
  direction: "raise" | "lower";
  /** `percent` of each price, or a fixed `amount` of money on every price. */
  kind: "percent" | "amount";
  /** Always positive; `direction` says which way. 0, blank or junk means "nothing typed yet". */
  value: number;
};

/** The fields this module reads off a treatment. Everything else on the record is ignored. */
export type PriceChangeService = {
  id: string;
  name: string;
  nameAr?: string;
  category?: string;
  price?: unknown;
  prices?: Record<string, unknown> | null;
  listId?: string | null;
};

export type PriceChangeRowState =
  /** Moves by the change: ticked by default. */
  | "change"
  /** Costs nothing today. Free on purpose (a check-up), so never ticked by default. */
  | "free"
  /** Rounds back to the same number (220 + 2% = 224 → 220), or nothing typed yet. */
  | "same"
  /** Lowering would make it free or negative. Refused: free is a decision, not an accident. */
  | "belowZero";

export type PriceChangeRow = {
  id: string;
  name: string;
  nameAr?: string;
  category?: string;
  current: number;
  next: number;
  /** `price` = the treatment's own price field; `list` = its price on the chosen company list. */
  field: "price" | "list";
  state: PriceChangeRowState;
  /** Ticked when the window opens. */
  defaultOn: boolean;
  /** The owner may tick it at all. */
  tickable: boolean;
};

export type PriceChangePreview = {
  rows: PriceChangeRow[];
  /** Treatments on this company list that are charged the clinic price (no price of their own here). */
  fallbackCount: number;
};

/**
 * Prices are rounded to the nearest 10, halves up (1,485 → 1,490).
 *
 * Cleaned to six decimals first, because 1,350 × 1.1 is 1,484.9999… in floating point, and rounding
 * that honestly gives 1,480 — not the 1,490 anyone working it out on paper expects.
 */
export function roundToNearest10(value: number): number {
  const clean = Number(Number(value).toFixed(6));
  return Math.round(clean / 10) * 10;
}

function isValidChange(change: PriceChange): boolean {
  return Number.isFinite(change.value) && change.value > 0;
}

/** One price after the change, rounded. May be zero or negative; the preview decides what that means. */
export function changedPrice(current: number, change: PriceChange): number {
  const sign = change.direction === "lower" ? -1 : 1;
  const raw =
    change.kind === "percent"
      ? (current * (100 + sign * change.value)) / 100
      : current + sign * change.value;
  return roundToNearest10(raw);
}

function asPrice(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function rowFor(service: PriceChangeService, current: number, field: "price" | "list", change: PriceChange): PriceChangeRow {
  const base = {
    id: service.id,
    name: service.name,
    ...(service.nameAr ? { nameAr: service.nameAr } : {}),
    ...(service.category ? { category: service.category } : {}),
    current,
    field,
  };
  if (!isValidChange(change)) {
    return { ...base, next: current, state: "same", defaultOn: false, tickable: false };
  }
  const next = changedPrice(current, change);
  if (current <= 0) {
    // A fixed amount on a free treatment is allowed — but only when the owner ticks it.
    return { ...base, next, state: "free", defaultOn: false, tickable: next > 0 };
  }
  if (next <= 0) return { ...base, next, state: "belowZero", defaultOn: false, tickable: false };
  if (next === current) return { ...base, next, state: "same", defaultOn: false, tickable: false };
  return { ...base, next, state: "change", defaultOn: true, tickable: true };
}

/**
 * Every treatment on `listId`, with its price before and after `change`.
 *
 * An unknown list shows nothing: guessing "the clinic list" would reprice the wrong prices.
 */
export function previewPriceChange(
  services: readonly PriceChangeService[],
  lists: readonly PriceList[],
  listId: string,
  change: PriceChange,
): PriceChangePreview {
  const rows: PriceChangeRow[] = [];

  if (listId === STANDARD_LIST_ID) {
    for (const s of services) {
      // A treatment created on a company list belongs to that list, not to the clinic prices.
      if (typeof s.listId === "string" && s.listId.trim()) continue;
      rows.push(rowFor(s, asPrice(s.price), "price", change));
    }
    return { rows, fallbackCount: 0 };
  }

  const list = findPriceList(lists as PriceList[], listId);
  if (!list) return { rows, fallbackCount: 0 };

  const hidden = new Set(list.hiddenServiceIds ?? []);
  let fallbackCount = 0;
  for (const s of services) {
    if (ownedByAnotherList(s, listId)) continue;
    const own = typeof s.listId === "string" && s.listId.trim() === listId;
    if (own) {
      rows.push(rowFor(s, asPrice(s.price), "price", change));
      continue;
    }
    if (hidden.has(s.id)) continue;
    const onList = s.prices && typeof s.prices === "object" ? s.prices[listId] : undefined;
    if (typeof onList === "number" && Number.isFinite(onList)) {
      rows.push(rowFor(s, asPrice(onList), "list", change));
    } else if (list.ownMenuOnly !== true) {
      fallbackCount += 1;
    }
  }
  return { rows, fallbackCount };
}

/** The Firestore update for one approved row. */
export function priceWrite(row: PriceChangeRow, listId: string): Record<string, number> {
  return row.field === "price" ? { price: row.next } : { [`prices.${listId}`]: row.next };
}
