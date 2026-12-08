# Dentist web part 4 — "See patient money" permission (W8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-dentist switch "See patient money" (off by default) that lets that dentist see the patient Money tab read-only, lab prices, and their own earnings in "My month".

**Architecture:** One new catalogue permission `finance.see`. The website only *adds*: nothing a dentist sees today is taken away (owner, 2026-12-09). A dentist in chair mode with the switch ON gets the patient file's Money tab read-only and the money parts chair mode now hides. Two server routes serve the phone app: "My month" gains `pay`, and a new read-only patient-money route returns the totals and rows, so the app never repeats the money math.

**Tech Stack:** Next.js 15 route handlers, Firebase Admin, `npx tsx` tests, Firestore emulator route tests (pattern: `tests/punchAlertRoute.test.mts`).

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §5.3, §6 W8 (and W9 line "Lab price hidden from dentists unless they have the money permission").

## Global Constraints

- Permission id: `finance.see`. Labels: EN "See patient money", AR "يشوف حسابات المرضى". Hint EN "Patient Money tab (read only), lab prices and own earnings on the phone app." AR "تبويب الحسابات للمريض (قراءة فقط)، أسعار المعمل، ومستحقاته على تطبيق الموبايل."
- Off by default: no `defaultOn`, not in any `ROLE_BASELINE`. Owner/Admin bypass as every permission does.
- Website: **only add**. The booking pop-up Payment tab, side panel Money tab and Lab page stay exactly as today for every role.
- Dentist screens stay money-free when the switch is OFF (chair mode unchanged).
- No `firestore.rules` change. The "browsers can read money" gap is on the owner's Tasks list (task lilEkhsgfVGQD9BzsMg5).
- Money totals must match `PatientFinance.tsx:427-435` exactly: cost = Σ procedure `cost`, paid = Σ payment `paid`, awaiting = Σ `insurerOutstanding(row)`, balance = cost − paid − awaiting.
- Repo stores CRLF; edits must keep it. No regex lookbehind in client code.

## Review Focus

1. A dentist with the switch ON opens a patient's Money tab: no Add treatment / Add payment / Edit / Delete / Send receipt control is reachable, including by keyboard.
2. A dentist with the switch OFF calls the new routes directly: `pay` stays `null`; the patient-money route answers 403, never data.
3. The switch is toggled for one clinic only: another clinic where the same person works keeps it OFF (`clinicPermissions[clinicId]`).
4. An Owner/Admin calling "My month" gets their own `pay` (bypass), and someone with no staff row gets 404 as today.
5. A patient with insurance-approval rows: the route's balance equals the Money tab's balance (awaiting-insurer subtracted).

---

### Task 1: The permission

**Files:**
- Modify: `src/config/permissionsCatalog.ts` (finance group, ~152-173)
- Test: `tests/permissions.test.mts` (next to the `finance.pricelist` block ~828-835)

**Interfaces:**
- Produces: permission id `"finance.see"`; helper `seesPatientMoney(role: string | undefined, permissions: readonly string[] | undefined): boolean` in `src/lib/permissions.ts` — true for Owner/Admin (and super-admin bypass the same way `holdsPermission` treats them), else `holdsPermission(role, permissions, "finance.see")`.

- [ ] Step 1: Failing tests in `tests/permissions.test.mts`:
  - `finance.see` is in the catalogue, in the finance group, with the exact labels above, no `defaultOn`.
  - `ROLE_BASELINE.Dentist`, `.Assistant`, `.Receptionist` do not hold it; `rolePreset("Owner")` does (already implied by the "every id" check).
  - `seesPatientMoney("Dentist", [])` false; `("Dentist", ["finance.see"])` true; `("Owner", [])` true; `("Admin", [])` true; `("Dentist", ["no:finance.see"])` false.
  - `sanitizePermissionList(["finance.see"])` keeps it (so update-user stores it).
- [ ] Step 2: Run `npm run test:permissions` — FAIL.
- [ ] Step 3: Add the catalogue item and `seesPatientMoney`.
- [ ] Step 4: Run `npm run test:permissions`, `npm run test:settings`, `npx tsx tests/welcomeJourney.test.mts`, `npx tsx tests/demoTour.test.mts` — PASS.
- [ ] Step 5: Commit "Permissions: See patient money (finance.see), off by default".

### Task 2: Website — read-only Money tab for a dentist with the switch

**Files:**
- Modify: `src/app/(dashboard)/patients/[id]/page.tsx` (chair checks at ~241, ~300, ~1058, ~1133, ~1277, ~1810, ~1942, ~1949, ~1955)
- Modify: `src/components/PatientFinance.tsx` (new prop; buttons ~1080-1110; edit/delete ~233-234)
- Test: `tests/dentistMoneySwitch.test.mts` (new; add `test:money-switch` to package.json)

**Interfaces:**
- Consumes: `seesPatientMoney` (Task 1).
- Produces: `PatientFinance({ patientId, readOnly?: boolean })`.

- [ ] Step 1: Failing source tests (same style as `tests/dentistChair*.test.mts` — read the file text and assert):
  - The patient page computes `const moneyOk = !chair || seesPatientMoney(user?.role, user?.permissions)` and uses `moneyOk` (not `!chair`) for: the Finance tab's `show`, the tab-redirect guard, the overview money summary, `hideMoney` on `PatientTimelineTab` and `PatientLabTab`.
  - The page passes `readOnly={chair}` to `<PatientFinance`.
  - `PatientFinance` with `readOnly` renders none of: Add treatment, Add payment, send-receipt, edit/delete row controls, `RowShareDiscount`, the treatment `ServiceEditorDrawer` opener. (Assert each is wrapped in `!readOnly &&` or equivalent.)
  - `PatientFinance` still renders the three totals boxes, the statement filter and the print/statement button when `readOnly`.
  - Nothing in `BookingModal.tsx`, `AppointmentSidePanel.tsx`, `AppointmentMoneyTab.tsx`, `lab/page.tsx`, `DentistHome.tsx`, `ChairPopup.tsx` references `finance.see` / `seesPatientMoney` (website "only add").
- [ ] Step 2: Run `npm run test:money-switch` — FAIL.
- [ ] Step 3: Implement. With the switch OFF a dentist's page is byte-for-byte the same behaviour as today.
- [ ] Step 4: Run `npm run test:money-switch`, `npm run test:chair`, `npm run test:dentist`, `npm run test:dentist-visit`, `npx tsc --noEmit` — PASS.
- [ ] Step 5: Commit "Patient file: dentists with See patient money get the Money tab, read only".

### Task 3: "My month" earnings

**Files:**
- Modify: `src/app/api/me/attendance-month/route.ts` (header comment 13-14, `pay: null` at 84)
- Create: `src/lib/server/myEarnings.ts`
- Test: `tests/meAttendanceMonthRoute.test.mts` (line ~147 asserts `pay === null`)

**Interfaces:**
- Consumes: `seesPatientMoney`; `buildSettlement` (`src/lib/staffSettlementView.ts:81`) with the loader pattern of `src/lib/sara/answers.server.ts:475-498`.
- Produces: `loadMyEarnings(clinicId: string, staff: { id: string; name: string }, month: "YYYY-MM"): Promise<MonthPay>` where
  `type MonthPay = { earned: number; paid: number; deducted: number; owed: number }` —
  `earned` = this person's earnings dated inside the month (the figure the Team page shows for that person and month, `team/page.tsx:158-163, 212, 240-243`, plus insurance work for the period);
  `paid` = `view.paidInPeriod`; `deducted` = `view.deductedInPeriod`; `owed` = `view.owed` (all history, the Team page's "still owed").
  Route answer: `pay: MonthPay | null` — `null` unless `seesPatientMoney(staff.role, staff.permissions)`. `scopeBranchId` is `""` (every branch).

- [ ] Step 1: Failing emulator tests in `tests/meAttendanceMonthRoute.test.mts`, seeding ledger rows with `doctorId` = the dentist's staff id (two payments with `doctorCommissionAmount` 200 and 300 in the month, one of 100 in the month before) and one settlement payout of 250 in the month:
  - Dentist without `finance.see` → `pay === null` (existing assertion kept).
  - Dentist with `finance.see` in `clinicPermissions[clinicId]` → `pay.earned === 500`, `pay.paid === 250`, `pay.owed === 350`.
  - Same dentist, permission in a different clinic's map only → `pay === null`.
  - Owner → `pay` is an object (bypass).
- [ ] Step 2: Run `npx firebase-tools@13 emulators:exec --only firestore --project demo-prepush "npm run --silent test:me-month-route"` — FAIL.
- [ ] Step 3: Implement `loadMyEarnings` and wire it; update the header comment.
- [ ] Step 4: Same command — PASS.
- [ ] Step 5: Commit "My month: earnings for staff with See patient money".

### Task 4: Patient money route for the phone app

**Files:**
- Create: `src/app/api/patients/money/route.ts`
- Create: `src/lib/patientMoneyTotals.ts` (pure)
- Modify: `src/components/PatientFinance.tsx:427-435` to call the pure function (one source of truth)
- Test: `tests/patientMoneyTotals.test.mts`, `tests/patientMoneyRoute.test.mts` (emulator); add `test:patient-money` and `test:patient-money-route` to package.json

**Interfaces:**
- Produces: `patientMoneyTotals(rows: readonly LedgerRowLike[]): { cost: number; paid: number; awaitingInsurer: number; balance: number }`.
- Produces: `GET /api/patients/money?clinicId=<id>&patientId=<id>` → `{ ok: true, totals, rows: Array<{ id, type: "procedure" | "payment", date, description, cost?, paid?, doctorName?, payerName? }> }`, rows newest first (same sort as `PatientFinance.tsx:417-423`). Auth: `requireStaffUser(request, clinicId)` then `seesPatientMoney`; otherwise 403 `{ ok:false, reason:"noMoneyPermission" }`. Patient must exist in the clinic, else 404. Read only — no writes.

- [ ] Step 1: Failing unit tests: totals on (a) two procedures 1000+500 and a payment 600 → balance 900; (b) an approval row with insurer outstanding 300 → balance lowered by 300; (c) empty → all zeros.
- [ ] Step 2: Failing route tests: dentist without switch → 403; with switch → 200 and `totals.balance` equals `patientMoneyTotals` of the seeded rows; wrong clinic's patient → 404; Receptionist without switch → 403 (the route is for the app; desk keeps reading as today).
- [ ] Step 3: Run both — FAIL.
- [ ] Step 4: Implement; switch `PatientFinance` to `patientMoneyTotals` with identical numbers.
- [ ] Step 5: Run both, plus `npm run test:ledger`, `npm run test:dues` — PASS.
- [ ] Step 6: Commit "Patient money route for the phone app (See patient money)".

### Task 5: Spec "as built" + full suite

- [ ] Add a "W8 as built" note to the spec: id `finance.see`, website only-add rule, the two routes, the open rules gap (Tasks list).
- [ ] Add the new suites to `scratchpad/prepush.sh`; run it; every suite PASS.
- [ ] Commit "Spec: W8 as built".
