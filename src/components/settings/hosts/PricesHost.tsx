"use client";

/**
 * Prices, as one sheet with a tab per price list.
 *
 * The owner found the old page confusing (2026-12-01): treatments on one tab, lists as cards on
 * another, and each list's prices behind a "Prices" button on its card. Now it reads like the Excel
 * file a clinic already keeps: the clinic's own prices are the first tab, every company list is a
 * tab beside it, and whatever you do to a list — raise it, import its sheet, change its settings —
 * sits in the header of that tab. Discount rules hang off the clinic tab.
 *
 * The host owns the data and the tabs; the sheet (PriceListWorkspace) renders one list, and the
 * windows reuse PriceListSettings so every rule about lists (what may be deleted, what may be
 * stopped) still lives in one place.
 */

import { signalLater } from "@/lib/historySignalLater";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onSnapshot, orderBy, query } from "firebase/firestore";
import { Plus, Star, X } from "lucide-react";
import PriceListSettings from "@/components/settings/PriceListSettings";
import PriceListWorkspace from "@/components/settings/PriceListWorkspace";
import type { ServiceRow } from "@/components/settings/ServiceFormDialog";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { LOCATIONS_DOC, parseClinicBranches, type ClinicBranch } from "@/lib/clinicLocations";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { priceSheetTabs } from "@/lib/priceSheetTabs";
import { priceSheetExport } from "@/lib/priceSheetExport";
import { DENTAL_CATEGORIES, categoryLabel, categoryOf, suggestCategory } from "@/lib/dentalIcons";
import {
  DISCOUNTS_DOC,
  PRICE_LISTS_DOC,
  STANDARD_LIST_ID,
  parseDiscountSettings,
  parsePriceLists,
  type DiscountSettings,
  type PriceList,
} from "@/lib/priceLists";

type SheetDialog = "listSettings" | "newList" | "discounts";

export default function PricesHost() {
  const { language, isRTL } = useLanguage();
  const { confirm, showToast } = useUI();
  const ar = language === "ar";

  const [currency, setCurrency] = useState("EGP");
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [lists, setLists] = useState<PriceList[]>(() => parsePriceLists(null));
  const [discounts, setDiscounts] = useState<DiscountSettings>(() => parseDiscountSettings(null));
  const [branches, setBranches] = useState<ClinicBranch[]>([]);
  /** The tab on screen. The clinic's own prices first, always. */
  const [activeId, setActiveId] = useState<string>(STANDARD_LIST_ID);
  const [dialog, setDialog] = useState<SheetDialog | null>(null);
  /** Unsaved typed prices on the tab on screen, reported by the sheet. */
  const dirty = useRef(0);
  const onDirtyChange = useCallback((n: number) => {
    dirty.current = n;
  }, []);

  useEffect(() => {
    const unsubClinic = onSnapshot(getClinicDoc("settings", "clinic_info"), (snap) => {
      const value = snap.exists() ? (snap.data() as Record<string, unknown>).currency : null;
      if (typeof value === "string" && value.trim()) setCurrency(value.trim());
    });
    const unsubServices = onSnapshot(query(getClinicCollection("services"), orderBy("name")), (snap) =>
      setServices(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceRow, "id">) })))
    );
    const unsubLists = onSnapshot(getClinicDoc("settings", PRICE_LISTS_DOC), (snap) =>
      setLists(parsePriceLists(snap.exists() ? snap.data() : null))
    );
    const unsubDiscounts = onSnapshot(getClinicDoc("settings", DISCOUNTS_DOC), (snap) =>
      setDiscounts(parseDiscountSettings(snap.exists() ? snap.data() : null))
    );
    const unsubBranches = onSnapshot(getClinicDoc("settings", LOCATIONS_DOC), (snap) =>
      setBranches(parseClinicBranches(snap.exists() ? snap.data() : null))
    );
    return () => {
      unsubClinic();
      unsubServices();
      unsubLists();
      unsubDiscounts();
      unsubBranches();
    };
  }, []);

  /**
   * Clinic prices, then the lists in use, then the stopped ones (still reachable, so a stopped list
   * can be looked at or started again). A clinic whose stored lists somehow lack Standard still gets
   * its clinic tab: the clinic price is the `price` field, and it exists either way. The retired
   * leftover of an approval-paper insurer (MetLife, AXA…) gets no tab: see priceSheetTabs.
   */
  const { payers } = usePricingPolicy();
  const tabs = useMemo(() => priceSheetTabs(lists, payers), [lists, payers]);

  // Escape closes the settings / discount-rules window (the new-list window has its own close).
  useEffect(() => {
    if (dialog !== "listSettings" && dialog !== "discounts") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDialog(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog]);

  // A list deleted from its settings window leaves the tabs, and the clinic prices take its place.
  const active = tabs.find((l) => l.id === activeId) ?? tabs[0];


  const branchName = (id?: string) => branches.find((b) => b.id === id)?.name;

  const switchTab = async (id: string) => {
    if (id === active.id) return;
    if (dirty.current > 0) {
      const ok = await confirm(
        ar
          ? `فيه ${dirty.current} سعر اتكتب ومتحفظش على التاب ده. لو كملت هيضيعوا.`
          : `${dirty.current} typed price${dirty.current === 1 ? " is" : "s are"} not saved on this tab. Leaving throws ${dirty.current === 1 ? "it" : "them"} away.`,
        { title: ar ? "تسيب من غير حفظ؟" : "Leave without saving?", confirmLabel: ar ? "سيبها" : "Leave", tone: "danger" }
      );
      if (!ok) return;
    }
    dirty.current = 0;
    setActiveId(id);
  };

  const tabLabel = (l: PriceList) => (l.id === STANDARD_LIST_ID ? (ar ? "أسعار العيادة" : "Clinic prices") : ar && l.nameAr ? l.nameAr : l.name);

  /**
   * "Download Excel": every list in use as one file, a sheet per list, in the order of the tabs and
   * grouped by category like the sheet on screen. Built in the browser; nothing is sent anywhere.
   */
  const downloadExcel = async () => {
    try {
      const XLSX = await import("xlsx");
      const categoryKey = (s: { category?: string; name: string }) => s.category || suggestCategory(s.name);
      const order = (s: { category?: string; name: string }) => DENTAL_CATEGORIES.findIndex((c) => c.key === categoryOf(categoryKey(s)).key);
      const sorted = [...services].sort((a, b) => order(a) - order(b));
      const sheets = priceSheetExport(sorted, tabs.filter((l) => l.active), {
        ar,
        labels: ar
          ? { treatment: "العلاج", category: "الفئة", price: `السعر (${currency})`, note: "ملاحظة", sameAsClinic: "زي العيادة", clinicPrices: "أسعار العيادة" }
          : { treatment: "Treatment", category: "Category", price: `Price (${currency})`, note: "Note", sameAsClinic: "Same as clinic", clinicPrices: "Clinic prices" },
        categoryName: (s) => categoryLabel(categoryKey(s), language),
      });
      const book = XLSX.utils.book_new();
      if (ar) book.Workbook = { Views: [{ RTL: true }] };
      for (const sheet of sheets) {
        const ws = XLSX.utils.aoa_to_sheet(sheet.rows);
        ws["!cols"] = [{ wch: 36 }, { wch: 22 }, { wch: 14 }, { wch: 16 }];
        XLSX.utils.book_append_sheet(book, ws, sheet.name);
      }
      signalLater({ kind: "export", action: "price_list" });
      XLSX.writeFile(book, `prices-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) {
      console.error("price sheet download failed", error);
      showToast(ar ? "الملف ماتحمّلش. جرّب تاني." : "The file could not be downloaded. Try again.", "error");
    }
  };

  const dialogTitle =
    dialog === "discounts"
      ? ar
        ? "قواعد الخصم"
        : "Discount rules"
      : dialog === "listSettings"
        ? ar
          ? `إعدادات "${tabLabel(active)}"`
          : `"${tabLabel(active)}" settings`
        : "";

  return (
    <div className="w-full pb-4" dir={isRTL ? "rtl" : "ltr"}>
      {/* --- one tab per price list, like the sheets of an Excel file --- */}
      <div className="no-scrollbar flex items-end gap-1 overflow-x-auto border-b border-line px-1" role="tablist" data-tour="price-lists-tab">
        {tabs.map((l) => {
          const on = l.id === active.id;
          const branch = branches.length > 1 && l.branchId ? branchName(l.branchId) : undefined;
          return (
            <button
              key={l.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => void switchTab(l.id)}
              className={`-mb-px flex shrink-0 items-center gap-1.5 rounded-t-xl border px-4 py-2.5 text-[13px] transition-colors ${
                on
                  ? "border-line border-b-surface bg-surface font-black text-ink"
                  : "border-transparent bg-surface-subtle font-bold text-ink-muted hover:text-ink-body"
              } ${l.active ? "" : "opacity-60"}`}
            >
              {l.isDefault && l.id !== STANDARD_LIST_ID && <Star size={11} className="text-ink-muted" aria-label={ar ? "الافتراضية" : "Default"} />}
              <span className="max-w-[12rem] truncate">{tabLabel(l)}</span>
              {branch && <span className="text-[10px] font-bold text-ink-muted">· {branch}</span>}
              {!l.active && <span className="text-[10px] font-bold text-ink-muted">· {ar ? "موقوفة" : "stopped"}</span>}            </button>
          );
        })}
        <button
          type="button"
          data-tour="price-new-list"
          onClick={() => setDialog("newList")}
          className="mb-1 ms-1 flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold text-ink-muted transition hover:bg-surface-subtle hover:text-ink"
        >
          <Plus size={14} /> {ar ? "قائمة جديدة" : "New list"}
        </button>
      </div>

      <PriceListWorkspace
        key={active.id}
        list={active}
        currency={currency}
        onDirtyChange={onDirtyChange}
        onDownload={() => void downloadExcel()}
        onOpenListSettings={() => setDialog("listSettings")}
        onOpenDiscounts={active.id === STANDARD_LIST_ID ? () => setDialog("discounts") : undefined}
      />

      {/* The new-list window is PriceListSettings' own; the other two get a plain window around it. */}
      {dialog === "newList" && (
        <PriceListSettings
          currency={currency}
          view="newList"
          services={services}
          lists={lists}
          settings={discounts}
          onOpenList={(id) => {
            dirty.current = 0;
            setActiveId(id);
          }}
          onClose={() => setDialog(null)}
        />
      )}

      {(dialog === "listSettings" || dialog === "discounts") && (
        <div className="fixed inset-0 z-[110] flex items-end justify-center bg-ink/40 backdrop-blur-sm sm:items-center sm:p-4" dir={isRTL ? "rtl" : "ltr"}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={dialogTitle}
            className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[2rem] border border-line bg-surface shadow-2xl sm:rounded-[2rem]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-6 pb-4 pt-5">
              <h2 className="truncate text-lg font-black tracking-tight text-ink">{dialogTitle}</h2>
              <button
                type="button"
                onClick={() => setDialog(null)}
                aria-label={ar ? "إغلاق" : "Close"}
                className="shrink-0 rounded-full bg-surface-subtle p-2 text-ink-muted transition-colors hover:bg-danger-tint hover:text-danger"
              >
                <X size={17} />
              </button>
            </div>
            <div className="custom-scrollbar overflow-y-auto px-6 py-5">
              <PriceListSettings
                currency={currency}
                view={dialog}
                listId={active.id}
                services={services}
                lists={lists}
                settings={discounts}
                onOpenList={(id) => setActiveId(id)}
                onClose={() => setDialog(null)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
