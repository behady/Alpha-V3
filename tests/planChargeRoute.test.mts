/**
 * Dentist web part 8: plan jobs are charged ONCE, through the real save door
 * (/api/clinical/procedures), against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:plan-charge-route"
 *
 * Owner, 2026-12-09 (final): a job is charged ONLY by Start or by Charge, never twice. Old records
 * are not affected: a request without `plan` writes exactly what it always wrote (the existing route
 * suites pin that in depth; here the shape of an old create and continue is re-checked).
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";

const routeSrc = readFileSync(new URL("../src/app/api/clinical/procedures/route.ts", import.meta.url), "utf8");

const PROJECT = "demo-plan-charge";
const CLINIC = "PC1";
const OWNER = "pc-owner";
const DESK = "pc-desk"; // Receptionist with an own discount limit of 10%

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
process.env.CLINIC_TIMEZONE = "Africa/Cairo";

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
const clinical = await import("../src/app/api/clinical/procedures/route");
const ledgerRoute = await import("../src/app/api/finance/ledger/route");

const db = adminDb();
const clinic = db.collection("clinics").doc(CLINIC);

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- emulator JSON, read loosely
type Json = Record<string, any>;
async function post(route: { POST: (r: Request) => Promise<Response> }, as: string, body: Json) {
  const res = await route.POST(
    new Request("http://localhost/api", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(as)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: CLINIC, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const proc = (body: Json, as = OWNER) => post(clinical, as, body);
const ref = (planId: string, lineId: string, visit = 1, optionId = "A") => ({ planId, optionId, lineId, visit });
/** What the Plan tab sends (lib/moneyApi chargePlanJob): the server replaces the treatment with the plan line. */
const charge = (planId: string, lineId: string, status = "Planned", extra: Json = {}, as = OWNER) =>
  proc({ action: "create", patientId: "P1", procedures: ["plan"], selectedTeeth: [], doctorId: null, status, date: "2026-12-10", plan: ref(planId, lineId), ...extra }, as);
const note = async (id: string) => (await clinic.collection("clinical_notes").doc(id).get()).data() as Json | undefined;
const row = async (id: string) => (await clinic.collection("ledger").doc(id).get()).data() as Json | undefined;
const chargesFor = async (lineId: string) =>
  (await clinic.collection("ledger").where("type", "==", "procedure").get()).docs.filter((d) => d.get("planLineId") === lineId);
const allCharges = async () => (await clinic.collection("ledger").where("type", "==", "procedure").get()).size;
const allNotes = async () => (await clinic.collection("clinical_notes").get()).size;
const PLAN_KEYS = ["planId", "planOptionId", "planLineId", "planVisit", "planDiscountShare"];
const hasAnyPlanKey = (d: Json | undefined) => !!d && PLAN_KEYS.some((k) => k in d);

// --- seed -------------------------------------------------------------------------------------
await db.recursiveDelete(clinic);
await clinic.set({ name: "Plan Charge Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
await db.collection("users").doc(OWNER).set({ name: "Owner", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(DESK).set({
  name: "Faten",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["clinical.edit", "clinical.delete", "access.clinical", "finance.add", "finance.edit", "access.finance"] },
});
await clinic.collection("staff").doc("st-dr").set({ name: "Dr Ali", role: "Dentist", commissionPercentage: 30 });
await clinic.collection("staff").doc("st-dr2").set({ name: "Dr Sara", role: "Dentist", commissionPercentage: 40 });
await clinic.collection("staff").doc("st-desk").set({ name: "Faten", role: "Receptionist", uid: DESK, discountLimitPercent: 10 });
await clinic.collection("services").doc("S-crown").set({ name: "Zirconia crown", price: 4500, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S-fill").set({ name: "Composite filling", price: 900, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S-rct").set({ name: "Root canal", price: 2400, pricingMode: "per_tooth", visits: 3 });
await clinic.collection("services").doc("S-scale").set({ name: "Scaling", price: 600, pricingMode: "flat" });
await clinic.collection("services").doc("S-check").set({ name: "Check", price: 0, pricingMode: "per_tooth" });
await clinic.collection("patients").doc("P1").set({ name: "Mona Adel" });
await clinic.collection("patients").doc("P2").set({ name: "Sara Nabil" });
await clinic.collection("appointments").doc("AP1").set({ patientId: "P1", date: "2026-12-20", services: [] });

const line = (id: string, serviceId: string, serviceName: string, teeth: number[], unitPrice: number, extra: Json = {}) => ({
  id, serviceId, serviceName, teeth, pricingMode: "per_tooth", perVisit: 1, visits: 1, stepNames: [], waitDays: 0, minutes: 30,
  dentistId: "", payerId: "", unitPrice, discount: { value: 0, mode: "pct" }, joinPrev: false, joinStep: -1, ...extra,
});
const v2 = (patientId: string, lines: Json[], planDiscount: Json, extra: Json = {}) => ({
  planVersion: 2, title: "Implant plan", planStatus: "active", chosenOptionId: "A", dentistId: "st-dr", dentistName: "Dr Ali",
  planDiscount, patientId, priceListId: "", options: [{ id: "A", letter: "A", name: "Implant", lines }], ...extra,
});
const PL1_LINES = [
  // Three visits (prep, try-in, fit): sections 6 continues it. Visits never change the money.
  line("L1", "S-crown", "Zirconia crown", [16], 4500, { discount: { value: 10, mode: "pct" }, visits: 3 }), // net 4050
  line("L2", "S-fill", "Composite filling", [36, 37], 900), // net 1800
  line("L3", "S-rct", "Root canal", [46], 2400, { visits: 3, dentistId: "st-dr2" }), // net 2400
  line("L4", "S-scale", "Scaling", [], 600, { pricingMode: "flat" }), // net 600
  line("L5", "S-fill", "Composite filling", [11], 900, { cancelled: true }),
  line("L6", "S-check", "Check", [21], 0), // net 0
];
await clinic.collection("treatment_plans").doc("PL1").set(v2("P1", PL1_LINES, { value: 500, mode: "amount" }));
await clinic.collection("treatment_plans").doc("PLold").set({ patientId: "P1", title: "Old", status: "accepted", steps: [{ serviceName: "Root canal" }], visits: [] });
await clinic.collection("treatment_plans").doc("PL2").set(v2("P2", [line("M1", "S-fill", "Composite filling", [26], 900)], { value: 0, mode: "pct" }));
await clinic.collection("treatment_plans").doc("PL3").set(
  v2("P1", [line("A1", "S-fill", "Composite filling", [14], 1000), line("B1", "S-fill", "Composite filling", [15], 1000)], { value: 300, mode: "amount" }),
);
await clinic.collection("treatment_plans").doc("PL4").set(
  v2("P1", [line("D1", "S-crown", "Zirconia crown", [26], 4500, { discount: { value: 50, mode: "pct" } })], { value: 0, mode: "pct" }),
);

// --- 1. old records ------------------------------------------------------------------------------
{
  const r = await proc({ action: "create", patientId: "P1", procedures: ["Composite filling"], selectedTeeth: ["44"], doctorId: "st-dr", status: "Completed", date: "2026-12-01" });
  check("old create: 200 with exactly ok / noteId / ledgerId / cost", r.status === 200 && JSON.stringify(Object.keys(r.json).sort()) === JSON.stringify(["cost", "ledgerId", "noteId", "ok"]), r.json);
  const n = await note(r.json.noteId);
  const l = await row(r.json.ledgerId);
  check("old create: no plan field on the note or the charge", !hasAnyPlanKey(n) && !hasAnyPlanKey(l), { n, l });
  check("old create: no request key written", !!n && !("requestKey" in n), n);
  const c = await proc({ action: "continue", noteId: r.json.noteId, targetAppointmentId: "AP1" });
  const cn = await note(c.json.noteId);
  check("old continue: 200 ok/noteId, clone carries no plan field, at no cost, on the visit", c.status === 200 && JSON.stringify(Object.keys(c.json).sort()) === JSON.stringify(["noteId", "ok"]) && !hasAnyPlanKey(cn) && cn?.cost === 0 && cn?.appointmentId === "AP1" && cn?.date === "2026-12-20", { c: c.json, cn });
  const noAppt = await proc({ action: "continue", noteId: r.json.noteId });
  check("old continue without a visit is still refused", noAppt.status === 400, noAppt);
}

// --- 2. Charge: priced from the plan line, once --------------------------------------------------
{
  const before = await allCharges();
  const r = await charge("PL1", "L1");
  check("charge L1: 200, the fixed note id", r.status === 200 && r.json.noteId === "req_pl_PL1_L1", r);
  check("charge L1: 4,050 net less its share of the plan discount (500 × 4050/8850 = 228.81) = 3,821.19", r.json.cost === 3821.19, r.json);
  const n = (await note("req_pl_PL1_L1")) as Json;
  check("charge L1: note carries the plan fields and its share", n.planId === "PL1" && n.planOptionId === "A" && n.planLineId === "L1" && n.planVisit === 1 && n.planDiscountShare === 228.81, n);
  check("charge L1: Planned, the plan's dentist, the line's service and tooth", n.status === "Planned" && n.doctorId === "st-dr" && n.serviceId === "S-crown" && n.tooth === "16", n);
  check("charge L1: one fixed discount = own 450 + share 228.81 = 678.81, list price 4,500", n.discountAmount === 678.81 && n.listPrice === 4500 && n.discountMode === "fixed" && n.discountReason === "Other", n);
  const l = (await row(r.json.ledgerId)) as Json;
  check("charge L1: one charge with the plan fields, cost 3,821.19", l.cost === 3821.19 && l.planId === "PL1" && l.planLineId === "L1" && l.planVisit === 1 && l.clinicalNoteId === "req_pl_PL1_L1", l);
  check("charge L1: exactly one new charge", (await allCharges()) === before + 1);

  const again = await charge("PL1", "L1");
  check("Charge pressed again: repeat, same note, nothing new", again.status === 200 && again.json.repeat === true && again.json.noteId === "req_pl_PL1_L1" && (await allCharges()) === before + 1, again);
  const start = await charge("PL1", "L1", "Ongoing");
  check("Start after Charge: repeat (the screen then moves the state), still one charge", start.status === 200 && start.json.repeat === true && (await chargesFor("L1")).length === 1, start);
  const st = await proc({ action: "status", noteId: "req_pl_PL1_L1", status: "Ongoing" });
  check("Start = status Ongoing on the charged note; the charge is untouched", st.status === 200 && (await note("req_pl_PL1_L1"))?.status === "Ongoing" && (await row(r.json.ledgerId))?.cost === 3821.19, st);
}

// --- 3. two presses at once, two devices -------------------------------------------------------
{
  const [a, b] = await Promise.all([charge("PL1", "L2", "Ongoing"), charge("PL1", "L2", "Ongoing")]);
  check("Start pressed twice fast: both answered, one is a repeat", a.status === 200 && b.status === 200 && [a.json.repeat, b.json.repeat].filter(Boolean).length === 1, { a, b });
  check("Start pressed twice fast: exactly one charge for L2 (1,800 − 101.69 = 1,698.31)", (await chargesFor("L2")).length === 1 && (await chargesFor("L2"))[0].get("cost") === 1698.31);
  const [c, d] = await Promise.all([charge("PL1", "L4", "Planned"), charge("PL1", "L4", "Ongoing")]);
  check("Charge on one device, Start on another: both 200, one charge and one repeat", c.status === 200 && d.status === 200 && [c.json.repeat, d.json.repeat].filter(Boolean).length === 1, { c, d });
  check("Charge on one device, Start on another: exactly one charge for L4", (await chargesFor("L4")).length === 1);
  // The plan transaction retries once on the emulator's "Transaction is invalid or closed" (the
  // SDK does not retry that one); the request is idempotent, so a second run finds the first.
  check("the plan transaction retries once on a closed transaction", /isClosedTransaction\(/.test(routeSrc) && /withOneRetry\(/.test(routeSrc));
}

// --- 4. refusals: nothing written ----------------------------------------------------------------
{
  const notes = await allNotes();
  const charges = await allCharges();
  const cancelled = await charge("PL1", "L5");
  check("a cancelled plan line is refused (409)", cancelled.status === 409 && cancelled.json.reason === "planLineCancelled", cancelled);
  const other = await proc({ action: "create", patientId: "P1", procedures: ["plan"], selectedTeeth: [], doctorId: null, status: "Planned", plan: ref("PL2", "M1") });
  check("another patient's plan is refused (409)", other.status === 409 && other.json.reason === "planOtherPatient", other);
  const old = await charge("PLold", "x1");
  check("an old plan (no planVersion) is refused (400)", old.status === 400 && old.json.reason === "planNotV2", old);
  const gone = await charge("PL1", "NOPE");
  check("a line not in the plan is refused (409)", gone.status === 409 && gone.json.reason === "planLineGone", gone);
  const v2nd = await proc({ action: "create", patientId: "P1", procedures: ["plan"], selectedTeeth: [], doctorId: null, plan: ref("PL1", "L3", 2) });
  check("create for visit 2 is refused (400): only Continue makes later visits", v2nd.status === 400, v2nd);
  const wrongKey = await charge("PL1", "L3", "Planned", { requestKey: "something_else" });
  check("a plan create with another request key is refused (400)", wrongKey.status === 400, wrongKey);
  const noPlan = await charge("PL-missing", "L1");
  check("a plan that does not exist is refused (404)", noPlan.status === 404, noPlan);
  check("refusals wrote nothing", (await allNotes()) === notes && (await allCharges()) === charges);
}

// --- 5. link-ask: a treatment saved by hand, then "yes" ------------------------------------------
{
  const direct = await proc({ action: "create", patientId: "P1", procedures: ["Root canal"], selectedTeeth: ["46"], doctorId: "st-dr2", status: "Ongoing", date: "2026-12-10" });
  check("a root canal saved by hand is charged as today (2,400)", direct.status === 200 && direct.json.cost === 2400, direct);
  const charges = await allCharges();
  const link = await proc({ action: "update", noteId: direct.json.noteId, linkPlan: { planId: "PL1", optionId: "A", lineId: "L3" } });
  check("yes → linked", link.status === 200 && link.json.linked === true, link);
  const n = (await note(direct.json.noteId)) as Json;
  const l = (await row(direct.json.ledgerId)) as Json;
  check("link: the note and its charge carry the plan fields (visit 1)", n.planId === "PL1" && n.planLineId === "L3" && n.planVisit === 1 && l.planLineId === "L3" && l.planVisit === 1, { n, l });
  check("link: price, state and charge unchanged; nothing charged", n.cost === 2400 && n.status === "Ongoing" && l.cost === 2400 && (await allCharges()) === charges, { n, l });
  const after = await charge("PL1", "L3", "Ongoing");
  check("Start on the linked line: refused 409 alreadyCharged, naming the linked note", after.status === 409 && after.json.reason === "alreadyCharged" && after.json.noteId === direct.json.noteId, after);
  check("…and still exactly one charge for that job", (await chargesFor("L3")).length === 1 && (await allCharges()) === charges);

  const twice = await proc({ action: "update", noteId: direct.json.noteId, linkPlan: { planId: "PL1", optionId: "A", lineId: "L3" } });
  check("linking a note that is already linked is refused (409)", twice.status === 409 && twice.json.reason === "alreadyLinked", twice);
  const crown = await proc({ action: "create", patientId: "P1", procedures: ["Zirconia crown"], selectedTeeth: ["16"], doctorId: "st-dr", status: "Planned", date: "2026-12-10" });
  const late = await proc({ action: "update", noteId: crown.json.noteId, linkPlan: { planId: "PL1", optionId: "A", lineId: "L1" } });
  check("yes after the line was charged meanwhile: refused (409), nothing linked", late.status === 409 && late.json.reason === "alreadyCharged" && !hasAnyPlanKey(await note(crown.json.noteId)), late);
  const fill = await proc({ action: "create", patientId: "P1", procedures: ["Composite filling"], selectedTeeth: ["33"], doctorId: "st-dr", status: "Planned", date: "2026-12-10" });
  const wrong = await proc({ action: "update", noteId: fill.json.noteId, linkPlan: { planId: "PL1", optionId: "A", lineId: "L6" } });
  check("linking another service is refused (409), nothing linked", wrong.status === 409 && wrong.json.reason === "planServiceChanged" && !hasAnyPlanKey(await note(fill.json.noteId)), wrong);
  const fillNote = (await note(fill.json.noteId)) as Json;
  check("a refused link leaves the note byte-identical (no updatedAt stamp)", !("updatedAt" in fillNote), fillNote);
}

// --- 6. later visits: Continue, at no cost, once per visit ---------------------------------------
{
  const charges = await allCharges();
  const key = "pv_PL1_L1_2";
  const c = await proc({ action: "continue", noteId: "req_pl_PL1_L1", plan: ref("PL1", "L1", 2), requestKey: key });
  const n = (await note(c.json.noteId)) as Json;
  check("Start visit 2: a new note for visit 2, no visit booked, today", c.status === 200 && c.json.noteId === `req_${key}` && n.planVisit === 2 && n.appointmentId === null && /^\d{4}-\d{2}-\d{2}$/.test(n.date), { c, n });
  check("visit 2: cost 0, no charge link, no discount share, Ongoing", n.cost === 0 && !("ledgerId" in n) && !("planDiscountShare" in n) && n.status === "Ongoing" && n.continuedFromNoteId === "req_pl_PL1_L1", n);
  const again = await proc({ action: "continue", noteId: "req_pl_PL1_L1", plan: ref("PL1", "L1", 2), requestKey: key });
  check("Start visit 2 pressed again: repeat, same note", again.status === 200 && again.json.repeat === true && again.json.noteId === c.json.noteId, again);
  const otherKey = await proc({ action: "continue", noteId: "req_pl_PL1_L1", plan: ref("PL1", "L1", 2), requestKey: "pv_other_device_2" });
  check("visit 2 from another device: repeat with the existing note, never a second", otherKey.status === 200 && otherKey.json.repeat === true && otherKey.json.noteId === c.json.noteId, otherKey);
  const v1 = await proc({ action: "continue", noteId: "req_pl_PL1_L1", plan: ref("PL1", "L1", 1) });
  check("continue for visit 1 is refused (400)", v1.status === 400, v1);
  const mismatch = await proc({ action: "continue", noteId: "req_pl_PL1_L1", plan: ref("PL1", "L2", 2) });
  check("continue naming another plan line is refused (409)", mismatch.status === 409, mismatch);
  const generic = await proc({ action: "continue", noteId: c.json.noteId, targetAppointmentId: "AP1" });
  const g = (await note(generic.json.noteId)) as Json;
  check("the clinical tab's own Continue on a plan note: the next visit (3), on that visit, cost 0", generic.status === 200 && g.planVisit === 3 && g.planLineId === "L1" && g.cost === 0 && g.appointmentId === "AP1", g);
  check("continues never charge", (await allCharges()) === charges && (await chargesFor("L1")).length === 1);
}

// --- 7. a plan edited after a line was charged: the charge stays, never re-charged ---------------
{
  const plan = (await clinic.collection("treatment_plans").doc("PL1").get()).data() as Json;
  plan.options[0].lines = plan.options[0].lines.filter((l: Json) => l.id !== "L4");
  await clinic.collection("treatment_plans").doc("PL1").set(plan);
  const r = await charge("PL1", "L4", "Ongoing");
  check("orphan (line removed from the plan): Start refused (409), nothing charged", r.status === 409 && r.json.reason === "planLineGone", r);
  check("orphan: its first charge stays", (await chargesFor("L4")).length === 1 && (await note("req_pl_PL1_L4"))?.cost === 566.1);
}

// --- 8. plan discount shares never add up to more than the plan discount ---------------------------
{
  const a = await charge("PL3", "A1");
  check("PL3 A1: share 300 × 1000/2000 = 150 → 850", a.json.cost === 850, a.json);
  const plan = (await clinic.collection("treatment_plans").doc("PL3").get()).data() as Json;
  plan.options[0].lines = plan.options[0].lines.filter((l: Json) => l.id !== "A1");
  await clinic.collection("treatment_plans").doc("PL3").set(plan);
  const b = await charge("PL3", "B1");
  check("PL3 B1 after A1 left the plan: share capped at 300 − 150 = 150 (not 300) → 850", b.json.cost === 850 && (await note(b.json.noteId))?.planDiscountShare === 150, b.json);
  const shares = (await clinic.collection("clinical_notes").where("planId", "==", "PL3").get()).docs.reduce((s, d) => s + (Number(d.get("planDiscountShare")) || 0), 0);
  check("PL3: charged shares add up to the plan discount, never more", shares <= 300 && shares === 300, shares);
  const pl1 = (await clinic.collection("clinical_notes").where("planId", "==", "PL1").get()).docs.filter((d) => d.get("planVisit") === 1);
  const pl1Shares = pl1.reduce((s, d) => s + (Number(d.get("planDiscountShare")) || 0), 0);
  check("PL1: charged shares ≤ the 500 plan discount", pl1Shares <= 500, pl1Shares);
  const zero = await charge("PL1", "L6");
  check("a 0-price line: a Planned note with no charge", zero.status === 200 && zero.json.cost === 0 && zero.json.ledgerId === null && (await chargesFor("L6")).length === 0, zero);
  const zero2 = await charge("PL1", "L6", "Ongoing");
  check("…and a second press is a repeat", zero2.json.repeat === true, zero2);
}

// --- 9. discount limits (W7) still apply ---------------------------------------------------------
{
  const r = await charge("PL4", "D1", "Planned", {}, DESK);
  check("a 50% line charged by a desk with a 10% limit: full price + a request", r.status === 200 && r.json.cost === 4500 && r.json.discountRequested === true, r.json);
  const reqs = (await clinic.collection("discount_requests").get()).docs.map((d) => d.data());
  check("the request is for the plan job's charge", reqs.length === 1 && reqs[0].ledgerId === r.json.ledgerId, reqs);
}

// --- 10. Cancel = the existing delete path ---------------------------------------------------------
{
  const l2 = (await chargesFor("L2"))[0];
  const del = await proc({ action: "delete", noteId: "req_pl_PL1_L2" });
  check("Cancel on a charged, unpaid job: note and charge removed", del.status === 200 && !(await note("req_pl_PL1_L2")) && !(await row(l2.id)), del);
  const l1 = (await chargesFor("L1"))[0];
  const pay = await post(ledgerRoute, OWNER, { action: "create-payment", patientId: "P1", amount: 1000, method: "Cash", procedureId: l1.id, date: "2026-12-10" });
  check("a payment on L1's charge", pay.status === 200, pay);
  const refused = await proc({ action: "delete", noteId: "req_pl_PL1_L1" });
  check("Cancel on a job with a payment: refused (409), nothing removed", refused.status === 409 && !!(await note("req_pl_PL1_L1")) && !!(await row(l1.id)), refused);
}

// --- 10b. part 9: Start on a booked visit lands on that appointment --------------------------------
{
  await clinic.collection("treatment_plans").doc("PL5").set(
    v2("P1", [line("R1", "S-rct", "Root canal", [36], 2400, { visits: 2 })], { value: 0, mode: "pct" }),
  );
  await clinic.collection("appointments").doc("AP5").set({ patientId: "P1", date: "2026-12-10", services: [] });
  await clinic.collection("appointments").doc("AP6").set({ patientId: "P1", date: "2026-12-17", services: [] });
  const charges = await allCharges();
  const r = await charge("PL5", "R1", "Ongoing", { appointmentId: "AP5" });
  const n = (await note("req_pl_PL5_R1")) as Json;
  check("charge with appointmentId: the note sits on that appointment", r.status === 200 && n.appointmentId === "AP5" && n.planLineId === "R1", { r, n });
  const ap5 = (await clinic.collection("appointments").doc("AP5").get()).data() as Json;
  const entry = (ap5.services as Json[]).find((s) => s.clinicalNoteId === "req_pl_PL5_R1");
  check("…and the appointment's services copy lists it (cost, charge, state)", !!entry && entry.cost === 2400 && entry.ledgerId === r.json.ledgerId && entry.status === "Ongoing", ap5.services);
  check("…one charge, as always", (await allCharges()) === charges + 1 && (await chargesFor("R1")).length === 1);

  const key = "pv_PL5_R1_2";
  const c = await proc({ action: "continue", noteId: "req_pl_PL5_R1", plan: ref("PL5", "R1", 2), requestKey: key, targetAppointmentId: "AP6" });
  const cn = (await note(c.json.noteId)) as Json;
  check("plan continue with targetAppointmentId: visit 2 on that appointment, on its date, at no cost", c.status === 200 && c.json.noteId === `req_${key}` && cn.appointmentId === "AP6" && cn.date === "2026-12-17" && cn.planVisit === 2 && cn.cost === 0, { c, cn });
  check("…and no new charge", (await allCharges()) === charges + 1 && (await chargesFor("R1")).length === 1);
}

// --- 11. the whole run: never two charges for one job ---------------------------------------------
{
  const rows = (await clinic.collection("ledger").where("type", "==", "procedure").get()).docs.filter((d) => d.get("planLineId"));
  const per = new Map<string, number>();
  for (const d of rows) per.set(`${d.get("planId")}/${d.get("planLineId")}`, (per.get(`${d.get("planId")}/${d.get("planLineId")}`) || 0) + 1);
  check("every plan job has at most one charge", [...per.values()].every((n) => n === 1), Object.fromEntries(per));
}

authServer.close();
console.log(`\nplan charge route: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
