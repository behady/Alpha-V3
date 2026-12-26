/**
 * What the treatment form does to the price list, the payer and the price, as plain functions.
 *
 * Asked for after DENT INN (2026-12-26): a treatment saved on Gasco's list reopened on the clinic's
 * list, and moving the list priced it from the clinic's own "same name, price 0" copy — so putting
 * the right payer on it could have saved the work as free.
 *
 * Pure: no Firebase, no React.
 */
import { resolveListPrice } from "./discountMath";
import { PRIVATE_PAYER_ID, payerForPriceList, type Payer } from "./payers";
import { resolveActiveListId, type PriceList } from "./priceLists";
import { serviceMatchesName, type NamedService } from "./serviceName";

/**
 * The list the form should move to because the one it holds is not usable, or null to stay put.
 *
 * Until the clinic's lists have arrived the form only knows the built-in standard one, so a stored
 * list always looks unknown. A stored list is therefore never judged before `listsReady`; only a
 * blank is filled in, as it always was.
 */
export function listToSettleOn(args: {
  activeLists: PriceList[];
  listsReady: boolean;
  current: string;
  fallback?: string | null;
  branchId?: string | null;
}): string | null {
  const { activeLists, listsReady, current } = args;
  if (activeLists.length === 0) return null;
  if (activeLists.some((l) => l.id === current)) return null;
  if (!listsReady && current) return null;
  return resolveActiveListId(activeLists, current, args.fallback ?? null, args.branchId);
}

/**
 * The catalogue row a name means on the chosen list. A clinic can hold the same name twice, once
 * of its own and once on a company's list; the one the list offers wins, and among those the row
 * the treatment was saved with. A name with a single row resolves exactly as before.
 */
export function serviceOnList<T extends NamedService & { id: string | number }>(
  services: readonly T[],
  name: string,
  offered: (id: string) => boolean,
  savedServiceId?: string | null,
): T | undefined {
  const matches = services.filter((s) => serviceMatchesName(s, name));
  const onList = matches.filter((s) => offered(String(s.id)));
  const pool = onList.length > 0 ? onList : matches;
  return pool.find((s) => String(s.id) === savedServiceId) ?? pool[0];
}

/** The treatment as it was saved, when the form is editing one. */
export type SavedPrice = { priceListId: string; procedure: string; unitCost: string };

/**
 * The price to fill in when the list moves to `listId`, or null to leave the box alone. Coming back
 * to the list a saved treatment was priced on brings back its own price, not today's.
 */
export function priceAfterListChange(args: {
  listId: string;
  procedure: string;
  service: { price?: number; prices?: Record<string, number> } | undefined;
  saved: SavedPrice | null;
}): string | null {
  const { saved } = args;
  if (saved && saved.unitCost !== "" && saved.priceListId === args.listId && saved.procedure === args.procedure) return saved.unitCost;
  return args.service ? String(resolveListPrice(args.service, args.listId)) : null;
}

/**
 * Picking a list that belongs to a company does not say who pays: its prices can be paid by the
 * company or by the patient in cash. When the payer on the form is not that company, ask.
 */
export function asksWhoPays(payers: readonly Payer[], listId: string, payerId: string): boolean {
  const owner = payerForPriceList(payers, listId);
  return owner.id !== PRIVATE_PAYER_ID && owner.id !== payerId;
}
