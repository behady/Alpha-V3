import { actPath, GRAPH } from "@/lib/marketing/metaInsights";

/**
 * The daily-cap safety (media buying spec, section 6): no AI, just arithmetic. Every 30 minutes,
 * today's spend of the managed campaigns; at or over the daily cap they are paused (`cap_stop`),
 * and the next morning's run turns them back on. Pure.
 */

export function todaySpendUrl(actId: string, token: string): string {
  const p = new URLSearchParams({ level: "campaign", date_preset: "today", fields: "campaign_id,spend", limit: "500", access_token: token });
  return `${GRAPH}/${actPath(actId)}/insights?${p.toString()}`;
}

export type TodaySpend = { campaignId: string; spend: number };

export function parseTodaySpend(json: unknown): TodaySpend[] {
  const data = json && typeof json === "object" && Array.isArray((json as { data?: unknown }).data) ? (json as { data: unknown[] }).data : [];
  const out: TodaySpend[] = [];
  for (const r of data) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const id = typeof o.campaign_id === "string" ? o.campaign_id : "";
    if (!id) continue;
    const n = Number(o.spend);
    out.push({ campaignId: id, spend: Number.isFinite(n) ? n : 0 });
  }
  return out;
}

export function managedSpend(rows: TodaySpend[], managedIds: string[]): number {
  const managed = new Set(managedIds);
  return rows.filter((r) => managed.has(r.campaignId)).reduce((s, r) => s + r.spend, 0);
}

type ActionLike = { id: string; objectId: string; kind: string; at: number; undoneBy?: string };

/**
 * Campaigns the cap stopped on an earlier day that nothing has touched since: these come back on
 * this morning. `actions` newest first; `dayOf` gives the clinic's day of a time.
 */
export function capStopsToResume<T extends ActionLike>(actions: T[], today: string, dayOf: (at: number) => string): T[] {
  const latest = new Map<string, T>();
  for (const a of actions) if (!latest.has(a.objectId)) latest.set(a.objectId, a);
  return [...latest.values()].filter((a) => a.kind === "cap_stop" && !a.undoneBy && dayOf(a.at) < today);
}
