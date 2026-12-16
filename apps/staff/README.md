# Alpha Dental Dentist — the phone app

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
