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

## Left out on purpose: they belong to later parts

A control that does nothing is worse than no control, so these are absent until their part is built.

| Prototype piece | Comes with (roadmap part) |
| --- | --- |
| On a follow-up note: "Call again later", "Ask the desk to book"; "See all notes" under the due list; "New note" | 7 |
| "Procedure notes" beside Profile (Profile is full width until then); the bar under the patient file (Lab order, Follow-up, Procedure note); a treatment row opening its note (so no arrow on a row, and "planned" without "tap to do it"); "Take photo"; tapping a tooth to write on it | 4 |
| The Plan tab of the patient file; plan letters on planned notes (they are grouped "Booked visit" / "Agreed · no visit yet" instead); approvals | 5 |
| Lab chips in the patient file | 6 |
| The notebook's speak button and its paper sound | 7 and 9 |
| Lab tags on a row ("Crown back from lab", "Still at the lab") | 6 |
| Me: My notes, My month, Language, Phone alerts | 7 |
| Moving pictures on the big card | 9 |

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
- On a follow-up note "Done ✓" is full width until "Call again later" arrives beside it (part 7).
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

## Different because a phone is not a browser

- The drawings on the teeth stand still (in the prototype a tooth being worked on pulses). Movement
  comes with part 9.

- The pictures on the big card stand still (the clock hands, the steam, the lamp glow do not move).
  Movement comes with part 9.
- The header's see-through blur exists only in the browser build; on the phone the header is the
  same colour, 86% solid.
- Text lines are whole pixels tall on a phone, so a paragraph of three lines can sit up to 1 px
  lower than in the prototype.

## Arabic

- The wording is the prototype's standard Arabic ("اليوم", "غدًا").
- "+2 more" reads "2 أخرى": a leading plus jumps to the wrong side of the number in right-to-left text.
- The Arabic title line is taller than the Latin one (the Arabic typeface needs the room), so the
  header is about 8 px taller in Arabic.
