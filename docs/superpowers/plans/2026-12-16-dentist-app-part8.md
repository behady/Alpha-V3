# Dentist app part 8: phone alerts (Android)

**Goal:** the website's alerts reach the dentist's Android phone as banners, and a tap opens the
patient, the lab case or the note it is about.

**Architecture:** nothing new is sent: the website already sends every alert to the tokens on
`users/{uid}.fcmTokens`. The phone hands over its token (`POST /api/push/register-token`), keeps the
Android channels the website names, and routes a tap. The rules are pure in
`apps/staff/src/logic/push.ts`; the native glue is `src/data/push.native.ts` (with a browser
stand-in, `push.ts`), `src/data/pushMark.ts` and `src/ui/PushHost.tsx`.

**Spec:** `docs/superpowers/plans/2026-12-16-dentist-app-roadmap.md` (row 8).

## Global constraints

- No change to the website; no new route, rule or index.
- Pure logic has no React, Expo, Firebase, `Intl` or regex lookbehind; every rule has a test.
- English and Arabic. Android only. Not pushed.
- What arrives with an alert is untrusted text: only plain ids are used.

## Review focus

- A signed-out phone must not keep receiving the last dentist's alerts.
- A tap must never open a page with an id that is not a plain id.
- An alert from another clinic must open in that clinic, or not at all.
- The same tap must not open its page twice.
- A phone without Google services, or with alerts refused, must still run the app.

## Tasks

1. **Logic** — `logic/push.ts`: `alertTarget`, `CHANNELS`, `channelRows`, `needsRegister`,
   `alertsBlockedLine`. Test: `tests/staffApp/push.test.mts` (the channel list is held to the
   website's own code).
2. **Phone glue** — `data/push.native.ts`, `data/push.ts`, `data/pushMark.ts`; the
   `expo-notifications` plugin and the small white icon in `app.config.ts`.
3. **App wiring** — `ui/PushHost.tsx` in the root layout; token given up in `signOut`; a note opened
   by its alert on Me; the "alerts are switched off" line in the Phone alerts sheet.
4. **Check** — made-up taps in the browser (`shoot18.cjs`); real delivery on the owner's phone from
   the APK.
5. **Paperwork** — `apps/staff/design/differences.md`, `apps/staff/README.md`.
