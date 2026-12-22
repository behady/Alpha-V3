# Dentist app, part 2: Today, acting — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (owner's standing rule since 2026-12-16: no subagents, everything in the session). Steps use checkbox (`- [ ]`) syntax.

**Goal:** From the phone a dentist can press Start and Done, write (and fix) their own visit-note lines, see and close the follow-up notes due today, look at any day, and clock in and out.

**Architecture:** The phone reads live from Firestore and writes only through website routes with `Authorization: Bearer <ID token>`. One new route is added (`/api/appointments/status`); the others exist (`note-lines`, `call-reminders`, `attendance/punch`). Every decision is a pure function in `apps/staff/src/logic/*.ts` or a shared `src/lib` file, tested from the repo root with `tsx`.

**Tech Stack:** Expo SDK 58, Expo Router, Firebase JS 13, `expo-location` and `expo-application` (new, native), Next.js route handlers on the Admin SDK.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` (§2, §4 Today and Me, §5.1, §7, §8, W1, W2). Roadmap: `2026-12-16-dentist-app-roadmap.md`, part 2. Prototype: `apps/staff/design/prototype/Main.dc.html`, `Me.dc.html`.

## Global Constraints

- Looks exactly like the prototype: sizes, colours, wording value for value; every difference fixed or listed in `apps/staff/design/differences.md`.
- The website only gains things. The website's own Start / Done keeps writing from the browser; nothing a live clinic uses changes.
- No write goes from the phone to Firestore. A failed save keeps what was typed, says "Not saved · no internet" (or the server's reason) and the button becomes "Try again". Nothing is queued.
- A new route that writes live data needs the owner's yes before the push.
- English + Arabic, Western digits, 12-hour clock. No regex lookbehind. No real patient data in the repo.
- A control that does nothing is not drawn.

## Rulings made while planning

1. **Done = "Checking Out"**, as on the website's dentist home ("Done — to the desk"); the desk completes the visit. Start = "In Chair".
2. **The status route also tells the insurance approval** (the website's browser does this after its own write): server-side, by calling the existing claims PATCH handler with the caller's own token. Its failure never fails the status change; the answer says `insurance: "ok" | "failed" | "none"`.
3. **Editing and deleting an own line** has no prototype screen (the spec requires it, §5.1): with the note open, a small pencil sits on each line the signed-in person wrote; it opens the same sheet filled in, with "Delete this line". Listed in differences.
4. **The bell (new follow-up note)** on the visit note belongs with follow-up notes, part 6. Part 2 has the "My notes · due" card, its rows, and a note sheet with **Call** (phone dialer) and **Done** (with an optional line). "Call again", "Book", "Open patient file" and "See all notes" come with parts 6, 6, 3 and 7.
5. **The microphone button** on the note sheet is left out: the phone keyboard has its own. Listed in differences.
6. **Pick a day** in the prototype only says "a calendar opens"; the app opens the prototype's own calendar sheet (the one it draws for notes) and shows that day's list like Tomorrow (no big card, no Start).
7. **Reminder bar and Me dot** follow the person's own shift for today (`staff.attendanceSchedule[weekday]`): "not clocked in" from shift start to shift end with no punch today; "ends in N minutes" in the last 10 minutes while clocked in; after the end, "Your shift ended at 6:00 PM · you're still clocked in". No shift today: no bar, no dot.
8. **Phone id for the clinic's phone lock:** Android's own id (`expo-application`), prefixed `andr_`; a stored random id elsewhere. A dentist who already clocked in from the website on the same phone is a "new phone" to the lock: the owner resets it once on the Team page. Told to the owner.
9. **"32 m from the clinic ✓ · inside the 100 m circle":** the punch route's answer gains `distance` and `radius` (add only).

## Review Focus

1. Two taps on Start, or Start on two phones: one status change, never two history lines. (Task 1 route test.)
2. Done pressed on a booking the desk already completed or cancelled: refused with the real stage, the card redraws from live data. (Task 1.)
3. A save with no signal: text kept, "Try again" works when the signal is back. (Task 3 logic test + Playwright offline.)
4. A shift that crosses midnight or has no end: no wrong "ends in" bar. (Task 7 logic test.)
5. A note for my role at another branch must not show as mine. (Task 5 uses the website's own `isMine`; test with a branch.)

---

### Task 1: Website — the status route (SENSITIVE: owner's yes before push)

**Files:**
- Create: `src/lib/appointmentStatusChange.ts`, `src/app/api/appointments/status/route.ts`
- Modify: `src/app/api/attendance/punch/route.ts` (answer gains `distance`, `radius`), `package.json` (2 scripts), `.github/workflows/ci.yml` only if the unit job lists files by hand
- Test: `tests/appointmentStatusChange.test.mts`, `tests/appointmentStatusRoute.test.mts`, `tests/attendancePunchRoute.test.mts` (two assertions)

**Interfaces — Produces:**
```ts
// src/lib/appointmentStatusChange.ts (pure)
export type ChairStatus = "In Chair" | "Checking Out";
export function judgeStatusChange(current: unknown, next: unknown):
  | { ok: true; noop: boolean; next: ChairStatus }
  | { ok: false; reason: "badStatus" | "wrongStage"; current: string };
// In Chair from Scheduled|Confirmed|Delayed|Checked In|Late|Pending|Arrived; Checking Out from In Chair|Seated.
// Already at `next` (after normalizeAppointmentStatus) → ok, noop.
export function statusChangeFields(next: ChairStatus, appointment: Record<string, unknown>, by: string, now: Date):
  { status: ChairStatus; modifiedBy: string; statusHistoryEntry: { status: ChairStatus; timestamp: Date; modifiedBy: string }; stampCheckOut: boolean };
```
`POST /api/appointments/status { clinicId, appointmentId, status }` → `200 { ok:true, status, changed:boolean, insurance }` · `400 badStatus` · `403` (no `access.appointments`, or `branch_forbidden`) · `404 notFound` · `409 { ok:false, reason:"wrongStage", current }`.
Gate and signature exactly as `note-lines` (requireStaffUser, `access.appointments`, `assertRowBranchAllowed`, name from the clinic's staff row). One transaction: re-read, judge, write `status`, `modifiedBy`, `updatedAt`, `statusHistory: arrayUnion(entry)`, `checkOutTime` when stamping, and a history row (`area:"appointment"`, `via:"appointments/status"`).

- [ ] Step 1: unit test — every allowed and refused transition, noop, legacy names, `stampCheckOut` only without a `checkOutTime`. Run: FAIL (module missing).
- [ ] Step 2: write `appointmentStatusChange.ts`. Run: PASS.
- [ ] Step 3: route test on the emulator (template `tests/noteLinesRoute.test.mts`): dentist starts (status, history entry, `modifiedBy` = staff-row name); second Start → `changed:false`, still ONE entry; Done stamps `checkOutTime`; Done on "Completed" → 409 with `current`; assistant without `access.appointments` → 403; other clinic → 403; other branch → 403; unknown id → 404; a booking linked to an approval → the line becomes Completed with this dentist. Run: FAIL.
- [ ] Step 4: write the route. Run: PASS.
- [ ] Step 5: punch route answer + its two assertions. Run `npm run test:punch-route`: PASS.
- [ ] Step 6: root `npx tsc --noEmit`, lint baseline, commit.

### Task 2: App — calling the website, the toast, the local test harness

**Files:**
- Create: `apps/staff/src/logic/api.ts`, `apps/staff/src/data/api.ts`, `apps/staff/src/ui/Toast.tsx`, `scripts/staff-app-api-emulator.mts`
- Modify: `apps/staff/src/app/_layout.tsx` (toast host), `apps/staff/src/logic/strings.ts`, `apps/staff/README.md`
- Test: `tests/staffApp/api.test.mts`

**Interfaces — Produces:**
```ts
// logic/api.ts (pure)
export type ApiResult<T> = { ok: true; data: T } | { ok: false; kind: "offline" | "refused" | "failed"; reason: string; status: number; data: Record<string, unknown> };
export function readApiAnswer<T>(status: number, body: unknown): ApiResult<T>;      // ok only for 2xx with ok !== false
export function offlineResult<T>(): ApiResult<T>;
export function saveErrorText(result: ApiResult<unknown>, lang: Lang): string;      // "Not saved · no internet" | reason wording | "Not saved · try again"
// data/api.ts
export const API_BASE: string;                                                       // EXPO_PUBLIC_API_BASE ?? "https://alphadental.app"
export async function callApi<T>(path: string, body: Record<string, unknown>): Promise<ApiResult<T>>; // POST, fresh ID token, 20 s timeout
// ui/Toast.tsx
export function ToastHost(): JSX.Element; export function say(text: string): void;   // prototype toast, 2.8 s, bottom 92
```
`scripts/staff-app-api-emulator.mts`: a node http server (port 3096) that maps `POST /api/appointments/status|note-lines`, `/api/call-reminders`, `/api/attendance/punch` to the real route handlers, with CORS headers; refuses to start unless both emulator hosts are set and the project is `demo-alpha`.

- [ ] Steps: test `readApiAnswer` / `saveErrorText` first (FAIL → PASS); write `data/api.ts`, Toast, harness; `apps/staff` tsc.

### Task 3: Start and Done

**Files:** Modify `apps/staff/src/logic/today.ts`, `ui/HeroCard.tsx`, `ui/Scenes.tsx` (leaving scene if missing), `app/(tabs)/index.tsx`, `logic/strings.ts`. Test: `tests/staffApp/today.test.mts`.

**Interfaces — Produces:**
```ts
export function mainAction(stage: Stage): { next: "In Chair" | "Checking Out"; labelKey: "today.start" | "today.done" } | null;
// booked, waiting, late → Start; chair → "Done — to the desk"; leaving, done, noShow → null
```
The big card keeps a patient who is "leaving" for 1.9 s after a Done pressed on this phone (prototype), then lets the next one in and says "{name} sent to the desk — visit saved". While saving, the button shows the spinner and takes no second tap. Refused or failed: the button reads "Try again" and the reason sits under it.

- [ ] Steps: `mainAction` test (FAIL → PASS); button (56 high, radius 16, `#FACC15`, ink `#1A1206`, 16/600) in the prototype's place under the note; wire `callApi("/api/appointments/status")`.

### Task 4: Visit-note lines

**Files:** Create `apps/staff/src/ui/NoteSheet.tsx`. Modify `logic/card.ts` (`shown[].mine`), `ui/NoteBox.tsx` (pencil 44×44 radius 12; own-line pencil when open), `ui/Icon.tsx`, strings. Test: `tests/staffApp/card.test.mts`.

`noteView(row, open, now, lang, uid)` marks `mine` when `line.uid === uid` and the line is a person's (not legacy, not system). Sheet: title "Note for {name}", "Signed automatically: {me} · now", 4-row box "What should the next person know?", yellow "Save note" (56). Empty text on add just closes. Edit mode: title "Edit your note", "Delete this line" (red text button, asks once). Calls `/api/appointments/note-lines` `add | edit | delete`; success toast "Note saved · signed {name}".

### Task 5: My notes · due

**Files:** Create `apps/staff/src/logic/notes.ts`, `data/useMyNotes.ts`, `ui/DueCard.tsx`, `ui/DueNoteSheet.tsx`. Modify `apps/staff/shared-libs.json` (+ `src/lib/callReminders.ts`), `data/SessionProvider.tsx` + `logic/access.ts` (staff row also gives `branchIds`, `attendanceSchedule`), `app/(tabs)/index.tsx`, strings. Test: `tests/staffApp/notes.test.mts`.

**Interfaces — Produces:**
```ts
export function dueNotes(rows: CallReminder[], me: NoteViewer, todayYmd: string): CallReminder[];           // isMine + dueOnCard
export function dueHeader(due: CallReminder[], todayYmd: string, lang: Lang): { count: string; late: string | null; aria: string };
export function dueRowView(r: CallReminder, todayYmd: string, lang: Lang): { patient: string; reason: string; isCall: boolean; when: string; whenInk: string; iconBg: string; iconInk: string; late: boolean };
```
Listener: `call_reminders where status == "open"` (the website's own query). Card and rows value for value from Main.dc.html lines 63–67. Sheet: kind chip, "Call {name}" / name, reason box, previous-call box, black "Call" (opens `tel:`; hidden without a phone), "Done" → a line box + "Save" → `/api/call-reminders` `{action:"done", id, note}`.

### Task 6: Pick a day

**Files:** Create `apps/staff/src/logic/calendar.ts`, `ui/CalendarSheet.tsx`. Modify `app/(tabs)/index.tsx`, `ui/Icon.tsx`, strings. Test: `tests/staffApp/calendar.test.mts`.

```ts
export function monthGrid(year: number, month0: number, todayYmd: string, pickedYmd: string | null, range: { min: string; max: string }): Array<Array<{ ymd: string; label: string; off: boolean; today: boolean; picked: boolean } | null>>; // weeks start Sunday
export function quickDays(todayYmd: string): Array<{ key: "today" | "tomorrow" | "week" | "twoWeeks"; ymd: string }>;
```
Range: 60 days back to 120 days ahead. Done picks; the header shows that day; Today / Tomorrow in the switch return.

### Task 7: Clock in and out

**Files:** Create `apps/staff/src/logic/clock.ts`, `data/useMyClock.ts`, `data/punch.ts` (+ `punch.native.ts` if needed), `ui/ClockCard.tsx`, `ui/RemindBar.tsx`. Modify `apps/staff/package.json` (`expo-location`, `expo-application`), `app.config.ts` (location permission wording), `shared-libs.json` (+ `src/lib/attendanceChecks.ts`), `app/(tabs)/me.tsx`, `app/(tabs)/index.tsx`, `ui/TabBar.tsx` (orange dot), strings. Test: `tests/staffApp/clock.test.mts`.

**Interfaces — Produces:**
```ts
export type Shift = { start: number | null; end: number | null };                    // minutes from midnight
export function shiftToday(schedule: unknown, weekday: number): Shift | null;        // attendanceSchedule[weekday].active
export function remindOf(input: { shift: Shift | null; minutesNow: number; clockedIn: boolean; punchedToday: boolean }): null | { kind: "in" | "out" | "over"; minutes: number; at: number };
export function clockCard(input: { open: { checkInMs: number; distanceM: number | null } | null; lastOutMs: number | null; workedTodayMin: number; shift: Shift | null; busy: boolean; now: number }, lang: Lang): { title: string; sub: string; worked: string; button: string; dot: string; warn: boolean };
export function hm(minutes: number, lang: Lang): string;                             // "4 h 12 m" | "12 m"
export function punchRefusalText(reason: string, data: Record<string, unknown>, lang: Lang): string;
```
Listeners: `attendance where userId == uid, status == "active"` and `attendance where userId == uid, date == today`; `settings/clinic_info` once for the two switches. Location is asked only when the clinic checks it; high accuracy, 15 s. Card value for value from Me.dc.html lines 31–40.

### Task 8: Check, list, build

- [ ] Seed: c-one gains a shift for ali today, three notes (one late call, one today with a time, one for the desk), an approval-free day; harness on. Playwright at 390×844 beside the prototype boards: Start → chair → Done → leaving → next; note add / edit / delete; due card open and closed; Done on a note; calendar; clock in refused outside, accepted inside (Playwright geolocation), clock out; reminder bar; offline save.
- [ ] `apps/staff/design/differences.md` updated; README; `npm run test:staff-app` + `test:staff-shared`; root tsc; lint baseline; `expo export --platform android` without the local config files.
- [ ] Self-review of the whole branch against this plan and the spec; one fix pass.
- [ ] Ask the owner's yes for the route, push, GitHub green, merge, build the APK on GitHub, hand it over.
