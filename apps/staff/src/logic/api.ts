/**
 * What the app makes of the website's answer to a save. Every change goes through a website route
 * (spec §7); the phone never writes to the clinic's data itself. A refusal or a failure never loses
 * what was typed: the screen keeps it, shows `saveErrorText`, and offers "Try again".
 */
import type { Lang } from "./format";
import { t, type StringKey } from "./strings";

export type ApiFail = {
  ok: false;
  /** offline: the request never left. refused: the server said no, with a reason. failed: it broke. */
  kind: "offline" | "refused" | "failed";
  reason: string;
  status: number;
  data: Record<string, unknown>;
};
export type ApiResult<T> = { ok: true; data: T } | ApiFail;

export function offlineResult(): ApiFail {
  return { ok: false, kind: "offline", reason: "", status: 0, data: {} };
}

export function readApiAnswer<T>(status: number, body: unknown): ApiResult<T> {
  const data = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (!data) return { ok: false, kind: "failed", reason: "", status, data: {} };
  if (status >= 200 && status < 300 && data.ok !== false) return { ok: true, data: data as T };
  if (status >= 500) return { ok: false, kind: "failed", reason: "", status, data };
  // The branch gate names its refusal `code`; every other route says `reason`.
  const named = typeof data.reason === "string" && data.reason ? data.reason : typeof data.code === "string" ? data.code : "";
  return { ok: false, kind: "refused", reason: named || (status === 401 ? "signedOut" : ""), status, data };
}

const SENTENCE: Record<string, StringKey> = {
  wrongStage: "save.wrongStage",
  branch_forbidden: "save.branch",
  branch_required: "save.branchNeeded",
  no_permission: "save.noPermission",
  notYours: "save.notYours",
  locked: "save.locked",
  notFound: "save.notFound",
  signedOut: "save.signedOut",
};

/** The line under a button that did not save; "" for a save that worked. */
export function saveErrorText(result: ApiResult<unknown>, lang: Lang): string {
  if (result.ok) return "";
  if (result.kind === "offline") return t("save.offline", lang);
  const known = SENTENCE[result.reason];
  if (known) return t(known, lang);
  // A refusal the app has no sentence for: the website's own words, so the reason is never hidden.
  const said = result.kind === "refused" && typeof result.data.error === "string" ? result.data.error.trim().slice(0, 140) : "";
  return said ? `${t("save.notSaved", lang)} · ${said}` : t("save.failed", lang);
}
