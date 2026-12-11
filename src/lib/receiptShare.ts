/**
 * A receipt as the desk sees it on screen and sends it on WhatsApp: its one number, its one date,
 * the amount received and what it was for (each service with its tooth and its share).
 *
 * Built either from the split the pay pop-up just saved, or from the ledger rows of a receipt in
 * the re-print list (lib/receiptPick). Pure: no React, no Firebase.
 */

import { parseLedgerProcedureDescription } from "@/lib/ledgerProcedureParse";
import { paymentFallbackSerial } from "@/lib/receiptRender";
import type { ReceiptListItem, ReceiptListRow } from "@/lib/receiptPick";

export type ReceiptLine = {
  /** The treatment's name; empty for the part on account. */
  service: string;
  /** Its teeth as stored ("26", "11, 21"); absent for none or a general treatment. */
  teeth?: string;
  amount: number;
};

export type ReceiptSummary = {
  /** A row of the receipt: printing it prints the whole receipt. */
  paymentId: string;
  receiptNumber: string;
  /** YYYY-MM-DD. */
  date: string;
  amount: number;
  method: string;
  lines: ReceiptLine[];
};

/** A treatment's description split into the name the receipt prints and its teeth. */
export function serviceAndTeeth(description: string | null | undefined): { service: string; teeth?: string } {
  const parsed = parseLedgerProcedureDescription(String(description || ""));
  const service = parsed.procedureLine === "—" ? "" : parsed.procedureLine.trim();
  const teeth = parsed.teeth?.trim();
  return teeth && !/^gen$/i.test(teeth) ? { service, teeth } : { service };
}

/**
 * A receipt from the list, ready for the card: each row's treatment (looked up among the account's
 * treatments by its procedureId) with its tooth and share, oldest service first, the part on
 * account last.
 */
export function receiptSummaryOf(
  item: ReceiptListItem<ReceiptListRow>,
  treatments: ReadonlyArray<{ id: string; description?: string | null; date?: string | null }>,
): ReceiptSummary {
  const byId = new Map(treatments.map((t) => [t.id, t]));
  const lines = item.rows
    .map((r) => {
      const t = r.procedureId ? byId.get(r.procedureId) : undefined;
      const amount = Math.round((Number(r.paid) || Number(r.amount) || 0) * 100) / 100;
      return { line: t ? { ...serviceAndTeeth(t.description), amount } : { service: "", amount }, date: t?.date || "￿" };
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((x) => x.line);
  return {
    paymentId: item.paymentId,
    receiptNumber: item.receiptNumber || paymentFallbackSerial(item.paymentId),
    date: item.date,
    amount: item.amount,
    method: item.method,
    lines,
  };
}

/** The services of a receipt in a few words, for a list row. */
export function receiptServicesShort(lines: readonly ReceiptLine[], ar: boolean): string {
  const names = lines.map((l) => (l.service ? `${l.service}${l.teeth ? ` (${l.teeth})` : ""}` : ar ? "تحت الحساب" : "On account"));
  return names.join(ar ? " ، " : ", ");
}

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const arDigits = (v: string) => v.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);
/** YYYY-MM-DD as DD/MM/YYYY, the way the paper receipt writes it. */
const slipDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v || "";
};

/**
 * The short receipt text sent on WhatsApp: clinic, receipt number, date, amount and what it was for.
 * No balance, no other payments: it is the receipt for this one payment.
 */
export function receiptWhatsAppText(
  r: ReceiptSummary,
  opts: { clinicName: string; patientName: string; ar: boolean; currencyLabel: string },
): string {
  const LRM = "‎";
  const fmt = (n: number) => (opts.ar ? arDigits(n.toLocaleString("en-US", { maximumFractionDigits: 2 })) : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
  const money = (n: number) => `${LRM}${fmt(n)} ${opts.currencyLabel}`;
  const lines = r.lines.map((l) => {
    const what = l.service ? `${l.service}${l.teeth ? (opts.ar ? ` (سن ${l.teeth})` : ` (tooth ${l.teeth})`) : ""}` : opts.ar ? "دفعة تحت الحساب" : "Payment on account";
    return `• ${what}: ${money(l.amount)}`;
  });
  const date = opts.ar ? arDigits(slipDate(r.date)) : slipDate(r.date);
  return opts.ar
    ? [
        `🧾 *إيصال استلام نقدية*`,
        `🏥 ${opts.clinicName}`,
        `👤 ${opts.patientName}`,
        `رقم الإيصال: ${LRM}${r.receiptNumber}`,
        `التاريخ: ${date}`,
        `المبلغ: *${money(r.amount)}*`,
        ...(lines.length ? ["", "وذلك عن:", ...lines] : []),
        "",
        `شكراً لثقتك 💙`,
      ].join("\n")
    : [
        `🧾 *Payment receipt*`,
        `🏥 ${opts.clinicName}`,
        `👤 ${opts.patientName}`,
        `Receipt no: ${r.receiptNumber}`,
        `Date: ${date}`,
        `Amount: *${money(r.amount)}*`,
        ...(lines.length ? ["", "For:", ...lines] : []),
        "",
        `Thank you 💙`,
      ].join("\n");
}
