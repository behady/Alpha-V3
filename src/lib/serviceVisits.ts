/**
 * How many visits a treatment takes and how long to wait after it — two optional price-list fields.
 *
 * `visits` (a whole number, 1 or more) and `waitDays` (a whole number of days, 0 or more) sit on a
 * service beside the existing `durationMinutes`, which stays the minutes per visit. The plan
 * builder reads them to fill a new plan line; every one is still editable on the plan.
 *
 * BLANK MEANS 1 visit, no wait, 30 minutes. The owner refused a starter set, so every clinic starts
 * with nothing filled in and the defaults below do the work.
 *
 * Old records are not touched: a treatment saved without filling the new boxes gets no new keys
 * (`visitFieldsForSave` returns nothing for it). A box that was filled and is now emptied is cleared
 * with `null` — never `undefined`, which Firestore refuses.
 *
 * Pure: no React, no Firestore.
 */

export const DEFAULT_VISITS = 1;
export const DEFAULT_WAIT_DAYS = 0;
export const DEFAULT_VISIT_MINUTES = 30;
const MAX_VISITS = 20;
const MAX_WAIT_DAYS = 730;

/** A whole number from a stored value or a typed box; null for anything else. */
function wholeNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isInteger(raw) ? raw : null;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!/^-?\d+$/.test(t)) return null;
    return Number(t);
  }
  return null;
}

/** Visits for one treatment: 1..20, or undefined when blank or not a whole number of 1 or more. */
export function parseVisits(raw: unknown): number | undefined {
  const n = wholeNumber(raw);
  if (n === null || n < 1) return undefined;
  return Math.min(n, MAX_VISITS);
}

/** Days to wait after the treatment: 0..730, or undefined when blank or not a whole number. */
export function parseWaitDays(raw: unknown): number | undefined {
  const n = wholeNumber(raw);
  if (n === null || n < 0) return undefined;
  return Math.min(n, MAX_WAIT_DAYS);
}

/** What a new plan line starts with for this service. */
export function serviceVisitDefaults(svc: { visits?: unknown; waitDays?: unknown; durationMinutes?: unknown } | null | undefined): {
  visits: number;
  waitDays: number;
  minutes: number;
} {
  const mins = Number(svc?.durationMinutes);
  return {
    visits: parseVisits(svc?.visits) ?? DEFAULT_VISITS,
    waitDays: parseWaitDays(svc?.waitDays) ?? DEFAULT_WAIT_DAYS,
    minutes: Number.isFinite(mins) && mins > 0 ? Math.round(mins) : DEFAULT_VISIT_MINUTES,
  };
}

/**
 * The keys a save adds to the treatment's payload: a filled box is written; a blank box is left out
 * altogether unless the treatment already had that key, which is then cleared with null.
 */
export function visitFieldsForSave(
  form: { visits: string; waitDays: string },
  existing: { visits?: unknown; waitDays?: unknown } | null | undefined,
): { visits?: number | null; waitDays?: number | null } {
  const out: { visits?: number | null; waitDays?: number | null } = {};
  const v = parseVisits(form.visits);
  if (v !== undefined) out.visits = v;
  else if (existing && existing.visits !== undefined) out.visits = null;
  const w = parseWaitDays(form.waitDays);
  if (w !== undefined) out.waitDays = w;
  else if (existing && existing.waitDays !== undefined) out.waitDays = null;
  return out;
}
