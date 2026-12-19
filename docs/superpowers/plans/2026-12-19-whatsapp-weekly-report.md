# WhatsApp Weekly Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Reports tab on the WhatsApp page showing a saved weekly report: exact counts, campaigns, AI-read services, worries, turn-offs and tips.

**Architecture:**
- The core is pure: week bounds, counts, AI prompt and vetting live in `src/lib/whatsappReport/` with no database access.
- One server builder reads chats and appointments, calls the model, vets its answer and writes `clinics/{id}/whatsapp_reports/{weekId}`.
- A daily cron and an admin "Make it now" route both call that builder. A client tab reads the saved docs.

**Tech Stack:** Next.js 16, Firestore Admin, `@anthropic-ai/sdk` through the learner's `JsonModel`, tsx tests, the Firestore emulator.

**Spec:** `docs/superpowers/specs/2026-12-19-whatsapp-weekly-report-design.md`

## Global Constraints
- **Week:** Saturday 00:00 to Friday 23:59, Africa/Cairo. The week id is the Saturday as `YYYY-MM-DD`.
- **"Not answered":** the last patient message has no bot or staff message after it, and is at least 2 h old at build time.
- **Read limits:** ≤ 300 conversations queried, ≤ 200 read (newest first), last 40 messages each. The not-answered list keeps ≤ 50 ids.
- **AI output:** top 5 each for services, worries and turn-offs; tips 2–3; ≤ 2 quotes per item; labels ≤ 60 chars; tips ≤ 200 chars.
- **AI input:** no names or phones. Lines are `patient:` / `clinic:`, and runs of 7+ digits become `###`.
- **AI vetting:**
  - a quote must appear in a patient line of its chat;
  - an item with no proof left is dropped;
  - counts are capped at `chatsRead`;
  - tips with money figures or drug names are dropped.
- **Statuses:** `building | done | numbers_only | failed`.
- **Locks and rebuilds:** a `building` lock older than 10 min counts as failed. The cron never rebuilds a full (non-partial) `done` or `numbers_only` week.
- **"Make it now":** admin only, once per clinic per Cairo day (`whatsapp_reports/state.lastManualDay`). It builds the current week so far with `partial: true` and sends no alert.
- **Cron:** `/api/automation/whatsapp-report`, schedule `0 4 * * *`. It runs for clinics with the `whatsappIntegration` add-on and builds the last finished week.
- **Model:** `learningModel()` / `learningModelName()`.
- **Usage log:** `ai_usage_log` feature `whatsapp_report`.
- **Alert:** new catalogue event `whatsappWeekReady` (group `reports`; Owner and Admin; bell and push). Text «أسبوع واتساب جاهز: {n} محادثة، {b} حجز، {u} من غير رد». Link `/chats/reports?week=<weekId>`.
- **Firestore:** `whatsapp_reports` is readable by clinic admins and superadmins, written by the server only.
- **Data rules:** message `at` may be a number or a Timestamp ([[thread-message-at-mixed-types]]). Never write `undefined` to Firestore. No real patient data in fixtures.
- **Copy:** Arabic first, Egyptian wording, Cairo font.

## Review Focus
- **A chat with only bot messages in the week (bot greeting, patient silent)** isn't a chat. It counts only if the patient wrote in the week. Test in Task 1: `countWeek ignores chats with no patient line in the week`.
- **A patient whose last message is 1 h old** counts in neither `answered` nor `notAnswered`. Test in Task 1: `fresh message is pending`.
- **The model quotes a staff line, or a paraphrase,** as a patient worry. The item is dropped. Test in Task 2: `vetInsights drops staff-line and paraphrased quotes`.
- **A second cron run on the same day after `done`** makes no model call. Test in Task 3: `second build of a done week is skipped`.
- **Message `at` stored as a Timestamp** gives the same counts as a number. Test in Task 1: `countWeek accepts Timestamp-like at`.

---

### Task 1: Week bounds and exact counts (pure)

**Files:**
- Create: `src/lib/whatsappReport/week.ts`, `src/lib/whatsappReport/counts.ts`
- Test: `tests/whatsappReportCounts.test.mts`; script `"test:wa-report": "tsx tests/whatsappReportCounts.test.mts"` in package.json

**Interfaces:**
- Produces:
  - `type ReportWeek = { weekId: string; startMs: number; endMs: number }`. `endMs` is exclusive: the next Saturday 00:00 Cairo.
  - `weekOf(ms: number): ReportWeek`: the Cairo week containing `ms`.
  - `lastFinishedWeek(nowMs: number): ReportWeek`: `weekOf(weekOf(nowMs).startMs - 1)`.
  - `cairoDay(ms: number): string`: `YYYY-MM-DD` in Cairo.
  - `type ReportLine = { by: "patient" | "staff" | "bot"; text: string; atMs: number }`.
  - `type ReportChat = { chatId: string; patientId?: string; ad?: { key: string; label: string }; lines: ReportLine[] }`.
  - `toMs(v: unknown): number`: accepts a number, `{toMillis()}`, `{seconds}`, or an ISO string; otherwise 0.
  - `type WeekCounts = { chats: number; booked: number; answered: number; notAnswered: number; notAnsweredIds: string[]; campaigns: Array<{ key: string; label: string; chats: number; booked: number; ratePct: number | null }> }`.
  - `countWeek(chats: ReportChat[], bookedPatientIds: Set<string>, week: ReportWeek, buildMs: number): WeekCounts`.
- Campaigns: sorted by chats, descending. The "no ad" row has key `"__none__"` and label `"من غير إعلان"`, and always comes last when it has chats.

- [ ] **Step 1: Write the failing tests.** Use `assert` from `node:assert/strict` and the style of `tests/botRulesMigrate.test.mts`. Cases with values:
  - `weekOf(Date.parse("2026-12-19T10:00:00Z")).weekId === "2026-12-19"`. That day is a Saturday.
  - `weekOf(Date.parse("2026-12-18T21:59:00Z")).weekId === "2026-12-12"`. That is Friday 23:59 Cairo, UTC+2.
  - `lastFinishedWeek(Date.parse("2026-12-19T04:00:00Z")).weekId === "2026-12-12"`.
  - `countWeek ignores chats with no patient line in the week`.
  - `answered`: the patient wrote at t and the bot replied at t+1 min, so answered=1 and notAnswered=0.
  - `notAnswered`: the patient's last message is 3 h before buildMs with no reply after it, so notAnswered=1 and the id is listed.
  - `fresh message is pending`: 1 h old, so it counts in neither, and chats=1.
  - `booked` counts a chat whose patientId is in the set.
  - `campaigns`: 2 chats from ad A (1 booked) and 1 with no ad give `[{key:"A",chats:2,booked:1,ratePct:50},{key:"__none__",chats:1,booked:0,ratePct:0}]`.
  - `countWeek accepts Timestamp-like at`: lines built with `toMs({toMillis:()=>x})` give equal results.
  - `notAnsweredIds` is capped at 50.
- [ ] **Step 2: Run** `npx tsx tests/whatsappReportCounts.test.mts`. Expected: FAIL, the module is not found.
- [ ] **Step 3: Implement** `week.ts` and `counts.ts`.
  - Find the Cairo offset with `Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",...})` parts, so DST is right.
  - The week start is the latest Saturday at or before the Cairo day.
  - Only lines with `startMs ≤ atMs < endMs` count for "wrote in the week". The answered check looks at all later lines.
- [ ] **Step 4: Run** the test. Expected: all pass.
- [ ] **Step 5: Commit** "WhatsApp report: Cairo week and exact counts".

### Task 2: AI prompt, schema and vetting (pure)

**Files:**
- Create: `src/lib/whatsappReport/insights.ts`
- Test: `tests/whatsappReportInsights.test.mts`, added to the `test:wa-report` script (chain with `&&`)

**Interfaces:**
- Consumes: `ReportChat` from Task 1; `moneyFigures` from `@/lib/botPro/checks`; `strayDrugNames` from `@/lib/bot/drugGuard`, used the way `src/lib/bot/learn/cards.ts` uses them.
- Produces:
  - `maskLine(text: string): string`: digit runs of 7 or more become `###`, and the text is cut to 400 chars.
  - `insightPrompt(chats: ReportChat[], clinicName: string): string`. This is Egyptian-Arabic-aware and asks for Arabic labels. Each chat is written as `#<n>` followed by `patient:`/`clinic:` lines. The model refers to chats by `n`; real chatIds and names never appear.
  - `INSIGHT_SCHEMA`: a strict JSON schema with `services|worries|turnOffs: [{label, count, chats:[n], quotes:[{chat:n, quote}]}]` and `tips: [{text, chats:[n]}]`.
  - `type InsightItem = { label: string; count: number; chatIds: string[]; quotes: Array<{ chatId: string; quote: string }> }`.
  - `type Insights = { services: InsightItem[]; worries: InsightItem[]; turnOffs: InsightItem[]; tips: Array<{ text: string; chatIds: string[] }> }`.
  - `vetInsights(raw: unknown, chats: ReportChat[]): Insights`. It maps `n` back to a chatId, then applies every rule in Global Constraints. For services, proof = at least one valid chat ref. For worries and turn-offs, proof = at least one valid quote. Each list keeps the top 5 by count. Tips keep at most 3, and if fewer than 2 survive, whatever survives is kept.

- [ ] **Step 1: Write the failing tests:**
  - `maskLine("call 01001234567")` gives `"call ###"`.
  - The prompt contains no chatId and no `patientId` of the fixtures.
  - `vetInsights drops staff-line and paraphrased quotes`.
  - A worry whose only quote is invalid is dropped.
  - A count of 999 with chatsRead=3 becomes 3.
  - A tip containing "٥٠٠ جنيه" is dropped.
  - A label of 80 chars is cut to 60.
  - 7 services become 5, sorted by count.
  - `vetInsights(null, chats)` returns empty lists without throwing.
- [ ] **Step 2: Run** `npx tsx tests/whatsappReportInsights.test.mts`. Expected: FAIL, the module is not found.
- [ ] **Step 3: Implement** `insights.ts`. Quote matching uses `.replace(/\s+/g," ")` plus `includes` on patient lines, as in `realProof` in `cards.ts`.
- [ ] **Step 4: Run** it. Expected: all pass.
- [ ] **Step 5: Commit** "WhatsApp report: AI prompt and vetting".

### Task 3: Server builder

**Files:**
- Create: `src/lib/whatsappReport/build.server.ts`
- Modify: `src/lib/notificationCatalog.ts` (add the event `whatsappWeekReady` after `weeklyReport`: `group:"reports"`, `roles:["Owner","Admin"]`, `rolesMax:["Owner","Admin"]`, `bell:true`, `push:true`, en "WhatsApp week is ready", ar "أسبوع واتساب جاهز", plus whenEn/whenAr)
- Test: `tests/whatsappReportBuild.test.mts`, on the emulator (pattern in `tests/botRulesRoutes.test.mts`); script `"test:wa-report-build"`

**Interfaces:**
- Consumes: Tasks 1 and 2; `adminClinicCollection`, `adminClinicDoc`, `adminDb`; `logAiCreditUsage` (as in `src/lib/bot/learn/run.ts`); `sendClinicPush`; `JsonModel`.
- Produces:
  - `reportRef(clinicId: string, weekId: string)`.
  - `buildWeeklyReport(clinicId: string, week: ReportWeek, model: JsonModel | null, modelName: string, opts: { nowMs: number; partial: boolean; scheduled: boolean; force?: boolean; notify?: (c: WeekCounts, weekId: string) => Promise<void> }): Promise<{ status: "done" | "numbers_only" | "skipped" | "locked"; counts?: WeekCounts }>`.
- Behaviour:
  - **Skipped:** a doc in `done` or `numbers_only` that is **not** `partial`, with `force` false, gives `skipped`. A partial doc from "Make it now" is rebuilt in full by the Saturday run.
  - **Locked:** a `building` doc newer than 10 min gives `locked`.
  - **Building:** otherwise, write `{status:"building", lockAtMs}` and read the chats. Conversations: `lastMessageAt >= startMs`, limit 300, skip `play_*`, newest 200. Messages: `at` descending, limit 40, reversed. Author mapping is the same as `run.ts` `authorOf`. The ad comes from the conversation `ad` (key = `ad.id || ad.headline`).
  - **Booked:** appointments with `patientId in [...]` in chunks of 30, where `toMs(createdAtMs || createdAt)` falls in the week.
  - **Previous week:** read the previous week's doc for `prev: {chats, booked, answered, notAnswered}`, or `null`.
  - **Model:** if the model is not null and at least one chat exists, generate, then vet. On a throw, save `numbers_only`. Log usage with feature `whatsapp_report`.
  - **Saved doc:** `{weekId, startMs, endMs, partial, status, counts, prev, insights|null, chatsRead, model, usage, builtAtMs}`. No undefined values.
  - **Alert:** when `scheduled` and the status is `done` or `numbers_only`, call `opts.notify`. The default notify sends `sendClinicPush` with event `whatsappWeekReady` and `actionUrl /chats/reports?week=`.
  - **Errors:** on a throw before the save, write `{status:"failed"}` and rethrow.

- [ ] **Step 1: Write the failing emulator tests.** Seed 3 fake chats and 1 appointment, with a fake `JsonModel` returning canned JSON and a counting stub for notify:
  - `builds and saves done`: counts match and insights are vetted.
  - `second build of a done week is skipped`: the model call count stays 1.
  - `partial doc is rebuilt by the scheduled run`.
  - `model throw saves numbers_only`.
  - `fresh building lock returns locked`.
  - `scheduled build notifies once; partial manual does not`.
  - `prev filled from last week's doc`.
- [ ] **Step 2: Start the emulator** (cached jar v1.19.8 on 127.0.0.1:8085, see [[route-tests-on-firestore-emulator]]). Run the test. Expected: FAIL, the module is not found.
- [ ] **Step 3: Implement** the builder and add the catalogue event.
- [ ] **Step 4: Run** the build test, `npx tsx tests/notifications.test.mts` and `npx tsx tests/staffReports.test.mts`. Expected: all pass.
- [ ] **Step 5: Commit** "WhatsApp report: server builder and ready alert".

### Task 4: Routes, cron, rules

**Files:**
- Create: `src/app/api/automation/whatsapp-report/route.ts`, `src/app/api/whatsapp/reports/route.ts`
- Modify:
  - `vercel.json`: cron `{ "path": "/api/automation/whatsapp-report", "schedule": "0 4 * * *" }`;
  - `firestore.rules`: add `&& sub != 'whatsapp_reports'` to the exclusion list next to `bot_learning`, plus the match block `allow read: if isSuperAdmin() || isClinicAdmin(clinicId); allow write: if false;`;
  - `tests/permissions.test.mts`: `MUST_BE_EXCLUDED`;
  - `src/lib/mcp/tools.ts`: `MCP_SERVER_ONLY_COLLECTIONS`.
- Test: add to `tests/whatsappReportBuild.test.mts`

**Interfaces:**
- Consumes: Task 3 `buildWeeklyReport`; `forEachActiveClinic`; `requireAdminUser`; `isCronAuthorized` (copy the pattern from `bot-learn/route.ts`).
- Produces:
  - **Cron `GET=POST`:** for each active clinic whose `clinics/{id}` has the `whatsappIntegration` add-on unlocked (use the same server check the broadcast route uses; grep `whatsappIntegration` under `src/app/api`), build `lastFinishedWeek(now)` with `scheduled:true`. The answer is `{ok, clinics:[{clinicId,status}]}`.
  - **`POST /api/whatsapp/reports?clinicId=`:** requires `requireAdminUser`. If `state.lastManualDay === cairoDay(now)`, answer 429 "اتعمل النهارده خلاص. جرّب بكرة.". Otherwise set `lastManualDay`, then build `weekOf(now)` with `partial:true, scheduled:false, force:true`. The answer is `{ok, status}`.
  - A missing model, or no chats, saves `numbers_only` (no error).

- [ ] **Step 1: Write the failing tests:**
  - `manual route: non-admin 403`;
  - `manual route: second press same day 429`;
  - `cron without bearer is rejected`.

  Call the route handlers directly with a fake `Request`, as `botRulesRoutes.test.mts` does.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the routes, the cron entry, the rules and the two lists.
- [ ] **Step 4: Run** the build test, plus `npx tsx tests/permissions.test.mts`, `npx tsx tests/mcp.test.mts` and `npx tsx tests/settingsRegistry.test.mts`. Expected: all pass.
- [ ] **Step 5: Commit** "WhatsApp report: cron, make-it-now route, rules".

### Task 5: The Reports tab

**Files:**
- Create: `src/app/(dashboard)/chats/reports/page.tsx`, `src/components/whatsapp/reports/WeeklyReport.tsx`, `src/components/whatsapp/reports/reportsApi.ts`
- Modify: `src/app/(dashboard)/chats/layout.tsx`: add the tab `{ key: "reports", href: "/chats/reports", icon: BarChart3, en: "Reports", ar: "التقارير", feature: "whatsappIntegration", allowed: isAdmin }` before `settings`, and extend the `key` union.

**Interfaces:**
- Consumes: the doc shape from Task 3; the `POST` route from Task 4; the client Firestore helpers the other `/chats` tabs use for clinic subcollections (follow `components/whatsapp/rules/rulesApi.ts`).
- Produces:
  - `listReports(clinicId): Promise<ReportDoc[]>`: the newest 12, ordered by `startMs` descending.
  - `makeItNow(clinicId): Promise<{ok:boolean; error?:string}>`.

**Screen** (spec "The tab"):
- a week select, defaulting to `?week=` or the newest;
- the "اعمله دلوقتي" button, disabled and showing the error text after a 429;
- four cards (المحادثات، اتحجز، اترد عليها، من غير رد) with ▲/▼ against `prev`;
- tapping "من غير رد" expands the list of `/chats?chat=<id>` links;
- the campaigns table;
- three lists (أكتر خدمات اتسأل عنها، أكتر حاجات قلقاهم، إيه اللي خلاهم يمشوا), where each quote is a link to `/chats?chat=`;
- the tips (نصايح الأسبوع);
- a `partial` badge «لحد دلوقتي»;
- a `numbers_only` note «جزء الذكاء الاصطناعي مش جاهز»;
- the empty-state text from the spec.

Use `PageHeader` and the existing card and table classes of the WhatsApp tabs. The accent colour is a fill, not text ([[accent-is-a-fill-not-text]]).

- [ ] **Step 1: Typecheck baseline.** Run `npx tsc --noEmit -p .`. Expected: clean.
- [ ] **Step 2: Implement** the tab, page, component and api.
- [ ] **Step 3: Typecheck again.** Expected: clean.
- [ ] **Step 4: Visual check.** Use a preview on the worktree and the emulator login with one seeded report doc ([[local-login-via-emulators]], [[worktree-preview-in-browser-pane]]). Take a Playwright screenshot of `/chats/reports` at desktop and phone width. Check the RTL layout, links and the empty state.
- [ ] **Step 5: Commit** "WhatsApp report: Reports tab".

### Task 6: Real-model probe and suite

**Files:**
- Create: `scripts/probe-wa-report.mts`. It builds 12 fake Egyptian-Arabic chats (implants, price, far away, pain, evening slots), runs `insightPrompt` → Claude Haiku through `claudeJson(process.env.ANTHROPIC_KEY_TESTING, "claude-haiku-5-5")` → `vetInsights`, and prints the result and the token use. No database, nothing sent.

- [ ] **Step 1: Run** `npx tsx scripts/probe-wa-report.mts`. Expected: services include implants; turn-offs include distance or price; every quote is real; the cost is in cents.
- [ ] **Step 2: Run** the whole suite (`npm test`, output to a file, read the tail). Expected: only the 7 known-red tests fail.
- [ ] **Step 3: Commit** "WhatsApp report: Haiku probe".
