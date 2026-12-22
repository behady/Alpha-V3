// Is the ruleset Firebase enforces the one in this checkout? A deploy can print success and release
// nothing, and nobody notices, because the old rules keep working. Read-only.
//   node scripts/check-live-rules.mjs firestore|storage     (needs application default credentials)
import { readFileSync } from "node:fs";
import { GoogleAuth } from "google-auth-library";

const project = process.env.FIREBASE_PROJECT;
const which = process.argv[2];
if (!project || !["firestore", "storage"].includes(which)) {
  console.error("Usage: FIREBASE_PROJECT=<id> node scripts/check-live-rules.mjs firestore|storage");
  process.exit(2);
}
const client = await new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] }).getClient();
const get = async (path) => (await client.request({ url: `https://firebaserules.googleapis.com/v1/${path}` })).data;
const clean = (s) => s.replace(/\r/g, "").trim();

const { releases = [] } = await get(`projects/${project}/releases`);
const prefix = which === "firestore" ? "/releases/cloud.firestore/default" : "/releases/firebase.storage/";
const release = releases.find((r) => r.name.includes(prefix));
if (!release) {
  console.error(`No live ${which} ruleset found.`);
  process.exit(1);
}
const live = (await get(release.rulesetName)).source.files[0].content;
if (clean(live) !== clean(readFileSync(`${which}.rules`, "utf8"))) {
  console.error(`The live ${which} rules are NOT the ones in ${which}.rules. Last released ${release.updateTime}.`);
  process.exit(1);
}
console.log(`Live ${which} rules match ${which}.rules (released ${release.updateTime}).`);
