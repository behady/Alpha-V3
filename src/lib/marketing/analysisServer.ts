/**
 * The marketing analysis on the server: load one clinic's leads, patients, bookings, money and chats
 * from Firestore, map them into the plain rows of analysisTypes.ts, build the month summaries
 * (people.ts → analysis.ts) and store them. Also the nightly list of ads the desk picks from.
 *
 * WHAT IS READ (every query `select()`-ed to the fields used)
 *   leads created since the first day; every patient; appointments and ledger rows dated since then;
 *   chats that moved since then OR came from an ad since then (a chat can carry its ad without a
 *   `lastMessageAt`); Meta spend days (`meta_ad_spend`, by document id — no composite index — and
 *   only while an ad account is connected), the hand-typed spend docs, the currency rate and the
 *   clinic's connected ad accounts.
 *
 * WHAT IS WRITTEN
 *   `marketing_analysis/{clinicId}__{YYYY-MM}` (top-level, absent from firestore.rules, so no browser
 *   reads it) and `clinics/{id}/settings/ad_sources`. Nothing else, and never `undefined`.
 *   (The same collection also holds `{clinicId}__state`, written by the "Refresh now" route only.)
 *
 * Mapping rules the pure half relies on: dates stay the stored "YYYY-MM-DD" strings (people.ts
 * compares day strings; a Timestamp would sort after every day), every `createdAtMs` goes through
 * `toMs`, an empty string or null is "absent", and a grade is kept only when it is hot/warm/cold.
 */
import { FieldPath, FieldValue, Timestamp, type DocumentData } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "../adminClinicDb";
import { cairoInstant } from "../callReminders";
import { adminDb } from "../firebaseAdmin";
import { dayMinus, usageDay } from "../usage";
import { buildMonthAnalysis } from "./analysis";
import type {
  AnalysisInput,
  AppointmentRow,
  ConversationRow,
  Grade,
  LeadRow,
  LedgerRow,
  MonthAnalysis,
  PatientRow,
  SpendRow,
} from "./analysisTypes";
import { adDisplayName, buildAdSources, sourceForLead, type AdSource, type ReferralAd } from "./patientSource";
import { buildPeople, toMs } from "./people";

export const ANALYSIS_COLLECTION = "marketing_analysis";
export const META_AD_SPEND_COLLECTION = "meta_ad_spend";
export const META_AD_ACCOUNTS_COLLECTION = "meta_ad_accounts";
/** The desk's ad list holds the ads seen in this many days. */
export const AD_SOURCES_DAYS = 60;

export type Currency = { account: string | null; rate: number | null };

export type LoadedAnalysis = {
  input: AnalysisInput;
  spend: SpendRow[];
  /** month (YYYY-MM) → source → hand-typed EGP. */
  manualSpend: Record<string, Record<string, number>>;
  currency: Currency;
  metaConnected: boolean;
};

export function analysisDocId(clinicId: string, month: string): string {
  return `${clinicId}__${month}`;
}

/** `marketing_analysis/{clinicId}__state`: `refreshDay` is the Cairo day "Refresh now" was last used. */
export function refreshStateDocId(clinicId: string): string {
  return `${clinicId}__state`;
}

// --- Firestore document → row (pure) -------------------------------------------------------------

const GRADES = new Set<string>(["hot", "warm", "cold"]);
const SPEND_DOC_PREFIX = "spend-";

/**
 * Document ids `prefix + something >= from`, as a [low, high] pair for two `documentId()` filters.
 * U+F8FF sorts after every character an id holds, so `high` closes the "starts with" range.
 */
export function idRange(prefix: string, from: string): [string, string] {
  return [`${prefix}${from}`, `${prefix}${String.fromCharCode(0xf8ff)}`];
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** A phone may have been stored as a number by an old import. */
const phoneText = (v: unknown): string => (typeof v === "number" && Number.isFinite(v) ? String(v) : text(v));
const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const grade = (v: unknown): Grade | undefined => (typeof v === "string" && GRADES.has(v) ? (v as Grade) : undefined);
/** The stored "YYYY-MM-DD" (a longer date-time string is cut to its day); anything else is "". */
const dayText = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 10) : "");

type LeadMeta = NonNullable<Parameters<typeof sourceForLead>[0]["meta"]>;

export function leadRowFrom(id: string, d: DocumentData): LeadRow {
  const meta = record(d.meta);
  const source = text(d.source);
  const row: LeadRow = {
    id,
    source,
    createdAtMs: toMs(d.createdAt),
    phone: phoneText(d.phone),
    fromForm: d.createdBy === "meta-webhook" || Boolean(meta?.leadgenId),
  };
  const patientId = text(d.patientId);
  if (patientId) row.patientId = patientId;
  if (d.isReturningPatient === true) row.isReturningPatient = true;
  const duplicateOf = text(d.duplicateOfLeadId);
  if (duplicateOf) row.duplicateOfLeadId = duplicateOf;
  const stage = text(d.stage);
  if (stage) row.stage = stage;
  const staffGrade = grade(d.staffGrade);
  if (staffGrade) row.staffGrade = staffGrade;
  const aiGrade = grade(d.aiGrade);
  if (aiGrade) row.aiGrade = aiGrade;
  const questions = finite(d.questionCount);
  if (questions !== undefined) row.questionCount = questions;
  const branchId = text(d.branchId);
  if (branchId) row.branchId = branchId;
  const ad = sourceForLead({ source, meta: meta as LeadMeta | null }).referralAd;
  if (ad) row.ad = ad;
  return row;
}

/** A stored `referralAd`, cleaned: no blank name, no empty id. */
function referralAdFrom(v: unknown): ReferralAd | undefined {
  const o = record(v);
  if (!o) return undefined;
  const id = text(o.id);
  const name = text(o.name);
  if (!id && !name) return undefined;
  const ad: ReferralAd = { name: adDisplayName(name, id) };
  if (id) ad.id = id;
  const campaignName = text(o.campaignName);
  if (campaignName) ad.campaignName = campaignName;
  return ad;
}

/** Meta ad ids a patient clicked: `adAttribution.sourceId` and every `clicks[].sourceId`, once each. */
export function adClickIdsOf(adAttribution: unknown): string[] {
  const a = record(adAttribution);
  if (!a) return [];
  const ids = [text(a.sourceId)];
  if (Array.isArray(a.clicks)) for (const c of a.clicks) ids.push(text(record(c)?.sourceId));
  return [...new Set(ids.filter(Boolean))];
}

export function patientRowFrom(id: string, d: DocumentData): PatientRow {
  const row: PatientRow = {
    id,
    name: text(d.name),
    phone: phoneText(d.phone),
    createdAtMs: toMs(d.createdAt),
    adClickIds: adClickIdsOf(d.adAttribution),
  };
  const referral = text(d.referral);
  if (referral) row.referral = referral;
  const source = text(d.source);
  if (source) row.source = source;
  const ad = referralAdFrom(d.referralAd);
  if (ad) row.referralAd = ad;
  const branchId = text(d.branchId);
  if (branchId) row.branchId = branchId;
  return row;
}

/** null for a row no patient or no day can be read from: it could never count for anyone. */
export function appointmentRowFrom(d: DocumentData): AppointmentRow | null {
  const patientId = text(d.patientId);
  const date = dayText(d.date);
  if (!patientId || !date) return null;
  return { patientId, date, status: text(d.status) };
}

/** null for a row with no patient (an expense) or no day. Money fields are kept as stored for `ledgerCashValue`. */
export function ledgerRowFrom(d: DocumentData): LedgerRow | null {
  const patientId = text(d.patientId);
  const date = dayText(d.date);
  if (!patientId || !date) return null;
  const row: LedgerRow = { patientId, type: text(d.type), date };
  const status = text(d.status);
  if (status) row.status = status;
  for (const key of ["paid", "amount", "cost"] as const) if (d[key] !== undefined && d[key] !== null) row[key] = d[key];
  return row;
}

/**
 * The phone a chat belongs to, in a shape `phoneMatchKey` reads back to the same key.
 *
 * A phone chat's doc id is already `phoneMatchKey(address)`: the last 9 digits. Fed through
 * phoneMatchKey AGAIN, a key starting with 0 (every 010 number: +20 10x… → "0x…") loses that 0 as
 * a "trunk prefix" and never meets its lead or patient — so a 1 is put in front, which the last-9
 * cut removes again. A hidden-number chat (`lid_…`, `uid_…`) is not a phone: only the number the
 * patient typed (`claimedPhone`) joins it to anyone; without one it joins nobody ("").
 */
export function chatPhone(docId: string, d: DocumentData): string {
  const claimed = phoneText(d.claimedPhone);
  if (claimed) return claimed;
  if (!/^\d+$/.test(docId)) return "";
  return docId.startsWith("0") ? `1${docId}` : docId;
}

export function conversationRowFrom(docId: string, d: DocumentData): ConversationRow {
  const row: ConversationRow = { key: chatPhone(docId, d) };
  const adId = text(record(d.ad)?.sourceId);
  if (adId) row.adId = adId;
  const typedAt = finite(d.adTypedAt);
  if (typedAt) row.adTypedAt = typedAt;
  const outcome = text(d.outcome);
  if (outcome) row.outcome = outcome;
  return row;
}

/** One `meta_ad_spend` day doc `{ day, currency, ads: SpendRow[] }` → its rows (a row's own day wins). */
export function spendRowsFrom(d: DocumentData): SpendRow[] {
  const day = dayText(d.day);
  if (!Array.isArray(d.ads)) return [];
  const rows: SpendRow[] = [];
  for (const raw of d.ads) {
    const a = record(raw);
    if (!a) continue;
    const row: SpendRow = {
      day: dayText(a.day) || day,
      adId: text(a.adId),
      adName: text(a.adName),
      campaignId: text(a.campaignId),
      campaignName: text(a.campaignName),
      spend: Number(a.spend) || 0,
    };
    if (!row.day || (!row.adId && !row.adName)) continue;
    // Days stored before Part 1 of media buying have none of these; they stay absent then.
    if (text(a.adsetId)) row.adsetId = text(a.adsetId);
    if (text(a.adsetName)) row.adsetName = text(a.adsetName);
    for (const k of ["impressions", "clicks", "chats"] as const) if (a[k] !== undefined) row[k] = Number(a[k]) || 0;
    rows.push(row);
  }
  return rows;
}

/** A `meta_ad_accounts` doc that is connected now. */
const accountEnabled = (a: DocumentData): boolean => a.enabled === true;

/**
 * The Meta side of the analysis, from the clinic's `meta_ad_accounts` docs and its `meta_ad_spend`
 * day docs (oldest first). With no enabled account — never connected, or disconnected — the stored
 * days are not used (Ruling 56), so a disconnected account's old spend never shows; typed-in spend
 * is apart and still counts. `account` is the connected account's currency, else the newest day's.
 */
export function metaSpendFrom(
  accounts: DocumentData[],
  spendDays: DocumentData[],
): { spend: SpendRow[]; account: string | null; metaConnected: boolean } {
  const enabled = accounts.filter(accountEnabled);
  if (enabled.length === 0) return { spend: [], account: null, metaConnected: false };
  const spend: SpendRow[] = [];
  let dayCurrency = "";
  for (const d of spendDays) {
    spend.push(...spendRowsFrom(d));
    dayCurrency = text(d.currency) || dayCurrency;
  }
  return { spend, account: enabled.map((a) => text(a.currency)).find(Boolean) || dayCurrency || null, metaConnected: true };
}

/** A `spend-YYYY-MM` doc's `byChannel`: source → amount, keeping only real non-negative numbers. */
export function manualSpendFrom(d: DocumentData): Record<string, number> {
  const by = record(d.byChannel);
  const out: Record<string, number> = {};
  if (!by) return out;
  for (const [source, value] of Object.entries(by)) {
    const n = finite(value);
    if (text(source) && n !== undefined && n >= 0) out[source] = n;
  }
  return out;
}

/** The `n` months ending with `month` (YYYY-MM), oldest first. */
export function monthsEndingAt(month: string, n: number): string[] {
  const [y, m] = month.split("-").map(Number);
  const out: string[] = [];
  for (let i = Math.max(1, Math.floor(n)) - 1; i >= 0; i -= 1) {
    out.push(new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
  }
  return out;
}

/**
 * Where an ad was seen: a lead that names one (`sourceForLead`, on the lead's Cairo day) and a chat
 * that came from one (`ad.sourceId` / `ad.headline`, on the day of `adAt`).
 */
export function adSightings(leads: DocumentData[], chats: DocumentData[]): Array<{ id?: string; name: string; day: string }> {
  const seen: Array<{ id?: string; name: string; day: string }> = [];
  for (const d of leads) {
    const at = toMs(d.createdAt);
    const meta = record(d.meta);
    const ad = sourceForLead({ source: text(d.source), meta: meta as LeadMeta | null }).referralAd;
    if (!ad || at === null) continue;
    seen.push({ ...(ad.id ? { id: ad.id } : {}), name: ad.name, day: usageDay(new Date(at)) });
  }
  for (const d of chats) {
    const ad = record(d.ad);
    const at = finite(d.adAt);
    const id = text(ad?.sourceId);
    const name = text(ad?.headline);
    if (!at || (!id && !name)) continue;
    seen.push({ ...(id ? { id } : {}), name, day: usageDay(new Date(at)) });
  }
  return seen;
}

// --- Firestore reads -----------------------------------------------------------------------------

/** The instant the Cairo day `day` starts. */
const cairoDayStartMs = (day: string): number => cairoInstant(day, "00:00").getTime();

/** Everything the analysis needs from `fromDay` (Cairo YYYY-MM-DD) on, in one round of parallel reads. */
export async function loadAnalysisInput(clinicId: string, fromDay: string): Promise<LoadedAnalysis> {
  const db = adminDb();
  const col = (path: string) => adminClinicCollection(clinicId, path);
  const fromMs = cairoDayStartMs(fromDay);
  const fromTs = Timestamp.fromMillis(fromMs);
  const [spendLow, spendHigh] = idRange(`${clinicId}__`, fromDay);
  const [typedLow, typedHigh] = idRange(SPEND_DOC_PREFIX, fromDay.slice(0, 7));
  const accountsRead = db.collection(META_AD_ACCOUNTS_COLLECTION).where("clinicId", "==", clinicId).select("currency", "enabled").get();

  const [leads, patients, appointments, ledger, chatsMoved, chatsFromAds, spendDocs, manualDocs, settings, accounts] =
    await Promise.all([
      col("leads")
        .where("createdAt", ">=", fromTs)
        .select("createdAt", "phone", "source", "patientId", "isReturningPatient", "duplicateOfLeadId", "stage", "staffGrade", "aiGrade", "questionCount", "createdBy", "meta", "branchId")
        .get(),
      col("patients").select("name", "phone", "createdAt", "referral", "source", "referralAd", "adAttribution", "branchId").get(),
      col("appointments").where("date", ">=", fromDay).select("patientId", "date", "status").get(),
      // From the day before: a new person's money counts from the day before they arrived (people.ts).
      col("ledger").where("date", ">=", dayMinus(fromDay, 1)).select("patientId", "type", "date", "status", "paid", "amount", "cost").get(),
      col("whatsapp_conversations").where("lastMessageAt", ">=", fromMs).select("ad", "adTypedAt", "outcome", "claimedPhone").get(),
      col("whatsapp_conversations").where("adAt", ">=", fromMs).select("ad", "adTypedAt", "outcome", "claimedPhone").get(),
      // Only while an ad account is connected (Ruling 56). By document id, not `clinicId ==` + `day >=`:
      // no composite index on a new collection.
      accountsRead.then((a) =>
        a.docs.some((doc) => accountEnabled(doc.data()))
          ? db.collection(META_AD_SPEND_COLLECTION).where(FieldPath.documentId(), ">=", spendLow).where(FieldPath.documentId(), "<=", spendHigh).get()
          : null,
      ),
      col("marketing_settings").where(FieldPath.documentId(), ">=", typedLow).where(FieldPath.documentId(), "<=", typedHigh).get(),
      adminClinicDoc(clinicId, "settings", "marketing_analysis").get(),
      accountsRead,
    ]);

  const chats = new Map<string, ConversationRow>();
  for (const doc of [...chatsMoved.docs, ...chatsFromAds.docs]) chats.set(doc.id, conversationRowFrom(doc.id, doc.data()));

  const input: AnalysisInput = {
    leads: leads.docs.map((doc) => leadRowFrom(doc.id, doc.data())),
    patients: patients.docs.map((doc) => patientRowFrom(doc.id, doc.data())),
    appointments: appointments.docs.map((doc) => appointmentRowFrom(doc.data())).filter((r): r is AppointmentRow => r !== null),
    ledger: ledger.docs.map((doc) => ledgerRowFrom(doc.data())).filter((r): r is LedgerRow => r !== null),
    conversations: [...chats.values()],
  };

  // Document ids sort by day, so the spend days come oldest first.
  const meta = metaSpendFrom(accounts.docs.map((doc) => doc.data()), spendDocs?.docs.map((doc) => doc.data()) ?? []);

  const manualSpend: Record<string, Record<string, number>> = {};
  for (const doc of manualDocs.docs) {
    const month = doc.id.slice(SPEND_DOC_PREFIX.length);
    if (/^\d{4}-\d{2}$/.test(month)) manualSpend[month] = manualSpendFrom(doc.data());
  }

  const rate = finite(settings.data()?.currencyRate);
  const currency: Currency = { account: meta.account, rate: rate !== undefined && rate > 0 ? rate : null };

  return { input, spend: meta.spend, manualSpend, currency, metaConnected: meta.metaConnected };
}

// --- Build and store -----------------------------------------------------------------------------

/**
 * Rebuilds the last `months` months (this Cairo month included) from one load and one `buildPeople`.
 * With `write`, each month doc is replaced whole (stale branch keys disappear) and keeps its
 * `advice` / `advicePaused`; `write: false` is the dry run and writes nothing.
 */
export async function rebuildClinic(
  clinicId: string,
  opts: { months: number; now: number; write: boolean },
): Promise<MonthAnalysis[]> {
  const months = monthsEndingAt(usageDay(new Date(opts.now)).slice(0, 7), opts.months);
  const loaded = await loadAnalysisInput(clinicId, `${months[0]}-01`);
  const people = buildPeople(loaded.input);
  const built = months.map((month) =>
    buildMonthAnalysis({
      people,
      month,
      spend: loaded.spend,
      manualSpend: loaded.manualSpend[month] ?? {},
      currency: loaded.currency,
      metaConnected: loaded.metaConnected,
      now: opts.now,
    }),
  );
  if (opts.write) await writeMonths(clinicId, built);
  return built;
}

async function writeMonths(clinicId: string, built: MonthAnalysis[]): Promise<void> {
  const db = adminDb();
  const refs = built.map((m) => db.collection(ANALYSIS_COLLECTION).doc(analysisDocId(clinicId, m.month)));
  // One transaction: advice written while the months were being built is carried over, not lost.
  await db.runTransaction(async (tx) => {
    const previous = await tx.getAll(...refs, { fieldMask: ["advice", "advicePaused"] });
    built.forEach((month, i) => {
      const prev = previous[i].data() ?? {};
      const doc: Record<string, unknown> = { clinicId, ...month };
      if (prev.advice !== undefined) doc.advice = prev.advice;
      if (prev.advicePaused !== undefined) doc.advicePaused = prev.advicePaused;
      tx.set(refs[i], doc);
    });
  });
}

/** The ads seen in the last 60 days, newest first, without writing anything. */
export async function loadAdSources(clinicId: string, today: string): Promise<AdSource[]> {
  const fromMs = cairoDayStartMs(dayMinus(today, AD_SOURCES_DAYS));
  const [leads, chats] = await Promise.all([
    adminClinicCollection(clinicId, "leads").where("createdAt", ">=", Timestamp.fromMillis(fromMs)).select("createdAt", "source", "meta").get(),
    adminClinicCollection(clinicId, "whatsapp_conversations").where("adAt", ">=", fromMs).select("ad", "adAt").get(),
  ]);
  const seen = adSightings(
    leads.docs.map((doc) => doc.data()),
    chats.docs.map((doc) => doc.data()),
  );
  return buildAdSources(seen, today, AD_SOURCES_DAYS);
}

/** Writes `clinics/{id}/settings/ad_sources` `{ ads, updatedAt }`; returns how many ads it holds. */
export async function refreshAdSources(clinicId: string, today: string): Promise<number> {
  const ads = await loadAdSources(clinicId, today);
  await adminClinicDoc(clinicId, "settings", "ad_sources").set({ ads, updatedAt: FieldValue.serverTimestamp() });
  return ads.length;
}
