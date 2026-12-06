# Sara on Haiku + "summarize this patient" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sara answers on Claude Haiku (Google as backup), and on a patient's profile she knows the patient on screen and can summarize the file, notes included, for people allowed to see them.

**Architecture:** Sara's route (`src/app/api/gemini/route.ts`) keeps its loop, prompt and tools. A Gemini-SDK look-alike (`src/lib/sara/saraModel.ts`) is swapped in where the route builds its model, talking to Claude and falling back to Google per call. Step 2 adds a pure note collector to the existing `patient_file` answer, one prompt line naming the on-screen patient, and one quick button.

**Tech Stack:** Next.js route handlers, `@anthropic-ai/sdk` ^1.16, `@google/generative-ai`, Firestore Admin, tests with `npx tsx` + `node:assert`.

**Spec:** `docs/superpowers/specs/2026-12-06-sara-haiku-and-patient-summary-design.md`

## Global Constraints

- Model `claude-haiku-5-5`; key `ANTHROPIC_KEY_SARA`; switch `SARA_MODEL=claude|gemini`, default `claude`.
- Google (`gemini-flash-latest`, `GEMINI_API_KEY`) answers a call when Claude fails it; `SARA_MODEL=gemini` uses Google only.
- Tests that call Claude use `ANTHROPIC_KEY_TESTING` only. No Google test calls without the owner's OK.
- 1 credit per Sara question, unchanged. The usage log records the model that actually answered.
- Note text is read only when the asker holds `access.clinical`; otherwise "notes" goes in `leftOut`.
- Notes: newest first, each trimmed to 300 characters, at most 40.
- Summary order: medical alerts, done so far (tooth + date), still to do, points from the notes, last and next visit. Only what is in the file; no diagnosis, no advice; 5–8 short lines.
- Quick button: label «لخّص الملف ده» / "Summarize this file"; prompt «لخّصلي ملف المريض ده» / "Summarize this patient's file"; shown only on `/patients/<id>` to people with `access.patients`.
- The repo stores CRLF: edit existing files in place, do not rewrite them with LF.
- Work only in the worktree `C:\Users\PC\Downloads\alpha-clockin-timing`, branch `claude/sara-haiku-patient-summary`. Android untouched. No push: the owner says yes to Step 1 and Step 2 separately.

## Review Focus

1. Claude errors or times out mid-question → that call is answered by Google, the reply still arrives, one credit charged. (Task 2 test `falls back to Google when Claude throws`.)
2. A question with a photo attached → the image reaches Claude as an image block. (Task 2 test `sends an attached image to Claude`.)
3. Brand-new patient with no notes → `notes` is an empty list, not missing, so Sara says nothing is recorded instead of inventing. (Task 5 test `no notes gives an empty list`.)
4. Staff without `access.clinical` asks for a summary → no note text in the file, "notes" named in `leftOut`. (Task 5 test `notes hidden without clinical access`.)
5. `onScreen.patientId` that is malformed, from another clinic or deleted → ignored; Sara behaves as today. (Task 6 tests on `readOnScreen` + route check by `answerPatientFile` returning null.)

---

## STEP 1 — Sara on Claude Haiku

### Task 1: Spell out the date

**Files:**
- Create: `src/lib/sara/cairoNow.ts`
- Modify: `src/app/api/gemini/route.ts:346` (`currentDate`)
- Test: `tests/saraHaiku.test.mts` (new; add `"test:sara-haiku": "npx tsx tests/saraHaiku.test.mts"` to `package.json` and a step to `.github/workflows/ci.yml` next to `test:sara`)

**Interfaces:**
- Produces: `cairoNowLine(now: Date): string`

- [ ] **Step 1: Write the failing test** — `cairoNowLine(new Date("2026-12-03T08:15:00Z"))` contains `"Thursday"`, `"3 December 2026"`, `"2026-12-03"`, `"10:15"`, and `"the clinic week starts on Saturday"`; it does not contain `"12/3"`.
- [ ] **Step 2: Run** `npm run -s test:sara-haiku` → FAIL (module not found).
- [ ] **Step 3: Implement** `cairoNowLine` with `toLocaleString("en-GB", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })` + ISO date from `toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })`; format: `"<long> (today is <iso>, Cairo time; the clinic week starts on Saturday)"`. In the route, `const currentDate = cairoNowLine(new Date());`.
- [ ] **Step 4: Run** the test → PASS; `npx tsc --noEmit -p .` → no errors.
- [ ] **Step 5: Commit** `Sara: spell out today's date (no 12/3 ambiguity)`.

### Task 2: The Claude look-alike with Google backup

**Files:**
- Create: `src/lib/sara/saraModel.ts`
- Modify: `src/lib/botPro/claudeModel.ts` — export `toJsonSchema`; in `toClaudeMessages`, a user part with `inlineData` becomes `{ type: "image", source: { type: "base64", media_type, data } }` (`src/lib/botPro` never builds `inlineData` parts, checked 2026-12-06; `npm run -s test:pro-claude` must stay green)
- Test: `tests/saraHaiku.test.mts`

**Interfaces:**
- Consumes: `toClaudeMessages`, `toJsonSchema` from `src/lib/botPro/claudeModel.ts`.
- Produces:
  ```ts
  export type SaraModelMode = "claude" | "gemini";
  export function saraModelMode(env?: string): SaraModelMode; // "gemini" only for exactly "gemini"
  export function saraGenAI(opts: {
    mode: SaraModelMode;
    geminiKey: string;
    claudeKey?: string;              // ANTHROPIC_KEY_SARA; missing → behaves as "gemini"
    claudeModel?: string;            // default "claude-haiku-5-5"
    anthropic?: { messages: { create(p: unknown): Promise<unknown> } }; // injected in tests
    gemini?: { getGenerativeModel(cfg: unknown): { generateContent(r: unknown): Promise<unknown> } }; // injected in tests
  }): {
    getGenerativeModel(cfg: { model: string; systemInstruction?: string; tools?: unknown }): {
      generateContent(req: { contents: unknown[]; toolConfig?: unknown }): Promise<{ response: SaraResponse }>;
      lastServedModel: string;        // "claude-haiku-5-5" or the Gemini model name
    };
  };
  // SaraResponse: functionCalls(): {name,args}[] | undefined; text(): string;
  // candidates: [{ content: { role: "model", parts, claude? } }]; usageMetadata (Gemini shape).
  ```

- [ ] **Step 1: Write the failing tests** (fake `anthropic` and `gemini` injected):
  - `maps a tool_use reply to functionCalls` — Claude returns text + two `tool_use` blocks → `functionCalls()` has both, in order; `candidates[0].content.claude` is the raw content.
  - `toolConfig NONE sends tool_choice none` — request with `functionCallingConfig.mode: "NONE"` → Claude called with `tool_choice: { type: "none" }`.
  - `caches the stable system part` — system sent as two blocks; first has `cache_control: { type: "ephemeral" }` and no `Current local time` / `AI CREDITS THIS MONTH` lines; second holds them.
  - `falls back to Google when Claude throws` — fake Claude throws → Gemini fake's response returned; `lastServedModel` is the Gemini model.
  - `gemini mode never calls Claude` — `mode: "gemini"` → Claude fake untouched.
  - `sends an attached image to Claude` — a user part `{ inlineData: { data: "QUJD", mimeType: "image/png" } }` → an `image` block with that data.
  - `reports usage in Gemini shape` — `promptTokenCount = input + cache_read + cache_creation`, `candidatesTokenCount = output`, `cachedContentTokenCount = cache_read`.
- [ ] **Step 2: Run** `npm run -s test:sara-haiku` → FAIL.
- [ ] **Step 3: Implement** from `.claude/worktrees/sara-haiku-test-8491ac/sara-test/fakeGenAI.mts` (the 3 Dec kit, already proven on 100 questions), minus its test-only tracing: `max_tokens: 4096`, `thinking: { type: "adaptive" }`, `output_config: { effort: "low" }`, `tool_choice` `auto` (or `none` per toolConfig), last tool gets `cache_control`; client `new Anthropic({ apiKey, maxRetries: 1, timeout: 25_000 })`. Fallback: catch any Claude error, then `gemini.getGenerativeModel(cfg).generateContent(req)` with a Gemini-shaped `contents` (strip the `claude` field from turns).
- [ ] **Step 4: Run** the test → PASS; `npm run -s test:pro-claude` → PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `Sara: Claude look-alike of the Gemini model, Google as backup`.

### Task 3: Wire it into the route

**Files:**
- Modify: `src/app/api/gemini/route.ts:94` (`CHAT_MODEL`), `:341` (`new GoogleGenerativeAI`), `:465` (`createUsageMeter`), the credit-log calls that pass `meter.snapshot()`
- Test: `tests/saraHaiku.test.mts` (pure parts only); route behaviour is checked in Task 4

**Interfaces:**
- Consumes: `saraGenAI`, `saraModelMode` (Task 2), `cairoNowLine` (Task 1).

- [ ] **Step 1: Write the failing test** `saraModelMode`: `undefined`/`""`/`"claude"`/`"CLAUDE"` → `"claude"`; `"gemini"`, `" Gemini "` → `"gemini"`.
- [ ] **Step 2: Run** → FAIL if Task 2 left it unexported; otherwise skip to Step 3.
- [ ] **Step 3: Implement** — `const genAI = saraGenAI({ mode: saraModelMode(process.env.SARA_MODEL), geminiKey: apiKey, claudeKey: process.env.ANTHROPIC_KEY_SARA })`; before each `meter.snapshot()` that is logged, set `meter.model = model.lastServedModel`. Nothing else in the loop changes.
- [ ] **Step 4: Run** every CI step locally (`grep -E "run: (npm run|npx tsc)" .github/workflows/ci.yml`), all green. `npm run build` may fail only on the node_modules junction; Vercel builds clean.
- [ ] **Step 5: Commit** `Sara answers on Claude Haiku (SARA_MODEL=gemini to go back)`.

### Task 4: Prove Step 1 before asking to push (no product code)

- [ ] **Step 1:** Re-run the 3 Dec replay (`.claude/worktrees/sara-haiku-test-8491ac/sara-test/`) pointed at the real `saraGenAI` (replace its `fakeGenAI` import), key `ANTHROPIC_KEY_TESTING`. Expected: ≥ 81/100 same-or-better as before, and S021 / S078 (the two wrong ones) right or explained. Spend ≈ $0.2.
- [ ] **Step 2:** On the local emulator (see memory `local-login-via-emulators`), demo clinic, ask Sara to: book an appointment, move it, cancel it, record a payment. Each must show its confirmation card and change nothing until "yes".
- [ ] **Step 3:** Write the results in 5 lines for the owner; draft the Updates entry (10.x.y, AR/EN); **ask to push Step 1**. Add `ANTHROPIC_KEY_SARA` to Vercel (owner provides or approves the key) before or with the push.

---

## STEP 2 — Sara knows the open patient and reads the notes

### Task 5: Note text in the patient file

**Files:**
- Create: `src/lib/sara/patientNotes.ts`
- Modify: `src/lib/sara/patientFile.ts` (`PatientFile.notes`, `buildPatientFile` args, `patientFileDigest`), `src/lib/sara/answers.server.ts:199-222` (`answerPatientFile` also reads `prescriptions` and `patient_media` by `patientId` when `sees.clinical`)
- Test: `tests/saraOnScreen.test.mts` (new; `"test:sara-on-screen"` in `package.json` + CI step)

**Interfaces:**
- Produces:
  ```ts
  export type NoteLine = { date: string; source: "clinical" | "visit" | "prescription" | "image" | "tooth"; tooth?: string; by?: string; text: string };
  export function collectNoteLines(args: {
    clinicalNotes: readonly Row[];   // text: note; tooth; date; createdByName|doctor
    appointments: readonly Row[];    // text: notes; date
    prescriptions: readonly Row[];   // text: diagnosis + drug names (drugs[].name); date; doctor
    media: readonly Row[];           // text: notes; category; date|uploadedAt
    teethData: unknown;              // patient.teethData[tooth].notes
  }): NoteLine[];                    // newest first (undated last), text ≤ 300 chars, ≤ 40 lines
  // PatientFile gains `notes: NoteLine[]`; digest returns all of them as `notes`.
  ```

- [ ] **Step 1: Write the failing tests:**
  - `collects every kind newest first` — one row of each source → five lines, sorted by date desc, sources as above.
  - `trims and caps` — a 1,000-char note → 300 chars ending "…"; 60 notes → 40 lines, the newest kept.
  - `skips empty text` — blank `note` / whitespace → no line.
  - `no notes gives an empty list` — `buildPatientFile` with nothing → `file.notes` is `[]` and the digest has `notes: []`.
  - `notes hidden without clinical access` — `sees.clinical: false` with clinical notes passed → `notes: []` and `leftOut` contains an entry starting `"notes"`.
- [ ] **Step 2: Run** `npm run -s test:sara-on-screen` → FAIL.
- [ ] **Step 3: Implement** `collectNoteLines`; call it in `buildPatientFile` only when `sees.clinical` (appointment notes also need `sees.appointments`); add `prescriptions` and `media` to `buildPatientFile` args (default `[]`) and to the reads in `answerPatientFile`.
- [ ] **Step 4: Run** this test, `test:sara`, `test:sara-haiku` → PASS; tsc clean.
- [ ] **Step 5: Commit** `Sara's patient file reads the notes (clinical access only)`.

### Task 6: Sara is told which patient is on screen

**Files:**
- Create: `src/lib/sara/onScreen.ts`
- Modify: `src/components/AiChatWidget.tsx:498` (request body), `src/app/api/gemini/route.ts` (read body; one line in `generalInstruction`; `patient_file` description gets the summary rule)
- Test: `tests/saraOnScreen.test.mts`

**Interfaces:**
- Produces:
  ```ts
  export function patientIdFromPath(pathname: string): string | null; // only /patients/<id> exactly
  export function readOnScreen(body: unknown): { patientId: string } | null; // id must match /^[A-Za-z0-9_-]{1,128}$/
  export function onScreenLine(name: string, patientId: string): string;
  export const SUMMARY_RULE: string; // appended to the patient_file description
  ```

- [ ] **Step 1: Write the failing tests:**
  - `patientIdFromPath`: `/patients/abc123` → `"abc123"`; `/patients/abc123/rx`, `/patients`, `/dashboard` → `null`.
  - `readOnScreen`: `{ onScreen: { patientId: "abc123" } }` → ok; `"../x"`, `""`, 200 chars, a number, missing → `null`.
  - `onScreenLine("Ahmed hawash","abc123")` contains the name, the id, `"this patient"`, `"ده"` and `"patient_file"`.
  - `SUMMARY_RULE` names, in order: medical alerts, done, still to do, notes, last and next visit; contains `"no diagnosis"` and `"5–8"`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Widget: add `...(patientIdFromPath(pathname) ? { onScreen: { patientId } } : {})` to the body. Route: `const onScreen = readOnScreen(body)`; if set and `mayPatients`, read `patients/<id>` with the Admin SDK in this clinic; if it exists and is not deleted, append `onScreenLine(name, id)` to `generalInstruction` (never the reception persona); otherwise ignore. Append `SUMMARY_RULE` to the `patient_file` description.
- [ ] **Step 4: Run** tests + tsc → PASS.
- [ ] **Step 5: Commit** `Sara knows the patient on screen and summarizes like a dentist`.

### Task 7: The «لخّص الملف ده» button

**Files:**
- Modify: `src/lib/sara/quickQuestions.ts` (row `patientSummary`, viewer flag `onPatientPage?: boolean`), `src/components/AiChatWidget.tsx:623-624`
- Test: `tests/saraOnScreen.test.mts`

- [ ] **Step 1: Write the failing tests:** with `onPatientPage: true` and `access.patients` → first question is `patientSummary` with the exact AR/EN label and prompt from Global Constraints; with `onPatientPage: false` → absent; without `access.patients` (not admin) → absent.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — row `requires: "access.patients"`, put first when `onPatientPage`; widget passes `onPatientPage: patientIdFromPath(pathname) !== null`.
- [ ] **Step 4: Run** tests + tsc → PASS.
- [ ] **Step 5: Commit** `Sara: one-tap "summarize this file" on a patient profile`.

### Task 8: Prove Step 2 before asking to push (no product code)

- [ ] **Step 1:** Local emulator, demo clinic, a patient with notes, x-ray notes and a prescription: tap «لخّص الملف ده» as Admin → summary in the agreed order, nothing invented. Screenshot.
- [ ] **Step 2:** Same patient as a reception user without `access.clinical` → no note text; Sara says that part is hidden.
- [ ] **Step 3:** All CI steps green; draft the Updates entry; **ask to push Step 2**.
