/**
 * One history row, built from what a route knows. Pure: no database, no network.
 *
 *   npx tsx tests/historyRow.test.mts
 *
 * The rules that matter: only fields that changed, never `undefined` anywhere (Firestore rejects
 * the whole write), never a secret, the day on the Cairo clock (not UTC), and a size that stays
 * small however big the record is.
 */

import {
  appOpenRowId,
  buildHistoryRow,
  cairoDay,
  cairoDayStart,
  cairoNextDayStart,
  deviceLabel,
  openRowId,
  validateHistoryEvent,
} from "../src/lib/history";

let count = 0;
function ok(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
  count += 1;
}
function eq<T>(actual: T, expected: T, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message}\n  got:  ${JSON.stringify(actual)}\n  want: ${JSON.stringify(expected)}`);
  }
  count += 1;
}

/** Walks a value and fails on any `undefined`, the one thing Firestore will not store. */
function noUndefined(value: unknown, path = "row"): void {
  if (value === undefined) throw new Error(`${path} is undefined`);
  if (Array.isArray(value)) value.forEach((v, i) => noUndefined(v, `${path}[${i}]`));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) noUndefined(v, `${path}.${k}`);
}

const by = { uid: "u1", name: "Faten", role: "Receptionist" };
const base = { clinicId: "C1", by, via: "test", source: "server" as const };
const NOON = new Date("2026-12-10T10:00:00Z");

// --- The diff ----------------------------------------------------------------------------------
{
  const row = buildHistoryRow({
    ...base,
    kind: "change",
    action: "update",
    area: "insurance_approval",
    collection: "insurance_claims",
    docId: "metlife_c1",
    label: "Approval C0099000111/1",
    before: { status: "treated", approvalNumber: "C0099000111/1", updatedAt: "x", notes: "same" },
    after: { status: "approved", approvalNumber: "C0099000111/1", updatedAt: "y", notes: "same" },
    now: NOON,
  });
  eq(row.changes, [{ field: "status", from: "treated", to: "approved" }], "only the changed field, updatedAt ignored");
  eq(row.byName, "Faten", "the person is on the row");
  eq(row.day, "2026-12-10", "Cairo day");
  eq(row.kind, "change", "kind kept");
  eq(row.changesCut, false, "not cut");
  noUndefined(row);
}

// Fields missing on one side read as null, never undefined.
{
  const row = buildHistoryRow({
    ...base, kind: "change", action: "update", area: "patient",
    before: { name: "Mona" }, after: { name: "Mona", phone: "0100" }, now: NOON,
  });
  eq(row.changes, [{ field: "phone", from: null, to: "0100" }], "a new field reads from null");
  noUndefined(row);
}

// An update whose `after` is only the patch: untouched fields are not reported as removed.
{
  const row = buildHistoryRow({ ...base, kind: "change", action: "update", area: "treatment", before: { status: "Planned", procedure: "Filling", cost: 300 }, after: { status: "Completed" }, now: NOON });
  eq(row.changes, [{ field: "status", from: "Planned", to: "Completed" }], "patch-only after");
  const whole = buildHistoryRow({ ...base, kind: "change", action: "update", area: "insurance_approval", before: { status: "treated", sheetMonth: "2026-11" }, after: { status: "treated" }, wholeDocs: true, now: NOON });
  eq(whole.changes, [{ field: "sheetMonth", from: "2026-11", to: null }], "whole documents: a removed field is reported");
}

// A create lists what was set; a delete lists what was there.
{
  const created = buildHistoryRow({ ...base, kind: "change", action: "create", area: "payment", before: null, after: { amount: 500, method: "cash", note: undefined }, now: NOON });
  eq(created.changes, [{ field: "amount", from: null, to: 500 }, { field: "method", from: null, to: "cash" }], "create: every field, undefined skipped");
  noUndefined(created);
  const deleted = buildHistoryRow({ ...base, kind: "change", action: "delete", area: "payment", before: { amount: 500 }, after: null, now: NOON });
  eq(deleted.changes, [{ field: "amount", from: 500, to: null }], "delete: every field to null");
}

// Long text is cut at 500 characters and says so.
{
  const long = "a".repeat(900);
  const row = buildHistoryRow({ ...base, kind: "change", action: "update", area: "patient", before: { notes: "" }, after: { notes: long }, now: NOON });
  const c = row.changes[0];
  eq(String(c.to).length, 500, "cut to 500");
  eq(c.cut, true, "cut flag set");
}

// At most 40 changes, and the row says some were left out.
{
  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  for (let i = 0; i < 60; i++) { before[`f${i}`] = i; after[`f${i}`] = i + 1; }
  const row = buildHistoryRow({ ...base, kind: "change", action: "update", area: "settings", before, after, now: NOON });
  eq(row.changes.length, 40, "capped at 40");
  eq(row.changesCut, true, "the cap is flagged");
}

// A small object is shown whole; a big map or array lists only the keys that changed.
{
  const small = buildHistoryRow({ ...base, kind: "change", action: "update", area: "insurance_approval", before: { dentists: { 0: "d1" } }, after: { dentists: { 0: "d2" } }, now: NOON });
  eq(small.changes, [{ field: "dentists", from: '{"0":"d1"}', to: '{"0":"d2"}' }], "small map as compact JSON");

  const teeth = (n: number, changed: number[]) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(11 + i), { status: changed.includes(11 + i) ? "filled" : "healthy", note: "x".repeat(20) }]));
  const big = buildHistoryRow({ ...base, kind: "change", action: "update", area: "patient", before: { teeth: teeth(32, []) }, after: { teeth: teeth(32, [16, 21]) }, now: NOON });
  eq(big.changes, [{ field: "teeth", from: null, to: null, keys: ["16", "21"] }], "big map: changed keys only");

  const lines = (amounts: number[]) => amounts.map((a) => ({ code: "D2391", description: "Composite filling posterior one surface", amount: a }));
  const arr = buildHistoryRow({ ...base, kind: "change", action: "update", area: "insurance_approval", before: { lines: lines([1, 2, 3, 4, 5, 6, 7]) }, after: { lines: lines([1, 2, 9, 4, 5, 6, 7, 8]) }, now: NOON });
  eq(arr.changes, [{ field: "lines", from: null, to: null, keys: ["2", "7"] }], "big array: changed indexes and the new one");
}

// Secrets never reach a row, at the top level or inside a map.
{
  const row = buildHistoryRow({
    ...base, kind: "change", action: "update", area: "settings",
    before: { password: "old", apiKey: "k1", config: { accessToken: "t1", label: "a" } },
    after: { password: "new", apiKey: "k2", config: { accessToken: "t2", label: "b" } },
    now: NOON,
  });
  const text = JSON.stringify(row);
  ok(!/old|new"|k1|k2|t1|t2/.test(text.replace(/"(field|via|source|action)":"[^"]*"/g, "")), `no secret value in ${text}`);
  ok(!row.changes.some((c) => /password|apiKey/i.test(c.field)), "secret fields left out");
  eq(row.changes, [{ field: "config", from: '{"label":"a"}', to: '{"label":"b"}' }], "the non-secret part of a map is kept");

  const vault = buildHistoryRow({ ...base, kind: "change", action: "update", area: "settings", collection: "clinic_secrets", before: { x: 1 }, after: { x: 2 }, now: NOON });
  eq(vault.changes, [], "nothing from clinic_secrets");
}

// Timestamps and Firestore sentinels read as words, not objects.
{
  const ts = { toDate: () => new Date("2026-12-01T08:00:00Z") };
  const del = { methodName: "FieldValue.delete" };
  const inc = { methodName: "FieldValue.increment", operand: 2 };
  const row = buildHistoryRow({ ...base, kind: "change", action: "update", area: "patient", before: { at: ts, gone: "x", visits: 1 }, after: { at: ts, gone: del, visits: inc }, now: NOON });
  eq(row.changes, [{ field: "gone", from: "x", to: null }, { field: "visits", from: 1, to: "+2" }], "delete is null, increment is +n, same timestamp is no change");
}

// Explicit changes from a route are normalised the same way and stay free of undefined.
{
  const row = buildHistoryRow({ ...base, kind: "change", action: "update", area: "insurance_approval", changes: [{ field: "status", from: "treated", to: "approved" }, { field: "note", from: undefined, to: "y".repeat(600) }], now: NOON });
  eq(row.changes[0], { field: "status", from: "treated", to: "approved" }, "explicit change kept");
  eq(row.changes[1].from, null, "undefined becomes null");
  eq(row.changes[1].cut, true, "explicit value cut too");
  noUndefined(row);
}

// Every optional field is null rather than missing, and names and labels are capped.
{
  const row = buildHistoryRow({ clinicId: "C1", kind: "login", action: "sign_in", area: "session", by: { uid: "u1" }, via: "browser", source: "beacon", now: NOON });
  for (const key of ["collection", "docId", "patientId", "patientName", "label", "byRole", "device"]) {
    ok((row as Record<string, unknown>)[key] === null, `${key} is null`);
  }
  eq(row.byName, "Unknown", "a missing name is a word, not undefined");
  noUndefined(row);
  const long = buildHistoryRow({ ...base, kind: "print", action: "receipt", area: "payment", label: "L".repeat(400), now: NOON });
  eq(long.label!.length, 120, "label capped");
}

// --- The Cairo day -----------------------------------------------------------------------------
{
  // 23:30 UTC on the 9th is already the 10th in Cairo (UTC+2 in winter).
  eq(cairoDay(new Date("2026-12-09T23:30:00Z")), "2026-12-10", "late UTC evening is the next Cairo day");
  eq(cairoDay(new Date("2026-12-09T21:59:00Z")), "2026-12-09", "just before Cairo midnight");
  // Summer time (UTC+3): 21:30 UTC on 1 July is 00:30 on 2 July.
  eq(cairoDay(new Date("2026-07-01T21:30:00Z")), "2026-07-02", "summer offset");
  const row = buildHistoryRow({ ...base, kind: "login", action: "sign_in", area: "session", now: new Date("2026-12-09T23:30:00Z") });
  eq(row.day, "2026-12-10", "the row uses the Cairo day");
  eq(cairoDayStart("2026-12-10")?.toISOString(), "2026-12-09T22:00:00.000Z", "winter day starts at 22:00 UTC");
  eq(cairoDayStart("2026-07-02")?.toISOString(), "2026-07-01T21:00:00.000Z", "summer day starts at 21:00 UTC");
  eq(cairoNextDayStart("2026-12-10")?.toISOString(), "2026-12-10T22:00:00.000Z", "next day start");
  eq(cairoDayStart("12/10/2026"), null, "malformed day");
}

// --- Deterministic ids -------------------------------------------------------------------------
{
  const a = openRowId("u1", "P1", new Date("2026-12-10T10:00:00Z"));
  const b = openRowId("u1", "P1", new Date("2026-12-10T10:09:59Z"));
  const c = openRowId("u1", "P1", new Date("2026-12-10T10:10:00Z"));
  eq(a, b, "same ten minutes, same id");
  ok(a !== c, "next ten minutes, new id");
  ok(a.startsWith("open_u1_P1_"), "readable shape");
  ok(openRowId("u2", "P1", NOON) !== a, "another person, another id");
  eq(appOpenRowId("u1", "2026-12-10"), "app_open_u1_2026-12-10", "one app open per person per day");
}

// --- The event body ----------------------------------------------------------------------------
{
  const good = validateHistoryEvent({ clinicId: "C1", kind: "open", action: "patient_file", patientId: "P1", name: "Boss", role: "Owner", byUid: "x" });
  ok(good.ok, "a valid open");
  if (good.ok) {
    eq(good.value, { clinicId: "C1", kind: "open", action: "patient_file", patientId: "P1", label: null }, "name, role and uid from the body are dropped");
  }
  ok(!validateHistoryEvent({ clinicId: "C1", kind: "change", action: "update" }).ok, "a browser may not send a change");
  ok(!validateHistoryEvent({ clinicId: "C1", kind: "open", action: "patient_file" }).ok, "an open needs a patient");
  ok(!validateHistoryEvent({ clinicId: "C1", kind: "login", action: "made_up" }).ok, "login actions are fixed");
  ok(!validateHistoryEvent({ clinicId: "a/b", kind: "print", action: "receipt" }).ok, "no slash in the clinic");
  ok(!validateHistoryEvent({ clinicId: "C1", kind: "print", action: "Receipt!" }).ok, "action is a short id");
  ok(!validateHistoryEvent({ clinicId: "C1", kind: "print", action: "receipt", patientId: "../x" }).ok, "patient id is an id");
  ok(!validateHistoryEvent(null).ok, "no body");
  const labelled = validateHistoryEvent({ clinicId: "C1", kind: "export", action: "report_xlsx", label: `  Revenue\n${"x".repeat(300)}  ` });
  ok(labelled.ok && labelled.value.label!.length === 120 && !labelled.value.label!.includes("\n"), "label trimmed, one line, capped");
}

// --- Device ------------------------------------------------------------------------------------
{
  eq(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"), "Chrome on Windows", "chrome windows");
  eq(deviceLabel("Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"), "Chrome on Android", "chrome android");
  eq(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"), "Safari on iPhone", "safari iphone");
  eq(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0"), "Edge on Windows", "edge");
  eq(deviceLabel(""), null, "nothing known");
}

// Superadmin rows: recorded, but shown only to superadmins.
{
  const { visibleToCaller } = await import("../src/lib/history");
  ok(visibleToCaller({ byRole: "Owner" }, false), "a clinic row is shown to the clinic");
  ok(!visibleToCaller({ byRole: "superadmin" }, false), "a superadmin row is hidden from the clinic");
  ok(visibleToCaller({ byRole: "superadmin" }, true), "and shown to a superadmin");
  ok(visibleToCaller({ byRole: null }, false), "a row with no role is shown");
  ok(visibleToCaller({}, false), "a row missing the field is shown");
}

console.log(`history row: ${count} checks passed`);
