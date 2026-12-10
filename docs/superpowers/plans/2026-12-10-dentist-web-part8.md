# Dentist web part 8 — Plan jobs: Start, Charge, Complete, Bill, Cancel (W4 part 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lines of a v2 plan can be charged, started, completed, billed and cancelled from the Plan tab, each job charged exactly once, and a treatment saved directly that matches a planned job can be linked to it instead of being charged twice.

**Architecture:** A plan job's progress lives on its clinical notes, never copied onto the plan: notes carry optional `planId`, `planOptionId`, `planLineId`, `planVisit` (1-based). All charging goes through the existing clinical procedures route (server, Admin SDK, existing price/discount/payer/limit logic). Charge-once = a fixed `requestKey` `pl_{planId}_{lineId}` for the first visit (same doc id → `repeat:true`) **plus** an in-transaction check that no other note already holds that `planId`+`planLineId`+`planVisit 1`. Later visits are Continue notes (cost 0). The Plan tab reads the patient's notes and derives each line's state.

**Tech Stack:** Next.js 15, Firebase Admin + client, `npx tsx` tests, Firestore-emulator route tests.

**Sources:** spec `docs/superpowers/specs/2026-12-06-dentist-app-design.md` decision 6 (final ruling) and W4; memory `plan-builder-v2.md` rounds 3-5 (row order Cancel · Start · treatment; started line blue, completed green; tick boxes + quick buttons Start/Complete/Bill/Cancel; Bill → pay pop-up, button turns "Paid"); prototype `C:/Users/PC/AppData/Local/Temp/claude/s/339259907444/scratchpad/plan-proto/logic.js`; part 7 code `src/lib/plansV2.ts`, `src/components/patients/plan-v2/`.

## Global Constraints

- **Owner's top rule: old records are not affected.** Notes without plan fields behave exactly as today in every route action, report and screen. Old plans (no `planVersion`) get no buttons. No backfill.
- **Money (owner, final 2026-12-09):** a job is charged ONLY by Start or by Charge on ticked jobs. Booking never charges (part 9 keeps that); appointment cancel/no-show never removes money. Never twice.
- Line states (derived): Planned (no note) · Charged (first note, status Planned) · Started (a note Ongoing) · Done (last visit's note Completed) · Cancelled (`cancelled: true` on the plan line). Colours: started blue, done green (prototype tokens).
- Charge: creates visit-1 note status "Planned", charged at the line's net price minus its share of the plan discount, `round2(planDiscountAmount * lineNet / optionNet)` (deterministic per line, so charging lines one by one or together gives the same figures). Payer = line payer; dentist = line dentist or plan dentist. Over the dentist's discount limit → existing W7 behaviour (full price + discount request).
- Start: no note → create visit-1 note "Ongoing" (charged, same key). Visit-1 note Planned → status change to "Ongoing". Visit n>1 → Continue from the previous visit's note with `planVisit n` (cost 0), status "Ongoing".
- Complete: status change to "Completed" on the current visit's note (lab auto-fit from part 6 still applies).
- Bill: opens the existing payment flow for that job's charge (find the existing pay dialog used by the Money tab/appointment money tab; Cash/Card/InstaPay, part payments, oldest-first when several ticked). Button shows "Paid" when the charge is fully paid. Only after charged.
- Cancel: not charged → set line `cancelled: true` (plan write, no money). Charged, unpaid, not Completed → existing delete path (removes note + charge), then `cancelled: true`. Has any payment → refuse: EN "This treatment has a payment. Refund it from the Money tab first." / AR "العلاج ده عليه دفعة. رجّعها من تبويب الفلوس الأول." Completed → refuse: EN "Done treatments can't be cancelled." / AR "العلاج اللي خلص مينفعش يتلغي."
- Link-ask: when a note is saved directly (not from a plan) for a patient with an Active v2 plan, and a not-charged, not-cancelled line has the same `serviceId` and shares a tooth (or both have no teeth), ask ONCE per save: EN "It's in Plan "{title}" — mark it done there?" / AR "ده موجود في خطة "{title}" — نعلّمه هناك؟". Yes → link the saved note (route update sets plan fields only if the note has none and the line has no note). No → nothing. Never charges.
- Permissions: Charge/Start/Complete/Cancel need what the procedures route already requires for create/status/delete; Bill needs the existing payment permission. Buttons hidden when not allowed.
- Never write `undefined`. Repo CRLF. No regex lookbehind in client code. Android frozen. Tests never touch the live project.

## Review Focus

1. Double charge: Charge then Start; Start pressed twice fast; Start on two devices; link-ask "yes" after the line was charged meanwhile; Continue repeated — always exactly one charge per job.
2. An old note (no plan fields): create/update/status/delete/continue/move responses and writes byte-identical to today (existing route tests still pass unchanged).
3. Plan discount share with several lines: sum of charged shares never exceeds the plan discount; a line with 0 net.
4. Cancel of a charged job whose charge has a payment, an insurance approval, or a sent company sheet → refused with a clear message, nothing changed.
5. A plan edited after a line was charged (line deleted, service changed, moved to another option): the note keeps its charge; the Plan tab shows the orphan as "Charged · no longer in this plan" and never re-charges.

---

### Task 1: Route — plan fields and charge-once

**Files:** `src/app/api/clinical/procedures/route.ts` (`noteFields` ~373-406, `ledgerFields` ~408-446, create ~527-655, continue ~1253-1320, update for link), `src/lib/moneyApi.ts` (~428-480 wrappers: optional plan fields), Create `src/lib/server/planLink.ts`; Test `tests/planChargeRoute.test.mts` (emulator; `test:plan-charge-route`, add to the CI emulator job like part 6's route suites).
**Produces:** create accepts optional `plan: { planId, optionId, lineId, visit }`; server validates the plan doc is v2, same patient, line exists in that option with the same `serviceId`, not cancelled; in the transaction refuses (409 `alreadyCharged`, returning the existing note id) if another note holds the same `planId`+`lineId`+`visit 1`. Continue accepts the same `plan` with `visit > 1` and an optional `requestKey`. Update accepts `linkPlan` (only when the note has no plan fields and the line has no note). Note and ledger row both carry the plan fields.
- [ ] Failing emulator tests for Review Focus 1, 2 (existing route suites unchanged and passing), 5; link rules → FAIL → implement → PASS → commit "Clinical route: plan jobs are charged once".

### Task 2: `src/lib/planProgress.ts` — derive line states

**Produces:** `lineStates(plan: PlanV2, notes: ClinicalNoteLite[], ledger?: LedgerLite[]) → Map<lineId, { state, notesByVisit, chargeRowIds, paid, balance }>`; `planDoneCount(plan, notes)` ("x of y done" on plan cards); `planDiscountShare(option, planDiscount, lineId)`; `matchPlannedLine(activePlans, savedNote)` for link-ask; orphan detection.
- [ ] Failing unit tests (every state, multi-visit, orphan, discount share sums, match rules) → implement → PASS → commit "Plan progress: line states from clinical notes".

### Task 3: Plan tab buttons

**Files:** `src/components/patients/plan-v2/PlanSheet.tsx`, `PlanBuilder.tsx`, `PlansRow.tsx` (done counts), the existing pay dialog (reuse, don't fork); Test `tests/planActionsUi.test.mts` (`test:plan-actions-ui`, add to CI).
- Row order Cancel · Start · treatment (prototype); row buttons Start / Complete / Bill (→ Paid) / Cancel by state; tick boxes + toolbar quick buttons Charge / Start / Complete / Bill / Cancel on ticked lines (oldest-first for Bill). Started line blue, done green. Charged lines are locked for service/teeth/price edits (show why); a toast after each action. Unsaved plan → actions disabled with "Save the plan first." / "احفظ الخطة الأول."
- [ ] Failing tests → implement → PASS (+ `npx tsc --noEmit`) → commit "Plan tab: Start, Charge, Complete, Bill, Cancel".

### Task 4: Link-ask on direct saves

**Files:** the direct-save callers (`ServiceEditorDrawer.tsx`, `ChartWorkspace.tsx`, `AppointmentMoneyTab.tsx`, booking `writeSessionProcedures`) — one shared helper + one small dialog; tests in `tests/planActionsUi.test.mts`.
- [ ] Failing tests (asks once; yes links via `linkPlan`; no does nothing; never asked when no Active v2 plan or no match; old flows unchanged when no match) → implement → PASS → commit "Saved treatment that is in a plan: ask to mark it there".

### Task 5: Spec "as built" + full suite

- [ ] Spec W4 "as built (part 8)". Prepush script (first-line cd to this worktree; add the new suites; `npm ci` in functions/ if missing) — all PASS. Commit "Spec: plan jobs as built".
