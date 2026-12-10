# Alpha Dental Dentist — phone app + the website changes it needs

Date: 2026-12-06, rewritten 2026-12-07 after prototype rounds 2–17 · Status: waiting for the owner's review ·
Nothing built.

**The screens are defined by the clickable prototype** (Design canvas
https://claude.ai/artifact/7MLVhfaZ2ZUNZwmG13P4Wh, version 1796636382-3d68). This document says what each
screen must do with real data, and what the website must change so the app works fully on the day it is
published. Where the prototype and this document disagree, this document wins and the prototype is fixed.

## 1. What and why

A real phone app for **dentists**, for iPhone and Android, on the same accounts and data as alphadental.app.
It is the first of three separate staff apps; **Alpha Dental Desk** (reception) and **Alpha Dental
Assistant** come later, each designed in its own round. Owners keep using the website.

Why an app: reliable alerts, professional in the stores, faster, phone camera and tools, a better style.

Success = a dentist opens the app, sees today and tomorrow at a glance, writes visit notes, procedure
notes, lab orders and follow-up notes from the phone alone, is told when a patient arrives, and sees money
only where the owner allows it.

## 2. How it is built

- **One React Native app (Expo) for iPhone and Android**, TypeScript like the website, so logic is shared.
- **Same Firebase project, accounts and Firestore rules.** Reads use live Firestore listeners, as the
  website's dentist home does.
- **Every write from the phone goes through a website server route** (`/api/...`), never straight to
  Firestore. Where the website still writes from the browser today (visit notes, plans, lab cases,
  attendance), this project adds the server route and moves the website onto it too, so both follow the
  same checks.
- Procedure status changes from the phone use the existing status-only action (`action:"status"` on
  `/api/clinical/procedures`), which does not re-price the treatment or change its dentist.
- Push alerts use the existing notification centre and `users/{uid}.fcmTokens`.
- The existing iOS shell app (website in a Capacitor frame) stays until the new app replaces it. The old
  `android/` folder is not touched.

## 3. Who can sign in

| Role | Gets |
|---|---|
| Dentist | The app |
| Owner / Admin marked as a dentist (`isDentist`) | The app |
| Anyone else | "This app is for dentists" + "Open alphadental.app" + "Use another account" |

Google or email + password, same accounts as the website. Wrong password → plain message; "Forgot
password?" sends the website's reset email. A dentist at two or more clinics picks one after signing in
("Last time" tag on the last one); Me → Clinic switches later (short loading screen).

## 4. Screens (as in the prototype)

Bottom bar: **Today · Patients · Me**.

- **Today** — date, Today / Tomorrow switch, progress line ("0 of 4 done"); one small line
  "My notes · 3 due · 1 late ⌄" that opens the due notes; clock-in reminder bar; the next patient card with
  the status scene (waiting / in chair), tags, the signed visit note, Up next and treatment history, Start /
  Done; later bookings folded to one line each. Phone alerts appear as banners; a tap opens the patient.
- **Patients** — search by Arabic or English name or any part of a phone number; today, tomorrow, recent.
- **Patient file** — red medical alert on top; tabs **History** (one Visits timeline, search, status
  chips), **Clinical notes** (grouped by visit, plan visits on top, search, status and insurer chips),
  **Photos & x-rays**, **Plan** (options A/B/C, agreed work), **Notebook** (one per patient, signed
  entries), **Money** (read-only, only when the owner allows it). Footer: Lab order · Follow-up ·
  Procedure note.
- **Procedure note** — whole-mouth chart in the clinic's numbering, treatment, plan jobs as one-tap cards
  ("From the plan · Visit N"), who pays, discount up to the dentist's limit, status, details with voice,
  photo and x-ray, lab work card, Save in the thumb zone. Bridges: pick first and last tooth.
- **Lab order and lab case** — the dentist fills the clinical part only; the desk adds lab, price and due
  date.
- **Follow-up notes** — the same notes as the website's /notes page (never a copy).
- **Me** — clock in / out, my month, my lab cases, my notes, settings (phone alerts in 6 groups, language,
  clinic, chart and file animations, sign out).

## 5. Owner decisions this build must keep

1. Signed note lines: each person adds their own line; only the writer can edit or delete it.
2. Teeth numbering is a clinic setting: Palmer (UR6) or International (16). Default International.
   Teeth are always saved as international numbers.
3. Money: no clinic money for dentists, except the "Balance" tag on a booking, the prices on plan options
   (so the dentist can explain them to the patient), and the patient Money tab, which needs the new
   per-dentist permission.
4. Discount: the owner sets a maximum % per dentist. Above it, the treatment saves at full price and a
   discount request goes to the owner; when approved, the discount is applied and the dentist is told.
5. Plans: several options (A/B/C). The patient picks one. (2026-12-09: choosing no longer creates
   treatments; a job becomes a treatment when it is started or booked — decision 6.)
6. **Plan money (owner, 2026-12-09 — replaces the 7 Dec "charged straight away" rule): agreed plan jobs
   are NOT charged.** (Final ruling, owner 2026-12-09 evening.) A job is charged ONCE, at full price, ONLY
   when someone presses Start on it, or ticks jobs and presses Charge. Booking a job into an appointment
   never charges it, and cancelling the appointment or a no-show never removes money: the job just waits
   to be booked again. A multi-visit job is charged once; later visits carry no charge. Never twice.
7. Payer per plan job. Insurers that need approval (AXA, NextCare…) are not allowed in plans; only
   direct insurers such as GASCO, or Private.
8. Patient changes plan: the old plan's unfinished jobs become a new 4th status **Cancelled** (reason
   "patient changed plan"). Their charges come off the balance; they are left out of money and reports and
   are shown only under a "Cancelled" filter.
9. Agreed work in the booking pop-up: tick boxes, the next plan visit pre-ticked; ticked jobs link to the
   booking and stay Planned until the dentist (or desk at checkout) marks them done.
10. Lab: the dentist sends the clinical part; the desk completes it. Changes after the case is at the lab
    are a request the desk confirms. Fitted is set automatically when a fit/cement treatment is saved on
    that tooth. Bridges: Normal, Cantilever, On implants, Maryland.
11. Follow-up after surgery: saving an extraction, implant, surgery or graft offers "Call X tomorrow?",
    which makes a call note for Reception.

## 6. Website changes, in parts

Each part is built in its own worktree from main, tested on the test clinic first, and changes nothing
for a live clinic until it is used or switched on. Nothing is pushed without the owner's yes.

### W1. Alerts and settings (mostly invisible) — as built (part 1, 2026-12-07)
- A push carries `patientId` / `appointmentId` / `labCaseId` / `noteId`, so a tap can open that exact
  patient, case or note (arrival, still waiting, lab back, lab late, note due). Website tap targets unchanged.
- The patient's own dentist is told through **their own events**, not a recipient choice on the desk's
  alerts: `dentistPatientWaiting` (uses the desk's `patientWaitingLong` minutes), `dentistLabCaseBack`,
  `dentistLabCaseLate` (uses `labCaseOverdue` days) and `dentistBookingChanged` (added / moved /
  cancelled, Cloud Function `onDentistBookingChanged`). All OFF by default, audience fixed; a booking for
  "General" or an unknown/shared name tells nobody (`dentistUidFor`, one rule in two copies).
- Fix: the lab-back alert now reads the Alerts page's answer (`resolveNotify`), and the browser no longer
  pre-checks it against the wrong document; the server decides.
- New shift reminders to the person on shift (OFF by default): `shiftNotClockedIn` (start + 5 min, first
  hour only), `shiftEndingSoon` (last 10 min), `forgotClockOut` (end + 30 min). Note-line and
  discount-answered events come with W2 and W7.
- Phone group mutes (patient, booking, lab, notes, clock, discount) are not a new field: a group is a list
  of event ids (`PHONE_ALERT_GROUPS`) written to the existing `users/{uid}.notificationMutes[clinicId]`
  with `withPhoneGroupMute`, so website and phone agree. The website's language switch is saved to
  `users/{uid}.language`. `animationsOff[]` is left for the app part.
- `GET /api/me/attendance-month`: the caller's own month (days, minutes worked, late minutes, open
  shifts); `pay` is null until W8.
- `POST /api/attendance/punch`: clock in/out with the distance, phone lock and location checked on the
  server, same rows and refusal log as the website page. The website's own clock-in page is unchanged
  for now (still saves from the browser).

### W2. Signed visit-note lines — as built (part 2, 2026-12-07)
- Appointments gain `noteLines[]` = {id, text, uid, name, role, at (ms), editedAt?, kind? "legacy"|"system"}
  (`src/lib/noteLines.ts`). `POST /api/appointments/note-lines` {clinicId, appointmentId, action
  add|edit|delete, lineId?, text?} adds (needs `access.appointments`), edits or deletes **own** lines only,
  owner included; name and role come from the server (clinic staff row, clinic role). One transaction
  writes the lines and the rebuilt `notes` (`Name: text` per person line; legacy and system lines bare).
- Website editors for an EXISTING booking (booking pop-up both layouts, dentist home, side panel) show
  `VisitNoteLines`: who/role/time, pencil and bin on own lines only, "Add a line". A NEW booking keeps one
  text box; its text becomes the first line, signed by the creator in the browser (accepted for now).
- No website update path sends `notes` any more (booking autosave, side panel, dashboard inline save and
  both "Delayed" saves, `bookingService` edit), so a website save can never wipe a phone line.
- Old notes show as one virtual line "written before signing"; the first line write stores it for real.
  No bulk backfill. Online booking, WhatsApp bot booking and the assistant's booking/reschedule write
  locked `kind:"system"` lines signed "System" (reschedule: lines travel to the new booking; the trace
  line on the old one is appended in a transaction).
- New alert `noteLineAdded` (off by default, phone group "notes"): to the booking's dentist when someone
  else adds a line. MCP's generic `write_document` can still write any field (left alone).

### W3. Teeth numbering setting — as built (part 3, 2026-12-08)
- Settings → Clinic → "Teeth numbering" (`/settings/teeth`, AR "ترقيم الأسنان"): "International (16)" /
  "Palmer (UR6)" (AR "دولي (16)" / "بالمر (UR6)"). Owner/Admin only. Stored as
  `settings/clinic_info.toothNumbering` = `"fdi" | "palmer"`; missing (every clinic today) or any other
  value = International. Display only: every tooth is still saved as FDI.
- `src/lib/toothNumbering.ts`: `toothLabel` / `teethLabel` / `readToothNumbering`, plus the lab's Palmer
  table and `toPalmer`, moved here; `labCases.ts` re-exports them, lab outputs unchanged. Palmer =
  UR/UL/LL/LR + 1–8 from the midline, baby teeth A–E (55 → URE). "Gen", words and non-teeth pass through.
- **Arabic shows the same Latin code (`UR6`)**, LTR-isolated, as decided in the prototype.
- `useToothNumbering()` shares one Firestore listener per clinic between all components (closes a
  minute after the last one unmounts).
- Follows the setting: tooth chart numbers, tooltip, aria label and diagnosis pop-up badge ("FDI 16"
  line kept); the picker ("already on these", missing-teeth question, off-chart list); chart workspace
  lists and chips; clinical-note cards (both layouts); dentist home; booking pop-up picked teeth and
  treatment chips; booking money tab rows; patient history drawer; delete-visit dialog; chair note card;
  patient timeline; diagnosis page rows (search finds "UR6" or "16"); perio pop-up title.
- Stays International on purpose: insurer statements / company sheets / Excel (`insurerToothLabel`),
  claims and approval lines (claims table, line teeth field, chair approval lines, approval summary in
  the treatment editor), AI x-ray reading, treatment-status report and its export, treatment-plan and
  diagnosis PDFs, the follow-up booking reason (saved text), WhatsApp/patient messages, URL params.
  Lab screens and printouts keep their own Palmer brackets as before. The phone app follows the same
  field when it is built.

### W4. Treatment plans (rulings of 2026-12-09)
- The owner's builder (web prototype rounds 3-5): a patient has as many plans as the dentist wants, any
  size, several Active at once (Draft / Active / Finished). Options A/B/C live INSIDE a plan; the patient
  chooses one. Each option is a list of treatments in order (arrows and drag); each treatment carries its
  teeth (several, "N per visit"), visits, optional step names, wait after it, visit minutes, dentist
  (defaults to the plan's), payer (direct insurers only, decision 7), price and discount; a whole-plan
  discount on top. Visits, wait and minutes default from the price list (blank = 1 visit, no wait, 30 min).
- Visits work themselves out: a wait holds back only the same tooth, later treatments fill the gap;
  "Same visit as above" joins a treatment to the one above; "Move to visit" moves ticked lines.
- Money follows decision 6 (charged once, only by Start or by Charge on ticked jobs; booking never charges). Choosing an
  option charges nothing.

### W4 — as built (part 7, 2026-12-09)
- Nothing is charged, started, completed or billed in this part: no Start / Charge / Complete / Bill
  buttons, no clinical notes created, no ledger or procedures-route writes. Money is shown only.
- Price list: optional `visits` (1-20) and `waitDays` (0-730) per service on the service form
  (`src/lib/serviceVisits.ts`). A key is written only when filled (blank on an old service that had one →
  null). The Excel importer and the price-list workspace write neither. Minutes default to 30 (no new field).
- Plans: same collection `treatment_plans`. A new plan carries `planVersion: 2`, `title`, `planStatus`,
  `options[]` (id, letter, name, `lines[]`), `chosenOptionId`, `dentistId`, `dentistName`,
  `planDiscount`. Every save ALSO writes the old shape (`steps`, `visits`, `total`, `status`) from the
  chosen option (if it is empty, the first option with treatments), so Reports, the marketing audience,
  print / PDF / WhatsApp and AI translation read a new plan as any plan (`src/lib/plansV2.ts`
  `legacyCopy` / `planWritePayload`). Each treatment is listed once, in the visit where it starts, at its
  full price; no 0-price rows, no empty visits, blank visit labels and no English notes (the PDF names
  visits in its own language). The rounding remainder goes to the last row: legacy total = builder total.
  Print / PDF / WhatsApp use the option ON SCREEN (built when pressed, with price-list translations).
  A plan cannot turn Active while the option to be used has no treatments.
  A Finished new plan keeps status "accepted" (conversion counts it) but leaves the marketing
  "unfinished treatment" audience and Reports "Still in the plans" / the call list (`src/lib/planFinished.ts`).
  Save is explicit ("Save plan"), never autosave; `undefined` is refused before the write.
- Old records: a plan with no `planVersion` is an OLD plan. It stays in the old list under the builder
  ("Other plans") and opens, saves, prints, sends, changes status and deletes exactly as before — those
  functions are pinned byte-for-byte to main by hash in `tests/planBuilderUi.test.mts` (remove the pins
  after part 8 ships). Old plans count in Reports exactly as before (`tests/planComeBack.test.mts`
  compares with a frozen copy of main's planStats). No migration, no backfill.
  "New plan" now opens the builder; the AI suggestion still saves an old-shape plan as today.
- Plan tab (`src/components/patients/plan-v2/`): Plans row → plan header (name, status, Print / PDF /
  WhatsApp — after a save — Delete to Recently Deleted, Save) → Options row (rename, "Patient agreed ·
  choose this option" makes a Draft Active) → tooth chart (done work from the notes solid, the open plan's
  planned work dashed; tapping teeth filters the sheet with the yellow "Only UR6 · 2 lines" chip and starts
  a line on top) + summary ("about 9 visits · 4 months", gaps held by waits) → the sheet (every column a
  dropdown with search; visit sub-lines with step names, "Plan visit N", "+ Same visit as above"; ticks →
  Move to visit / Remove; per-line and whole-plan discount; totals).
- Diagnosis page chart: done work (notes) + planned work from Active new plans (dashed), with a
  "Diagnosis only" switch. Its teethData writes are pinned to main.
- Scope choices: adult chart only in the builder; one dentist per treatment (no per-visit dentist yet);
  Western digits in Arabic (section 9); discount limits are checked when charging arrives (part 8).

### W4 — as built (part 8, 2026-12-10)
- Money rule (final): a plan job is charged ONLY by Start or by Charge on ticked lines, and never twice.
  Booking never charges. Nothing cancels money except the Cancel button on a charged, unpaid,
  not-completed job, which takes the charge off through the existing delete path.
- Route (`/api/clinical/procedures`, `src/lib/server/planLink.ts`): `create` accepts a `plan` ref
  (planId, optionId, lineId, visit 1). The price, teeth, dentist, payer, discount and price list come from
  the STORED plan line, not the browser; the line's share of the whole-plan discount goes on the first
  visit (`planDiscountShare`, capped so the shares never exceed the plan discount). Charge-once: the
  request key is forced to `pl_{planId}_{lineId}` (a repeat returns the same note) and, inside the
  transaction, any other note holding that line's visit 1 refuses with 409 `alreadyCharged`. Refusals:
  plan gone, old plan, another patient's plan, line gone / cancelled, service changed. The dentist's
  discount limit (W7) applies as on any charge. `continue` carries a plan job to visit N (no charge,
  `pv_` request key, no appointment needed). `update` with `linkPlan` links an unlinked note to a line
  (never charges; refused when the line is already held). New note fields: `planId`, `planOptionId`,
  `planLineId`, `planVisit`, `planDiscountShare` (first visit only); the charge row carries the first four.
  Notes without them behave exactly as before; no backfill.
- Progress is READ from the notes (`src/lib/planProgress.ts`): Planned / Charged / Started (visit N of M)
  / Done, never written onto the plan. "x of y done" on plan cards counts real progress. The only plan
  write a job button makes is `cancelled: true` on a line (cancelled lines leave the totals, the chart
  and the old-shape copy).
- Plan tab: each job row reads Cancel · Start · treatment, and a Bill column turns "Paid". Ticked jobs get
  quick buttons Charge / Start / Complete / Bill / Cancel (with counts). Start on a Planned job charges it
  and opens visit 1; on a Charged job it starts the charged note; after a done visit it opens the next.
  Bill takes one payment over the ticked jobs' charges, oldest charge first (Cash / Card / Instapay, part
  payments allowed, branch asked as on the money tab, receipt WhatsApp/print as there). Cancel asks first;
  refused with "This treatment has a payment. Refund it from the Money tab first." or "Done treatments
  can't be cancelled." Started rows are blue, done green, cancelled greyed. A charged job's treatment,
  teeth, dentist, payer, price and discount are locked and it cannot be removed from the plan. An unsaved
  plan, a Draft, or an option the patient did not choose: buttons off, "Save the plan first." Buttons are
  hidden without the route's permission (clinical.edit; Cancel of a charged job also clinical.delete;
  Bill finance.add). Charged work whose line left the plan is listed and never charged again.
- Link-ask (`src/lib/planLinkAsk.ts`): a treatment saved by hand (clinical editor — also inside the chart
  workspace —, the visit's money tab, the booking popup) that waits in an Active plan asks once "It's in
  Plan "X" — mark it done there?". Yes links (no charge); no, no match, an old plan or any failure leaves
  the save as it was. Repeats and edits are never asked.
- Tests: `test:plan-charge-route` (emulator), `test:plan-progress`, `test:plan-actions-ui`; every
  existing route suite passes unchanged. The part 7 "no money" pin in planBuilderUi now pins money to
  lib/moneyApi; the old-plan hash pins are untouched.

### W4 — after review (part 8, 2026-12-10)
- Only the CHOSEN option of an ACTIVE plan is charged (server `checkPlanLine`, 409 `planNotChosen` /
  `planNotActive`). Charge / Start on a Draft or an unchosen option first saves that option as chosen and
  the plan Active (the normal plan write), then charges. Choosing another option while the chosen one has
  charged jobs is refused: "This option has charged treatments. Cancel them first."
- A dentist is required (line's, else the plan's): "Pick a dentist first." (server `planNoDentist`). A line
  with no price-list treatment hides Start / Charge: "Pick a treatment from the price list first."
- A company row (payer not private, no claim — the Money tab rule) shows "Insurer pays", never Bill /
  Paid, and is off the patient's balance; any payment on it still blocks Cancel.
- The priced request is built from a whitelist of the stored line; `addToLedger` is always true.
  `planDiscountShare` is stored only when the discount was given (not when it went to a request). The
  shares are re-read inside the transaction; a moved total refuses (`planShareMoved`, the client retries).
- Every plan transaction reads and writes `plan_job_locks/{planId}` (server-only, no rule needed), so a
  link and a charge on one plan never run side by side.
- `linkPlan` needs a real full charge: same service, every tooth of the line, its own charge row with a
  price, not a continued visit (`planLinkNotCharged` / `planLinkTeeth`). The link-ask offers only those,
  in its own small queued dialog (`src/lib/planLinkAskDialog.tsx`), never the shared confirm slot.
- A status change with `fromPlan` never moves a visit back (`planStatusBack`); a repeat Start moves the
  note to In progress only while it is still Planned.
- Cancel is one server action, `cancel-plan-job`: checks every note (payment, visit done, approval, sent
  sheet, branch, the delete rules), then deletes the notes and charges and sets `cancelled: true` on that
  one line, in one transaction; nothing changes when a check fails.
- Continue on a plan note (also from the Clinical tab): highest visit + 1, never past the line's visits
  ("All visits of this treatment are already there."), never a duplicate.
- Close the day: plan charges and Cancel are not drawer rows and behave like hand-made ones; Bill payments
  go through `create-payment`, so a closed day moves them to the next open day and the screen says so once.
- Ortho: ortho payments / work rows never count on a plan line; plan rows carry no ortho mark.
- Tests: `test:plan-jobs-route` (emulator, CI) for all of the above.

### W4 — still next
- Per-visit dentist; a Restore for a cancelled line. (W5 agreed work and W6 notes tab: built in part 9.)

### W5. Booking pop-up: agreed work
- New "Agreed work" box with tick boxes (next plan visit pre-ticked). Ticked jobs get the booking's
  `appointmentId` and stay Planned. Treatments the desk types by hand work exactly as today.

### W5 — as built (part 9, 2026-12-10)
- A booking holds its plan jobs on the appointment: optional `planItems: [{ planId, optionId, lineId,
  visit, serviceName, teeth, minutes }]` (`visit` = the job's own visit, as `planVisit` on notes). Nothing
  is written to the plan or the ledger, and the agreed-work path calls no money route. "Booked" is READ
  (`src/lib/planBooking.ts` `liveBookings`): an appointment holds its jobs unless it is Cancelled, No Show
  or Rescheduled, or its day has passed — so cancel / no-show give the job back by themselves and never
  touch money. No trigger, no backfill; the many places that cancel or no-show were not changed.
- Pop-up (wide and one-column, `AgreedWorkBox.tsx`, rules in `src/lib/agreedWorkForm.ts`): "Agreed work" /
  "الشغل المتفق عليه" shows only when the patient has an Active new plan with jobs not done, not cancelled,
  not started and not booked in a live appointment (a charged job not started yet is offered). Only the
  chosen option. Grouped by plan visit ('Plan "X" · Visit 2'); a NEW booking pre-ticks the next unbooked
  plan visit; opening an existing visit ticks only what it stored (never pre-ticks). Length = the ticked
  jobs' minutes (at least 15) until the desk picks a length by hand; a stored visit keeps its length; a
  length that is not a button gets its own button. Jobs a stored visit holds that the plan no longer offers
  (line deleted, option switched, started) show under the groups with their stored name ("on this booking").
- Payload: `planItems` only when something is ticked; on an edit that unticks all it had, `[]`, which the
  booking service writes as a field delete. An appointment that never had jobs saves byte-identically (no
  key in the payload or the write); the autosave compares the jobs as a quiet key text. Hand-typed
  treatments are staged and charged on save exactly as before (`writeSessionProcedures` untouched).
  Plans are read once when the pop-up opens (one read when there is no Active new plan).
- Plan tab: each job visit held by a live appointment shows "Booked · Mon 14 Dec" / "محجوز · الاثنين 14
  ديسمبر" (Western digits) until that visit is under way. Start passes `appointmentId` only when that
  visit's booking is TODAY (clinic timezone) and Start makes the note (first visit or a Continue); the
  charge rule is unchanged (one charge). A job charged earlier keeps its note where it is: moving it would
  re-date its charge (a ledger write), so it is left for the owner to decide.
- Rules: appointments were already member-writable with no field list; no rules change.
- Tests: `test:plan-booking`, `test:agreed-work-ui`, `test:plan-actions-ui` (part 9 block), in CI.

### W6. Clinical-notes tab
- Grouped by visit with upcoming plan visits on top ("Visit 2 · not booked yet" / booked date), then past
  visits. Search box, status chips (with Cancelled), insurer chips, "Plan A · Visit 2" chip on each card.

### W6 — as built (part 9, 2026-12-10)
- "Coming up" / "اللي جاي" on top of the timeline (shown only when there is one): every plan visit still
  to do from Active new plans, with its jobs and "not booked yet" or "Booked · day" (booked when every job
  of the visit sits in one live appointment). Then the past treatments exactly as before, with the user's
  own sort / group / density settings.
- Search box (treatment, tooth, dentist, note text, insurer; Arabic letter forms, diacritics and Arabic
  digits fold together), status chips Planned / Ongoing / Done (no Cancelled chip: a cancelled plan job's
  notes are deleted, so no note carries that status), insurer chips from the notes' payers (private left
  out), "x of y" and Clear. View-only, nothing saved; with no filter the list is the same list. While a
  filter is on, manual drag is off (arranging part of the list would rewrite every position from it).
- Cards from a plan job carry 'Plan "X" · Visit 3' (the plan visit; a deleted plan still reads "Plan ·
  Visit N"). Old notes carry nothing new. Logic in `clinical-notes/ordering.ts`; `test:notes-filters` (CI).

### W7. Discount limits and approvals
- Team page → each dentist → "Discount limit" (%). Empty = the clinic's current rule.
- Over the limit: the treatment saves at full price plus a discount request. Owner / Admin see
  "Discounts waiting" (dashboard card + list) with Approve / Decline. Approve applies the discount through
  the existing money route; both answers alert the dentist.

### W7 — as built (part 5, 2026-12-09)
- Owner's call: anything above the limit becomes a request for **every** non-admin (reception too),
  not a refusal. Owner/Admin keep no limit and never make requests. "Above" is strictly above.
- Limit: staff row `discountLimitPercent` (0–100, Team page → Shifts and pay → "Discount limit (%)",
  shown for everyone but Owner/Admin; blank removes the field) beats the clinic rule
  (`settings/discounts.maxDiscountPercentNonAdmin`). The saver's limit counts, not the dentist's.
  `allowedDiscount(role, perms, settings, staffLimit)` + `discountDecision` (`src/lib/discountMath.ts`).
- Old records: a discount is judged only when it GROWS past the row's own discount applied to the
  price the save leaves. Editing a date/note/list price or lowering an old discount saves exactly as
  before, even above today's limit (the clinical route used to refuse that edit; it now saves). No
  migration, no backfill; a staff/ledger/note document changes only on a new save.
- Above the limit: create → saved at full list price; edit → the row keeps its previous discount and
  reason. Then a `clinics/{c}/discount_requests/{id}` doc (pending; an older pending one on the same
  charge becomes `stale`), and `discountRequested` to Owner + Admins (bell + push on). Route answers
  carry `discountRequested: true, discountRequestId`; the website shows "Saved without the extra
  discount — sent to the owner for approval." for every screen (lib/moneyApi). Reason rules unchanged
  (missing/unknown reason is still refused). A treatment not billed (no charge) keeps the refusal.
  Insurance-approval rows stay locked as before.
- `POST /api/discounts/decide { clinicId, requestId, decision }` — Owner/Admin of that clinic only.
  Approve applies the asked discount to the charge's current list price through the ledger's own
  discount logic (moved to `src/lib/procedureDiscountEdit.ts`, shared): commission recomputed, linked
  note synced, nothing else written, no "discount above the line" alert. Decline touches nothing but
  the request. Answered/stale → 409 `notPending`; charge gone → `stale`, 409 `rowGone`.
  `discountApproved` / `discountDeclined` go to the asker only (phone group `discount`).
- "Discounts waiting" card (`DiscountsWaitingCard`) on the owner home and both dashboards, Owner/Admin
  only, hidden when nothing waits; Approve / Decline via `decideDiscount` (lib/moneyApi).
- `discount_requests` is server-write-only (firestore.rules, excluded from `memberMayWrite`).
  **This part needs a rules deploy** (`--only firestore:default`) with the push, after the owner's yes.
- Review fixes: "grows" also counts the PERCENT (the saved discount's own share of its own list
  price), so a fixed discount left on a cheaper service is checked; on a request the row keeps its
  own discount only if that is no bigger a share than before (or within the limit), else it saves at
  full price. A request stores the charge's list price/discount/cost (`rowAtRequest`); Approve on a
  charge that moved since is `stale`, 409 `rowChanged` ("This charge changed after the request — ask
  again."). A failed request write never fails the save (`discountRequestFailed`). One toast only.

### W8. Money permission for dentists
- New permission "See patient money" (ON by default since the owner's 2026-12-09 call; switched off per dentist). On: the patient Money tab (read-only)
  on website and app, lab prices, and earnings in My month.

### W8 — as built (part 4, 2026-12-09)
- Permission id `finance.see` ("See patient money" / "يشوف حسابات المرضى"), finance group, no `defaultOn`,
  in no role baseline. Stored per clinic (`clinicPermissions[clinicId]`) like every other switch;
  Owner/Admin pass without it. One helper: `seesPatientMoney(role, permissions)` (`src/lib/permissions.ts`).
- Website **only adds**. Chair mode with the switch OFF is unchanged. With it ON, the patient file shows
  the Finance tab, the header/overview balance and money summary, and money on the Timeline and Lab tabs;
  the Money tab is read only (`PatientFinance readOnly`): totals, statement filter, statement print and
  per-payment receipt print stay; add treatment, add payment, pay / insurer-paid buttons, send receipt
  and per-row WhatsApp, edit, delete, credit suggestions and the share discount are not rendered. The
  Insurance tab stays hidden in chair mode. The booking pop-up, side panel Money tab, Lab page, dentist
  home and chair pop-up are untouched for every role.
- `GET /api/me/attendance-month` now fills `pay` = { earned, paid, deducted, owed } for someone holding
  the switch at that clinic (or Owner/Admin) and leaves it null otherwise, or when the caller has no staff
  row. Earned = commission on the month's payments (old name-only rows matched by name, as on the Team
  page) + insurance shares for work in the month; 0 for a non-dentist, as on the Team page. Paid/deducted
  = settlements dated in the month. Owed = the Team page's "still owed" (`staffOwedFigure`, shared with
  the Team profile): a dentist's month base pay + all-history unpaid; anyone else's month base pay less
  the month's payouts and deductions, never below zero. Base pay = `buildHrSection` estimated pay, as the
  Team page (`loadMyEarnings`, `src/lib/server/myEarnings.ts`).
- The website's money decision reads THIS clinic's list (`permissionsInClinic(user, clinicId)`), never
  the user doc's top-level role/permissions (those belong to whichever clinic was edited last).
- Both routes are reads and pass `allowInactive`: a lapsed clinic keeps reading them.
- `GET /api/patients/money?clinicId&patientId` (new): `{ totals, rows }` newest first, read only. 403
  `noMoneyPermission` without the switch (receptionists included: the route is for the app), 404 for a
  patient not in the clinic. Totals from `patientMoneyTotals` (`src/lib/patientMoneyTotals.ts`), which
  the website's Money tab now calls too: one source of truth.
- Lab prices in the app come with W9 and read the same switch.
- Open: firestore.rules still let a signed-in browser read `ledger` directly; closing that is on the
  owner's Tasks list (task lilEkhsgfVGQD9BzsMg5). No rules change in this part.

### W9. Lab cases
- New first status "Waiting for the desk" (`requested`) for a dentist's clinical-only order; the desk adds
  lab, price and due date, then sends it.
- `changeRequest` {text, by, at, status pending / done / declined}: at-the-lab edits from the dentist; the
  desk sees them on the lab page and confirms or declines.
- `shadePhoto` (stored under the clinic's lab folder), `bridgeKind` (normal / cantilever / implant /
  Maryland).
- Remake keeps the website's numbering (MAD-1042-R2); the app shows it as "Remake 2".
- Saving a fit / cement treatment on the case's teeth sets the case Fitted automatically.
- Lab price hidden from dentists unless they have the money permission.

### W9 — as built (part 6, 2026-12-09)
- Old records: no migration, no backfill. Every new field is optional and read only when valid
  (`toLabCase` of an old document deep-equals the pre-W9 parse; junk values are dropped). A missing or
  unknown status is still **Draft** (`statusFor` falls back to `draft` by name, not to the first status).
- Status `requested` ("Waiting for the desk" / "مستنية الاستقبال") is first in `LAB_CASE_STATUSES`; moves
  `requested → at_lab | draft | cancelled`; not at the lab (never overdue); no quick-move buttons (Lab page,
  patient file, treatment card). Sara's lab answers skip it like a draft.
- Fields: `bridgeKind` (normal / cantilever / implant / maryland; select shown only on a bridge; written only
  when picked), `shadePhoto {path,url,at,byName}` at `clinics/{c}/lab/{caseId}/shade-{ts}.jpg`
  (`labShadePhotoPath`; image only, ≤ 20 MB, shrunk first; upload offered on a new order, a desk order or a
  draft, the photo shown whenever present), `changeRequests[] {id,text,byUid,byName,at,status,decidedByName?,
  decidedAt?}`. Helpers: `pendingChangeRequests`, `remakeLabel` ("Remake 2" / "إعادة 2"; codes unchanged).
- Case window: "Send to the desk" (new order; only the work type is needed); a desk order saves without a lab
  and "Send to lab" uses the existing send (`advanceLabCase → at_lab`, needs a lab). "Ask for a change" while
  the case is at the lab; Done / Decline once only (client transactions, `NOT_PENDING` on a second answer).
  Lab page: desk orders pinned on top with "Complete and send"; "Change asked" badge. Lab prices unchanged.
- Alerts: `labCaseRequested`, `labChangeRequested` (Reception + Admin; the delivery gate counts the Owner as an
  Admin, so the owner gets them too and may mute them), `dentistLabChangeAnswered` (the asker only, phone group
  `lab`). Raised through `/api/notifications/raise`, which reads the case, answers 409 unless it is in that
  state, writes the words itself and sends once (`alert_marks`).
- Fitted by itself: service tick `fitsLab` ("Fits a lab case (cementation / fit)"), nothing ticked, an old
  service gains no field unless ticked. A newly Completed treatment (create, completing edit, status action)
  with a ticked service fits the same patient's `back` cases on a shared tooth: per tooth only the case
  received most recently, never an original that was remade (another case's `remakeOfId`), and only one
  received within 90 days before the treatment's date (`autoFitPicks`); older ones are left for a person.
  One event `{status: fitted, auto: true, service}` (no stored sentence; `labEventNote` says "Fitted
  automatically — <service>" / "اتركّبت تلقائياً — <service>", old events unchanged; no website screen lists
  events today, the app does), `fittedAt` = the treatment's date if missing, re-checked in a transaction
  (`src/lib/server/labAutoFit.ts`). Best-effort: never fails or changes the save's answer.
- AI connector: `discount_requests` and `call_reminders` are server-only (`MCP_SERVER_ONLY_COLLECTIONS`).
- No rules change. CI now runs `test:lab`. New suites: `test:lab-ui`, `test:raise-lab-desk-route`,
  `test:lab-autofit-route` (emulator).

### W10. Patient notebook
- New `patient_notebook` collection: signed entries {patientId, text, uid, name, at}, written through a
  server route. Shown in the app's Notebook tab and in the website patient file's Notes tab.

### W10 — as built (part 10, 2026-12-10)
- Old records: nothing touched, no backfill. A new collection only; the Notes tab still reads and shows every
  note it showed before (clinical, diagnosis chart, appointments, prescriptions, images, leads, profile).
- `clinics/{c}/patient_notebook/{id}` = `{patientId, text, uid, name, role, at (server time), branchId?}`;
  hidden entries add `hiddenAt, hiddenBy, hiddenByName` and stay for the record. Never edited.
- `POST /api/patients/notebook {clinicId, patientId, text, branchId?}` → `{ok, id}`: any member of the clinic
  (`requireStaffUser`, so a lapsed clinic is refused) for a patient of THIS clinic (404 otherwise); uid, name
  and role come from the server, anything in the body is ignored; text trimmed, 1–2000 characters
  (`empty` / `tooLong`). `DELETE /api/patients/notebook {clinicId, entryId}` hides: the writer, the Owner or
  an Admin (`notYours` otherwise); hiding twice answers `alreadyHidden` and keeps the first who/when.
  Server code `src/lib/server/patientNotebook.ts`; shared rules `src/lib/patientNotebook.ts`.
- Website: "Notebook" / "الدفتر" section on top of the Notes tab (`PatientNotebook.tsx`): box + Add, entries
  newest first with name · role · date/time, Hide (with confirm) only for the writer / Owner / Admin. Read
  live with `where(patientId)` and sorted on the page, so no new index.
- Rules: `patient_notebook` held out of `memberMayWrite` + its own block (read: clinic members; write:
  false). Needs a hand rules deploy before the push (owner's yes). AI connector: server-only.
- Recycle bin: in `PATIENT_CASCADE_COLLECTIONS` (needs `patients.delete`; "notebook notes" /
  "ملاحظات الدفتر"): goes with a deleted patient, hidden entries too, comes back on restore, purged with it.
- New suites: `test:notebook-ui` (CI unit), `test:notebook-route` (emulator, CI rules job); rules, mcp and
  permissions suites extended.

### W11. "Moved from" on every reschedule
- Manual edits and calendar drags record `previousDate` / `previousTime` like the bot already does, so the
  app can show "Moved from 1:30 PM".

### Already works — no change
- Follow-up notes: the desk already sees notes sent to Reception, due alerts already exist
  (`callReminderDue`), and writes already go through `/api/call-reminders`.
- Photos on a procedure note (`clinical_notes.photos`).

## 7. Alerts on the phone

| Alert | Event |
|---|---|
| My patient arrived | `patientArrived` (exists, already to the treating dentist) |
| Still waiting after 15 min | `patientWaitingLong` (W1: to the dentist too) |
| Booking added / moved / cancelled for me | `appointmentAdded` / `Edited` / `Deleted` (W1) |
| Lab case back / late / change agreed | `labCaseBack`, `labCaseOverdue` (W1) + change answered (W9) |
| Follow-up note due | `callReminderDue` (exists) |
| Shift reminders | new (W1) |
| Discount answered | new (W1, W7) |

Each dentist can turn each of the 6 groups off for their phone; the alert still shows inside the app.

## 8. Bad internet

The app keeps the last day list and opened patient files; with no signal a red bar says so. Writing needs
internet: a failed save says "Not saved · no internet", keeps everything typed, and the button becomes
"Try again". Nothing is queued silently.

## 9. Look

As agreed in the prototype: light page, white cards, dark ink, yellow as a fill only on the one main
button, Montserrat + IBM Plex Sans + IBM Plex Sans Arabic, 12-hour clock, Western digits in Arabic, every
animation can be switched off and follows the phone's reduce-motion setting. Light mode only in v1.

## 10. Build order

1. W1, W11 (invisible plumbing) → 2. W2 signed lines → 3. W3 numbering → 4. W8 money permission →
5. W7 discounts → 6. W9 lab → 7. W4 + W5 + W6 plans (largest) → 8. W10 notebook → 9. the Expo app,
screen by screen, against the finished website routes → 10. store release.

## 11. Not in version 1 (later list — remind the owner)

Alpha Dental Desk and Assistant apps · dark mode · AI x-ray reading in the app · prescriptions (print /
WhatsApp) · "Call the desk" button · end-of-day unfinished-notes check · settings, reports, price lists,
insurance sheets and money pages stay on the computer.

## 12. Needed from the owner before release

- An Apple Developer account and a Google Play developer account in Alpha Dental's name.
- One real dentist's iPhone and one Android phone for the trial.
