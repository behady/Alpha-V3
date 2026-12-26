/**
 * Is this tracing a tracing of a lateral ceph at all?
 *
 * The tracing model always answers 29 points, whatever it is shown: a face photo, a drawing, a
 * blank page. Numbers worked out from such points would look like a real analysis and mean nothing.
 * So the model's answer is judged before it is saved, and a film that fails is refused with a plain
 * sentence. Nothing is lost by a refusal: the points can always be placed by hand.
 *
 * Pure, and safe to import from a component (the Ceph step reads the same "unsure" line).
 *
 * Two signs, both measured on the real model (mixed-2026-12-24) on 2026-12-26:
 *
 * 1. How sure the model was. On a real film, also blurred, dark, low in contrast, small, turned up
 *    to 12 degrees, mirrored, noisy or cropped by a fifth, it was unsure of 0 or 1 of the 29 points.
 *    On 18 pictures that are not a ceph (photos, drawings, noise, blank pages, close-ups) it was
 *    unsure of 16 to 29.
 * 2. Whether the points sit like a skull seen from the side: sella above articulare, the nose in
 *    front of the palate, the incisors in front of the molars, and so on. A real film kept every
 *    one of the 42 relations below; the pictures that are not a ceph kept 76 percent or less, which is
 *    about what points scattered at random keep.
 *
 * Not measured yet: a panoramic film and a front-view skull film, the two wrong pictures closest to
 * what the model was taught. Until they are, nothing here promises they are refused.
 *
 * A real ceph shown in a way the model was never taught (on its side, upside down, a small part of
 * it, or a photo with a wide bright margin around the film) fails the same way, and rightly: the
 * points it gets are wrong. That is why the sentence the dentist reads also says "upright and
 * cropped to its edges".
 */

import type { CephLandmarkId, CephLandmarks } from "./types";

/** Below this the model is guessing. The Ceph step marks such a point "check this one". */
export const CEPH_UNSURE_BELOW = 0.5;

/** Unsure of more than this share of its points, the model did not find a skull. */
const MAX_UNSURE_SHARE = 0.5;
/** A side view of a skull keeps (nearly) all the relations; random points keep about half. */
const MIN_SHAPE_SCORE = 0.85;
/** Fewer relations than this that can be judged, and the shape says nothing either way. */
const MIN_RELATIONS_JUDGED = 12;

type Pair = readonly [CephLandmarkId, CephLandmarkId];

/** The first point is higher on the film than the second. */
const ABOVE: readonly Pair[] = [
  ["S", "Ar"], ["Ar", "Go"], ["Go", "Me"], ["N", "Or"], ["Or", "ANS"], ["ANS", "A"], ["A", "U1T"], ["L1T", "B"],
  ["B", "Pog"], ["Pog", "Me"], ["N", "ANS"], ["ANS", "Me"], ["Po", "Go"], ["Co", "Go"], ["PNS", "Go"], ["S", "PNS"],
  ["Ns", "Sn"], ["Sn", "Ls"], ["Ls", "Li"], ["Li", "Pogs"], ["U1A", "U1T"], ["L1T", "L1A"], ["N", "Me"], ["S", "Me"],
];

/**
 * The first point is nearer the face than the second (whichever way the patient looks).
 *
 * No point sits in more than 6 of the 42 relations (both lists together), and 6 may fail: one point
 * the model throws to the wrong corner of a real film cannot refuse that film on its own.
 */
const IN_FRONT: readonly Pair[] = [
  ["N", "S"], ["ANS", "PNS"], ["A", "PNS"], ["Me", "Go"], ["Prn", "ANS"], ["Ls", "PNS"], ["U1T", "U6"],
  ["L1T", "L6"], ["Or", "Po"], ["PNS", "Ar"], ["Pogs", "Pog"], ["Ns", "N"], ["Li", "B"], ["Sn", "A"], ["U5", "U6"],
  ["L5", "L6"], ["N", "Po"], ["A", "Ar"],
];

export type CephCheck = {
  /** False when the film should be refused. */
  ok: boolean;
  /** Which sign failed: the model was unsure of most points, or the points do not sit like a skull. */
  why: "" | "unsure" | "shape";
  /** Points the model was unsure of, out of `scored` points that came with a confidence. */
  unsure: number;
  scored: number;
  /** Share of the skull relations that hold, 0..1. Null when too few could be judged. */
  shape: number | null;
};

/**
 * Judges a fresh tracing. `landmarks` are fractions of the film (0..1, y downwards); `confidence`
 * is the model's own, 0..1 per point.
 */
export function checkCephTracing(
  landmarks: CephLandmarks,
  confidence: Partial<Record<CephLandmarkId, number>>,
): CephCheck {
  let scored = 0;
  let unsure = 0;
  for (const value of Object.values(confidence)) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    scored += 1;
    if (value < CEPH_UNSURE_BELOW) unsure += 1;
  }

  let judged = 0;
  let above = 0;
  for (const [a, b] of ABOVE) {
    const p = landmarks[a];
    const q = landmarks[b];
    if (!p || !q) continue;
    judged += 1;
    if (p.y < q.y) above += 1;
  }
  // The face may look left or right. Counted both ways and the better one taken: a real film keeps
  // every relation one way, random points keep about half either way. Two points at the same place
  // keep a relation neither way, here as above.
  let frontJudged = 0;
  let facingRight = 0;
  let facingLeft = 0;
  for (const [a, b] of IN_FRONT) {
    const p = landmarks[a];
    const q = landmarks[b];
    if (!p || !q) continue;
    frontJudged += 1;
    if (p.x > q.x) facingRight += 1;
    else if (p.x < q.x) facingLeft += 1;
  }
  judged += frontJudged;
  const kept = above + Math.max(facingRight, facingLeft);
  const shape = judged >= MIN_RELATIONS_JUDGED ? Number((kept / judged).toFixed(3)) : null;

  if (scored > 0 && unsure > scored * MAX_UNSURE_SHARE) return { ok: false, why: "unsure", unsure, scored, shape };
  if (shape !== null && shape < MIN_SHAPE_SCORE) return { ok: false, why: "shape", unsure, scored, shape };
  return { ok: true, why: "", unsure, scored, shape };
}
