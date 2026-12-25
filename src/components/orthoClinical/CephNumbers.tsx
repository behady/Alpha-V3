"use client";

/**
 * The measurements read off the film: a short summary on top, then every number with its norm,
 * whether it is inside it, and one line saying what it means for this patient.
 *
 * Every figure and sentence comes from `analyzeCeph` (plain arithmetic on the points). Nothing here
 * is written by AI, so what the dentist reads is exactly what the points say.
 */

import { AlertTriangle, ArrowDown, ArrowUp, Check, Ruler } from "lucide-react";
import type { CephAnalysis, CephMeasureGroup, CephMeasurement, CephWarning } from "@/lib/orthoClinical/cephMath";

const NBSP = "\u00A0";

const GROUPS: Array<{ key: CephMeasureGroup; en: string; ar: string }> = [
  { key: "skeletal_ap", en: "Skeletal, front to back", ar: "Skeletal: قدّام وورا" },
  { key: "skeletal_vertical", en: "Skeletal, vertical", ar: "Skeletal: رأسي" },
  { key: "dental", en: "Teeth", ar: "الأسنان" },
  { key: "soft", en: "Soft tissue", ar: "Soft tissue" },
];

function unitMark(unit: CephMeasurement["unit"]): string {
  if (unit === "deg") return "°";
  if (unit === "pct") return "%";
  return `${NBSP}mm`;
}

/** One decimal is as fine as a hand-placed point can honestly claim; "-0.0" never shows. */
export function cephNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(1).replace(/\.0$/, "");
}

export function cephValueText(m: Pick<CephMeasurement, "value" | "unit">): string {
  return m.value === null || !Number.isFinite(m.value) ? "—" : `${cephNumber(m.value)}${unitMark(m.unit)}`;
}

/**
 * A finding or meaning line. The maths wraps each "SN-GoGn 21.7°" inside an Arabic sentence in
 * direction marks so it reads left to right; here each such pair is also kept on one line. Split
 * across two, half of it lands on the far side of the Arabic words and the line stops making sense.
 */
export function CephLineText({ text }: { text: string }) {
  const parts = text.split(/(\u2066[^\u2069]*\u2069)/);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, index) => (part.startsWith("\u2066") ? <span key={index} className="whitespace-nowrap">{part}</span> : part))}
    </>
  );
}

/**
 * A problem with the film as a whole (it is on its side or upside down). It goes above everything,
 * because it explains why some rows below are empty and must be read before any number is.
 */
export function CephWarningBanner({ warning, ar }: { warning: CephWarning; ar: boolean }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-warn/30 bg-warn-tint p-4">
      <AlertTriangle size={20} className="mt-0.5 shrink-0 text-warn" />
      <p className="text-[15px] font-bold leading-snug text-ink">{ar ? warning.ar : warning.en}</p>
    </div>
  );
}

function normText(m: CephMeasurement): string {
  return `${cephNumber(m.norm)}${unitMark(m.unit)} ± ${cephNumber(m.sd)}`;
}

/**
 * Where the value sits against its norm: the shaded middle is norm ± 1 SD, the whole track ± 3 SD.
 * Low is always on the left, in Arabic too, the way a number line is read.
 */
function NormBar({ m }: { m: CephMeasurement }) {
  if (m.value === null || !Number.isFinite(m.value) || !(m.sd > 0)) return null;
  const at = Math.min(1, Math.max(0, (m.value - (m.norm - 3 * m.sd)) / (6 * m.sd)));
  return (
    <span dir="ltr" aria-hidden="true" className="relative block h-1.5 w-full max-w-[8.5rem] rounded-full bg-surface-muted">
      <span className="absolute inset-y-0 left-1/3 w-1/3 rounded-full bg-line-strong" />
      <span
        className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface ${m.caution ? "bg-ink-muted" : m.status === "normal" ? "bg-ok" : "bg-warn"}`}
        style={{ left: `${at * 100}%` }}
      />
    </span>
  );
}

function StatusChip({ m, ar }: { m: CephMeasurement; ar: boolean }) {
  const base = "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[13px] font-bold whitespace-nowrap";
  // A rough-guide row gets no verdict: a green or amber chip would claim more than the number can.
  if (m.caution) {
    return <span className={`${base} bg-surface-muted text-ink-body`}>{ar ? "رقم تقريبي" : "Rough guide"}</span>;
  }
  if (m.status === "normal") {
    return <span className={`${base} bg-ok-tint text-ok`}><Check size={13} />{ar ? "طبيعي" : "Within norm"}</span>;
  }
  if (m.status === "high") {
    return <span className={`${base} bg-warn-tint text-warn`}><ArrowUp size={13} />{ar ? "أعلى" : "Above"}</span>;
  }
  if (m.status === "low") {
    return <span className={`${base} bg-warn-tint text-warn`}><ArrowDown size={13} />{ar ? "أقل" : "Below"}</span>;
  }
  return null;
}

function Row({ m, ar, hasScale }: { m: CephMeasurement; ar: boolean; hasScale: boolean }) {
  const measured = m.value !== null && Number.isFinite(m.value) && m.status !== "na";
  const meaning = ar ? m.meaningAr : m.meaningEn;
  // A row with no value says what it is waiting for, so "—" is never a dead end.
  const waiting = m.missing.length > 0
    ? <>{ar ? "ناقص: " : "Missing: "}<bdi dir="ltr">{m.missing.join(", ")}</bdi></>
    : m.heldBack === "not_upright"
      ? (ar ? "محتاج الأشعة معدولة" : "Needs the film upright")
      : m.needsScale && !hasScale
        ? (ar ? "محتاج المقياس" : "Needs the scale")
        : (ar ? "مش متاح" : "Not available");
  const caution = m.caution ? (ar ? m.caution.ar : m.caution.en) : "";
  return (
    <li className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-[15px] font-bold text-ink">{ar ? m.ar : m.en}</span>
        <bdi dir="ltr" className={`shrink-0 font-figure text-[17px] font-black ${measured ? "text-ink" : "text-ink-faint"}`}>
          {measured ? cephValueText(m) : "—"}
        </bdi>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className="text-[13px] text-ink-muted">
          {ar ? "الطبيعي " : "Norm "}
          <bdi dir="ltr" className="font-figure">{normText(m)}</bdi>
        </span>
        {measured ? <StatusChip m={m} ar={ar} /> : <span className="text-[13px] font-bold text-ink-muted">{waiting}</span>}
      </div>
      {measured && (
        <div className="mt-2 grid gap-1.5">
          <NormBar m={m} />
          {meaning && <p className="text-[14px] leading-snug text-ink-body"><CephLineText text={meaning} /></p>}
          {caution && (
            <p className="rounded-lg bg-surface-muted px-3 py-2 text-[13px] font-bold leading-snug text-ink-body">{caution}</p>
          )}
        </div>
      )}
    </li>
  );
}

export default function CephNumbers({ ar, analysis, hasScale, onSetScale }: {
  ar: boolean;
  analysis: CephAnalysis;
  /** Whether the film has its ruler calibration; without it the millimetre rows wait. */
  hasScale: boolean;
  /** Given only to someone who may edit, and only shown while millimetre rows are waiting for it. */
  onSetScale?: () => void;
}) {
  const { measurements, summary } = analysis;
  // A row held back by the film itself is not waiting for the scale: setting it would change nothing.
  const waitingForScale = !hasScale && measurements.some((m) => m.needsScale && m.value === null && m.missing.length === 0 && !m.heldBack);
  const measuredCount = measurements.filter((m) => m.value !== null && m.status !== "na").length;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {analysis.warning && <CephWarningBanner warning={analysis.warning} ar={ar} />}

      <section className="rounded-2xl border border-ortho-line bg-ortho-tint p-4 md:p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[17px] font-black text-ink">{ar ? "الملخص" : "Summary"}</h3>
          <span className="text-[13px] font-bold text-ink-muted">
            <bdi dir="ltr" className="font-figure">{analysis.placed}</bdi>
            {ar ? " من " : " of "}
            <bdi dir="ltr" className="font-figure">{analysis.total}</bdi>
            {ar ? " نقطة" : " points"}
          </span>
        </div>
        {summary.lines.length > 0 ? (
          <ul className="mt-3 grid gap-2">
            {summary.lines.map((line, index) => (
              <li key={index} className="flex items-start gap-2.5 text-[15px] font-bold leading-snug text-ink">
                <span aria-hidden="true" className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-ortho" />
                <span><CephLineText text={ar ? line.ar : line.en} /></span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[15px] text-ink-body">
            {ar ? "لسه النقط مش كفاية عشان نطلّع قراءة. كمّل النقط الناقصة." : "Not enough points yet for a reading. Place the missing points."}
          </p>
        )}
      </section>

      {waitingForScale && onSetScale && (
        <button
          type="button"
          onClick={onSetScale}
          className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-start hover:bg-surface-muted"
        >
          <Ruler size={18} className="shrink-0 text-ink-muted" />
          <span className="text-[14px] font-bold leading-snug text-ink-strong">
            {ar ? "أرقام الـ mm محتاجة المقياس. دوس هنا واضبطه." : "The mm numbers need the scale. Tap to set it."}
          </span>
        </button>
      )}

      {measuredCount === 0 && !waitingForScale ? null : GROUPS.map((group) => {
        const rows = measurements.filter((m) => m.group === group.key);
        if (rows.length === 0) return null;
        return (
          <section key={group.key}>
            <h4 className="mb-2 px-1 text-sm font-bold text-ink-muted">{ar ? group.ar : group.en}</h4>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {rows.map((m) => <Row key={m.key} m={m} ar={ar} hasScale={hasScale} />)}
            </ul>
          </section>
        );
      })}

      <p className="px-1 text-[13px] leading-snug text-ink-muted">
        {ar
          ? "الأرقام محسوبة من النقط اللي على الأشعة. راجع النقط قبل ما تعتمد عليها."
          : "The numbers are worked out from the points on the film. Check the points before you rely on them."}
      </p>
    </div>
  );
}
