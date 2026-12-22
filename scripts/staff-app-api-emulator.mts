/**
 * The website's routes the dentist phone app writes through, served locally against the emulators,
 * so the app can be checked end to end without touching a clinic.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8096 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9096 \
 *     npx tsx scripts/staff-app-api-emulator.mts            (listens on 127.0.0.1:3096)
 *
 * These are the real route handlers, not copies. It refuses to start unless both emulator
 * addresses are given and the project is a demo one, so it can never answer for the live data.
 * See apps/staff/README.md.
 */
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";

const PROJECT = process.env.GCLOUD_PROJECT || "demo-alpha";
if (!PROJECT.startsWith("demo-")) throw new Error(`refusing to run for project "${PROJECT}": only demo- projects`);
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error("set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST (see apps/staff/README.md)");
}

// The Admin SDK wants a key to exist; the emulators never check it.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.FIREBASE_CLIENT_EMAIL = `sa@${PROJECT}.iam.gserviceaccount.com`;
process.env.FIREBASE_PRIVATE_KEY = privateKey;
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "demo";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= PROJECT;

type Handler = (request: Request) => Promise<Response>;
const notebook = await import("../src/app/api/patients/notebook/route");
/** A path alone is a POST; one that reads or takes away names its method first. */
const routes: Record<string, Handler> = {
  "/api/appointments/status": (await import("../src/app/api/appointments/status/route")).POST,
  "/api/appointments/book": (await import("../src/app/api/appointments/book/route")).POST,
  "/api/appointments/delete": (await import("../src/app/api/appointments/delete/route")).POST,
  "GET /api/appointments/delete": (await import("../src/app/api/appointments/delete/route")).GET,
  "/api/appointments/note-lines": (await import("../src/app/api/appointments/note-lines/route")).POST,
  "/api/finance/ledger": (await import("../src/app/api/finance/ledger/route")).POST,
  "/api/finance/receipts": (await import("../src/app/api/finance/receipts/route")).POST,
  "/api/finance/day-close": (await import("../src/app/api/finance/day-close/route")).POST,
  "GET /api/finance/dues-followup": (await import("../src/app/api/finance/dues-followup/route")).GET,
  "/api/patients/create": (await import("../src/app/api/patients/create/route")).POST,
  "GET /api/recalls": (await import("../src/app/api/recalls/route")).GET,
  "/api/recalls/outcome": (await import("../src/app/api/recalls/outcome/route")).POST,
  "/api/call-reminders": (await import("../src/app/api/call-reminders/route")).POST,
  "/api/attendance/punch": (await import("../src/app/api/attendance/punch/route")).POST,
  "/api/patients/notebook": notebook.POST,
  "DELETE /api/patients/notebook": notebook.DELETE,
  "GET /api/patients/money": (await import("../src/app/api/patients/money/route")).GET,
  "/api/clinical/procedures": (await import("../src/app/api/clinical/procedures/route")).POST,
  "/api/lab/cases": (await import("../src/app/api/lab/cases/route")).POST,
  "/api/notifications/raise": (await import("../src/app/api/notifications/raise/route")).POST,
  "/api/ortho": (await import("../src/app/api/ortho/route")).POST,
  "/api/stock": (await import("../src/app/api/stock/route")).POST,
  "PATCH /api/insurance/claims": (await import("../src/app/api/insurance/claims/route")).PATCH,
  "/api/insurance/claims": (await import("../src/app/api/insurance/claims/route")).POST,
  "/api/push/nudge": (await import("../src/app/api/push/nudge/route")).POST,
  // Stand-ins, NOT the real routes: the real ones call an AI model and WhatsApp, which a local check
  // must never do. They answer in the real routes' shapes so the phone's own side can be checked.
  "/api/ai/treatment-plan": standIn(() => ({
    ok: true,
    currency: "EGP",
    priceListId: "",
    questions: [],
    options: [
      {
        title: "Save the tooth",
        description: "",
        total: 7500,
        visits: [
          { label: "Visit 1", daysFromPrevious: 0, durationMinutes: 60, steps: [{ serviceId: "sv-rct", serviceName: "Root canal", teeth: "36", quantity: 1, unitPrice: 2400, estimatedMinutes: 60, note: "", unmatched: false }] },
          {
            label: "Visit 2",
            daysFromPrevious: 7,
            durationMinutes: 60,
            steps: [
              { serviceId: "sv-rct", serviceName: "Root canal", teeth: "36", quantity: 1, unitPrice: 2400, estimatedMinutes: 30, note: "", unmatched: false },
              { serviceId: "sv-crown", serviceName: "Zirconia crown", teeth: "36", quantity: 1, unitPrice: 4500, estimatedMinutes: 30, note: "", unmatched: false },
              { serviceId: "", serviceName: "Fibre post", teeth: "36", quantity: 1, unitPrice: 0, estimatedMinutes: 20, note: "", unmatched: true },
            ],
          },
        ],
      },
      { title: "Remove and replace", description: "", total: 12800, visits: [{ label: "Visit 1", daysFromPrevious: 0, durationMinutes: 45, steps: [{ serviceId: "sv-ext", serviceName: "Simple extraction", teeth: "36", quantity: 1, unitPrice: 800, estimatedMinutes: 30, note: "", unmatched: false }, { serviceId: "sv-implant", serviceName: "Implant placement", teeth: "36", quantity: 1, unitPrice: 12000, estimatedMinutes: 60, note: "", unmatched: false }] }] },
    ],
  })),
  // Mona (pt-p1) is "sent"; anyone else answers as a clinic on manual sending does.
  "/api/whatsapp/send-treatment-plan-pdf": standIn((body) => {
    const pdf = Buffer.from(String(body.pdfBase64 || ""), "base64");
    if (pdf.length < 32 || pdf.subarray(0, 5).toString() !== "%PDF-") return { status: 400, ok: false, error: "Not a PDF" };
    return body.patientId === "pt-p1" ? { ok: true } : { ok: true, manual: true, phone: "201000000002", text: "Your treatment plan from Alpha Dental Clinic.", asLink: true };
  }),
  // The desk's receipt on WhatsApp: a stand-in, never a real message. Mona is "sent"; anyone else is manual.
  "/api/whatsapp/send-patient-message": standIn((body) =>
    body.patientId === "pt-p1" ? { ok: true } : { ok: true, manual: true, phone: "201000000002", text: String(body.message || "") },
  ),
  // "New approval": the real reader calls a paid AI model, so a made-up AXA paper is answered here,
  // checked by the REAL checks; the save that follows goes through the real claims route.
  "/api/insurance/read": standIn(async (body) => {
    const { checkApproval } = await import("../src/lib/insurance/formats");
    const today = new Date().toISOString().slice(0, 10);
    const line = (code: string, description: string, gross: number, share: number) => ({ code, description, unitsRequested: 1, grossPerUnit: gross, grossTotal: gross, unitsApproved: 1, patientShare: share, approvedAmount: gross - share, comment: "", confidence: 0.97, teeth: [] as string[] });
    const extraction = {
      header: { approvalNumber: "7300125", approvalDate: today, policyNumber: "", employer: "", certificateNumber: "AXA-1-234567", dependentCode: "", paperPatientName: "KARIM HASSAN", paperPatientNameAr: "كريم حسن", providerCode: "", physician: "", statusText: "completed", diagnosisCode: "", estimatedCost: null, requestedTotal: 1500, approvedTotal: 1200, patientShareTotal: 300, collectNote: null, terminationDate: null, comment: "", confidence: {}, copayPercent: 20 },
      lines: [line("D2391", "Composite filling", 1000, 200), line("D1110", "Scaling and polish", 500, 100)],
    };
    return { ok: true, docId: String(body.docId || ""), format: "axa", extraction, checks: checkApproval("axa", extraction as never, { today } as never), match: { kind: "exact", patientId: "pt-p2" }, duplicate: null, inBin: null, wording: {} };
  }),
  // "Call the desk": the phone ring is never sent here; the summon itself is written by the app.
  "/api/push/summon": standIn(() => ({ ok: true, skipped: true, reason: "emulator" })),
  // The bot switch is the real route: it only writes the chat's own fields.
  "/api/whatsapp/bot-switch": (await import("../src/app/api/whatsapp/bot-switch/route")).POST,
  // A chat reply: never a real message. The line lands in the thread as the real route files it;
  // a reply to Karim (no gateway story) answers "queued", as a clinic with no WhatsApp line does.
  "/api/whatsapp/reply": async (request) => {
    if (!(request.headers.get("authorization") || "").startsWith("Bearer ")) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const clinicId = String(body.clinicId || "");
    const key = String(body.phone || "").replace(/\D/g, "");
    if (!clinicId || !key) return Response.json({ ok: false, error: "phone is required" }, { status: 400 });
    const { adminDb } = await import("../src/lib/firebaseAdmin");
    const now = Date.now();
    const text = body.template === "followup" ? "Hello, this is Alpha Dental Clinic following up on your visit." : String(body.text || "");
    const media = body.media && typeof body.media === "object" ? (body.media as Record<string, unknown>) : null;
    const chat = adminDb().doc(`clinics/${clinicId}/whatsapp_conversations/${key}`);
    await chat.collection("messages").add({ direction: "out", author: "staff", text, at: now, status: "sent", ...(media ? { mediaUrl: String(media.url || ""), mime: String(media.mime || ""), kind: String(media.kind || "") } : {}) });
    await chat.set({ lastText: text || "📷", lastAt: now, lastDirection: "out", lastAuthor: "staff", humanActiveAtMs: now }, { merge: true });
    return Response.json(key.endsWith("0005") ? { ok: true, mode: "queued" } : { ok: true, mode: "sent" });
  },
  "/api/whatsapp/send-prescription-pdf": standIn((body) => {
    const pdf = Buffer.from(String(body.pdfBase64 || ""), "base64");
    if (pdf.length < 32 || pdf.subarray(0, 5).toString() !== "%PDF-") return { status: 400, ok: false, error: "File is not a valid PDF" };
    return body.patientId === "pt-p1" ? { ok: true } : { ok: true, manual: true, phone: "201000000002", text: "Your prescription from Alpha Dental Clinic.", asLink: true };
  }),
};

/** A canned answer for a signed-in caller, in the real route's shape. */
function standIn(answer: (body: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>>): Handler {
  return async (request) => {
    if (!(request.headers.get("authorization") || "").startsWith("Bearer ")) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const { status, ...rest } = (await answer(body)) as { status?: number };
    return Response.json(rest, { status: status ?? 200 });
  };
}

const PORT = Number(process.env.STAFF_APP_API_PORT || 3096);
const STORAGE_PORT = 9196;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS" };

createServer((req, res) => {
  const path = (req.url || "").split("?")[0];
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS).end();
    return;
  }
  const method = req.method || "POST";
  const handler = routes[method === "POST" ? path : `${method} ${path}`];
  if (!handler) {
    res.writeHead(404, { ...CORS, "content-type": "application/json" }).end('{"ok":false,"error":"no such route here"}');
    return;
  }
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", async () => {
    try {
      const answer = await handler(
        new Request(`http://127.0.0.1:${PORT}${req.url || path}`, {
          method,
          headers: { "content-type": "application/json", authorization: String(req.headers.authorization || "") },
          // The route only attaches a picture whose link is Google's own; the Storage emulator's link
          // is local. Rewritten HERE, in the check tool, so the app and the route stay as they ship.
          ...(method === "GET" ? null : { body: (Buffer.concat(chunks).toString("utf8") || "{}").split(`http://127.0.0.1:${STORAGE_PORT}/`).join("https://firebasestorage.googleapis.com/") }),
        }),
      );
      const text = await answer.text();
      console.log(`${answer.status} ${method} ${path}`);
      res.writeHead(answer.status, { ...CORS, "content-type": "application/json" }).end(text);
    } catch (error) {
      console.error(path, error);
      res.writeHead(500, { ...CORS, "content-type": "application/json" }).end('{"ok":false}');
    }
  });
}).listen(PORT, "127.0.0.1", () => console.log(`staff app routes on http://127.0.0.1:${PORT} (project ${PROJECT})`));
