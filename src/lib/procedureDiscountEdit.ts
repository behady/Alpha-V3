/**
 * Changing the discount on an existing treatment charge — the one piece of logic both
 * `/api/finance/ledger` (update) and `/api/discounts/decide` (an approval) apply to a row.
 *
 * Moved here unchanged from the ledger route so an approval goes through exactly the same pricing,
 * commission and clinical-note sync as a desk edit (W7). Pure: it fills `update` and says what the
 * linked clinical note should receive; the caller writes both.
 *
 * W7 changes only what happens when the discount GROWS above the saving person's limit: instead of
 * a refusal the row keeps its previous discount and `requested` describes the asked one, which the
 * caller turns into a discount request. "Grows" is judged against the row's own discount applied to
 * the (possibly new) list price, so an edit that keeps an old discount — even one above today's
 * limit — saves exactly as before and never becomes a request.
 */

import { discountDecision, effectiveDiscountPercent, isDiscountMode, type DiscountAuthority } from "@/lib/discountMath";
import type { DiscountSettings } from "@/lib/priceLists";

/**
 * A discount this person may not give, or one with no reason behind it.
 *
 * The clinical route has asked both questions since discounts existed; this one never did, so the
 * same discount refused on the treatment screen went through unchallenged from any screen that
 * edits a charge. A ceiling enforced in one of two doors is not a ceiling.
 */
export class DiscountRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscountRefusedError";
  }
}

/**
 * Does a posted value differ from the stored one? Screens re-send the price fields on every save,
 * so an unchanged figure is not an edit: blank and null agree, and numbers compare as numbers.
 */
export function differsFromStored(posted: unknown, stored: unknown): boolean {
  const blank = (v: unknown) => v === undefined || v === null || v === "";
  if (blank(posted) && blank(stored)) return false;
  if (blank(posted) || blank(stored)) return true;
  const a = Number(posted);
  const b = Number(stored);
  if (typeof posted !== "boolean" && Number.isFinite(a) && Number.isFinite(b)) return Math.abs(a - b) > 0.005;
  return String(posted) !== String(stored);
}

/**
 * Apply a discount to a charge, server-side.
 *
 * The client used to compute this and send the result, which meant the stored cost was whatever
 * the browser said it was. The inputs are the list price and the discount the user chose; the
 * charged amount is derived from them here.
 */
export function applyProcedureDiscount(args: {
  listPrice: number;
  mode: string;
  percent?: number | null;
  fixed?: number | null;
  fallbackCost: number;
}): { cost: number; listPrice: number; discountMode: string; discountPercent: number | null; discountFixed: number | null; discountAmount: number } {
  const list = Math.max(0, Number(args.listPrice) || 0) || Math.max(0, args.fallbackCost);

  if (args.mode === "percent") {
    const percent = Math.min(100, Math.max(0, Number(args.percent) || 0));
    const discountAmount = Math.round(((list * percent) / 100) * 100) / 100;
    return {
      cost: Math.max(0, Math.round((list - discountAmount) * 100) / 100),
      listPrice: list, discountMode: "percent", discountPercent: percent, discountFixed: null, discountAmount,
    };
  }
  if (args.mode === "fixed") {
    const fixed = Math.max(0, Number(args.fixed) || 0);
    const discountAmount = Math.min(list, fixed);
    return {
      cost: Math.max(0, Math.round((list - discountAmount) * 100) / 100),
      listPrice: list, discountMode: "fixed", discountPercent: null, discountFixed: fixed, discountAmount,
    };
  }
  return {
    cost: list, listPrice: list, discountMode: "none", discountPercent: null, discountFixed: null, discountAmount: 0,
  };
}

/** Percentages compare with a little room: two-decimal money on a small price moves the percent. */
const PERCENT_SLACK = 0.05;

/** The discount that was asked for and not given: what a discount request records. */
export type AskedDiscount = {
  mode: "percent" | "fixed";
  value: number;
  reason: string;
  listPrice: number;
  discountAmount: number;
  /** One decimal. */
  percent: number;
  limit: number;
};

/**
 * Fill `update` (the patch's allowed fields, already copied) for a procedure row.
 *
 * `discountSettings` is null when the patch could not change a discount (no settings were read);
 * `authority` is the saving person's limit. Throws DiscountRefusedError for a missing or unknown
 * reason on a discount that grows (today's refusal, unchanged).
 */
export function procedureDiscountEdit(args: {
  before: Record<string, unknown>;
  update: Record<string, unknown>;
  discountSettings: DiscountSettings | null;
  authority: DiscountAuthority | null;
}): { noteId: string | null; noteUpdate: Record<string, unknown> | null; requested: AskedDiscount | null } {
  const { before, update, discountSettings, authority } = args;
  // Only the discount is adjustable here; what the treatment IS belongs to the clinical route.
  //
  // Two row shapes carry a discount. Rows this route priced hold discountPercent/discountFixed;
  // rows the clinical route priced hold discountValue under their discountMode. Reading only the
  // first shape meant every save of the finance dialog — which sends nulls for both, since the
  // row it opened has neither — re-priced a clinical-route charge to full list price: discount,
  // reason and the dentist's lower share all gone, from an edit that only changed the date.
  const blank = (v: unknown) => v === undefined || v === null || v === "";
  const figure = (v: unknown) => (blank(v) || !Number.isFinite(Number(v)) ? null : Number(v));
  const storedMode = isDiscountMode(before.discountMode) ? before.discountMode : "none";
  const storedList = Number(before.listPrice ?? before.cost ?? 0) || 0;
  const storedPercent = figure(before.discountPercent) ?? (storedMode === "percent" ? figure(before.discountValue) : null);
  const storedFixed = figure(before.discountFixed) ?? (storedMode === "fixed" ? figure(before.discountValue) : null);

  // A blank figure in the patch means "nothing typed here", not "zero" — the dialog's inputs
  // turn a cleared box into 0, so only a screen that never had the figure sends null.
  const nextList = blank(update.listPrice) ? storedList : Number(update.listPrice);
  let nextMode = blank(update.discountMode)
    ? storedMode
    : isDiscountMode(update.discountMode) ? update.discountMode : "none";
  let nextPercent = blank(update.discountPercent) ? storedPercent : Number(update.discountPercent);
  let nextFixed = blank(update.discountFixed) ? storedFixed : Number(update.discountFixed);

  // Only re-price when the price actually changes. A re-sent, unchanged discount re-priced is
  // at best a no-op and at worst a rounding drift written over the charge, its commission and
  // the clinical note — for an edit that was only ever about the date.
  const changes = () =>
    differsFromStored(nextList, storedList) ||
    nextMode !== storedMode ||
    (nextMode === "percent" && differsFromStored(nextPercent, storedPercent)) ||
    (nextMode === "fixed" && differsFromStored(nextFixed, storedFixed));

  for (const key of ["listPrice", "discountMode", "discountPercent", "discountFixed"] as const) delete update[key];

  /**
   * Who may take this much off, and what for.
   *
   * Asked only when the discount GROWS — beyond the row's own discount, applied to the list price
   * this edit leaves. An edit that re-sends the discount already on the row (what the patient's
   * finance screen does on every save), lowers it, or changes only the list price under the same
   * discount, is not someone giving a discount: it saves as it always did, even when that old
   * discount is above the person's limit today.
   *
   * Above the limit (W7): the row keeps its previous discount and the asked one is returned as
   * `requested`, for the caller to turn into a discount request.
   */
  let requested: AskedDiscount | null = null;
  if (discountSettings && changes()) {
    const fallbackCost = Number(before.cost) || 0;
    const asked = applyProcedureDiscount({ listPrice: nextList, mode: nextMode, percent: nextPercent, fixed: nextFixed, fallbackCost });
    const kept = applyProcedureDiscount({ listPrice: nextList, mode: storedMode, percent: storedPercent, fixed: storedFixed, fallbackCost });
    // Grows in money OR in percent (review B): the limit is a percentage, so a fixed discount left
    // on a cheaper price is a bigger discount. The percentage is the row's own, as it was saved.
    const storedAmount =
      typeof before.discountAmount === "number"
        ? before.discountAmount
        : applyProcedureDiscount({ listPrice: storedList, mode: storedMode, percent: storedPercent, fixed: storedFixed, fallbackCost }).discountAmount;
    const refPercent = effectiveDiscountPercent(storedList || fallbackCost, storedAmount);
    const askedPercent = effectiveDiscountPercent(asked.listPrice, asked.discountAmount);
    const grows =
      asked.discountAmount > kept.discountAmount + 0.001 ||
      (asked.discountAmount > 0 && askedPercent > refPercent + PERCENT_SLACK);
    if (grows) {
      const reason = String(update.discountReason ?? before.discountReason ?? "");
      const verdict = discountDecision({
        listPrice: asked.listPrice,
        discountAmount: asked.discountAmount,
        reason,
        authority: authority ?? { maxPercent: null, isAdmin: true },
        availableReasons: discountSettings.reasons,
      });
      if (verdict.kind === "refused") throw new DiscountRefusedError(verdict.error);
      if (verdict.kind === "request") {
        requested = {
          mode: asked.discountMode === "fixed" ? "fixed" : "percent",
          value: asked.discountMode === "fixed" ? Number(asked.discountFixed) : Number(asked.discountPercent),
          reason: reason.trim(),
          listPrice: asked.listPrice,
          discountAmount: asked.discountAmount,
          percent: Math.round(effectiveDiscountPercent(asked.listPrice, asked.discountAmount) * 10) / 10,
          limit: verdict.max,
        };
        // Saved without the extra discount: the row's own discount stands (and its reason) when it is
        // no bigger a share than it was, or within the limit; otherwise the row saves at full price.
        const keptPercent = effectiveDiscountPercent(kept.listPrice, kept.discountAmount);
        const keepOwn = keptPercent <= Math.max(refPercent, verdict.max) + PERCENT_SLACK;
        nextMode = keepOwn ? storedMode : "none";
        nextPercent = keepOwn ? storedPercent : null;
        nextFixed = keepOwn ? storedFixed : null;
        delete update.discountReason;
      }
    }
  }

  if (!changes()) {
    // The reason may still be reworded on a discount that stands; a blank one keeps the stored
    // reason rather than erasing it, and a charge with no discount has no reason to change.
    if (blank(update.discountReason) || !(Number(before.discountAmount) > 0)) delete update.discountReason;
    return { noteId: null, noteUpdate: null, requested };
  }

  const discounted = applyProcedureDiscount({
    listPrice: nextList,
    mode: nextMode,
    percent: nextPercent,
    fixed: nextFixed,
    fallbackCost: Number(before.cost) || 0,
  });
  // discountValue kept in step so the clinical editor, which reads that shape, opens on the
  // discount this screen just set rather than the one it replaced.
  const discountValue =
    discounted.discountMode === "percent" ? discounted.discountPercent
      : discounted.discountMode === "fixed" ? discounted.discountFixed
        : null;
  Object.assign(update, discounted, { discountValue, amount: discounted.cost });

  if (discountSettings) {
    const reason = String(update.discountReason ?? before.discountReason ?? "");
    // A discount lifted off takes its reason with it; one left in place keeps the reason it
    // was given under, even when this patch never mentioned it.
    update.discountReason = discounted.discountAmount > 0 ? reason || null : null;
  }

  // The dentist's share follows the discounted amount: the lab is paid in full either way, so
  // a discount comes out of what is left, not off the lab's invoice.
  const labFee = Number(before.labFee) || 0;
  const commissionPct = Number(before.doctorCommissionPercentage) || 0;
  const net = discounted.cost - labFee;
  update.doctorCommissionAmount = net > 0 ? Number((net * (commissionPct / 100)).toFixed(2)) : 0;
  update.clinicProfit = Number((discounted.cost - Number(update.doctorCommissionAmount) - labFee).toFixed(2));

  // The clinical note holds its own copy of the price and the discount; leaving either stale
  // would mean the next save from the clinical screen silently undid this one.
  const noteId = typeof before.clinicalNoteId === "string" ? before.clinicalNoteId : "";
  return {
    noteId: noteId || null,
    noteUpdate: noteId
      ? {
          cost: discounted.cost,
          listPrice: discounted.listPrice,
          discountMode: discounted.discountMode,
          discountValue,
          discountAmount: discounted.discountAmount,
          discountReason: update.discountReason ?? null,
        }
      : null,
    requested,
  };
}
