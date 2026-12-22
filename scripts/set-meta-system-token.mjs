/**
 * Stores a new Meta system-user token (Business settings → System users → "Ahmed Tarek" →
 * Generate new token) and checks it can answer Facebook and Instagram messages.
 *
 *   node scripts/set-meta-system-token.mjs --token=<the token you generated>
 *   node scripts/set-meta-system-token.mjs --check        (checks the stored one, changes nothing)
 *
 * The owner runs this himself: the token is typed here and goes straight into the server-only
 * doc meta_integrations/config.systemUserToken. It is never printed — only the permission names
 * it carries. Lead forms, the ads report and the Facebook/Instagram switch all read it from there.
 *
 * Uses the same .env.local admin credentials and the named "default" database as every other
 * script here.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GRAPH = "https://graph.facebook.com/v23.0";
const NEEDED = ["pages_messaging", "pages_manage_metadata", "pages_show_list", "instagram_basic", "instagram_manage_messages", "leads_retrieval"];

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  })
);

for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq === -1) continue;
  const key = trimmed.slice(0, eq).trim();
  if (process.env[key]) continue;
  process.env[key] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
}

const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
const privateKey = (process.env.FIREBASE_PRIVATE_KEY || "").replace(/^["']|["']$/g, "").replace(/\\n/g, "\n").trim();
if (!projectId || !clientEmail || !privateKey) throw new Error("Missing Firebase admin env in .env.local");
if (getApps().length === 0) initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
const db = getFirestore(getApps()[0], "default");
const ref = db.doc("meta_integrations/config");

let token = typeof args.token === "string" ? args.token.trim() : "";
if (!token && args.check) token = String((await ref.get()).data()?.systemUserToken || "");
if (!token) throw new Error("Usage: node scripts/set-meta-system-token.mjs --token=<token>   (or --check)");

const res = await fetch(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(token)}`);
const body = await res.json().catch(() => ({}));
if (!res.ok || !body?.data?.is_valid) {
  console.log(`✗ Meta says this token does not work: ${body?.error?.message || body?.data?.error?.message || res.status}`);
  console.log("Nothing was saved.");
  process.exit(1);
}
const scopes = Array.isArray(body.data.scopes) ? body.data.scopes : [];
console.log("Permissions on this token:");
for (const p of NEEDED) console.log(`  ${scopes.includes(p) ? "✓" : "✗"} ${p}`);
const missing = NEEDED.filter((p) => !scopes.includes(p));

if (args.token) {
  // Lead forms must never lose their token: a token without leads access is not saved.
  if (!scopes.includes("leads_retrieval")) {
    console.log("\n✗ Not saved: this token has no leads_retrieval, so lead forms would stop. Tick it too and generate again.");
    process.exitCode = 1;
    await db.terminate();
    process.exit();
  }
  await ref.set({ systemUserToken: token, systemUserTokenUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log("\n✓ Saved.");
}
console.log(
  missing.length
    ? `\nStill missing: ${missing.join(", ")} — tick them when generating the token.`
    : "\n✓ Ready: now switch on Chats → Settings → Facebook & Instagram messages."
);
await db.terminate();
