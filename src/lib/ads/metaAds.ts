import { GRAPH, actPath } from "@/lib/marketing/metaInsights";

/**
 * The managed side of an ad account: its campaigns and their ad sets, with budgets and status.
 * Pure: URLs and parsing. Budgets are stored by Meta in the account's minor unit (EGP piasters);
 * everything past this file uses major units (pounds).
 */

export type MetaAdSet = {
  id: string;
  name: string;
  status: string;
  effectiveStatus: string;
  /** Pounds a day; null when the budget sits on the campaign (CBO) or is a lifetime budget. */
  dailyBudget: number | null;
  /** When Meta last saw a change (ms), whoever made it. */
  updatedTime: number | null;
  campaignId: string;
};

export type MetaCampaign = {
  id: string;
  name: string;
  status: string;
  effectiveStatus: string;
  /** Set only for a campaign budget (CBO). */
  dailyBudget: number | null;
  objective: string;
  updatedTime: number | null;
  adsets: MetaAdSet[];
};

const ADSET_FIELDS = "id,name,status,effective_status,daily_budget,updated_time,campaign_id";
const CAMPAIGN_FIELDS = `id,name,status,effective_status,daily_budget,objective,updated_time,adsets{${ADSET_FIELDS}}`;

export function structureUrl(actId: string, token: string, after?: string): string {
  let url = `${GRAPH}/${actPath(actId)}/campaigns?fields=${CAMPAIGN_FIELDS}&limit=100&access_token=${encodeURIComponent(token)}`;
  if (after) url += `&after=${encodeURIComponent(after)}`;
  return url;
}

export function toMajor(minor: unknown): number | null {
  if (minor === undefined || minor === null || minor === "") return null;
  const n = Number(minor);
  return Number.isFinite(n) && n > 0 ? n / 100 : null;
}

export function toMinor(major: number): string {
  return String(Math.round(major * 100));
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const time = (v: unknown): number | null => {
  const t = Date.parse(str(v).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(t) ? t : null;
};

function adset(raw: Record<string, unknown>, campaignId: string): MetaAdSet | null {
  const id = str(raw.id);
  if (!id) return null;
  return {
    id,
    name: str(raw.name) || id,
    status: str(raw.status),
    effectiveStatus: str(raw.effective_status),
    dailyBudget: toMajor(raw.daily_budget),
    updatedTime: time(raw.updated_time),
    campaignId: str(raw.campaign_id) || campaignId,
  };
}

export function parseStructure(json: unknown): MetaCampaign[] {
  const root = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const out: MetaCampaign[] = [];
  for (const raw of Array.isArray(root.data) ? root.data : []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const id = str(r.id);
    if (!id) continue;
    const sets = r.adsets && typeof r.adsets === "object" ? (r.adsets as Record<string, unknown>).data : null;
    out.push({
      id,
      name: str(r.name) || id,
      status: str(r.status),
      effectiveStatus: str(r.effective_status),
      dailyBudget: toMajor(r.daily_budget),
      objective: str(r.objective),
      updatedTime: time(r.updated_time),
      adsets: (Array.isArray(sets) ? sets : [])
        .map((a) => (a && typeof a === "object" ? adset(a as Record<string, unknown>, id) : null))
        .filter((a): a is MetaAdSet => a !== null),
    });
  }
  return out;
}

/** The next-page cursor of a structure page, or null. */
export function structureNext(json: unknown): string | null {
  const root = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const paging = root.paging && typeof root.paging === "object" ? (root.paging as Record<string, unknown>) : null;
  const cursors = paging?.cursors && typeof paging.cursors === "object" ? (paging.cursors as Record<string, unknown>) : null;
  return paging && str(paging.next) ? str(cursors?.after) || null : null;
}
