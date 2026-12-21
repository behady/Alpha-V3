# Dentist app part 7: Me

**Goal:** the Me page is whole: my notes, my month (and my earnings where the clinic shows them),
phone alert switches and the language, and a follow-up note can be moved or handed to the desk.

**Architecture:** three pure files carry the rules — `apps/staff/src/logic/month.ts` (my month),
`logic/alerts.ts` (the six switches over the website's own alert ids) and additions to
`logic/notes.ts` (note groups, "call again", "ask the desk"). Reads are live listeners that ask only
for the signed-in person's rows. Notes save through `POST /api/call-reminders`; the language and
the mute list are saved on the person's own profile, exactly as the website's settings save them.

**Spec:** `docs/superpowers/plans/2026-12-16-dentist-app-roadmap.md` (row 7) and
`apps/staff/design/prototype/Me.dc.html`, `Main.dc.html` (the note sheet).

## Global constraints

- No change to the website's behaviour; no new route, rule or index.
- Pure logic has no React, Expo, Firebase, `Intl` or regex lookbehind; every rule has a test.
- English and Arabic. Android only. Not pushed.
- Money shows only when the clinic's "show my share" switch is on, and only the dentist's own.

## Review focus

- A dentist must never see another dentist's payments or share.
- "Late" must match the website: first clock-in of the day, five minutes' grace, only on a day with hours.
- Muting on the phone must not wipe the mutes of another clinic.
- A note moved to another day must not be lost if the save fails.
- "Ask the desk to book" pressed twice must not make two desk reminders.

## Tasks

1. **Month logic** — `logic/month.ts`: `monthDays`, `monthName`, `myMonth`, `myShare`, `monthTiles`.
   Test: `tests/staffApp/month.test.mts`.
2. **Alert switches** — `logic/alerts.ts`: `ALERT_GROUPS`, `alertRows`, `alertSummary`, `toggleGroup`.
   Test: `tests/staffApp/alerts.test.mts` (every id is a real website alert, no id in two groups).
3. **Note groups and actions** — `logic/notes.ts`: `myNotes`, `closedText`, `againView`, `againBody`,
   `askDesk`. Test: `tests/staffApp/notes.test.mts`.
4. **Data** — `data/useMyMonth.ts`, `useClosedNotes` in `data/useMyNotes.ts`, `mutes` / `setMutes` /
   `setLanguage` on the session, `commissionPct` on the staff row.
5. **Screens** — `ui/MyNotesCard.tsx`, `ui/MyMonthCard.tsx`, the alerts and language sheets on
   `app/(tabs)/me.tsx`, the new actions in `ui/DueNoteSheet.tsx`, "See all notes" in `ui/DueCard.tsx`.
6. **Seed and check** — month clock-ins, own payments, closed / upcoming / asked notes in
   `scripts/staff-app-seed-data.ts`; browser check in English and Arabic beside the prototype.
7. **Paperwork** — `apps/staff/design/differences.md`, `apps/staff/README.md`.
