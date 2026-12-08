/**
 * How a tooth is SHOWN: International (FDI, "16") or Palmer ("UR6").
 *
 * Teeth are stored as FDI everywhere — clinical_notes.tooth (a comma string, or "Gen" for no
 * tooth), lab_cases.teeth, the chart's teethData keys, insurer sheets, the AI x-ray reading. A
 * clinic may choose to SEE them in Palmer (settings/clinic_info.toothNumbering, missing = FDI).
 * This file is display only: nothing it returns is ever written back.
 *
 * Pure — no React, no Firestore — so the lab, the chart and the tests share one rule. The Palmer
 * table below came from src/lib/labCases.ts, which re-exports it; lab screens and printed orders
 * use the bracket form (`label`), everything else uses the typeable shorthand (`UR6`). The same
 * shorthand is shown in Arabic too (inside an LTR-isolated span), as decided in the prototype.
 */

export type ToothNumbering = "fdi" | "palmer";

/** The stored choice. Only the exact value "palmer" switches it; anything else is International. */
export function readToothNumbering(value: unknown): ToothNumbering {
  return value === "palmer" ? "palmer" : "fdi";
}

// ---------------------------------------------------------------------------
// Palmer notation (moved from labCases.ts)
// ---------------------------------------------------------------------------

/**
 * Teeth are STORED as FDI and READ as Palmer.
 *
 * FDI stays the storage because the rest of the app speaks it: the odontogram, the clinical note
 * a case is seeded from, the Android chart. Changing that would break the link between a lab case
 * and the treatment that raised it.
 *
 * But Palmer is what Egyptian dental schools teach and what this clinic works in, and a lab order
 * is read by a technician, not by a database. "15" and "5┘" are the same tooth; only one of them
 * is the one anybody here says out loud. So every lab screen and every printed page renders Palmer.
 *
 * The bracket is a quadrant, drawn as the corner of the chart's cross as seen facing the patient —
 * so the patient's upper right sits on the LEFT of the page and takes `┘`, the corner made by the
 * midline on its right and the occlusal line below it.
 */
export type PalmerQuadrant = "UR" | "UL" | "LL" | "LR";

const PALMER_BY_FDI_QUADRANT: Record<number, { quadrant: PalmerQuadrant; symbol: string; symbolFirst: boolean; primary: boolean }> = {
  1: { quadrant: "UR", symbol: "┘", symbolFirst: false, primary: false },
  2: { quadrant: "UL", symbol: "└", symbolFirst: true, primary: false },
  3: { quadrant: "LL", symbol: "┌", symbolFirst: true, primary: false },
  4: { quadrant: "LR", symbol: "┐", symbolFirst: false, primary: false },
  5: { quadrant: "UR", symbol: "┘", symbolFirst: false, primary: true },
  6: { quadrant: "UL", symbol: "└", symbolFirst: true, primary: true },
  7: { quadrant: "LL", symbol: "┌", symbolFirst: true, primary: true },
  8: { quadrant: "LR", symbol: "┐", symbolFirst: false, primary: true },
};

/** Baby teeth are lettered A (central) to E (second molar), counting out from the midline. */
export const PALMER_PRIMARY_LETTERS = ["A", "B", "C", "D", "E"];

export type PalmerTooth = {
  fdi: number;
  quadrant: PalmerQuadrant;
  /** `6` for a permanent tooth, `A`-`E` for a primary one. */
  position: string;
  symbol: string;
  /** `6┘` — the plain-text form, for a search box or a log line. */
  label: string;
  /** `UR6` — typeable, unambiguous, and what goes in an input somebody edits by hand. */
  shorthand: string;
  /**
   * Which sides of the number the bracket is drawn on.
   *
   * Palmer's bracket is not a character sitting beside the digit — it is the corner of the chart's
   * cross, and the number belongs INSIDE it. Rendered as a box-drawing glyph it reads as two
   * separate marks; rendered as borders on the number itself it reads as the notation. Both the
   * screen and the printed order use these.
   */
  sides: { top: boolean; bottom: boolean; left: boolean; right: boolean };
};

export function toPalmer(fdi: number): PalmerTooth | null {
  const n = Number(fdi);
  if (!Number.isFinite(n)) return null;
  const q = Math.floor(n / 10);
  const idx = n % 10;
  const meta = PALMER_BY_FDI_QUADRANT[q];
  if (!meta || idx < 1) return null;
  if (meta.primary && idx > 5) return null;
  if (!meta.primary && idx > 8) return null;

  const position = meta.primary ? PALMER_PRIMARY_LETTERS[idx - 1] : String(idx);

  // Drawn facing the patient: an upper-right tooth sits in the top-left of the cross, so its two
  // lines are the midline on its RIGHT and the occlusal line BELOW it.
  const upper = meta.quadrant === "UR" || meta.quadrant === "UL";
  const patientRight = meta.quadrant === "UR" || meta.quadrant === "LR";

  return {
    fdi: n,
    quadrant: meta.quadrant,
    position,
    symbol: meta.symbol,
    label: meta.symbolFirst ? `${meta.symbol}${position}` : `${position}${meta.symbol}`,
    shorthand: `${meta.quadrant}${position}`,
    sides: {
      top: !upper,
      bottom: upper,
      right: patientRight,
      left: !patientRight,
    },
  };
}

// ---------------------------------------------------------------------------
// Labels for the screens
// ---------------------------------------------------------------------------

/**
 * One tooth as the clinic reads it: 16 → "UR6" in Palmer, "16" in FDI. Anything that is not a real
 * tooth number — "Gen", a whole-mouth word, 19, 56, an already-Palmer "UR6" — comes back unchanged.
 */
export function toothLabel(tooth: number | string, system: ToothNumbering): string {
  const text = typeof tooth === "number" ? String(tooth) : String(tooth ?? "");
  const trimmed = text.trim();
  if (!/^\d{2}$/.test(trimmed)) return text;
  if (system !== "palmer") return trimmed;
  return toPalmer(Number(trimmed))?.shorthand ?? text;
}

/**
 * A list of teeth as the clinic reads it, joined ", ".
 *
 * Takes an array (lab cases, a picked selection) or a clinical note's stored string ("16,17",
 * "16, 17", "Gen"). In FDI a string comes back exactly as stored, so a clinic that never touches
 * the setting sees what it saw before.
 *
 * In Palmer a string is relabelled ONLY when it is a plain list: split on commas and spaces, every
 * token a real FDI tooth (adult or baby) or "Gen", and at least one tooth. Anything else is shown
 * exactly as stored. A stored tooth can be free text (the procedures route, old and imported notes),
 * and a number in free text is not necessarily a tooth: "13-23", "16 years", "12/2026", "25.5 mm",
 * "16,19" all stay as written.
 *
 * No regex lookbehind or named groups here: this module is in nearly every dashboard chunk, and
 * Safari/iOS before 16.4 cannot parse them — the page would not load at all.
 */
export function teethLabel(teeth: ReadonlyArray<number | string> | string, system: ToothNumbering): string {
  if (typeof teeth === "string") {
    if (system !== "palmer") return teeth;
    const tokens = teeth
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const isTooth = (t: string) => /^\d{2}$/.test(t) && toPalmer(Number(t)) !== null;
    const isGen = (t: string) => t.toLowerCase() === "gen";
    if (!tokens.some(isTooth) || !tokens.every((t) => isTooth(t) || isGen(t))) return teeth;
    return tokens.map((t) => toothLabel(t, system)).join(", ");
  }
  return teeth.map((t) => toothLabel(t, system)).join(", ");
}

/**
 * Wraps Palmer text in Unicode LTR isolates (U+2066 … U+2069) so "UR6, UR7" keeps its order inside
 * an Arabic sentence. International text comes back untouched, so a clinic on the default sees
 * exactly the characters it saw before. For JSX use <ToothText>, which does the same with <bdi>.
 */
export function isolateTeeth(text: string, system: ToothNumbering): string {
  return system === "palmer" && text ? `⁦${text}⁩` : text;
}
