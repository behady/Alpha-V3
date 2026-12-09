/**
 * W9: a ticked fit/cement treatment marks the patient's lab case Fitted, through the real save
 * door (/api/clinical/procedures), against the Firestore emulator.
 *
 *   npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:lab-autofit-route"
 *
 * Owner, 2026-12-09: only services ticked `fitsLab` (none by default), only the same patient, only
 * a case that is `back`, only on a shared tooth, only on a NEW completion; one Fitted event however
 * often it is saved; a failure never fails or changes the treatment save.
 */

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";

const PROJECT = process.env.GCLOUD_PROJECT || "demo-prepush";
const CLINIC = "AF1";
const DESK = "af-desk";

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
const { labAutoFitTestHooks } = await import("../src/lib/server/labAutoFit");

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
async function post(body: Json) {
  const res = await clinical.POST(
    new Request("http://localhost/api/clinical/procedures", {
      method: "POST",
      headers: { authorization: `Bearer ${idToken(DESK)}`, "content-type": "application/json" },
      body: JSON.stringify({ clinicId: CLINIC, ...body }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Json };
}
const save = (patientId: string, procedure: string, tooth: string, status: string, extra: Json = {}) =>
  post({ action: "create", patientId, procedures: [procedure], selectedTeeth: [tooth], doctorId: "st-dr", status, date: "2026-12-09", ...extra });
const labCase = async (id: string) => (await clinic.collection("lab_cases").doc(id).get()).data() as Json;
const snapshot = async () =>
  Object.fromEntries((await clinic.collection("lab_cases").get()).docs.map((d) => [d.id, JSON.stringify(d.data())]));
const fittedEvents = (c: Json) => (c.events || []).filter((e: Json) => e.status === "fitted");

// --- seed -------------------------------------------------------------------------------------
await db.recursiveDelete(clinic);
await clinic.set({ name: "Auto-fit Test", status: "Active", subscriptionTier: "Premium", ownerId: "af-owner" });
await db.collection("users").doc(DESK).set({
  name: "Hagar",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["clinical.edit", "access.clinical", "finance.edit", "access.finance"] },
});
await clinic.collection("staff").doc("st-dr").set({ name: "Dr Ali", role: "Dentist", commissionPercentage: 30 });
await clinic.collection("staff").doc("st-desk").set({ name: "Hagar", role: "Receptionist", uid: DESK });
await clinic.collection("services").doc("S-cem").set({ name: "Crown cementation", price: 300, pricingMode: "per_tooth", fitsLab: true });
await clinic.collection("services").doc("S-fill").set({ name: "Filling", price: 250, pricingMode: "per_tooth" });
await clinic.collection("services").doc("S-try").set({ name: "Try-in", price: 0, pricingMode: "per_tooth", fitsLab: false });
await clinic.collection("patients").doc("PA").set({ name: "Mona Adel" });
await clinic.collection("patients").doc("PB").set({ name: "Sara Nabil" });
const oldEvent = { status: "back", at: "2026-12-01T10:00:00.000Z", by: "Hagar" };
const seed = (id: string, patientId: string, teeth: number[], status: string, extra: Json = {}) =>
  clinic.collection("lab_cases").doc(id).set({
    code: `MAD-${id}`, codeNumber: 1, branchCode: "MAD", patientId, teeth, status, labId: "L1", labName: "Cairo Lab",
    workType: "zirconia", agreedPrice: 450, sentVia: "driver", needsTryIn: false, receivedAt: "2026-12-01",
    events: [{ status: "at_lab", at: "2026-11-20T10:00:00.000Z" }, oldEvent], ...extra,
  });
await seed("A16", "PA", [16, 15], "back");
await seed("A26", "PA", [26], "back");
await seed("B16", "PB", [16], "back");
await seed("A16lab", "PA", [16], "at_lab");
await seed("A16try", "PA", [16], "tryin_back");
await seed("A16old", "PA", [16], "fitted", { fittedAt: "2026-11-30" });
await seed("A36", "PA", [36], "back");
// Review fix 1: a remade original, a stale case, and two cases back on one tooth.
await seed("O46", "PA", [46], "back", { receivedAt: "2026-11-25" });
await seed("R46", "PA", [46], "back", { receivedAt: "2026-12-05", remakeOfId: "O46", remakeRound: 2 });
await seed("S47", "PA", [47], "back", { receivedAt: "2026-08-11" }); // 120 days before 2026-12-09
await seed("N37a", "PA", [37], "back", { receivedAt: "2026-12-01" });
await seed("N37b", "PA", [37], "back", { receivedAt: "2026-12-06" });
// No receivedAt: the latest "back" event says when it came back.
await seed("E45", "PA", [45], "back", { events: [{ status: "at_lab", at: "2026-11-20T10:00:00.000Z" }, { status: "back", at: "2026-12-03T09:00:00.000Z" }] });
await clinic.collection("lab_cases").doc("E45").update({ receivedAt: FieldValue.delete() });

console.log("only a ticked service");
{
  const before = await snapshot();
  const filling = await save("PA", "Filling", "16", "Completed");
  check("a Completed filling (not ticked) on 16: saved, no case touched", filling.status === 200 && JSON.stringify(await snapshot()) === JSON.stringify(before), filling.json);
  const tryIn = await save("PA", "Try-in", "16", "Completed");
  check("a service with fitsLab false: no case touched", tryIn.status === 200 && JSON.stringify(await snapshot()) === JSON.stringify(before));
  const planned = await save("PA", "Crown cementation", "16", "Planned");
  check("a ticked service still Planned: no case touched", planned.status === 200 && JSON.stringify(await snapshot()) === JSON.stringify(before));
}

console.log("same patient, back, shared tooth");
{
  const before = await snapshot();
  const fit = await save("PA", "Crown cementation", "16", "Completed");
  check("the save answers as always", fit.status === 200 && fit.json.ok === true && !!fit.json.noteId && Object.keys(fit.json).sort().join() === "cost,ledgerId,noteId,ok", fit.json);
  const a16 = await labCase("A16");
  const prevA16 = JSON.parse(before.A16);
  check("patient A's case on 16 (back) is Fitted", a16.status === "fitted", a16.status);
  const last = a16.events[a16.events.length - 1];
  check("one Fitted event, by the person saving, marked automatic with the service (no English note)", fittedEvents(a16).length === 1 && last.by === "Hagar" && last.auto === true && last.service === "Crown cementation" && !("note" in last) && typeof last.at === "string", last);
  check("the earlier events are kept exactly", JSON.stringify(a16.events.slice(0, -1)) === JSON.stringify(prevA16.events));
  check("fittedAt is the treatment's own date", a16.fittedAt === "2026-12-09", a16.fittedAt);
  const without = (o: Json, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
  const restNow = without(a16, ["status", "events", "fittedAt", "updatedAt"]);
  const restBefore = without(prevA16, ["status", "events"]);
  check("nothing else on the case changed", JSON.stringify(restNow) === JSON.stringify(restBefore), { restNow, restBefore });
  const after = await snapshot();
  for (const id of ["A26", "B16", "A16lab", "A16try", "A16old", "A36"]) {
    check(`${id} is untouched (other tooth / other patient / not back / already fitted)`, after[id] === before[id]);
  }
}

console.log("one Fitted event, however often it is saved");
{
  const again = await save("PA", "Crown cementation", "16", "Completed");
  check("a second fit treatment on 16 saves", again.status === 200);
  check("still one Fitted event on A16", fittedEvents(await labCase("A16")).length === 1);
  const before = await snapshot();
  const edit = await post({ action: "update", noteId: again.json.noteId, procedures: ["Crown cementation"], selectedTeeth: ["16"], doctorId: "st-dr", status: "Completed", date: "2026-12-09", note: "edited" });
  check("editing an already-Completed fit treatment changes no case", edit.status === 200 && JSON.stringify(await snapshot()) === JSON.stringify(before), edit.json);
}

console.log("an edit or a status change that completes it");
{
  const planned = await save("PA", "Crown cementation", "26", "Planned");
  check("Planned on 26: A26 still back", (await labCase("A26")).status === "back");
  const done = await post({ action: "update", noteId: planned.json.noteId, procedures: ["Crown cementation"], selectedTeeth: ["26"], doctorId: "st-dr", status: "Completed", date: "2026-12-09" });
  const a26 = await labCase("A26");
  check("the edit that completes it fits A26, once", done.status === 200 && a26.status === "fitted" && fittedEvents(a26).length === 1, { done: done.json, a26 });

  const plannedB = await save("PB", "Crown cementation", "16", "Planned");
  const status = await post({ action: "status", noteId: plannedB.json.noteId, status: "Completed" });
  const b16 = await labCase("B16");
  check("the status change to Completed fits patient B's case on 16", status.status === 200 && b16.status === "fitted" && fittedEvents(b16).length === 1, { status: status.json, b16 });
  const again = await post({ action: "status", noteId: plannedB.json.noteId, status: "Completed" });
  check("the same status again adds nothing", again.status === 200 && fittedEvents(await labCase("B16")).length === 1);
}

console.log("only the case that really came back for this fitting");
{
  const fit46 = await save("PA", "Crown cementation", "46", "Completed");
  check("a remake's fitting saves", fit46.status === 200);
  check("the remake R46 is Fitted", (await labCase("R46")).status === "fitted");
  check("the remade original O46 stays back (a person decides)", (await labCase("O46")).status === "back");
  const before = await snapshot();
  const fit47 = await save("PA", "Crown cementation", "47", "Completed");
  check("a case received 120 days before the treatment is untouched", fit47.status === 200 && before.S47 === (await snapshot()).S47);
  await save("PA", "Crown cementation", "37", "Completed", { date: "2026-12-08" });
  check("two cases back on 37: only the newest (N37b) is Fitted", (await labCase("N37b")).status === "fitted" && (await labCase("N37a")).status === "back");
  check("a treatment dated the 8th stamps fittedAt the 8th", (await labCase("N37b")).fittedAt === "2026-12-08");
  await save("PA", "Crown cementation", "45", "Completed");
  check("no receivedAt: the latest back event dates it, and it is Fitted", (await labCase("E45")).status === "fitted");
}

console.log("a failure never fails the save");
{
  labAutoFitTestHooks.failNext = true;
  const res = await save("PA", "Crown cementation", "36", "Completed");
  check("auto-fit threw: the save still answers 200 with its ids", res.status === 200 && res.json.ok === true && !!res.json.noteId && !!res.json.ledgerId, res.json);
  check("the answer has the same keys as any save", Object.keys(res.json).sort().join() === "cost,ledgerId,noteId,ok", res.json);
  check("A36 simply stays back", (await labCase("A36")).status === "back");
  check("the treatment itself was written", (await clinic.collection("clinical_notes").doc(res.json.noteId).get()).exists);
}

console.log("the tick on the treatment form");
{
  const form = readFileSync(new URL("../src/components/settings/ServiceFormDialog.tsx", import.meta.url), "utf8");
  check("labels in both languages", form.includes("Fits a lab case (cementation / fit)") && form.includes("تركيب شغل معمل (تثبيت / لصق)"));
  check("nothing ticked by default", /fitsLab: s\.fitsLab === true/.test(form) && /fitsLab: false/.test(form));
  check("an old service gains no field unless ticked", /\.\.\.\(form\.fitsLab \|\| service\?\.fitsLab !== undefined \? \{ fitsLab: form\.fitsLab \} : \{\}\)/.test(form));
}

await db.recursiveDelete(clinic);
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
