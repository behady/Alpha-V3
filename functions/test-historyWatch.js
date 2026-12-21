/**
 * Offline checks for the history watcher — run with `node functions/test-historyWatch.js`
 * (npm run test:history-watch).
 *
 * No Firebase, no network: fake events and a fake store run the real handler
 * (historyWatchCore.handleWatchEvent) and the real merge plan (planMerge). Pinned here: our own
 * server's writes are skipped, a person's are recorded with their name and role, an unknown
 * person still gets a row, two minutes of edits make one row, a repeat event changes nothing,
 * noise and no-op saves write nothing, secrets and file bytes never reach a row.
 */
const assert = require("node:assert");
const core = require("./historyWatchCore");
const { WATCH_MODE, WATCH_TABLE, handleWatchEvent, idKindOf, planMerge, rowIdFor, isServerWrite, matchPath } = core;

// Every test below the observe block runs in "record" mode, named explicitly.
const record = (e, ev, d) => handleWatchEvent(e, ev, d, "record");

let passed = 0;
const pending = [];
const check = (name, fn) => pending.push([name, fn]);
const entry = (key) => WATCH_TABLE.find((e) => e.key === key);

const snap = (data) => (data ? { exists: true, data: () => data } : { exists: false, data: () => undefined });
let seq = 0;
function event({ before = null, after = null, params, authType = "unknown", authId = "u-faten", time = "2026-12-10T10:00:10Z", id }) {
  seq += 1;
  return { id: id || `ev-${seq}`, time, authType, authId, params, data: { before: snap(before), after: snap(after) } };
}

/** A store that keeps rows and markers per clinic, and carries out planMerge like historyWatch.js. */
function fakeStore(users = {}, patients = {}) {
  const rows = new Map();
  const markers = new Map();
  const touched = [];
  const reads = { users: 0, patients: 0 };
  const deps = {
    readUser: async (uid) => {
      reads.users += 1;
      return users[uid] || null;
    },
    readPatientName: async (clinicId, pid) => {
      reads.patients += 1;
      return patients[`${clinicId}/${pid}`] || null;
    },
    mergeInto: async (clinicId, rowId, decide) => {
      const key = `${clinicId}/${rowId}`;
      const plan = planMerge(rows.get(key) || null, markers.get(key) || null, decide);
      for (const step of plan.ops) {
        const map = step.target === "row" ? rows : markers;
        touched.push(`${step.op}:${step.target}:clinic_history/${clinicId}/${step.target === "row" ? "rows" : "watch_empty"}/${rowId}`);
        if (step.op === "delete") map.delete(key);
        else map.set(key, JSON.parse(JSON.stringify(step.data)));
      }
      return plan.outcome;
    },
    log: () => {},
  };
  return { rows, markers, touched, reads, deps, only: () => [...rows.values()] };
}

const USERS = {
  "u-faten": { name: "Faten", clinicRoles: { C1: "Receptionist" } },
  "u-boss": { name: "Owner One", clinicRoles: { C1: "Owner", C2: "Admin" } },
  "u-super": { name: "Platform Support", isSuperAdmin: true, clinicRoles: {} },
};
const P = (docId) => ({ clinicId: "C1", docId });
const appt = (over = {}) => ({ patientId: "p1", patientName: "Mona Adel", date: "2026-12-11", time: "01:30 PM", status: "Scheduled", treatment: "Filling", ...over });

// --- observe mode (the look-only mode the watcher ran in first; kept as the off switch) ----------
/** A store whose write paths THROW: observe mode must never reach them. */
function observeStore(users = USERS) {
  const lines = [];
  const reads = [];
  const deps = {
    readUser: async (uid) => {
      reads.push(uid);
      return users[uid] || null;
    },
    readPatientName: async () => {
      throw new Error("observe mode called readPatientName");
    },
    mergeInto: async () => {
      throw new Error("observe mode called mergeInto");
    },
    log: () => {},
    observe: (obj) => lines.push(obj),
  };
  return { lines, reads, deps };
}
const UIDLIKE = "AbCdEfGhIjKlMnOpQrSt1234"; // 24 letters and digits, like a Firebase uid
const OBS_USERS = { ...USERS, [UIDLIKE]: { name: "Faten", clinicRoles: { C1: "Receptionist" } }, SuperAdminUid000000000001: { name: "S", isSuperAdmin: true } };

check("the deployed mode is record", () => {
  assert.strictEqual(WATCH_MODE, "record");
});

check("observe: never writes, never reads a patient, reads the person at most once", async () => {
  const s = observeStore(OBS_USERS);
  for (const ev of [
    event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1"), authId: UIDLIKE }),
    event({ after: { patientId: "p9", category: "xray" }, params: P("m1"), authId: UIDLIKE }),
    event({ before: appt(), params: P("a1"), authType: "service_account", authId: "x@p.iam.gserviceaccount.com" }),
  ]) {
    const entryKey = ev.params.docId === "m1" ? "photos" : "appointments";
    assert.strictEqual(await handleWatchEvent(entry(entryKey), ev, s.deps, "observe"), "observed", "observe mode observes");
  }
  assert.strictEqual(s.lines.length, 3, "one line per event");
  assert.deepStrictEqual(s.reads, [UIDLIKE, UIDLIKE], "one read per uid-like event, none for the server's");
});

check("observe: the line, and nothing personal in it", async () => {
  const s = observeStore(OBS_USERS);
  await handleWatchEvent(entry("appointments"), event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1"), authType: "unknown", authId: UIDLIKE }), s.deps, "observe");
  const [line] = s.lines;
  assert.deepStrictEqual(line, { key: "appointments", authType: "unknown", idKind: "uid-like", idLen: 24, resolved: true, roleKind: "member", server: false, op: "update", wouldRecord: true });
  const text = JSON.stringify(line);
  for (const personal of [UIDLIKE, "Faten", "Mona", "C1", "a1", "Confirmed", "p1"]) assert.ok(!text.includes(personal), `no ${personal}`);
});

check("observe: each idKind, and a lookup only for a uid-like id", async () => {
  const cases = [
    [null, "none", 0],
    ["firebase-adminsdk-x@p.iam.gserviceaccount.com", "service-account-email", 45],
    ["fake-auth-id@gmail.com", "other-email", 22],
    [UIDLIKE, "uid-like", 24],
    ["short-id", "other", 8],
    ["a".repeat(41), "other", 41],
  ];
  for (const [id, kind, len] of cases) {
    assert.strictEqual(idKindOf(id), kind, `${id} is ${kind}`);
    const s = observeStore(OBS_USERS);
    await handleWatchEvent(entry("prices"), event({ before: { name: "X", price: 1 }, after: { name: "X", price: 2 }, params: P("s1"), authId: id }), s.deps, "observe");
    assert.strictEqual(s.lines[0].idKind, kind);
    assert.strictEqual(s.lines[0].idLen, len);
    assert.strictEqual(s.reads.length, kind === "uid-like" ? 1 : 0, `${kind}: lookups`);
  }
});

check("observe: server, not resolved, not a member, superadmin, noise, delete", async () => {
  const s = observeStore(OBS_USERS);
  const prices = (over) => event({ before: { name: "X", price: 1 }, after: { name: "X", price: 2 }, params: P("s1"), ...over });
  await handleWatchEvent(entry("prices"), prices({ authType: "service_account", authId: "x@p.iam.gserviceaccount.com" }), s.deps, "observe");
  await handleWatchEvent(entry("prices"), prices({ authId: "ZZZZZZZZZZZZZZZZZZZZZZZZ" }), s.deps, "observe");
  await handleWatchEvent(entry("prices"), { ...prices({ authId: UIDLIKE }), params: { clinicId: "C9", docId: "s1" } }, s.deps, "observe");
  await handleWatchEvent(entry("prices"), prices({ authId: "SuperAdminUid000000000001" }), s.deps, "observe");
  await handleWatchEvent(entry("appointments"), event({ before: appt(), after: appt({ updatedAt: 2 }), params: P("a1"), authId: UIDLIKE }), s.deps, "observe");
  await handleWatchEvent(entry("leads"), event({ before: { name: "L" }, params: P("l1"), authId: UIDLIKE }), s.deps, "observe");
  const pick = (l) => [l.server, l.resolved, l.roleKind, l.op, l.wouldRecord];
  assert.deepStrictEqual(s.lines.map(pick), [
    [true, false, null, "update", false],
    [false, false, null, "update", true],
    [false, true, "not-member", "update", true],
    [false, true, "superadmin", "update", true],
    [false, true, "member", "update", false],
    [false, true, "member", "delete", true],
  ]);
});

check("observe: a broken observe sink or event never throws", async () => {
  const s = observeStore(OBS_USERS);
  s.deps.observe = () => {
    throw new Error("log down");
  };
  assert.strictEqual(await handleWatchEvent(entry("prices"), null, s.deps, "observe"), "observed");
  assert.strictEqual(await handleWatchEvent(entry("prices"), { data: { before: { exists: true, data: () => { throw new Error("bad"); } } } }, s.deps, "observe"), "observed");
});

// --- who wrote ---------------------------------------------------------------------------------
check("our own server (service_account) is skipped: part 1 records it", async () => {
  const s = fakeStore(USERS);
  const out = await record(entry("appointments"), event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1"), authType: "service_account", authId: "svc@x" }), s.deps);
  assert.strictEqual(out, "server");
  assert.strictEqual(s.rows.size, 0);
  assert.strictEqual(s.reads.users, 0, "no read at all for a server write");
});

check("a service account's email as the id is the server too, whatever type came with it", async () => {
  assert.strictEqual(isServerWrite("unknown", "my-project@appspot.gserviceaccount.com"), true);
  assert.strictEqual(isServerWrite("api_key", "u-faten"), false);
  assert.strictEqual(isServerWrite("unknown", "fake-auth-id@gmail.com"), false);
  const s = fakeStore(USERS);
  assert.strictEqual(await record(entry("prices"), event({ before: { name: "X", price: 1 }, after: { name: "X", price: 2 }, params: P("s1"), authType: "unknown", authId: "firebase-adminsdk-x@p.iam.gserviceaccount.com" }), s.deps), "server");
  assert.strictEqual(s.rows.size, 0);
});

check("a system write (a TTL delete) is skipped too", async () => {
  assert.strictEqual(isServerWrite("system"), true);
  const s = fakeStore(USERS);
  assert.strictEqual(await record(entry("appointments"), event({ before: appt(), params: P("a1"), authType: "system" }), s.deps), "server");
  assert.strictEqual(s.rows.size, 0);
});

check("a person's edit: one row, their name and this clinic's role, only what changed", async () => {
  const s = fakeStore(USERS);
  const out = await record(entry("appointments"), event({ before: appt(), after: appt({ status: "Confirmed", updatedAt: "x", modifiedBy: "Faten" }), params: P("a1") }), s.deps);
  assert.strictEqual(out, "written");
  const [row] = s.only();
  assert.strictEqual(row.byUid, "u-faten");
  assert.strictEqual(row.byName, "Faten");
  assert.strictEqual(row.byRole, "Receptionist");
  assert.strictEqual(row.kind, "change");
  assert.strictEqual(row.action, "update");
  assert.strictEqual(row.area, "appointment");
  assert.strictEqual(row.collection, "appointments");
  assert.strictEqual(row.docId, "a1");
  assert.strictEqual(row.source, "watcher");
  assert.strictEqual(row.label, "2026-12-11 01:30 PM");
  assert.strictEqual(row.patientId, "p1");
  assert.strictEqual(row.patientName, "Mona Adel");
  assert.strictEqual(row.day, "2026-12-10");
  assert.deepStrictEqual(row.changes, [{ field: "status", from: "Scheduled", to: "Confirmed" }]);
  assert.strictEqual(row.watch.authType, "unknown", "the raw authType is always kept");
  assert.ok(!("authId" in row.watch), "a resolved person's authId is not repeated");
});

check("a platform superadmin resolves to role superadmin (so the clinic never sees the row)", async () => {
  const s = fakeStore(USERS);
  await record(entry("prices"), event({ before: { name: "Scaling", price: 300 }, after: { name: "Scaling", price: 350 }, params: P("s1"), authId: "u-super" }), s.deps);
  assert.strictEqual(s.only()[0].byRole, "superadmin");
});

check("an authId with no profile: still a row, an unknown person, the raw ids kept for checking", async () => {
  const s = fakeStore(USERS);
  await record(entry("prices"), event({ before: { name: "Scaling", price: 300 }, after: { name: "Scaling", price: 350 }, params: P("s1"), authType: "api_key", authId: "someone-else" }), s.deps);
  const [row] = s.only();
  assert.strictEqual(row.byName, "Unknown");
  assert.strictEqual(row.byUid, "someone-else");
  assert.strictEqual(row.byRole, null);
  assert.deepStrictEqual([row.watch.authType, row.watch.authId], ["api_key", "someone-else"]);
});

check("no authId at all: still a row, byUid unknown, never a throw", async () => {
  const s = fakeStore(USERS);
  await record(entry("prices"), event({ before: { name: "X", price: 1 }, after: { name: "X", price: 2 }, params: P("s1"), authType: "unauthenticated", authId: null }), s.deps);
  const [row] = s.only();
  assert.strictEqual(row.byUid, "unknown");
  assert.strictEqual(row.watch.authId, null);
});

check("the profile read failing still writes the row as an unknown person", async () => {
  const s = fakeStore(USERS);
  s.deps.readUser = async () => {
    throw new Error("unavailable");
  };
  assert.strictEqual(await record(entry("prices"), event({ before: { name: "X", price: 1 }, after: { name: "X", price: 2 }, params: P("s1") }), s.deps), "written");
  assert.strictEqual(s.only()[0].byName, "Unknown");
});

check("the store failing never throws out of the handler", async () => {
  const s = fakeStore(USERS);
  s.deps.mergeInto = async () => {
    throw new Error("contention");
  };
  assert.strictEqual(await record(entry("prices"), event({ before: { name: "X", price: 1 }, after: { name: "X", price: 2 }, params: P("s1") }), s.deps), "error");
  assert.strictEqual(await record(entry("prices"), null, s.deps), "no-event");
  assert.strictEqual(await record(entry("prices"), { data: null }, s.deps), "nothing");
});

// --- what is recorded --------------------------------------------------------------------------
check("a no-op save and a noise-only save write nothing", async () => {
  const s = fakeStore(USERS);
  assert.strictEqual(await record(entry("appointments"), event({ before: appt(), after: appt(), params: P("a1") }), s.deps), "noise");
  assert.strictEqual(await record(entry("appointments"), event({ before: appt(), after: appt({ changeNoticePendingAt: 5, updatedAt: "y" }), params: P("a1") }), s.deps), "noise");
  assert.strictEqual(await record(entry("patients"), event({ before: { name: "M", phoneKeys: ["1"], phoneKeysV: 1 }, after: { name: "M", phoneKeys: ["2"], phoneKeysV: 2 }, params: P("p1") }), s.deps), "noise");
  assert.strictEqual(s.rows.size, 0);
});

check("create: every field from nothing; delete: label and patient from `before`", async () => {
  const s = fakeStore(USERS);
  await record(entry("plans"), event({ after: { patientId: "p1", patientName: "Mona Adel", title: "Upper crowns", status: "Planned" }, params: P("t1") }), s.deps);
  await record(entry("leads"), event({ before: { name: "Sara Lead", phone: "+201000000001", status: "new" }, params: P("l1"), time: "2026-12-10T11:00:00Z" }), s.deps);
  const [created, deleted] = s.only();
  assert.strictEqual(created.action, "create");
  assert.strictEqual(created.label, "Upper crowns");
  assert.deepStrictEqual(created.changes.map((c) => [c.field, c.from, c.to]), [["patientId", null, "p1"], ["patientName", null, "Mona Adel"], ["status", null, "Planned"], ["title", null, "Upper crowns"]]);
  assert.strictEqual(deleted.action, "delete");
  assert.strictEqual(deleted.label, "Sara Lead");
  assert.ok(deleted.changes.every((c) => c.to === null));
});

check("secrets never reach a row; settings also drop anything key-like; file bytes become (file)", async () => {
  const s = fakeStore(USERS);
  await record(
    entry("settings"),
    event({
      before: { botEnabled: false, apiKey: "sk-old", accessToken: "t1", wapilotKey: "k1", greeting: "Hi" },
      after: { botEnabled: true, apiKey: "sk-new", accessToken: "t2", wapilotKey: "k2", greeting: "Hello", nested: { password: "p", webhookUrl: "https://example.test/h" } },
      params: P("whatsapp"),
    }),
    s.deps,
  );
  const [row] = s.only();
  const text = JSON.stringify(row);
  for (const secret of ["sk-old", "sk-new", "t1", "t2", "k1", "k2", "\"p\"", "example.test"]) assert.ok(!text.includes(secret), `no ${secret} on the row`);
  assert.deepStrictEqual(row.changes.map((c) => c.field), ["botEnabled", "greeting", "nested"]);
  assert.strictEqual(row.area, "settings");
  assert.strictEqual(row.label, "whatsapp");

  const s2 = fakeStore(USERS);
  const big = "data:image/png;base64," + "A".repeat(5000);
  await record(entry("labCases"), event({ before: { code: "MAD-0001", shadePhoto: null }, after: { code: "MAD-0001", shadePhoto: big }, params: P("lc1") }), s2.deps);
  assert.deepStrictEqual(s2.only()[0].changes, [{ field: "shadePhoto", from: null, to: "(file)" }]);
});

check("settings counters are not watched at all", async () => {
  const s = fakeStore(USERS);
  assert.strictEqual(await record(entry("settings"), event({ before: { patientId: 4 }, after: { patientId: 5 }, params: P("counters") }), s.deps), "not-watched");
  assert.strictEqual(s.reads.users, 0);
});

check("the teeth chart reads as the teeth that changed, never the whole map", async () => {
  const s = fakeStore(USERS);
  const teeth = { 11: { status: "healthy" }, 16: { status: "caries" }, 26: { status: "healthy" } };
  await record(entry("patients"), event({ before: { name: "Mona Adel", teethData: teeth }, after: { name: "Mona Adel", teethData: { ...teeth, 16: { status: "filled" }, 26: { status: "crown" } } }, params: P("p1") }), s.deps);
  const [row] = s.only();
  assert.deepStrictEqual(row.changes, [{ field: "teeth", from: null, to: null, keys: ["16", "26"] }]);
  assert.strictEqual(row.patientId, "p1");
  assert.strictEqual(row.label, "Mona Adel");
});

check("long free text is cut at 500 characters", async () => {
  const s = fakeStore(USERS);
  await record(entry("patients"), event({ before: { name: "M", medicalHistory: "" }, after: { name: "M", medicalHistory: "diabetic ".repeat(250) }, params: P("p1") }), s.deps);
  const [c] = s.only()[0].changes;
  assert.strictEqual(c.to.length, 500);
  assert.strictEqual(c.cut, true);
});

check("a patient id without a name on the record: the name is looked up", async () => {
  const s = fakeStore(USERS, { "C1/p9": "Hoda Samir" });
  await record(entry("photos"), event({ after: { patientId: "p9", category: "xray", url: "https://example.test/x.png" }, params: P("m1") }), s.deps);
  assert.strictEqual(s.only()[0].patientName, "Hoda Samir");
});

check("ledger rows take part 1's area, label and money", async () => {
  const s = fakeStore(USERS);
  await record(entry("ledger"), event({ after: { type: "expense", category: "Rent", cost: 4000, date: "2026-12-10" }, params: P("g1") }), s.deps);
  const [row] = s.only();
  assert.deepStrictEqual([row.area, row.label, row.amount], ["expense", "Rent", 4000]);
});

check("clocking in by yourself reads as a punch; an admin fixing a shift reads as attendance", async () => {
  const s = fakeStore(USERS);
  await record(entry("attendance"), event({ after: { userId: "u-faten", userName: "Faten", status: "active", checkOut: null, checkInBranchName: "Maadi" }, params: P("at1") }), s.deps);
  await record(entry("attendance"), event({ before: { userId: "u-faten", userName: "Faten", overtimeStatus: "pending" }, after: { userId: "u-faten", userName: "Faten", overtimeStatus: "approved" }, params: P("at0"), authId: "u-boss" }), s.deps);
  const [punch, fix] = s.only();
  assert.deepStrictEqual([punch.area, punch.action, punch.label], ["punch", "create", "Maadi"]);
  assert.deepStrictEqual([fix.area, fix.label, fix.byRole], ["attendance", "Faten", "Owner"]);
});

check("a profile edit goes to every clinic the person works at; preferences are not history", async () => {
  const s = fakeStore(USERS);
  const before = { name: "Owner One", language: "en", clinicRoles: { C1: "Owner", C2: "Admin" } };
  assert.strictEqual(await record(entry("users"), event({ before, after: { ...before, language: "ar", uiPreferences: { a: 1 } }, params: { docId: "u-boss" }, authId: "u-boss" }), s.deps), "noise,noise");
  const out = await record(entry("users"), event({ before, after: { ...before, name: "Owner Uno" }, params: { docId: "u-boss" }, authId: "u-boss" }), s.deps);
  assert.strictEqual(out, "written,written");
  const rows = s.only();
  assert.deepStrictEqual(rows.map((r) => [r.clinicId, r.byRole, r.area, r.label]), [["C1", "Owner", "profile", "Owner Uno"], ["C2", "Admin", "profile", "Owner Uno"]]);
  assert.ok(!JSON.stringify(rows).includes("clinicRoles"));
});

check("a join request goes to the clinic it names", async () => {
  const s = fakeStore(USERS);
  await record(entry("joinRequests"), event({ before: { clinicId: "C1", name: "New Nurse", status: "pending" }, after: { clinicId: "C1", name: "New Nurse", status: "rejected" }, params: { docId: "j1" }, authId: "u-boss" }), s.deps);
  const [row] = s.only();
  assert.deepStrictEqual([row.clinicId, row.area, row.label, row.changes[0].to], ["C1", "join_request", "New Nurse", "rejected"]);
});

// --- merging -----------------------------------------------------------------------------------
check("edits by one person on one record inside two minutes merge: earliest from, latest to", async () => {
  const s = fakeStore(USERS);
  const e = entry("appointments");
  await record(e, event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1"), time: "2026-12-10T10:00:05Z" }), s.deps);
  await record(e, event({ before: appt({ status: "Confirmed" }), after: appt({ status: "Checked In", treatment: "Crown" }), params: P("a1"), time: "2026-12-10T10:01:00Z" }), s.deps);
  assert.strictEqual(s.rows.size, 1);
  const [row] = s.only();
  assert.deepStrictEqual(row.changes, [
    { field: "status", from: "Scheduled", to: "Checked In" },
    { field: "treatment", from: "Filling", to: "Crown" },
  ]);
  assert.strictEqual(row.watch.events.length, 2);
});

check("out of order: the later event first, the earlier second, same result", async () => {
  const s = fakeStore(USERS);
  const e = entry("appointments");
  await record(e, event({ before: appt({ status: "Confirmed" }), after: appt({ status: "Checked In" }), params: P("a1"), time: "2026-12-10T10:01:00Z" }), s.deps);
  await record(e, event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1"), time: "2026-12-10T10:00:05Z" }), s.deps);
  assert.deepStrictEqual(s.only()[0].changes, [{ field: "status", from: "Scheduled", to: "Checked In" }]);
});

check("a repeated event (at-least-once delivery) changes nothing", async () => {
  const s = fakeStore(USERS);
  const ev = event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1") });
  await record(entry("appointments"), ev, s.deps);
  const once = JSON.stringify(s.only());
  assert.strictEqual(await record(entry("appointments"), ev, s.deps), "repeat");
  assert.strictEqual(JSON.stringify(s.only()), once);
});

check("a value changed and changed back: the row goes, and a repeat cannot bring it back", async () => {
  const s = fakeStore(USERS);
  const e = entry("appointments");
  const one = event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1"), time: "2026-12-10T10:00:05Z" });
  await record(e, one, s.deps);
  assert.strictEqual(await record(e, event({ before: appt({ status: "Confirmed" }), after: appt(), params: P("a1"), time: "2026-12-10T10:00:30Z" }), s.deps), "emptied");
  assert.strictEqual(s.rows.size, 0);
  assert.strictEqual(s.markers.size, 1);
  assert.strictEqual(await record(e, one, s.deps), "repeat");
  assert.strictEqual(s.rows.size, 0);
  // A third, real change brings the row back from the marker.
  await record(e, event({ before: appt(), after: appt({ treatment: "Crown" }), params: P("a1"), time: "2026-12-10T10:01:00Z" }), s.deps);
  assert.deepStrictEqual(s.only()[0].changes, [{ field: "treatment", from: "Filling", to: "Crown" }]);
  assert.strictEqual(s.markers.size, 0);
});

check("created then deleted inside the window: one row, a delete, kept", async () => {
  const s = fakeStore(USERS);
  const e = entry("leads");
  await record(e, event({ after: { name: "Typo Lead", status: "new" }, params: P("l2"), time: "2026-12-10T10:00:05Z" }), s.deps);
  await record(e, event({ before: { name: "Typo Lead", status: "new" }, params: P("l2"), time: "2026-12-10T10:00:40Z" }), s.deps);
  assert.strictEqual(s.rows.size, 1);
  const [row] = s.only();
  assert.strictEqual(row.action, "delete");
  assert.strictEqual(row.label, "Typo Lead");
});

check("another person, or the next window, is a separate row", async () => {
  const s = fakeStore(USERS);
  const e = entry("appointments");
  await record(e, event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1"), time: "2026-12-10T10:00:05Z" }), s.deps);
  await record(e, event({ before: appt({ status: "Confirmed" }), after: appt({ status: "Checked In" }), params: P("a1"), authId: "u-boss", time: "2026-12-10T10:00:20Z" }), s.deps);
  await record(e, event({ before: appt({ status: "Checked In" }), after: appt({ status: "Completed" }), params: P("a1"), time: "2026-12-10T10:05:00Z" }), s.deps);
  assert.strictEqual(s.rows.size, 3);
});

check("the watcher only ever writes under clinic_history/{clinicId}/", async () => {
  const s = fakeStore(USERS);
  const e = entry("appointments");
  await record(e, event({ before: appt(), after: appt({ status: "Confirmed" }), params: P("a1") }), s.deps);
  await record(e, event({ before: appt({ status: "Confirmed" }), after: appt(), params: P("a1") }), s.deps);
  await record(e, event({ before: appt(), after: appt({ treatment: "X" }), params: P("a1") }), s.deps);
  assert.ok(s.touched.length >= 4);
  for (const t of s.touched) assert.match(t, /^(set|delete):(row|marker):clinic_history\/C1\/(rows|watch_empty)\/w_appointments_a1_u-faten_\d+$/);
});

check("row ids are deterministic and safe", () => {
  assert.strictEqual(rowIdFor("appointments", "a/1", "u 1", 1000 * 60 * 2 * 5 + 1), "w_appointments_a_1_u_1_5");
});

// --- the table itself ---------------------------------------------------------------------------
check("the watch list: no wildcard collections, no chats, queues, notifications or history", () => {
  const keys = new Set();
  for (const e of WATCH_TABLE) {
    assert.ok(!keys.has(e.key), `duplicate key ${e.key}`);
    keys.add(e.key);
    assert.match(e.key, /^[a-zA-Z]+$/, "a plain function name");
    const parts = e.path.split("/");
    parts.forEach((p, i) => {
      // Collection segments (even positions) are literal; only document ids are wildcards.
      if (i % 2 === 0) assert.ok(!p.startsWith("{"), `${e.path}: wildcard collection`);
      else assert.match(p, /^\{(clinicId|docId)\}$/, `${e.path}: document id`);
    });
    assert.ok(!/whatsapp_conversations|messages|notifications|outbox|ai_usage|usage|clinic_history|system_logs|diagnosis_chats|queue/.test(e.path), `${e.path} must not be watched`);
    assert.ok(matchPath(e.path, e.path.replace("{clinicId}", "C1").replace("{docId}", "d1")), `${e.path} matches itself`);
  }
  assert.strictEqual(WATCH_TABLE.length, 24);
});

(async () => {
  for (const [name, fn] of pending) {
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (error) {
      console.error(`  FAIL  ${name}`);
      console.error(error);
      process.exit(1);
    }
  }
  console.log(`history watch: ${passed} checks passed`);
})();
