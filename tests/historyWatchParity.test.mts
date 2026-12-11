/**
 * The watcher's copy of the row builder must build EXACTLY the row part 1 builds.
 *
 *   npx tsx tests/historyWatchParity.test.mts
 *
 * functions/ is plain CommonJS with no build step, so it cannot import src/lib/history.ts; it
 * carries a port (functions/historyWatchCore.js). This feeds the same fixtures to both and fails on
 * any difference, so changing one without the other breaks CI instead of the History screen.
 */

import { createRequire } from "node:module";
import { buildHistoryRow, cairoDay, isSecretField, ledgerArea, ledgerMoney, neutralLabel, MAX_CHANGES, MAX_VALUE, type HistoryInput } from "../src/lib/history";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const js = require("../functions/historyWatchCore.js");

let count = 0;
function same(a: unknown, b: unknown, message: string) {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  if (x !== y) throw new Error(`${message}\n  ts: ${x}\n  js: ${y}`);
  count += 1;
}

const ts = (sec: number) => ({ toDate: () => new Date(sec * 1000) });
const by = { uid: "u1", name: "Faten", role: "Receptionist" };
const base = { clinicId: "C1", by, via: "test", source: "watcher" as const, now: new Date("2026-12-10T22:30:00Z") };

const fixtures: Array<[string, HistoryInput]> = [
  ["patch-only update", { ...base, kind: "change", action: "update", area: "appointment", collection: "appointments", docId: "a1", before: { status: "Scheduled", notes: "x", updatedAt: 1 }, after: { status: "Confirmed", updatedAt: 2 } }],
  ["whole docs update, a removed field", { ...base, kind: "change", action: "update", area: "patient", collection: "patients", docId: "p1", wholeDocs: true, before: { name: "Mona", phone: "+201000000001", gone: true }, after: { name: "Mona Adel", phone: "+201000000001" } }],
  ["create", { ...base, kind: "change", action: "create", area: "lead", collection: "leads", docId: "l1", before: null, after: { name: "Lead", status: "new", phoneKeys: ["1"], createdAt: ts(1765400000) } }],
  ["delete", { ...base, kind: "change", action: "delete", area: "price", collection: "services", docId: "s1", before: { name: "Scaling", price: 300, prices: { a: 1 } }, after: null }],
  ["secrets at every depth", { ...base, kind: "change", action: "update", area: "settings", collection: "settings", docId: "sms", wholeDocs: true, before: { apiKey: "a", nested: { password: "p", ok: 1 }, token: "t" }, after: { apiKey: "b", nested: { password: "q", ok: 2 }, token: "u", pin: "1" } }],
  ["big map lists its keys", { ...base, kind: "change", action: "update", area: "patient", collection: "patients", docId: "p1", wholeDocs: true, before: { teethData: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [String(11 + i), { status: "healthy", note: "nothing here" }])) }, after: { teethData: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [String(11 + i), { status: i === 5 ? "caries" : "healthy", note: "nothing here" }])) } }],
  ["big array lists its indexes", { ...base, kind: "change", action: "update", area: "treatment_plan", collection: "treatment_plans", docId: "t1", wholeDocs: true, before: { items: Array.from({ length: 30 }, (_, i) => ({ name: `item ${i}`, price: i })) }, after: { items: Array.from({ length: 31 }, (_, i) => ({ name: `item ${i}`, price: i === 3 ? 99 : i })) } }],
  ["long text is cut", { ...base, kind: "change", action: "update", area: "patient", collection: "patients", docId: "p1", wholeDocs: true, before: { medicalHistory: "" }, after: { medicalHistory: "long note ".repeat(120) } }],
  ["over MAX_CHANGES fields", { ...base, kind: "change", action: "create", area: "settings", collection: "settings", docId: "x", before: null, after: Object.fromEntries(Array.from({ length: MAX_CHANGES + 7 }, (_, i) => [`f${String(i).padStart(2, "0")}`, i])) }],
  ["timestamps, dates, NaN, nested arrays", { ...base, kind: "change", action: "update", area: "appointment", collection: "appointments", docId: "a2", wholeDocs: true, before: { at: ts(1765400000), d: new Date("2026-01-01T00:00:00Z"), n: 1, arr: [1, [2, 3]] }, after: { at: ts(1765400600), d: new Date("bad"), n: Number.NaN, arr: [1, [2, 4]] } }],
  ["sentinels", { ...base, kind: "change", action: "update", area: "stock", collection: "inventory", docId: "i1", before: { stock: 3, tags: [] }, after: { stock: { methodName: "FieldValue.increment", operand: -1 }, tags: { methodName: "FieldValue.arrayUnion", elements: ["a"] }, at: { methodName: "FieldValue.serverTimestamp" }, gone: { methodName: "FieldValue.delete" } } as Record<string, unknown> }],
  ["changes given by the route", { ...base, kind: "change", action: "update", area: "punch", changes: [{ field: "durationMinutes", from: null, to: 95 }, { field: "secretKey", from: 1, to: 2 }, { field: "same", from: 1, to: 1 }] }],
  ["clinic_secrets records no values", { ...base, kind: "change", action: "update", area: "ai_key", collection: "clinic_secrets", docId: "k", before: { a: 1 }, after: { a: 2 } }],
  ["control and direction marks, long label, money", { ...base, kind: "change", action: "create", area: "payment", label: `Pay‎‫ment\n${"x".repeat(200)}`, patientName: "⁦Mona⁩ Adel", amount: 123.456, after: { paid: 123.456 } }],
  ["zero amount, missing actor, blank area/action", { ...base, by: {}, kind: "change", action: "", area: "", amount: 0, after: { a: 1 } }],
  ["a login with a device", { ...base, kind: "login", action: "sign_in", area: "session", device: "Chrome on Windows" }],
  ["undefined on both sides is nothing", { ...base, kind: "change", action: "update", area: "lab", wholeDocs: true, before: { a: undefined, b: 1 }, after: { a: undefined, b: 1 } }],
];

for (const [name, input] of fixtures) {
  same(buildHistoryRow(input), js.buildHistoryRow(input), `buildHistoryRow: ${name}`);
}

for (const at of [new Date("2026-12-10T21:59:59Z"), new Date("2026-12-10T22:00:00Z"), new Date("2026-07-01T20:59:00Z"), new Date("2026-07-01T21:00:00Z")]) {
  same(cairoDay(at), js.cairoDay(at), `cairoDay ${at.toISOString()}`);
}

for (const name of ["password", "passcode", "apiKey", "api_key", "accessToken", "privateKey", "credentials", "pin", "otp", "pinned", "name", "keys", "tokenized"]) {
  same(isSecretField(name), js.isSecretField(name), `isSecretField ${name}`);
}

const ledgerDocs = [
  { type: "payment", paid: 200 },
  { type: "income", amount: 50 },
  { type: "procedure", procedureName: "Crown", cost: 3000, paid: 1000 },
  { type: "procedure", description: "Filling", amount: 400 },
  { type: "expense", category: "Rent", cost: 4000 },
  { type: "expense", description: "Gloves", paid: 0, amount: 0 },
  { type: "refund", paid: -100 },
  { type: "discount", amount: 50 },
  { type: "other" },
  {},
];
for (const d of ledgerDocs) {
  same(ledgerArea(d), js.ledgerArea(d), `ledgerArea ${JSON.stringify(d)}`);
  same(ledgerMoney(d), js.ledgerMoney(d), `ledgerMoney ${JSON.stringify(d)}`);
  same(neutralLabel("ledger", d), js.neutralLabel("ledger", d), `neutralLabel ledger ${JSON.stringify(d)}`);
}
const labelled: Array<[string, Record<string, unknown>]> = [
  ["prescriptions", { drugName: " Amoxicillin " }],
  ["prescriptions", { name: "Ibuprofen" }],
  ["treatment_plans", { title: "Upper crowns" }],
  ["treatment_plans", { name: "Plan B" }],
  ["services", { name: "Scaling" }],
  ["drugs", { name: "Augmentin" }],
  ["inventory", { name: "Gloves" }],
  ["leads", { name: "Sara Lead" }],
  ["attendance", { staffName: "Faten" }],
  ["appointments", { date: "2026-12-11", time: "01:30 PM" }],
  ["appointments", { date: "2026-12-11" }],
  ["appointments", {}],
];
for (const [collection, d] of labelled) {
  same(neutralLabel(collection, d), js.neutralLabel(collection, d), `neutralLabel ${collection} ${JSON.stringify(d)}`);
}

same(MAX_CHANGES, js.MAX_CHANGES, "MAX_CHANGES");
same(MAX_VALUE, js.MAX_VALUE, "MAX_VALUE");

console.log(`history watch parity: ${count} checks passed`);
