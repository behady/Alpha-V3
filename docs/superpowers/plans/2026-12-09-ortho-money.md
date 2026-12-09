# Ortho Money (Part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An ortho case's price is spread over its instalments: only what falls due (or is paid ahead) counts as work, ortho never appears on the main "owes us" lists, and late ortho money has its own list.

**Architecture:** The case lives in `clinics/{clinicId}/ortho_plans/{caseId}`. The instalment table, allocation, lateness and work-done are pure functions in `src/lib/ortho/`. Only payment rows go into `ledger`, marked `orthoCaseId` + `category: "Ortho Payment"`. Debt readers skip ortho rows. Work totals receive computed, never-stored `type: "orthoWork"` rows. All writes go through `POST /api/ortho`.

**Tech Stack:** Next.js App Router, TypeScript, Firebase Admin (Firestore), plain `node:assert` tests run with `npx tsx`, Firestore emulator for route tests.

**Spec:** `docs/superpowers/specs/2026-12-07-ortho-money-design.md` (answers: `2026-12-06-ortho-module-questions.md`).

## Global Constraints

- Work only in `C:\Users\PC\Downloads\alpha-dental-system-v3\.claude\worktrees\ortho-module-05558d`. Never push.
- No existing ledger row, price, staff rate or report figure may change. A row without `orthoCaseId` must be read exactly as today.
- Feature switch key `orthoPlans`: `false` in every `TIER_LIMITS` plan. Do NOT reuse or change the `ortho` key.
- Ortho is patient cash only: ortho payment rows carry `payerId: null`, `payerName: null`.
- Money rounding: whole pounds for instalments (`Math.round`); shares/commission rounded to 2 decimals like `money()` in the ledger route.
- Dates are `YYYY-MM-DD` strings. Due day is 1–28.
- Repo stores CRLF: edit with the Edit tool. Don't rewrite whole existing files with LF.
- Firestore rejects `undefined`: omit optional fields, never set them to `undefined`.
- Every user-facing string has English and Arabic (`language === "ar" ? … : …`, as in the surrounding code).
- New test files get a `test:<name>` script in `package.json` in the same task.

## Review Focus

1. **Payment larger than everything left** → refused with `OVERPAY` (no negative remaining). Test in Task 6.
2. **Two receptionists taking a payment on the same case at the same moment** → both land, allocation by `(date, createdAt, id)` stays deterministic. Task 6 test runs two parallel `take-payment` calls and checks the state adds up.
3. **Case started for an old patient with `openingPaid` ≥ down payment** → down payment shows paid, no work is counted for the opening figure. Test in Task 1.
4. **Plan changed after payments (fewer months, so the instalment goes up)** → past payments re-apply, and nothing paid is lost or counted twice. Lifetime work = total − openingPaid. Test in Task 1.
5. **Switch off, but a case already exists** (clinic turned the module off) → the route refuses writes with 403, the readers still skip ortho rows, and the card is hidden. Tests in Tasks 4 and 6.

---

### Task 1: Instalment engine

**Files:**
- Create: `src/lib/ortho/types.ts`, `src/lib/ortho/schedule.ts`
- Test: `tests/orthoSchedule.test.mts` (+ `"test:ortho-schedule": "npx tsx tests/orthoSchedule.test.mts"`)

**Interfaces — Produces:**
```ts
// types.ts
export type OrthoStopEnding = "keepOwed" | "writeOff" | "finalAmount" | "refund";
export type OrthoCase = {
  id: string; patientId: string; patientName: string;
  doctorId: string; doctorName: string;
  doctorHistory: { doctorId: string; doctorName: string; from: string }[];
  total: number; downPayment: number; months: number; dueDay: number; startDate: string;
  openingPaid: number;
  labBills: { id: string; amount: number; date: string; note: string }[];
  status: "active" | "finished" | "stopped";
  stop?: { date: string; ending: OrthoStopEnding; finalAmount?: number; refundAmount?: number; note: string; by: string };
  branchId?: string;
};
export type OrthoPayment = { id: string; date: string; amount: number; createdAtMs: number };
export type Instalment = {
  n: number;            // 0 = down payment, 1..months
  due: string; amount: number; paid: number;
  status: "paid" | "part" | "late" | "due" | "future" | "dropped";
};
export type OrthoState = {
  instalments: Instalment[];
  totalPaid: number;      // openingPaid + payments
  remaining: number;      // what the patient still owes over the whole case (0 for written-off/refunded stops)
  lateAmount: number; lateCount: number; flagged: boolean;   // flagged = lateCount >= 1
  nextDue: { date: string; amount: number } | null;
  workByDay: Record<string, number>;   // date → work done that day
};
export type Allocation = { toDown: number; toInstalments: number; ahead: number };
// schedule.ts
export function orthoTable(c: OrthoCase): { n: number; due: string; amount: number }[];
export function orthoState(c: OrthoCase, payments: readonly OrthoPayment[], refunds: readonly OrthoPayment[], today: string): OrthoState;
export function allocateNext(c: OrthoCase, prior: readonly OrthoPayment[], amount: number, date: string): Allocation;
```

Rules (from spec §2, §6):
- Table: n=0 due `startDate`, amount `downPayment`. Instalment amount `Math.round((total − downPayment) / months)`. The last one absorbs the difference. Instalment n is due on `dueDay` of month (start month + n). If the month is shorter than `dueDay`, use its last day.
- Allocation order: `openingPaid` first (on `startDate`), then payments sorted `(date, createdAtMs, id)`. Each payment (a) covers instalments with `due <= payment.date`, oldest first, then (b) the rest goes to the highest n not yet fully paid, then the next highest. Part (b) is `ahead`.
- Work: on each instalment's due date, add the part of it NOT already covered by `ahead` money paid before that date. On each payment date, add that payment's `ahead`. `openingPaid` never counts as work. A stopped case gets one adjustment on `stop.date` so the lifetime work equals the target: keepOwed → work so far (no adjustment, nothing after the stop date); writeOff → payments' sum; finalAmount → `finalAmount − openingPaid`; refund → payments' sum − `refundAmount`. Instalments due after `stop.date` are `dropped` and add no work.
- Status (relative to `today`): `paid` if fully paid; `late` if `due < today` and unpaid/part (only keepOwed/finalAmount stops keep late ones; writeOff/refund ⇒ none late); `due` if `due == today`; `future` if `due > today`; `part` for a future partly-paid one. finalAmount stops: one synthetic instalment `n = months + 1`, due `stop.date`, amount `max(0, finalAmount − totalPaid)` replaces the dropped ones.

- [ ] **Step 1: Write the failing tests.** In `tests/orthoSchedule.test.mts`, use the base case `total 30000, down 6000, months 12, dueDay 5, startDate "2026-01-05"`:
  - `orthoTable` → 13 rows. Row 0 is `2026-01-05`/6000. Row 1 is `2026-02-05`/2000. Row 12 is `2027-01-05`/2000.
  - Rounding: total 10000, down 0, months 3 → amounts `[0, 3333, 3333, 3334]`.
  - Short month (defensive, since the route limits dueDay to 1–28): a case built directly with `dueDay: 31`, startDate `2026-01-31` → row 1 due `2026-02-28`, row 3 due `2026-04-30`.
  - The owner's example: payments `6000@2026-01-05`, `2000@2026-02-05`, `6000@2026-03-05`. On `2026-03-05`: instalments 11 and 12 are `paid`. `workByDay["2026-03-05"] === 6000`. `workByDay["2026-12-05"]` and `["2027-01-05"]` are undefined or 0. `remaining === 16000`.
  - Late: no payment by `2026-02-06` → `lateCount 1`, `lateAmount 2000`, `flagged true`.
  - Opening: `openingPaid 8000` → down `paid`, instalment 1 `paid`. No work on `2026-01-05` or `2026-02-05` from the opening figure.
  - Lifetime work: for any of the above, the sum of `workByDay` + the remaining future dues = `total − openingPaid`.
  - Plan change: after 3 payments, change `months` to 6 → no instalment `paid` exceeds its amount, and `totalPaid` is unchanged.
  - Each stop ending: assert the lifetime work target and `remaining` (keepOwed: remaining = late unpaid only; writeOff: 0; finalAmount 20000 after 14000 paid → remaining 6000; refund 2000 after 14000 paid → work 12000, remaining 0).
  - `allocateNext`: on the base case with no prior payments, `allocateNext(c, [], 10000, "2026-02-05")` → `{ toDown: 6000, toInstalments: 4000, ahead: 2000 }`.
- [ ] **Step 2:** `npm run test:ortho-schedule` → FAIL (module not found).
- [ ] **Step 3:** Implement `types.ts` and `schedule.ts` per the rules above. Pure: no Firebase imports.
- [ ] **Step 4:** `npm run test:ortho-schedule` → all pass.
- [ ] **Step 5:** Commit `Ortho: instalment table, payment order, work done, lateness`.

### Task 2: Orthodontist's share per payment

**Files:**
- Create: `src/lib/ortho/share.ts`
- Test: `tests/orthoShare.test.mts` (+ `test:ortho-share`)

**Interfaces:**
- Consumes: `OrthoCase`, `OrthoPayment`, `allocateNext` (Task 1).
- Produces:
```ts
export type OrthoPay = { mode: "percent"; pct: number } | { mode: "fixed"; fromDown: number; perInstalment: number };
export function readOrthoPay(staffDoc: Record<string, unknown> | null | undefined): OrthoPay | null; // reads staff.orthoPay, validates, else null
export function orthoShare(args: {
  c: OrthoCase; prior: readonly OrthoPayment[]; priorLabTaken: number;
  amount: number; date: string; pay: OrthoPay | null;
}): { doctorCommissionAmount: number; doctorCommissionPercentage: number; labFee: number; clinicProfit: number };
```
Rules:
- **percent:** `labFee = min(amount, sum(c.labBills) − priorLabTaken)`, then share = `(amount − labFee) × pct / 100`. `doctorCommissionPercentage = pct`.
- **fixed:** using `allocateNext`, share = `fromDown × toDown / downPayment` (0 if downPayment 0) + `perInstalment × toInstalments / instalmentAmount`. `labFee` still taken the same way, for the clinic's books. `doctorCommissionPercentage = 0`.
- `pay === null` → share 0, percentage 0.
- `clinicProfit = amount − labFee − share`.

- [ ] **Step 1:** Write the tests:
  - percent 40%, lab bill 3000, first payment 6000 → lab 3000, share 1200.
  - a second payment of 2000 → lab 0, share 800.
  - fixed `{fromDown 1000, perInstalment 300}`: payment 6000 → 1000. Payment 1000 on an instalment of 2000 → 150. Payment 6000 in month 3 (2000 due + 4000 ahead) → 900.
  - null pay → 0.
  - `readOrthoPay({orthoPay:{mode:"percent",pct:"40"}})` → `{mode:"percent",pct:40}`. Garbage → null.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `Ortho: orthodontist share per payment (percent or fixed)`.

### Task 3: Switch, permission, rules

**Files:**
- Modify: `src/lib/subscriptions.ts` (the `features` type near :72, and each plan near :119/:148/:178/:208: add `orthoPlans: false`)
- Modify: `src/lib/featureCatalog.ts` (new entry after `ortho` at :179: key `orthoPlans`, group `modules`, labelEn "Ortho instalments", labelAr "أقساط التقويم", descEn "Braces and aligner cases paid in instalments: true monthly numbers and an ortho late list.", descAr "حالات التقويم بالتقسيط: أرقام شهرية حقيقية وقائمة متأخرات التقويم.")
- Modify: `src/config/permissionsCatalog.ts`: new item `ortho.manage` in the finance group. labelEn "Manage ortho cases", labelAr "إدارة حالات التقويم", hint "Change plan, move orthodontist, stop, refund, set ortho pay." No `defaultOn` (owner/admin have everything already).
- Modify: `firestore.rules`: `match /ortho_plans/{id}`. Read for clinic members who can view finance or patients (copy the condition used for `ledger` reads). `allow write: if false`. Also add `ortho_plans` to the blanket-write exclusion chain near :236.
- Test: extend `tests/featureCatalog.test.mts`, `tests/permissions.test.mts`, `tests/firestore.rules.test.mjs`.

- [ ] **Step 1:** Add tests:
  - featureCatalog: `orthoPlans` exists, and `hasFeature({ plan: X }, "orthoPlans") === false` for every plan.
  - permissions: `ortho.manage` is in the catalogue (the drift check will need the route in Task 6 to use it).
  - rules: a member reads `ortho_plans`, a client write is denied.
- [ ] **Step 2:** Run `npm run test:features`, `npm run test:permissions`, `npm run test:rules` → new cases FAIL.
- [ ] **Step 3:** Make the edits.
- [ ] **Step 4:** Run the three → PASS.
- [ ] **Step 5:** Commit `Ortho: orthoPlans switch (off everywhere), ortho.manage permission, read-only rules`.

### Task 4: Debt readers skip ortho rows

**Files:**
- Create: `src/lib/ortho/isOrthoRow.ts` — `export function isOrthoRow(row: { orthoCaseId?: unknown; type?: unknown }): boolean` (true when `orthoCaseId` is a non-empty string, or `type === "orthoWork"`).
- Modify (add `if (isOrthoRow(row)) continue;` / filter at the top of each row loop): `src/lib/reports/receivables.ts:107` loop, `src/lib/paymentRecovery.ts` (balance loop near :147), `src/lib/patientNotifications.ts` `computePatientBalance` (:83), `src/lib/sara/debts.ts`, `src/lib/dentistHome.ts` (`owedByMyPatients`), `src/app/api/whatsapp/send-patient-message/route.ts` (its balance figure).
- Test: `tests/orthoDebtReaders.test.mts` (+ `test:ortho-debts`)

- [ ] **Step 1:** Test fixture:
  - Patient P1 has a normal procedure of 1000 and a payment of 400 linked to it, plus an ortho payment `{type:"payment", paid:6000, orthoCaseId:"oc1", procedureId:null}` and a virtual `{type:"orthoWork", amount:6000, orthoCaseId:"oc1"}`.
  - Assert: `receivables` → P1 owes 600. `computePatientBalance` → 600. The paymentRecovery and sara debts → 600. `owedByMyPatients` counts 600.
  - Same fixture without the ortho rows → identical numbers (proves old rows are read unchanged).
- [ ] **Step 2:** Run → FAIL (P1 shows −5400 credit).
- [ ] **Step 3:** Implement the helper and add the skip in each reader.
- [ ] **Step 4:** Run the new test + `npm run test:dues`, `npm run test:sara`, `npm run test:dentist`, `npm run test:recovery` → PASS.
- [ ] **Step 5:** Commit `Ortho: owes-us readers skip ortho rows`.

### Task 5: Ortho work in the work totals

**Files:**
- Create: `src/lib/ortho/workRows.ts`:
```ts
export type OrthoWorkRow = { id: string; type: "orthoWork"; orthoCaseId: string; patientId: string; patientName: string; doctorId: string; date: string; amount: number; branchId?: string };
export function orthoWorkRows(cases: readonly OrthoCase[], paymentsByCase: Record<string, OrthoPayment[]>, refundsByCase: Record<string, OrthoPayment[]>, range: { start: string; end: string }, today: string): OrthoWorkRow[];
export function orthoPaymentFromLedger(row: Record<string, unknown>): OrthoPayment | null; // category "Ortho Payment"
```
  One row per (case, day) from `orthoState().workByDay`, within the range. Id `orthoWork:<caseId>:<date>`.
- Modify `src/lib/reports/ledgerStats.ts`: add `orthoWork: number` to `LedgerTotals`/`emptyTotals`. In `summarizeLedger`, `type === "orthoWork"` adds `amount` to both `orthoWork` and `charged`, and adds the patient to the patient count. Nothing else.
- Modify `src/lib/dailySheet.ts`: `orthoWork` rows add `amount` to that line's `work` (same `date|patient` key). They are not a payment and not a charge for `paidOnRow`.
- Modify `src/lib/reports/loadReportData.server.ts` `loadBaseReportData`: when the clinic has `orthoPlans` on, read `ortho_plans` and ledger rows `where("category","==","Ortho Payment")` (and `"Ortho Refund"`). Append `orthoWorkRows(...)` for the range to the ledger rows.
- Modify `src/app/(dashboard)/finance/page.tsx`: when `hasFeature(clinic,"orthoPlans")`, subscribe to `ortho_plans` and append `orthoWorkRows` for `periodBounds` to the rows passed to `DailySheetTab` only (the cash list stays unchanged).
- Modify `src/components/reports/ClinicReport.tsx`: when `totals.orthoWork > 0`, show a line "of which Ortho / منها تقويم" under Charged.
- Test: `tests/orthoWork.test.mts` (+ `test:ortho-work`)

- [ ] **Step 1:** Tests:
  - `orthoWorkRows` for the owner's example over March 2026 → one row of 6000 on `2026-03-05`.
  - `summarizeLedger` of `[procedure 1000, orthoWork 6000]` → `charged 7000`, `orthoWork 6000`.
  - `summarizeLedger` of `[procedure 1000]` → `charged 1000`, `orthoWork 0`, and all other fields equal to the same call without the change (compare against a snapshot object written in the test).
  - `dailySheet` with a `2026-03-05` orthoWork 6000 + ortho payment 6000 for P1 → that line's `work 6000`, `paid 6000`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the new test + `npm run test:dailysheet` (or the existing dailySheet script name) + the reports tests → PASS.
- [ ] **Step 5:** Commit `Ortho: work done reaches the daily sheet and reports as its own line`.

### Task 6: The ortho route — cases and payments

**Files:**
- Create: `src/app/api/ortho/route.ts`. `POST { clinicId, action, ... }`, with the same auth, clinic membership, branch gate and error style as `src/app/api/finance/ledger/route.ts`. Every action refuses with 403 `MODULE_OFF` when `orthoPlans` is off. Every action writes an activity-log entry the way the ledger route does (`writeLedgerAudit` for money actions).
- Modify: `src/app/api/finance/ledger/route.ts` `updateRow` (:801): a row with `orthoCaseId` → 409 `ORTHO_ROW` "Edit this payment from the patient's Ortho card / عدّل الدفعة من كارت التقويم". `deleteRow` keeps working for ortho rows.
- Create: `src/lib/orthoApi.ts` — client wrappers `orthoAction(clinicId, action, body)` in the style of `src/lib/moneyApi.ts`.
- Test: `tests/orthoRoute.test.mts` (+ `test:ortho-route`; emulator harness copied from `tests/branchMoneyRoutes.test.mts`).

Actions in this task:
| action | who | does |
|---|---|---|
| `start-case` | `finance.add` | validates the numbers (total > 0, 0 ≤ down ≤ total, months 1–60, dueDay 1–28, a valid doctor). Refuses `ACTIVE_EXISTS` if the patient has an active case. Writes the `ortho_plans` doc, with `branchId` from the branch gate when the clinic has branches |
| `change-plan` | `ortho.manage` | total / months / dueDay. Refuses a total below what was already paid |
| `move-doctor` | `ortho.manage` | sets the doctor and appends to `doctorHistory` |
| `add-lab-bill` | `finance.add` | appends to `labBills` |
| `take-payment` | `finance.add` | in one transaction: reads the case + its prior ortho payments, refuses `OVERPAY` when amount > remaining, mints the receipt number with the same counter code as `createPayment` (extract the shared bit into a helper if needed; don't duplicate it), and writes the ledger row (`type "payment"`, `category "Ortho Payment"`, `orthoCaseId`, `procedureId null`, `payerId null`, doctor = the case's current doctor, plus the share fields from `orthoShare` with the staff doc read inside the transaction) |
| `edit-payment` | `finance.edit` | amount/date/method on an ortho payment. Recomputes this row's share with `orthoShare` (prior = the payments before it) |
| `finish-case` | `finance.add` | only when `remaining === 0` → `status "finished"` |

- [ ] **Step 1:** Route tests on the emulator:
  - Switch off → 403.
  - Start → doc written.
  - A second start → `ACTIVE_EXISTS`.
  - `take-payment` 6000 → the ledger row has `orthoCaseId`, `category`, `receiptNumber`, and `doctorCommissionAmount` per a 40% `orthoPay`.
  - Overpay → 409.
  - Two parallel 2000 payments → both written, and the state's `totalPaid` = 4000 more.
  - Ledger `update` on an ortho row → 409 `ORTHO_ROW`.
  - `edit-payment` recomputes the share.
  - `finish-case` refused while money remains.
  - A user without `ortho.manage` → 403 on `change-plan`.
- [ ] **Step 2:** `FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npm run test:ortho-route` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it + `npm run test:branch-money-routes` + `npm run test:permissions` → PASS.
- [ ] **Step 5:** Commit `Ortho: server route for cases and payments`.

### Task 7: Stopping a case and refunds

**Files:**
- Modify: `src/app/api/ortho/route.ts`. Add `stop-case` (`ortho.manage`): `{ ending, finalAmount?, refundAmount?, refundMethod?, takeBackShare?: boolean, note }`.
  - `refund`: in one transaction, writes a ledger row `{type:"expense", category:"Ortho Refund", orthoCaseId, paid: refundAmount, amount: refundAmount, cost: refundAmount, method, patientId}` and sets `stop`.
  - If `takeBackShare`, it also writes a staff settlement `kind: "deduction"` for the case's doctor of `refundAmount × (their share on the refunded payments ÷ those payments)`. Use the latest payments first, and write it the same way `src/app/api/staff/settlements/route.ts` creates one (reuse its write helper; extract it if it is inline).
  - Refuses a refund above what was paid.
- Modify: `src/lib/ortho/workRows.ts`: refunds read from `category "Ortho Refund"` rows.
- Test: extend `tests/orthoRoute.test.mts`.

- [ ] **Step 1:** Tests:
  - For each ending, the doc's `stop` is set.
  - A refund writes the expense row and, with `takeBackShare`, a deduction settlement of the right amount. Without it, no settlement.
  - A refund > paid → 409.
  - After `writeOff`, `orthoState().lateCount === 0`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `Ortho: stop a case — keep owed, write off, final amount, refund`.

### Task 8: Patient file Ortho card and receipt lines

**Files:**
- Create: `src/components/ortho/OrthoCaseCard.tsx`. It reads `ortho_plans` where `patientId == id` and that patient's ortho ledger rows (live listener). It shows:
  - with no active case: a "Start ortho case" form (total, down, months, due day, orthodontist select from dentists, optional "already paid before") with a live table preview from `orthoTable`/`orthoState`
  - with a case: the table (paid / part / late / due / future / dropped marks), remaining, next due, and the buttons Take payment · Add lab bill · Change plan · Move orthodontist · Stop · Finish. The buttons needing `ortho.manage` are hidden without it
  - a warning when the doctor has no `orthoPay`.
  Use the existing Payment dialog's look for Take payment. After a payment, open the receipt as the ledger screens do.
- Modify: `src/app/(dashboard)/patients/[id]/page.tsx`: add `"ortho"` to the `activeTab` union (:237) and a tab "Ortho / تقويم" shown only when `hasFeature(clinic,"orthoPlans")`. It renders `<OrthoCaseCard patientId={id} />`.
- Modify: `src/lib/receiptRender.ts`: `ReceiptPdfSinglePayment` gets an optional `ortho?: { totalPaid: number; remaining: number; nextDue: { date: string; amount: number } | null }`. When present, `buildDentalReceiptSrcDoc` prints four lines: paid today, total paid, remaining, next due (EN/AR). `buildPaymentReceiptPayload` fills it when the row has `orthoCaseId` (the caller passes the state).
- Test: `tests/orthoReceipt.test.mts` (+ `test:ortho-receipt`). The payload with `ortho` renders the four labels; without it, the output is byte-identical to before (compare to `sampleReceiptPayload("payment", …)` rendered before/after).

- [ ] **Step 1:** Write the receipt test → **Step 2:** FAIL → **Step 3:** implement the receipt + card + tab → **Step 4:** test PASS. Then check by hand in the worktree preview against the local emulator login (memory: local-login-via-emulators): start a case, pay 6000, pay 6000 ahead, see months 11–12 paid, print the receipt.
- [ ] **Step 5:** Commit `Ortho: patient Ortho card and ortho receipt lines`.

### Task 9: Ortho pay on the Team page

**Files:**
- Modify: `src/app/(dashboard)/team/page.tsx`, the per-dentist rate area near :384/:427. Add an "Ortho pay / أجر التقويم" row, only when `orthoPlans` is on: Percent | Fixed. Percent → %. Fixed → "from down payment" + "per instalment". Save through the same staff-update path the commission grid uses, writing `staff.orthoPay`, gated by `ortho.manage`.
- Test: extend `tests/orthoShare.test.mts` so `readOrthoPay` round-trips what the Team form saves (export the form's `toOrthoPay(formState)` from a small `src/lib/ortho/orthoPayForm.ts`).

- [ ] **Step 1:** Test `toOrthoPay` → **Step 2:** FAIL → **Step 3:** implement the helper + UI → **Step 4:** PASS. Check in the preview that `commissionPercentage`/`commissionByList` are untouched after saving.
- [ ] **Step 5:** Commit `Ortho: per-dentist ortho pay on the Team page`.

### Task 10: Finance page Ortho tab and late line

**Files:**
- Create: `src/lib/ortho/financeSummary.ts`:
```ts
export function orthoFinanceSummary(cases: readonly OrthoCase[], paymentsByCase: Record<string, OrthoPayment[]>, refundsByCase: Record<string, OrthoPayment[]>, month: { start: string; end: string }, today: string): {
  dueThisMonth: number; collectedThisMonth: number; stillToCome: number;
  late: { caseId: string; patientId: string; patientName: string; doctorName: string; amount: number; count: number }[];
  lateThisMonth: { amount: number; patients: number };
};
```
- Create: `src/components/finance/OrthoFinanceTab.tsx`: three figures + the late list with call and WhatsApp buttons (reuse the existing patient call/WhatsApp link helpers used on the Recover Payments screen).
- Modify: `src/app/(dashboard)/finance/page.tsx`: the tab strip near :1176 gets `{ id: "ortho", name: "تقويم" / "Ortho" }` when `orthoPlans` is on. `moneyTab === "ortho"` renders `OrthoFinanceTab`. Above the clinic list, when `lateThisMonth.amount > 0`, show one line "Ortho late this month: X EGP (N patients)", which selects the tab.
- Test: `tests/orthoFinanceSummary.test.mts` (+ `test:ortho-finance`).

- [ ] **Step 1:** Tests with two cases (one on time, one late 2 instalments): due/collected/stillToCome/late list exact numbers. A stopped writeOff case → not in the late list.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS. Check in the preview.
- [ ] **Step 5:** Commit `Ortho: finance Ortho tab and late line`.

### Task 11: No-change proof and full checks

**Files:**
- Create: `scripts/ortho-proof-dump.ts`. Given `--in <ledger-export.json> --out <figures.json>`, it runs `receivables`, `summarizeLedger` per month, `dailySheet`, `commissionByStaff`, `computePatientBalance` over the rows and writes the figures. It only reads files.

- [ ] **Step 1:** Export each live clinic's `ledger` + `staff` + `patients` read-only to the scratchpad (Admin SDK, read-only script in the scratchpad, never in the repo).
- [ ] **Step 2:** Create a temp worktree of `origin/main`. Run the dump script there (copy it in) and in this branch on the same export. `diff` the two outputs → must be identical. Also assert 0 live rows have `orthoCaseId` or category `Ortho Payment`.
- [ ] **Step 3:** Run every `test:*` script that CI runs (see `.github/workflows`), plus `npx tsc --noEmit` and `npm run lint` → all pass.
- [ ] **Step 4:** Remove the temp worktree. Write the proof result (counts + "identical") in the plan's PR notes. Commit `Ortho: no-change proof script`.
- [ ] **Step 5:** Stop. Report to the owner, show the Updates entry draft (AR/EN), and ask before any push.

## No-change proof

Run 2026-12-09, branch HEAD 98ee8dcd (contains origin/main 6f989dd2) against a temp worktree of origin/main at 6f989dd2.

- Export: read-only Admin SDK script (get() only, database `default`), kept outside the repo and never committed. 8 clinics, 5,780 ledger rows, 61 staff, 3,918 patients (1,256 patients with ledger rows).
- `scripts/ortho-proof-dump.ts` run on both trees over the same export, "today" fixed at 2026-12-09: receivables, summarizeLedger (whole ledger and each of 38 clinic-months), dailySheet, commissionByStaff, rollupPatients, and per patient the WhatsApp balance (computePatientBalance's arithmetic), patientMoneyTotals and patientAccount.
- Result: the two outputs are **identical** (byte for byte). The only key dropped before comparing is the branch's new `orthoWork: 0` on ledger totals (a new zero field, not a changed figure).
- Live ortho rows: **0** rows carry `orthoCaseId`, category `Ortho Payment`, or type `orthoWork`.
- Checks: `npx tsc --noEmit`, every unit suite CI runs, the lint baseline (24 errors = baseline 24, none in files this branch changed), functions parse check, `test:rules` and all eight emulator route suites: all pass. Plain `npm run lint` exits non-zero on the same 24 pre-existing errors, which is why CI uses the baseline check.

## Rulings made during the build

- Ruling R1: T1 lifetime identity = sum(workByDay) + unpaid parts of instalments due AFTER today (not dropped) = total − openingPaid (before any stop adjustment). Late unpaid amounts are already in workByDay — "remaining future dues" must not re-add them — cost if wrong: one test rewritten.
- Ruling R2: orthoState.workByDay holds only dates <= today (work is "done" when its day arrives; reports never show projected work) — owner said work = what falls due; cost if wrong: future-month reports would need a projection added later.
- Ruling R3: T8 implementer renders sampleReceiptPayload("payment") with the CURRENT code first and commits it as tests/fixtures/receipt-payment-before.html, then asserts equality after the change — cost if wrong: none.
- Ruling R4: Payments on stopped keepOwed/finalAmount cases are allowed (to collect what's owed); OVERPAY still applies against remaining — spec says due-but-unpaid stays owed — cost if wrong: route refuses a legit payment.
- Ruling R5: openingPaid pays oldest instalments first (brief's own test requires it) — cost if wrong: opening figure shortens plan instead.
- Ruling R6: keepOwed lifetime target = payments + still-owed (money clinic keeps or is owed), not literal "work so far"; stop adjustment may be negative — matches spec §6 "lifetime work equals money the clinic keeps" — cost if wrong: one month's work shifts by the ahead amount.
- Ruling R7: money beyond the plan total is unallocated; Task 6 route blocks it via OVERPAY — cost if wrong: none while OVERPAY holds.
- Ruling R8: Step 1 of allocation covers everything due on/before the payment date AND THEN the next upcoming instalment (the soonest unpaid one due after the payment date); only money beyond that comes off the last instalments as "ahead". The next-instalment part is NOT "ahead": its work counts on its own due date. — paying a few days early is normal at a desk; owner's "extra" means beyond this month's instalment — cost if wrong: one month paid ahead covers next month instead of shortening the plan's end.
- Ruling R8a: R8 applies only when NO instalment falls due exactly on the payment date (implementer's refinement; literal R8 broke the owner's example) — cost if wrong: a payment on a due date that is meant for next month shortens the plan end instead.
- Ruling R9: fixed-pay dentist on a finalAmount closing payment earns perInstalment × (amount ÷ regular instalment) — consistent "matching part" rule the owner chose — cost if wrong: owner may prefer % of final; changes one branch in share.ts.
- Ruling R10: Patient Finance screen hides ortho rows entirely; ortho payments are seen/edited only on the Ortho card (Task 8) — keeps the two money stories apart — cost if wrong: owner wants one combined statement; add a section later.
- Ruling R11: WhatsApp bot dossier + Sara patient file omit ortho payments from "last payment" for now — part 3 (alerts/WhatsApp) can add an ortho line — cost if wrong: an ortho patient asking the bot gets an incomplete answer.
- Ruling R12: Task 6 must refuse linking an ortho row to a procedure (ledger route) — carried into Task 6 dispatch.
- Ruling R13: receipts — statement and normal-payment "balance after" exclude ortho rows; the ortho payment row must still be findable by id so Task 8 can print its own receipt — cost if wrong: Task 8 needs to re-wire the lookup.
- Ruling R14: Reports loader (loadBaseReportData) and ClinicReport stay UNTOUCHED in Part 1. Checked: no Reports screen displays summarizeLedger.charged (they show income/expenses/lab/commission/net — cash), and several builders count any non-procedure/expense row as income, so injecting orthoWork rows there would inflate income. Ortho work on Reports moves to Part 4 (ortho reports). Daily sheet (done) is where "Work" shows in Part 1. summarizeLedger.orthoWork field stays (tested, harmless) — cost if wrong: owner sees no ortho work line in monthly Reports until Part 4; cash figures there are already correct.
- Ruling R15: edit-payment lab deduction counts lab already carried by ALL other payments (not only earlier ones) — avoids charging a lab bill twice — cost if wrong: lab attribution between payments shifts; total lab never exceeds bills.
- Ruling R16: edit-payment recomputes only the edited row's share; later rows keep their saved shares (same as ledger route today) — cost if wrong: small share drift on fixed-pay after edits.
- Ruling R17: an edit that leaves a "finished" case with remaining > 0 sets it back to "active" — a finished case must never owe money — to be added in fix loop.
- Ruling R18: fold minors 1 (touch case doc in take/edit-payment so parallel payments conflict for certain), 2 (NaN refused), 3 (no lab bill on finished case), 4 (payment date ≥ startDate and ≤ clinic today) into fix round 1 — all money-safety, cheap — cost if wrong: none.
- Ruling R19: skip per-patient ACTIVE_EXISTS marker (in-transaction query already gives 200+409 under test; marker needs new rules) — cost if wrong: rare duplicate active case under cross-instance race.
- Ruling R20: reopening a finished case on edit/delete is never refused even if a newer active case exists — money owed must show somewhere; rare — cost if wrong: two active cases for one patient until admin finishes/stops one.
- Ruling R21: start-case refuses a startDate after clinic today (a future case could take no down payment) — staff open the case the day the patient starts — cost if wrong: can't pre-register a case; folded into Task 7 dispatch.
- Ruling R22: refund cap excludes openingPaid (money taken before the app carries no recorded share) — cost if wrong: a refund covering pre-app money must be entered as a normal expense.
- Ruling R23 (overrides plan text "paid: refundAmount"): refund expense row stores paid 0, cost = amount = refundAmount, per buildManualEntryRow convention — cost if wrong: none (orthoPaymentFromLedger falls back to amount).
- Ruling R24: a case stopped with ending "refund" locks its money: ledger delete of the "Ortho Refund" row → 409 ORTHO_ROW; edit-payment and ledger delete of that case's payments → 409 CASE_CLOSED — cost if wrong: a mistaken refund needs a manual correction (owner/admin).
- Ruling R25: stopped keepOwed/finalAmount cases keep Take payment while money is owed (consistent with R4) — cost if wrong: one condition.
- Ruling R26: ortho receipt shows "Remaining on the ortho case" instead of the account balance row; voucher template prints ortho lines too — cost if wrong: receipt wording tweak.
- Ruling R27: Edit button per non-refund payment on the Ortho card (finance.edit; hidden on refund-stopped cases) — R10 sends staff there.
- Ruling R28: ortho pay is Admin-only in practice (staff docs are Admin-write in rules); ortho.manage is an extra gate, no rules loosening — same as commission rates today — cost if wrong: a non-admin manager can't set ortho pay.
- Ruling R29: no "clear" for ortho pay; 0% stops it — cost if wrong: cosmetic.
- Ruling R30: Ortho tab figures are for the calendar month of today (period picker ignored there); collected doesn't net refunds (caption says so); branch filter by case's branch — cost if wrong: owner wants past-month ortho view → Part 4 reports.
- Ruling R31: bring origin/main (6f989dd2+) in by MERGE (not rebase — 40+ reviewed commits keep their SHAs, ledger stays valid), local only, before Task 11; ortho exclusion added to src/lib/patientMoneyTotals.ts; new main features (finance.see/seesPatientMoney) gate the Ortho tab like Finance — cost if wrong: a messier history; squash at ship if the owner prefers.
- Ruling R32: Ortho tab hidden in chair mode even with finance.see (no read-only ortho card yet) — cost if wrong: dentist can't see ortho money in chair mode until Part 2/3.
- Ruling R33: Finance page stays ungated by finance.see (main's choice); only the Ortho tab/late line/reads need seesPatientMoney — cost if wrong: consistency with main.
- Ruling R34: one fix wave = I-1, I-2, M-2, M-3, M-4, M-7, M-8, M-10 + 10b comment. Deferred & told to owner: M-5 (nightly Excel/Reports no ortho Work → Part 4), M-6 (plan change rewrites past Work, spec), M-9 (catalogue entry + permission visible to all).

- Owner 2026-12-09 (overturns R21): a case MAY start on a future date; a payment may be dated from the earlier of the start and the day the case was opened; money paid ahead before the start counts as work on the start date; a move before the start replaces the first orthodontist.
- Owner 2026-12-09 (overturns R10, R11, R13 in part): ortho IS shown on the patient Money tab (its own tinted card), the statement and receipts, the WhatsApp bot, Sara, the AI assistant and the dentist app's money data. It stays a separate block: never added into the account's charged/paid/owes, and clinic-wide "owes us" lists stay ortho-free. Only late instalments are overdue. The automatic WhatsApp balance messages (patientNotifications / send-patient-message summary) still leave ortho out, awaiting the owner's yes.
- Owner 2026-12-09 (overturns R32): the Ortho tab and the Money-tab ortho card show in chair mode for anyone with "See patient money"; the Money tab stays read-only in chair mode.
- Round 2 polish: receipts print a late line only when something is late; the Finance Clinic line is now "Ortho late" with the full late amount (was this month's only); ortho screens use 0-9 digits in Arabic; the phone instalment list is stacked. No-change proof re-run on f026a8a4 over 8 clinics / 5,839 rows / 3,931 patients incl. bot dossier and Sara patient file: identical; 0 live ortho data.

## Deferred minors (known, not fixed in Part 1)

- Task 1: minor (deferred): opening > kept rows / finalAmount < openingPaid → Task 6 route validation (also months<=0, total<down)
- Task 1: minor (deferred): plan change rewrites past ortho workByDay — note for report tasks
- Task 1: minor (deferred): allocateNext is display/share-only; Task 6 must not store allocations as truth
- Task 1: minor (deferred): status finished treated as active — confirm in Task 6
- Task 1: minor (deferred): second early payment in same period goes ahead (arguably correct)
- Task 2: minor (deferred): fixed share divides by regular instalment → full plan can be piastres off fromDown+months×perInstalment
- Task 2: minor (deferred): clinicProfit can be negative in fixed mode (lab + large fromDown) — reports must tolerate
- Task 2: minor (deferred): readOrthoPay accepts "1e2"/"0x10"
- Task 2: minor (deferred): no fixed-mode tests for stopped case / openingPaid
- Task 3: minor (deferred): rules read test on unseeded doc (matches ledger_audit tests)
- Task 4: minor (deferred): "identical without ortho rows" tests compare new-vs-new; old-vs-new proof is Task 11
- Task 4: minor (deferred): AppointmentMoneyTab receipts list shows ortho receipts not in its paid figure — note for Task 8
- Task 5: minor (deferred): finance page sheetRows memo reads localYmd() without dep (past-midnight staleness)
- Task 5: minor (deferred): no guard if orthoState throws on a malformed plan → Finance page crash for ortho clinic (consider per-case try/catch in final fix wave)
- Task 5: minor (deferred): commit title overstates ("and reports"); "ortho_plans" literal; duplicated num/millis helpers
- Task 6: minor (deferred): /api/records/restore can restore a deleted ortho payment without OVERPAY check — final review
- Task 6: minor (deferred): readDoctor accepts any staff role; method no length cap; day-default differs from ledger route (intentional)
- Task 7: minor (deferred): deduction branchId = refund's branch; refundMethod free text; no non-round share test; Finance refund row links to finance tab where ortho rows are hidden
- Task 8: minor (deferred): receipt "next due" ignores late instalments (late only inside Remaining)
- Task 8: minor (deferred): Finance-page reprint of an ortho row prints "Payment on account" → Task 10 should route/handle; ortho tab must follow finance.see after rebase; extra EN/voucher fixtures; device vs clinic date near midnight
- Task 8: minor (deferred): EditPaymentPanel sends method "Cash" when stored row had none; panel stays open after a live refund-stop (server refuses)
- Task 9: minor (deferred): AR "مش متحدد" flagged as typo — it's valid Egyptian colloquial, kept; Number() accepts 1e3/0x10 (harmless)
- FOLLOW-UP (main, not ours): discount_requests + call_reminders missing from MCP_SERVER_ONLY_COLLECTIONS — tell parent session.
- Task 10b: minor (deferred): finance/page.tsx:395 comment claims patient-page gate parity (it differs, per R33) — fix comment in final wave
