/**
 * Every place that creates a patient, or can change a phone on one, also saves the phone keys
 * (`phoneKeys` + `phoneKeysV`) the WhatsApp bot finds a patient by with one indexed query. A save
 * path that forgets them breaks nothing you can see: the bot silently goes back to reading the
 * whole patient list for that number, which is slow and costs reads on every message.
 *
 * Source assertions, each anchored to its write, plus a unit test of the recycle-bin restore.
 * Run: npx tsx tests/patientPhoneWritePaths.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { restoreOverrides } from "../src/lib/recycleBin";
import { phoneIndexFields } from "../src/lib/patientPhone";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.log(`not ok - ${name}`);
    console.error(error);
  }
}

/** The text that follows `anchor` (exactly one occurrence) up to `span` characters. */
function after(source: string, anchor: string, span: number): string {
  const at = source.indexOf(anchor);
  assert.ok(at >= 0, `anchor not found: ${anchor}`);
  assert.equal(source.indexOf(anchor, at + 1), -1, `anchor is not unique: ${anchor}`);
  return source.slice(at, at + span);
}

test("new patient form saves the keys", () => {
  const s = src("src/components/NewPatientModal.tsx");
  assert.ok(after(s, 'await addDoc(getClinicCollection("patients"), {', 300).includes("...phoneIndexFields({ phone: normalizedPhone }),"));
});

test("booking a new patient saves the keys", () => {
  const s = src("src/lib/bookingService.ts");
  assert.ok(after(s, 'const pRef = await addDoc(getClinicCollection("patients"), {', 300).includes('...phoneIndexFields({ phone: data.newPatientPhone || "" }),'));
});

test("a lead turned patient saves the keys", () => {
  const s = src("src/lib/leads.ts");
  assert.ok(after(s, 'const pRef = await addDoc(getClinicCollection("patients"), {', 200).includes("...phoneIndexFields({ phone }),"));
});

test("online booking saves the keys", () => {
  const s = src("src/app/api/public/book/route.ts");
  assert.ok(after(s, "const created = await patientsRef.add({", 200).includes("...phoneIndexFields({ phone }),"));
});

test("a patient the WhatsApp bot registers saves the keys", () => {
  const s = src("src/lib/bot/respond.ts");
  assert.ok(after(s, ': await adminClinicCollection(clinicId, "patients").add({', 200).includes("...phoneIndexFields({ phone }),"));
});

test("a patient made from an insurance paper saves the keys", () => {
  const s = src("src/app/api/insurance/claims/route.ts");
  assert.ok(after(s, "tx.create(patientRef, {", 800).includes("...phoneIndexFields({ phone: newPhone }),"));
});

test("the in-app assistant's create and update on patients save the keys", () => {
  const s = src("src/app/api/gemini/route.ts");
  assert.ok(after(s, "await newRef.set({", 250).includes('...(col === "patients" ? phoneIndexFields(data) : {}),'));
  assert.ok(after(s, "await updateRef.set({", 300).includes('...(col === "patients" ? phoneIndexFields({ ...(priorSnap.data() || {}), ...data }) : {}),'));
});

test("the AI connector's write_document on patients saves the keys from the whole record", () => {
  const s = src("src/lib/mcp/tools.ts");
  const block = after(s, "const merge = args.merge !== false;", 700);
  assert.ok(block.includes('if (collection === "patients") {'));
  assert.ok(block.includes("const existing = id && merge ? (await ref.get()).data() : undefined;"));
  assert.ok(block.includes("phoneIndexFields({ ...(existing || {}), ...clean })"));
});

test("editing a patient's file saves the keys of the whole patient", () => {
  const s = src("src/app/(dashboard)/patients/[id]/page.tsx");
  const block = after(s, "const handleUpdate = async (e: React.FormEvent) => {", 3500);
  assert.ok(block.includes("...phoneIndexFields({ ...(patient || {}), phone: normalizedPhone }),"));
});

test("restoring a patient saved before the keys existed brings the keys back", () => {
  const snapshot = { name: "Mona", phone: "0100 123 4567", whatsapp: "+201112223334" };
  const out = restoreOverrides("patients", snapshot);
  const want = phoneIndexFields(snapshot);
  assert.deepEqual(out.phoneKeys, want.phoneKeys);
  assert.equal(want.phoneKeys.length, 2, "both numbers are keyed");
  assert.equal(out.phoneKeysV, want.phoneKeysV);
});

test("restoring any other collection gets no phone keys", () => {
  const out = restoreOverrides("appointments", { phone: "+201001234567" });
  assert.equal("phoneKeys" in out, false);
  assert.equal("phoneKeysV" in out, false);
});

test("census: no file creates a patient without saving the keys", () => {
  // Every source file that holds one of the patient-create calls must also call phoneIndexFields.
  // A new create path written tomorrow fails here until it saves the keys (or is added on purpose).
  const CREATE_CALLS = ['addDoc(getClinicCollection("patients")', '"patients").add(', "patientsRef.add(", "tx.create(patientRef"];
  const root = new URL("../src/", import.meta.url);
  const creators: string[] = [];
  const walk = (dir: URL) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const child = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
      if (entry.isDirectory()) walk(child);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const code = readFileSync(child, "utf8");
        if (CREATE_CALLS.some((c) => code.includes(c))) {
          creators.push(decodeURIComponent(child.href.slice(root.href.length)));
          assert.ok(code.includes("phoneIndexFields("), `${entry.name} creates a patient without phoneIndexFields`);
        }
      }
    }
  };
  walk(root);
  assert.deepEqual(creators.sort(), [
    "app/api/insurance/claims/route.ts",
    "app/api/public/book/route.ts",
    "components/NewPatientModal.tsx",
    "lib/bookingService.ts",
    "lib/bot/respond.ts",
    "lib/leads.ts",
  ]);
});

if (failed) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
