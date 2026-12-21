/**
 * The desk app's lab route (`/api/lab/cases`, desk-website Part 4) through the real handler,
 * against the Firestore emulator: every action writes what the Lab page writes; a move the case
 * cannot make, a photo of another clinic or another case, and a Dentist's lab / price / due date
 * are refused or dropped with nothing written; two "Back at clinic" taps at once leave one Back;
 * codes count up per branch code and a remake is `-R2`; nobody outside the clinic, and nobody
 * without access.lab, writes anything; and the lab fee is in no answer.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore "npm run --silent test:lab-cases-route"
 *
 * Same harness as recallsRoute.test.mts: only the login check is stood in for. Made-up names.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-lab-cases-route";
const CLINIC = "LC1";
const OTHER_CLINIC = "LC2";
const LAPSED_CLINIC = "LC3";
const OWNER = "owner-1";
const DESK = "desk-1"; // Receptionist with access.lab
const DESK_A = "desk-a"; // Receptionist with access.lab, ticked to branch A only
const DENT = "dent-1"; // Dentist with access.lab
const NOLAB = "nolab-1"; // Assistant without access.lab
const OTHER_OWNER = "other-owner";
const LAPSED_OWNER = "lapsed-owner";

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
const { labShadePhotoPath, labSlipPhotoPath } = await import("../src/lib/storagePaths");
const route = await import("../src/app/api/lab/cases/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);
const otherClinic = db.collection("clinics").doc(OTHER_CLINIC);
const lapsedClinic = db.collection("clinics").doc(LAPSED_CLINIC);
const cases = clinic.collection("lab_cases");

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

type Reply = {
  ok?: boolean;
  code?: string;
  error?: string;
  id?: string;
  codeNumber?: number;
  request?: Record<string, unknown>;
};
/** Every answer the route gave, to prove the lab fee is in none of them. */
const answers: string[] = [];
async function post(uid: string | null, body: Record<string, unknown>, raw?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (uid) headers.authorization = `Bearer ${idToken(uid)}`;
  const res = await route.POST(
    new Request("http://localhost/api/lab/cases", { method: "POST", headers, body: raw ?? JSON.stringify(body) }),
  );
  const text = await res.text();
  answers.push(text);
  return { status: res.status, json: JSON.parse(text) as Reply, text };
}
const act = (uid: string, action: string, extra: Record<string, unknown> = {}) => post(uid, { clinicId: CLINIC, action, ...extra });
const doc = async (id: string, c = cases) => (await c.doc(id).get()).data() ?? null;
const snapshotAll = async (c = cases) =>
  JSON.stringify((await c.get()).docs.map((d) => [d.id, d.data()]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
const counters = async () => (await clinic.collection("lab_counters").doc("branches").get()).data() ?? {};
const logs = async () => (await clinic.collection("system_logs").get()).docs.map((d) => d.data());
const refusedWith = (r: { status: number; json: Reply }, status: number, code: string) =>
  r.status === status && r.json.ok === false && r.json.code === code && typeof r.json.error === "string";

// ---------------------------------------------------------------- seed

const TODAY = ymdInTimeZone(clinicTimeZone());

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
await db.recursiveDelete(lapsedClinic);
await clinic.set({ name: "Lab Route Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
await otherClinic.set({ name: "Another Clinic", status: "Active", subscriptionTier: "Premium", ownerId: OTHER_OWNER });
await lapsedClinic.set({ name: "Lapsed Clinic", status: "Expired", subscriptionTier: "Premium", ownerId: LAPSED_OWNER });
await db.collection("users").doc(OWNER).set({ name: "Owner Tester", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(DESK).set({
  name: "Desk Tester",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.patients", "access.lab"] },
});
await db.collection("users").doc(DESK_A).set({
  name: "Desk A",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.patients", "access.lab"] },
});
await db.collection("users").doc(DENT).set({
  name: "Dr Test Dentist",
  clinicRoles: { [CLINIC]: "Dentist" },
  clinicPermissions: { [CLINIC]: ["access.patients", "access.clinical", "access.lab"] },
});
await db.collection("users").doc(NOLAB).set({
  name: "No Lab",
  clinicRoles: { [CLINIC]: "Assistant" },
  clinicPermissions: { [CLINIC]: ["access.patients"] },
});
await db.collection("users").doc(OTHER_OWNER).set({ name: "Other Owner", clinicRoles: { [OTHER_CLINIC]: "Owner" } });
await db.collection("users").doc(LAPSED_OWNER).set({ name: "Lapsed Owner", clinicRoles: { [LAPSED_CLINIC]: "Owner" } });

await clinic.collection("settings").doc("locations").set({
  branches: [
    { id: "A", name: "Maadi", code: "MAD", rooms: [] },
    { id: "B", name: "Heliopolis", rooms: [] }, // no code: made from the name, HEL
  ],
});
await clinic.collection("staff").doc("desk-a-staff").set({ uid: DESK_A, name: "Desk A", role: "Receptionist", branchIds: ["A"] });
await otherClinic.collection("lab_cases").doc("x_case").set({
  code: "OTH-0001", codeNumber: 1, branchCode: "OTH", branchId: "", branchName: "", labId: "", labName: "Other Lab",
  workType: "crown", teeth: [11], agreedPrice: 900, sentVia: "driver", status: "at_lab", needsTryIn: false, events: [],
});

// Cases written before lab ids existed (name only): the route may not send them to a lab (I1).
const LEGACY = { branchCode: "MAD", branchId: "A", branchName: "Maadi", labName: "Old Lab", workType: "crown", teeth: [36], agreedPrice: 700, sentVia: "driver", needsTryIn: false };
await cases.doc("legacy_draft").set({ ...LEGACY, code: "MAD-9001", codeNumber: 9001, status: "draft", events: [] });
await cases.doc("legacy_back").set({ ...LEGACY, code: "MAD-9002", codeNumber: 9002, status: "back", sentAt: "2026-11-01", receivedAt: "2026-11-10", events: [] });
// A case back at the clinic, with its lab, for the Dentist's one move (I2).
await cases.doc("dent_back").set({ ...LEGACY, labId: "lab-1", labName: "Nile Dental Lab", code: "MAD-9003", codeNumber: 9003, status: "back", sentAt: "2026-11-01", receivedAt: "2026-11-10", events: [] });
await cases.doc("dent_atlab").set({ ...LEGACY, labId: "lab-1", labName: "Nile Dental Lab", code: "MAD-9004", codeNumber: 9004, status: "at_lab", sentAt: "2026-11-01", events: [] });

const CROWN = {
  workType: "crown",
  labId: "lab-1",
  labName: "Nile Dental Lab",
  teeth: [11, 21],
  units: 2,
  bodyShade: "A2",
  agreedPrice: 1500,
  dueDate: "2027-01-20",
  patientId: "pat-1",
  patientName: "Mona Testcase",
  patientFirstName: "Mona",
  doctorName: "Dr Sample",
  needsTryIn: true,
};

// ---------------------------------------------------------------- who

console.log("who may write");
{
  const before = await snapshotAll();
  const noToken = await post(null, { clinicId: CLINIC, action: "create", branchId: "A", case: { ...CROWN, status: "at_lab" } });
  check("no login: 401", noToken.status === 401, noToken.json);
  const nolab = await act(NOLAB, "create", { branchId: "A", case: { ...CROWN, status: "at_lab" } });
  check("no access.lab: 403", nolab.status === 403, nolab.json);
  const other = await act(OTHER_OWNER, "create", { branchId: "A", case: { ...CROWN, status: "at_lab" } });
  check("another clinic's owner naming this clinic: 403", other.status === 403, other.json);
  const lapsed = await post(LAPSED_OWNER, { clinicId: LAPSED_CLINIC, action: "create", case: { ...CROWN, status: "at_lab" } });
  check("a lapsed clinic may not write: 403", lapsed.status === 403, lapsed.json);
  const noClinic = await post(OWNER, { action: "create", branchId: "A", case: { ...CROWN, status: "at_lab" } });
  check("no clinicId: 400", noClinic.status === 400 && noClinic.json.code === "BAD_BODY", noClinic.json);
  const badJson = await post(OWNER, {}, "{not json");
  check("a body that is not JSON: 400 BAD_BODY", refusedWith(badJson, 400, "BAD_BODY"), badJson.json);
  for (const action of ["advance", "update", "ask_change", "decide_change", "photo", "remake"]) {
    const noCase = await act(OWNER, action, { next: "back", patch: { notes: "x" }, text: "x", requestId: "r", decision: "done", kind: "slip", path: "p", url: "https://x.test/a.jpg", fault: "lab" });
    check(`${action} with no caseId: 400 BAD_BODY`, refusedWith(noCase, 400, "BAD_BODY"), noCase.json);
  }
  const unknown = await act(OWNER, "delete", { caseId: "x" });
  check("an unknown action: 400 BAD_BODY", refusedWith(unknown, 400, "BAD_BODY"), unknown.json);
  check("nothing written in this clinic", (await snapshotAll()) === before);
  check("nothing written in the lapsed clinic", (await lapsedClinic.collection("lab_cases").get()).empty);
}

// ---------------------------------------------------------------- create

let sentId = "";
let draftId = "";
console.log("create: send a case, codes per branch code");
{
  const sent = await act(DESK, "create", { branchId: "A", case: { ...CROWN, status: "at_lab" } });
  check("sent straight to the lab: 200", sent.status === 200 && sent.json.ok === true, sent.json);
  check("code MAD-0001, number 1", sent.json.code === "MAD-0001" && sent.json.codeNumber === 1, sent.json);
  sentId = sent.json.id || "";
  const d = await doc(sentId);
  check("written at the lab, sent today", d?.status === "at_lab" && d?.sentAt === TODAY, d);
  check("branch stamped from settings", d?.branchId === "A" && d?.branchName === "Maadi" && d?.branchCode === "MAD", d);
  check("the fee, lab and due date are written", d?.agreedPrice === 1500 && d?.labName === "Nile Dental Lab" && d?.dueDate === "2027-01-20", d);
  check("one event, by the caller's name from the server", Array.isArray(d?.events) && d.events.length === 1 && d.events[0].status === "at_lab" && d.events[0].by === "Desk Tester", d?.events);
  check("createdBy is the caller's own name", d?.createdBy === "Desk Tester", d?.createdBy);
  check("teeth, units, try-in kept in their types", JSON.stringify(d?.teeth) === "[11,21]" && d?.units === 2 && d?.needsTryIn === true, d);
  check("a server timestamp", Boolean(d?.createdAtServer), d?.createdAtServer);

  const dated = await act(DESK, "create", { branchId: "A", date: "2026-12-01", case: { ...CROWN, status: "at_lab" } });
  check("second in A: MAD-0002", dated.json.code === "MAD-0002" && dated.json.codeNumber === 2, dated.json);
  check("the caller's sent day is kept", (await doc(dated.json.id || ""))?.sentAt === "2026-12-01");

  const b = await act(OWNER, "create", { branchId: "B", case: { ...CROWN, status: "draft", needsTryIn: false } });
  check("branch B without a code: HEL-0001", b.status === 200 && b.json.code === "HEL-0001" && b.json.codeNumber === 1, b.json);
  draftId = b.json.id || "";
  const bd = await doc(draftId);
  check("a draft is not sent", bd?.status === "draft" && !("sentAt" in (bd ?? {})), bd);
  const c = await counters();
  check("the counter holds MAD 2 and HEL 1", c.MAD === 2 && c.HEL === 1, c);
}

console.log("create: refusals write nothing");
{
  const before = await snapshotAll();
  const beforeCounters = JSON.stringify(await counters());
  const noLabSent = await act(DESK, "create", { branchId: "A", case: { ...CROWN, labId: "", labName: "", status: "at_lab" } });
  check("sent with no lab: 409 NO_LAB", refusedWith(noLabSent, 409, "NO_LAB"), noLabSent.json);
  const nameOnly = await act(DESK, "create", { branchId: "A", case: { ...CROWN, labId: "", status: "at_lab" } });
  check("sent with a lab name but no lab id: 409 NO_LAB (I1)", refusedWith(nameOnly, 409, "NO_LAB"), nameOnly.json);
  const draftNameOnly = await act(DESK, "create", { branchId: "A", case: { ...CROWN, labId: undefined, status: "draft" } });
  check("a draft with a lab name but no lab id: 409 NO_LAB", refusedWith(draftNameOnly, 409, "NO_LAB"), draftNameOnly.json);
  const noLabDraft = await act(DESK, "create", { branchId: "A", case: { ...CROWN, labId: "", labName: "", status: "draft" } });
  check("a draft with no lab: 409 NO_LAB (as the case window)", refusedWith(noLabDraft, 409, "NO_LAB"), noLabDraft.json);
  const fitted = await act(DESK, "create", { branchId: "A", case: { ...CROWN, status: "fitted" } });
  check("created as fitted: 409 BAD_MOVE", refusedWith(fitted, 409, "BAD_MOVE"), fitted.json);
  const cases400: Array<[string, Record<string, unknown>]> = [
    ["teeth as text", { teeth: "11,21" }],
    ["teeth with a word", { teeth: [11, "x"] }],
    ["units 0 on a new case", { units: 0 }],
    ["units 1.5", { units: 1.5 }],
    ["units as text", { units: "2" }],
    ["a lab name that is a number", { labName: 123 }],
    ["notes that are not text", { notes: { x: 1 } }],
    ["a patient name that is a number", { patientName: 5 }],
    ["sent by plane", { sentVia: "plane" }],
    ["an unknown bridge kind", { bridgeKind: "floating" }],
    ["due date not yyyy-mm-dd", { dueDate: "20/01/2027" }],
    ["patientId a number", { patientId: 5 }],
    ["patientId a path", { patientId: "a/b" }],
    ["price as words", { agreedPrice: "fifteen hundred" }],
    ["a negative price", { agreedPrice: -5 }],
    ["no work type", { workType: "" }],
    ["no status", { status: undefined }],
  ];
  for (const [label, bad] of cases400) {
    const r = await act(DESK, "create", { branchId: "A", case: { ...CROWN, status: "at_lab", ...bad } });
    check(`${label}: 400 BAD_BODY`, refusedWith(r, 400, "BAD_BODY"), r.json);
  }
  const noCase = await act(DESK, "create", { branchId: "A" });
  check("no case: 400", refusedWith(noCase, 400, "BAD_BODY"), noCase.json);
  const badDay = await act(DESK, "create", { branchId: "A", date: "tomorrow", case: { ...CROWN, status: "at_lab" } });
  check("a sent day that is not a day: 400", refusedWith(badDay, 400, "BAD_BODY"), badDay.json);
  const noBranch = await act(DESK, "create", { case: { ...CROWN, status: "at_lab" } });
  check("no branch in a clinic with branches: 400 branch_required", noBranch.status === 400 && noBranch.json.code === "branch_required", noBranch.json);
  const unknownBranch = await act(DESK, "create", { branchId: "Z", case: { ...CROWN, status: "at_lab" } });
  check("an unknown branch: 400", unknownBranch.status === 400, unknownBranch.json);
  const deskAB = await act(DESK_A, "create", { branchId: "B", case: { ...CROWN, status: "at_lab" } });
  check("a desk ticked to A naming branch B: 403 branch_forbidden", deskAB.status === 403 && deskAB.json.code === "branch_forbidden", deskAB.json);
  check("no case written", (await snapshotAll()) === before);
  check("no number taken", JSON.stringify(await counters()) === beforeCounters, await counters());
  const deskAA = await act(DESK_A, "create", { branchId: "A", case: { ...CROWN, status: "draft" } });
  check("a desk ticked to A may send in A", deskAA.status === 200 && deskAA.json.code === "MAD-0003", deskAA.json);
}

let requestedId = "";
console.log("create: a Dentist's order is clinical only (Review Focus 3)");
{
  const r = await act(DENT, "create", {
    branchId: "A",
    date: "2026-12-02",
    case: { ...CROWN, sentVia: "digital", sentAt: "2026-12-02", status: "at_lab", notes: "Match the neighbour" },
  });
  check("200, with a code", r.status === 200 && r.json.code === "MAD-0004", r.json);
  requestedId = r.json.id || "";
  const d = await doc(requestedId);
  check("goes to the desk as requested, whatever was asked", d?.status === "requested", d?.status);
  check("no lab written", !("labId" in (d ?? {})) && !("labName" in (d ?? {})), d);
  check("no due date, no sent day", !("dueDate" in (d ?? {})) && !("sentAt" in (d ?? {})), d);
  check("the fee is 0, never the dentist's number", d?.agreedPrice === 0, d?.agreedPrice);
  check("sent by driver (the default), not the dentist's choice", d?.sentVia === "driver", d?.sentVia);
  check("the clinical fields are kept", d?.bodyShade === "A2" && d?.notes === "Match the neighbour" && JSON.stringify(d?.teeth) === "[11,21]", d);
  const junkPrice = await act(DENT, "create", { branchId: "A", case: { ...CROWN, agreedPrice: "lots", status: "draft" } });
  check("a dentist's junk price is dropped, not a refusal", junkPrice.status === 200 && (await doc(junkPrice.json.id || ""))?.agreedPrice === 0, junkPrice.json);
}

// ---------------------------------------------------------------- advance

console.log("advance (Review Focus 1)");
{
  const before = JSON.stringify(await doc(sentId));
  const skip = await act(DESK, "advance", { caseId: sentId, next: "fitted" });
  check("at the lab, try-in needed, straight to fitted: 409 BAD_MOVE", refusedWith(skip, 409, "BAD_MOVE"), skip.json);
  const junk = await act(DESK, "advance", { caseId: sentId, next: "teleported" });
  check("an unknown stage: 409 BAD_MOVE", refusedWith(junk, 409, "BAD_MOVE"), junk.json);
  const same = await act(DESK, "advance", { caseId: sentId, next: "at_lab" });
  check("the same stage again: 409 BAD_MOVE", refusedWith(same, 409, "BAD_MOVE"), same.json);
  check("nothing written", JSON.stringify(await doc(sentId)) === before);
  const missing = await act(DESK, "advance", { caseId: "nope", next: "back" });
  check("an unknown case: 404 NOT_FOUND", refusedWith(missing, 404, "NOT_FOUND"), missing.json);
  const sideways = await act(DESK, "advance", { caseId: "x_case", next: "back" });
  check("another clinic's case id under this clinic: 404", refusedWith(sideways, 404, "NOT_FOUND"), sideways.json);
  const theirs = await post(OTHER_OWNER, { clinicId: OTHER_CLINIC, action: "advance", caseId: sentId, next: "back" });
  check("this clinic's case id under their own clinic: 404", refusedWith(theirs, 404, "NOT_FOUND"), theirs.json);
  check("the other clinic's case untouched", (await doc("x_case", otherClinic.collection("lab_cases")))?.status === "at_lab");
  const noNext = await act(DESK, "advance", { caseId: sentId });
  check("no next stage: 400", refusedWith(noNext, 400, "BAD_BODY"), noNext.json);

  const tryin = await act(DESK, "advance", { caseId: sentId, next: "tryin_back", note: "  try-in looks fine  ", date: "2026-12-05" });
  check("at the lab → try-in back: 200", tryin.status === 200 && tryin.json.id === sentId && tryin.json.code === "MAD-0001", tryin.json);
  const d = await doc(sentId);
  check("the event carries the note and the caller", d?.events?.length === 2 && d.events[1].status === "tryin_back" && d.events[1].note === "try-in looks fine" && d.events[1].by === "Desk Tester", d?.events);

  const sendDraft = await act(DESK, "advance", { caseId: draftId, next: "at_lab", date: "2026-12-06" });
  check("a draft is sent: 200", sendDraft.status === 200, sendDraft.json);
  check("sending stamps the sent day", (await doc(draftId))?.sentAt === "2026-12-06");
  const noLab = await act(DESK, "advance", { caseId: requestedId, next: "at_lab" });
  check("a desk order with no lab cannot be sent: 409 NO_LAB", refusedWith(noLab, 409, "NO_LAB"), noLab.json);
  const legacyBefore = JSON.stringify([await doc("legacy_draft"), await doc("legacy_back")]);
  const legacySend = await act(DESK, "advance", { caseId: "legacy_draft", next: "at_lab" });
  check("a case with a lab name but no lab id cannot be sent: 409 NO_LAB (I1)", refusedWith(legacySend, 409, "NO_LAB"), legacySend.json);
  const legacyReturn = await act(DESK, "advance", { caseId: "legacy_back", next: "returned_to_lab" });
  check("nor sent back to the lab: 409 NO_LAB", refusedWith(legacyReturn, 409, "NO_LAB"), legacyReturn.json);
  check("nothing written on either", JSON.stringify([await doc("legacy_draft"), await doc("legacy_back")]) === legacyBefore);
  const legacyRemake = await act(DESK, "remake", { caseId: "legacy_back", fault: "lab" });
  check("nor remade (a remake goes to the lab): 409 NO_LAB", refusedWith(legacyRemake, 409, "NO_LAB"), legacyRemake.json);
}

console.log("advance: a Dentist only marks Fitted (I2)");
{
  const before = JSON.stringify([await doc("dent_atlab"), await doc("dent_back"), await doc("legacy_draft")]);
  const moves: Array<[string, string, string]> = [
    ["at the lab → back", "dent_atlab", "back"],
    ["at the lab → cancelled", "dent_atlab", "cancelled"],
    ["at the lab → fitted (also a bad move)", "dent_atlab", "fitted"],
    ["back → back to the lab", "dent_back", "returned_to_lab"],
    ["a draft → at the lab", "legacy_draft", "at_lab"],
    ["a draft → cancelled", "legacy_draft", "cancelled"],
  ];
  for (const [label, id, next] of moves) {
    const r = await act(DENT, "advance", { caseId: id, next });
    check(`a Dentist: ${label}: 403 DESK_ONLY`, refusedWith(r, 403, "DESK_ONLY"), r.json);
  }
  check("nothing written", JSON.stringify([await doc("dent_atlab"), await doc("dent_back"), await doc("legacy_draft")]) === before);
  const fit = await act(DENT, "advance", { caseId: "dent_back", next: "fitted", date: "2026-12-11" });
  check("a Dentist: back → fitted: 200", fit.status === 200 && fit.json.code === "MAD-9003", fit.json);
  const fd = await doc("dent_back");
  check("fitted that day, signed by the dentist, received day kept", fd?.status === "fitted" && fd?.fittedAt === "2026-12-11" && fd?.receivedAt === "2026-11-10" && fd?.events?.at(-1)?.by === "Dr Test Dentist", fd);
  const missing = await act(DENT, "advance", { caseId: "nope", next: "fitted" });
  check("a Dentist on an unknown case: 404", refusedWith(missing, 404, "NOT_FOUND"), missing.json);
}

console.log("from cancelled: only Reopen");
{
  const cancel = await act(DESK, "advance", { caseId: requestedId, next: "cancelled" });
  check("cancel a desk order: 200", cancel.status === 200, cancel.json);
  const before = JSON.stringify(await doc(requestedId));
  for (const next of ["at_lab", "back", "fitted", "requested"]) {
    const r = await act(DESK, "advance", { caseId: requestedId, next });
    check(`cancelled → ${next}: 409 BAD_MOVE`, refusedWith(r, 409, "BAD_MOVE"), r.json);
  }
  check("nothing written", JSON.stringify(await doc(requestedId)) === before);
  const reopen = await act(DESK, "advance", { caseId: requestedId, next: "draft" });
  check("cancelled → draft (Reopen, as the Lab page): 200", reopen.status === 200, reopen.json);
}

console.log("two Back taps at once (Review Focus 2)");
{
  const [one, two] = await Promise.all([
    act(DESK, "advance", { caseId: draftId, next: "back", date: "2026-12-08" }),
    act(OWNER, "advance", { caseId: draftId, next: "back", date: "2026-12-09" }),
  ]);
  const statuses = [one.status, two.status].sort();
  check("one is taken, the other refused as a bad move (it is already back)", JSON.stringify(statuses) === "[200,409]", [one.json, two.json]);
  const d = await doc(draftId);
  const backs = (d?.events ?? []).filter((e: { status: string }) => e.status === "back");
  check("exactly one Back event", backs.length === 1, d?.events);
  const winnerDay = one.status === 200 ? "2026-12-08" : "2026-12-09";
  check("receivedAt is the winner's day", d?.receivedAt === winnerDay, d?.receivedAt);
  const out = await act(DESK, "advance", { caseId: draftId, next: "returned_to_lab", date: "2026-12-10" });
  const back = await act(DESK, "advance", { caseId: draftId, next: "back", date: "2026-12-11" });
  check("back to the lab and back again: 200 twice", out.status === 200 && back.status === 200, [out.json, back.json]);
  const again = await doc(draftId);
  check("receivedAt keeps the first day", again?.receivedAt === winnerDay, again?.receivedAt);
  check("sentAt keeps the first day too", again?.sentAt === "2026-12-06", again?.sentAt);
  check("two Back events now", (again?.events ?? []).filter((e: { status: string }) => e.status === "back").length === 2);
}

// ---------------------------------------------------------------- update

console.log("update: the desk edits details");
{
  const r = await act(DESK, "update", {
    caseId: draftId,
    patch: { agreedPrice: 1750, notes: "Rush", status: "fitted", code: "HACK-1", events: [], units: 3 },
    cleared: ["bodyShade", "status", "labName"],
  });
  check("200", r.status === 200 && r.json.id === draftId, r.json);
  const d = await doc(draftId);
  check("the fee, notes and units are written", d?.agreedPrice === 1750 && d?.notes === "Rush" && d?.units === 3, d);
  check("a cleared shade is written empty", d?.bodyShade === "", d?.bodyShade);
  check("status, code and history are not touched by an edit", d?.status === "back" && d?.code === "HEL-0001" && (d?.events ?? []).length >= 4, d);
  check("the lab cannot be cleared", d?.labName === "Nile Dental Lab", d?.labName);

  const before = JSON.stringify(await doc(draftId));
  const onlyStatus = await act(DESK, "update", { caseId: draftId, patch: { status: "fitted" } });
  check("an edit of the status alone: 400 EMPTY", refusedWith(onlyStatus, 400, "EMPTY"), onlyStatus.json);
  const badUnits = await act(DESK, "update", { caseId: draftId, patch: { units: 1.5 } });
  check("units 1.5: 400 BAD_BODY", refusedWith(badUnits, 400, "BAD_BODY"), badUnits.json);
  const negUnits = await act(DESK, "update", { caseId: draftId, patch: { units: -1 } });
  check("units -1: 400 BAD_BODY", refusedWith(negUnits, 400, "BAD_BODY"), negUnits.json);
  const badText = await act(DESK, "update", { caseId: draftId, patch: { notes: ["x"] } });
  check("notes that are not text: 400 BAD_BODY, not dropped", refusedWith(badText, 400, "BAD_BODY"), badText.json);
  const badVia = await act(DESK, "update", { caseId: draftId, patch: { sentVia: "pigeon" } });
  check("sent by pigeon: 400 BAD_BODY", refusedWith(badVia, 400, "BAD_BODY"), badVia.json);
  const badTeeth = await act(DESK, "update", { caseId: draftId, patch: { teeth: "11" } });
  check("teeth as text: 400 BAD_BODY", refusedWith(badTeeth, 400, "BAD_BODY"), badTeeth.json);
  const badDue = await act(DESK, "update", { caseId: draftId, patch: { dueDate: "soon" } });
  check("a due date that is not a day: 400 BAD_BODY", refusedWith(badDue, 400, "BAD_BODY"), badDue.json);
  const badPrice = await act(DESK, "update", { caseId: draftId, patch: { agreedPrice: "1,200" } });
  check("a price with a comma: 400 BAD_BODY, the fee kept", refusedWith(badPrice, 400, "BAD_BODY"), badPrice.json);
  const badCleared = await act(DESK, "update", { caseId: draftId, patch: { notes: "x" }, cleared: "notes" });
  check("cleared not a list: 400", refusedWith(badCleared, 400, "BAD_BODY"), badCleared.json);
  const noPatch = await act(DESK, "update", { caseId: draftId });
  check("no patch: 400", refusedWith(noPatch, 400, "BAD_BODY"), noPatch.json);
  check("nothing written", JSON.stringify(await doc(draftId)) === before);
  const missing = await act(DESK, "update", { caseId: "nope", patch: { notes: "x" } });
  check("an unknown case: 404", refusedWith(missing, 404, "NOT_FOUND"), missing.json);
  const sideways = await act(DESK, "update", { caseId: "x_case", patch: { agreedPrice: 1 } });
  check("another clinic's case: 404, theirs untouched", refusedWith(sideways, 404, "NOT_FOUND") && (await doc("x_case", otherClinic.collection("lab_cases")))?.agreedPrice === 900, sideways.json);
  const zero = await act(DESK, "update", { caseId: draftId, patch: { units: 0 } });
  check("units 0 clears the count, as the case window: 200", zero.status === 200 && (await doc(draftId))?.units === 0, zero.json);
}

console.log("update: a Dentist (Review Focus 3)");
{
  // The reopened desk order is a draft now, not at the lab.
  const before = await doc(requestedId);
  const r = await act(DENT, "update", {
    caseId: requestedId,
    patch: { agreedPrice: 1, labId: "evil-lab", labName: "Evil Lab", dueDate: "2027-02-02", sentVia: "digital", notes: "Shade A3 please", bodyShade: "A3" },
    cleared: ["dueDate", "gumShade"],
  });
  check("200", r.status === 200, r.json);
  const d = await doc(requestedId);
  check("the clinical fields are written", d?.notes === "Shade A3 please" && d?.bodyShade === "A3" && d?.gumShade === "", d);
  check("the fee is not written", d?.agreedPrice === before?.agreedPrice, [before?.agreedPrice, d?.agreedPrice]);
  check("the lab is not written", !("labId" in (d ?? {})) && !("labName" in (d ?? {})), d);
  check("the due date is neither written nor cleared", !("dueDate" in (d ?? {})), d?.dueDate);
  check("how the work travels is not written", d?.sentVia === "driver", d?.sentVia);
  const onlyDesk = await act(DENT, "update", { caseId: requestedId, patch: { agreedPrice: 5, labName: "Evil Lab" } });
  check("an edit of desk fields only: 400 EMPTY, nothing written", refusedWith(onlyDesk, 400, "EMPTY"), onlyDesk.json);

  // sentId is back for try-in (tryin_back), not at the lab.
  const tryinEdit = await act(DENT, "update", { caseId: sentId, patch: { notes: "Tighter contact" } });
  check("a case back for try-in may be edited by a Dentist", tryinEdit.status === 200, tryinEdit.json);
  const out = await act(DESK, "advance", { caseId: sentId, next: "returned_to_lab" });
  check("back to the lab: 200", out.status === 200, out.json);
  const frozen = JSON.stringify(await doc(sentId));
  const atLab = await act(DENT, "update", { caseId: sentId, patch: { notes: "Change the shade" } });
  check("at the lab a Dentist's edit: 409 AT_LAB_ASK_CHANGE", refusedWith(atLab, 409, "AT_LAB_ASK_CHANGE"), atLab.json);
  check("nothing written", JSON.stringify(await doc(sentId)) === frozen);
  const deskAtLab = await act(DESK, "update", { caseId: sentId, patch: { dueDate: "2027-01-25" } });
  check("the desk may still edit a case at the lab", deskAtLab.status === 200 && (await doc(sentId))?.dueDate === "2027-01-25", deskAtLab.json);
}

// ---------------------------------------------------------------- change requests

let requestId = "";
console.log("ask_change / decide_change");
{
  const ask = await act(DENT, "ask_change", { caseId: sentId, text: "  Please make it shade A3  " });
  check("a Dentist asks while at the lab: 200", ask.status === 200 && ask.json.ok === true, ask.json);
  requestId = String(ask.json.request?.id || "");
  check("the request comes back pending, signed by the server", ask.json.request?.status === "pending" && ask.json.request?.byName === "Dr Test Dentist" && ask.json.request?.byUid === DENT && ask.json.request?.text === "Please make it shade A3", ask.json.request);
  const stored = await doc(sentId);
  check("stored on the case", (stored?.changeRequests ?? []).some((c: { id: string }) => c.id === requestId), stored?.changeRequests);
  const empty = await act(DENT, "ask_change", { caseId: sentId, text: "   " });
  check("an empty request: 400 EMPTY", refusedWith(empty, 400, "EMPTY"), empty.json);
  const notAtLab = await act(DENT, "ask_change", { caseId: draftId, text: "Change it" });
  check("a case not at the lab: 409 NOT_AT_LAB", refusedWith(notAtLab, 409, "NOT_AT_LAB"), notAtLab.json);
  const noText = await act(DENT, "ask_change", { caseId: sentId });
  check("no text: 400", refusedWith(noText, 400, "BAD_BODY"), noText.json);

  const before = JSON.stringify(await doc(sentId));
  const dentDecides = await act(DENT, "decide_change", { caseId: sentId, requestId, decision: "done" });
  check("a Dentist may not answer: 403 DESK_ONLY", refusedWith(dentDecides, 403, "DESK_ONLY"), dentDecides.json);
  const badDecision = await act(DESK, "decide_change", { caseId: sentId, requestId, decision: "maybe" });
  check("an unknown answer: 400", refusedWith(badDecision, 400, "BAD_BODY"), badDecision.json);
  check("nothing written", JSON.stringify(await doc(sentId)) === before);
  const done = await act(DESK, "decide_change", { caseId: sentId, requestId, decision: "done" });
  check("the desk answers done: 200", done.status === 200 && done.json.request?.status === "done" && done.json.request?.decidedByName === "Desk Tester", done.json);
  const twice = await act(DESK, "decide_change", { caseId: sentId, requestId, decision: "declined" });
  check("answered twice: 409 NOT_PENDING", refusedWith(twice, 409, "NOT_PENDING"), twice.json);
  const ghost = await act(DESK, "decide_change", { caseId: sentId, requestId: "cr-none", decision: "done" });
  check("an unknown request: 409 NOT_PENDING", refusedWith(ghost, 409, "NOT_PENDING"), ghost.json);
}

// ---------------------------------------------------------------- photos

console.log("photo (Review Focus 4)");
{
  // requestedId is a draft again (reopened): the shade photo is still allowed.
  const draftShade = labShadePhotoPath(CLINIC, requestedId, 1765400000000, "jpg");
  const shade = await act(DENT, "photo", { caseId: requestedId, kind: "shade", path: draftShade, url: "https://storage.example.test/shade.jpg" });
  check("a shade photo on a draft, in this case's folder: 200", shade.status === 200, shade.json);
  const d = await doc(requestedId);
  check("shadePhoto written with path, url, day and name", d?.shadePhoto?.path === draftShade && d?.shadePhoto?.url === "https://storage.example.test/shade.jpg" && Boolean(d?.shadePhoto?.at) && d?.shadePhoto?.byName === "Dr Test Dentist", d?.shadePhoto);

  const shadePath = labShadePhotoPath(CLINIC, sentId, 1765400000000, "jpg");
  const slipPath = labSlipPhotoPath(CLINIC, sentId, 1765400000001, "png");
  const lockedBefore = JSON.stringify(await doc(sentId));
  const locked = await act(DESK, "photo", { caseId: sentId, kind: "shade", path: shadePath, url: "https://storage.example.test/shade.jpg" });
  check("a shade photo once the order has left: 409 PHOTO_LOCKED", refusedWith(locked, 409, "PHOTO_LOCKED"), locked.json);
  const dentSlip = await act(DENT, "photo", { caseId: sentId, kind: "slip", path: slipPath, url: "https://storage.example.test/slip.png" });
  check("a Dentist's slip photo: 403 DESK_ONLY", refusedWith(dentSlip, 403, "DESK_ONLY"), dentSlip.json);
  check("nothing written", JSON.stringify(await doc(sentId)) === lockedBefore);
  const slip = await act(DESK, "photo", { caseId: sentId, kind: "slip", path: slipPath, url: "https://storage.example.test/slip.png" });
  check("the desk's slip photo at any stage: 200, kept as slipPhoto", slip.status === 200 && (await doc(sentId))?.slipPhoto?.path === slipPath && (await doc(sentId))?.slipPhoto?.byName === "Desk Tester", slip.json);

  const before = JSON.stringify(await doc(sentId));
  const bad: Array<[string, Record<string, unknown>]> = [
    ["another clinic's folder", { kind: "shade", path: labShadePhotoPath(OTHER_CLINIC, sentId, 1765400000002) }],
    ["another case's folder", { kind: "shade", path: labShadePhotoPath(CLINIC, draftId, 1765400000003) }],
    ["a slip path sent as a shade", { kind: "shade", path: slipPath }],
    ["a path climbing out", { kind: "shade", path: `clinics/${CLINIC}/lab/${sentId}/../../${OTHER_CLINIC}/shade-1.jpg` }],
    ["a sub-folder", { kind: "slip", path: `clinics/${CLINIC}/lab/${sentId}/x/slip-1.jpg` }],
    ["no path", { kind: "shade", path: "" }],
    ["an http link", { kind: "shade", path: shadePath, url: "http://storage.example.test/shade.jpg" }],
  ];
  for (const [label, extra] of bad) {
    const r = await act(DESK, "photo", { caseId: sentId, url: "https://storage.example.test/x.jpg", ...extra });
    check(`${label}: 400 BAD_PATH`, refusedWith(r, 400, "BAD_PATH"), r.json);
  }
  const kind = await act(DESK, "photo", { caseId: sentId, kind: "xray", path: shadePath, url: "https://storage.example.test/x.jpg" });
  check("an unknown kind: 400", refusedWith(kind, 400, "BAD_BODY"), kind.json);
  check("nothing written", JSON.stringify(await doc(sentId)) === before);
  const missing = await act(DESK, "photo", { caseId: "nope", kind: "shade", path: labShadePhotoPath(CLINIC, "nope", 1), url: "https://storage.example.test/x.jpg" });
  check("an unknown case: 404", refusedWith(missing, 404, "NOT_FOUND"), missing.json);
}

// ---------------------------------------------------------------- remake

console.log("remake");
{
  const original = JSON.stringify(await doc(draftId)); // HEL-0001, back at the clinic
  const dent = await act(DENT, "remake", { caseId: draftId, fault: "lab", reason: "Open margin" });
  check("a Dentist may not raise a remake: 403 DESK_ONLY", refusedWith(dent, 403, "DESK_ONLY"), dent.json);
  const badFault = await act(DESK, "remake", { caseId: draftId, fault: "gremlins" });
  check("an unknown fault: 400", refusedWith(badFault, 400, "BAD_BODY"), badFault.json);
  const badPrice = await act(DESK, "remake", { caseId: draftId, fault: "lab", agreedPrice: "free" });
  check("a junk price: 400", refusedWith(badPrice, 400, "BAD_BODY"), badPrice.json);
  const fromDraft = await act(DESK, "remake", { caseId: requestedId, fault: "lab" });
  check("a remake of a draft: 409 BAD_MOVE", refusedWith(fromDraft, 409, "BAD_MOVE"), fromDraft.json);
  const missing = await act(DESK, "remake", { caseId: "nope", fault: "lab" });
  check("a remake of an unknown case: 404", refusedWith(missing, 404, "NOT_FOUND"), missing.json);

  const r2 = await act(DESK, "remake", { caseId: draftId, fault: "lab", reason: "Open margin", agreedPrice: 0, date: "2026-12-11" });
  check("a remake: 200, code HEL-0002-R2", r2.status === 200 && r2.json.code === "HEL-0002-R2" && r2.json.codeNumber === 2, r2.json);
  const made = await doc(r2.json.id || "");
  check("the remake points back and is at the lab, sent that day", made?.remakeOfId === draftId && made?.remakeOfCode === "HEL-0001" && made?.remakeRound === 2 && made?.status === "at_lab" && made?.sentAt === "2026-12-11", made);
  check("the lab's own remake costs 0 (a real answer)", made?.agreedPrice === 0 && made?.remakeFault === "lab" && made?.remakeReason === "Open margin", made);
  check("the original is untouched", JSON.stringify(await doc(draftId)) === original);
  const r3 = await act(OWNER, "remake", { caseId: r2.json.id, fault: "clinic", agreedPrice: 600 });
  check("a remake of the remake: -R3", r3.status === 200 && /^HEL-0003-R3$/.test(r3.json.code || ""), r3.json);
  check("the clinic pays for its own fault", (await doc(r3.json.id || ""))?.agreedPrice === 600);
  check("the HEL counter moved on, MAD untouched", (await counters()).HEL === 3 && (await counters()).MAD === 5, await counters());
}

// ---------------------------------------------------------------- an order with no branch

console.log("create: an order to the desk that names no branch (the phone)");
{
  await clinic.collection("patients").doc("pat-b").set({ name: "Branch B Patient", branchId: "B" });
  const dent = await act(DENT, "create", { case: { ...CROWN, patientId: "pat-b", status: "requested" } });
  const d = await doc(dent.json.id || "none");
  check("a dentist's order with no branch: 200", dent.status === 200 && d?.status === "requested", dent.json);
  check("it takes the patient's branch", d?.branchId === "B" && d?.branchName === "Heliopolis" && d?.branchCode === "HEL", d);
  const owner = await act(OWNER, "create", { case: { workType: "crown", teeth: [46], units: 1, patientId: "pat-nowhere", patientName: "No Branch", status: "requested" } });
  const o = await doc(owner.json.id || "none");
  check("an owner's order to the desk, patient with no branch: the clinic's first", owner.status === 200 && o?.branchId === "A" && o?.status === "requested", owner.json);
  const ticked = await act(DESK_A, "create", { case: { workType: "crown", teeth: [46], units: 1, patientId: "pat-b", patientName: "Branch B Patient", status: "requested" } });
  const tk = await doc(ticked.json.id || "none");
  check("someone ticked to A only never writes into B: the order lands in A", ticked.status === 200 && tk?.branchId === "A", ticked.json);
  for (const status of ["at_lab", "draft"]) {
    const sent = await act(DESK, "create", { case: { ...CROWN, status } });
    check(`a desk ${status} with no branch is still refused`, sent.status === 400 && sent.json.code === "branch_required", sent.json);
  }
}

// ---------------------------------------------------------------- the lab fee

console.log("the lab fee is in no answer");
{
  // A refusal may NAME the field ("agreedPrice must be a number"); no answer may CARRY it.
  const carries = (v: unknown): boolean =>
    Array.isArray(v) ? v.some(carries) : v !== null && typeof v === "object" ? Object.entries(v).some(([k, x]) => k === "agreedPrice" || carries(x)) : false;
  const carrying = answers.find((t) => carries(JSON.parse(t)));
  check(`no answer (${answers.length}) carries an agreedPrice key`, !carrying, carrying);
  check("no answer carries 1500 or 1750", answers.every((t) => !t.includes("1500") && !t.includes("1750")));
}

console.log("activity log");
{
  const l = await logs();
  check("a send leaves a line with its code", l.some((x) => x.userId === DESK && x.action === "Lab case sent" && x.details === "MAD-0001" && x.module === "clinical"), l.slice(0, 3));
  check("a dentist's order leaves a line", l.some((x) => x.userId === DENT && x.action === "Lab order sent to the desk"));
  check("a move leaves a line naming both stages", l.some((x) => x.action === "Lab case moved" && /At lab → Try-in back/.test(String(x.details))));
  check("a remake leaves a line", l.some((x) => x.action === "Lab remake raised" && x.details === "HEL-0002-R2"));
  check("no line mentions the fee", l.every((x) => !/1500|1750|agreedPrice/.test(`${x.action} ${x.details}`)));
}

await db.recursiveDelete(clinic);
await db.recursiveDelete(otherClinic);
await db.recursiveDelete(lapsedClinic);
for (const uid of [OWNER, DESK, DESK_A, DENT, NOLAB, OTHER_OWNER, LAPSED_OWNER]) await db.collection("users").doc(uid).delete();
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
