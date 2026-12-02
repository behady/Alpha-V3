# Marketing analysis — design

**Date:** 2026-12-01 · **Status:** agreed in chat section by section; waiting for the owner's review of this document

## 1. Why

The Marketing page is a content factory (AI captions, calendar, library, playbooks, before/after
cases, design studio). Nobody opened it in the first four days of usage tracking (28 Nov – 1 Dec).
What the owner and his clinics actually need is the opposite direction: **which campaign, ad and
source brought patients and money, how good its leads were, and what to do next month.**

The page becomes a marketing *analysis* page. For every month, every source, every campaign and
every ad it shows how many people came, how far down the road to "paying patient" they got, what
they paid, what the ads cost, and AI-written advice. The patient-recall tools (follow-ups, birthdays,
reviews, referrals) stay.

## 2. What the real data looks like today (read 2026-12-01)

| Clinic | Leads | Patients | Notes |
|---|---|---|---|
| Asnany | 894 (791 Meta ads, 101 WhatsApp) | 601 | ad name on 796 leads, campaign name on 0; 546 patients with no source |
| Alpha Dental | 198 | 144 | ad name on 81 leads; 134 patients with no source |
| DENT INN | 0 | 2,649 | no patient has a source |
| Dr Mahmoud Saad | 0 | 377 | no patient has a source |

Consequences that shape the design:
- **Campaign names never arrive.** The Meta token has no `ads_read`, so Meta silently omits
  `campaign_name`/`ad_name` on lead-form leads; click-to-WhatsApp chats carry only the ad's headline
  and its ad id (`sourceId`). Until an ad account is connected (§7), "campaign" = the ad.
- **Spend is not in the system** except a hand-typed number per channel per month
  (`marketing_settings/spend-YYYY-MM`).
- **Patients rarely have a source**, and patients carry no link to their lead (the link lives on
  the lead as `patientId`, and is often empty). Matching by phone is required.

## 3. Decisions the owner made (2026-12-01)

1. **Remove the AI content creator** and everything that only serves it. **Keep** referrals,
   birthdays, follow-ups (old patients, unfinished treatment, empty chairs) and review requests.
2. **Cost comes from Meta automatically**: each clinic shares its ad account with Alpha, read-only.
   This changes the 2026-09-09 rule "Alpha is a partner on Page + WABA only".
3. **AI writes all the advice**, with a **stronger model than the WhatsApp bot**: Claude, on the
   owner's own Anthropic API key (Max plan includes $100/month of API credit).
4. **Money rule: everything the patient ever paid**, credited to the month the person first arrived.
5. **Patient source:** the desk picks it; **"required" is a clinic switch, off by default**; ad
   names appear in the list automatically; bot, lead and chat patients get their source filled
   automatically.
6. **New permission "See marketing analysis"**: Owner always; anyone else only when the owner
   switches it on for them.
7. **Show patient names** under each ad, with a button to their file and a drop-down of their
   treatments (date, treatment, tooth, dentist, price, paid, remaining). **Charts.**
8. **"Refresh now" once per day.**
9. **Switch off the nightly occasion-reminder job** (`occasionRadarPush`) — approved as part of this
   work.

## 4. Build order

1. **Part A — Source capture** (ships first: every day without it is lost data).
2. **Part B — Analysis engine + the new page + AI advice**, on the data that exists (leads, ad ids
   and names, ledger, hand-typed spend).
3. **Part C — Meta ad-account connection** (real campaign names + daily spend), clinic by clinic.
4. **Part D — Removal** of the content tools and the occasion job.

Each part is committed and reviewed on its own; nothing is pushed without the owner's yes.

## 5. Part A — Source capture

### What the desk sees
- **New patient window** and **booking pop-up → new patient**: "How did you hear about us?" lists
  the clinic's own sources (Settings → Patient sources, as today) **plus one line per recent ad**,
  e.g. «إعلان: تبييض ١٠٠٠» / "Ad: Whitening 1,000 offer".
- **Required switch**: Settings → Patient sources → «اختيار المصدر إجباري للمريض الجديد» /
  "Make 'how did you hear about us' required". Off by default. When on, the two windows above will
  not save a new patient without a source.
- **Phone shortcut**: when the typed phone matches a lead or a WhatsApp chat that came from an ad,
  the source is chosen automatically and shown ("from ad: Whitening offer"). The desk can still
  change it.
- **Patient file → edit** uses the same list (today it has its own hard-coded list at
  `patients/[id]/page.tsx:2346`).

### Automatic sources (no desk step)
| Door | Source written |
|---|---|
| WhatsApp bot registers a patient (`respond.ts`) | "Meta ads" + the chat's ad when the chat started from an ad, else "WhatsApp" |
| Lead converted to patient (`leads.ts`) | the lead's source + its ad |
| Chat → "save as patient" | *(no such door exists — ChatsPanel only links to an existing patient)* |
| Online booking (`api/public/book`) | unchanged (its channel) |

### Data
- `patients.referral` — unchanged meaning (the source label), so every existing report keeps working.
- `patients.referralAd` — **new**, only written when the source is an ad:
  `{ id?: string, name: string, campaignName?: string }`. Never written as `undefined`
  (Firestore rejects it).
- `settings/patient_sources.requireOnNew: boolean` — the switch (absent = off).
- `settings/ad_sources` — **new**, written nightly by the server: `{ ads: [{ id, name, lastSeen }] }`,
  the ads seen in leads/chats in the last 60 days (or live ads once Meta is connected). The desk
  reads this one small document instead of scanning hundreds of leads.
- Existing patients are never edited. They show as "Unknown (before tracking)".

## 6. Part B — The analysis

### Grouping
Month (Cairo) → source → campaign → ad. Non-ad sources stop at source. The month is **the month the
person first arrived** (lead `createdAt`, or patient `createdAt` when there is no lead), and their
money stays credited to that month forever.

### Who counts as one person
- Every lead, except leads marked `duplicateOfLeadId`.
- Every new patient with no matching lead (walk-in, referral, desk-entered) — "came directly".
- A patient with leads from two ads is credited to the **first** one.
- **Already our patient**: a lead whose person was a patient before the lead arrived
  (`isReturningPatient`, or `existingPatientId` with an earlier first visit). Shown on their own line;
  never counted as new, so ads do not take credit for old patients.

### Lead → patient matching (first hit wins)
1. `lead.patientId`.
2. Same phone (`phoneMatchKey`: digits only, last 9) on a patient.
3. Same ad click (`patients.adAttribution.clicks[].sourceId` / `ctwaClid`).

### The ladder (per group)
| Step | Rule |
|---|---|
| New people | as above |
| Talked back | WhatsApp: the person typed at least one message (conversation `adTypedAt`, or lead `questionCount > 0`). Lead form: always (filling the form is the reply) |
| Hot / warm / cold | `staffGrade`, else `aiGrade` |
| Booked | an appointment on/after the arrival date, or lead stage `booked`/`won`, or a bot booking event on the chat (the desk deletes bot appointments — see asnany-campaign-analysis) |
| Came | an attended appointment (`hasAttended`) or any ledger row after arrival |
| Paid | net paid > 0 |
| Money | sum of `ledgerCashValue` over the patient's payment/income rows, all dates up to today |
| Cost | Meta spend for the ad/campaign in that month (§7), else the hand-typed monthly spend per source |
| Cost per lead · cost per paying patient · return | spend ÷ people · spend ÷ paid · money ÷ spend |

### Branches
Follows the branch on screen, like Finance. Spend is clinic-wide (one ad account), so with a single
branch selected the cost columns show "—" with the note "ad cost is for the whole clinic".

### Storage — nightly summaries
- `marketing_analysis/{clinicId}__{YYYY-MM}` — **top-level on purpose** (like `usage_daily`):
  clinic subcollections are readable by every clinic member; top-level collections absent from
  `firestore.rules` are denied to browsers. Served only through the API.
- Holds: totals, per-source/campaign/ad ladders, per-branch splits, the list of patients per ad
  (id, name, arrival date, money) and the AI advice with its `inputHash`.
- Rebuilt nightly for the **last 12 months** (money keeps growing as patients keep paying). Older
  months stay frozen.
- Cron `/api/automation/marketing-analysis` (Vercel, ~02:10 Cairo), per clinic with the add-on on:
  Meta spend pull (§7) → `ad_sources` refresh → rebuild months → AI advice.

### Who sees it
- New permission **`marketing.analysis`** "See marketing analysis" / «عرض تحليل التسويق», in
  `permissionsCatalog.ts`, off for everyone; **Owner and Admin always pass** (the app's rule for
  every permission — and many clinic owners, e.g. DENT INN's, hold the Admin role). Toggled per
  person on the Team page.
- All three doors agree (see permission-enforcement-layers): menu/tab hidden, API refuses, data is
  in a rules-denied collection.
- Staff with the existing Marketing permission but not this one see Follow-ups, Birthdays, Reviews
  and Referrals only.

## 7. Part C — Meta ad-account connection

### One-time, owner side
1. Alpha's system user gets **`ads_read`**; a new never-expiring token is made and stored in
   `meta_integrations/config.systemUserToken`. Side effect: lead-form leads finally arrive with
   ad and campaign names.
2. Per clinic (in the setup meeting): the clinic adds Alpha's portfolio as a partner on its **ad
   account** with **"View performance"** (read-only), and assigns it to the system user. Alpha can
   never change, run or pay for ads; the card stays the clinic's.

### In the system
- **Superadmin → Meta tab → "Ad accounts"**: lists ad accounts the system user can see; pick one +
  pick a clinic → Connect. Stored in `meta_ad_accounts/{act_id}` `{ clinicId, name, currency,
  enabled }` (top-level, rules-denied — same pattern as `meta_pages`).
- **Nightly pull** per connected account: Graph `act_{id}/insights`, `level=ad`, `time_increment=1`,
  the **last 35 days** every night (Meta revises late), fields campaign id/name, ad set name, ad
  id/name, spend, impressions, clicks, messaging conversations started, leads. Stored per clinic
  per day in `meta_ad_spend/{clinicId}__{YYYY-MM-DD}` (top-level, rules-denied).
- **Joining**: by ad id — WhatsApp chats already carry it (`ad.sourceId`), lead-form leads gain
  `meta.adId`/`meta.campaignId` (webhook asks Graph for them once the token has `ads_read`).
- **Currency**: the account currency is read from Meta. If it is not EGP, an admin sets a rate right
  in the warning on the Analysis tab (e.g. 1 USD = 50 EGP) in `settings/marketing_analysis.currencyRate`; every figure is shown
  in EGP. Until a rate is set, cost shows in the account's currency with a warning.
- **Not connected**: the page still works — campaign = ad name, cost = hand-typed spend.

## 8. The page

**Tabs:** **Analysis** (default, needs `marketing.analysis`) · Follow-ups · Birthdays · Reviews ·
Referrals.

**Analysis tab, top to bottom**
1. Month picker ‹ November 2026 › · "Updated 03:10 · Refresh now" (refresh: once per clinic per day,
   Owner or permitted users).
2. Five big numbers: Spent · New people · Paying patients · Money · Return — each with an arrow
   against last month.
3. **AI advice** — short separate points (one idea per bubble): *What happened* (3–4), *What to do*
   (3–5, each naming the ad/source and its number), *Warnings*.
4. **Charts** (reports chart language: one ink, yellow once, no pies): the month's ladder; spend vs
   money for 6 months; money by source; cost per paying patient per ad.
5. **Table**: sources → tap → campaigns → tap → ads, with the ladder columns. On a phone: cards.
6. **Patients under an ad**: everyone it brought who booked, came or paid. Each row: name, arrival
   date, money, **"Open file"** button, and a drop-down with every treatment — date, treatment,
   tooth, dentist, price, paid, remaining — loaded on tap from the API.
7. **Data warnings**: "40% of new patients have no source — the 'required' switch is in Settings",
   "Meta not connected — cost missing", "Ad account in USD — set the rate".

Arabic and English throughout; Arabic is the default for Egyptian clinics.

## 9. AI advice

- **Provider:** Anthropic, official TypeScript SDK `@anthropic-ai/sdk`. Key in `ANTHROPIC_API_KEY`
  (workspace-scoped key, created 2026-12-01; local copy in the worktree's `.env.local`, must be added
  to Vercel before go-live). Model in `MARKETING_AI_MODEL`, default **`claude-opus-5`**, adaptive
  thinking, effort `high`, server-side refusal fallbacks on.
- **Input:** the month's summary **without patient names or phones** — totals per ad/source, the
  previous 6 months' totals, which ads are "too early".
- **Output:** structured (`output_config.format` JSON schema), Arabic and English in the same reply:
  `{ happened[], actions[], warnings[] }`, each item `{ ar, en }`.
- **Rules in the prompt:** use only numbers present in the input; every action names its ad/source
  and the number behind it; say "too early to judge" for an ad with fewer than 20 people or fewer
  than 14 days of running; never guess a missing cost.
- **When it runs:** nightly for the current month only if `inputHash` changed; once on the 1st for
  last month's final verdict; on "Refresh now" (once per day). Older months keep their advice.
- **Metering:** each report is logged with `logAiCreditUsage` (feature `marketing_analysis`, token
  counts). Credits charged per report: to be fixed after measuring the real cost on the first test.
- **Failure:** numbers and charts always show. The advice box keeps the last advice with its date,
  or shows "AI advice paused" when the key is missing or out of credit. The error goes to Sentry.

## 10. Part D — Removal

- From the Marketing page: AI captions, calendar, library, playbooks, before/after cases, design
  studio, brand kit, voice settings, content health score, occasion radar, marketing-credit counter.
- Code that only served them is deleted (git history keeps it): `/api/ai/marketing-content`,
  `/api/marketing/cases`, `CasesTab`, `CaseComposer`, `DesignStudio` — after checking nothing else
  imports them (e.g. consent flows in the patient file).
- **Data is not touched**: `marketing_content`, `marketing_cases`, `marketing_consents` stay.
- Add-on catalogue: `marketingText` is relabelled **"Marketing analysis"**; `marketingDesign` is
  hidden from the catalogue. Clinics that had the add-on keep access.
- `occasionRadarPush`: export removed from `functions/index.js`; the function is deleted by the
  next functions deploy (verify the CI deploy actually deletes removed functions; if it does not,
  delete it with one scoped command).
- Reports → Marketing tabs (funnel, ads) are unchanged.

## 11. Safety for live clinics

- No existing document is changed or deleted. New data goes to new places only:
  `marketing_analysis`, `meta_ad_accounts`, `meta_ad_spend`, `settings/ad_sources`,
  `settings/marketing_analysis`, and new optional fields on **new** patients.
- The desk's flow changes only if the owner turns on "required".
- Meta access is read-only.
- Rolled out per clinic through the add-on: Alpha and Asnany first.
- The nightly job is read-heavy but bounded (12 months of leads, new patients and their ledger rows
  per clinic); it runs one clinic at a time and never writes outside the new documents.

## 12. Testing

1. Pure functions (`src/lib/marketing/…`) with unit tests — matching, the ladder, money per arrival
   month, "already our patient", first-ad-wins, branch split, currency. `npm run test:marketing`.
2. Route tests on the Firestore emulator: without `marketing.analysis` the API returns nothing —
   no numbers, no names; the drop-down route refuses too.
3. **Read-only dry run on Asnany's real November**, checked against the hand count of 2026-12-01
   (~60 bot bookings / 56 people; 20 came). A mismatch blocks shipping.
4. One real AI report on Asnany's November; the owner reads it first; its token cost is measured
   and the credit price fixed from it.
5. Browser check, phone and PC, Arabic and English, with screenshots.
6. Existing suites stay green (`test:ads`, leads, settings, permissions).

## 13. After building

- Updates entry (AR/EN) shown to the owner, posted only on his yes.
- Help article for the new page (EN + AR).
- Memory: marketing-page-plan superseded; clinic-owns-meta-portfolio updated (read-only ad account
  is now allowed).

## 14. Not in this work

- Loyalty points for referrals (no points system exists; a separate piece if wanted).
- Meta auto-publishing, ad creation, budget changes — Alpha stays read-only.
- Google Ads / TikTok spend import (hand-typed spend covers them).
- Changing the Reports → Marketing tabs.

## Amendment — 2 December 2026 (owner's decisions, after the build)

These replace §9 "When it runs" and "Metering", and the refresh line in §8.

- **One report a week, 50 AI credits.** The advice job still runs every night, but writes at most one
  report per clinic per week, on the week's first night, so it is there on **Saturday morning**
  (the report week starts on Saturday, Cairo). The other nights only retry a clinic whose night
  failed, was paused, or had no new numbers. A week with no new numbers writes nothing and costs
  nothing.
- **Month end.** A week that begins in a month's first 7 days writes last month's final verdict
  instead of a report on the new month — still one report that week.
- **"Refresh now" costs 100 AI credits** — priced high on purpose, so it is used rarely. The page
  shows the price on the button and asks to confirm. Still once per clinic per day. A clinic without
  100 credits left is refused before anything runs, and its day is not used.
- **Charging rule.** Credits come from the clinic's monthly AI credits (`ai_usage/{YYYY-MM}`), the
  pool the WhatsApp bot uses. Reserved before the call, charged only after the advice is stored.
  A clinic with too few credits gets no report: the box keeps the last advice and says so
  (`advicePaused: "no_clinic_credits"`). A clinic with no monthly limit (0) is never refused — the
  x-ray reading's rule.
- A forced run from Superadmin (`?clinicId=&month=&force=1`) charges the weekly 50.
