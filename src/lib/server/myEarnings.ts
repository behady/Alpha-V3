/**
 * "My month" money for the signed-in person (W8, "See patient money"): what they earned in the
 * month, what they were paid and what was deducted in it, and what is still owed over all history.
 *
 * The same loads as Sara's "how much do we still owe Dr X" (sara/answers.server.ts) and the same
 * arithmetic as the Team page (`buildSettlement`), so the phone and the Team page agree:
 *   - earned   = commission stamped on payments dated in the month + insurance shares for work
 *                done in the month (the Team page's month figure);
 *   - paid     = payouts dated in the month;
 *   - deducted = deductions dated in the month;
 *   - owed     = the Team page's "still owed" (`staffOwedFigure`): for a dentist this month's base pay
 *                plus everything ever earned less everything settled; for anyone else this month's
 *                base pay less the month's payouts and deductions, never below zero.
 * Earned is the Team page's too: a non-dentist earns nothing here (no commission is shown for them).
 * Every branch (`scopeBranchId` ""): it is the person's own money, wherever it was earned.
 *
 * Read only.
 */

import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { CLAIMS_COLLECTION, WORDING_DOC, parseClaim, type InsuranceClaim } from "@/lib/insurance/claims";
import { DEFAULT_METLIFE_WORDING } from "@/lib/insuranceStatementMetlife";
import { commissionByStaff } from "@/lib/staffCommission";
import { insuranceWorkByStaff } from "@/lib/staffInsurance";
import { parseSettlement, SETTLEMENTS_COLLECTION, type StaffSettlement } from "@/lib/staffSettlement";
import { buildSettlement, staffOwedFigure } from "@/lib/staffSettlementView";

export type MonthPay = { earned: number; paid: number; deducted: number; owed: number };

type Snap = { docs: { id: string; data: () => Record<string, unknown> }[] };

const round2 = (n: number) => Math.round(n * 100) / 100;

function lastDayOf(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(days).padStart(2, "0")}`;
}

export async function loadMyEarnings(
  clinicId: string,
  staff: { id: string; name: string },
  month: string,
  /** Whether the Team page treats them as a dentist, and their base pay for the month (estimated pay). */
  who: { dentist: boolean; basePay: number },
): Promise<MonthPay> {
  const period = { start: `${month}-01`, end: lastDayOf(month) };
  const [ledgerSnap, monthSnap, rosterSnap, claimsSnap, settleSnap, wordingSnap] = await Promise.all([
    adminClinicCollection(clinicId, "ledger").where("doctorId", "==", staff.id).get(),
    // The month's rows, as the Team page loads them for "Earned this period": old rows that name the
    // dentist but carry no doctorId are matched by name against the roster (`staffIdForRow`).
    adminClinicCollection(clinicId, "ledger").where("date", ">=", period.start).where("date", "<=", period.end).get(),
    adminClinicCollection(clinicId, "staff").select("name").get(),
    adminClinicCollection(clinicId, CLAIMS_COLLECTION).where("status", "in", ["treated", "sent"]).get(),
    adminClinicCollection(clinicId, SETTLEMENTS_COLLECTION).where("staffId", "==", staff.id).get(),
    adminClinicDoc(clinicId, "settings", WORDING_DOC).get(),
  ]);
  // The clinic's names for insurance service codes, read the way the Team page reads them.
  const wording: Record<string, string> = { ...DEFAULT_METLIFE_WORDING };
  const table = wordingSnap.exists ? wordingSnap.get("metlife") : null;
  if (table && typeof table === "object") {
    for (const [code, entry] of Object.entries(table as Record<string, unknown>)) {
      const ar = entry && typeof entry === "object" ? (entry as { ar?: unknown }).ar : undefined;
      if (typeof ar === "string" && ar.trim()) wording[code] = ar.trim();
    }
  }

  const ledger = (ledgerSnap as unknown as Snap).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>);
  const claims = (claimsSnap as unknown as Snap).docs
    .map((d) => parseClaim(d.id, d.data()))
    .filter((c): c is InsuranceClaim => c !== null);
  const settlements = (settleSnap as unknown as Snap).docs
    .map((d) => parseSettlement(d.id, d.data()))
    .filter((s): s is StaffSettlement => s !== null);

  const { view } = buildSettlement({ staff, ledger, claims, settlements, wording, scopeBranchId: "", period });

  // The month's earnings, as the Team page totals them: payments dated in the month (insurance
  // rows earn through the claim instead), plus insurance shares for services done in the month.
  // Same function, same inputs: the month's rows and the whole roster, so name-only rows count.
  const insuranceRowIds = new Set(claims.flatMap((c) => Object.values(c.ledgerIds).map((l) => l.ledgerId)));
  const monthLedger = (monthSnap as unknown as Snap).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>);
  const roster = (rosterSnap as unknown as Snap).docs.map((d) => ({ id: d.id, name: String(d.data().name ?? "") }));
  if (!roster.some((r) => r.id === staff.id)) roster.push(staff);
  const privateTotal = commissionByStaff(monthLedger, roster, insuranceRowIds).get(staff.id)?.total ?? 0;
  const insuranceTotal = insuranceWorkByStaff(claims, wording, period).get(staff.id)?.total ?? 0;
  const earned = who.dentist ? privateTotal + insuranceTotal : 0;

  return {
    earned: round2(earned),
    paid: round2(view.paidInPeriod),
    deducted: round2(view.deductedInPeriod),
    owed: round2(staffOwedFigure({ dentist: who.dentist, basePay: who.basePay, settlement: view, earnedFallback: earned })),
  };
}
