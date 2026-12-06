/**
 * Small text helpers shared by the prescription screen, its PDF and its reprint.
 */

/** "Dr. Name" once, whether the stored staff name already carries "Dr." / "د." or not. */
export function doctorWithTitle(name: unknown): string {
  let rest = String(name ?? "").trim();
  for (let i = 0; i < 3; i++) rest = rest.replace(/^(?:dr(?:\.|\s+)|د(?:\.|\s+))\s*/i, "").trim(); // "Drake" keeps its "Dr"
  return rest ? `Dr. ${rest}` : "";
}

/**
 * A phone number (or any run of digits with spaces or dashes) inside an Arabic line is laid out
 * right to left group by group, so "0100 123 4567" prints as "4567 123 0100". Each run is split
 * out so it can be drawn left to right on its own.
 */
const NUMBER_RUN = /(\+?\d[\d \-/().]{3,}\d)/g;

export function splitNumberRuns(text: string): { text: string; number: boolean }[] {
  const out: { text: string; number: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(NUMBER_RUN)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at), number: false });
    out.push({ text: m[0], number: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), number: false });
  return out;
}

/** The same split for an HTML string: `esc` escapes each piece; number runs go into an LTR isolate. */
export function htmlWithNumberRuns(text: string, esc: (s: string) => string): string {
  return splitNumberRuns(text)
    .map((p) => (p.number ? `<bdi dir="ltr">${esc(p.text)}</bdi>` : esc(p.text)))
    .join("");
}
