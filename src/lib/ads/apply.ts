import { guardMoves, type GuardContext, type Move } from "./guard";
import type { MetaCampaign } from "./metaAds";
import { setDailyBudgetWith, setStatusWith, type MetaFetch } from "./metaAdsServer";
import type { AdsSettings, TunedValues } from "./settings";

/**
 * Turning an approved move, an Undo or Stop all into Meta writes. Always planned from Meta's
 * CURRENT state: a move approved after someone changed the object on Meta is refused, not forced.
 */

/** A budget or status on Meta, or (objectType "setting") a tuned value in the clinic's settings. */
export type MetaValue = { budget?: number; status?: string; value?: number };
export type MetaOp = { objectId: string; objectType: "campaign" | "adset" | "setting"; objectName: string; set: MetaValue; before: MetaValue };
export type Plan = { ok: true; op: MetaOp } | { ok: false; why: string };

function current(structure: MetaCampaign[], id: string): { type: "campaign" | "adset"; name: string; budget: number | null; status: string } | null {
  for (const c of structure) {
    if (c.id === id) return { type: "campaign", name: c.name, budget: c.dailyBudget, status: c.status };
    const a = c.adsets.find((x) => x.id === id);
    if (a) return { type: "adset", name: a.name, budget: a.dailyBudget, status: a.status };
  }
  return null;
}

/** An approved suggestion → one write, after the guard runs again on today's Meta state. */
export function planApply(move: Move, ctx: GuardContext): Plan {
  if (move.kind === "propose_idea") return { ok: false, why: "nothing_to_apply" };
  const { kept, dropped } = guardMoves([{ ...move, from: undefined }], ctx);
  if (dropped.length || !kept[0]) return { ok: false, why: dropped[0]?.why ?? "dropped" };
  const fresh = kept[0];
  if (move.kind === "tune_value") {
    if (move.from !== undefined && fresh.from !== move.from) return { ok: false, why: "changed_since" };
    return { ok: true, op: { objectId: fresh.objectId!, objectType: "setting", objectName: fresh.objectName!, set: { value: fresh.to! }, before: { value: fresh.from! } } };
  }
  const base = { objectId: fresh.objectId!, objectType: fresh.objectType as "campaign" | "adset", objectName: fresh.objectName ?? fresh.objectId! };
  if (move.kind === "raise" || move.kind === "lower") {
    if (move.from !== undefined && fresh.from !== move.from) return { ok: false, why: "changed_since" };
    return { ok: true, op: { ...base, set: { budget: fresh.to! }, before: { budget: fresh.from! } } };
  }
  const now = current(ctx.structure, base.objectId)!;
  return { ok: true, op: { ...base, set: { status: move.kind === "pause" ? "PAUSED" : "ACTIVE" }, before: { status: now.status } } };
}

/** Undo one action: only while Meta still shows what we set. */
export function planUndo(
  action: { objectId: string; objectType: "campaign" | "adset"; objectName: string; before: MetaValue; after: MetaValue; undoneBy?: string },
  structure: MetaCampaign[],
): Plan {
  if (action.undoneBy) return { ok: false, why: "already_undone" };
  const now = current(structure, action.objectId);
  if (!now) return { ok: false, why: "unknown_object" };
  const base = { objectId: action.objectId, objectType: action.objectType, objectName: action.objectName };
  if (action.after.budget !== undefined && action.before.budget !== undefined) {
    if (now.budget !== action.after.budget) return { ok: false, why: "changed_since" };
    return { ok: true, op: { ...base, set: { budget: action.before.budget }, before: { budget: now.budget } } };
  }
  if (action.after.status && action.before.status) {
    if (now.status !== action.after.status) return { ok: false, why: "changed_since" };
    return { ok: true, op: { ...base, set: { status: action.before.status }, before: { status: now.status } } };
  }
  return { ok: false, why: "nothing_to_undo" };
}

/** Undo a tuned value: only while the settings still show what was set. */
export function planUndoSetting(
  action: { objectId: string; objectName: string; before: MetaValue; after: MetaValue; undoneBy?: string },
  settings: AdsSettings,
): Plan {
  if (action.undoneBy) return { ok: false, why: "already_undone" };
  const key = action.objectName as keyof TunedValues;
  if (!(key in settings.tuned) || action.before.value === undefined) return { ok: false, why: "nothing_to_undo" };
  if (settings.tuned[key] !== action.after.value) return { ok: false, why: "changed_since" };
  return { ok: true, op: { objectId: action.objectId, objectType: "setting", objectName: action.objectName, set: { value: action.before.value }, before: { value: settings.tuned[key] } } };
}

/** Stop all: pause every managed campaign that is running. Nothing else is touched. */
export function planStopAll(structure: MetaCampaign[], settings: AdsSettings): MetaOp[] {
  const managed = new Set(settings.managedCampaignIds);
  return structure
    .filter((c) => managed.has(c.id) && c.status === "ACTIVE")
    .map((c) => ({ objectId: c.id, objectType: "campaign" as const, objectName: c.name, set: { status: "PAUSED" }, before: { status: c.status } }));
}

export type OpResult = { op: MetaOp; ok: boolean; error?: string };

/** Each write on its own: one refusal never stops the rest (Stop all must pause what it can). */
export async function runOps(ops: MetaOp[], token: string, f: MetaFetch): Promise<OpResult[]> {
  const out: OpResult[] = [];
  for (const op of ops) {
    try {
      if (op.objectType === "setting") throw new Error("a setting is not written on Meta");
      if (op.set.budget !== undefined) await setDailyBudgetWith(op.objectId, op.set.budget, token, f);
      else if (op.set.status === "ACTIVE" || op.set.status === "PAUSED") await setStatusWith(op.objectId, op.set.status, token, f);
      else throw new Error("nothing to write");
      out.push({ op, ok: true });
    } catch (error) {
      out.push({ op, ok: false, error: error instanceof Error ? error.message : "failed" });
    }
  }
  return out;
}

/** The structure as it is after one write: a copy, so the next approved move is checked against it. */
export function afterOp(structure: MetaCampaign[], op: MetaOp): MetaCampaign[] {
  const set = <T extends { id: string; dailyBudget: number | null; status: string; effectiveStatus: string }>(x: T): T =>
    x.id !== op.objectId
      ? x
      : {
          ...x,
          ...(op.set.budget !== undefined ? { dailyBudget: op.set.budget } : {}),
          ...(op.set.status ? { status: op.set.status, effectiveStatus: op.set.status } : {}),
        };
  return structure.map((c) => ({ ...set(c), adsets: c.adsets.map(set) }));
}
