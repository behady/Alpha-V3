import { lowRows } from "@/lib/stock/low";
import type { StockDelivery, StockDrawer, StockItem, StockLine, StockUse, StockVariant } from "@/lib/stock/types";
import { foldName } from "./patientFile";
import type { PdfSection } from "./reportDigest";

/**
 * The stock cupboard's questions: what is low, how much of something there is and where, what was
 * used most, and what was spent on deliveries.
 *
 * Read from the cupboard the Stock page shows (items, brands, drawers). "Low" is the page's own
 * rule (`lowRows`): a brand at or under its warning level, counted across every drawer it sits in.
 * A clinic that never set the cupboard up still has the older inventory list, and that is answered
 * from instead, by its own minimum.
 */

export type StockFilter = "low" | "item" | "used" | "spend";
export const STOCK_FILTERS: StockFilter[] = ["low", "item", "used", "spend"];

type LegacyRow = Record<string, unknown>;

export type StockRow = { name: string; onHand: number; unit: string; warnAt: number | null; where: string; supplier: string; lastPrice: number | null };

export type StockAnswer = {
  filter: StockFilter;
  source: "cupboard" | "inventory list";
  rows: StockRow[];
  /** `used`: how many times each was used for a patient. */
  used: { name: string; times: number }[];
  /** `spend`. */
  spend: { total: number; deliveries: number; bySupplier: { supplier: string; total: number; deliveries: number }[] } | null;
  note: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (n: number) => Number(n.toFixed(2));

export function buildStockAnswer(args: {
  items: readonly StockItem[];
  variants: readonly StockVariant[];
  lines: readonly StockLine[];
  drawers: readonly StockDrawer[];
  uses?: readonly StockUse[];
  deliveries?: readonly StockDelivery[];
  /** The older inventory list, used only when the cupboard is empty. */
  legacy?: readonly LegacyRow[];
  filter: StockFilter;
  /** `item`: what the person called it. */
  query?: string;
  startDate?: string;
  endDate?: string;
}): StockAnswer {
  const { filter } = args;
  const itemById = new Map(args.items.map((i) => [i.id, i]));
  const variantById = new Map(args.variants.map((v) => [v.id, v]));
  const drawerById = new Map(args.drawers.map((d) => [d.id, d]));
  const nameOf = (variantId: string, itemId?: string) => {
    const v = variantById.get(variantId);
    const item = itemById.get(v?.itemId || itemId || "");
    const brand = v && !v.isGeneric ? [v.brand, v.product, v.spec].map(text).filter(Boolean).join(" ") : "";
    return [text(item?.nameEn) || text(item?.nameAr) || "Item", brand].filter(Boolean).join(" — ");
  };
  const whereOf = (drawerIds: string[]) =>
    drawerIds
      .map((id) => {
        const d = drawerById.get(id);
        return d ? [text(d.roomEn), text(d.code) || text(d.nameEn)].filter(Boolean).join(" ") : "";
      })
      .filter(Boolean)
      .join(", ");

  const held = new Map<string, { onHand: number; drawerIds: string[] }>();
  for (const l of args.lines) {
    const t = held.get(l.variantId) || { onHand: 0, drawerIds: [] };
    t.onHand += num(l.qty);
    if (!t.drawerIds.includes(l.drawerId)) t.drawerIds.push(l.drawerId);
    held.set(l.variantId, t);
  }
  const rowFor = (variantId: string, onHand: number, drawerIds: string[], warnAt: number | null): StockRow => {
    const v = variantById.get(variantId);
    const item = itemById.get(v?.itemId || "");
    return { name: nameOf(variantId), onHand, unit: text(item?.unit), warnAt, where: whereOf(drawerIds), supplier: text(v?.supplier), lastPrice: typeof v?.lastPrice === "number" ? v.lastPrice : null };
  };

  const cupboard = args.lines.length > 0;
  const empty: StockAnswer = { filter, source: cupboard ? "cupboard" : "inventory list", rows: [], used: [], spend: null, note: "" };

  // --- The older inventory list -------------------------------------------------------------------
  if (!cupboard) {
    const legacy = (args.legacy || []).map((r) => ({ name: text(r.name), onHand: num(r.stock), unit: text(r.unit), warnAt: num(r.minStock), where: text(r.category), supplier: "", lastPrice: num(r.costPerUnit) || null }));
    if (filter === "low") return { ...empty, rows: legacy.filter((r) => r.onHand <= (r.warnAt || 0)).sort((a, b) => a.onHand - b.onHand), note: "From the inventory list: items at or under their minimum." };
    if (filter === "item") {
      const q = foldName(text(args.query));
      const words = q.split(" ").filter(Boolean);
      return { ...empty, rows: legacy.filter((r) => words.length > 0 && words.every((w) => foldName(r.name).includes(w))), note: "From the inventory list." };
    }
    return { ...empty, note: "This clinic has not set up the stock cupboard, so uses and deliveries are not recorded there. Use run_report with 'inventory' for usage and stock value." };
  }

  switch (filter) {
    case "low": {
      const rows = lowRows({ variants: [...args.variants], lines: [...args.lines] }).map((r) => rowFor(r.variantId, r.onHand, r.drawerIds, r.warnAt)).sort((a, b) => a.onHand - b.onHand);
      return { ...empty, rows, note: "At or under its warning level, counted across every drawer it is kept in. These are what to order. Expiry dates are not recorded in the cupboard, so nothing can be said about what expires." };
    }
    case "item": {
      const words = foldName(text(args.query)).split(" ").filter(Boolean);
      const rows = [...held.entries()]
        .filter(([variantId]) => {
          const v = variantById.get(variantId);
          const item = itemById.get(v?.itemId || "");
          const hay = foldName([item?.nameEn, item?.nameAr, v?.brand, v?.product, v?.spec].map(text).join(" "));
          // "gloves" finds "Glove": a plural the file does not use must not hide the item.
          return words.length > 0 && words.every((w) => hay.includes(w) || (w.length > 3 && w.endsWith("s") && hay.includes(w.slice(0, -1))));
        })
        .map(([variantId, t]) => rowFor(variantId, t.onHand, t.drawerIds, null))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { ...empty, rows, note: rows.length === 0 ? "Nothing in the cupboard matches that name. Say so and ask what it is called on the Stock page." : "How many are on hand now, per brand, and where they are kept." };
    }
    case "used": {
      const start = text(args.startDate);
      const end = text(args.endDate);
      const counts = new Map<string, number>();
      for (const u of args.uses || []) {
        const day = text(u.date).slice(0, 10);
        if (day < start || day > end) continue;
        const name = nameOf(u.variantId, (u as { itemId?: string }).itemId);
        counts.set(name, (counts.get(name) || 0) + 1);
      }
      const used = [...counts.entries()].map(([name, times]) => ({ name, times })).sort((a, b) => b.times - a.times);
      return { ...empty, used, note: `Items recorded as used for a patient between ${start} and ${end}. Only items the team records per patient (implants, for example) are counted here; everyday consumables are counted by the stock counts, not per use.` };
    }
    case "spend":
    default: {
      const start = text(args.startDate);
      const end = text(args.endDate);
      const bySupplier = new Map<string, { supplier: string; total: number; deliveries: number }>();
      let total = 0;
      let deliveries = 0;
      for (const d of args.deliveries || []) {
        const day = text(d.date).slice(0, 10);
        if (day < start || day > end) continue;
        const amount = num(d.total);
        total += amount;
        deliveries += 1;
        const name = text(d.supplier) || "No supplier";
        const row = bySupplier.get(name) || { supplier: name, total: 0, deliveries: 0 };
        row.total += amount;
        row.deliveries += 1;
        bySupplier.set(name, row);
      }
      return {
        ...empty,
        spend: { total: round(total), deliveries, bySupplier: [...bySupplier.values()].map((r) => ({ ...r, total: round(r.total) })).sort((a, b) => b.total - a.total) },
        note: `Deliveries received into the cupboard between ${start} and ${end}, at the prices entered on them.`,
      };
    }
  }
}

/** What the model sees. */
export function stockDigest(a: StockAnswer, maxLines = 15) {
  return {
    filter: a.filter,
    from: a.source,
    ...(a.filter === "used" ? { used: a.used.slice(0, maxLines), differentItems: a.used.length } : {}),
    ...(a.filter === "spend" && a.spend ? { currency: "EGP", ...a.spend } : {}),
    ...(a.filter === "low" || a.filter === "item"
      ? {
          matching: a.rows.length,
          shown: Math.min(maxLines, a.rows.length),
          rows: a.rows.slice(0, maxLines).map((r) => ({ name: r.name, onHand: r.onHand, ...(r.unit ? { unit: r.unit } : {}), ...(r.warnAt !== null ? { warnAt: r.warnAt } : {}), ...(r.where ? { where: r.where } : {}), ...(r.supplier ? { supplier: r.supplier } : {}), ...(r.lastPrice ? { lastPrice: r.lastPrice } : {}) })),
          moreInPdf: a.rows.length > maxLines,
        }
      : {}),
    notes: [a.note, "This is the complete answer from the Stock page's own records. Do not look it up again with another tool."],
  };
}

const money = (n: number) => Math.round(n).toLocaleString("en-US");

export function stockPdfSections(a: StockAnswer, isAr: boolean, maxRows = 400): PdfSection[] {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  if (a.filter === "used" && a.used.length > 0) return [{ heading: t("Used for patients", "استخدام للمرضى"), columns: [t("Item", "الصنف"), t("Times", "عدد المرات")], rows: a.used.slice(0, maxRows).map((u) => [u.name, String(u.times)]), note: a.note }];
  if (a.filter === "spend" && a.spend && a.spend.deliveries > 0) return [{ heading: t("Deliveries", "التوريدات"), columns: [t("Supplier", "المورد"), t("Deliveries", "عدد"), t("EGP", "ج.م")], rows: a.spend.bySupplier.map((s) => [s.supplier, String(s.deliveries), money(s.total)]), note: a.note }];
  if (a.rows.length === 0) return [];
  return [
    {
      heading: a.filter === "low" ? t("Running low", "قرب يخلص") : t("In stock", "الموجود"),
      columns: [t("Item", "الصنف"), t("On hand", "الموجود"), t("Warn at", "حد التنبيه"), t("Where", "المكان"), t("Supplier", "المورد"), t("Last price", "آخر سعر")],
      rows: a.rows.slice(0, maxRows).map((r) => [r.name, `${r.onHand}${r.unit ? ` ${r.unit}` : ""}`, r.warnAt === null ? "" : String(r.warnAt), r.where, r.supplier, r.lastPrice ? money(r.lastPrice) : ""]),
      note: a.note,
    },
  ];
}
