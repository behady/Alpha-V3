/**
 * Dentist web part 10, Task 2: the patient notebook in the Notes tab (W10).
 *
 *   npm run test:notebook-ui
 *
 * 1. The rules the section uses (lib/patientNotebook): the words in English and Arabic, hidden
 *    entries left out, newest first, "Hide" only for the writer or the Owner / an Admin, and the
 *    "name · role · date" line under each entry.
 * 2. Source pins: the section sits at the top of the Notes tab and everything the tab showed
 *    before is still read and rendered; the section reads the collection live and writes only
 *    through /api/patients/notebook.
 * 3. A deleted patient takes the notebook into the recycle bin (the end-to-end case is in
 *    tests/patientNotebookRoute.test.mts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  NOTEBOOK_MAX_CHARS,
  NOTEBOOK_WORDS,
  PATIENT_NOTEBOOK_COLLECTION,
  cleanNotebookText,
  mayHideEntry,
  notebookByline,
  notebookEntryFrom,
  visibleNewestFirst,
} from "../src/lib/patientNotebook";
import { PATIENT_CASCADE_COLLECTIONS, checkCascadeAllowed, describeLinked } from "../src/lib/recycleBin";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const ts = (iso: string) => ({ toMillis: () => Date.parse(iso) });
const entry = (id: string, over: Record<string, unknown> = {}) =>
  notebookEntryFrom(id, { patientId: "p1", text: `text ${id}`, uid: "u1", name: "Dr. Rania", role: "Dentist", at: ts("2026-12-10T09:00:00Z"), ...over });

// ------------------------------------------------------------------------------------- the words

check("labels in English and Arabic", () => {
  assert.deepEqual(NOTEBOOK_WORDS.title, { en: "Notebook", ar: "الدفتر" });
  assert.deepEqual(NOTEBOOK_WORDS.placeholder, { en: "Write a note for the team…", ar: "اكتب ملاحظة للفريق…" });
  assert.deepEqual(NOTEBOOK_WORDS.add, { en: "Add", ar: "إضافة" });
  assert.deepEqual(NOTEBOOK_WORDS.hide, { en: "Hide", ar: "إخفاء" });
  assert.deepEqual(NOTEBOOK_WORDS.confirmHide, { en: "Hide this note? It stays in the records.", ar: "نخفي الملاحظة؟ هتفضل محفوظة في السجل." });
  assert.deepEqual(NOTEBOOK_WORDS.empty, { en: "No notes yet.", ar: "لسه مفيش ملاحظات." });
});

check("text: trimmed, 1..2000 characters, Arabic counted as characters", () => {
  assert.equal(NOTEBOOK_MAX_CHARS, 2000);
  assert.deepEqual(cleanNotebookText("  hi  "), { ok: true, text: "hi" });
  assert.deepEqual(cleanNotebookText("   "), { ok: false, reason: "empty" });
  assert.deepEqual(cleanNotebookText(null), { ok: false, reason: "empty" });
  assert.equal(cleanNotebookText("ض".repeat(2000)).ok, true);
  assert.deepEqual(cleanNotebookText("ض".repeat(2001)), { ok: false, reason: "tooLong" });
});

// ------------------------------------------------------------------------------------- the list

check("hidden entries are left out; newest first; an entry still without a time sits on top", () => {
  const list = visibleNewestFirst([
    entry("old", { at: ts("2026-12-01T09:00:00Z") }),
    entry("hidden", { at: ts("2026-12-09T09:00:00Z"), hiddenAt: ts("2026-12-09T10:00:00Z"), hiddenByName: "Admin" }),
    entry("new", { at: ts("2026-12-10T09:00:00Z") }),
    entry("pending", { at: null }),
    entry("mid", { at: ts("2026-12-05T09:00:00Z") }),
  ]);
  assert.deepEqual(list.map((e) => e.id), ["pending", "new", "mid", "old"]);
});

check("a stored entry is read safely: missing fields never become undefined text", () => {
  const e = notebookEntryFrom("x", { patientId: "p1" });
  assert.equal(e.text, "");
  assert.equal(e.name, "");
  assert.equal(e.role, "");
  assert.equal(e.hidden, false);
  assert.equal(notebookEntryFrom("y", { hiddenAt: ts("2026-12-10T09:00:00Z") }).hidden, true);
});

check("Hide is offered to the writer, the Owner and an Admin only", () => {
  const e = entry("a", { uid: "rania" });
  assert.equal(mayHideEntry(e, { uid: "rania", role: "Dentist" }), true, "the writer");
  assert.equal(mayHideEntry(e, { uid: "faten", role: "Receptionist" }), false, "someone else");
  assert.equal(mayHideEntry(e, { uid: "faten", role: "Dentist" }), false, "another dentist");
  assert.equal(mayHideEntry(e, { uid: "boss", role: "Owner" }), true);
  assert.equal(mayHideEntry(e, { uid: "adm", role: "Admin" }), true);
  assert.equal(mayHideEntry(e, { uid: "", role: "Dentist" }), false, "nobody signed in");
  assert.equal(mayHideEntry(entry("b", { uid: "" }), { uid: "", role: "Receptionist" }), false, "an unsigned entry is not everyone's");
});

check("each entry shows name · role · date/time, the role in the reader's language", () => {
  const e = entry("a", { name: "Dr. Rania", role: "Dentist", at: ts("2026-12-10T09:05:00Z") });
  const en = notebookByline(e, false);
  assert.match(en, /^Dr\. Rania · Dentist · /);
  assert.match(en, /2026/);
  const ar = notebookByline(e, true);
  assert.match(ar, /^Dr\. Rania · طبيب · /);
  assert.equal(notebookByline(entry("b", { at: null }), false), "Dr. Rania · Dentist", "no time yet: no date part");
  assert.equal(notebookByline(entry("c", { name: "", role: "" }), false).length > 0, true, "never blank");
});

// --------------------------------------------------------------------------------- source pins

const notesTab = src("src/components/patients/PatientNotesTab.tsx");
const section = src("src/components/patients/PatientNotebook.tsx");
const api = src("src/lib/patientNotebookApi.ts");

check("the Notes tab shows the notebook first, and everything it showed before", () => {
  assert.match(notesTab, /import PatientNotebook from "@\/components\/patients\/PatientNotebook";/);
  const at = notesTab.indexOf("<PatientNotebook patientId={String(patientId)} />");
  assert.ok(at > 0, "the section is rendered");
  const allNotes = notesTab.indexOf('{L("All Notes", "كل الملاحظات")}');
  assert.ok(allNotes > at, "above the All Notes header");
  // The old sources are all still read and shown.
  assert.match(notesTab, /getClinicCollection\("clinical_notes"\), where\("patientId", "in", idVariants\)/);
  assert.match(notesTab, /getClinicCollection\("leads"\), where\("patientId", "==", String\(patientId\)\)/);
  for (const s of ["clinical", "diagnosis", "appointment", "prescription", "media", "lead", "profile"]) {
    assert.ok(notesTab.includes(`source: "${s}"`), `the ${s} notes are still built`);
  }
  assert.ok(!notesTab.includes("patient_notebook"), "the old timeline does not mix notebook entries in");
});

check("the section reads live and never writes Firestore itself", () => {
  assert.match(section, /getClinicCollection\(PATIENT_NOTEBOOK_COLLECTION\), where\("patientId", "==", patientId\)/);
  assert.ok(!/orderBy\(/.test(section), "sorted on the page: no new index to deploy");
  assert.ok(!/\b(setDoc|addDoc|updateDoc|deleteDoc|writeBatch|runTransaction)\b/.test(section), "no direct writes");
  assert.match(section, /visibleNewestFirst\(/);
  assert.match(section, /mayHideEntry\(/);
  assert.match(section, /window\.confirm\(/);
  assert.match(section, /maxLength=\{NOTEBOOK_MAX_CHARS\}/);
  assert.equal(PATIENT_NOTEBOOK_COLLECTION, "patient_notebook");
  assert.match(api, /fetch\("\/api\/patients\/notebook"/);
  assert.match(api, /send\("DELETE", \{ entryId \}\)/, "hide is a DELETE to the route");
  for (const [name, text] of [["section", section], ["api", api], ["lib", src("src/lib/patientNotebook.ts")]]) {
    assert.ok(!text.includes("(?<"), `${name}: no regex lookbehind in client code`);
  }
});

check("yellow is a fill only: the section never writes text in the accent", () => {
  assert.ok(!/text-(accent|yellow|amber)-?\w*/.test(section.replace(/text-accent-ink/g, "")), "no yellow text");
});

// ------------------------------------------------------------------------------------ the bin

check("a deleted patient takes the notebook to the recycle bin and brings it back", () => {
  assert.ok((PATIENT_CASCADE_COLLECTIONS as readonly string[]).includes("patient_notebook"));
  assert.equal(describeLinked({ patient_notebook: 2 }, false), "2 notebook notes");
  assert.equal(describeLinked({ patient_notebook: 2 }, true), "ملاحظات الدفتر (2)");
  assert.equal(checkCascadeAllowed({ patient_notebook: 1 }, { role: "Assistant", permissions: ["patients.delete"] }), true);
  assert.notEqual(checkCascadeAllowed({ patient_notebook: 1 }, { role: "Assistant", permissions: [] }), true);
});

console.log(`\npatientNotebookUi: ${passed} passed`);
