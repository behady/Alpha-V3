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
  "/api/appointments/note-lines": (await import("../src/app/api/appointments/note-lines/route")).POST,
  "/api/call-reminders": (await import("../src/app/api/call-reminders/route")).POST,
  "/api/attendance/punch": (await import("../src/app/api/attendance/punch/route")).POST,
  "/api/patients/notebook": notebook.POST,
  "DELETE /api/patients/notebook": notebook.DELETE,
  "GET /api/patients/money": (await import("../src/app/api/patients/money/route")).GET,
  "/api/clinical/procedures": (await import("../src/app/api/clinical/procedures/route")).POST,
  "/api/lab/cases": (await import("../src/app/api/lab/cases/route")).POST,
  "/api/notifications/raise": (await import("../src/app/api/notifications/raise/route")).POST,
};

const PORT = Number(process.env.STAFF_APP_API_PORT || 3096);
const STORAGE_PORT = 9196;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, DELETE, OPTIONS" };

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
