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

## Left out on purpose: they belong to later parts

A control that does nothing is worse than no control, so these are absent until their part is built.

| Prototype piece | Comes with (roadmap part) |
| --- | --- |
| On a follow-up note: "Call again later", "Ask the desk to book", "Open patient file"; "See all notes" under the due list; "New note" | 3 and 7 |
| Patients tab (search), Profile button, treatment history, "Up next", insurer and "Balance" tags | 3 |
| Procedure button | 4 |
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

## Different because a phone is not a browser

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
