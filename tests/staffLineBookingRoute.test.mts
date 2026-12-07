/**
 * Booking on the WhatsApp staff line goes through the same staging as the app's chat (owner's
 * design (a), 2026-12-05): one message with the booking and its warnings, "Reply yes to book or no
 * to cancel", nothing written before the yes, and on yes the appointment plus the patient's usual
 * booking message. No answer within 15 minutes, or a no: nothing happens.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/staffLineBookingRoute.test.mts
 *
 * Everything real except three things stood in for: the login check (unsigned tokens, as in the
 * other route tests), Google's model (a scripted reply that calls the tool a real model would), and
 * every outgoing request (recorded, never sent). The staff line itself, the /api/gemini route,
 * the staging, the confirm route and the patient-message path all run as they do in production.
 */

import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";

const PROJECT = "demo-staffline-booking";
const CLINIC = "C1";
const DESK = "desk-1";
const NOBOOK = "desk-2";
const ORIGIN = "http://staffline.test";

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
process.env.APP_ORIGIN = ORIGIN;
process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "test-key";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = PROJECT;
process.env.GEMINI_API_KEY = "test-key-never-sent";
// No real gateway or model credentials may exist in this process.
for (const k of ["WAPILOT_INSTANCE_ID", "WAPILOT_API_TOKEN", "META_WHATSAPP_TOKEN", "ANTHROPIC_API_KEY"]) delete process.env[k];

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
    firebase: { sign_in_provider: "custom", identities: {} },
  })}.`;
}

type Json = Record<string, any>;

/** What the scripted model does next: call this tool with these args, then answer in one line. */
let script: { tool: string; args: Json; reply: string } | null = null;
/** The tool names the route offered the model on its last turn. */
let offeredTools: string[] = [];
/** Every request that would have left this machine. None is sent. */
const outgoing: { url: string; body: string }[] = [];

const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const body = typeof init?.body === "string" ? init.body : "";
  if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) return realFetch(input, init);

  // The staff line signs in as the staff member: a custom token exchanged for an ID token.
  if (url.includes("identitytoolkit.googleapis.com") && url.includes("signInWithCustomToken")) {
    const custom = String(JSON.parse(body).token || "");
    const uid = JSON.parse(Buffer.from(custom.split(".")[1], "base64url").toString()).uid;
    return json({ idToken: idToken(uid) });
  }
  // The staff line's two calls into the app, answered by the real route handlers.
  if (url === `${ORIGIN}/api/gemini/confirm-action`) {
    return confirmRoute.POST(new Request("http://localhost/api/gemini/confirm-action", { method: "POST", headers: init?.headers, body }));
  }
  if (url === `${ORIGIN}/api/gemini`) {
    return geminiRoute.POST(new Request("http://localhost/api/gemini", { method: "POST", headers: init?.headers, body }));
  }
  // Google's model: the scripted turn. First the tool call, then one line once the tool answered.
  if (url.includes("generativelanguage.googleapis.com")) {
    const req = JSON.parse(body || "{}");
    offeredTools = (req.tools?.[0]?.functionDeclarations || []).map((f: Json) => f.name);
    const last = req.contents?.[req.contents.length - 1];
    const answered = (last?.parts || []).some((p: Json) => p.functionResponse);
    if (answered && process.env.DEBUG_TOOLS) console.log("TOOL RESULT", JSON.stringify(last.parts).slice(0, 600));
    const usage = { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 };
    if (!script || answered) {
      return json({ candidates: [{ content: { role: "model", parts: [{ text: script?.reply || "OK." }] }, finishReason: "STOP" }], usageMetadata: usage });
    }
    return json({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: script.tool, args: script.args } }] }, finishReason: "STOP" }], usageMetadata: usage });
  }
  // Anything else — the WhatsApp gateway, Meta, an SMS provider — is recorded and NOT sent.
  outgoing.push({ url, body });
  return json({ success: true, status: "queued", id: `stub-${outgoing.length}` });
}) as typeof fetch;

const { adminDb } = await import("../src/lib/firebaseAdmin");
const geminiRoute = await import("../src/app/api/gemini/route");
const confirmRoute = await import("../src/app/api/gemini/confirm-action/route");
const { respondToStaffMessage } = await import("../src/lib/bot/staffLine");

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

// --- Dates: an open weekday, and the clinic's Friday off --------------------------------------
const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const dayName = (key: string) => new Date(`${key}T12:00:00`).getDay(); // 5 = Friday
const next = (pred: (key: string) => boolean) => {
  for (let i = 2; i < 12; i++) {
    const key = ymd(new Date(Date.now() + i * 86400000));
    if (pred(key)) return key;
  }
  throw new Error("no date");
};
const OPEN_DAY = next((k) => dayName(k) !== 5);
const FRIDAY = next((k) => dayName(k) === 5);

// --- Seed ---------------------------------------------------------------------------------------
async function wipe() {
  const cols = await clinic.listCollections();
  for (const c of cols) {
    for (const d of (await c.get()).docs) {
      for (const sub of await d.ref.listCollections()) for (const s of (await sub.get()).docs) await s.ref.delete();
      await d.ref.delete();
    }
  }
}
await wipe();
await clinic.set({ name: "Staff Line Test", status: "Active", subscriptionTier: "Premium" });
await db.collection("users").doc(DESK).set({
  name: "Hagar",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.appointments", "access.patients", "appointments.add", "appointments.edit"] },
});
await db.collection("users").doc(NOBOOK).set({
  name: "Nada",
  clinicRoles: { [CLINIC]: "Receptionist" },
  clinicPermissions: { [CLINIC]: ["access.appointments", "access.patients"] },
});
await clinic.collection("staff").doc("omar").set({ name: "Dr Omar Sherif", role: "Dentist" });
await clinic.collection("staff").doc("hagar").set({ name: "Hagar", role: "Receptionist", uid: DESK });
await clinic.collection("patients").doc("p1").set({ name: "Mona Adel", phone: "+201000000101" });
await clinic.collection("patients").doc("p2").set({ name: "Karim Fathy", phone: "+201000000102" });
await clinic.collection("settings").doc("clinic_info").set({ clinicName: "Staff Line Test", schedule: { start: "10:00", end: "22:00", offDays: ["friday"], configuredAt: "2026-12-01" } });
await clinic.collection("settings").doc("whatsapp").set({ isPatientAutomationEnabled: true });
// A connected gateway, so the patient's message really goes as far as the send — into the stub.
await db.collection("clinic_secrets").doc(CLINIC).set({ wapilot: { instanceId: "test-instance", apiToken: "test-token", apiBaseUrl: "https://gateway.invalid" } });
// Someone already with Dr Omar at 5 pm on the open day.
await clinic.collection("appointments").doc("busy").set({ patientId: "p2", patientName: "Karim Fathy", date: OPEN_DAY, time: "05:00 PM", duration: 30, doctor: "Dr Omar Sherif", doctorId: "omar", status: "Scheduled" });

const DESK_SENDER = { uid: DESK, role: "Receptionist", name: "Hagar" };
const PHONE = "01011112222";

async function say(text: string, sender = DESK_SENDER) {
  // The line ignores anyone answering faster than a person can; the test is not a person.
  await clinic.collection("staff_line").doc(sender.uid).set({ replyTimesMs: [] }, { merge: true });
  const before = outgoing.length;
  const outcome = await respondToStaffMessage({ clinicId: CLINIC, to: PHONE, text, sender });
  return { outcome, sent: outgoing.slice(before) };
}
const toStaff = (sent: { url: string; body: string }[]) => sent.filter((s) => s.body.includes("201011112222"));
const toPatient = (sent: { url: string; body: string }[], digits: string) => sent.filter((s) => s.body.includes(digits));
const bodyText = (s: { body: string }) => {
  try {
    const b = JSON.parse(s.body);
    return String(b.text || b.message || b.body || s.body);
  } catch {
    return s.body;
  }
};
const booked = async (patientId: string) =>
  (await clinic.collection("appointments").where("patientId", "==", patientId).get()).docs.map((d) => d.data());

const BOOK = (date: string) => ({
  tool: "book_appointment",
  args: { patient: "Mona", date, time: "05:00 PM", doctorName: "Omar", treatment: "Filling" },
  reply: "I prepared this booking.",
});

// --- 1. The ask: one message, nothing written --------------------------------------------------
console.log("the ask is one message and writes nothing");
script = BOOK(OPEN_DAY);
let r = await say("book Mona tomorrow 5 pm with Dr Omar, filling");
check("the staff line offered the model the booking card", offeredTools.includes("book_appointment"), offeredTools);
check("and not the tool that messages a patient on its own", !offeredTools.includes("trigger_whatsapp_appointment"));
const card = toStaff(r.sent).map(bodyText);
check("exactly one message went to the staff member", card.length === 1, card);
const msg = card[0] || "";
for (const part of ["Patient: Mona Adel", `Date: ${OPEN_DAY}`, "Time: 05:00 PM", "Dentist: Dr Omar Sherif", "Treatment: Filling", "Reply *yes* to book or *no* to cancel."]) {
  check(`the message says "${part}"`, msg.includes(part), msg);
}
check("it warns the dentist is busy at that time", /Dr Omar Sherif already has an appointment at that time \(Karim Fathy\)/.test(msg), msg);
check("the yes/no question is the last line", msg.trim().endsWith("Reply *yes* to book or *no* to cancel."), msg);
check("nothing is booked before the yes", (await booked("p1")).length === 0);
check("no message went to the patient", toPatient(r.sent, "201000000101").length === 0);

// --- 2. Yes: booked, and the patient gets the usual message ------------------------------------
console.log("yes books it and tells the patient the usual way");
script = null;
r = await say("yes");
const rows = await booked("p1");
check("one appointment was written", rows.length === 1, rows);
check("as it was shown", rows[0]?.date === OPEN_DAY && rows[0]?.time === "05:00 PM" && rows[0]?.doctor === "Dr Omar Sherif" && rows[0]?.treatment === "Filling", rows[0]);
const pat = toPatient(r.sent, "201000000101").map(bodyText);
check("the patient's booking message reached the (stubbed) gateway once", pat.length === 1, r.sent.map((s) => s.url));
const log = (await clinic.collection("whatsapp_logs").where("patientId", "==", "p1").get()).docs.map((d) => d.data());
check("logged as the calendar's own booking message (appointment_new)", log.some((l) => l.type === "appointment_new"), log);
check("the staff member was told it is booked", toStaff(r.sent).map(bodyText).some((t) => t.includes("Booked")), toStaff(r.sent).map(bodyText));
r = await say("yes");
check("a second yes books nothing more", (await booked("p1")).length === 1);

// --- 3. No: nothing happens ---------------------------------------------------------------------
console.log("no cancels it");
await clinic.collection("patients").doc("p3").set({ name: "Laila Samir", phone: "+201000000103" });
script = { ...BOOK(OPEN_DAY), args: { ...BOOK(OPEN_DAY).args, patient: "Laila", time: "07:00 PM" } };
r = await say("book Laila 7 pm with Omar");
check("staged", toStaff(r.sent).map(bodyText).some((t) => t.includes("Patient: Laila Samir")));
script = null;
r = await say("no");
check("no appointment after no", (await booked("p3")).length === 0);
check("no message to the patient after no", toPatient(r.sent, "201000000103").length === 0);
const rejected = (await clinic.collection("ai_pending_actions").where("status", "==", "rejected").get()).size;
check("the staged booking is marked rejected", rejected === 1);

// --- 4. No answer in 15 minutes: nothing happens ------------------------------------------------
console.log("no answer within 15 minutes leaves nothing behind");
script = { ...BOOK(OPEN_DAY), args: { ...BOOK(OPEN_DAY).args, patient: "Laila", time: "08:00 PM" } };
await say("book Laila 8 pm with Omar");
const line = clinic.collection("staff_line").doc(DESK);
const pending = (await line.get()).data()?.pending;
const action = clinic.collection("ai_pending_actions").doc(pending.id);
const life = (await action.get()).data()!.expiresAt - Date.now();
check("a booking stays open about 15 minutes", life > 14 * 60000 && life <= 15 * 60000, life);
await line.set({ pending: { ...pending, at: Date.now() - 16 * 60000 } }, { merge: true });
await action.update({ expiresAt: Date.now() - 60000 });
script = null; // a late "yes" is now just a word to the assistant, which calls nothing
r = await say("yes");
check("a yes after 15 minutes books nothing", (await booked("p3")).length === 0);
check("and messages no patient", toPatient(r.sent, "201000000103").length === 0);

// --- 5. Arabic, and the clinic's day off --------------------------------------------------------
console.log("arabic, and a day the clinic is closed");
script = { ...BOOK(FRIDAY), args: { ...BOOK(FRIDAY).args, patient: "Laila", time: "06:00 PM" }, reply: "جهزت الحجز." };
r = await say("احجز ليلى الجمعة ٦ مساء مع د عمر");
const ar = toStaff(r.sent).map(bodyText)[0] || "";
for (const part of ["المريض: Laila Samir", `اليوم: ${FRIDAY}`, "الدكتور: Dr Omar Sherif", "العيادة إجازة اليوم ده.", "رد بـ *نعم* للحجز أو *لا* للإلغاء."]) {
  check(`the Arabic message says "${part}"`, ar.includes(part), ar);
}
script = null;
await say("لا");
check("nothing booked on the day off", (await booked("p3")).length === 0);

// --- 6. Same permission as the calendar ---------------------------------------------------------
console.log("someone who may not book on the calendar cannot book here");
script = { ...BOOK(OPEN_DAY), args: { ...BOOK(OPEN_DAY).args, patient: "Laila", time: "09:00 PM" }, reply: "You do not have permission to add appointments." };
r = await say("book Laila 9 pm with Omar", { uid: NOBOOK, role: "Receptionist", name: "Nada" });
check("no yes/no question is asked", !toStaff(r.sent).map(bodyText).some((t) => t.includes("Reply *yes*")), toStaff(r.sent).map(bodyText));
check("nothing is staged for them", !(await clinic.collection("staff_line").doc(NOBOOK).get()).data()?.pending);

// --- 7. The other writes the staff line used to make straight away ------------------------------
console.log("appointments and payments are never written directly from the staff line");
script = { tool: "db_write", args: { collection: "appointments", dataJson: JSON.stringify({ patientId: "p3", patientName: "Laila Samir", date: OPEN_DAY, time: "09:00 PM", doctor: "Dr Omar Sherif" }) }, reply: "Use the booking card." };
await say("just write the appointment for Laila");
check("db_write of an appointment is refused", (await booked("p3")).length === 0);
script = { tool: "db_update", args: { collection: "appointments", documentId: "busy", dataJson: JSON.stringify({ time: "09:00 PM" }) }, reply: "Use the move card." };
await say("change Karim's time to 9 pm");
check("db_update of an appointment is refused", (await clinic.collection("appointments").doc("busy").get()).data()?.time === "05:00 PM");
script = { tool: "reschedule_appointment", args: { appointmentId: "busy", time: "09:00 PM" }, reply: "I prepared the move." };
r = await say("move Karim to 9 pm");
check("a move is staged as a yes/no question", toStaff(r.sent).map(bodyText).some((t) => t.includes("Reply *yes* to do it")), toStaff(r.sent).map(bodyText));
check("and not moved yet", (await clinic.collection("appointments").doc("busy").get()).data()?.time === "05:00 PM");
script = null;
await say("no");

// --- 8. "Any dentist" is General on the staged booking and the staged move (hotfix 2026-12-06) --
console.log("any dentist books and moves as General");
script = { ...BOOK(OPEN_DAY), args: { ...BOOK(OPEN_DAY).args, patient: "Laila", time: "03:00 PM", doctorName: "أي دكتور" } };
r = await say("book Laila 3 pm, any dentist");
const generalCard = toStaff(r.sent).map(bodyText).join("\n");
check("the card names the dentist General", generalCard.includes("Dentist: General"), generalCard);
script = null;
await say("yes");
const lailaRows = await booked("p3");
check("one General appointment was written", lailaRows.length === 1 && lailaRows[0]?.doctor === "" && (lailaRows[0]?.doctorId ?? null) === null, lailaRows);
script = { tool: "reschedule_appointment", args: { appointmentId: "busy", doctorName: "any dentist" }, reply: "I prepared the move." };
r = await say("move Karim to any dentist");
const moveCard = toStaff(r.sent).map(bodyText).join("\n");
check("the move card says Dr Omar Sherif → General", moveCard.includes("Dr Omar Sherif → General"), moveCard);
script = null;
await say("yes");
const movedRow = (await clinic.collection("appointments").doc("busy").get()).data();
check("after yes the visit is General (no dentist, no dentist id)", movedRow?.doctor === "" && (movedRow?.doctorId ?? null) === null, movedRow);

// --- Proof nothing left the machine except to the stub -------------------------------------------
check("every outgoing request went to the stubbed gateway only", outgoing.every((o) => o.url.startsWith("https://gateway.invalid")), outgoing.map((o) => o.url));

await wipe();
await db.collection("clinic_secrets").doc(CLINIC).delete();
authServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
