"use client";

import { Copy, Plus, X } from "lucide-react";
import type { WeekDayKey } from "@/lib/clinicSchedule";
import { EDITOR_DAY_ORDER, MAX_SHIFTS, daysProblem, type DaysText } from "@/lib/dayHours";

const DAY_AR: Record<WeekDayKey, string> = {
  saturday: "السبت", sunday: "الأحد", monday: "الإثنين", tuesday: "الثلاثاء",
  wednesday: "الأربعاء", thursday: "الخميس", friday: "الجمعة",
};
const DAY_EN: Record<WeekDayKey, string> = {
  saturday: "Saturday", sunday: "Sunday", monday: "Monday", tuesday: "Tuesday",
  wednesday: "Wednesday", thursday: "Thursday", friday: "Friday",
};

const TIME =
  "w-[8.75rem] rounded-xl border border-line bg-surface-subtle px-3 py-2 text-sm font-bold text-ink outline-none focus:border-accent focus:bg-surface";

/**
 * Hours that differ by day, and a second shift (a midday break). Off by default: most clinics
 * keep one range every day, and the two time boxes above stay the whole job for them. Switched
 * on, each day gets its own row: open or closed, one shift, "+ فترة تانية" for a second.
 * The parent owns the state (lib/dayHours); this only draws it.
 */
export default function DayHoursEditor({
  ar,
  days,
  onToggle,
  onChange,
  labels,
}: {
  ar: boolean;
  /** The two switch buttons' words, when this is not the clinic's own week (a branch's hours). */
  labels?: { off: string; on: string };
  /** null = same hours every day. */
  days: DaysText | null;
  onToggle: (on: boolean) => void;
  onChange: (days: DaysText) => void;
}) {
  const on = days !== null;
  const problem = days ? daysProblem(days) : null;

  const setDay = (day: WeekDayKey, list: DaysText[WeekDayKey]) => days && onChange({ ...days, [day]: list });
  const copyToAll = (from: WeekDayKey) => {
    if (!days) return;
    const next = { ...days };
    // Only to the days that are open: copying must not quietly open the clinic on its day off.
    for (const d of EDITOR_DAY_ORDER) if (d !== from && next[d].length) next[d] = days[from].map((s) => ({ ...s }));
    onChange(next);
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[false, true].map((value) => (
          <button
            key={String(value)}
            type="button"
            aria-pressed={on === value}
            onClick={() => onToggle(value)}
            className={`rounded-xl border px-4 py-3 text-start text-sm font-bold transition-colors ${
              on === value ? "border-accent bg-accent-tint text-ink" : "border-line bg-surface-subtle text-ink-muted hover:border-line-strong"
            }`}
          >
            {labels
              ? value ? labels.on : labels.off
              : value
                ? ar ? "مواعيد مختلفة لكل يوم أو فترتين" : "Different hours per day, or two shifts"
                : ar ? "نفس المواعيد كل يوم" : "Same hours every day"}
          </button>
        ))}
      </div>

      {days && (
        <div className="divide-y divide-line rounded-2xl border border-line bg-surface">
          {EDITOR_DAY_ORDER.map((day) => {
            const list = days[day];
            const open = list.length > 0;
            const bad = problem?.day === day;
            return (
              <div key={day} className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 ${bad ? "bg-danger-tint" : ""}`}>
                <span className="w-20 shrink-0 text-sm font-black text-ink">{ar ? DAY_AR[day] : DAY_EN[day]}</span>
                <button
                  type="button"
                  onClick={() => setDay(day, open ? [] : [{ start: "10:00", end: "22:00" }])}
                  className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-black ${
                    open ? "bg-ok-tint text-ok" : "bg-surface-subtle text-ink-muted"
                  }`}
                >
                  {open ? (ar ? "شغالين" : "Open") : ar ? "أجازة" : "Closed"}
                </button>
                {open && (
                  <div className="flex min-w-0 basis-full flex-col gap-2 sm:basis-auto sm:flex-1">
                    {list.map((shift, i) => (
                      <div key={i} className="flex flex-wrap items-center gap-2" dir="ltr">
                        <input
                          type="time"
                          value={shift.start}
                          aria-label={ar ? "من" : "From"}
                          onChange={(e) => setDay(day, list.map((s, j) => (j === i ? { ...s, start: e.target.value } : s)))}
                          className={TIME}
                        />
                        <span className="text-xs font-bold text-ink-muted">{ar ? "لـ" : "to"}</span>
                        <input
                          type="time"
                          value={shift.end}
                          aria-label={ar ? "لحد" : "Until"}
                          onChange={(e) => setDay(day, list.map((s, j) => (j === i ? { ...s, end: e.target.value } : s)))}
                          className={TIME}
                        />
                        {i > 0 && (
                          <button
                            type="button"
                            onClick={() => setDay(day, list.filter((_, j) => j !== i))}
                            aria-label={ar ? "شيل الفترة دي" : "Remove this shift"}
                            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink"
                          >
                            <X size={15} />
                          </button>
                        )}
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center gap-3">
                      {list.length < MAX_SHIFTS && (
                        <button
                          type="button"
                          onClick={() => setDay(day, [...list, { start: "17:00", end: "21:00" }])}
                          className="inline-flex items-center gap-1 text-xs font-bold text-ink-muted hover:text-ink"
                        >
                          <Plus size={13} /> {ar ? "فترة تانية" : "Second shift"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => copyToAll(day)}
                        className="inline-flex items-center gap-1 text-xs font-bold text-ink-muted hover:text-ink"
                      >
                        <Copy size={12} /> {ar ? "نفس المواعيد لباقي الأيام" : "Same for the other days"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {problem && (
        <p className="text-sm font-bold text-danger">
          {problem.code === "order"
            ? ar
              ? `${DAY_AR[problem.day]}: ميعاد القفل لازم يكون بعد ميعاد الفتح.`
              : `${DAY_EN[problem.day]}: closing must be after opening.`
            : ar
              ? `${DAY_AR[problem.day]}: الفترتين داخلين في بعض.`
              : `${DAY_EN[problem.day]}: the two shifts overlap.`}
        </p>
      )}
    </div>
  );
}
