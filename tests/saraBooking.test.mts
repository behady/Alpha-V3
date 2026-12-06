// Sara booking hotfix (6 Dec 2026), from the owner's own test on the demo clinic:
//
//   1. "Any dentist" books the clinic's General option (no dentist name, no staff id), the same
//      thing the booking screen stores when General is picked, instead of insisting on a name.
//   2. "Who is free?" — suggest_appointment_slots without a dentist also says which dentists have
//      free times that day, and who is free at the asked time.
//   3. The reply language is pinned per question, so English tool results do not drag an Arabic
//      conversation into English. The line rides in the uncached system block.
//
// Pure helpers and fakes only; no Firestore, no Claude, no Google.
// Run with tsx: npm run test:sara-booking
import assert from "node:assert/strict";
import { checkBookingAsk, bookingWarnings } from "../src/lib/sara/bookingCheck";
import {
  FREE_DENTISTS_MAX,
  GENERAL_DENTIST_ARG,
  dentistsToCheck,
  freeDentistsFrom,
  isAnyDentist,
  messageDoctor,
  minutesInTimeZone,
  pickBookingDentist,
  withGeneralDentist,
  dentistDisplay,
  rescheduleDentist,
  rescheduledDentist,
  resolveStaffByName,
  slotsFromNow,
  worksInBranch,
} from "../src/lib/sara/bookingDentist";
import { replyLangFor, replyLanguageLine } from "../src/lib/sara/replyLanguage";
import { saraGenAI } from "../src/lib/sara/saraModel";
import { doctorFieldFromPicker, GENERAL_DOCTOR_VALUE } from "../src/lib/generalDentist";

let checks = 0;
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}
function eq(actual: unknown, expected: unknown, message: string) {
  assert.deepEqual(actual, expected, message);
  checks++;
}

// --- 1. Any dentist → General ---------------------------------------------------------------------
for (const said of ["General", "general", " GENERAL ", "any", "any dentist", "Any doctor", "anyone", "no preference", "whoever is free", "عام", "أي دكتور", "اي دكتور", "أى دكتور", "أي طبيب", "أي حد", "مش فارق", "مش فارقة", "أي دكتور فاضي", "اللي فاضي"]) {
  ok(isAnyDentist(said), `"${said}" means any dentist`);
}
for (const said of ["Omar", "Dr. Omar", "د. عمر", "عامر", "", "  ", "general surgeon Omar"]) {
  ok(!isAnyDentist(said), `"${said}" is not "any dentist"`);
}
ok(isAnyDentist(GENERAL_DENTIST_ARG), "the value the tool tells the model to pass is itself understood");

const STAFF = [
  { id: "omar", name: "Dr. Omar Sherif", role: "Dentist" },
  { id: "mona", name: "Dr. Mona Adel", role: "Dentist" },
  { id: "rec", name: "Hagar", role: "Receptionist" },
  { id: "own", name: "Dr. Ahmed", role: "Owner", isDentist: true },
];

// The booking screen's General is stored as doctor "" and doctorId null (lib/generalDentist).
eq(doctorFieldFromPicker(GENERAL_DOCTOR_VALUE), "", "the app stores General as an empty doctor");
eq(pickBookingDentist(STAFF, "أي دكتور"), { ok: true, general: true, id: null, name: "" }, "any dentist books General: no name, no staff id, exactly what the booking screen stores");
eq(pickBookingDentist(STAFF, "General"), { ok: true, general: true, id: null, name: "" }, "General itself books General");
eq(pickBookingDentist(STAFF, "Omar"), { ok: true, general: false, id: "omar", name: "Dr. Omar Sherif" }, "a named dentist is still that dentist");
const nobody = pickBookingDentist(STAFF, "Khaled");
ok(!nobody.ok && /General/.test(nobody.error), `an unknown name lists the dentists and offers General: ${!nobody.ok && nobody.error}`);
ok(!nobody.ok && nobody.dentists.includes("Dr. Omar Sherif") && !nobody.dentists.includes("Hagar"), "the list holds dentists, not the receptionist");
const two = pickBookingDentist([...STAFF, { id: "omar2", name: "Dr. Omar Nabil", role: "Dentist" }], "Omar");
ok(!two.ok && /More than one/.test(two.error), "two Omars: ask which one");

// The ask itself: a time is still required, and "General" is a valid dentist.
eq(checkBookingAsk({ date: "2026-12-06", time: "21:00", doctorName: "General" }, "2026-12-06"), { ok: true, time: "09:00 PM", duration: 30 }, "General passes the ask check");
const noTime = checkBookingAsk({ date: "2026-12-06", time: "", doctorName: "General" }, "2026-12-06");
ok(!noTime.ok && /what time/i.test(noTime.error), "no time: still asks for the time");
const noDentist = checkBookingAsk({ date: "2026-12-06", time: "09:00 PM", doctorName: "" }, "2026-12-06");
ok(!noDentist.ok && /General/.test(noDentist.error), `no dentist at all: asks, and says General is there for any dentist: ${!noDentist.ok && noDentist.error}`);

// A General visit occupies the chair against everything at that time, as the booking screen checks it.
const DAY = [
  { id: "a1", patientId: "p1", patientName: "Khaled", doctor: "Dr. Omar Sherif", doctorId: "omar", time: "09:00 PM", duration: 30, status: "Scheduled" },
];
const generalClash = bookingWarnings({ sameDay: DAY, patientId: "p2", doctorId: null, doctorName: "", time: "09:00 PM", duration: 30 });
ok(generalClash.length === 1 && /^The clinic already has an appointment at that time \(Khaled\)/.test(generalClash[0]), `a General booking's clash reads as the clinic's, not a nameless dentist's: ${generalClash[0]}`);
eq(bookingWarnings({ sameDay: DAY, patientId: "p2", doctorId: null, doctorName: "", time: "10:00 PM", duration: 30 }), [], "a free time has no warning");

// --- 2. Who is free --------------------------------------------------------------------------------
const many = Array.from({ length: 15 }, (_, i) => ({ id: `d${i}`, name: `Dr. ${i}`, role: "Dentist" }));
const checked = dentistsToCheck([...STAFF, ...many, { id: "blank", name: "  ", role: "Dentist" }, { id: "adm", name: "Admin only", role: "Admin" }]);
ok(checked.length === FREE_DENTISTS_MAX && FREE_DENTISTS_MAX === 12, `at most 12 dentists are checked: ${checked.length}`);
ok(checked.some((d) => d.id === "own") && !checked.some((d) => d.id === "rec") && !checked.some((d) => d.id === "adm"), "dentists are the app's dentists: role Dentist, or Owner/Admin marked as also a dentist");
ok(!checked.some((d) => d.id === "blank"), "a staff row with no name is skipped");
eq(dentistsToCheck(STAFF).map((d) => d.id), ["omar", "mona", "own"], "staff order is kept");

/** Slots as suggestSlots returns them: hh:mm AM/PM label + minutes. */
const slot = (h: number, m: number, len = 30) => {
  const start = h * 60 + m;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return { time: `${String(h12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`, startMinutes: start, endMinutes: start + len };
};
const omarSlots = Array.from({ length: 10 }, (_, i) => slot(17 + Math.floor(i / 2), (i % 2) * 30)); // 5:00 PM .. 9:30 PM
const ROWS = [
  { name: "Dr. Omar Sherif", slots: omarSlots, durationMinutes: 30 },
  { name: "Dr. Mona Adel", slots: [slot(18, 0), slot(18, 30)], durationMinutes: 30 },
  { name: "Dr. Ahmed", slots: [], durationMinutes: 30 },
];
const free = freeDentistsFrom(ROWS);
eq(free.freeDentists.map((d) => d.name), ["Dr. Omar Sherif", "Dr. Mona Adel"], "dentists with no free time are left out");
eq(free.freeDentists[0].freeTimes.length, 8, "first 8 free times per dentist");
eq(free.freeDentists[0].freeTimes[0], "05:00 PM", "times in the app's stored form");
eq(free.freeDentists[1].freeTimes, ["06:00 PM", "06:30 PM"], "all of them when fewer than 8");
ok(!("freeAtThatTime" in free), "no time asked: no freeAtThatTime");

eq(freeDentistsFrom(ROWS, "21:00").freeAtThatTime, ["Dr. Omar Sherif"], "free at 9 PM: only Omar");
eq(freeDentistsFrom(ROWS, "18:00").freeAtThatTime, ["Dr. Omar Sherif", "Dr. Mona Adel"], "free at 6 PM: both");
eq(freeDentistsFrom(ROWS, "06:00 PM").freeAtThatTime, ["Dr. Omar Sherif", "Dr. Mona Adel"], "a 12-hour time is read too");
eq(freeDentistsFrom(ROWS, "18:15").freeAtThatTime, ["Dr. Omar Sherif", "Dr. Mona Adel"], "an off-grid time inside free slots counts as free");
eq(freeDentistsFrom(ROWS, "18:45").freeAtThatTime, ["Dr. Omar Sherif"], "a visit that would run past the last free slot does not count");
eq(freeDentistsFrom(ROWS, "23:00").freeAtThatTime, [], "nobody free at 11 PM");
ok(!("freeAtThatTime" in freeDentistsFrom(ROWS, "evening")), "a time that is not a clock time is ignored rather than guessed");
const longVisit = freeDentistsFrom([{ name: "Dr. Mona Adel", slots: [slot(18, 0, 60), slot(18, 30, 60)], durationMinutes: 60 }], "18:30");
eq(longVisit.freeAtThatTime, ["Dr. Mona Adel"], "uses the visit's own length");

// Fix round 1 — hours on file, past times today, branch, "General" in the slots tool, blank names.
const withHours = freeDentistsFrom([
  { name: "Dr. Omar Sherif", slots: [slot(18, 0)], durationMinutes: 30, hoursKnown: true },
  { name: "Dr. Mona Adel", slots: [slot(18, 0)], durationMinutes: 30, hoursKnown: false },
]);
eq(withHours.freeDentists.map((d) => d.hoursKnown), [true, false], "each dentist says whether their working hours are on file");

const TODAY = "2026-12-06";
eq(slotsFromNow(omarSlots, { date: TODAY, today: TODAY, nowMinutes: 20 * 60 + 10 }).map((s) => s.time), ["08:30 PM", "09:00 PM", "09:30 PM"], "today: times that already started are dropped (8:10 PM now)");
eq(slotsFromNow(omarSlots, { date: TODAY, today: TODAY, nowMinutes: 20 * 60 + 30 }).map((s) => s.time), ["08:30 PM", "09:00 PM", "09:30 PM"], "a slot starting this very minute stays");
eq(slotsFromNow(omarSlots, { date: "2026-12-07", today: TODAY, nowMinutes: 23 * 60 }).length, 10, "another day: nothing dropped");
eq(minutesInTimeZone("Africa/Cairo", new Date("2026-12-06T18:10:00Z")), 20 * 60 + 10, "Cairo clock minutes (UTC+2 in December)");
eq(minutesInTimeZone("Africa/Cairo", new Date("2026-12-05T22:05:00Z")), 5, "just after midnight in Cairo is minute 5, not 24:05");

ok(worksInBranch({ branchIds: ["b1", "b2"] }, "b1"), "a dentist listed for the branch works there");
ok(!worksInBranch({ branchIds: ["b2"] }, "b1"), "a dentist limited to another branch does not");
ok(worksInBranch({ branchIds: [] }, "b1") && worksInBranch({}, "b1"), "no branch list = every branch");
ok(worksInBranch({ branchIds: ["b2"] }, "") && worksInBranch({ branchIds: ["b2"] }, undefined), "no branch on screen = everyone");
const branchStaff = [
  { id: "a", name: "Dr. A", role: "Dentist", branchIds: ["b2"] },
  { id: "b", name: "Dr. B", role: "Dentist", branchIds: ["b1"] },
  { id: "c", name: "Dr. C", role: "Dentist" },
];
eq(dentistsToCheck(branchStaff, "b1").map((d) => d.id), ["b", "c"], "who-is-free checks only dentists who work in the branch on screen");
eq(dentistsToCheck(branchStaff).map((d) => d.id), ["a", "b", "c"], "no branch: all dentists");
const manyElsewhere = [...Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, name: `Dr. X${i}`, role: "Dentist", branchIds: ["b2"] })), { id: "here", name: "Dr. Here", role: "Dentist", branchIds: ["b1"] }];
eq(dentistsToCheck(manyElsewhere, "b1").map((d) => d.id), ["here"], "the branch filter runs before the cap of 12");

const NAMED = [{ id: "blank", name: "" }, { id: "omar", name: "Dr. Omar Sherif" }, { id: "mona", name: "Dr. Mona Adel" }];
eq(resolveStaffByName(NAMED, "Omar"), "omar", "a name resolves to that dentist");
eq(resolveStaffByName(NAMED, "Khaled"), null, "a blank staff name no longer matches every name");
eq(resolveStaffByName(NAMED, "General"), null, "General is not a staff member");
eq(resolveStaffByName(NAMED, "أي دكتور"), null, "nor is any dentist");

// --- 3. Reply language -----------------------------------------------------------------------------
const ar = replyLanguageLine("ar");
ok(/^REPLY LANGUAGE: Arabic/.test(ar) && ar.includes("Egyptian") && /tool results are in English/.test(ar), `Arabic line: ${ar}`);
ok(!/letters only/i.test(ar), "no 'Arabic letters only': names stay as written");
ok(/Keep names, numbers, times and codes exactly as written/.test(ar), "names, numbers, times and codes are kept as written");
const en = replyLanguageLine("en");
ok(/^REPLY LANGUAGE: English/.test(en) && /Keep names, numbers, times and codes exactly as written/.test(en), `English line: ${en}`);
ok(!ar.includes("\n") && !en.includes("\n"), "one line each, so the volatile split takes all of it");
ok(replyLanguageLine(null) === "", "no language decided: no line at all");

// Which language: the letters decide, majority wins; a question with no letters looks back.
eq(replyLangFor("مين الدكتور المتاح", []), "ar", "an Arabic question");
eq(replyLangFor("who is free today?", []), "en", "an English question");
eq(replyLangFor("Book أحمد at 5 PM", []), "en", "mostly English with an Arabic name: English");
eq(replyLangFor("احجز Omar الساعة ٥", []), "ar", "mostly Arabic with an English name: Arabic");
const AR_CHAT = [
  { role: "user", content: "هو اجزي موعد انهارده الساعه ٩م" },
  { role: "assistant", content: "Which dentist?" },
];
eq(replyLangFor("5", AR_CHAT), "ar", "a bare number mid-Arabic chat stays Arabic");
eq(replyLangFor("17:00", AR_CHAT), "ar", "a bare time stays Arabic");
eq(replyLangFor("ok", AR_CHAT), "ar", "a two-letter \"ok\" is too short to decide: the chat stays Arabic");
eq(replyLangFor("ok", []), "en", "\"ok\" with nothing before it: English");
eq(replyLangFor("okay thanks", AR_CHAT), "en", "a real English sentence decides on its own");
eq(replyLangFor("٥", [{ role: "user", parts: [{ text: "book Mona at 5" }] }, { role: "model", parts: [{ text: "تمام" }] }]), "en", "the last USER turn with letters decides, not Sara's own reply");
eq(replyLangFor("5", [{ role: "user", content: "123" }]), null, "no letters anywhere: no line");
eq(replyLangFor("", undefined), null, "nothing at all: no line");
eq(replyLangFor("ab اب", []), null, "a tie with no history: no line");

type Rec = Record<string, any>;
await (async () => {
  const calls: Rec[] = [];
  const claude = { messages: { async create(p: unknown) { calls.push(p as Rec); return { content: [{ type: "text", text: "تمام" }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: "end_turn" }; } } };
  const gemini = { getGenerativeModel() { return { async generateContent() { throw new Error("google must not be called"); } }; } };
  const system = `You are Sara.\n      Current local time: Sunday, 6 December 2026 at 20:00.\nBe brief.\n${ar}`;
  const model = saraGenAI({ mode: "claude", geminiKey: "g", claudeKey: "c", anthropic: claude, gemini }).getGenerativeModel({ model: "gemini-flash-latest", systemInstruction: system });
  await model.generateContent({ contents: [{ role: "user", parts: [{ text: "مين الدكتور المتاح" }] }] });
  const blocks = calls[0].system as Rec[];
  ok(!blocks[0].text.includes("REPLY LANGUAGE"), "the language line is not in the cached block (it changes per question)");
  ok(blocks[0].text.includes("Be brief."), "the stable text stays cached");
  ok(blocks[1].text.includes(ar), `the language line rides in the uncached block: ${blocks[1].text}`);
  ok(blocks[1].text.trimEnd().endsWith(ar), "and it is the last thing Claude reads in the system prompt");
})();

// --- 4. Fix round 2: the WhatsApp staff line books with db_write, written straight away ----------
// The server maps "any dentist" to the booking screen's General before the write: doctor "",
// doctorId null. Appointments only, doctor and doctorId only.
const BASE = { patientId: "p1", patientName: "Mariam", date: "2026-12-06", time: "09:00 PM", treatment: "Root canal", duration: 30 };
for (const said of ["أي دكتور", "General", "general", "عام", "any dentist", "مش فارق"]) {
  const out = withGeneralDentist("appointments", { ...BASE, doctor: said });
  eq({ doctor: out.doctor, doctorId: out.doctorId }, { doctor: "", doctorId: null }, `staff line, "${said}": stored as General (doctor "", doctorId null)`);
  ok(!/general|عام|دكتور|any/i.test(String(out.doctor)), `the text "${said}" is never stored as the dentist`);
}
eq(withGeneralDentist("appointments", { ...BASE, doctor: "أي دكتور", doctorId: "General" }).doctorId, null, "a made-up doctorId alongside it is dropped too");
eq(withGeneralDentist("appointments", { ...BASE, doctor: "", doctorId: "General" }), { ...BASE, doctor: "", doctorId: null }, "doctorId \"General\" alone is General as well");
eq(withGeneralDentist("appointments", { ...BASE, doctor: "Dr. Omar Sherif", doctorId: "omar" }), { ...BASE, doctor: "Dr. Omar Sherif", doctorId: "omar" }, "a real dentist is stored exactly as before");
eq(withGeneralDentist("appointments", { ...BASE, doctor: "Dr. Omar Sherif" }), { ...BASE, doctor: "Dr. Omar Sherif" }, "no doctorId is added for a real name");
eq(withGeneralDentist("appointments", { ...BASE }), { ...BASE }, "no dentist field at all: nothing added");
eq(withGeneralDentist("appointments", { status: "Confirmed" }), { status: "Confirmed" }, "an update that does not touch the dentist is left alone");
eq(withGeneralDentist("clinical_notes", { doctor: "General", note: "x" }), { doctor: "General", note: "x" }, "other collections are not touched");
const generalRow = withGeneralDentist("appointments", { ...BASE, doctor: "عام" });
const { doctor: _d, doctorId: _i, ...rest } = generalRow;
eq(rest, BASE, "every other field is kept as given");
eq(messageDoctor("أي دكتور"), "", "the patient's template gets no 'أي دكتور' as the dentist (it prints —, as the booking screen's General does)");
eq(messageDoctor("General"), "", "nor 'General'");
eq(messageDoctor("Dr. Omar Sherif"), "Dr. Omar Sherif", "a real dentist is named in the message");

// --- 5. Fix round 3: reschedule_appointment to "any dentist" (main chat + reception panel) -------
// Staging: what goes on the card's updates.
for (const said of ["any dentist", "أي دكتور", "General", "عام"]) {
  eq(rescheduleDentist(said), { doctor: "" }, `reschedule to "${said}": the card stages General (doctor "")`);
}
eq(rescheduleDentist("Dr. Mona Adel"), { doctor: "Dr. Mona Adel" }, "reschedule to a real dentist: staged as before");
eq(rescheduleDentist(" Dr. Mona Adel "), { doctor: "Dr. Mona Adel" }, "trimmed as before");
eq(rescheduleDentist(undefined), {}, "no dentist asked: no dentist change on the card");
eq(rescheduleDentist("  "), {}, "a blank dentist is no change, never a clear");
eq(dentistDisplay(""), "General", "the card shows an empty dentist as General (the Arabic card shows عام)");
eq(dentistDisplay("Dr. Omar Sherif"), "Dr. Omar Sherif", "a real dentist shows its name");

// Applying: what is stored on approval (second safety layer, also reads old staged payloads).
const CURRENT = { doctor: "Dr. Omar Sherif", doctorId: "omar" };
for (const staged of ["", "any dentist", "أي دكتور", "General"]) {
  eq(rescheduledDentist({ doctor: staged }, CURRENT), { doctor: "", doctorId: null }, `apply "${staged}": General — no name, and Omar's id is dropped so he is not paid for it`);
}
eq(rescheduledDentist({ doctor: "Dr. Mona Adel" }, CURRENT), { doctor: "Dr. Mona Adel", doctorId: "omar" }, "a real dentist name works as before (name changes; the id handling is unchanged)");
eq(rescheduledDentist({}, CURRENT), { doctor: "Dr. Omar Sherif", doctorId: "omar" }, "no dentist in the move: the current dentist and id are kept");
eq(rescheduledDentist({ date: "2026-12-07" }, CURRENT), { doctor: "Dr. Omar Sherif", doctorId: "omar" }, "a date-only move keeps the dentist");
eq(rescheduledDentist({}, {}), { doctor: "", doctorId: null }, "an appointment that had no dentist stays General");
eq(messageDoctor(rescheduledDentist({ doctor: "أي دكتور" }, CURRENT).doctor) || "—", "—", "the patient's 'moved' message prints — for General");

console.log(`sara-booking: ${checks} checks passed`);
