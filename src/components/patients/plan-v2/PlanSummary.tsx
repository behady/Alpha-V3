"use client";

/**
 * Plan summary: "about 9 visits · 4 months" and the visit list, with the gaps a wait makes
 * ("About 2 weeks gap · 1 week wait after Root canal UR6"). Nothing here is booked yet — that is
 * reception's job once the patient agrees.
 */

import { spanWords, type Lang, type PlanLine, type ScheduledVisit } from "@/lib/plansV2";

export default function PlanSummary({
  title,
  schedule,
  lineById,
  nameOf,
  dentistName,
  lang,
}: {
  title: string;
  schedule: ScheduledVisit[];
  lineById: Map<string, PlanLine>;
  nameOf: (line: PlanLine) => string;
  dentistName: (id: string) => string;
  lang: Lang;
}) {
  const ar = lang === "ar";
  const waitWords = (days: number) => {
    if (days % 7 === 0 && days < 35) return spanWords(days / 7, lang);
    if (days < 35) return ar ? `${days} يوم` : `${days} days`;
    return spanWords(Math.round(days / 7), lang);
  };
  return (
    <div className="flex min-h-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4" data-tour="plan-v2-summary">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">{ar ? "ملخص الخطة" : "Plan summary"}</p>
        <p className="mt-1 text-[20px] font-black leading-tight text-ink">{title}</p>
        <p className="mt-0.5 text-[12.5px] font-medium text-ink-muted">
          {schedule.length
            ? ar ? "الاستقبال بيحجز الزيارات دي لما المريض يوافق." : "Reception books these visits once the patient agrees."
            : ar ? "العلاجات اللي بتضيفها بتتوزع على زيارات هنا." : "Treatments you add are spread over visits here."}
        </p>
      </div>
      <ol className="flex max-h-[340px] flex-col gap-0.5 overflow-y-auto pe-1">
        {schedule.map((v) => {
          const held = v.heldByLineId ? lineById.get(v.heldByLineId) : undefined;
          return (
            <li key={v.index}>
              {v.gapWeeks > 1 && (
                <div className="flex items-center gap-2 py-1.5 text-[12px] font-semibold text-accent-ink">
                  <span className="flex w-7 justify-center" aria-hidden>
                    <span className="h-4 w-0.5 bg-[repeating-linear-gradient(var(--color-accent)_0_3px,transparent_3px_6px)]" />
                  </span>
                  <span>
                    {ar ? `فاصل حوالي ${spanWords(v.gapWeeks - 1, lang)}` : `About ${spanWords(v.gapWeeks - 1, lang)} gap`}
                    {held && held.waitDays > 0
                      ? ar
                        ? ` · استنى ${waitWords(held.waitDays)} بعد ${nameOf(held)}`
                        : ` · ${waitWords(held.waitDays)} wait after ${nameOf(held)}`
                      : ""}
                  </span>
                </div>
              )}
              <div className="flex items-start gap-2.5 py-1.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong text-[12px] font-bold text-ink-body">
                  {v.index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold leading-snug text-ink">
                    {v.lines
                      .map((sl) => {
                        const line = lineById.get(sl.lineId);
                        if (!line) return "";
                        const many = line.visits > 1 ? ` ${sl.step + 1}/${line.visits}` : "";
                        return `${nameOf(line)}${many}`;
                      })
                      .filter(Boolean)
                      .join(" + ")}
                  </span>
                  <span className="block text-[11.5px] font-medium text-ink-muted">
                    {`~${v.minutes} ${ar ? "دقيقة" : "min"}`}
                    {v.dentistIds.length ? ` · ${v.dentistIds.map(dentistName).filter(Boolean).join(", ")}` : ""}
                    {` · ${ar ? "لسه متحجزتش" : "Not booked"}`}
                  </span>
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
