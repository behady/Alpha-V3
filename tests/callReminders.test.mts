/**
 * Call reminders: when one fires, who it reaches, and what the messages say.
 * Run: npm run test:calls
 */
import assert from "node:assert/strict";
import {
  REASON_MAX,
  cairoInstant,
  cleanReason,
  computeFireAt,
  daysLate,
  missedSummaryText,
  quickDate,
  recipientLabel,
  reminderFromDoc,
  reminderWhatsappText,
  resolveRecipients,
  sortForCard,
  validateReminderInput,
  type CallReminder,
  type ReminderInput,
} from "../src/lib/callReminders";

let checks = 0;
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); checks += 1; };

/* --- fire time, on the Cairo clock ---------------------------------------------------------- */

eq(computeFireAt("2026-07-15", "10:00", 10).toISOString(), "2026-07-15T07:00:00.000Z", "summer: Cairo is UTC+3");
eq(computeFireAt("2026-12-15", "10:00", 10).toISOString(), "2026-12-15T08:00:00.000Z", "winter: Cairo is UTC+2");
eq(computeFireAt("2026-12-15", null, 9).toISOString(), "2026-12-15T07:00:00.000Z", "no time = the clinic's morning hour");
eq(computeFireAt("2026-07-15", "16:30", 10).toISOString(), "2026-07-15T13:30:00.000Z", "minutes are kept");
eq(cairoInstant("2026-01-05", "00:00").toISOString(), "2026-01-04T22:00:00.000Z", "midnight lands on the previous UTC day");

/* --- what a person may save ----------------------------------------------------------------- */

const valid: ReminderInput = {
  patientId: "p1",
  date: "2026-10-23",
  time: null,
  reason: "سعر التركيبة",
  recipient: { kind: "person", uid: "u1", name: "سارة" },
  source: "patient",
};
eq(validateReminderInput({ ...valid, date: "2026-10-21" }, "2026-10-22"), { ok: false, error: "date" }, "a past day is refused");
eq(validateReminderInput({ ...valid, date: "2026-10-22" }, "2026-10-22").ok, true, "today is allowed");
eq(validateReminderInput({ ...valid, date: "22/10/2026" }, "2026-10-22"), { ok: false, error: "date" }, "a malformed day is refused");
eq(validateReminderInput({ ...valid, time: "25:00" }, "2026-10-22"), { ok: false, error: "time" }, "an impossible time is refused");
eq(validateReminderInput({ ...valid, time: "16:30" }, "2026-10-22").ok, true, "a real time is fine");
eq(validateReminderInput({ ...valid, reason: "   " }, "2026-10-22"), { ok: false, error: "reason" }, "a blank reason is refused");
eq(
  validateReminderInput({ ...valid, recipient: { kind: "person", uid: "", name: "" } }, "2026-10-22"),
  { ok: false, error: "recipient" },
  "a person recipient needs a uid",
);
eq(
  validateReminderInput({ ...valid, recipient: { kind: "role", role: "Owner" as never } }, "2026-10-22"),
  { ok: false, error: "recipient" },
  "only the four roles can be addressed",
);
const cleaned = validateReminderInput({ ...valid, reason: "  سعر\nالتركيبة  " }, "2026-10-22");
eq(cleaned.ok && cleaned.value.reason, "سعر التركيبة", "the saved reason is cleaned");

eq(cleanReason("  سعر\nالتركيبة  "), "سعر التركيبة", "whitespace and newlines collapse to one space");
eq(cleanReason("x".repeat(400)).length, REASON_MAX, "a long reason is cut to the maximum");

/* --- who receives it ------------------------------------------------------------------------ */

const staff = [
  { uid: "a", role: "Receptionist", branchIds: ["b1"] },
  { uid: "b", role: "Receptionist", branchIds: ["b2"] },
  { uid: "c", role: "Receptionist" },
  { uid: "d", role: "Dentist" },
];
eq(resolveRecipients({ kind: "role", role: "Receptionist" }, "b1", staff), ["a", "c"], "a role reaches its people at that branch; no branch list = everywhere");
eq(resolveRecipients({ kind: "role", role: "Receptionist" }, null, staff), ["a", "b", "c"], "no branch on the reminder = the whole clinic");
eq(
  resolveRecipients({ kind: "role", role: "Admin" }, null, [{ uid: "o", role: "Owner" }, { uid: "x", role: "Admin" }]),
  ["o", "x"],
  "the owner is addressed as an admin",
);
eq(resolveRecipients({ kind: "person", uid: "zz", name: "سارة" }, null, staff), [], "someone no longer on staff reaches nobody");
eq(resolveRecipients({ kind: "person", uid: "b", name: "منى" }, "b1", staff), ["b"], "a named person is reached whatever their branch");

/* --- quick days ----------------------------------------------------------------------------- */

eq(quickDate("2026-10-31", "tomorrow"), "2026-11-01", "tomorrow crosses the month");
eq(quickDate("2026-10-31", "3days"), "2026-11-03", "in three days");
eq(quickDate("2026-10-31", "week"), "2026-11-07", "in a week");
eq(quickDate("2026-10-31", "month"), "2026-11-30", "a month from the 31st lands on the month's last day");

/* --- the card ------------------------------------------------------------------------------- */

const base = (over: Partial<CallReminder>): CallReminder => ({
  id: "r",
  kind: "call",
  patientId: "p1",
  patientName: "منى أحمد",
  patientPhone: "01012345678",
  branchId: null,
  reason: "سعر التركيبة، قالت هتفكر",
  source: "patient",
  date: "2026-10-22",
  time: null,
  fireAtMs: Date.parse("2026-10-22T07:00:00Z"),
  recipient: { kind: "person", uid: "u1", name: "سارة" },
  status: "open",
  createdBy: { uid: "u1", name: "سارة" },
  createdAtMs: Date.parse("2026-10-20T09:00:00Z"),
  ...over,
});
const late = base({ id: "late", date: "2026-10-20", fireAtMs: Date.parse("2026-10-20T07:00:00Z") });
const noon = base({ id: "noon", time: "12:00", fireAtMs: Date.parse("2026-10-22T09:00:00Z") });
const morning = base({ id: "morning" });
eq(sortForCard([noon, morning, late], Date.parse("2026-10-22T10:00:00Z")).map((r) => r.id), ["late", "morning", "noon"], "overdue first, then today's by time");
eq(daysLate(late, "2026-10-22"), 2, "two days late");
eq(daysLate(morning, "2026-10-22"), 0, "due today is not late");

/* --- the texts ------------------------------------------------------------------------------ */

eq(
  reminderWhatsappText(base({}), "https://alphadental.app/notes?id=r1"),
  [
    "📞 تذكير بمكالمة",
    "المريض: منى أحمد — 01012345678",
    "السبب: سعر التركيبة، قالت هتفكر",
    "من: سارة · يوم 20 أكتوبر",
    "افتح: https://alphadental.app/notes?id=r1",
  ].join("\n"),
  "the reminder's WhatsApp text",
);

const roleLabel = (role: string) => recipientLabel({ kind: "role", role: role as "Receptionist" }, true);
eq(missedSummaryText([], 0, roleLabel), null, "no misses, no message");
eq(
  missedSummaryText(
    [
      base({ id: "1" }),
      base({ id: "2", patientName: "كريم علي", recipient: { kind: "role", role: "Receptionist" } }),
    ],
    5,
    roleLabel,
  ),
  ["⚠️ ٢ ملاحظات ما اتعملتش النهارده:", "منى أحمد (سارة) · كريم علي (الاستقبال)", "و٥ متأخرة من أيام قبل كده"].join("\n"),
  "the evening list",
);
eq(
  missedSummaryText([base({ id: "1" })], 0, roleLabel),
  ["⚠️ ١ ملاحظات ما اتعملتش النهارده:", "منى أحمد (سارة)"].join("\n"),
  "no older line when nothing older is open",
);

eq(recipientLabel({ kind: "role", role: "Assistant" }, true), "المساعدين", "role label in Arabic");
eq(recipientLabel({ kind: "role", role: "Assistant" }, false), "Assistants", "role label in English");
eq(recipientLabel({ kind: "person", uid: "u", name: "سارة" }, false), "سارة", "a person shows their name");

/* --- a Firestore document becomes a reminder ------------------------------------------------ */

const ts = (iso: string) => ({ toMillis: () => Date.parse(iso) });
const fromDoc = reminderFromDoc("r9", {
  patientId: "p1",
  patientName: "منى",
  patientPhone: "010",
  branchId: "b1",
  reason: "x",
  source: "booking",
  date: "2026-10-22",
  time: "12:00",
  fireAt: ts("2026-10-22T09:00:00Z"),
  recipient: { kind: "role", role: "Receptionist" },
  status: "open",
  createdBy: { uid: "u1", name: "سارة" },
  createdAt: ts("2026-10-20T09:00:00Z"),
});
eq(fromDoc.id, "r9", "id carried");
eq(fromDoc.fireAtMs, Date.parse("2026-10-22T09:00:00Z"), "timestamps become epoch ms");
eq(fromDoc.handledAtMs, undefined, "absent optional fields stay absent");
eq(fromDoc.kind, "call", "a note stored before types existed reads as a call");
eq(reminderFromDoc("r10", { kind: "reminder" }).kind, "reminder", "a reminder note reads as one");
eq(reminderFromDoc("r11", { kind: "nonsense" }).kind, "call", "an unknown type reads as a call");

/* --- where reminders are created (source checks) -------------------------------------------- */

const { readFileSync } = await import("node:fs");
const src = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

for (const rel of ["src/app/(dashboard)/patients/[id]/page.tsx", "src/components/BookingModal.tsx", "src/components/clinical-notes/index.tsx"]) {
  eq(src(rel).includes("CallReminderDialog"), true, `${rel} opens the call reminder window`);
}
{
  const dialog = src("src/components/calls/CallReminderDialog.tsx");
  for (const chip of ["بكرة", "بعد ٣ أيام", "بعد أسبوع", "بعد شهر"]) eq(dialog.includes(chip), true, `the window offers "${chip}"`);
  eq(dialog.includes("createCallReminder("), true, "the window saves through the route");
}
eq(/headerPatientId\s*&&[\s\S]{0,400}CallReminderDialog|setCallReminderOpen\(true\)/.test(src("src/components/BookingModal.tsx")), true, "the booking pop-up offers it for a chosen patient");
eq(/!isNewPatient|headerPatientId/.test(src("src/components/BookingModal.tsx").split("setCallReminderOpen(true)")[0].slice(-600)), true, "never for a patient not yet saved");
eq(src("src/app/(dashboard)/patients/[id]/page.tsx").includes("<PatientCallsPanel"), true, "the patient file lists its calls");

/* --- the dashboard card ----------------------------------------------------------------------- */

{
  const { dueOnCard } = await import("../src/lib/callReminders");
  const now = Date.parse("2026-10-22T10:00:00Z");
  const tomorrowRow = base({ id: "tomorrow", date: "2026-10-23", fireAtMs: Date.parse("2026-10-23T07:00:00Z") });
  const doneRow = base({ id: "done", status: "done" });
  eq(dueOnCard([tomorrowRow, noon, doneRow, late, morning], now, "2026-10-22").map((r) => r.id), ["late", "morning", "noon"], "today's and overdue open calls, overdue first; not tomorrow's, not handled ones");

  const host = src("src/components/calls/CallBookingHost.tsx");
  const save = host.indexOf("await saveBooking(");
  const book = host.indexOf("markCallBooked(");
  eq(save > -1 && book > save, true, "a call is marked booked only after the booking itself saved");
  for (const rel of ["src/components/dashboard/DesktopDashboard.tsx", "src/components/dashboard/OwnerHome.tsx"]) {
    eq(src(rel).includes("<CallsTodayCard"), true, `${rel} shows today's calls`);
  }
}

/* --- the Calls page ---------------------------------------------------------------------------- */

{
  const { callsTab } = await import("../src/lib/callReminders");
  const now = Date.parse("2026-10-22T10:00:00Z");
  eq(callsTab(morning, now, "2026-10-22"), "today", "open and due today");
  eq(callsTab(late, now, "2026-10-22"), "late", "open from an earlier day");
  eq(callsTab(base({ date: "2026-10-25" }), now, "2026-10-22"), "upcoming", "open for a later day");
  eq(callsTab(base({ status: "booked" }), now, "2026-10-22"), "done", "anything handled");

  const layout = src("src/app/(dashboard)/layout.tsx");
  eq(layout.includes('href: "/notes"'), true, "the menu links the Notes page");
  // The top bar and the phone menu only show keys that sit in a group; a key in no group is dropped.
  const { SECTION_GROUPS, DIRECT_KEYS } = await import("../src/components/dashboard/navGroups");
  eq(DIRECT_KEYS.includes("calls") || SECTION_GROUPS.some((g) => g.keys.includes("calls")), true, "the Calls page sits in a menu group, so it actually shows");
  eq(/key === 'calls'\) return canAccessNavItem\('patients'/.test(layout), true, "whoever works the patient list sees it");
  eq(src("src/app/(dashboard)/notes/page.tsx").includes("CallRow"), true, "the page lists calls with their actions");
}

/* --- final review fixes ----------------------------------------------------------------------- */

{
  const card = src("src/components/calls/CallsTodayCard.tsx");
  eq(/<ul className="[^"]*max-h-\[[^"]*overflow-y-auto/.test(card), true, "the card scrolls inside a capped height, so the calendar keeps its room");
  eq(/setInterval\(|visibilitychange/.test(card), true, "the card's day moves on when the clock passes midnight");
  eq(src("src/components/dashboard/MobileDashboard.tsx").includes("<CallsTodayCard"), true, "phones in desk view see today's calls too");

  const modal = src("src/components/BookingModal.tsx");
  eq(/if \(e\.key === "Escape" && !callReminderOpenRef\.current\) (?:onClose\(\)|void closeAskingRef\.current\(\));/.test(modal), true, "Esc in the reminder window does not close the booking pop-up behind it");

  const host = src("src/components/calls/CallBookingHost.tsx");
  eq(/String\(data\.patientId\) === reminder\.patientId/.test(host), true, "a call closes as booked only for its own patient");

  eq(src("src/components/calls/CallRow.tsx").includes("reminder.previousNote"), true, "an open call shows what was said on the call before it");
  eq(/role="dialog"[\s\S]{0,300}max-h-\[90dvh\] overflow-y-auto/.test(src("src/components/calls/CallReminderDialog.tsx")), true, "on a short phone the window scrolls, so Save is always reachable");
}

/* --- the day on every call ------------------------------------------------------------------- */

{
  const { callDayLabel } = await import("../src/lib/callReminders");
  eq(callDayLabel("2026-10-28", "21:14", "2026-10-28", true), "النهارده · 21:14", "today, with its time");
  eq(callDayLabel("2026-10-29", "04:52", "2026-10-28", true), "بكرة · 04:52", "tomorrow, with its time");
  eq(callDayLabel("2026-10-30", "21:14", "2026-10-28", true), "الجمعة 30 أكتوبر · 21:14", "another day: weekday, day and month");
  eq(callDayLabel("2026-10-30", null, "2026-10-28", true), "الجمعة 30 أكتوبر", "no time: the day alone");
  eq(callDayLabel("2026-10-26", null, "2026-10-28", true), "الاتنين 26 أكتوبر", "a past day reads the same way");
  eq(callDayLabel("2026-10-28", null, "2026-10-28", false), "Today", "English: today");
  eq(callDayLabel("2026-10-29", "09:30", "2026-10-28", false), "Tomorrow · 09:30", "English: tomorrow");
  eq(callDayLabel("2026-10-30", null, "2026-10-28", false), "Fri 30 Oct", "English: another day");

  const row = src("src/components/calls/CallRow.tsx");
  eq(row.includes("callDayLabel(") || row.includes("callDayParts("), true, "every call row shows its day");
  eq(/onEdit\s*&&/.test(row), true, "an open call offers editing to whoever may edit it");

  const page = src("src/app/(dashboard)/notes/page.tsx");
  const order = ["\"today\"", "\"upcoming\"", "\"late\"", "\"done\""].map((t) => page.indexOf(`{ id: ${t},`));
  eq(order.every((i, n) => i > -1 && (n === 0 || i > order[n - 1])), true, "tabs read Today, Upcoming, Late, Done");

  const dialog = src("src/components/calls/CallReminderDialog.tsx");
  eq(dialog.includes("editCallReminder("), true, "the reminder window saves an edit through the route");
}

/* --- the row's look -------------------------------------------------------------------------- */

{
  const { callDayParts } = await import("../src/lib/callReminders");
  eq(callDayParts("2026-10-28", "2026-10-28", true), { top: "النهارده", day: 28, month: "أكتوبر" }, "date block: today");
  eq(callDayParts("2026-10-29", "2026-10-28", true), { top: "بكرة", day: 29, month: "أكتوبر" }, "date block: tomorrow");
  eq(callDayParts("2026-10-31", "2026-10-28", false), { top: "Sat", day: 31, month: "Oct" }, "date block: another day, English");

  const row = src("src/components/calls/CallRow.tsx");
  eq(/(^|[\s"])bg-ink(?=[\s"])/.test(row), false, "no black buttons on a call");
  eq(row.includes("bg-accent text-ink-on-accent"), true, "Done is the one yellow button, with readable ink on it");
  eq(row.includes("callDayParts("), true, "each call starts with its date block");
  eq(/md:items-center/.test(row) && /justify-center/.test(row), true, "the actions sit centred");
  for (const rel of ["src/components/calls/CallRow.tsx", "src/components/calls/CallsTodayCard.tsx", "src/components/calls/PatientCallsPanel.tsx"]) {
    eq(/bg-accent[^"]*text-\[var\(--accent-ink\)\]/.test(src(rel)), false, `${rel}: nothing written in brown accent ink on a yellow fill`);
  }
}

{
  const page = src("src/app/(dashboard)/notes/page.tsx");
  eq(page.includes('"invisible"'), false, "no invisible filler pushing the filters onto extra lines");
  eq(page.includes('{tab === "done" && ('), true, "the From date shows only on the Done tab");
}

/* --- Notes (2026-11-11): types, the dashboard's whose-notes switch, the old address -------------- */

{
  const { isMine, filterForView, parseCardView, reminderTitle } = await import("../src/lib/callReminders");
  const forSara = base({ id: "sara" });
  const forReception = base({ id: "rec", recipient: { kind: "role", role: "Receptionist" } });
  const forReceptionB2 = base({ id: "recB2", branchId: "b2", recipient: { kind: "role", role: "Receptionist" } });
  const forAdmins = base({ id: "adm", recipient: { kind: "role", role: "Admin" } });
  const forHany = base({ id: "hany", recipient: { kind: "person", uid: "u2", name: "هاني" } });
  const all = [forSara, forReception, forReceptionB2, forAdmins, forHany];

  const sara = { uid: "u1", role: "Receptionist", branchIds: ["b1"] };
  eq(isMine(forSara, sara), true, "named for me: mine");
  eq(isMine(forReception, sara), true, "for my role, no branch: mine");
  eq(isMine(forReceptionB2, sara), false, "for my role at a branch I do not work in: not mine");
  eq(isMine(forReceptionB2, { ...sara, branchIds: [] }), true, "no branch list means every branch");
  eq(isMine(forHany, sara), false, "named for someone else: not mine");
  eq(isMine(forAdmins, { uid: "o1", role: "Owner" }), true, "the owner counts as Admin");
  eq(isMine(forReception, { uid: "", role: null }), false, "nobody signed in owns nothing");

  eq(filterForView(all, "mine", sara).map((r) => r.id), ["sara", "rec"], "Mine");
  eq(filterForView(all, "all", sara).length, 5, "All");
  eq(filterForView(all, "person:u2", sara).map((r) => r.id), ["hany"], "one person's");

  eq(parseCardView("all"), "all", "remembered All");
  eq(parseCardView("person:u2"), "person:u2", "remembered person");
  eq(parseCardView("person:"), "mine", "a broken memory falls back to Mine");
  eq(parseCardView(null), "mine", "nothing remembered: Mine");

  eq(reminderTitle("reminder"), "📝 تذكير", "a reminder's headline");
  eq(reminderTitle(undefined), "📞 تذكير بمكالمة", "an old note's headline stays the call one");
  eq(
    reminderWhatsappText(base({ kind: "reminder" }), "https://alphadental.app/notes?id=r1").split("\n")[0],
    "📝 تذكير",
    "a reminder's WhatsApp text opens with the reminder headline",
  );

  const row = src("src/components/calls/CallRow.tsx");
  eq(/isCall && reminder\.patientPhone/.test(row), true, "only a call row carries the phone button");
  const dialog = src("src/components/calls/CallReminderDialog.tsx");
  eq(dialog.includes('role="radiogroup"') && dialog.includes("kind,"), true, "the window picks a type and sends it");
  const card = src("src/components/calls/CallsTodayCard.tsx");
  eq(card.includes('filterForView(due, "mine", me)'), true, "the dashboard card shows only my own notes");
  eq(/"all"|person:|localStorage/.test(card), false, "owner rule: no switch to a colleague's or everyone's notes on the dashboard");
  eq(card.includes('href="/notes"'), true, "the card links the Notes page");
  const old = src("src/app/(dashboard)/calls/page.tsx");
  eq(old.includes("redirect(") && old.includes("/notes?id="), true, "the old Calls address forwards, keeping the note id");
  eq(src("src/lib/alerts/callReminderSweep.ts").includes("/calls"), false, "new alerts link the Notes page");
}

console.log(`call reminders: ${checks} checks passed`);
