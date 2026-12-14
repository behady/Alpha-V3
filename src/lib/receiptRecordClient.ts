/**
 * Record, then print: the ONE place every receipt print path goes through, so they cannot drift.
 *
 * The «طباعة إيصال» pop-up (Finance tab and booking pop-up), a payment row's printer icon and the
 * card shown after a payment is saved all call `recordAndPrintReceipt`. It asks
 * /api/finance/receipts to save the receipt (the server sums the money and, for two or more
 * receipts combined, mints the new number), then prints what the server confirmed. The Receipts
 * tab prints a saved one again with `reprintSavedReceipt` (no new number, no new record).
 *
 * If saving fails:
 *   - two or more receipts combined: nothing prints (a number the server did not confirm is never
 *     printed), and the person is told plainly;
 *   - one receipt: it still prints under its own number (the desk is not left with a patient
 *     waiting), and the person is told it was not saved to the Receipts tab.
 */

import { postMoney } from "@/lib/moneyApi";
import { printPaymentReceipt, printPaymentsReceipt, type PrintReceiptResult } from "@/lib/printPatientReceipt";
import type { PrintedReceipt } from "@/lib/printedReceipts";
import type { ReceiptOrthoLines } from "@/lib/receiptRender";

export type SavedReceipt = Omit<PrintedReceipt, "createdAt"> & { createdAt: number };

type PrintOptions = {
  fallbackName?: string;
  language?: "en" | "ar";
  orthoOn?: boolean;
  /** An ortho payment's four lines (the row icon passes them as it always did). */
  ortho?: ReceiptOrthoLines;
};

export type RecordAndPrintResult =
  | { ok: true; recorded: true; receipt: SavedReceipt; reused: boolean }
  | { ok: true; recorded: false; message: string }
  | { ok: false; message: string };

/** Save a receipt (no printing). Throws the server's message on failure. */
export async function saveReceipt(args: {
  patientId: string;
  paymentIds: readonly string[];
  date?: string;
}): Promise<{ receipt: SavedReceipt; reused: boolean }> {
  const res = await postMoney<{ receipt: SavedReceipt; reused?: boolean }>("/api/finance/receipts", {
    action: "create",
    patientId: args.patientId,
    paymentIds: [...args.paymentIds],
    ...(args.date ? { date: args.date } : {}),
  });
  return { receipt: res.receipt, reused: !!res.reused };
}

/** Print a saved receipt exactly as it was saved: its number, its date, its payments. */
export async function printSavedReceipt(
  patientId: string,
  receipt: Pick<SavedReceipt, "paymentIds" | "receiptNumber" | "mintedNew" | "date" | "amount" | "branchId">,
  options: PrintOptions = {},
): Promise<PrintReceiptResult> {
  if (!receipt.mintedNew) {
    // One receipt (one payment, or one split payment): the single receipt, on its chosen date.
    return printPaymentReceipt(patientId, receipt.paymentIds[0], { ...options, receiptDate: receipt.date });
  }
  return printPaymentsReceipt(patientId, receipt.paymentIds, {
    fallbackName: options.fallbackName,
    language: options.language,
    orthoOn: options.orthoOn,
    receiptNumber: receipt.receiptNumber,
    receiptDate: receipt.date,
    expectedAmount: receipt.amount,
    branchId: receipt.branchId ?? null,
  });
}

/**
 * Save, then print. `receiptCount` is how many receipts the pick covers (a split payment counts
 * once; lib/printedReceipts `expandReceiptPick`): it decides what happens if saving fails.
 */
export async function recordAndPrintReceipt(args: {
  patientId: string;
  paymentIds: readonly string[];
  receiptCount: number;
  /** YYYY-MM-DD; the payment's own date keeps the single receipt exactly as before. */
  date?: string;
  options?: PrintOptions;
}): Promise<RecordAndPrintResult> {
  const ar = (args.options?.language ?? "en") === "ar";
  let saved: { receipt: SavedReceipt; reused: boolean };
  try {
    saved = await saveReceipt({ patientId: args.patientId, paymentIds: args.paymentIds, date: args.date });
  } catch (err) {
    const why = err instanceof Error && err.message ? err.message : "";
    if (args.receiptCount >= 2 || args.paymentIds.length === 0) {
      return {
        ok: false,
        message: ar
          ? `لم يتم حفظ الإيصال، فلم تتم الطباعة. حاول مرة أخرى.${why ? ` (${why})` : ""}`
          : `The receipt was not saved, so nothing was printed. Try again.${why ? ` (${why})` : ""}`,
      };
    }
    const printed = await printPaymentReceipt(args.patientId, args.paymentIds[0], { ...args.options, receiptDate: args.date });
    if (!printed.ok) return { ok: false, message: printed.message };
    return {
      ok: true,
      recorded: false,
      message: ar
        ? "تمت طباعة الإيصال برقمه، لكنه لم يُحفظ في تبويب الإيصالات."
        : "The receipt printed under its own number, but it was not saved to the Receipts tab.",
    };
  }
  const printed = await printSavedReceipt(args.patientId, saved.receipt, args.options);
  if (!printed.ok) return { ok: false, message: printed.message };
  return { ok: true, recorded: true, receipt: saved.receipt, reused: saved.reused };
}

/** The Receipts tab's Print again: counts the reprint, then prints the saved receipt as it was. */
export async function reprintSavedReceipt(
  patientId: string,
  receipt: SavedReceipt,
  options: PrintOptions = {},
): Promise<PrintReceiptResult> {
  try {
    await postMoney("/api/finance/receipts", { action: "reprint", id: receipt.id });
  } catch {
    // The count is a nicety: the receipt itself is already saved, so it still prints.
  }
  return printSavedReceipt(patientId, receipt, options);
}
