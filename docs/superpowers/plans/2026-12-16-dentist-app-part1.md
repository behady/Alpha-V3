# Dentist app part 1 — foundation + Today (look only) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan
> task-by-task in the main session (owner's rule 2026-12-16: no subagents). Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** A dentist signs in on a phone, passes the "dentists only" gate, picks a clinic, and sees their
Today / Tomorrow list live, with the last saved list when there is no signal. Nothing is written.

**Architecture:** A new Expo (React Native) project in `apps/staff/` with its own `package.json`. It
reads Firestore with the Firebase JS SDK using the same queries as the website's dentist home, and
reuses the website's pure logic files through a checked allowlist. Decisions about who may enter and
what Today shows live in pure functions under `apps/staff/src/logic/`, tested from the repo root.

**Tech Stack:** Expo (latest stable SDK) + Expo Router + TypeScript, Firebase JS SDK 12 (Auth, Firestore
database `"default"`), AsyncStorage, NetInfo, `@expo-google-fonts/*`. Tests: `tsx` suites under
`tests/staffApp/`. Screen checks: Expo web + Auth/Firestore emulators + Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` (§2, §3, §4 Today + Me, §8, §9).
Roadmap: `docs/superpowers/plans/2026-12-16-dentist-app-roadmap.md`.

## Owner's rulings, 2026-12-16 (they override any step below that disagrees)

- **Exactly like the prototype.** `apps/staff/design/prototype/SignIn.dc.html` (sign-in, "Checking your
  account…", clinic choice, "This app is for dentists"), `Main.dc.html` lines 45–~200 (Today: sticky
  header, switch, progress, the next-patient card with its three drawn scenes, the later rows) and
  `TodayAR.dc.html` (Arabic) are the layout. Copy every size, gap, radius, colour, shadow, font weight and
  English sentence from them; where a sentence in the strings table (Task 3) differs from the
  prototype's, the prototype's wins and the table is corrected in the same commit. Pieces that need a
  later part are left out, not shown dead: the "Desk demo" and "Prototype only" controls (never in the
  app), "My notes" line, clock-in bar, Start / Done, tags, Up next, treatment history, pick-a-day.
  The three scenes (booked / waiting / in chair) are drawn with `react-native-svg` from the prototype's
  SVG paths, still; they move in part 9.
- **Android first.** This part ends with a signed APK the owner installs (Task 6). The iOS bundle
  export stays only as a compile check.
- **Google sign-in is in this part** (the prototype's first button): Task 4 Step 4b.

## Global Constraints

- This part writes nothing to Firestore and calls no `/api` route. The only Firebase Auth writes are
  sign-in, sign-out and the password-reset email.
- Work in the worktree `.claude/worktrees/dentist-app-1` (branch `claude/dentist-app-1`, from
  `origin/main`). Never in the Downloads checkout.
- The website must be byte-for-byte unaffected at runtime: root changes are limited to `tsconfig.json`
  `exclude`, `eslint.config.mjs` ignores, `.gitignore`, `package.json` scripts, `.github/workflows/ci.yml`
  and new files under `tests/staffApp/`, `scripts/`, `docs/`. No file under `src/`, `functions/`,
  `firestore.rules`, `android/`, `ios/` changes.
- `apps/staff` is NOT an npm workspace. Root `npm ci` must not install it.
- App code imports website logic only as `@/lib/...` / `@/config/...` and only files in the allowlist
  closure (Task 2). The app's own files are imported as `~/...` (→ `apps/staff/src`).
- Files under `apps/staff/src/logic/` import nothing but `@/lib/...`, `@/config/...` and each other
  (relative). No `react`, `react-native`, `expo-*`, `firebase/*`.
- Firestore is opened as the named database `"default"`.
- App id `com.alphadental.dentist`, name "Alpha Dental Dentist", scheme `alphadentist`, light mode only.
- Copy: English + Arabic for every string; Western digits in Arabic; 12-hour clock ("1:30 PM",
  Arabic "1:30 م" / "9:05 ص"); yellow `#FACC15` only as the fill of the one main button.
- No regex lookbehind. No real patient data: seed names are invented.
- Do not start an Android emulator. Do not ask the owner to sign in for a check.
- Secrets: the emulator test password is random, written to a file outside the repo, never printed.

## Review Focus

1. **A Dentist login whose staff row is not linked (`staff.uid` missing).** Expected: a plain screen
   saying the account is not linked to a name on the Team page, with "Use another account" — not an
   empty Today forever. (Task 3 `gateFor` → `unlinked`.)
2. **A booking with a blank or odd `time` ("", "13:30", "1:30 م", "soon").** Expected: 24-hour and Arabic
   markers show as 12-hour; junk shows "—", sorts last, nothing crashes. (Task 3 `time12`, `dayView`.)
3. **Role or clinic membership removed while the app is open.** Expected: the live user document drops
   the person back to the gate at once; no list from the old clinic stays on screen. (Task 4 session
   reducer test.)
4. **The saved list of one login or clinic shown to another** (sign out → another dentist signs in on
   the same phone, or a clinic switch with no signal). Expected: the saved list is keyed by user +
   clinic + day and wiped on sign-out. (Task 3 `dayCacheKey`; Task 5 cache.)
5. **The phone passes midnight, or returns from the background the next morning, with Today open.**
   Expected: "today" moves to the new day and the listener re-subscribes. (Task 3 `dayKeys`; Task 5.)

---

### Task 1: The Expo project and the repo plumbing around it

**Files:**
- Create: `apps/staff/` via `npx create-expo-app@latest apps/staff --template default`, then delete the
  template's demo screens, components and images.
- Create: `apps/staff/app.config.ts`, `apps/staff/metro.config.js`, `apps/staff/tsconfig.json`,
  `apps/staff/README.md`, `apps/staff/src/theme.ts`, `apps/staff/app/_layout.tsx`,
  `apps/staff/app/index.tsx` (a "Hello" screen for now).
- Modify: `tsconfig.json` (`"exclude": ["node_modules", "apps"]`), `eslint.config.mjs` (add `"apps/**"`
  to `globalIgnores`), `.gitignore` (append the block below).

**Interfaces:**
- Produces: `theme` from `~/theme` —
  `colors = { page:"#F5F6F8", card:"#FFFFFF", ink:"#0F172A", body:"#475569", muted:"#64748B",
  line:"#E2E8F0", accent:"#FACC15", onAccent:"#1A1206", accentInk:"#7A5C00", accentTint:"#FEF9E6",
  danger:"#C51F1F", dangerTint:"#FEF2F2", info:"#1D4FD8", infoTint:"#EFF6FF" }`,
  `fonts = { heading:"Montserrat_700Bold", headingSemi:"Montserrat_600SemiBold",
  body:"IBMPlexSans_400Regular", bodyMedium:"IBMPlexSans_500Medium",
  ar:"IBMPlexSansArabic_400Regular", arMedium:"IBMPlexSansArabic_500Medium" }`,
  `space = [0,4,8,12,16,20,24,32]`, `radius = { card:16, button:14, chip:999 }`.
- Produces: path aliases `@/*` → `../../src/*`, `~/*` → `./src/*` (both in `apps/staff/tsconfig.json`).

- [ ] **Step 1: Create the project.** Run `npx create-expo-app@latest apps/staff --template default`
  from the worktree root. Write the SDK version it installed at the top of `apps/staff/README.md`.
  Remove the demo content; keep Expo Router.

- [ ] **Step 2: Install what part 1 needs** (inside `apps/staff`):
  `npx expo install firebase @react-native-async-storage/async-storage @react-native-community/netinfo expo-font expo-localization react-native-svg @expo-google-fonts/montserrat @expo-google-fonts/ibm-plex-sans @expo-google-fonts/ibm-plex-sans-arabic`.
  Confirm `firebase` resolved to major 12 (the website's major); if `expo install` chose another major,
  pin `firebase@^12` and note it in the README.

- [ ] **Step 3: `app.config.ts`.** `name` "Alpha Dental Dentist", `slug` "alpha-dental-dentist", `scheme`
  "alphadentist", `userInterfaceStyle` "light", `ios.bundleIdentifier` and `android.package`
  "com.alphadental.dentist", `orientation` "portrait", `extra.variant` =
  `process.env.APP_VARIANT ?? "dentist"`. No store keys, no push config yet.

- [ ] **Step 4: `metro.config.js`** — the one algorithm worth spelling out:

```js
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");
const root = path.resolve(__dirname, "../..");
const config = getDefaultConfig(__dirname);
// The website's pure logic files live outside this folder; Metro must watch them.
config.watchFolders = [path.join(root, "src")];
// A shared file must never pull a package from the website's node_modules (second React, web Firebase).
config.resolver.nodeModulesPaths = [path.join(__dirname, "node_modules")];
config.resolver.disableHierarchicalLookup = true;
module.exports = config;
```

- [ ] **Step 5: `apps/staff/tsconfig.json`** extends `expo/tsconfig.base`, `strict: true`, `paths`
  `{"@/*": ["../../src/*"], "~/*": ["./src/*"]}`, `include` `["app", "src", "*.ts"]`
  (the shared website files are pulled in by import; no blanket include of `../../src`).

- [ ] **Step 6: Root plumbing.** `tsconfig.json` exclude adds `"apps"`. `eslint.config.mjs`
  `globalIgnores` adds `"apps/**"` with a one-line comment ("the phone app: its own package and lint").
  `.gitignore` appends:

```
# The phone app (apps/staff): its config files are .js, which the blanket rule above ignores.
!apps/staff/*.js
apps/staff/node_modules/
apps/staff/.expo/
apps/staff/dist/
apps/staff/ios/
apps/staff/android/
```

- [ ] **Step 7: `_layout.tsx` loads the six fonts** named in `theme.fonts` with `useFonts`, holds the
  splash until they load, renders `<Stack screenOptions={{ headerShown:false }}/>`. `app/index.tsx`
  shows "Alpha Dental Dentist" in `fonts.heading` on `colors.page`.

- [ ] **Step 8: Verify.**
  Run (root): `npx tsc --noEmit -p tsconfig.json` → no new errors versus `origin/main`.
  Run (root): `npm run lint` → same error and warning counts as on `origin/main` (record both numbers).
  Run (`apps/staff`): `npx tsc --noEmit` → 0 errors. `npx expo-doctor` → no failed checks.
  Run (`apps/staff`): `npx expo export --platform web --output-dir dist` → exits 0.
  Run (root): `git status --short` → only the files this task lists; `git check-ignore apps/staff/metro.config.js` → prints nothing.

- [ ] **Step 9: Commit** — `Dentist app: Expo project in apps/staff, fenced off from the website build`.

---

### Task 2: The shared-files allowlist and its purity test

**Files:**
- Create: `apps/staff/shared-libs.json`, `tests/staffApp/sharedLibs.test.mts`.
- Modify: `package.json` (script `test:staff-shared`), `.github/workflows/ci.yml` (one step in job
  `tests`, after "Typecheck": name "Phone app: shared website files stay pure", run
  `npm run --silent test:staff-shared`).

**Interfaces:**
- Produces: `apps/staff/shared-libs.json` =
  `["src/lib/clinicDate.ts","src/lib/appointmentTime.ts","src/lib/dentistHome.ts","src/lib/noteLines.ts","src/lib/movedFrom.ts","src/lib/staffRoles.ts","src/lib/permissions.ts","src/lib/toothNumbering.ts"]`.
  Later parts add to this list; nothing else may be imported from `@/`.

- [ ] **Step 1: Write the failing test** `tests/staffApp/sharedLibs.test.mts` (plain `node:assert`, as
  the other suites). Helpers inside the test file: `importsOf(file): string[]` (every `from "..."` and
  `import("...")` specifier, by a simple regex over the text with comments left in) and
  `resolve(spec, fromFile): string | null` (`@/x` → `src/x`, relative → joined; tries `.ts`, `.tsx`,
  `/index.ts`; null for a bare package name). Assertions:

```ts
// 1. every allowlisted file exists
// 2. closure: walking imports from the allowlist, every specifier is "@/lib/…", "@/config/…" or relative —
//    a bare package ("firebase/firestore", "react", "next/…", "node:…") fails with the file and the specifier
// 3. no file in the closure contains "window." , "document." , "localStorage" or "process.env"
// 4. every "@/…" import in apps/staff/app/** and apps/staff/src/** resolves to a file inside the closure
// 5. no file under apps/staff/src/logic/** imports "react", "react-native", "expo", "firebase" (prefix match)
assert.deepEqual(offenders, [], offenders.join("\n"));
```

- [ ] **Step 2: Run** `npx tsx tests/staffApp/sharedLibs.test.mts` → FAIL (`shared-libs.json` missing).
- [ ] **Step 3: Add `shared-libs.json`** with the eight paths above.
- [ ] **Step 4: Run** → PASS. If check 2 or 3 names a real offender in the closure, do NOT edit the
  website file: drop that entry from the allowlist and note in Task 3 that its function is re-stated in
  `apps/staff/src/logic/` with a test comparing both copies' outputs.
- [ ] **Step 5: Prove the test bites.** Temporarily add `import "firebase/firestore"` to a scratch copy
  listed in the allowlist → FAIL naming it; remove → PASS.
- [ ] **Step 6: Commit** — `Dentist app: only checked-pure website files may be shared`.

---

### Task 3: The decisions, as pure functions

**Files:**
- Create: `apps/staff/src/logic/access.ts`, `format.ts`, `today.ts`, `plain.ts`, `strings.ts`,
  `session.ts`.
- Test: `tests/staffApp/access.test.mts`, `format.test.mts`, `today.test.mts`, `plain.test.mts`,
  `session.test.mts`, `strings.test.mts`.
- Modify: `package.json` — script `test:staff-app` =
  `npx tsx tests/staffApp/access.test.mts && npx tsx tests/staffApp/format.test.mts && npx tsx tests/staffApp/today.test.mts && npx tsx tests/staffApp/plain.test.mts && npx tsx tests/staffApp/session.test.mts && npx tsx tests/staffApp/strings.test.mts`;
  `ci.yml` step "Phone app: sign-in gate, Today list, formats" → `npm run --silent test:staff-app`.

**Interfaces (produced; Tasks 4–5 consume exactly these):**

```ts
// access.ts
export type Row = Record<string, unknown>;
export type StaffMe = { staffId: string; name: string; isDentist: boolean; commissionPct: number };
export type ClinicAccess = { clinicId: string; clinicName: string; role: string; staff: StaffMe | null };
export function clinicRolesOf(userDoc: Row | null | undefined): Array<{ clinicId: string; role: string }>;
export function mayUseDentistApp(role: string, staff: StaffMe | null): boolean;
export type Gate =
  | { kind: "none" }
  | { kind: "unlinked"; clinicName: string }
  | { kind: "enter"; clinicId: string }
  | { kind: "pick"; clinics: Array<{ clinicId: string; clinicName: string; last: boolean }> };
export function gateFor(access: ClinicAccess[], lastClinicId: string | null): Gate;

// format.ts
export type Lang = "en" | "ar";
export function time12(time: unknown, lang: Lang): string;
export function dayHeader(ymd: string, lang: Lang): string;
export function progressLine(done: number, total: number, lang: Lang): string;
export function langFor(userLanguage: unknown, deviceLocale: string): Lang;

// today.ts
import type { DentistIdentity } from "@/lib/dentistHome";
export type DayView = { total: number; done: number; card: Row | null; later: Row[]; finished: Row[] };
export function dayView(appointments: Row[], me: DentistIdentity): DayView;
export type Scene = { kind: "inChair" } | { kind: "waiting"; minutes: number | null } | { kind: "booked" };
export function sceneOf(row: Row, now: number): Scene;
export function movedFrom(row: Row, lang: Lang): string | null;
export function dayKeys(now: Date): { today: string; tomorrow: string };
export function dayCacheKey(uid: string, clinicId: string, ymd: string): string;

// plain.ts
export function toPlain<T>(value: T): unknown;          // Firestore values → JSON-safe
export function msOf(value: unknown): number | null;    // Timestamp | Date | {__ms} | number → ms

// session.ts
export type Session =
  | { phase: "loading" } | { phase: "signedOut" }
  | { phase: "gate"; gate: Exclude<Gate, { kind: "enter" }> }
  | { phase: "in"; clinicId: string; clinicName: string; me: StaffMe; uid: string };
export function sessionFor(input: { authReady: boolean; uid: string | null; userDoc: Row | null | undefined;
  access: ClinicAccess[] | null; lastClinicId: string | null; chosenClinicId: string | null }): Session;

// strings.ts
export const STRINGS: Record<string, { en: string; ar: string }>;
export function t(key: keyof typeof STRINGS, lang: Lang, vars?: Record<string, string | number>): string;
```

Rules the signatures do not settle:
- `clinicRolesOf`: entries of `userDoc.clinicRoles` whose role is a non-empty string other than
  `"Patient"`. Nothing else on the user document grants a clinic.
- `mayUseDentistApp(role, staff)` = `staff !== null && isDentistStaff({ role, isDentist: staff.isDentist })`
  (`@/lib/staffRoles`). The role comes from the USER document (what the server judges), never the staff row.
- `gateFor`: allowed = clinics passing `mayUseDentistApp`. One → `enter`. Several → `pick`, sorted by
  name, `last: clinicId === lastClinicId`. None allowed but some clinic has role `"Dentist"` with
  `staff === null` → `unlinked` (first such clinic's name). Otherwise `none`.
- `sessionFor`: `!authReady` → loading; no uid → signedOut; uid but `userDoc === undefined` or
  `access === null` → loading; then `gateFor`. `pick` with a `chosenClinicId` still among the allowed
  clinics → `in`; a `chosenClinicId` no longer allowed is ignored (Review Focus 3).
- `time12`: `normalizeTimeKey(String(time ?? ""))`; if the result does not match
  `/^(\d{2}):(\d{2}) (AM|PM)$/` → `"—"`; else hour without the leading zero; Arabic uses `ص` / `م`.
- `dayHeader`: NO `Intl` (the phone's engine and Node format differently). Fixed name tables in
  `format.ts`: English `Sun…Sat` and `Jan…Dec`; Arabic `الأحد، الاثنين، الثلاثاء، الأربعاء، الخميس،
  الجمعة، السبت` and `يناير، فبراير، مارس، أبريل، مايو، يونيو، يوليو، أغسطس، سبتمبر، أكتوبر، نوفمبر،
  ديسمبر`. Weekday from `new Date(y, m - 1, d).getDay()`. Output `Wed 16 Dec` / `الأربعاء 16 ديسمبر`;
  a `ymd` that is not `YYYY-MM-DD` returns it unchanged.
- `dayView`: mine = `isMine`; drop `Cancelled` and `Rescheduled`; `finished` = `Completed`,
  `Checking Out`, `No Show` (time order); `total` = everything left except `No Show`; `done` =
  `Completed` + `Checking Out`. Open rows are ordered here, not by `pickChair` (which puts an
  unreadable time first): `In Chair` first, then `Checked In`, then the rest; inside each group by
  `parseApptTimeToMinutes`, with any time `time12` shows as "—" last. `card` = the first open row;
  `later` = the others in that order.
- `sceneOf`: `In Chair` → inChair; `Checked In` → waiting with `msOf(checkInTime)` minutes (null when
  there is no stamp); else booked.
- `movedFrom`: null unless `previousTime` is a non-empty string and (`previousDate`,`previousTime`)
  differs from (`date`,`time`); same day → `Moved from 1:30 PM` / `اتنقل من 1:30 م`; other day →
  `Moved from Tue 15 Dec · 1:30 PM` / `اتنقل من الثلاثاء 15 ديسمبر · 1:30 م`.
- `dayKeys`: `localYmd(now)` and `localYmd` of now + 1 calendar day (`@/lib/clinicDate`).
- `dayCacheKey` = `` `day:${uid}:${clinicId}:${ymd}` ``.
- `toPlain`: recursively; any object with a `toMillis()` function → `{ __ms: number }`; `Date` →
  `{ __ms }`; `undefined` dropped; arrays and plain objects walked; everything else as is.
- `STRINGS` holds exactly these keys (Arabic in the same everyday Egyptian register as the website):

| key | en | ar |
|---|---|---|
| `signIn.title` | Sign in | تسجيل الدخول |
| `signIn.email` | Email | الإيميل |
| `signIn.password` | Password | كلمة السر |
| `signIn.go` | Sign in | دخول |
| `signIn.forgot` | Forgot password? | نسيت كلمة السر؟ |
| `signIn.wrong` | Wrong email or password. | الإيميل أو كلمة السر غلط. |
| `signIn.noNet` | No internet. Try again. | مفيش إنترنت. جرّب تاني. |
| `signIn.resetSent` | We sent a reset link to {email}. | بعتنا لينك تغيير كلمة السر على {email}. |
| `signIn.resetNeedEmail` | Type your email first. | اكتب الإيميل الأول. |
| `gate.none.title` | This app is for dentists | التطبيق ده للأطباء |
| `gate.none.open` | Open alphadental.app | افتح alphadental.app |
| `gate.other` | Use another account | استخدم حساب تاني |
| `gate.unlinked.title` | Your login isn't linked yet | حسابك لسه مش متربط |
| `gate.unlinked.body` | Ask the clinic owner to open Team in {clinic} and link your name to this login. | اطلب من صاحب العيادة يفتح صفحة الفريق في {clinic} ويربط اسمك بالحساب ده. |
| `pick.title` | Choose a clinic | اختار العيادة |
| `pick.last` | Last time | آخر مرة |
| `tab.today` | Today | النهارده |
| `tab.patients` | Patients | المرضى |
| `tab.me` | Me | أنا |
| `today.today` | Today | النهارده |
| `today.tomorrow` | Tomorrow | بكرة |
| `today.progress` | {done} of {total} done | {done} من {total} خلصوا |
| `today.empty` | No bookings for you today. | مفيش حجوزات ليك النهارده. |
| `today.emptyTomorrow` | No bookings for you tomorrow. | مفيش حجوزات ليك بكرة. |
| `today.inChair` | In the chair | على الكرسي |
| `today.waiting` | Waiting {min} min | مستني {min} د |
| `today.arrived` | Arrived | وصل |
| `today.notHere` | Not here yet | لسه ما وصلش |
| `today.later` | Later today | باقي اليوم |
| `today.finished` | Finished | خلصوا |
| `today.noNote` | No visit note yet. | لسه مفيش ملاحظة للزيارة. |
| `offline.bar` | No internet · showing the last saved list | مفيش إنترنت · دي آخر قايمة محفوظة |
| `offline.nothing` | No internet, and nothing saved for this day yet. | مفيش إنترنت ولسه مفيش حاجة محفوظة لليوم ده. |
| `me.clinic` | Clinic | العيادة |
| `me.switch` | Switch clinic | غيّر العيادة |
| `me.signOut` | Sign out | تسجيل الخروج |
| `patients.soon` | Patient search arrives in the next update. | البحث عن المرضى جاي في التحديث الجاي. |

- [ ] **Step 1: Write the failing tests.** One file per module; the assertions that carry spec values:

```ts
// access.test.mts
const dr = { staffId: "s1", name: "Dr Mona", isDentist: false, commissionPct: 0 };
assert.equal(mayUseDentistApp("Dentist", dr), true);
assert.equal(mayUseDentistApp("Dentist", null), false);
assert.equal(mayUseDentistApp("Owner", { ...dr, isDentist: true }), true);
assert.equal(mayUseDentistApp("Admin", dr), false);
assert.equal(mayUseDentistApp("Receptionist", { ...dr, isDentist: true }), false);
assert.deepEqual(clinicRolesOf({ clinicRoles: { a: "Dentist", b: "", c: "Patient" }, role: "Owner", defaultClinicId: "z" }),
  [{ clinicId: "a", role: "Dentist" }]);
assert.deepEqual(gateFor([], null), { kind: "none" });
assert.deepEqual(gateFor([{ clinicId: "a", clinicName: "Alpha", role: "Receptionist", staff: dr }], null), { kind: "none" });
assert.deepEqual(gateFor([{ clinicId: "a", clinicName: "Alpha", role: "Dentist", staff: null }], null),
  { kind: "unlinked", clinicName: "Alpha" });
assert.deepEqual(gateFor([{ clinicId: "a", clinicName: "Alpha", role: "Dentist", staff: dr }], "zzz"), { kind: "enter", clinicId: "a" });
assert.deepEqual(gateFor([
  { clinicId: "b", clinicName: "Beta", role: "Dentist", staff: dr },
  { clinicId: "a", clinicName: "Alpha", role: "Owner", staff: { ...dr, isDentist: true } },
  { clinicId: "c", clinicName: "Gamma", role: "Receptionist", staff: dr }], "b"),
  { kind: "pick", clinics: [{ clinicId: "a", clinicName: "Alpha", last: false }, { clinicId: "b", clinicName: "Beta", last: true }] });

// format.test.mts
assert.equal(time12("01:30 PM", "en"), "1:30 PM");
assert.equal(time12("13:30", "en"), "1:30 PM");
assert.equal(time12("09:05 AM", "ar"), "9:05 ص");
assert.equal(time12("1:30 م", "ar"), "1:30 م");
for (const junk of ["", null, undefined, "soon", "25:00", 5]) assert.equal(time12(junk, "en"), "—");
assert.equal(dayHeader("2026-12-16", "en"), "Wed 16 Dec"); assert.equal(dayHeader("soon", "en"), "soon");
assert.match(dayHeader("2026-12-16", "ar"), /^الأربعاء 16 ديسمبر$/);
assert.doesNotMatch(dayHeader("2026-12-16", "ar"), /[٠-٩]/);
assert.equal(progressLine(0, 4, "en"), "0 of 4 done");
assert.equal(progressLine(1, 4, "ar"), "1 من 4 خلصوا");
assert.equal(langFor("ar", "en-US"), "ar"); assert.equal(langFor(undefined, "ar-EG"), "ar");
assert.equal(langFor("fr", "fr-FR"), "en");

// today.test.mts  (me = { staffId: "s1", name: "Dr Mona", commissionPct: 0 })
const a = (id: string, time: string, status: string, extra: Row = {}) => ({ id, doctorId: "s1", time, status, ...extra });
const v = dayView([
  a("late", "03:00 PM", "Scheduled"), a("chair", "01:00 PM", "In Chair"), a("in", "02:00 PM", "Checked In"),
  a("early", "09:00 AM", "Completed"), a("out", "10:00 AM", "Checking Out"), a("gone", "11:00 AM", "No Show"),
  a("x", "12:00 PM", "Cancelled"), a("r", "12:30 PM", "Rescheduled"), a("junk", "soon", "Scheduled"),
  { id: "other", doctorId: "s2", time: "08:00 AM", status: "Scheduled" },
  { id: "byName", doctor: "dr mona", time: "04:00 PM", status: "Scheduled" }], me);
assert.equal(v.total, 7); assert.equal(v.done, 2);
assert.equal(v.card?.id, "chair");
assert.deepEqual(v.later.map((r) => r.id), ["in", "late", "byName", "junk"]);
assert.deepEqual(v.finished.map((r) => r.id), ["early", "out", "gone"]);
assert.equal(dayView([a("in", "02:00 PM", "Checked In"), a("b", "09:00 AM", "Scheduled")], me).card?.id, "in");
assert.deepEqual(dayView([], me), { total: 0, done: 0, card: null, later: [], finished: [] });
const now = 1_800_000_000_000;
assert.deepEqual(sceneOf(a("1", "", "In Chair"), now), { kind: "inChair" });
assert.deepEqual(sceneOf(a("1", "", "Checked In", { checkInTime: { __ms: now - 7 * 60000 } }), now), { kind: "waiting", minutes: 7 });
assert.deepEqual(sceneOf(a("1", "", "Checked In", { checkInTime: { toMillis: () => now - 60000 } }), now), { kind: "waiting", minutes: 1 });
assert.deepEqual(sceneOf(a("1", "", "Checked In"), now), { kind: "waiting", minutes: null });
assert.deepEqual(sceneOf(a("1", "", "Scheduled"), now), { kind: "booked" });
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-16", previousTime: "01:30 PM" }, "en"), "Moved from 1:30 PM");
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-15", previousTime: "01:30 PM" }, "en"), "Moved from Tue 15 Dec · 1:30 PM");
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM", previousDate: "2026-12-16", previousTime: "03:00 PM" }, "en"), null);
assert.equal(movedFrom({ date: "2026-12-16", time: "03:00 PM" }, "en"), null);
assert.deepEqual(dayKeys(new Date(2026, 11, 31, 23, 59)), { today: "2026-12-31", tomorrow: "2027-01-01" });
assert.deepEqual(dayKeys(new Date(2027, 0, 1, 0, 0)), { today: "2027-01-01", tomorrow: "2027-01-02" });
assert.notEqual(dayCacheKey("u1", "c1", "2026-12-16"), dayCacheKey("u2", "c1", "2026-12-16"));
assert.notEqual(dayCacheKey("u1", "c1", "2026-12-16"), dayCacheKey("u1", "c2", "2026-12-16"));

// plain.test.mts
const ts = { toMillis: () => 123, seconds: 0 };
const out = toPlain({ a: ts, b: [ts, new Date(5)], c: undefined, d: "x", e: { f: null } });
assert.deepEqual(out, { a: { __ms: 123 }, b: [{ __ms: 123 }, { __ms: 5 }], d: "x", e: { f: null } });
assert.deepEqual(JSON.parse(JSON.stringify(out)), out);
assert.equal(msOf(ts), 123); assert.equal(msOf({ __ms: 9 }), 9); assert.equal(msOf(new Date(5)), 5);
assert.equal(msOf(7), 7); for (const n of [null, undefined, "x", {}, NaN]) assert.equal(msOf(n), null);

// session.test.mts
const acc = [{ clinicId: "a", clinicName: "Alpha", role: "Dentist", staff: dr }];
const base = { authReady: true, uid: "u1", userDoc: {}, access: acc, lastClinicId: null, chosenClinicId: null };
assert.deepEqual(sessionFor({ ...base, authReady: false }), { phase: "loading" });
assert.deepEqual(sessionFor({ ...base, uid: null }), { phase: "signedOut" });
assert.deepEqual(sessionFor({ ...base, userDoc: undefined }), { phase: "loading" });
assert.deepEqual(sessionFor({ ...base, access: null }), { phase: "loading" });
assert.equal(sessionFor(base).phase, "in");
// membership removed while the app is open, with the old clinic still "chosen"
assert.deepEqual(sessionFor({ ...base, access: [], chosenClinicId: "a" }), { phase: "gate", gate: { kind: "none" } });
const two = [...acc, { clinicId: "b", clinicName: "Beta", role: "Dentist", staff: dr }];
assert.equal(sessionFor({ ...base, access: two }).phase, "gate");
assert.equal((sessionFor({ ...base, access: two, chosenClinicId: "b" }) as { clinicId: string }).clinicId, "b");
assert.equal(sessionFor({ ...base, access: two, chosenClinicId: "gone" }).phase, "gate");

// strings.test.mts
for (const [k, s] of Object.entries(STRINGS)) { assert.ok(s.en.trim() && s.ar.trim(), k); assert.doesNotMatch(s.ar, /[٠-٩]/, k);
  assert.deepEqual((s.en.match(/\{\w+\}/g) ?? []).sort(), (s.ar.match(/\{\w+\}/g) ?? []).sort(), k); }
assert.equal(t("today.progress", "en", { done: 0, total: 4 }), "0 of 4 done");
assert.equal(t("signIn.resetSent", "ar", { email: "a@b.c" }).includes("a@b.c"), true);
```

- [ ] **Step 2: Run** `npm run test:staff-app` → FAIL (modules missing).
- [ ] **Step 3: Implement** the six modules to the signatures and rules above.
- [ ] **Step 4: Run** `npm run test:staff-app` and `npm run test:staff-shared` → PASS.
- [ ] **Step 5: Commit** — `Dentist app: who may enter and what Today shows, as tested rules`.

---

### Task 4: Firebase, the session, and the screens before Today

**Files:**
- Create: `apps/staff/src/data/firebase.ts`, `apps/staff/src/data/SessionProvider.tsx`,
  `apps/staff/src/data/lastClinic.ts`, `apps/staff/src/ui/Screen.tsx`, `Button.tsx`, `Field.tsx`,
  `Txt.tsx`, `apps/staff/app/sign-in.tsx`, `app/gate.tsx`, `app/pick-clinic.tsx`.
- Modify: `apps/staff/app/_layout.tsx` (wrap in `SessionProvider`, route by `session.phase`),
  `apps/staff/README.md` (the env names).

**Interfaces:**
- Consumes: `sessionFor`, `clinicRolesOf`, `ClinicAccess`, `StaffMe`, `t`, `langFor`, `theme`.
- Produces:
  `export const app, auth, db` from `~/data/firebase`;
  `useSession(): { session: Session; lang: Lang; chooseClinic(id: string): void; leaveClinic(): void; signOut(): Promise<void> }`;
  `getLastClinic(uid): Promise<string | null>`, `setLastClinic(uid, clinicId): Promise<void>`
  (AsyncStorage key `` `lastClinic:${uid}` ``);
  UI atoms `Screen` (safe area, `colors.page`, RTL-aware), `Txt` (variant `title | heading | body | small`,
  picks the Arabic font when `lang === "ar"`), `Button` (variant `main` = yellow fill, `plain`, `link`;
  `busy` prop), `Field`.

- [ ] **Step 1: `firebase.ts`.** Config from `EXPO_PUBLIC_FIREBASE_API_KEY`, `_AUTH_DOMAIN`,
  `_PROJECT_ID`, `_STORAGE_BUCKET`, `_MESSAGING_SENDER_ID`, `_APP_ID`; throw a clear error naming the
  variable when `apiKey` or `projectId` is empty. Native: `initializeAuth(app, { persistence:
  getReactNativePersistence(AsyncStorage) })`; web: `getAuth(app)`. Firestore:
  `initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, "default")`. When
  `EXPO_PUBLIC_EMULATORS === "1"`: `connectAuthEmulator(auth, "http://" + host + ":9096")` and
  `connectFirestoreEmulator(db, host, 8096)` with `host = EXPO_PUBLIC_EMULATOR_HOST ?? "127.0.0.1"`.
  No `console.log` of the config.

- [ ] **Step 2: `SessionProvider`.** `onAuthStateChanged` → uid. With a uid: `onSnapshot(doc(db,
  "users", uid))` → `userDoc` (`null` when the document does not exist). From `clinicRolesOf(userDoc)`,
  for each clinic: `getDoc(doc(db, "clinics", id))` for `name` (fallback "Clinic"), and a live
  `onSnapshot(query(collection(db, "clinics", id, "staff"), where("uid", "==", uid), limit(1)))` →
  `StaffMe` (`staffId` = doc id, `name` = `data.name || userDoc.name`, `isDentist` = `data.isDentist ===
  true`, `commissionPct` = `Number(data.commissionPercentage) || 0`) or `null`. A failed clinic or staff
  read counts as "not a member" for that clinic (never a crash). `access` stays `null` until every
  clinic has answered once. `session = sessionFor(...)`. `chooseClinic` stores `setLastClinic`;
  entering through `gate.kind === "enter"` stores it too. `signOut` clears `chosenClinicId`, removes
  every AsyncStorage key starting with `day:` and calls `auth.signOut()`. `lang =
  langFor(userDoc?.language, deviceLocale)`; on native call `I18nManager.allowRTL(true)`; apply
  `direction` through `Screen` rather than forcing a reload.

- [ ] **Step 3: Routing in `_layout.tsx`.** `loading` → splash; `signedOut` → `/sign-in`; `gate` →
  `/pick-clinic` for `pick`, else `/gate`; `in` → `/(tabs)`. Use `<Redirect>`; a phase change while a
  screen is open redirects at once.

- [ ] **Step 4: `sign-in.tsx`.** Email + password fields, main button `signIn.go`, link `signIn.forgot`.
  `signInWithEmailAndPassword`; map `auth/invalid-credential`, `auth/wrong-password`,
  `auth/user-not-found`, `auth/invalid-email` → `signIn.wrong`; `auth/network-request-failed` →
  `signIn.noNet`; anything else → `signIn.wrong`. The typed email stays after an error. Forgot: empty
  email → `signIn.resetNeedEmail`; else `sendPasswordResetEmail` and show `signIn.resetSent` whether or
  not the address exists. While the sign-in is in flight show the prototype's "Checking your account…"
  state.

- [ ] **Step 4b: "Continue with Google"** (first button, as in the prototype). Native Android:
  `@react-native-google-signin/google-signin` (config plugin in `app.config.ts`),
  `GoogleSignin.configure({ webClientId: EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID })` → `signIn()` → `idToken` →
  `signInWithCredential(auth, GoogleAuthProvider.credential(idToken))`. Web (the emulator checks):
  `signInWithPopup`. Put the native call in `src/data/googleSignIn.native.ts` and the web one in
  `googleSignIn.web.ts`, both exporting `signInWithGoogle(): Promise<void>`. A cancelled sheet shows
  nothing; any other failure shows `signIn.googleFailed` ("Google sign-in didn't work. Try again, or
  use your email." / "الدخول بجوجل ما اشتغلش. جرّب تاني أو ادخل بالإيميل."). **Needs, with the owner's
  yes:** the Android app `com.alphadental.dentist` added to the Firebase project and the release
  keystore's SHA-1 and SHA-256 registered on it; then `google-services.json` saved as
  `apps/staff/google-services.json` (git-ignored: the repo is public) and the project's existing web
  OAuth client id put in `apps/staff/.env`. Until the yes arrives the button is built and shown, and
  the APK is not handed over.

- [ ] **Step 5: `gate.tsx`** (`none`: title, `gate.none.open` opens `https://alphadental.app` with
  `Linking`, `gate.other` signs out; `unlinked`: title, body with the clinic name, `gate.other`) and
  **`pick-clinic.tsx`** (`pick.title`, one card per clinic, the `pick.last` tag on the last one, tap →
  `chooseClinic`).

- [ ] **Step 6: Verify** (`apps/staff`): `npx tsc --noEmit` → 0 errors; (root) `npm run
  test:staff-shared` → PASS (no stray `@/` import); `npx expo export --platform web --output-dir dist`
  → exits 0. Screens are looked at in Task 6, with data.

- [ ] **Step 7: Commit** — `Dentist app: sign-in, the dentists-only gate and the clinic choice`.

---

### Task 5: Today, Me, and the saved list

**Files:**
- Create: `apps/staff/src/data/useDay.ts`, `apps/staff/src/data/dayCache.ts`,
  `apps/staff/src/data/useClock.ts`, `apps/staff/src/ui/OfflineBar.tsx`, `NextCard.tsx`, `DayRow.tsx`,
  `NoteLines.tsx`, `StatusScene.tsx`, `apps/staff/app/(tabs)/_layout.tsx`, `(tabs)/index.tsx`,
  `(tabs)/patients.tsx`, `(tabs)/me.tsx`.
- Delete: `apps/staff/app/index.tsx` (the Hello screen).

**Interfaces:**
- Consumes: `useSession`, `dayView`, `sceneOf`, `movedFrom`, `dayKeys`, `dayCacheKey`, `toPlain`,
  `time12`, `dayHeader`, `progressLine`, `t`; `linesOf` and `NoteLine` from `@/lib/noteLines`.
- Produces: `useDay(ymd): { rows: Row[]; from: "live" | "saved" | "none"; loading: boolean }`;
  `useClock(): { now: number; today: string; tomorrow: string }`;
  `saveDay(key: string, rows: Row[]): Promise<void>`, `loadDay(key: string): Promise<Row[] | null>`.

- [ ] **Step 1: `useClock`.** `now` ticks every 30 s; `dayKeys(new Date())` recomputed on each tick and
  on `AppState` → `active`, so the keys change at midnight and after a night in the background.

- [ ] **Step 2: `dayCache` + `useDay`.** `useDay(ymd)` subscribes to
  `query(collection(db, "clinics", clinicId, "appointments"), where("date", "==", ymd))` with
  `{ includeMetadataChanges: true }`. A snapshot from the server → `rows` (`{ id, ...data }`), `from:
  "live"`, and `saveDay(dayCacheKey(uid, clinicId, ymd), toPlain(rows))`. Before the first server
  snapshot, or on a listener error, or while `useNetInfo().isConnected === false`: `loadDay` → `from:
  "saved"` when it returns rows, `"none"` when it returns null. Re-subscribe when `ymd`, `clinicId` or
  `uid` changes; unsubscribe on unmount. The listener is the whole day for the clinic (the same query
  the website's dentist home runs); filtering to the dentist happens in `dayView`.

- [ ] **Step 3: Tabs.** `(tabs)/_layout.tsx`: three tabs `tab.today`, `tab.patients`, `tab.me`, white
  bar, ink icons, the active tab in `colors.ink` with a small `accent` dot under it (never yellow text).

- [ ] **Step 4: Today screen** (translate `design/prototype/Main.dc.html` lines 45–~200 and `TodayAR.dc.html`; the list below is the content, the prototype is the layout). Top to
  bottom: light sticky header with `dayHeader` and the clinic name; a two-segment switch
  `today.today` / `today.tomorrow`; `progressLine(done, total)` with a thin progress line;
  `OfflineBar` (`offline.bar`, `dangerTint` background, `danger` text) when `from === "saved"`, or the
  `offline.nothing` message alone when `from === "none"` and there is no signal; `NextCard` for
  `view.card`: patient name (`patientName`), `time12`, `treatment`, `StatusScene` (`today.inChair` /
  `today.waiting` with minutes, or `today.arrived` when minutes is null / `today.notHere`), the
  `movedFrom` line when not null, then `NoteLines`: `linesOf(row)` each as text + "name · role ·
  time", or `today.noNote`; no Start / Done buttons in this part. Then `today.later` with one `DayRow`
  per `view.later` (time · name · treatment · a small status dot), then `today.finished` folded to a
  count that opens on tap. Empty day → `today.empty` / `today.emptyTomorrow`. Tomorrow shows no "in
  chair / waiting" scenes (every row is `booked`). Layout mirrors in Arabic.

- [ ] **Step 5: Patients and Me.** `patients.tsx`: `patients.soon` centred. `me.tsx`: the dentist's
  name, `me.clinic` with the clinic name, `me.switch` (shown only when the gate would be `pick`; calls
  `leaveClinic`), `me.signOut` (plain button, confirms with the same words).

- [ ] **Step 6: Verify** (`apps/staff`): `npx tsc --noEmit` → 0; `npx expo export --platform web` →
  exits 0; `npx expo export --platform android --output-dir dist-android` and `--platform ios
  --output-dir dist-ios` → both exit 0 (the native bundles compile; no emulator). Root:
  `npm run test:staff-app && npm run test:staff-shared` → PASS.

- [ ] **Step 7: Commit** — `Dentist app: Today and Tomorrow, live, with the last saved list offline`.

---

### Task 6: Look at it with made-up data, wire CI, hand it to the owner

**Files:**
- Create: `apps/staff/emulator/firebase.json` (auth 9096, firestore 8096 with database `"default"` and
  rules `../../../firestore.rules`, hub 4496, logging 4596, UI off),
  `scripts/staff-app-seed-emulator.mts`, `tests/staffApp/seedShape.test.mts`.
- Modify: `.github/workflows/ci.yml` — new job `staff-app` ("Phone app: typecheck and bundle"):
  checkout, Node as the `tests` job, `npm ci` in `apps/staff`, `npx tsc --noEmit`, `npx expo export
  --platform android --output-dir dist-android`. `package.json`: add `seedShape` to `test:staff-app`.

**Interfaces:**
- Produces: `seedData(today: string, tomorrow: string): { users, clinics, staff, appointments }` exported
  from the seed script (pure), and a `main()` that writes it only when run directly.

- [ ] **Step 1: The seed.** `seedData` returns invented data: clinic `c-one` "Test Clinic One" and
  `c-two` "Test Clinic Two"; logins `mona@test.example` (Dentist at both, linked staff rows),
  `karim@test.example` (Owner at `c-one`, staff row `isDentist: true`), `sara@test.example`
  (Receptionist), `omar@test.example` (Dentist at `c-one`, NO staff row); for Dr Mona at `c-one`
  today: one `In Chair`, one `Checked In` (stamp 12 minutes ago), three `Scheduled` (one with
  `previousTime`, one with time `"13:30"`, one with time `""`), one `Completed`, one `Checking Out`,
  one `No Show`, one `Cancelled` (nine in all); the `In Chair` one carries two person `noteLines` and
  one `kind: "system"` line; the `Checked In` one carries only old `notes` text; plus two bookings for
  another dentist today and three for Dr Mona tomorrow.
  `main()` refuses to run unless both `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` are
  set and `GCLOUD_PROJECT === "demo-alpha"`; it creates the Auth users with one random password
  written to the path in `STAFF_APP_CREDS_FILE` (never logged).

- [ ] **Step 2: `seedShape.test.mts`** — runs `seedData("2026-12-16","2026-12-17")` through the real
  logic: `dayView` for Dr Mona at `c-one` gives `total 7`, `done 2`, `card` = the `In Chair` one;
  `gateFor` for Mona = `pick` (2 clinics), Karim = `enter c-one`, Sara = `none`, Omar = `unlinked`;
  every appointment `date` matches `/^\d{4}-\d{2}-\d{2}$/`; no seed string contains a real clinic id
  (`SmtW6r6jKaFhfRWYcxsG`) . Run → PASS.

- [ ] **Step 3: Run it.** Start the emulators in the background with
  `npx firebase-tools@13 emulators:start --only auth,firestore --project demo-alpha --config apps/staff/emulator/firebase.json`
  (`JAVA_HOME` = the JDK 21 in `~/.jdks`). Seed. Start `npx expo start --web --port 8097` with
  `EXPO_PUBLIC_EMULATORS=1`, `EXPO_PUBLIC_FIREBASE_PROJECT_ID=demo-alpha`,
  `EXPO_PUBLIC_FIREBASE_API_KEY=demo`. Stop only these two processes when done.

- [ ] **Step 3b: The prototype beside the app.** Serve `apps/staff/design/prototype/` statically (the
  boards need the canvas runtime: open the artifact https://claude.ai/artifact/7MLVhfaZ2ZUNZwmG13P4Wh in
  the Browser pane and screenshot the boards "Sign in", "Today — dentist home" and "Today in Arabic"
  at 390×844). For each matching app state make one image with the prototype on the left and the app
  on the right. Go through header, switch, progress, card, scene, rows, bottom bar: every difference
  in size, gap, colour, radius, shadow, font or wording is fixed, or written in
  `apps/staff/design/differences.md` with its reason. Send the pairs to the owner.

- [ ] **Step 4: Screenshots (Playwright, 390×844, deviceScaleFactor 2)** — one per state, saved under
  the session scratchpad and sent to the owner: sign-in; wrong password; Sara → "This app is for
  dentists"; Omar → "not linked"; Mona → clinic choice with "Last time"; Today (in chair card, note
  lines, "Moved from", later rows, finished count); Tomorrow; Today in Arabic (set `language: "ar"` on
  Mona's user document in the emulator) — check mirroring, Western digits, no clipped text; offline
  (Playwright `context.setOffline(true)` after the list loaded, reload) → red bar + the saved list;
  remove Mona's `c-one` role in the emulator while Today is open → the app leaves Today by itself.
  Read the browser console: no errors, no Firestore permission error for these four logins.

- [ ] **Step 5: Full checks before the push.** Root: `npx tsc --noEmit -p tsconfig.json`, `npm run
  lint` (same counts as Task 1 Step 8), `npm run test:staff-app`, `npm run test:staff-shared`, and the
  repo's pre-push suite (`scripts/prepush.sh`, which reads every unit step from `ci.yml`).
  `git diff --stat origin/main -- src functions firestore.rules android ios` → empty.

- [ ] **Step 6: Commit, push the branch, GitHub green, merge to main.** This part changes no website
  behaviour, no rules, no functions and no data: it goes live without asking (owner rule 2026-12-13).
  Confirm the Vercel deployment of `main` is green and the website opens.

- [ ] **Step 7: The APK.** Keystore: `keytool -genkeypair` into
  `C:\Users\PC\alpha-keys\dentist-release.jks` (outside the repo; its password in
  `C:\Users\PC\alpha-keys\dentist-release.txt`, never printed, never committed); print only its SHA-1
  and SHA-256 for Step 4b's registration. `npx expo prebuild --platform android --clean` (output is
  git-ignored), signing config read from `~/.gradle/gradle.properties` variables, `gradlew
  assembleRelease` with `JAVA_HOME` = the JDK 17 at `C:\src\jdk-17.0.20.1+1`. Check free disk space
  first (15 GB on 2026-12-16); stop and tell the owner if under 6 GB. Send the APK with a three-line
  "how to install" note. It points at the live clinic and only reads. Tell the owner to copy the
  `alpha-keys` folder to his backup USB: without that key a later update cannot replace this app. Show him the Updates entry text for this part; post only on his yes.

---

## Self-review notes

- Spec §3 (who can sign in, wrong password, forgot password, two clinics + "Last time"): Tasks 3–4.
  Google sign-in: roadmap part 8, said to the owner in Task 6.
- Spec §4 Today: date, switch, progress, next card, scene, signed note, later bookings folded: Task 5.
  "My notes" line, clock-in bar, Start / Done, alert banners, tags, "Up next" and treatment history:
  parts 2, 3 and 8 (they need writes, the patient file, or push).
- Spec §8: saved day list + red bar here; saved patient files in part 3; failed-save wording in part 2
  (this part saves nothing).
- Spec §9: tokens, fonts, 12-hour clock, Western digits here; animations in part 9.
