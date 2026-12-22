import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { cleanRules, type BotRules } from "./types";

/**
 * Where a clinic's Bot rules live: `bot_rules/current` (what the brains read), `bot_rules/draft`
 * (the switch-over's merged draft) and `bot_rules_versions/v{n}` (a copy on every save, the last
 * VERSIONS_KEPT, for "go back to the last version").
 */

export const VERSIONS_KEPT = 20;

export const rulesRef = (clinicId: string) => adminClinicDoc(clinicId, "bot_rules", "current");
export const draftRef = (clinicId: string) => adminClinicDoc(clinicId, "bot_rules", "draft");
export const versionsCol = (clinicId: string) => adminClinicCollection(clinicId, "bot_rules_versions");

export async function loadRules(clinicId: string): Promise<BotRules | null> {
  const snap = await rulesRef(clinicId).get();
  return snap.exists ? cleanRules(snap.data()).rules : null;
}

/** The switch-over draft's rules (bot_rules/draft.rules), or null when there is no draft. */
export async function loadDraftRules(clinicId: string): Promise<BotRules | null> {
  const snap = await draftRef(clinicId).get();
  const raw = snap.data()?.rules;
  return snap.exists && raw ? cleanRules(raw).rules : null;
}

export interface RulesVersion {
  n: number;
  atMs: number;
  by: string;
}

export async function listVersions(clinicId: string): Promise<RulesVersion[]> {
  const snap = await versionsCol(clinicId).orderBy("n", "desc").limit(VERSIONS_KEPT).get();
  return snap.docs.map((d) => {
    const x = d.data();
    return { n: Number(x.n) || 0, atMs: Number(x.atMs) || 0, by: String(x.by || "") };
  });
}

/** Writes current and a new version, then prunes versions beyond VERSIONS_KEPT. */
export async function saveRules(clinicId: string, raw: unknown, by: string, nowMs = Date.now()): Promise<{ version: number; rules: BotRules }> {
  const { rules } = cleanRules(raw);
  const stamped: BotRules = { ...rules, updatedAtMs: nowMs, updatedBy: by };
  const last = await versionsCol(clinicId).orderBy("n", "desc").limit(1).get();
  const n = (last.empty ? 0 : Number(last.docs[0].data().n) || 0) + 1;
  await rulesRef(clinicId).set(stamped);
  await versionsCol(clinicId).doc(`v${n}`).set({ n, atMs: nowMs, by, rules: stamped });
  const old = await versionsCol(clinicId).orderBy("n", "desc").offset(VERSIONS_KEPT).get();
  await Promise.all(old.docs.map((d) => d.ref.delete()));
  return { version: n, rules: stamped };
}

/** Saves version `n`'s rules as a new version (so the restore itself can be undone). */
export async function restoreVersion(clinicId: string, n: number, by: string): Promise<{ version: number; rules: BotRules } | null> {
  const snap = await versionsCol(clinicId).doc(`v${n}`).get();
  if (!snap.exists) return null;
  return saveRules(clinicId, snap.data()?.rules, by);
}
