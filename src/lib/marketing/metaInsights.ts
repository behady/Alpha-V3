import type { SpendRow } from "./analysisTypes";

/** Meta Graph insights for one ad account: the URL, and the parse into SpendRow. Pure: no network, no Firestore. */

export const GRAPH = "https://graph.facebook.com/v23.0";

const FIELDS = "campaign_id,campaign_name,adset_name,ad_id,ad_name,spend,impressions,clicks,actions";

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
      const spend = Number(r.spend);
      rows.push({
        day,
        adId,
        adName: str(r.ad_name),
        campaignId: str(r.campaign_id),
        campaignName: str(r.campaign_name),
        spend: Number.isFinite(spend) ? spend : 0,
      });
    }
  }
  const paging = root.paging && typeof root.paging === "object" ? (root.paging as Record<string, unknown>) : null;
  const cursors = paging?.cursors && typeof paging.cursors === "object" ? (paging.cursors as Record<string, unknown>) : null;
  // Meta sends `next` only when another page exists; the cursor alone is not proof.
  const next = paging && str(paging.next) ? str(cursors?.after) || null : null;
  return { rows, next };
}

/** Rows by day, keys in ascending day order. */
export function groupByDay(rows: SpendRow[]): Record<string, SpendRow[]> {
  const out: Record<string, SpendRow[]> = {};
  for (const row of [...rows].sort((a, b) => a.day.localeCompare(b.day))) (out[row.day] ||= []).push(row);
  return out;
}
