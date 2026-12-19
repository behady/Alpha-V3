import type { ReachRow, SpendRow } from "./analysisTypes";

/** Meta Graph insights for one ad account: the URL, and the parse into SpendRow. Pure: no network, no Firestore. */

export const GRAPH = "https://graph.facebook.com/v23.0";

const FIELDS = "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,actions";

/** `act_` exactly once, whether the stored id has the prefix or not. */
export function actPath(actId: string): string {
  return `act_${String(actId).trim().replace(/^act_/i, "")}`;
}

export function insightsUrl(actId: string, since: string, until: string, token: string, after?: string): string {
  const range = encodeURIComponent(JSON.stringify({ since, until }));
  let url =
    `${GRAPH}/${actPath(actId)}/insights?level=ad&time_increment=1&time_range=${range}` +
    `&fields=${FIELDS}&limit=500&access_token=${encodeURIComponent(token)}`;
  if (after) url += `&after=${encodeURIComponent(after)}`;
  return url;
}

/** Never let a token reach an error message or a log line. */
export function stripToken(text: string): string {
  return text.replace(/access_token=[^&\s"']*/gi, "access_token=***");
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
}

/** Meta's count of chats an ad started (Messenger, WhatsApp, Instagram), 7-day click window. */
export const CHATS_ACTION = "onsite_conversion.messaging_conversation_started_7d";

/** A Graph number (Meta sends strings); anything unreadable is 0, never NaN. */
function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** The value of one action type in Meta's `actions` list; 0 when absent. */
function actionCount(actions: unknown, type: string): number {
  if (!Array.isArray(actions)) return 0;
  const hit = actions.find((a) => a && typeof a === "object" && (a as Record<string, unknown>).action_type === type);
  return hit ? num((hit as Record<string, unknown>).value) : 0;
}

/** One page of insights: its rows (spend parsed from Meta's string; rows with no ad_id dropped) and the next-page cursor. */
export function parseInsights(json: unknown): { rows: SpendRow[]; next: string | null } {
  const root = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const rows: SpendRow[] = [];
  if (Array.isArray(root.data)) {
    for (const raw of root.data) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      const adId = str(r.ad_id);
      const day = str(r.date_start);
      if (!adId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const row: SpendRow = {
        day,
        adId,
        adName: str(r.ad_name),
        campaignId: str(r.campaign_id),
        campaignName: str(r.campaign_name),
        spend: num(r.spend),
        impressions: num(r.impressions),
        clicks: num(r.clicks),
        chats: actionCount(r.actions, CHATS_ACTION),
      };
      const adsetId = str(r.adset_id);
      if (adsetId) row.adsetId = adsetId;
      const adsetName = str(r.adset_name);
      if (adsetName) row.adsetName = adsetName;
      rows.push(row);
    }
  }
  return { rows, next: nextCursor(root) };
}

/** Meta sends `next` only when another page exists; the cursor alone is not proof. */
function nextCursor(root: Record<string, unknown>): string | null {
  const paging = root.paging && typeof root.paging === "object" ? (root.paging as Record<string, unknown>) : null;
  const cursors = paging?.cursors && typeof paging.cursors === "object" ? (paging.cursors as Record<string, unknown>) : null;
  return paging && str(paging.next) ? str(cursors?.after) || null : null;
}

/** YYYY-MM-DD minus n days (calendar arithmetic in UTC, so no time zone shifts the day). */
function dayBefore(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** One total per ad over the 7 days ending `until` (reach and frequency cannot be summed from daily rows). */
export function reachUrl(actId: string, until: string, token: string, after?: string): string {
  const range = encodeURIComponent(JSON.stringify({ since: dayBefore(until, 6), until }));
  let url =
    `${GRAPH}/${actPath(actId)}/insights?level=ad&time_range=${range}` +
    `&fields=ad_id,reach,frequency,impressions,clicks&limit=500&access_token=${encodeURIComponent(token)}`;
  if (after) url += `&after=${encodeURIComponent(after)}`;
  return url;
}

/** One page of the reach pull, like `parseInsights`. */
export function parseReach(json: unknown): { rows: ReachRow[]; next: string | null } {
  const root = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const rows: ReachRow[] = [];
  if (Array.isArray(root.data)) {
    for (const raw of root.data) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      const adId = str(r.ad_id);
      if (!adId) continue;
      rows.push({ adId, reach: num(r.reach), frequency: num(r.frequency), impressions: num(r.impressions), clicks: num(r.clicks) });
    }
  }
  return { rows, next: nextCursor(root) };
}

/** Rows by day, keys in ascending day order. */
export function groupByDay(rows: SpendRow[]): Record<string, SpendRow[]> {
  const out: Record<string, SpendRow[]> = {};
  for (const row of [...rows].sort((a, b) => a.day.localeCompare(b.day))) (out[row.day] ||= []).push(row);
  return out;
}
