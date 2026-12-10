/**
 * Dentist web part 8, after review: the plan-job rules the procedures route enforces itself, against
 * the Firestore emulator, through the real handlers.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:plan-jobs-route"
 *
 *  1. only the chosen option of an Active plan is charged
 *  2. a dentist is needed; an insurer line charges the company
 *  3. a link needs a real, full charge, and races a charge safely
 *  4. a plan Start never moves a visit backwards
 *  5. Cancel is one server action: checks first, then deletes and marks that one line
 *  6. a discount sent as a request leaves no plan share behind
 *  7. shares never pass the plan discount, even when two lines are charged at once
 *  8. a plan charge is built from the stored line only
 *  9. Continue: the next visit, never past the line's visits, never twice
 * 10. Close the day: plan charges, payments and cancels behave exactly like the hand-made ones
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-plan-jobs";
const CLINIC = "PJ1";
const OWNER = "pj-owner";
const DESK = "pj-desk"; // Receptionist: clinical.edit, finance.add, NO clinical.delete; 10% discount limit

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
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: uid, user_id: uid, iat: now, exp: now + 3600, auth_time: now,
    firebase: { sign_in_provider: "password", identities: {} },
  })}.`;
}

const { adminDb } = await import("../src/lib/firebaseAdmin");
const clinical = await import("../src/app/api/clinical/procedures/route");
const ledgerRoute = await import("../src/app/api/finance/ledger/route");
const { ymdInTimeZone } = await import("../src/lib/clinicDate");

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
const TODAY = ymdInTimeZone("Africa/Cairo");
const proc = (body: Json, as = OWNER) => post(clinical, as, body);
const ref = (planId: string, lineId: string, optionId = "A", visit = 1) => ({ planId, optionId, lineId, visit });
const charge = (planId: string, lineId: string, status = "Planned", extra: Json = {}, as = OWNER, optionId = "A", patientId = "P1") =>
  proc({ action: "create", patientId, procedures: ["plan"], selectedTeeth: [], doctorId: null, status, date: TODAY, plan: ref(planId, lineId, optionId), ...extra }, as);
const hand = (procedures: string[], teeth: string[], extra: Json = {}) =>
  proc({ action: "create", patientId: "P1", procedures, selectedTeeth: teeth, doctorId: "st-dr", status: "Completed", date: TODAY, ...extra });
const link = (noteId: string, planId: string, lineId: string) => proc({ action: "update", noteId, linkPlan: { planId, optionId: "A", lineId } });
const cancelJob = (planId: string, lineId: string, as = OWNER) => proc({ action: "cancel-plan-job", patientId: "P1", plan: { planId, optionId: "A", lineId } }, as);
const note = async (id: string) => (await clinic.collection("clinical_notes").doc(id).get()).data() as Json | undefined;
const row = async (id: string) => (await clinic.collection("ledger").doc(id).get()).data() as Json | undefined;
const planDoc = async (id: string) => (await clinic.collection("treatment_plans").doc(id).get()).data() as Json;
const notesOf = async (planId: string, lineId: string) =>
  (await clinic.collection("clinical_notes").where("planId", "==", planId).get()).docs.filter((d) => d.get("planLineId") === lineId);
const allNotes = async () => (await clinic.collection("clinical_notes").get()).size;
const allRows = async () => (await clinic.collection("ledger").get()).size;

// --- seed -------------------------------------------------------------------------------------
await db.recursiveDelete(clinic);
await clinic.set({ name: "Plan Jobs Test", status: "Active", subscriptionTier: "Premium", ownerId: OWNER });
await db.collection("users").doc(OWNER).set({ name: "Owner", clinicRoles: { [CLINIC]: "Owner" } });
await db.collection("users").doc(DESK).set({
  name: "Faten",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["clinical.edit", "access.clinical", "finance.add", "access.finance"] },
});
await clinic.collection("staff").doc("st-dr").set({ name: "Dr Ali", role: "Dentist", commissionPercentage: 30 });
await clinic.collection("staff").doc("st-desk").set({ name: "Faten", role: "Receptionist", uid: DESK, discountLimitPercent: 10 });
await clinic.collection("services").doc("S-crown").set({ name: "Zirconia crown", price: 4500, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S-fill").set({ name: "Composite filling", price: 900, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S-rct").set({ name: "Root canal", price: 2400, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S-scale").set({ name: "Scaling", price: 600, pricingMode: "flat" });
await clinic.collection("settings").doc("payers").set({ payers: [{ id: "gasco", name: "GASCO", active: true }] });
await clinic.collection("patients").doc("P1").set({ name: "Mona Adel" });

const line = (id: string, serviceId: string, serviceName: string, teeth: number[], unitPrice: number, extra: Json = {}) => ({
  id, serviceId, serviceName, teeth, pricingMode: "per_tooth", perVisit: 1, visits: 1, stepNames: [], waitDays: 0, minutes: 30,
  dentistId: "", payerId: "", unitPrice, discount: { value: 0, mode: "pct" }, joinPrev: false, joinStep: -1, ...extra,
});
const plan = (lines: Json[], extra: Json = {}, optionB: Json[] | null = null) => ({
  planVersion: 2, title: "Plan", planStatus: "active", chosenOptionId: "A", dentistId: "st-dr", dentistName: "Dr Ali",
  planDiscount: { value: 0, mode: "pct" }, patientId: "P1", priceListId: "", status: "accepted",
  options: [{ id: "A", letter: "A", name: "A", lines }, ...(optionB ? [{ id: "B", letter: "B", name: "B", lines: optionB }] : [])],
  ...extra,
});
const put = (id: string, data: Json) => clinic.collection("treatment_plans").doc(id).set(data);
await put("PA", plan([line("A1", "S-crown", "Zirconia crown", [16], 4500)], {}, [line("B1", "S-fill", "Composite filling", [11], 900)]));
await put("PD", plan([line("D1", "S-fill", "Composite filling", [12], 900)], { planStatus: "draft", chosenOptionId: "" }));
await put("PF", plan([line("F1", "S-fill", "Composite filling", [13], 900)], { planStatus: "finished" }));
await put("PN", plan([line("N1", "S-fill", "Composite filling", [17], 900)], { dentistId: "", dentistName: "" }));
await put("PI", plan([line("I1", "S-fill", "Composite filling", [18], 900, { payerId: "gasco" })]));
await put("PL", plan([
  line("K1", "S-crown", "Zirconia crown", [14, 15], 4500),
  line("K2", "S-fill", "Composite filling", [24], 900),
  line("K3", "S-scale", "Scaling", [], 600, { pricingMode: "flat" }),
  line("K4", "S-fill", "Composite filling", [25], 900),
  line("K5", "S-fill", "Composite filling", [26], 900),
]));
await put("PC", plan([
  line("C1", "S-fill", "Composite filling", [31], 900),
  line("C2", "S-fill", "Composite filling", [32], 900),
  line("C3", "S-fill", "Composite filling", [33], 900),
  line("C4", "S-fill", "Composite filling", [34], 900),
  line("C5", "S-rct", "Root canal", [35], 2400, { visits: 3 }),
  line("C6", "S-fill", "Composite filling", [41], 900),
  line("C7", "S-fill", "Composite filling", [42], 900),
]));
await put("PR", plan([line("R1", "S-crown", "Zirconia crown", [27], 4500, { discount: { value: 50, mode: "pct" } })], { planDiscount: { value: 200, mode: "amount" } }));
await put("PS", plan([line("S1", "S-fill", "Composite filling", [43], 1000), line("S2", "S-fill", "Composite filling", [44], 1000)], { planDiscount: { value: 300, mode: "amount" } }));
await put("PX", plan([line("X1", "S-fill", "Composite filling", [45], 900)]));
await put("PV", plan([line("V1", "S-rct", "Root canal", [46], 2400, { visits: 3 })]));
await put("PZ", plan([line("Z1", "S-fill", "Composite filling", [47], 900), line("Z2", "S-fill", "Composite filling", [48], 900)]));

// --- 1. only the chosen option of an Active plan -------------------------------------------------
{
  const n = await allNotes();
  const r = await allRows();
  const b = await charge("PA", "B1", "Planned", {}, OWNER, "B");
  check("an option the patient did not choose: refused 409 planNotChosen", b.status === 409 && b.json.reason === "planNotChosen", b);
  const d = await charge("PD", "D1");
  check("a Draft plan: refused 409 planNotActive", d.status === 409 && d.json.reason === "planNotActive", d);
  const f = await charge("PF", "F1");
  check("a Finished plan: refused 409 planNotActive", f.status === 409 && f.json.reason === "planNotActive", f);
  check("refusals wrote nothing", (await allNotes()) === n && (await allRows()) === r);
  const a = await charge("PA", "A1");
  check("the chosen option of an Active plan charges", a.status === 200 && a.json.cost === 4500, a);
}

// --- 2. dentist and insurer ------------------------------------------------------------------------
{
  const n = await charge("PN", "N1");
  check("no dentist on the line or the plan: refused 409 planNoDentist, 'Pick a dentist first.'", n.status === 409 && n.json.reason === "planNoDentist" && n.json.error === "Pick a dentist first.", n);
  const i = await charge("PI", "I1");
  const l = (await row(i.json.ledgerId)) as Json;
  check("an insurer line: charged to the company (a company row, as the Money tab reads it)", i.status === 200 && l?.payerId === "gasco", { i, l });
}

// --- 3. link-ask: only a real, full charge -------------------------------------------------------
{
  const part = await hand(["Zirconia crown"], ["14"]);
  const r1 = await link(part.json.noteId, "PL", "K1");
  check("a crown on 14 only, plan line 14+15: refused 409 planLinkTeeth", r1.status === 409 && r1.json.reason === "planLinkTeeth", r1);
  const free = await hand(["Zirconia crown"], ["14", "15"], { addToLedger: false });
  const r2 = await link(free.json.noteId, "PL", "K1");
  check("saved with no charge (addToLedger false): refused 409 planLinkNotCharged", r2.status === 409 && r2.json.reason === "planLinkNotCharged", r2);
  const src = await hand(["Composite filling"], ["24"]);
  await clinic.collection("appointments").doc("AP1").set({ patientId: "P1", date: TODAY, services: [] });
  const cont = await proc({ action: "continue", noteId: src.json.noteId, targetAppointmentId: "AP1" });
  const r3 = await link(cont.json.noteId, "PL", "K2");
  check("a continued visit (cost 0): refused 409 planLinkNotCharged", r3.status === 409 && r3.json.reason === "planLinkNotCharged", r3);
  check("refused links leave the notes untouched", !(await note(part.json.noteId))?.planId && !(await note(free.json.noteId))?.planId && !(await note(cont.json.noteId))?.planId);
  const full = await hand(["Zirconia crown"], ["14", "15"]);
  const ok = await link(full.json.noteId, "PL", "K1");
  check("a crown on 14+15 with its own charge links", ok.status === 200 && ok.json.linked === true, ok);
  const scale = await hand(["Scaling"], []);
  const ok2 = await link(scale.json.noteId, "PL", "K3");
  check("a no-teeth line links a no-teeth treatment", ok2.status === 200, ok2);

  // The race: a hand-saved filling linked while the Plan tab presses Start on the same line.
  for (const lineId of ["K4", "K5"]) {
    const h = await hand(["Composite filling"], [lineId === "K4" ? "25" : "26"]);
    const [x, y] = await Promise.all([link(h.json.noteId, "PL", lineId), charge("PL", lineId, "Ongoing")]);
    const holders = (await notesOf("PL", lineId)).filter((d) => Number(d.get("planVisit")) === 1);
    check(`link vs charge at once (${lineId}): exactly one wins, one holder of the job`, [x.status, y.status].filter((s) => s === 200).length === 1 && holders.length === 1, { x: x.json, y: y.json, holders: holders.map((d) => d.id) });
  }
}

// --- 4. a plan Start never moves a visit backwards -----------------------------------------------
{
  const z = await charge("PZ", "Z1");
  await proc({ action: "status", noteId: z.json.noteId, status: "Completed" });
  const back = await proc({ action: "status", noteId: z.json.noteId, status: "Ongoing", fromPlan: true });
  check("a stale Start on a Completed visit: refused 409 planStatusBack, still Completed", back.status === 409 && back.json.reason === "planStatusBack" && (await note(z.json.noteId))?.status === "Completed", back);
  const z2 = await charge("PZ", "Z2");
  const fwd = await proc({ action: "status", noteId: z2.json.noteId, status: "Ongoing", fromPlan: true });
  check("a plan Start on a Planned visit moves it on", fwd.status === 200 && (await note(z2.json.noteId))?.status === "Ongoing", fwd);
  const clinicalTab = await proc({ action: "status", noteId: z.json.noteId, status: "Ongoing" });
  check("the Clinical tab's own status change is as before (not from the plan)", clinicalTab.status === 200 && (await note(z.json.noteId))?.status === "Ongoing", clinicalTab);
}

// --- 5. Cancel: one server action ------------------------------------------------------------------
{
  const before = await planDoc("PC");
  const c1 = await cancelJob("PC", "C1");
  const after1 = await planDoc("PC");
  const lineOf = (p: Json, id: string) => p.options[0].lines.find((l: Json) => l.id === id);
  check("not charged: only that line gets cancelled: true", c1.status === 200 && lineOf(after1, "C1").cancelled === true, c1);
  check("…every other line exactly as it was", after1.options[0].lines.filter((l: Json) => l.id !== "C1").every((l: Json) => JSON.stringify(l) === JSON.stringify(lineOf(before, l.id))));
  check("…title, status, dentist and discount untouched", after1.title === before.title && after1.planStatus === before.planStatus && after1.dentistId === before.dentistId && JSON.stringify(after1.planDiscount) === JSON.stringify(before.planDiscount));
  check("…the old-shape total leaves the cancelled line out", after1.total === 6 * 900 + 2400 - 900 && after1.steps.length === 6, { total: after1.total, steps: after1.steps?.length });

  const c2 = await charge("PC", "C2");
  const g2 = c2.json.ledgerId;
  const r2 = await cancelJob("PC", "C2");
  check("charged, unpaid: note and charge deleted, line cancelled", r2.status === 200 && !(await note(c2.json.noteId)) && !(await row(g2)) && lineOf(await planDoc("PC"), "C2").cancelled === true, r2);

  const c3 = await charge("PC", "C3");
  await post(ledgerRoute, OWNER, { action: "create-payment", patientId: "P1", amount: 100, method: "Cash", procedureId: c3.json.ledgerId, date: TODAY });
  const r3 = await cancelJob("PC", "C3");
  check("paid: refused 409 with the owner's words, nothing deleted, line not cancelled", r3.status === 409 && r3.json.reason === "planJobPaid" && r3.json.error === "This treatment has a payment. Refund it from the Money tab first." && !!(await note(c3.json.noteId)) && !lineOf(await planDoc("PC"), "C3").cancelled, r3);

  const c4 = await charge("PC", "C4");
  await proc({ action: "status", noteId: c4.json.noteId, status: "Completed" });
  const r4 = await cancelJob("PC", "C4");
  check("done: refused 409 'Done treatments can't be cancelled.', nothing deleted", r4.status === 409 && r4.json.reason === "planJobDone" && r4.json.error === "Done treatments can't be cancelled." && !!(await note(c4.json.noteId)), r4);

  const c5 = await charge("PC", "C5", "Ongoing");
  const v2 = await proc({ action: "continue", noteId: c5.json.noteId, plan: ref("PC", "C5", "A", 2), requestKey: "pv_PC_C5_2" });
  // Visit 1 back to Planned-in-progress state: nothing Completed, nothing paid.
  const r5 = await cancelJob("PC", "C5");
  check("two visits, nothing done, unpaid: both notes and the charge go, line cancelled", r5.status === 200 && !(await note(c5.json.noteId)) && !(await note(v2.json.noteId)) && !(await row(c5.json.ledgerId)) && lineOf(await planDoc("PC"), "C5").cancelled === true, r5);

  const c6 = await charge("PC", "C6");
  const r6 = await cancelJob("PC", "C6", DESK);
  check("a desk without clinical.delete cannot cancel a charged job (403), nothing deleted", r6.status === 403 && !!(await note(c6.json.noteId)) && !lineOf(await planDoc("PC"), "C6").cancelled, r6);
  const r7 = await cancelJob("PC", "C7", DESK);
  check("…but can cancel a job that was never charged", r7.status === 200 && lineOf(await planDoc("PC"), "C7").cancelled === true, r7);
  const again = await cancelJob("PC", "C7");
  check("cancelling a cancelled line again changes nothing", again.status === 200 && again.json.repeat === true, again);
}

// --- 6 + 7. discount shares --------------------------------------------------------------------------
{
  const r = await charge("PR", "R1", "Planned", {}, DESK);
  const n = (await note(r.json.noteId)) as Json;
  check("a discount above the desk's limit went to a request: no planDiscountShare stored", r.status === 200 && r.json.discountRequested === true && !("planDiscountShare" in n), n);

  const press = async (lineId: string) => {
    let res = await charge("PS", lineId);
    for (let i = 0; i < 3 && res.status === 409 && res.json.reason === "planShareMoved"; i++) res = await charge("PS", lineId);
    return res;
  };
  const [s1, s2] = await Promise.all([press("S1"), press("S2")]);
  const shares = (await clinic.collection("clinical_notes").where("planId", "==", "PS").get()).docs.reduce((s, d) => s + (Number(d.get("planDiscountShare")) || 0), 0);
  check("two lines charged at once: both charged, shares add up to the 300 plan discount, never more", s1.status === 200 && s2.status === 200 && Math.abs(shares - 300) < 0.005, { s1: s1.json, s2: s2.json, shares });
}

// --- 8. built from the stored line only ----------------------------------------------------------------
{
  const r = await charge("PX", "X1", "Planned", {
    unitCost: 1, discountMode: "percent", discountValue: 90, discountReason: "Other", payerId: "gasco", doctorId: "st-desk",
    addToLedger: false, priceListId: "junk", selectedTeeth: ["11", "12", "13"], procedures: ["Zirconia crown"], pricingMode: "flat",
  });
  const n = (await note(r.json.noteId)) as Json;
  const l = (await row(r.json.ledgerId)) as Json;
  check("whatever the body says, the plan line's price, tooth, dentist and payer are charged, with a charge row", r.status === 200 && r.json.cost === 900 && n.tooth === "45" && n.doctorId === "st-dr" && n.serviceId === "S-fill" && !!l && l.payerId === "private", { r: r.json, n, l });
}

// --- 9. Continue ---------------------------------------------------------------------------------------
{
  const v = await charge("PV", "V1", "Ongoing");
  const c2 = await proc({ action: "continue", noteId: v.json.noteId, plan: ref("PV", "V1", "A", 2), requestKey: "pv_PV_V1_2" });
  check("visit 2 from the Plan tab", c2.status === 200 && (await note(c2.json.noteId))?.planVisit === 2, c2);
  const dup = await proc({ action: "continue", noteId: v.json.noteId, plan: ref("PV", "V1", "A", 2), requestKey: "pv_other_2" });
  check("visit 2 again from another device: the same note", dup.status === 200 && dup.json.repeat === true && dup.json.noteId === c2.json.noteId, dup);
  await clinic.collection("appointments").doc("AP2").set({ patientId: "P1", date: TODAY, services: [] });
  const c3 = await proc({ action: "continue", noteId: v.json.noteId, targetAppointmentId: "AP2" });
  check("the Clinical tab's Continue from visit 1: the highest visit + 1 = 3, not a second visit 2", c3.status === 200 && (await note(c3.json.noteId))?.planVisit === 3, c3);
  const c4 = await proc({ action: "continue", noteId: c3.json.noteId, targetAppointmentId: "AP2" });
  check("past the line's 3 visits: refused 409 'All visits of this treatment are already there.'", c4.status === 409 && c4.json.reason === "planAllVisits" && c4.json.error === "All visits of this treatment are already there.", c4);
  const per = new Map<number, number>();
  for (const d of await notesOf("PV", "V1")) per.set(Number(d.get("planVisit")), (per.get(Number(d.get("planVisit"))) || 0) + 1);
  check("one note per visit", [...per.values()].every((x) => x === 1) && per.size === 3, Object.fromEntries(per));
}

// --- 10. Close the day ---------------------------------------------------------------------------------
{
  await clinic.collection("settings").doc("dayClose").set({ enabled: true, closingTime: "00:00" });
  await clinic.collection("day_closures").doc(`${TODAY}_main`).set({ date: TODAY, branchId: null, status: "closed", expectedCash: 0, countedCash: 0, difference: 0, closedByName: "Owner", closedAtMs: Date.now() });
  await put("PK", plan([line("Q1", "S-fill", "Composite filling", [21], 900), line("Q2", "S-fill", "Composite filling", [22], 900)]));

  const h = await hand(["Composite filling"], ["23"], { status: "Planned" });
  const p = await charge("PK", "Q1");
  const hRow = (await row(h.json.ledgerId)) as Json;
  const pRow = (await row(p.json.ledgerId)) as Json;
  check("closed day: a plan charge is written like a hand charge (a charge is not drawer money: same day, nothing moved)", h.status === p.status && h.status === 200 && hRow.date === pRow.date && pRow.date === TODAY && !("movedFromClosedDay" in pRow) && !("movedFromClosedDay" in hRow), { hRow, pRow });

  const payH = await post(ledgerRoute, OWNER, { action: "create-payment", patientId: "P1", amount: 100, method: "Cash", procedureId: h.json.ledgerId, date: TODAY });
  const payP = await post(ledgerRoute, OWNER, { action: "create-payment", patientId: "P1", amount: 100, method: "Cash", procedureId: p.json.ledgerId, date: TODAY });
  check("closed day: the Plan tab's Bill payment (the same door) moves to the next open day exactly like a hand payment", payH.status === 200 && payP.status === 200 && payP.json.movedFromClosedDay === TODAY && payP.json.date === payH.json.date && payH.json.movedFromClosedDay === TODAY, { payH: payH.json, payP: payP.json });

  const h2 = await hand(["Composite filling"], ["28"], { status: "Planned" });
  const p2 = await charge("PK", "Q2");
  const delH = await proc({ action: "delete", noteId: h2.json.noteId });
  const delP = await cancelJob("PK", "Q2");
  check("closed day: Cancel of an unpaid plan job is answered like deleting a hand charge (both allowed)", delH.status === 200 && delP.status === 200 && !(await row(p2.json.ledgerId)), { delH: delH.json, delP: delP.json });
  const deskPay = await post(ledgerRoute, DESK, { action: "create-payment", patientId: "P1", amount: 50, method: "Cash", procedureId: p.json.ledgerId, date: TODAY });
  check("closed day: a desk's Bill payment is placed the same way too", deskPay.status === 200 && deskPay.json.movedFromClosedDay === TODAY, deskPay.json);
}

// --- 11. ortho money stays out of plan jobs, and plan rows are never ortho ------------------------
{
  await clinic.collection("ledger").doc("ORTHO-PAY").set({ type: "payment", patientId: "P1", paid: 700, amount: 700, orthoCaseId: "case1", category: "Ortho payment", date: TODAY });
  await put("PO", plan([line("O1", "S-fill", "Composite filling", [37], 900), line("O2", "S-fill", "Composite filling", [38], 900)]));
  const a = await charge("PO", "O1");
  const r = (await row(a.json.ledgerId)) as Json;
  check("a plan charge carries no ortho mark", a.status === 200 && !("orthoCaseId" in r) && r.type === "procedure", r);
  const c = await cancelJob("PO", "O1");
  check("an ortho payment of the same patient does not block Cancel, and is left untouched", c.status === 200 && (await row("ORTHO-PAY"))?.paid === 700, c);
  const b = await charge("PO", "O2");
  const pay = await post(ledgerRoute, OWNER, { action: "create-payment", patientId: "P1", amount: 100, method: "Cash", procedureId: b.json.ledgerId, date: "2026-12-01" });
  const p = (await row(pay.json.id)) as Json;
  check("Bill's payment on a plan charge is an ordinary payment, never ortho", pay.status === 200 && !("orthoCaseId" in p), p);
}

authServer.close();
console.log(`\nplan jobs route: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
