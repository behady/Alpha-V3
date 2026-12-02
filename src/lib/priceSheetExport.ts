/**
 * Settings → Prices → "Download Excel": the clinic's prices as one workbook, a sheet per price
 * list, laid out like the tabs on screen.
 *
 * Pure: it only arranges rows. The screen turns them into a file. A sheet lists exactly what that
 * list offers (the same filter every picker runs) at the price that list charges, so the file can
 * be handed to a company or printed without anyone re-checking it against the screen.
 */
import { STANDARD_LIST_ID, type PriceList } from "./priceLists";
import { resolveListPrice } from "./discountMath";
import { serviceMenuFilter } from "./serviceMenu";

export type ExportService = {
  id: string;
  name: string;
  nameAr?: string;
  price: number;
  category?: string;
  prices?: Record<string, number>;
  listId?: string | null;
};

export type ExportLabels = { treatment: string; category: string; price: string; note: string; sameAsClinic: string; clinicPrices: string };
export type ExportOptions = { ar: boolean; labels: ExportLabels; categoryName: (service: ExportService) => string };
export type ExportSheet = { name: string; rows: (string | number)[][] };

/** An Excel sheet name: 31 characters at most, none of \ / ? * [ ] :, never empty, never used twice. */
export function sheetName(wanted: string, taken: string[]): string {
  const clean = wanted.replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim() || "Sheet";
  const base = clean.slice(0, 31);
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const tail = ` (${n})`;
    const next = clean.slice(0, 31 - tail.length) + tail;
    if (!taken.includes(next)) return next;
  }
}

export function priceSheetExport(services: ExportService[], lists: PriceList[], options: ExportOptions): ExportSheet[] {
  const { ar, labels, categoryName } = options;
  const names: string[] = [];
  return lists.map((list) => {
    const standard = list.id === STANDARD_LIST_ID;
    const name = sheetName(standard ? labels.clinicPrices : (ar && list.nameAr) || list.name, names);
    names.push(name);
    const offered = serviceMenuFilter(lists, [], list.id);
    const rows: (string | number)[][] = [standard ? [labels.treatment, labels.category, labels.price] : [labels.treatment, labels.category, labels.price, labels.note]];
    for (const s of services) {
      if (!offered(s)) continue;
      const base = [(ar && s.nameAr) || s.name, categoryName(s), resolveListPrice(s, list.id)];
      if (standard) rows.push(base);
      else {
        const own = typeof s.listId === "string" && s.listId.trim() !== "";
        const priced = typeof s.prices?.[list.id] === "number";
        rows.push([...base, own || priced ? "" : labels.sameAsClinic]);
      }
    }
    return { name, rows };
  });
}
