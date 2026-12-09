// Ortho money (part 1): the case record and what the instalment engine works out from it.
// Spec: docs/superpowers/specs/2026-12-07-ortho-money-design.md §1, §2, §6.

export type OrthoStopEnding = "keepOwed" | "writeOff" | "finalAmount" | "refund";

export type OrthoCase = {
  id: string; patientId: string; patientName: string;
  doctorId: string; doctorName: string;
  doctorHistory: { doctorId: string; doctorName: string; from: string }[];
  total: number; downPayment: number; months: number; dueDay: number; startDate: string;
  openingPaid: number;
  labBills: { id: string; amount: number; date: string; note: string }[];
  status: "active" | "finished" | "stopped";
  stop?: { date: string; ending: OrthoStopEnding; finalAmount?: number; refundAmount?: number; note: string; by: string };
  branchId?: string;
};

export type OrthoPayment = { id: string; date: string; amount: number; createdAtMs: number };

export type Instalment = {
  n: number;            // 0 = down payment, 1..months (months + 1 = a final-amount stop's closing instalment)
  due: string; amount: number; paid: number;
  status: "paid" | "part" | "late" | "due" | "future" | "dropped";
};

export type OrthoState = {
  instalments: Instalment[];
  totalPaid: number;      // openingPaid + payments
  remaining: number;      // what the patient still owes over the whole case (0 for written-off/refunded stops)
  lateAmount: number; lateCount: number; flagged: boolean;   // flagged = lateCount >= 1
  nextDue: { date: string; amount: number } | null;
  workByDay: Record<string, number>;   // date → work done that day (only dates up to today)
};

export type Allocation = { toDown: number; toInstalments: number; ahead: number };
