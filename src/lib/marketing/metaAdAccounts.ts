import { stripToken } from "./metaInsights";

/** Pure helpers for the superadmin "Ad accounts" screen: parse Graph's `me/adaccounts` page and recognise a missing-permission error. */

export interface AdAccountOption {
  id: string; // numeric, WITHOUT the `act_` prefix (the id metaSpendServer stores and reads by)
  name: string;
  currency: string;
  status: number | null;
}

/** The numeric account id, whatever shape Graph or the caller used (`act_123`, `123`, 123). */
export function bareActId(raw: unknown): string {
  return String(raw ?? "").trim().replace(/^act_/i, "");
}

/** One page of `me/adaccounts`: rows that have an id, and the next page's URL (or null). */
export function parseAdAccounts(json: unknown): { accounts: AdAccountOption[]; next: string | null } {
  const body = json && typeof json === "object" ? (json as { data?: unknown; paging?: { next?: unknown } }) : {};
  const accounts: AdAccountOption[] = [];
  if (Array.isArray(body.data)) {
    for (const row of body.data) {
      if (!row || typeof row !== "object") continue;
      const r = row as { account_id?: unknown; id?: unknown; name?: unknown; currency?: unknown; account_status?: unknown };
      const id = bareActId(r.account_id ?? r.id);
      if (!id) continue;
      accounts.push({
        id,
        name: String(r.name || "").trim() || id,
        currency: String(r.currency || "").trim(),
        status: typeof r.account_status === "number" ? r.account_status : null,
      });
    }
  }
  const next = typeof body.paging?.next === "string" && body.paging.next ? body.paging.next : null;
  return { accounts, next };
}

/** A Graph error that means "this token may not read ads" (codes 200 / 10 / 190, or the message says so). */
export function isGraphPermissionError(err: { code?: unknown; message?: unknown } | null | undefined): boolean {
  if (!err) return false;
  const code = Number(err.code);
  if (code === 200 || code === 10 || code === 190) return true;
  return /ads_read|permission/i.test(String(err.message || ""));
}

/** A message that is safe to show and log: never carries an access token. */
export function plainGraphMessage(err: { message?: unknown } | null | undefined, fallback: string): string {
  const text = stripToken(String(err?.message || "")).trim();
  return text || fallback;
}
