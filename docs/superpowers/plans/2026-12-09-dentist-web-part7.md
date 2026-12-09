# Dentist web part 7 — Plan builder v2, no money yet (W4 part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web Treatment Plan tab gets the owner's new plan builder (many plans per patient, options A/B inside a plan, an ordered sheet of treatments with visits/wait/minutes/dentist/payer, a tooth chart on top, a visit summary), and the price list gets visits + wait. **No money changes in this part**: nothing is charged, started or billed yet (that is part 8).

**Architecture:** Same collection `clinics/{id}/treatment_plans`; new documents carry `planVersion: 2`. Old documents (no `planVersion`) open in today's component exactly as now. A pure library `src/lib/plansV2.ts` holds the model, parsing, the visit schedule and a "legacy copy" (flat `steps[]`, `visits[]`, `total`, `status`) written on every v2 save so reports, campaigns, PDF, WhatsApp send, translate, MCP and restore keep working unchanged. Client writes under the existing rule (`clinical.edit`); rules unchanged.

**Tech Stack:** Next.js 15, Firebase client, `npx tsx` tests.

**Sources:** spec `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §6 W4 (superseded where below differs); owner rulings in memory `plan-builder-v2.md`; owner-approved web prototype source (rounds 1-5) in `C:/Users/PC/AppData/Local/Temp/claude/s/339259907444/scratchpad/plan-proto/` — `logic.js` (behaviour), `gen.cjs` + `Plan.dc.html` (look), `t2-t6.js` (behaviour tests: port the relevant ones).

## Global Constraints

- **Owner's top rule: old records are not affected.** No conversion, backfill or script. Old plans: shown, printed, sent and deleted exactly as today (owner 2026-12-09 "Show as they are"). Old services: new fields written only when the admin fills them.
- **Money (owner 2026-12-09, replaces spec decision 6 and the earlier "charge at booking"):** a plan job is charged ONLY when someone presses Start on it, or ticks jobs and presses Charge. Booking never charges; cancelling an appointment never removes money. → Part 7 has no Start/Charge/Bill buttons at all.
- Price list: new optional `visits` (int ≥ 1) and `waitDays` (int ≥ 0) on services; minutes reuse the existing `durationMinutes`. Blank = 1 visit, no wait, 30 min. No starter values (owner refused).
- Plans: many per patient, any size, several can be Active; `planStatus: "draft" | "active" | "finished"`. Options A/B/C… inside a plan (`options[]`, editable name, `chosenOptionId`). Nothing moves between plans.
- Each line: service, teeth (`number[]`, FDI), optional "N per visit", visits, optional step names, wait after it (days), minutes per visit, dentist (default = plan's dentist), payer (direct insurers only — reuse how today's plan picks `payerId`), unit price from the plan's price list, optional discount per line + whole-plan discount (shown only; limits are enforced when charging in part 8).
- Order: up/down arrows AND drag. "Same visit as above" joins a line into the previous visit; waits are filled with later lines automatically; a job can be moved to another visit (prototype `logic.js` is the reference for the schedule algorithm).
- Summary: visit list + "about 9 visits · 4 months" / "حوالي ٩ زيارات · ٤ شهور".
- Chart on the Plan tab: done work from clinical notes (solid, existing `toothTreatments.ts`) + planned lines of the open plan (dashed). Tapping teeth filters the sheet with the yellow chip "Only UR6 · 2 lines · Show all"; a new line from a tooth waits at the top until the service is picked, then drops to the end with a toast "treatment 7 of 7". Teeth labels follow the clinic's numbering setting (W3 helper).
- Diagnosis page chart: also shows done + planned work, with a small switch "Diagnosis only" / "التشخيص بس" (default shows everything).
- Never write `undefined` to Firestore (omit the key). Repo stores CRLF. No regex lookbehind in client code. Android frozen: never touch `android/`. Never write to the live project in tests.

## Review Focus

1. An old plan (no `planVersion`) opens in today's editor, saves byte-identical fields, prints and sends as today.
2. A v2 plan appears in the Reports "Treatment Plans" tab, the marketing campaign audience and the PDF/WhatsApp send with sensible figures (legacy copy), and never crashes an old reader.
3. A service with no `visits`/`waitDays`/`durationMinutes` gives 1 visit, 0 wait, 30 min; editing an old service without touching the new fields writes no new keys.
4. Schedule: "same visit as above" on the first line, a wait longer than every later line, a line with 0 visits, 20+ lines — no crash, sensible summary.
5. Two plans active on the same tooth: chart and filter still show both; deleting a v2 plan goes through the recycle bin like today.

---

### Task 1: Price list — visits and wait

**Files:** `src/components/settings/ServiceFormDialog.tsx` (beside `durationMinutes` :35/160/333 and `fitsLab`), `src/components/settings/PriceListWorkspace.tsx` (:522-524), `src/components/settings/PriceListImport.tsx` (:120-122), the service type/parse wherever `fitsLab` was added in part 6. Test `tests/serviceVisitsFields.test.mts` (`test:service-visits`, add to CI).
- Labels: "Visits" / "عدد الزيارات", "Wait after (days)" / "استنى بعدها (أيام)", help "Blank = 1 visit, no wait." / "فاضي = زيارة واحدة من غير انتظار."
- [ ] Failing tests (parse junk → absent; write only when set or already present; importer columns optional) → implement → PASS → commit "Price list: visits and wait per treatment".

### Task 2: `src/lib/plansV2.ts` — model, schedule, legacy copy

**Produces:** types `PlanV2`, `PlanOption`, `PlanLine`; `isPlanV2(doc)`; `toPlanV2(doc)` (tolerant parse); `lineDefaults(service)` ({visits, waitDays, minutes}); `buildSchedule(option): ScheduledVisit[]` (`{index, lines:[{lineId, step, stepName?}], minutes, waitAfterDays, dentistIds}`); `planSummary(option, lang)`; `optionTotals(option, planDiscount)`; `legacyCopy(plan): {steps, visits, total, status}` (status: draft→"draft", active/finished→"accepted"); `newLineId()`.
- [ ] Port prototype `t2-t6.js` cases that are about the schedule/summary/totals/filter into `tests/plansV2.test.mts` (`test:plans-v2`, add to CI) + Review Focus 3-4 + legacy copy shape matching `plansStats.ts:63-103` and `treatmentPlanPdfHtml.ts` expectations → FAIL → implement → PASS → commit "Plans v2: model, visit schedule, legacy copy".

### Task 3: Plan tab — builder UI

**Files:** `src/components/patients/PatientTreatmentPlanTab.tsx` (route v2 docs and "New plan" to the new builder; keep old code path untouched for old docs), Create `src/components/patients/plan-v2/` (PlansRow, OptionsRow, PlanSheet, PlanChart, PlanSummary, LinePicker), `src/lib/toothTreatments.ts` (add planned-dashed source for given plan lines), Test `tests/planBuilderUi.test.mts` (`test:plan-builder-ui`, add to CI).
- Look and behaviour follow the prototype (rounds 3-5): plans row of cards (name, date, "x of y done" — 0 for now, Draft/Active/Finished) + "New plan"; options row (A/B, rename in title, "Choose this option"); sheet with every column a searchable dropdown (service → price/visits/minutes autofill); "+ Add a treatment" in the top toolbar; tick boxes (used in part 8 — present but only "Delete" / "Move to visit" actions now); visit sub-lines; summary card; print/PDF + WhatsApp send reuse today's buttons fed by `legacyCopy`. Luxury-by-restraint styling; black/yellow accent rules (yellow is a fill, never text).
- Saves: `addDoc`/`updateDoc` with `planVersion: 2`, the v2 fields, and `legacyCopy` fields. Debounced autosave like today's tab if it has one; otherwise explicit Save.
- [ ] Failing source/behaviour tests (old doc → old editor; v2 doc → new builder; save payload has legacy copy and no undefined; filter chip text EN/AR; tooth tap flow) → FAIL → implement → PASS (+ `npx tsc --noEmit`) → commit "Treatment plan tab: the new plan builder".

### Task 4: Diagnosis page shows done + planned

**Files:** `src/app/(dashboard)/patients/[id]/diagnosis/page.tsx` (:325 pass `treatments`), test in `tests/planBuilderUi.test.mts`.
- [ ] Failing test (treatments passed; switch hides them; teethData writes unchanged) → implement → PASS → commit "Diagnosis chart shows done and planned work".

### Task 5: Spec "as built" + full suite

- [ ] Spec: replace W4 money wording with the 2026-12-09 rulings and mark part 7 as built; list part 8 (Start / Charge / Complete / Bill, booking "Agreed work" ticks without charging, clinical-notes tab grouping + filters, "it's in Plan X — mark it done there?" link, discount limits on charge). Run the prepush script (`C:/Users/PC/AppData/Local/Temp/claude/s/339259907444/scratchpad/prepush.sh`, first-line cd to this worktree, add the new suites) — all PASS. Commit "Spec: plan builder v2 part 7 as built".
