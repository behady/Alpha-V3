# Alpha Dental Dentist — phone app build roadmap

Date: 2026-12-16 · Spec: `docs/superpowers/specs/2026-12-06-dentist-app-design.md` (sections 2–5, 7–9) ·
Prototype: https://claude.ai/artifact/7MLVhfaZ2ZUNZwmG13P4Wh · Website parts W1–W11: all live.

The app is too large for one plan. It is built in 10 parts; each part ends in an app the owner can open
and try, and each gets its own plan file (`2026-12-xx-dentist-app-partN.md`) written just before it is
built, against the code as it stands that day.

## Owner's rulings, 2026-12-16 (they override anything below that disagrees)

1. **"I want it to look exactly like the prototype."** The prototype's source is saved in
   `apps/staff/design/prototype/*.dc.html` (plain HTML with inline styles, 390×844). Every app screen is a
   translation of its prototype file: same sizes, spacing, radii, colours, shadows, fonts, wording and
   drawings, value for value. A part is not done until each of its screens has been put side by side
   with its prototype board (English and Arabic) and every difference is either fixed or listed for the
   owner with the reason (real data the prototype did not have; the spec says the spec wins there).
   Pieces of a screen that belong to a later part are left out until that part, then added in the
   prototype's exact place. Motion (the moving scenes, chart animations) is drawn still first and moves
   in part 9, unless it is cheap to do at once.
   **Arabic typeface: Cairo** (owner, 2026-12-16, on seeing the Arabic screens: "the Arabic font is
   ugly"). It replaces IBM Plex Sans Arabic wherever this plan or the prototype names it; Cairo is
   the website's own Arabic face.
2. **"We will start with the Android app."** Android is built, tried and finished first. Every part ends
   with an APK built on this PC (JDK 17 + Android SDK are installed; no store account needed) that the
   owner installs on his Android phone. The iPhone build and both store releases are the last parts.
   Because Android can be built natively from day one, **Google sign-in is in part 1** (the prototype's
   sign-in screen has the button) and phone alerts no longer wait for the Apple account.

## Decisions that hold for every part

| Decision | Choice | Why |
|---|---|---|
| Where the code lives | `apps/staff/` in this repo, its own `package.json` (not an npm workspace) | Shares the website's pure logic files; the website's install, build and deploy do not see it |
| One project, two apps | `APP_VARIANT=dentist` now, `desk` later (owner decision: one Expo project, two store apps) | Shared sign-in, theme, data layer |
| App ids | Dentist `com.alphadental.dentist`; Desk later `com.alphadental.desk` | `com.alphadental.clinic` belongs to the old shells and stays theirs |
| Framework | Expo (latest stable SDK at the time part 1 starts), Expo Router, TypeScript | Spec §2 |
| Firebase | Firebase **JS SDK** (same major as the website, 12) for sign-in and Firestore; database id `"default"` | Runs in Expo Go and in a browser, so every screen can be checked with the Auth + Firestore emulators and Playwright without a phone emulator |
| Push (part 8) | `@react-native-firebase/messaging` for the device token only | The notification centre sends through FCM tokens in `users/{uid}.fcmTokens`; iPhone needs a native FCM token |
| Google sign-in | Part 1, Android: `@react-native-google-signin/google-signin` → `signInWithCredential`. Needs the Android app `com.alphadental.dentist` and its signing fingerprint registered in the Firebase project (owner's yes) | The prototype's sign-in screen has the button |
| Reads | Live Firestore listeners, same queries as the website's dentist home | Spec §2 |
| Writes | Only through `https://alphadental.app/api/...` with `Authorization: Bearer <ID token>` (`requireStaffUser`) | Spec §2. No cookies, no CORS needed from a phone |
| Shared logic | The app may import a `src/lib` file only if it is on `apps/staff/shared-libs.json`; a root test proves each one (and everything it imports) is pure TypeScript | One rule in one copy; a website edit that adds a browser import to a shared file fails CI instead of breaking the app |
| App-only logic | `apps/staff/src/logic/*.ts`, pure, tested from the root with `tsx` like every other suite | Runs in CI at no AI cost |
| Offline (spec §8) | Last day list and opened patient files kept in AsyncStorage per user + clinic; red bar with no signal; failed save keeps the text and offers "Try again"; nothing queued | Spec §8 |
| Language | English + Arabic, RTL, Western digits, 12-hour clock; follows `users/{uid}.language`, else the phone | Spec §9 |
| Look | Tokens from `src/app/globals.css` (page `#F5F6F8`, card `#FFFFFF`, ink `#0F172A`, accent fill `#FACC15` on the one main button with `#1A1206` text) + Montserrat, IBM Plex Sans, IBM Plex Sans Arabic; light only | Spec §9 |
| Checking screens | Expo web + emulators + Playwright at 390×844 beside the prototype board; then the APK on the owner's phone. **No Android emulator** without his yes (standing rule) | |
| Owner trial | An APK per part, built locally (`expo prebuild` + Gradle `assembleRelease`), signed with one keystore kept OUTSIDE the repo (`C:\Users\PC\alpha-keys\`), which the owner must back up | |

## Parts

| Part | What the dentist can do after it | Website work it needs first |
|---|---|---|
| **1. Foundation + Today (look only)** | Sign in (Google or email + password), "this app is for dentists" gate, pick a clinic, see Today / Tomorrow: progress, next patient card with the signed visit note and "Moved from", later bookings; works with no signal from the last saved list; basic Me (clinic, sign out) | none |
| **2. Today, acting** | Start / Done; add, edit, delete own visit-note lines; "My notes · due" line; clock in / out with the location check and the reminder bar | **New route** for the appointment status change (today the website writes it from the browser). The website itself is left as it is (website-only-adds rule) |
| **3. Patients + patient file (reading)** | Search by name or phone; today, tomorrow, recent; file with the medical alert, History, Clinical notes, Photos & x-rays, Notebook (add / hide), Money (read-only, by permission) | none (`/api/patients/money`, `/api/patients/notebook` live) |
| **4. Procedure note** | Whole-mouth chart in the clinic's numbering, treatment, payer, discount up to the limit, status, details, photo and x-ray, plan jobs as one-tap cards, Save | Check photo / x-ray upload path against `storage.rules`; a route if the rules do not allow the phone's write |
| **5. Plan tab** | Options A/B/C with prices, agreed work, Start / Charge by the plan rules, Suggest with AI | **New route** for plan saves (the website saves plans from the browser) |
| **6. Lab + follow-up notes** | Lab order (clinical part, shade photo), lab case, change request, my lab cases; follow-up notes; "Call X tomorrow?" after surgery | `/api/lab/cases` and `/api/call-reminders` are live; confirm "Send to the desk" and change request are on the route |
| **7. Me** | My month (and pay, by permission), my notes, phone alert groups, language, chart and file animations | Routes for `users/{uid}.language`, `notificationMutes`, `animationsOff` if the rules do not allow the phone's own write |
| **8. Phone alerts (Android)** | Alerts as banners, a tap opens the patient / case / note | `/api/push/register-token` live |
| **9. Motion + Google Play** | Moving scenes, chart and patient-file animations, notebook look and sounds, icon, store page, privacy text, trial on a real dentist's Android phone, publish on Google Play | **Needs the Google Play account** |
| **10. iPhone** | The same app on iPhone: build, Google sign-in and alerts on iOS, trial, App Store | **Needs the Apple Developer account** (builds run in Expo's cloud; this PC cannot build iPhone apps) |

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
