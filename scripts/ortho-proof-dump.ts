/**
 * Ortho no-change proof: work out every money figure from a ledger export, so two copies of the
 * app (main, and the ortho branch) can be run over the SAME export and their outputs diffed.
 *
 *   npx tsx scripts/ortho-proof-dump.ts --in <export.json> --out <figures.json>
 *
 * The export is `{ clinics: [{ id, ledger: [...], staff: [...], patients: [...] }] }`, written by a
 * read-only Admin script kept OUTSIDE the repo (it holds patient data). Timestamps arrive as plain
 * `{ seconds, nanoseconds }`.
 *
 * IT ONLY READS FILES. No Firebase, no network, no writes except the output file.
 *
 * Figures, per clinic: receivables, summarizeLedger for the whole ledger and for every month,
 * dailySheet, commissionByStaff, rollupPatients; per patient: the WhatsApp balance
 * (computePatientBalance's arithmetic), patientMoneyTotals and patientAccount. Output keys are
 * sorted and "today" is fixed, so a plain diff of two runs is the proof.
 *
 * Fields that exist only on the branch AND are empty are dropped before writing, so the diff shows
 * figures, not new zero-valued keys: `orthoWork: 0` on ledger totals. Every other key is kept.
 */

import fs from "node:fs";
import path from "node:path";
import { receivables } from "../src/lib/reports/receivables";
import { summarizeLedger, splitByMonth } from "../src/lib/reports/ledgerStats";
import { monthKeyOf } from "../src/lib/reports/periods";
import { rowDate, rollupPatients } from "../src/lib/reportPatients";
import { dailySheet } from "../src/lib/dailySheet";
import { commissionByStaff } from "../src/lib/staffCommission";
import { patientMoneyTotals } from "../src/lib/patientMoneyTotals";
import { patientAccount, patientPortion } from "../src/lib/ledgerInsurer";

/** Both runs must agree on "today": receivables ages debts from it. */
const TODAY = "2026-12-09";

type Row = Record<string, unknown> & { id: string };
type Clinic = { id: string; ledger: Row[]; staff: Row[]; patients: Row[] };

function arg(flag: string): string {
  const i = process.argv.indexOf(flag);
  const v = i === -1 ? "" : process.argv[i + 1] || "";
  if (!v || v.startsWith("--")) throw new Error(`Missing ${flag} <path>`);
  return v;
}

/** Maps and Sets as plain values; object keys sorted; -0 as 0. Arrays keep their order. */
function normalize(v: unknown): unknown {
  if (v instanceof Map) {
    const o: Record<string, unknown> = {};
    for (const [k, val] of v) o[String(k)] = val;
    return normalize(o);
  }
  if (v instanceof Set) return Array.from(v).map(normalize);
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) o[k] = normalize((v as Record<string, unknown>)[k]);
    return o;
  }
  if (typeof v === "number" && Object.is(v, -0)) return 0;
  return v;
}

/** `orthoWork` is a branch-only total; at zero it is a new key, not a changed figure. */
function dropZeroOrthoWork<T extends Record<string, unknown>>(t: T): T {
  if (t.orthoWork !== 0) return t;
  const rest: Record<string, unknown> = { ...t };
  delete rest.orthoWork;
  return rest as T;
}

type BalanceFn = (rows: readonly Record<string, unknown>[]) => number;

/**
 * computePatientBalance's arithmetic. The branch moved it into `patientLedgerBalance.ts` (pure);
 * main still has it inline in `patientNotifications.ts` behind a Firestore query, so on main the
 * same lines are run here, unchanged.
 */
async function loadBalanceFn(): Promise<{ fn: BalanceFn; source: string }> {
  const pure = path.join(__dirname, "..", "src", "lib", "patientLedgerBalance.ts");
  if (fs.existsSync(pure)) {
    const mod = (await import("../src/lib/patientLedgerBalance")) as { patientBalanceFromRows: BalanceFn };
    return { fn: mod.patientBalanceFromRows, source: "patientLedgerBalance" };
  }
  const isDeletedLedger = (d: Record<string, unknown>) => d.status === "deleted" || d.status === "cancelled";
  const fn: BalanceFn = (rows) => {
    let billed = 0;
    let paid = 0;
    rows.forEach((d) => {
      if (isDeletedLedger(d)) return;
      if (d.type === "procedure") billed += patientPortion({ ...d, cost: Number(d.cost) || 0, amount: 0 });
      if (d.type === "payment") paid += Number(d.paid) || 0;
    });
    return billed - paid;
  };
  return { fn, source: "main-inline" };
}

const isOrthoLive = (r: Row) =>
  (r.orthoCaseId !== undefined && r.orthoCaseId !== null) || r.category === "Ortho Payment" || r.type === "orthoWork";

function clinicFigures(c: Clinic, balanceOf: BalanceFn) {
  const ledger = [...c.ledger].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const patients = c.patients.map((p) => ({ ...p, id: p.id, name: String(p.name ?? ""), phone: String(p.phone ?? "") }));
  const staff = c.staff.map((s) => ({ id: s.id, uid: typeof s.uid === "string" ? s.uid : undefined, name: typeof s.name === "string" ? s.name : undefined }));

  const months = Array.from(new Set(ledger.map((r) => rowDate(r)).filter(Boolean).map(monthKeyOf))).sort();
  const split = splitByMonth(ledger, months);
  const byMonth: Record<string, unknown> = {};
  for (const m of months) byMonth[m] = dropZeroOrthoWork(summarizeLedger(split.get(m) || []));

  const byPatient = new Map<string, Row[]>();
  for (const r of ledger) {
    const pid = String(r.patientId || "").trim();
    if (!pid) continue;
    const list = byPatient.get(pid) || [];
    list.push(r);
    byPatient.set(pid, list);
  }
  const perPatient: Record<string, unknown> = {};
  for (const pid of Array.from(byPatient.keys()).sort()) {
    const rows = byPatient.get(pid)!;
    const account = patientAccount(rows as never);
    perPatient[pid] = {
      balance: balanceOf(rows),
      moneyTotals: patientMoneyTotals(rows as never),
      account,
    };
  }

  const procedures = ledger.filter((r) => String(r.type || "") === "procedure");
  const payments = ledger.filter((r) => ["payment", "income"].includes(String(r.type || "")));
  const patientMap = new Map(patients.map((p) => [p.id, p]));

  return {
    counts: { ledger: ledger.length, staff: c.staff.length, patients: c.patients.length, orthoRows: ledger.filter(isOrthoLive).length },
    totals: dropZeroOrthoWork(summarizeLedger(ledger)),
    byMonth,
    receivables: receivables(ledger, patients, TODAY),
    dailySheet: dailySheet(ledger as never),
    commissionByStaff: commissionByStaff(ledger as never, staff),
    rollupPatients: rollupPatients(procedures, payments, patientMap),
    perPatient,
  };
}

async function main() {
  const input = arg("--in");
  const output = arg("--out");
  const data = JSON.parse(fs.readFileSync(input, "utf8")) as { clinics: Clinic[] };
  const { fn, source } = await loadBalanceFn();
  const clinics = [...data.clinics].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: Record<string, unknown> = {};
  let rows = 0;
  let orthoRows = 0;
  for (const c of clinics) {
    const figures = clinicFigures(c, fn);
    rows += figures.counts.ledger;
    orthoRows += figures.counts.orthoRows;
    out[c.id] = figures;
  }
  fs.writeFileSync(output, JSON.stringify(normalize({ today: TODAY, clinics: out }), null, 1) + "\n");
  console.log(JSON.stringify({ clinics: clinics.length, rows, orthoRows, balanceFrom: source }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
