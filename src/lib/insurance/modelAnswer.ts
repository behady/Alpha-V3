/**
 * The model's answer as the readers expect it, wherever the model put its parts. Pure: no SDK.
 *
 * The answer form asks for `{ header: {..., confidence}, lines: [...] }`. Since Claude started reading
 * (2026-12-03) it sometimes answers `{ header: { ..., lines: [...] } }`: the rows inside the header and
 * no confidence map, plus keys nobody asked for. On 9 of 21 AXA papers the rows were dropped and the
 * paper could not be saved. Only the shapes seen are accepted; a whole answer wrapped one level deeper
 * (`{ approval: {...} }`) is not guessed at.
 */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const hasRows = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0;
const hasKeys = (v: unknown): v is Record<string, unknown> => isRecord(v) && Object.keys(v).length > 0;

/** Where the answer's rows sat: at the root (as asked), inside the header, or nowhere. */
export function linesPlace(raw: unknown): "root" | "header" | "missing" {
  const root = isRecord(raw) ? raw : {};
  if (hasRows(root.lines)) return "root";
  if (isRecord(root.header) && hasRows(root.header.lines)) return "header";
  return "missing";
}

/**
 * `{ header, lines }` with the rows and the confidence map taken from where the model left them. The
 * place the form asks for wins when both are filled: rows at the root, confidence inside the header.
 * Other keys stay as they are; the readers only read the keys they know.
 */
export function liftModelAnswer(raw: unknown): Record<string, unknown> {
  const root = isRecord(raw) ? raw : {};
  const header = isRecord(root.header) ? root.header : {};
  const lines = hasRows(root.lines) ? root.lines : hasRows(header.lines) ? header.lines : Array.isArray(root.lines) ? root.lines : [];
  const confidence = hasKeys(header.confidence) ? header.confidence : hasKeys(root.confidence) ? root.confidence : header.confidence;
  return { ...root, header: { ...header, confidence }, lines };
}

/**
 * Read the paper once more? Only when the reading has no service lines (every paper has at least one)
 * and there is still time for a whole second reading inside the route's budget.
 */
export function shouldRereadForLines(lineCount: number, timeLeftMs: number, neededMs: number): boolean {
  return lineCount === 0 && timeLeftMs >= neededMs;
}

/** Longest raw answer kept on the document row, in characters. */
export const RAW_ANSWER_CAP = 20_000;

/**
 * What the read route keeps of the model's own answer on `insurance_docs/{docId}`, so the next odd
 * reading can be looked at. The answer is stored as its JSON text (any shape stores; Firestore refuses
 * nested lists and `undefined`), cut at RAW_ANSWER_CAP with `truncated: true`. No field is ever undefined.
 */
export function readRecordFor(model: string, attempts: number, raw: unknown): { model: string; attempts: number; raw: string; truncated?: true } {
  let text: string;
  try {
    text = JSON.stringify(raw) ?? "null";
  } catch {
    text = "null";
  }
  const base = { model: String(model || "unknown"), attempts: Number.isFinite(attempts) ? attempts : 0 };
  return text.length > RAW_ANSWER_CAP ? { ...base, raw: text.slice(0, RAW_ANSWER_CAP), truncated: true } : { ...base, raw: text };
}
