# Media buying — the system runs each clinic's Meta ads

Date: 2026-12-20 · Owner request: "I want the system to manage the media buying for the connected page, with modes
of work and settings" → "write plan for both" (manage existing ads AND make new ones).

## Decisions taken with the owner

- **The system runs ads.** This reverses the 2026-09-09 decision ("Alpha never runs or pays for ads"). Each clinic
  still owns its ad account and its card; the clinic shares the ad account with Alpha's business
  (1135213139685152) and it is assigned to system user "Ahmed Tarek", exactly like pages today.
- **Both halves are in scope:** manage existing ads, and make new ads.
- **AI split:** Claude = buying decisions + reports. Gemini = Arabic ad text (Egyptian dialect) + ad pictures.
- **New ads always need a human Approve**, in every mode.
- **Grant `ads_management`** to the app and the system-user token.
- A "professional, later" list is kept at the end — not built now.

## What success looks like

A clinic owner turns on Autopilot, sets "max 6,000 EGP a month, target 150 EGP per booking", and from then on the
spend goes to the ads that bring **real bookings and paid visits** (our data), weak ads stop by themselves, the
monthly cap is never crossed, and every change has a reason and an Undo.

## 1. Modes (per clinic)

| Mode | What happens |
|---|---|
| **Off** (default) | Nothing changes. Spend is still read nightly, as today. |
| **Advisor** | Every morning a list of suggested changes; each needs **Approve** (or Approve all). Unapproved suggestions expire at night. |
| **Autopilot** | The changes are made by themselves; a WhatsApp note to the owner number says what changed and why. |

Mode, settings and the Stop button sit in one new page: **Marketing → Ads** (permission `marketing.ads`,
Owner/Admin always pass).

## 2. Settings (per clinic)

- Monthly cap and daily cap (EGP). **Enforced in code before every Meta call**, never trusted to the AI.
- Max change per day per ad set (default ±20% of budget).
- Target cost per booking (EGP).
- Services to advertise + the current offer (reuses the Bot rules offers where present).
- Area: radius around the clinic's map pin; age range.
- Quiet hours for changes (none at night by default).
- Only touch campaigns the system made **or** the clinic ticked "let the system manage" — never a campaign it was
  not given.
- **Stop all ads** button: pauses every managed campaign at once, works in every mode.

## 3. The judge: cost per real booking

Meta only reports messages/clicks/leads. The system joins Meta's numbers to our own:

- ad → conversation (`ad` / `ctwa_clid` already recorded by the bot, `adReferral.ts`), Messenger referrals (new,
  `referral` on the first FB/IG message), lead forms (`meta_pages` leads with `ad_id`)
- conversation/lead → patient → appointment → arrived → ledger money.

Per ad and per ad set, per day: spend, messages, bookings, arrivals, money in, **cost per booking**, **return**.
Pure module `src/lib/ads/scoring.ts` (tested without Meta), nightly snapshot `ad_scores/{clinicId}__{day}`.
Bookings land days after the click, so a 7-day attribution window and a "too early to judge" flag (spend below
2× target CPB, or ad younger than 3 days) protect new ads from being killed early.

## 4. Managing ads — Claude

Morning cron (after the nightly spend pull):

1. Pull fresh insights for managed campaigns (extends `metaSpendServer.ts` from account level to ad set / ad level).
2. Score (section 3).
3. Claude gets scores + settings + last 14 days of its own decisions, returns a **structured list** (tool call, not
   free text): `{ target, action: raise|lower|pause|resume|keep, amount, reason_ar }`.
4. **Guard (code)**: drops anything over the caps, over the daily change limit, on an unmanaged object, during
   quiet hours, or that undoes a human action from the last 48 h.
5. Advisor → stored as suggestions. Autopilot → applied via the Marketing API, each change logged in
   `ad_actions/{id}` with before/after values and an **Undo** (re-applies "before").

Daily-cap safety even without the AI: a 30-minute check pauses all managed ad sets if today's spend reaches the
daily cap (Meta spends ahead of the budget at times).

Model: Claude (the strongest buying model available at build time, per [[ai-keys-per-feature]] its own key and
credit line `ads_buying`). One call per clinic per day.

## 5. Making ads — Gemini (text + picture), human Approve

Wizard in Marketing → Ads → **New ad**:

1. Pick a service + offer (or type one).
2. Picture: upload a photo/video **or** "make one" → Gemini image model, clinic logo + colours, 3 options.
3. Text: Gemini writes 3 Egyptian-Arabic texts (primary text + headline), checked by code for Meta's dental
   rules (no before/after claims, no "guaranteed", no personal-attribute wording like "do you have bad teeth?").
4. Destination: WhatsApp (click-to-WhatsApp, our bot answers) or Messenger (our bot answers) — chosen from what
   the clinic has connected.
5. Audience: radius around the clinic, age range, Arabic; budget per day (inside the caps).
6. Preview card → **Launch** (human). Created paused, then activated, so a failure mid-way leaves nothing running.

Every made ad is tagged managed. Gemini credit line `ads_creative`. Per the standing rule, **no Gemini test calls
without asking the owner first**.

## 6. Reports — Claude

Weekly (Saturday, next to the WhatsApp weekly report) and on demand: spent, bookings, arrivals, money in, cost per
booking per service, what the AI changed and the result of each change, what it suggests next. Arabic, plain.
Lives in Reports → Marketing → "الإعلانات" and goes to the owner's WhatsApp as a short summary.

## 7. Data

- `ads_settings/{clinicId}` — mode, caps, limits, targets, services, area (server-written via an admin route).
- `meta_ad_accounts` (exists) — add `managed: true` once the clinic opts in.
- `ad_scores/{clinicId}__{day}`, `ad_suggestions/{clinicId}__{day}`, `ad_actions/{id}`, `ad_drafts/{id}`.
- All top-level, server-only rules (same pattern as `meta_ad_spend`); browsers read through API routes.
  Never under `clinics/{id}/*` (the wildcard grant, [[firestore-rules-or-combination-bug]]).

## 8. Setup the owner does (one time)

1. App → add **ads_management** (and `ads_read`, already used for spend) → regenerate the Ahmed Tarek token with
   it → paste in Super Admin → Meta key (the box checks it).
2. Per clinic: the clinic shares its **ad account** with Alpha's business (or Alpha requests access and the clinic
   approves) → assign to Ahmed Tarek with "Manage campaigns".
3. Superadmin → Ad accounts → connect it to the clinic (exists) → the clinic turns on Advisor.

**Risk to check first:** `ads_management` on ad accounts owned by another business may need Meta App Review
(Advanced Access). Asnany will be the first test; if Meta blocks it, App Review is step zero.

## 9. Build order

1. **Read + Advisor** — permission/token, ad-set/ad insights, scoring, Claude suggestions, Approve, Undo, Stop.
2. **Autopilot** — guard, apply, 30-minute daily-cap check, WhatsApp notes.
3. **Ad wizard** — Gemini text + pictures, compliance check, create paused → activate.
4. **Reports** — weekly + on demand.

Each part goes live on its own (branch → GitHub green → owner yes: this is money, so every push is SENSITIVE).

## 10. Testing

- Pure modules (scoring, guard, compliance check, Messenger referral parsing) with unit tests, no Meta, no AI.
- Marketing API calls behind one client module with a fake for tests.
- First real run on **Asnany in Advisor mode** for a week before any Autopilot.

## 11. Professional, later (not built now)

- A/B tests run by the system (two pictures or texts, the loser paused automatically).
- Creative fatigue: notice when an ad's results drop as the same people see it again, ask Gemini for a fresh one.
- Audiences from our own patients: lookalikes of patients who paid, excluding current patients.
- Conversions API on (built, off today) so Meta itself optimises for bookings, not messages.
- Hour-of-day budgets (more when the desk answers fast).
- Seasonal plans (Ramadan, Eid, school holidays) proposed in advance.
- Comparison across clinics (anonymous) to set better default targets.
