/**
 * A new plan (planVersion 2) the dentist marked Finished. Its legacy `status` stays "accepted", so
 * conversion figures still count it — but it is done, so the "come back" lists (the marketing
 * "unfinished treatment" audience, Reports → "Still in the plans" and the call list) leave it out.
 *
 * Old plans (no planVersion) are never "finished" here: they are read exactly as before.
 * No imports on purpose — server routes and the reports both use it.
 */
export function isFinishedV2Plan(doc: unknown): boolean {
  if (!doc || typeof doc !== "object") return false;
  const d = doc as { planVersion?: unknown; planStatus?: unknown };
  return d.planVersion === 2 && d.planStatus === "finished";
}
