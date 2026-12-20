import { FieldPath, type WriteBatch } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { dayMinus } from "@/lib/usage";
import { groupByDay, insightsUrl, parseInsights, parseReach, reachUrl, stripToken } from "./metaInsights";
import type { ReachRow, SpendRow } from "./analysisTypes";

/** The nightly Meta spend pull: each enabled ad account's last 35 days into `meta_ad_spend/{clinicId}__{day}`. */

const WINDOW_DAYS = 35;
const MAX_PAGES = 20;
const BATCH_SIZE = 400;

export async function systemUserToken(): Promise<string> {
  const snap = await adminDb().doc("meta_integrations/config").get();
  const token = snap.exists ? String(snap.data()?.systemUserToken || "").trim() : "";
  if (!token) throw new Error("Meta integration is not configured (missing system user token)");
  return token;
}

async function fetchPage(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch (error) {
    throw new Error(stripToken(`Meta insights request failed: ${error instanceof Error ? error.message : "network error"}`));
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const err = json && typeof json === "object" ? (json as { error?: { message?: unknown } }).error : undefined;
  if (!res.ok || err) {
    const detail = typeof err?.message === "string" ? err.message : "";
    throw new Error(stripToken(`Meta insights error (HTTP ${res.status})${detail ? `: ${detail}` : ""}`));
  }
  return json;
}

async function fetchAccountRows(actId: string, since: string, until: string, token: string): Promise<SpendRow[]> {
  const rows: SpendRow[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const parsed = parseInsights(await fetchPage(insightsUrl(actId, since, until, token, after)));
    rows.push(...parsed.rows);
    if (!parsed.next) break;
    after = parsed.next;
  }
  return rows;
}

/** `null` when the clinic has no enabled ad account. A Graph error throws (token-free) and nothing is written. */
export async function pullAdSpend(clinicId: string, today: string): Promise<{ days: number; currency: string | null } | null> {
  const db = adminDb();
  const accounts = await db.collection("meta_ad_accounts").where("clinicId", "==", clinicId).get();
  const enabled = accounts.docs.filter((d) => d.data().enabled === true);
  if (enabled.length === 0) return null;

  const token = await systemUserToken();
  const since = dayMinus(today, WINDOW_DAYS - 1);
  const rows: SpendRow[] = [];
  let currency: string | null = null;
  for (const account of enabled) {
    rows.push(...(await fetchAccountRows(account.id, since, today, token)));
    currency = currency || String(account.data().currency || "").trim() || null;
  }

  const byDay = groupByDay(rows);
  const prefix = `${clinicId}__`;
  const existing = await db
    .collection("meta_ad_spend")
    .where(FieldPath.documentId(), ">=", `${prefix}${since}`)
    .where(FieldPath.documentId(), "<=", `${prefix}${today}`)
    .select()
    .get();

  const pulledAt = Date.now();
  const ops: ((b: WriteBatch) => void)[] = [];
  for (const [day, ads] of Object.entries(byDay)) {
    const ref = db.collection("meta_ad_spend").doc(`${prefix}${day}`);
    ops.push((b) => b.set(ref, { clinicId, day, currency: currency ?? "", ads, pulledAt }));
  }
  // Meta revised a day to nothing: its stored doc goes too.
  for (const doc of existing.docs) {
    if (!byDay[doc.id.slice(prefix.length)]) ops.push((b) => b.delete(doc.ref));
  }
  for (let i = 0; i < ops.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + BATCH_SIZE)) op(batch);
    await batch.commit();
  }
  return { days: Object.keys(byDay).length, currency };
}

/**
 * Each enabled ad account's 7-day reach and frequency per ad, into `ad_reach/{clinicId}__{today}`.
 * Returns the row count; `null` when the clinic has no enabled ad account. A Graph error throws (token-free).
 */
export async function pullAdReach(clinicId: string, today: string): Promise<number | null> {
  const db = adminDb();
  const accounts = await db.collection("meta_ad_accounts").where("clinicId", "==", clinicId).get();
  const enabled = accounts.docs.filter((d) => d.data().enabled === true);
  if (enabled.length === 0) return null;
  const token = await systemUserToken();
  const rows: ReachRow[] = [];
  for (const account of enabled) {
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const parsed = parseReach(await fetchPage(reachUrl(account.id, today, token, after)));
      rows.push(...parsed.rows);
      if (!parsed.next) break;
      after = parsed.next;
    }
  }
  await db.collection("ad_reach").doc(`${clinicId}__${today}`).set({ clinicId, day: today, rows, pulledAt: Date.now() });
  return rows.length;
}
