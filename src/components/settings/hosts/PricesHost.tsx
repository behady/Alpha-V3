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
import {
  DEFAULT_PRICE_LIST,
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
  const { confirm } = useUI();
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
   * its clinic tab: the clinic price is the `price` field, and it exists either way.
   */
  const tabs = useMemo(() => {
    const standard = lists.find((l) => l.id === STANDARD_LIST_ID) ?? DEFAULT_PRICE_LIST;
    const others = lists.filter((l) => l.id !== STANDARD_LIST_ID);
    return [standard, ...others.filter((l) => l.active), ...others.filter((l) => !l.active)];
  }, [lists]);

  // A list deleted from its settings window leaves the tabs, and the clinic prices take its place.
  const active = tabs.find((l) => l.id === activeId) ?? tabs[0];

  /** How many treatments each tab holds — the small number on the tab. */
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const s of services) {
      const own = typeof s.listId === "string" && s.listId ? s.listId : "";
      if (own) {
        out[own] = (out[own] || 0) + 1;
        continue;
      }
      out[STANDARD_LIST_ID] = (out[STANDARD_LIST_ID] || 0) + 1;
      for (const [id, v] of Object.entries(s.prices || {})) if (typeof v === "number") out[id] = (out[id] || 0) + 1;
    }
    return out;
  }, [services]);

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
              {!l.active && <span className="text-[10px] font-bold text-ink-muted">· {ar ? "موقوفة" : "stopped"}</span>}
              <span className="font-figure text-[10px] font-bold text-ink-muted">{counts[l.id] || 0}</span>
            </button>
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
