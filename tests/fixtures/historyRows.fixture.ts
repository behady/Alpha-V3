/**
 * Shared by the emulator route suites: the clinic-history rows one action added.
 *
 *   const seen = await historyIds(db, CLINIC);
 *   ...the action...
 *   const rows = await newHistoryRows(db, CLINIC, seen);
 *   check("one history row", rows.length === 1 && rowProblems(rows[0], { area: "stock", action: "update", byUid: ADMIN }).length === 0, rows);
 */
import type { Firestore } from "firebase-admin/firestore";

type Row = Record<string, unknown>;

const rowsOf = (db: Firestore, clinicId: string) => db.collection("clinic_history").doc(clinicId).collection("rows");

export async function historyIds(db: Firestore, clinicId: string): Promise<Set<string>> {
  return new Set((await rowsOf(db, clinicId).get()).docs.map((d) => d.id));
}

export async function newHistoryRows(db: Firestore, clinicId: string, seen: Set<string>): Promise<Row[]> {
  return (await rowsOf(db, clinicId).get()).docs.filter((d) => !seen.has(d.id)).map((d) => ({ id: d.id, ...d.data() }));
}

/** What is wrong with a row, empty when it is right. */
export function rowProblems(
  row: Row | undefined,
  want: { area: string; action: string; byUid: string; label?: string | null; patientId?: string | null },
): string[] {
  if (!row) return ["no row"];
  const out: string[] = [];
  if (row.area !== want.area) out.push(`area ${String(row.area)}`);
  if (row.action !== want.action) out.push(`action ${String(row.action)}`);
  if (row.byUid !== want.byUid) out.push(`byUid ${String(row.byUid)}`);
  if (want.label !== undefined && row.label !== want.label) out.push(`label ${String(row.label)}`);
  if (want.patientId !== undefined && row.patientId !== want.patientId) out.push(`patientId ${String(row.patientId)}`);
  if (row.kind !== "change") out.push(`kind ${String(row.kind)}`);
  if (!row.at) out.push("no time");
  // Nothing written as the text "undefined" / "null", and every stored key has a value.
  const text = JSON.stringify(row);
  if (/"undefined"|"null"/.test(text)) out.push("a word 'undefined' or 'null' stored");
  for (const [k, v] of Object.entries(row)) if (v === undefined) out.push(`${k} undefined`);
  return out;
}
