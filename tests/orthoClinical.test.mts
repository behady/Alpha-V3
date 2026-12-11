/**
 * The ortho clinical model: the diagnosis sheet (one per patient) and the visit records.
 *
 *   npx tsx tests/orthoClinical.test.mts
 *
 * Pure: no database, no browser. Covers what the server may store from a browser's input (unknown
 * keys dropped, bad dates and empty visits refused, numbers finite or null, no `undefined` anywhere
 * so Firestore never rejects the write), how a stored doc reads back, the visit order, and that
 * every stage / work-done / appliance id has a label in both languages.
 */

import assert from "node:assert/strict";

const c = await import("../src/lib/ortho/clinical");
const { EMPTY_FINDINGS } = await import("../src/lib/orthoAi");
type OrthoVisit = import("../src/lib/ortho/clinical").OrthoVisit;

let passed = 0;
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg);
  passed++;
}
function eq<T>(a: T, b: T, msg: string) {
  assert.deepEqual(a, b, msg);
  passed++;
}

/** Walks an object and fails on the first `undefined` value, at any depth. */
function noUndefined(v: unknown, path: string) {
  assert.notEqual(v, undefined, `${path} is undefined`);
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) noUndefined(x, `${path}.${k}`);
  }
}

// --- 1. A visit from the browser -------------------------------------------------------------------

{
  const good = { date: "2026-12-11", done: ["wire_change"], wireUpper: "0.016 NiTi" };

  for (const date of ["2026-13-40", "", "2026-02-30", "11-12-2026", undefined]) {
    const r = c.cleanOrthoVisitInput({ ...good, date });
    ok(!r.ok, `visit: date ${JSON.stringify(date)} is refused`);
    if (!r.ok) ok(r.error.includes(" / "), "visit: the refusal is in both languages");
  }
  ok(!c.cleanOrthoVisitInput(null).ok, "visit: null is refused");
  ok(!c.cleanOrthoVisitInput("x").ok, "visit: a string is refused");

  const empty = c.cleanOrthoVisitInput({ date: "2026-12-11", done: [], wireUpper: "  ", wireLower: "", note: "   ", traysFrom: null, traysTo: "" });
  ok(!empty.ok, "visit: nothing done, no wires, no trays, no note is refused");
  ok(!c.cleanOrthoVisitInput({ date: "2026-12-11", done: ["nonsense"] }).ok, "visit: only unknown work ids counts as empty");
  ok(c.cleanOrthoVisitInput({ date: "2026-12-11", note: "Patient missed elastics" }).ok, "visit: a note alone is enough");
  ok(c.cleanOrthoVisitInput({ date: "2026-12-11", traysFrom: 4, traysTo: 6 }).ok, "visit: trays alone are enough");
  ok(c.cleanOrthoVisitInput({ date: "2026-12-11", wireLower: "0.014 NiTi" }).ok, "visit: a wire alone is enough");

  const r = c.cleanOrthoVisitInput({
    date: "2026-12-11",
    done: ["wire_change", "elastics", "wire_change", "hack", 7, "elastics"],
    wireUpper: " 0.016 NiTi ",
    emergency: "yes",
    secret: "drop me",
  });
  assert.ok(r.ok, "visit: the good one passes");
  if (r.ok) {
    eq(r.visit.done, ["wire_change", "elastics"], "visit: only known work ids, each once, order kept");
    eq(r.visit.wireUpper, "0.016 NiTi", "visit: wire trimmed");
    eq(r.visit.emergency, false, "visit: emergency 'yes' is not true");
    ok(!("secret" in r.visit), "visit: unknown keys dropped");
    eq(Object.keys(r.visit).sort(), ["date", "done", "emergency", "nextStep", "note", "traysFrom", "traysTo", "wireLower", "wireUpper"], "visit: exactly the stored fields");
    noUndefined(r.visit, "visit");
  }

  const em = c.cleanOrthoVisitInput({ ...good, emergency: true });
  ok(em.ok && em.visit.emergency === true, "visit: emergency true stays true");
  const em1 = c.cleanOrthoVisitInput({ ...good, emergency: 1 });
  ok(em1.ok && em1.visit.emergency === false, "visit: emergency 1 is false");

  ok(!c.cleanOrthoVisitInput({ date: "2026-12-11", traysFrom: 8, traysTo: 5 }).ok, "visit: trays from > to is refused");
  const oneTray = c.cleanOrthoVisitInput({ date: "2026-12-11", traysFrom: 5, traysTo: 5 });
  ok(oneTray.ok && oneTray.visit.traysFrom === 5 && oneTray.visit.traysTo === 5, "visit: from = to is fine");
  const badTray = c.cleanOrthoVisitInput({ ...good, traysFrom: "abc", traysTo: Infinity });
  ok(badTray.ok && badTray.visit.traysFrom === null && badTray.visit.traysTo === null, "visit: junk trays become null");

  const long = c.cleanOrthoVisitInput({ ...good, note: "x".repeat(5000), nextStep: "y".repeat(500) });
  ok(long.ok && long.visit.note.length === 4000, "visit: a 5000-char note is cut to 4000");
  ok(long.ok && long.visit.nextStep.length === 200, "visit: next step is cut to 200");

  const bare = c.cleanOrthoVisitInput({ date: "2026-12-11", note: "n" });
  assert.ok(bare.ok);
  if (bare.ok) {
    noUndefined(bare.visit, "bare visit");
    eq(bare.visit, { date: "2026-12-11", emergency: false, done: [], wireUpper: "", wireLower: "", traysFrom: null, traysTo: null, note: "n", nextStep: "" }, "visit: missing fields filled with blanks, not undefined");
  }
}

// --- 2. The diagnosis sheet from the browser --------------------------------------------------------

{
  const f = c.cleanOrthoFileInput({
    findings: { overjetMm: "abc", overbiteMm: -2, crowdingUpperMm: 3, molarRight: "II", molarLeft: "IV", hacked: 1 },
    ceph: { sna: 82, snb: "x", anb: 4, impa: null, other: " FMA 28 ", extra: 9 },
    problemList: "p".repeat(5000),
    plan: " Non-extraction, fixed ",
    extraction: "maybe",
    extractionTeeth: "14 24",
    appliance: "fixed",
    expectedMonths: 18,
    stage: "launched",
    currentTray: 3,
    patientId: "someone-else",
    photos: [{ url: "x" }],
    doctorId: "evil",
  });
  ok(!("patientId" in f) && !("photos" in f) && !("doctorId" in f), "file: identity and photos are not taken from the browser");
  eq(Object.keys(f).sort(), ["appliance", "ceph", "currentTray", "expectedMonths", "extraction", "extractionTeeth", "findings", "plan", "problemList", "stage"], "file: exactly the stored fields");
  ok(!("hacked" in f.findings), "file: unknown findings keys dropped");
  eq(Object.keys(f.findings).sort(), Object.keys(EMPTY_FINDINGS).sort(), "file: findings have exactly the findings keys");
  eq(f.findings.overjetMm, null, "file: overjet 'abc' becomes null");
  eq(f.findings.overbiteMm, -2, "file: a negative figure (open bite) is kept");
  eq(f.findings.molarRight, "II", "file: a known class is kept");
  eq(f.findings.molarLeft, "", "file: an unknown class is blanked");
  eq(f.ceph, { sna: 82, snb: null, anb: 4, impa: null, other: "FMA 28" }, "file: ceph numbers finite or null, unknown keys dropped");
  eq(f.problemList.length, 4000, "file: problem list cut to 4000");
  eq(f.plan, "Non-extraction, fixed", "file: plan trimmed");
  eq(f.extraction, "", "file: unknown extraction choice blanked");
  eq(f.appliance, "fixed", "file: a known appliance is kept");
  eq(f.expectedMonths, 18, "file: expected months kept");
  eq(f.stage, "records", "file: unknown stage becomes records");
  eq(f.currentTray, 3, "file: current tray kept");
  noUndefined(f, "file");

  eq(c.cleanOrthoFileInput({ findings: { overjetMm: -2 } }).findings.overjetMm, -2, "file: reverse overjet -2 is kept");
  for (const m of [0, -3, 121, 500, "abc", null]) eq(c.cleanOrthoFileInput({ expectedMonths: m }).expectedMonths, null, `file: expected months ${JSON.stringify(m)} → null`);
  eq(c.cleanOrthoFileInput({ expectedMonths: 120 }).expectedMonths, 120, "file: 120 months is the top");
  eq(c.cleanOrthoFileInput({ stage: "retention" }).stage, "retention", "file: a known stage is kept");
  eq(c.cleanOrthoFileInput({ extraction: "non_extraction" }).extraction, "non_extraction", "file: a known extraction choice is kept");
  eq(c.cleanOrthoFileInput({ appliance: "braces" }).appliance, "", "file: unknown appliance blanked");

  const blank = c.cleanOrthoFileInput(undefined);
  noUndefined(blank, "blank file");
  eq(blank.findings, EMPTY_FINDINGS, "file: nothing in → empty findings");
  eq(blank.stage, "records", "file: nothing in → stage records");
}

// --- 3. Reading stored docs back ---------------------------------------------------------------------

{
  const empty = c.orthoFileFromDoc("p1", undefined);
  eq(
    empty,
    {
      patientId: "p1",
      patientName: "",
      findings: EMPTY_FINDINGS,
      ceph: { sna: null, snb: null, anb: null, impa: null, other: "" },
      problemList: "",
      plan: "",
      extraction: "",
      extractionTeeth: "",
      appliance: "",
      expectedMonths: null,
      stage: "records",
      currentTray: null,
      doctorId: "",
      doctorName: "",
      photos: [],
    },
    "fromDoc: a missing file reads as an empty sheet at stage records",
  );
  noUndefined(empty, "empty file");

  const full = c.orthoFileFromDoc("p2", {
    patientName: "Mona",
    stage: "active",
    doctorId: "d1",
    doctorName: "Dr Ali",
    photos: [{ url: "u", path: "p", addedAt: "2026-12-01T10:00:00.000Z", addedBy: "Dr Ali" }, { nope: true }, "junk"],
    updatedAt: "2026-12-10T09:00:00.000Z",
    updatedByName: "Dr Ali",
  });
  eq(full.patientName, "Mona", "fromDoc: name read");
  eq(full.stage, "active", "fromDoc: stage read");
  eq(full.photos, [{ url: "u", path: "p", addedAt: "2026-12-01T10:00:00.000Z", addedBy: "Dr Ali" }], "fromDoc: only whole photos kept");
  eq(full.updatedAt, "2026-12-10T09:00:00.000Z", "fromDoc: updatedAt read");
  eq(full.updatedByName, "Dr Ali", "fromDoc: updatedByName read");

  const v = c.orthoVisitFromDoc("v1", { patientId: "p1", date: "2026-12-11", done: ["ipr", "zzz"], traysFrom: 2, traysTo: 4, emergency: true, removed: false });
  eq(v.id, "v1", "visitFromDoc: id");
  eq(v.done, ["ipr"], "visitFromDoc: unknown work dropped");
  eq(v.emergency, true, "visitFromDoc: emergency read");
  eq(v.caseId, "", "visitFromDoc: missing strings blank");
  eq(v.photos, [], "visitFromDoc: no photos → []");
  ok(!("createdAt" in v) || typeof v.createdAt === "string", "visitFromDoc: createdAt only when stored");
  noUndefined(v, "visit from doc");
}

// --- 4. Visit order ------------------------------------------------------------------------------------

{
  const mk = (id: string, date: string, createdAt: string, removed = false): OrthoVisit => ({
    ...c.orthoVisitFromDoc(id, { date, createdAt, removed }),
  });
  const list = [
    mk("a", "2026-10-01", "2026-10-01T10:00:00.000Z"),
    mk("b", "2026-12-01", "2026-12-01T09:00:00.000Z"),
    mk("c", "2026-12-01", "2026-12-01T15:00:00.000Z"),
    mk("d", "2026-12-20", "2026-12-20T10:00:00.000Z", true),
    mk("e", "2026-11-05", "2026-11-05T10:00:00.000Z"),
  ];
  const before = list.map((x) => x.id);
  eq(c.sortOrthoVisits(list).map((x) => x.id), ["c", "b", "e", "a"], "sort: newest date first, then newest created; removed hidden");
  eq(list.map((x) => x.id), before, "sort: the input is not changed");
}

// --- 5. Labels ------------------------------------------------------------------------------------------

{
  for (const ar of [true, false]) {
    for (const s of c.ORTHO_STAGES) ok(c.orthoStageLabel(s, ar).trim().length > 0, `label: stage ${s} (${ar ? "ar" : "en"})`);
    for (const d of c.ORTHO_DONE) ok(c.orthoDoneLabel(d, ar).trim().length > 0, `label: done ${d} (${ar ? "ar" : "en"})`);
    for (const a of c.ORTHO_APPLIANCES) ok(c.orthoApplianceLabel(a, ar).trim().length > 0, `label: appliance ${a} (${ar ? "ar" : "en"})`);
  }
  ok(/[؀-ۿ]/.test(c.orthoStageLabel("active", true)), "label: Arabic is Arabic");
  ok(c.orthoStageLabel("active", true) !== c.orthoStageLabel("active", false), "label: the two languages differ");
  ok(c.ORTHO_WIRES.length >= 5 && c.ORTHO_WIRES.every((w) => w.trim().length > 0), "wires: a list of common sizes");
  eq(c.ORTHO_FILE_MAX_PHOTOS, 24, "photos: file cap");
  eq(c.ORTHO_VISIT_MAX_PHOTOS, 6, "photos: visit cap");
}

// --- Photo links: pinned to this project's own bucket ------------------------------------------------

{
  const { acceptOrthoPhoto } = await import("../src/lib/ortho/clinicalPhotos");
  const folder = "clinics/C1/ortho_visits/V1/";
  const path = `${folder}a.jpg`;
  const link = (bucket: string, p = path) => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(p)}?alt=media&token=t`;
  eq(acceptOrthoPhoto(folder, { url: link("own-project.appspot.com"), path }, "own-project.appspot.com"), { url: link("own-project.appspot.com"), path }, "photo: own bucket, own folder is accepted");
  eq(acceptOrthoPhoto(folder, { url: link("other-project.appspot.com"), path }, "own-project.appspot.com"), null, "photo: the same path in another bucket is refused");
  eq(acceptOrthoPhoto(folder, { url: link("own-project.appspot.comx"), path }, "own-project.appspot.com"), null, "photo: a bucket that only starts like ours is refused");
  eq(acceptOrthoPhoto(folder, { url: link("own-project.appspot.com"), path }, ""), null, "photo: no bucket configured refuses every photo");
  eq(acceptOrthoPhoto(folder, { url: `https://firebasestorage.googleapis.com/v0/b/other/o/x?q=/v0/b/own-project.appspot.com/o/${encodeURIComponent(path)}?`, path }, "own-project.appspot.com"), null, "photo: our bucket and path tucked into another link's query is refused");
}

console.log(`${passed} checks passed`);
