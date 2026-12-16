# Where the app differs from the prototype

The rule (owner, 2026-12-16): the app looks exactly like the prototype. Each screen was laid beside
its prototype board at 390 × 844 and measured. What still differs is listed here with its reason.
Nothing else may differ; a new difference is either fixed or added to this list.

Compared on 2026-12-16 (part 1): Sign in, the clinic choice, "This app is for dentists", Today,
Tomorrow, the Me header, the Clinic sheet, the Sign out sheet. Card heights, gaps, the header, the
day switch, the progress line, the big card, the list rows and the bottom bar measure the same.

## Left out on purpose: they belong to later parts

A control that does nothing is worse than no control, so these are absent until their part is built.

| Prototype piece | Comes with (roadmap part) |
| --- | --- |
| Start / Done, bell and pencil on the visit note, "My notes · due" card, clock-in reminder, the "leaving" scene | 2 |
| Pick-a-day button in the Today header | 2 |
| Patients tab (search), Profile button, treatment history, "Up next", insurer and "Balance" tags | 3 |
| Procedure button | 4 |
| Lab tags on a row ("Crown back from lab", "Still at the lab") | 6 |
| Me: clock in, My notes, My month, Language, Phone alerts, the orange dot on the Me tab | 2 and 7 |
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
