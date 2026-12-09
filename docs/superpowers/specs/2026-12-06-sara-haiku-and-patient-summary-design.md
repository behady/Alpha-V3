# Sara on Haiku + "summarize this patient" — design

Date: 2026-12-06. Owner asked for both in one plan, in this order.

## Why

- **Cost.** Sara runs on Google `gemini-flash-latest`: ~0.81 EGP a question today, ~1.62 after
  Google's 1 Jan 2027 price rise. The 3 Dec replay of 100 real questions on Claude Haiku cost
  ~0.15 EGP a question, with answers the same or better in 81/100 (17 worse but acceptable, 2 wrong).
- **Patient summary.** On a patient's profile the owner asked Sara "give me summary on this
  profile" and she asked for the name. She is never told which patient is on screen, and her
  `patient_file` tool reads treatment names but not the text written in the notes.

## What the owner decided

1. The summary is for the **dentist**: clinical, read before the patient sits down.
2. It is asked for, never written automatically (no nightly runs, no saved card).
3. It lives in **Sara**, not on a new card: "summarize this profile", «لخصلي الملف ده», or a
   follow-up like "what was done on tooth 36?" all work about the patient on screen.
4. Sara reads note text **only when the person asking may see clinical records** (`access.clinical`).
5. Sara moves to Haiku **first**; the summary builds on it.

## Step 1 — Sara on Claude Haiku

**What changes for people:** nothing visible. Same answers, same buttons, same 1 credit a question.

- **Model:** `claude-haiku-5-5`, key `ANTHROPIC_KEY_SARA` (own key so its spend shows apart in the
  Anthropic console; standing rule: one key per feature).
- **How:** `src/app/api/gemini/route.ts` keeps its loop, prompt and tools exactly as they are. The
  two `model.generateContent({ contents })` calls (and the rescue call) go through one small
  adapter, `src/lib/sara/saraModel.ts`, with the same shape the WhatsApp bot already uses in
  `src/lib/botPro/claudeModel.ts` (Gemini-shaped turns ↔ Claude messages, tool_use/tool_result
  pairing, system prompt cached with `cache_control`). Reuse that file's converters rather than
  copying them; move the shared part into a common module if needed.
- **Google stays as backup:** if Claude errors or times out on a turn, that turn is retried on
  Google once. A switch `SARA_MODEL=claude|gemini` (Vercel env, default `claude`) puts Sara back on
  Google entirely without a code change.
- **Date fix first (required):** line 346 builds `Current local time` with
  `toLocaleString("en-US")` → "12/3/2026", which Haiku read as 12 March in about a third of cases.
  Replace with the weekday spelled out + ISO date + time, and state that the clinic week starts on
  Saturday.
- **Usage log:** the credit log records the Claude model name and tokens, as the bot already does,
  so the cost report keeps working.
- **Tests before live:**
  - unit test of the message conversion (reuse/extend the bot's converter test);
  - re-run the 3 Dec replay kit (`.claude/worktrees/sara-haiku-test-8491ac/sara-test/`) on the
    new adapter with the date fix — the two wrong answers must be gone or explained;
  - the **confirmation cards** (book / move / cancel appointment, record payment) were not covered
    by the 3 Dec test: run each once against the demo clinic on the local emulator and check the
    card appears and the action happens only after "yes";
  - tests use `ANTHROPIC_KEY_TESTING`; no Google test calls without the owner's OK.

## Step 2 — Sara knows the open patient and reads the notes

**What changes for people:** on a patient's profile, Sara answers about *that* patient without being
told the name, and a ready button «لخّص الملف ده» / "Summarize this file" sits in her panel.

- **The widget says what is on screen.** `src/components/AiChatWidget.tsx` already knows the path.
  When it is `/patients/<id>` it sends `onScreen: { patientId }` with each question. Nothing is sent
  on other pages.
- **The route uses it.** When `onScreen.patientId` is present (and the person has
  `access.patients`), the system prompt gets one line: the person is looking at patient «name»'s
  file (id …); "this patient / this file / ده / الملف ده" means that patient; call `patient_file`
  with that id. The route checks the id belongs to the clinic before trusting it.
- **Note text in the file.** `src/lib/sara/patientFile.ts` gains `notes`: the written text of the
  patient's notes, newest first — the `note` field on each `clinical_notes` row (the treatment
  cards) and prescriptions' text — each trimmed to ~300 characters, at most the last 40. Filled
  **only when `sees.clinical` is true**; otherwise left empty and "notes" is named in `leftOut`, so
  Sara says that part is hidden from this person instead of guessing.
- **Dentist-style answer.** The `patient_file` tool description gets a short rule: when asked for a
  summary, answer in this order — medical alerts (allergies, illnesses, medicines), done so far by
  tooth and date, still to do, the important points from the notes, last and next visit. Only what
  is written in the file; no diagnosis, no advice; 5–8 short lines.
- **The ready button.** `src/lib/sara/quickQuestions.ts` gets a `patientSummary` row shown only on
  a patient profile and only to people with `access.patients`; its prompt is "Summarize this
  patient's file" / «لخّصلي ملف المريض ده».
- **Cost:** a normal Sara question, 1 credit. A long file means more reading: ~0.2–0.4 EGP on Haiku.

## Out of scope

- No saved summary card, no automatic or nightly summaries.
- WhatsApp chat text is not added to the summary.
- The Android app is frozen and untouched.

## Safety checks before any push

- Every CI suite green, plus the replay report and the confirmation-card check from Step 1.
- Live clinics: nothing writes patient data; the only behaviour change is which model answers and
  that Sara can read notes the asker can already see on their own screens.
- Push only on the owner's yes, Step 1 and Step 2 asked separately.
- Updates entry drafted for each step and posted only on yes.
