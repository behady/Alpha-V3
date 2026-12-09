# Dentist app — website part 2 (signed visit-note lines) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A booking's visit note becomes a list of signed lines (`noteLines`), so a line added from the coming phone app can never be wiped by the next website save. The old `notes` text keeps working for every reader because the server rebuilds it from the lines on every line write.

**Architecture:** One pure module (`src/lib/noteLines.ts`) owns the shape, the legacy rule, the "own line only" rule and the `notes` rebuild; the server route, the server writers and the website component all call it. Person lines are written only through `POST /api/appointments/note-lines` (transaction, author from the server's own records). Text the system writes (online booking, WhatsApp bot, AI reschedule) is a `kind:"system"` line written by the server helpers. Every website UPDATE path stops writing `notes`.

**Tech Stack:** Next.js 15 route handlers (TypeScript), Firebase Admin, client Firestore SDK for live reads, tests with `npx tsx` (plain `node:assert`), route test on the Firestore emulator.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §5.1 and §6 W2.

## Global Constraints

- Worktree `claude/dentist-web-part2` (on top of part 1). Never touch `android/` or `firestore.rules`. Never push; commit locally only.
- Never write `undefined` to Firestore: optional line keys (`editedAt`, `kind`) are omitted, not set to undefined.
- `at` / `editedAt` are numbers (ms), never Timestamps.
- No bulk backfill of live data. Old `notes` show as one virtual line "written before signing"; the first real line write stores it for real in the same transaction.
- Nobody edits or deletes another person's line, owner included. Legacy and system lines cannot be edited or deleted.
- New catalogue event `noteLineAdded`: `bell:false, push:false`, `rolesFixed`, roles `["Dentist"]`. Run `npm run gen:notify-catalog` and commit `functions/notificationCatalog.js` with it.
- The route raises the alert, so its file goes into `SOURCES` in `tests/notifications.test.mts`.
- MCP's generic `write_document` is left alone (it can still write any field).

## Review Focus

- No website update path sends `notes` any more: `bookingService` edit branch, BookingModal autosave, AppointmentSidePanel autosave, DesktopDashboard inline save and both "Delayed" saves. → Tasks 4, 5.
- Own-line only: edit/delete by another uid → 403; legacy/system → 403; owner gets no exception. → Task 3.
- Legacy migration happens once, inside the transaction, keeps the old text word for word. → Tasks 1, 3.
- `notes` rebuilt exactly: person line `Name: text`, legacy/system bare text, one per row. Online-booking screens that look for "Online Booking Request" still match (system line is bare). → Task 1.
- The alert goes only to the booking's dentist, and not when the dentist wrote the line, not for system lines, not for edits/deletes. → Task 3.
- Name and role on a line come from the server (staff row / clinic role), never the body. → Task 3.
- A NEW booking is still one text box; its first line is signed client-side by the creator (accepted for now, commented). → Task 4.

---

### Task 1: Pure note-lines module

**Files:**
- Create: `src/lib/noteLines.ts`
- Test: `tests/noteLines.test.mts`; package.json `"test:note-lines": "npx tsx tests/noteLines.test.mts"`

**Interfaces:**
- `type NoteLine = { id: string; text: string; uid: string | null; name: string; role: string; at: number; editedAt?: number; kind?: "legacy" | "system" }`
- `NOTE_LINE_MAX = 1000`, `LEGACY_LINE_ID = "legacy"`
- `cleanLineText(v: unknown): string | null` — trimmed, 1–1000 chars, else null.
- `storedLines(appt): NoteLine[]` — valid stored lines only (bad rows dropped).
- `linesOf(appt): NoteLine[]` — stored lines, or one virtual `{ id: "legacy", kind: "legacy", text: notes, uid: null, name: "", role: "" }` when none are stored and `notes` is non-empty.
- `lineText(line)`, `notesFromLines(lines): string` — person `Name: text`, legacy/system bare, joined by `\n`.
- `personLine(...)`, `systemLine(text, at, id?)` (name "System", role "system", uid null).
- `canChangeLine(line, uid): boolean` — a person line whose `uid` is the caller's.
- `applyLineChange(appt, change)` → `{ ok: true; lines; line? } | { ok: false; reason: "notFound" | "notYours" | "locked" }` for add / edit / delete; always starts from `linesOf` (so the legacy line is stored for real).
- `noteFields(lines): { noteLines; notes }` — the two fields to write; no `undefined` anywhere.
- `newBookingNoteFields(text, author, at, id)` — `{ notes: "" }` or `{ notes, noteLines: [one signed line] }`.
- `withSystemLine(appt, text, at, id)` — `noteFields` after appending a system line.
- `makeLineId()`.

- [ ] **Step 1: Write the failing test**: legacy virtual line; empty notes → []; rebuild format; add materialises legacy; edit own → text + editedAt; edit other → notYours; edit legacy/system → locked; delete own; unknown id → notFound; text limits; no `undefined` values in `noteFields`; new-booking fields; system line bare in notes.
- [ ] **Step 2:** `npm run test:note-lines` → FAIL (module missing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run test:note-lines` → PASS.
- [ ] **Step 5: Commit** `noteLines: signed visit-note lines, one rule for legacy, own-line edits and the notes text`.

---

### Task 2: `noteLineAdded` alert in the catalogue

**Files:**
- Modify: `src/lib/notificationCatalog.ts` — event `noteLineAdded` (group `frontdesk`, roles `["Dentist"]`, `rolesFixed`, `bell:false`, `push:false`); `PHONE_ALERT_GROUPS` "notes" += `noteLineAdded`.
- Regenerate: `functions/notificationCatalog.js`
- Test: `tests/notifications.test.mts` (event exists, fixed, off by default, in the notes group).

- [ ] Steps: failing test → implement → `npm run gen:notify-catalog && npm run test:notify` → commit `noteLineAdded alert (off by default), in the phone's Notes group`.

---

### Task 3: `POST /api/appointments/note-lines`

**Files:**
- Create: `src/app/api/appointments/note-lines/route.ts`
- Test: `tests/noteLinesRoute.test.mts` (emulator, pattern of `tests/attendancePunchRoute.test.mts`); package.json `"test:note-lines-route"`
- Modify: `tests/notifications.test.mts` SOURCES += the route.

**Interfaces:**
- Body `{ clinicId, appointmentId, action: "add"|"edit"|"delete", lineId?, text? }`, auth `requireStaffUser(request, clinicId)`. add needs `access.appointments` (admins pass). Name = the caller's clinic staff row name (by uid, then id), else the profile name; role = clinic role. Firestore transaction: read, `applyLineChange`, write `noteLines`, `notes`, `modifiedBy`, `updatedAt`.
- Answers: `{ ok: true, line?, lines }`; 400 bad body/text; 403 `notYours` / `locked` / no permission; 404 `notFound` (booking or line).
- After an add by someone other than the booking's dentist (`dentistUidFor` against the staff rows): `deliverClinicNotification(..., { event: "noteLineAdded", uids: [dentistUid], data: { screen: "day", appointmentId, patientId } })`, title `New note · ${patient}`, body `${name}: ${text}` cut to 140. Never fails the write.

- [ ] **Step 1: Write the failing route test**: desk adds a line on a legacy booking → two lines, legacy kept word for word, notes rebuilt, alert bell row to the dentist only; dentist adds → no new alert; dentist edits own → editedAt, notes rebuilt; dentist edits desk's line → 403 notYours; owner deletes desk's line → 403; legacy edit → 403 locked; desk deletes own → gone; text of 1001 chars → 400; other clinic → 403; unknown booking → 404; body name ignored.
- [ ] **Step 2:** run → FAIL (route missing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run → PASS; `npm run test:notify` → PASS.
- [ ] **Step 5: Commit** `POST /api/appointments/note-lines: add, edit and delete your own visit-note line`.

---

### Task 4: Every other writer of `notes`

**Files:**
- Modify: `src/lib/bookingService.ts` — edit path no longer writes `notes`; new path writes `newBookingNoteFields(...)` signed by `userCtx` (client-written on create, commented).
- Modify: `src/lib/appointmentAutosave.ts` — `QUIET_FIELDS` loses `notes`.
- Modify: `src/components/BookingModal.tsx` — `AUTOSAVE_FIELDS`, `autosaveFields`, `savedFields` lose `notes`.
- Modify: `src/components/appointments/AppointmentSidePanel.tsx` — `EDITED_FIELDS`, the inline state and the save payload lose `notes`.
- Modify: `src/components/dashboard/DesktopDashboard.tsx` — inline save, unsaved-changes check and both "Delayed" saves lose `notes`.
- Modify: `src/lib/aiPendingActions.ts` — assistant booking note → system line; reschedule: new booking carries the old lines + system line "Rescheduled from …", old booking gets a system line "Rescheduled to …" in a transaction.
- Modify: `src/lib/publicBooking.ts`, `src/app/api/public/book/route.ts` — the fixed text becomes a system line.
- Test: `tests/appointmentAutosave.test.mts` (a note is no longer an autosave field), `tests/noteLines.test.mts` (source checks: no update path sends `notes`; every server writer uses the helpers).

- [ ] Steps: failing tests → implement → `npm run test:autosave && npm run test:note-lines && npm run test:moved-from` → commit `Website saves stop writing notes; system text becomes a system line`.

---

### Task 5: `VisitNoteLines` on the website

**Files:**
- Create: `src/lib/noteLinesClient.ts` (`postNoteLine(...)` with the ID token, throws with the server's reason)
- Create: `src/components/appointments/VisitNoteLines.tsx` — lines "Mona · desk · 9:10 AM — text", "written before signing" tag, pencil/bin only on own lines, "Add a line" box; `tone: "light" | "dark"`; live from the parent's row or its own `onSnapshot` on the booking.
- Modify: `src/components/BookingModal.tsx` (existing booking, both layouts) and `src/components/appointments/booking/SlotPicker.tsx` (`notesEditor` slot), `src/components/appointments/AppointmentSidePanel.tsx`, `src/components/dashboard/DentistHome.tsx` (hero and day rows; old one-box editor removed).
- Test: `tests/dentistHome.test.mts` (source check: DentistHome writes no `notes`, uses VisitNoteLines).

- [ ] Steps: failing test → implement → `npm run test:dentist && npx tsc --noEmit -p .` → commit `Visit notes on the website are signed lines (booking pop-up, side panel, dentist home)`.

---

### Task 6: Whole-branch check

- [ ] `npx tsc --noEmit -p .`; `npx eslint` on changed files.
- [ ] `test:note-lines test:notify test:autosave test:dentist test:moved-from test:drag-time test:dentist-of test:dentist-booking-push` + emulator `test:note-lines-route` → PASS.
- [ ] `npm run gen:notify-catalog` leaves no diff.
- [ ] `npm run build` → succeeds.
- [ ] Report: commits, pass counts, every `notes` writer and what happened to it, deviations. Ask before any push (a push touching `functions/` also deploys Cloud Functions — only the generated catalogue changes there).
