"use client";

/**
 * Claude's advice for the month, one short idea per bubble: what happened, what to do, warnings.
 *
 * The numbers above never wait for it. When the advice cannot be written (no key, no credit) the
 * last advice stays with its date and a quiet "paused" beside the title; with none at all, the
 * paused line stands alone.
 */
import { Sparkles } from "lucide-react";
import type { Advice } from "@/lib/marketing/advice";
import { analysisText, momentText } from "./text";

export default function AdviceCard({ advice, paused, isAr }: { advice: Advice | null; paused: boolean; isAr: boolean }) {
  const t = analysisText(isAr);
  const groups = advice
    ? [
        { key: "happened", title: t.happened, items: advice.happened },
        { key: "actions", title: t.actions, items: advice.actions },
        { key: "warnings", title: t.warnings, items: advice.warnings },
      ].filter((g) => g.items.length > 0)
    : [];

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-black tracking-tight text-ink">
          <Sparkles size={15} className="text-ink-muted" />
          {t.adviceTitle}
        </h3>
        {paused && groups.length > 0 && <span className="text-[11px] font-semibold text-ink-muted">{t.advicePaused}</span>}
      </div>

      {groups.length === 0 ? (
        <p className="text-[13px] font-semibold text-ink-muted">{paused ? t.advicePaused : t.adviceNone}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {groups.map((g) => (
            <div key={g.key} className="min-w-0">
              <p className="mb-2.5 font-display text-[11px] font-black uppercase tracking-[0.18em] text-ink-muted">{g.title}</p>
              <ul className="flex flex-col gap-2">
                {g.items.map((item, i) => (
                  <li
                    key={i}
                    dir="auto"
                    className="rounded-2xl bg-surface-subtle px-3.5 py-2.5 text-[13px] font-medium leading-relaxed text-ink-body"
                  >
                    {isAr ? item.ar : item.en}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {advice && <p className="mt-5 text-[11px] font-semibold text-ink-faint">{t.written(momentText(advice.writtenAt, isAr))}</p>}
    </section>
  );
}
