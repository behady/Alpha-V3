# Alpha Dental Dentist and Alpha Dental Desk — the phone apps

One project, two apps. `APP_VARIANT=desk` builds the reception app (routes in `src/app-desk`, code in
`src/desk` and `src/logic/desk`, plan `docs/superpowers/plans/2026-12-18-desk-app-roadmap.md`, prototype
`design/desk-prototype`). Without it you get the Dentist app (`src/app`). After switching variant, start the
bundler with `--clear`.

Expo SDK 58 (React Native 0.88), Expo Router, TypeScript. Android first; iPhone is the last part.
Plan: `docs/superpowers/plans/2026-12-16-dentist-app-roadmap.md`. Spec:
`docs/superpowers/specs/2026-12-06-dentist-app-design.md`.

## Rules

- **The look is the prototype.** `design/prototype/*.dc.html` is the layout, value for value.
- Routes live in `src/app/`. App code is imported as `~/…`; website logic as `@/lib/…`, and only files
  listed in `shared-libs.json` (a root test checks they are pure TypeScript).
- `src/logic/` is pure (no React, no Firebase) and is tested from the repo root: `npm run test:staff-app`.
- Reads are live Firestore listeners (database id `default`). Every write goes through
  `https://alphadental.app/api/...` with the Firebase ID token.
- This folder is not an npm workspace: run `npm install` here, never from the root.
- Firebase is on major 13 here (the website is on 12). Nothing is shared at package level.

## Environment (`.env`, never committed)

`EXPO_PUBLIC_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_STORAGE_BUCKET`, `_MESSAGING_SENDER_ID`,
`_APP_ID` (the website's public values), `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`.
Checks against the emulators: `EXPO_PUBLIC_EMULATORS=1` (+ `EXPO_PUBLIC_EMULATOR_HOST`).

## Commands

```
npx tsc --noEmit          # typecheck
npx expo-doctor           # config health
npx expo start --web      # the app in a browser (screen checks)
```

## Looking at it with made-up data (no live clinic)

```
# 1. emulators (from the repo root; its own ports, the real rules file)
firebase emulators:start --only auth,firestore,storage --project demo-alpha --config firebase.staff-app.json
# 2. made-up clinics and four logins; the one test password goes to a file OUTSIDE the repo
FIRESTORE_EMULATOR_HOST=127.0.0.1:8096 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9096 GCLOUD_PROJECT=demo-alpha \
  STAFF_APP_CREDS_FILE=<path outside the repo> npx tsx scripts/staff-app-seed-emulator.mts
# 3. the app in a browser, talking only to the emulators (from apps/staff)
EXPO_PUBLIC_EMULATORS=1 EXPO_PUBLIC_FIREBASE_PROJECT_ID=demo-alpha EXPO_PUBLIC_FIREBASE_API_KEY=demo \
  EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-alpha.appspot.com npx expo start --web
# 4. anything the app SAVES goes through the website's routes; this serves the real handlers
#    locally on 127.0.0.1:3096 against the same emulators (it refuses any project but demo-alpha)
FIRESTORE_EMULATOR_HOST=127.0.0.1:8096 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9096 \
  FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9196 GCLOUD_PROJECT=demo-alpha npx tsx scripts/staff-app-api-emulator.mts
```

Two traps when checking in a browser:

- Do not start `expo start` with `CI=1`: it stops watching files, so the browser keeps the old code.
- The React Compiler is on (`app.config.ts`). A component must never read a changing module-level
  variable while it draws: the compiler keeps the first picture. Shared state outside React goes
  through `useSyncExternalStore` with a value that is replaced, never changed in place
  (`src/ui/Toast.tsx` is the pattern).

## The patient file (part 3)

Opened from the Patients tab, from "Profile" on a booking, or from a follow-up note. It only reads,
except the notebook:

- The patient book (names, phones, alerts) is fetched once when the Patients tab is first opened and
  kept for 30 minutes; search runs on the phone with the website's own matching.
- The file listens live to the patient, their bookings, clinical notes, pictures and notebook.
- Money comes from `GET /api/patients/money` (the website works the totals out) and only for a
  dentist holding "See patient money"; without it there is no Money tab and no price anywhere.
- A notebook note is saved through `POST /api/patients/notebook` and hidden through `DELETE`.
- What a tooth shows on the chart is worked out from the notes each time (`src/logic/chart.ts`,
  `src/logic/toothArt.ts`: the prototype's own drawings).

## The procedure note (part 4)

Opened from "Procedure notes" on a booking, the yellow button under the patient file, or a row of
the treatment history (a finished one to change it, an agreed one to do it today).

- It saves through the website's own `POST /api/clinical/procedures` (`create`, `update`, `photos`).
  No new route. The website prices the treatment again from its list; the phone's total is a
  preview, held equal to the website's sum by `tests/staffApp/procedure.test.mts`.
- A new note carries a request key, so a save pressed twice (or retried after a lost signal) is
  answered once. An edit hands back the note's own dentist, day and discount unless changed.
- A discount over the dentist's limit is saved at full price and the owner is asked, exactly as on
  the website. The limit is the dentist's own (Team page) or the clinic's.
- Pictures: the phone uploads the file to the clinic's folder in Storage. A photo is then attached
  to the treatment by the route (it checks the file sits in that note's folder); an x-ray, and any
  picture taken from the Photos tab, is filed in the patient's gallery. Camera permission is asked
  the first time (`expo-image-picker`); a refused camera falls back to the picture library.
- Needs "Edit clinical notes" (`clinical.edit`). Without it there is no button and no arrow.

## The Plan tab (part 5)

The patient file's Plan tab: the work the patient agreed to, and the plan options to choose between.

- It reads and writes the website's own plans (`treatment_plans`, plan builder v2) with the website's
  own functions: `src/lib/plansV2.ts`, `planProgress.ts`, `planBooking.ts` and the Plan tab's job
  rules are shared files. The phone's part is `src/logic/plan.ts` (tested by
  `tests/staffApp/plan.test.mts`, which holds each write equal to the website's `planWritePayload`).
- A plan record (a new option, a renamed option, an added step, "Patient agreed") is written
  straight to the clinic's data, exactly as the website's Plan tab writes it. The clinic's rules ask
  for "Edit clinical notes". No money moves on a plan record. With no signal the phone keeps the
  change and sends it when the signal is back.
- Starting an agreed treatment goes through the website's `POST /api/clinical/procedures`
  (`create` with the plan line for the first visit, `continue` for a later one). The website prices
  it from the stored plan and charges it once; a second press is answered once. Then the note opens
  in the procedure form to be written.
- "Show the options to the patient" is a screen to hand over: the patient presses "I choose this",
  which is the website's "Choose this option".
- An option that already has charged treatments cannot be switched away from; the phone says so in
  the website's words.

## Lab work and follow-up notes (part 6)

- Lab work is the website's own lab cases (`lab_cases`), read with the website's `src/lib/labCases.ts`.
  The phone's part is `src/logic/lab.ts` (tested by `tests/staffApp/lab.test.mts`, which holds each
  request to what the website's route keeps from a dentist).
- A dentist only asks: a new order goes to `POST /api/lab/cases` (`create`) and the website stores it
  as "waiting for the desk"; the desk picks the lab, the price and the due date. The phone then tells
  the desk through `POST /api/notifications/raise`. A shade photo is uploaded and attached with the
  route's `photo` action.
- While the desk has not sent it, the order can be changed (`update`). At the lab it is locked and a
  change is a request (`ask_change`). Cancelling and sending back to the lab stay with the desk.
- A lab order can be made from "Lab order" under the patient file, or with a treatment: the
  procedure note shows "Lab work" for a treatment the lab makes, and the order is tied to that note.
- "Follow-up" under the patient file writes a call or a reminder through `POST /api/call-reminders`
  (`create`), for me, for a role, or for one person (`src/logic/notes.ts`).
- All lab pieces need the clinic's "Lab" switch (`access.lab`).

## Me (part 7)

- "My notes" is the website's follow-up notes that are mine (`isMine` in `src/lib/callReminders.ts`),
  grouped by `myNotes` in `src/logic/notes.ts`: today, late, upcoming, done in the last seven days,
  and the open ones I wrote for someone else. Closed notes are read by `handledAt`, as the website's
  Notes page reads them.
- A note sheet can close the note (`done`), move it (`reschedule`: the website closes it as moved and
  opens a new one that carries what was said), or hand it to the desk: a reminder for Reception
  (`create`) and then `done` on this one.
- "My month" (`src/logic/month.ts`, `src/data/useMyMonth.ts`) reads only this person's clock-ins of
  the month. Late is the website's rule: the day's first clock-in, five minutes' grace, only on a
  day the Team page gave hours to.
- "My earnings" reads only this dentist's payments of the month and uses the website's `shareOf`
  (`src/lib/dentistHome.ts`). It shows only while the clinic's `dentistHome.showShare` is not off.
- "Phone alerts" (`src/logic/alerts.ts`) are six switches over the website's alert ids; they edit
  `users/{uid}.notificationMutes[clinicId]`, the list the website's Notifications page edits.
- "Language" saves `users/{uid}.language`, which the website reads too.

## Phone alerts (part 8)

- The website sends every alert (`src/lib/notificationDelivery.ts`, Firebase Cloud Messaging) to the
  tokens on `users/{uid}.fcmTokens`. The phone only hands over its token through
  `POST /api/push/register-token` once the dentist is in a clinic, and again when it changes or after
  a week (`src/data/pushMark.ts`, rule `needsRegister` in `src/logic/push.ts`).
- The module is `expo-notifications` (token, channels, the drop-down while the app is open, the tap).
  It needs `google-services.json` at build time, like Google sign-in.
- Android channels are the ids the website names (`CHANNELS` in `src/logic/push.ts`;
  `tests/staffApp/push.test.mts` reads the website's code and fails when it names a channel the
  phone lacks). Alerts sent without a channel fall into `alpha_general`.
- A tap goes where `alertTarget` says, from the alert's `data` (`screen`, ids, and the clinic on its
  link); `src/ui/PushHost.tsx` switches to that clinic first when the dentist works there.
- At sign-out the phone takes its token off the profile and gives the token up, so the next person
  to use the phone gets none of this dentist's alerts.
- In the browser there are no alerts; a tap can be made up for a check:
  `window.dispatchEvent(new CustomEvent("alpha-alert-tap", { detail: { screen: "lab", … } }))`
  (only with `EXPO_PUBLIC_EMULATORS=1`).

## Speaking, the plan's last buttons, movement (part 9)

- **Speak button** (`src/ui/SpeakButton.tsx`, rules in `src/logic/speak.ts`): `expo-speech-recognition`
  through Android's speech service, in the app's language (`ar-EG` / `en-US`). In the browser there
  is no microphone; with `EXPO_PUBLIC_EMULATORS=1` a fixed sentence is "heard" so the boxes can be
  checked.
- **Plan buttons**: copy / remove are plan writes like part 5's (`copyOptionFields`,
  `removeOptionFields`). "Suggest with AI" calls `/api/ai/treatment-plan` (the clinic's AI credits)
  and turns the answer into plan-v2 options on the phone (`aiLines`), because the website's own AI
  save writes the old plan format the phone does not list. "Send on WhatsApp" draws
  `src/logic/planSheet.ts` to a PDF with `expo-print` and posts it to
  `/api/whatsapp/send-treatment-plan-pdf`. Locally both routes are **stand-ins** in
  `scripts/staff-app-api-emulator.mts` (no AI model, no WhatsApp): Mona (`pt-p1`) answers "sent",
  anyone else answers as a clinic on manual sending.
- **Movement** (`src/ui/Motion.tsx`, `src/ui/file/FileMotion.tsx`, `src/ui/Scenes.tsx`,
  `src/ui/Tooth.tsx`): every moving thing asks `useMoves(id)` first. What is switched off is one
  list on the person's own profile, `users/{uid}.animationsOff` (`"*"` = all still, `"!phone"` = do
  not follow the phone's reduce-motion, then the ids), read and written by `src/logic/motion.ts`.
  A new moving drawing gets an id there, or it follows the main switch only.
- **Paper sounds**: `node scripts/staff-app-paper-sounds.mjs` writes `assets/sounds/*.wav`
  (seeded, so the files do not change); `src/data/paper.ts` plays them with `expo-audio`.
- **Icons**: `python scripts/staff-app-icons.py` rebuilds `assets/images` from the website's mark.
- **Store page and privacy text**: `store/google-play.md`.

## How the app saves

Reads are live listeners. Every save is one of the website's routes with the person's ID token
(`src/data/api.ts`): `/api/appointments/status` (Start, Done), `/api/appointments/note-lines`,
`/api/call-reminders`, `/api/attendance/punch`, `/api/clinical/procedures`, `/api/lab/cases`,
`/api/notifications/raise`, `/api/push/register-token`, `/api/ai/treatment-plan`,
`/api/whatsapp/send-treatment-plan-pdf`. The person's own language and alert switches are written on their own
profile (`users/{uid}`), as the website's settings write them. Nothing is queued: a save that fails keeps what was
typed and offers "Try again".

Clinic "Alpha Dental Clinic" in the seed is the very day the prototype draws, so a screen can be laid
beside its prototype board. `design/differences.md` lists every place the app differs, and why.
