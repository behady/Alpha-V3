/**
 * What a person is paid lives apart from their Team row.
 *
 * Everybody in a clinic reads the Team list: the booking dropdown, the calendar and the phone apps
 * all need names and roles. Firestore cannot hide single fields, so while salary and commission
 * sat on that row, every member of the clinic could read every colleague's pay. They now sit in
 * `staff_pay/{staffId}` (same id as the Team row), which firestore.rules opens only to admins,
 * whoever runs the team, and the person themself.
 *
 * A Team row written before the move still carries the fields, so every reader goes through
 * `withPay`: the pay record wins field by field, and the Team row is what is left for a clinic
 * whose figures have not been moved yet (scripts/move-staff-pay.mts).
 */
export const STAFF_PAY_COLLECTION = "staff_pay";

export const PAY_FIELDS = ["baseSalary", "commissionPercentage", "commissionByPayer", "commissionByList", "orthoPay"] as const;
export type PayField = (typeof PAY_FIELDS)[number];

type Data = Record<string, unknown>;

/** The pay fields this record really holds. An absent field stays absent: it is not a zero. */
export function pickPay(data: Data | null | undefined): Partial<Record<PayField, unknown>> {
  const out: Partial<Record<PayField, unknown>> = {};
  if (!data) return out;
  for (const k of PAY_FIELDS) if (data[k] !== undefined) out[k] = data[k];
  return out;
}

/** A Team row with the person's pay laid over it. */
export function withPay<T extends Data>(staff: T, pay: Data | null | undefined): T {
  return { ...staff, ...pickPay(pay) };
}

/** Split one save into what belongs on the Team row and what belongs in the pay record. */
export function splitPay(patch: Data): { staff: Data; pay: Data } {
  const staff: Data = {};
  const pay: Data = {};
  for (const [k, v] of Object.entries(patch)) ((PAY_FIELDS as readonly string[]).includes(k) ? pay : staff)[k] = v;
  return { staff, pay };
}

export function hasPayFields(data: Data | null | undefined): boolean {
  return Object.keys(pickPay(data)).length > 0;
}
