"use client";

/**
 * The small "printed" marks (owner, Dec 2026):
 *   - on a payment: «مطبوع · إيصال 000123» when it sits on a saved receipt;
 *   - on a service line: printed / partly printed / not printed, from its payments.
 * Quiet on purpose: a muted chip, never a colour that reads as a warning.
 */

import { Check } from "lucide-react";
import type { ServicePrintStatus } from "@/lib/printedReceipts";

const chip = "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold leading-none";

export function PaymentPrintedChip({ numbers, ar }: { numbers: readonly string[]; ar: boolean }) {
  if (numbers.length === 0) return null;
  const label = ar ? "مطبوع · إيصال" : "Printed · receipt";
  return (
    <span className={`${chip} border-line bg-surface-muted text-ink-body`} title={`${label} ${numbers.join(ar ? " ، " : ", ")}`}>
      <Check size={10} className="shrink-0 text-ink-muted" aria-hidden />
      <span>{label}</span>
      <span className="font-mono tabular-nums" dir="ltr">
        {numbers.join(ar ? " ، " : ", ")}
      </span>
    </span>
  );
}

/** Shown only on a service that has money paid on it: an unpaid one has no receipt to print. */
export function ServicePrintedChip({ status, ar }: { status: ServicePrintStatus; ar: boolean }) {
  if (status === "printed") {
    return (
      <span className={`${chip} border-line bg-surface-muted text-ink-body`}>
        <Check size={10} className="shrink-0 text-ink-muted" aria-hidden />
        {ar ? "إيصاله مطبوع" : "Receipt printed"}
      </span>
    );
  }
  if (status === "partly") {
    return <span className={`${chip} border-dashed border-line bg-surface text-ink-body`}>{ar ? "مطبوع جزئيًا" : "Partly printed"}</span>;
  }
  return <span className={`${chip} border-line bg-surface text-ink-muted`}>{ar ? "لم يُطبع إيصال" : "No receipt printed"}</span>;
}
