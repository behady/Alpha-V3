import { adminDb } from "@/lib/firebaseAdmin";
import { GRAPH, stripToken } from "@/lib/marketing/metaInsights";
import { systemUserToken } from "@/lib/marketing/metaSpendServer";
import { parseStructure, structureNext, structureUrl, toMinor, type MetaCampaign } from "./metaAds";

/**
 * The Marketing API, for media buying. It reads the account's campaigns and writes ONLY a daily
 * budget or an ACTIVE/PAUSED status. `MetaFetch` is injectable so tests never reach Meta.
 */

export type MetaFetch = (url: string, init?: RequestInit) => Promise<unknown>;

const MAX_PAGES = 10;

/** The real fetch: JSON, Graph errors thrown with the token stripped. */
export const graphFetch: MetaFetch = async (url, init) => {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch (error) {
    throw new Error(stripToken(`Meta request failed: ${error instanceof Error ? error.message : "network error"}`));
  }
  const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!res.ok || json?.error) throw new Error(stripToken(`Meta error (HTTP ${res.status})${json?.error?.message ? `: ${json.error.message}` : ""}`));
  return json;
};

async function safe<T>(token: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(stripToken(token ? msg.split(token).join("***") : msg));
  }
}

async function post(objectId: string, fields: Record<string, string>, token: string, f: MetaFetch): Promise<void> {
  if (!/^\d{1,40}$/.test(objectId)) throw new Error("Meta object id is not valid");
  const body = new URLSearchParams({ ...fields, access_token: token }).toString();
  await safe(token, () => f(`${GRAPH}/${objectId}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body }));
}

export async function setDailyBudgetWith(objectId: string, pounds: number, token: string, f: MetaFetch): Promise<void> {
  if (!Number.isFinite(pounds) || pounds < 1) throw new Error("daily budget must be at least 1");
  await post(objectId, { daily_budget: toMinor(pounds) }, token, f);
}

export async function setStatusWith(objectId: string, status: "ACTIVE" | "PAUSED", token: string, f: MetaFetch): Promise<void> {
  if (status !== "ACTIVE" && status !== "PAUSED") throw new Error("status must be ACTIVE or PAUSED");
  await post(objectId, { status }, token, f);
}

export async function setDailyBudget(objectId: string, pounds: number, f: MetaFetch = graphFetch): Promise<void> {
  await setDailyBudgetWith(objectId, pounds, await systemUserToken(), f);
}

export async function setStatus(objectId: string, status: "ACTIVE" | "PAUSED", f: MetaFetch = graphFetch): Promise<void> {
  await setStatusWith(objectId, status, await systemUserToken(), f);
}

/** Every campaign (with ad sets) of the clinic's connected ad accounts. Empty with no account. */
export async function fetchStructure(clinicId: string, f: MetaFetch = graphFetch): Promise<MetaCampaign[]> {
  const accounts = await adminDb().collection("meta_ad_accounts").where("clinicId", "==", clinicId).get();
  const enabled = accounts.docs.filter((d) => d.data().enabled === true);
  if (enabled.length === 0) return [];
  const token = await systemUserToken();
  const out: MetaCampaign[] = [];
  for (const account of enabled) {
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = await safe(token, () => f(structureUrl(account.id, token, after)));
      out.push(...parseStructure(json));
      const next = structureNext(json);
      if (!next) break;
      after = next;
    }
  }
  return out;
}
