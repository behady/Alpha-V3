# Dentist app — website part 1 (alerts, settings, clock route, "moved from") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the website everything the dentist phone app needs from spec parts W1 and W11: alerts that reach the right dentist and say which patient, the bug fix for the lab-back alert, shift reminders, per-group phone mutes, a saved language, the dentist's own month, a server clock-in route, and a "moved from" record on every reschedule.

**Architecture:** New alerts are new catalogue events whose audience is fixed (the booking's or case's own dentist, or the person on shift), all OFF by default so no live clinic changes until the owner switches them on. Pure decision functions (who is the dentist, what changed in a booking, which shift reminders are due, moved-from fields) live in small files with unit tests; the senders call them. Two new server routes (own month, clock in/out) are tested end-to-end on the Firestore emulator like `tests/punchAlertRoute.test.mts`.

**Tech Stack:** Next.js 15 route handlers (TypeScript), Firebase Admin, Cloud Functions v2 (CommonJS, `functions/`), tests run with `npx tsx` (plain `node:assert`), route tests on the Firestore emulator.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §6 W1 and W11, §7.

## Global Constraints

- Work in a NEW worktree from `origin/main`, branch `claude/dentist-web-part1`. Never touch `android/`. Never push; commit locally only.
- The repo stores CRLF; edit with tools that keep line endings (no scripts that rewrite whole files as LF).
- Every new catalogue event: `bell: false, push: false` (OFF until the owner turns it on), `rolesFixed: true`, English push text (same as `patientArrived`).
- After any change to `src/lib/notificationCatalog.ts` run `npm run gen:notify-catalog` and commit `functions/notificationCatalog.js` with it.
- Any new file that raises an alert is added to `SOURCES` in `tests/notifications.test.mts`.
- No Firestore rules change in this part (`users/{uid}` already lets the owner of the doc write `language` and `appPrefs`).
- The website's own clock-in page is NOT switched to the new route in this part (live clock-in stays exactly as it is).
- Times shown in push text use the 12-hour clock ("1:30 PM"), as everywhere in the app.

## Review Focus

- A booking with no `doctorId` and only a `doctor` name ("Dr Ali") must still find the dentist; a booking for "General"/no dentist must alert nobody (never broadcast). → tests in Task 2.
- A drag onto the slot the card already occupies is not a move: no "moved from", no alert. → Tasks 5 and 9.
- A booking edited for something else (note, payer) on a past day must not push a "moved" alert. → Task 5.
- A person with no shift that day, or a shift with no end time, gets no shift reminder; the night auto-close never triggers "forgot to clock out" twice. → Task 6.
- The own-month route must refuse a month of another person and another clinic's id. → Task 7.

---

### Task 1: Lab-back alert reads the real setting + catalogue text fix

The lab "case is back" alert only reads the old `inApp.labReady` switch, so a clinic that switched it on in Settings → Alerts never gets it. Also `callRemindersMissed` carries the stock-alert sentence by mistake.

**Files:**
- Modify: `src/lib/labCases.ts:808-812` (`wantsLabReadyAlert`)
- Modify: `src/lib/labNotify.ts:29` (its local `AlertPreferences` type → import the catalogue's)
- Modify: `src/lib/notificationCatalog.ts` (`callRemindersMissed.whenEn/whenAr`)
- Regenerate: `functions/notificationCatalog.js`
- Test: `tests/labCases.test.mjs`, `tests/notifications.test.mts`

**Interfaces:**
- Produces: `wantsLabReadyAlert(prefs: AlertPreferences | null | undefined): boolean` — true when `resolveNotify("labCaseBack", prefs)` has bell, push or whatsapp on.

- [ ] **Step 1: Write the failing tests** in `tests/labCases.test.mjs`:
  - `wantsLabReadyAlert({ events: { labCaseBack: { push: true } } }) === true`
  - `wantsLabReadyAlert({ inApp: { labReady: true } }) === true` (old switch still honoured)
  - `wantsLabReadyAlert({ events: { labCaseBack: { bell: false, push: false } }, inApp: { labReady: true } }) === false` (new answer wins)
  - `wantsLabReadyAlert({}) === false` and `wantsLabReadyAlert(null) === false`
- [ ] **Step 2:** `npm run test:lab` → FAIL on the first case.
- [ ] **Step 3:** Implement with `resolveNotify` from `@/lib/notificationCatalog` (keep the doc comment, update it). Fix `callRemindersMissed` text to: en "In the evening, the notes that were due today and are still not done.", ar "بالليل، الملاحظات اللي كان ميعادها النهارده ولسه ما اتعملتش.".
- [ ] **Step 4:** `npm run gen:notify-catalog && npm run test:lab && npm run test:notify` → PASS.
- [ ] **Step 5: Commit** `Lab-back alert: read the Alerts page setting, not only the old switch`.

---

### Task 2: Who is this booking's dentist (pure helper, TS + functions copy)

**Files:**
- Create: `src/lib/alerts/dentistOf.ts`
- Create: `functions/dentistOf.js` (same logic, CommonJS; header comment says "mirror of src/lib/alerts/dentistOf.ts")
- Test: `tests/dentistOf.test.mts` (tests both copies with the same table); add `"test:dentist-of": "npx tsx tests/dentistOf.test.mts"` to package.json

**Interfaces:**
- Produces: `type StaffLite = { id: string; uid?: string; name?: string; role?: string; isDentist?: boolean }`
- Produces: `dentistUidFor(rec: { doctorId?: unknown; doctor?: unknown; doctorName?: unknown }, staff: StaffLite[]): string | null`
  — match `doctorId` against `staff.id` first; else the name (`doctor` or `doctorName`), case-insensitive, trimmed, equal or one containing the other, ignoring a leading "Dr"/"Dr."/"د."/"د/"; return that row's `uid` or null. Names "General", "Any", "" → null. Two different staff rows matching the name → null (never guess).

- [ ] **Step 1: Write the failing test** with rows: by id; by "Dr Ali" vs staff "Ali Samir"; "General" → null; staff row without uid → null; ambiguous "Ahmed" with two Ahmeds → null; doctorId pointing at a missing row falls back to name.
- [ ] **Step 2:** `npm run test:dentist-of` → FAIL (module missing).
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** `npm run test:dentist-of` → PASS.
- [ ] **Step 5: Commit** `dentistUidFor: one rule for "whose booking is this"`.

---

### Task 3: Ids on existing pushes, so a tap can open the exact patient

Adds ids to `data`; website tap targets (`url`, bell `actionUrl`) stay exactly as today.

**Files:**
- Modify: `functions/pushPhase1.js:178` — arrival `data` gains `patientId`, `appointmentId` (`event.params.appointmentId`)
- Modify: `src/lib/alerts/sweep.ts:91` (`patientWaitingLong`: `appointmentId`, `patientId`), `:158` (`labCaseOverdue`: `labCaseId`, `patientId`) — extend `raise()` opts with `data?: Record<string,string>` merged after `screen`
- Modify: `src/lib/alerts/callReminderSweep.ts:102` (`noteId`, `patientId`)
- Modify: `src/lib/labNotify.ts:67` (`labCaseId`, `patientId`)
- Test: `tests/notifications.test.mts` (new section "4b. pushes carry the ids the phone opens")

- [ ] **Step 1: Write the failing test**: read each file's text and assert the send for `patientArrived`, `patientWaitingLong`, `labCaseOverdue`, `callReminderDue`, `labCaseBack` includes `patientId` in its data object (regex on the source, as the file's other checks do).
- [ ] **Step 2:** `npm run test:notify` → FAIL.
- [ ] **Step 3:** Add the ids (empty ids are dropped — `deliverClinicNotification` already filters null/undefined; pass `undefined`, not `""`).
- [ ] **Step 4:** `npm run test:notify && npm run test:calls && npm run test:lab` → PASS.
- [ ] **Step 5: Commit** `Pushes carry patient/booking/case/note ids for the phone app`.

---

### Task 4: Waiting-long and lab alerts to the patient's own dentist

**Files:**
- Modify: `src/lib/notificationCatalog.ts` — add events `dentistPatientWaiting` (group `frontdesk`), `dentistLabCaseBack`, `dentistLabCaseLate` (group `clinic`); roles `["Dentist"]`, `rolesFixed: true`, `bell: false`, `push: false`, `ignoresQuietHours` only on `dentistPatientWaiting`. `dentistPatientWaiting` reuses the clinic's `patientWaitingLong` minutes (no own timing).
- Modify: `src/lib/alerts/sweep.ts` — `waitingPatients` also sends `dentistPatientWaiting` to `dentistUidFor(a, staff)` (once-key `dentistPatientWaiting_<apptId>`); `overdueLabCases` also sends `dentistLabCaseLate` to the case's dentist. Load staff once per sweep. Both run when either the desk or the dentist event is on (`any(...)` lists both).
- Modify: `src/app/api/notifications/raise/route.ts` — after a successful `labCaseBack`, if `body.data.labCaseId` is set, read that case server-side and deliver `dentistLabCaseBack` with `uids: [dentistUid]` (skip when null). The client cannot name the uid.
- Modify: `tests/notifications.test.mts` SOURCES += `src/app/api/notifications/raise/route.ts`
- Regenerate: `functions/notificationCatalog.js`
- Test: `tests/notifications.test.mts`; new pure test in `tests/dentistOf.test.mts` is enough for matching.

Push text: waiting — title `${patient} has waited ${n} min`, body `In the waiting room since ${checkInTime12h}`; lab back — title `Lab case back · ${patient}`, body `${code}${what ? " · " + what : ""} is back from ${labName}.`; lab late — title `Lab case late · ${patient}`, body `${code} was due ${dueDateShort}.`

- [ ] **Step 1: Write the failing test**: the three ids exist, are `rolesFixed`, default off, and are raised (section 2 of the test finds them).
- [ ] **Step 2:** `npm run test:notify` → FAIL.
- [ ] **Step 3:** Implement; `npm run gen:notify-catalog`.
- [ ] **Step 4:** `npm run test:notify && npm run test:dentist-of && npx tsc --noEmit -p .` → PASS.
- [ ] **Step 5: Commit** `Alerts to the patient's own dentist: still waiting, lab back, lab late (off by default)`.

---

### Task 5: Booking added / moved / cancelled → the booking's dentist (Cloud Function)

**Files:**
- Create: `functions/dentistBookingPush.js` — pure `bookingChange(before, after, todayYmd)` + `bookingChangeText(change)` + trigger `onDentistBookingChanged = onDocumentWritten("clinics/{clinicId}/appointments/{appointmentId}", database "default")`
- Modify: `functions/index.js` — export `onDentistBookingChanged`
- Modify: `src/lib/notificationCatalog.ts` — event `dentistBookingChanged` (group `frontdesk`, roles `["Dentist"]`, `rolesFixed`, off by default)
- Modify: `tests/notifications.test.mts` SOURCES += `functions/dentistBookingPush.js`
- Create: `functions/test-dentistBookingPush.js`; package.json `"test:dentist-booking-push": "node functions/test-dentistBookingPush.js"`

**Interfaces:**
- Produces: `bookingChange(before: object|null, after: object|null, todayYmd: string): null | { kind: "added"|"moved"|"cancelled", dentistOf: object, patient: string, date: string, time: string, prevDate?: string, prevTime?: string }`
  Rules: date (normalised `YYYY-MM-DD`) before today → null. `!before && after` (not Cancelled) → added. `before && !after`, or status becomes `"Cancelled"` → cancelled (uses `before`). Date or time changed (normalised, same as `bookingService` `normalizeDateKey`/`normalizeTimeKey` — copy the two small normalisers) → moved. Dentist changed (`doctorId` or `doctor`) → `added` for the new dentist only. Anything else → null.
- `bookingChangeText`: added → title `New booking · ${patient} · ${time}`, body `${dayLabel}${treatment ? " · " + treatment : ""}`; moved → title `Booking moved · ${patient}`, body `Now ${time} ${dayLabel} (was ${prevTime}${prevDate !== date ? " " + prevDayLabel : ""})`; cancelled → title `Booking cancelled · ${patient}`, body `${time} ${dayLabel} was cancelled. That time is free.` `dayLabel` = "today" / "tomorrow" / "Tue 9 Dec" (Africa/Cairo).
- The trigger finds the uid with `functions/dentistOf.js` against `clinics/{id}/staff`, sends with `sendClinicPush(db, clinicId, text, { event: "dentistBookingChanged", uids: [uid], channel: "alpha_bookings", data: { screen: "day", appointmentId, patientId } })`; no uid → no send.

- [ ] **Step 1: Write the failing test** `functions/test-dentistBookingPush.js` covering: new booking today → added; drag to same slot ("21:30" vs "09:30 PM") → null; time change → moved with prevTime; status → Cancelled → cancelled; delete → cancelled; edit of notes only → null; past date edit → null; dentist reassigned → added; text for each kind.
- [ ] **Step 2:** `npm run test:dentist-booking-push` → FAIL.
- [ ] **Step 3:** Implement; `npm run gen:notify-catalog`.
- [ ] **Step 4:** `npm run test:dentist-booking-push && npm run test:notify` → PASS; `node -e "require('./functions/index.js')"` from `functions/` loads without error.
- [ ] **Step 5: Commit** `Booking added/moved/cancelled alert to the booking's dentist (off by default)`.

---

### Task 6: Shift reminders to the person on shift

**Files:**
- Modify: `src/lib/alerts/attendanceAlerts.ts` — `RosterRow` gains `end: string | null`; new pure `shiftRemindersDue(input)`
- Modify: `src/lib/alerts/sweep.ts` — `rosteredToday` also reads `cfg.end`; new `shiftReminders(clinicId, prefs, today, now, out)` run every tick when any of the three events is on; needs the set of people with an `active` attendance row today (`openToday`)
- Modify: `src/lib/notificationCatalog.ts` — events `shiftNotClockedIn`, `shiftEndingSoon`, `forgotClockOut` (group `clinic`, roles all five, `rolesFixed`, off by default)
- Test: `tests/attendanceAlerts.test.mts`

**Interfaces:**
- Produces: `shiftRemindersDue(input: { roster: RosterRow[]; punched: Set<string>; open: Set<string>; minutesNow: number; on: { notClockedIn: boolean; endingSoon: boolean; forgot: boolean } }): { event: "shiftNotClockedIn"|"shiftEndingSoon"|"forgotClockOut"; uid: string; title: string; body: string }[]`
  - notClockedIn: not punched, `minutesNow >= start + 5` and `< start + 60`. Title `Your shift started at ${start12}`, body `You haven't clocked in yet.`
  - endingSoon: in `open`, `end - 10 <= minutesNow < end`. Title `Your shift ends at ${end12}`, body `Clock out before you leave.`
  - forgot: in `open`, `minutesNow >= end + 30`. Title `You're still clocked in`, body `Your shift ended at ${end12}. Clock out now or tell the desk.`
  - Missing start or end → that reminder skipped. Sweep sends each with `uids: [uid]`, once-key `${event}_${uid}_${today}`, `data: { screen: "me" }`.

- [ ] **Step 1: Write the failing test** with a roster 10:00–18:00: 10:04 nothing; 10:05 notClockedIn; 11:00 nothing (window closed); punched → none; 17:50 open → endingSoon; 18:30 open → forgot; no end → no endingSoon/forgot; `on` flags respected.
- [ ] **Step 2:** `npm run test:attendance-alerts` → FAIL.
- [ ] **Step 3:** Implement; `npm run gen:notify-catalog`.
- [ ] **Step 4:** `npm run test:attendance-alerts && npm run test:notify` → PASS.
- [ ] **Step 5: Commit** `Shift reminders to the person: not clocked in, shift ending, forgot to clock out (off by default)`.

---

### Task 7: Phone alert groups + saved language

**Files:**
- Modify: `src/lib/notificationCatalog.ts` — `PHONE_ALERT_GROUPS` and `withPhoneGroupMute`
- Modify: `src/context/LanguageContext.tsx:914` — after `localStorage.setItem`, best-effort `updateDoc(doc(db, "users", uid), { language: newLang })` when signed in (errors swallowed)
- Test: `tests/notifications.test.mts`

**Interfaces:**
- Produces: `PHONE_ALERT_GROUPS: readonly { id: "patient"|"booking"|"lab"|"notes"|"clock"|"discount"; events: readonly string[] }[]` =
  patient → `patientArrived`, `dentistPatientWaiting`; booking → `dentistBookingChanged`; lab → `dentistLabCaseBack`, `dentistLabCaseLate`; notes → `callReminderDue`; clock → `shiftNotClockedIn`, `shiftEndingSoon`, `forgotClockOut`; discount → `[]` (filled by part W7).
- Produces: `withPhoneGroupMute(current: string[], group: PhoneAlertGroupId, off: boolean): string[]` — applies `withMute` for each event of the group; the phone writes the result to `users/{uid}.notificationMutes[clinicId]` (same field the website's personal mutes use, so both agree).

- [ ] **Step 1: Write the failing test**: every event id in `PHONE_ALERT_GROUPS` exists in the catalogue; muting "lab" adds both lab ids and keeps unrelated mutes; unmuting removes only that group's ids; result sorted.
- [ ] **Step 2:** `npm run test:notify` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run test:notify && npx tsc --noEmit -p .` → PASS.
- [ ] **Step 5: Commit** `Phone alert groups on the personal mute list; language saved on the user`.

---

### Task 8: "My month" route for the signed-in person

**Files:**
- Create: `src/app/api/me/attendance-month/route.ts` (GET)
- Test: `tests/meAttendanceMonthRoute.test.mts` (emulator, pattern of `tests/punchAlertRoute.test.mts`); package.json `"test:me-month-route"`

**Interfaces:**
- `GET /api/me/attendance-month?clinicId=<id>&month=YYYY-MM` with the Firebase ID token. Auth via `requireStaffUser(request, clinicId)`. Reads only the caller's own staff row and attendance rows, builds `buildAttendanceSheet(...)`, returns `{ ok: true, month, daysWorked, workedMinutes, lateMinutes, openShifts, pay: null }`. `pay` stays null until part W8. Bad month → 400; not staff of that clinic → 403.

- [ ] **Step 1: Write the failing route test**: Sohila gets her own figures for 2026-11; a request naming another clinic → 403; `month=2026-13` → 400; Faten's rows never counted in Sohila's answer; `pay` is null.
- [ ] **Step 2:** `FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:me-month-route` → FAIL (404).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again → PASS; `npm run test:attendance-sheet` → PASS.
- [ ] **Step 5: Commit** `GET /api/me/attendance-month: a person's own month for the phone app`.

---

### Task 9: Clock in / out route with the distance checked on the server

**Files:**
- Create: `src/app/api/attendance/punch/route.ts` (POST)
- Test: `tests/attendancePunchRoute.test.mts` (emulator); package.json `"test:punch-route"`

**Interfaces:**
- `POST /api/attendance/punch` body `{ clinicId, type: "in"|"out", lat?, lng?, accuracy?, deviceId? }`. Same rules as the website page (`src/app/(dashboard)/attendance/page.tsx:690-830`), on the server: clinic `checks` from settings; device check via `isDeviceRefused` (first punch registers `registeredDeviceId`); location via `readAttendanceSites` + `judgeSites`; refusals logged the same way the page logs them (`punchRefusalLog`). Writes the same attendance document fields as the page (`userId, userName, staffId, date (clinic day), checkIn, checkOut:null, durationMinutes:0, status:"active"` + `punchBranchFields`/distance fields; out: `checkOut, durationMinutes, status:"completed"`), then raises the existing punch alert exactly as `notifyPunch` does. Returns `{ ok: true, type, attendanceId, place }` or `{ ok: false, reason: "outside"|"wrongDevice"|"noLocationSet"|"alreadyIn"|"notIn", distance?, radius? }` with status 409/403.

- [ ] **Step 1: Write the failing route test**: in at 20 m → ok + active row; second in → alreadyIn; out → completed with duration; 400 m away → outside (row not written, refusal logged); other device after registration → wrongDevice; clinic with location check off → ok without coordinates.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement, reusing the existing pure helpers (no copy of geofence maths).
- [ ] **Step 4:** run → PASS; `npm run test:attendance-sites && npm run test:attendance-refusal && npm run test:punch-alert-route` → PASS.
- [ ] **Step 5: Commit** `POST /api/attendance/punch: clock in/out with the server checking the distance (phone app)`.

---

### Task 10: "Moved from" on manual edits and calendar drags (W11)

**Files:**
- Create: `src/lib/movedFrom.ts`
- Modify: `src/lib/bookingService.ts` — `updateBooking` payload (near :295) and `updateBookingTime` (:531) spread `movedFromFields(prev, nextDate, nextTime, "desk")`
- Test: `tests/movedFrom.test.mts`; package.json `"test:moved-from"`

**Interfaces:**
- Produces: `movedFromFields(prev: { date?: unknown; time?: unknown }, nextDate: string, nextTime: string, via: "desk"|"drag"): {} | { previousDate: string; previousTime: string; rescheduledAt: Date; rescheduledVia: string }` — empty object when date and time are unchanged after `normalizeDateKey`/`normalizeTimeKey`; same field names the bot already writes (`src/lib/publicBooking.ts:456-462`).

- [ ] **Step 1: Write the failing test**: same slot in two spellings → `{}`; time change → previousTime is the OLD normalised time; date change → previousDate old; empty prev → `{}`.
- [ ] **Step 2:** `npm run test:moved-from` → FAIL.
- [ ] **Step 3:** Implement and wire into both functions (`updateBookingTime` uses `"drag"`).
- [ ] **Step 4:** `npm run test:moved-from && npm run test:autosave && npm run test:drag-time` → PASS.
- [ ] **Step 5: Commit** `Bookings remember the time they moved from (desk edits and drags)`.

---

### Task 11: Whole-branch check

- [ ] **Step 1:** `npx tsc --noEmit -p . && npm run lint` → clean.
- [ ] **Step 2:** Run every suite touched: `test:notify test:lab test:calls test:dentist-of test:dentist-booking-push test:attendance-alerts test:attendance-sheet test:attendance-sites test:attendance-refusal test:moved-from test:autosave test:drag-time` and the three emulator route tests → all PASS.
- [ ] **Step 2b:** Confirm `functions/notificationCatalog.js` equals fresh `npm run gen:notify-catalog` output (git diff empty after regenerating).
- [ ] **Step 3:** `npm run build` → succeeds.
- [ ] **Step 4:** Update the spec's W1 lines to match what was built (group mutes use `notificationMutes`; dentist alerts are their own events; website clock-in page unchanged for now). Commit `Spec: W1 as built`.
- [ ] **Step 5:** Report to the owner, in plain words: what changed for live clinics (only the lab-back fix and the corrected text), what is new but off, and that pushing also deploys Cloud Functions (new `onDentistBookingChanged`). Ask before any push.
