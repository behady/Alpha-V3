"use client";

/**
 * "Agreed work" in the booking pop-up (dentist web part 9, W5): the patient's plan jobs that are not
 * booked yet, grouped by plan visit, with tick boxes. Ticking only records which jobs this booking
 * is for (`planItems` on the appointment) — nothing is charged here, ever (owner, decision 6).
 * Rendered only when there is something to show (lib/agreedWorkForm showAgreedWork).
 */

import { planItemKey, planVisitWords, type OfferGroup, type PlanItem } from "@/lib/planBooking";
import { AGREED_WORK_WORDS } from "@/lib/agreedWorkForm";
import ToothText from "@/components/teeth/ToothText";
import { teethLabel, type ToothNumbering } from "@/lib/toothNumbering";

type Props = {
  offer: readonly OfferGroup[];
  /** Jobs this appointment holds that the plan no longer offers (line deleted, already started). */
  extras: readonly PlanItem[];
  ticked: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onToggleGroup: (group: OfferGroup) => void;
  lang: "en" | "ar";
  numbering: ToothNumbering;
};

const tick = "h-[18px] w-[18px] shrink-0 cursor-pointer rounded border-line-strong accent-ink-slab";

function Row({ it, on, onToggle, lang, numbering, note }: { it: PlanItem; on: boolean; onToggle: () => void; lang: "en" | "ar"; numbering: ToothNumbering; note?: string }) {
  const ar = lang === "ar";
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-subtle">
      <input type="checkbox" checked={on} onChange={onToggle} className={tick} />
      <span className="min-w-0 flex-1 text-[14.5px] font-semibold text-ink">
        {it.serviceName || (ar ? "علاج" : "Treatment")}
        {it.teeth.length > 0 && (
          <span className="ms-2 text-[13px] font-medium text-ink-body">
            <ToothText text={teethLabel(it.teeth, numbering)} system={numbering} />
          </span>
        )}
        {note && <span className="ms-2 text-[12.5px] font-medium text-ink-muted">· {note}</span>}
      </span>
      {it.minutes > 0 && (
        <span className="shrink-0 font-figure text-[12.5px] font-medium tabular-nums text-ink-muted">
          {it.minutes} {ar ? "د" : "min"}
        </span>
      )}
    </label>
  );
}

export default function AgreedWorkBox({ offer, extras, ticked, onToggle, onToggleGroup, lang, numbering }: Props) {
  if (!offer.length && !extras.length) return null;
  return (
    <section aria-label={AGREED_WORK_WORDS.title[lang]} data-tour="booking-agreed-work" className="max-w-2xl">
      <p className="pb-2 text-[13px] font-medium text-ink-muted">{AGREED_WORK_WORDS.hint[lang]}</p>
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        {offer.map((g) => {
          const keys = g.items.map(planItemKey);
          const all = keys.every((k) => ticked.has(k));
          const some = !all && keys.some((k) => ticked.has(k));
          return (
            <div key={`${g.planId}:${g.visit}`} className="border-b border-line last:border-b-0">
              <label className="flex min-h-10 cursor-pointer items-center gap-3 bg-surface-subtle px-3 py-2">
                <input
                  type="checkbox"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = some;
                  }}
                  onChange={() => onToggleGroup(g)}
                  aria-label={planVisitWords(g.title, g.visit, lang)}
                  className={tick}
                />
                <span className="text-[13px] font-bold text-ink-body">{planVisitWords(g.title, g.visit, lang)}</span>
              </label>
              {g.items.map((it) => {
                const k = planItemKey(it);
                return <Row key={k} it={it} on={ticked.has(k)} onToggle={() => onToggle(k)} lang={lang} numbering={numbering} />;
              })}
            </div>
          );
        })}
        {extras.length > 0 && (
          <div className="border-b border-line last:border-b-0">
            {extras.map((it) => {
              const k = planItemKey(it);
              return (
                <Row
                  key={k}
                  it={it}
                  on={ticked.has(k)}
                  onToggle={() => onToggle(k)}
                  lang={lang}
                  numbering={numbering}
                  note={AGREED_WORK_WORDS.onThisBooking[lang]}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
