/**
 * The desk app's Stock page: the cupboard the website's stock page keeps (docs/superpowers/specs/
 * 2026-11-09-stock-cupboard-design.md), on a phone. Three tabs — Cupboard, Count, Delivery — and every
 * save goes through the website's `/api/stock`, body for body as the website sends it, so the two
 * can never disagree about a number. Rooms and cabinets, the usage reports, the printed labels and
 * "used on a patient" stay on the website.
 *
 * Who may do what is the website's own three permissions: `access.inventory` opens the page,
 * `inventory.edit` counts and receives a delivery, `inventory.add` adds, edits, moves and removes.
 */
import { holdsPermission } from "@/lib/permissions";
import { searchStock, sortLines } from "@/lib/stock/browse";
import { CATALOG, CATALOG_GROUPS, unitLabel, type CatalogGroup, type CatalogItem } from "@/lib/stock/catalog";
import { friendlyStockError } from "@/lib/stock/errors";
import { deliveryWarnings, parseCount } from "@/lib/stock/input";
import { lowRows, warnAtOf, type LowRow } from "@/lib/stock/low";
import { daysApart, deliveredBetween, matches } from "@/lib/stock/math";
import type { StockDrawer, StockItem, StockLine, StockSnapshot, StockVariant } from "@/lib/stock/types";

import { saveErrorText, type ApiResult } from "../api";
import { dayMonth, type Lang } from "../format";

export type StockTab = "cupboard" | "count" | "delivery";
export const STOCK_TABS: ReadonlyArray<{ id: StockTab; en: string; ar: string }> = [
  { id: "cupboard", en: "Cupboard", ar: "الدولاب" },
  { id: "count", en: "Count", ar: "العدّ" },
  { id: "delivery", en: "Delivery", ar: "توريد" },
];

export type StockRights = { see: boolean; count: boolean; manage: boolean };

export function stockRights(role: string, permissions: string[] | undefined): StockRights {
  const can = (p: string) => holdsPermission(role, permissions ?? null, p);
  return { see: can("access.inventory"), count: can("inventory.edit"), manage: can("inventory.add") };
}

/** The snapshot, indexed once per load. */
export type StockMaps = {
  drawers: Map<string, StockDrawer>;
  items: Map<string, StockItem>;
  variants: Map<string, StockVariant>;
  /** Brands at or under their warning level, by brand id. */
  low: Map<string, LowRow>;
};

export function mapsOf(snap: StockSnapshot): StockMaps {
  return {
    drawers: new Map(snap.drawers.map((d) => [d.id, d])),
    items: new Map(snap.items.map((i) => [i.id, i])),
    variants: new Map(snap.variants.map((v) => [v.id, v])),
    low: new Map(lowRows(snap).map((r) => [r.variantId, r])),
  };
}

export const itemName = (item: StockItem | undefined, ar: boolean): string => (item ? (ar ? item.nameAr || item.nameEn : item.nameEn || item.nameAr) : "");
export const drawerName = (d: StockDrawer | undefined, ar: boolean): string => (d ? (ar ? d.nameAr || d.nameEn : d.nameEn || d.nameAr) : "");
export const brandLabel = (v: { brand?: string; product?: string; spec?: string } | null | undefined): string => (v ? [v.brand, v.product, v.spec].filter(Boolean).join(" · ") : "");

/** The part of a code printed big on the drawer itself: `A3`, or `AS1` for a shelf. */
export function shortCode(code: string): string {
  const i = code.indexOf("-");
  return i >= 0 ? code.slice(i + 1) : code;
}

// --- the cupboard ------------------------------------------------------------------------------

export type DrawerRow = { id: string; code: string; short: string; name: string; lines: number; low: number; tracked: boolean; photoUrl: string | null };
export type Room = { code: string; name: string; cabinets: Array<{ letter: string; where: string; drawers: DrawerRow[] }> };

export function roomsOf(snap: StockSnapshot, maps: StockMaps, ar: boolean): Room[] {
  const rooms = new Map<string, { code: string; name: string; cabinets: Map<string, { letter: string; where: string; drawers: StockDrawer[] }> }>();
  for (const d of snap.drawers) {
    const r = rooms.get(d.roomCode) ?? { code: d.roomCode, name: ar ? d.roomAr || d.roomEn : d.roomEn || d.roomAr, cabinets: new Map() };
    const c = r.cabinets.get(d.cabinetLetter) ?? { letter: d.cabinetLetter, where: d.cabinetWhere, drawers: [] };
    c.drawers.push(d);
    r.cabinets.set(d.cabinetLetter, c);
    rooms.set(d.roomCode, r);
  }
  const held = new Map<string, StockLine[]>();
  for (const l of snap.lines) held.set(l.drawerId, [...(held.get(l.drawerId) ?? []), l]);
  return [...rooms.values()].map((r) => ({
    code: r.code,
    name: r.name,
    cabinets: [...r.cabinets.values()].map((c) => ({
      letter: c.letter,
      where: c.where,
      drawers: [...c.drawers]
        .sort((x, y) => x.order - y.order)
        .map((d) => {
          const lines = held.get(d.id) ?? [];
          return { id: d.id, code: d.code, short: shortCode(d.code), name: drawerName(d, ar), lines: lines.length, low: lines.filter((l) => maps.low.has(l.variantId)).length, tracked: d.tracked, photoUrl: d.photoUrl };
        }),
    })),
  }));
}

/** One row of a drawer, in the words the screen shows. */
export type LineRow = {
  id: string;
  variantId: string;
  itemId: string;
  drawerId: string;
  /** The item: "Composite". */
  title: string;
  /** The brand and what one unit holds: "3M · Filtek · A2 · 4 g". */
  sub: string;
  qty: number;
  unit: string;
  low: "" | "low" | "finished";
  lowNote: string;
  drawerCode: string;
  drawerName: string;
  photoUrl: string | null;
};

export function lineRow(maps: StockMaps, l: StockLine, ar: boolean): LineRow {
  const item = maps.items.get(l.itemId);
  const v = maps.variants.get(l.variantId);
  const d = maps.drawers.get(l.drawerId);
  const low = maps.low.get(l.variantId);
  const brand = !v || v.isGeneric ? (ar ? "من غير ماركة" : "no brand yet") : brandLabel(v);
  return {
    id: l.id,
    variantId: l.variantId,
    itemId: l.itemId,
    drawerId: l.drawerId,
    title: itemName(item, ar) || "?",
    sub: [brand, item?.per || ""].filter(Boolean).join(" · "),
    qty: l.qty,
    unit: unitLabel(item?.unit || "box", l.qty, ar),
    low: !low ? "" : low.onHand <= 0 ? "finished" : "low",
    lowNote: !low ? "" : [low.drawerIds.length > 1 ? (ar ? `${low.onHand} في كل الأدراج` : `${low.onHand} in all drawers`) : "", ar ? `التنبيه عند ${low.warnAt}` : `warns at ${low.warnAt}`].filter(Boolean).join(" · "),
    drawerCode: d?.code || "",
    drawerName: drawerName(d, ar),
    photoUrl: v?.photoUrl || item?.photoUrl || null,
  };
}

/** A drawer's rows, A to Z by name — the order the website lists them in. */
export function drawerLines(snap: StockSnapshot, maps: StockMaps, drawerId: string, ar: boolean): LineRow[] {
  return sortLines(snap.lines.filter((l) => l.drawerId === drawerId), snap, ar).map((l) => lineRow(maps, l, ar));
}

const FOUND_MAX = 100;

/** What the search box found, or everything running low. Nothing typed and no filter: no list (the rooms show). */
export function foundLines(snap: StockSnapshot, maps: StockMaps, q: string, lowOnly: boolean, ar: boolean): { rows: LineRow[]; total: number } {
  if (!q.trim() && !lowOnly) return { rows: [], total: 0 };
  const hits = q.trim() ? searchStock(snap, q, ar) : sortLines(snap.lines, snap, ar);
  const kept = lowOnly ? hits.filter((l) => maps.low.has(l.variantId)) : hits;
  return { rows: kept.slice(0, FOUND_MAX).map((l) => lineRow(maps, l, ar)), total: kept.length };
}

/** The line under the page title, and the two facts the Cupboard tab leads with. */
export function summary(snap: StockSnapshot, maps: StockMaps, today: string, lang: Lang): { low: number; countDue: boolean; lastCount: string; lastDelivery: string; headline: string } {
  const a = lang === "ar";
  const low = maps.low.size;
  const last = snap.counts[snap.counts.length - 1];
  const countDue = !last || daysApart(last.date, today) >= 7;
  const delivery = snap.deliveries[snap.deliveries.length - 1];
  const parts = [low ? (a ? `${low} قربت تخلص` : `${low} running low`) : "", countDue ? (a ? "العدّ مستحق" : "count due") : ""].filter(Boolean);
  return {
    low,
    countDue,
    lastCount: last ? `${dayMonth(last.date, lang)}${last.byName ? ` · ${last.byName}` : ""}` : a ? "لسه ما اتعدّش" : "never counted",
    lastDelivery: delivery ? `${dayMonth(delivery.date, lang)} · ${delivery.supplier}` : a ? "لسه مفيش" : "none yet",
    headline: parts.length ? parts.join(" · ") : a ? "كل حاجة موجودة" : "Nothing is running low",
  };
}

// --- counting ----------------------------------------------------------------------------------

/** The numbers typed so far, after one more: a number typed back to what is saved is not a change. */
export function typed(values: Record<string, number>, lineId: string, saved: number, n: number): Record<string, number> {
  const next = { ...values };
  if (n === saved) delete next[lineId];
  else next[lineId] = n;
  return next;
}

export function changedIn(lines: Array<{ id: string; qty: number }>, values: Record<string, number>): number {
  return lines.filter((l) => values[l.id] != null && values[l.id] !== l.qty).length;
}

/** The review before a count is saved. "Used" is worked out, never typed: last + delivered − today. */
export function walkChanges(snap: StockSnapshot, values: Record<string, number>, today: string): Array<{ lineId: string; before: number; after: number; delivered: number; used: number }> {
  const last = snap.counts[snap.counts.length - 1];
  const out: Array<{ lineId: string; before: number; after: number; delivered: number; used: number }> = [];
  for (const l of snap.lines) {
    const after = values[l.id];
    if (after == null || after === l.qty) continue;
    const delivered = last ? deliveredBetween(snap.deliveries, l.variantId, l.drawerId, last.date, today) : 0;
    out.push({ lineId: l.id, before: l.qty, after, delivered, used: Math.max(0, l.qty + delivered - after) });
  }
  return out;
}

/** Every call names the clinic on screen: the route's fallback is the wrong one for anyone at two clinics. */
export function stockBody(clinicId: string, action: string, body: Record<string, unknown> = {}): Record<string, unknown> {
  return { action, clinicId, ...body };
}

// --- editing one row ---------------------------------------------------------------------------

export type EditForm = { nameAr: string; nameEn: string; unit: string; per: string; brand: string; product: string; spec: string; barcode: string; supplier: string; price: string; warn: number };

export function editFormOf(item: StockItem | undefined, v: StockVariant | undefined): EditForm {
  const generic = v?.isGeneric !== false;
  return {
    nameAr: item?.nameAr || "",
    nameEn: item?.nameEn || "",
    unit: item?.unit || "box",
    per: item?.per || "",
    brand: generic ? "" : v?.brand || "",
    product: generic ? "" : v?.product || "",
    spec: v?.spec || "",
    barcode: v?.barcode || "",
    supplier: v?.supplier || "",
    price: v?.lastPrice ? String(v.lastPrice) : "",
    warn: warnAtOf(v),
  };
}

/**
 * What an edit sends: the item's patch (its name and unit change in every drawer it sits in), the
 * brand's patch, either or neither. The same two calls, with the same fields, as the website's sheet.
 */
export function editPatches(item: StockItem | undefined, v: StockVariant | undefined, f: EditForm): { error: "" | "name" | "brand"; item: Record<string, unknown> | null; variant: Record<string, unknown> | null } {
  const nameEn = f.nameEn.trim();
  const nameAr = f.nameAr.trim();
  if (!nameEn && !nameAr) return { error: "name", item: null, variant: null };
  const generic = v?.isGeneric !== false;
  const was = editFormOf(item, v);
  const price = parseCount(f.price, { decimal: true }) ?? 0;
  const itemChanged = !!item && (nameEn !== item.nameEn || nameAr !== item.nameAr || f.unit !== item.unit || f.per.trim() !== item.per);
  const warnChanged = !!v && f.warn !== was.warn;
  const variantChanged =
    !!v && (f.brand.trim() !== was.brand || f.product.trim() !== was.product || f.spec.trim() !== was.spec || f.barcode.trim() !== was.barcode || f.supplier.trim() !== was.supplier || price !== (v.lastPrice || 0) || warnChanged);
  if (variantChanged && !generic && !f.brand.trim()) return { error: "brand", item: null, variant: null };
  return {
    error: "",
    item: itemChanged && item ? { id: item.id, nameEn: nameEn || nameAr, nameAr: nameAr || nameEn, unit: f.unit, per: f.per.trim() } : null,
    variant: variantChanged && v ? { id: v.id, brand: f.brand.trim(), product: f.product.trim(), spec: f.spec.trim(), barcode: f.barcode.trim(), supplier: f.supplier.trim(), lastPrice: price, ...(warnChanged ? { warnAt: f.warn } : {}) } : null,
  };
}

// --- adding ------------------------------------------------------------------------------------

/** The built-in catalogue, searched in either language (and by the slang the website knows). */
export function catalogHits(q: string, limit = 24): CatalogItem[] {
  // The item's own name first, then the rest of a group whose name matched ("bond" is also "Fillings & bonding").
  const byName = CATALOG.filter((c) => matches([c.en, c.ar, c.syn || ""], q));
  const named = new Set(byName.map((c) => c.key));
  const byGroup = CATALOG.filter((c) => !named.has(c.key) && matches([CATALOG_GROUPS[c.group as CatalogGroup].en, CATALOG_GROUPS[c.group as CatalogGroup].ar], q));
  return [...byName, ...byGroup].slice(0, limit);
}

/** A catalogue item, put in a drawer: a new item, a new row of one the clinic already has, or nothing. */
export function addFromCatalog(snap: StockSnapshot, drawerId: string, key: string): { kind: "already" } | { kind: "noBrand" } | { kind: "line"; body: Record<string, unknown> } | { kind: "item"; body: Record<string, unknown> } {
  const existing = snap.items.find((i) => i.catalogKey === key);
  if (!existing) {
    const c = CATALOG.find((x) => x.key === key);
    return { kind: "item", body: { catalogKey: key, nameEn: c?.en, nameAr: c?.ar, drawerId, qty: 0 } };
  }
  if (snap.lines.some((l) => l.drawerId === drawerId && l.itemId === existing.id)) return { kind: "already" };
  const place = snap.variants.find((v) => v.itemId === existing.id && v.isGeneric) ?? snap.variants.find((v) => v.itemId === existing.id);
  return place ? { kind: "line", body: { variantId: place.id, drawerId } } : { kind: "noBrand" };
}

/** The clinic's own item. One name is enough: the other language borrows it. */
export function ownItemBody(f: { nameAr: string; nameEn: string; unit: string; per: string; qty: string }, drawer: StockDrawer): Record<string, unknown> {
  const nameEn = f.nameEn.trim();
  const nameAr = f.nameAr.trim();
  return { nameEn: nameEn || nameAr, nameAr: nameAr || nameEn, unit: f.unit, per: f.per.trim(), drawerId: drawer.id, qty: parseCount(f.qty) ?? 0, tracked: drawer.tracked };
}

/** A brand of an item, added by hand (without a delivery). */
export function brandBody(f: { itemId: string; brand: string; product: string; spec: string; barcode: string; qty: string }, drawerId: string): Record<string, unknown> {
  return { itemId: f.itemId, brand: f.brand.trim(), product: f.product.trim(), spec: f.spec.trim(), barcode: f.barcode.trim(), drawerId, qty: parseCount(f.qty) ?? 0 };
}

// --- a delivery --------------------------------------------------------------------------------

export type NewVariant = { itemId: string; brand: string; product: string; spec: string; barcode: string | null; photoUrl: string | null };
export type DeliveryLine = { key: string; variantId: string | null; newVariant: NewVariant | null; drawerId: string; qty: number; price: number };

/** Where a delivered box goes unless the person says otherwise: the brand's own drawer, else the item's home in the Store, else wherever the item lives. */
export function defaultDrawerFor(snap: StockSnapshot, maps: StockMaps, itemId: string, variantId?: string): string {
  const own = variantId ? snap.lines.find((l) => l.variantId === variantId) : null;
  if (own) return own.drawerId;
  const store = snap.lines.find((l) => l.itemId === itemId && maps.drawers.get(l.drawerId)?.roomCode === "SR");
  if (store) return store.drawerId;
  return snap.lines.find((l) => l.itemId === itemId)?.drawerId || (snap.drawers.length === 1 ? snap.drawers[0].id : "");
}

export function brandChoices(snap: StockSnapshot, itemId: string): { brands: StockVariant[]; generic: StockVariant | null } {
  const mine = snap.variants.filter((v) => v.itemId === itemId);
  return { brands: mine.filter((v) => !v.isGeneric), generic: mine.find((v) => v.isGeneric) ?? null };
}

/** What the person is told before a delivery posts an expense: it cannot be taken back. */
export const deliveryCheck = (lines: DeliveryLine[], supplier: string) => deliveryWarnings(lines, supplier);

export function deliveryBody(date: string, supplier: string, invoiceUrl: string | null, lines: DeliveryLine[]): Record<string, unknown> {
  return { date, supplier: supplier.trim(), invoiceUrl, lines: lines.map((l) => ({ variantId: l.variantId, newVariant: l.newVariant, drawerId: l.drawerId, qty: l.qty, price: l.price })) };
}

export function deliveryLineView(maps: StockMaps, l: DeliveryLine, ar: boolean): { title: string; sub: string; unit: string } {
  const v = l.variantId ? maps.variants.get(l.variantId) : undefined;
  const item = maps.items.get(v?.itemId || l.newVariant?.itemId || "");
  const name = itemName(item, ar);
  const brand = v ? (v.isGeneric ? "" : brandLabel(v)) : brandLabel(l.newVariant);
  return { title: brand || name, sub: brand ? [name, item?.per || ""].filter(Boolean).join(" · ") : item?.per || "", unit: unitLabel(item?.unit || "box", 1, ar) };
}

// --- words -------------------------------------------------------------------------------------

/** A refused save in the language on screen: the stock route's own sentence, put into Arabic the way the website does. */
export function stockErrorText(res: ApiResult<unknown>, lang: Lang): string {
  if (res.ok) return "";
  const said = typeof res.data.error === "string" ? res.data.error.trim() : "";
  if (res.kind === "offline" || !said) return saveErrorText(res, lang);
  return friendlyStockError(said, lang === "ar");
}

export const money = (n: number): string => Math.round(n).toLocaleString("en-US");
