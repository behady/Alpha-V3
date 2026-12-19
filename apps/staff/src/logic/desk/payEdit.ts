/**
 * Fix or delete a payment from the desk app (owner, 2026-12-19): the same website route and rules
 * as the patient file's Finance tab — POST /api/finance/ledger "update" (finance.edit) and "delete"
 * (finance.delete). The server decides everything else: a closed day is the Owner's, another
 * branch's money is refused, an amount over what the treatment still owes is refused, and every
 * change leaves a before/after record. Pure: the screen calls the route with these bodies.
 */
import type { Lang } from "../format";

const ar = (lang: Lang) => lang === "ar";

/** The ways the desk takes money (as on the Payment tab). A payment saved another way keeps it. */
export const PAY_METHODS = ["Cash", "Card", "InstaPay"] as const;

export type PayFix = { id: string; amount: number; method: string; date: string; who: string };
export type PayForm = { amount: string; method: string };

export const formOf = (p: PayFix): PayForm => ({ amount: String(p.amount), method: p.method || "Cash" });

/** Western or Arabic digits, a comma for thousands: the number typed, or NaN. */
export function typedAmount(text: string): number {
  const western = text.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,٬\s]/g, "").replace("٫", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(western)) return Number.NaN;
  return Number(western);
}

/** What changed, or why it cannot be saved. Only changed fields are sent. */
export function fixPatch(before: PayFix, f: PayForm, lang: Lang): { patch: Record<string, unknown> } | { problem: string } {
  const amount = typedAmount(f.amount.trim());
  if (!Number.isFinite(amount) || amount < 0.01) return { problem: ar(lang) ? "اكتب المبلغ الصح" : "Type the right amount" };
  const patch: Record<string, unknown> = {};
  if (Math.abs(amount - before.amount) >= 0.005) patch.paid = amount;
  if (f.method && f.method !== (before.method || "Cash")) patch.method = f.method;
  if (!Object.keys(patch).length) return { problem: ar(lang) ? "مفيش حاجة اتغيرت" : "Nothing changed" };
  return { patch };
}

export const updateBody = (clinicId: string, id: string, patch: Record<string, unknown>) => ({ clinicId, action: "update", id, patch });
export const deleteBody = (clinicId: string, id: string) => ({ clinicId, action: "delete", id });

/** The website writes many refusals as "English / عربي": the reader's half. */
export function oneLanguage(text: string, lang: Lang): string {
  const parts = text.split(" / ");
  if (parts.length !== 2) return text;
  const arabicFirst = /[؀-ۿ]/.test(parts[0]);
  const [en, arText] = arabicFirst ? [parts[1], parts[0]] : [parts[0], parts[1]];
  return (ar(lang) ? arText : en).trim();
}

export function savedToast(kind: "fixed" | "deleted", lang: Lang): string {
  if (kind === "deleted") return ar(lang) ? "الدفعة اتمسحت" : "Payment deleted";
  return ar(lang) ? "الدفعة اتعدلت" : "Payment corrected";
}
