/**
 * Booking an ortho visit (or an ortho emergency) from the booking pop-up.
 *
 *   npx tsx tests/orthoBooking.test.mts
 *
 * Pure: no database. Covers the two optional appointment fields (`visitType: "ortho"`,
 * `orthoEmergency: true`) — never written as false, null or undefined, and absent from an ordinary
 * booking; the edit rule (an ortho booking turned back into a normal one loses both keys, an
 * ordinary one gains nothing); the tag a card shows; which dentists the pop-up offers; the
 * weekdays line; and source guards that keep bookingService's create and edit payloads on those
 * helpers and nothing else.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const v = await import("../src/lib/ortho/visitTag");

let passed = 0;
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg);
  passed++;
}
function eq<T>(a: T, b: T, msg: string) {
  assert.deepEqual(a, b, msg);
  passed++;
}

// --- 1. The two fields a booking stores -------------------------------------------------------------

eq(v.orthoVisitFields({ ortho: false, emergency: true }), {}, "fields: not ortho → {} (an emergency tick alone stores nothing)");
eq(v.orthoVisitFields({ ortho: false, emergency: false }), {}, "fields: an ordinary booking → {}");
eq(v.orthoVisitFields({ ortho: true, emergency: false }), { visitType: "ortho" }, "fields: ortho → visitType only");
eq(v.orthoVisitFields({ ortho: true, emergency: true }), { visitType: "ortho", orthoEmergency: true }, "fields: ortho emergency → both");
{
  const plain = v.orthoVisitFields({ ortho: false, emergency: false }) as Record<string, unknown>;
  ok(!("visitType" in plain) && !("orthoEmergency" in plain), "fields: an ordinary booking has neither key at all");
  const ortho = v.orthoVisitFields({ ortho: true, emergency: false }) as Record<string, unknown>;
  ok(!("orthoEmergency" in ortho), "fields: no orthoEmergency key (not false, not undefined) on a plain ortho visit");
  for (const val of Object.values(v.orthoVisitFields({ ortho: true, emergency: true })) as unknown[]) ok(val !== undefined && val !== null && val !== false, "fields: never undefined/null/false values");
}

// --- 2. The edit rule ---------------------------------------------------------------------------------

{
  const DEL = Symbol("deleteField");
  const ORTHO = { visitType: "ortho" };
  const EMERG = { visitType: "ortho", orthoEmergency: true };
  eq(v.orthoVisitEditFields({}, ORTHO, DEL), {}, "edit: the caller never touched ortho → nothing (an autosave, a drag, a status-only save)");
  eq(v.orthoVisitEditFields({ orthoVisit: undefined, orthoEmergency: true }, ORTHO, DEL), {}, "edit: an emergency flag without the ortho answer is ignored (a spread appointment)");
  eq(v.orthoVisitEditFields({ orthoVisit: false }, {}, DEL), {}, "edit: an ordinary visit stays ordinary — nothing added, nothing removed");
  eq(v.orthoVisitEditFields({ orthoVisit: false, orthoEmergency: false }, { visitType: "consult" }, DEL), {}, "edit: another visitType is not ours to remove");
  eq(v.orthoVisitEditFields({ orthoVisit: false }, ORTHO, DEL), { visitType: DEL }, "edit: an ortho visit turned normal loses visitType");
  eq(v.orthoVisitEditFields({ orthoVisit: false }, EMERG, DEL), { visitType: DEL, orthoEmergency: DEL }, "edit: an ortho emergency turned normal loses both keys");
  eq(v.orthoVisitEditFields({ orthoVisit: true, orthoEmergency: false }, {}, DEL), { visitType: "ortho" }, "edit: an ordinary visit turned ortho");
  eq(v.orthoVisitEditFields({ orthoVisit: true, orthoEmergency: true }, {}, DEL), { visitType: "ortho", orthoEmergency: true }, "edit: turned into an ortho emergency");
  eq(v.orthoVisitEditFields({ orthoVisit: true, orthoEmergency: false }, EMERG, DEL), { visitType: "ortho", orthoEmergency: DEL }, "edit: emergency unticked removes the key");
  eq(v.orthoVisitEditFields({ orthoVisit: true, orthoEmergency: false }, ORTHO, DEL), { visitType: "ortho" }, "edit: still a plain ortho visit — no stray delete");
}

// --- 3. The tag on a card -----------------------------------------------------------------------------

eq(v.orthoVisitTag({}), null, "tag: an ordinary appointment → none");
eq(v.orthoVisitTag({ visitType: "consult" }), null, "tag: another visit type → none");
eq(v.orthoVisitTag({ visitType: "ortho" }), "ortho", "tag: ortho");
eq(v.orthoVisitTag({ visitType: "ortho", orthoEmergency: true }), "emergency", "tag: emergency wins");
eq(v.orthoVisitTag({ visitType: "ortho", orthoEmergency: "yes" }), "ortho", "tag: only a real true is an emergency");
eq(v.orthoVisitTag({ orthoEmergency: true }), null, "tag: an emergency flag without the ortho visit type → none");
eq(v.orthoVisitTag(null), null, "tag: nothing → none");

// --- 4. Which dentists the pop-up offers --------------------------------------------------------------

{
  const docs = [
    { id: "a", name: "Dr A", doesOrtho: true },
    { id: "b", name: "Dr B" },
    { id: "c", name: "Dr C", doesOrtho: true },
    { id: "d", name: "Dr D", doesOrtho: "true" },
  ];
  eq(v.orthoDoctorChoices(docs, "a").map((d) => d.id), ["a"], "choices: the case's orthodontist only");
  eq(v.orthoDoctorChoices(docs, "b").map((d) => d.id), ["b"], "choices: the case's dentist even after 'Does ortho' was unticked");
  eq(v.orthoDoctorChoices(docs, null).map((d) => d.id), ["a", "c"], "choices: no case → the 'Does ortho' dentists (a real true only)");
  eq(v.orthoDoctorChoices(docs, "gone").map((d) => d.id), ["a", "c"], "choices: the case's dentist left the clinic → the 'Does ortho' dentists");
  eq(v.orthoDoctorChoices(docs, "").map((d) => d.id), ["a", "c"], "choices: an empty id is no case");
  eq(v.orthoDoctorChoices([{ id: "x" }, { id: "y", doesOrtho: false }], null), [], "choices: nobody does ortho → [] (the pop-up then shows everyone with a hint)");
  ok(v.orthoDoctorChoices(docs, "a")[0] === docs[0], "choices: the same objects back, not copies");
}

// --- 5. The weekdays line -----------------------------------------------------------------------------

eq(v.orthoWeekdayNames([6, 0, 2], [], false), ["Sunday", "Tuesday", "Saturday"], "days: names in week order");
eq(v.orthoWeekdayNames([6, 0, 2], ["saturday"], false), ["Sunday", "Tuesday"], "days: a clinic day off is not offered");
eq(v.orthoWeekdayNames([], ["friday"], false), ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Saturday"], "days: no ortho days → every working day");
eq(v.orthoWeekdayNames([0, 1], [], true), ["الأحد", "الاتنين"], "days: Egyptian Arabic names");

// --- 6. Source guards: bookingService stays on these helpers ------------------------------------------

{
  const src = fs.readFileSync(path.join(process.cwd(), "src/lib/bookingService.ts"), "utf8");
  const createStart = src.indexOf('addDoc(getClinicCollection("appointments")');
  ok(createStart > 0, "guard: the create write is found");
  // The create write, comments left out.
  const createBlock = src.slice(createStart, src.indexOf("});", createStart)).replace(/^\s*\/\/.*$/gm, "");
  ok(createBlock.includes("...orthoVisitFields({ ortho: data.orthoVisit === true, emergency: data.orthoEmergency === true })"), "guard: the create payload spreads orthoVisitFields and nothing else ortho");
  ok(!/\bvisitType\s*:/.test(createBlock) && !/\borthoEmergency\s*:/.test(createBlock.replace(/emergency: data\.orthoEmergency === true/, "")), "guard: the create payload never writes visitType/orthoEmergency by hand");
  ok(src.includes("...orthoVisitEditFields(data, prev, deleteField())"), "guard: the edit payload goes through orthoVisitEditFields with deleteField()");
  // The ordinary booking: what the create spread adds for a payload without orthoVisit.
  const ordinary: { orthoVisit?: boolean; orthoEmergency?: boolean } = {};
  const added = v.orthoVisitFields({ ortho: ordinary.orthoVisit === true, emergency: ordinary.orthoEmergency === true });
  eq(Object.keys(added), [], "guard: an ordinary booking's create payload gets neither key");
}

console.log(`${passed} checks passed`);
