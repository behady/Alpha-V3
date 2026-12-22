# Where the app differs from the prototype

The rule (owner, 2026-12-16): the app looks exactly like the prototype. Each screen was laid beside
its prototype board at 390 × 844 and measured. What still differs is listed here with its reason.
Nothing else may differ; a new difference is either fixed or added to this list.

Compared on 2026-12-16 (part 1): Sign in, the clinic choice, "This app is for dentists", Today,
Tomorrow, the Me header, the Clinic sheet, the Sign out sheet. Card heights, gaps, the header, the
day switch, the progress line, the big card, the list rows and the bottom bar measure the same.

Compared on 2026-12-16 (part 2): Start and "Done — to the desk", the leaving scene and its message,
the pencil and the note sheet, "My notes · due" and its note sheet, "Pick a day", the clock-in
reminder, the clock card on Me, the orange dot on the Me tab, the black message bar.

Compared on 2026-12-16 (part 3): the Patients tab and its search, the patient file (header, medical
alert, chips, the Notebook card and page, History, Teeth with the chart and clinical notes, Photos
and the picture viewer, Money), and on Today: "Up next", the treatment history, the Profile button,
the insurer and Balance tags, "Open patient file" on a follow-up note.

Compared on 2026-12-16 (part 4): the Procedure note (header, the one-tap card and the agreed-work
cards, Teeth, Treatment with who pays / price / discount / the over-the-limit state, Status, Details
with pictures, the foot button and its lines), "Procedure notes" beside Profile, the arrow on a
treatment row, the yellow button under the patient file, "Take photo" and "X-ray photo".

Compared on 2026-12-16 (part 5): the Plan tab (the "Next visit" strip, "Agreed — still to do" with
its rows, "Add to plan" and the total, the option cards with their status pill, teeth and total,
"+ New option", "Show the options to the patient"), one option opened (visits, steps, "Option
total", "Patient agreed · start this plan"), and the screen shown to the patient ("Your treatment
options", "I choose this", "Option A chosen").

Compared on 2026-12-16 (part 6): the three buttons under the patient file ("Lab order",
"Follow-up", "Procedure note"), the Lab work card (its switch, "Single teeth / One bridge", the
work chips, the VITA shade grid, the units row with "+ Shade photo", the notes box, the yellow
desk line), the Bridge card, a lab case opened while waiting, at the lab and back, the follow-up
note sheet ("Call / Reminder", "When", "Time · optional", "For"), the question after surgery
("Call Mona tomorrow to check on her?"), the lab chip on a treatment row, the lab tag on Today's
card, and "My lab cases" on Me.

Compared on 2026-12-16 (part 7): Me from top to bottom ("My notes" with its chips and rows, "My
month" with its four tiles and "See every day", "My lab cases", the settings rows "Phone alerts",
"Language", "Clinic", "Sign out"), the Phone alerts sheet (six switches), the Language sheet, the
note sheet's "Done ✓" beside "Call again later", "Ask the desk to book", the "Call again on" day and
"Move to <day>", a closed note's green line, and "See all notes ›" under Today's due list.

Part 8 (2026-12-16) has no prototype board: a phone alert is drawn by Android, not by the app. What
was checked is where a tap lands (a lab case, a note, a patient file, Today, another clinic) and the
"alerts are switched off" line over the Phone alerts switches.

## Left out on purpose: they belong to later parts

A control that does nothing is worse than no control, so these are absent until their part is built.

| Prototype piece | Comes with (roadmap part) |
| --- | --- |
| Lab case: "Cancel this lab order" and "Not right? Send it back to the lab" | not planned: the website keeps both for the desk |
| Plan letters on planned notes in History (they are grouped "Booked visit" / "Agreed · no visit yet" instead); insurer approvals | later |

"Desk demo" and "Prototype only · sign in as" are prototype tools, not part of the app.

## Different because the data is real

- Under a clinic's name the prototype shows a branch and area ("Main branch · Nasr City"). Clinics do
  not store that line yet, so the app shows the person's role there ("Dentist").
- "Dentist · Alpha Dental Clinic · Main branch" on Me: the branch part is left off for the same reason.
- A line the system wrote (a moved booking) never leads the folded visit note: the newest line a
  PERSON wrote does. The prototype has no system lines.
- A patient who did not come is shown faded with a grey dot and "No show". The prototype has no
  such patient.

- "Pick a day" in the prototype only says a calendar would open. The app opens the prototype's own
  calendar card (the one its note sheets use) and shows that day's list. A picked day is looked at,
  never acted on: no big card, no Start, neither "Today" nor "Tomorrow" lit, "N booked".
- "Ask the desk to book" cannot book: it leaves Reception a reminder for today ("Book a visit for
  Mona Adel. …") and closes the note with "Asked the desk to book.", so it moves to "Done" and the
  new one shows under "I asked others".
- A reminder (not a call) reads "Move to another day" where a call reads "Call again later".
- The Phone alerts switches are the website's own alert mutes, so a switch turned off here is off on
  the website too; the sheet says so instead of the prototype's "which alerts reach your phone".
  The morning brief has no switch.
- "My earnings" is the dentist's share of this month's payments, worked out as the website's dentist
  report does. With the clinic's "show my share" off the tile reads "Earnings — · owner keeps this
  private". With no percentage on the Team page the note reads "your share of what patients paid".
- "Late" needs hours on the Team page: with none set, nobody is late. An hour or more reads as the
  minutes ("75 min late") in the day list.
- "Done" under My notes holds the last seven days.
- A tap on an alert about a patient who arrived, a booking or a visit note opens Today, where that
  visit's card is; a lab alert opens the case, a due note opens on Me, a discount answer opens the
  patient's file, a clock-in reminder opens Me.
- When the phone itself blocks the app's alerts, the Phone alerts sheet says so and offers "Turn
  alerts on" (the phone's own question, or its settings once it will not ask again).
- The app has no list of past alerts; the website's bell keeps them.
- "See every day" lists the days clocked in, newest first; a day with no clock-in has no row.
- A clock-in an hour or more after the shift began reads in hours ("8 h 45 m late"); the prototype
  only shows minutes. Coming back from a break is never "late".
- A clock-in the clinic refuses shows the reason in red under the button (too far, wrong phone,
  location off). The prototype never refuses.
- While the clinic checks no location, the busy bar says "Saving…" and the map-pin line is absent.
- A save that fails keeps what was typed and turns the button into "Try again" with "Not saved · …"
  under it. The prototype never fails.

- Patients: the prototype's "Try:" name chips are left out (its sample names find nobody in a real
  clinic), and so is a second, Arabic name line (patients have one name). A search that finds more
  than 60 people shows the first 60 and a line saying how many more: type more to narrow it.
- Patients, a row: a long alert is cut to fit ("Allergy: Pe…") so the line under the name stays
  whole; the file shows it in full.
- The patient file shows only what the clinic recorded: every medical condition gets its own line in
  the alert, age comes from the birth date, the insurer chips are the insurers on the patient's own
  treatments. A patient with nothing recorded has no chip row at all.
- Prices (History, clinical notes, "Up next", the treatment history) and the Balance tag are shown
  only to a dentist the owner lets see patient money. The prototype always shows them.
- On a row of the day's list the insurer and Balance tags appear once the row is opened; on the big
  card they are always there. (Asking for every patient's money on every look at the day would be
  slow and costs the clinic.)
- "Up next" is the treatment agreed for this booking, else the one already in progress. A treatment
  agreed with no visit of its own is not guessed onto today; it waits under "Still left".
- Teeth: the drawing on a tooth comes from the treatment's name (crown, root canal, filling,
  implant, extraction, veneer…), in English or Arabic. A treatment the app cannot name draws a plain
  tooth. The chart is the 32 adult teeth; a child's teeth show in the notes with their own code.
- Teeth follow the clinic's own numbering (16 or UR6), everywhere.
- Photos are the clinic's real pictures, so they fill their square; the prototype draws sample art.
  The viewer shows the whole picture; there is no pinch-to-zoom yet.
- Money: a treatment row is tagged with its date (the website's money rows carry no tooth); "Who
  paid" appears only when an insurer paid something; a blue line says what insurers still owe the
  clinic, because that is not the patient's debt. Zero-priced rows are left out of the list.
- Money that does not load says so with "Try again"; with the permission switched off there is no
  Money tab at all.
- Notebook: "Hide" under your own note (the owner and an admin see it under every note), asked twice.
  The prototype cannot hide. In Arabic the red margin is on the right.
- A file that no longer exists says "This patient file was not found."
- **Procedure note: a discount asks why.** Under the discount the app shows the clinic's own reasons
  ("Promotion", "Family & friends"…) and will not save a discount without one. The prototype has no
  such row; the website refuses a discount with no reason, so without it the save could only fail.
- **Procedure note: no co-pay lines.** The prototype splits a price into "patient pays / insurer
  pays". No payer in the real system carries a co-pay share, so the box says "Patient pays" or
  "Billed to AXA" and the one total.
- **Procedure note: one list of cards for agreed work.** The prototype shows either one "Booked for
  today" card or a plan's steps. Here the treatment tied to this visit is the yellow one-tap card,
  and the patient's other open treatments follow it as agreed-work cards. Saving a tapped card
  finishes THAT treatment (the same record), so it is never counted twice. A plan's steps and an
  insurer's approvals are not offered here: they have their own rules (part 5).
- **Procedure note: Upper / Lower / Full mouth pick the teeth themselves** (16 or 32), as the
  website's tick does, so the price multiplies the way the website's does. The "Picked" line still
  reads "Upper".
- **Procedure note: pictures are real thumbnails**, each with a small × to take it off; the
  prototype draws a labelled tile. A photo is attached to the treatment; an x-ray is filed in the
  patient's Photos (as the website files x-rays).
- **Procedure note: "Who pays · tap to change" is cut with "…" on a narrow phone**; the prototype
  lets it wrap and spill out of its box.
- **Procedure note: without "See patient money"** there is no price, discount or total; the website
  prices the treatment from its own list.
- **Treatment history: an insurer's approval has no arrow.** It opens on the website for now.
- **Plan tab: the plans are the website's own.** A patient can have several plans, each with its
  options A, B, C; the prototype draws one flat list of options. An option's visits, waits and
  "Included" steps are worked out by the website's schedule, so there is no "Move this step", no
  "Wait before this visit" and no "+ Add a visit" on the phone (one "+ Add a step" under the visits
  instead of one per visit). A plan made on the website before the plan builder is not listed.
- **Plan tab: the progress ring counts treatments** ("1 of 3 done"), the website's own count; a
  treatment of several visits is done when its last visit is.
- **Plan tab: a treatment is charged once, when it is started** (the website's rule). Tapping an
  agreed treatment opens a small sheet that says what it adds to the account, then the procedure
  note. A later visit of the same treatment adds nothing and shows no price.
- **Plan tab: "Add to plan" saves one agreed treatment** (a planned note, as in part 4), not a line
  of an option.
- **Plan tab: a new option's treatments are priced from the clinic's own list.** A discount, or an
  insurer as payer, is given on the website's plan page.
- **Plan tab: status pills are Draft / Chosen / Not chosen / Finished.** The website has no "Shown
  to patient" state.
- **Plan tab: treatment names are as the price list has them** (the same in Arabic), as on the
  website's plan.

## Different because a phone is not a browser

- **Movement (part 9) is rebuilt for the phone, keyframe for keyframe**: the same times, turns and
  delays as the prototype's CSS. Three are drawn another way: the Leaving scene's tick appears from
  under an opening window (the prototype draws its stroke), the alert's and the clock dot's glow is a
  ring that grows and fades (the prototype uses a shadow), and a note just written is uncovered by a
  strip of blank ruled paper drawn back in 28 steps (the prototype clips the text).
- **"Chart animations" lists 14 switches, not the prototype's 34.** Only what the phone really draws
  moving has a switch: six kinds of tooth work (root canal, filling, temporary filling, crown,
  veneer, implant) and the patient file's eight. The prototype's "Whole mouth" group and its other
  twelve single-tooth drawings are not on the phone's chart, so they have no switch.
- **The saved-treatment glow** is on the treatment's row in History (the row that arrives after the
  tab was opened), once.
- **Paper sounds are three small files** made once from the prototype's own recipe
  (`scripts/staff-app-paper-sounds.mjs`); the prototype makes the noise in the browser each time.
  The sound switch is remembered on the phone.
- The header's see-through blur exists only in the browser build; on the phone the header is the
  same colour, 86% solid.
- Text lines are whole pixels tall on a phone, so a paragraph of three lines can sit up to 1 px
  lower than in the prototype.

## Arabic

- **The Arabic typeface is Cairo, not the prototype's IBM Plex Sans Arabic** (owner, 2026-12-16: the
  first one looked ugly). Cairo is the website's own Arabic face, so the phone and the website read
  alike.
- The wording is the prototype's standard Arabic ("اليوم", "غدًا").
- "+2 more" reads "2 أخرى": a leading plus jumps to the wrong side of the number in right-to-left text.
- The Arabic title line is taller than the Latin one (the Arabic typeface needs the room), so the
  header is about 8 px taller in Arabic.
- **Lab order: its own screen.** The prototype turns the procedure note into a lab order. Here
  "Lab order" opens a screen with the same teeth card and the Lab work card, and nothing about
  price or status, because a lab order charges nothing. On a procedure note the Lab work card
  shows only for a treatment the lab makes (a crown, a bridge, a denture, a night guard…).
- **Lab order: the work chips are the website's own work types** (Zirconia, E.max, PFM, PMMA
  temporary, Implant crown, Night guard, Full denture, Partial denture), so the desk reads the same
  word. Shade "BL" is stored as BL1; "Other" stores no shade and the notes box says which.
- **Lab case at the lab: a change is a typed request.** The prototype lets the form be edited and
  sends the difference. Here the form is locked and one box asks "What should change?"; it goes to
  the desk as the website's change request, and the case shows "Change asked … waiting for the
  desk" until they answer.
- **Lab case: the dentist cannot cancel it or send it back to the lab.** The website keeps both for
  the desk, so the phone does not offer them. A case that is back is fitted by saving the fit
  treatment, as on the website.
- **Lab chip on a treatment row** shows only for the treatment the order was made from. An order
  made from "Lab order" has no treatment, so it shows in the Lab work card's list and on Me.
- **Follow-up note: the time is a grid of half-hours** (8:00 AM – 10:30 PM), not the prototype's
  wheel. One tap instead of two wheels.
- **Follow-up note: "For" lists the roles Reception, Assistant and Admin, then the people who have
  a login.** A dentist with no login cannot receive a note, so is not listed.
- **The question after surgery** comes after a finished extraction, implant, surgery, graft or
  sinus lift, on a new note only. "Yes" opens the follow-up note already filled in for the desk.
- **Without "Lab"** (the clinic owner's switch) there is no "Lab order" button, no Lab work card,
  no lab chip or tag and no "My lab cases". "Follow-up" needs no permission.

## Part 9 (2026-12-17): speaking, the plan's last buttons, movement, the icon

Compared: "Me · Chart animations" (preview tooth, "Moving drawings", "Follow my phone", the groups
with "All on / All off", the rows), the five scenes of the big card in motion, the moving teeth, the
notebook opening and a note being written, the plan's progress ring, and the four plan buttons.

- **The speak button is tap to start, tap to stop** (it also stops when the dentist stops talking).
  Android's own speech service writes the words; nothing is recorded or sent to the website. It is
  absent on a phone with no speech service.
- **"Send on WhatsApp" sends the phone's own plan sheet**, a plainer page than the website's (clinic
  name, patient, the option's visits, teeth, prices, total, the website's small print), through the
  website's same route. A clinic on manual sending gets WhatsApp opened with the text ready.
- **"✦ Suggest with AI" adds the AI's options to the draft plan** (or makes a plan). Each is priced
  from the clinic's own list; a step the AI names that is not on the list is left out and counted in
  the toast. A treatment the AI spreads over visits becomes one treatment of that many visits; which
  visit a treatment falls in is then the website's schedule (a crown waits for its root canal). The
  AI's questions and its written description are not shown, and an option carries no AI mark.
- **"Remove this option" is refused** for the agreed option, for the plan's only option, for work
  already charged and for a finished plan. "Copy as new option" takes the next letter.
- **The app's icon is the website's Alpha mark** (black and yellow on white); the prototype has none.
