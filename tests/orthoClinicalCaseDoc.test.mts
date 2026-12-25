/**
 * The ortho clinical case document: reading a stored case, making a new one, cleaning what a browser
 * sends, and turning a patch into the fields to write. Pure, no emulator.
 *
 *   npx --yes tsx tests/orthoClinicalCaseDoc.test.mts
 */

import assert from "node:assert/strict";
import {
  applyOrthoPatch, cephSectionAfter, keptOrthoPhoto, mergeOrthoUpdate, newOrthoCaseData, orthoCaseFromDoc, orthoCephText,
  orthoNoteHistory, orthoSectionKeys, sanitizeLandmarks, sanitizeSections, type OrthoPhotoRef,
} from "../src/lib/orthoClinical/caseDoc";
import { withCephSection } from "../src/lib/orthoClinical/compose";
import { caseImagePathAllowed, storagePathFromDownloadUrl } from "../src/lib/orthoClinical/serverMedia";
import {
  CEPH_LANDMARK_IDS, DIAGNOSIS_SECTION_KEYS, ORTHO_CLINICAL_COLLECTION, ORTHO_LIMITS, PLAN_SECTION_KEYS, emptyCeph, emptyNote,
  type OrthoClinicalCase,
} from "../src/lib/orthoClinical/types";

const NOW = 1_800_000_000_000;
const WHO = { uid: "u1", name: "Dr Test" };

/** Nothing written to Firestore may hold `undefined` (it rejects the whole write). */
function assertNoUndefined(value: unknown, where = "value") {
  if (value === undefined) assert.fail(`${where} is undefined`);
  if (Array.isArray(value)) value.forEach((v, i) => assertNoUndefined(v, `${where}[${i}]`));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) assertNoUndefined(v, `${where}.${k}`);
  }
}

// ---- where cases are kept --------------------------------------------------------------------

// Never `ortho_cases`: the old Android app on clinic phones reads every document there and loses
// its whole ortho list on one of this shape (a `diagnosis` that is a map, not text).
assert.notEqual(ORTHO_CLINICAL_COLLECTION, "ortho_cases");
assert.equal(ORTHO_CLINICAL_COLLECTION, "ortho_ai_reports");

// ---- a new case ------------------------------------------------------------------------------

const fresh = newOrthoCaseData("P1", "Test Patient", WHO, NOW);
assertNoUndefined(fresh, "new case");
assert.equal(fresh.schema, "clinical-2");
assert.equal(fresh.status, "open");
assert.equal(fresh.step, 1);
assert.deepEqual(fresh.ceph, emptyCeph());
assert.deepEqual(fresh.photos, []);
assert.deepEqual(fresh.diagnosis, emptyNote());
assert.deepEqual(fresh.plan, emptyNote());
assert.equal(fresh.createdAtMs, NOW);
assert.equal(fresh.updatedAtMs, NOW);
assert.equal(fresh.createdBy, "u1");
assert.equal(fresh.updatedByName, "Dr Test");
assert.equal(newOrthoCaseData("P1", "", { uid: "", name: "" }, NOW).patientName, "");

// What was written reads back as the same case.
const base = orthoCaseFromDoc("C1", fresh) as OrthoClinicalCase;
assert.deepEqual(base, { id: "C1", ...fresh });

// ---- reading stored documents ----------------------------------------------------------------

assert.equal(orthoCaseFromDoc("x", null), null);
assert.equal(orthoCaseFromDoc("x", "text"), null);
assert.equal(orthoCaseFromDoc("x", []), null);
assert.equal(orthoCaseFromDoc("x", {}), null);
// An older document of another shape in the same collection stays invisible.
assert.equal(orthoCaseFromDoc("old", { patientId: "P1", status: "active", analysis: { sna: 82 } }), null);
assert.equal(orthoCaseFromDoc("old", { schema: "clinical-1", patientId: "P1" }), null);

// Only the schema is required: everything else is filled with its empty value.
const bare = orthoCaseFromDoc("B", { schema: "clinical-2" }) as OrthoClinicalCase;
assert.equal(bare.id, "B");
assert.equal(bare.patientId, "");
assert.equal(bare.status, "open");
assert.equal(bare.step, 1);
assert.deepEqual(bare.ceph, emptyCeph());
assert.deepEqual(bare.photos, []);
assert.deepEqual(bare.diagnosis, emptyNote());
assert.equal(bare.createdAtMs, 0);
assert.equal(bare.updatedAtMs, 0);

const messy = orthoCaseFromDoc("M", {
  schema: "clinical-2",
  patientId: "P9",
  patientName: 42,
  status: "done",
  step: 7,
  createdAtMs: 5,
  ceph: {
    image: { url: "https://x/y.jpg", path: "clinics/c/patients/P9/media/a.jpg", mediaId: "", width: 1200, height: 900 },
    landmarks: { S: { x: 0.5, y: 0.25 }, N: { x: "0.1", y: 0.2 }, Bogus: { x: 0.1, y: 0.1 }, A: { x: 2, y: -1 } },
    aiLandmarks: "nope",
    aiConfidence: { S: 0.9, N: "high", A: 7 },
    moved: ["A", "A", "Nope", 3, "S"],
    model: "mixed-2026-12-24",
    tracedAtMs: "soon",
    mmPerPx: -1,
    skipped: "yes",
    noticeAckBy: "u1",
    noticeAckAtMs: 99,
  },
  photos: [
    { id: "a", slot: "face_front", url: "https://x/a.jpg", path: "p", mediaId: "M1", addedAtMs: 3 },
    { id: "a", slot: "face_smile", url: "https://x/dup.jpg" },
    { id: "b", slot: "moon", url: "https://x/b.jpg" },
    { id: "", slot: "extra", url: "https://x/c.jpg" },
    { id: "d", slot: "extra" },
    "junk",
  ],
  diagnosis: { source: "كلام الدكتور", sections: [{ key: "summary", body: " Class II " }, { key: "appliance", body: "wrong kind" }], updatedAtMs: 7, aiAtMs: 0 },
  plan: "nope",
}) as OrthoClinicalCase;
assert.equal(messy.patientName, "");
assert.equal(messy.status, "done");
assert.equal(messy.step, 1);
assert.equal(messy.updatedAtMs, 5, "a missing updatedAtMs falls back to the creation time");
assert.deepEqual(messy.ceph.image, { url: "https://x/y.jpg", path: "clinics/c/patients/P9/media/a.jpg", mediaId: null, width: 1200, height: 900 });
assert.deepEqual(messy.ceph.landmarks, { S: { x: 0.5, y: 0.25 }, A: { x: 1, y: 0 } });
assert.deepEqual(messy.ceph.aiLandmarks, {});
assert.deepEqual(messy.ceph.aiConfidence, { S: 0.9, A: 1 });
assert.deepEqual(messy.ceph.moved, ["S", "A"]);
assert.equal(messy.ceph.tracedAtMs, null);
assert.equal(messy.ceph.mmPerPx, null);
assert.equal(messy.ceph.skipped, false);
assert.equal(messy.ceph.noticeAckAtMs, 99);
assert.deepEqual(messy.photos, [
  { id: "a", slot: "face_front", url: "https://x/a.jpg", path: "p", mediaId: "M1", addedAtMs: 3 },
  { id: "b", slot: "extra", url: "https://x/b.jpg", path: "", mediaId: null, addedAtMs: 0 },
]);
assert.deepEqual(messy.diagnosis, { source: "كلام الدكتور", sections: [{ key: "summary", body: "Class II" }], updatedAtMs: 7, aiAtMs: null });
assert.deepEqual(messy.plan, emptyNote());

// A film without a usable size is no film: angles cannot be measured on it.
for (const image of [{ url: "https://x/y.jpg", width: 0, height: 10 }, { url: "https://x/y.jpg" }, { width: 10, height: 10 }, { url: "", width: 1, height: 1 }]) {
  assert.equal((orthoCaseFromDoc("i", { schema: "clinical-2", ceph: { image } }) as OrthoClinicalCase).ceph.image, null);
}

// ---- landmarks -------------------------------------------------------------------------------

assert.deepEqual(sanitizeLandmarks(null), {});
assert.deepEqual(sanitizeLandmarks([{ x: 1, y: 1 }]), {});
assert.deepEqual(
  sanitizeLandmarks({
    N: { x: 0.2, y: 0.3 }, S: { x: 1.5, y: -0.2 }, Or: { x: Number.NaN, y: 0.5 }, Po: { x: Infinity, y: 0.5 },
    ANS: { x: "0.5", y: 0.5 }, PNS: null, A: { x: 0.5 }, Zz: { x: 0.5, y: 0.5 }, Pogs: { x: 0, y: 1, extra: "ignored" },
  }),
  { S: { x: 1, y: 0 }, N: { x: 0.2, y: 0.3 }, Pogs: { x: 0, y: 1 } },
);
// Keys come out in the order the landmarks are shown, whatever order they arrived in.
assert.deepEqual(Object.keys(sanitizeLandmarks({ Pogs: { x: 0, y: 0 }, S: { x: 0, y: 0 }, Me: { x: 0, y: 0 } })), ["S", "Me", "Pogs"]);
// Values are kept exact, so an untouched point stays equal to the model's answer.
assert.equal(sanitizeLandmarks({ S: { x: 0.123456789012, y: 0.5 } }).S?.x, 0.123456789012);
const all = Object.fromEntries(CEPH_LANDMARK_IDS.map((id, i) => [id, { x: i / 100, y: 1 - i / 100 }]));
assert.equal(Object.keys(sanitizeLandmarks(all)).length, 29);

// ---- sections --------------------------------------------------------------------------------

assert.deepEqual(orthoSectionKeys("diagnosis"), DIAGNOSIS_SECTION_KEYS);
assert.deepEqual(orthoSectionKeys("plan"), PLAN_SECTION_KEYS);
assert.deepEqual(sanitizeSections(null, "diagnosis"), []);
assert.deepEqual(sanitizeSections({ key: "summary", body: "x" }, "diagnosis"), []);
assert.deepEqual(
  sanitizeSections(
    [
      { key: "summary", body: "  Skeletal Class II.  " },
      { key: "chief_complaint", body: "Crowding" },
      { key: "appliance", body: "a plan key in a diagnosis" },
      { key: "made_up", body: "x" },
      { key: "dental", body: "   " },
      { key: "skeletal", body: 12 },
      { key: 5, body: "x" },
      null,
      "junk",
      { key: " extraoral ", body: "Convex profile\r\nCompetent lips" },
    ],
    "diagnosis",
  ),
  [
    { key: "chief_complaint", body: "Crowding" },
    { key: "extraoral", body: "Convex profile\nCompetent lips" },
    { key: "summary", body: "Skeletal Class II." },
  ],
);
// The same key twice is joined, not dropped.
assert.deepEqual(sanitizeSections([{ key: "appliance", body: "MBT 0.022" }, { key: "appliance", body: "TPA" }], "plan"), [{ key: "appliance", body: "MBT 0.022\nTPA" }]);
// "cephalometric" is a diagnosis key (code writes it), and is not a plan key.
assert.deepEqual(sanitizeSections([{ key: "cephalometric", body: "SNA 82" }], "diagnosis"), [{ key: "cephalometric", body: "SNA 82" }]);
assert.deepEqual(sanitizeSections([{ key: "cephalometric", body: "SNA 82" }], "plan"), []);
// A body is cut at the limit.
const long = sanitizeSections([{ key: "notes", body: "x".repeat(ORTHO_LIMITS.sectionBody + 500) }], "plan");
assert.equal(long[0].body.length, ORTHO_LIMITS.sectionBody);
// Every key of a kind fits under the section cap, in canonical order.
const every = sanitizeSections([...PLAN_SECTION_KEYS].reverse().map((key) => ({ key, body: key })), "plan");
assert.deepEqual(every.map((s) => s.key), [...PLAN_SECTION_KEYS]);
assert.ok(every.length <= ORTHO_LIMITS.sections);

// ---- applying a patch ------------------------------------------------------------------------

const FILM = { url: "https://x/f.jpg", path: "clinics/c/patients/P1/media/f.jpg", mediaId: null, width: 2000, height: 1600 };
const withFilm: OrthoClinicalCase = {
  ...base,
  ceph: {
    ...emptyCeph(), image: FILM,
    landmarks: { S: { x: 0.3, y: 0.3 }, N: { x: 0.6, y: 0.3 }, A: { x: 0.6, y: 0.5 } },
    aiLandmarks: { S: { x: 0.3, y: 0.3 }, N: { x: 0.6, y: 0.3 }, A: { x: 0.61, y: 0.5 } },
    moved: ["A"],
    model: "mixed-2026-12-24",
  },
};

function ok(current: OrthoClinicalCase, patch: unknown) {
  const r = applyOrthoPatch(current, patch, NOW);
  if (!r.ok) assert.fail(`expected ok, got: ${r.error}`);
  assertNoUndefined(r.update, "update");
  return r;
}
function bad(current: OrthoClinicalCase, patch: unknown) {
  const r = applyOrthoPatch(current, patch, NOW);
  assert.equal(r.ok, false, `expected a refusal for ${JSON.stringify(patch)}`);
  if (r.ok) throw new Error("unreachable");
  assert.match(r.error, /\S \/ \S/, "the refusal is one bilingual sentence");
  return r.error;
}

for (const junk of [null, undefined, "x", 5, []]) bad(base, junk);
assert.deepEqual(ok(base, {}), { ok: true, update: {}, photoRefs: null });
assert.deepEqual(ok(base, { unknownKey: 1 }).update, {});

// step
assert.deepEqual(ok(base, { step: 3 }).update, { step: 3 });
for (const step of [0, 5, 1.5, "2", null]) bad(base, { step });

// ceph
bad(base, { ceph: "x" });
bad(base, { ceph: { landmarks: [] } });
bad(base, { ceph: { moved: "S" } });
bad(base, { ceph: { skipped: "yes" } });
assert.deepEqual(ok(base, { ceph: { skipped: true } }).update, { "ceph.skipped": true });
assert.deepEqual(ok(base, { ceph: {} }).update, {});

{
  // Landmarks are the whole set; values are clamped; aiLandmarks is never in the update.
  const r = ok(withFilm, { ceph: { landmarks: { S: { x: 0.31, y: 0.3 }, N: { x: 1.4, y: -3 }, Junk: { x: 0, y: 0 }, B: { x: Number.NaN, y: 0 } }, moved: ["S", "S", "Junk", "B", "N"] } });
  assert.deepEqual(r.update, {
    "ceph.landmarks": { S: { x: 0.31, y: 0.3 }, N: { x: 1, y: 0 } },
    // B was refused as a point, so it cannot be "moved" either.
    "ceph.moved": ["S", "N"],
  });
  assert.ok(!Object.keys(r.update).some((k) => k.includes("aiLandmarks") || k.includes("aiConfidence") || k.includes("model")));
}
{
  // Removing a point by hand takes it off the moved list, even when the patch does not mention `moved`.
  const r = ok(withFilm, { ceph: { landmarks: { S: { x: 0.3, y: 0.3 }, N: { x: 0.6, y: 0.3 } } } });
  assert.deepEqual(r.update["ceph.moved"], []);
  // ...and when nothing drops out, `moved` is left alone.
  const same = ok(withFilm, { ceph: { landmarks: withFilm.ceph.landmarks } });
  assert.ok(!("ceph.moved" in same.update));
}
{
  // `moved` alone is checked against the points already on the film.
  assert.deepEqual(ok(withFilm, { ceph: { moved: ["S", "Pog"] } }).update, { "ceph.moved": ["S"] });
}
{
  // Points need a film. Clearing them does not.
  assert.match(bad(base, { ceph: { landmarks: { S: { x: 0.5, y: 0.5 } } } }), /film/);
  assert.deepEqual(ok(base, { ceph: { landmarks: {} } }).update, { "ceph.landmarks": {} });
}
{
  // Coming back to a skipped step and placing a point un-skips it; an explicit `skipped` wins.
  const skipped: OrthoClinicalCase = { ...withFilm, ceph: { ...withFilm.ceph, skipped: true } };
  assert.equal(ok(skipped, { ceph: { landmarks: { S: { x: 0.1, y: 0.1 } } } }).update["ceph.skipped"], false);
  assert.equal(ok(skipped, { ceph: { landmarks: { S: { x: 0.1, y: 0.1 } }, skipped: true } }).update["ceph.skipped"], true);
  assert.ok(!("ceph.skipped" in ok(skipped, { ceph: { landmarks: {} } }).update));
  assert.ok(!("ceph.skipped" in ok(withFilm, { ceph: { landmarks: { S: { x: 0.1, y: 0.1 } } } }).update));
}
{
  // The scale: null, or a believable number of millimetres per pixel, and only on a film.
  assert.deepEqual(ok(withFilm, { ceph: { mmPerPx: 0.125 } }).update, { "ceph.mmPerPx": 0.125 });
  assert.deepEqual(ok(withFilm, { ceph: { mmPerPx: null } }).update, { "ceph.mmPerPx": null });
  assert.deepEqual(ok(withFilm, { ceph: { mmPerPx: 0.01 } }).update, { "ceph.mmPerPx": 0.01 });
  assert.deepEqual(ok(withFilm, { ceph: { mmPerPx: 2 } }).update, { "ceph.mmPerPx": 2 });
  for (const mmPerPx of [0, -0.1, 0.009, 2.01, Number.NaN, Infinity, "0.1", true]) bad(withFilm, { ceph: { mmPerPx } });
  assert.match(bad(base, { ceph: { mmPerPx: 0.1 } }), /film/);
  assert.deepEqual(ok(base, { ceph: { mmPerPx: null } }).update, { "ceph.mmPerPx": null });
}

// notes
bad(base, { diagnosis: "x" });
bad(base, { diagnosis: { source: 5 } });
bad(base, { plan: { sections: "x" } });
assert.deepEqual(ok(base, { diagnosis: {} }).update, {});
{
  // The AI's note arrives together with the words it was made from: aiAtMs is stamped.
  const r = ok(base, { diagnosis: { source: " عنده زحمة في الفك السفلي ", sections: [{ key: "summary", body: "Lower crowding." }, { key: "retention", body: "plan key" }] } });
  assert.deepEqual(r.update, {
    "diagnosis.source": "عنده زحمة في الفك السفلي",
    "diagnosis.sections": [{ key: "summary", body: "Lower crowding." }],
    "diagnosis.aiAtMs": NOW,
    "diagnosis.updatedAtMs": NOW,
  });
}
{
  const written: OrthoClinicalCase = { ...base, plan: { source: "words", sections: [{ key: "appliance", body: "MBT" }], updatedAtMs: 1, aiAtMs: 1 } };
  // A hand edit sends the sections alone: aiAtMs is left as it was.
  assert.deepEqual(ok(written, { plan: { sections: [{ key: "appliance", body: "MBT 0.022" }] } }).update, {
    "plan.sections": [{ key: "appliance", body: "MBT 0.022" }],
    "plan.updatedAtMs": NOW,
  });
  // The same words sent again with the sections is not a new AI write.
  assert.ok(!("plan.aiAtMs" in ok(written, { plan: { source: "words", sections: [{ key: "appliance", body: "MBT" }] } }).update));
  // Emptying the note clears aiAtMs.
  assert.equal(ok(written, { plan: { sections: [] } }).update["plan.aiAtMs"], null);
  // Only the source: nothing about sections or aiAtMs.
  assert.deepEqual(ok(written, { plan: { source: "words\nmore" } }).update, { "plan.source": "words\nmore", "plan.updatedAtMs": NOW });

  // When the page says which it is, its word decides and nothing is guessed.
  // A recording whose words came back empty leaves the source as it was: still an AI write.
  assert.equal(ok(written, { plan: { source: "words", sections: [{ key: "appliance", body: "MBT, TPA" }], ai: true } }).update["plan.aiAtMs"], NOW);
  assert.equal(ok(written, { plan: { sections: [{ key: "appliance", body: "MBT, TPA" }], ai: true } }).update["plan.aiAtMs"], NOW);
  // A hand edit sent together with new words is not an AI write.
  assert.ok(!("plan.aiAtMs" in ok(written, { plan: { source: "words\nmore", sections: [{ key: "appliance", body: "MBT 0.022" }], ai: false } }).update));
  // An emptied note has no AI time, whatever the flag says; the flag alone changes nothing.
  assert.equal(ok(written, { plan: { sections: [], ai: true } }).update["plan.aiAtMs"], null);
  assert.deepEqual(ok(written, { plan: { ai: true } }).update, {});
  for (const ai of ["yes", 1, null]) bad(written, { plan: { sections: [{ key: "appliance", body: "MBT" }], ai } });
}
{
  // The dentist's words are capped from the end: the newest stay.
  const source = `${"a".repeat(ORTHO_LIMITS.source)} NEWEST`;
  const kept = ok(base, { diagnosis: { source } }).update["diagnosis.source"] as string;
  assert.equal(kept.length, ORTHO_LIMITS.source);
  assert.ok(kept.endsWith(" NEWEST"));
}

// photos: shape only here, and never inside the update map
{
  const r = ok(base, {
    photos: [
      { id: " a ", slot: "face_front", mediaId: " M1 " },
      { id: "b", slot: "extra", url: "https://x/b.jpg", path: "clinics/c/patients/P1/media/b.jpg", mediaId: null, addedAtMs: 123.6 },
      { id: "c", slot: "extra" },
    ],
  });
  assert.deepEqual(r.update, {});
  assert.deepEqual(r.photoRefs, [
    { id: "a", slot: "face_front", addedAtMs: null, mediaId: "M1", url: "", path: "" },
    { id: "b", slot: "extra", addedAtMs: 124, mediaId: null, url: "https://x/b.jpg", path: "clinics/c/patients/P1/media/b.jpg" },
    { id: "c", slot: "extra", addedAtMs: null, mediaId: null, url: "", path: "" },
  ]);
  assert.deepEqual(ok(base, { photos: [] }).photoRefs, []);
  assert.equal(ok(base, { step: 2 }).photoRefs, null);
}
bad(base, { photos: "x" });
bad(base, { photos: [null] });
bad(base, { photos: [{ id: "", slot: "extra" }] });
bad(base, { photos: [{ slot: "extra" }] });
bad(base, { photos: [{ id: "a", slot: "moon" }] });
bad(base, { photos: [{ id: "a", slot: "extra" }, { id: "a", slot: "extra" }] });
bad(base, { photos: [{ id: "a", slot: "extra", url: 5 }] });
bad(base, { photos: [{ id: "a", slot: "extra", mediaId: { x: 1 } }] });
bad(base, { photos: [{ id: "x".repeat(81), slot: "extra" }] });
assert.match(bad(base, { photos: [{ id: "a", slot: "intra_upper" }, { id: "b", slot: "intra_upper" }] }), /one photo/);
assert.match(bad(base, { photos: Array.from({ length: ORTHO_LIMITS.photos + 1 }, (_, i) => ({ id: `p${i}`, slot: "extra" })) }), new RegExp(String(ORTHO_LIMITS.photos)));
assert.equal(ok(base, { photos: Array.from({ length: ORTHO_LIMITS.photos }, (_, i) => ({ id: `p${i}`, slot: "extra" })) }).photoRefs?.length, ORTHO_LIMITS.photos);

// Everything at once: one update, with photos apart.
{
  const r = ok(withFilm, { step: 4, ceph: { mmPerPx: 0.1 }, plan: { source: "s" }, photos: [{ id: "a", slot: "extra", mediaId: "M" }] });
  assert.deepEqual(Object.keys(r.update).sort(), ["ceph.mmPerPx", "plan.source", "plan.updatedAtMs", "step"]);
  assert.equal(r.photoRefs?.length, 1);
}

// ---- photos already on the case --------------------------------------------------------------

{
  const stored = [
    { id: "a", slot: "face_front" as const, url: "https://x/a.jpg", path: "clinics/c/patients/P1/media/a.jpg", mediaId: "M1", addedAtMs: 1 },
    { id: "b", slot: "extra" as const, url: "https://x/b.jpg", path: "clinics/c/patients/P1/media/b.jpg", mediaId: null, addedAtMs: 2 },
  ];
  const ref = (over: Partial<OrthoPhotoRef>): OrthoPhotoRef => ({ id: "a", slot: "extra", addedAtMs: null, mediaId: null, url: "", path: "", ...over });
  assert.equal(keptOrthoPhoto(stored, ref({ id: "zzz" })), null, "a new id is a new photo");
  assert.equal(keptOrthoPhoto(stored, ref({})), stored[0], "just the id means the photo already there");
  assert.equal(keptOrthoPhoto(stored, ref({ mediaId: "M1", url: "https://anything" })), stored[0], "the same file entry");
  assert.equal(keptOrthoPhoto(stored, ref({ mediaId: "M2" })), null, "another file under the same id must be checked");
  assert.equal(keptOrthoPhoto(stored, ref({ url: stored[0].url, path: stored[0].path })), null, "a stored entry is not matched by url alone");
  assert.equal(keptOrthoPhoto(stored, ref({ id: "b", url: stored[1].url, path: stored[1].path })), stored[1]);
  assert.equal(keptOrthoPhoto(stored, ref({ id: "b", url: "https://evil/x.jpg", path: stored[1].path })), null, "a changed address must be checked");
}

// ---- what the document will read after an update ---------------------------------------------

{
  const data = { schema: "clinical-2", step: 1, ceph: { image: { url: "u", width: 1, height: 2 }, moved: ["S"] }, keep: { deep: { a: 1 } } };
  const copy = JSON.parse(JSON.stringify(data));
  const merged = mergeOrthoUpdate(data, { step: 2, "ceph.moved": [], "ceph.image.width": 10, "plan.source": "x", "keep.deep.b": 2 });
  assert.deepEqual(merged, {
    schema: "clinical-2", step: 2,
    ceph: { image: { url: "u", width: 10, height: 2 }, moved: [] },
    keep: { deep: { a: 1, b: 2 } },
    plan: { source: "x" },
  });
  assert.deepEqual(data, copy, "the stored data is not changed");
  assert.deepEqual(mergeOrthoUpdate(null, { a: 1 }), { a: 1 });
  // A dotted path through something that is not a map replaces it (as Firestore does).
  assert.deepEqual(mergeOrthoUpdate({ ceph: { image: null } }, { "ceph.image.width": 5 }), { ceph: { image: { width: 5 } } });

  // The route's own use: patch -> update -> the case it answers.
  const r = ok(withFilm, { step: 2, ceph: { landmarks: { S: { x: 0.4, y: 0.4 } }, moved: ["S"] } });
  const next = orthoCaseFromDoc("C1", mergeOrthoUpdate({ ...withFilm }, { ...r.update, updatedAtMs: NOW + 1 })) as OrthoClinicalCase;
  assert.equal(next.step, 2);
  assert.deepEqual(next.ceph.landmarks, { S: { x: 0.4, y: 0.4 } });
  assert.deepEqual(next.ceph.moved, ["S"]);
  assert.deepEqual(next.ceph.aiLandmarks, withFilm.ceph.aiLandmarks, "what the model answered is untouched");
  assert.deepEqual(next.ceph.image, FILM);
  assert.equal(next.updatedAtMs, NOW + 1);
}

// ---- the tracing section of the diagnosis follows the tracing ---------------------------------

{
  const points = { S: { x: 0.3, y: 0.3 }, N: { x: 0.6, y: 0.3 }, A: { x: 0.6, y: 0.5 }, B: { x: 0.58, y: 0.7 } };
  const traced: OrthoClinicalCase = { ...withFilm, ceph: { ...withFilm.ceph, landmarks: points } };
  const textNow = orthoCephText(traced.ceph);
  assert.match(textNow, /ANB: 3\.6°/);
  assert.equal(orthoCephText(base.ceph), "", "no film, no numbers");

  const noted: OrthoClinicalCase = {
    ...traced,
    diagnosis: { source: "w", sections: [{ key: "chief_complaint", body: "Crowding" }, { key: "cephalometric", body: textNow }, { key: "summary", body: "Class I" }], updatedAtMs: 1, aiAtMs: 1 },
  };
  /** The diagnosis sections after the route's refresh, or null when the write leaves them alone. */
  const refreshed = (current: OrthoClinicalCase, update: Record<string, unknown>) => {
    const stale = cephSectionAfter({ ...current }, update);
    return stale ? withCephSection(stale.sections, stale.cephText) : null;
  };
  const cephBody = (sections: Array<{ key: string; body: string }> | null) => sections?.find((s) => s.key === "cephalometric")?.body;

  // A corrected point: the numbers in the note become those of the points as they are now.
  const dragged = ok(noted, { ceph: { landmarks: { ...points, A: { x: 0.63, y: 0.5 } }, moved: ["A"] } }).update;
  const afterDrag = refreshed(noted, dragged);
  assert.match(cephBody(afterDrag) ?? "", /ANB: 14\.2°/);
  assert.ok(!(cephBody(afterDrag) ?? "").includes("ANB: 3.6°"), "the old number is gone");
  assert.deepEqual(afterDrag?.map((s) => s.key), ["chief_complaint", "cephalometric", "summary"], "the dentist's own sections are untouched, in order");
  assert.equal(afterDrag?.[0].body, "Crowding");
  assert.equal(afterDrag?.[2].body, "Class I");

  // The ruler: millimetre rows appear once there is a scale.
  const scaled = refreshed({ ...noted, ceph: { ...noted.ceph, landmarks: { ...points, U1T: { x: 0.62, y: 0.6 }, L1T: { x: 0.61, y: 0.6 } } } }, { "ceph.mmPerPx": 0.1 });
  assert.notEqual(cephBody(scaled), undefined);
  assert.notEqual(cephBody(scaled), textNow);

  // A new film (or none) clears the points: the section goes, because nothing is measured any more.
  for (const image of [null, { ...FILM, path: "clinics/c/patients/P1/media/g.jpg" }]) {
    const cleared = refreshed(noted, { "ceph.image": image, "ceph.landmarks": {}, "ceph.mmPerPx": null });
    assert.deepEqual(cleared, [{ key: "chief_complaint", body: "Crowding" }, { key: "summary", body: "Class I" }]);
  }
  // A fresh tracing writes the points and the film's true size, as the trace route does.
  const retraced = refreshed(noted, { "ceph.landmarks": { ...points, B: { x: 0.5, y: 0.7 } }, "ceph.image.width": 2000, "ceph.image.height": 1600 });
  assert.notEqual(cephBody(retraced), textNow);
  assert.match(cephBody(retraced) ?? "", /^Summary: /);

  // It is never created: a diagnosis without the section stays without it.
  const plain: OrthoClinicalCase = { ...noted, diagnosis: { ...noted.diagnosis, sections: [{ key: "summary", body: "Class I" }] } };
  assert.equal(cephSectionAfter({ ...plain }, dragged), null);
  assert.equal(cephSectionAfter({ ...traced }, dragged), null, "an empty diagnosis is left empty");
  // A write that touches neither the tracing nor the diagnosis leaves it alone.
  for (const update of [{ step: 3 }, { "ceph.moved": [] }, { "ceph.skipped": true }, { "plan.sections": [] }, { photos: [] }, {}]) {
    assert.equal(cephSectionAfter({ ...noted }, update), null, JSON.stringify(update));
  }

  // A browser's old copy of the note cannot put outdated numbers back: the server owns the section.
  const oldCopy = ok(noted, { diagnosis: { sections: [{ key: "cephalometric", body: "SNA: 70° (stale)" }, { key: "summary", body: "Class I, edited" }] } }).update;
  assert.deepEqual(refreshed(noted, oldCopy), [{ key: "cephalometric", body: textNow }, { key: "summary", body: "Class I, edited" }]);
  // ...and a note that arrives with the section while nothing is measurable loses it.
  const unmeasured = ok(base, { diagnosis: { sections: [{ key: "cephalometric", body: "SNA: 82°" }, { key: "summary", body: "x" }] } }).update;
  assert.deepEqual(refreshed(base, unmeasured), [{ key: "summary", body: "x" }]);
  // The page leaving the section out is its choice; nothing is added back.
  assert.equal(cephSectionAfter({ ...noted }, ok(noted, { diagnosis: { sections: [{ key: "summary", body: "only this" }] } }).update), null);
  // Not one of ours: nothing to refresh.
  assert.equal(cephSectionAfter({ patientId: "P1", report: "older shape" }, { "ceph.landmarks": {} }), null);
}

// ---- what the clinic's history keeps of a save ------------------------------------------------

{
  const photo = (id: string) => ({ id, slot: "extra" as const, url: `https://x/${id}.jpg`, path: "", mediaId: null, addedAtMs: 1 });
  const before: OrthoClinicalCase = {
    ...withFilm,
    photos: [photo("a"), photo("b")],
    diagnosis: { source: "w", sections: [{ key: "cephalometric", body: "SNA: 82°" }, { key: "summary", body: "Class I" }], updatedAtMs: 1, aiAtMs: 1 },
    plan: { source: "", sections: [{ key: "appliance", body: "MBT" }, { key: "retention", body: "Hawley" }], updatedAtMs: 1, aiAtMs: null },
  };
  assert.equal(orthoNoteHistory(before, before), null);
  // Points, the scale, the step and a photo moved to another view are not history.
  assert.equal(orthoNoteHistory(before, { ...before, step: 4, ceph: { ...before.ceph, landmarks: {}, mmPerPx: 0.1 }, photos: [{ ...photo("b"), slot: "face_front" }, photo("a")] }), null);
  // Nor is the code-written tracing section, which only mirrors the tracing.
  assert.equal(orthoNoteHistory(before, { ...before, diagnosis: { ...before.diagnosis, sections: [{ key: "cephalometric", body: "SNA: 90°" }, { key: "summary", body: "Class I" }] } }), null);

  // A rewritten diagnosis keeps the earlier wording.
  assert.deepEqual(
    orthoNoteHistory(before, { ...before, diagnosis: { ...before.diagnosis, sections: [{ key: "chief_complaint", body: "Crowding" }, { key: "summary", body: "Class II" }] } }),
    { label: "Diagnosis", changes: [{ field: "diagnosis.chief_complaint", from: null, to: "Crowding" }, { field: "diagnosis.summary", from: "Class I", to: "Class II" }] },
  );
  // A removed plan section, a photo added and one removed, all in one save.
  assert.deepEqual(
    orthoNoteHistory(before, { ...before, plan: { ...before.plan, sections: [{ key: "appliance", body: "MBT" }] }, photos: [photo("a"), photo("c"), photo("d")] }),
    {
      label: "Treatment plan, Photos",
      changes: [{ field: "plan.retention", from: "Hawley", to: null }, { field: "photosAdded", from: null, to: 2 }, { field: "photosRemoved", from: 1, to: null }],
    },
  );
  assertNoUndefined(orthoNoteHistory(before, { ...before, photos: [] }), "history");
}

// ---- where a case image may live -------------------------------------------------------------

{
  assert.equal(caseImagePathAllowed("clinics/C1/patients/P1/media/a.jpg", "C1", "P1"), true);
  // An older upload, from before files moved under the clinic: this patient's own folder only.
  assert.equal(caseImagePathAllowed("patients/P1/media/a.jpg", "C1", "P1"), true);
  assert.equal(caseImagePathAllowed("patients/P2/media/a.jpg", "C1", "P1"), false);
  assert.equal(caseImagePathAllowed("patients/P10/media/a.jpg", "C1", "P1"), false, "a longer id that starts the same is another patient");
  // Another clinic's folder, whatever comes after it.
  assert.equal(caseImagePathAllowed("clinics/C2/patients/P1/media/a.jpg", "C1", "P1"), false);
  assert.equal(caseImagePathAllowed("clinics/C10/patients/P1/media/a.jpg", "C1", "P1"), false);
  for (const wrong of [
    "", null, 5, "clinics/C1", "clinics/", "a.jpg", "/clinics/C1/a.jpg", "clinics/C1/../C2/a.jpg", "clinics/C1//a.jpg",
    "patients/P1/../P2/a.jpg", "clinic_secrets/C1/x", "ml-models/ceph/x.onnx",
  ]) {
    assert.equal(caseImagePathAllowed(wrong, "C1", "P1"), false, `should refuse ${String(wrong)}`);
  }
  // No clinic or patient to compare with is never a match.
  assert.equal(caseImagePathAllowed("clinics//a.jpg", "", "P1"), false);
  assert.equal(caseImagePathAllowed("patients//a.jpg", "C1", ""), false);
  assert.equal(caseImagePathAllowed("clinics/a/b/c.jpg", "a/b", "P1"), false);
}

// ---- the Storage path inside a download link -------------------------------------------------

{
  const path = "clinics/C1/patients/P1/media/ortho_1700000000000_ab12cd.jpg";
  const link = `https://firebasestorage.googleapis.com/v0/b/demo.firebasestorage.app/o/${encodeURIComponent(path)}?alt=media&token=abc-123`;
  assert.equal(storagePathFromDownloadUrl(link), path);
  assert.equal(storagePathFromDownloadUrl(`https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent("clinics/C 1/صورة.jpg")}?alt=media`), "clinics/C 1/صورة.jpg");
  for (const wrong of [
    null, 5, "", "not a url",
    link.replace("https://", "http://"),
    link.replace("firebasestorage.googleapis.com", "firebasestorage.googleapis.com.evil.example"),
    link.replace("firebasestorage.googleapis.com", "evil.example"),
    link.replace("https://", "https://user@"),
    link.replace(".com/", ".com:8443/"),
    link.split("?")[0],
    `https://firebasestorage.googleapis.com/v0/b/demo/o/clinics/C1/a.jpg?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/?alt=media`,
    `https://firebasestorage.googleapis.com/v1/b/demo/o/${encodeURIComponent(path)}?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/${encodeURIComponent("clinics/C1/../C2/a.jpg")}?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/${encodeURIComponent("clinics/C1//a.jpg")}?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/${encodeURIComponent("/clinics/C1/a.jpg")}?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/${encodeURIComponent("clinics/C1/")}?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/${encodeURIComponent("clinics\\C1\\a.jpg")}?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/clinics%2FC1%2Fa%0A.jpg?alt=media`,
    `https://firebasestorage.googleapis.com/v0/b/demo/o/clinics%2FC1%2F%E0%A4%A.jpg?alt=media`,
    `https://firebasestorage.googleapis.com/${"a".repeat(2100)}`,
  ]) {
    assert.equal(storagePathFromDownloadUrl(wrong), null, `should refuse ${String(wrong).slice(0, 90)}`);
  }
}

console.log("orthoClinicalCaseDoc: all passed");
