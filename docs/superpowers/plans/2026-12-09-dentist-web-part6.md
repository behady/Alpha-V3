# Dentist web part 6 — Lab cases (W9) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The website handles everything the dentist phone app will send about lab work: orders that wait for the desk, change requests while a case is at the lab, a shade photo, the bridge kind, and "Fitted" set by itself when a ticked fit/cement treatment is saved on the case's teeth.

**Architecture:** Lab cases stay client-written (`lab_cases`, gated by `access.lab` in the rules, unchanged). New optional fields on the case; one new status `requested` shown first; a new service tick `fitsLab`; the clinical procedures route (Admin SDK) sets matching cases Fitted. Alerts go through `/api/notifications/raise`, which re-reads the case server-side before sending (the `labCaseBack` pattern).

**Tech Stack:** Next.js 15, Firebase client + Admin, Storage, `npx tsx` tests, Firestore-emulator route tests.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §5.10, §6 W9.

## Global Constraints

- **Owner's top rule: old records are not affected.** No backfill or script. Every new field is optional; an old case with none of them reads, shows and saves exactly as today. Status fallback stays `draft` even though `requested` is first in the list (`statusFor` must not fall back to `LAB_CASE_STATUSES[0]`).
- Remake numbering: unchanged on the website (`MAD-0144-R2`, remake of `MAD-0142`). Only a helper for the app's wording ("Remake 2" / "إعادة 2").
- Website only adds: lab prices stay visible where they are today. (The app hides them without `finance.see`.)
- Fitted by itself (owner 2026-12-09): only treatments whose service has the new tick `fitsLab` ("Fits a lab case (cementation / fit)" / "تركيب شغل معمل (تثبيت / لصق)"). Nothing is ticked by default. Only cases of the same patient, status `back`, sharing at least one tooth with the saved treatment. Only on a new save (create, or update/status change that makes it Completed).
- Alerts (owner 2026-12-09): `labCaseRequested` and `labChangeRequested` → Receptionist + Admin (Owner may opt in), bell + push ON. `dentistLabChangeAnswered` → the dentist who asked, `rolesFixed`, bell + push ON, phone group `lab`. Never rename ids; regenerate `functions/notificationCatalog.js`.
- Statuses: `requested` — EN "Waiting for the desk", AR "مستنية الاستقبال"; moves `requested → at_lab | draft | cancelled`; sending needs a lab name (as today).
- `bridgeKind`: `normal | cantilever | implant | maryland` — EN Normal / Cantilever / On implants / Maryland; AR عادي / كانتيليفر / على زرعات / ماريلاند. Shown only when `bridge` is true; missing = nothing shown.
- Shade photo Storage path: `clinics/{clinicId}/lab/{caseId}/shade-{timestamp}.jpg` (helper in `src/lib/storagePaths.ts`); field `shadePhoto: { path, url, at, byName }`.
- Repo stores CRLF; keep it. No regex lookbehind in client code. Never write to the live project in tests. Android is frozen: do not touch `android/`.

## Review Focus

1. An old case with an unknown or missing status still shows as Draft, not "Waiting for the desk".
2. A fit treatment saved on tooth 16 for patient A never touches patient B's case on 16, nor A's case on 26, nor A's case that is still `at_lab`.
3. Saving the same fit treatment twice adds one Fitted event, not two; a case already `fitted` is left alone.
4. A change request answered twice, or answered by someone without `access.lab`: second answer refused / rules deny.
5. The raise route never sends a "requested" alert for a case that is not `requested`, nor twice for the same case (alert_marks once-key).

---

### Task 1: Data model, status, bridge kind, remake wording

**Files:** Modify `src/lib/labCases.ts` (statuses :306-336, `statusFor` :341, `nextStatuses` :357-376, `LabCase` :464-550, `toLabCase` :1010-1081); Modify `src/lib/labCaseWrite.ts` (allow creating `requested`); Test `tests/labCases.test.mjs`; Modify `.github/workflows/ci.yml` (add a `test:lab` step next to `test:teeth`).

**Interfaces — Produces:**
- Status `requested` first in `LAB_CASE_STATUSES`; `statusFor(unknown) === draft`.
- `LabCase` gains `bridgeKind?: "normal"|"cantilever"|"implant"|"maryland"`, `shadePhoto?: {path, url, at, byName}`, `changeRequests?: LabChangeRequest[]` where `LabChangeRequest = { id, text, byUid, byName, at: number, status: "pending"|"done"|"declined", decidedByName?, decidedAt? }`.
- `pendingChangeRequests(c): LabChangeRequest[]`; `remakeLabel(round, lang): string` ("" for round ≤ 1, "Remake 2" / "إعادة 2").

- [ ] Failing tests: order + labels of `requested`; `statusFor("weird")` and missing status → draft; `nextStatuses("requested")`; `toLabCase` of an old doc (no new fields) deep-equals today's parse; parse of each new field incl. junk values dropped; `remakeLabel`; `formatLabCode` unchanged.
- [ ] FAIL → implement → PASS → commit "Lab: Waiting for the desk status, bridge kind, change requests (model)".

### Task 2: Lab page + case window

**Files:** `src/app/(dashboard)/lab/page.tsx`, `src/components/lab/LabCaseModal.tsx`, `src/components/patients/PatientLabTab.tsx` (status label only), `src/lib/storagePaths.ts`; Test `tests/labDeskUi.test.mts` (`test:lab-ui`).

- Lab page: `requested` cases pinned at the top with "Complete and send"; a pending-change badge (EN "Change asked" / AR "طلب تعديل") on rows with pending requests.
- Case window: a "Send to the desk" save (status `requested`; lab, price, due date not required); opening a `requested` case lets the desk fill lab/price/due and "Send to lab" (→ `at_lab` via the existing send logic); when the case is at the lab, "Ask for a change" (text) appends a pending request; pending requests show Done / Decline for anyone with `access.lab`; shade photo: upload (≤ 20 MB, image only) and view; bridge kind select when `bridge` is on. All writes through `labCaseWrite.ts` helpers; after each, call the Task 3 raise helper.
- [ ] Failing source tests (each control present, labels EN/AR, bridge select gated on `bridge`, photo path from the helper, old case with no new fields renders no new controls except the always-available "Ask for a change" when at the lab) → FAIL → implement → PASS (+ `npx tsc --noEmit`) → commit "Lab page and case window: desk orders, change requests, shade photo, bridge kind".

### Task 3: Alerts

**Files:** `src/lib/notificationCatalog.ts` (+3 events, phone group `lab` += `dentistLabChangeAnswered`), `functions/notificationCatalog.js` (generated), `src/app/api/notifications/raise/route.ts` (`CLIENT_RAISABLE` += the 3, each validated against the case doc: `labCaseRequested` only if status `requested`; `labChangeRequested` only if that request id is pending; `dentistLabChangeAnswered` only if that request is decided, sent to its `byUid`), `src/lib/labNotify.ts` (client helpers), `tests/notifications.test.mts` (`SOURCES`), Test `tests/raiseLabDeskRoute.test.mts` (emulator; `test:raise-lab-desk-route`).
- [ ] Failing tests: each event delivered once (alert_marks key per case / request id); refused when the case state does not match; recipients by role / by uid; notifications suite (catalogue ↔ raised, phone groups) → FAIL → implement → `npm run gen:notify-catalog` → PASS → commit "Lab desk alerts".

### Task 4: Fitted by itself

**Files:** service tick in the services/price-list editor (find where `requiresLab` is edited; add `fitsLab` next to it, same save path); `src/app/api/clinical/procedures/route.ts` (after `createProcedure` :525, `updateProcedure` :922, `setProcedureStatus` :1355 commit); Create `src/lib/server/labAutoFit.ts`; Test `tests/labAutoFitRoute.test.mts` (emulator; `test:lab-autofit-route`).

**Interfaces — Produces:** `fitLabCasesForNote(clinicId, note: { patientId, teeth: number[], serviceIds: string[], status }, by: { uid, name }): Promise<string[]>` — loads the services; returns [] unless one has `fitsLab === true` and the note is Completed; finds `lab_cases` where `patientId ==` and status `back` with a shared tooth; in one transaction per case re-checks status `back`, appends `{status: "fitted", at, by: name, note: "Fitted with <service name>"}` and sets `fittedAt` if missing. Best-effort: a failure is logged, never fails the treatment save.
- [ ] Failing emulator tests: Review Focus 2 and 3; un-ticked service → nothing; tick on, note not Completed → nothing; case `tryin_back` → nothing; save answer unchanged when auto-fit throws.
- [ ] FAIL → implement → PASS (+ `npm run test:rules`, `test:lab`) → commit "A ticked fit/cement treatment marks the lab case Fitted".

### Task 5: Spec "as built" + full suite

- [ ] Spec W9 "as built" note. Run `scratchpad/prepush.sh` (every CI unit step + rules + emulator routes) plus the new suites; all PASS. Commit "Spec: W9 as built".
