# WhatsApp bot: one rules page, learning that suggests, fewer hand-offs

Status: design approved in chat 2026-12-18, waiting for the owner's review of this document.
Next project after this one: the weekly Reports tab (separate spec).

## Why

The owner's words: the bot "keeps growing, keeps getting confused, doesn't fully restrict to rules",
and "doesn't understand some common slang". Also: "assigning to reception is so lame — users want it
minimum".

What a live Pro clinic showed on 2026-12-17:

- Instructions live in five places — Ready answers (`botFacts`), the brief (`botBrief`), the coaching
  box (`botCoaching`), the scripts (`botScripts`) and the learned Pro layer (`pro_layers/v{n}`). They
  disagree: the brief says "formal", the learned layer says "warm Egyptian dialect".
- An offer that ended on 2026-11-29 was still being pushed, because its text sat in the coaching box,
  where `offersUntil` does not reach.
- The learner wrote rules for six questions it had itself put to the owner and that were still open.
- The learner saved a branch the clinic does not have, taken from a patient's wish ("I'd love a branch
  in X").
- Of ~330 recent bot misses at two clinics, about half were not patients (sales, job seekers, labs,
  ads). Most real patient misses were everyday phrases handed to the desk: times and days ("س٦",
  "التلات الساعة ٧ مش الاربع", "خلاص يبقا الساعه 7"), arrival ("بالطريق", "انا جاى"), and
  "is there a branch near me / it's far".

## Owner decisions

1. Learning **suggests**; nothing changes the bot's rules until the owner approves — except slang.
2. **Slang learns by itself** (it only helps understanding; it never adds facts or prices).
3. **One rules page** replaces the five places.
4. Clinics move **one at a time**, each owner approving its merged page.
5. **Hand-offs to the desk as few as possible.** Only real safety cases go to a person.

## 1. The Bot rules page

One page on WhatsApp → Auto-reply, replacing the Clinic / Replies / Brief steps, the coaching box
and the Teach Pro page. Seven boxes:

| Box | Holds | Limit | Stored in |
|---|---|---|---|
| Clinic facts | address + map, hours, payment, instalments, branches, consultation … | existing caps | `settings/whatsapp.botFacts` (unchanged) |
| Offers | per offer: text, optional price, **end date**, optional welcome messages | 5 offers | `bot_rules/current.offers` |
| Ready replies | trigger words → exact reply | existing caps | `settings/whatsapp.botScripts` (unchanged) |
| Always do | short lines | 15 × 200 chars | `bot_rules/current.alwaysDo` |
| Never say | exact phrases | 20 × 120 chars | `bot_rules/current.neverSay` |
| Send to team when | short lines | 10 × 200 chars | `bot_rules/current.handoffWhen` |
| Tone | `warm` (Egyptian dialect) or `formal` | one choice | `bot_rules/current.tone` |

Facts and replies stay where they are on purpose: many code paths (`quickAnswers`, `factLines`,
`matchScript`) already read them, and moving them buys nothing.

**Offers end by themselves.** `activeOffers(rules, today)` returns only offers whose `endsOn` ≥ today
(Cairo date). Everything that used `botFacts.offers` / `offersUntil` reads `activeOffersText()`
instead once the clinic is switched. An offer's welcome messages (a campaign intro sent as separate
bubbles) belong to the offer and stop with it.

**Clash check on Save.** One cheap model call reads the seven boxes and returns a list of clashes
("Tone is formal but Always-do asks for dialect"; "Never say forbids X but a Ready reply says X").
Clashes are shown; the owner fixes them or taps "save anyway". The call failing never blocks saving.

**Versions.** Every save writes `bot_rules_versions/v{n}` (the whole doc + who + when). "Go back to
the last version" restores it. Keep the last 20.

**Rule order in the prompt**, written once and the same for both brains: fixed safety rulebook →
Tone → Never say → Send to team when → Always do → facts / active offers → the turn.

## 2. Learning that suggests (approval cards)

A weekly learner (and the owner's "Read new chats" button) reads the week's chats, bot misses and 👎
feedback, after dropping non-patients (§6). It writes up to **10 cards** per clinic per week to
`clinics/{id}/bot_suggestions/{id}`:

```
{ kind: "fact" | "rule" | "never_say" | "handoff_answer" | "question",
  box: "facts.<key>" | "alwaysDo" | "neverSay" | "handoffWhen" | "replies",
  text, answers?: string[]  // for "question": 2–4 suggested answers as buttons
  proof: [{ chatId, quote }] // 1–3, quotes ≤ 160 chars
  clashesWith?: string       // an existing line it contradicts
  status: "open" | "approved" | "edited" | "rejected",
  fingerprint, createdAt, decidedAt?, decidedBy? }
```

Hard limits on the learner, enforced in code, not only in its prompt:

- A **fact** card must quote a staff or owner message as proof. A card whose only proof is patient
  text is dropped. (This kills "the patient wished for a branch, so we have one".)
- It never answers its own questions; a question stays a `question` card until the owner taps one.
- A line that contradicts an existing rule is a card with `clashesWith` set, asking which one wins —
  never a silent overwrite.
- Rejected fingerprints are kept, and the same card is not offered again.
- Approving into a full box asks which line to replace.
- Card text passes the existing layer sanitiser (no prices, no medicines, no bare numbers in rules).

**Hand-off cards (fewer desk hand-offs).** The learner groups the week's hand-offs by topic, and the
top three become `handoff_answer` cards: "14 chats went to the team about X. Add an answer?" Each card
has a drafted answer for the right box.

Where it shows: a "Suggestions" section at the top of the Bot rules page, with a count badge on the
Auto-reply tab.

The learner reuses the scan machinery in `src/lib/botPro/onboarding/` (chunked reading, JSON coercion,
lock), pointed at the new outputs. It runs on Claude Haiku, behind its own key name
(`ANTHROPIC_KEY_LEARNING`, falling back to `ANTHROPIC_API_KEY`), with usage logged under feature
`bot_learning`.

## 3. Slang that learns by itself

- **Shared list** `system_config/bot_slang`: `{ entries: [{ phrase, meaning, clinics, firstSeen }] }`.
  It starts from a hand-built seed of about 60 Egyptian phrases (times, days, arrival, yes/no,
  "near / far"), drawn from the misses and reviewed by the owner once.
- **Clinic list** `clinics/{id}/bot_slang/current`: phrases learned at that clinic, plus `removed[]`,
  the entries the owner deleted.
- The weekly learner proposes slang from chats where the meaning is clear from context. Entries are
  sanitised in code: phrase ≤ 30 chars, meaning ≤ 60 chars, no prices, no medicine names, no phone
  numbers. They are added **without approval**. A phrase seen at 2 or more clinics is promoted to the
  shared list.
- The owner sees both lists on the rules page and can delete an entry; a deleted entry never comes
  back for that clinic.
- In the prompt, the glossary is one compact block (shared list first, cap 120 entries, the most-used
  first). The shared part goes in the fixed rulebook, since it changes about weekly; the clinic part
  goes in the clinic layer.
- **Code, not only the prompt**, for the patterns that recur: `س٦` / `الساعه ٦ ونص` / `بالليل` time
  forms join `spokenPick` / `slotPreference` parsing, and day short forms (`التلات`, `الحد`) join
  `dayWords`.

## 4. Checks on every reply before it is sent

A shared `ruleCheck(reply, rules, today)` → `violations[]`, used by both brains (the Pro `checks.ts`
and the standard `aiReply.ts` guard path):

- a **Never say** phrase (Arabic-normalised match, via the existing `normalizeNeverSay`)
- the text or price of an **ended offer**
- a dentist name when names are hidden

On a violation: **one rewrite** with the broken rule named. If it is still broken, **drop the
sentences that break the rule** and send the rest. Hand off only if nothing meaningful is left. Every
catch goes to `ai_debug` as `ruleCatch: { rule, action: "rewrote" | "trimmed" | "handed_off" }`.

Tone cannot be checked in code; it is enforced by its place in the prompt order.

## 5. Fewer hand-offs

- **Safety stays with a person** (fixed in code, not editable): medical danger signs and phrase-triage
  hits, an angry complaint, an explicit ask for a person, opt-out, a claimed staff identity.
- **"On my way"** (`بالطريق`, `انا جاى`, `ورا معادي علطول` …) becomes a `quickAnswers` intent
  `arriving`: a short warm reply plus a desk notification (not a hand-off).
- **Location**: the prompt gets the clinic's branch list and an explicit rule. If the patient is far or
  asks about an area with no branch, say kindly where we are, give the map, and offer the booking.
  Never hand off.
- **Send to team when** starts empty for switched clinics. Learned hand-off lines are not carried over
  automatically; they appear as cards the owner can re-approve.
- The weekly hand-off cards (§2) turn common hand-offs into answers.

## 6. Bot misses: patients vs not patients

Each miss gets `audience: "patient" | "not_patient"`. The weekly learner tags untagged misses in one
batched call (sales, job seekers, labs, ads, media → `not_patient`). `isCannedAdGreeting` and a short
keyword list tag the obvious ones at write time. The Bot misses tab shows two sections, Patients
(default) and Not patients. Untagged misses show under Patients.

## 7. Switch-over, one clinic at a time

`settings/whatsapp.botRulesLive` (default `false`). While it is false, the clinic runs exactly today's
code.

1. On the old Auto-reply page, the button **"Move to the new rules page"** builds a draft:
   - **brief** → `tone`, `neverSay`, `handoffWhen`
   - **live Pro layer** → `alwaysDo`, `neverSay`, `handoffWhen`
   - **coaching** free text, split by one model call into offers (with the end date from `offersUntil`,
     or today + 30 days and flagged for the owner), `alwaysDo` and `neverSay`
   - `botFacts.offers` → the first offer
   - Lines over a box's limit are listed for the owner, never silently dropped.
2. **Replay:** 40 of the clinic's recent patient chats are run old vs new (the existing `botPro/replay`
   machinery, dry-run, no messages sent) and shown side by side. Each row is marked "same", "better
   (answered instead of hand-off)" or "check this".
3. The owner taps **Approve** → `botRulesLive = true`. Both brains now read `bot_rules/current`. They
   ignore `botBrief`, `botCoaching` and the Pro layer, and offers come from `activeOffers`.
4. The old fields are left untouched. **Undo** within 30 days sets `botRulesLive = false`.
5. For switched clinics, Teach Pro is hidden. Its scan code lives on in the learner.

## Files (expected)

- New: `src/lib/bot/rules/{types,store,activeOffers,ruleCheck,clashCheck,migrateDraft}.ts`,
  `src/lib/bot/slang/{store,sanitize,glossary}.ts`, `src/lib/bot/learn/{weekly,cards,handoffTopics}.ts`
- New UI: `src/components/whatsapp/rules/*` (page, boxes, suggestion cards, slang list, switch-over
  wizard with the replay table)
- New routes: `/api/whatsapp/rules` (save + clash check), `/api/whatsapp/rules/suggestions`
  (approve/edit/reject), `/api/whatsapp/rules/switch` (draft, replay, approve, undo),
  `/api/cron/bot-weekly` (fans out one call per clinic)
- Changed: `botPrompt.ts` + `proPrompt.ts` (one rule order, glossary block), `aiReply.ts` + `botPro/checks.ts`
  (call `ruleCheck`), `quickAnswers.ts` (`arriving`), `dayWords.ts` / `spokenPick.ts` (slang time forms),
  `respond.ts` + `proContext.ts` (read `bot_rules` when `botRulesLive`), misses writer + Bot misses tab,
  `firestore.rules` (the new collections: clinic staff read; writes through the API only)
- Cron: one weekly entry in `vercel.json` (daily/weekly only; no unknown keys).

## Testing

- Unit tests (`npm run test:*`, no network): `activeOffers` around the end date in Cairo time; `ruleCheck` +
  trim; the learner's code-side limits (fact without staff proof dropped, rejected fingerprint not
  reoffered); the slang sanitiser; `migrateDraft` on fixture settings; the `arriving` intent and its traps
  (`انا جاى بكره` is a booking, not arrival).
- Prompt probes on the cheap model only (`ANTHROPIC_KEY_TESTING`, Haiku), with dry-run `play_*` ids:
  the slang phrases above, far-away patients, a Never-say phrase being trimmed.
- No Google/Gemini calls in tests. Fixtures are invented: no real patient text in the repo (it is public).
- Before any clinic switches: the replay table in step 7 is the acceptance check. The first switches are
  the demo clinic (dry-run only — its WhatsApp line is live) and then the owner's own clinic.

## Rollout

Built on its own branch, GitHub green, then merged. It is a bot change, so the owner says yes before
the push. Nothing changes for any clinic until its owner taps Approve.

## Not in this project

- The weekly Reports tab (next spec). It will share the weekly cron and the `audience` tag.
- Splitting the bot's API keys per feature (the owner said "later").
