"use client";

/**
 * The patient's record from the old Ortho page (`ortho_cases/{patientId}`), shown read-only in a
 * folded block under the new diagnosis sheet. Nothing is copied, changed or written from here.
 */

import { ChevronDown, History } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import type { OldOrthoRecord } from "./usePatientOrthoClinical";
import { fmtDay } from "./orthoUi";

/** Ceph values worth a line: numbers and non-empty short text. */
function cephLines(ceph: Record<string, unknown>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(ceph)) {
    if (typeof v === "number" && Number.isFinite(v)) out.push([k, String(Math.round(v * 10) / 10)]);
    else if (typeof v === "string" && v.trim() && v.length <= 80) out.push([k, v.trim()]);
    if (out.length >= 16) break;
  }
  return out;
}

export default function OrthoOldRecord({ record }: { record: OldOrthoRecord }) {
  const ar = useLanguage().language === "ar";
  const ceph = cephLines(record.ceph);
  const visits = record.visits.filter((v) => v.date || v.workDone || v.nextStep);
  const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? fmtDay(s.slice(0, 10), ar) : s || "—");

  return (
    <details className="group rounded-2xl border border-line bg-surface">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <History size={18} className="shrink-0 text-ink-muted" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-black text-ink">{ar ? "ملف التقويم القديم" : "Old ortho record"}</span>
          <span className="block truncate text-sm text-ink-muted">
            {ar ? "للقراءة بس، من صفحة التقويم القديمة" : "Read only, from the old Ortho page"}
            {visits.length > 0 && ` · ${ar ? `${visits.length} زيارة` : `${visits.length} visit${visits.length === 1 ? "" : "s"}`}`}
          </span>
        </span>
        <ChevronDown size={18} className="shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t border-line px-4 py-4 text-[15px] text-ink-body">
        {(record.status || record.startDate) && (
          <p>
            {record.status && <span className="font-bold text-ink">{record.status}</span>}
            {record.status && record.startDate && " · "}
            {record.startDate && `${ar ? "البداية" : "Started"} ${day(record.startDate)}`}
          </p>
        )}
        {record.diagnosis && (
          <div>
            <h5 className="mb-1 text-sm font-bold text-ink-muted">{ar ? "التشخيص" : "Diagnosis"}</h5>
            <p className="whitespace-pre-wrap">{record.diagnosis}</p>
          </div>
        )}
        {ceph.length > 0 && (
          <div>
            <h5 className="mb-1 text-sm font-bold text-ink-muted">{ar ? "قياسات السيفالومتري" : "Ceph numbers"}</h5>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
              {ceph.map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <dt className="font-bold text-ink">{k}</dt>
                  <dd className="font-figure" dir="ltr">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {visits.length > 0 && (
          <div>
            <h5 className="mb-1 text-sm font-bold text-ink-muted">{ar ? "الزيارات" : "Visits"}</h5>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {visits.map((v, i) => (
                <li key={i} className="px-3 py-2">
                  <p className="font-bold text-ink">
                    {typeof v.visitNo === "number" && `${ar ? "زيارة" : "Visit"} ${v.visitNo} · `}
                    {day(v.date)}
                  </p>
                  {v.workDone && <p className="whitespace-pre-wrap">{v.workDone}</p>}
                  {v.nextStep && (
                    <p className="text-ink-muted">
                      {ar ? "الخطوة الجاية" : "Next step"}: {v.nextStep}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!record.diagnosis && ceph.length === 0 && visits.length === 0 && (
          <p className="text-ink-muted">{ar ? "الملف القديم فاضي." : "The old record is empty."}</p>
        )}
      </div>
    </details>
  );
}
