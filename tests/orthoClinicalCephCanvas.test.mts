/**
 * The ceph film under a finger: what a press may pick up, which moves the film keeps from the
 * browser, and when a drag is allowed to change a point.
 *
 * These rules exist because a swipe meant to scroll or pan used to carry whichever landmark it
 * started near, and save it: the measurements changed without anyone meaning to move a point.
 * The last block pins the few lines in the two components that the rules depend on.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { clampView, dragLands, isZoomedIn, keepsTouch, pressTarget } from "../src/components/orthoClinical/CephCanvas";
import { CEPH_LANDMARK_IDS } from "../src/lib/orthoClinical/types";

const press = { touch: true, canEdit: true, mode: "points" as const, scaleHit: -1, landmarkHit: null, selected: null };

// --- A finger only picks up the chosen point ---------------------------------------------------

// Nothing chosen: no landmark can be carried by a finger, wherever the swipe starts.
for (const id of CEPH_LANDMARK_IDS) {
  assert.equal(pressTarget({ ...press, landmarkHit: id }), null, `a finger must not pick up unselected ${id}`);
}
// Another point is chosen: still not this one.
assert.equal(pressTarget({ ...press, landmarkHit: "Sn", selected: "U1T" }), null);
// The chosen point, pressed on: that one is picked up.
assert.deepEqual(pressTarget({ ...press, landmarkHit: "Sn", selected: "Sn" }), { kind: "lm", id: "Sn" });
// Placing by hand passes the landmark being asked for as the chosen one: it can be adjusted, its neighbours cannot.
assert.deepEqual(pressTarget({ ...press, landmarkHit: "S", selected: "S" }), { kind: "lm", id: "S" });
assert.equal(pressTarget({ ...press, landmarkHit: "N", selected: "S" }), null);
// A press on bare film picks up nothing.
assert.equal(pressTarget({ ...press, selected: "Sn" }), null);

// --- A mouse is exact and keeps its old behaviour -----------------------------------------------

assert.deepEqual(pressTarget({ ...press, touch: false, landmarkHit: "Sn" }), { kind: "lm", id: "Sn" });
assert.deepEqual(pressTarget({ ...press, touch: false, landmarkHit: "Sn", selected: "U1T" }), { kind: "lm", id: "Sn" });
assert.equal(pressTarget({ ...press, touch: false }), null);

// --- Someone who may only look moves nothing ----------------------------------------------------

assert.equal(pressTarget({ ...press, canEdit: false, landmarkHit: "Sn", selected: "Sn" }), null);
assert.equal(pressTarget({ ...press, canEdit: false, touch: false, landmarkHit: "Sn" }), null);
assert.equal(pressTarget({ ...press, canEdit: false, mode: "scale", scaleHit: 0 }), null);

// --- The ruler tool: only its two marks, never a landmark ---------------------------------------

assert.deepEqual(pressTarget({ ...press, mode: "scale", scaleHit: 1 }), { kind: "scale", index: 1 });
assert.deepEqual(pressTarget({ ...press, mode: "scale", scaleHit: 0, touch: false }), { kind: "scale", index: 0 });
assert.equal(pressTarget({ ...press, mode: "scale", landmarkHit: "Sn", selected: "Sn" }), null);

// --- When a finished drag moves its point -------------------------------------------------------

assert.equal(dragLands(true, true, false), true, "a finger's drag that ended normally moves the point");
assert.equal(dragLands(true, true, true), false, "a finger's drag the browser cut short must not move it");
assert.equal(dragLands(false, true, false), false, "a tap is not a drag");
assert.equal(dragLands(false, false, false), false);
assert.equal(dragLands(true, false, false), true);
assert.equal(dragLands(true, false, true), true, "the mouse keeps its old behaviour");

// --- Which finger moves the film keeps from the browser -----------------------------------------

assert.equal(isZoomedIn(1), false);
assert.equal(isZoomedIn(1.02), false);
assert.equal(isZoomedIn(1.5), true);

// At its normal size a one-finger swipe belongs to the page: it must scroll.
assert.equal(keepsTouch("pan", false), false);
assert.equal(keepsTouch(null, false), false);
// Zoomed in, the same swipe pans the film.
assert.equal(keepsTouch("pan", true), true);
// A pinch and a drag of the chosen point are the film's at any size.
for (const zoomed of [false, true]) {
  assert.equal(keepsTouch("pinch", zoomed), true);
  assert.equal(keepsTouch("point", zoomed), true);
}

// --- The film at its normal size never slides ---------------------------------------------------

// A 330 x 284 viewing area with a square film: a sideways swipe at "fit" must leave it dead centre.
const geo = { vw: 330, vh: 284, bw: 284, bh: 284, maxK: 6 };
assert.deepEqual(clampView({ k: 1, cx: 0.9, cy: 0.1 }, geo), { k: 1, cx: 0.5, cy: 0.5 });
// Zoomed in, it does move.
const zoomed = clampView({ k: 3, cx: 0.7, cy: 0.3 }, geo);
assert.equal(zoomed.k, 3);
assert.ok(Math.abs(zoomed.cx - 0.7) < 1e-9 && Math.abs(zoomed.cy - 0.3) < 1e-9);
// The zoom never leaves its limits.
assert.equal(clampView({ k: 0.2, cx: 0.5, cy: 0.5 }, geo).k, 1);
assert.equal(clampView({ k: 99, cx: 0.5, cy: 0.5 }, geo).k, 6);

// --- The lines in the components these rules hang on --------------------------------------------

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), "src/components/orthoClinical", file), "utf8");
const canvas = read("CephCanvas.tsx");
const step = read("CephStep.tsx");

// The film lets the page scroll at its normal size and takes every finger only when zoomed in.
assert.match(canvas, /isZoomedIn\(v\.k\) \? "touch-none" : "touch-pan-y"/);
assert.doesNotMatch(canvas, /absolute inset-0 touch-none/);
// Its own moves are refused to the browser by listeners that are allowed to refuse.
assert.match(canvas, /addEventListener\("touchstart", hold, \{ passive: false \}\)/);
assert.match(canvas, /addEventListener\("touchmove", hold, \{ passive: false \}\)/);
// The press and the release go through the rules above.
assert.match(canvas, /const target = pressTarget\(\{/);
assert.match(canvas, /dragLands\(g\.moved, g\.touch, cancelled\)/);
// A second finger no longer saves the point the first one had started to carry.
assert.doesNotMatch(canvas, /before\.moved\) commit\(/);

// A tracing that lands while the step is closed still rebuilds the review.
assert.match(step, /key=\{`\$\{image\.path \|\| image\.url\}\|\$\{ceph\.tracedAtMs \?\? 0\}\|\$\{epoch\}`\}/);
assert.match(step, /useState\(\(\) => tracesInFlight\.has\(caseId\)\)/);
// A tracing refused because the case moved on elsewhere re-reads the case.
assert.match(step, /reason === "case_done" \|\| reason === "film_changed" \|\| reason === "not_found" \|\| status === 404/);
assert.match(step, /fresh = await getOrthoCase\(clinicId, caseId\)/);
// The film can be taken off the case, and the waiting points are sent before it goes.
assert.match(step, /setOrthoCephImage\(clinicId, orthoCase\.id, null\)/);
assert.match(step, /if \(!\(await flush\(\)\)\) return;\s+onRemoveFilm\(\);/);
// Arabic counts: one, two, a few, many.
for (const word of ["نقطة واحدة", "نقطتين", "نقط", "نقطة"]) assert.ok(step.includes(word), `missing Arabic count word ${word}`);
assert.doesNotMatch(step, /<\/bdi> نقطة\. راجعها/);
// On a phone the film leaves room for a card, and the first action sits above it.
assert.match(step, /max-lg:h-\[calc\(100dvh-26rem\)\]/);
assert.doesNotMatch(step, /h-\[58dvh\]/);

console.log("orthoClinicalCephCanvas: all passed");
