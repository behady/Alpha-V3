# Sara makes treatment plans, and asks with buttons when unsure

Owner approval: 2026-12-16 ("yes, start"). Builds on the live talk-first log-work summary
(`2026-12-16-sara-talk-first-log-work.md`) and the Plan tab v2 (`src/lib/plansV2.ts`).

## Owner answers

- Status: Sara asks each time. The two save buttons ARE the question: [احفظها مسودة] [احفظها وفعّلها].
- Options: yes. «يا إما زرعة يا إما كوبري» makes Option A and Option B in one plan.
- Order: as said. Visits, waits and minutes come from the price list (`lineDefaults`), as the Plan tab does.
- Questions: one question with buttons. Tapping a button = typing that answer.
- Asking applies to plans AND to logging work.

## What the dentist sees

1. Says the plan: «محتاجة تنظيف، وحشو عصب وطربوش زيركون في 6 تحت شمال، وفي 6 فوق يمين يا إما زرعة يا إما كوبري».
2. Sara: one head line, then a plan summary built from DATA (never the model's words):
   each option, its lines (treatment + tooth + price), its total and «حوالي 6 زيارات · 3 شهور».
3. Buttons: [احفظها مسودة] [احفظها وفعّلها] [افتحها في الخطة] (saves as draft, opens the Plan tab).
4. A correction by talking («خلي الزرعة 10 آلاف», «شيل التنظيف») rebuilds the SAME summary.
5. Nothing is charged. A plan saves nothing in the ledger; charging stays as today (Start / booking).

## Asking when unsure (plans and work)

One question, with buttons, saving locked until it is answered:
- a tooth without its side or jaw (exists) — no buttons, or [يمين] [شمال] / [فوق] [تحت];
- tied rows (exists, text only) — now one button per row;
- a name not on the price list (NEW): nearest rows as buttons + [سجّلها بالاسم ده]
  (`keep_name` on the item accepts it as said);
- a price in words she cannot read (exists);
- which dentist (exists) — now a button per dentist.

## Pieces

- `src/lib/sara/planDraft.ts` (pure): `buildPlanDraft` → `PlanDraft`; reads each said line with the
  same helpers as `buildTreatmentDraft` (teeth, tooth type, matching, prices in words, place-only
  labels). `planFromDraft(draft, status)` → `PlanV2` for `planWritePayload`. Compact/read/prompt line
  for the open plan, like the work draft.
- `treatmentDraft.ts`: the question gains `choices`; "not on the list" asks; `keep_name`.
- Route: tool `make_plan` (same permission as `log_treatment`: clinical.edit, web widget only).
  Returns `{ reply: planHead, planDraft }`. The open plan rides in `openPlanDraft`; a correction
  re-sends the WHOLE plan with the same draft id.
- Widget: `PlanSummary` card, choice buttons under both summaries, the open plan sent with the next message.
- Save: client `addDoc` to `treatment_plans` with `planWritePayload` + patient fields, `source: "sara"`,
  exactly as the Plan tab creates one (same rules, same permission).

## Not in this version

Adding lines to an existing plan; sending the plan on WhatsApp from the chat.

## Tests

`tests/sara.test.mts`: plan from words (options, common lines, order, prices, visits), questions with
choices (tooth, tie, not on list, keep_name), `planFromDraft` writes no `undefined`, status draft/active.
