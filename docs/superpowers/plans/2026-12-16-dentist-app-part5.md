# Dentist app part 5: the Plan tab

**Goal:** the patient file's Plan tab, looking like the prototype, on the website's real plans.

**Architecture:** the phone shares the website's own plan files (`src/lib/plansV2.ts`,
`planProgress.ts`, `planBooking.ts`, `plan-v2/jobActions.ts`) and adds one pure file,
`apps/staff/src/logic/plan.ts`, that turns plans + notes + bookings into what the tab shows and
into the exact records and requests the website itself writes.

**Spec:** `docs/superpowers/plans/2026-12-16-dentist-app-roadmap.md` (row 5) and
`apps/staff/design/prototype/Profile.dc.html`.

## Global constraints

- Website files only gain; nothing existing changes behaviour.
- Agreed work is not charged. A treatment is charged once, by the website's route, when started.
- No price anywhere without "See patient money".
- Old plans (no `planVersion`) are never opened or rewritten.

## Tasks

1. Share the plan files: move the pricing rule to `src/lib/pricingMode.ts` (re-exported), list the
   four files in `apps/staff/shared-libs.json`. Check: `npm run test:staff-shared`.
2. `logic/plan.ts` test-first (`tests/staffApp/plan.test.mts`): `planTabView`, `optionSheet`,
   `showCards`, `chooseFields`, `renameFields`, `addLineFields`, `newOptionFields`, `newPlanFields`,
   `lineFromForm`, `startJob`, `jobRequest`.
3. Data: `data/usePlans.ts` (live list, `savePlan`, `createPlan`).
4. Screens: `ui/file/PlanTab.tsx`, `ui/file/PlanSheets.tsx` (option, start, show to patient),
   `screens/PlanStep.tsx` + `app/plan-step.tsx`, wiring in `screens/PatientFile.tsx`, the Plan tab
   in `tabsOf`.
5. Seed two plans; browser check beside the prototype in English and Arabic, and without the money
   permission; differences list and README.

## Review focus

- Switching away from an option with charged work must be refused.
- A second press on Start must not charge twice (the route answers once).
- A later visit must add nothing to the account.
- A dentist without the money permission must see no price on any plan screen.
- A plan with no dentist must say so instead of failing on the server.
