/**
 * The Recalls work-list through the real routes, against the Firestore emulator: the list comes
 * back in four groups; a person without money access never receives the money group (not even an
 * empty one); a branch view never lists another branch's patients (balances are clinic-wide); answers are
 * written, counted (two taps at once both count), hide the card from that group only, and Undo
 * brings it back; and nobody outside the clinic reads the list or writes an answer.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npm run --silent test:recalls-route"
 *
 * Same harness as botSwitchRoute.test.mts: only the login check is stood in for.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-recalls-route";
const CLINIC = "RC1";
const OTHER_CLINIC = "RC2";
const OWNER = "owner-1";
const DESK = "desk-1"; // Receptionist: patients, no finance
const FIN = "fin-1"; // Receptionist with finance
const DESK_A = "desk-a"; // Receptionist ticked to branch A only, no finance
const NOPAT = "nopat-1"; // Assistant without access.patients
const PATIENT = "patient-1";
const OTHER_OWNER = "other-owner";

const { privateKey: PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const authServer = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (!req.url?.includes("accounts:lookup")) {
      res.statusCode = 404;
      res.end("{}");
      return;
    }
    const ids = (JSON.parse(body || "{}").localId as string[] | undefined) ?? [];
    res.end(JSON.stringify({ users: ids.map((localId) => ({ localId, disabled: false, validSince: "0" })) }));
  });
});
await new Promise<void>((resolve) => authServer.listen(0, "127.0.0.1", resolve));
const authPort = (authServer.address() as { port: number }).port;

process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = PEM;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8085";
process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${authPort}`;
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "test-key";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= PROJECT;

function idToken(uid: string): string {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none", typ: "JWT" })}.${enc({
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: uid,
    user_id: uid,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    firebase: { sign_in_provider: "password", identities: {} },
  })}.`;
}

const { adminDb } = await import("../src/lib/firebaseAdmin");
const { clinicTimeZone, ymdInTimeZone } = await import("../src/lib/clinicDate");
const listRoute = await import("../src/app/api/recalls/route");
const outcomeRoute = await import("../src/app/api/recalls/outcome/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const otherClinic = db.collection("clinics").doc(OTHER_CLINIC);

let passed = 0;
let failed = 0;
function check(label: string, condition: boolean, detail: unknown = "") {
  if (condition) {
    console.log(`  ok    ${label}`);
    passed += 1;
  } else {
    console.log(`  FAIL  ${label}${detail !== "" ? ` — ${JSON.stringify(detail)}` : ""}`);
    failed += 1;
  }
}

type Card = { patientId: string; group: string; detail: Record<string, unknown>; answer?: { outcome: string; tries: number; byName: string } };
type ListReply = {
  ok?: boolean;
  error?: string;
  code?: string;
  groups?: Record<string, Card[]>;
  counts?: Record<string, number>;
  months?: number;
  truncated?: boolean;
  includesMoney?: boolean;
};
async function list(uid: string | null, params: Record<string, string> = { clinicId: CLINIC }) {
  const headers: Record<string, string> = {};
  if (uid) headers.authorization = `Bearer ${idToken(uid)}`;
  const qs = new URLSearchParams(params).toString();
  const res = await listRoute.GET(new Request(`http://localhost/api/recalls?${qs}`, { headers }));
  const text = await res.text();
  return { status: res.status, json: JSON.parse(text) as ListReply, text };
}
type OutcomeReply = { ok?: boolean; error?: string; undone?: boolean; answer?: Record<string, unknown> };
async function answer(uid: string | null, body: Record<string, unknown>, raw?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (uid) headers.authorization = `Bearer ${idToken(uid)}`;
  const res = await outcomeRoute.POST(
    new Request("http://localhost/api/recalls/outcome", { method: "POST", headers, body: raw ?? JSON.stringify(body) }),
  );
  return { status: res.status, json: (await res.json()) as OutcomeReply };
}
const say = (uid: string, patientId: string, group: string, outcome: string, extra: Record<string, unknown> = {}) =>
  answer(uid, { clinicId: CLINIC, patientId, group, outcome, ...extra });
const ids = (cards: Card[] | undefined) => (cards ?? []).map((c) => c.patientId).sort();
const outcomeDoc = async (id: string, c = clinic) => (await c.collection("recall_outcomes").doc(id).get());
const allOutcomes = async (c = clinic) => (await c.collection("recall_outcomes").get()).docs.map((d) => d.id).sort();
const logs = async () => (await clinic.collection("system_logs").get()).docs.map((d) => d.data());

// ---------------------------------------------------------------- seed

const TODAY = ymdInTimeZone(clinicTimeZone());
const DAY = 24 * 60 * 60 * 1000;
const ago = (n: number) => {
  const [y, m, d] = TODAY.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - n * DAY).toISOString().slice(0, 10);
};

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
await clinic.set({ name: "Recalls Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
await otherClinic.set({ name: "Another Clinic", status: "Active", subscriptionTier: "Premium", ownerId: OTHER_OWNER });
await db.collection("users").doc(OWNER).set({ name: "Owner Tester", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(DESK).set({
  name: "Desk Tester",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.patients", "access.appointments"] },
});
await db.collection("users").doc(FIN).set({
  name: "Finance Desk",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.patients", "access.finance"] },
});
await db.collection("users").doc(DESK_A).set({
  name: "Desk A",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.patients"] },
});
await db.collection("users").doc(NOPAT).set({
  name: "No Patients",
  clinicRoles: { [CLINIC]: "Assistant" },
  clinicPermissions: { [CLINIC]: ["access.appointments"] },
});
await db.collection("users").doc(PATIENT).set({ name: "Patient Account", clinicRoles: { [CLINIC]: "Patient" } });
await db.collection("users").doc(OTHER_OWNER).set({ name: "Other Owner", clinicRoles: { [OTHER_CLINIC]: "Owner" } });

await clinic.collection("settings").doc("locations").set({
  branches: [
    { id: "A", name: "Alpha", rooms: [] },
    { id: "B", name: "Beta", rooms: [] },
  ],
});
await clinic.collection("staff").doc("desk-a-staff").set({ uid: DESK_A, name: "Desk A", role: "Receptionist", branchIds: ["A"] });

const P = clinic.collection("patients");
await P.doc("p_check").set({ name: "Check Up", phone: "01000000001", branchId: "A" });
await P.doc("p_both").set({ name: "Both Groups", phone: "01000000002", branchId: "A" });
await P.doc("p_plan").set({ name: "Plan Only", phone: "01000000003", branchId: "A" });
await P.doc("p_missed").set({ name: "Missed Ten", phone: "01000000004", branchId: "A" });
await P.doc("p_missed3").set({ name: "Missed Three", phone: "01000000005", branchId: "A" });
await P.doc("p_rebooked").set({ name: "Missed Rebooked", phone: "01000000006", branchId: "A" });
await P.doc("p_owes").set({ name: "Owes A", phone: "01000000007", branchId: "A" });
await P.doc("p_b").set({ name: "Beta Patient", phone: "01000000008", branchId: "B" });
await P.doc("p_fresh").set({ name: "Fresh Visit", phone: "01000000009", branchId: "A" });
await otherClinic.collection("patients").doc("x_patient").set({ name: "Other Clinic Patient" });

const A = clinic.collection("appointments");
await A.doc("a1").set({ patientId: "p_check", date: ago(220), status: "Completed", branchId: "A" });
await A.doc("a2").set({ patientId: "p_both", date: ago(250), status: "Completed", branchId: "A" });
await A.doc("a3").set({ patientId: "p_missed", date: ago(10), status: "No Show", branchId: "A" });
await A.doc("a4").set({ patientId: "p_missed3", date: ago(3), status: "No Show", branchId: "A" });
await A.doc("a5").set({ patientId: "p_rebooked", date: ago(8), status: "No Show", branchId: "A" });
await A.doc("a6").set({ patientId: "p_rebooked", date: ago(-4), status: "Scheduled", branchId: "A" });
await A.doc("a7").set({ patientId: "p_b", date: ago(300), status: "Completed", branchId: "B" });
await A.doc("a8").set({ patientId: "p_fresh", date: ago(20), status: "Completed", branchId: "A" });

const T = clinic.collection("treatment_plans");
await T.doc("t1").set({ patientId: "p_both", status: "accepted", title: "Crowns", total: 9000 });
await T.doc("t2").set({ patientId: "p_plan", status: "accepted", title: "Implant", total: 15000 });
await T.doc("t3").set({ patientId: "p_check", status: "presented", title: "Not agreed", total: 4000 });

const L = clinic.collection("ledger");
await L.doc("l1").set({ patientId: "p_owes", type: "procedure", amount: 800, date: ago(15), branchId: "A" });
await L.doc("l2").set({ patientId: "p_b", type: "procedure", amount: 900, date: ago(15), branchId: "B" });

// ---------------------------------------------------------------- the list

console.log("the Owner sees all four groups, every branch");
{
  const r = await list(OWNER);
  check("200 ok", r.status === 200 && r.json.ok === true, r.json);
  const g = r.json.groups ?? {};
  check("four group keys", JSON.stringify(Object.keys(g).sort()) === JSON.stringify(["checkup", "missed", "owes", "plan"]), Object.keys(g));
  check("checkup: the two overdue patients and branch B's", JSON.stringify(ids(g.checkup)) === JSON.stringify(["p_b", "p_both", "p_check"]), ids(g.checkup));
  check("plan: agreed plans only", JSON.stringify(ids(g.plan)) === JSON.stringify(["p_both", "p_plan"]), ids(g.plan));
  check("missed: 10 days ago in; 3 days ago and rebooked out", JSON.stringify(ids(g.missed)) === JSON.stringify(["p_missed"]), ids(g.missed));
  check("owes: both branches' money", JSON.stringify(ids(g.owes)) === JSON.stringify(["p_b", "p_owes"]), ids(g.owes));
  const plan = g.plan?.find((c) => c.patientId === "p_plan");
  check("a plan card carries its detail", plan?.detail.planTitle === "Implant" && plan?.detail.planTotal === 15000, plan);
  const counts = r.json.counts ?? {};
  check("counts match the cards", counts.checkup === 3 && counts.plan === 2 && counts.missed === 1 && counts.owes === 2, counts);
  check("months 6 by default, not truncated, includes money", r.json.months === 6 && r.json.truncated === false && r.json.includesMoney === true, r.json);
}

console.log("no money access: the money group is not in the answer at all");
{
  const r = await list(DESK);
  check("200 ok", r.status === 200 && r.json.ok === true, r.json);
  check("no owes key in groups", !("owes" in (r.json.groups ?? {})), Object.keys(r.json.groups ?? {}));
  check("no owes key in counts", !("owes" in (r.json.counts ?? {})), r.json.counts);
  check("the word owes is nowhere in the response", !r.text.includes("owes"), r.text.slice(0, 200));
  check("no balance anywhere either", !r.text.includes("balance"));
  check("includesMoney false", r.json.includesMoney === false, r.json.includesMoney);
  check("the other groups are all there", r.json.counts?.checkup === 3 && r.json.counts?.plan === 2 && r.json.counts?.missed === 1, r.json.counts);
  const f = await list(FIN);
  check("a Receptionist with access.finance gets the money group", f.status === 200 && f.json.includesMoney === true && f.json.counts?.owes === 2, f.json.counts);
}

console.log("branch view");
{
  const a = await list(OWNER, { clinicId: CLINIC, branchId: "A" });
  check("branch A: 200", a.status === 200, a.json);
  const everyA = Object.values(a.json.groups ?? {}).flatMap((cards) => ids(cards));
  check("branch A: no branch B patient in any group", !everyA.includes("p_b") && everyA.includes("p_check"), everyA);
  check("branch A: only A's patients under Owes", JSON.stringify(ids(a.json.groups?.owes)) === JSON.stringify(["p_owes"]), ids(a.json.groups?.owes));
  const b = await list(OWNER, { clinicId: CLINIC, branchId: "B" });
  check("branch B: only B's patient and money", JSON.stringify(ids(b.json.groups?.checkup)) === JSON.stringify(["p_b"]) && JSON.stringify(ids(b.json.groups?.owes)) === JSON.stringify(["p_b"]), b.json.groups);
  const allExplicit = await list(OWNER, { clinicId: CLINIC, branchId: "__all__" });
  check("the Owner's All branches: every branch", allExplicit.status === 200 && allExplicit.json.counts?.owes === 2, allExplicit.json.counts);
  const deskA = await list(DESK_A, { clinicId: CLINIC, branchId: "A" });
  check("a desk ticked to A may read A", deskA.status === 200 && !Object.values(deskA.json.groups ?? {}).flatMap((cards) => ids(cards)).includes("p_b"), deskA.json);
  const deskAB = await list(DESK_A, { clinicId: CLINIC, branchId: "B" });
  check("a desk ticked to A may not read B: 403", deskAB.status === 403, deskAB.json);
  const deskAll = await list(DESK_A, { clinicId: CLINIC });
  check("a desk ticked to A may not read every branch: 403", deskAll.status === 403 && deskAll.json.code === "branch_forbidden", deskAll.json);
  const deskAllExplicit = await list(DESK_A, { clinicId: CLINIC, branchId: "__all__" });
  check("nor with __all__: 403", deskAllExplicit.status === 403, deskAllExplicit.json);
  const unticked = await list(DESK);
  check("a desk with no ticked branches may read every branch", unticked.status === 200, unticked.json);
  const unknown = await list(OWNER, { clinicId: CLINIC, branchId: "Z" });
  check("an unknown branch: 400", unknown.status === 400, unknown.json);
}

console.log("who may not read the list");
{
  const noToken = await list(null);
  check("no login: 401", noToken.status === 401, noToken.json);
  const nopat = await list(NOPAT);
  check("no access.patients: 403", nopat.status === 403, nopat.json);
  const patient = await list(PATIENT);
  check("a Patient account: 403", patient.status === 403, patient.json);
  const other = await list(OTHER_OWNER);
  check("another clinic's owner naming this clinic: 403", other.status === 403, other.json);
  const noClinic = await list(DESK, {});
  check("no clinicId: 400", noClinic.status === 400, noClinic.json);
}

console.log("settings: the clinic's months");
{
  await clinic.collection("settings").doc("whatsapp").set({ recallAfterMonths: 12 });
  const w = await list(OWNER);
  check("WhatsApp recallAfterMonths 12 → months 12, nobody overdue yet", w.json.months === 12 && w.json.counts?.checkup === 0, w.json.counts);
  await clinic.collection("settings").doc("recall").set({ intervalMonths: 0.5 });
  const r = await list(OWNER);
  check("settings/recall wins: half a month → the 20-day visit is due too", r.json.months === 0.5 && ids(r.json.groups?.checkup).includes("p_fresh"), r.json.counts);
  await clinic.collection("settings").doc("recall").delete();
  await clinic.collection("settings").doc("whatsapp").delete();
}

// ---------------------------------------------------------------- answers

console.log("No answer: counted, twice and at once");
{
  const r1 = await say(DESK, "p_check", "checkup", "no_answer");
  check("200 with the stored answer", r1.status === 200 && r1.json.ok === true && r1.json.answer?.tries === 1, r1.json);
  const d1 = (await outcomeDoc("checkup_p_check")).data() ?? {};
  check("the doc: outcome, tries 1, by the caller, branch null", d1.outcome === "no_answer" && d1.tries === 1 && (d1.by as { uid?: string })?.uid === DESK && (d1.by as { name?: string })?.name === "Desk Tester" && d1.branchId === null && typeof d1.atMs === "number", d1);
  check("no laterUntilMs or reason keys", !("laterUntilMs" in d1) && !("reason" in d1), d1);
  const burst = await Promise.all([1, 2, 3, 4].map(() => say(DESK, "p_check", "checkup", "no_answer")));
  check("four at once: all 200", burst.every((b) => b.status === 200), burst.map((b) => b.status));
  const d2 = (await outcomeDoc("checkup_p_check")).data() ?? {};
  check("four at once: tries 5, none lost", d2.tries === 5, d2.tries);
  const l = await list(DESK);
  check("hidden from Check-up for 2 hours", !ids(l.json.groups?.checkup).includes("p_check"), ids(l.json.groups?.checkup));
}

console.log("Not interested: that group only; Undo brings it back");
{
  const r = await say(DESK, "p_both", "checkup", "not_interested", { reason: "  moved abroad  " });
  check("200", r.status === 200 && r.json.answer?.outcome === "not_interested", r.json);
  const d = (await outcomeDoc("checkup_p_both")).data() ?? {};
  check("the reason trimmed and kept", d.reason === "moved abroad", d);
  const l = await list(DESK);
  check("gone from Check-up", !ids(l.json.groups?.checkup).includes("p_both"), ids(l.json.groups?.checkup));
  check("still in Unfinished plan", ids(l.json.groups?.plan).includes("p_both"), ids(l.json.groups?.plan));
  const u = await answer(DESK, { clinicId: CLINIC, patientId: "p_both", group: "checkup", undo: true });
  check("Undo: 200 undone", u.status === 200 && u.json.undone === true, u.json);
  check("Undo: the doc is gone", !(await outcomeDoc("checkup_p_both")).exists);
  const back = await list(DESK);
  check("Undo: back in Check-up at once", ids(back.json.groups?.checkup).includes("p_both"), ids(back.json.groups?.checkup));
  const again = await answer(DESK, { clinicId: CLINIC, patientId: "p_both", group: "checkup", undo: true });
  check("Undo with no answer stored: still ok", again.status === 200 && again.json.ok === true, again.json);
}

console.log("Call later and Booked");
{
  const soon = Date.now() + 3 * 60 * 60 * 1000;
  const r = await say(OWNER, "p_missed", "missed", "call_later", { laterUntilMs: soon, branchId: "A" });
  check("200", r.status === 200, r.json);
  const d = (await outcomeDoc("missed_p_missed")).data() ?? {};
  check("laterUntilMs stored as sent; the branch on screen kept", d.laterUntilMs === soon && d.branchId === "A" && d.outcome === "call_later", d);
  const l = await list(OWNER);
  check("hidden from Missed until then", !ids(l.json.groups?.missed).includes("p_missed"), ids(l.json.groups?.missed));
  const b = await say(OWNER, "p_plan", "plan", "booked");
  check("Booked: stored for the record", b.status === 200 && (await outcomeDoc("plan_p_plan")).data()?.outcome === "booked", b.json);
  const l2 = await list(OWNER);
  const card = l2.json.groups?.plan?.find((c) => c.patientId === "p_plan");
  check("Booked does not hide the card; it carries the answer", card?.answer?.outcome === "booked" && card?.answer?.byName === "Owner Tester", card);
}

console.log("the money group needs money access");
{
  const desk = await say(DESK, "p_owes", "owes", "no_answer");
  check("a desk without finance: 403", desk.status === 403, desk.json);
  check("and nothing was written", !(await outcomeDoc("owes_p_owes")).exists);
  const fin = await say(FIN, "p_owes", "owes", "no_answer");
  check("a desk with finance: 200", fin.status === 200 && (await outcomeDoc("owes_p_owes")).data()?.tries === 1, fin.json);
}

console.log("bad requests write nothing");
{
  const before = JSON.stringify(await allOutcomes());
  const logCount = (await logs()).length;
  const cases: [string, Record<string, unknown>][] = [
    ["unknown group", { clinicId: CLINIC, patientId: "p_check", group: "vip", outcome: "booked" }],
    ["unknown outcome", { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "maybe" }],
    ["no outcome", { clinicId: CLINIC, patientId: "p_check", group: "checkup" }],
    ["no patientId", { clinicId: CLINIC, group: "checkup", outcome: "booked" }],
    ["a patientId with a slash", { clinicId: CLINIC, patientId: "p_check/x/y", group: "checkup", outcome: "booked" }],
    ["call_later with no time", { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "call_later" }],
    ["call_later in the past", { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "call_later", laterUntilMs: Date.now() - 1000 }],
    ["call_later more than a year ahead", { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "call_later", laterUntilMs: Date.now() + 400 * DAY }],
    ["call_later as text", { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "call_later", laterUntilMs: String(Date.now() + DAY) }],
    ["a reason over 200 characters", { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "not_interested", reason: "x".repeat(201) }],
    ["a reason that is not text", { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "not_interested", reason: 5 }],
    ["undo that is not true", { clinicId: CLINIC, patientId: "p_check", group: "checkup", undo: "yes" }],
    ["no clinicId", { patientId: "p_check", group: "checkup", outcome: "booked" }],
  ];
  for (const [label, body] of cases) {
    const r = await answer(DESK, body);
    check(`${label}: 400`, r.status === 400, r.json);
  }
  const junk = await answer(DESK, {}, "not json");
  check("a body that is not JSON: 400", junk.status === 400, junk.json);
  const okReason = await say(DESK, "p_rebooked", "missed", "not_interested", { reason: `  ${"y".repeat(200)}  ` });
  check("a reason of exactly 200 after trimming: 200", okReason.status === 200, okReason.json);
  await answer(DESK, { clinicId: CLINIC, patientId: "p_rebooked", group: "missed", undo: true });
  check("the stored answers are unchanged", JSON.stringify(await allOutcomes()) === before, await allOutcomes());
  const extra = (await logs()).length - logCount;
  check("activity lines only for the one good answer and its undo", extra === 2, extra);
}

console.log("another clinic");
{
  const before = JSON.stringify(await allOutcomes());
  const unknown = await say(DESK, "nobody", "checkup", "no_answer");
  check("an unknown patient: 404", unknown.status === 404, unknown.json);
  const sideways = await say(DESK, "x_patient", "checkup", "no_answer");
  check("another clinic's patient id under this clinic: 404", sideways.status === 404, sideways.json);
  const other = await say(OTHER_OWNER, "p_check", "checkup", "not_interested");
  check("another clinic's owner naming this clinic: 403", other.status === 403, other.json);
  const own = await answer(OTHER_OWNER, { clinicId: OTHER_CLINIC, patientId: "p_check", group: "checkup", outcome: "not_interested" });
  check("this clinic's patient id under their own clinic: 404", own.status === 404, own.json);
  const noToken = await answer(null, { clinicId: CLINIC, patientId: "p_check", group: "checkup", outcome: "booked" });
  check("no login: 401", noToken.status === 401, noToken.json);
  const nopat = await say(NOPAT, "p_check", "checkup", "booked");
  check("no access.patients: 403", nopat.status === 403, nopat.json);
  const deskB = await say(DESK_A, "p_b", "checkup", "booked", { branchId: "B" });
  check("a desk ticked to A naming branch B: 403", deskB.status === 403, deskB.json);
  check("nothing written in this clinic", JSON.stringify(await allOutcomes()) === before, await allOutcomes());
  check("nothing written in the other clinic", (await allOutcomes(otherClinic)).length === 0, await allOutcomes(otherClinic));
}

console.log("activity log");
{
  const l = await logs();
  check("an answer leaves a line naming the patient and group", l.some((x) => x.userId === DESK && /No answer/.test(String(x.action)) && /Check Up · Check-up due/.test(String(x.details))), l.slice(0, 3));
  check("an undo leaves a line", l.some((x) => /undone/.test(String(x.action))), l.length);
}

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
for (const uid of [OWNER, DESK, FIN, DESK_A, NOPAT, PATIENT, OTHER_OWNER]) await db.collection("users").doc(uid).delete();
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
