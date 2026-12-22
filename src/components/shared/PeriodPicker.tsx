"use client";

/**
 * The period, as ONE button in the phone header.
 *
 * A row of period pills (or a select and two date boxes) took a line of its own under the title and
 * made the header too thick (owner, 2026-12-22). The button says which period is on screen; tapping
 * it opens a sheet with the quick choices, each with its dates, and any month of any year. `custom`
 * adds two date boxes for the pages that always allowed a day or a range of their own.
 *
 * Below lg only: from lg up every page keeps the controls it had.
 */

import { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { dayText, getToday, monthRange, periodKeyOf, periodName, PRESET_WORDS, rangeFor, type DateRange, type RangePreset } from "@/lib/reportHelpers";
import PhoneSheet, { sheetButton, sheetButtonDark, sheetButtonOn } from "./PhoneSheet";

type Preset = Exclude<RangePreset, "custom">;

const MONTHS = {
  ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

export default function PeriodPicker({
  value,
  onChange,
  presets = ["today", "week", "month", "lastMonth"],
  custom = false,
  tourOpens,
}: {
  value: DateRange;
  /** `key` is what was picked: a preset, a month ("2026-09"), or "custom". */
  onChange: (range: DateRange, key: string) => void;
  presets?: readonly Preset[];
  custom?: boolean;
  /** Tour anchors a guided lesson should ring this button for (they are hidden on a phone). */
  tourOpens?: string;
}) {
  const { language, isRTL } = useLanguage();
  const isAr = language === "ar";
  const today = getToday();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const active = periodKeyOf(value, today);
  const name = periodName(value, isAr, today);
  const thisYear = Number(today.slice(0, 4));

  const start = () => {
    setYear(Math.min(thisYear, Number(value.end.slice(0, 4)) || thisYear));
    setFrom(value.start);
    setTo(value.end);
    setOpen(true);
  };
  const pick = (range: DateRange, key: string) => {
    setOpen(false);
    onChange(range, key);
  };

  const Older = isRTL ? ChevronRight : ChevronLeft;
  const Newer = isRTL ? ChevronLeft : ChevronRight;
  const yearButton = "grid size-11 place-items-center rounded-full bg-surface-muted text-ink disabled:opacity-30";
  const dateBox = "min-h-[42px] w-full min-w-0 rounded-xl border border-line-strong bg-surface px-3 text-[16px] font-semibold text-ink outline-none focus:border-ink-slab";

  return (
    <>
      <button
        type="button"
        onClick={start}
        aria-haspopup="dialog"
        aria-label={`${isAr ? "الفترة" : "Period"}: ${name}`}
        data-tour-opens={tourOpens}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-accent px-3.5 text-[13px] font-semibold text-ink lg:hidden"
      >
        {name}
        <ChevronDown size={14} strokeWidth={2.5} aria-hidden />
      </button>

      {open && (
        <PhoneSheet title={isAr ? "الفترة" : "Period"} onClose={() => setOpen(false)}>
          <div className="grid grid-cols-2 gap-2">
            {presets.map((p) => {
              const r = rangeFor(p, today);
              return (
                <button key={p} type="button" aria-pressed={active === p} onClick={() => pick(r, p)} className={`${active === p ? sheetButtonOn : sheetButton} min-h-[52px] flex-col`}>
                  {PRESET_WORDS[p][isAr ? "ar" : "en"]}
                  <span className="text-[12px] font-medium leading-tight opacity-75">
                    {r.start === r.end ? dayText(r.start, isAr) : `${dayText(r.start, isAr)} – ${dayText(r.end, isAr)}`}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="mt-1 text-[12.5px] font-medium text-ink-body">{isAr ? "أو اختار أي شهر" : "Or pick any month"}</p>
          <div className="-mt-1 flex items-center justify-between text-[16px] font-bold">
            <button type="button" className={yearButton} aria-label={isAr ? "السنة اللي فاتت" : "Previous year"} disabled={year <= 2015} onClick={() => setYear(year - 1)}>
              <Older size={20} />
            </button>
            <span className="font-figure" aria-live="polite">{year}</span>
            <button type="button" className={yearButton} aria-label={isAr ? "السنة الجاية" : "Next year"} disabled={year >= thisYear} onClick={() => setYear(year + 1)}>
              <Newer size={20} />
            </button>
          </div>
          <div className="-mt-1 grid grid-cols-3 gap-2">
            {MONTHS[isAr ? "ar" : "en"].map((label, i) => {
              const key = `${year}-${String(i + 1).padStart(2, "0")}`;
              const range = monthRange(key, today);
              const isOn = active === key || (active === "month" && key === today.slice(0, 7)) || (active === "lastMonth" && value.start.startsWith(key));
              return (
                <button key={key} type="button" aria-pressed={isOn} disabled={key > today.slice(0, 7)} onClick={() => pick(range, key)} className={`${isOn ? sheetButtonOn : sheetButton} px-0`}>
                  {label}
                </button>
              );
            })}
          </div>

          {custom && (
            <>
              <p className="mt-1 text-[12.5px] font-medium text-ink-body">{isAr ? "أو يوم أو مدة معينة" : "Or a day or range of your own"}</p>
              <div className="-mt-1 grid grid-cols-2 gap-2">
                <label className="min-w-0 text-[12.5px] font-semibold text-ink-body">
                  {isAr ? "من" : "From"}
                  <input
                    type="date"
                    value={from}
                    onChange={(e) => {
                      setFrom(e.target.value);
                      if (e.target.value > to) setTo(e.target.value);
                    }}
                    className={`${dateBox} mt-1`}
                  />
                </label>
                <label className="min-w-0 text-[12.5px] font-semibold text-ink-body">
                  {isAr ? "لـ" : "To"}
                  <input
                    type="date"
                    value={to}
                    onChange={(e) => {
                      setTo(e.target.value);
                      if (e.target.value && e.target.value < from) setFrom(e.target.value);
                    }}
                    className={`${dateBox} mt-1`}
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={!from || !to}
                onClick={() => pick({ start: from, end: to }, "custom")}
                className={sheetButtonDark}
              >
                {isAr ? "اعرض المدة دي" : "Show these dates"}
              </button>
            </>
          )}

          <button type="button" onClick={() => setOpen(false)} className={sheetButton}>
            {isAr ? "إلغاء" : "Cancel"}
          </button>
        </PhoneSheet>
      )}
    </>
  );
}
