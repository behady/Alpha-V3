"use client";

/**
 * The range, the sheet's header lines, and the monthly Excel to MetLife.
 *
 * The switch above the range says which date places an approval in it: its approval date, or the
 * day it was finished (its last service done). The list on screen and the sheet follow the same
 * choice; the sheet itself — its columns, its printed dates — is the same either way.
 *
 * The statement is `buildMetlifeStatement` over the claims on screen: approvals in [from, to] that are
 * treated or sent. What it leaves out is said above the button — approvals not yet marked treated,
 * and service codes with no sheet wording (printed in the paper's English
 * instead). The workbook writer is
 * imported only when the button is pressed: it carries 2.7 MB of xlsx-js-style.
 *
 * "Mark all as sent" patches each treated claim in the range, one after another, so a failure halfway
 * leaves a clear line between what was marked and what was not.
 */

import { signalLater } from "@/lib/historySignalLater";
import { useMemo, useState } from "react";
import { Eye, FileSpreadsheet, Loader2, Send } from "lucide-react";
import Protect from "@/components/Protect";
import ClaimsSheetPreview from "./ClaimsSheetPreview";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import type { InsuranceClaim } from "@/lib/insurance/claims";
import { buildMetlifeStatement } from "@/lib/insuranceStatementMetlife";
import { buildNextcareStatement, DEFAULT_NEXTCARE_WORDING } from "@/lib/insuranceStatementNextcare";
import type { SheetDateMode } from "@/lib/insurance/billingMonth";
import type { InsurerFormat } from "@/lib/payers";
import type { StatementHeader } from "@/lib/insuranceStatementXlsx";
import type { ClaimPatch } from "./api";
import { tr } from "./text";

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export default function ClaimsExportBar({
  claims,
  from,
  to,
  setRange,
  header,
  setHeader,
  wording,
  onPatch,
  format = "metlife",
  mode = "approval",
  setMode,
  payerId = "",
  payerName = "",
}: {
  claims: InsuranceClaim[];
  /** Which insurer's sheet: MetLife's own layout, or NextCare's (the clinic's existing sheet, from approvals; AXA has no sheet of its own and borrows it). */
  format?: InsurerFormat;
  /** Which date places an approval in the range; the claims passed in were loaded by the same one. */
  mode?: SheetDateMode;
  setMode?: (mode: SheetDateMode) => void;
  payerId?: string;
  payerName?: string;
  from: string;
  to: string;
  setRange: (range: { from: string; to: string }) => void;
  header: StatementHeader;
  setHeader: (key: keyof StatementHeader, value: string) => void;
  /** Code → the clinic's sheet wording (its saved list over the defaults). */
  wording: Record<string, string>;
  /** Resolves true when the change was saved. */
  onPatch: (claim: InsuranceClaim, patch: ClaimPatch) => Promise<boolean>;
}) {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const t = tr(isAr);
  const { confirm, showToast } = useUI();

  const inverted = from > to;
  const isNc = format !== undefined && format !== "metlife";
  const statement = useMemo(() => buildMetlifeStatement({ claims, from, to, wording, mode }), [claims, from, to, wording, mode]);
  const ncSource = claims;
  const ncStatement = useMemo(
    () => (isNc ? buildNextcareStatement({ claims: ncSource, payerId, payerName, from, to, wording, mode }) : null),
    [isNc, ncSource, payerId, payerName, from, to, wording, mode],
  );
  const toSend = useMemo(() => {
    if (inverted) return [];
    if (ncStatement) {
      const billed = new Set(ncStatement.cases.flatMap((k) => k.lines.map((l) => l.rowId.split("#")[0])));
      return ncSource.filter((c) => c.status === "treated" && billed.has(c.id));
    }
    const printed = new Set(statement.cases.map((c) => c.approvalNumber));
    return claims.filter((c) => c.status === "treated" && printed.has(c.approvalNumber));
  }, [claims, inverted, statement.cases, ncStatement, ncSource]);
  // What the sheet leaves out or cannot word, said above the button, for either format.
  const heldBack = ncStatement ? claims.filter((c) => c.status === "approved").length : statement.heldBack;
  const missingWording = useMemo(() => {
    if (!ncStatement) return statement.missingWording;
    const billed = new Set(ncStatement.cases.flatMap((k) => k.lines.map((l) => l.rowId)));
    const codes = new Set<string>();
    for (const c of ncSource) {
      c.lines.forEach((l, i) => {
        if (billed.has(`${c.id}#${i}`) && l.code && !wording[l.code] && !DEFAULT_NEXTCARE_WORDING[l.code]) codes.add(l.code);
      });
    }
    return [...codes].sort();
  }, [ncStatement, ncSource, wording, statement.missingWording]);
  // The approvals the sheet prints, for "What goes on this sheet?".
  const printedIds = useMemo(() => {
    if (inverted) return new Set<string>();
    if (ncStatement) return new Set(ncStatement.cases.flatMap((k) => k.lines.map((l) => l.rowId.split("#")[0])));
    const numbers = new Set(statement.cases.map((c) => c.approvalNumber));
    return new Set(claims.filter((c) => numbers.has(c.approvalNumber)).map((c) => c.id));
  }, [claims, inverted, statement.cases, ncStatement]);
  const [preview, setPreview] = useState(false);
  const sheetCases = ncStatement ? ncStatement.cases.length : statement.cases.length;
  const sheetTotal = ncStatement ? ncStatement.total : statement.total;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);

  const download = async () => {
    if (busy || inverted || sheetCases === 0) return;
    setBusy(true);
    setError(null);
    try {
      if (ncStatement) {
        // NextCare: the clinic's own sheet layout (the same writer as the Reports tab), from approvals.
        const [{ default: XLSX }, { statementToWorkbook }] = await Promise.all([import("xlsx-js-style"), import("@/lib/insuranceStatementXlsx")]);
        signalLater({ kind: "export", action: "claims_xlsx", label: `statement-${format}-${from}-${to}` });
        XLSX.writeFile(statementToWorkbook(ncStatement, header), `statement-${format}-${from}-${to}.xlsx`, { compression: true });
        return;
      }
      const [{ default: XLSX }, { metlifeStatementToWorkbook }] = await Promise.all([
        import("xlsx-js-style"),
        import("@/lib/insuranceStatementMetlifeXlsx"),
      ]);
      signalLater({ kind: "export", action: "claims_xlsx", label: `statement-metlife-${from}-${to}` });
      XLSX.writeFile(metlifeStatementToWorkbook(statement, header), `statement-metlife-${from}-${to}.xlsx`, { compression: true });
    } catch (err) {
      console.error("MetLife statement failed", err);
      setError(t("excelFailed"));
    } finally {
      setBusy(false);
    }
  };

  const markAllSent = async () => {
    if (marking || toSend.length === 0) return;
    const ok = await confirm(t("markAllSentConfirm").replace("{n}", String(toSend.length)).replace("{insurer}", payerName || "—"), { confirmLabel: t("markAllSent") });
    if (!ok) return;
    setMarking(true);
    let failed = 0;
    try {
      for (const claim of toSend) {
        if (!(await onPatch(claim, { status: "sent" }))) failed += 1;
      }
    } finally {
      setMarking(false);
    }
    showToast(failed ? t("markSentPartial") : t("markedSent"), failed ? "error" : "success");
  };

  const inputClass =
    "w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-sm font-bold text-ink outline-none transition-colors focus:border-ink focus:bg-surface";

  return (
    <section className="space-y-3 rounded-3xl border border-line bg-surface p-5" data-tour="insurance-export">
      {setMode && (
        <div>
          <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("dateModeLabel")}</span>
          <div className="inline-flex rounded-xl border border-line bg-surface-subtle p-0.5" role="group" aria-label={t("dateModeLabel")} data-tour="insurance-date-mode">
            {(["approval", "finish"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-[10px] px-3.5 py-1.5 text-[12.5px] font-black transition-colors ${mode === m ? "bg-ink text-surface" : "text-ink-body hover:text-ink"}`}
              >
                {t(m === "approval" ? "dateModeApproval" : "dateModeFinish")}
              </button>
            ))}
          </div>
          {mode === "finish" && <p className="mt-1 text-[11.5px] font-semibold text-ink-muted">{t("dateModeFinishHint")}</p>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[11rem_11rem_1fr]">
        <label className="block">
          <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("from")}</span>
          <input type="date" value={from} onChange={(e) => e.target.value && setRange({ from: e.target.value, to })} className={inputClass} dir="ltr" />
        </label>
        <label className="block">
          <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("to")}</span>
          <input type="date" value={to} onChange={(e) => e.target.value && setRange({ from, to: e.target.value })} className={inputClass} dir="ltr" />
        </label>
        <div>
          <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("header")}</span>
          <div className="grid gap-2">
            <textarea value={header.line1} onChange={(e) => setHeader("line1", e.target.value)} placeholder={t("line1")} rows={2} className={inputClass} />
            <input value={header.line2} onChange={(e) => setHeader("line2", e.target.value)} placeholder={t("line2")} className={inputClass} />
            <input value={header.line3} onChange={(e) => setHeader("line3", e.target.value)} placeholder={t("line3")} className={inputClass} />
          </div>
          <p className="mt-1 text-[11.5px] font-semibold text-ink-muted">{t("headerHint")}</p>
        </div>
      </div>

      {inverted && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-bold text-rose-800">{t("rangeInverted")}</p>}
      {!inverted && heldBack > 0 && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] font-bold text-amber-900">
          {heldBack} {t("heldBack")}
        </p>
      )}
      {!inverted && ncStatement && ncStatement.missingMemberNumber.length > 0 && (
        <p className="rounded-2xl border border-line bg-surface-subtle px-4 py-2.5 text-[13px] font-bold text-ink-body">
          {t("ncMissingCode")} {ncStatement.missingMemberNumber.map((m) => m.patientName).join("، ")}
        </p>
      )}
      {!inverted && missingWording.length > 0 && (
        <p className="rounded-2xl border border-line bg-surface-subtle px-4 py-2.5 text-[13px] font-bold text-ink-body">
          {t("missingWording")}{" "}
          <span className="font-display font-black text-ink" dir="ltr">
            {missingWording.join(", ")}
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="text-[13px] font-bold text-ink-body">
          <span className="font-display text-lg font-black tabular-nums text-ink">{inverted ? 0 : sheetCases}</span> {t("cases")} {t("onSheet")} ·{" "}
          {t("approvedSum")} <span className="font-display font-black tabular-nums text-ink">{money(inverted ? 0 : sheetTotal)}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setPreview(true)}
            disabled={inverted}
            className="inline-flex items-center gap-1.5 rounded-xl border border-ink px-3 py-2 text-[12.5px] font-black text-ink transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Eye size={14} />
            {t("dwPreview")}
          </button>
          <Protect permission="insurance.send">
          <button
            type="button"
            onClick={markAllSent}
            disabled={marking || toSend.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-[12.5px] font-black text-ink-body transition-colors hover:bg-surface-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            {marking ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            {marking ? t("markingSent") : `${t("markAllSent")}${toSend.length ? ` (${toSend.length})` : ""}`}
          </button>
          </Protect>
          <button
            type="button"
            onClick={download}
            disabled={busy || inverted || sheetCases === 0}
            data-tour="insurance-metlife-excel"
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-[12.5px] font-black text-ink-on-accent transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />}
            {busy ? t("preparing") : t("excel")}
          </button>
        </div>
      </div>
      {error && <p className="text-[12.5px] font-bold text-rose-700">{error}</p>}
      {preview && (
        <ClaimsSheetPreview
          payerName={payerName}
          from={from}
          to={to}
          mode={mode}
          claims={claims}
          printedIds={printedIds}
          total={inverted ? 0 : sheetTotal}
          toSendCount={toSend.length}
          onMarkAllSent={() => void markAllSent()}
          marking={marking}
          onExcel={() => void download()}
          exporting={busy}
          onClose={() => setPreview(false)}
        />
      )}
    </section>
  );
}
