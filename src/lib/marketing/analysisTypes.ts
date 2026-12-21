/**
 * The rows the marketing analysis reads, and the one `Person` it makes of each real person who
 * arrived, and the month summary made of those people (analysis.ts). Plain data: the server loads
 * Firestore documents and maps them into these shapes, and everything after that is pure.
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

/**
 * `key` = a phone for this chat, any shape (people.ts reduces it with `phoneMatchKey`); "" when it has
 * none (a hidden-number chat nobody typed a number in). Not the raw doc id, which is already reduced:
 * see `chatPhone` in analysisServer.ts.
 */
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

// --- One month's summary: source → campaign → ad, with ad spend and a slice per branch -----------

/** One Meta insights row: one ad on one Cairo day (`day` is YYYY-MM-DD). `spend` is in the ad account's currency. */
export type SpendRow = {
  day: string;
  adId: string;
  adName: string;
  campaignId: string;
  campaignName: string;
  spend: number;
  adsetId?: string;
  adsetName?: string;
  impressions?: number;
  clicks?: number;
  /** Chats the ad started (Meta's messaging_conversation_started_7d). */
  chats?: number;
};

/** One ad's totals over the last 7 days (the nightly reach pull, `ad_reach`). */
export type ReachRow = { adId: string; reach: number; frequency: number; impressions: number; clicks: number };

/**
 * Head-counts of people who reached each step or a later one (who paid also came, booked and talked
 * back, so the steps only go down; grades are not steps), their money, and the spend in EGP.
 * `spend` is null when unknown: in a branch, on the returning line, or when none is recorded.
 */
export type Ladder = {
  people: number;
  talkedBack: number;
  hot: number;
  warm: number;
  cold: number;
  booked: number;
  came: number;
  paid: number;
  money: number;
  spend: number | null;
};

/** A patient an ad brought who at least booked. `arrived` is YYYY-MM-DD; `step` is the furthest reached. */
export type AdPatient = { patientId: string; name: string; arrived: string; money: number; step: "booked" | "came" | "paid" };

/**
 * `key` = the Meta ad id, `name:<name>` when only a name is known, or `unknown` ("Ad not known") for
 * "Meta ads" people whose ad is not known. `firstSeen` is YYYY-MM-DD.
 */
export type AdLine = { key: string; adId?: string; name: string; firstSeen: string; ladder: Ladder; patients: AdPatient[] };

/** `key` = the Meta campaign id, `name:<name>`, or `unknown` (holding the `unknown` ad). */
export type CampaignLine = { key: string; name: string; ladder: Ladder; ads: AdLine[] };

/** A source with no ads (Walk-in, Google…) has `campaigns: []`. */
export type SourceLine = { source: string; ladder: Ladder; campaigns: CampaignLine[] };

/**
 * One view of a month. `totals` and `sources` hold new people only; people who were already patients
 * are only on the `returning` line. `newPatients` = new people who are patients; `unknownSource` =
 * those of them with no source.
 */
export type Slice = { totals: Ladder; returning: Ladder; sources: SourceLine[]; newPatients: number; unknownSource: number };

/** `month` is YYYY-MM. `branches` is keyed by branch id; ad spend is clinic-wide, so it is null there. */
export type MonthAnalysis = {
  month: string;
  builtAt: number;
  all: Slice;
  branches: Record<string, Slice>;
  currency: { account: string | null; rate: number | null };
  metaConnected: boolean;
};
