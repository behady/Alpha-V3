/**
 * The WhatsApp staff line's booking card, in words (owner's design (a), 2026-12-05). Pure: no
 * database, no network.
 *
 *   npx tsx tests/staffLineCard.test.mts
 *
 * The whole round trip (ask → one message → yes → booked and the patient told) runs on the
 * emulator in tests/staffLineBookingRoute.test.mts.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { confirmPrompt, pendingToLines, staffPendingAlive, toStaffPending } from "../src/lib/bot/staffAssistant";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(join(REPO, rel), "utf8");
let count = 0;
function ok(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
  count += 1;
}
function eq<T>(actual: T, expected: T, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}\n  got:  ${JSON.stringify(actual)}\n  want: ${JSON.stringify(expected)}`);
  count += 1;
}

{
  // A booking on the staff line (owner's design (a), 2026-12-05): one fact per line, warnings, then the question.
  const booking = { id: "b1", kind: "appointment_create", title: "Book appointment", summary: { patientName: "Mona Adel", date: "2026-12-08", time: "05:00 PM", doctor: "Dr Omar", treatment: "Filling", duration: "30 min", branch: "Maadi" }, note: "Dr Omar is busy. Closed.", warnings: ["Dr Omar is busy.", "Closed."] };
  eq(pendingToLines(booking), ["Patient: Mona Adel", "Date: 2026-12-08", "Time: 05:00 PM", "Dentist: Dr Omar", "Branch: Maadi", "Treatment: Filling", "⚠️ Dr Omar is busy.", "⚠️ Closed."], "a booking reads as patient, day, time, dentist, branch, treatment, then each warning");
  eq(pendingToLines(booking, "ar").slice(0, 2), ["المريض: Mona Adel", "اليوم: 2026-12-08"], "an Arabic question gets Arabic labels");
  eq(pendingToLines({ ...booking, warnings: undefined, note: "Old card note." }).at(-1), "⚠️ Old card note.", "a preview with only the joined note still shows it");
  eq(pendingToLines({ ...booking, summary: { patientName: "Mona Adel", date: "2026-12-08", time: "05:00 PM", doctor: "Dr Omar", treatment: "Filling" }, warnings: [], note: undefined }).some((l) => l.startsWith("Branch")), false, "no branch line when the clinic has one branch");
  eq(toStaffPending(booking, "ar")?.title, "حجز ميعاد", "the Arabic booking card has an Arabic title");
  eq(confirmPrompt("en", "appointment_create"), "Reply *yes* to book or *no* to cancel.", "a booking ends with the owner's exact line");
  eq(confirmPrompt("ar", "appointment_create"), "رد بـ *نعم* للحجز أو *لا* للإلغاء.", "and in Arabic");
  eq(confirmPrompt("en", "payment"), "Reply *yes* to do it or *no* to cancel.", "other actions keep their line");
  const clock = 1_000_000_000_000;
  ok(staffPendingAlive({ kind: "appointment_create", at: clock - 14 * 60_000 }, clock), "a booking is still open at 14 minutes");
  ok(!staffPendingAlive({ kind: "appointment_create", at: clock - 16 * 60_000 }, clock), "a booking is gone at 16 minutes");
  ok(!staffPendingAlive({ kind: "payment", at: clock - 11 * 60_000 }, clock), "a payment keeps its 10 minutes");
  ok(read("src/lib/bot/staffLine.ts").includes("confirmPrompt(language, answer.pending.kind)"), "the staff line does not say what yes does for a booking");
  const gemini = read("src/app/api/gemini/route.ts");
  ok(/const stagedActions = \(client === "web-widget" && !isReception\) \|\| clientIsWhatsappStaff;/.test(gemini), "the staff line no longer prepares bookings, moves and payments the way the app chat does");
  ok(gemini.includes('.filter((f) => f.name !== "trigger_whatsapp_appointment" || !stagedActions)'), "the staff line can message a patient without a yes");
  ok(!gemini.includes("mainChatCards"), "a check still reads the old app-chat-only switch");
  // "Any dentist" = General (hotfix 2026-12-06) on the staff line's card, as on the app's card.
  const general = { ...booking, summary: { ...booking.summary, doctor: "" }, warnings: [], note: undefined };
  ok(pendingToLines(general).includes("Dentist: General"), "a General booking still shows its Dentist line");
  ok(pendingToLines(general, "ar").includes("الدكتور: عام"), "and in Arabic it reads عام");
  const move = { id: "m1", kind: "appointment_update", title: "Move appointment", summary: { patientName: "Karim" }, changes: [{ label: "Dentist", from: "Dr Omar", to: "General" }] };
  ok(pendingToLines(move, "ar").includes("Dentist: Dr Omar → عام"), "a move to any dentist reads عام in Arabic");
  ok(pendingToLines(move).includes("Dentist: Dr Omar → General"), "and General in English");
  ok(gemini.includes('use doctorName "General"') && /\$\{stagedActions \? `CRITICAL WORKFLOW/.test(gemini), "the staff line's prompt lost the any-dentist = General rule");
}

console.log(`staff line card: ${count} checks passed`);
