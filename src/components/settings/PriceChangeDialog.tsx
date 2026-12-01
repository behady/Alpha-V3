"use client";

/**
 * Raise or lower every price on one list at once.
 *
 * The owner picks the list (clinic prices unless they say otherwise), Raise or Lower, a percent or
 * a fixed amount — and then reads the whole list as old → new before anything is written. Every
 * row the change moves starts ticked; untick what should stay. Approve writes the ticked rows,
 * Cancel writes nothing. The preview IS the safety check, which is why there is no undo button.
 *
 * The arithmetic and "what is on this list" live in lib/priceChange (tested); this file only
 * renders them and writes the approved rows the same way the list screen saves a typed price.
 */

import { useEffect, useMemo, useState } from "react";
import { writeBatch } from "firebase/firestore";
import { ArrowRight, Check, Loader2, Minus, Plus, X } from "lucide-react";
import { db } from "@/lib/firebase";
import { getClinicDoc } from "@/lib/db-utils";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { useAuth } from "@/context/AuthContext";
import { logActivity } from "@/lib/logger";
import { serviceDisplayName } from "@/lib/serviceName";
import { STANDARD_LIST_ID, type PriceList } from "@/lib/priceLists";
import {
  previewPriceChange,
  priceWrite,
  type PriceChange,
  type PriceChangePreview,
  type PriceChangeRow,
  type PriceChangeService,
} from "@/lib/priceChange";

/** Firestore caps a batch at 500 operations; stay under it with room to spare. */
const BATCH_LIMIT = 400;

const figure = (n: number) => n.toLocaleString("en-US");

export default function PriceChangeDialog({
  services,
  lists,
  initialListId,
  currency,
  onClose,
}: {
  services: PriceChangeService[];
  lists: PriceList[];
  initialListId: string;
  currency: string;
  onClose: () => void;
}) {
  const { language, isRTL } = useLanguage();
  const { showToast } = useUI();
  const { user } = useAuth();
  const ar = language === "ar";

  const [listId, setListId] = useState(initialListId || STANDARD_LIST_ID);
  const [direction, setDirection] = useState<PriceChange["direction"]>("raise");
  const [kind, setKind] = useState<PriceChange["kind"]>("percent");
  const [valueText, setValueText] = useState("");
  /** The owner's own ticks, by service id. Absent = the row's default. */
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  /** Clinic prices first, then every company list in use (and the one we were opened from). */
  const options = useMemo(() => {
    const others = lists.filter((l) => l.id !== STANDARD_LIST_ID && (l.active || l.id === initialListId));
    return [
      { id: STANDARD_LIST_ID, label: ar ? "أسعار العيادة" : "Clinic prices" },
      ...others.map((l) => ({ id: l.id, label: ar && l.nameAr ? l.nameAr : l.name })),
    ];
  }, [lists, initialListId, ar]);
  const listLabel = options.find((o) => o.id === listId)?.label ?? "";
  const isStandard = listId === STANDARD_LIST_ID;
  const hasCompanyLists = options.length > 1;

  const value = Number(valueText);
  const typed = valueText.trim() !== "" && Number.isFinite(value) && value > 0;
  const live = useMemo(
    () => previewPriceChange(services, lists, listId, { direction, kind, value }),
    [services, lists, listId, direction, kind, value]
  );
  /**
   * The preview as it was when Approve was pressed. Each saved batch comes straight back through
   * the services listener, and without this the rows being saved would re-read their NEW price and
   * show it raised a second time (220 → 240) while the spinner runs.
   */
  const [frozen, setFrozen] = useState<PriceChangePreview | null>(null);
  const preview = frozen ?? live;

  const isOn = (r: PriceChangeRow) => r.tickable && (picked[r.id] ?? r.defaultOn);
  const selected = preview.rows.filter(isOn);
  /** "Tick all" means every row the change moves; a free treatment is only ever ticked by hand. */
  const movable = preview.rows.filter((r) => r.state === "change");
  const allOn = movable.length > 0 && movable.every(isOn);

  const toggleAll = () =>
    setPicked((p) => {
      const next = { ...p };
      for (const r of movable) next[r.id] = !allOn;
      return next;
    });

  const changeList = (id: string) => {
    setListId(id);
    setPicked({});
  };

  /** A typed "10" means 10% or 10 pounds — never let it silently turn into the other. */
  const changeKind = (next: PriceChange["kind"]) => {
    if (next === kind) return;
    setKind(next);
    setValueText("");
  };

  const t = {
    title: ar ? "زوّد أو قلّل الأسعار" : "Raise or lower prices",
    sub: ar
      ? "كل أسعار القائمة مرة واحدة. هتشوف السعر القديم والجديد قبل ما يتحفظ أي حاجة."
      : "Every price on one list at once. You see old and new before anything is saved.",
    list: ar ? "القائمة" : "Price list",
    raise: ar ? "زوّد" : "Raise",
    lower: ar ? "قلّل" : "Lower",
    percent: ar ? "نسبة ٪" : "Percent %",
    amount: ar ? "مبلغ ثابت" : "Fixed amount",
    howMuch: ar ? (kind === "percent" ? "النسبة" : "المبلغ") : kind === "percent" ? "Percent" : "Amount",
    rounding: ar ? "الأسعار الجديدة بتتقرّب لأقرب 10." : "New prices are rounded to the nearest 10.",
    typeFirst: ar
      ? "اكتب النسبة أو المبلغ فوق عشان تشوف الأسعار الجديدة."
      : "Type a percent or amount above to see the new prices.",
    count: (n: number, m: number) => (ar ? `هيتغيّر ${n} من ${m}` : `${n} of ${m} will change`),
    tickAll: ar ? "حدد الكل" : "Tick all",
    free: ar ? "مجاني" : "Free",
    freeTickable: ar ? "مجاني — مش هيتغيّر إلا لو علّمت عليه" : "Free — changes only if you tick it",
    same: ar ? "نفس السعر بعد التقريب" : "Same price after rounding",
    belowZero: ar ? "هيبقى صفر أو أقل — مش هيتغيّر" : "Would be zero or less — left as it is",
    empty: isStandard
      ? ar
        ? "مفيش علاجات لسه."
        : "No treatments yet."
      : ar
        ? "مفيش علاجات بسعر خاص على القائمة دي."
        : "No treatment has a price of its own on this list.",
    fallback: (n: number) =>
      ar
        ? `${n} علاج على القائمة دي بيتحاسب بسعر العيادة، فبيتغيّر لما تغيّر أسعار العيادة.`
        : `${n} treatment${n === 1 ? "" : "s"} on this list charge${n === 1 ? "s" : ""} the clinic price, so ${n === 1 ? "it moves" : "they move"} when clinic prices move.`,
    standardNote: ar
      ? "القوايم اللي مالهاش سعر خاص لعلاج بتاخد سعر العيادة، فهتتغيّر معاها."
      : "Lists with no price of their own for a treatment charge the clinic price, so they move with it.",
    kept: ar
      ? "اللي اتسجل قبل كده (الزيارات والإيصالات والخطط المحفوظة) بيفضل بسعره القديم."
      : "What is already recorded (visits, receipts, saved plans) keeps its old price.",
    cancel: ar ? "إلغاء" : "Cancel",
    approve: (n: number) => (ar ? `اعتمد الأسعار (${n})` : `Approve (${n})`),
    saved: (n: number) => (ar ? `اتغيّر سعر ${n} علاج` : `${n} price${n === 1 ? "" : "s"} changed`),
    failed: ar ? "ماتحفظش. جرّب تاني." : "Could not save. Try again.",
    close: ar ? "إغلاق" : "Close",
  };

  const reason = (r: PriceChangeRow): string | null => {
    if (!typed) return r.current <= 0 ? t.free : null;
    if (r.state === "free") return r.tickable ? t.freeTickable : t.free;
    if (r.state === "same") return t.same;
    if (r.state === "belowZero") return t.belowZero;
    return null;
  };

  const approve = async () => {
    if (!typed || selected.length === 0 || saving) return;
    setFrozen(preview);
    setSaving(true);
    try {
      for (let i = 0; i < selected.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        for (const r of selected.slice(i, i + BATCH_LIMIT)) batch.update(getClinicDoc("services", r.id), priceWrite(r, listId));
        await batch.commit();
      }
      const by = kind === "percent" ? `${value}%` : `${value} ${currency}`;
      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Price Lists Updated",
        `${direction === "raise" ? "Raised" : "Lowered"} ${selected.length} price${selected.length === 1 ? "" : "s"} on "${listLabel}" by ${by}`
      ).catch(() => undefined);
      showToast(t.saved(selected.length), "success");
      onClose();
    } catch {
      showToast(t.failed, "error");
      setFrozen(null);
      setSaving(false);
    }
  };

  const segment = (on: boolean) =>
    `flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold transition-colors ${
      on ? "bg-ink-slab text-white shadow-sm" : "text-ink-body hover:bg-surface"
    }`;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-ink/40 backdrop-blur-sm sm:items-center sm:p-4"
      dir={isRTL ? "rtl" : "ltr"}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="price-change-title"
        className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[2rem] border border-line bg-surface shadow-2xl animate-in zoom-in-95 sm:rounded-[2rem]"
      >
        {/* --- title --- */}
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 pb-4 pt-6">
          <div className="min-w-0">
            <h2 id="price-change-title" className="text-lg font-black tracking-tight text-ink">
              {t.title}
            </h2>
            <p className="mt-1 text-xs font-medium text-ink-muted">{t.sub}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t.close}
            className="shrink-0 rounded-full bg-surface-subtle p-2 text-ink-muted transition-colors hover:bg-danger-tint hover:text-danger disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {/* The choices and the preview scroll as one, so a short laptop screen still shows a useful
            run of rows instead of four squeezed under the controls. */}
        <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
        {/* --- what to change --- */}
        <div className="space-y-4 border-b border-line px-6 py-5">
          <label className="block space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{t.list}</span>
            <select
              value={listId}
              onChange={(e) => changeList(e.target.value)}
              disabled={saving}
              className="w-full rounded-xl border border-line bg-surface-subtle px-4 py-3 text-sm font-semibold text-ink outline-none transition-all focus:border-accent focus:bg-surface disabled:opacity-60"
            >
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex gap-1 rounded-xl border border-line bg-surface-subtle p-1" role="group" aria-label={`${t.raise} / ${t.lower}`}>
              <button type="button" aria-pressed={direction === "raise"} onClick={() => setDirection("raise")} disabled={saving} className={segment(direction === "raise")}>
                <Plus size={14} /> {t.raise}
              </button>
              <button type="button" aria-pressed={direction === "lower"} onClick={() => setDirection("lower")} disabled={saving} className={segment(direction === "lower")}>
                <Minus size={14} /> {t.lower}
              </button>
            </div>
            <div className="flex gap-1 rounded-xl border border-line bg-surface-subtle p-1" role="group" aria-label={`${t.percent} / ${t.amount}`}>
              <button type="button" aria-pressed={kind === "percent"} onClick={() => changeKind("percent")} disabled={saving} className={segment(kind === "percent")}>
                {t.percent}
              </button>
              <button type="button" aria-pressed={kind === "amount"} onClick={() => changeKind("amount")} disabled={saving} className={segment(kind === "amount")}>
                {t.amount}
              </button>
            </div>
          </div>

          <div>
            <label className="flex items-center gap-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{t.howMuch}</span>
              <span className="relative flex-1">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={valueText}
                  onChange={(e) => setValueText(e.target.value)}
                  disabled={saving}
                  autoFocus
                  className={`w-full rounded-xl border border-line bg-surface-subtle py-3 font-figure text-lg font-bold tabular-nums text-ink outline-none transition-all focus:border-accent focus:bg-surface disabled:opacity-60 ${
                    isRTL ? "pl-16 pr-4" : "pl-4 pr-16"
                  }`}
                />
                <span
                  className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-xs font-bold uppercase text-ink-muted ${
                    isRTL ? "left-4" : "right-4"
                  }`}
                >
                  {kind === "percent" ? "%" : currency}
                </span>
              </span>
            </label>
            {/* What this does and does not touch, read before the list rather than under it. */}
            <ul className="mt-2 space-y-1 text-[11px] font-semibold text-ink-muted">
              <li>{t.rounding}</li>
              {!isStandard && preview.fallbackCount > 0 && <li>{t.fallback(preview.fallbackCount)}</li>}
              {isStandard && hasCompanyLists && <li>{t.standardNote}</li>}
              <li>{t.kept}</li>
            </ul>
          </div>
        </div>

        {/* --- the preview --- */}
        {preview.rows.length > 0 && (
          <div className="sticky top-0 z-10 flex min-h-11 items-center justify-between gap-3 border-b border-line bg-surface-subtle px-6 py-2.5">
            {typed ? (
              <>
                <label className={`flex items-center gap-2 text-xs font-bold ${movable.length > 0 ? "text-ink-body" : "text-ink-muted"}`}>
                  <input
                    type="checkbox"
                    checked={allOn}
                    onChange={toggleAll}
                    disabled={saving || movable.length === 0}
                    className="h-4 w-4 accent-[var(--ink-slab)]"
                  />
                  {t.tickAll}
                </label>
                <span className="font-figure text-xs font-bold text-ink-body">{t.count(selected.length, preview.rows.length)}</span>
              </>
            ) : (
              <span className="text-xs font-bold text-ink-muted">{t.typeFirst}</span>
            )}
          </div>
        )}

        <div>
          {preview.rows.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm font-bold text-ink-muted">{t.empty}</p>
          ) : (
            <ul>
              {preview.rows.map((r) => {
                const on = isOn(r);
                const why = reason(r);
                return (
                  <li key={r.id} className="border-b border-line last:border-b-0">
                    <label
                      className={`flex items-center gap-3 px-6 py-3 ${r.tickable && !saving ? "cursor-pointer hover:bg-surface-subtle" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={saving || !r.tickable}
                        onChange={(e) => setPicked((p) => ({ ...p, [r.id]: e.target.checked }))}
                        className="h-4 w-4 shrink-0 accent-[var(--ink-slab)] disabled:opacity-40"
                      />
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm font-bold ${on || !typed ? "text-ink" : "text-ink-muted"}`}>
                          {serviceDisplayName(r, ar)}
                        </span>
                        {why && <span className="block text-[11px] font-semibold text-ink-muted">{why}</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 font-figure tabular-nums">
                        <span className={`text-sm font-semibold ${on ? "text-ink-muted line-through" : "text-ink-body"}`}>
                          {figure(r.current)}
                        </span>
                        {on && (
                          <>
                            <ArrowRight size={13} className={`text-ink-muted ${isRTL ? "rotate-180" : ""}`} />
                            <span className="text-sm font-black text-ink">{figure(r.next)}</span>
                          </>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        </div>

        {/* --- the two answers --- */}
        <div className="border-t border-line px-6 py-4">
          <div className="flex gap-2 sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="shrink-0 rounded-xl border border-line px-5 py-3 text-sm font-bold text-ink-body transition hover:bg-surface-subtle disabled:opacity-50"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              onClick={approve}
              disabled={saving || !typed || selected.length === 0}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-6 py-3 text-sm font-bold text-ink-on-accent shadow-md transition hover:bg-accent-strong disabled:opacity-40 sm:flex-none"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
              {t.approve(typed ? selected.length : 0)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
