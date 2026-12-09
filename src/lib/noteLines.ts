/**
 * Signed visit-note lines on a booking (`clinics/{cid}/appointments/{id}.noteLines`).
 *
 * A booking's note used to be one unsigned string (`notes`) that every website editor overwrote
 * whole, so a line added from the dentist's phone would be wiped by the next save at the desk.
 * Now each person adds their own line, and only that person can change or remove it — the owner
 * included (owner decision, spec §5.1).
 *
 * `notes` is kept and rebuilt from the lines on every line write, so everything that reads it
 * (reports, the AI, WhatsApp templates, the schedule cards) keeps working unchanged:
 * a person's line reads `Name: text`; old text and text the system wrote read as their bare words.
 *
 * Old bookings are not migrated in bulk. A booking with `notes` and no lines shows that text as one
 * line "written before signing" (`kind: "legacy"`); the first real line write stores it for real.
 *
 * `at` and `editedAt` are numbers (ms) on purpose: this codebase has been bitten by a field that
 * was sometimes a Timestamp and sometimes a number. Optional keys are left out, never `undefined` —
 * Firestore refuses a whole write that holds an `undefined` anywhere.
 */

export type NoteLineKind = "legacy" | "system";

export type NoteLine = {
  id: string;
  text: string;
  uid: string | null;
  name: string;
  role: string;
  at: number;
  editedAt?: number;
  kind?: NoteLineKind;
};

export const NOTE_LINE_MAX = 1000;
export const LEGACY_LINE_ID = "legacy";
export const SYSTEM_NAME = "System";
export const SYSTEM_ROLE = "system";

type Row = Record<string, unknown> | null | undefined;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

function toMs(v: unknown): number {
  if (isNum(v)) return v;
  if (v && typeof v === "object") {
    const o = v as { toMillis?: () => number; seconds?: unknown };
    if (typeof o.toMillis === "function") return o.toMillis();
    if (isNum(o.seconds)) return o.seconds * 1000;
  }
  if (v instanceof Date) return v.getTime();
  return 0;
}

/** Trimmed text of 1–1000 characters, or null. */
export function cleanLineText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length >= 1 && t.length <= NOTE_LINE_MAX ? t : null;
}

/** One line exactly as it should be stored: no `undefined`, optional keys only when set. */
function tidy(line: NoteLine): NoteLine {
  const out: NoteLine = { id: line.id, text: line.text, uid: line.uid ?? null, name: line.name || "", role: line.role || "", at: line.at };
  if (isNum(line.editedAt)) out.editedAt = line.editedAt;
  if (line.kind === "legacy" || line.kind === "system") out.kind = line.kind;
  return out;
}

function readLine(raw: unknown): NoteLine | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id).trim();
  const text = str(r.text);
  if (!id || !text.trim() || !isNum(r.at)) return null;
  const uid = typeof r.uid === "string" && r.uid ? r.uid : null;
  return tidy({
    id,
    text,
    uid,
    name: str(r.name),
    role: str(r.role),
    at: r.at,
    ...(isNum(r.editedAt) ? { editedAt: r.editedAt } : {}),
    ...(r.kind === "legacy" || r.kind === "system" ? { kind: r.kind } : {}),
  });
}

/** The lines actually stored on the booking (damaged rows dropped). */
export function storedLines(appt: Row): NoteLine[] {
  const raw = appt?.noteLines;
  if (!Array.isArray(raw)) return [];
  return raw.map(readLine).filter((l): l is NoteLine => l !== null);
}

/**
 * The lines to show: the stored ones, or — on a booking from before signing — its old `notes`
 * as one legacy line.
 */
export function linesOf(appt: Row): NoteLine[] {
  const stored = storedLines(appt);
  if (stored.length > 0) {
    // `notes` written from outside the lines (an old open tab's autosave, a generic write) is shown
    // as an unsigned line and, through applyLineChange, stored for real on the next write — never
    // dropped. Text that is already the lines' own adds nothing.
    const extra = foreignText(str(appt?.notes), stored);
    if (!extra) return stored;
    return [...stored, { id: `${LEGACY_LINE_ID}-${hashText(extra)}`, text: extra, uid: null, name: "", role: "", at: toMs(appt?.updatedAt), kind: "legacy" }];
  }
  const old = str(appt?.notes).trim();
  if (!old) return [];
  return [{ id: LEGACY_LINE_ID, text: old, uid: null, name: "", role: "", at: toMs(appt?.createdAt), kind: "legacy" }];
}

/** The rows of `notes` that none of the lines account for (each line row counted once). */
function foreignText(notes: string, lines: readonly NoteLine[]): string {
  if (!notes.trim()) return "";
  const rebuilt = notesFromLines(lines);
  if (notes.trim() === rebuilt.trim()) return "";
  const known = new Map<string, number>();
  for (const row of rebuilt.split("\n")) {
    const k = row.trim();
    if (k) known.set(k, (known.get(k) ?? 0) + 1);
  }
  const kept: string[] = [];
  for (const row of notes.split("\n")) {
    const k = row.trim();
    const left = known.get(k) ?? 0;
    if (k && left > 0) {
      known.set(k, left - 1);
      continue;
    }
    kept.push(row);
  }
  return kept.join("\n").trim();
}

function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** One line as it reads inside the old `notes` text. */
export function lineText(line: NoteLine): string {
  if (line.kind || !line.name.trim()) return line.text;
  return `${line.name.trim()}: ${line.text}`;
}

export function notesFromLines(lines: readonly NoteLine[]): string {
  return lines.map(lineText).join("\n");
}

/** The two fields to write after any change to the lines. */
export function noteFields(lines: readonly NoteLine[]): { noteLines: NoteLine[]; notes: string } {
  const clean = lines.map(tidy);
  return { noteLines: clean, notes: notesFromLines(clean) };
}

export function personLine(p: { id: string; text: string; uid: string; name: string; role: string; at: number }): NoteLine {
  return { id: p.id, text: p.text, uid: p.uid, name: p.name, role: p.role, at: p.at };
}

/** Text the system wrote (online booking, WhatsApp bot, AI reschedule): signed "System", locked. */
export function systemLine(text: string, at: number, id: string = makeLineId()): NoteLine {
  return { id, text: text.trim(), uid: null, name: SYSTEM_NAME, role: SYSTEM_ROLE, at, kind: "system" };
}

/** Only the writer changes a line; old text and system text belong to nobody. */
export function canChangeLine(line: NoteLine, uid: string | null | undefined): boolean {
  return !line.kind && !!line.uid && !!uid && line.uid === uid;
}

export type LineChange =
  | { action: "add"; line: NoteLine }
  | { action: "edit"; lineId: string; uid: string; text: string; at: number }
  | { action: "delete"; lineId: string; uid: string };

export type LineChangeResult =
  | { ok: true; lines: NoteLine[]; line?: NoteLine }
  | { ok: false; reason: "notFound" | "notYours" | "locked" | "badText" };

/**
 * Apply one change. Always starts from `linesOf`, so the first change to an old booking stores
 * its legacy line for real, in the same write.
 */
export function applyLineChange(appt: Row, change: LineChange): LineChangeResult {
  const lines = linesOf(appt);
  if (change.action === "add") {
    const text = cleanLineText(change.line.text);
    if (!text) return { ok: false, reason: "badText" };
    const line = tidy({ ...change.line, text });
    return { ok: true, lines: [...lines, line], line };
  }
  const i = lines.findIndex((l) => l.id === change.lineId);
  if (i < 0) return { ok: false, reason: "notFound" };
  const target = lines[i];
  if (target.kind) return { ok: false, reason: "locked" };
  if (!canChangeLine(target, change.uid)) return { ok: false, reason: "notYours" };
  if (change.action === "delete") return { ok: true, lines: lines.filter((_, j) => j !== i) };
  const text = cleanLineText(change.text);
  if (!text) return { ok: false, reason: "badText" };
  const line = tidy({ ...target, text, editedAt: change.at });
  return { ok: true, lines: lines.map((l, j) => (j === i ? line : l)), line };
}

/**
 * A NEW booking's single text box, as its first signed line.
 *
 * Written by the browser on create (the creator's own profile signs it) — accepted for now, since
 * the person creating the booking is the person who typed the note; every later line goes through
 * the server route.
 */
export function newBookingNoteFields(
  text: unknown,
  author: { uid: string; name: string; role: string },
  at: number,
  id: string = makeLineId()
): { notes: string } | { notes: string; noteLines: NoteLine[] } {
  const clean = typeof text === "string" ? text.trim().slice(0, NOTE_LINE_MAX).trim() : "";
  if (!clean) return { notes: "" };
  // Nobody to sign it for: kept as plain text, which reads as "written before signing".
  if (!author.uid.trim()) return { notes: clean };
  return noteFields([personLine({ id, text: clean, uid: author.uid, name: author.name, role: author.role, at })]);
}

/** A new booking the system made, with its fixed sentence as a system line. */
export function systemNoteFields(text: string, at: number, id?: string): { noteLines: NoteLine[]; notes: string } {
  return noteFields([systemLine(text, at, id)]);
}

/** The fields to write after appending a system line to an existing booking. */
export function withSystemLine(appt: Row, text: string, at: number, id?: string): { noteLines: NoteLine[]; notes: string } {
  return noteFields([...linesOf(appt), systemLine(text, at, id)]);
}

export function makeLineId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
