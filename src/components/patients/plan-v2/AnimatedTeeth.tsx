"use client";

/**
 * The Plan tab's teeth, drawn the way the owner approved in the prototype (Plan.dc, 2026-12):
 * line-drawn teeth in two straight rows, the numbers between them on the bite line, and what is
 * happening to each tooth drawn ON it — a crown cap, a filling, the root-canal lines, an implant
 * screw, a gap where a tooth is gone.
 *
 *   done      solid, as on every chart
 *   ongoing   moves (SVG <animate>): the file works the canal, the curing light blinks, the crown
 *             settles, the implant threads turn. Never under prefers-reduced-motion.
 *   planned   dashed — never repaints the tooth (toothTreatments: only Completed work does)
 *
 * Display only. It reads the same `treatments` map TeethChart reads (resolveTreatments for what is
 * done, pendingTreatments for the rest) and writes nothing. Like every chart in the app it is drawn
 * as the dentist faces the patient — the patient's right on the viewer's left — in Arabic too.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  TREATMENT_STATES,
  pendingTreatments,
  resolveTreatments,
  type ToothTreatment,
  type TreatmentStateId,
} from "@/lib/toothTreatments";
import { toothLabel } from "@/lib/toothNumbering";
import { useToothNumbering } from "@/lib/useToothNumbering";
import type { Lang } from "@/lib/plansV2";
import css from "./AnimatedTeeth.module.css";

// ---------------------------------------------------------------------------------------------
// Shapes (the prototype's paths). Drawn crown-up in an 80 x 124 box; upper teeth are flipped.
// ---------------------------------------------------------------------------------------------

const P = {
  M: "M14 40 C10 22 18 10 28 12 C34 13 36 18 40 18 C44 18 46 13 52 12 C62 10 70 22 66 40 C64 50 60 54 58 58 C58 76 56 92 52 102 C49 105 46 100 46 92 C45 80 44 68 40 64 C36 68 35 80 34 92 C34 100 31 105 28 102 C24 92 22 76 22 58 C20 54 16 50 14 40 Z",
  ROOTS: "M22 58 C22 76 24 92 28 102 C31 105 34 100 34 92 C35 80 36 68 40 64 C44 68 45 80 46 92 C46 100 49 105 52 102 C56 92 58 76 58 58 Z",
  PC: "M28 40 C32 35 48 35 52 40 L50 54 L30 54 Z",
  OCC: "M27 22 C34 27 46 27 53 22 L51 34 C45 37 35 37 29 34 Z",
  CAP: "M12 40 C8 20 17 6 28 8 C34 9 36 14 40 14 C44 14 46 9 52 8 C63 6 72 20 68 40 C66 52 61 57 58 60 L22 60 C19 57 14 52 12 40 Z",
  STUMP: "M21 44 C20 32 25 24 32 24 L48 24 C55 24 60 32 59 44 C58 51 58 55 58 58 L22 58 C22 55 22 51 21 44 Z",
  GUM: "M6 62 C16 56 24 66 40 60 C56 66 64 56 74 62",
  RL: "M30 52 C29 70 29 86 30 98 M50 52 C51 70 51 86 50 98",
  RL1: "M30 98 C29 86 29 70 30 52",
  FILE: "M50 -6 L50 70",
  HANDLE: "M44 -14 h12 v12 h-12 Z",
  LIGHT: "M34 -2 L46 -2 L54 28 L26 28 Z",
  HEAD: "M30 -14 h20 v12 h-20 Z",
  IMPL: "M37 64 H43 Q48 64 48 69 V99 Q48 104 43 104 H37 Q32 104 32 99 V69 Q32 64 37 64 Z",
  IMPLT: "M32 72 L48 76 M32 80 L48 84 M32 88 L48 92 M32 96 L48 100",
  VEN: "M18 16 C26 9 54 9 62 16 L63 38 C55 46 25 46 17 38 Z",
  XX: "M14 8 L66 100 M66 8 L14 100",
  SEL: "M2 -12 H78 V108 H2 Z",
  SHINE: "M26 20 L23 32 M32 18 L30 25",
  /** Work the chart cannot name: a pip at the bite edge (TeethChart's grey "treated" dot). */
  PIP: "M6 6 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0",
  /** A planned line the chart cannot name: a dashed frame round the tooth (TeethChart's planned box). */
  BOX: "M8 -6 H72 V102 H8 Z",
};

type Shape = {
  M: string; CAP: string; STUMP: string; ROOTS: string; PC: string; RL: string; RL1: string; OCC: string;
  FILE: string; HANDLE: string; VEN: string; SHINE: string; LIGHT: string;
};

const MOLAR: Shape = { M: P.M, CAP: P.CAP, STUMP: P.STUMP, ROOTS: P.ROOTS, PC: P.PC, RL: P.RL, RL1: P.RL1, OCC: P.OCC, FILE: P.FILE, HANDLE: P.HANDLE, VEN: P.VEN, SHINE: P.SHINE, LIGHT: P.LIGHT };

/** One-rooted teeth: the file and its handle sit on the midline; the canal fills bottom-up. */
const oneRoot = (s: Omit<Shape, "RL1" | "FILE" | "HANDLE">): Shape => ({
  ...s,
  FILE: "M40 -6 L40 80",
  HANDLE: "M34 -14 h12 v12 h-12 Z",
  RL1: s.RL.replace(/^M(\S+) (\S+) L(\S+) (\S+)$/, "M$3 $4 L$1 $2"),
});

const CENTRAL = oneRoot({
  SHINE: "M30 13 L27 28 M36 11 L34 19",
  M: "M19 10 Q19 5 25 5 L55 5 Q61 5 61 10 C61 22 58 34 52 50 C51 70 47 92 42 103 Q40 106 38 103 C33 92 29 70 28 50 C22 34 19 22 19 10 Z",
  CAP: "M16 10 Q16 2 25 2 L55 2 Q64 2 64 10 C64 23 61 36 55 54 L25 54 C19 36 16 23 16 10 Z",
  STUMP: "M27 16 Q27 12 32 12 L48 12 Q53 12 53 16 L51 50 L29 50 Z",
  ROOTS: "M28 50 C29 70 33 92 38 103 Q40 106 42 103 C47 92 51 70 52 50 Z",
  PC: "M36 26 Q40 18 44 26 L43 50 L37 50 Z",
  RL: "M40 50 L40 100",
  OCC: "M23 10 Q23 8 26 8 L54 8 Q57 8 57 10 L56 22 C48 26 32 26 24 22 Z",
  VEN: "M21 10 Q21 7 26 7 L54 7 Q59 7 59 10 C59 22 56 33 51 47 C46 50 34 50 29 47 C24 33 21 22 21 10 Z",
  LIGHT: "M35 -2 L45 -2 L54 14 L26 14 Z",
});
const LATERAL = oneRoot({
  SHINE: "M32 15 L30 29 M37 13 L35 20",
  M: "M23 14 Q23 6 31 6 L49 6 Q57 6 57 14 C57 25 54 36 50 50 C49 68 46 87 42 97 Q40 100 38 97 C34 87 31 68 30 50 C26 36 23 25 23 14 Z",
  CAP: "M20 14 Q20 3 31 3 L49 3 Q60 3 60 14 C60 26 57 38 53 54 L27 54 C23 38 20 26 20 14 Z",
  STUMP: "M30 18 Q30 14 35 14 L45 14 Q50 14 50 18 L49 50 L31 50 Z",
  ROOTS: "M30 50 C31 68 34 87 38 97 Q40 100 42 97 C46 87 49 68 50 50 Z",
  PC: "M37 28 Q40 21 43 28 L42 50 L38 50 Z",
  RL: "M40 50 L40 95",
  OCC: "M26 14 Q26 9 32 9 L48 9 Q54 9 54 14 L53 23 C46 27 34 27 27 23 Z",
  VEN: "M25 14 Q25 8 31 8 L49 8 Q55 8 55 14 C55 25 52 35 49 47 C45 50 35 50 31 47 C28 35 25 25 25 14 Z",
  LIGHT: "M35 -2 L45 -2 L52 16 L28 16 Z",
});
const CANINE = oneRoot({
  SHINE: "M34 21 L31 34 M39 14 L37 21",
  M: "M38 4 Q40 1 42 4 L57 19 C60 23 59 30 56 38 C54 44 53 49 52 54 C51 76 46 98 42 107 Q40 110 38 107 C34 98 29 76 28 54 C27 49 25 43 23 37 C20 29 20 22 23 18 Z",
  CAP: "M38 1 Q40 -2 42 1 L60 17 C63 22 62 30 59 39 C57 46 56 51 55 58 L25 58 C24 51 23 45 20 38 C17 29 17 21 20 16 Z",
  STUMP: "M38 12 Q40 10 42 12 L51 22 C53 26 53 30 52 35 L51 54 L29 54 L28 35 C27 30 27 26 29 22 Z",
  ROOTS: "M28 54 C29 76 34 98 38 107 Q40 110 42 107 C46 98 51 76 52 54 Z",
  PC: "M38 26 Q40 16 42 26 L43 54 L37 54 Z",
  RL: "M40 54 L40 104",
  OCC: "M39 8 Q40 7 41 8 L54 20 C56 22 56 25 55 28 C49 32 31 32 25 28 C24 25 24 22 26 20 Z",
  VEN: "M39 6 Q40 5 41 6 L55 19 C57 22 57 28 55 35 C53 42 52 47 51 51 C45 54 35 54 29 51 C28 47 27 42 25 35 C23 28 23 22 25 19 Z",
  LIGHT: "M36 -2 L44 -2 L50 12 L30 12 Z",
});
const PREMOLAR = oneRoot({
  SHINE: "M30 21 L27 34 M36 16 L34 23",
  M: "M34 9 Q40 5 46 9 L58 16 C64 20 65 28 62 36 C60 43 57 49 55 54 C55 72 50 90 44 99 Q40 103 36 99 C30 90 25 72 25 54 C23 49 20 43 18 36 C15 28 16 20 22 16 Z",
  CAP: "M33 6 Q40 1 47 6 L60 14 C67 18 68 28 65 37 C63 45 60 51 58 58 L22 58 C20 51 17 45 15 37 C12 28 13 18 20 14 Z",
  STUMP: "M36 15 Q40 13 44 15 L52 20 C56 23 56 28 55 33 L54 54 L26 54 L25 33 C24 28 24 23 28 20 Z",
  ROOTS: "M25 54 C25 72 30 90 36 99 Q40 103 44 99 C50 90 55 72 55 54 Z",
  PC: "M35 30 Q40 22 45 30 L45 54 L35 54 Z",
  RL: "M40 54 L40 97",
  OCC: "M35 13 Q40 10 45 13 L56 19 C60 22 61 27 59 31 C52 35 28 35 21 31 C19 27 20 22 24 19 Z",
  VEN: "M35 11 Q40 8 45 11 L57 18 C61 21 62 27 60 34 C58 41 56 46 54 51 C47 54 33 54 26 51 C24 46 22 41 20 34 C18 27 19 21 23 18 Z",
  LIGHT: "M35 -2 L45 -2 L54 16 L26 16 Z",
});

/** By the tooth's place in its quadrant (FDI second digit). */
const SHAPE_OF: Record<number, Shape> = { 1: CENTRAL, 2: LATERAL, 3: CANINE, 4: PREMOLAR, 5: PREMOLAR, 6: MOLAR, 7: MOLAR, 8: MOLAR };

// ---------------------------------------------------------------------------------------------
// Motion: the prototype's six SMIL loops, by name.
// ---------------------------------------------------------------------------------------------

const MOTION = {
  /** The file works up and down the canal. */
  file: ["stroke-dashoffset", "0;-18;0"],
  /** A crown being fitted fades in and out over the prepared tooth. */
  settle: ["opacity", "0.45;1;0.45"],
  /** The curing light blinks. */
  cure: ["opacity", "0.15;0.85;0.15"],
  /** Work under way breathes. */
  pulse: ["opacity", "0.35;1;0.35"],
  /** The canal fills from the apex up. */
  fill: ["stroke-dashoffset", "46;18;18"],
  /** The implant's threads turn. */
  flow: ["stroke-dashoffset", "0;-24"],
} as const;

type Motion = { name: keyof typeof MOTION; dur: string };

/** One path of one tooth. Colours are CSS variables from AnimatedTeeth.module.css. */
export type Layer = {
  d: string;
  fill?: string;
  stroke?: string;
  w?: number;
  dash?: string;
  motion?: Motion;
};

const v = (name: string) => `var(--tc-${name})`;
const DASH = "4 4";

export type Kind = "done" | "ongoing" | "planned";

/**
 * Everything drawn on one tooth, bottom layer first. Pure, so it can be reasoned about (and tested)
 * without a browser.
 *
 * Unlike the prototype, which drew one record per tooth, a tooth here can carry several at once —
 * the done form, the done mark and any planned / ongoing work — because today's chart shows all of
 * them (a root-filled tooth that was crowned shows both; a crowned tooth with a planned filling
 * shows the plan). Nothing the old chart showed may disappear.
 */
export function toothLayers(entries: ToothTreatment[] | undefined, picked: boolean, fdi: number): Layer[] {
  const S = SHAPE_OF[fdi % 10] ?? MOLAR;
  const out: Layer[] = [];
  if (picked) out.push({ d: P.SEL, fill: v("pick-fill"), stroke: v("pick-line"), w: 5 });

  const { form, mark } = resolveTreatments(entries);
  /** Each state still to do, once: ongoing if any line of it is under way, else planned. */
  const pend = new Map<TreatmentStateId, Kind>();
  for (const t of pendingTreatments(entries)) {
    if (t.status === "Ongoing") pend.set(t.state, "ongoing");
    else if (!pend.has(t.state)) pend.set(t.state, "planned");
  }

  const base = (): Layer => ({ d: S.M, fill: v("paper"), stroke: v("ink"), w: 3 });
  const gum = (stroke = v("gum"), extra: Partial<Layer> = {}): Layer => ({ d: P.GUM, stroke, w: 3, ...extra });
  const capDone = (): Layer => ({ d: S.CAP, fill: v("crown"), stroke: v("cap-line"), w: 3 });
  const capPending = (k: Kind): Layer =>
    k === "ongoing"
      ? { d: S.CAP, fill: v("crown"), stroke: v("cap-line"), w: 3, motion: { name: "settle", dur: "2.8s" } }
      : { d: S.CAP, stroke: v("cap-line"), w: 2.5, dash: DASH };
  const implantPending = (k: Kind, withCap: boolean): Layer[] =>
    k === "ongoing"
      ? [
          { d: P.IMPL, fill: v("implant-soft"), stroke: v("implant"), w: 2.5 },
          { d: P.IMPLT, stroke: v("implant"), w: 2, dash: "8 4", motion: { name: "flow", dur: "1.2s" } },
        ]
      : [...(withCap ? [{ d: S.CAP, stroke: v("cap-line"), w: 2.5, dash: DASH }] : []), { d: P.IMPL, stroke: v("implant"), w: 2.5, dash: DASH }];

  // ---- Gone: extracted here, nothing put back yet. A dashed ghost on the gum line — unless a
  // replacement is booked, which is then what the gap shows (the prototype's planned implant).
  if (form?.state === "extracted") {
    const imp = pend.get("implant");
    const crown = pend.get("crowned");
    if (imp) {
      out.push(...implantPending(imp, true));
      if (crown === "ongoing") out.push(capPending("ongoing"));
    } else if (crown) {
      out.push(capPending(crown));
    } else {
      out.push({ d: S.M, stroke: v("ghost"), w: 2.5, dash: "3 7" });
    }
    out.push(gum());
    return out;
  }

  // ---- The tooth itself, and what DONE work changed its form.
  if (form?.state === "implant") {
    out.push({ d: P.IMPL, fill: v("implant-soft"), stroke: v("implant"), w: 2.5 }, { d: P.IMPLT, stroke: v("implant"), w: 2 });
    // The implant's crown: done unless a crown is still to come on it.
    const crown = pend.get("crowned");
    out.push(crown ? capPending(crown) : capDone());
    out.push(gum());
  } else {
    // A crown being fitted right now: the prepared stump under the settling cap.
    if (!form && pend.get("crowned") === "ongoing") {
      out.push({ d: S.ROOTS, fill: v("paper"), stroke: v("ink"), w: 3 }, { d: S.STUMP, fill: v("paper"), stroke: v("ink"), w: 3 });
    } else {
      out.push(base());
    }
    if (form?.state === "crowned") out.push(capDone());
    if (form?.state === "veneered") {
      out.push({ d: S.VEN, fill: v("veneer-soft"), stroke: v("veneer"), w: 2.5 }, { d: S.SHINE, stroke: v("paper"), w: 3 });
    }
  }

  // ---- What DONE work is marked on it.
  const covered = form?.state === "crowned" || form?.state === "implant";
  if (mark?.state === "root_canal") {
    if (!covered) out.push({ d: S.PC, fill: v("canal") });
    out.push({ d: S.RL, stroke: v("canal"), w: 6 });
  } else if (mark?.state === "filled") {
    out.push({ d: S.OCC, fill: v("fill-soft"), stroke: v("fill"), w: 2.5 });
  } else if (mark?.state === "perio") {
    out.push(gum(v("perio")));
  } else if (mark?.state === "treated" || form?.state === "treated") {
    out.push({ d: P.PIP, fill: v("treated"), stroke: v("paper"), w: 2 });
  }

  // ---- Work still to do: dashed when planned, moving when under way.
  const crownK = pend.get("crowned");
  if (crownK && form?.state !== "implant") out.push(capPending(crownK));

  const venK = pend.get("veneered");
  if (venK === "planned") out.push({ d: S.VEN, stroke: v("veneer"), w: 2.5, dash: DASH });
  if (venK === "ongoing") {
    const m: Motion = { name: "pulse", dur: "1.8s" };
    out.push({ d: S.VEN, fill: v("veneer-soft"), stroke: v("veneer"), w: 2.5, motion: m }, { d: S.SHINE, stroke: v("paper"), w: 3, motion: m });
  }

  const impK = pend.get("implant");
  if (impK && form?.state !== "implant") out.push(...implantPending(impK, false), gum());

  const rctK = pend.get("root_canal");
  if (rctK === "planned") out.push({ d: S.RL, stroke: v("canal"), w: 3.5, dash: "4 5" });
  if (rctK === "ongoing") {
    out.push(
      { d: S.RL, stroke: v("canal-soft"), w: 6 },
      { d: S.RL1, stroke: v("canal"), w: 6, dash: "46 60", motion: { name: "fill", dur: "3s" } },
      { d: S.FILE, stroke: v("tool"), w: 3, dash: "64 200", motion: { name: "file", dur: "1s" } },
      { d: S.HANDLE, fill: v("handle"), stroke: v("ink"), w: 1.5 }
    );
  }

  const fillK = pend.get("filled");
  if (fillK === "planned") out.push({ d: S.OCC, stroke: v("fill"), w: 2.5, dash: DASH });
  if (fillK === "ongoing") {
    const m: Motion = { name: "cure", dur: "1.4s" };
    out.push(
      { d: S.OCC, fill: v("fill-soft"), stroke: v("fill"), w: 2.5, motion: { name: "pulse", dur: "1.4s" } },
      { d: S.LIGHT, fill: v("cure"), motion: m },
      { d: P.HEAD, fill: v("ink") }
    );
  }

  const perioK = pend.get("perio");
  if (perioK === "planned") out.push(gum(v("perio"), { dash: DASH }));
  if (perioK === "ongoing") out.push(gum(v("perio"), { motion: { name: "pulse", dur: "1.6s" } }));

  const extK = pend.get("extracted");
  if (extK) out.push({ d: P.XX, stroke: v("ext"), w: 3, dash: "6 6", ...(extK === "ongoing" ? { motion: { name: "pulse", dur: "1.6s" } } : {}) });

  const othK = pend.get("treated");
  if (othK === "planned") out.push({ d: P.BOX, stroke: v("tool"), w: 2.5, dash: DASH });
  if (othK === "ongoing") out.push({ d: P.BOX, stroke: v("ongoing"), w: 2.5, motion: { name: "pulse", dur: "1.6s" } });

  return out;
}

// ---------------------------------------------------------------------------------------------
// Reduced motion: SMIL ignores the CSS media query, so the loops are simply not rendered.
// ---------------------------------------------------------------------------------------------

const REDUCE = "(prefers-reduced-motion: reduce)";
function subscribeMotion(onChange: () => void) {
  const m = window.matchMedia(REDUCE);
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
}
/** True on the server too, so the first paint never carries a loop the reader asked not to see. */
function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, () => window.matchMedia(REDUCE).matches, () => true);
}

// ---------------------------------------------------------------------------------------------
// The chart
// ---------------------------------------------------------------------------------------------

const Q1 = [18, 17, 16, 15, 14, 13, 12, 11];
const Q2 = [21, 22, 23, 24, 25, 26, 27, 28];
const Q4 = [48, 47, 46, 45, 44, 43, 42, 41];
const Q3 = [31, 32, 33, 34, 35, 36, 37, 38];

/** Room under which the word chips ("Crown", "حشو") no longer fit their tooth; the drawing says it. */
const WORDS_FROM_PX = 600;
/** Chart width under which "Patient's right" / "Patient's left" no longer fit on one line. */
const COMPACT_UNDER_PX = 480;

const KIND_WORD: Record<Kind, { en: string; ar: string }> = {
  done: { en: "done", ar: "اتعمل" },
  ongoing: { en: "ongoing", ar: "جاري" },
  planned: { en: "planned", ar: "في الخطة" },
};

export default function AnimatedTeeth({
  treatments,
  picked,
  onTap,
  lang,
}: {
  treatments: Record<string, ToothTreatment[]>;
  picked: number[];
  onTap: (tooth: number) => void;
  lang: Lang;
}) {
  const ar = lang === "ar";
  const numbering = useToothNumbering();
  const label = (fdi: number) => toothLabel(fdi, numbering);
  const reduce = useReducedMotion();

  // How wide the chart really is (a side sheet on a big monitor is not a wide chart).
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const roomy = width >= WORDS_FROM_PX;
  /** Under this the side pills say only "R" and "L". */
  const compact = width < COMPACT_UNDER_PX;

  const stateWord = (s: TreatmentStateId) => (ar ? TREATMENT_STATES[s].labelAr : TREATMENT_STATES[s].labelEn);

  const info = (fdi: number) => {
    const list = treatments[String(fdi)];
    const { form, mark } = resolveTreatments(list);
    const pending = pendingTreatments(list);
    const gone = form?.state === "extracted";
    // The word under a tooth in the picker: what it IS now, the form before the mark (TeethChart).
    const wordState = form?.state && form.state !== "extracted" ? form.state : mark?.state;
    const word = wordState && wordState !== "treated" ? stateWord(wordState) : "";
    const lines = [
      ...[form, mark]
        .filter((t): t is ToothTreatment => Boolean(t))
        .map((t) => `${t.procedure || stateWord(t.state)} (${ar ? KIND_WORD.done.ar : KIND_WORD.done.en}${t.date ? ` ${t.date}` : ""})`),
      ...pending.map((t) => {
        const k = t.status === "Ongoing" ? KIND_WORD.ongoing : KIND_WORD.planned;
        return `${t.procedure || stateWord(t.state)} — ${ar ? k.ar : k.en}`;
      }),
    ];
    return { list, gone, word, wordState, lines, any: (list?.length ?? 0) > 0 };
  };

  const tooth = (fdi: number) => {
    const on = picked.includes(fdi);
    const x = info(fdi);
    const name = [
      `${ar ? "سن" : "Tooth"} ${label(fdi)}${numbering === "palmer" ? ` · FDI ${fdi}` : ""}`,
      ...x.lines,
      ...(on ? [ar ? "متختار" : "picked"] : []),
    ].join(" · ");
    const upper = fdi < 30;
    return (
      <button
        key={fdi}
        type="button"
        data-tooth={fdi}
        aria-label={name}
        aria-pressed={on}
        title={name}
        onClick={() => onTap(fdi)}
        // The whole column is the target, drawing AND number (about 20 x 45px on a phone); the
        // padding keeps the drawing the size it had when the columns had gaps between them.
        className={`${css.tooth} flex w-full min-w-0 cursor-pointer ${upper ? "flex-col" : "flex-col-reverse"} rounded-md border-0 bg-transparent px-[0.5px] py-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink sm:px-px`}
      >
        <svg viewBox="0 -14 80 124" width="100%" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <g transform={upper ? "translate(0 96) scale(1 -1)" : undefined}>
            {toothLayers(x.list, on, fdi).map((l, i) => (
              <path
                key={i}
                d={l.d}
                strokeWidth={l.w ?? 0}
                strokeDasharray={l.dash}
                style={{ fill: l.fill ?? "none", stroke: l.stroke ?? "none" }}
              >
                {l.motion && !reduce && (
                  <animate attributeName={MOTION[l.motion.name][0]} values={MOTION[l.motion.name][1]} dur={l.motion.dur} repeatCount="indefinite" />
                )}
              </path>
            ))}
          </g>
        </svg>
        {number(fdi, upper)}
      </button>
    );
  };

  /** The number on the bite line, inside its tooth's button: under an upper tooth, over a lower one. */
  const number = (fdi: number, upper: boolean) => {
    const on = picked.includes(fdi);
    const x = info(fdi);
    const cls = on
      ? "font-black text-accent-ink"
      : x.gone
        ? "text-danger line-through decoration-2"
        : x.any
          ? "text-ink"
          : "text-ink-faint";
    return (
      <span
        aria-hidden
        className={`block w-full overflow-hidden ${upper ? "pb-0.5 pt-1" : "pb-1 pt-0.5"} text-center font-figure font-bold tabular-nums leading-4 whitespace-nowrap ${numbering === "palmer" && !roomy ? "text-[9px]" : "text-[10.5px] sm:text-[11px]"} ${cls}`}
      >
        {label(fdi)}
      </span>
    );
  };

  const wordChip = (fdi: number) => {
    const x = info(fdi);
    return (
      <span key={fdi} aria-hidden className="flex min-w-0 justify-center">
        <span
          className={`block max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-[5px] border px-1 text-[9px] font-black leading-[12px] ${
            x.word
              ? x.wordState === "implant"
                ? "border-line bg-surface-muted text-tone-clinic"
                : "border-line bg-ok-tint text-ok"
              : "invisible border-transparent"
          }`}
        >
          {x.word || "·"}
        </span>
      </span>
    );
  };

  /** Two halves of eight, a gap on the midline: the prototype's grid. */
  const row = (right: number[], left: number[], cell: (fdi: number) => ReactNode, extra = "", touching = false) => {
    // Teeth rows have no gap between columns, so the buttons meet and every pixel is a target.
    const cols = `grid grid-cols-8 ${touching ? "" : "gap-px sm:gap-0.5"}`;
    return (
      <div className={`grid grid-cols-2 gap-x-1.5 sm:gap-x-3.5 ${extra}`}>
        <div className={cols}>{right.map(cell)}</div>
        <div className={cols}>{left.map(cell)}</div>
      </div>
    );
  };

  const hasWords = (teeth: number[]) => roomy && teeth.some((t) => info(t).word);

  return (
    // Always left-to-right: the patient's right stays on the viewer's left in Arabic too.
    <div ref={boxRef} dir="ltr" className={`${css.chart} mx-auto flex w-full max-w-[880px] flex-col gap-0.5 sm:px-2`}>
      {/* On a narrow chart the side pills shrink to "R" / "L" (the words wrapped into two lines).
          Until the chart is measured it is treated as narrow, so a phone never shows the wrap. */}
      <div className="flex items-center justify-between gap-2 pb-1 text-[11px] font-bold text-ink">
        <span
          className="whitespace-nowrap rounded-full border border-line-strong bg-surface px-2 py-0.5 sm:px-2.5"
          title={ar ? "يمين المريض" : "Patient's right"}
        >
          {!compact && <>{ar ? "يمين المريض" : "Patient's right"} </>}
          <span className="font-figure text-ink-muted">R</span>
        </span>
        <span className="whitespace-nowrap text-ink-muted">{ar ? "الفك العلوي" : "Upper jaw"}</span>
        <span
          className="whitespace-nowrap rounded-full border border-line-strong bg-surface px-2 py-0.5 sm:px-2.5"
          title={ar ? "شمال المريض" : "Patient's left"}
        >
          <span className="font-figure text-ink-muted">L</span>
          {!compact && <> {ar ? "شمال المريض" : "Patient's left"}</>}
        </span>
      </div>
      {hasWords([...Q1, ...Q2]) && row(Q1, Q2, wordChip, "pb-0.5")}
      {row(Q1, Q2, tooth, "border-b border-dashed border-line", true)}
      {row(Q4, Q3, tooth, "", true)}
      {hasWords([...Q4, ...Q3]) && row(Q4, Q3, wordChip, "pt-0.5")}
      <span className="pt-0.5 text-center text-[11px] font-bold text-ink-muted">{ar ? "الفك السفلي" : "Lower jaw"}</span>
    </div>
  );
}
