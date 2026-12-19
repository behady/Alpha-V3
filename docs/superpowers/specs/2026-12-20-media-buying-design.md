# Media buying: the system runs each clinic's Meta ads (experiment engine)

Date: 2026-12-20 · Revision 2 (rebuilt around the experiment engine after the research report
`docs/research/2026-12-20-meta-ads-research.md`).

Owner's words, in order: "I want the system to manage the media buying for the connected page, with modes of work
and settings" → "write plan for both" (manage + make ads) → "gemini write the arabic ad text not claude" → "lets
give it ads management" → "it shouldn't be a fixed rule… make deep research first" → "update the design around the
experiment engine".

## Decisions taken with the owner

- **The system runs ads.** Reverses 2026-09-09 ("Alpha never runs ads"). Each clinic still owns its ad account and
  card; it shares the ad account with Alpha's business (1135213139685152), assigned to system user Ahmed Tarek.
- **Manage and make ads**, both in scope.
- **AI split:** Claude = buying decisions, experiment reading, reports. Gemini = Arabic ad text (Egyptian
  dialect), filming scripts, offer designs and pictures.
- **No fixed rules.** Everything the research calls a "rule" is a **starting value** the system tunes per clinic.
- **New ads always need a human Launch**, in every mode.
- **Grant `ads_management`** to the app and the token.

## What success looks like

After a month a clinic owner can open one page and read, in plain Arabic: "for your clinic, **patient-review
videos about implants** bring a booking for **140 EGP**, offer pictures for **310 EGP**; the system moved the money
there, stopped two weak ads, and is testing two new ideas this week." The monthly cap was never crossed, and every
change has a reason and an Undo.

---

## 1. The core idea: an experiment engine

The system is not a rulebook. It runs a **continuous loop**, per clinic:

```
   ideas ──► make ads ──► run ──► measure real bookings ──► learn what won ──► next ideas
     ▲                                                                            │
     └────────────────────────────────────────────────────────────────────────────┘
```

**Every ad carries labels** that describe the idea, so the system can learn which *kind* of ad works, not only which
single ad:

| Label | Examples |
|---|---|
| angle | dentist trust, patient review, fear/pain, specific problem, offer/price, education |
| format | short video, photo, offer design, carousel |
| person | the dentist, a patient, none |
| opening | the first 3 seconds / first line (question, result, problem, price) |
| service | implants, braces, whitening, checkup… |
| destination | WhatsApp, Messenger, lead form |

Labels come from the wizard when the ad is made in the system; for ads the clinic made in Meta, Claude proposes
labels once and a person confirms.

**Two lanes, always:**
- **Proving lane:** new ideas, small fixed budget each (default 15% of the daily budget, tunable), so every idea
  gets a fair, equal chance.
- **Winning lane:** proven ads, one shared budget Meta divides (the rest of the budget).

An ad moves from Proving to Winning when it beats the clinic's target cost per booking with enough evidence
(section 3). A winner that fatigues is retired and its idea goes back to the idea pool with a "needs fresh
version" note.

**The clinic's playbook** (`ads_playbook/{clinicId}`): a living record Claude reads before every decision and
updates after every judgement. It holds what won and lost for this clinic, per label, with numbers, plus the
current tuned values (section 4). The owner can read it in plain Arabic.

## 2. Modes (per clinic)

| Mode | What happens |
|---|---|
| **Off** (default) | Nothing changes. Spend is read nightly, as today. |
| **Advisor** | Every morning a list of suggested moves (budget, pause, promote to Winning, new ideas to make). Each needs Approve, or Approve all. Unapproved suggestions expire at night. |
| **Autopilot** | Budget moves, pauses and promotions happen by themselves; a WhatsApp note says what and why. New ads still need a human Launch. |

Page: **Marketing → Ads** (permission `marketing.ads`, Owner/Admin always pass). Sections: overview, ideas board,
running ads by lane, playbook, settings, history with Undo, the red **Stop all ads** button.

## 3. Measuring: real bookings, judged with patience

**The join** (our edge; Meta does not have it): ad → chat (bot already records `ad` / `ctwa_clid`,
`adReferral.ts`; Messenger `referral` on the first FB/IG message is added) or lead form (`ad_id` on Meta leads) →
patient → appointment → arrived → money in the ledger.

Per ad, per label, per day: spend, chats, **reply speed**, bookings, arrivals, money in, cost per booking, cost per
arrival, return. Pure module `src/lib/ads/scoring.ts`, snapshot `ad_scores/{clinicId}__{day}`.

**Judging (starting values, tunable):**
- **Not judged yet** until spend reaches 2× the target cost per booking, or the ad is younger than 3 days.
- **Weak:** spent 3× target with no booking, or clearly worse than the lane's average over 7 days.
- **Winner:** under target for 5+ days with at least 2 bookings.
- **Late bookings count:** a booking up to 7 days after the click is credited to the ad. Never judge on one day.
- **By label too:** with few bookings per ad, the system also pools results by label (e.g. all "patient review"
  ads) so it learns faster; Claude uses both.

Meta itself is told to optimise for **conversations** (it needs volume); the system moves money by **cost per real
booking**. Where Meta allows it (Messenger), Conversions API events teach Meta bookings too.

## 4. Tuned values (start → learned)

Each clinic starts with these research-based values and the system adjusts them from its own results:

| Value | Start | Tuned by |
|---|---|---|
| Judge after spend | 2× target | how late this clinic's bookings arrive |
| Weak at spend | 3× target | same |
| Budget step for winners | +15% every 3 days | whether past steps kept the cost steady |
| Proving lane share | 15% | how often new ideas win |
| Fatigue | 7-day frequency > 3 and clicks −20% week on week | when this clinic's winners actually started to fade |
| Area radius | 8 km | reach saturation (cost rising while clicks hold) |

Claude proposes a change to a tuned value with evidence; in Advisor a person approves it, in Autopilot it applies
within hard limits (the guard, section 6).

## 5. Making ads: Gemini, with a human Launch

**Ideas board.** Each week Claude reads the playbook and proposes 2–4 next ideas ("patient review, implants, opening
on the fear of pain"), weighted to what is winning plus one untested angle. The clinic can add its own idea.

**From idea to ad (wizard):**
1. Pick an idea from the board (or a service + offer).
2. Material:
   - **Video ideas** (dentist, patient): Gemini writes a 20–30 second **filming script** in Egyptian Arabic with
     3 different openings; the clinic films and uploads. Patient videos need the **consent tick** (written consent
     on file) before upload.
   - **Offer design / picture**: Gemini makes 3 options in the clinic's colours and logo.
3. Text: Gemini writes 3 primary texts + headlines, each with a different opening.
4. **Rules check (code, before Launch):** 18+ for cosmetic services; banned wording (pointing at the viewer's
   problem, promises, "guaranteed", unproven medical claims); consent present for patient media; no before/after
   unless the clinic confirms it is allowed.
5. Destination (WhatsApp / Messenger / lead form, from what the clinic has connected), area, daily budget.
6. Preview → **Launch** (human). Created paused, then turned on, so a mid-way failure leaves nothing running.
   It enters the Proving lane with its labels.

Gemini credit line `ads_creative`; no Gemini test calls without asking the owner.

## 6. Deciding: Claude, behind a code guard

Morning cron (after the nightly spend pull):

1. Fresh insights per ad / ad set (extends `metaSpendServer.ts` below account level).
2. Scores (section 3), fatigue signals, reach.
3. **Claude** gets scores, the playbook, settings and its last 14 days of decisions, and returns structured moves
   (tool call): `raise | lower | pause | resume | promote | retire | widen_area | tune_value | propose_idea`,
   each with a one-line Arabic reason and the evidence.
4. **Guard (code, not AI)** drops any move that: crosses the monthly or daily cap; changes a budget more than the
   daily limit (default ±20%); touches an ad set the clinic did not give the system; undoes a human action from
   the last 48 h; falls in quiet hours; tunes a value outside its hard limits.
5. Advisor → suggestions. Autopilot → applied via the Marketing API, logged in `ad_actions/{id}` with before/after
   and an **Undo**.
6. The playbook is updated with what was learned.

**Daily-cap safety without AI:** a 30-minute check pauses every managed ad set if today's spend reaches the daily
cap.

## 7. Settings (per clinic)

Monthly cap, daily cap, target cost per booking, services to advertise, offers, area centre (map pin) and starting
radius, age range, quiet hours, which existing campaigns the system may manage, mode. Caps and limits are enforced
in code before every Meta call.

## 8. Reports: Claude

Weekly (Saturday, beside the WhatsApp weekly report) and on demand, in plain Arabic: spent, bookings, arrivals,
money in, cost per booking **by angle and by service**, what was tested and what won, what the system changed and
how it turned out, reply speed on ad chats, the ideas for next week. A short version goes to the owner's WhatsApp.

## 8b. Learn from outside: own page and competitors

Owner 2026-12-20: "the ai also should check the page content and engagement and do a competitor comparison and
learn from them".

**Own page.** Nightly, the clinic page's posts and reels with reach, reactions, comments, shares and video watch
time (needs `pages_read_engagement` + `read_insights` on the token). Posts are labelled like ads (angle, format,
person, opening). Claude reads which **free** posts people engage with most and adds those ideas to the ideas board
(a post that does well organically is a cheap test of an ad idea). The playbook records it.

**Competitors.** Meta's Ad Library API does **not** return ordinary commercial ads for Egypt (only political /
social-issue ads, or ads shown in the EU), and reading other pages' posts needs Meta's "Page Public Content
Access", which small apps rarely get. So the system does not scrape. Instead:
- The clinic keeps a **competitor list** (name, page link, area).
- Staff (or the owner) save competitor ads from the public Ad Library website: the link and/or a screenshot, into
  **Marketing → Ads → Competitors**. A shortcut opens the Ad Library search for each competitor.
- **Gemini** reads each saved ad (picture/video frame + text) and extracts: service, offer and price, angle,
  format, person, opening, how long it has been running (long-running = probably working).
- **Claude** compares weekly: what competitors push that we don't, price positioning, angles we have not tested,
  and proposes 1–2 "inspired by" ideas to the ideas board. Never copies their material.
- If Meta later grants Page Public Content Access, the saving step becomes automatic.

Data: `ad_competitors/{clinicId}__{id}`, `competitor_ads/{id}`, `page_posts/{clinicId}__{postId}` (server-only).

## 9. Data

Top-level, server-only rules, read by browsers only through API routes (never under `clinics/{id}/*`, the wildcard
grant):
`ads_settings/{clinicId}` · `ads_playbook/{clinicId}` · `ad_labels/{adId}` · `ad_scores/{clinicId}__{day}` ·
`ad_suggestions/{clinicId}__{day}` · `ad_actions/{id}` · `ad_ideas/{id}` · `ad_drafts/{id}` ·
`meta_ad_accounts` (exists; add `managed`).

## 10. One-time setup (owner)

1. App → add **ads_management** → regenerate the Ahmed Tarek token with it → paste in Super Admin → Meta key.
2. Per clinic: share the ad account with Alpha's business → assign to Ahmed Tarek with "Manage campaigns".
3. Superadmin → Ad accounts → connect to the clinic (exists) → the clinic picks a mode.

**First real run: Alpha Dental** (the owner's own clinic, SmtW6r6jKaFhfRWYcxsG). Its ad account belongs to Alpha's own
business, so `ads_management` should work without App Review there. Other clinics (Asnany next) may need Meta App
Review, because their ad accounts belong to another business.

## 11. Build order

1. **Measure:** permission + token, ad-level insights, Messenger referral, the join, scoring, labels, the
   overview page. (Read-only: nothing changes on Meta.)
2. **Advisor:** Claude moves + guard + suggestions + Approve + Undo + Stop all + playbook.
3. **Autopilot:** applying moves, the 30-minute cap check, WhatsApp notes, value tuning.
4. **Make ads:** ideas board, Gemini scripts/text/designs, rules check, create paused → Launch.
5. **Reports:** weekly + on demand.
6. **Learn from outside:** own page posts + engagement, competitor list, saved competitor ads read by Gemini, weekly
   comparison by Claude feeding the ideas board.

Every push touches money → SENSITIVE: owner's yes for each part. First real run: **Alpha Dental (the owner’s own clinic) in Advisor for at least
a week** before Autopilot.

## 12. Testing

- Pure modules with unit tests (no Meta, no AI): scoring, judging, label pooling, guard, rules check, value tuning,
  Messenger referral parsing.
- One Marketing API client module with a fake for tests.
- Claude's moves tested with recorded inputs: the guard must reject every unsafe move whatever the AI says.

## 13. Professional, later

- Hook tests: same video, 3–5 different openings, the system keeps the winner.
- Lookalike audiences from patients who paid; exclude current patients.
- Conversions API on, so Meta also learns bookings where it can.
- Hour-of-day budgets (more when the desk/bot converts best).
- Ramadan and Eid plans from the clinic's own past seasons.
- Anonymous comparison across clinics to give new clinics better starting values.
