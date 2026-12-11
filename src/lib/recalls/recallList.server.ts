import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { buildRecallList, recallMonths, type OutcomeDoc, type RecallList, type RecallRecord } from "@/lib/recalls/recallList";

/**
 * The Recalls work-list, read on the server.
 *
 * Server only: reads with the Admin SDK, which bypasses Firestore rules, so the route that calls
 * this must already have proved the caller belongs to the clinic, may see patients, may see the
 * branch asked for, and (for `includeMoney`) may see money.
 *
 * Capped like the other clinic scans: at most 4000 documents per collection; `truncated` says one
 * of the reads hit the cap, so the list may be missing people. The ledger is read only when the
 * money group is wanted.
 */

export const RECALL_SCAN_LIMIT = 4000;
export const RECALL_OUTCOMES_COLLECTION = "recall_outcomes";

export type LoadedRecallList = RecallList & { months: number; truncated: boolean };

type Read = { rows: RecallRecord[]; full: boolean };

async function readCapped(clinicId: string, path: string): Promise<Read> {
  const snap = await adminClinicCollection(clinicId, path).limit(RECALL_SCAN_LIMIT).get();
  return { rows: snap.docs.map((d) => ({ ...d.data(), id: d.id })), full: snap.size >= RECALL_SCAN_LIMIT };
}

const EMPTY: Read = { rows: [], full: false };

export async function loadRecallList(args: {
  clinicId: string;
  /** "" = every branch. */
  branchId: string;
  includeMoney: boolean;
  /** For tests; defaults to now and today in the clinic's time zone. */
  nowMs?: number;
  todayKey?: string;
}): Promise<LoadedRecallList> {
  const { clinicId, branchId, includeMoney } = args;
  const nowMs = args.nowMs ?? Date.now();
  const todayKey = args.todayKey ?? ymdInTimeZone(clinicTimeZone(), new Date(nowMs));

  const [patients, appointments, notes, plans, ledger, outcomes, recallDoc, whatsappDoc] = await Promise.all([
    readCapped(clinicId, "patients"),
    readCapped(clinicId, "appointments"),
    readCapped(clinicId, "clinical_notes"),
    readCapped(clinicId, "treatment_plans"),
    includeMoney ? readCapped(clinicId, "ledger") : Promise.resolve(EMPTY),
    readCapped(clinicId, RECALL_OUTCOMES_COLLECTION),
    adminClinicDoc(clinicId, "settings", "recall").get(),
    adminClinicDoc(clinicId, "settings", "whatsapp").get(),
  ]);

  const months = recallMonths(recallDoc.exists ? recallDoc.data() : null, whatsappDoc.exists ? whatsappDoc.data() : null);
  const outcomeById: Record<string, OutcomeDoc> = {};
  for (const row of outcomes.rows) {
    const { id, ...rest } = row;
    outcomeById[id] = rest as unknown as OutcomeDoc;
  }

  const list = buildRecallList({
    patients: patients.rows,
    appointments: appointments.rows,
    notes: notes.rows,
    plans: plans.rows,
    ledger: ledger.rows,
    outcomes: outcomeById,
    settings: { intervalMonths: months },
    todayKey,
    nowMs,
    branchId,
    includeMoney,
    clinicId,
  });

  const truncated = [patients, appointments, notes, plans, ledger, outcomes].some((r) => r.full);
  return { ...list, months, truncated };
}
