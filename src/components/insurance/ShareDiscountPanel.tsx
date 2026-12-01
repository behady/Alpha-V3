"use client";

import { useState } from "react";
import { Check, Loader2, Tag } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { discountReasonLabel } from "@/lib/priceLists";
import { shareDiscountableLines, type InsuranceClaim } from "@/lib/insurance/claims";
import { patchClaim, InsuranceCallError } from "./api";

type Line = InsuranceClaim["lines"][number];

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toLocaleString("en-US");

/**
 * A discount on the PATIENT'S share of one service of an approval (owner's decision, 2026-11-16).
 *
 * Opened from wherever the share is collected: the patient file's Insurance tab and the booking
 * pop-up's Payment tab. The insurer's approved part never changes; only what the patient pays at
 * the counter does. The server allows it to dentists and admins and wants a reason.
 *
 * One service at a time: an approval with several services that carry a share lists them first.
 */
export default function ShareDiscountPanel({
  claim,
  language,
  nameOf,
  ledgerId,
  onClose,
  onApplied,
}: {
  claim: InsuranceClaim;
  language: string;
  /** The service's name as the host screen prints it; the paper's own wording when absent. */
  nameOf?: (line: Line) => string;
  /** Opened from one treatment row (the Finance tab's edit box): only that row's service. */
  ledgerId?: string;
  onClose: () => void;
  /** After a discount is saved or removed; `onClose` when absent. */
  onApplied?: () => void;
}) {
  const isAr = language === "ar";
  const { clinicId } = useClinic();
  const { showToast } = useUI();
  const { discountSettings } = usePricingPolicy();
  const lines = shareDiscountableLines(claim).filter((l) => !ledgerId || l.ledgerId === ledgerId);
  const stored = (index: number) => claim.shareDiscounts?.[index];

  // Opens on the service that already has a discount, so "Remove" is there without hunting for it.
  const first = (lines.find((l) => (stored(l.index)?.amount ?? 0) > 0) ?? lines[0])?.index ?? -1;
  const [pick, setPick] = useState<number>(first);
  const [mode, setMode] = useState<"fixed" | "percent">("fixed");
  const [value, setValue] = useState<number | "">(() => stored(first)?.amount || "");
  const [reason, setReason] = useState<string>(() => stored(first)?.reason ?? "");
  const [busy, setBusy] = useState(false);

  const current = lines.find((l) => l.index === pick);
  if (!current) return null;
  const has = stored(current.index)?.amount ?? 0;
  const typed = Number(value) || 0;
  const amount = round2(mode === "percent" ? (current.share * typed) / 100 : typed);
  const pays = round2(Math.max(0, current.share - amount));
  const label = (line: Line) => nameOf?.(line) || line.description || line.code;

  const choose = (index: number) => {
    setPick(index);
    setMode("fixed");
    setValue(stored(index)?.amount || "");
    setReason(stored(index)?.reason ?? "");
  };

  const save = async (remove = false) => {
    if (!clinicId || busy) return;
    if (!remove) {
      if (amount <= 0) return showToast(isAr ? "اكتب قيمة الخصم" : "Enter a discount", "error");
      if (amount > current.share + 0.009) {
        return showToast(isAr ? `الخصم أكبر من حصة المريض (${fmt(current.share)})` : `That is more than the patient's share (${fmt(current.share)})`, "error");
      }
      if (!reason.trim()) return showToast(isAr ? "اختار سبب الخصم" : "Choose a reason for this discount", "error");
    }
    setBusy(true);
    try {
      const error = await patchClaim(clinicId, claim.id, { shareDiscount: { ledgerId: current.ledgerId, amount: remove ? 0 : amount, reason: remove ? "" : reason.trim() } });
      if (error) return showToast(error, "error");
      showToast(remove ? (isAr ? "اتشال الخصم" : "Discount removed") : isAr ? "تم الخصم على حصة المريض" : "Discount applied to the patient's share", "success");
      (onApplied ?? onClose)();
    } catch (err) {
      showToast(
        err instanceof InsuranceCallError && err.kind === "signed_out"
          ? isAr ? "سجّل دخول تاني" : "Please sign in again"
          : isAr ? "الخصم ماتسجلش" : "Could not save the discount",
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const chip = (on: boolean) =>
    `rounded-full border px-3.5 py-2 text-[13px] font-bold transition-colors ${on ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink-body hover:bg-surface-subtle"}`;

  return (
    <div data-tour="share-discount-panel" className="w-full rounded-xl border border-line-strong bg-surface-subtle p-4 text-start">
      <p className="flex items-center gap-2 text-[15px] font-black text-ink">
        <Tag size={16} aria-hidden="true" />
        {isAr ? "خصم على حصة المريض" : "Discount the patient's share"}
      </p>

      {/* Which service: only asked when the approval has more than one with a share. */}
      {lines.length > 1 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {lines.map((l) => (
            <button key={l.index} type="button" onClick={() => choose(l.index)} className={chip(l.index === pick)}>
              {label(claim.lines[l.index])} · <bdi dir="ltr" className="font-figure tabular-nums">{fmt(l.share)}</bdi>
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-1.5 text-[14px] font-semibold text-ink-body">
          {label(claim.lines[current.index])} · {isAr ? "الحصة" : "share"} <bdi dir="ltr" className="font-figure font-bold tabular-nums text-ink">{fmt(current.share)}</bdi>
        </p>
      )}

      <div className="mt-3 flex items-center gap-2">
        <div className="flex shrink-0 overflow-hidden rounded-lg border border-line bg-surface">
          {(["fixed", "percent"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`h-11 px-4 text-[14px] font-bold transition-colors ${mode === m ? "bg-ink-slab text-white" : "text-ink-body hover:bg-surface-subtle"}`}
            >
              {m === "percent" ? "%" : isAr ? "مبلغ" : "EGP"}
            </button>
          ))}
        </div>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          value={value}
          onChange={(e) => setValue(e.target.value ? Number(e.target.value) : "")}
          placeholder="0"
          aria-label={isAr ? "قيمة الخصم" : "Discount"}
          className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 font-figure text-[17px] font-extrabold tabular-nums text-ink outline-none focus:border-ink"
        />
      </div>

      {/* What the patient pays after it: the one number the desk needs before pressing Apply. */}
      {amount > 0 && amount <= current.share + 0.009 && (
        <p data-tour="share-discount-result" className="mt-2 text-[14px] font-bold text-ink">
          {isAr ? "المريض هيدفع" : "The patient pays"}{" "}
          <bdi dir="ltr" className="font-figure text-[16px] font-extrabold tabular-nums">{fmt(pays)}</bdi>{" "}
          <span className="font-semibold text-ink-muted">
            {isAr ? "بدل" : "instead of"} <bdi dir="ltr" className="font-figure tabular-nums">{fmt(current.share)}</bdi>
          </span>
        </p>
      )}

      <p className="mt-3 text-[13px] font-bold text-ink-muted">{isAr ? "سبب الخصم" : "Reason"}</p>
      {discountSettings.reasons.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-2">
          {discountSettings.reasons.map((r) => (
            <button key={r} type="button" onClick={() => setReason(r)} className={chip(reason === r)}>
              {discountReasonLabel(r, isAr)}
            </button>
          ))}
        </div>
      ) : (
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={isAr ? "اكتب السبب" : "Type the reason"}
          className="mt-1.5 h-11 w-full rounded-lg border border-line bg-surface px-3 text-[14px] font-semibold text-ink outline-none focus:border-ink"
        />
      )}

      <p className="mt-3 text-[12px] font-semibold text-ink-muted">
        {isAr ? "شركة التأمين بتدفع نصيبها كامل. الخصم على حصة المريض بس." : "The insurer still pays its full part. Only the patient's share goes down."}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className="inline-flex h-11 min-w-[11rem] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-ink-slab px-5 text-[15px] font-bold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
          {isAr ? "تطبيق الخصم" : "Apply discount"}
        </button>
        {has > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(true)}
            className="h-11 whitespace-nowrap rounded-lg border border-line bg-surface px-4 text-[14px] font-bold text-red-700 transition-colors hover:bg-surface-subtle disabled:opacity-50"
          >
            {isAr ? "شيل الخصم" : "Remove"}
          </button>
        )}
        <button type="button" onClick={onClose} className="h-11 rounded-lg border border-line bg-surface px-4 text-[14px] font-bold text-ink-body transition-colors hover:bg-surface-subtle">
          {isAr ? "إلغاء" : "Cancel"}
        </button>
      </div>
    </div>
  );
}
