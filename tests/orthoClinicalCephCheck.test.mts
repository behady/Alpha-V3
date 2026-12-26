/**
 * The "is this a lateral ceph at all?" check (src/lib/orthoClinical/cephCheck.ts).
 *
 * Every row below is what the real tracing model (mixed-2026-12-24) answered for a real picture,
 * measured on 2026-12-26: each point as fractions of the picture (x, y) and the model's own
 * confidence. Only numbers are kept here, never a picture. The check has to tell them apart the
 * way they were told apart that day.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CEPH_UNSURE_BELOW, checkCephTracing } from "../src/lib/orthoClinical/cephCheck";
import { CEPH_LANDMARK_IDS, type CephLandmarkId, type CephLandmarks } from "../src/lib/orthoClinical/types";

type Row = Record<CephLandmarkId, [number, number, number]>;

/** A real lateral ceph. */
const REAL_FILM: Row = {
  A: [0.745, 0.643, 0.99], ANS: [0.762, 0.629, 0.98], B: [0.708, 0.758, 0.99], Me: [0.698, 0.824, 0.99],
  N: [0.729, 0.455, 0.98], Or: [0.670, 0.547, 0.98], Pog: [0.717, 0.797, 0.99], PNS: [0.541, 0.643, 0.98],
  Prn: [0.862, 0.600, 0.96], R: [0.419, 0.676, 0.98], S: [0.455, 0.502, 0.99], Ar: [0.403, 0.619, 0.97],
  Co: [0.412, 0.582, 0.97], Gn: [0.715, 0.814, 0.99], Go: [0.441, 0.758, 0.98], Po: [0.363, 0.568, 0.95],
  L5: [0.659, 0.709, 0.98], L1T: [0.736, 0.691, 0.99], L6: [0.635, 0.707, 0.99], U5: [0.659, 0.707, 0.98],
  U1A: [0.719, 0.639, 0.98], U1T: [0.766, 0.709, 0.99], U6: [0.637, 0.703, 0.98], L1A: [0.680, 0.764, 0.97],
  Li: [0.799, 0.738, 0.99], Ls: [0.818, 0.686, 0.98], Ns: [0.748, 0.461, 0.98], Pogs: [0.764, 0.809, 0.98],
  Sn: [0.813, 0.639, 0.99],
};

/** The same film photographed with a wide bright margin around it. */
const WIDE_BRIGHT_MARGIN: Row = {
  A: [0.699, 0.588, 0.67], ANS: [0.697, 0.579, 0.63], B: [0.639, 0.681, 0.04], Me: [0.633, 0.719, 0.89],
  N: [0.659, 0.471, 0.95], Or: [0.612, 0.529, 0.54], Pog: [0.647, 0.703, 0.85], PNS: [0.646, 0.629, 0.10],
  Prn: [0.742, 0.569, 0.19], R: [0.712, 0.584, 0.28], S: [0.710, 0.627, 0.10], Ar: [0.701, 0.651, 0.57],
  Co: [0.689, 0.655, 0.26], Gn: [0.644, 0.710, 0.71], Go: [0.794, 0.742, 0.74], Po: [0.707, 0.653, 0.14],
  L5: [0.549, 0.627, 0.16], L1T: [0.657, 0.629, 0.85], L6: [0.565, 0.637, 0.81], U5: [0.598, 0.640, 0.26],
  U1A: [0.631, 0.585, 0.32], U1T: [0.684, 0.640, 0.89], U6: [0.588, 0.642, 0.70], L1A: [0.604, 0.680, 0.06],
  Li: [0.705, 0.658, 0.81], Ls: [0.709, 0.626, 0.54], Ns: [0.670, 0.471, 0.89], Pogs: [0.683, 0.710, 0.06],
  Sn: [0.715, 0.584, 0.91],
};

/** The same film lying on its side. */
const ON_ITS_SIDE: Row = {
  A: [0.372, 0.631, 0.70], ANS: [0.370, 0.640, 0.18], B: [0.382, 0.759, 0.93], Me: [0.398, 0.860, 0.97],
  N: [0.337, 0.405, 0.03], Or: [0.241, 0.790, 0.16], Pog: [0.379, 0.834, 0.89], PNS: [0.322, 0.541, 0.36],
  Prn: [0.243, 0.790, 0.42], R: [0.309, 0.728, 0.06], S: [0.361, 0.445, 0.54], Ar: [0.354, 0.676, 0.01],
  Co: [0.242, 0.791, 0.02], Gn: [0.381, 0.848, 0.96], Go: [0.336, 0.801, 0.02], Po: [0.368, 0.639, 0.15],
  L5: [0.410, 0.694, 0.63], L1T: [0.375, 0.698, 0.44], L6: [0.258, 0.679, 0.36], U5: [0.432, 0.691, 0.53],
  U1A: [0.363, 0.628, 0.67], U1T: [0.358, 0.703, 0.31], U6: [0.432, 0.691, 0.40], L1A: [0.298, 0.730, 0.68],
  Li: [0.364, 0.666, 0.16], Ls: [0.242, 0.791, 0.14], Ns: [0.337, 0.405, 0.01], Pogs: [0.348, 0.802, 0.52],
  Sn: [0.353, 0.659, 0.03],
};

/** The same film with black and white swapped. */
const INVERTED: Row = {
  A: [0.780, 0.627, 0.93], ANS: [0.780, 0.617, 0.87], B: [0.705, 0.756, 0.94], Me: [0.703, 0.821, 0.92],
  N: [0.736, 0.453, 0.95], Or: [0.656, 0.557, 0.86], Pog: [0.717, 0.799, 0.93], PNS: [0.562, 0.628, 0.05],
  Prn: [0.855, 0.598, 0.78], R: [0.417, 0.672, 0.59], S: [0.822, 0.678, 0.19], Ar: [0.390, 0.617, 0.23],
  Co: [0.820, 0.704, 0.24], Gn: [0.717, 0.807, 0.87], Go: [0.454, 0.773, 0.63], Po: [0.766, 0.621, 0.43],
  L5: [0.675, 0.701, 0.91], L1T: [0.738, 0.691, 0.93], L6: [0.635, 0.713, 0.72], U5: [0.675, 0.699, 0.92],
  U1A: [0.755, 0.629, 0.70], U1T: [0.769, 0.709, 0.91], U6: [0.640, 0.711, 0.38], L1A: [0.667, 0.768, 0.88],
  Li: [0.799, 0.765, 0.46], Ls: [0.829, 0.688, 0.78], Ns: [0.754, 0.469, 0.89], Pogs: [0.762, 0.813, 0.88],
  Sn: [0.811, 0.629, 0.84],
};

/** A face photo. */
const FACE_PHOTO: Row = {
  A: [0.738, 0.581, 0.00], ANS: [0.205, 0.607, 0.00], B: [0.659, 0.682, 0.01], Me: [0.221, 0.575, 0.00],
  N: [0.607, 0.414, 0.09], Or: [0.603, 0.422, 0.02], Pog: [0.655, 0.672, 0.00], PNS: [0.344, 0.589, 0.42],
  Prn: [0.709, 0.776, 0.00], R: [0.488, 0.430, 0.13], S: [0.723, 0.331, 0.25], Ar: [0.772, 0.482, 0.19],
  Co: [0.563, 0.427, 0.35], Gn: [0.223, 0.577, 0.01], Go: [0.808, 0.641, 0.00], Po: [0.586, 0.359, 0.64],
  L5: [0.662, 0.656, 0.03], L1T: [0.605, 0.489, 0.10], L6: [0.662, 0.656, 0.02], U5: [0.663, 0.656, 0.03],
  U1A: [0.813, 0.464, 0.01], U1T: [0.580, 0.461, 0.18], U6: [0.633, 0.544, 0.03], L1A: [0.666, 0.703, 0.01],
  Li: [0.568, 0.393, 0.60], Ls: [0.490, 0.430, 0.08], Ns: [0.576, 0.435, 0.01], Pogs: [0.662, 0.662, 0.01],
  Sn: [0.754, 0.487, 0.00],
};

/** A photo of the teeth. */
const TEETH_PHOTO: Row = {
  A: [0.602, 0.416, 0.00], ANS: [0.215, 0.569, 0.00], B: [0.663, 0.682, 0.01], Me: [0.212, 0.570, 0.00],
  N: [0.615, 0.409, 0.08], Or: [0.615, 0.414, 0.02], Pog: [0.661, 0.682, 0.00], PNS: [0.340, 0.589, 0.57],
  Prn: [0.711, 0.783, 0.00], R: [0.496, 0.430, 0.08], S: [0.316, 0.435, 0.33], Ar: [0.772, 0.477, 0.19],
  Co: [0.756, 0.419, 0.29], Gn: [0.218, 0.573, 0.01], Go: [0.754, 0.487, 0.00], Po: [0.598, 0.354, 0.65],
  L5: [0.666, 0.661, 0.02], L1T: [0.609, 0.484, 0.09], L6: [0.662, 0.656, 0.02], U5: [0.666, 0.661, 0.03],
  U1A: [0.813, 0.456, 0.01], U1T: [0.588, 0.456, 0.16], U6: [0.635, 0.539, 0.04], L1A: [0.668, 0.703, 0.01],
  Li: [0.615, 0.409, 0.58], Ls: [0.502, 0.429, 0.05], Ns: [0.582, 0.430, 0.01], Pogs: [0.610, 0.492, 0.00],
  Sn: [0.754, 0.482, 0.01],
};

/** A drawing. */
const DRAWING: Row = {
  A: [1.000, 0.000, 0.00], ANS: [0.000, 0.000, 0.00], B: [0.440, 0.768, 0.00], Me: [0.434, 0.769, 0.01],
  N: [0.790, 0.398, 0.83], Or: [0.792, 0.405, 0.00], Pog: [0.436, 0.766, 0.00], PNS: [0.611, 0.457, 0.00],
  Prn: [0.430, 0.782, 0.75], R: [1.000, 0.000, 0.00], S: [0.498, 0.440, 0.01], Ar: [0.487, 0.360, 0.04],
  Co: [0.793, 0.399, 0.02], Gn: [0.434, 0.766, 0.00], Go: [0.502, 0.610, 0.20], Po: [0.776, 0.408, 0.03],
  L5: [1.000, 0.000, 0.00], L1T: [0.000, 0.998, 0.00], L6: [0.683, 0.507, 0.00], U5: [1.000, 0.000, 0.00],
  U1A: [0.711, 0.504, 0.00], U1T: [1.000, 0.000, 0.00], U6: [0.692, 0.502, 0.01], L1A: [1.000, 0.000, 0.00],
  Li: [0.495, 0.358, 0.00], Ls: [1.000, 0.000, 0.00], Ns: [0.802, 0.395, 0.76], Pogs: [0.844, 0.707, 0.01],
  Sn: [0.852, 0.655, 0.00],
};

/** Random noise. */
const NOISE: Row = {
  A: [0.790, 0.532, 0.02], ANS: [0.791, 0.530, 0.02], B: [0.718, 0.704, 0.01], Me: [0.820, 0.505, 0.01],
  N: [0.388, 0.368, 0.43], Or: [0.823, 0.412, 0.01], Pog: [0.697, 0.720, 0.01], PNS: [0.672, 0.550, 0.73],
  Prn: [0.826, 0.441, 0.01], R: [0.635, 0.640, 0.03], S: [0.424, 0.313, 0.38], Ar: [0.822, 0.434, 0.12],
  Co: [0.666, 0.376, 0.61], Gn: [0.672, 0.555, 0.03], Go: [0.711, 0.734, 0.02], Po: [0.377, 0.398, 0.66],
  L5: [0.713, 0.681, 0.26], L1T: [0.688, 0.539, 0.24], L6: [0.715, 0.685, 0.02], U5: [0.713, 0.679, 0.42],
  U1A: [0.829, 0.427, 0.02], U1T: [0.684, 0.511, 0.09], U6: [0.682, 0.545, 0.17], L1A: [0.712, 0.709, 0.02],
  Li: [0.381, 0.405, 0.50], Ls: [0.827, 0.420, 0.02], Ns: [0.391, 0.366, 0.01], Pogs: [0.684, 0.545, 0.05],
  Sn: [0.166, 0.336, 0.05],
};

/** A picture of one tooth. */
const TOOTH_PICTURE: Row = {
  A: [0.595, 0.545, 0.83], ANS: [0.500, 0.531, 0.92], B: [0.523, 0.744, 0.01], Me: [0.435, 0.783, 0.02],
  N: [0.387, 0.360, 0.46], Or: [0.645, 0.481, 0.23], Pog: [0.523, 0.744, 0.02], PNS: [0.322, 0.652, 0.91],
  Prn: [0.416, 0.473, 0.09], R: [0.785, 0.426, 0.34], S: [0.644, 0.299, 0.91], Ar: [0.830, 0.383, 0.76],
  Co: [0.822, 0.317, 0.76], Gn: [0.346, 0.741, 0.07], Go: [0.448, 0.792, 0.35], Po: [0.875, 0.301, 0.54],
  L5: [0.705, 0.600, 0.44], L1T: [0.535, 0.620, 0.57], L6: [0.572, 0.560, 0.25], U5: [0.707, 0.600, 0.62],
  U1A: [0.578, 0.553, 0.87], U1T: [0.515, 0.606, 0.56], U6: [0.574, 0.560, 0.47], L1A: [0.524, 0.744, 0.02],
  Li: [0.477, 0.616, 0.53], Ls: [0.517, 0.751, 0.07], Ns: [0.472, 0.613, 0.05], Pogs: [0.527, 0.744, 0.23],
  Sn: [0.426, 0.541, 0.94],
};

function split(row: Row): { landmarks: CephLandmarks; confidence: Partial<Record<CephLandmarkId, number>> } {
  const landmarks: CephLandmarks = {};
  const confidence: Partial<Record<CephLandmarkId, number>> = {};
  for (const id of CEPH_LANDMARK_IDS) {
    landmarks[id] = { x: row[id][0], y: row[id][1] };
    confidence[id] = row[id][2];
  }
  return { landmarks, confidence };
}
const judge = (row: Row) => {
  const { landmarks, confidence } = split(row);
  return checkCephTracing(landmarks, confidence);
};

// ---------------------------------------------------------------------------------------------
// 1. A real film passes, whichever way the patient looks.
// ---------------------------------------------------------------------------------------------
{
  for (const id of CEPH_LANDMARK_IDS) assert.ok(REAL_FILM[id], `fixture is missing ${id}`);
  const real = judge(REAL_FILM);
  assert.deepEqual(real, { ok: true, why: "", unsure: 0, scored: 29, shape: 1 });

  const mirrored = Object.fromEntries(CEPH_LANDMARK_IDS.map((id) => [id, [1 - REAL_FILM[id][0], REAL_FILM[id][1], REAL_FILM[id][2]]])) as Row;
  assert.deepEqual(judge(mirrored), { ok: true, why: "", unsure: 0, scored: 29, shape: 1 });
}

// ---------------------------------------------------------------------------------------------
// 2. Pictures that are not a ceph are refused, each by the sign that was measured.
// ---------------------------------------------------------------------------------------------
{
  for (const [name, row] of Object.entries({ FACE_PHOTO, TEETH_PHOTO, DRAWING, NOISE, TOOTH_PICTURE })) {
    const verdict = judge(row);
    assert.equal(verdict.ok, false, name);
    assert.equal(verdict.why, "unsure", name);
    assert.ok(verdict.unsure >= 16, `${name}: unsure ${verdict.unsure}`);
    // The second sign agrees on every one of them: these points do not sit like a skull.
    assert.ok(verdict.shape !== null && verdict.shape < 0.8, `${name}: shape ${verdict.shape}`);
  }
}

// ---------------------------------------------------------------------------------------------
// 3. A real ceph shown a way the model was never taught is refused too: its points are wrong.
// ---------------------------------------------------------------------------------------------
{
  const side = judge(ON_ITS_SIDE);
  assert.equal(side.ok, false);
  assert.equal(side.why, "unsure");

  // Unsure of 12 of 29 (under half), so only the shape catches it.
  const margin = judge(WIDE_BRIGHT_MARGIN);
  assert.equal(margin.unsure, 12);
  assert.deepEqual([margin.ok, margin.why], [false, "shape"]);

  // A film printed the other way round (white on black swapped) is kept: three points (S, Co, Po)
  // are thrown into the face, the model says it is unsure of 7, and the rest of the skull is in
  // place. Pinned, because it is the real film nearest the line (0.85).
  const inverted = judge(INVERTED);
  assert.deepEqual(inverted, { ok: true, why: "", unsure: 7, scored: 29, shape: 0.881 });

  // One point thrown to the far corner of an otherwise good tracing never refuses the film: no
  // point sits in more than 6 of the 42 relations, and 6 may fail.
  for (const id of CEPH_LANDMARK_IDS) {
    for (const corner of [{ x: 0.99, y: 0.01 }, { x: 0.01, y: 0.99 }, { x: 0.01, y: 0.01 }, { x: 0.99, y: 0.99 }]) {
      const { landmarks, confidence } = split(REAL_FILM);
      landmarks[id] = corner;
      const verdict = checkCephTracing(landmarks, confidence);
      assert.equal(verdict.ok, true, `${id} thrown to ${corner.x},${corner.y}: shape ${verdict.shape}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 4. The edges of the rule.
// ---------------------------------------------------------------------------------------------
{
  const { landmarks } = split(REAL_FILM);
  const all = (value: number, firstN: number, rest: number) =>
    Object.fromEntries(CEPH_LANDMARK_IDS.map((id, i) => [id, i < firstN ? value : rest])) as Record<CephLandmarkId, number>;

  // Exactly on the line counts as sure, as it does in the Ceph step.
  assert.equal(checkCephTracing(landmarks, all(CEPH_UNSURE_BELOW, 29, 0.9)).unsure, 0);
  // 14 of 29 unsure is under half: kept, with 14 points to check. 15 of 29 is over half: refused.
  assert.equal(checkCephTracing(landmarks, all(0.1, 14, 0.9)).ok, true);
  assert.deepEqual(checkCephTracing(landmarks, all(0.1, 15, 0.9)), { ok: false, why: "unsure", unsure: 15, scored: 29, shape: 1 });

  // A tracing server that sends no confidence at all: the shape alone decides.
  assert.deepEqual(checkCephTracing(landmarks, {}), { ok: true, why: "", unsure: 0, scored: 0, shape: 1 });
  assert.deepEqual(
    [checkCephTracing(split(NOISE).landmarks, {}).ok, checkCephTracing(split(NOISE).landmarks, {}).why],
    [false, "shape"],
  );
  // A value that is not a number is not a confidence.
  assert.equal(checkCephTracing(landmarks, { S: Number.NaN, N: 0.2 } as Partial<Record<CephLandmarkId, number>>).scored, 1);

  // Too few points to judge a shape from: nothing is refused on a guess.
  const few = checkCephTracing({ S: { x: 0.9, y: 0.9 }, N: { x: 0.1, y: 0.1 }, Me: { x: 0.5, y: 0 } }, { S: 0.9, N: 0.9, Me: 0.9 });
  assert.deepEqual(few, { ok: true, why: "", unsure: 0, scored: 3, shape: null });
  assert.deepEqual(checkCephTracing({}, {}), { ok: true, why: "", unsure: 0, scored: 0, shape: null });

  // Every point on one spot (a blank page does this): two points at the same place keep no relation.
  const onePoint = Object.fromEntries(CEPH_LANDMARK_IDS.map((id) => [id, { x: 0.5, y: 0.5 }])) as CephLandmarks;
  assert.deepEqual(checkCephTracing(onePoint, {}), { ok: false, why: "shape", unsure: 0, scored: 0, shape: 0 });
  // Every point on one upright line, in the right order from top to bottom: the 24 "above" relations
  // hold and none of the 18 "in front" ones, which is not a skull.
  const { landmarks: real } = split(REAL_FILM);
  const oneLine = Object.fromEntries(CEPH_LANDMARK_IDS.map((id) => [id, { x: 0.5, y: real[id]!.y }])) as CephLandmarks;
  assert.deepEqual([checkCephTracing(oneLine, {}).ok, checkCephTracing(oneLine, {}).shape], [false, 0.571]);

  // The shape is only judged from 12 relations up.
  const eleven: CephLandmarks = {};
  for (const id of ["S", "Ar", "Go", "Me", "N", "Or", "ANS"] as const) eleven[id] = { x: 0.5, y: 0.5 };
  assert.deepEqual([checkCephTracing(eleven, {}).ok, checkCephTracing(eleven, {}).shape], [true, null]);
  const twelve = { ...eleven, Pog: { x: 0.5, y: 0.5 } };
  assert.deepEqual([checkCephTracing(twelve, {}).ok, checkCephTracing(twelve, {}).shape], [false, 0]);
}

// ---------------------------------------------------------------------------------------------
// 5. The route refuses before it writes, and the page keeps the sentence on screen.
// ---------------------------------------------------------------------------------------------
{
  const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/ortho/clinical/trace/route.ts"), "utf8");
  assert.ok(route.includes('refuse(422, "not_ceph"'));
  const checkAt = route.indexOf("const check = checkCephTracing(traced.landmarks, traced.confidence);");
  const refusal = /if \(!check\.ok\) \{[\s\S]{0,500}?throw NOT_A_CEPH\(\);\s*\}/.exec(route);
  const writeAt = route.indexOf("runTransaction");
  assert.ok(refusal, "a failed check must throw the refusal");
  assert.ok(checkAt > 0 && refusal.index > checkAt && writeAt > refusal.index, "the film is judged, and refused, before anything is written");

  const step = fs.readFileSync(path.join(process.cwd(), "src/components/orthoClinical/CephStep.tsx"), "utf8");
  assert.ok(step.includes('reason === "not_ceph"'));
  assert.ok(step.includes("wrongFilm: true"));
  // The same film would be refused again: no second try is offered, another film is.
  assert.match(step, /\{!traceDown\?\.wrongFilm && \(\s*<button type="button" onClick=\{\(\) => void askTrace\(\)\}/);
  assert.match(step, /traceDown\.wrongFilm && canEdit[\s\S]{0,400}?askChangeFilm\(\)/);
  // A refusal that lands while the dentist is on another step is still there when he comes back.
  assert.ok(step.includes("if (down) traceFails.set(filmKey, down);"));
  assert.ok(step.includes("traceFails.get(filmKey) ?? null"));
  // One line for "unsure", shared by the rule and the screen.
  assert.ok(step.includes("CEPH_UNSURE_BELOW") && !/const UNSURE_BELOW/.test(step));
}

console.log("orthoClinicalCephCheck: all passed");
