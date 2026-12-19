# WhatsApp weekly report: design

**Status:** approved in chat on 2026-12-19, part 1 (layout) and part 2 (build). This file waits for the owner's final OK.

## Purpose
The owner wants a weekly picture of the WhatsApp line:
- how many people wrote and how many booked;
- how many chats the clinic answered and how many it dropped;
- which ads brought chats;
- what people ask about, what worries them, what turns them off;
- 2–3 tips for the coming week.

Success means he opens one tab on Saturday and knows what to fix, without reading 137 chats.

## Owner's decisions (verbatim choices)
- "Never replied" = **the clinic didn't answer**. The patient wrote, and no bot or staff reply came after the patient's last message.
- Delivery = **the tab plus a short alert**.
- Tips = **yes, 2–3**, each backed by real chats.
- Approach = **saved weekly**: built on a schedule, past weeks kept, plus a "Make it now" button.
- Layout and build plan approved as presented (parts 1 and 2).

## Where it lives
- New tab **Reports / التقارير** on the WhatsApp page: route `/chats/reports`, tab key `reports`, sitting before Settings.
- Shown only when the clinic has the `whatsappIntegration` add-on and the viewer is a clinic admin.

## The week
- Saturday 00:00 to Friday 23:59, **Africa/Cairo** time.
- Week id = the Saturday's date, `YYYY-MM-DD`.

## What one report holds
Saved at `clinics/{id}/whatsapp_reports/{weekId}`.

**Counts.** Exact, from data, no AI:
- `chats`: conversations (not `play_*`) with a patient message in the week.
- `booked`: chats whose patient (`patientId`) has an appointment *created* in the week, by any channel.
- `answered`: chats where every patient message in the week was later followed by a bot or staff message.
- `notAnswered`: chats where the patient's last message has no reply after it and is ≥ 2 hours old at build time. The list of their chat ids is kept, up to 50.
- A chat whose last patient message is under 2 hours old counts in neither `answered` nor `notAnswered`.
- The previous week's four numbers, for the change arrows. Read from the previous saved report; empty if none.

**Campaigns:**
- One row per ad, keyed like `adStats`: ad id, else the headline. Each row has chats, booked and the booking rate.
- Plus a "no ad" row.

**AI part (Claude Haiku):**
- `services`: top 5, each `{label, count, chatIds[]}`.
- `worries`: top 5, same shape plus up to 2 `{chatId, quote}`.
- `turnOffs`: top 5, same shape plus up to 2 `{chatId, quote}`.
- `tips`: 2–3, each `{text, chatIds[]}`.

**Bookkeeping:**
- `status`: `building | done | numbers_only | failed`.
- `builtAt`, `model`, `usage {inTok, outTok}`, `chatsRead`.

## Building it
**Cron `/api/automation/whatsapp-report`:**
- Runs **daily at 04:00 UTC**.
- For each active clinic with `whatsappIntegration`, it builds the last finished week if that week's doc is missing or `failed`.
- Saturday is the normal run. The other days are the retry.
- A doc in `done` or `numbers_only` is never rebuilt by the cron, so it is never charged twice.
- A `building` lock older than 10 minutes counts as failed.

**"Make it now":**
- `POST /api/whatsapp/reports?clinicId=`, admin only.
- At most once per clinic per Cairo day, kept on `whatsapp_reports/state.lastManualDay`.
- Builds the **current** week so far, under the current week's id, with `partial: true`.
- The Saturday run later overwrites it with the full week.

**Reading chats:**
- Conversations with `lastMessageAt` in the week, up to 300. Of those, at most 200 are read, newest first.
- The last 40 messages of each are read.
- The AI sees no names or phone numbers. Lines are `patient:` / `clinic:`, with digits runs of 7+ masked.

**AI checks (code, not the model's word):**
- Every quote must appear in its chat's patient lines after `normalize`. If it doesn't, the quote is dropped.
- An item with no remaining proof is dropped.
- Counts are capped at `chatsRead`.
- Tips with a price figure or a drug name are dropped, using the same checks as the learner cards.
- Labels are capped at 60 characters, tips at 200.

**Failure:** if the model fails, the doc saves with `status: numbers_only`, and the tab says the AI part is not ready.

**Cost:** logged to `ai_usage_log` with feature `whatsapp_report`. Expected about $0.10 per clinic per week.

**Model and key:** the same model and key the learner uses (`learningModel()` / `learningModelName()`), so there is no new env var.

## Alert
- After a **scheduled** build reaches `done` or `numbers_only`, `sendClinicPush` goes to the clinic's admins.
- Arabic text: «أسبوع واتساب جاهز: ١٣٧ محادثة، ٢٢ حجز، ٤ من غير رد»; English to match.
- Link: `/chats/reports?week=<weekId>`.
- It respects the clinic's alert preferences.
- No alert for "Make it now".

## The tab
- **Week picker:** saved weeks, newest first.
- **"Make it now"** button, disabled after it's used for the day.
- **Four number cards** with arrows against last week. "Not answered" opens the list of those chats, each linking to `/chats?chat=<id>`.
- **Campaigns** table.
- **Three AI lists:** services, worries, turn-offs. Every quote opens its chat.
- **Tips.**
- **Empty state:** "The first report is built Saturday morning. Press 'Make it now' to see this week so far."
- Arabic first, Cairo font, using the page's existing components.

## Security
- Add `whatsapp_reports` to the `memberMayWrite` exclusion list.
- Rule: `match /whatsapp_reports/{docId} { allow read: if isSuperAdmin() || isClinicAdmin(clinicId); allow write: if false; }`.
- Add it to `MUST_BE_EXCLUDED` in `tests/permissions.test.mts` and to `MCP_SERVER_ONLY_COLLECTIONS`.

## Testing
- Pure tests on made-up chats, no real patient data:
  - week bounds in Cairo time;
  - each of the four counts, including the 2-hour rule and `play_` skipping;
  - campaign rows;
  - the quote check, item dropping and the count cap;
  - the name and phone masking.
- A route test on the Firestore emulator: build saves the doc; a second cron run doesn't rebuild; "Make it now" is limited to once a day; a non-admin gets 403.
- One real Haiku run on a made-up week with `ANTHROPIC_KEY_TESTING`. Nothing is sent to anyone.

## Out of scope
- Ad spend.
- Sending the report on WhatsApp.
- PDF or Excel export.
- Reports for non-admin staff.
- Changing the bot from the report. The bot rules page already does that.
