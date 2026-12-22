# Dentist app part 6: lab work and follow-up notes

**Goal:** a dentist asks for lab work, follows it, and leaves a follow-up note, from the phone, on
the website's real lab cases and notes.

**Architecture:** the phone shares the website's `src/lib/labCases.ts` and adds one pure file,
`apps/staff/src/logic/lab.ts`, that turns lab cases into what the screens show and into the exact
requests the website's `POST /api/lab/cases` accepts from a dentist. Follow-up notes extend
`apps/staff/src/logic/notes.ts` and save through `POST /api/call-reminders`.

**Spec:** `docs/superpowers/plans/2026-12-16-dentist-app-roadmap.md` (row 6) and
`apps/staff/design/prototype/Procedure.dc.html`, `Profile.dc.html`, `Me.dc.html`, `Home.dc.html`.

## Global constraints

- No change to the website's behaviour; the phone only calls routes that already exist.
- Pure logic has no React, Expo, Firebase, `Intl` or regex lookbehind; every rule has a test.
- English and Arabic; nothing shows to a login without `access.lab`.
- Android only. Not pushed.

## Review focus

- A dentist's request must hold nothing the route strips (lab, price, due date).
- A second press must not make a second order (the saved note id and case id are kept).
- A case at the lab must never be edited from the phone.
- A failed lab send must not lose the saved treatment.
- A role or person who cannot receive a note must not be offered.

## Tasks

1. `logic/lab.ts` + `tests/staffApp/lab.test.mts`: stages, banner, chips by note, Today tag, my
   cases, the Lab work card, the bridge, `orderBody`, `updateBody`, `changeBody`, error words.
2. `logic/notes.ts` + test: `newNote`, `forGroups`, `newNoteView`, `noteCreateBody`, `timeChoices`,
   `surgeryAsk`.
3. Data: `data/useLab.ts` (cases of a patient, open cases, the team), `attachShadePhoto`.
4. UI: `ui/proc/LabCard.tsx` (Lab work + Bridge), `screens/LabOrder.tsx` + `app/lab-order.tsx`,
   `ui/NewNoteSheet.tsx` (the note sheet and the question after surgery), `ui/MyLabCard.tsx`.
5. Wiring: the patient file's three buttons and lab chips, the procedure note's Lab work card and
   the question after surgery, Today's lab tag, Me's "My lab cases".
6. Local data: three seeded lab cases, the two routes in the local API copy.
7. Browser check beside the prototype (English, Arabic, no `access.lab`), `differences.md`, README.
