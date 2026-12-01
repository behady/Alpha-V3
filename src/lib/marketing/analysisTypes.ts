/**
 * The rows the marketing analysis reads, and the one `Person` it makes of each real person who
 * arrived. Plain data: the server loads Firestore documents and maps them into these shapes, and
 * everything after that (people.ts, the month grouping) is pure.
 */
import type { ReferralAd } from "./patientSource";

export type Grade = "hot" | "warm" | "cold";

export type LeadRow = {
  id: string;
  source: string;
  /** null when the lead has no readable createdAt: such a lead is skipped, never a crash. */
  createdAtMs: number | null;
  phone: string;
  patientId?: string;
  isReturningPatient?: boolean;
  duplicateOfLeadId?: string;
  stage?: string;
  staffGrade?: Grade;
  aiGrade?: Grade;
  questionCount?: number;
  /** A Meta lead form: filling the form is the reply. */
  fromForm: boolean;
  branchId?: string;
  ad?: ReferralAd;
};

export type PatientRow = {
  id: string;
  name: string;
  phone: string;
  createdAtMs: number | null;
  referral?: string;
  source?: string;
  referralAd?: ReferralAd;
  /** Meta ad ids this patient clicked (`adAttribution`). */
  adClickIds: string[];
  branchId?: string;
};

/** `date` is YYYY-MM-DD. */
export type AppointmentRow = { patientId: string; date: string; status: string };

/** A ledger document; `date` is YYYY-MM-DD. Money fields are read by `ledgerCashValue`. */
export type LedgerRow = Record<string, unknown> & { patientId: string; type: string; date: string; status?: string };

/** `key` = the conversation doc id (the phone; compared with `phoneMatchKey`). */
export type ConversationRow = { key: string; adId?: string; adTypedAt?: number; outcome?: string };

export type AnalysisInput = {
  leads: LeadRow[];
  patients: PatientRow[];
  appointments: AppointmentRow[];
  ledger: LedgerRow[];
  conversations: ConversationRow[];
};

/** One real person who arrived, and how far they got. `day`/`month` are Cairo YYYY-MM-DD / YYYY-MM. */
export type Person = {
  key: string;
  arrivedMs: number;
  month: string;
  day: string;
  source: string;
  ad?: ReferralAd;
  branchId?: string;
  patientId?: string;
  patientName?: string;
  /** Already our patient before this arrival: shown on its own line, never counted as new. */
  returning: boolean;
  talkedBack: boolean;
  grade?: Grade;
  booked: boolean;
  came: boolean;
  paid: boolean;
  money: number;
};
