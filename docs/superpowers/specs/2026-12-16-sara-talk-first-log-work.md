# Sara: log work by talking, save with one button (2026-12-16)

Owner approved 2026-12-15 ("yes I like this"). Replaces the editable form card as the FIRST thing
the dentist sees after "I did X for Y". The form stays, behind a تعديل button.

## What the person sees

```
تمام، هسجّل لفاطمة السيد:
• حشو عصب ضرس 36 — 800 (القائمة 1200)
• طربوش زركونيا 36 — 2000 (القائمة 5000)
  في خطة العلاج: هيتعلّم «اتعمل» مش هيتضاف جديد
الإجمالي 2800. أسجّل؟
[سجّل] [تعديل]
```

- Rendered by the widget from the draft DATA (never model-written prices). The model only adds one
  short line above it when it must ask something.
- "(القائمة X)" only when the price differs from the list price.
- `× n` shown when one price is charged per tooth on several teeth: `طربوش 36,37 — 2000 × 2 = 4000`.
- Patient's own list named when it is not the clinic default: `(قائمة VIP)`.
- Dentist named when it is not the asker (admin logging for someone), date named when not today.
- Talking changes the SAME summary ("خلي الطربوش 2500", "26 مش 16", "شيل التنضيف"): the model calls
  `log_treatment` again with the full corrected list; the widget replaces the open draft in place.
- [سجّل] saves. [تعديل] opens the existing `TreatmentDraftCard` prefilled from the draft (prices too).
- Nothing is written before سجّل.

## Server: building the draft (`src/lib/sara/treatmentDraft.ts`, pure, tested)

`log_treatment` gains:
- per item `price` (number): this visit's UNIT price when the person said one («طربوش ب2000»).
  It is this visit only, never a price-list change. Never ask "this visit or the list?".
- per item `discount_percent` (number) and `free` (boolean, a redo under warranty / no charge).
- top-level `dentist` (name): who did the work, when it is not the person talking.

`buildTreatmentDraft` adds, per item:
- **Tooth-type tie-break.** When the name ties between rows that differ only by tooth type
  (e.g. «حشو عصب أمامي / ضاحك / ضرس», "anterior / premolar / molar RCT") and a tooth number was
  given, pick the row whose name fits the tooth: FDI unit 1-3 anterior (أمامي، قواطع، انياب،
  front, anterior, incisor, canine), 4-5 premolar (ضاحك، ضواحك، premolar, bicuspid), 6-8 molar
  (ضرس، طواحن، molar, posterior, back); milk teeth 51-53/61-63/71-73/81-83 anterior, 54-55… molar.
  One left → picked, no question. Otherwise keep the options (the summary asks one question).
- `listPrice` (unit, from the patient's own list via the existing resolveListPrice), `price`
  (said price, else listPrice, `0` when free), `priceSaid`, `discountPercent`, `units`
  (the existing pricing-units rule for the row's pricingMode and the teeth), `total`
  (price × units, minus the discount).
- **Existing work, never a second charge.** The route also loads the patient's clinical_notes
  with status Planned or Ongoing. An item with the same service (serviceIds / procedure name) and
  overlapping teeth (or both without teeth) gets:
  - `action: "finish"` for an Ongoing note (root canal 2nd visit, crown prepared earlier, being
    fitted): saving marks THAT note Completed. No new charge. A said price is ignored and the
    summary says the price was set when it started.
  - `action: "already"` when the item is itself said to be still ongoing and an Ongoing note
    exists: nothing to save for it; the summary says it is already in progress.
  - `action: "planned"` for a Planned note: saving marks that note Completed (it charges once,
    at its stored price).
  - otherwise `action: "new"`. When a new item matches an Active v2 plan line (use
    `matchPlannedLine` from `src/lib/planProgress.ts` with the would-be note), carry `planMatch`
    so the save links it straight away (`linkProcedureToPlan`), with no extra dialog.
- **Dentist.** `dentist` named → the matching dentist on the staff list (one match, else the
  summary asks). None named → the asker when they are a dentist; else blank, and Sara asks
  "مين الدكتور؟" (one question).
- Draft gains `draftId` (kept when a correction rebuilds it: the route receives the open
  draft's id), `listName`, `total`, `today`.
- Prices are always shown (owner ruling 2026-12-15: dentists see prices). `showPrices` stays in
  the type but is always true.

## Server: the route (`src/app/api/gemini/route.ts`)

- The widget sends `openDraft` (the open draft, compact) with each message. When present the
  prompt gets: "OPEN DRAFT (not saved yet): <patient>; 1) <name> tooth <t> price <p> (list <l>)
  …. To change it, call log_treatment again with the COMPLETE corrected list (keep prices said
  before). Do not start a second one." Treat it as untrusted context only: the save path checks
  everything again.
- When no draft is open but an earlier summary is in the history, it was saved or cancelled:
  the prompt says not to redo it.
- The tool reply returns `treatmentDraft` as now; the reply text is the one short line
  ("تمام، هسجّل لفاطمة:" / a single question when something is unclear).
- Prompt rules: work out the list, the tooth type and the plan yourself; ask ONE question only
  when truly unsure (which patient, which of tied treatments, which dentist); a price said with
  a treatment is this visit's price; a named patient beats the open file.

## Widget (`src/components/AiChatWidget.tsx` + new `src/components/ai/TreatmentSummary.tsx`)

- Show `TreatmentSummary` (the bubble above, two buttons) instead of the form card. تعديل swaps
  in the existing `TreatmentDraftCard`, prefilled (rows carry the draft's price when said).
- Send `openDraft` in the request body while a draft is open.
- The "✅ saved" / "cancelled" lines are app notes: shown, but NOT sent back as history (mark
  them like `noAnswer`), so Sara never reads them as her own words (bug 3 of the 2026-12-15 test).
- The summary itself goes into history as Sara's message text (plain text of the bullets), so the
  next turn knows what she proposed.

## Saving (`src/lib/sara/saveTreatmentDraft.ts`, client, shared by summary and card)

- `new`: `createProcedure` as the card does today; `unitCost` = the said price when `priceSaid`,
  `0` when free, else null (the server prices from the list); discount → `discountMode "percent"`
  + value (the server enforces each person's discount limit; its refusal is shown).
  Then `linkProcedureToPlan` when `planMatch`, else the existing `askLinkToPlan`.
- `finish` / `planned`: load the stored note and send `statusPayload(note, …, "Completed")`
  (src/lib/chairPopup.ts) — NEVER name + status alone (that re-prices and double-bills; see the
  comment there). Keep the note's own dentist for an admin.
- `already`: nothing.
- Saved lines leave the draft as they save, so a second press never saves twice (the card's
  existing rule).

## Out of scope for this round (tell the owner)

"And she paid 500" (payment), a lab order for a crown, undo after save, a brand-new patient,
insurer approvals. Sara says plainly to do those on the screen.

## Done means

- `npx tsc --noEmit` clean; `npx tsx tests/sara.test.mts` and `tests/chairPopup.test.mts` green,
  with new checks for: tooth-type tie-break, said price / free / discount / units / total,
  Ongoing → finish, Planned → planned, ongoing+Ongoing → already, plan-line match, dentist pick,
  summary text, openDraft prompt line, app notes left out of history.
- No change to `/api/clinical/procedures` or any other save path.
