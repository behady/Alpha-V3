/**
 * Is a photographed approval clear enough to trust?
 *
 * Google's text scanner (Cloud Vision) copies every word off the photo and says how sure it is of
 * each one. This file looks up the numbers that identify an approval (the approval number, the
 * card, AXA's claim number) among those words and reports any the scanner could not read for sure.
 * A photo with one is refused and the desk is asked to retake it or upload the portal's PDF.
 *
 * Why these numbers: a misread amount is caught by the totals (the lines must add up to the printed
 * total), but a misread card or approval number adds up to nothing and slipped through. DENT INN's
 * saved papers (Dec 2026 sweep) had five such misreads, four on blurry phone photos; the scanner's
 * certainty on the card or approval number was 0.61–0.73 on those, and 0.80 or more on all but two
 * of the other 109 photos. Hence `UNCLEAR_BELOW`.
 *
 * Pure: no SDK, no network. The read route fetches the words (lib/server/visionText.ts).
 */

/** One word as the scanner read it, with its certainty from 0 to 1. */
export type PaperWord = { text: string; confidence: number };

/** A key number the scanner read with less certainty than this makes the photo unclear. */
export const UNCLEAR_BELOW = 0.8;

/** How close the scanner's word must be to the number read by the model to count as the same number. */
const SAME_NUMBER = 0.75;

/** A number this short could be anywhere on the paper; it says nothing about the photo. */
const MIN_LENGTH = 4;

/** At most this many words joined: "A1FF-D554-1C28-20DC" can come back as four. */
const MAX_SPAN = 4;

export type KeyNumber = { field: "approvalNumber" | "certificateNumber" | "claimNumber"; value: string };
export type UnclearNumber = KeyNumber & { confidence: number };

const compact = (s: string): string =>
  s
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/**
 * Where the scanner printed `value`, and how sure it was: the run of up to four neighbouring words
 * most like the value. Null when the value is too short to look for, or nothing on the paper
 * resembles it (that is a different question — whether the number is on the paper at all).
 */
export function findOnPaper(words: readonly PaperWord[], value: string): { confidence: number; similarity: number } | null {
  const want = compact(value);
  if (want.length < MIN_LENGTH) return null;
  // The scanner returns a dash or a colon as a word of its own: "3418", "-", "B823", … Only words
  // with a letter or digit in them count, so a hyphenated card is four pieces, not seven.
  const pieces = words.map((w) => ({ text: compact(w.text), confidence: w.confidence })).filter((w) => w.text !== "");
  let best: { confidence: number; similarity: number } | null = null;
  for (let i = 0; i < pieces.length; i++) {
    let joined = "";
    let confidence = 1;
    for (let span = 1; span <= MAX_SPAN && i + span <= pieces.length; span++) {
      const w = pieces[i + span - 1];
      joined += w.text;
      confidence = Math.min(confidence, w.confidence);
      if (joined.length > want.length + 2) break;
      if (Math.abs(joined.length - want.length) > 2) continue;
      const similarity = 1 - editDistance(joined, want) / want.length;
      if (similarity < SAME_NUMBER) continue;
      if (!best || similarity > best.similarity || (similarity === best.similarity && confidence > best.confidence)) {
        best = { confidence, similarity };
      }
    }
  }
  return best;
}

/**
 * The key numbers the scanner could not read for sure, or could not find at all (confidence 0).
 * Empty: the photo is clear enough.
 *
 * Not found counts too: on every one of DENT INN's 114 saved photos the approval number and the
 * card were found, so a photo where one is missing is either too blurry to read or carries a number
 * the model got badly wrong — both need a person to look.
 */
export function unclearKeyNumbers(words: readonly PaperWord[], keys: readonly KeyNumber[]): UnclearNumber[] {
  const out: UnclearNumber[] = [];
  for (const key of keys) {
    if (compact(key.value).length < MIN_LENGTH) continue;
    const hit = findOnPaper(words, key.value);
    if (!hit) out.push({ ...key, confidence: 0 });
    else if (hit.confidence < UNCLEAR_BELOW) out.push({ ...key, confidence: hit.confidence });
  }
  return out;
}
