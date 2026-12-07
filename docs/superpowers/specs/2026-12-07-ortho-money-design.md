# Ortho module — Part 1: the money (design)

Date: 2026-12-07. Owner's answers: `2026-12-06-ortho-module-questions.md`.
Approach chosen by the owner: **A — the plan lives in its own ortho record; only payments go into the money book.**

## The whole module, in four parts (each gets its own design)
1. **Money (this document):** ortho case, instalment table, ortho payments, true finance numbers, ortho late list, ortho receipt.
2. Patient Ortho tab in full + "Add ortho" button: stages, aligner trays, ortho price list with packages, next-visit booking on the orthodontist's days, the AI x-ray analysis moved over.
3. Orthodontist's own view, late/missed-visit alerts, WhatsApp messages.
4. Ortho reports; delete the old `/ortho` page.

Part 1 adds only a small Ortho card in the patient's file, enough to start a case, see its table, take payments and close it. Part 2 grows that card into the full tab.

## Goal
An ortho case never lands in one month and never raises a false "owes us" alarm. Each month shows only what fell due (plus any extra paid). Late ortho money is seen on its own list.

## Hard rules
- No existing ledger row, price, staff rate or report figure changes. Every reader of old data returns exactly what it returns today.
- New add-on switch **`orthoPlans`**, OFF for every clinic and every plan. (The old `ortho` switch is ON for paid plans and gates the old AI page; it is NOT reused.)
- Money writes go through the server (Firestore already denies client `ledger` writes).
- No insurance in ortho. Ortho is patient cash only.

## 1. The ortho case record
New collection `clinics/{clinicId}/ortho_plans/{caseId}` (separate from the old `ortho_cases`, which part 2/4 retire). Fields:

| Field | Meaning |
|---|---|
| `patientId`, `patientName` | the patient |
| `doctorId`, `doctorName` | current orthodontist |
| `doctorHistory[]` | `{doctorId, doctorName, from}` for every move |
| `total`, `downPayment`, `months` | agreed numbers |
| `dueDay` | day of month each instalment falls due (1–28) |
| `startDate` | YYYY-MM-DD; the down payment is due on this date |
| `openingPaid` | "already paid before" for cases started before the module (no ledger row, no work done, no commission) |
| `labBills[]` | `{id, amount, date, note}`; added any time |
| `status` | `active` \| `finished` \| `stopped` |
| `stop` | when stopped: `{date, ending, finalAmount?, note, by}` |
| `branchId` | when the clinic has branches |
| `createdAt/By`, `updatedAt/By` | audit |

Only one `active` case per patient at a time.

## 2. The instalment table (worked out, never stored)
One pure module, `src/lib/ortho/schedule.ts`, used by every screen and by the server:

- **Table:** the down payment is due on `startDate`. `months` instalments of `(total − downPayment) / months`, rounded to whole pounds; the rounding difference goes to the last one. Instalment *n* is due on `dueDay` of month *n* after the start (a month with fewer days uses its last day).
- **Applying money:** the opening figure first, then each ortho payment in date order:
  1. it covers what is already due and unpaid on its date, oldest first (down payment first);
  2. whatever is left comes off the **last** instalment, then the one before it (the plan gets shorter).
- **Work done** on a day = the part of any instalment falling due that day that was NOT already paid ahead + any part of a payment that day that went to future instalments (step 2). Over the life of a case the work-done days add up exactly to `total − openingPaid`. Instalments paid ahead of time count no work when their month arrives.
- **Late** = an instalment past its due date and not fully paid. Worked out on read, so no nightly job is needed. One late instalment flags the case.
- **Remaining** = total − openingPaid − all ortho payments (a stopped case uses its ending instead, see §6).
- Changing `total`, `months` or `dueDay` redraws the table; past payments re-apply by the same rules.

## 3. Taking an ortho payment
Server route `POST /api/ortho` (actions below), same auth, clinic and branch checks as `/api/finance/ledger`.

`take-payment` writes ONE ledger row in a transaction:
- `type: "payment"`, `category: "Ortho Payment"`, `orthoCaseId`, `procedureId: null`, `paid` = `amount` = the money, `method`, `date`, patient, `branchId`.
- The receipt number from the same counter as every payment.
- `doctorId/doctorName` = the case's current orthodontist.
- `doctorCommissionAmount`, `doctorCommissionPercentage`, `labFee`, `clinicProfit` worked out from the orthodontist's **ortho pay** (below).

Because it is an ordinary `payment` row, cash totals, the daily sheet "Paid" column, the Finance cash list and the dentist's earnings (Team page, pay reports) pick it up with no change.

**Ortho pay per dentist**: a new staff field `orthoPay`, set on the Team page; it is separate from `commissionPercentage`/`commissionByList` and never changes them.
- `{ mode: "percent", pct }`: any unpaid case lab bills are taken off this payment first (oldest first, as the lab fee works today). The share is `(payment − lab taken) × pct`.
- `{ mode: "fixed", fromDown, perInstalment }`: the share is the matching part: `fromDown × (part of this payment that went to the down payment ÷ down payment)` + `perInstalment × (part that went to instalments ÷ instalment amount)`. Lab bills are the clinic's cost and do not change a fixed share.
- No `orthoPay` set → share 0, and the payment screen warns "this orthodontist has no ortho pay set".

**Moving to another orthodontist** (`move-doctor`) changes `doctorId` and adds to `doctorHistory`. Past rows keep their saved share. New payments go to the new orthodontist.

**Correcting a mistake:** an ortho payment is edited or deleted through the same ledger route and permissions as any payment today. The table redraws itself.

**Receipt:** the normal receipt plus four lines: paid today, total paid so far, remaining, next due date + amount.

## 4. Where the numbers show
- **Cash and income:** no change (ortho payments are payments).
- **Every "owes us" reader skips ortho rows** (`orthoCaseId` set): Outstanding Balances (`reports/receivables.ts`), Recover Payments (`paymentRecovery.ts`), the patient balance (`patientNotifications.ts`), Sara's debt answers (`sara/debts.ts`), `dentistHome.ts`, the WhatsApp balance message. This is done through one shared helper, `isOrthoRow(row)`. An ortho payment therefore never shows as "credit" against the patient's normal treatments.
- **"Work" / "Charged"** (daily sheet, `summarizeLedger` and the reports built on it): an extra **Ortho** figure equal to the ortho work done in the period, from §2. It is shown as its own line and added to the work total. Loaders read `ortho_plans` alongside the ledger only when `orthoPlans` is on.
- **Finance page:** one line, "Ortho late this month: X EGP (N patients)", which opens the Ortho tab.
- **New Ortho tab on the Finance page:** due this month vs collected this month; the late list (patient, amount, how many instalments, orthodontist, call/WhatsApp buttons); total still to come from active cases.

## 5. Patient file: the small Ortho card (part 1 only)
Shown only when `orthoPlans` is on:
- **Start case**: total, down payment, months, due day, orthodontist, optional "already paid before". The table shows before saving.
- **The case**: the table with paid / due / late marks, remaining, and next due date.
- Buttons: Take payment · Add lab bill · Change plan · Move orthodontist · Stop · Finish.

## 6. Closing a case
- **Finish** (all paid): status `finished`. Retention visits carry on with nothing owed.
- **Stop** (owner/admin): the admin picks one ending:
  1. *Keep what's owed*: instalments due up to the stop date stay owed. Future ones are dropped.
  2. *Write off the rest*: nothing more is owed.
  3. *Final amount*: owed = final amount − paid. Work done gets a one-off adjustment on the stop date so the case's lifetime work equals the final amount.
  4. *Refund*: a money-out row (`type: "expense"`, `category: "Ortho Refund"`, `orthoCaseId`). The admin ticks whether the orthodontist's share of the refunded amount is taken back. If yes, a deduction is written through the existing staff settlements (Team page).
- Write-off and refund lower that case's work done by the same amount on the stop date, so lifetime work always equals the money the clinic keeps.

## 7. Who can do what
- Start a case, take a payment: whoever can take payments today.
- Change plan, move orthodontist, stop, refund, set ortho pay: owner/admin. This is a new permission `ortho.manage` (default ON for owner/admin only).
- Every action is written to the activity log.

## 8. Testing and the safety proof before any push
- Unit tests for `schedule.ts`: rounding, short months, paying ahead from the end, partial payments, opening figure, plan changes, each stop ending, and lifetime work = money kept.
- Unit tests for the ortho share: percent with lab bills, fixed with partial and ahead payments, move of orthodontist.
- Route tests on the Firestore emulator: take payment, receipt number, refund + deduction, permissions, switch off → refused.
- **No-change proof:** run receivables, `summarizeLedger`, the daily sheet and the commission totals on a copy of live data before and after. Every figure must match to the pound, because no live row has `orthoCaseId`.
- The full CI suite before any push. Push only on the owner's yes.

## Out of scope for part 1
Price list and packages, stages, aligner trays, booking, alerts, WhatsApp, dentist view, ortho reports, and removing the old page (parts 2–4).
