/**
 * Which price lists get a tab on Settings → Prices, and in what order.
 *
 * Clinic prices first, then the lists in use, then the stopped ones (still reachable, so a stopped
 * list can be looked at or started again).
 *
 * One kind of stopped list gets no tab: the leftover of an insurer that works by approval paper
 * (MetLife, NextCare, AXA). Such an insurer has no price list at all — its prices are whatever the
 * approval says — and the list it had before it was given a paper format was retired, not deleted,
 * because old work may still point at it. Shown as a tab it reads as "MetLife has a price list",
 * which is exactly what the owner must not conclude. The data stays; only the tab goes.
 */
import { DEFAULT_PRICE_LIST, STANDARD_LIST_ID, type PriceList } from "./priceLists";

/** The little of a payer this needs. */
export type TabPayer = { id: string; name?: string; format?: string | null; priceListId?: string | null };

export function isApprovalLeftover(list: PriceList, payers: TabPayer[]): boolean {
  if (list.active || list.id === STANDARD_LIST_ID) return false;
  return payers.some((p) => !!p.format && (p.priceListId === list.id || list.id === `payer-${p.id}`));
}

export function priceSheetTabs(lists: PriceList[], payers: TabPayer[]): PriceList[] {
  const standard = lists.find((l) => l.id === STANDARD_LIST_ID) ?? DEFAULT_PRICE_LIST;
  const others = lists.filter((l) => l.id !== STANDARD_LIST_ID && !isApprovalLeftover(l, payers));
  return [standard, ...others.filter((l) => l.active), ...others.filter((l) => !l.active)];
}
