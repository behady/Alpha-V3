// The ceph numbers: landmarks table, every measurement, the quick-card summary and the findings text.
//
// The failures that matter: an angle taken on fractions instead of pixels (wrong on any film that is
// not square), a sign that flips when the face looks the other way, a clinical angle read on the
// wrong side (IMPA 90 coming out as 90 only by luck), a NaN reaching the page when a point is
// missing, a finding stated without its points, a label the tracing cannot support (Wits naming
// the skeletal class, a 0.2 mm gap called an open bite), and signs flipped by a film that is on
// its side or upside down.
//
// How the faces are made: each point is BUILT from the angle it should give (polar steps from the
// point before it), in millimetres with x towards the front of the face and y up. So the expected
// numbers are the ones chosen here, not numbers read back from the code under test.
//
// Run with tsx: npx --yes tsx tests/orthoClinicalCephMath.test.mts
import assert from "node:assert/strict";
import { CEPH_LANDMARK_IDS } from "../src/lib/orthoClinical/types";
import type { CephLandmarkId, CephLandmarks } from "../src/lib/orthoClinical/types";
import { CEPH_LANDMARKS, landmarkInfo } from "../src/lib/orthoClinical/cephLandmarks";
import { analyzeCeph, cephFindingsText, CEPH_LINES } from "../src/lib/orthoClinical/cephMath";
import type { CephAnalysis, CephMeasurement } from "../src/lib/orthoClinical/cephMath";

let checks = 0;
function eq<T>(actual: T, expected: T, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}
function ok(value: unknown, message: string) {
  assert.ok(value, message);
  checks++;
}
function near(actual: number | null, expected: number, message: string, tolerance = 0.2) {
  assert.ok(actual !== null && Number.isFinite(actual), `${message}: got ${actual}`);
  assert.ok(Math.abs((actual as number) - expected) <= tolerance, `${message}: got ${actual}, expected ${expected}`);
  checks++;
}

// --- The face builder ----------------------------------------------------------------------------

type P = { x: number; y: number };
type Face = Record<CephLandmarkId, P>;

const rad = (deg: number) => (deg * Math.PI) / 180;
/** A step of `mm` from `from`, in the direction `deg` (0 = straight forward, 90 = straight up). */
const polar = (from: P, mm: number, deg: number): P => ({ x: from.x + mm * Math.cos(rad(deg)), y: from.y + mm * Math.sin(rad(deg)) });
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

/** SN rises 7° towards the front; Frankfort is dead level. */
const SN_TILT = 7;
/** The functional occlusal plane drops 6° towards the front. */
const FOP_DIR = -6;

type Recipe = {
  sna: number; snb: number; facial: number;
  saddle: number; articular: number; gonial: number; snGoGn: number; palatalDir: number;
  u1sn: number; impa: number; overjet: number; overbite: number;
  upperLip: number; lowerLip: number; softConvexity: number;
};

const IDEAL: Recipe = {
  sna: 82, snb: 80, facial: 88,
  saddle: 123, articular: 143, gonial: 130, snGoGn: 32, palatalDir: -1,
  u1sn: 103, impa: 90, overjet: 2.5, overbite: 2.5,
  upperLip: -4, lowerLip: -2, softConvexity: 161,
};

function buildFace(change: Partial<Recipe> = {}): Face {
  const r = { ...IDEAL, ...change };
  const S: P = { x: 0, y: 0 };
  const N = polar(S, 70, SN_TILT);
  const backAlongSN = SN_TILT + 180;                  // the direction from N back to S
  const A = polar(N, 56, backAlongSN + r.sna);
  const B = polar(N, 96, backAlongSN + r.snb);
  const Po: P = { x: -24, y: -19 };
  const Or: P = { x: 58, y: -19 };
  const Pog = polar(N, 110, 180 + r.facial);          // Frankfort is level, so "back along FH" is 180

  const sToAr = SN_TILT - r.saddle;
  const Ar = polar(S, 32, sToAr);
  const arToGo = sToAr + 180 - r.articular;
  const Go = polar(Ar, 44, arToGo);
  const goToMe = arToGo + 180 - r.gonial;
  const Me = polar(Go, 70, goToMe);
  const Gn = polar(Go, 74, SN_TILT - r.snGoGn);

  const PNS: P = { x: 20, y: -43 };
  const ANS = polar(PNS, 52, r.palatalDir);

  // The teeth. Each occlusal plane is fixed first, then the cusps and tips are hung on it.
  const molars: P = { x: 45, y: -64 };
  const premolars = polar(molars, 7.5, FOP_DIR);
  const U6: P = { x: molars.x + 1, y: molars.y - 0.75 };
  const L6: P = { x: molars.x - 1, y: molars.y + 0.75 };
  const U5: P = { x: premolars.x + 0.75, y: premolars.y - 0.7 };
  const L5: P = { x: premolars.x - 0.75, y: premolars.y + 0.7 };

  const incisors: P = { x: 71, y: -68 };              // midway between the two incisor tips
  const span = dist(molars, incisors);
  const along: P = { x: (incisors.x - molars.x) / span, y: (incisors.y - molars.y) / span };
  const up: P = { x: -along.y, y: along.x };
  const U1T: P = {
    x: incisors.x + (r.overjet / 2) * along.x - (r.overbite / 2) * up.x,
    y: incisors.y + (r.overjet / 2) * along.y - (r.overbite / 2) * up.y,
  };
  const L1T: P = {
    x: incisors.x - (r.overjet / 2) * along.x + (r.overbite / 2) * up.x,
    y: incisors.y - (r.overjet / 2) * along.y + (r.overbite / 2) * up.y,
  };
  const U1A = polar(U1T, 23, SN_TILT + r.u1sn);       // from the tip up the root
  const L1A = polar(L1T, 21, goToMe - r.impa);        // from the tip down the root

  const Sn: P = { x: 84, y: -44 };
  const Ns = polar(Sn, 52, 99);
  const Pogs = polar(Sn, 58, 99 + r.softConvexity);
  const Prn: P = { x: 103, y: -30 };
  const eLength = dist(Prn, Pogs);
  const eDir: P = { x: (Pogs.x - Prn.x) / eLength, y: (Pogs.y - Prn.y) / eLength };
  const eFront: P = { x: -eDir.y, y: eDir.x };        // the E-line runs down, so this points forward
  assert.ok(eFront.x > 0, "test set-up: the E-line normal must point to the front");
  const onELine = (t: number, off: number): P => ({
    x: Prn.x + t * (Pogs.x - Prn.x) + off * eFront.x,
    y: Prn.y + t * (Pogs.y - Prn.y) + off * eFront.y,
  });

  return {
    S, N, Or, Po, ANS, PNS, A, B, Pog, Gn, Me, Go, Ar, Co: { x: -13, y: -22 }, R: { x: -9, y: -52 },
    U1T, U1A, L1T, L1A, U6, L6, U5, L5,
    Ns, Prn, Sn, Ls: onELine(0.42, r.upperLip), Li: onELine(0.62, r.lowerLip), Pogs,
  };
}

type Film = { width: number; height: number; mmPerPx: number; originX: number; originY: number; mirror?: boolean };
const FILM: Film = { width: 2000, height: 2400, mmPerPx: 0.125, originX: 700, originY: 800 };

/** The face as the page stores it: fractions of the film, x to the right, y DOWN. */
function onFilm(face: Partial<Face>, film: Film = FILM): CephLandmarks {
  const out: CephLandmarks = {};
  for (const id of CEPH_LANDMARK_IDS) {
    const p = face[id];
    if (!p) continue;
    const fx = (film.originX + p.x / film.mmPerPx) / film.width;
    const fy = (film.originY - p.y / film.mmPerPx) / film.height;
    out[id] = { x: film.mirror ? 1 - fx : fx, y: fy };
  }
  return out;
}

const analyse = (face: Partial<Face>, film: Film = FILM, scale: number | null = film.mmPerPx) =>
  analyzeCeph(onFilm(face, film), { width: film.width, height: film.height }, scale);
const row = (a: CephAnalysis, key: string): CephMeasurement => {
  const found = a.measurements.find((m) => m.key === key);
  assert.ok(found, `no measurement "${key}"`);
  return found as CephMeasurement;
};
const val = (a: CephAnalysis, key: string) => row(a, key).value;

/** No NaN, no Infinity, no undefined anywhere the page could print. */
function assertClean(a: CephAnalysis, label: string) {
  for (const m of a.measurements) {
    assert.ok(m.value === null || Number.isFinite(m.value), `${label}: ${m.key} is ${m.value}`);
    assert.equal(m.status === "na", m.value === null, `${label}: ${m.key} status and value disagree`);
    if (m.value === null) assert.equal(m.meaningEn + m.meaningAr, "", `${label}: ${m.key} has a meaning without a value`);
    else assert.ok(m.meaningEn && m.meaningAr, `${label}: ${m.key} has a value and no meaning`);
  }
  assert.ok(!JSON.stringify(a).includes("NaN"), `${label}: NaN in the answer`);
  checks++;
}

// --- 1. The landmarks table ----------------------------------------------------------------------
{
  eq(CEPH_LANDMARKS.map((l) => l.id), [...CEPH_LANDMARK_IDS], "landmarks come in exactly the stored order");
  eq(CEPH_LANDMARKS.length, 29, "29 landmarks");
  for (const info of CEPH_LANDMARKS) {
    ok(info.en && info.ar && info.hintEn && info.hintAr, `${info.id} has a name and a hint in both languages`);
    ok(/[\u0600-\u06FF]/.test(info.hintAr), `${info.id}: the Arabic hint is Arabic`);
    ok(!/[\u0660-\u0669]/.test(info.hintAr), `${info.id}: digits stay 0-9`);
    eq(landmarkInfo(info.id), info, `${info.id}: landmarkInfo finds it`);
  }
  eq(landmarkInfo("Pogs").en, "Soft-tissue pogonion", "a name");
  eq(landmarkInfo("U6").group, "teeth", "a group");
  // An id from a newer model must not crash the film view.
  eq(landmarkInfo("XX" as CephLandmarkId).en, "XX", "an unknown id falls back to the bare id");

  const keys = CEPH_LINES.map((l) => l.key);
  eq(new Set(keys).size, keys.length, "line keys are unique");
  for (const line of CEPH_LINES) {
    ok(CEPH_LANDMARK_IDS.includes(line.from) && CEPH_LANDMARK_IDS.includes(line.to) && line.from !== line.to, `${line.key}: joins two real points`);
    ok(line.en && line.ar, `${line.key}: named in both languages`);
  }
}

// --- 2. The ideal Class I face: every number against the angle it was built from ----------------
const idealFace = buildFace();
const ideal = analyse(idealFace);
{
  eq(ideal.facing, "right", "the built face looks right");
  eq([ideal.placed, ideal.total], [29, 29], "all 29 points placed");
  assertClean(ideal, "ideal");

  near(val(ideal, "sna"), 82, "SNA");
  near(val(ideal, "snb"), 80, "SNB");
  near(val(ideal, "anb"), 2, "ANB");
  near(val(ideal, "facial_angle"), 88, "facial angle");
  near(val(ideal, "saddle"), 123, "saddle angle");
  near(val(ideal, "articular"), 143, "articular angle");
  near(val(ideal, "gonial"), 130, "gonial angle");
  near(val(ideal, "bjork_sum"), 396, "Björk sum");
  near(val(ideal, "sn_gogn"), 32, "SN-GoGn");
  // The mandibular plane's slope to SN is the Björk sum less 360; Frankfort is 7° flatter than SN.
  near(val(ideal, "fma"), 396 - 360 - SN_TILT, "FMA");
  // Palatal plane drops 1°, mandibular plane drops 29°.
  near(val(ideal, "pp_mp"), 28, "palatal to mandibular plane");
  near(val(ideal, "u1_sn"), 103, "U1-SN");
  near(val(ideal, "impa"), 90, "IMPA");
  // Both are read from N, so U1-NA is U1-SN less SNA.
  near(val(ideal, "u1_na_deg"), 103 - 82, "U1-NA angle");
  // The N-B line climbs at 7 + 80 = 87°; the lower incisor climbs at 61° (mandibular plane -29°, turned 90°).
  near(val(ideal, "l1_nb_deg"), 87 - 61, "L1-NB angle");
  // Upper root climbs at 110°, lower root drops at 241°.
  near(val(ideal, "interincisal"), 241 - 110, "interincisal angle");
  near(val(ideal, "overjet"), 2.5, "overjet");
  near(val(ideal, "overbite"), 2.5, "overbite");
  near(val(ideal, "ul_eline"), -4, "upper lip to E-line");
  near(val(ideal, "ll_eline"), -2, "lower lip to E-line");
  near(val(ideal, "soft_convexity"), 161, "soft-tissue convexity");

  // The rest follow from the points; worked out here a second, different way.
  const f = idealFace;
  const cosineAngle = (at: P, a: P, b: P) => {
    const [da, db, ab] = [dist(at, a), dist(at, b), dist(a, b)];
    return (Math.acos((da * da + db * db - ab * ab) / (2 * da * db)) * 180) / Math.PI;
  };
  near(val(ideal, "y_axis"), cosineAngle(f.S, f.N, f.Gn), "Y-axis (law of cosines)");
  near(val(ideal, "jarabak"), (dist(f.S, f.Go) / dist(f.N, f.Me)) * 100, "Jarabak ratio");
  near(val(ideal, "lafh"), (dist(f.ANS, f.Me) / dist(f.N, f.Me)) * 100, "lower face height");
  // Convexity: the straight-line angle at A, turned into "how far from straight"; A is in front of N-Pog here.
  const xOnFacialLine = f.N.x + ((f.A.y - f.N.y) / (f.Pog.y - f.N.y)) * (f.Pog.x - f.N.x);
  ok(f.A.x > xOnFacialLine, "test set-up: A is in front of N-Pog in the ideal face");
  near(val(ideal, "convexity"), 180 - cosineAngle(f.A, f.N, f.Pog), "angle of convexity");
  // Wits: turn the page until the functional occlusal plane is level, then AO - BO is a plain x difference.
  const level = (p: P): number => p.x * Math.cos(rad(-FOP_DIR)) - p.y * Math.sin(rad(-FOP_DIR));
  near(val(ideal, "wits"), level(f.A) - level(f.B), "Wits");
  // Distance to a line from its equation ax + by + c = 0.
  const lineDistance = (p: P, a: P, b: P) =>
    Math.abs((b.y - a.y) * p.x - (b.x - a.x) * p.y + b.x * a.y - b.y * a.x) / dist(a, b);
  near(val(ideal, "u1_na_mm"), lineDistance(f.U1T, f.N, f.A), "U1-NA distance (tip is in front of N-A)");
  near(val(ideal, "l1_nb_mm"), lineDistance(f.L1T, f.N, f.B), "L1-NB distance (tip is in front of N-B)");

  for (const m of ideal.measurements) eq(m.status, "normal", `ideal face: ${m.key} (${m.value}) reads normal`);
  // Wits is the one rough-guide row: it says so, in both languages, and no other row does.
  eq(ideal.measurements.filter((m) => m.caution).map((m) => m.key), ["wits"], "only Wits carries a caution");
  ok(/^Rough guide only\. /.test(row(ideal, "wits").caution?.en || ""), "the Wits caution says rough guide");
  ok(/ANB/.test(row(ideal, "wits").caution?.en || "") && /ANB/.test(row(ideal, "wits").caution?.ar || ""), "the Wits caution sends the reader to ANB");
  ok(/[\u0600-\u06FF]/.test(row(ideal, "wits").caution?.ar || "") && !/[\u0660-\u0669]/.test(row(ideal, "wits").caution?.ar || ""), "the Wits caution is Arabic with 0-9 digits");
  eq(ideal.warning, undefined, "an upright film carries no warning");
  ok(ideal.measurements.every((m) => m.heldBack === undefined), "an upright film holds no row back");
  eq(ideal.summary.skeletalClass, "I", "ideal: Class I");
  eq(ideal.summary.vertical, "normal", "ideal: normal vertical");
  eq(ideal.summary.upperIncisor, "normal", "ideal: upper incisors normal");
  eq(ideal.summary.lowerIncisor, "normal", "ideal: lower incisors normal");
  eq(ideal.summary.lines.map((l) => l.en), [
    "Skeletal Class I (ANB 2°)",
    "Normal vertical pattern (SN-GoGn 32°)",
    "Upper incisors normal (U1-SN 103°)",
    "Lower incisors normal (IMPA 90°)",
  ], "ideal: four calm lines, nothing about jaws or lips that are normal");
}

// --- 3. Class II and Class III: the sign of ANB and Wits ----------------------------------------
{
  const two = analyse(buildFace({ snb: 74 }));
  near(val(two, "anb"), 8, "Class II: ANB");
  eq(row(two, "anb").status, "high", "Class II: ANB is high");
  ok((val(two, "wits") as number) > 2, `Class II: Wits is clearly positive (${val(two, "wits")})`);
  eq(two.summary.skeletalClass, "II", "Class II");
  eq(row(two, "snb").meaningEn, "Mandible set back", "Class II: the reading names the jaw");

  const three = analyse(buildFace({ sna: 80, snb: 85 }));
  near(val(three, "anb"), -5, "Class III: ANB is negative");
  eq(row(three, "anb").status, "low", "Class III: ANB is low");
  ok((val(three, "wits") as number) < -2, `Class III: Wits is clearly negative (${val(three, "wits")})`);
  eq(three.summary.skeletalClass, "III", "Class III");
  // The Wits row only says what its sign means. It never names a class or a fault.
  eq(row(two, "wits").meaningEn, "A point ahead of B point along the occlusal plane", "Class II: the Wits reading is the sign in words");
  eq(row(three, "wits").meaningEn, "B point ahead of A point along the occlusal plane", "Class III: the Wits reading is the sign in words");
  for (const a of [ideal, two, three]) {
    ok(!/Class|norm|forward|back/i.test(row(a, "wits").meaningEn + row(a, "wits").meaningAr), "the Wits reading names no class and no fault");
    ok(!a.summary.lines.some((l) => /Wits/.test(l.en + l.ar)), "Wits is never on the card");
  }
  ok((val(three, "convexity") as number) < 0, "Class III: the skeletal profile is concave (negative convexity)");
  assertClean(two, "class II");
  assertClean(three, "class III");
}

// --- 4. The mirrored film gives the same numbers, signs included --------------------------------
{
  const faces: Array<[string, Face]> = [
    ["ideal", idealFace],
    ["class II", buildFace({ snb: 74, u1sn: 116, overjet: 8, upperLip: 1, lowerLip: 2.5 })],
    ["class III", buildFace({ sna: 79, snb: 85, overjet: -3, overbite: -1.5, impa: 80, softConvexity: 176 })],
  ];
  for (const [label, face] of faces) {
    const right = analyse(face);
    const left = analyse(face, { ...FILM, mirror: true });
    eq(right.facing, "right", `${label}: facing right`);
    eq(left.facing, "left", `${label}: the mirror faces left`);
    for (const m of right.measurements) {
      const twin = row(left, m.key);
      ok(m.value !== null && twin.value !== null, `${label}: ${m.key} measured on both films`);
      near(twin.value, m.value as number, `${label}: ${m.key} is the same on the mirrored film`, 0.1001);
      eq(twin.status, m.status, `${label}: ${m.key} reads the same on the mirrored film`);
    }
    eq(left.summary, right.summary, `${label}: the same summary either way`);
    eq(cephFindingsText(left), cephFindingsText(right), `${label}: the same findings text either way`);
  }

  // The signed ones, named, on a face where each is far from zero.
  const face = buildFace({ sna: 79, snb: 85, overjet: -3, overbite: -1.5, upperLip: 2, lowerLip: 3 });
  for (const mirror of [false, true]) {
    const a = analyse(face, { ...FILM, mirror });
    const side = mirror ? "facing left" : "facing right";
    near(val(a, "anb"), -6, `${side}: ANB -6`);
    ok((val(a, "wits") as number) < -2, `${side}: Wits negative`);
    near(val(a, "overjet"), -3, `${side}: reverse overjet is negative`);
    near(val(a, "overbite"), -1.5, `${side}: open bite is negative`);
    near(val(a, "ul_eline"), 2, `${side}: upper lip in front of the E-line is positive`);
    near(val(a, "ll_eline"), 3, `${side}: lower lip in front of the E-line is positive`);
    eq(row(a, "overjet").meaningEn, "Reverse overjet (anterior crossbite)", `${side}: reverse overjet is named`);
    eq(row(a, "overbite").meaningEn, "Anterior open bite", `${side}: open bite is named`);
  }

  // One wild point must not flip the whole face: the nose tip dragged behind the ear.
  const slipped = analyse({ ...idealFace, Prn: { x: -60, y: -30 } });
  eq(slipped.facing, "right", "one misplaced point does not change which way the face looks");
}

// --- 5. Films that are not square ----------------------------------------------------------------
{
  // Three points that make 45° at N in pixels, on a film twice as wide as it is tall.
  const points: CephLandmarks = { S: { x: 0.4, y: 0.5 }, N: { x: 0.5, y: 0.5 }, A: { x: 0.45, y: 0.6 } };
  near(val(analyzeCeph(points, { width: 2000, height: 1000 }, null), "sna"), 45, "2:1 film: the angle is taken in pixels", 0.05);
  // The same fractions on a square film are a different shape, so a different angle.
  near(val(analyzeCeph(points, { width: 1000, height: 1000 }, null), "sna"), 63.4, "square film: same fractions, different angle", 0.05);

  // The same face on a wide film and on a tall film reads the same.
  const wide: Film = { width: 3600, height: 1500, mmPerPx: 0.16, originX: 1500, originY: 300 };
  const tall: Film = { width: 1300, height: 3000, mmPerPx: 0.11, originX: 300, originY: 1200 };
  for (const [label, film] of [["wide", wide], ["tall", tall]] as Array<[string, Film]>) {
    const a = analyse(idealFace, film);
    for (const m of ideal.measurements) near(val(a, m.key), m.value as number, `${label} film: ${m.key}`, 0.1001);
    eq(a.summary.skeletalClass, "I", `${label} film: still Class I`);
  }
}

// --- 6. Missing points: "na" with the missing ones listed, never NaN -----------------------------
{
  const noA: Partial<Face> = { ...idealFace };
  delete noA.A;
  const a = analyse(noA);
  eq(a.placed, 28, "28 placed");
  for (const key of ["sna", "anb", "wits", "convexity", "u1_na_deg", "u1_na_mm"]) {
    eq(row(a, key).value, null, `no A: ${key} has no value`);
    eq(row(a, key).status, "na", `no A: ${key} is na`);
    eq(row(a, key).missing, ["A"], `no A: ${key} lists A as missing`);
  }
  near(val(a, "snb"), 80, "no A: SNB still works");
  eq(row(a, "snb").missing, [], "no A: SNB misses nothing");
  eq(a.summary.skeletalClass, null, "no A: no skeletal class is claimed");
  ok(!a.summary.lines.some((l) => /Class/.test(l.en)), "no A: no line about the jaw relation");
  eq(a.summary.vertical, "normal", "no A: the vertical finding does not need A");
  assertClean(a, "no A");

  // ANB cannot be read without S, but Wits can. Wits is too shaky to name the class on its own,
  // so no class is claimed at all, however far from zero Wits is.
  const noS: Partial<Face> = { ...buildFace({ snb: 73 }) };
  delete noS.S;
  const b = analyse(noS);
  eq(row(b, "anb").missing, ["S"], "no S: ANB lists S");
  eq(row(b, "wits").status, "high", `no S: Wits is measured and far above its band (${val(b, "wits")})`);
  eq(b.summary.skeletalClass, null, "no S: Wits alone names no class");
  ok(!b.summary.lines.some((l) => /Class|Wits/.test(l.en + l.ar)), "no S: no line about the jaw relation, and none quoting Wits");
  ok(!/Summary:[^\n]*(Class|Wits)/.test(cephFindingsText(b)), "no S: the findings text claims no class either");
  eq(row(b, "sn_gogn").status, "na", "no S: SN-GoGn is na");
  // FMA standing in says what the plane does. It does not hand out the growth-pattern label.
  ok(/^Mandibular plane angle normal \(FMA /.test(b.summary.lines[0].en), `no S: the vertical line falls back to FMA, in FMA's own words (${b.summary.lines[0].en})`);
  eq(b.summary.vertical, "normal", "no S: the vertical flag still follows FMA");
  ok(/U1-NA/.test(b.summary.lines[1].en), "no S: the upper incisor line falls back to U1-NA");
  // A steep or flat plane read from FMA alone is called that, never "High angle" / "Low angle".
  const steepNoS: Partial<Face> = { ...buildFace({ gonial: 142 }) };
  delete steepNoS.S;
  const steep = analyse(steepNoS);
  eq(row(steep, "fma").status, "high", `no S, open gonial angle: FMA is high (${val(steep, "fma")})`);
  eq(steep.summary.lines[0].en, `Steep mandibular plane (FMA ${val(steep, "fma")}°)`, "no S: a high FMA is a steep plane on the card");
  ok(!steep.summary.lines.some((l) => /High angle/.test(l.en + l.ar)), "no S: FMA alone never says High angle");
  const flatNoS: Partial<Face> = { ...buildFace({ gonial: 118 }) };
  delete flatNoS.S;
  const flat = analyse(flatNoS);
  eq(row(flat, "fma").status, "low", `no S, closed gonial angle: FMA is low (${val(flat, "fma")})`);
  eq(flat.summary.lines[0].en, `Flat mandibular plane (FMA ${val(flat, "fma")}°)`, "no S: a low FMA is a flat plane on the card");
  for (const line of [...steep.summary.lines, ...flat.summary.lines, ...b.summary.lines]) {
    ok(/[\u0600-\u06FF]/.test(line.ar) && /\u2066[A-Za-z]/.test(line.ar), `FMA fallback Arabic is Arabic around an isolated label: ${line.ar}`);
  }

  // Nothing placed, and junk in place of points.
  const empty = analyzeCeph({}, { width: 2000, height: 2400 }, 0.125);
  eq([empty.placed, empty.total, empty.facing], [0, 29, null], "nothing placed");
  ok(empty.measurements.every((m) => m.status === "na" && m.value === null && m.missing.length === m.needs.length), "nothing placed: everything na, everything missing");
  eq(empty.summary, { skeletalClass: null, vertical: null, upperIncisor: null, lowerIncisor: null, lines: [] }, "nothing placed: an empty summary");
  eq(cephFindingsText(empty), "", "nothing placed: no findings text");
  assertClean(empty, "empty");

  const junk = { ...onFilm(idealFace), S: { x: Number.NaN, y: 0.3 }, N: { x: "0.5", y: 0.3 }, A: null } as unknown as CephLandmarks;
  const j = analyzeCeph(junk, { width: 2000, height: 2400 }, 0.125);
  eq(j.placed, 26, "junk points do not count as placed");
  eq(row(j, "sna").missing, ["S", "N", "A"], "junk points are listed as missing");
  assertClean(j, "junk");
  assertClean(analyzeCeph(null as unknown as CephLandmarks, { width: 10, height: 10 }, null), "null landmarks");

  // Two points on the very same spot give no direction: "na", not NaN.
  const stacked = analyse({ ...idealFace, U1A: idealFace.U1T });
  eq(row(stacked, "u1_sn").status, "na", "tip and apex on one spot: U1-SN is na");
  eq(row(stacked, "u1_sn").missing, [], "tip and apex on one spot: nothing is missing, it just cannot be read");
  assertClean(stacked, "stacked");

  // Only N, A and Pog: nothing says which way the face looks, so the signed convexity is not guessed.
  const three = analyse({ N: idealFace.N, A: idealFace.A, Pog: idealFace.Pog });
  eq(three.facing, null, "three midline points: facing unknown");
  eq(row(three, "convexity").status, "na", "facing unknown: the signed angle is na");
  assertClean(three, "three points");
}

// --- 7. No scale: the millimetre rows wait, everything else works -------------------------------
{
  const MM = ["wits", "u1_na_mm", "l1_nb_mm", "overjet", "overbite", "ul_eline", "ll_eline"];
  eq(ideal.measurements.filter((m) => m.unit === "mm").map((m) => m.key), MM, "the millimetre rows");
  for (const scale of [null, 0, -0.2, Number.NaN, Number.POSITIVE_INFINITY]) {
    const a = analyse(idealFace, FILM, scale);
    for (const m of a.measurements) {
      eq(m.needsScale, MM.includes(m.key), `scale ${scale}: ${m.key} needsScale`);
      if (m.needsScale) {
        eq([m.value, m.status, m.missing], [null, "na", []], `scale ${scale}: ${m.key} waits for the scale, no point is missing`);
      } else {
        eq(m.value, val(ideal, m.key), `scale ${scale}: ${m.key} does not need the scale`);
      }
    }
    eq(a.summary.lines[0].en, "Skeletal Class I (ANB 2°)", `scale ${scale}: the class line has no Wits`);
    ok(!/ mm/.test(cephFindingsText(a)), `scale ${scale}: no millimetres in the findings text`);
    assertClean(a, `scale ${scale}`);
  }
  // Double the millimetres per pixel, double every distance; the angles do not move.
  const doubled = analyse(idealFace, FILM, FILM.mmPerPx * 2);
  near(val(doubled, "overjet"), 5, "the scale multiplies the distances");
  near(val(doubled, "ul_eline"), -8, "the scale multiplies the signed distances");
  eq(val(doubled, "sna"), val(ideal, "sna"), "the scale leaves the angles alone");
}

// --- 8. No film size: nothing can be measured ----------------------------------------------------
{
  const points = onFilm(idealFace);
  for (const image of [null, { width: 0, height: 2400 }, { width: 2000, height: Number.NaN }, { width: -5, height: 10 }]) {
    const a = analyzeCeph(points, image, 0.125);
    ok(a.measurements.every((m) => m.status === "na" && m.value === null), `image ${JSON.stringify(image)}: every row is na`);
    ok(a.measurements.every((m) => m.missing.length === 0), `image ${JSON.stringify(image)}: the points are not blamed`);
    eq(a.placed, 29, `image ${JSON.stringify(image)}: the points still count as placed`);
    eq(a.summary.lines, [], `image ${JSON.stringify(image)}: no findings`);
    eq(cephFindingsText(a), "", `image ${JSON.stringify(image)}: no findings text`);
    assertClean(a, `image ${JSON.stringify(image)}`);
  }
}

// --- 9. Where normal ends: exactly one sd is still normal ---------------------------------------
{
  const snaOnly = (sna: number) => {
    const S: P = { x: 0, y: 0 };
    const N = polar(S, 70, SN_TILT);
    return row(analyse({ S, N, A: polar(N, 56, SN_TILT + 180 + sna) }), "sna");
  };
  eq([snaOnly(84).value, snaOnly(84).status], [84, "normal"], "SNA 84.0 (norm + 1 sd) is normal");
  eq([snaOnly(84.1).value, snaOnly(84.1).status], [84.1, "high"], "SNA 84.1 is high");
  eq([snaOnly(80).value, snaOnly(80).status], [80, "normal"], "SNA 80.0 (norm - 1 sd) is normal");
  eq([snaOnly(79.9).value, snaOnly(79.9).status], [79.9, "low"], "SNA 79.9 is low");
  // What is shown is what is judged: 84.04 shows as 84.0, so it reads normal.
  eq([snaOnly(84.04).value, snaOnly(84.04).status], [84, "normal"], "SNA 84.04 shows as 84 and reads normal");
  eq(snaOnly(82).norm + snaOnly(82).sd, 84, "norm and sd are on the row");

  // Overjet and overbite hang on two incisor tips, so the band is ± 2: 0.5 to 4.5 is normal.
  const oj = (overjet: number) => row(analyse(buildFace({ overjet })), "overjet");
  eq([oj(2.5).norm, oj(2.5).sd], [2.5, 2], "overjet band is 2.5 ± 2");
  eq([oj(4.5).status, oj(4.5).meaningEn], ["normal", "Normal overjet"], "overjet 4.5");
  eq([oj(4.6).status, oj(4.6).meaningEn], ["high", "Increased overjet"], "overjet 4.6");
  eq([oj(1.4).status, oj(1.4).meaningEn], ["normal", "Normal overjet"], "overjet 1.4 is no longer flagged");
  eq([oj(0.5).status, oj(0.5).meaningEn], ["normal", "Normal overjet"], "overjet 0.5");
  // Half a millimetre either side of zero is tips meeting, not a crossbite.
  eq([oj(0.4).status, oj(0.4).meaningEn], ["low", "Edge to edge"], "overjet 0.4");
  eq([oj(0).value, oj(0).meaningEn], [0, "Edge to edge"], "overjet 0");
  eq([oj(-0.4).status, oj(-0.4).meaningEn], ["low", "Edge to edge"], "overjet -0.4 is not yet a reverse overjet");
  eq([oj(-0.5).status, oj(-0.5).meaningEn], ["low", "Reverse overjet (anterior crossbite)"], "overjet -0.5");
  const ob = (overbite: number) => row(analyse(buildFace({ overbite })), "overbite");
  eq([ob(2.5).norm, ob(2.5).sd], [2.5, 2], "overbite band is 2.5 ± 2");
  eq([ob(4.5).status, ob(4.5).meaningEn], ["normal", "Normal overbite"], "overbite 4.5");
  eq([ob(5).status, ob(5).meaningEn], ["high", "Deep bite"], "overbite 5");
  eq([ob(0.5).status, ob(0.5).meaningEn], ["normal", "Normal overbite"], "overbite 0.5");
  eq([ob(0.4).status, ob(0.4).meaningEn], ["low", "Edge to edge"], "overbite 0.4");
  // The case from the review: a 0.15 mm gap on the tracing used to print "Anterior open bite".
  eq([ob(-0.15).status, ob(-0.15).meaningEn], ["low", "Edge to edge"], "a 0.15 mm gap is not an open bite");
  eq([ob(-0.4).status, ob(-0.4).meaningEn], ["low", "Edge to edge"], "overbite -0.4");
  eq([ob(-0.5).status, ob(-0.5).meaningEn], ["low", "Anterior open bite"], "overbite -0.5");
  for (const m of [oj(0.2), ob(0.2), oj(-2), ob(-2)]) ok(m.meaningAr && !/[\u0660-\u0669]/.test(m.meaningAr), `${m.key}: the reading has its Arabic twin`);

  // FMA has its own words, so SN-GoGn and FMA cannot hand one patient two growth-pattern labels.
  // Gonial 136 leaves SN-GoGn where it was built (32, normal) and lifts FMA over its band.
  const clash = analyse(buildFace({ gonial: 136 }));
  eq([row(clash, "sn_gogn").status, row(clash, "sn_gogn").meaningEn], ["normal", "Normal vertical pattern"], "SN-GoGn normal");
  eq([row(clash, "fma").status, row(clash, "fma").meaningEn], ["high", "Steep mandibular plane (FMA above norm)"], `FMA ${val(clash, "fma")} is a steep plane, not a second verdict`);
  eq(row(analyse(buildFace({ gonial: 118 })), "fma").meaningEn, "Flat mandibular plane (FMA below norm)", "a low FMA is a flat plane");
  eq(row(ideal, "fma").meaningEn, "Mandibular plane angle normal", "a normal FMA");
  for (const a of [clash, ideal, analyse(buildFace({ gonial: 118 }))]) {
    ok(!/angle \(|growth/.test(row(a, "fma").meaningEn), "FMA never says high angle, low angle or growth pattern");
    ok(/[\u0600-\u06FF]/.test(row(a, "fma").meaningAr), "the FMA reading has Arabic");
  }
  eq(clash.summary.lines[1].en, "Normal vertical pattern (SN-GoGn 32°)", "with SN-GoGn on the film, the card's vertical line is SN-GoGn's");

  // Jarabak: 59 to 62 is the in-between zone, worded as a tendency; below 59 is plainly short.
  const jarabakOnly = (pct: number) => {
    const S: P = { x: 0, y: 0 };
    const N: P = { x: 70, y: 0 };
    const Me: P = { x: 70, y: -100 };
    return row(analyse({ S, N, Me, Go: { x: 0, y: -pct } }), "jarabak");
  };
  eq([jarabakOnly(63).status, jarabakOnly(63).meaningEn], ["normal", "Balanced face heights"], "Jarabak 63");
  eq([jarabakOnly(61).status, jarabakOnly(61).meaningEn], ["low", "Posterior face height a little short (tendency to vertical growth)"], "Jarabak 61");
  eq([jarabakOnly(59).status, jarabakOnly(59).meaningEn], ["low", "Posterior face height a little short (tendency to vertical growth)"], "Jarabak 59");
  eq([jarabakOnly(58.9).status, jarabakOnly(58.9).meaningEn], ["low", "Short posterior face height (vertical growth)"], "Jarabak 58.9");
  eq([jarabakOnly(67).status, jarabakOnly(67).meaningEn], ["high", "Long posterior face height (horizontal growth)"], "Jarabak 67");
  eq([jarabakOnly(63).norm, jarabakOnly(63).sd], [63.5, 1.5], "Jarabak's band is still 62 to 65");

  // Soft-tissue convexity: the band is not confirmed, so the reading compares with the average
  // and gives the profile no name.
  const softWords = (softConvexity: number) => row(analyse(buildFace({ softConvexity })), "soft_convexity");
  eq([softWords(154).status, softWords(154).meaningEn], ["low", "Soft-tissue profile more convex than average"], "soft convexity 154");
  eq([softWords(161).status, softWords(161).meaningEn], ["normal", "Soft-tissue profile close to average"], "soft convexity 161");
  eq([softWords(168).status, softWords(168).meaningEn], ["high", "Soft-tissue profile flatter than average"], "soft convexity 168");
  for (const deg of [154, 161, 168]) ok(/[\u0600-\u06FF]/.test(softWords(deg).meaningAr) && !/concave|مقعّر/.test(softWords(deg).meaningEn + softWords(deg).meaningAr), `soft convexity ${deg}: no profile is named`);
}

// --- 10. The quick card ---------------------------------------------------------------------------
{
  // A Class II, high-angle face with proclined incisors and full lips. No scale, so the wording is exact.
  const face = buildFace({ snb: 76, snGoGn: 41, u1sn: 115, impa: 100, upperLip: 0, lowerLip: 3 });
  const a = analyse(face, FILM, null);
  eq(a.summary.skeletalClass, "II", "card: Class II");
  eq(a.summary.vertical, "high", "card: high angle");
  eq(a.summary.upperIncisor, "proclined", "card: upper proclined");
  eq(a.summary.lowerIncisor, "proclined", "card: lower proclined");
  eq(a.summary.lines.map((l) => l.en), [
    "Skeletal Class II (ANB 6°)",
    "Mandible set back (SNB 76°)",
    "High angle (SN-GoGn 41°)",
    "Upper incisors proclined (U1-SN 115°)",
    "Lower incisors proclined (IMPA 100°)",
  ], "card: the five lines");

  // With the scale the lips have something to say too, but the card stops at five: the lips give way.
  const scaled = analyse(face);
  eq(scaled.summary.lines.length, 5, "card: never more than five lines");
  eq(scaled.summary.lines[0].en, "Skeletal Class II (ANB 6°)", "card: the class line is ANB's alone, with a scale too");
  ok(row(scaled, "wits").value !== null && !scaled.summary.lines.some((l) => /Wits/.test(l.en + l.ar)), "card: Wits is measured and stays off the card");
  // On a face whose jaws are fine, the lips do get their line.
  const lips = analyse(buildFace({ upperLip: 0.5, lowerLip: -7 }));
  eq(lips.summary.lines[4].en, "Upper lip forward (E-line 0.5 mm), lower lip set back (E-line -7 mm)", "card: the lips line");

  const low = analyse(buildFace({ sna: 87, snGoGn: 22, u1sn: 92, impa: 82 }), FILM, null);
  eq(low.summary.lines.map((l) => l.en), [
    "Skeletal Class II (ANB 7°)",
    "Maxilla forward (SNA 87°)",
    "Low angle (SN-GoGn 22°)",
    "Upper incisors retroclined (U1-SN 92°)",
    "Lower incisors retroclined (IMPA 82°)",
  ], "card: low angle, retroclined");
  eq([low.summary.vertical, low.summary.upperIncisor, low.summary.lowerIncisor], ["low", "retroclined", "retroclined"], "card: the flags match the lines");

  // Arabic: same numbers, 0-9 digits, the Latin label kept with its number, real Arabic around it.
  for (const analysis of [ideal, a, scaled, lips, low]) {
    ok(analysis.summary.lines.length >= 2 && analysis.summary.lines.length <= 5, "card: two to five lines on a full tracing");
    for (const line of analysis.summary.lines) {
      ok(/[\u0600-\u06FF]/.test(line.ar), `card Arabic has Arabic: ${line.ar}`);
      ok(!/[\u0660-\u0669\u06F0-\u06F9]/.test(line.ar), `card Arabic keeps 0-9: ${line.ar}`);
      const numbers = (text: string) => (text.match(/-?\d+(\.\d+)?/g) || []).join(",");
      eq(numbers(line.ar.replace(/[UL]1/g, "")), numbers(line.en.replace(/[UL]1/g, "")), `card Arabic carries the same numbers: ${line.en}`);
      const isolated: string[] = line.ar.match(/\u2066[^\u2069]*\u2069/g) || [];
      ok(isolated.length > 0 && isolated.every((piece) => /^\u2066[A-Za-z]/.test(piece)), `card Arabic isolates each "label number" piece: ${line.en}`);
      ok(!line.en.includes("\u2066"), "card English has no direction marks");
    }
  }
  // Every reading is bilingual and keeps 0-9.
  for (const analysis of [ideal, scaled, low, analyse(buildFace({ sna: 79, snb: 85, overjet: -3, overbite: -2 }))]) {
    for (const m of analysis.measurements) {
      ok(m.en && m.ar, `${m.key}: named in both languages`);
      ok(!/[\u0660-\u0669]/.test(m.ar + m.meaningAr), `${m.key}: Arabic keeps 0-9`);
    }
  }
}

// --- 11. The findings text ------------------------------------------------------------------------
{
  const text = cephFindingsText(ideal);
  const lines = text.split("\n");
  eq(lines.length, ideal.measurements.length + 1, "one line per measurement, after the summary line");
  ok(lines[0].startsWith("Summary: Skeletal Class I (ANB 2°); Normal vertical pattern"), "the summary comes first, with no Wits in it");
  // Wits: the number and its caution. No "above norm", no reading, nothing to classify from.
  const witsLine = lines.find((l) => l.startsWith("Wits")) || "";
  eq(witsLine, `Wits (AO-BO): ${val(ideal, "wits")} mm (norm 0 ± 2 mm). ${row(ideal, "wits").caution?.en}`, "the Wits line is the number and the caution");
  for (const a of [ideal, analyse(buildFace({ snb: 73 })), analyse(buildFace({ sna: 80, snb: 86 }))]) {
    const line = cephFindingsText(a).split("\n").find((l) => l.startsWith("Wits")) || "";
    ok(line.includes("Rough guide only") && !/(within|above|below) norm|Class I|point ahead/.test(line), `the Wits line gives no verdict: ${line}`);
    eq(cephFindingsText(a).split("\n").filter((l) => /Wits/.test(l)).length, 1, "Wits appears on its own line only");
  }
  ok(lines.includes("SNA: 82° (norm 82 ± 2°), within norm. Maxilla in a normal position."), `an angle line:\n${text}`);
  ok(lines.includes("Overjet: 2.5 mm (norm 2.5 ± 2 mm), within norm. Normal overjet."), "a millimetre line");
  ok(lines.includes("Upper lip to E-line: -4 mm (norm -4 ± 2 mm), within norm. Upper lip in balance with the E-line."), "a negative norm");
  ok(lines.some((l) => /^Jarabak ratio \(S-Go \/ N-Me\): [\d.]+% \(norm 63\.5 ± 1\.5%\), within norm\. /.test(l)), "a percent line");
  ok(!/[\u0600-\u06FF\u2066\u2069]/.test(text), "plain English only");
  // It is saved as a note section: it must fit the section cap with room to spare.
  ok(text.length < 3500, `fits a note section (${text.length} characters)`);

  const classTwo = cephFindingsText(analyse(buildFace({ snb: 74, snGoGn: 42 })));
  ok(classTwo.includes("SNB: 74° (norm 80 ± 2°), below norm. Mandible set back."), "a low reading");
  ok(classTwo.includes("ANB: 8° (norm 2 ± 2°), above norm. Skeletal Class II."), "a high reading");
  ok(classTwo.includes("SN-GoGn: 42° (norm 32 ± 5°), above norm. High angle (vertical growth pattern)."), "the vertical reading");

  // Only what was measured is written.
  const few = cephFindingsText(analyse({ S: idealFace.S, N: idealFace.N, B: idealFace.B }));
  eq(few, "SNB: 80° (norm 80 ± 2°), within norm. Mandible in a normal position.", "one measurable row, one line, no summary");
}

// --- 12. The shape of the answer -------------------------------------------------------------------
{
  const keys = ideal.measurements.map((m) => m.key);
  eq(new Set(keys).size, keys.length, "measurement keys are unique");
  for (const key of [
    "sna", "snb", "anb", "wits", "facial_angle", "convexity", "sn_gogn", "fma", "y_axis", "pp_mp", "gonial", "saddle",
    "articular", "bjork_sum", "jarabak", "lafh", "u1_sn", "u1_na_deg", "u1_na_mm", "l1_nb_deg", "l1_nb_mm", "impa",
    "interincisal", "overjet", "overbite", "ul_eline", "ll_eline", "soft_convexity",
  ]) ok(keys.includes(key), `measurement "${key}" exists`);
  eq([...new Set(ideal.measurements.map((m) => m.group))], ["skeletal_ap", "skeletal_vertical", "dental", "soft"], "rows come grouped, in this order");
  for (const m of ideal.measurements) {
    ok(m.needs.length >= 3 && m.needs.every((id) => CEPH_LANDMARK_IDS.includes(id)), `${m.key}: needs real points`);
    ok(m.sd > 0 && Number.isFinite(m.norm), `${m.key}: has a norm and an sd`);
  }
  // The row built from others adds up to the numbers shown beside it.
  const odd = analyse(buildFace({ saddle: 126.26, articular: 139.37, gonial: 128.44 }));
  eq(val(odd, "bjork_sum"), Math.round(((val(odd, "saddle") as number) + (val(odd, "articular") as number) + (val(odd, "gonial") as number)) * 10) / 10, "the Björk sum is the sum of the three shown angles");
  // The caller's landmarks are not touched.
  const input = onFilm(idealFace, { ...FILM, mirror: true });
  const before = JSON.stringify(input);
  analyzeCeph(input, { width: FILM.width, height: FILM.height }, FILM.mmPerPx);
  eq(JSON.stringify(input), before, "analyzeCeph does not change its input");
}

// --- 13. A film on its side or upside down ---------------------------------------------------------
{
  // The same face, turned on the film about its own middle (anticlockwise, in degrees).
  const turned = (face: Face, deg: number): Face => {
    const centre: P = { x: 40, y: -55 };
    const out = {} as Face;
    for (const id of CEPH_LANDMARK_IDS) {
      const dx = face[id].x - centre.x;
      const dy = face[id].y - centre.y;
      out[id] = {
        x: centre.x + dx * Math.cos(rad(deg)) - dy * Math.sin(rad(deg)),
        y: centre.y + dx * Math.sin(rad(deg)) + dy * Math.cos(rad(deg)),
      };
    }
    return out;
  };
  // Every row whose sign depends on which side is the front or the top of the face.
  const SIGNED = ["convexity", "u1_na_deg", "u1_na_mm", "l1_nb_deg", "l1_nb_mm", "overbite", "ul_eline", "ll_eline", "soft_convexity"];
  const faces: Array<[string, Face]> = [
    ["ideal", idealFace],
    ["class II", buildFace({ snb: 74, u1sn: 116, overjet: 8, upperLip: 1, lowerLip: 2.5 })],
    ["class III", buildFace({ sna: 79, snb: 85, overjet: -3, overbite: -1.5, impa: 80, softConvexity: 176 })],
  ];

  for (const [label, face] of faces) {
    const upright = analyse(face);
    for (const mirror of [false, true]) {
      const film: Film = { ...FILM, mirror };
      // A head tipped, or a photo taken crooked, is still an upright film: same numbers, no warning.
      for (const deg of [-30, -12, 12, 30]) {
        const a = analyse(turned(face, deg), film);
        const where = `${label}, tilted ${deg}°${mirror ? ", mirrored" : ""}`;
        eq(a.warning, undefined, `${where}: no warning`);
        for (const m of upright.measurements) near(val(a, m.key), m.value as number, `${where}: ${m.key}`, 0.1001);
        eq(a.summary.lines.map((l) => l.en), upright.summary.lines.map((l) => l.en), `${where}: the same card`);
      }
      // On its side either way, upside down, and the corners in between.
      for (const deg of [90, -90, 180, 135, -135, 60, -60]) {
        const a = analyse(turned(face, deg), film);
        const where = `${label}, turned ${deg}°${mirror ? ", mirrored" : ""}`;
        eq(a.warning?.kind, "not_upright", `${where}: the warning is raised`);
        for (const m of a.measurements) {
          if (SIGNED.includes(m.key)) {
            eq([m.value, m.status, m.missing, m.heldBack], [null, "na", [], "not_upright"], `${where}: ${m.key} is held back, with no point blamed`);
          } else {
            // The plain angles and ratios do not care how the film lies, so they stay and stay right.
            eq(m.heldBack, undefined, `${where}: ${m.key} is not held back`);
            near(m.value, val(upright, m.key) as number, `${where}: ${m.key} is unchanged`, 0.1001);
          }
        }
        // The whole point: no number is ever shown with its sign flipped.
        for (const m of a.measurements) {
          const good = val(upright, m.key) as number;
          ok(m.value === null || Math.abs(m.value - good) <= 0.1001, `${where}: ${m.key} is right or absent, never flipped`);
        }
        ok(!a.summary.lines.some((l) => /lip|U1-NA|L1-NB/.test(l.en)), `${where}: the card says nothing built on a held-back row`);
        eq(a.summary.skeletalClass, upright.summary.skeletalClass, `${where}: the class, from plain angles, still stands`);
        assertClean(a, where);
        const text = cephFindingsText(a);
        ok(text.startsWith("Note: This film looks like it is on its side or upside down."), `${where}: the findings text opens with the note`);
        ok(!/E-line|Overbite|U1-NA|L1-NB|convexity/.test(text), `${where}: the findings text leaves the held-back rows out`);
      }
    }
  }

  // The exact case from the review: upside down, the lips used to come out in front of the E-line.
  const flipped = analyse(turned(idealFace, 180));
  eq([val(flipped, "ul_eline"), val(flipped, "overbite"), val(flipped, "u1_na_deg")], [null, null, null], "upside down: no flipped lip, bite or incisor number");
  eq(flipped.summary.lines.map((l) => l.en), [
    "Skeletal Class I (ANB 2°)",
    "Normal vertical pattern (SN-GoGn 32°)",
    "Upper incisors normal (U1-SN 103°)",
    "Lower incisors normal (IMPA 90°)",
  ], "upside down: the card keeps only what does not depend on direction");

  // The warning is bilingual, plain, and tells the dentist what to do.
  const warning = flipped.warning;
  ok(warning && /upright/.test(warning.en) && /add it again/.test(warning.en), "the warning says what to do");
  ok(warning && /[\u0600-\u06FF]/.test(warning.ar) && !/[\u0660-\u0669]/.test(warning.ar), "the warning has its Arabic twin");

  // No pair of points that says which way is up: nothing to judge, so no warning and nothing held back.
  const few = analyzeCeph({ S: { x: 0.4, y: 0.5 }, N: { x: 0.5, y: 0.5 }, Po: { x: 0.45, y: 0.4 }, U1T: { x: 0.5, y: 0.2 } }, { width: 1000, height: 1000 }, null);
  eq(few.warning, undefined, "too few points to judge: no warning");
  // One pair is enough to judge: N below A here, on a film with nothing else.
  const upsideDownPair = analyzeCeph({ S: { x: 0.6, y: 0.5 }, N: { x: 0.5, y: 0.5 }, A: { x: 0.51, y: 0.3 }, Pog: { x: 0.5, y: 0.1 } }, { width: 1000, height: 1000 }, null);
  eq(upsideDownPair.warning?.kind, "not_upright", "chin above the forehead: warned from the first pairs placed");
  eq([row(upsideDownPair, "convexity").value, row(upsideDownPair, "convexity").heldBack], [null, "not_upright"], "and the signed angle is held back");
  ok(row(upsideDownPair, "sna").value !== null && row(upsideDownPair, "sna").heldBack === undefined, "while SNA is still read");
  // A missing point is reported as missing, not as a film problem.
  const turnedNoA: Partial<Face> = { ...turned(idealFace, 180) };
  delete turnedNoA.A;
  const c = analyse(turnedNoA);
  eq([row(c, "convexity").missing, row(c, "convexity").heldBack], [["A"], undefined], "upside down and a point missing: the point is what the row asks for");
  // With no film size nothing is measured, so there is nothing to warn about either.
  eq(analyzeCeph(onFilm(turned(idealFace, 180)), null, 0.125).warning, undefined, "no film size: no warning");

  // One wild point must not raise the alarm on a good film: menton dragged above the forehead.
  const slipped = analyse({ ...idealFace, Me: { x: 60, y: 40 } });
  eq(slipped.warning, undefined, "one misplaced point does not make the film upside down");
}

console.log(`orthoClinicalCephMath: all passed (${checks} checks)`);
