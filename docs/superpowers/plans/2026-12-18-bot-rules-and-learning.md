# WhatsApp Bot Rules + Suggest-only Learning — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One Bot rules page that both WhatsApp brains obey, learning that only suggests (except slang,
which learns by itself), reply checks that trim instead of handing off, and a per-clinic switch-over.

**Architecture:** A new `clinics/{id}/bot_rules/current` doc holds offers, alwaysDo, neverSay,
handoffWhen, tone and prices. When `settings/whatsapp.botRulesLive` is true, one adapter turns it
into the shapes both brains already read (`facts`, `brief`, `coaching`, `ClinicLayer`). Nothing
changes for a clinic while the flag is false. A weekly Claude Haiku learner writes cards and slang.
Every UI read and write goes through API routes (the admin SDK), like `pro-onboarding` today.

**Tech Stack:** Next.js route handlers, firebase-admin Firestore (database "default"),
`@anthropic-ai/sdk` (Haiku, JSON via `output_config.format`), tests as `npx tsx tests/*.test.mts`
using `node:assert/strict`.

**Spec:** `docs/superpowers/specs/2026-12-18-bot-rules-and-learning-design.md`

## Global Constraints

- Box limits: offers 5; alwaysDo 15 × 200 chars; neverSay 20 × 120 chars; handoffWhen 10 × 200 chars.
- Tone is `"warm" | "formal"`. Prices are `"ranges" | "exact" | "consult"`, carried over from
  `botBrief.prices`. This is the one addition to the spec: the existing price setting needs a home,
  and it sits beside Tone.
- An offer is active when `endsOn >= todayKey`, and `todayKey` is the **Cairo** date, never the server's.
- Learner: at most 10 cards per clinic per week. A `fact` card needs at least one staff or owner
  quote. Quotes are ≤ 160 chars. Rejected fingerprints are never offered again.
- Slang: phrase ≤ 30 chars, meaning ≤ 60 chars. No prices, medicines or phone numbers. Promoted to
  shared at ≥ 2 clinics. Prompt glossary cap is 120 entries.
- Versions: keep the last 20 `bot_rules_versions` docs.
- Replay before switching: 40 recent patient chats, dry-run, no message sent.
- Undo window: 30 days. Old fields (`botBrief`, `botCoaching`, `pro_layers`, `botFacts.offers`)
  are never deleted or edited by the switch.
- Never write `undefined` to Firestore (drop the key). Repo is public: test fixtures are invented
  text only.
- Tests: no Google/Gemini calls. Model probes use `ANTHROPIC_KEY_TESTING` on Haiku only.
- Learner key: `ANTHROPIC_KEY_LEARNING`, falling back to `ANTHROPIC_API_KEY`. Model:
  `CLAUDE_LEARNING_MODEL` || `claude-haiku-5-5`. Usage logged with feature `bot_learning`.
- Vercel crons: one new weekly entry only. No sub-daily schedules, no unknown keys.
- Arabic matching: never `\b`. Use `normalize` / `has` from `quickAnswers.ts`, or
  `normalizeNeverSay` from `botPro/checks.ts`.

## Review Focus

1. **Offer ending at Cairo midnight.** At 23:30 Cairo on its end date an offer is still active; at 00:10
   the next day it is gone, even though the UTC date lags. Tested in Task 1.
2. **Trimming leaves an empty or broken reply.** If every sentence breaks a rule, the bot hands off;
   it never sends "" or only a greeting. Tested in Task 3.
3. **"انا جاى بكره" is a booking, not arrival.** An arriving phrase with a day or time word is not
   `arriving`. Tested in Task 4.
4. **A clinic that never switches is byte-identical.** With `botRulesLive` false or missing, both
   prompts are unchanged. Tested in Task 2 by comparing prompts.
5. **A patient's wish becomes a fact.** A fact card with only patient quotes is dropped, even when
   the model insists. Tested in Task 6.

---

### Task 1: Rules model, active offers, store with versions

**Files:**
- Create: `src/lib/bot/rules/types.ts`, `src/lib/bot/rules/activeOffers.ts`, `src/lib/bot/rules/store.ts`
- Test: `tests/botRules.test.mts`; add `"test:bot-rules": "npx tsx tests/botRules.test.mts"` to package.json

**Interfaces:**
- Produces:
  - `type BotOffer = { id: string; text: string; price?: string; endsOn: string /*YYYY-MM-DD*/; welcome?: string[] }`
  - `type BotRules = { offers: BotOffer[]; alwaysDo: string[]; neverSay: string[]; handoffWhen: string[]; tone: "warm"|"formal"; prices: "ranges"|"exact"|"consult"; updatedAtMs?: number; updatedBy?: string }`
  - `RULE_LIMITS = { offers: 5, alwaysDo: {n:15,chars:200}, neverSay: {n:20,chars:120}, handoffWhen: {n:10,chars:200} }`
  - `cleanRules(raw: unknown): { rules: BotRules; overflow: string[] }`: trims, dedupes, caps, and
    lists the lines it cut. A bad shape gives empty lists and tone `"warm"`, prices `"ranges"`.
  - `cairoTodayKey(now?: Date): string`
  - `activeOffers(rules: BotRules, todayKey: string): BotOffer[]`
  - `endedOffers(rules: BotRules, todayKey: string): BotOffer[]`
  - `activeOffersText(rules: BotRules, todayKey: string): string`: one line per offer, `text` + ` — ` + `price` if set
  - `rulesRef(clinicId)`, `loadRules(clinicId): Promise<BotRules|null>`,
    `saveRules(clinicId, rules, by): Promise<{version:number}>` (writes current + `bot_rules_versions/v{n}`,
    prunes to 20), `restoreVersion(clinicId, n, by)`

- [ ] **Step 1: Write failing tests:**
  - `cleanRules` caps alwaysDo at 15 and reports the 16th in `overflow`.
  - `cleanRules` cuts a 130-char neverSay to the limit or drops it and reports it.
  - `cleanRules(null)` gives the empty defaults.
  - `cleanRules` never leaves an `undefined` value (walk the object).
  - `activeOffers` with `endsOn:"2026-12-20"`:
    - todayKey `"2026-12-20"` → included
    - todayKey `"2026-12-21"` → excluded
  - `cairoTodayKey(new Date("2026-12-20T22:30:00Z"))` → `"2026-12-21"` (Cairo is UTC+2).
  - `activeOffersText` joins two offers with `\n` and leaves out the price when it is absent.
- [ ] **Step 2: Run `npm run test:bot-rules`.** Expected: FAIL (module not found).
- [ ] **Step 3: Implement `types.ts` and `activeOffers.ts`.** Do `cairoTodayKey` with
  `Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo"})`. Implement `store.ts` with
  `adminClinicDoc` / `adminClinicCollection` from `@/lib/adminClinicDb`, version number = previous
  max + 1, and pruning by deleting the oldest beyond 20.
- [ ] **Step 4: Run `npm run test:bot-rules`.** Expected: all `ok -` lines, exit 0.
- [ ] **Step 5: Commit** `git commit -m "Bot rules: model, Cairo-dated offers, versioned store"`

### Task 2: One adapter that both brains read

**Files:**
- Create: `src/lib/bot/rules/effective.ts`
- Modify: `src/lib/bot/respond.ts` (`loadBotSettings`, around line 143), `src/lib/botPro/proContext.ts` (`loadClinicLayer` call around line 193)
- Test: `tests/botRulesAdapter.test.mts`; script `test:bot-rules-adapter`

**Interfaces:**
- Consumes: Task 1 `BotRules`, `activeOffersText`, `cairoTodayKey`; `ClinicLayer` from `botPro/layer.ts`; `BotBrief`, `BotFacts` from `@/types/whatsapp`
- Produces: `effectiveBotSettings(input: { facts: BotFacts; brief: BotBrief; coaching: string; layer: ClinicLayer|null; rules: BotRules|null; live: boolean; todayKey: string }): { facts: BotFacts; brief: BotBrief; coaching: string; layer: ClinicLayer|null; welcome: string[] }` — `welcome` is the first active offer's welcome bubbles, `[]` when none or not live

The mapping when `live && rules`:
- `facts.offers = activeOffersText(...)`; drop `facts.offersUntil`
- `brief = { tone: rules.tone === "formal" ? "formal" : "friendly", prices: rules.prices }`, with
  `neverSay` and `handoffWhen` left out (they move to the layer)
- `coaching = ""`
- `layer = { rules: alwaysDo, handoffWhen, neverSay, promptSection: "" }`

Otherwise it returns the inputs unchanged. The same layer is given to the standard brain as coaching
lines (`"- " + line`). That way both brains read the same lines and the standard prompt needs no new
section.

- [ ] **Step 1: Write failing tests:**
  - `live:false` returns the input objects deep-equal.
  - `live:true`:
    - coaching is `""`
    - an ended offer is not in `facts.offers`
    - `brief.tone === "formal"` for `tone:"formal"`
    - `layer.neverSay` equals `rules.neverSay`
  - **Byte-identical check**: `buildBotPrompt` with the adapter's `live:false` output equals
    `buildBotPrompt` with the raw input, on a fixture clinic.
- [ ] **Step 2: Run `npm run test:bot-rules-adapter`.** Expected: FAIL.
- [ ] **Step 3: Implement `effective.ts`.** In `loadBotSettings`, read `d.botRulesLive === true`.
  Load `loadRules` only then, and pass both through `effectiveBotSettings`. In `proContext`, when
  live, use the adapter's layer instead of `loadClinicLayer` (the draft preview keeps
  `loadClinicLayer`). A failed rules read falls back to today's settings and logs once.
- [ ] **Step 4: Run** the new test plus `npm run test:pro-prompt && npm run test:pro-layer && npm run test:brief`. Expected: all pass.
- [ ] **Step 5: Commit** `git commit -m "Bot rules: one adapter feeds both brains when a clinic is switched"`

### Task 3: Rule checks that trim instead of handing off

**Files:**
- Create: `src/lib/bot/rules/ruleCheck.ts`
- Modify: `src/lib/botPro/checks.ts` (add rules `ended_offer`, `doctor_name` to `Violation.rule`), `src/lib/botPro/answerWithPro.ts` (violation branch around line 549), `src/lib/bot/aiReply.ts` (retry loop around line 597)
- Test: `tests/botRuleCheck.test.mts`; script `test:bot-rule-check`

**Interfaces:**
- Consumes: Task 1 `endedOffers`; `neverSayHits` from `botPro/layer.ts`
- Produces:
  - `ruleViolations(reply: string, opts: { neverSay: string[]; ended: BotOffer[]; hiddenNames: string[] }): Array<{ rule: "never_say"|"ended_offer"|"doctor_name"; detail: string }>`
    - An ended offer matches on its price figure (digits folded) or on its text's first 20 normalised chars.
  - `trimViolating(reply: string, violations): string | null`
    - Splits sentences on `.` `؟` `?` `!` `\n` and drops each one that holds a hit.
    - Returns null when what is left is empty, or is only a greeting or emoji.
    - Uses `isCannedAdGreeting`, or a small greeting list: أهلا, مرحبا, اهلا وسهلا, hi, hello.

Flow in both brains, for these three rules only:
1. Do the existing single rewrite.
2. If it is still violating, try `trimViolating`.
3. If that gives text, send it. If it gives null, hand off as today.

Write `ai_debug` field `ruleCatch: { rule, action: "rewrote"|"trimmed"|"handed_off" }`. The price,
drug, clock and claims-human rules keep today's handling.

- [ ] **Step 1: Write failing tests:**
  - The neverSay phrase `"ارخص عيادة"` is found in `"احنا أرخص عيادة في المنطقة"` (alef folding).
  - Ended offer `{price:"1000"}` is found in `"التبييض بـ ١٠٠٠ جنيه"`.
  - `trimViolating("أهلا بحضرتك. احنا ارخص عيادة. العنوان في الهرم.", hits)` →
    `"أهلا بحضرتك. العنوان في الهرم."`
  - `trimViolating("احنا ارخص عيادة", hits)` → `null`.
  - `trimViolating("أهلا بحضرتك! احنا ارخص عيادة", hits)` → `null` (only a greeting left).
- [ ] **Step 2: Run `npm run test:bot-rule-check`.** Expected: FAIL.
- [ ] **Step 3: Implement `ruleCheck.ts`.** In Pro, add the hits to `check()` from `ctx.rules`, which
  the adapter exposes (`ended` from `endedOffers`, `hiddenNames` = the doctors list when
  `botHideDoctorNames`). Mirror the same in `aiReply.ts`, where the retry note names the rule.
- [ ] **Step 4: Run** the new test plus `npm run test:pro-checks && npm run test:pro-answer`. Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Bot: never-say, ended offers and hidden names trimmed, not handed off"`

### Task 4: Fewer hand-offs: arriving, far away, location

**Files:**
- Modify: `src/lib/bot/quickAnswers.ts` (new intent `"arriving"`), `src/lib/bot/engine.ts` (handle it next to `farNotThanks`, line ~781), `src/lib/bot/botPrompt.ts` (location rule in `clinicAndPatientLayer`), `src/lib/botPro/proPrompt.ts` (same rule in the rulebook)
- Test: `tests/botArriving.test.mts`; script `test:bot-arriving`

**Interfaces:**
- Produces:
  - `isArriving(raw: string): boolean`
    - true for: بالطريق, في الطريق, انا جاى/جاي/جايه, ورا معادي علطول, قربت اوصل, وصلت تحت, on my way
    - false when `parseDayWord` or `readTimePreference` finds a day or time, or when there is a question mark
  - `quickIntent` returns `"arriving"` before `"booking"`.

**Engine:** reply with a fixed line, `"تمام، في انتظار حضرتك 🌷"` (localised via `localize.ts` for
English chats). Notify the desk with the existing staff-alert call used for `late` (same function,
reason `arriving`). Do **not** call markHandoff.

**Location rule text** (both prompts, Arabic, one line): if the patient is far, or asks about an area
with no branch, say kindly where the clinic is, send the map, and offer a booking. Never pass this to
the team.

**Campaign welcome:** in `engine.ts`, where an ad-referral first message is handled
(`adReferral.ts` / `adGreeting.ts`), a live clinic with a non-empty `welcome` (Task 2) sends those
bubbles verbatim through `bubbles.ts`, 3 s apart, instead of the model's first reply. With no active
offer, the turn goes to the model as today. Chooser:
`welcomeBubbles(welcome: string[], isAdFirstMessage: boolean): string[] | null`.

- [ ] **Step 1: Write failing tests:**
  - `welcomeBubbles` returns the bubbles only when both inputs are present, and null otherwise.
  - `isArriving` is true for each of the 7 phrases.
  - It is false for `"انا جاى بكره"`, `"جاي الساعة 7"` and `"انتو في الطريق ده فين؟"`.
  - `quickIntent("بالطريق")` is `"arriving"`.
  - `quickIntent("عايز احجز")` is still `"booking"`.
- [ ] **Step 2: Run `npm run test:bot-arriving`.** Expected: FAIL.
- [ ] **Step 3: Implement** `isArriving` with `has(normalize(raw), ARRIVING)`, the engine branch, and
  the prompt lines. Append the location line only where `addressText` is non-empty.
- [ ] **Step 4: Run** the new test plus `npm run test:pro-prompt` (update its snapshot only for the
  added rule line). Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Bot: on-my-way and far-away answered, not handed to the desk"`

### Task 5: Slang: seed, sanitiser, store, glossary in the prompt

**Files:**
- Create: `src/lib/bot/slang/seed.ts` (about 60 entries), `src/lib/bot/slang/sanitize.ts`, `src/lib/bot/slang/store.ts`, `src/lib/bot/slang/glossary.ts`
- Modify: `src/lib/botPro/proPrompt.ts` (shared glossary at the end of `proRulebook`, clinic glossary in `proClinicLayer`), `src/lib/bot/botPrompt.ts` (both in `clinicAndPatientLayer`, after facts)
- Test: `tests/botSlang.test.mts`; script `test:bot-slang`

**Interfaces:**
- Produces:
  - `type SlangEntry = { phrase: string; meaning: string; clinics?: number; firstSeenMs?: number }`
  - `SLANG_SEED: SlangEntry[]` (times, days, arrival, yes/no, near/far)
  - `sanitizeSlang(e: unknown): SlangEntry | null`
  - `loadSlang(clinicId): Promise<{ shared: SlangEntry[]; local: SlangEntry[]; removed: string[] }>`
  - `addLocalSlang(clinicId, entries)`
  - `removeSlang(clinicId, phrase)`
  - `promoteShared(entries: Array<{ phrase; meaning; clinicId }>)` (shared doc `system_config/bot_slang`; ≥2 distinct clinics → shared)
  - `glossaryLines(shared, local, removed, cap = 120): string`: each line is `"phrase = meaning"`,
    deduped by normalised phrase, removed entries skipped, local first

- [ ] **Step 1: Write failing tests:**
  - `sanitizeSlang` rejects a meaning with `"500 جنيه"`, a phrase longer than 30 chars, a medicine
    name (use `strayDrugNames`), and an `01xxxxxxxxx` phone number.
  - `glossaryLines` skips a removed phrase, cuts at the cap, and dedupes `"س٦"` / `"س 6"`.
  - `readTimePreference("س٦")` is `{kind:"at", minutes: 18*60}` with bounds 12:00–22:00. This pins
    what is already there.
  - `parseDayWord("التلات الساعة ٧", "2026-12-18")` is `"2026-12-22"`.
- [ ] **Step 2: Run `npm run test:bot-slang`.** Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** The seed is plain data. Write the meanings in simple Arabic so they read
  naturally in the prompt. Both glossaries go in the prompt only when they are non-empty. Shared:
  `SLANG_SEED` plus `system_config/bot_slang`.
- [ ] **Step 4: Run** the new test plus `npm run test:pro-prompt`. Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Bot: Egyptian slang glossary, shared and per clinic"`

### Task 6: The weekly learner (pure core, fake model in tests)

**Files:**
- Create: `src/lib/bot/learn/claudeJson.ts`, `src/lib/bot/learn/cards.ts`, `src/lib/bot/learn/weekly.ts`
- Test: `tests/botLearn.test.mts`; script `test:bot-learn`

**Interfaces:**
- Consumes: `JsonModel` from `botPro/onboarding/jsonModel.ts`; `sanitizeLayer` from `botPro/layer.ts`; Task 5 `sanitizeSlang`; Task 1 `BotRules`
- Produces:
  - `claudeJson(apiKey: string, model: string): JsonModel`
    - `messages.create` with `output_config: { format: { type: "json_schema", schema } }`, `max_tokens` 8000, timeout `JSON_MODEL_TIMEOUT_MS`
    - usage taken from `usage.input_tokens` / `output_tokens`
  - `type Card = { kind: "fact"|"rule"|"never_say"|"handoff_answer"|"question"; box: string; text: string; answers?: string[]; proof: Array<{ chatId: string; quote: string; by: "patient"|"staff" }>; clashesWith?: string; fingerprint: string }`
  - `fingerprintOf(kind, text): string` (sha1 of kind + normalised text, first 16 chars)
  - `vetCards(raw: unknown, ctx: { rules: BotRules; rejected: Set<string>; open: Set<string> }): Card[]`, which enforces in code:
    - a fact card needs a staff quote
    - quotes ≤ 160 chars, 1–3 per card
    - text passes `sanitizeLayer`
    - fingerprint is not rejected or already open
    - a line already present in a box is dropped
    - a line contradicting a neverSay line is marked `clashesWith`
    - at most 10 cards
  - `runWeeklyLearning(deps: { model: JsonModel; read: { chats(sinceMs): Promise<Array<{ chatId: string; lines: Array<{ by: "patient"|"staff"|"bot"; text: string }> }>>; misses(sinceMs): Promise<Array<{ id: string; text: string; reason: string; audience?: string }>>; feedback(sinceMs): Promise<...>; rules(): Promise<BotRules|null>; rejected(): Promise<Set<string>>; open(): Promise<Set<string>> }; write: { cards(c: Card[]): Promise<void>; slang(e: SlangEntry[]): Promise<void>; audience(tags: Array<{ id: string; audience: "patient"|"not_patient" }>): Promise<void> }; sinceMs: number }): Promise<{ cards: number; slang: number; tagged: number; usage: { inTok: number; outTok: number } }>`
    - one model call for audience tagging (misses with no `audience`)
    - one model call for cards + slang + hand-off topics
    - the top 3 hand-off topics become `handoff_answer` cards

- [ ] **Step 1: Write failing tests** with a fake `JsonModel` returning fixed JSON:
  - A fact card proved only by a patient quote ("I'd love a branch in X") is dropped. The same card
    with a staff quote is kept.
  - A card whose fingerprint is in `rejected` is dropped.
  - 14 valid cards in → 10 out.
  - A rule card with `"الكشف بـ 300"` is dropped (sanitiser).
  - Slang `"س٦ = الساعة ٦"` is written. Slang with a price is not.
  - Misses with no `audience` are tagged. Already-tagged ones are not sent to the model.
  - No chats and no misses → **zero model calls** (count fake calls).
- [ ] **Step 2: Run `npm run test:bot-learn`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Prompts are in English, plus an instruction to write card text in the
  clinic's Egyptian Arabic. The chats come with each line labelled patient/staff/bot. Quotes are
  checked in code against the real chat text: a quote that is not a substring of a line by that
  speaker is dropped.
- [ ] **Step 4: Run `npm run test:bot-learn`.** Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Bot learning: weekly cards and slang, vetted in code"`

### Task 7: Weekly cron, tagging at write time, old coaches stand down

**Files:**
- Create: `src/app/api/automation/bot-learn/route.ts`
- Modify: `vercel.json` (add `{ "path": "/api/automation/bot-learn", "schedule": "0 3 * * 6" }`), `src/lib/bot/respond.ts` (misses writer, line ~2344), `src/app/api/automation/bot-coach/route.ts` and `bot-playbook/route.ts` (skip clinics with `botRulesLive`)
- Test: `tests/botLearnRoute.test.mts` on the Firestore emulator (pattern in `tests/botProOnboardingRoutes.test.mts`); script `test:bot-learn-route`

**Interfaces:**
- Consumes: Task 6 `runWeeklyLearning`, `claudeJson`; Task 5 `addLocalSlang`, `promoteShared`; `forEachActiveClinic`; `logAiCreditUsage({ feature: "bot_learning", ... })`
- Produces:
  - `POST /api/automation/bot-learn`
    - cron (Bearer `CRON_SECRET`) runs every clinic with `botAiEnabled`
    - staff (`requireStaffUser`) runs `?clinicId` (the "Read new chats" button)
    - `sinceMs` = the last run (`bot_learning/state.lastRunMs`), or 7 days back
    - takes a lock doc so two runs never overlap
  - Misses get `audience: "not_patient"` at write time when `isCannedAdGreeting(text)` or it matches
    `NOT_PATIENT_WORDS`: مندوب, شركة, معمل, فرصة شغل/عمل, مطلوب, CV, تصميم, ريتش, متابع, اعلان ممول.
    Otherwise the key is left out.

- [ ] **Step 1: Write failing tests (emulator):**
  - Staff POST with a fake model runs and writes `bot_suggestions` docs.
  - A second POST while locked returns 409.
  - `bot-coach` skips a clinic with `botRulesLive: true`.
- [ ] **Step 2: Run** `firebase emulators:exec --only firestore "npm run test:bot-learn-route"`. Expected: FAIL.
- [ ] **Step 3: Implement.** The model is injected through a module-level `setLearningModelForTests`, the
  same seam style as `jsonModel.ts`.
- [ ] **Step 4: Run** the emulator test, then `npx vercel build --dry-run` or `node -e "JSON.parse(require('fs').readFileSync('vercel.json'))"`. Expected: pass and valid JSON.
- [ ] **Step 5: Commit** `git commit -m "Bot learning: weekly run, not-patient tagging, old coaches stand down for switched clinics"`

### Task 8: Rules API: save with clash check, versions, suggestions, slang

**Files:**
- Create: `src/lib/bot/rules/clashCheck.ts`, `src/app/api/whatsapp/rules/route.ts`, `src/app/api/whatsapp/rules/suggestions/route.ts`, `src/app/api/whatsapp/rules/slang/route.ts`
- Test: `tests/botRulesRoutes.test.mts` (emulator); script `test:bot-rules-routes`

**Interfaces:**
- Consumes: Tasks 1, 5, 6
- Produces:
  - `findClashes(rules: BotRules, facts: BotFacts, scripts: BotScript[], model: JsonModel): Promise<string[]>`
    - returns `[]` on any model error
    - with no lines, there is no call
  - `GET /api/whatsapp/rules` → `{ rules, live, versions: [{ n, atMs, by }], overflow: [] }`
  - `PUT /api/whatsapp/rules` with body `{ rules, force?: boolean }` → `{ clashes }`, or `{ saved: true, version }`
    - returns clashes unless `force`
    - owner/admin role only (`requireStaffUser` + role check, as `pro-onboarding/publish` does)
  - `POST /api/whatsapp/rules` with body `{ restore: n }`
  - `GET /api/whatsapp/rules/suggestions` → open cards
  - `POST` with body `{ id, decision: "approve"|"reject", text?, replaceLine?, answer? }`:
    - approve writes into the box through `saveRules`
    - a full box without `replaceLine` → 409 `{ full: true, box }`
    - a question card with `answer` becomes an alwaysDo or handoffWhen line
    - reject stores the fingerprint
  - `GET` / `DELETE /api/whatsapp/rules/slang` (`DELETE` takes `{ phrase }` → `removeSlang`)

- [ ] **Step 1: Write failing tests:**
  - Approving into a full alwaysDo without `replaceLine` → 409.
  - With `replaceLine`, the new line replaces the old one and a new version exists.
  - Reject → the fingerprint is in the rejected set.
  - Receptionist role PUT → 403.
  - `findClashes` with a throwing fake model → `[]`.
- [ ] **Step 2: Run** under the emulator. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Bot rules API: save, clash check, versions, approve cards, slang list"`

### Task 9: Switch-over: draft from five places, replay, approve, undo

**Files:**
- Create: `src/lib/bot/rules/migrateDraft.ts`, `src/app/api/whatsapp/rules/switch/route.ts`
- Test: `tests/botRulesMigrate.test.mts`; script `test:bot-rules-migrate`

**Interfaces:**
- Consumes: Task 1, Task 2 `effectiveBotSettings`, `botPro/replay.ts` (dry-run replay of past chats), `claudeJson`
- Produces:
  - `draftFromOld(old: { facts: BotFacts; brief: BotBrief; coaching: string; layer: ClinicLayer|null }, splitCoaching: (text: string) => Promise<{ offers: Array<{ text: string; price?: string }>; alwaysDo: string[]; neverSay: string[] }>, todayKey: string): Promise<{ rules: BotRules; flags: string[]; overflow: string[] }>`
    - brief.tone `formal` → `formal`, anything else → `warm`
    - brief.prices → prices
    - brief.neverSay/handoffWhen split into lines on `\n` / `،` / `.`
    - brief.focus becomes the first alwaysDo line
    - layer.rules → alwaysDo, layer.neverSay → neverSay; **layer.handoffWhen is NOT carried**
      (spec §5). It is listed in `flags` instead.
    - offers get `endsOn = facts.offersUntil`, or today + 30 days with flag `"offer_end_guessed"`
    - an offer whose `offersUntil` has already passed is kept with flag `"offer_already_ended"`
    - lines are deduped across sources
  - `POST /api/whatsapp/rules/switch` with body `{ step: "draft" }`, `{ step: "replay" }`,
    `{ step: "approve" }` or `{ step: "undo" }`:
    - **draft**: stores `bot_rules/draft`
    - **replay**: 40 recent patient chats, old vs draft (dry-run), returns rows
      `{ question, oldReply, newReply, mark: "same"|"better"|"check" }`. "better" means old handed
      off and new answered. Runs in chunks of 10 per call (the page drives it), like `scanStep`.
    - **approve**: copies the draft to current through `saveRules`, then sets `botRulesLive: true`
      and `botRulesSwitchedAtMs`
    - **undo**: allowed within 30 days; sets `botRulesLive: false`

- [ ] **Step 1: Write failing tests:**
  - On a fixture with brief.tone `"formal"`, coaching holding an offer and a never-say line, and a
    layer with 3 rules + 2 handoff lines:
    - tone is `formal`
    - the offer is carried with `endsOn` from `offersUntil`
    - the handoff lines are not in `rules.handoffWhen` and appear in `flags`
  - `offersUntil` in the past → flag `"offer_already_ended"`.
  - Undo after 31 days → 409.
- [ ] **Step 2: Run `npm run test:bot-rules-migrate`.** Expected: FAIL.
- [ ] **Step 3: Implement.** `splitCoaching` uses `claudeJson` in the route and a fake in the test.
- [ ] **Step 4: Run.** Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Bot rules: per-clinic switch-over with replay and 30-day undo"`

### Task 10: The pages

**Files:**
- Create: `src/components/whatsapp/rules/BotRulesPage.tsx`, `RuleBox.tsx`, `OffersBox.tsx`, `SuggestionCards.tsx`, `SlangList.tsx`, `SwitchWizard.tsx`
- Modify: `src/components/whatsapp/WhatsAppSettingsTab.tsx` (live clinics: show `BotRulesPage` instead of the Clinic/Replies/Brief steps and hide `ProSetup`; non-live: show a "Move to the new rules page" card that opens `SwitchWizard`), `src/components/ai/BotMissesPanel.tsx` (Patients / Not patients sections), the `/chats` layout tab badge (open card count)

**Behaviour:**
- Clinic facts and Ready replies reuse today's editors unchanged.
- Each box shows its count against its limit.
- Save shows the clash list with "Fix" and "Save anyway".
- Cards are `Approve / Edit / Reject`, with quotes under each card. Question cards show the answer buttons.
- The wizard runs: draft (with `flags` listed in plain words) → replay table → Approve.
- Follow the design memories: Cairo font, accent as a fill, `PageHeader`, simple wording for seniors.
- Every string goes in Arabic and English.

- [ ] **Step 1: Start the preview** (`preview_start`) against the local emulators, sign in as the
  seeded test owner, and open `/chats/bot`.
- [ ] **Step 2: Check a non-switched clinic.** Expected: today's page, unchanged, plus the "Move" card.
- [ ] **Step 3: Run the wizard with a fake model** (`BOT_LEARNING_FAKE=1` in the emulator env).
  Approve, then check the page shows 7 boxes. Then approve a card and check the box count goes up.
  Delete a slang entry and check it is gone after a reload.
- [ ] **Step 4: Check the misses tab.** Expected: two sections, with not-patient rows under "Not patients".
- [ ] **Step 5: Run** `npx tsc --noEmit` and `npm run lint`. Expected: clean.
- [ ] **Step 6: Take screenshots** (Playwright, scale 2) of the rules page, a card and the replay table for the owner.
- [ ] **Step 7: Commit** `git commit -m "Bot rules page, suggestion cards, slang list, switch wizard, misses split"`

### Task 11: Probes, full check, hand to the owner

- [ ] **Step 1: Run every bot test script**, old and new (`npm run test:pro-* test:bot-* test:brief`). Expected: all pass.
- [ ] **Step 2: Probe on Haiku with `ANTHROPIC_KEY_TESTING`.** Dry-run, `play_*` ids, against a test
  clinic with the rules live. Check:
  - `"س٦ التلات"` books Tuesday 18:00
  - `"بالطريق"` gets the arriving line
  - `"فيه فرع في المنيا؟"` gets the address and a booking offer, with no hand-off
  - a reply that would say a never-say phrase comes back trimmed
- [ ] **Step 3: Push** the branch with `git push -u origin claude/bot-rules-design` and wait for GitHub green.
- [ ] **Step 4: Ask the owner for a yes to merge** (a bot change is sensitive). Merging changes nothing
  for any clinic until its owner taps Approve. The first switch is the owner's own clinic, then Asnany.
- [ ] **Step 5: After the merge,** check the first Saturday 03:00 UTC run in `ai_usage_log`
  (`feature: "bot_learning"`) and the `bot_suggestions` count.
