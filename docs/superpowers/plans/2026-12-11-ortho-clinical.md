# Ortho Part 2 — Diagnosis, Visit Records, Booking — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The patient's Ortho tab holds a full diagnosis sheet and a per-visit log; reception books an "Ortho visit" (and emergencies) from the normal booking pop-up on the orthodontist's days; one tap prepares the next visit.

**Architecture:** Two new server-written collections (`ortho_files`, `ortho_visits`) behind one new route `POST /api/ortho/clinical`; pure helpers in `src/lib/ortho/` carry the rules and the tests; the UI is new sections inside the existing patient Ortho tab plus two optional fields on appointments and two on staff. Everything is gated on the existing `orthoPlans` switch.

**Tech Stack:** Next.js App Router, TypeScript, Firebase Admin / Firestore (database "default"), Firebase Storage, node:assert tests via `npx tsx`, emulator suites via `npx firebase-tools@13 emulators:exec --only firestore`.

**Spec:** `docs/superpowers/specs/2026-12-11-ortho-clinical-design.md`

## Global Constraints

- Work only in the worktree `…/.claude/worktrees/ortho-module-05558d`, branch `claude/ortho-module-05558d`. Never touch `android/`. Never push.
- Gate: `hasFeature(clinic, "orthoPlans")`. Switch off = no new UI, no new reads, route answers 403 `{ ok:false, reason:"MODULE_OFF" }` (same body as `/api/ortho`).
- No existing document is modified by a migration or a read. `ortho_cases` (old page) is read-only here. `ortho_plans` and all Part 1 money code keep their behaviour.
- New appointment fields `visitType: "ortho"` and `orthoEmergency: true` are written ONLY when set; never write `undefined` (Firestore rejects it) and never write `false`/`null` onto ordinary bookings.
- New staff fields `doesOrtho: true|false`, `orthoDays: number[]` (0 = Sunday … 6 = Saturday).
- Writers of clinical ortho data: caller's staff doc passes `isDentistStaff` (`src/lib/staffRoles.ts`) OR role is Owner/Admin. Remove-visit: Owner/Admin only.
- Every label bilingual (English + Arabic) following the patterns in `src/components/ortho/orthoUi.tsx`; body text ≥ 14px; colours from tokens (`--ortho*`, `--accent-ink`; never accent as text colour). Must work at 375px width.
- The repo stores CRLF: keep each file's existing endings. Commit messages plain English starting `Ortho:`, ending with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Pure modules import nothing from React, Firebase or Next.
- Each new test script gets an npm script and a step in `.github/workflows/ci.yml` beside the other ortho steps.

## Review Focus

1. An appointment saved without choosing "Ortho visit" must be byte-identical to today's (no new keys). Test in Task 8.
2. A dentist with no ortho days ticked, or `orthoDays` missing/garbage, must still be bookable on every clinic working day. Test in Task 2.
3. A photo path from another clinic, another patient or another visit must be refused by the route. Test in Task 3.
4. An assistant with `clinical.edit` (not a dentist) must be refused by the route; a browser write to either collection must be denied by rules. Tests in Task 3.
5. The next-visit date must never land on a clinic off day or a non-ortho day, including across a month/year end. Test in Task 2.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/ortho/clinical.ts` (new) | Types `OrthoFile`, `OrthoVisit`; fixed lists (stages, done-items, appliances, wires); `cleanOrthoFile`, `cleanOrthoVisit`, `orthoFileFromDoc`, `orthoVisitFromDoc`, labels |
| `src/lib/ortho/orthoDays.ts` (new) | `normalizeOrthoDays`, `isOrthoBookable`, `nextOrthoVisitDate` |
| `src/lib/ortho/clinicalPhotos.ts` (new) | `acceptOrthoPhoto` + folder helpers (wraps `storagePaths`) |
| `src/lib/storagePaths.ts` (modify) | `orthoVisitPhotoFolder/Path`, `orthoFilePhotoFolder/Path` |
| `src/app/api/ortho/clinical/route.ts` (new) | The server door |
| `src/lib/orthoClinicalApi.ts` (new) | Browser client for the door |
| `src/components/ortho/usePatientOrthoClinical.ts` (new) | Live read of the file + visits (+ old `ortho_cases` doc) |
| `src/components/ortho/OrthoDiagnosisSection.tsx` (new) | Diagnosis sheet |
| `src/components/ortho/OrthoVisitsSection.tsx`, `OrthoVisitForm.tsx`, `OrthoPhotos.tsx`, `OrthoOldRecord.tsx` (new) | Visits list, record form, photo strip, old record block |
| `src/app/(dashboard)/patients/[id]/page.tsx` (modify) | Tab visibility + mounting the sections |
| `src/app/(dashboard)/team/OrthoPaySection.tsx`, `team/page.tsx` (modify) | "Does ortho" + ortho days |
| `src/components/BookingModal.tsx`, `appointments/booking/AvailabilityPicker.tsx`, `SlotPicker`, `src/lib/bookingService.ts`, `src/lib/bookingSlots.ts` (modify) | Ortho visit choice, emergency, day limit, save |
| `src/lib/ortho/visitTag.ts` (new) + dashboard views (modify) | "Ortho" / "Emergency" tags |
| `firestore.rules`, `src/lib/permissions.ts` (modify) | Deny browser writes to the two collections |

---

### Task 1: Pure clinical model

**Files:** Create `src/lib/ortho/clinical.ts`, `tests/orthoClinical.test.mts`; modify `package.json` (`test:ortho-clinical`), `.github/workflows/ci.yml`.

**Interfaces — Produces:**
```ts
export const ORTHO_STAGES = ["records","fitting","active","retention","finished"] as const;
export type OrthoStage = (typeof ORTHO_STAGES)[number];
export const ORTHO_APPLIANCES = ["fixed","aligners","removable","functional","retainer"] as const;
export const ORTHO_DONE = ["records","separators","bonding","wire_change","wire_adjust","bracket_repair","elastics","power_chain","ipr","trays_given","debond","retainer_fit","retainer_check","other"] as const;
export const ORTHO_WIRES: readonly string[]; // common sizes, e.g. "0.012 NiTi" … "0.019x0.025 SS"
export type OrthoPhoto = { url: string; path: string; addedAt: string; addedBy: string };
export const ORTHO_FILE_MAX_PHOTOS = 24; export const ORTHO_VISIT_MAX_PHOTOS = 6;
export type OrthoCeph = { sna: number|null; snb: number|null; anb: number|null; impa: number|null; other: string };
export type OrthoFile = { patientId: string; patientName: string; findings: OrthoClinicalFindings; ceph: OrthoCeph;
  problemList: string; plan: string; extraction: "extraction"|"non_extraction"|""; extractionTeeth: string;
  appliance: (typeof ORTHO_APPLIANCES)[number] | ""; expectedMonths: number|null; stage: OrthoStage; currentTray: number|null;
  doctorId: string; doctorName: string; photos: OrthoPhoto[]; updatedAt?: string; updatedByName?: string };
export type OrthoVisit = { id: string; patientId: string; caseId: string; appointmentId: string; date: string; // YYYY-MM-DD
  doctorId: string; doctorName: string; emergency: boolean; done: string[]; wireUpper: string; wireLower: string;
  traysFrom: number|null; traysTo: number|null; note: string; nextStep: string; photos: OrthoPhoto[];
  removed: boolean; createdByName: string; updatedByName: string; createdAt?: string; updatedAt?: string };
/** Input from the browser → the fields the server may store. Unknown keys dropped, strings trimmed and capped (note/plan/problemList 4000, others 200), numbers finite or null, enums else "". Never returns undefined values. */
export function cleanOrthoFileInput(raw: unknown): Omit<OrthoFile,"patientId"|"patientName"|"doctorId"|"doctorName"|"photos"|"updatedAt"|"updatedByName">;
export function cleanOrthoVisitInput(raw: unknown): { ok: true; visit: Pick<OrthoVisit,"date"|"emergency"|"done"|"wireUpper"|"wireLower"|"traysFrom"|"traysTo"|"note"|"nextStep"> } | { ok: false; error: string };
export function orthoFileFromDoc(patientId: string, data: Record<string, unknown> | undefined): OrthoFile; // missing doc → EMPTY file, stage "records"
export function orthoVisitFromDoc(id: string, data: Record<string, unknown>): OrthoVisit;
export function sortOrthoVisits(v: OrthoVisit[]): OrthoVisit[]; // newest date first, then createdAt; removed ones excluded
export function orthoStageLabel(s: OrthoStage, ar: boolean): string;
export function orthoDoneLabel(id: string, ar: boolean): string;
export function orthoApplianceLabel(id: string, ar: boolean): string;
```
Consumes `OrthoClinicalFindings`, `EMPTY_FINDINGS` from `src/lib/orthoAi.ts`. Findings are cleaned by a `cleanFindings(raw)` in this file that keeps only that type's keys with its enum values.

- [ ] **Step 1: Write the failing tests** in `tests/orthoClinical.test.mts` (style of `tests/orthoPaymentMessage.test.mts`). Assertions: `cleanOrthoVisitInput` refuses a bad date (`"2026-13-40"`, `""`) and an empty visit (no done, no wires, no trays, no note); keeps only ids in `ORTHO_DONE` and de-duplicates; `traysFrom > traysTo` is refused; a 5000-char note is cut to 4000; `emergency` is strictly boolean; no returned value is `undefined` at any depth (walk the object). `cleanOrthoFileInput` drops unknown keys, turns `"abc"` overjet into `null`, keeps `-2` (reverse overjet), unknown `stage` → `"records"`, `expectedMonths` 0/negative/>120 → `null`. `orthoFileFromDoc(pid, undefined)` deep-equals an empty file. `sortOrthoVisits` orders by date desc and hides `removed`. Every `ORTHO_STAGES`/`ORTHO_DONE`/`ORTHO_APPLIANCES` id has a non-empty label in both languages.
- [ ] **Step 2:** Run `npx tsx tests/orthoClinical.test.mts` — expect failure (module missing).
- [ ] **Step 3:** Implement `src/lib/ortho/clinical.ts` to the signatures above.
- [ ] **Step 4:** Run the test — all pass. `npx tsc --noEmit -p .` — exit 0.
- [ ] **Step 5:** Add script + CI step; commit `Ortho: clinical model for the diagnosis sheet and visit records`.

### Task 2: Ortho days and next-visit date (pure)

**Files:** Create `src/lib/ortho/orthoDays.ts`, `tests/orthoDays.test.mts`; script `test:ortho-days`; CI step.

**Interfaces — Produces:**
```ts
export function normalizeOrthoDays(raw: unknown): number[]; // unique ints 0..6 sorted; anything else → []
export function weekdayOf(ymd: string): number; // 0 = Sunday, computed in UTC from the Y-M-D parts (no timezone drift)
/** May an ortho visit be offered on this date? emergency → any day that is not a clinic off day. Otherwise also needs the weekday in orthoDays; an empty list means every day. */
export function isOrthoBookable(args: { date: string; orthoDays: readonly number[]; clinicOffDays: readonly string[]; emergency: boolean }): boolean;
/** First bookable date on or after `from` + `gapDays` (default 28); searches at most 60 days ahead, then returns from+gapDays. */
export function nextOrthoVisitDate(args: { from: string; orthoDays: readonly number[]; clinicOffDays: readonly string[]; gapDays?: number }): string;
```
Consumes `isClinicOffDay(dateKey, offDays)` from `src/lib/bookingSlots.ts` (read it first: `offDays` there is the clinic schedule's weekday-name list; match its real type and pass it through unchanged).

- [ ] **Step 1: Failing tests:** `normalizeOrthoDays([6,"2",2,9,-1,1.5,null])` → `[2,6]`; `normalizeOrthoDays("x")` → `[]`. `weekdayOf("2026-12-11")` → `5` (Friday). `isOrthoBookable`: Saturday-only dentist → a Saturday true, a Sunday false, the same Sunday with `emergency:true` true, a clinic off day false even for an emergency, empty `orthoDays` true on any working day. `nextOrthoVisitDate({from:"2026-12-05", orthoDays:[6], …})` → `"2027-01-02"` (crosses the year, a Saturday); when that Saturday is a clinic off day the result is the next Saturday; with `orthoDays: []` and no off days → `"2027-01-02"` (exactly +28).
- [ ] **Step 2:** Run — fails. **Step 3:** Implement. **Step 4:** Run — passes; tsc clean.
- [ ] **Step 5:** Script + CI; commit `Ortho: which days an ortho visit can be booked, and the next-visit date`.

### Task 3: The server door, photo paths, rules

**Files:** Create `src/app/api/ortho/clinical/route.ts`, `src/lib/ortho/clinicalPhotos.ts`, `tests/orthoClinicalRoute.test.mts`; modify `src/lib/storagePaths.ts`, `firestore.rules`, `src/lib/permissions.ts`, `tests/firestore.rules.test.mjs`, `tests/permissions.test.mts` if it enumerates the exclusion list; script `test:ortho-clinical-route` (run inside the Firestore emulator, same wiring as `test:ortho-route` in CI — read how `tests/orthoRoute.test.mts` boots and calls the route's `POST`, and copy it).

**Interfaces — Consumes:** Task 1's cleaners and doc readers; `requireStaffPermission`, `resolveUserClinicId`, `hasFeature`, `adminDb`, `adminClinicCollection/Doc` exactly as `src/app/api/ortho/route.ts` uses them; `isDentistStaff`.
**Produces:** `POST /api/ortho/clinical` with body `{ clinicId?, action, … }`, answers `{ ok:true, … }` or `{ ok:false, error, reason? }`.

| action | body | effect |
|---|---|---|
| `save-file` | `patientId`, `file` (raw), `doctorId?` | upsert `ortho_files/{patientId}` with `cleanOrthoFileInput(file)`; `patientName` read from the patient doc; `doctorId/doctorName` only when a valid dentist id is sent; audit fields |
| `set-stage` | `patientId`, `stage`, `currentTray?` | merge those fields only |
| `save-visit` | `patientId`, `visit` (raw), `visitId?`, `appointmentId?` | create (or update when `visitId` given and it belongs to the patient and is not removed). On create: `doctorId/doctorName` = the caller when the caller is a dentist, else the `doctorId` sent in the body (must be a dentist); `caseId` = the patient's active `ortho_plans` doc id or `""`; `emergency` forced `true` when the appointment has `orthoEmergency === true` |
| `remove-visit` | `visitId` | Owner/Admin only; sets `removed:true`, `removedBy`, `removedAt` |
| `add-photos` | `target: "file"\|"visit"`, `patientId`, `visitId?`, `photos: [{url,path}]` | each photo through `acceptOrthoPhoto`; append up to the max; over the max → 400 |
| `remove-photo` | `target`, `patientId`, `visitId?`, `path` | drop that entry from the array (the stored object is left in Storage; storage rules deny deletes) |

Authorisation order: auth + clinic membership via `requireStaffPermission(request, clinicId, "clinical.edit")` → clinic resolved from the user → `orthoPlans` switch (403 `MODULE_OFF`) → writer check (staff doc `isDentistStaff` OR role Owner/Admin; else 403 `{reason:"NOT_A_DENTIST"}`) → patient exists in this clinic (404). Every write stamps `updatedAt` (server timestamp), `updatedBy`, `updatedByName`; create also `createdAt/By/ByName`. Append one line to the activity log the way `recordPlanChange` does in the money route (reuse its helper if exported; otherwise the same collection and shape).

`src/lib/storagePaths.ts` adds, beside `clinicalNotePhotoFolder`:
```ts
export function orthoVisitPhotoFolder(clinicId, visitId): string; // clinics/{c}/ortho_visits/{visitId}/
export function orthoVisitPhotoPath(clinicId, visitId, ext?): string;
export function orthoFilePhotoFolder(clinicId, patientId): string; // clinics/{c}/ortho_files/{patientId}/
export function orthoFilePhotoPath(clinicId, patientId, ext?): string;
```
`acceptOrthoPhoto(folder: string, raw: unknown): { url: string; path: string } | null` mirrors `acceptNotePhoto` in `src/lib/notePhotos.ts` (path must start with the folder, no `..`, url must be the Firebase Storage download URL for that path — copy its exact checks).

A new visit needs its id before photos can be uploaded: `save-visit` returns `{ ok:true, visitId }`; the client then uploads and calls `add-photos`.

Rules (`firestore.rules`), next to the `ortho_plans` block, and add both names to the `memberMayWrite` exclusion list and to whatever `src/lib/permissions.ts` mirrors:
```
match /ortho_files/{patientId}  { allow read: if isSuperAdmin() || hasClinicRole(clinicId); allow write: if false; }
match /ortho_visits/{visitId}   { allow read: if isSuperAdmin() || hasClinicRole(clinicId); allow write: if false; }
```

- [ ] **Step 1: Failing route tests** (emulator): switch off → 403 MODULE_OFF and nothing written; assistant with `clinical.edit` → 403 NOT_A_DENTIST; dentist `save-file` then read back equals the cleaned input, `patientName` from the patient doc; second `save-file` keeps `photos`; unknown patient → 404; patient of another clinic → 404; `save-visit` create returns an id, sets `doctorId` to the caller, `caseId` to the active plan; update by another dentist keeps `createdByName` and changes `updatedByName`; update of a removed visit → 400; `remove-visit` by a dentist → 403, by Admin → ok; `add-photos` with a path under another visit / another clinic / containing `..` → 400 and nothing stored; a 7th visit photo → 400; `save-visit` with `appointmentId` whose appointment has `orthoEmergency:true` stores `emergency:true`; no stored document contains an `undefined` or the raw unknown keys.
- [ ] **Step 2: Failing rules tests** in `tests/firestore.rules.test.mjs` (new section "ortho clinical"): member read allowed; create/update/delete from admin1, owner1 and assistant1 denied for both collections; another clinic's admin cannot read.
- [ ] **Step 3:** Run both — fail. **Step 4:** Implement route, photos helper, storage paths, rules, permissions mirror.
- [ ] **Step 5:** Run `test:ortho-clinical-route`, `test:rules`, `test:permissions`, `test:ortho-route` (one emulator suite at a time; if port 8080 is busy, a previous emulator `java.exe` is still alive — stop it first) — all pass; tsc clean.
- [ ] **Step 6:** CI steps; commit `Ortho: server door for the diagnosis sheet and visit records`.

### Task 4: Browser client and live read

**Files:** Create `src/lib/orthoClinicalApi.ts`, `src/components/ortho/usePatientOrthoClinical.ts`.

**Interfaces — Produces:**
```ts
// orthoClinicalApi.ts — same fetch/auth-header pattern as src/lib/orthoApi.ts
export async function saveOrthoFile(args: { clinicId: string; patientId: string; file: unknown; doctorId?: string }): Promise<{ ok: true } | { ok: false; error: string }>;
export async function setOrthoStage(args: { clinicId: string; patientId: string; stage: OrthoStage; currentTray?: number | null }): Promise<…>;
export async function saveOrthoVisit(args: { clinicId: string; patientId: string; visit: unknown; visitId?: string; appointmentId?: string; doctorId?: string }): Promise<{ ok: true; visitId: string } | { ok: false; error: string }>;
export async function removeOrthoVisit(args: { clinicId: string; visitId: string }): Promise<…>;
export async function addOrthoPhotos(args: { clinicId: string; target: "file" | "visit"; patientId: string; visitId?: string; photos: { url: string; path: string }[] }): Promise<…>;
export async function removeOrthoPhoto(args: { clinicId: string; target: "file" | "visit"; patientId: string; visitId?: string; path: string }): Promise<…>;
// usePatientOrthoClinical.ts
export function usePatientOrthoClinical(patientId: string, enabled: boolean): { file: OrthoFile; visits: OrthoVisit[]; oldRecord: OldOrthoRecord | null; loading: boolean };
export type OldOrthoRecord = { diagnosis: string; ceph: Record<string, unknown>; visits: { visitNo?: number; date?: string; workDone?: string; nextStep?: string }[]; status: string; startDate: string };
```
The hook subscribes (onSnapshot) to `ortho_files/{patientId}`, `ortho_visits where patientId ==` (sort in memory with `sortOrthoVisits`; no composite index), and does ONE `getDoc` of `ortho_cases/{patientId}` (never a write, never a listener). `enabled === false` → no reads at all. Follow `usePatientOrthoCases.ts` for the clinic-scoped collection helpers.

- [ ] **Step 1:** Implement both files. **Step 2:** `npx tsc --noEmit -p .` and `npx eslint` on them — clean.
- [ ] **Step 3:** Commit `Ortho: browser client and live read for the clinical record`.

### Task 5: Ortho tab — visibility, Diagnosis section, old record

**Files:** Create `src/components/ortho/OrthoDiagnosisSection.tsx`, `OrthoPhotos.tsx`, `OrthoOldRecord.tsx`; modify `src/app/(dashboard)/patients/[id]/page.tsx`.

**Interfaces — Consumes:** Task 4's hook and client; `OrthoFindingsForm` (read its props; reuse as is for the first four groups); the photo shrink-and-upload used by `src/components/clinical-notes/NotePhotos.tsx` (reuse its helper functions; if they are private to that component, lift them into a shared module rather than copying). **Produces:** `<OrthoDiagnosisSection patientId canWrite />`, `<OrthoPhotos photos max canWrite onAdd(files) onRemove(path) />`, `<OrthoOldRecord record />`.

Patient page: the Ortho tab is shown when `hasFeature(clinic,"orthoPlans")` (drop the money-access requirement for the TAB); inside it render, in order: `OrthoDiagnosisSection`, the Visits section (Task 6 — leave a clearly named slot), then `OrthoCaseCard` only when `canViewOrthoMoney` (existing condition, unchanged). `canWrite` = current staff passes `isDentistStaff` or role Owner/Admin. The old "More → Ortho" link stays as it is.

Diagnosis UI: fold-out groups in the spec's order (Complaint and general · Bite · Space · Face and habits · Ceph numbers · Problem list · Treatment plan · Records). A group's header shows a one-line summary of what is filled (e.g. "Class II · overjet 6 mm") so a closed sheet is still readable. One "Save" button for the sheet, disabled when nothing changed; a failed save keeps the typed values and shows the server's message. Read-only staff see the same sheet with inputs replaced by text and no Save. An untouched sheet for a patient with no file shows one quiet line and, for writers, "Write diagnosis".

- [ ] **Step 1:** Build the three components and mount them. **Step 2:** tsc + eslint clean; existing ortho pure suites still pass (`test:ortho-clinical`, `test:ortho-receipt`, `test:ortho-whatsapp`).
- [ ] **Step 3:** Commit `Ortho: diagnosis sheet in the patient's Ortho tab`.

### Task 6: Visits section, visit form, stage

**Files:** Create `src/components/ortho/OrthoVisitsSection.tsx`, `OrthoVisitForm.tsx`; modify the patient page slot from Task 5.

**Interfaces — Produces:** `<OrthoVisitsSection patientId canWrite canRemove onBookNext?(visit: OrthoVisit) />`; it reads `?orthoVisit=<appointmentId>` from the URL **after mount in an effect** (the app has a known trap of reading the URL too early on in-app links) and, for a writer, opens the form linked to that appointment.

UI: stage stepper at the top (five steps, tap to change for writers; current tray number input when the file's appliance is `aligners`). "Record today's visit" button → form: done-items as large tap chips, upper wire / lower wire (select from `ORTHO_WIRES` + "Other" free text), trays from–to (only when appliance is `aligners`), Emergency tick, note, next step, photos (after the first save, since photos need the visit id: save, then the photo strip appears in the same form). Admin/Owner who is not a dentist must pick the dentist (default: the case's orthodontist). Cards newest first: date, dentist, done tags, wires, trays, note, next step, photos, red "Emergency" tag, "edited by …" line when `updatedByName !== createdByName`; Edit for writers; Remove (with a confirm) for `canRemove`. After a successful NEW visit save show a "Book next visit" button that calls `onBookNext(visit)` (wired in Task 9; until then the prop is optional and the button is hidden when absent).

- [ ] **Step 1:** Build and mount. **Step 2:** tsc + eslint clean. **Step 3:** Commit `Ortho: visit records and case stage in the patient's Ortho tab`.

### Task 7: Team — "Does ortho" and ortho days

**Files:** Modify `src/app/(dashboard)/team/OrthoPaySection.tsx`, `team/page.tsx`.

**Interfaces — Consumes:** `normalizeOrthoDays`. **Produces:** staff doc fields `doesOrtho: boolean`, `orthoDays: number[]`, written with `updateDoc(getClinicDoc("staff", id), { doesOrtho, orthoDays })` — its own write, like the existing `orthoPay` write at `team/page.tsx:438`, under the same permission and the same `orthoPlans` condition; never part of the commission write.

UI in the ortho section of a dentist's page: a "Does ortho" switch; when on, seven weekday chips (Sat-first order in Arabic layout, matching how the app lists weekdays elsewhere) with the helper line "No day ticked = every working day". Shown only for staff who pass `isDentistStaff`.

- [ ] **Step 1:** Implement. **Step 2:** tsc + eslint clean. **Step 3:** Commit `Ortho: mark a dentist as doing ortho and pick his ortho days`.

### Task 8: Booking — Ortho visit and Emergency

**Files:** Create `src/lib/ortho/visitTag.ts`, `tests/orthoBooking.test.mts` (script `test:ortho-booking`, CI step); modify `src/lib/bookingService.ts`, `src/components/BookingModal.tsx`, `src/components/appointments/booking/AvailabilityPicker.tsx` (and `SlotPicker` if it renders the date strip for the non-wide layout), the dashboard views that render appointment cards (`DesktopDashboard.tsx`, `MobileDashboard.tsx`, `WeeklyScheduleView.tsx`, `RoomScheduleView.tsx`, `ScheduleListView.tsx`).

**Interfaces — Produces:**
```ts
// visitTag.ts (pure)
export function orthoVisitFields(args: { ortho: boolean; emergency: boolean }): { visitType?: "ortho"; orthoEmergency?: true }; // {} when not ortho; never false/undefined values
export function orthoVisitTag(appt: { visitType?: unknown; orthoEmergency?: unknown }): "ortho" | "emergency" | null;
export function orthoDoctorChoices<T extends { id: string; doesOrtho?: unknown }>(doctors: T[], caseDoctorId: string | null): T[]; // case's doctor only when known; else those with doesOrtho === true
```
`BookingSavePayload` gains optional `orthoVisit?: boolean; orthoEmergency?: boolean`; `saveBooking` spreads `orthoVisitFields(...)` into the create payload and, on edit, sets or removes the two fields with `deleteField()` when an ortho booking is turned back into a normal one. `AvailabilityPicker` gains optional `dayAllowed?: (dateKey: string) => boolean`; disallowed days render like clinic off days and cannot be picked.

BookingModal (only when `orthoPlans` is on): a "Ortho visit" toggle beside the visit-kind pickers; when on — treatment text becomes "Ortho visit / زيارة تقويم" unless the user typed their own; the dentist list becomes `orthoDoctorChoices(...)` (the case's orthodontist from `usePatientOrthoCases`, else the diagnosis file's `doctorId`, else the "Does ortho" dentists; if that list is empty, show every dentist with a hint to set ortho days in Team); `dayAllowed` = `isOrthoBookable` with that dentist's `normalizeOrthoDays(orthoDays)`; an "Emergency" tick appears and passes `emergency:true`. If the picked date becomes disallowed after a change, clear the time and show which days are available. Parents must pass `doesOrtho`/`orthoDays` through with the `doctors` prop (find every place the list is built with `isDentistStaff`).

Tags: every appointment card renders a small "Ortho" chip (ortho tint) or red "Emergency" chip from `orthoVisitTag`; status colours untouched.

- [ ] **Step 1: Failing tests** (`tests/orthoBooking.test.mts`): `orthoVisitFields({ortho:false,emergency:true})` deep-equals `{}`; `{ortho:true,emergency:false}` → `{visitType:"ortho"}`; `{ortho:true,emergency:true}` → both; `orthoVisitTag` for `{}`, `{visitType:"consult"}` → null, emergency wins; `orthoDoctorChoices` cases incl. a case doctor who no longer has `doesOrtho`. Plus a source-level guard: build the create payload through the exported payload builder in `bookingService.ts` (export the pure part if it is not already) for an ordinary booking and assert it has neither key.
- [ ] **Step 2:** Run — fails. **Step 3:** Implement. **Step 4:** Run `test:ortho-booking`, `test:ortho-days` and every existing booking test script (`grep -n "booking\|slot" package.json`) — pass; tsc + eslint clean.
- [ ] **Step 5:** Commit `Ortho: book an ortho visit or an emergency from the booking pop-up`.

### Task 9: Next visit and the dentist's shortcuts

**Files:** Modify `src/app/(dashboard)/patients/[id]/page.tsx` (wire `onBookNext`), `src/components/dashboard/DentistHome.tsx`, `src/components/chair/ChairPopup.tsx`.

**Interfaces — Consumes:** `nextOrthoVisitDate`, the way the patient page already opens the booking pop-up for a patient (find it; if the page has none, use the same host the "New visit" entry uses). `onBookNext(visit)` opens the pop-up prefilled: ortho visit on, that orthodontist, date = `nextOrthoVisitDate({ from: visit.date, orthoDays, clinicOffDays })`, the last ortho appointment's time and duration when known. Nothing is saved until the normal confirm.

Dentist home and chair pop-up: an appointment with `orthoVisitTag(appt) !== null` gets an "Ortho record / سجل التقويم" button → `/patients/{id}?tab=ortho&orthoVisit={appointmentId}` (check how the page reads `tab`; reuse it).

- [ ] **Step 1:** Implement. **Step 2:** tsc + eslint clean. **Step 3:** Commit `Ortho: one tap to prepare the next visit, and a shortcut from the dentist's screens`.

### Task 10: Whole-branch checks

- [ ] **Step 1:** Run every step of `.github/workflows/ci.yml` (non-emulator steps, then emulator suites one at a time). All pass.
- [ ] **Step 2:** Live-data safety check, read-only: the Part 1 comparison (money figures, patient-file summaries, built-in message wording) for the branch against `origin/main` must be identical; count clinics with `orthoPlans` on and report them by name-free id.
- [ ] **Step 3:** Browser check on the local emulators (never production), desktop and 375px, Arabic and English: write a diagnosis; record a visit with a photo; change stage; set a dentist's ortho days; book an ortho visit (only his days offered); book an emergency on another day; book the next visit; open the record from the dentist home; confirm an ordinary booking is unchanged and the tab disappears with the switch off.
- [ ] **Step 4:** Final whole-branch code review on the most capable model; fix what it finds; report to the owner with the Updates entry (AR/EN) draft. No push without the owner's yes.
