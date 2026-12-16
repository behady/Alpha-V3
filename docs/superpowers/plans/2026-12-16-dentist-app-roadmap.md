# Alpha Dental Dentist — phone app build roadmap

Date: 2026-12-16 · Spec: `docs/superpowers/specs/2026-12-06-dentist-app-design.md` (sections 2–5, 7–9) ·
Prototype: https://claude.ai/artifact/7MLVhfaZ2ZUNZwmG13P4Wh · Website parts W1–W11: all live.

The app is too large for one plan. It is built in 9 parts; each part ends in an app the owner can open
and try, and each gets its own plan file (`2026-12-xx-dentist-app-partN.md`) written just before it is
built, against the code as it stands that day.

## Decisions that hold for every part

| Decision | Choice | Why |
|---|---|---|
| Where the code lives | `apps/staff/` in this repo, its own `package.json` (not an npm workspace) | Shares the website's pure logic files; the website's install, build and deploy do not see it |
| One project, two apps | `APP_VARIANT=dentist` now, `desk` later (owner decision: one Expo project, two store apps) | Shared sign-in, theme, data layer |
| App ids | Dentist `com.alphadental.dentist`; Desk later `com.alphadental.desk` | `com.alphadental.clinic` belongs to the old shells and stays theirs |
| Framework | Expo (latest stable SDK at the time part 1 starts), Expo Router, TypeScript | Spec §2 |
| Firebase | Firebase **JS SDK** (same major as the website, 12) for sign-in and Firestore; database id `"default"` | Runs in Expo Go and in a browser, so every screen can be checked with the Auth + Firestore emulators and Playwright without a phone emulator |
| Push (part 8) | `@react-native-firebase/messaging` for the device token only, in a development build | The notification centre sends through FCM tokens in `users/{uid}.fcmTokens`; iPhone needs a native FCM token |
| Google sign-in | Part 8 (needs the native build). Parts 1–7 sign in with email + password | Expo Go cannot do native Google sign-in |
| Reads | Live Firestore listeners, same queries as the website's dentist home | Spec §2 |
| Writes | Only through `https://alphadental.app/api/...` with `Authorization: Bearer <ID token>` (`requireStaffUser`) | Spec §2. No cookies, no CORS needed from a phone |
| Shared logic | The app may import a `src/lib` file only if it is on `apps/staff/shared-libs.json`; a root test proves each one (and everything it imports) is pure TypeScript | One rule in one copy; a website edit that adds a browser import to a shared file fails CI instead of breaking the app |
| App-only logic | `apps/staff/src/logic/*.ts`, pure, tested from the root with `tsx` like every other suite | Runs in CI at no AI cost |
| Offline (spec §8) | Last day list and opened patient files kept in AsyncStorage per user + clinic; red bar with no signal; failed save keeps the text and offers "Try again"; nothing queued | Spec §8 |
| Language | English + Arabic, RTL, Western digits, 12-hour clock; follows `users/{uid}.language`, else the phone | Spec §9 |
| Look | Tokens from `src/app/globals.css` (page `#F5F6F8`, card `#FFFFFF`, ink `#0F172A`, accent fill `#FACC15` on the one main button with `#1A1206` text) + Montserrat, IBM Plex Sans, IBM Plex Sans Arabic; light only | Spec §9 |
| Checking screens | Expo web + emulators + Playwright at 390×844; a bundle export for Android and iOS to prove it compiles. **No Android emulator** (standing rule) | |
| Owner trial | Expo Go on the owner's phone for parts 1–7; installable builds from part 8 | |

## Parts

| Part | What the dentist can do after it | Website work it needs first |
|---|---|---|
| **1. Foundation + Today (look only)** | Sign in (email + password), "this app is for dentists" gate, pick a clinic, see Today / Tomorrow: progress, next patient card with the signed visit note and "Moved from", later bookings; works with no signal from the last saved list; basic Me (clinic, sign out) | none |
| **2. Today, acting** | Start / Done; add, edit, delete own visit-note lines; "My notes · due" line; clock in / out with the location check and the reminder bar | **New route** for the appointment status change (today the website writes it from the browser). The website itself is left as it is (website-only-adds rule) |
| **3. Patients + patient file (reading)** | Search by name or phone; today, tomorrow, recent; file with the medical alert, History, Clinical notes, Photos & x-rays, Notebook (add / hide), Money (read-only, by permission) | none (`/api/patients/money`, `/api/patients/notebook` live) |
| **4. Procedure note** | Whole-mouth chart in the clinic's numbering, treatment, payer, discount up to the limit, status, details, photo and x-ray, plan jobs as one-tap cards, Save | Check photo / x-ray upload path against `storage.rules`; a route if the rules do not allow the phone's write |
| **5. Plan tab** | Options A/B/C with prices, agreed work, Start / Charge by the plan rules, Suggest with AI | **New route** for plan saves (the website saves plans from the browser) |
| **6. Lab + follow-up notes** | Lab order (clinical part, shade photo), lab case, change request, my lab cases; follow-up notes; "Call X tomorrow?" after surgery | `/api/lab/cases` and `/api/call-reminders` are live; confirm "Send to the desk" and change request are on the route |
| **7. Me** | My month (and pay, by permission), my notes, phone alert groups, language, chart and file animations | Routes for `users/{uid}.language`, `notificationMutes`, `animationsOff` if the rules do not allow the phone's own write |
| **8. Alerts + Google sign-in + installable builds** | Phone alerts as banners, a tap opens the patient / case / note; Google sign-in; a real build on the trial phones | `/api/push/register-token` live. **Needs the Apple Developer and Google Play accounts** |
| **9. Polish + store release** | Chart and patient-file animations, notebook look and sounds, icons, store pages, privacy text, trial on one real dentist's iPhone and one Android phone, then publish | — |

## Later list (not in version 1 — owner asked to be reminded)

Prescriptions (print / WhatsApp) · "Call the desk" button · end-of-day unfinished-notes check · AI x-ray
reading · dark mode · the Desk and Assistant apps.

## Rules for every part

- Worktree from `origin/main`, own branch, GitHub green, then merge. A part that touches `functions/`,
  `firestore.rules`, money or live data writes needs the owner's yes before the push; the rest go live
  without asking.
- Website changes only add; nothing a live clinic uses today changes.
- No real patient data in the repo. Test data is made up and lives only in the emulator seed.
- No regex lookbehind anywhere (old iPhones).
