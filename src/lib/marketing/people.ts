/**
 * Who counts as one person in the marketing analysis, and how far each got:
 * talked back → booked → came → paid → money. Pure: no Firestore, no I/O.
 *
 * ONE PERSON PER REAL PERSON
 *   - Every lead with a date that is not marked a duplicate. It reaches a patient by, first hit
 *     wins: its `patientId`; the same phone (`phoneMatchKey`, last 9 digits, so +2010…, 2010… and
 *     010… are one number); last, the ad click — but only when exactly one patient clicked that
 *     ad and no lead reached that patient by id or phone. An ad id is shared by everyone who
 *     tapped the ad, so it can link one lead to one patient and never folds strangers together.
 *   - Several leads of one person (the same patient, or the same phone with no patient) are one
 *     person, credited to the earliest lead: its day, source and ad ("the first ad wins").
 *   - Every patient with a known createdAt who was not made from a lead "came directly" on that
 *     day: no lead reached them, or the lead that did came later and is a returning person.
 *   A patient is in at most one person that is not returning; returning people (money only from
 *   their lead's day) are never in the totals, so no patient's money is counted twice there.
 *
 * Built from maps made once (patients by id / phone / ad click, appointments and ledger by
 * patient, chats by phone): a clinic has thousands of patients and leads, never a nested scan.
 */
import { hasAttended } from "../appointmentStages";
import { phoneMatchKey } from "../patientPhone";
import { ledgerCashValue } from "../reportHelpers";
import { dayMinus, usageDay } from "../usage";
import type { AnalysisInput, AppointmentRow, Grade, LeadRow, LedgerRow, PatientRow, Person } from "./analysisTypes";
import { META_ADS_SOURCE, WHATSAPP_SOURCE, type ReferralAd } from "./patientSource";

export const UNKNOWN_SOURCE = "Unknown";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Shorter phone keys are fragments: they never join two records (as in `samePhone`). */
const MIN_PHONE_KEY = 7;
const SOURCE_ALIASES = new Map<string, string>([
  ["whatsapp_bot", WHATSAPP_SOURCE],
  ["Meta / Facebook", META_ADS_SOURCE],
]);

const finite = (n: number): number | null => (Number.isFinite(n) ? n : null);

/** Milliseconds from a Firestore Timestamp, a Date, a number or a date string; null when unreadable. */
export function toMs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return finite(v);
  if (typeof v === "string") return finite(Date.parse(v));
  if (v instanceof Date) return finite(v.getTime());
  if (typeof v !== "object") return null;
  const o = v as { toMillis?: unknown; seconds?: unknown; _seconds?: unknown; nanoseconds?: unknown; _nanoseconds?: unknown };
  if (typeof o.toMillis === "function") {
    try {
      const ms = (v as { toMillis: () => unknown }).toMillis();
      return typeof ms === "number" ? finite(ms) : null;
    } catch {
      return null;
    }
  }
  const seconds = typeof o.seconds === "number" ? o.seconds : typeof o._seconds === "number" ? o._seconds : null;
  if (seconds === null) return null;
  const nanos = Number(o.nanoseconds ?? o._nanoseconds ?? 0) || 0;
  return finite(seconds * 1000 + Math.floor(nanos / 1e6));
}

/** The source label people are grouped under. */
export function normalizeSource(raw: string | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return UNKNOWN_SOURCE;
  return SOURCE_ALIASES.get(s) ?? s;
}

function phoneKey(raw: string | null | undefined): string {
  const k = phoneMatchKey(raw);
  return k.length >= MIN_PHONE_KEY ? k : "";
}

const dayOf = (v: unknown): string => String(v ?? "").slice(0, 10);
const isLiveRow = (r: LedgerRow): boolean => r.status !== "deleted" && r.status !== "cancelled";
const isMoneyRow = (r: LedgerRow): boolean => (r.type === "payment" || r.type === "income") && isLiveRow(r);

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = keyOf(row);
    if (!k) continue;
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/** Oldest patient first; a patient with no createdAt last. */
function byCreated(a: PatientRow, b: PatientRow): number {
  const ta = a.createdAtMs ?? Number.POSITIVE_INFINITY;
  const tb = b.createdAtMs ?? Number.POSITIVE_INFINITY;
  return ta - tb || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

type Chat = { typed: boolean; booked: boolean };
type Draft = { leads: LeadRow[]; at: number; patient?: PatientRow };

const HOUR_MS = 60 * 60 * 1000;

export function buildPeople(input: AnalysisInput): Person[] {
  // usageDay() builds a date formatter per call (~0.1 ms). Cairo's offset is whole hours, so its
  // date only turns on a UTC hour: one call per hour (bulk-imported patients share a few) is exact.
  const dayOfHour = new Map<number, string>();
  const cairoDay = (ms: number): string => {
    const hour = Math.floor(ms / HOUR_MS);
    let day = dayOfHour.get(hour);
    if (day === undefined) {
      day = usageDay(new Date(ms));
      dayOfHour.set(hour, day);
    }
    return day;
  };

  // --- indexes, built once ----------------------------------------------------------------------
  const patientsById = new Map<string, PatientRow>();
  for (const p of input.patients) if (p.id && !patientsById.has(p.id)) patientsById.set(p.id, p);
  const patients = [...patientsById.values()];
  const patientsByPhone = groupBy(patients, (p) => phoneKey(p.phone));
  for (const list of patientsByPhone.values()) list.sort(byCreated);
  /** ad id → the one patient who clicked it; null when several did (the click cannot say which). */
  const clickerOf = new Map<string, PatientRow | null>();
  for (const p of patients) {
    for (const adId of new Set(p.adClickIds ?? [])) {
      if (adId) clickerOf.set(adId, clickerOf.has(adId) ? null : p);
    }
  }
  const apptsOf = groupBy(input.appointments, (a) => a.patientId);
  const ledgerOf = groupBy(input.ledger, (r) => r.patientId);
  const chats = new Map<string, Chat>();
  for (const c of input.conversations) {
    const k = phoneKey(c.key);
    if (!k) continue;
    const chat = chats.get(k) ?? { typed: false, booked: false };
    chat.typed = chat.typed || !!c.adTypedAt;
    chat.booked = chat.booked || c.outcome === "booked";
    chats.set(k, chat);
  }

  /** On a phone several patients share (a family), the first one made since the lead; else the oldest. */
  const patientByPhone = (phone: string, at: number): PatientRow | undefined => {
    const list = patientsByPhone.get(phoneKey(phone));
    if (!list) return undefined;
    return list.find((p) => p.createdAtMs !== null && p.createdAtMs >= at - DAY_MS) ?? list[0];
  };

  // --- leads: oldest first, each matched to a patient -------------------------------------------
  const leads = input.leads
    .filter((l): l is LeadRow & { createdAtMs: number } => !l.duplicateOfLeadId && typeof l.createdAtMs === "number" && Number.isFinite(l.createdAtMs))
    .sort((a, b) => a.createdAtMs - b.createdAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const patientOf = new Map<LeadRow, PatientRow>();
  const reached = new Set<string>();
  for (const lead of leads) {
    const p = (lead.patientId ? patientsById.get(lead.patientId) : undefined) ?? patientByPhone(lead.phone, lead.createdAtMs);
    if (!p) continue;
    patientOf.set(lead, p);
    reached.add(p.id);
  }
  for (const lead of leads) {
    if (patientOf.has(lead) || !lead.ad?.id) continue;
    const p = clickerOf.get(lead.ad.id);
    if (!p || reached.has(p.id)) continue;
    patientOf.set(lead, p);
    reached.add(p.id);
  }

  // --- leads → people: one per patient, else one per phone; the earliest lead is the person -----
  const drafts: Draft[] = [];
  const draftOfPatient = new Map<string, Draft>();
  const draftOfPhone = new Map<string, Draft>();
  for (const lead of leads) {
    const p = patientOf.get(lead);
    const k = phoneKey(lead.phone);
    let d = p ? draftOfPatient.get(p.id) : undefined;
    if (!d && k) {
      const samePhone = draftOfPhone.get(k);
      // Same phone is the same person, unless both are already different patients (a family's phone).
      if (samePhone && !(p && samePhone.patient)) d = samePhone;
    }
    if (d) {
      d.leads.push(lead);
      if (p && !d.patient) {
        d.patient = p;
        draftOfPatient.set(p.id, d);
      }
    } else {
      d = { leads: [lead], at: lead.createdAtMs, patient: p };
      drafts.push(d);
      if (p) draftOfPatient.set(p.id, d);
    }
    if (k && !draftOfPhone.has(k)) draftOfPhone.set(k, d);
  }

  /** booked / came from `day` on; money from ledger rows dated `moneyFrom` on ("" = every row). */
  const patientLadder = (p: PatientRow | undefined, day: string, moneyFrom: string) => {
    if (!p) return { booked: false, came: false, money: 0 };
    const appts: AppointmentRow[] = apptsOf.get(p.id) ?? [];
    const rows: LedgerRow[] = ledgerOf.get(p.id) ?? [];
    const booked = appts.some((a) => dayOf(a.date) >= day);
    const came =
      appts.some((a) => dayOf(a.date) >= day && hasAttended(a.status)) ||
      rows.some((r) => isLiveRow(r) && dayOf(r.date) >= day);
    let money = 0;
    for (const r of rows) {
      if (isMoneyRow(r) && dayOf(r.date) >= moneyFrom) money += ledgerCashValue(r);
    }
    return { booked, came, money: Math.round(money * 100) / 100 };
  };

  const people: Person[] = [];
  /** Patients made before their (returning) lead: they stay "came directly" in their own month too. */
  const cameBeforeLead = new Set<string>();

  for (const d of drafts) {
    const first = d.leads[0];
    const p = d.patient;
    const day = cairoDay(d.at);
    // The patient's own createdAt decides. The lead's `isReturningPatient` is only a fallback: the
    // desk's Convert sets it whenever the phone was a patient by then — also when the bot made that
    // patient from this very lead an hour earlier.
    const created = p?.createdAtMs != null && Number.isFinite(p.createdAtMs) ? p.createdAtMs : null;
    const returning = created !== null ? created < d.at - DAY_MS : first.isReturningPatient === true;
    if (returning && p && created !== null) cameBeforeLead.add(p.id);
    const chat: Chat = { typed: false, booked: false };
    for (const l of d.leads) {
      const c = chats.get(phoneKey(l.phone));
      if (c) {
        chat.typed = chat.typed || c.typed;
        chat.booked = chat.booked || c.booked;
      }
    }
    // A returning person counts money from the lead's day; a new one from the day before (a deposit
    // taken before the lead was logged), never years-old rows of a patient with no createdAt.
    const ladder = patientLadder(p, day, returning ? day : dayMinus(day, 1));
    people.push(
      makePerson(
        {
          key: `lead:${first.id}`,
          arrivedMs: d.at,
          day,
          source: first.ad ? META_ADS_SOURCE : normalizeSource(first.source),
          returning,
          talkedBack: chat.typed || d.leads.some((l) => l.fromForm || (l.questionCount ?? 0) > 0),
          booked: ladder.booked || chat.booked || d.leads.some((l) => l.stage === "booked" || l.stage === "won"),
          came: ladder.came,
          money: ladder.money,
        },
        {
          ad: first.ad,
          branchId: p?.branchId || first.branchId,
          patientId: p?.id,
          patientName: p?.name,
          grade: d.leads.find((l) => l.staffGrade)?.staffGrade ?? d.leads.find((l) => l.aiGrade)?.aiGrade,
        },
      ),
    );
  }

  // --- patients not made from a lead: "came directly" on the day they were made -----------------
  for (const p of patients) {
    if (draftOfPatient.has(p.id) && !cameBeforeLead.has(p.id)) continue;
    if (p.createdAtMs === null || !Number.isFinite(p.createdAtMs)) continue;
    const day = cairoDay(p.createdAtMs);
    const ladder = patientLadder(p, day, "");
    const chat = chats.get(phoneKey(p.phone));
    people.push(
      makePerson(
        {
          key: `patient:${p.id}`,
          arrivedMs: p.createdAtMs,
          day,
          source: p.referralAd ? META_ADS_SOURCE : normalizeSource(p.referral || p.source),
          returning: false,
          talkedBack: true,
          booked: ladder.booked || !!chat?.booked,
          came: ladder.came,
          money: ladder.money,
        },
        { ad: p.referralAd, branchId: p.branchId, patientId: p.id, patientName: p.name },
      ),
    );
  }

  return people.sort((a, b) => a.arrivedMs - b.arrivedMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

type CoreFields = Omit<Person, "month" | "paid" | "ad" | "branchId" | "patientId" | "patientName" | "grade">;
type ExtraFields = { ad?: ReferralAd; branchId?: string; patientId?: string; patientName?: string; grade?: Grade };

/** A person with optional fields left out rather than set to undefined (Firestore rejects undefined). */
function makePerson(base: CoreFields, extra: ExtraFields): Person {
  const person: Person = { ...base, month: base.day.slice(0, 7), paid: base.money > 0 };
  if (extra.ad) person.ad = extra.ad;
  if (extra.branchId) person.branchId = extra.branchId;
  if (extra.patientId) person.patientId = extra.patientId;
  if (extra.patientName) person.patientName = extra.patientName;
  if (extra.grade) person.grade = extra.grade;
  return person;
}
