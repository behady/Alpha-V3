/**
 * The cephalometric numbers, worked out from the traced points. Pure maths: no React, no Firebase.
 *
 * Three things here are easy to get wrong, so they are handled once, up front:
 *  - Points are stored as fractions of the film. An angle taken on fractions is wrong on any film
 *    that is not square, so every point is turned into pixels first.
 *  - A film can show the face looking left or right. The points are turned into one frame (x towards
 *    the front of the face, y up), so every signed number (ANB, Wits, overjet, lips to the E-line)
 *    comes out the same for a film and its mirror image.
 *  - The film must be upright (forehead above the chin). A photo of a printed ceph can come in on
 *    its side or upside down, and then "front" and "back" swap and every signed number flips its
 *    sign while the plain angles stay right, so the table still looks believable. The points say
 *    when that has happened: the signed rows are then held back and the answer carries a warning.
 *
 * Norms are the usual adult textbook values; each row names the analysis it comes from. They are a
 * reading aid for the dentist, never a diagnosis on their own.
 */
import { CEPH_LANDMARK_IDS } from "./types";
import type { CephLandmarkId, CephLandmarks } from "./types";

export type CephMeasureGroup = "skeletal_ap" | "skeletal_vertical" | "dental" | "soft";

export type CephMeasurement = {
  key: string;
  en: string;
  ar: string;
  group: CephMeasureGroup;
  unit: "deg" | "mm" | "pct";
  /** null when a needed point is missing, or the row needs the scale and there is none. */
  value: number | null;
  norm: number;
  sd: number;
  /** Beyond one sd either side of the norm is low / high. */
  status: "low" | "normal" | "high" | "na";
  needs: CephLandmarkId[];
  missing: CephLandmarkId[];
  needsScale: boolean;
  /** One short line: what this value says for THIS patient. "" when the row is "na". */
  meaningEn: string;
  meaningAr: string;
  /**
   * Only on a row whose number moves more with ordinary tracing error than its own normal band is
   * wide (Wits). The page shows it under the row; such a row never reaches the summary.
   */
  caution?: { en: string; ar: string };
  /** Only on a row that has all its points but is held back because the film is not upright. */
  heldBack?: "not_upright";
};

/** Something about the film as a whole that the dentist must see before reading any number. */
export type CephWarning = { kind: "not_upright"; en: string; ar: string };

export type CephSummary = {
  skeletalClass: "I" | "II" | "III" | null;
  /** Low angle / normal / high angle. */
  vertical: "low" | "normal" | "high" | null;
  upperIncisor: "retroclined" | "normal" | "proclined" | null;
  lowerIncisor: "retroclined" | "normal" | "proclined" | null;
  /** The plain findings for the quick card. Only findings whose points are all there. */
  lines: Array<{ en: string; ar: string }>;
};

export type CephAnalysis = {
  measurements: CephMeasurement[];
  summary: CephSummary;
  facing: "left" | "right" | null;
  placed: number;
  total: number;
  /** Present only when there is something to warn about. */
  warning?: CephWarning;
};

export type CephLine = { key: string; from: CephLandmarkId; to: CephLandmarkId; en: string; ar: string; extend: boolean };

/**
 * The planes worth drawing on the film. `extend` marks a reference plane that should run past its
 * two points; the others are drawn point to point. The occlusal plane is not here on purpose: it
 * runs through midpoints between cusps, not through two landmarks.
 */
export const CEPH_LINES: CephLine[] = [
  { key: "sn", from: "S", to: "N", en: "SN plane", ar: "SN plane", extend: true },
  { key: "fh", from: "Po", to: "Or", en: "Frankfort plane (FH)", ar: "Frankfort plane (FH)", extend: true },
  { key: "pp", from: "PNS", to: "ANS", en: "Palatal plane", ar: "Palatal plane", extend: true },
  { key: "mp", from: "Go", to: "Me", en: "Mandibular plane", ar: "Mandibular plane", extend: true },
  { key: "na", from: "N", to: "A", en: "N-A line", ar: "N-A line", extend: false },
  { key: "nb", from: "N", to: "B", en: "N-B line", ar: "N-B line", extend: false },
  { key: "ramus", from: "Ar", to: "Go", en: "Ramus", ar: "Ramus", extend: false },
  { key: "s_ar", from: "S", to: "Ar", en: "S-Ar", ar: "S-Ar", extend: false },
  { key: "u1", from: "U1A", to: "U1T", en: "Upper incisor axis", ar: "محور القاطع العلوي", extend: true },
  { key: "l1", from: "L1A", to: "L1T", en: "Lower incisor axis", ar: "محور القاطع السفلي", extend: true },
  { key: "eline", from: "Prn", to: "Pogs", en: "E-line", ar: "E-line", extend: false },
];

// ---------------------------------------------------------------------------------------------
// Small vector kit. Everything below works in the face frame: x towards the front of the face,
// y up, units = pixels of the stored film.
// ---------------------------------------------------------------------------------------------

type Vec = { x: number; y: number };
type Frame = Record<CephLandmarkId, Vec>;

const DEG = 180 / Math.PI;
/** Two points closer than this (in pixels) are the same point: no direction can be read from them. */
const TINY = 1e-6;

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const len = (a: Vec) => Math.hypot(a.x, a.y);

/** The angle between two directions, 0..180. */
function between(u: Vec, v: Vec): number | null {
  if (len(u) < TINY || len(v) < TINY) return null;
  return Math.atan2(Math.abs(cross(u, v)), dot(u, v)) * DEG;
}

/** The turn from u to v, -180..180. Positive = anticlockwise in the face frame. */
function turn(u: Vec, v: Vec): number | null {
  if (len(u) < TINY || len(v) < TINY) return null;
  return Math.atan2(cross(u, v), dot(u, v)) * DEG;
}

/**
 * How far p sits off the line a→b, in pixels. Positive on the left of the direction of travel:
 * for a line drawn from top to bottom of the face, that is IN FRONT of the line.
 */
function offLine(p: Vec, a: Vec, b: Vec): number | null {
  const along = sub(b, a);
  const length = len(along);
  if (length < TINY) return null;
  return cross(along, sub(p, a)) / length;
}

function unit(v: Vec): Vec | null {
  const length = len(v);
  return length < TINY ? null : { x: v.x / length, y: v.y / length };
}

function ratioPct(top: Vec, bottom: Vec): number | null {
  const whole = len(bottom);
  return whole < TINY ? null : (len(top) / whole) * 100;
}

/** One decimal, the way the numbers are shown. Never "-0". */
function round1(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

// ---------------------------------------------------------------------------------------------
// The measurements
// ---------------------------------------------------------------------------------------------

type Status = "low" | "normal" | "high";
type Words = readonly [en: string, ar: string];
type Reading = { low: Words; normal: Words; high: Words } | ((value: number, status: Status) => Words);

type Def = {
  key: string;
  en: string;
  ar: string;
  group: CephMeasureGroup;
  unit: "deg" | "mm" | "pct";
  norm: number;
  sd: number;
  needs: CephLandmarkId[];
  /**
   * A sign that depends on which side is the front (or the top) of the face: it cannot be read
   * until we know which way the face looks, and it is wrong on a film that is not upright.
   */
  directional?: boolean;
  /** See CephMeasurement.caution. */
  caution?: Words;
  /**
   * Degrees or percent. For a "mm" row: pixels of the stored film (the scale is applied afterwards).
   * `done` holds the rows already worked out, as shown (one decimal), so a row built from others
   * (ANB, the Björk sum) always adds up to the numbers the dentist sees beside it.
   */
  measure: (p: Frame, done: Map<string, number | null>) => number | null;
  reading: Reading;
};

/**
 * The occlusal plane used for Wits: the FUNCTIONAL plane, through where the first molars and the
 * second premolars meet (Jacobson's Wits appraisal, and the plane his norms belong to).
 * Direction: from the molars forwards.
 *
 * The two meeting points are only a tooth apart, so one cusp point 1 mm off tilts this plane by
 * several degrees and moves Wits by about 2.5 mm. At the tracing model's usual error Wits wanders
 * by about 5 mm, more than twice its own normal band. That is why the Wits row carries a caution,
 * gives no verdict, and never reaches the summary or names the skeletal class.
 *
 * Drawing it on the bisected plane below would cut the wander to under 2 mm, but that plane is
 * usually steeper, the values come out lower (about 2 mm on the test face), and Jacobson's norm
 * no longer fits. That swap needs the owner's word and a norm to go with it.
 */
function functionalOcclusal(p: Frame): Vec | null {
  return unit(sub(mid(p.U5, p.L5), mid(p.U6, p.L6)));
}

/**
 * The occlusal plane used for overjet and overbite: Downs' plane, from where the first molars meet
 * to midway between the incisor tips. Its long span keeps the two small incisor distances steady
 * when a cusp point is a little off. Direction: from the molars forwards.
 */
function bisectedOcclusal(p: Frame): Vec | null {
  return unit(sub(mid(p.U1T, p.L1T), mid(p.U6, p.L6)));
}

const VERTICAL_ANGLE: Reading = {
  low: ["Low angle (horizontal growth pattern)", "Low angle (نمو أفقي)"],
  normal: ["Normal vertical pattern", "النمط الرأسي طبيعي"],
  high: ["High angle (vertical growth pattern)", "High angle (نمو رأسي)"],
};
const UPPER_TILT: Reading = {
  low: ["Upper incisors retroclined", "القواطع العلوية مايلة لورا (retroclined)"],
  normal: ["Upper incisor inclination normal", "ميل القواطع العلوية طبيعي"],
  high: ["Upper incisors proclined", "القواطع العلوية مايلة لقدام (proclined)"],
};
const LOWER_TILT: Reading = {
  low: ["Lower incisors retroclined", "القواطع السفلية مايلة لورا (retroclined)"],
  normal: ["Lower incisor inclination normal", "ميل القواطع السفلية طبيعي"],
  high: ["Lower incisors proclined", "القواطع السفلية مايلة لقدام (proclined)"],
};
/**
 * Half a millimetre either side of zero, the incisor tips are simply meeting: a 0.2 mm gap on a
 * tracing is not an open bite, and a tip 0.2 mm behind is not a crossbite. Those two names are
 * kept for a tip that is clearly past the other one. With the ± 2 band every overjet or overbite
 * under 0.5 is one of the two, so "Reduced" only shows again if the band is ever narrowed.
 */
const EDGE_TO_EDGE = 0.5;

const DEFS: Def[] = [
  // ---- Jaws, front to back -------------------------------------------------------------------
  {
    // Steiner.
    key: "sna", en: "SNA", ar: "SNA", group: "skeletal_ap", unit: "deg", norm: 82, sd: 2,
    needs: ["S", "N", "A"],
    measure: (p) => between(sub(p.S, p.N), sub(p.A, p.N)),
    reading: {
      low: ["Maxilla set back", "الفك العلوي راجع لورا"],
      normal: ["Maxilla in a normal position", "الفك العلوي في مكانه الطبيعي"],
      high: ["Maxilla forward", "الفك العلوي متقدم لقدام"],
    },
  },
  {
    // Steiner.
    key: "snb", en: "SNB", ar: "SNB", group: "skeletal_ap", unit: "deg", norm: 80, sd: 2,
    needs: ["S", "N", "B"],
    measure: (p) => between(sub(p.S, p.N), sub(p.B, p.N)),
    reading: {
      low: ["Mandible set back", "الفك السفلي راجع لورا"],
      normal: ["Mandible in a normal position", "الفك السفلي في مكانه الطبيعي"],
      high: ["Mandible forward", "الفك السفلي متقدم لقدام"],
    },
  },
  {
    // Steiner. SNA minus SNB: both are plain angles at N, so the sign needs no left/right at all.
    key: "anb", en: "ANB", ar: "ANB", group: "skeletal_ap", unit: "deg", norm: 2, sd: 2,
    needs: ["S", "N", "A", "B"],
    measure: (_p, done) => {
      const sna = done.get("sna");
      const snb = done.get("snb");
      return sna == null || snb == null ? null : sna - snb;
    },
    reading: {
      low: ["Skeletal Class III", "علاقة الفكين Skeletal Class III"],
      normal: ["Skeletal Class I", "علاقة الفكين Skeletal Class I"],
      high: ["Skeletal Class II", "علاقة الفكين Skeletal Class II"],
    },
  },
  {
    // Jacobson's Wits appraisal: A and B dropped onto the functional occlusal plane, AO minus BO.
    // His norms are 0 mm for women and -1 mm for men; one row cannot know the sex, so 0 ± 2 covers both.
    // A rough guide on a tracing (see functionalOcclusal). So the reading only says what the sign
    // means, which is true of the number whatever its error; it names no class and no fault.
    key: "wits", en: "Wits (AO-BO)", ar: "Wits (AO-BO)", group: "skeletal_ap", unit: "mm", norm: 0, sd: 2,
    needs: ["A", "B", "U6", "L6", "U5", "L5"],
    measure: (p) => {
      const plane = functionalOcclusal(p);
      return plane ? dot(sub(p.A, p.B), plane) : null;
    },
    reading: (value) => {
      if (value > 0) return ["A point ahead of B point along the occlusal plane", "الـ A point سابقة الـ B point على الـ occlusal plane"];
      if (value < 0) return ["B point ahead of A point along the occlusal plane", "الـ B point سابقة الـ A point على الـ occlusal plane"];
      return ["A point and B point level along the occlusal plane", "الـ A point والـ B point على نفس المستوى على الـ occlusal plane"];
    },
    caution: [
      "Rough guide only. A molar or premolar cusp point that is 1 mm off moves it by several millimetres, so read the class from ANB.",
      "رقم تقريبي. لو نقطة cusp في الضروس اتحركت ملّي واحد، الرقم ده بيتغيّر كذا ملّي. حدّد الـ Class من ANB.",
    ],
  },
  {
    // Downs: the lower inside angle between Frankfort and the facial line N-Pog.
    key: "facial_angle", en: "Facial angle (FH to N-Pog)", ar: "Facial angle (FH مع N-Pog)",
    group: "skeletal_ap", unit: "deg", norm: 87, sd: 3,
    needs: ["Po", "Or", "N", "Pog"],
    measure: (p) => between(sub(p.Po, p.Or), sub(p.Pog, p.N)),
    reading: {
      low: ["Chin set back", "الدقن راجعة لورا"],
      normal: ["Chin in a normal position", "الدقن في مكانها الطبيعي"],
      high: ["Chin forward", "الدقن متقدمة لقدام"],
    },
  },
  {
    // Downs: how far A-Pog bends away from N-A carried on. Plus = A in front of the facial line.
    key: "convexity", en: "Angle of convexity (N-A-Pog)", ar: "Angle of convexity (N-A-Pog)",
    group: "skeletal_ap", unit: "deg", norm: 0, sd: 5,
    needs: ["N", "A", "Pog"], directional: true,
    measure: (p) => {
      const bend = turn(sub(p.A, p.N), sub(p.Pog, p.A));
      return bend == null ? null : -bend;
    },
    reading: {
      low: ["Concave skeletal profile", "البروفايل العظمي مقعّر (concave)"],
      normal: ["Straight skeletal profile", "البروفايل العظمي مستقيم"],
      high: ["Convex skeletal profile", "البروفايل العظمي محدّب (convex)"],
    },
  },

  // ---- Jaws, vertical ------------------------------------------------------------------------
  {
    // Steiner.
    key: "sn_gogn", en: "SN-GoGn", ar: "SN-GoGn", group: "skeletal_vertical", unit: "deg", norm: 32, sd: 5,
    needs: ["S", "N", "Go", "Gn"],
    measure: (p) => between(sub(p.N, p.S), sub(p.Gn, p.Go)),
    reading: VERTICAL_ANGLE,
  },
  {
    // Tweed: Frankfort to the mandibular plane Go-Me, 25 ± 5 as landmark-based tracings use it.
    // Tweed's own plane is a tangent to the lower border, a degree or two flatter than Go-Me, so
    // this row can sit just above its band on a face that SN-GoGn calls normal. It therefore says
    // what the plane does and leaves the growth-pattern label to SN-GoGn: one patient must not
    // get "normal vertical pattern" and "high angle" on two neighbouring rows.
    key: "fma", en: "FMA (FH to Go-Me)", ar: "FMA (FH مع Go-Me)", group: "skeletal_vertical", unit: "deg", norm: 25, sd: 5,
    needs: ["Po", "Or", "Go", "Me"],
    measure: (p) => between(sub(p.Or, p.Po), sub(p.Me, p.Go)),
    reading: {
      low: ["Flat mandibular plane (FMA below norm)", "الـ mandibular plane: flat (FMA أقل من الطبيعي)"],
      normal: ["Mandibular plane angle normal", "زاوية الـ mandibular plane طبيعية"],
      high: ["Steep mandibular plane (FMA above norm)", "الـ mandibular plane: steep (FMA أعلى من الطبيعي)"],
    },
  },
  {
    // The Y-axis read against SN (N-S-Gn), as in Björk and Rakosi. Downs' own Y-axis is read
    // against Frankfort and has a different norm (59°).
    key: "y_axis", en: "Y-axis (N-S-Gn)", ar: "Y-axis (N-S-Gn)", group: "skeletal_vertical", unit: "deg", norm: 66, sd: 4,
    needs: ["N", "S", "Gn"],
    measure: (p) => between(sub(p.N, p.S), sub(p.Gn, p.S)),
    reading: {
      low: ["Chin growing forward (horizontal growth)", "الدقن بتنمو لقدام (نمو أفقي)"],
      normal: ["Balanced growth direction", "اتجاه النمو متوازن"],
      high: ["Chin growing downward (vertical growth)", "الدقن بتنمو لتحت (نمو رأسي)"],
    },
  },
  {
    // Rakosi's basal plane angle: palatal plane ANS-PNS to the mandibular plane Go-Me.
    key: "pp_mp", en: "Palatal to mandibular plane (PP-MP)", ar: "Palatal plane مع Mandibular plane (PP-MP)",
    group: "skeletal_vertical", unit: "deg", norm: 25, sd: 5,
    needs: ["ANS", "PNS", "Go", "Me"],
    measure: (p) => between(sub(p.ANS, p.PNS), sub(p.Me, p.Go)),
    reading: {
      low: ["Jaw bases close together (skeletal deep bite tendency)", "قاعدتين الفكين قريبين من بعض (ميل لـ skeletal deep bite)"],
      normal: ["Normal angle between the jaw bases", "الزاوية بين قاعدتين الفكين طبيعية"],
      high: ["Jaw bases wide apart (skeletal open bite tendency)", "قاعدتين الفكين بعاد عن بعض (ميل لـ skeletal open bite)"],
    },
  },
  {
    // Björk / Jarabak.
    key: "gonial", en: "Gonial angle (Ar-Go-Me)", ar: "Gonial angle (Ar-Go-Me)", group: "skeletal_vertical", unit: "deg", norm: 130, sd: 7,
    needs: ["Ar", "Go", "Me"],
    measure: (p) => between(sub(p.Ar, p.Go), sub(p.Me, p.Go)),
    reading: {
      low: ["Closed gonial angle (horizontal growth)", "زاوية الفك مقفولة (نمو أفقي)"],
      normal: ["Normal gonial angle", "زاوية الفك طبيعية"],
      high: ["Open gonial angle (vertical growth)", "زاوية الفك مفتوحة (نمو رأسي)"],
    },
  },
  {
    // Björk / Jarabak.
    key: "saddle", en: "Saddle angle (N-S-Ar)", ar: "Saddle angle (N-S-Ar)", group: "skeletal_vertical", unit: "deg", norm: 123, sd: 5,
    needs: ["N", "S", "Ar"],
    measure: (p) => between(sub(p.N, p.S), sub(p.Ar, p.S)),
    reading: {
      low: ["Small saddle angle: the mandible tends to sit forward", "Saddle angle صغيرة: الفك السفلي بيميل لقدام"],
      normal: ["Normal saddle angle", "Saddle angle طبيعية"],
      high: ["Large saddle angle: the mandible tends to sit back", "Saddle angle كبيرة: الفك السفلي بيميل لورا"],
    },
  },
  {
    // Björk / Jarabak.
    key: "articular", en: "Articular angle (S-Ar-Go)", ar: "Articular angle (S-Ar-Go)", group: "skeletal_vertical", unit: "deg", norm: 143, sd: 6,
    needs: ["S", "Ar", "Go"],
    measure: (p) => between(sub(p.S, p.Ar), sub(p.Go, p.Ar)),
    reading: {
      low: ["Small articular angle: the mandible tends forward", "Articular angle صغيرة: الفك السفلي بيميل لقدام"],
      normal: ["Normal articular angle", "Articular angle طبيعية"],
      high: ["Large articular angle: the mandible tends back", "Articular angle كبيرة: الفك السفلي بيميل لورا"],
    },
  },
  {
    // Björk: saddle + articular + gonial.
    key: "bjork_sum", en: "Björk sum (saddle + articular + gonial)", ar: "Björk sum (saddle + articular + gonial)",
    group: "skeletal_vertical", unit: "deg", norm: 396, sd: 6,
    needs: ["N", "S", "Ar", "Go", "Me"],
    measure: (_p, done) => {
      const saddle = done.get("saddle");
      const articular = done.get("articular");
      const gonial = done.get("gonial");
      return saddle == null || articular == null || gonial == null ? null : saddle + articular + gonial;
    },
    reading: {
      low: ["Horizontal (counter-clockwise) growth pattern", "نمط النمو أفقي (counter-clockwise)"],
      normal: ["Balanced growth pattern", "نمط النمو متوازن"],
      high: ["Vertical (clockwise) growth pattern", "نمط النمو رأسي (clockwise)"],
    },
  },
  {
    // Jarabak: posterior face height S-Go over anterior face height N-Me, 62 to 65 percent.
    // His clearly vertical growers sit below 59; from 59 to 62 is the in-between zone, and the
    // band is about as narrow as the tracing error, so that zone is worded as a tendency only.
    key: "jarabak", en: "Jarabak ratio (S-Go / N-Me)", ar: "Jarabak ratio (S-Go / N-Me)",
    group: "skeletal_vertical", unit: "pct", norm: 63.5, sd: 1.5,
    needs: ["S", "Go", "N", "Me"],
    measure: (p) => ratioPct(sub(p.Go, p.S), sub(p.Me, p.N)),
    reading: (value, status) => {
      if (status === "high") return ["Long posterior face height (horizontal growth)", "ارتفاع الوش من ورا طويل (نمو أفقي)"];
      if (status === "normal") return ["Balanced face heights", "ارتفاعات الوش متوازنة"];
      return value >= 59
        ? ["Posterior face height a little short (tendency to vertical growth)", "ارتفاع الوش من ورا أقل شوية (ميل للنمو الرأسي)"]
        : ["Short posterior face height (vertical growth)", "ارتفاع الوش من ورا قصير (نمو رأسي)"];
    },
  },
  {
    // Lower anterior face height as a share of the whole (ANS-Me over N-Me): the usual 55 percent.
    key: "lafh", en: "Lower face height (ANS-Me / N-Me)", ar: "Lower face height (ANS-Me / N-Me)",
    group: "skeletal_vertical", unit: "pct", norm: 55, sd: 2,
    needs: ["ANS", "Me", "N"],
    measure: (p) => ratioPct(sub(p.Me, p.ANS), sub(p.Me, p.N)),
    reading: {
      low: ["Short lower face", "التلت السفلي من الوش قصير"],
      normal: ["Normal lower face height", "ارتفاع التلت السفلي من الوش طبيعي"],
      high: ["Long lower face", "التلت السفلي من الوش طويل"],
    },
  },

  // ---- Teeth ---------------------------------------------------------------------------------
  {
    // Jarabak / Riedel: the upper incisor's long axis to SN, read on the back-and-below side.
    key: "u1_sn", en: "U1-SN", ar: "U1-SN", group: "dental", unit: "deg", norm: 103, sd: 6,
    needs: ["S", "N", "U1T", "U1A"],
    measure: (p) => between(sub(p.S, p.N), sub(p.U1T, p.U1A)),
    reading: UPPER_TILT,
  },
  {
    // Steiner. Plus = the crown tips forward of the N-A line.
    key: "u1_na_deg", en: "U1-NA (angle)", ar: "U1-NA (الزاوية)", group: "dental", unit: "deg", norm: 22, sd: 4,
    needs: ["N", "A", "U1T", "U1A"], directional: true,
    measure: (p) => turn(sub(p.A, p.N), sub(p.U1T, p.U1A)),
    reading: UPPER_TILT,
  },
  {
    // Steiner. He measures from the most forward point of the crown; the tracing has the incisal
    // tip, which is what is used here.
    key: "u1_na_mm", en: "U1-NA (distance)", ar: "U1-NA (المسافة)", group: "dental", unit: "mm", norm: 4, sd: 2,
    needs: ["N", "A", "U1T"], directional: true,
    measure: (p) => offLine(p.U1T, p.N, p.A),
    reading: {
      low: ["Upper incisors set back (retruded)", "القواطع العلوية راجعة لورا (retruded)"],
      normal: ["Upper incisor position normal", "مكان القواطع العلوية طبيعي"],
      high: ["Upper incisors forward (protruded)", "القواطع العلوية متقدمة لقدام (protruded)"],
    },
  },
  {
    // Steiner. Plus = the crown tips forward of the N-B line.
    key: "l1_nb_deg", en: "L1-NB (angle)", ar: "L1-NB (الزاوية)", group: "dental", unit: "deg", norm: 25, sd: 4,
    needs: ["N", "B", "L1T", "L1A"], directional: true,
    measure: (p) => {
      const tilt = turn(sub(p.N, p.B), sub(p.L1T, p.L1A));
      return tilt == null ? null : -tilt;
    },
    reading: LOWER_TILT,
  },
  {
    // Steiner, with the incisal tip (see U1-NA).
    key: "l1_nb_mm", en: "L1-NB (distance)", ar: "L1-NB (المسافة)", group: "dental", unit: "mm", norm: 4, sd: 2,
    needs: ["N", "B", "L1T"], directional: true,
    measure: (p) => offLine(p.L1T, p.N, p.B),
    reading: {
      low: ["Lower incisors set back (retruded)", "القواطع السفلية راجعة لورا (retruded)"],
      normal: ["Lower incisor position normal", "مكان القواطع السفلية طبيعي"],
      high: ["Lower incisors forward (protruded)", "القواطع السفلية متقدمة لقدام (protruded)"],
    },
  },
  {
    // Tweed: the lower incisor's long axis to the mandibular plane Go-Me, read on the tongue side.
    key: "impa", en: "IMPA (L1 to Go-Me)", ar: "IMPA (L1 مع Go-Me)", group: "dental", unit: "deg", norm: 90, sd: 5,
    needs: ["Go", "Me", "L1T", "L1A"],
    measure: (p) => between(sub(p.Go, p.Me), sub(p.L1T, p.L1A)),
    reading: LOWER_TILT,
  },
  {
    // Steiner: the angle between the two incisor long axes, read behind the teeth.
    key: "interincisal", en: "Interincisal angle (U1-L1)", ar: "Interincisal angle (U1-L1)", group: "dental", unit: "deg", norm: 131, sd: 6,
    needs: ["U1T", "U1A", "L1T", "L1A"],
    measure: (p) => between(sub(p.U1A, p.U1T), sub(p.L1A, p.L1T)),
    reading: {
      low: ["Small angle: the incisors are proclined", "الزاوية صغيرة: القواطع مايلة لقدام"],
      normal: ["Normal angle between the incisors", "الزاوية بين القواطع طبيعية"],
      high: ["Large angle: the incisors are upright", "الزاوية كبيرة: القواطع واقفة (upright)"],
    },
  },
  {
    // Upper tip ahead of the lower tip, measured along the occlusal plane. Minus = reverse overjet.
    // The band is ± 2 (Ricketts' clinical deviation is 2.5 ± 2.5): both numbers hang on two incisor
    // tips, and a band of ± 1 is no wider than the error of placing them, so it flagged normal bites.
    key: "overjet", en: "Overjet", ar: "Overjet", group: "dental", unit: "mm", norm: 2.5, sd: 2,
    needs: ["U1T", "L1T", "U6", "L6"],
    measure: (p) => {
      const plane = bisectedOcclusal(p);
      return plane ? dot(sub(p.U1T, p.L1T), plane) : null;
    },
    reading: (value, status) => {
      if (value <= -EDGE_TO_EDGE) return ["Reverse overjet (anterior crossbite)", "Reverse overjet (anterior crossbite)"];
      if (value < EDGE_TO_EDGE) return ["Edge to edge", "Edge to edge"];
      if (status === "low") return ["Reduced overjet", "الـ overjet قليل"];
      if (status === "high") return ["Increased overjet", "الـ overjet زيادة"];
      return ["Normal overjet", "الـ overjet طبيعي"];
    },
  },
  {
    // How far the upper tip overlaps the lower tip, across the occlusal plane. Minus = open bite.
    // Band ± 2 as in Ricketts (2.5 ± 2), for the same reason as the overjet.
    // Counted as directional: which side of the plane is "up" is only known on an upright film.
    key: "overbite", en: "Overbite", ar: "Overbite", group: "dental", unit: "mm", norm: 2.5, sd: 2,
    needs: ["U1T", "L1T", "U6", "L6"], directional: true,
    measure: (p) => {
      const plane = bisectedOcclusal(p);
      if (!plane) return null;
      // The plane's normal on the side of the top of the film, so "lower tip above upper tip" is plus.
      const up = plane.x >= 0 ? { x: -plane.y, y: plane.x } : { x: plane.y, y: -plane.x };
      return dot(sub(p.L1T, p.U1T), up);
    },
    reading: (value, status) => {
      if (value <= -EDGE_TO_EDGE) return ["Anterior open bite", "Anterior open bite"];
      if (value < EDGE_TO_EDGE) return ["Edge to edge", "Edge to edge"];
      if (status === "low") return ["Reduced overbite", "الـ overbite قليل"];
      if (status === "high") return ["Deep bite", "Deep bite"];
      return ["Normal overbite", "الـ overbite طبيعي"];
    },
  },

  // ---- Soft tissue ---------------------------------------------------------------------------
  // No nasolabial angle: it needs a point on the columella, and the tracing has none. Guessing
  // one from the nose tip would give a number that looks exact and is not.
  {
    // Ricketts' E-line (nose tip to soft chin). Plus = the lip is in front of the line.
    key: "ul_eline", en: "Upper lip to E-line", ar: "الشفة العليا عن الـ E-line", group: "soft", unit: "mm", norm: -4, sd: 2,
    needs: ["Prn", "Pogs", "Ls"], directional: true,
    measure: (p) => offLine(p.Ls, p.Prn, p.Pogs),
    reading: {
      low: ["Upper lip set back (retrusive)", "الشفة العليا راجعة لورا (retrusive)"],
      normal: ["Upper lip in balance with the E-line", "الشفة العليا متوازنة مع الـ E-line"],
      high: ["Upper lip forward (protrusive)", "الشفة العليا متقدمة لقدام (protrusive)"],
    },
  },
  {
    // Ricketts' E-line.
    key: "ll_eline", en: "Lower lip to E-line", ar: "الشفة السفلية عن الـ E-line", group: "soft", unit: "mm", norm: -2, sd: 2,
    needs: ["Prn", "Pogs", "Li"], directional: true,
    measure: (p) => offLine(p.Li, p.Prn, p.Pogs),
    reading: {
      low: ["Lower lip set back (retrusive)", "الشفة السفلية راجعة لورا (retrusive)"],
      normal: ["Lower lip in balance with the E-line", "الشفة السفلية متوازنة مع الـ E-line"],
      high: ["Lower lip forward (protrusive)", "الشفة السفلية متقدمة لقدام (protrusive)"],
    },
  },
  {
    // Subtelny's soft-tissue profile angle, nose left out: the inside angle at Sn, 161°.
    // 180 is a dead-straight profile; the smaller the angle, the more convex the face.
    // NOT CONFIRMED: the 161 is Subtelny's mean as remembered, and the ± 6 is NOT his: it is a
    // working band chosen here, with no source behind it. Until the owner confirms both, the
    // reading only compares with the average and gives the profile no name.
    key: "soft_convexity", en: "Soft-tissue convexity (Ns-Sn-Pogs)", ar: "Soft-tissue convexity (Ns-Sn-Pogs)",
    group: "soft", unit: "deg", norm: 161, sd: 6,
    needs: ["Ns", "Sn", "Pogs"], directional: true,
    measure: (p) => {
      const bend = turn(sub(p.Sn, p.Ns), sub(p.Pogs, p.Sn));
      return bend == null ? null : 180 + bend;
    },
    reading: {
      low: ["Soft-tissue profile more convex than average", "بروفايل الوش محدّب أكتر من المتوسط"],
      normal: ["Soft-tissue profile close to average", "بروفايل الوش قريب من المتوسط"],
      high: ["Soft-tissue profile flatter than average", "بروفايل الوش مسطّح أكتر من المتوسط"],
    },
  },
];

// ---------------------------------------------------------------------------------------------
// Which way the face looks
// ---------------------------------------------------------------------------------------------

/**
 * Pairs where the first point is always in front of the second, whatever the malocclusion.
 * Each pair that is on the film casts one vote, so one badly placed point cannot flip the answer.
 */
const FRONT_BACK: Array<[CephLandmarkId, CephLandmarkId]> = [
  ["N", "S"], ["Or", "Po"], ["ANS", "PNS"], ["A", "PNS"], ["N", "Ar"], ["N", "Co"], ["N", "Po"],
  ["Pog", "Go"], ["Me", "Go"], ["Gn", "Go"], ["B", "Go"], ["Pog", "R"], ["A", "Ar"],
  ["U1T", "U6"], ["L1T", "L6"], ["U5", "U6"], ["L5", "L6"],
  ["Prn", "Sn"], ["Prn", "Ls"], ["Prn", "S"], ["Prn", "Po"], ["Ns", "S"], ["Ns", "Po"], ["Sn", "PNS"],
  ["Ls", "U6"], ["Li", "L6"], ["Pogs", "Go"],
];

function isPoint(value: unknown): value is Vec {
  if (!value || typeof value !== "object") return false;
  const { x, y } = value as { x?: unknown; y?: unknown };
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y);
}

function decideFacing(points: CephLandmarks): "left" | "right" | null {
  let votes = 0;
  let lean = 0;
  for (const [front, back] of FRONT_BACK) {
    const f = points[front];
    const b = points[back];
    if (!isPoint(f) || !isPoint(b) || f.x === b.x) continue;
    votes += f.x > b.x ? 1 : -1;
    lean += f.x - b.x;
  }
  if (votes !== 0) return votes > 0 ? "right" : "left";
  if (lean !== 0) return lean > 0 ? "right" : "left";
  return null;
}

/**
 * Pairs where the first point is always above the second on a face that is the right way up.
 * Each pair that is on the film adds one arrow pointing "up the face". The second row is there so
 * that a signed measurement brings a pair of its own: once N-A-Pog or the E-line can be measured,
 * the film can also be checked.
 */
const ABOVE_BELOW: Array<[CephLandmarkId, CephLandmarkId]> = [
  ["N", "Me"], ["S", "Go"], ["Or", "Pog"], ["ANS", "Me"], ["Ns", "Pogs"],
  ["N", "A"], ["N", "B"], ["N", "Pog"], ["Prn", "Pogs"],
];

/**
 * Whether the film is the right way up: true, false, or null when no pair is placed yet.
 *
 * The arrows are averaged (each one the same weight, however long) and the film counts as upright
 * while that average points within 45° of the top of the film. A head tipped or a photo taken a
 * little crooked stays far inside that; a film on its side (either way) or upside down is far
 * outside. Inside 45° the left/right vote above is also safe, so whatever passes here has its
 * signs right. Taken in pixels, like every angle.
 */
function filmIsUpright(points: CephLandmarks, size: { width: number; height: number }): boolean | null {
  let up = 0;
  let across = 0;
  let counted = 0;
  for (const [above, below] of ABOVE_BELOW) {
    const a = points[above];
    const b = points[below];
    if (!isPoint(a) || !isPoint(b)) continue;
    const arrow = unit({ x: (a.x - b.x) * size.width, y: (b.y - a.y) * size.height });
    if (!arrow) continue;
    across += arrow.x;
    up += arrow.y;
    counted++;
  }
  if (counted === 0) return null;
  return up > Math.abs(across);
}

const NOT_UPRIGHT: CephWarning = {
  kind: "not_upright",
  en: "This film looks like it is on its side or upside down. The numbers that depend on direction are held back. Turn the film upright and add it again.",
  ar: "الأشعة شكلها مقلوبة أو نايمة على جنبها. الأرقام اللي بتعتمد على الاتجاه مش هتظهر. اعدل الأشعة وضيفها تاني.",
};

// ---------------------------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------------------------

/** Keeps a Latin label with its number in one piece inside an Arabic sentence ("ANB -2°" must not flip). */
const ltr = (text: string) => `\u2066${text}\u2069`;

function formatValue(value: number, unit: "deg" | "mm" | "pct"): string {
  const shown = String(round1(value));
  if (unit === "deg") return `${shown}°`;
  if (unit === "mm") return `${shown} mm`;
  return `${shown}%`;
}

/** Tenths as whole numbers, so 84.0 against 82 + 2 is a clean "equal", not a float coin toss. */
const tenths = (value: number) => Math.round(value * 10);

function statusOf(value: number, norm: number, sd: number): Status {
  if (tenths(value) < tenths(norm - sd)) return "low";
  if (tenths(value) > tenths(norm + sd)) return "high";
  return "normal";
}

function wordsFor(reading: Reading, value: number, status: Status): Words {
  return typeof reading === "function" ? reading(value, status) : reading[status];
}

// ---------------------------------------------------------------------------------------------
// The analysis
// ---------------------------------------------------------------------------------------------

/**
 * Everything the page shows about a tracing.
 *
 * `image` is the pixel size of the stored film; without it no angle can be trusted, so every row
 * is "na". `mmPerPx` is the dentist's ruler calibration; without it the millimetre rows are "na"
 * and everything else still works.
 */
export function analyzeCeph(
  landmarks: CephLandmarks,
  image: { width: number; height: number } | null,
  mmPerPx: number | null,
): CephAnalysis {
  const points: CephLandmarks = landmarks && typeof landmarks === "object" ? landmarks : {};
  const placedIds = CEPH_LANDMARK_IDS.filter((id) => isPoint(points[id]));
  const facing = decideFacing(points);

  const size = image && Number.isFinite(image.width) && Number.isFinite(image.height) && image.width > 0 && image.height > 0
    ? image
    : null;
  const scale = typeof mmPerPx === "number" && Number.isFinite(mmPerPx) && mmPerPx > 0 ? mmPerPx : null;
  const notUpright = size !== null && filmIsUpright(points, size) === false;

  // The face frame. Only ids in a row's `needs` are ever read, and only after they are known to be there.
  const frame = {} as Frame;
  if (size) {
    for (const id of placedIds) {
      const point = points[id] as Vec;
      frame[id] = {
        x: (facing === "left" ? 1 - point.x : point.x) * size.width,
        y: -point.y * size.height,
      };
    }
  }

  const done = new Map<string, number | null>();
  const measurements: CephMeasurement[] = DEFS.map((def) => {
    const needsScale = def.unit === "mm";
    const missing = def.needs.filter((id) => !placedIds.includes(id));
    let value: number | null = null;
    // On a film that is not upright a signed row would come out with its sign flipped and still
    // look like a real number, so it is not worked out at all.
    const heldBack = Boolean(def.directional) && notUpright && missing.length === 0;
    // A signed row with no way to tell front from back (say only N, A and Pog are placed) stays
    // "na" with nothing listed as missing: any one more point from the back of the skull settles it.
    if (size && missing.length === 0 && !heldBack && !(needsScale && scale === null) && !(def.directional && facing === null)) {
      const raw = def.measure(frame, done);
      const scaled = raw === null ? null : needsScale ? raw * (scale as number) : raw;
      value = scaled !== null && Number.isFinite(scaled) ? round1(scaled) : null;
    }
    done.set(def.key, value);

    const status = value === null ? "na" : statusOf(value, def.norm, def.sd);
    const words: Words = value === null || status === "na" ? ["", ""] : wordsFor(def.reading, value, status);
    const row: CephMeasurement = {
      key: def.key, en: def.en, ar: def.ar, group: def.group, unit: def.unit,
      value, norm: def.norm, sd: def.sd, status,
      needs: [...def.needs], missing, needsScale,
      meaningEn: words[0], meaningAr: words[1],
    };
    if (def.caution) row.caution = { en: def.caution[0], ar: def.caution[1] };
    if (heldBack) row.heldBack = "not_upright";
    return row;
  });

  const analysis: CephAnalysis = {
    measurements,
    summary: summarize(measurements),
    facing,
    placed: placedIds.length,
    total: CEPH_LANDMARK_IDS.length,
  };
  if (notUpright) analysis.warning = { ...NOT_UPRIGHT };
  return analysis;
}

// ---------------------------------------------------------------------------------------------
// The quick card
// ---------------------------------------------------------------------------------------------

type Measured = CephMeasurement & { value: number; status: Status };

function summarize(measurements: CephMeasurement[]): CephSummary {
  const find = (key: string): Measured | null => {
    const row = measurements.find((m) => m.key === key);
    return row && row.value !== null && row.status !== "na" ? (row as Measured) : null;
  };
  /** "ANB 6°": the short label (the part before any bracket) and the number. */
  const tag = (row: Measured) => `${row.en.split(" (")[0]} ${formatValue(row.value, row.unit)}`;

  const lines: Array<{ en: string; ar: string }> = [];

  // 1. The jaw relation. Only ANB names the class. Wits is left out of this line on purpose, and
  // never stands in when ANB cannot be read: ordinary tracing error moves it by more than twice its
  // normal band (see functionalOcclusal), so on its own it would mislabel most normal patients.
  const anb = find("anb");
  let skeletalClass: CephSummary["skeletalClass"] = null;
  if (anb) {
    skeletalClass = anb.status === "low" ? "III" : anb.status === "high" ? "II" : "I";
    const proof = tag(anb);
    lines.push({
      en: `Skeletal Class ${skeletalClass} (${proof})`,
      ar: `علاقة الفكين: Skeletal Class ${skeletalClass} (${ltr(proof)})`,
    });
  }

  // 2. Which jaw is off, only when one is.
  const sna = find("sna");
  const snb = find("snb");
  const jaws: Array<{ en: string; ar: string }> = [];
  if (sna && sna.status !== "normal") {
    jaws.push(sna.status === "high"
      ? { en: `maxilla forward (${tag(sna)})`, ar: `الفك العلوي متقدم (${ltr(tag(sna))})` }
      : { en: `maxilla set back (${tag(sna)})`, ar: `الفك العلوي راجع (${ltr(tag(sna))})` });
  }
  if (snb && snb.status !== "normal") {
    jaws.push(snb.status === "high"
      ? { en: `mandible forward (${tag(snb)})`, ar: `الفك السفلي متقدم (${ltr(tag(snb))})` }
      : { en: `mandible set back (${tag(snb)})`, ar: `الفك السفلي راجع (${ltr(tag(snb))})` });
  }
  if (jaws.length > 0) {
    const en = jaws.map((j) => j.en).join(", ");
    lines.push({ en: en.charAt(0).toUpperCase() + en.slice(1), ar: jaws.map((j) => j.ar).join("، ") });
  }

  // 3. The vertical pattern: SN-GoGn, or FMA when S or N is not on the film yet. FMA standing in
  // says what the mandibular plane does and stops short of "high angle" (see the FMA row).
  const snGoGn = find("sn_gogn");
  const verticalRow = snGoGn || find("fma");
  const vertical: CephSummary["vertical"] = verticalRow ? verticalRow.status : null;
  if (verticalRow) {
    const proof = tag(verticalRow);
    if (!snGoGn) {
      if (verticalRow.status === "high") lines.push({ en: `Steep mandibular plane (${proof})`, ar: `الـ mandibular plane: steep (${ltr(proof)})` });
      else if (verticalRow.status === "low") lines.push({ en: `Flat mandibular plane (${proof})`, ar: `الـ mandibular plane: flat (${ltr(proof)})` });
      else lines.push({ en: `Mandibular plane angle normal (${proof})`, ar: `زاوية الـ mandibular plane طبيعية (${ltr(proof)})` });
    } else if (verticalRow.status === "high") lines.push({ en: `High angle (${proof})`, ar: `النمط الرأسي: High angle (${ltr(proof)})` });
    else if (verticalRow.status === "low") lines.push({ en: `Low angle (${proof})`, ar: `النمط الرأسي: Low angle (${ltr(proof)})` });
    else lines.push({ en: `Normal vertical pattern (${proof})`, ar: `النمط الرأسي طبيعي (${ltr(proof)})` });
  }

  // 4 and 5. The incisors: U1-SN and IMPA, with Steiner's angles standing in when those cannot be read.
  const tilt = (status: Status) => (status === "low" ? "retroclined" : status === "high" ? "proclined" : "normal");
  const upperRow = find("u1_sn") || find("u1_na_deg");
  const upperIncisor: CephSummary["upperIncisor"] = upperRow ? tilt(upperRow.status) : null;
  if (upperRow && upperIncisor) {
    const proof = tag(upperRow);
    lines.push(upperIncisor === "normal"
      ? { en: `Upper incisors normal (${proof})`, ar: `ميل القواطع العلوية طبيعي (${ltr(proof)})` }
      : { en: `Upper incisors ${upperIncisor} (${proof})`, ar: `القواطع العلوية ${upperIncisor} (${ltr(proof)})` });
  }
  const lowerRow = find("impa") || find("l1_nb_deg");
  const lowerIncisor: CephSummary["lowerIncisor"] = lowerRow ? tilt(lowerRow.status) : null;
  if (lowerRow && lowerIncisor) {
    const proof = tag(lowerRow);
    lines.push(lowerIncisor === "normal"
      ? { en: `Lower incisors normal (${proof})`, ar: `ميل القواطع السفلية طبيعي (${ltr(proof)})` }
      : { en: `Lower incisors ${lowerIncisor} (${proof})`, ar: `القواطع السفلية ${lowerIncisor} (${ltr(proof)})` });
  }

  // 6. The lips, only when one is off the E-line norm (this needs the scale).
  const lips: Array<{ en: string; ar: string }> = [];
  const upperLip = find("ul_eline");
  const lowerLip = find("ll_eline");
  if (upperLip && upperLip.status !== "normal") {
    const proof = `E-line ${formatValue(upperLip.value, "mm")}`;
    lips.push(upperLip.status === "high"
      ? { en: `upper lip forward (${proof})`, ar: `الشفة العليا متقدمة (${ltr(proof)})` }
      : { en: `upper lip set back (${proof})`, ar: `الشفة العليا راجعة (${ltr(proof)})` });
  }
  if (lowerLip && lowerLip.status !== "normal") {
    const proof = `E-line ${formatValue(lowerLip.value, "mm")}`;
    lips.push(lowerLip.status === "high"
      ? { en: `lower lip forward (${proof})`, ar: `الشفة السفلية متقدمة (${ltr(proof)})` }
      : { en: `lower lip set back (${proof})`, ar: `الشفة السفلية راجعة (${ltr(proof)})` });
  }
  if (lips.length > 0) {
    const en = lips.map((l) => l.en).join(", ");
    lines.push({ en: en.charAt(0).toUpperCase() + en.slice(1), ar: lips.map((l) => l.ar).join("، ") });
  }

  // The card has room for five. They were added in order of importance, so the tail goes first.
  return { skeletalClass, vertical, upperIncisor, lowerIncisor, lines: lines.slice(0, 5) };
}

// ---------------------------------------------------------------------------------------------
// The findings as plain text
// ---------------------------------------------------------------------------------------------

const READING_EN: Record<Status, string> = { low: "below norm", normal: "within norm", high: "above norm" };

/**
 * The measured numbers as plain English, one measurement per line with its value, norm and reading.
 * This is what the AI is shown beside the dentist's words, and what code writes into the note's
 * "cephalometric" section. Rows that could not be measured are left out; "" when none could.
 */
export function cephFindingsText(analysis: CephAnalysis): string {
  const rows = analysis.measurements.filter((m) => m.value !== null && m.status !== "na");
  if (rows.length === 0) return "";
  const out: string[] = [];
  // The saved note must say why its signed rows are missing, or it reads like a careless tracing.
  if (analysis.warning) out.push(`Note: ${analysis.warning.en}`);
  if (analysis.summary.lines.length > 0) {
    out.push(`Summary: ${analysis.summary.lines.map((line) => line.en).join("; ")}.`);
  }
  for (const row of rows) {
    const value = formatValue(row.value as number, row.unit);
    const norm = formatValue(row.norm, row.unit).replace(/^(-?[\d.]+)/, `$1 ± ${row.sd}`);
    // A rough-guide row gives its number and its caution, with no "above norm" verdict and no
    // reading: this text is saved in the note and shown to the AI, and neither should classify from it.
    if (row.caution) {
      out.push(`${row.en}: ${value} (norm ${norm}). ${row.caution.en}`);
      continue;
    }
    const reading = READING_EN[row.status as Status];
    out.push(`${row.en}: ${value} (norm ${norm}), ${reading}. ${row.meaningEn}.`);
  }
  return out.join("\n");
}
