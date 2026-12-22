# Media buying, Part 1: Measure (implementation plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read-only ad measurement per clinic: every ad scored on cost per real booking with a judgement
(too early / ok / weak / winner) and fatigue signals, labels per ad, pooled results per label, shown on a new
**Marketing → Ads** tab. Nothing is changed on Meta.

**Architecture:** Builds on the existing marketing analysis: `buildPeople` (people.ts) already ties each arrived
person to a Meta ad id with booked/came/paid/money, and the nightly cron already pulls ad-level daily spend into
`meta_ad_spend`. Part 1 adds: more insight fields (ad set, impressions, clicks, chats), a 7-day reach/frequency
pull, Messenger ad referrals, a pure scoring module, a nightly `ad_scores` snapshot, labels and settings docs,
API routes and the tab.

**Tech Stack:** Next.js route handlers (nodejs runtime), firebase-admin Firestore (database "default"), React
client components, `tsx` test scripts in `tests/*.test.mts` with `node:assert`.

**Not in Part 1 (later parts):** reply speed per ad (Part 5 reports), Claude label suggestions (Part 2), own-page
and competitor learning (Part 6, its own plan).

**Spec:** `docs/superpowers/specs/2026-12-20-media-buying-design.md` (sections 1, 3, 4, 7, 9, 11 step 1).

## Global Constraints

- Work in a worktree from origin/main; branch `claude/ads-measure`; repo stores CRLF.
- Nothing in Part 1 calls a Meta write endpoint (no POST to campaigns/adsets/ads). Read endpoints only.
- New collections are top-level and server-only: add `match /<name>/{id} { allow read, write: if false; }` in
  `firestore.rules`, like `meta_integrations`. Never store under `clinics/{id}/*`.
- Doc ids: `ad_scores/{clinicId}__{YYYY-MM-DD}`, `ad_reach/{clinicId}__{YYYY-MM-DD}`,
  `ad_labels/{clinicId}__{adId}`, `ads_settings/{clinicId}`.
- Starting values (spec section 4), stored in `ads_settings.tuned`, defaults:
  `judgeAfterX = 2`, `weakAtX = 3`, `winnerMinDays = 5`, `winnerMinBookings = 2`, `minAgeDays = 3`,
  `fatigueFrequency = 3`, `fatigueCtrDrop = 0.2`, `windowDays = 28`.
- Permission id `marketing.ads` (Owner/Admin always pass), added to `src/config/permissionsCatalog.ts` beside
  `marketing.analysis`.
- Tokens never reach a log or an error (`stripToken` from `metaInsights.ts`).
- UI text Arabic first (Egyptian, plain), English second, via the existing `isAr` pattern; Cairo font.
- Every push is SENSITIVE (owner's yes), even though Part 1 is read-only, because Part 2 builds on it.

## Review Focus

1. **A clinic with no ad account connected**: the cron skips it; the tab says "connect an ad account" instead of
   an empty table or an error.
2. **An ad with spend but zero people** (nobody messaged): judged on spend alone (weak at 3× target), never a
   division by zero in cost per booking (`null`, shown as "—").
3. **Target cost per booking not set yet**: no judgement other than `too_early` and a prompt on the tab to set the
   target; nothing is called weak.
4. **Meta's numbers arriving as strings / missing fields** (`impressions: "1234"`, no `actions`): parsed to
   numbers or 0, never NaN in a stored doc.
5. **A person whose ad is only known by name** (`name:<name>` key, WhatsApp Web gateway): counted under that key,
   shown, never merged into another ad's numbers.

---

### Task 1: Richer insight rows (ad set, impressions, clicks, chats)

**Files:**
- Modify: `src/lib/marketing/metaInsights.ts` (FIELDS, `parseInsights`)
- Modify: `src/lib/marketing/analysisTypes.ts` (`SpendRow`)
- Modify: `src/lib/marketing/analysisServer.ts` (`spendRowsFrom` keeps the new fields)
- Test: `tests/marketingMetaInsights.test.mts`

**Interfaces:**
- Produces: `SpendRow` gains optional `adsetId?: string; adsetName?: string; impressions?: number; clicks?: number;
  chats?: number`. `chats` = the `actions[]` value whose `action_type` is
  `onsite_conversion.messaging_conversation_started_7d` (0 if absent).

- [ ] **Step 1: Failing test**: a Graph row with `adset_id:"9"`, `adset_name:"Broad"`, `impressions:"1200"`,
  `clicks:"34"`, `actions:[{action_type:"onsite_conversion.messaging_conversation_started_7d",value:"5"}]` parses to
  `{adsetId:"9", adsetName:"Broad", impressions:1200, clicks:34, chats:5}`; a row with none of these parses to
  `impressions:0, clicks:0, chats:0` and no `adsetId`. `insightsUrl(...)` contains `adset_id` and `adset_name` in
  `fields`.
- [ ] **Step 2:** `npx tsx tests/marketingMetaInsights.test.mts` → fails.
- [ ] **Step 3:** Add `adset_id,adset_name` to `FIELDS`; parse the new fields in `parseInsights`; let
  `spendRowsFrom` carry them through (old stored docs without them stay valid).
- [ ] **Step 4:** Run `test:marketing-meta`, `test:marketing-server`, `test:marketing-analysis` → pass.
- [ ] **Step 5:** Commit `Ads measure: ad set, impressions, clicks and chats on each insights row`.

### Task 2: 7-day reach and frequency per ad

**Files:**
- Modify: `src/lib/marketing/metaInsights.ts` (add `reachUrl`, `parseReach`)
- Modify: `src/lib/marketing/metaSpendServer.ts` (add `pullAdReach`)
- Modify: `src/app/api/automation/marketing-analysis/route.ts` (call it after `pullAdSpend`)
- Modify: `firestore.rules` (`ad_reach`)
- Test: `tests/marketingMetaInsights.test.mts`

**Interfaces:**
- Produces: `type ReachRow = { adId: string; reach: number; frequency: number; impressions: number; clicks: number }`
  (in `analysisTypes.ts`); `reachUrl(actId: string, until: string, token: string, after?: string): string`
  (level=ad, `time_range` = the 7 days ending `until`, fields `ad_id,reach,frequency,impressions,clicks`);
  `parseReach(json: unknown): { rows: ReachRow[]; next: string | null }`;
  `pullAdReach(clinicId: string, today: string): Promise<number | null>` writes
  `ad_reach/{clinicId}__{today}` = `{ clinicId, day, rows: ReachRow[], pulledAt }`, returns row count, `null` when
  the clinic has no enabled ad account.

- [ ] **Step 1: Failing tests**: `parseReach` turns `frequency:"3.42"` into `3.42`, drops rows without `ad_id`,
  reads the cursor like `parseInsights`; `reachUrl("123","2026-12-20","T")` has `act_123`, `level=ad`, and a range
  `since 2026-12-14 until 2026-12-20`, and no `time_increment`.
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement; `pullAdReach` reuses `fetchPage` and the token helper in `metaSpendServer.ts`; a Graph
  error is caught in the cron route (logged token-free) and does not stop the spend pull or the analysis rebuild.
- [ ] **Step 4:** Run `test:marketing-meta` → pass; `npx tsc --noEmit -p .` → clean.
- [ ] **Step 5:** Commit `Ads measure: nightly 7-day reach and frequency per ad`.

### Task 3: Messenger and Instagram ad referrals

**Files:**
- Modify: `src/lib/bot/adReferral.ts` (add `parseMessengerReferral`)
- Modify: `src/lib/socialInbound.ts` (`SocialInbound.ad?: AdReferral`)
- Modify: `src/app/api/webhooks/meta-social/route.ts` (pass `ad` to `respondToPatientMessage`)
- Test: `tests/socialMessaging.test.mts`

**Interfaces:**
- Produces: `parseMessengerReferral(raw: unknown): AdReferral | null`: from a Messenger `referral` object
  `{ source:"ADS", ad_id, ads_context_data:{ ad_title, photo_url, video_url, post_id } }` →
  `{ sourceId: ad_id, sourceType: "ad", headline: ad_title, thumbnailUrl: photo_url, mediaType: video_url ? "video"
  : photo_url ? "image" : undefined }`; `null` when `source !== "ADS"` or there is no `ad_id`.
- Consumes: `respondToPatientMessage({ ..., ad?: AdReferral })` (exists, `respond.ts:649`).

- [ ] **Step 1: Failing tests**: the referral is found in all three places Meta puts it: `ev.message.referral`,
  `ev.postback.referral`, and a bare `ev.referral` event (no message: yields an inbound with empty text and `ad`
  set, so the ad is recorded but the bot sends nothing for it). A `source:"SHORTLINK"` referral gives no `ad`.
- [ ] **Step 2:** Run `npm run test:social` → fails.
- [ ] **Step 3:** Implement. In the route, a bare referral event (empty text) records the ad via
  `respondToPatientMessage` only if that function already tolerates empty text; otherwise skip the reply and call
  the same ad-recording path the WhatsApp webhook uses. Check `respond.ts` before choosing; note the choice in the
  commit message.
- [ ] **Step 4:** Run `test:social`, `test:ads` → pass.
- [ ] **Step 5:** Commit `Ads measure: Messenger and Instagram ad clicks are credited to the ad`.

### Task 4: Labels and settings documents

**Files:**
- Create: `src/lib/ads/labels.ts` (pure)
- Create: `src/lib/ads/settings.ts` (pure)
- Modify: `firestore.rules` (`ad_labels`, `ads_settings`, `ad_scores`)
- Test: `tests/adsLabelsSettings.test.mts` (+ `"test:ads-labels"` in package.json)

**Interfaces:**
- Produces (labels.ts):
  `LABEL_OPTIONS = { angle: ["dentist_trust","patient_review","fear_pain","problem","offer_price","education"],
  format: ["video","photo","offer_design","carousel"], person: ["dentist","patient","none"],
  opening: ["question","result","problem","price","other"], destination: ["whatsapp","messenger","lead_form"] } as const`;
  `type AdLabels = { angle?; format?; person?; opening?; service?: string; destination? }` (each keyed field one
  of its options); `cleanLabels(raw: unknown): AdLabels` (drops unknown values, trims `service` to 60 chars);
  `labelText(field, value, isAr: boolean): string` (Arabic: ثقة في الدكتور، رأي مريض، الخوف من الألم، مشكلة محددة،
  عرض وسعر، معلومة؛ فيديو، صورة، تصميم عرض، كاروسيل؛ الدكتور، مريض، مفيش؛ سؤال، نتيجة، مشكلة، سعر، تاني؛ واتساب،
  ماسنجر، فورم).
- Produces (settings.ts): `type TunedValues` with the Global Constraints keys; `DEFAULT_TUNED: TunedValues`;
  `type AdsSettings = { mode: "off"; targetCpb: number | null; monthlyCap: number | null; dailyCap: number | null;
  tuned: TunedValues; updatedAt?: number }` (Part 1 accepts only `mode: "off"`);
  `cleanSettings(raw: unknown): AdsSettings` (non-positive or non-numeric money → `null`; each tuned value
  clamped: `judgeAfterX` 1–5, `weakAtX` 2–8 and ≥ `judgeAfterX`+0.5, `winnerMinDays` 3–14,
  `winnerMinBookings` 1–10, `minAgeDays` 1–7, `fatigueFrequency` 1.5–8, `fatigueCtrDrop` 0.05–0.6,
  `windowDays` 7–60).

- [ ] **Step 1: Failing tests** for `cleanLabels` (unknown angle dropped, valid kept), `cleanSettings`
  (`targetCpb:"150"` → 150, `-5` → null, `weakAtX: 1` with `judgeAfterX: 2` → 2.5, missing tuned → defaults,
  `mode:"autopilot"` → `"off"`).
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement; add the three rule blocks.
- [ ] **Step 4:** Run the test → pass; `npm run test:rules` → pass (if the rules test lists server-only collections,
  add the three names there).
- [ ] **Step 5:** Commit `Ads measure: ad labels and ads settings`.

### Task 5: Scoring (pure)

**Files:**
- Create: `src/lib/ads/scoring.ts`
- Test: `tests/adsScoring.test.mts` (+ `"test:ads-scoring"`)

**Interfaces:**
- Consumes: `Person` (analysisTypes), `SpendRow` (Task 1), `ReachRow` (Task 2), `AdLabels`, `AdsSettings`
  (Task 4).
- Produces:
  ```ts
  type Judgement = "too_early" | "ok" | "weak" | "winner";
  type AdScore = { adId: string; adName: string; campaignName: string; adsetId?: string; labels: AdLabels;
    firstDay: string; activeDays: number; spend: number; impressions: number; clicks: number; chats: number;
    people: number; booked: number; came: number; paid: number; money: number;
    costPerBooking: number | null; costPerArrival: number | null; returnOnSpend: number | null;
    frequency7: number | null; ctr7: number | null; ctrPrev7: number | null; fatigue: boolean;
    judgement: Judgement; why: string[] };
  type LabelScore = { field: keyof AdLabels; value: string; ads: number; spend: number; booked: number;
    came: number; money: number; costPerBooking: number | null };
  type ClinicScores = { clinicId: string; day: string; windowDays: number; targetCpb: number | null;
    totals: { spend: number; booked: number; came: number; money: number; costPerBooking: number | null };
    ads: AdScore[]; labels: LabelScore[] };
  function scoreAds(args: { clinicId: string; today: string; people: Person[]; spend: SpendRow[];
    reach: ReachRow[]; labels: Record<string, AdLabels>; settings: AdsSettings }): ClinicScores;
  ```
- Rules (from spec section 3, values from `settings.tuned`):
  - Window: spend rows and people whose `day` is within the last `windowDays` days ending `today`.
  - Person → ad: `person.ad?.id` when present, else `name:<person.ad.name>` (same keys as analysis.ts); people with
    no ad are ignored.
  - `activeDays` = days with spend > 0. `firstDay` = earliest spend day in the window.
  - `too_early` if `targetCpb` is null, or `spend < judgeAfterX × targetCpb`, or `activeDays < minAgeDays`.
  - else `weak` if (`booked === 0` and `spend ≥ weakAtX × targetCpb`) or (`booked > 0` and
    `costPerBooking > 2 × targetCpb` and `spend ≥ weakAtX × targetCpb`).
  - else `winner` if `costPerBooking ≤ targetCpb` and `booked ≥ winnerMinBookings` and
    `activeDays ≥ winnerMinDays`; otherwise `ok`.
  - `ctr7` / `ctrPrev7` = clicks ÷ impressions over the last 7 days and the 7 before (from daily rows), null when
    impressions are 0. `fatigue` = `frequency7 > fatigueFrequency` and `ctr7 ≤ (1 − fatigueCtrDrop) × ctrPrev7`.
  - `why`: short Arabic reasons, one per rule that decided (e.g. «صرف 320 ج ومفيش حجز لسه»).
  - `labels[]`: pooled per (field, value) over ads that carry that label.
  - Sorted: winners, ok, too_early, weak; then by spend descending.

- [ ] **Step 1: Failing tests**, one per rule, plus the Review Focus cases: no target → all `too_early`; spend 0 people
  → `costPerBooking: null`, weak at 3×; `name:` key kept apart; string-free numbers; fatigue true only when both
  conditions hold; label pooling sums two ads with `angle: "patient_review"`.
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → pass.
- [ ] **Step 5:** Commit `Ads measure: score every ad on cost per real booking`.

### Task 6: Nightly scores snapshot

**Files:**
- Create: `src/lib/ads/scoresServer.ts`
- Modify: `src/app/api/automation/marketing-analysis/route.ts`
- Test: `tests/adsScoresServer.test.mts` (+ `"test:ads-scores-server"`), on the Firestore emulator like
  `tests/marketingAnalysisServer.test.mts`

**Interfaces:**
- Consumes: `loadAnalysisInput`, `buildPeople`, `scoreAds`, `cleanSettings`, `cleanLabels`.
- Produces: `buildClinicScores(clinicId: string, today: string): Promise<ClinicScores | null>` (null when no
  enabled ad account) and `writeClinicScores(scores: ClinicScores): Promise<void>` to `ad_scores/{clinicId}__{day}`;
  `loadClinicScores(clinicId: string, day?: string): Promise<ClinicScores | null>` (latest when no day).

- [ ] **Step 1: Failing emulator test**: seed one clinic with an enabled `meta_ad_accounts` doc, two
  `meta_ad_spend` days, one `ad_reach` doc, one patient + appointment + paid ledger row from ad `A1`, an
  `ads_settings` doc with `targetCpb: 100` → `buildClinicScores` returns ad `A1` with `booked:1`, `paid:1`; a clinic
  without an ad account → `null`.
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement; in the cron route, after `pullAdSpend` and `pullAdReach`, build and write scores in a
  try/catch per clinic (a failure is logged and never stops the analysis rebuild).
- [ ] **Step 4:** Run → pass.
- [ ] **Step 5:** Commit `Ads measure: nightly ad scores`.

### Task 7: API routes

**Files:**
- Create: `src/app/api/marketing/ads/route.ts` (GET scores + settings + labels)
- Create: `src/app/api/marketing/ads/labels/route.ts` (POST `{ clinicId, adId, labels }`)
- Create: `src/app/api/marketing/ads/settings/route.ts` (POST `{ clinicId, settings }`)
- Modify: `src/config/permissionsCatalog.ts` (`marketing.ads`)
- Test: `tests/adsRoutes.test.mts` (+ `"test:ads-routes"`); `npm run test:permissions`

**Interfaces:**
- GET returns `{ ok: true, connected: boolean, scores: ClinicScores | null, settings: AdsSettings,
  labels: Record<string, AdLabels> }`.
- All three use `requireStaffPermission(request, clinicId, "marketing.ads")`; writes call `writeHistory` with area
  `"ads_settings"` / `"ad_labels"`.

- [ ] **Step 1: Failing tests**: a staff member without `marketing.ads` gets 403; settings POST stores
  `cleanSettings` output (mode stays `"off"`); labels POST stores `cleanLabels` output under
  `ad_labels/{clinicId}__{adId}`.
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `test:ads-routes` and `test:permissions` → pass (update the permissions test's expected
  counts if it pins them).
- [ ] **Step 5:** Commit `Ads measure: ads API routes and permission`.

### Task 8: Marketing → Ads tab

**Files:**
- Create: `src/components/marketing/ads/AdsTab.tsx`, `src/components/marketing/ads/AdRow.tsx`,
  `src/components/marketing/ads/LabelEditor.tsx`, `src/components/marketing/ads/AdsSettingsCard.tsx`
- Modify: `src/app/(dashboard)/marketing/page.tsx` (`Tab` gains `"ads"`, shown when the user has `marketing.ads`)
- Test: `tests/adsTab.test.mts` (+ `"test:ads-tab"`), source-level checks like `tests/marketingAnalysisTab.test.mts`

**Content (top to bottom):**
1. Not connected → one card: «اربط حساب الإعلانات الأول» and nothing else.
2. No target → a yellow card asking for the target cost per booking (the settings card, opened).
3. Totals line: spent, bookings, came, money in, cost per booking (last `windowDays` days).
4. "What works for you" by label: the best and worst angle by cost per booking (from `labels[]`), plain Arabic.
5. Ads list grouped by judgement with coloured chips (winner green, ok grey, too early blue, weak red), each row:
   name, labels (tap to edit), spend, bookings, came, money, cost per booking, fatigue chip, the `why` lines.
6. Settings card: target cost per booking, monthly and daily cap (stored, not used yet), "advanced" fold with the
   tuned values.
- No buttons that change Meta. Mode switch shown disabled with «قريباً».

- [ ] **Step 1: Failing source test**: the tab never imports anything from `metaSpendServer`/Graph; it fetches only
  `/api/marketing/ads*`; `page.tsx` gates the tab on `marketing.ads`.
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement, following `AnalysisTab.tsx` patterns (auth fetch, `isAr`, theme colours, accent as a
  fill not text).
- [ ] **Step 4:** Run the test; `npx tsc --noEmit -p .`; `npx eslint` on the new files → clean. Screenshot via
  Playwright against the emulator login (memory: screenshots-via-playwright, local-login-via-emulators).
- [ ] **Step 5:** Commit `Ads measure: Marketing → Ads tab`.

### Task 9: Wire-up and ship

- [ ] Add every new `test:*` script to `package.json` and to `scripts/run-all-tests.mjs` if it lists suites.
- [ ] Full local run: `npx tsc --noEmit -p .`, all new tests, `test:marketing-*`, `test:social`, `test:permissions`.
- [ ] Push branch, wait for GitHub green, ask the owner before merging to main (SENSITIVE).
- [ ] After merge: the next nightly run (00:10 UTC) writes Alpha Dental's first `ad_scores`; check the doc, then
  open the tab with the owner and set the target cost per booking together.
