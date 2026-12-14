# Desk app — website parts: roadmap + Part 1 "Close the day" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the website the server pieces the Desk app needs, one part at a time; Part 1 adds "Close the day" (drawer count, difference + reason, lock the day per branch, owner summary, owner-only reopen).

**Architecture:** Every Desk write goes through a website API route (`requireStaffPermission` / `requireStaffUser`), pure decisions in `src/lib/*.ts` with `npx tsx` unit tests, routes tested on the Firestore emulator like `tests/branchMoneyRoutes.test.mts`. The Desk app (later) and the website Finance page both call the same route.

**Tech Stack:** Next.js route handlers, firebase-admin, Firestore (named DB "default"), `node:assert` tests via `npx tsx`, Firestore emulator (`npx firebase-tools@13 emulators:exec --only firestore`).

**Spec:** `docs/superpowers/specs/2026-12-09-desk-app-design.md` (§5.5 Money, §9 Website changes).

## Global Constraints

- Build in a NEW worktree from the latest `origin/main` (never the Downloads checkout, never this docs worktree).
- Never push without the owner's yes; before any push prove no effect on live clinics (read-only checks), run ALL CI suites (`.github/workflows/ci.yml`: unit + rules/emulator + `npm run build`).
- Firestore rejects `undefined` field values — omit optional fields instead.
- Money = the branch on screen (`assertBranchAllowed`); every closure is per clinic **and** branch.
- "The drawer starts every day empty": should-be = cash patient payments − cash expenses, that day, that branch.
- "Only the owner can reopen a day" — role check `isOwnerRole` (`src/lib/permissions.ts:70`), not `isFullAccessRole`.
- Owner-facing text is bilingual English / Egyptian Arabic, like `PAST_DAY_LOCKED_MESSAGE`.
- Clinics see cash movements only — never platform margins.
- **Close the day is a per-clinic switch, OFF by default** (owner ruling 2026-12-09: "old clinics work as they are used to"). Off = no button, no lock, no moved rows, no alert — the ledger behaves exactly as today, even if old closures exist. Only the Owner turns it on or off.
- **Each clinic picks its closing time** (owner ruling 2026-12-09). The money day ends at that time: a closing time after midnight (e.g. 02:00) puts a 01:00 payment on yesterday; a closing time in the evening (e.g. 23:00) puts a 23:30 payment on tomorrow. Default `00:00` = plain calendar day, exactly as today. Only used while the switch is on. Closing time does NOT close the day by itself — the cash must still be counted.
- Day keys are `yyyy-mm-dd` in the clinic's own zone (`ymdInTimeZone(clinicTimeZone())`, as the ledger route's `clinicToday`).

## Review Focus

1. A payment taken at 10 pm after the day was closed → it must land on tomorrow's date (and tomorrow's sheet), never silently on the closed day.
2. Editing, moving or deleting a ledger row that sits on a closed day (any role but Owner) → refused with a clear bilingual message; Owner may, and the closure's numbers are not rewritten.
3. Two people press Close at the same time → exactly one closure document; the second gets "already closed" (transaction, not read-then-write).
4. Card / InstaPay / Insurance payments and card-paid expenses → never counted in the drawer's should-be.
5. A clinic that never turns the switch on (every live clinic today) → every ledger action behaves byte-for-byte as before; turning it off after closures exist lifts all locks.
6. A late-night clinic (closing 02:00) takes a payment at 01:10 → it lands on yesterday's sheet; if yesterday is already closed it moves to today. The Daily sheet and the Close button open on the money day, not the calendar day.
7. A clinic with several branches → closing branch A leaves branch B open; the owner summary names the branch.

---

## Roadmap (each part = its own plan, worktree and owner yes before push)

| Part | What | Exists today (origin/main 6f989dd2) | To build |
|---|---|---|---|
| **1. Close the day** | §5.5 | nightly report + `pastDayLock` only | everything below |
| 2. Bot switch per chat | §5.6 | `botPaused` flag, browser `updateDoc` in `ChatsPanel.toggleBot`, pause lapses after 12 h | server route; a manual off that does not lapse; desk typing pauses until switched back on |
| 3. Recalls work-list | §5.9 | `scanRecallDue`, no-show cron, `paymentRecovery`, `call_reminders` | one list of the 4 groups, "missed/cancelled not rebooked in 7 days", outcomes Not interested (hide 3 months) / No answer (tries) |
| 4. Lab steps on the server | §5.10 | `lab_cases` statuses + browser writes (`labCaseWrite.ts`) | route for step moves, slip photo, change requests |
| 5. Dentist calls the desk | §6.5 | `staff_summons` + `/api/push/summon` (not in the catalogue) | catalogue event, bell row, Dentist "Call the desk" button |
| 6. Desk writes behind routes | §2 | bookings, check-in, patients written from the browser | routes for booking create/move/status (Arrived), patient create/edit |
| 7. Treatment plans v2 + desk Plan actions | §5.3 | old `treatment_plans` | separate plan (plan-builder-v2), after the owner's go |

---

## Part 1 — Close the day

### File map

- Create `src/lib/dayClose.ts` — pure: closure id, should-be cash, difference, decisions (may close / may reopen / where a new row's date goes / may edit a row).
- Create `tests/dayClose.test.mts` — unit tests for the above.
- Create `src/lib/dayCloseServer.ts` — Firestore: read the day's ledger rows for a branch, close in a transaction, reopen, read status.
- Create `src/app/api/finance/day-close/route.ts` — `POST` actions `status`, `close`, `reopen`.
- Modify `src/app/api/finance/ledger/route.ts` — new rows dated on a closed day move to the next day; edits/deletes on a closed day refused unless Owner.
- Modify `src/lib/notificationCatalog.ts` (+ `npm run gen:notify-catalog`) — event `dayClosed`.
- Create `tests/dayCloseRoute.test.mts` — emulator route test (pattern of `tests/branchMoneyRoutes.test.mts`).
- Create `src/components/finance/CloseDayDialog.tsx`; modify `src/components/finance/DailySheetTab.tsx` — website button + 3-step dialog.
- Modify `package.json` scripts + `.github/workflows/ci.yml` — `test:day-close` (unit job), `test:day-close-route` (emulator job).

### Data

`clinics/{clinicId}/day_closures/{closureId}` where `closureId = "<yyyy-mm-dd>_<branchId or 'main'>"`:

```ts
type DayClosure = {
  date: string; branchId: string | null;
  status: "closed" | "reopened";
  expectedCash: number; countedCash: number; difference: number; // counted − expected, 2 decimals
  reason?: string;                       // required when difference ≠ 0
  notes?: Record<"200"|"100"|"50"|"20"|"10"|"5", number>; // optional note counts from the counter screen
  cashIn: number; cashOut: number; cardIn: number; instapayIn: number; // for the summary
  closedByUid: string; closedByName: string; closedAtMs: number;
  reopenedByUid?: string; reopenedByName?: string; reopenedAtMs?: number;
};
```

Switch: `clinics/{clinicId}/settings/dayClose` = `{ enabled: boolean, closingTime: "HH:MM", changedByUid, changedByName, changedAtMs }`; missing doc = off, missing `closingTime` = `"00:00"`.

Firestore rules: no client read or write of `day_closures` or `settings/dayClose` (server only; the website screen reads status through the route). Add the deny block next to `ledger`'s and a rules test line in the existing `test:rules` suite.

### Task 1: Pure close-the-day decisions

**Files:**
- Create: `src/lib/dayClose.ts`
- Test: `tests/dayClose.test.mts`

**Interfaces:**
- Produces:
  - `closureId(date: string, branchId: string | null): string`
  - `cashSummary(rows: LedgerRowLite[]): { cashIn: number; cashOut: number; cardIn: number; instapayIn: number; expectedCash: number }` where `LedgerRowLite = { type: string; amount?: number; paid?: number; cost?: number; method?: unknown; deleted?: boolean }` — use `normalizeMethod` from `src/lib/reports/ledgerStats.ts`; payments count `paid ?? amount` (check which field `dailySheet()` sums for payments and use the same); `Insurance` method never counts; expenses count `cost`.
  - `checkClose(input: { expectedCash: number; countedCash: unknown; reason: unknown; already: DayClosure | null }): { ok: true; countedCash: number; difference: number; reason?: string } | { ok: false; error: "already-closed" | "bad-count" | "reason-needed" }`
  - `dateForNewRow(date: string, closed: boolean): { date: string; movedFrom?: string }` — closed → next calendar day.
  - `refusesClosedDayEdit(args: { closed: boolean; role: string }): boolean` — true unless Owner.
  - `validClosingTime(v: unknown): string | null` — `"HH:MM"` 24-hour, minutes 00/15/30/45 only, any quarter hour of the day 00:00–23:45 (owner ruling 2026-12-10); else null.
  - `moneyDay(now: Date, timeZone: string, closingTime: string): string` — local date `d`, local time `t`: closing `"00:00"` → `d`; closing before 12:00 and `t` < closing → day before `d`; closing at/after 12:00 and `t` ≥ closing → day after `d`; otherwise `d`.
  - `DAY_CLOSED_MESSAGE` (bilingual, like `PAST_DAY_LOCKED_MESSAGE`).

- [ ] **Step 1: Write the failing tests** in `tests/dayClose.test.mts`:
  - `closureId("2026-12-09", null) === "2026-12-09_main"`, `closureId("2026-12-09", "b2") === "2026-12-09_b2"`.
  - `cashSummary` with rows: cash payment 500, card payment 1,600, InstaPay 1,000, Insurance 900, cash expense 350, card expense 1,440, a deleted cash payment 200 → `{ cashIn: 500, cashOut: 350, cardIn: 1600, instapayIn: 1000, expectedCash: 150 }`.
  - `"Visa"` counts as card, `"Instapay"` as InstaPay (via `normalizeMethod`).
  - `checkClose({ expectedCash: 1620, countedCash: 1620, reason: "", already: null })` → ok, difference 0, no reason.
  - counted 1470 → `reason-needed`; with reason "Gave change to a patient" → ok, difference −150.
  - counted "abc" or −5 → `bad-count`; `already` with status "closed" → `already-closed`; `already` with status "reopened" → may close again.
  - `dateForNewRow("2026-12-31", true)` → `{ date: "2027-01-01", movedFrom: "2026-12-31" }`; not closed → same date, no `movedFrom`.
  - `moneyDay` in `Africa/Cairo`: closing `"02:00"`, 2026-12-10 01:10 local → `"2026-12-09"`; 02:00 → `"2026-12-10"`. Closing `"23:00"`, 2026-12-09 23:30 → `"2026-12-10"`; 22:59 → `"2026-12-09"`. Closing `"00:00"` → calendar date always. Closing `"02:00"` at 2027-01-01 00:30 → `"2026-12-31"`.
  - `validClosingTime("02:00")` → `"02:00"`; `"2:00"`, `"24:00"`, `"02:10"`, `5` → null.
  - `refusesClosedDayEdit({ closed: true, role: "Receptionist" })` true; `role: "Admin"` true; `role: "Owner"` false; `closed: false` false.
- [ ] **Step 2: Run** `npx tsx tests/dayClose.test.mts` → FAIL (module missing).
- [ ] **Step 3: Implement** `src/lib/dayClose.ts` with the signatures above; money rounded to 2 decimals as `money()` in the ledger route.
- [ ] **Step 4: Run** `npx tsx tests/dayClose.test.mts` → all PASS. Add `"test:day-close": "npx tsx tests/dayClose.test.mts"` to `package.json`.
- [ ] **Step 5: Commit** `git commit -m "Close the day: pure decisions + tests"`.

### Task 2: Server + route (status / close / reopen) + owner alert

**Files:**
- Create: `src/lib/dayCloseServer.ts`, `src/app/api/finance/day-close/route.ts`
- Modify: `src/lib/notificationCatalog.ts`, `functions/notificationCatalog.js` (generated), `firestore.rules`, the rules test file used by `test:rules`
- Test: `tests/dayCloseRoute.test.mts`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces: `POST /api/finance/day-close` with JSON `{ clinicId, branchId?, date?, action }`:
  - `status` → `{ ok: true, enabled: boolean, date, branchId, closure: DayClosure | null, summary: cashSummary }` (permission `finance.view` — use the id the Finance page uses for viewing; check `PERMISSION_BY_ACTION` neighbours).
  - `close` with `{ countedCash, reason?, notes? }` → `{ ok: true, closure }` (permission `finance.add`); errors 409 `already-closed`, 400 `bad-count` / `reason-needed`.
  - `save-settings` with `{ enabled: boolean, closingTime?: string }` → `{ ok: true, enabled, closingTime }`, Owner only (403 otherwise); a bad `closingTime` → 400.
  - `status` without a `date` uses `moneyDay(now, clinicTimeZone(), closingTime)`; the reply adds `closingTime`.
  - `close` when the switch is off → 409 `not-enabled`.
  - `reopen` → `{ ok: true }`, Owner only (403 otherwise); sets `status: "reopened"` + who/when, keeps the numbers.
  - `date` defaults to clinic today; closing a future date → 400.
  - `src/lib/dayCloseServer.ts`: `readDayRows(clinicId, date, branchId)`, `closeDay(...)` (runTransaction: read closure doc → `checkClose` → set), `reopenDay(...)`, `readCloseDaySettings(clinicId): Promise<{ enabled: boolean; closingTime: string }>`, `saveCloseDaySettings(...)`, `isDayClosed(clinicId, date, branchId): Promise<boolean>` (returns false whenever the switch is off).
- Catalogue: `{ id: "dayClosed", group: money group, roles: ["Owner"], bell: true, push: true, whatsapp: true, waReady: true }`; raised with `deliverClinicNotification(clinicId, { title, body }, { event: "dayClosed" })` after a successful close. Body: branch name, counted, should-be, difference + reason, Card and InstaPay totals, who closed and when.

- [ ] **Step 1: Write the failing emulator test** `tests/dayCloseRoute.test.mts` (copy the auth stub + seeding from `tests/branchMoneyRoutes.test.mts`):
  - switch off (no doc): `status` → `enabled: false`; `close` → 409 `not-enabled`; `save-settings` as Admin → 403; as Owner → 200, `status` → `enabled: true`.
  - seed branch b1: cash payment 500, card 1,600, cash expense 350 on 2026-12-09; branch b2: cash 300.
  - `status` b1 → `summary.expectedCash === 150`, `closure === null`.
  - `close` b1 counted 150 → 200, closure difference 0; second `close` b1 → 409 `already-closed`.
  - `close` b2 counted 250 no reason → 400 `reason-needed`; with reason → 200, difference −50.
  - two parallel `close` calls on a fresh day → exactly one 200 and one 409.
  - `reopen` as Receptionist → 403; as Admin → 403; as Owner → 200 and `status` shows `"reopened"`; `close` again → 200.
  - a user without `finance.add` → `close` 403.
- [ ] **Step 2: Run** `npx firebase-tools@13 emulators:exec --only firestore "npx tsx tests/dayCloseRoute.test.mts"` → FAIL (route missing).
- [ ] **Step 3: Implement** server file + route (pattern: `src/app/api/call-reminders/route.ts` switch + `requireStaffPermission` like the ledger route, `assertBranchAllowed` for the branch).
- [ ] **Step 4: Add** the `dayClosed` catalogue entry, run `npm run gen:notify-catalog`, run `npm run test:notify`; add the `day_closures` deny rule + rules test; run `npm run test:rules` in the emulator.
- [ ] **Step 5: Run** the route test → PASS. Add `"test:day-close-route"` script.
- [ ] **Step 6: Commit** `git commit -m "Close the day: route, owner alert, rules"`.

### Task 3: The ledger respects a closed day

**Files:**
- Modify: `src/app/api/finance/ledger/route.ts` (`createPayment` ~l.163, `createEntry` ~l.586, `create-receipt-entries`, `update`, `delete`)
- Test: extend `tests/dayCloseRoute.test.mts`

**Interfaces:**
- Consumes: `isDayClosed`, `dateForNewRow`, `refusesClosedDayEdit`, `DAY_CLOSED_MESSAGE`.
- Produces: new ledger rows may carry `movedFromClosedDay: "<yyyy-mm-dd>"`.

- [ ] **Step 1: Failing tests** (extend the route test): after closing b1 on 2026-12-09:
  - `create-payment` cash 200 dated 2026-12-09 for a b1 patient → 200; row `date === "2026-12-10"`, `movedFromClosedDay === "2026-12-09"`.
  - same for a b2 patient (b2 open) → stays 2026-12-09.
  - `create-entry` expense on b1 2026-12-09 → moved to 2026-12-10.
  - `update` amount of a b1 2026-12-09 row as Receptionist → 403 with `DAY_CLOSED_MESSAGE`; as Owner → 200; closure doc unchanged.
  - `update` that moves a row ONTO 2026-12-09 b1 as Admin → 403.
  - `delete` a b1 2026-12-09 row as Admin → 403.
  - after `reopen` → the same Receptionist update → 200.
  - Owner `save-settings` `{ enabled: true, closingTime: "02:00" }`, fake clock 2026-12-10 01:10 Cairo → a new cash payment sent with today's calendar date `2026-12-10` (or no date) is stored on `2026-12-09`; a payment sent with an explicit older date `2026-12-05` keeps that date (closing time only moves "today").
  - close b1 again, then Owner `save-settings` false → a new cash payment dated 2026-12-09 stays on 2026-12-09 and a Receptionist update → 200 (switch off = no lock).
  - with the switch never turned on, the existing `test:branch-money-routes` suite passes unchanged.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**: read the clinic's close-day settings once per request (switch off → skip everything below, exactly today's path); a new row whose date is missing or equals the calendar today → `moneyDay(...)`; then look up the closure for (row date, row branch); new rows → `dateForNewRow`; update/delete/date-move → `refusesClosedDayEdit` (both the old and the new date). Keep `pastDayLock` behaviour unchanged.
- [ ] **Step 4: Run** route test + `npm run test:ledger`, `test:ledgercash`, `test:past-day-lock`, `test:branch-money-routes` (emulator) → all PASS.
- [ ] **Step 5: Commit** `git commit -m "Ledger: rows on a closed day move to tomorrow; edits need the owner"`.

### Task 4: Website button + 3-step dialog

**Files:**
- Create: `src/components/finance/CloseDayDialog.tsx`
- Modify: `src/components/finance/DailySheetTab.tsx`

**Interfaces:**
- Consumes: `POST /api/finance/day-close` (send `clinicId` of the clinic on screen and the branch on screen — memory rule "reply route needs clinicId").
- Produces: UI only.

- [ ] **Step 0:** Owner only: a switch at the top of the Daily sheet tab, "Close the day at the end of each day — Off / On", with one grey line "Off: the money pages work exactly as before." Calls `save-settings`. Under it, when on: "Closing time" — a time list in 15-minute steps, default 12:00 midnight, with one grey line "Payments after this time count for the next day. Late-night clinic? Pick 2:00 AM." Everyone else sees nothing about it when off.
- [ ] **Step 1:** When on, in `DailySheetTab`, call `status` for the sheet's day + branch; show **Close the day** (yellow fill, dark ink) when open and today, a green "Day closed at {time} by {name}" line when closed, and **Reopen** for Owner only.
- [ ] **Step 2:** `CloseDayDialog` — step 1 count (one amount box + note counters 200/100/50/20/10/5 with + / −, adding up live), step 2 Should be vs Counted with badge Matches / Short X / Over X and a required reason when different (chips: "Gave change", "Paid a small expense", "Counting mistake" + text), step 3 summary → Close. Errors from the route shown in plain words.
- [ ] **Step 3:** Verify in the Browser pane on the emulator login (memory: local login via emulators): close a day, take a payment after → it shows on tomorrow's sheet; Owner reopen works; Receptionist sees no Reopen. Screenshot for the owner.
- [ ] **Step 4:** `npx tsc --noEmit`, `node scripts/check-lint-baseline.mjs`, `npm run build` → clean.
- [ ] **Step 5: Commit** `git commit -m "Finance: Close the day button and dialog"`.

### Task 5: CI + release notes

- [ ] Add `test:day-close` to the unit job and `test:day-close-route` to the emulator job in `.github/workflows/ci.yml`.
- [ ] Draft the Updates entry (EN + AR) for the owner — post only on his yes.
- [ ] Read-only check on live clinics: no `settings/dayClose` and no `day_closures` exist (every clinic starts with the switch off), no ledger row has `movedFromClosedDay` (proves nothing changes until someone presses Close).
- [ ] Commit; ask the owner before any push.

---

## Part 2 — Bot switch per chat

**Goal:** a server route switches the WhatsApp bot on/off for one chat; a hand-switched Off stays off until someone switches it back on; the chat list shows which chats have the bot off. Used by the website now and by the Desk app later.

**Owner rulings 2026-12-10:**
- Staff typing does NOT change: the clinic's existing "stay quiet N minutes after a staff reply" setting (`botHumanClaimMinutes`) keeps doing that job. No new typing rule.
- A hand-switched Off **stays off until switched back on** (no 12-hour lapse). Old pauses already stored (no `botPausedManual` flag) keep today's 12-hour lapse, so nothing stored today changes meaning.

**Global constraints:** every clinic must see identical bot behaviour except for chats someone switches Off after this ships. Owner-facing text bilingual EN / Egyptian Arabic. Authed client calls send the clinicId of the clinic on screen. Firestore rejects `undefined`. Repo is CRLF.

**Review Focus:**
1. A pause stored before this ships (no flag) → still lapses after 12 h exactly as today.
2. Switch On after a manual Off → the bot answers the next message (all hold reasons cleared, as today's "Hand back").
3. A clinic-A user sending clinic B's conversation id → 403/404, nothing written.
4. Functions that skip paused chats (handoffSla, quietNudge) keep skipping a manual Off (they test `botPaused === true` only — confirm).
5. The chat list "Bot off" mark matches what the bot will actually do (manual off, or an old pause still inside 12 h).

### Task 1: Server — manual pause + route

**Files:** modify `src/lib/bot/conversation.ts` (pause check ~l.326); create `src/app/api/whatsapp/bot-switch/route.ts`; create `src/lib/bot/botSwitch.ts` (pure); tests `tests/botSwitch.test.mts` (unit) and `tests/botSwitchRoute.test.mts` (emulator, pattern of `tests/dayCloseRoute.test.mts`).

**Interfaces (produces):**
- `botPauseActive(d: { botPaused?: unknown; botPausedManual?: unknown; botPausedAtMs?: unknown; botPausedAt?: unknown }, now: number): boolean` in `botSwitch.ts` — `botPaused === true` and (`botPausedManual === true` → true; else today's rule: no time stamp or within `BOT_PAUSE_MAX_MS`). `conversation.ts` uses it instead of its inline check.
- `botSwitchWrite(on: boolean, uid: string, now: number): Record<string, unknown>` — Off: `{ botPaused: true, botPausedManual: true, botPausedBy: uid, botPausedAtMs: now }`; On: exactly today's hand-back fields `{ botPaused: false, botPausedManual: false, needsHuman: false, handledAtMs: now, handledBy: uid, humanActiveAtMs: 0 }`.
- `POST /api/whatsapp/bot-switch` `{ clinicId, conversationId, on: boolean }` → `{ ok: true, on }`; 400 bad body; 404 unknown conversation; permission = the one the WhatsApp reply route requires for staff (reuse its check); conversation path `clinics/{clinicId}/whatsapp_conversations/{conversationId}`; writes an activity log line like other WhatsApp staff actions if such a log exists.

**Tests:**
- unit: manual Off 30 days old → active; flagless pause 11 h old → active, 13 h old → not active; `botPaused: false` with manual flag → not active; `botSwitchWrite(true…)` equals the hand-back shape; Off shape has no undefined.
- route (emulator): Off as a staff user with the reply permission → doc has the Off fields; On → hand-back fields; user without permission → 403; other clinic's user → 403; unknown id → 404; bad `on` → 400.
- Existing bot suites that read conversation state still pass (grep package.json for bot / conversation / respond suites and run them).

**Commit:** `Bot switch: a hand-switched Off stays off; server route`

### Task 2: Website uses the route + "Bot off" mark

**Files:** modify `src/components/ai/ChatsPanel.tsx` (`toggleBot` ~l.1076: call the route instead of `updateDoc`; chat list rows show a small "Bot off" / "البوت مقفول" tag when `botPauseActive(chat, now)`; add `botPausedManual?: boolean` to the chat type). Keep the button wording and the "Hand back" behaviour as today.

**Tests:** `npx tsc --noEmit`, lint baseline, build (CI env), and a short headless check on the emulator login (memory recipe) that the switch flips the doc and the tag shows; screenshots.

**Commit:** `Chats: bot switch through the server, Bot off tag in the list`

### Task 3: CI

Add `test:bot-switch` (unit job) and `test:bot-switch-route` (emulator job) to `.github/workflows/ci.yml` and package.json.

---

## Part 3 — Recalls work-list

**Goal:** one server list of the patients the desk should call back, in 4 groups, with call answers that hide a card for a while; shown on the website as a **Recalls tab on the Notes page** (owner ruling 2026-12-10) and used by the Desk app later.

**Owner rulings 2026-12-10:** the list lives in a "Recalls" tab next to the Notes tabs, no new menu item.

**Rulings (Fable, 2026-12-10)** — record any change in the ledger:
- **Check-up due:** last *attended* visit (appointment status Checked In / In Chair / Checking Out / Completed after `normalizeAppointmentStatus`, or a `clinical_notes` date) older than the clinic's months; never-visited patients are skipped. Months = `settings/recall.intervalMonths`, else `settings/whatsapp.recallAfterMonths`, else **6**.
- **Unfinished plan:** a treatment plan the patient **agreed** to (legacy `status === "accepted"`, or v2 `planStatus === "active"`), not finished (`isFinishedV2Plan`), not deleted.
- **Missed, not rebooked:** the patient's latest appointment with status `No Show` or `Cancelled` is dated in the last 90 days and at least 7 days ago, and no appointment dated after it has any other status except `Rescheduled` / `No Show` / `Cancelled`.
- Groups 1–3 skip a patient who has an upcoming appointment (date ≥ today in clinic zone, status not Cancelled / No Show / Rescheduled).
- **Owes money:** `buildRecoveryList` from `src/lib/paymentRecovery.ts` (same numbers as Recover Payments), with ledger rows limited to the branch on screen (`rowInScope`). Shown only to users who hold `access.finance` (or full-access roles); others never receive the group from the server.
- **Branch:** "" / all → every patient. A branch → a patient belongs to it when their most recent appointment's `branchId` is that branch, else their patient doc's `branchId`; money group filters ledger rows instead.
- A patient can sit in more than one group; each group has its own card and its own answer.
- **Answers** (one doc per patient + group, `clinics/{c}/recall_outcomes/{group}_{patientId}`):
  - `not_interested` → hidden 90 days; optional reason (≤ 200 chars); **Undo** deletes the doc.
  - `call_later` → hidden until the chosen time (1 hour / tomorrow 10:00 clinic time / a picked day).
  - `no_answer` → `tries + 1`, hidden 2 hours; the card shows "No answer ×N".
  - `booked` → stored for the record only; the booking itself removes the card from groups 1–3.
  - Every write also keeps `by {uid, name}`, `atMs`, `branchId|null`. Written only by the route (held out of the member write grant like `call_reminders`; members may read).
- **WhatsApp on the cards (ready message, bulk send) is NOT in Part 3** — it needs the paid-template path; it becomes its own part.
- No new switch: the tab is added for every clinic (additive, no existing behaviour changes); the server reads only when the tab is opened.

**Global constraints:** as Part 1–2 (new worktree from origin/main, no push without the owner's yes, all CI suites, no `undefined` in writes, bilingual EN / Egyptian Arabic, clinicId of the clinic on screen in every authed call, CRLF repo). Reads are capped like the existing scans (limit 4000 per collection, `truncated` flag shown as a small note).

**Review Focus:**
1. A Dentist / Receptionist without `access.finance` → the response has no Owes money group at all (not just hidden in the UI).
2. A patient who no-showed 3 days ago → not in Missed yet; 8 days ago with a new booking made after → not in Missed.
3. "Not interested" on Check-up due → hidden from that group only, back after 90 days; Undo brings it back at once.
4. Clinic with two branches → branch A view never shows branch B's patients or B's money.
5. A clinic user sending another clinic's patient id → 403/404, nothing written.

### Task 1: Pure list rules

**Files:** create `src/lib/recalls/recallList.ts`; test `tests/recallList.test.mts` (`npm run test:recall-list`).

**Interfaces (produces):**
- `type RecallGroup = "checkup" | "plan" | "missed" | "owes"`
- `type RecallOutcome = "booked" | "call_later" | "not_interested" | "no_answer"`
- `buildRecallList(input: { patients; appointments; notes; plans; ledger; outcomes; settings: { intervalMonths: number }; todayKey: string; nowMs: number; branchId: string; includeMoney: boolean }): { groups: Record<RecallGroup, RecallCard[]>; counts: Record<RecallGroup, number> }` — `owes` is `[]` and count 0 when `includeMoney` is false.
- `RecallCard = { patientId, name, phone, whatsappOptOut: boolean, group, detail: { lastVisitDate?, daysOverdue?, planId?, planTitle?, planTotal?, missedDate?, missedStatus?, balance? }, answer?: { outcome, tries, atMs, byName } }`, sorted most urgent first (checkup by days overdue, missed by date, owes by balance, plan by total).
- `outcomeWrite(prev: OutcomeDoc | null, outcome, opts: { nowMs, laterUntilMs?, reason?, by, branchId }): OutcomeDoc` and `isHidden(doc, nowMs): boolean`.
- `recallMonths(recallSettings, whatsappSettings): number` (the 6-month fallback chain).

**Tests (exact cases):** each Review Focus line 2–4 as data; check-up at 5.9 vs 6.1 months; plan accepted vs presented vs finished v2; upcoming Cancelled booking does not hide; `no_answer` twice → tries 2; `call_later` hidden until its time then back; owes excluded when `includeMoney` false; output contains no `undefined` values in `outcomeWrite`.

**Commit:** `Recalls: one list of four groups and the call answers (pure)`

### Task 2: Routes + rules

**Files:** create `src/app/api/recalls/route.ts` (GET list) and `src/app/api/recalls/outcome/route.ts` (POST); create `src/lib/recalls/recallList.server.ts` (reads, limit 4000 each, then `buildRecallList`); modify `firestore.rules` (hold `recall_outcomes` out of the member write grant next to `call_reminders`, add a read-only match block); tests `tests/recallsRoute.test.mts` (emulator, pattern of `tests/botSwitchRoute.test.mts`, `npm run test:recalls-route`) and add cases to `tests/firestore.rules.test.mjs`.

- GET `?clinicId&branchId` → `requireStaffPermission(…, "access.patients")`; `assertBranchAllowed`; money included only for full-access roles or `access.finance`. Returns `{ ok, groups, counts, months, truncated }`.
- POST `{ clinicId, patientId, group, outcome, laterUntilMs?, reason?, undo?: true }` → same permission (+ `access.finance` for group `owes`); 400 bad body; 404 unknown patient; `undo` deletes the doc; write in a transaction so `tries` never loses a count.

**Tests:** list shape per group; no `owes` key content for a receptionist without finance; outcome writes + undo; other clinic → 403; bad group/outcome → 400; rules: a member can read but not write `recall_outcomes`.

**Commit:** `Recalls: list and answer routes; answers are server-written`

### Task 3: Recalls tab on the Notes page

**Files:** modify `src/app/(dashboard)/notes/page.tsx` (5th tab "Recalls" / "المتابعات"); create `src/components/calls/RecallsTab.tsx`.

- Chips with counts per group: Check-up due «ميعاد كشف» · Unfinished plan «خطة مكملتش» · Missed, not rebooked «فوّت ومحجزش» · Owes money «عليه فلوس» (chip absent when the server sent no money group).
- Card: name, the group's one-line detail, **Call** (tel: link), and the answers Booked / Call later / Not interested / No answer; "No answer ×N" tag; Not interested shows an Undo toast.
- **Book now** opens the same booking pop-up the Notes page already uses for call reminders (`CallBookingHost`); a saved booking records `booked`.
- Reads only when the tab is opened; refreshes after each answer. Uses the branch on screen. Yellow is a fill only; follow the Notes page look.

**Tests:** `npx tsc --noEmit`, lint baseline, build (CI env), a headless check on the emulator login with seeded patients for each group (screenshots EN + AR, phone + desktop).

**Commit:** `Notes: Recalls tab`

### Task 4: CI

Add `test:recall-list` (unit job) and `test:recalls-route` (emulator job) to package.json and `.github/workflows/ci.yml`.

---

## Part 4 — Lab steps on the server

**Goal:** every lab-case write the Desk app (and later the Dentist app) needs goes through one website route, with the same rules the website's Lab screens follow today. The website keeps its own browser writes for now — **nothing changes for clinics**; the route has no website caller yet.

**Rulings (Fable, 2026-12-11; owner said "fewer questions, keep going" 2026-12-10):**
- One route `POST /api/lab/cases` `{ clinicId, action, … }`, actions:
  - `create` — Send a case (same fields and code minting as `createLabCase`, incl. W9 `requested` orders and remakes are separate).
  - `advance` — `{ caseId, next, note?, date? }`; refused unless `next` is in `nextStatuses(current.status, needsTryIn)`; stamps `sentAt` / `receivedAt` / `fittedAt` exactly as `advanceLabCase`; appends an event; in a transaction.
  - `update` — `{ caseId, patch, cleared? }` details edit (lab, price, due date, shade, notes…), same field handling as `updateLabCase`; status is never changed here.
  - `ask_change` / `decide_change` — same as `askLabChange` / `decideLabChange` (transactions, `NOT_AT_LAB` / `NOT_PENDING` → 409).
  - `photo` — `{ caseId, kind: "shade" | "slip", path, url }`: the app uploads to Storage first (clinic folder, existing storage rules — no storage rules change); the route checks `path` is this clinic's lab folder for this case (`labShadePhotoPath` / new `labSlipPhotoPath` prefix) and sets `shadePhoto` / new `slipPhoto` (`{path,url,at,byName}`).
  - `remake` — same as `createRemake` (new code `-R2`…, pointer back, original untouched).
- **Permission:** `access.lab` (same as the rules for `lab_cases` today), clinicId required, branch checked with `assertBranchAllowed` on create.
- **Dentists (role Dentist) — W9 split enforced on the server:** `create` only as `requested` with the clinical fields (lab / lab name / price / due date / sentVia dropped); `update` cannot touch `agreedPrice`, `labId`, `labName`, `dueDate`; while the case is at the lab they use `ask_change` instead of `update` (409 `AT_LAB_ASK_CHANGE`). `decide_change` is desk-only (not Dentist).
- `agreedPrice` (lab fee) is never returned to a Dentist by this route (responses carry ids/codes only).
- Shared logic: move the pure parts (payload building, event/date stamping, transition check, dentist field filter) into `src/lib/labCaseRules.ts` so the browser writer and the server writer use the same code; `labCaseWrite.ts` keeps its exported functions and behaviour byte-for-byte (its tests stay green).
- Alerts: the route raises nothing itself; the apps call `/api/notifications/raise` after a write exactly as the website does today.
- Delete and lab payments are NOT in Part 4 (desk app does not delete cases; payments are money writes for a later part).

**Global constraints:** as Parts 1–3 (new worktree from origin/main, all CI suites, no `undefined` in writes, `localYmd()` / clinic-zone days never `toISOString().slice(0,10)`, CRLF, bilingual error text keyed by `code`, made-up names in tests).

**Review Focus:**
1. A move the case can't make (e.g. `fitted` straight from `at_lab` when try-in is needed, or anything from `cancelled`) → 409, nothing written.
2. Two "Back at clinic" taps at once → one event each is fine, but `receivedAt` keeps the first day (transaction).
3. A Dentist account posting `agreedPrice` / `labId` on create or update → those fields are not written.
4. A `photo` path outside `clinics/{thisClinic}/…/{caseId}` → 400, nothing written.
5. The website Lab page behaves exactly as before (labCaseWrite exports unchanged; `npm run test:lab` green).

### Task 1: Shared rules + server writer

**Files:** create `src/lib/labCaseRules.ts` (pure), `src/lib/server/labCaseServer.ts` (admin SDK writer); modify `src/lib/labCaseWrite.ts` to use the shared rules without changing behaviour; modify `src/lib/storagePaths.ts` (+ `labSlipPhotoPath`) and `src/lib/labCases.ts` (`slipPhoto?: LabShadePhoto` on the type + reader); unit tests `tests/labCaseRules.test.mts` (`npm run test:lab-rules`).

**Tests:** transitions allowed/refused per Review Focus 1; date stamping keeps first dates; dentist filter strips the four fields; payload has no `undefined`; `agreedPrice: 0` survives; slip path prefix check accepts the right path and refuses another clinic / another case; existing `npm run test:lab` still green.

**Commit:** `Lab: one set of case rules for the browser and the server`

### Task 2: Route + emulator tests + CI

**Files:** create `src/app/api/lab/cases/route.ts`; tests `tests/labCasesRoute.test.mts` (emulator, pattern of `tests/recallsRoute.test.mts`, `npm run test:lab-cases-route`); register the route wherever CI requires (`tests/permissions.test.mts` lists; MCP policy unaffected since `lab_cases` stays member-writable); add both scripts to package.json + ci.yml.

**Tests:** each action happy path; 403 without `access.lab`; other clinic → 403/404; Review Focus 1–4; remake code `-R2`; code minting increments per branch code; Dentist restrictions.

**Commit:** `Lab: server route for every desk lab action`
