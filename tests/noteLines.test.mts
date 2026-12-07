// Signed visit-note lines: the shape, the legacy rule, "only the writer changes a line", and the old
// `notes` text rebuilt from the lines so every screen that reads it keeps working.
// Run: npm run test:note-lines
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  LEGACY_LINE_ID,
  NOTE_LINE_MAX,
  applyLineChange,
  canChangeLine,
  cleanLineText,
  linesOf,
  makeLineId,
  newBookingNoteFields,
  noteFields,
  notesFromLines,
  personLine,
  storedLines,
  systemLine,
  withSystemLine,
  type NoteLine,
} from "../src/lib/noteLines";
import { flushNoteDraft, settleDraftBeforeLeaving } from "../src/lib/noteLineDraft";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const mona = (over: Partial<NoteLine> = {}): NoteLine =>
  ({ ...personLine({ id: "l-mona", text: "bring the x-ray", uid: "mona", name: "Mona", role: "Receptionist", at: 1000 }), ...over });
const ali = (over: Partial<NoteLine> = {}): NoteLine =>
  ({ ...personLine({ id: "l-ali", text: "check 36", uid: "ali", name: "Dr Ali", role: "Dentist", at: 2000 }), ...over });

/** Firestore refuses a write holding `undefined` anywhere. */
function hasUndefined(v: unknown): boolean {
  if (v === undefined) return true;
  if (Array.isArray(v)) return v.some(hasUndefined);
  if (v && typeof v === "object") return Object.values(v).some(hasUndefined);
  return false;
}

// --- reading ------------------------------------------------------------------------------------

check("an old booking with only `notes` reads as one legacy line", () => {
  const lines = linesOf({ notes: "paid by GASCO\nneeds x-ray" });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].id, LEGACY_LINE_ID);
  assert.equal(lines[0].kind, "legacy");
  assert.equal(lines[0].text, "paid by GASCO\nneeds x-ray");
  assert.equal(lines[0].uid, null);
  assert.equal(lines[0].name, "");
});

check("no notes and no lines → no lines", () => {
  assert.deepEqual(linesOf({}), []);
  assert.deepEqual(linesOf({ notes: "   " }), []);
  assert.deepEqual(linesOf(null), []);
});

check("stored lines win over the old text", () => {
  const lines = linesOf({ notes: "Mona: bring the x-ray", noteLines: [mona()] });
  assert.deepEqual(lines, [mona()]);
});

check("a damaged stored row is dropped, the rest kept", () => {
  const lines = storedLines({ noteLines: [mona(), { id: "x" }, null, "text", ali({ at: "soon" as unknown as number })] });
  assert.deepEqual(lines.map((l) => l.id), ["l-mona"]);
});

// --- the notes text -----------------------------------------------------------------------------

check("notes = each line on its own row; people signed, legacy and system bare", () => {
  const legacy = linesOf({ notes: "old words" })[0];
  const sys = systemLine("Online Booking Request", 500, "s1");
  assert.equal(notesFromLines([legacy, mona(), sys, ali()]), "old words\nMona: bring the x-ray\nOnline Booking Request\nDr Ali: check 36");
  assert.equal(notesFromLines([]), "");
});

check("a system line alone keeps the exact old text (screens matching on it still match)", () => {
  assert.equal(noteFields([systemLine("Online Booking Request", 1, "s")]).notes, "Online Booking Request");
});

// --- text ---------------------------------------------------------------------------------------

check("text is trimmed and must be 1–1000 characters", () => {
  assert.equal(cleanLineText("  hi  "), "hi");
  assert.equal(cleanLineText("   "), null);
  assert.equal(cleanLineText(""), null);
  assert.equal(cleanLineText(42), null);
  assert.equal(cleanLineText("x".repeat(NOTE_LINE_MAX)), "x".repeat(NOTE_LINE_MAX));
  assert.equal(cleanLineText("x".repeat(NOTE_LINE_MAX + 1)), null);
});

// --- changes ------------------------------------------------------------------------------------

check("the first add stores the legacy line for real, word for word, then the new line", () => {
  const r = applyLineChange({ notes: "  old words  " }, { action: "add", line: mona() });
  assert.ok(r.ok);
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines[0].kind, "legacy");
  assert.equal(r.lines[0].text, "  old words  ".trim());
  assert.equal(r.lines[1].id, "l-mona");
  assert.equal(noteFields(r.lines).notes, "old words\nMona: bring the x-ray");
});

check("add on a booking with no note at all → just the line", () => {
  const r = applyLineChange({}, { action: "add", line: ali() });
  assert.ok(r.ok);
  assert.deepEqual(r.lines, [ali()]);
});

check("edit your own line: new text, editedAt, same signature", () => {
  const r = applyLineChange({ noteLines: [mona(), ali()] }, { action: "edit", lineId: "l-ali", uid: "ali", text: "check 36 and 37", at: 9000 });
  assert.ok(r.ok);
  assert.equal(r.lines[1].text, "check 36 and 37");
  assert.equal(r.lines[1].editedAt, 9000);
  assert.equal(r.lines[1].at, 2000);
  assert.equal(r.lines[1].name, "Dr Ali");
  assert.deepEqual(r.lines[0], mona());
});

check("nobody edits or deletes another person's line", () => {
  const appt = { noteLines: [mona(), ali()] };
  assert.deepEqual(applyLineChange(appt, { action: "edit", lineId: "l-mona", uid: "ali", text: "x", at: 1 }), { ok: false, reason: "notYours" });
  assert.deepEqual(applyLineChange(appt, { action: "delete", lineId: "l-mona", uid: "owner" }), { ok: false, reason: "notYours" });
});

check("legacy and system lines are locked for everyone", () => {
  assert.deepEqual(applyLineChange({ notes: "old" }, { action: "edit", lineId: LEGACY_LINE_ID, uid: "mona", text: "x", at: 1 }), { ok: false, reason: "locked" });
  const sys = systemLine("Rescheduled from 2026-12-01 10:00 AM (via assistant).", 1, "s1");
  assert.deepEqual(applyLineChange({ noteLines: [sys] }, { action: "delete", lineId: "s1", uid: "mona" }), { ok: false, reason: "locked" });
  assert.equal(canChangeLine(sys, "mona"), false);
  assert.equal(canChangeLine(linesOf({ notes: "old" })[0], "mona"), false);
  // A line with no uid belongs to nobody, even to a caller with no uid.
  assert.equal(canChangeLine({ ...mona(), uid: null }, ""), false);
});

check("delete your own line; the notes text follows", () => {
  const r = applyLineChange({ noteLines: [mona(), ali()] }, { action: "delete", lineId: "l-mona", uid: "mona" });
  assert.ok(r.ok);
  assert.deepEqual(r.lines, [ali()]);
  assert.equal(noteFields(r.lines).notes, "Dr Ali: check 36");
});

check("an unknown line id is notFound", () => {
  assert.deepEqual(applyLineChange({ noteLines: [mona()] }, { action: "edit", lineId: "nope", uid: "mona", text: "x", at: 1 }), { ok: false, reason: "notFound" });
});

check("bad text on edit is refused before anything changes", () => {
  assert.deepEqual(applyLineChange({ noteLines: [mona()] }, { action: "edit", lineId: "l-mona", uid: "mona", text: "   ", at: 1 }), { ok: false, reason: "badText" });
});

// --- fields to write ----------------------------------------------------------------------------

check("noteFields never carries undefined (Firestore would refuse the whole write)", () => {
  const legacy = linesOf({ notes: "old" })[0];
  const f = noteFields([legacy, mona(), systemLine("x", 1, "s")]);
  assert.equal(hasUndefined(f), false);
  assert.ok(!("editedAt" in f.noteLines[1]));
  assert.ok(!("kind" in f.noteLines[1]));
});

check("a new booking with text: one line signed by its creator; without: notes empty, no lines", () => {
  const f = newBookingNoteFields("  bring the x-ray ", { uid: "mona", name: "Mona", role: "Receptionist" }, 1000, "n1");
  assert.deepEqual(f, { notes: "Mona: bring the x-ray", noteLines: [mona({ id: "n1" })] });
  assert.deepEqual(newBookingNoteFields("  ", { uid: "mona", name: "Mona", role: "Receptionist" }, 1000, "n1"), { notes: "" });
  assert.equal(hasUndefined(f), false);
});

check("a system line appended to an old booking keeps the old text above it", () => {
  const f = withSystemLine({ notes: "old words" }, "Rescheduled to 2026-12-09 10:00 AM (via assistant).", 5, "s9");
  assert.equal(f.noteLines.length, 2);
  assert.equal(f.noteLines[1].kind, "system");
  assert.equal(f.noteLines[1].name, "System");
  assert.equal(f.noteLines[1].uid, null);
  assert.equal(f.notes, "old words\nRescheduled to 2026-12-09 10:00 AM (via assistant).");
});

// --- text written to `notes` from outside the lines ---------------------------------------------
//
// An old browser tab's autosave, or a generic write_document, can still set `notes` whole on a
// booking that already has lines. That text must show (as an unsigned line) and survive the next
// line write exactly once — never vanish.

check("a foreign notes edit on a booking with lines shows as a locked legacy line", () => {
  const lines = linesOf({ noteLines: [mona()], notes: "Mona: bring the x-ray\nold tab typed this" });
  assert.equal(lines.length, 2);
  assert.equal(lines[1].kind, "legacy");
  assert.equal(lines[1].text, "old tab typed this");
  assert.equal(canChangeLine(lines[1], "mona"), false);
});

check("notes that match the lines (or are empty) add nothing", () => {
  assert.equal(linesOf({ noteLines: [mona(), ali()], notes: "Mona: bring the x-ray\nDr Ali: check 36" }).length, 2);
  assert.equal(linesOf({ noteLines: [mona()], notes: "  Mona: bring the x-ray  " }).length, 1);
  assert.equal(linesOf({ noteLines: [mona()], notes: "" }).length, 1);
  // A writer that dropped a row adds nothing new either.
  assert.equal(linesOf({ noteLines: [mona(), ali()], notes: "Dr Ali: check 36" }).length, 2);
});

check("notes replaced whole: all of the foreign text is kept", () => {
  const lines = linesOf({ noteLines: [mona()], notes: "completely new text\nsecond row" });
  assert.equal(lines.at(-1)!.text, "completely new text\nsecond row");
});

check("lines + a foreign notes edit → add a line → the foreign text survives exactly once", () => {
  const appt = { noteLines: [mona()], notes: "Mona: bring the x-ray\nold tab typed this" };
  const r = applyLineChange(appt, { action: "add", line: ali() });
  assert.ok(r.ok);
  const f = noteFields(r.lines);
  assert.equal(f.notes, "Mona: bring the x-ray\nold tab typed this\nDr Ali: check 36");
  assert.equal(f.notes.split("old tab typed this").length - 1, 1);
  // Stored for real: reading the result back finds nothing foreign any more.
  assert.equal(linesOf(f).length, 3);
  const again = applyLineChange(f, { action: "delete", lineId: "l-ali", uid: "ali" });
  assert.ok(again.ok);
  assert.equal(noteFields(again.lines).notes, "Mona: bring the x-ray\nold tab typed this");
});

check("a new booking typed by someone with no uid is not signed", () => {
  assert.deepEqual(newBookingNoteFields("bring x-ray", { uid: "", name: "System", role: "" }, 1, "n1"), { notes: "bring x-ray" });
});

check("line ids are unique enough for one booking", () => {
  const ids = new Set(Array.from({ length: 200 }, () => makeLineId()));
  assert.equal(ids.size, 200);
});

// --- every other writer of `notes` ---------------------------------------------------------------
//
// A save that sends `notes` writes back the text the screen opened with, wiping any line added since
// (from the phone, or another desk). So no website UPDATE path may send it, and the text the system
// writes on its own goes in as a system line.

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
const between = (text: string, from: string, to: string) => {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `markers not found: ${from} … ${to}`);
  return text.slice(a, b);
};

check("bookingService: an edit never writes notes; a new booking signs its first line", () => {
  const src = read("src/lib/bookingService.ts");
  const edit = between(src, "if (data.existingAppointmentId) {", "// New appointment flow");
  assert.ok(!/\bnotes\s*:/.test(edit), "the edit payload still sends notes");
  const create = src.slice(src.indexOf("// New appointment flow"));
  assert.ok(/newBookingNoteFields\(/.test(create), "a new booking must sign its note line");
  assert.ok(!/\bnotes:\s*data\.notes/.test(create), "a new booking writes notes through newBookingNoteFields only");
  assert.ok(/signerName\(/.test(create), "the first line is signed with the clinic's staff-row name, as the route signs");
});

check("booking pop-up and side panel autosave never compare or send notes", () => {
  const modal = read("src/components/BookingModal.tsx");
  assert.ok(!/AUTOSAVE_FIELDS = \[[^\]]*"notes"/.test(modal));
  assert.ok(!/\bnotes\s*:/.test(between(modal, "const autosaveFields = useMemo(", "const autosaveRef")), "autosave fields still hold notes");
  const panel = read("src/components/appointments/AppointmentSidePanel.tsx");
  assert.ok(!/EDITED_FIELDS = \[[^\]]*"notes"/.test(panel));
  assert.ok(!/notes:\s*inlineEdit\.notes/.test(panel), "the side panel still saves notes");
});

check("an existing booking's note is the signed-lines editor, not a text box", () => {
  const modal = read("src/components/BookingModal.tsx");
  assert.ok((modal.match(/<VisitNoteLines/g) || []).length >= 1, "the booking pop-up must show the lines for an existing booking");
  assert.ok(/notesEditor=/.test(modal), "the narrow layout's SlotPicker gets the lines editor too");
  const panel = read("src/components/appointments/AppointmentSidePanel.tsx");
  assert.ok(panel.includes("<VisitNoteLines"), "the side panel must show the lines");
  assert.ok(!/inlineEdit\.notes/.test(panel), "the side panel's old note box is gone");
});

check("dashboard inline save and both Delayed saves never send notes", () => {
  const dash = read("src/components/dashboard/DesktopDashboard.tsx");
  assert.ok(!/notes:\s*inlineEdit\.notes/.test(dash));
  assert.ok(!/notes:\s*delayedAppointmentData\.notes/.test(dash));
  assert.ok(!/const fields = \[[^\]]*'notes'/.test(dash), "the unsaved-changes check still compares notes");
});

check("the system's own sentences are system lines", () => {
  const pub = read("src/lib/publicBooking.ts");
  assert.ok(/systemNoteFields\("WhatsApp assistant booking"/.test(pub));
  const book = read("src/app/api/public/book/route.ts");
  assert.ok(/systemNoteFields\("Online Booking Request"/.test(book));
  const ai = read("src/lib/aiPendingActions.ts");
  assert.ok(!/notes:\s*(oldNotes|carryFromOldNotes|String\(payload\.notes)/.test(ai), "the assistant still writes notes as plain text");
  assert.ok(/withSystemLine\(/.test(ai), "a reschedule must append system lines");
});

// --- a typed line is never lost silently -------------------------------------------------------
//
// Reception types a line, then presses the pop-up's Save or closes it. Save sends the line too;
// closing asks first. These are the two steps the pop-up and the side panel call.
{
  const sent: string[] = [];
  const ok = async (t: string) => { sent.push(t); };
  const boom = async () => { throw new Error("offline"); };

  assert.equal(await flushNoteDraft("   ", ok), "none");
  assert.equal(await flushNoteDraft("  call before 5 ", ok), "saved");
  assert.deepEqual(sent, ["call before 5"]);
  assert.equal(await flushNoteDraft("x".repeat(NOTE_LINE_MAX + 1), ok), "failed");
  assert.equal(await flushNoteDraft("hi", boom), "failed");
  passed += 1;
  console.log("  ok  Save flushes a typed line; nothing typed sends nothing; a failure is reported");

  let asked = 0;
  const yes = async () => { asked += 1; return true; };
  const no = async () => { asked += 1; return false; };
  assert.equal(await settleDraftBeforeLeaving(false, yes, async () => "saved"), true);
  assert.equal(asked, 0, "nothing typed: no question");
  assert.equal(await settleDraftBeforeLeaving(true, yes, async () => "saved"), true);
  assert.equal(await settleDraftBeforeLeaving(true, yes, async () => "failed"), false, "a save that failed keeps the pop-up open");
  assert.equal(await settleDraftBeforeLeaving(true, no, async () => { throw new Error("must not save"); }), true, "Don't save leaves without saving");
  passed += 1;
  console.log("  ok  closing with a typed line asks Save this note line?, and stays open when the save fails");
}

check("the pop-up and the side panel flush or ask before they lose a typed line", () => {
  const modal = read("src/components/BookingModal.tsx");
  assert.ok(/noteLinesRef\.current\?\.flush\(\)/.test(modal), "Save must send the typed line");
  assert.ok(/settleDraftBeforeLeaving\(/.test(modal), "closing must ask about a typed line");
  const panel = read("src/components/appointments/AppointmentSidePanel.tsx");
  assert.ok(/settleDraftBeforeLeaving\(/.test(panel), "closing the panel must ask about a typed line");
});

console.log(`\n${passed} note-line checks passed`);
