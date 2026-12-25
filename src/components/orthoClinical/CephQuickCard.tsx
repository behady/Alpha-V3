"use client";

/**
 * The ceph in brief, shown on top of the diagnosis step: the findings in plain words and the
 * handful of numbers a dentist quotes while dictating, so nobody has to go back a step to read them.
 *
 * It only reads. Everything on it is worked out from the points by `analyzeCeph`; when there is no
 * film or no tracing it says so quietly and offers the way to the ceph step.
 */

import { useMemo } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, ScanLine } from "lucide-react";
import { analyzeCeph, type CephMeasurement } from "@/lib/orthoClinical/cephMath";
import type { CephData } from "@/lib/orthoClinical/types";
import { CephLineText, cephValueText } from "./CephNumbers";

/** The numbers quoted most at the chair, in the order they are said. Keys are `analyzeCeph`'s. */
const HEADLINE: Array<{ key: string; label: string }> = [
  { key: "sna", label: "SNA" },
  { key: "snb", label: "SNB" },
  { key: "anb", label: "ANB" },
  { key: "sn_gogn", label: "SN-GoGn" },
  { key: "fma", label: "FMA" },
  { key: "u1_sn", label: "U1-SN" },
  { key: "impa", label: "IMPA" },
  { key: "interincisal", label: "U1-L1" },
];

function OpenButton({ ar, label, onOpen }: { ar: boolean; label: string; onOpen: () => void }) {
  const Arrow = ar ? ArrowLeft : ArrowRight;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-ortho-line bg-surface px-4 text-[14px] font-bold text-ink-strong hover:bg-surface-muted"
    >
      {label}
      <Arrow size={16} />
    </button>
  );
}

export default function CephQuickCard({ ar, ceph, onOpen }: { ar: boolean; ceph: CephData; onOpen?: () => void }) {
  const image = ceph.image;
  const analysis = useMemo(
    () => (image
      ? analyzeCeph(ceph.landmarks || {}, image.width > 0 && image.height > 0 ? { width: image.width, height: image.height } : null, ceph.mmPerPx)
      : null),
    [image, ceph.landmarks, ceph.mmPerPx],
  );

  const shell = "rounded-2xl border border-ortho-line bg-ortho-tint p-4";

  if (!image || !analysis || analysis.placed === 0) {
    // Three quiet reasons there is nothing to read yet. None of them is an error: the ceph is optional.
    const title = !image
      ? ceph.skipped
        ? (ar ? "الـ Ceph اتساب لبعدين" : "The ceph was left for later")
        : (ar ? "لسه مفيش Ceph" : "No ceph yet")
      : (ar ? "الأشعة موجودة، ولسه من غير نقط" : "The film is here, with no points yet");
    const text = !image
      ? (ar ? "تقدر تكتب التشخيص من غيره، وتضيفه في أي وقت." : "You can write the diagnosis without it, and add it any time.")
      : (ar ? "حط النقط عشان الأرقام تظهر هنا." : "Place the points and the numbers show up here.");
    return (
      <section className={`${shell} flex flex-wrap items-center gap-3`}>
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface text-ortho">
          <ScanLine size={20} />
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <h3 className="text-[15px] font-black leading-snug text-ink">{title}</h3>
          <p className="mt-0.5 text-[14px] leading-snug text-ink-body">{text}</p>
        </div>
        {onOpen && <OpenButton ar={ar} label={!image ? (ar ? "ضيف الـ Ceph" : "Add the ceph") : (ar ? "افتح الـ Ceph" : "Open the ceph")} onOpen={onOpen} />}
      </section>
    );
  }

  const byKey = new Map<string, CephMeasurement>(analysis.measurements.map((m) => [m.key, m]));
  const cells = HEADLINE.flatMap((h) => {
    const m = byKey.get(h.key);
    return m ? [{ label: h.label, m }] : [];
  });
  const lines = analysis.summary.lines;

  return (
    <section className={shell}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[16px] font-black leading-snug text-ink">{ar ? "الـ Ceph باختصار" : "The ceph in brief"}</h3>
          <p className="mt-0.5 text-[13px] font-bold text-ink-muted">
            <bdi dir="ltr" className="font-figure">{analysis.placed}</bdi>
            {ar ? " من " : " of "}
            <bdi dir="ltr" className="font-figure">{analysis.total}</bdi>
            {ar ? " نقطة" : " points"}
            {ceph.model ? (ar ? " · Tracing بالذكاء الاصطناعي" : " · traced by AI") : ""}
          </p>
        </div>
        {onOpen && <OpenButton ar={ar} label={ar ? "افتح" : "Open"} onOpen={onOpen} />}
      </div>

      {analysis.warning && (
        // The numbers on this card do not depend on how the film lies, but the dentist is about to
        // dictate from it, and should know here that some findings are missing and why.
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-warn-tint px-3 py-2 text-[14px] font-bold leading-snug text-ink">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" />
          <span>{ar ? analysis.warning.ar : analysis.warning.en}</span>
        </p>
      )}

      {lines.length > 0 ? (
        <ul className="mt-3 grid gap-1.5">
          {lines.map((line, index) => (
            <li key={index} className="flex items-start gap-2.5 text-[15px] font-bold leading-snug text-ink">
              <span aria-hidden="true" className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-ortho" />
              <span><CephLineText text={ar ? line.ar : line.en} /></span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[14px] leading-snug text-ink-body">
          {ar ? "النقط لسه مش كفاية عشان تطلع قراءة." : "Not enough points yet for a reading."}
        </p>
      )}

      {cells.length > 0 && (
        // Always left to right: these are the same abbreviations and figures in both languages.
        <dl dir="ltr" className="mt-4 grid grid-cols-4 gap-x-2 gap-y-3 border-t border-ortho-line pt-3 sm:grid-cols-8">
          {cells.map(({ label, m }) => {
            const measured = m.value !== null && m.status !== "na";
            const off = measured && m.status !== "normal";
            return (
              <div key={m.key} className="min-w-0">
                <dt className="truncate text-[11.5px] font-bold text-ink-muted">{label}</dt>
                <dd className={`mt-0.5 flex items-center gap-1 font-figure text-[15.5px] font-black ${measured ? "text-ink" : "text-ink-faint"}`}>
                  {measured ? cephValueText(m) : "—"}
                  {off && (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn"
                      role="img"
                      aria-label={m.status === "high" ? (ar ? "أعلى من الطبيعي" : "above the norm") : (ar ? "أقل من الطبيعي" : "below the norm")}
                    />
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
