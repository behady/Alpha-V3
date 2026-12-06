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
  pickBookingDentist,
} from "../src/lib/sara/bookingDentist";
import { replyLanguageLine } from "../src/lib/sara/replyLanguage";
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

// --- 3. Reply language -----------------------------------------------------------------------------
const ar = replyLanguageLine("ar");
ok(/^REPLY LANGUAGE: Arabic/.test(ar) && ar.includes("Egyptian") && /Arabic letters only/.test(ar) && /tool results are in English/.test(ar), `Arabic line: ${ar}`);
const en = replyLanguageLine("en");
ok(/^REPLY LANGUAGE: English/.test(en), `English line: ${en}`);
ok(!ar.includes("\n") && !en.includes("\n"), "one line each, so the volatile split takes all of it");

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

console.log(`sara-booking: ${checks} checks passed`);
