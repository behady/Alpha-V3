"use client";

/**
 * What is wrong with the data itself, said plainly, each with the way to fix it:
 *
 *   - Too many new patients with no source (30% or more): the "required" switch is in Settings.
 *   - Meta not connected: ad cost comes only from what is typed in below.
 *   - The ad account is in another currency and has no rate (Ruling 17): the Owner or an Admin sets
 *     it right here; the server rebuilds the numbers before answering, so the line goes at once.
 *
 * Nothing to say → nothing drawn.
 */
import { type FormEvent, useId, useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { Slice } from "@/lib/marketing/analysisTypes";
import { analysisText, rateMissing, unknownSourcePct } from "./text";

/** Settings → "How patients find you" (src/config/settingsRegistry.ts, id "sources"). */
const SOURCES_SETTINGS_ROUTE = "/settings/patient-sources";

export default function DataWarnings({
  slice,
  metaConnected,
  currency,
  canSetRate,
  isAr,
  onSaveRate,
}: {
  slice: Slice;
  metaConnected: boolean;
  currency: { account: string | null; rate: number | null };
  /** Owner or Admin. */
  canSetRate: boolean;
  isAr: boolean;
  /** Saves the rate; true once saved and the numbers are rebuilt. */
  onSaveRate: (rate: number) => Promise<boolean>;
}) {
  const t = analysisText(isAr);
  const unknownPct = unknownSourcePct(slice);
  const needRate = rateMissing(currency);
  if (unknownPct === null && metaConnected && !needRate) return null;

  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <h3 className="mb-2 text-sm font-black tracking-tight text-ink">{t.warningsTitle}</h3>
      <ul className="divide-y divide-line">
        {unknownPct !== null && (
          <Line>
            <span>{t.unknownSource(unknownPct)}</span>{" "}
            <Link href={SOURCES_SETTINGS_ROUTE} className="font-black text-ink underline underline-offset-2">
              {t.openSettings}
            </Link>
          </Line>
        )}
        {!metaConnected && <Line>{t.metaMissing}</Line>}
        {needRate && (
          <Line>
            <span>{t.rateMissing(currency.account ?? "")}</span>
            {canSetRate ? (
              <RateForm currency={currency.account ?? ""} isAr={isAr} onSave={onSaveRate} />
            ) : (
              <span className="mt-1 block text-[11.5px] text-ink-muted">{t.rateAdminOnly}</span>
            )}
          </Line>
        )}
      </ul>
    </section>
  );
}

function Line({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 py-3">
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-ink-muted" />
      <div className="min-w-0 text-[13px] font-semibold leading-relaxed text-ink-body">{children}</div>
    </li>
  );
}

function RateForm({ currency, isAr, onSave }: { currency: string; isAr: boolean; onSave: (rate: number) => Promise<boolean> }) {
  const t = analysisText(isAr);
  const id = useId();
  const [value, setValue] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const rate = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(rate) && rate > 0;
  const saving = state === "saving";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || saving) return;
    setState("saving");
    setState((await onSave(rate)) ? "idle" : "failed");
  };

  return (
    <form onSubmit={submit} className="mt-2 flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="text-[12px] font-bold text-ink-body">
        {t.rateAsk(currency)}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        disabled={saving}
        placeholder="50"
        className="w-24 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 text-end font-figure text-[13px] font-bold text-ink outline-none focus:border-line-strong disabled:opacity-50 max-lg:min-h-10"
      />
      <button
        type="submit"
        disabled={!valid || saving}
        className="rounded-full bg-ink-slab px-4 py-1.5 text-[12px] font-black text-white transition-opacity disabled:opacity-40 max-lg:min-h-10"
      >
        {t.save}
      </button>
      {saving && <span className="text-[11.5px] font-semibold text-ink-muted">{t.rateSaving}</span>}
      {state === "failed" && <span className="text-[11.5px] font-semibold text-danger">{t.rateFailed}</span>}
    </form>
  );
}
