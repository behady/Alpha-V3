# Marketing Analysis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn /marketing from a content studio into a marketing analysis page — per month, source, campaign and ad: people, lead quality, patients, money, Meta spend and Claude-written advice — and capture every new patient's source.

**Architecture:** Pure, tested functions in `src/lib/marketing/` do all counting. A nightly Vercel cron loads each clinic's leads, patients, appointments, ledger, chats and Meta spend once, builds 12 monthly summaries, stores them in a rules-denied top-level collection, and asks Claude for advice when the numbers changed. The page only reads summaries through permission-checked API routes.

**Tech Stack:** Next.js (App Router) + TypeScript, firebase-admin (named DB "default"), Recharts (via `components/reports/chartKit.tsx` / `reportKit.tsx`), `@anthropic-ai/sdk` (new), Meta Graph API v23.0, tests with `npx tsx`.

**Spec:** `docs/superpowers/specs/2026-12-01-marketing-analysis-design.md`

## Global Constraints

- Work only in `C:\Users\PC\Downloads\alpha-marketing-analysis`, branch `claude/marketing-analysis`. Commit after every task. **Never push** — the owner says yes to every push.
- The repo stores CRLF: edit existing files with the Edit tool, never with a script that rewrites line endings.
- Never write `undefined` into Firestore. Optional fields are left out, not set to `undefined`.
- Every authed client→API call sends the `clinicId` of the clinic on screen.
- Every visible string exists in Arabic (Egyptian) and English.
- Charts follow the reports chart language: one ink (`INK`), yellow (`MARK`) at most once per chart, no pie charts. Yellow is a fill, never text colour.
- Money = `ledgerCashValue(row)` over ledger rows with `type` `payment` or `income` only, skipping rows whose `status` is `deleted` or `cancelled`. Procedure rows never count as money.
- Days and months are Cairo days (`usageDay()` from `src/lib/usage.ts`; month = `day.slice(0, 7)`).
- Phones are compared with `phoneMatchKey()` (last 9 digits) from `src/lib/patientPhone.ts`.
- New top-level collections `marketing_analysis`, `meta_ad_accounts`, `meta_ad_spend` are **not** added to `firestore.rules` (absent = denied to browsers).
- The only writes to existing clinic data: new optional fields on **new** patients (`referral`, `referralAd`), `settings/patient_sources.requireOnNew` (written by an admin in Settings), `settings/ad_sources` and `settings/marketing_analysis` (new docs).
- Permission id: `marketing.analysis`. Owner and Admin pass by definition (`isFullAccessRole`) — DENT INN's owner holds the Admin role.
- AI: key `ANTHROPIC_API_KEY`, model `process.env.MARKETING_AI_MODEL || "claude-opus-5"`. Patient names and phones are never in the AI input. The key is never logged.
- Each test suite gets an npm script `"test:<name>": "npx tsx tests/<file>.test.mts"`. Typecheck: `npx tsc --noEmit -p tsconfig.json`.

## Review Focus

1. **Phones stored in different shapes** (`+2010…`, `2010…`, `010…`) on leads, patients and chats must still match one person — Task 5 pins it.
2. **A procedure row that also carries `paid`** next to its payment row must not double the money — Task 5 pins it.
3. **A lead with no `createdAt`, or a Timestamp / number / string `createdAt`**, must be read or skipped, never crash the nightly job — Task 5 pins it.
4. **An ad with no headline** (only an id) must show as "Ad …123456", never as a blank row — Task 1 pins it.
5. **A clinic or month with no data** (DENT INN has 0 leads) must give a zero summary and an empty-state page, not an error — Task 6 pins it.

---

## Part A — Source capture

### Task 1: Pure source helpers

**Files:**
- Create: `src/lib/marketing/patientSource.ts`
- Test: `tests/marketingSource.test.mts`; script `test:marketing-source` in `package.json`

**Interfaces:**
- Produces (all exported from `src/lib/marketing/patientSource.ts`):
  - `type ReferralAd = { id?: string; name: string; campaignName?: string }`
  - `type AdSource = { id: string; name: string; lastSeen: string }` — `lastSeen` is `YYYY-MM-DD`; `id` is the Meta ad id, or `name:<name>` when only a name is known
  - `type SourceFields = { referral: string; referralAd?: ReferralAd }`
  - `const META_ADS_SOURCE = "Meta ads"`, `const WHATSAPP_SOURCE = "WhatsApp"`, `const AD_OPTION_PREFIX = "ad:"`
  - `adDisplayName(name: string | null | undefined, id: string | null | undefined): string`
  - `adSourceLabel(name: string, isAr: boolean): string` → `"Ad: X"` / `"إعلان: X"`
  - `adOptionValue(ad: { id?: string; name: string }): string` → `"ad:" + (id || "name:" + name)`
  - `sourceFields(choice: string, ads: AdSource[]): SourceFields`
  - `optionValueFor(referral: string | undefined, referralAd: ReferralAd | undefined): string`
  - `sourceForBotPatient(conv: { ad?: { headline?: string; sourceId?: string } | null } | null): SourceFields`
  - `sourceForLead(lead: { source: string; meta?: { adName?: string | null; adId?: string | null; sourceId?: string | null; campaignName?: string | null } | null }): SourceFields`
  - `buildAdSources(seen: Array<{ id?: string | null; name?: string | null; day: string }>, today: string, days?: number): AdSource[]` — default 60 days
  - `phoneVariants(raw: string): string[]` — the E.164 (`+20…`), bare international (`20…`) and local (`0…`) forms, de-duplicated, max 3
  - `sourceHint(conv: { ad?: { headline?: string; sourceId?: string } | null } | null, leads: Array<{ source: string; meta?: {...same as sourceForLead} | null; createdAtMs: number }>): SourceFields | null`

- [ ] **Step 1: Write the failing tests** in `tests/marketingSource.test.mts` (same `eq`/`ok` counter style as `tests/usage.test.mts`):

```ts
eq(adDisplayName("Whitening 1000", "120211"), "Whitening 1000", "headline wins");
eq(adDisplayName("", "120211223344556677"), "Ad …556677", "no headline: last 6 of the id");
eq(adDisplayName(null, null), "Ad", "nothing known");
eq(adSourceLabel("Whitening", true), "إعلان: Whitening", "arabic label");
const ads = [{ id: "120211", name: "Whitening", lastSeen: "2026-11-30" }];
eq(sourceFields("ad:120211", ads), { referral: "Meta ads", referralAd: { id: "120211", name: "Whitening" } }, "ad option → Meta ads + ad");
eq(sourceFields("Walk-in", ads), { referral: "Walk-in" }, "plain source has no referralAd key at all");
ok(!("referralAd" in sourceFields("Google", ads)), "never an undefined key (Firestore rejects it)");
eq(optionValueFor("Meta ads", { id: "120211", name: "Whitening" }), "ad:120211", "edit screen re-selects the ad");
eq(optionValueFor("Walk-in", undefined), "Walk-in", "plain source round-trips");
eq(sourceForBotPatient({ ad: { headline: "Implant offer", sourceId: "999" } }), { referral: "Meta ads", referralAd: { id: "999", name: "Implant offer" } }, "bot patient from an ad");
eq(sourceForBotPatient({ ad: null }), { referral: "WhatsApp" }, "bot patient, no ad");
eq(sourceForLead({ source: "Meta ads", meta: { adName: "Ortho", adId: "777", campaignName: "Nov ortho" } }), { referral: "Meta ads", referralAd: { id: "777", name: "Ortho", campaignName: "Nov ortho" } }, "form lead with names");
eq(sourceForLead({ source: "Meta ads", meta: { adName: "Whitening", sourceId: "555" } }), { referral: "Meta ads", referralAd: { id: "555", name: "Whitening" } }, "chat lead uses sourceId");
eq(sourceForLead({ source: "Friend referral", meta: null }), { referral: "Friend referral" }, "non-ad lead");
const built = buildAdSources([
  { id: "1", name: "A", day: "2026-11-01" }, { id: "1", name: "A", day: "2026-11-20" },
  { id: null, name: "B", day: "2026-11-10" }, { id: "2", name: "Old", day: "2026-08-01" },
], "2026-12-01");
eq(built.map((a) => [a.id, a.lastSeen]), [["1", "2026-11-20"], ["name:B", "2026-11-10"]], "dedupe, newest first, 60-day window");
eq(phoneVariants("01001234567"), ["+201001234567", "201001234567", "01001234567"], "three shapes");
eq(sourceHint({ ad: { headline: "W", sourceId: "5" } }, []), { referral: "Meta ads", referralAd: { id: "5", name: "W" } }, "chat ad wins");
eq(sourceHint(null, [{ source: "Meta ads", meta: { adName: "X", adId: "9" }, createdAtMs: 2 }, { source: "Google", meta: null, createdAtMs: 1 }]), { referral: "Google" }, "earliest lead wins");
eq(sourceHint(null, []), null, "nothing known");
```

- [ ] **Step 2: Run** `npx tsx tests/marketingSource.test.mts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** every export listed above. `phoneVariants` builds on `normalizeToE164AssumingCountry` from `src/lib/phoneNumber.ts`. A `referralAd` object never carries a key whose value is empty/undefined.
- [ ] **Step 4: Run** the suite — Expected: PASS, prints the check count.
- [ ] **Step 5: Commit** — `git commit -m "Marketing: pure helpers for a patient's source and ad"`

### Task 2: One source picker everywhere + the "required" switch

**Files:**
- Create: `src/lib/marketing/usePatientSourceOptions.ts`, `src/components/marketing/PatientSourceSelect.tsx`
- Modify: `src/components/settings/PatientSourcesSettings.tsx` (32-44), `src/config/settingsText.ts` (`patientSources` block, ~30)
- Modify: `src/components/NewPatientModal.tsx` (state 68-80, `handleSubmit` 126-191, select 365-371)
- Modify: `src/components/BookingModal.tsx` (492-495, 617, `blockingReasons` 919-933, payload 1041, select 1476-1485)
- Modify: `src/lib/bookingService.ts` (`BookingSavePayload` 66, patient write 249-268)
- Modify: `src/app/(dashboard)/patients/[id]/page.tsx` (467, 714, hard-coded options 2346-2352)

**Interfaces:**
- Consumes: Task 1 `AdSource`, `sourceFields`, `optionValueFor`, `adSourceLabel`, `adOptionValue`.
- Produces:
  - `usePatientSourceOptions(): { sources: string[]; ads: AdSource[]; requireOnNew: boolean; ready: boolean }` — one-off `getDoc` of `settings/patient_sources` (`sources`, `requireOnNew`) and `settings/ad_sources` (`ads`); falls back to today's default list when the doc is missing.
  - `<PatientSourceSelect value: string; onChange(value: string); sources: string[]; ads: AdSource[]; isAr: boolean; required?: boolean; hint?: string />` — clinic sources first, then an `<optgroup>` "Ads"/«إعلانات» with `adOptionValue(ad)` values and `adSourceLabel(ad.name)` text. `hint` shows a small line under the select (used by Task 3).
  - `BookingSavePayload.newPatientReferralAd?: ReferralAd`.

- [ ] **Step 1: Settings switch.** In `PatientSourcesSettings.tsx` wrap the `NamedList` in a fragment and add, above it, a switch row (copy the local `Switch` pattern from `OnlineBookingSettings.tsx:38`) that reads `requireOnNew` from the same doc and saves with `setDoc(getClinicDoc("settings", PATIENT_SOURCES_DOC), { requireOnNew: next }, { merge: true })`. Labels in `settingsText.ts`: EN "Make 'how did you hear about us' required for new patients", AR «اختيار "عرفتنا منين" إجباري للمريض الجديد». Default off (missing field = off).
- [ ] **Step 2: Hook + select component** as specified in Interfaces.
- [ ] **Step 3: New patient window.** Replace the local `sourcesOptions` load and `<select>` with the hook and `PatientSourceSelect`. In `handleSubmit`, before the write: if `requireOnNew && !referral` → `showToast(isAr ? "اختار المريض عرفنا منين" : "Choose how the patient heard about us", "error")` and return. Write `...sourceFields(referral, ads)` instead of `referral`.
- [ ] **Step 4: Booking pop-up.** Same swap. Add to `blockingReasons` when `isNewPatient && requireOnNew && !newPatientSource` the same sentence. Payload: `newPatientSource: sf.referral`, and `newPatientReferralAd: sf.referralAd` only when present. In `saveBooking` write `referralAd` only when `data.newPatientReferralAd` is set.
- [ ] **Step 5: Patient file edit.** Replace the hard-coded options with `PatientSourceSelect`; initial value `optionValueFor(data.referral, data.referralAd)`; save `...sourceFields(editReferral, ads)` (when the choice is a plain source, also send `referralAd: deleteField()` so an old ad does not linger). Not required on edit.
- [ ] **Step 6: Verify.** `npx tsc --noEmit -p tsconfig.json` (no new errors), `npm run test:settings`, `npm run test:marketing-source`. Then in the browser (worktree dev server, webpack — see worktree-preview memory): Settings → Patient sources shows the switch off; new patient saves without a source; switch on → refused with the Arabic toast; booking pop-up blocks the same way; patient file edit shows the clinic list.
- [ ] **Step 7: Commit** — `git commit -m "Patient source: one picker with ad lines, optional 'required' switch"`

### Task 3: Phone shortcut — the source picks itself

**Files:**
- Create: `src/app/api/marketing/source-hint/route.ts`
- Modify: `src/components/NewPatientModal.tsx`, `src/components/BookingModal.tsx` (phone inputs)

**Interfaces:**
- Consumes: Task 1 `phoneVariants`, `sourceHint`, `optionValueFor`; `phoneMatchKey`; `requireStaffUser(request, clinicId)`.
- Produces: `GET /api/marketing/source-hint?clinicId=&phone=` → `{ ok: true, hint: SourceFields | null }`.

- [ ] **Step 1: Route.** Auth with `requireStaffUser(request, clinicId)`. Read `clinics/{clinicId}/whatsapp_conversations/{phoneMatchKey(phone)}` (field `ad`) and `clinics/{clinicId}/leads` `where("phone", "in", phoneVariants(phone))` (fields `source`, `meta`, `createdAt` → ms). Return `sourceHint(...)`. Empty/short phone → `{ ok: true, hint: null }` with no reads.
- [ ] **Step 2: Callers.** On phone blur (new patient only), when no source is chosen yet, call the route with the ID token (`auth.currentUser.getIdToken()` pattern from `LeadGradingSwitch.tsx:44`) and set the select to `optionValueFor(hint.referral, hint.referralAd)`; pass `hint` text "From ad: X" / «من إعلان: X» to `PatientSourceSelect`. A failed call changes nothing.
- [ ] **Step 3: Verify.** Typecheck. In the browser on the demo clinic: type the phone of a seeded ad chat/lead → the source fills itself and the hint shows; an unknown phone leaves the select empty.
- [ ] **Step 4: Commit** — `git commit -m "Patient source: fill itself from the chat or lead that phone came from"`

### Task 4: Automatic sources for bot and lead patients

**Files:**
- Modify: `src/lib/bot/respond.ts` (register branch, patient `.add` 2124-2140)
- Modify: `src/lib/leads.ts` (`findOrCreatePatientForLead` 233-272), `src/components/leads/LeadsBoard.tsx` (`handleConvert` ~389)

**Interfaces:**
- Consumes: Task 1 `sourceForBotPatient`, `sourceForLead`.
- Produces: `findOrCreatePatientForLead(lead: { name: string; phone: string; source: string; meta?: Lead["meta"] })` — `meta` optional, existing callers unaffected.

- [ ] **Step 1: Bot.** In the register `.add({...})` keep `source: "whatsapp_bot"` and `adAttribution`, and add `...sourceForBotPatient(conversation)` (writes `referral` and, for ad chats, `referralAd`).
- [ ] **Step 2: Leads.** `findOrCreatePatientForLead` writes `...sourceForLead(lead)` in place of the two `lead.source` lines (keep `source: lead.source`). `LeadsBoard.handleConvert` passes `meta: lead.meta`.
- [ ] **Step 3: Verify.** Typecheck; `npm run test:ads`; the bot suites that touch registration (`grep -l "register" tests/*bot*` — run each). All green.
- [ ] **Step 4: Commit** — `git commit -m "Patient source: bot and lead patients carry their ad automatically"`

> The spec's "chat → save as patient" door does not exist (`ChatsPanel` only links to a patient). The insurance-claims door (`api/insurance/claims/route.ts:783`) is left unchanged — out of scope.

---

## Part B — The analysis

### Task 5: People — matching and the ladder per person

**Files:**
- Create: `src/lib/marketing/analysisTypes.ts`, `src/lib/marketing/people.ts`
- Test: `tests/marketingPeople.test.mts`; script `test:marketing-people`

**Interfaces:**
- Produces (`analysisTypes.ts`):
  - `type Grade = "hot" | "warm" | "cold"`
  - `type LeadRow = { id: string; source: string; createdAtMs: number | null; phone: string; patientId?: string; isReturningPatient?: boolean; duplicateOfLeadId?: string; stage?: string; staffGrade?: Grade; aiGrade?: Grade; questionCount?: number; fromForm: boolean; branchId?: string; ad?: ReferralAd }`
  - `type PatientRow = { id: string; name: string; phone: string; createdAtMs: number | null; referral?: string; source?: string; referralAd?: ReferralAd; adClickIds: string[]; branchId?: string }`
  - `type AppointmentRow = { patientId: string; date: string; status: string }`
  - `type LedgerRow = Record<string, unknown> & { patientId: string; type: string; date: string; status?: string }`
  - `type ConversationRow = { key: string; adId?: string; adTypedAt?: number; outcome?: string }` — `key` = conversation doc id (`phoneMatchKey`)
  - `type AnalysisInput = { leads: LeadRow[]; patients: PatientRow[]; appointments: AppointmentRow[]; ledger: LedgerRow[]; conversations: ConversationRow[] }`
  - `type Person = { key: string; arrivedMs: number; month: string; day: string; source: string; ad?: ReferralAd; branchId?: string; patientId?: string; patientName?: string; returning: boolean; talkedBack: boolean; grade?: Grade; booked: boolean; came: boolean; paid: boolean; money: number }`
- Produces (`people.ts`): `toMs(v: unknown): number | null`, `normalizeSource(raw: string | undefined): string`, `buildPeople(input: AnalysisInput): Person[]`.

Rules `buildPeople` implements (from spec §6, with these exact decisions):
- Leads with `duplicateOfLeadId` or `createdAtMs === null` are skipped.
- Lead → patient: `patientId`, else same `phoneMatchKey`, else a patient whose `adClickIds` contain the lead's `ad.id`. First hit wins.
- One person per patient: if several leads reach the same patient, the earliest lead is the person. Two leads with the same `phoneMatchKey` and no patient: earliest wins.
- Patients created on or after the earliest lead date with no lead → a person with `source = normalizeSource(referral || source)`, `ad = referralAd`, `talkedBack = true`.
- `returning`: `isReturningPatient === true`, or the matched patient's `createdAtMs` is more than 24 h before the lead.
- `talkedBack`: `fromForm`, or the chat (`phoneMatchKey(lead.phone)`) has `adTypedAt`, or `questionCount > 0`.
- `grade`: `staffGrade ?? aiGrade`.
- `booked`: an appointment with `date >= day`, or `stage` is `booked`/`won`, or the chat's `outcome === "booked"`.
- `came`: an appointment with `date >= day` and `hasAttended(status)`, or any ledger row of the patient dated `>= day`.
- `money`: sum of `ledgerCashValue` over the patient's `payment`/`income` rows (not `deleted`/`cancelled`); for a `returning` person only rows dated `>= day`. `paid = money > 0`.
- A person with an `ad` always has `source = "Meta ads"`. `normalizeSource`: `"" → "Unknown"`, `"whatsapp_bot" → "WhatsApp"`, `"Meta / Facebook" → "Meta ads"`, anything else unchanged.

- [ ] **Step 1: Write the failing tests** — one case per rule, plus the Review Focus cases:

```ts
// phone shapes: lead "+201001234567", patient "01001234567" → one person with patientId
eq(people.length, 1, "three phone shapes are one person");
// double money: procedure row {type:"procedure", paid:500} + payment row {type:"payment", paid:500}
eq(p.money, 500, "procedure rows never count as money");
// createdAt shapes
eq(toMs({ toMillis: () => 5 }), 5, "Timestamp"); eq(toMs(7), 7, "number"); eq(toMs("2026-11-02T10:00:00Z"), Date.parse("2026-11-02T10:00:00Z"), "string"); eq(toMs(undefined), null, "missing");
eq(buildPeople({ ...empty, leads: [{ ...lead, createdAtMs: null }] }).length, 0, "lead without a date is skipped, not a crash");
// returning: patient created 2026-01-01, lead 2026-11-05 → returning true, money only from 2026-11-05
// first ad wins: two leads (ad A on 11-01, ad B on 11-09) → one person, ad A
// duplicate lead skipped; walk-in patient with referral "Walk-in" → source "Walk-in", talkedBack true
// booked via chat outcome; came via a payment with no appointment; grade: staff "cold" beats ai "hot"
```

- [ ] **Step 2: Run** `npx tsx tests/marketingPeople.test.mts` — Expected: FAIL.
- [ ] **Step 3: Implement** `toMs`, `normalizeSource`, `buildPeople` (index patients by id and by `phoneMatchKey`, appointments and ledger by `patientId`, chats by key — no nested scans).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Marketing analysis: who counts as a person and how far they got"`

### Task 6: Month summary — grouping, spend, branches

**Files:**
- Create: `src/lib/marketing/analysis.ts`
- Modify: `src/lib/marketing/analysisTypes.ts` (summary types)
- Test: `tests/marketingAnalysis.test.mts`; script `test:marketing-analysis`

**Interfaces:**
- Consumes: Task 5 `Person`.
- Produces (`analysisTypes.ts`):
  - `type SpendRow = { day: string; adId: string; adName: string; campaignId: string; campaignName: string; spend: number }` — `spend` in the account currency
  - `type Ladder = { people: number; talkedBack: number; hot: number; warm: number; cold: number; booked: number; came: number; paid: number; money: number; spend: number | null }`
  - `type AdPatient = { patientId: string; name: string; arrived: string; money: number; step: "booked" | "came" | "paid" }`
  - `type AdLine = { key: string; adId?: string; name: string; firstSeen: string; ladder: Ladder; patients: AdPatient[] }`
  - `type CampaignLine = { key: string; name: string; ladder: Ladder; ads: AdLine[] }`
  - `type SourceLine = { source: string; ladder: Ladder; campaigns: CampaignLine[] }`
  - `type Slice = { totals: Ladder; returning: Ladder; sources: SourceLine[]; newPatients: number; unknownSource: number }`
  - `type MonthAnalysis = { month: string; builtAt: number; all: Slice; branches: Record<string, Slice>; currency: { account: string | null; rate: number | null }; metaConnected: boolean }`
- Produces (`analysis.ts`): `buildMonthAnalysis(args: { people: Person[]; month: string; spend: SpendRow[]; manualSpend: Record<string, number>; currency: { account: string | null; rate: number | null }; metaConnected: boolean; now: number }): MonthAnalysis`; `costPer(spend: number | null, n: number): number | null`; `returnOn(money: number, spend: number | null): number | null`.

Decisions:
- Only people with `month === args.month` and `!returning` enter `totals`/`sources`; returning people go to `returning`.
- Campaign of an ad: the `campaignName` from that month's spend rows with the same `adId`; else the person's `ad.campaignName`; else the ad's name. Non-ad sources have `campaigns: []`.
- Spend rows with no people still produce an `AdLine` (money spent, nobody came). Spend converts with `rate` when `account !== "EGP"` and `rate` is set; if a rate is needed and missing, amounts stay raw (the page warns).
- Meta rows give the "Meta ads" spend; a hand-typed `manualSpend["Meta ads"]` is ignored when `metaConnected`. Other sources take `manualSpend[source]`.
- Branch slices: people filtered by `branchId`; `spend` is `null` in every branch slice.
- `patients` lists people with a `patientId` whose furthest step is booked/came/paid, money descending.
- `unknownSource`: new patients this month whose source is `"Unknown"`.

- [ ] **Step 1: Write the failing tests:** empty people → all ladders zero, `sources: []`, no throw (Review Focus 5); two ads in one campaign roll up; spend-only ad appears with `people: 0`; USD 100 at rate 50 → 5000; USD with no rate → 100 and `currency.rate === null`; Meta connected ignores manual "Meta ads" but keeps manual "Google"; branch slice spend is `null`; returning people excluded from totals; `costPer(1000, 0) === null`; `returnOn(5000, 1000) === 5`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Marketing analysis: month summary by source, campaign and ad"`

### Task 7: Nightly builder, cron and the ad list

**Files:**
- Create: `src/lib/marketing/analysisServer.ts`, `src/app/api/automation/marketing-analysis/route.ts`, `scripts/marketing-analysis-dry-run.mts`
- Modify: `vercel.json` (crons)

**Interfaces:**
- Consumes: Tasks 1, 5, 6.
- Produces:
  - `const ANALYSIS_COLLECTION = "marketing_analysis"`; doc id `analysisDocId(clinicId: string, month: string): string` → `${clinicId}__${month}`
  - `loadAnalysisInput(clinicId: string, fromDay: string): Promise<{ input: AnalysisInput; spend: SpendRow[]; manualSpend: Record<string, Record<string, number>>; currency: {...}; metaConnected: boolean }>` — `manualSpend` keyed by month
  - `rebuildClinic(clinicId: string, opts: { months: number; now: number; write: boolean }): Promise<MonthAnalysis[]>` — `write: false` is the dry run
  - `refreshAdSources(clinicId: string, today: string): Promise<number>` — writes `clinics/{id}/settings/ad_sources` `{ ads, updatedAt }`
  - Cron hooks other tasks fill in: `pullAdSpend` (Task 12) runs before `rebuildClinic`; `writeAdvice` (Task 8) after.

Reads per clinic (all `select()`-ed to the needed fields): leads `createdAt >= fromDay`; all patients (`name, phone, createdAt, referral, source, referralAd, adAttribution, branchId`); appointments `date >= fromDay`; ledger `date >= fromDay`; `whatsapp_conversations` with `adAt >= fromMs` (fields `ad, adTypedAt, outcome`); `meta_ad_spend` docs for the clinic with `day >= fromDay` (empty until Task 12); `marketing_settings/spend-YYYY-MM` docs; `settings/marketing_analysis.currencyRate`; `meta_ad_accounts` where `clinicId ==`.

Mapping into Task 5 rows: `LeadRow.fromForm = createdBy === "meta-webhook" || !!meta.leadgenId`; `LeadRow.ad = sourceForLead(lead).referralAd`; `PatientRow.adClickIds` = `adAttribution.clicks[].sourceId` (plus the top-level `adAttribution.sourceId`); `ConversationRow.adId = ad.sourceId`; grades only when the value is `hot`/`warm`/`cold`.

- [ ] **Step 1: Server functions.** `rebuildClinic` loads once from the first day of the oldest month (12 months back), runs `buildPeople` once, then `buildMonthAnalysis` per month. With `write`, it reads each month doc's existing `advice`/`advicePaused` and writes the summary with them carried over (`set` without merge, so stale branch keys disappear).
- [ ] **Step 2: Cron route** `GET /api/automation/marketing-analysis` (`maxDuration = 300`, `dynamic = "force-dynamic"`, `runtime = "nodejs"`). Auth: `CRON_SECRET` bearer like `usage-cleanup/route.ts`, else `requireSuperAdmin`. Optional `?clinicId=` runs one clinic. For every clinic: `refreshAdSources`. For clinics with `features.marketingText === true`: `rebuildClinic({ months: 12, write: true })`. One clinic's failure is reported with `reportServerError` and the loop goes on. Returns `{ ok, clinics: [{ clinicId, months, adSources, error? }] }`.
- [ ] **Step 3: vercel.json** — add `{ "path": "/api/automation/marketing-analysis", "schedule": "10 0 * * *" }` (02:10 Cairo).
- [ ] **Step 4: Dry-run script** `scripts/marketing-analysis-dry-run.mts --clinic=<id> --month=YYYY-MM`: loads `.env.local`, runs `rebuildClinic({ write: false })`, prints for the month: totals ladder, per source, per ad (people/booked/came/paid/money). Writes nothing.
- [ ] **Step 5: Verify (gate).** `npx tsx scripts/marketing-analysis-dry-run.mts --clinic=9W2yESJBVvKomhSRkL9m --month=2026-11` from the worktree (it has `.env.local`). Compare with the hand count of 2026-12-01: about 60 bot bookings / 56 people, 20 came. Booked should be at least the bot bookings that are still on the calendar (32) plus desk-deleted ones caught by chat `outcome`; came ≈ 20 or more (desk payments without check-in add to it). Write the comparison into the commit message. **A gap that is not explained stops the plan here** — report it to the owner.
- [ ] **Step 6: Commit** — `git commit -m "Marketing analysis: nightly builder, cron and dry run (Asnany Nov: …)"`

### Task 8: Claude advice

**Files:**
- Create: `src/lib/marketing/advice.ts`, `src/lib/marketing/adviceServer.ts`
- Modify: `package.json` (`npm install @anthropic-ai/sdk`), `src/app/api/automation/marketing-analysis/route.ts`
- Test: `tests/marketingAdvice.test.mts`; script `test:marketing-advice`

**Interfaces:**
- Consumes: Task 6 `MonthAnalysis`; `logAiCreditUsage` (`src/lib/aiCreditLog.ts:116`).
- Produces:
  - `type AdviceItem = { ar: string; en: string }`
  - `type Advice = { happened: AdviceItem[]; actions: AdviceItem[]; warnings: AdviceItem[]; model: string; writtenAt: number; inputHash: string }`
  - `adviceInput(current: MonthAnalysis, history: MonthAnalysis[], today: string): object` — `all` slice only, every `patients` array removed, each ad flagged `tooEarly: people < 20 || daysRunning < 14` (`daysRunning` from `firstSeen` to month end or `today`, whichever is earlier), plus 6 months of `{ month, totals }`.
  - `adviceHash(input: object): string` — sha256 of key-sorted JSON.
  - `ADVICE_SCHEMA` (JSON schema: object with arrays `happened` ≤4, `actions` ≤5, `warnings` ≤5 of `{ ar: string, en: string }`, `additionalProperties: false`, all required) and `ADVICE_SYSTEM_PROMPT` (string).
  - `parseAdvice(text: string): Pick<Advice, "happened" | "actions" | "warnings"> | null`
  - `const MARKETING_ADVICE_CREDITS = 2` (final value set in Task 16)
  - `writeAdvice(clinicId: string, month: string, opts: { force?: boolean; now: number }): Promise<"written" | "unchanged" | "paused" | "failed">`

`ADVICE_SYSTEM_PROMPT` must say, in plain words: you are a dental clinic's marketing analyst; Egyptian Arabic (`ar`) and plain English (`en`) for every item, same meaning; use only numbers present in the input; every action names its ad or source and the number behind it; for ads marked `tooEarly` say it is too early to judge; never guess a missing cost (`spend: null`); money is everything those patients paid so far; short items, one idea each.

The call (verify names against the installed SDK; if `fallbacks` is not in its types, keep the field and cast the params object):

```ts
client.beta.messages.create({
  model, max_tokens: 16000,
  thinking: { type: "adaptive" },
  output_config: { effort: "high", format: { type: "json_schema", schema: ADVICE_SCHEMA } },
  betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
  system: ADVICE_SYSTEM_PROMPT,
  messages: [{ role: "user", content: JSON.stringify(input) }],
});
```

- [ ] **Step 1: Write the failing tests:** `adviceInput` output contains no `patients` key and none of the seeded patient names (`JSON.stringify` search); an ad with 19 people is `tooEarly`, one with 20 people running 20 days is not; `adviceHash` is equal for the same input with keys in another order and different when one number changes; `parseAdvice` accepts a valid reply, returns `null` for invalid JSON, for an item missing `ar`, and for an empty string item.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `advice.ts`, then `adviceServer.ts`: no key → write `advicePaused: "no_key"` and return `"paused"`; same `inputHash` and no `force` → `"unchanged"` (no call); `stop_reason === "refusal"` or unparseable → `"failed"`, previous advice kept; `Anthropic.AuthenticationError`/`PermissionDeniedError`, or a 400 whose message mentions credit → `advicePaused: "no_credit"`, `"paused"`; success → write `advice` and delete `advicePaused`, then `logAiCreditUsage({ clinicId, feature: "marketing_analysis", credits: MARKETING_ADVICE_CREDITS, detail: month, usage: { model, apiCalls: 1, inputTokens, outputTokens, thoughtTokens: 0, cachedTokens } })`. Errors go to `reportServerError`; the key never appears in a log line.
- [ ] **Step 4: Cron.** After `rebuildClinic`: `writeAdvice(clinic, currentMonth)`; on the 1st (Cairo) also `writeAdvice(clinic, previousMonth, { force: true })`.
- [ ] **Step 5: Run** `npm run test:marketing-advice` — Expected: PASS. Typecheck clean.
- [ ] **Step 6: Commit** — `git commit -m "Marketing analysis: Claude writes the month's advice"`

### Task 9: Permission and API routes

**Files:**
- Modify: `src/config/permissionsCatalog.ts` (after `access.marketing`, ~62)
- Create: `src/lib/marketing/patientTreatments.ts`, `src/app/api/marketing/analysis/route.ts`, `src/app/api/marketing/analysis/refresh/route.ts`, `src/app/api/marketing/analysis/patient/route.ts`, `src/app/api/marketing/analysis/settings/route.ts`
- Test: `tests/marketingTreatments.test.mts` (`test:marketing-treatments`), `tests/marketingAnalysisRoute.test.mts` (`test:marketing-route`, emulator)

**Interfaces:**
- Consumes: Tasks 6-8; `requireStaffPermission`, `requireAdminUser`, `clinicHasFeature`; `parseLedgerProcedureDescription` (`src/lib/ledgerProcedureParse.ts:2`).
- Produces:
  - Catalogue item `{ id: "marketing.analysis", labelEn: "See marketing analysis", labelAr: "عرض تحليل التسويق", hintEn: "Money and patient names per ad. Owners and Admins always see it.", hintAr: "الفلوس وأسماء المرضى لكل إعلان. المالك والمديرين بيشوفوه دايماً." }` — not `defaultOn`.
  - `type TreatmentRow = { date: string; treatment: string; tooth: string; dentist: string; price: number; paid: number; remaining: number }`; `patientTreatmentRows(rows: Array<Record<string, unknown> & { id: string }>): TreatmentRow[]` — procedure rows not deleted/cancelled; `price = Number(cost ?? amount) || 0`; `paid` = sum of `paid || amount` over payment rows with `procedureId === id`; `remaining = max(price − paid, 0)`; `tooth` = `teeth` from `parseLedgerProcedureDescription(description)` joined with ", "; `treatment = serviceName || procedureLine`; `dentist = doctorName`; newest first.
  - `GET /api/marketing/analysis?clinicId&month&branch` → `{ ok, month, slice: Slice, advice: Advice | null, advicePaused: string | null, builtAt, refreshAvailable: boolean, currency, metaConnected, history: Array<{ month; totals: Ladder }> }` (history = up to 6 months ending at `month`, `all` slice).
  - `POST /api/marketing/analysis/refresh { clinicId, month }` → `rebuildClinic` + `writeAdvice(force)`; once per clinic per Cairo day via `marketing_analysis/{clinicId}__state.refreshDay`; second call → 429 `{ ok: false, error: "once_a_day" }`.
  - `GET /api/marketing/analysis/patient?clinicId&patientId` → `{ ok, rows: TreatmentRow[] }`.
  - `PUT /api/marketing/analysis/settings { clinicId, currencyRate }` (Admin) → writes `settings/marketing_analysis.currencyRate` (number > 0, else 400).
  - Every route: `clinicHasFeature(clinicId, "marketingText")` or 403; the three reads use `requireStaffPermission(request, clinicId, "marketing.analysis", { allowInactive: true })`.

- [ ] **Step 1: Treatment rows test** (`tests/marketingTreatments.test.mts`): a procedure cost 3000 with two payments (1000, 500) → paid 1500, remaining 1500; description `"Crown (T: 16) | …"` → tooth "16"; a deleted procedure is absent; an overpaid procedure → remaining 0.
- [ ] **Step 2: Run** — FAIL. **Step 3:** implement `patientTreatmentRows`. **Step 4:** PASS.
- [ ] **Step 5: Catalogue + routes** as in Interfaces.
- [ ] **Step 6: Route test** modelled on `tests/recycleBinCascade.test.mts` (cached emulator jar on a free port, unsigned tokens, fake `accounts:lookup`; see the route-tests memory). Seed clinic `features.marketingText: true`, one `marketing_analysis/{clinic}__2026-11` doc with a patient name "Mariam Test", ledger rows; users: Admin, Receptionist without the permission, Receptionist with `marketing.analysis`. Assert:
  - receptionist without → 403 on `GET analysis` and `GET patient`, and the body text does not contain "Mariam Test";
  - receptionist with → 200 and `slice.sources` present;
  - Admin → 200 with no permission list;
  - clinic without the add-on → 403;
  - `POST refresh` twice the same day → second is 429.
- [ ] **Step 7: Run** `npm run test:marketing-route` and `npm run test:permissions` — PASS.
- [ ] **Step 8: Commit** — `git commit -m "Marketing analysis: permission and API routes"`

### Task 10: The Analysis tab

**Files:**
- Create in `src/components/marketing/analysis/`: `text.ts`, `AnalysisTab.tsx`, `BigNumbers.tsx`, `AdviceCard.tsx`, `AnalysisCharts.tsx`, `SourceTable.tsx`, `AdPatients.tsx`, `DataWarnings.tsx`, `ManualSpendCard.tsx`
- Modify: `src/app/(dashboard)/marketing/page.tsx` (`type Tab` 86, `tabs` 1235-1244, default tab 185)

**Interfaces:**
- Consumes: Task 9 routes and types; `useActiveBranch().scopeBranchId`; `chartKit` (`Bars`, `ChartFrame`, `INK`, `MARK`, `GRID`, `TICK`), `reportKit` (`DeltaFigure`, `FigureRow`, `DataTable`, `MonthBars`).
- Produces: `<AnalysisTab clinicId: string; isAr: boolean; canEditSpend: boolean />`.

Layout (spec §8): month picker + "Updated HH:MM · Refresh now" (button disabled when `refreshAvailable` is false) → `BigNumbers` (Spent, New people, Paying patients, Money, Return, each `DeltaFigure` vs previous month from `history`) → `AdviceCard` (three groups, one short item per bubble; "AI advice paused" when `advicePaused`; written date under it) → `AnalysisCharts` (ladder `Bars`; spend vs money 6 months — Recharts bars, spend in `GRID`, money in `INK`, current month's money in `MARK`; money by source `Bars`; cost per paying patient per ad `Bars`, `warn` on the costliest) → `SourceTable` (source → campaign → ad rows; on phones (`< lg`) cards) → `AdPatients` under an opened ad (name, arrival, money, step, "Open file" `Link` to `/patients/{id}`, a chevron that loads `GET …/patient` and shows date, treatment, tooth, dentist, price, paid, remaining) → `DataWarnings` (unknown source ≥ 30% of new patients → link to the Patient sources settings section; `!metaConnected` → "Meta not connected — cost missing"; foreign currency without rate → inline rate input for admins calling `PUT …/settings`) → `ManualSpendCard` (the hand-typed spend per source for the month: move the existing editor from the Results tab — state ~1077-1099 and its JSX inside 2275-2499 — unchanged in storage `marketing_settings/spend-YYYY-MM`).

Empty month (`totals.people === 0` and no spend) → one `ReportEmpty`-style line, no charts.

- [ ] **Step 1: Build the components** per the layout. All copy in `text.ts` as `{ en: {...}, ar: {...} }`.
- [ ] **Step 2: Wire the tab.** Add `"analysis"` to `Tab`, first in `tabs`, default when the user can see it (Owner/Admin by role, else `marketing.analysis` in their permissions — same check the layout uses for other permissions); otherwise default stays as today.
- [ ] **Step 3: Verify.** Typecheck; run the cron once locally for the demo clinic and Asnany (`curl` the route with the superadmin token, or call `rebuildClinic` via the dry-run script with `--write`), open `/marketing` on PC and phone width, Arabic and English: numbers match the dry run, charts render, an ad opens its patients, a patient's treatments drop down, "Open file" opens the file, refresh works once and then is disabled. Screenshots saved under the worktree's `.screenshots/` (not committed).
- [ ] **Step 4: Commit** — `git commit -m "Marketing: the Analysis tab"`

---

## Part C — Meta ad-account connection

### Task 11: Nightly Meta spend pull

**Files:**
- Create: `src/lib/marketing/metaInsights.ts`, `src/lib/marketing/metaSpendServer.ts`
- Modify: `src/app/api/automation/marketing-analysis/route.ts`
- Test: `tests/marketingMetaInsights.test.mts`; script `test:marketing-meta`

**Interfaces:**
- Produces:
  - `insightsUrl(actId: string, since: string, until: string, token: string, after?: string): string` — `https://graph.facebook.com/v23.0/act_{id}/insights?level=ad&time_increment=1&time_range={"since","until"}&fields=campaign_id,campaign_name,adset_name,ad_id,ad_name,spend,impressions,clicks,actions&limit=500` (+ `after`)
  - `parseInsights(json: unknown): { rows: SpendRow[]; next: string | null }` — `spend` parsed from Meta's string; rows without `ad_id` dropped
  - `groupByDay(rows: SpendRow[]): Record<string, SpendRow[]>`
  - `pullAdSpend(clinicId: string, today: string): Promise<{ days: number; currency: string | null } | null>` — `null` when no `meta_ad_accounts` doc for the clinic is `enabled`; writes `meta_ad_spend/{clinicId}__{day}` `{ clinicId, day, currency, ads: SpendRow[] , pulledAt }` for the last 35 days (overwrites each day doc).
- Consumes: `meta_integrations/config.systemUserToken`.

- [ ] **Step 1: Tests** with a fixture insights JSON (two ads, two days, string spends `"12.50"`, a paging cursor): rows parsed, `spend === 12.5`, `next` cursor read, a row without `ad_id` dropped, `groupByDay` keys sorted.
- [ ] **Step 2: Run** — FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Cron** — call `pullAdSpend` before `rebuildClinic`; a Graph error is reported and the rebuild still runs on the last stored spend.
- [ ] **Step 6: Commit** — `git commit -m "Marketing analysis: pull each connected ad account's daily spend"`

### Task 12: Superadmin "Ad accounts" + lead ad ids

**Files:**
- Create: `src/app/api/admin/meta-ad-accounts/route.ts`
- Modify: `src/components/superadmin/MetaTab.tsx`, `functions/metaLeads.js` (fields 351, `meta` 414-422)

**Interfaces:**
- Produces: `GET /api/admin/meta-ad-accounts` (superadmin) → `{ ok, accounts: [{ id, name, currency, status }], connected: [{ actId, clinicId, name, currency, enabled }] }` from Graph `me/adaccounts?fields=id,name,currency,account_status` with the system-user token; `POST { actId, clinicId }` writes `meta_ad_accounts/{actId}` `{ clinicId, name, currency, enabled: true, connectedAt }`; `DELETE { actId }` sets `enabled: false`.
- Lead webhook: `fields` gains `ad_id,campaign_id`; `meta` gains `adId`, `campaignId` (only when present — never `undefined`).

- [ ] **Step 1: Route + tab section** — a second card under Pages: account dropdown, clinic dropdown, Connect; a list of connected accounts with Disconnect. If Graph says the token lacks `ads_read`, show that sentence plainly («التوكن محتاج صلاحية ads_read»).
- [ ] **Step 2: Webhook fields.** Edit `functions/metaLeads.js` as above. Run `npm run test:leadinterest` and `npm run test:leadwelcome` — PASS.
- [ ] **Step 3: Verify.** Typecheck. With the current token (no `ads_read`) the tab shows the plain error, nothing breaks. Full check waits for the owner's token (go-live list).
- [ ] **Step 4: Commit** — `git commit -m "Meta: connect a clinic's ad account read-only; leads keep their ad id"` — note in the message that this touches `functions/` (the next push deploys Cloud Functions).

---

## Part D — Removal

### Task 13: Remove the content studio and the occasion job

**Files:**
- Modify: `src/app/(dashboard)/marketing/page.tsx`
- Delete: `src/components/marketing/CasesTab.tsx`, `CaseComposer.tsx`, `DesignStudio.tsx`, `src/app/api/ai/marketing-content/route.ts`, `src/app/api/marketing/cases/route.ts`
- Modify: `src/lib/featureCatalog.ts` (219-234), `src/config/permissionsCatalog.ts` (`access.marketing` label), `functions/index.js` (416)

- [ ] **Step 1: Page.** Remove tabs `create`, `calendar`, `library`, `playbooks`, `cases`, `results` (block ranges 1573-1721, 2501-2708, 2125-2138, 2275-2499 — the referral QR cards and top referrers from Results move to a new `referrals` tab; the hand-typed spend already moved in Task 10); header extras 1480-1556 (health score, credits, brand kit, voice, occasion radar, next-step bar); modals 2713-3496 except anything a kept tab uses; the `emptyChair` logic stays (Follow-ups). Remove the state, handlers and imports that become unused (tsc + eslint tell). Final tabs: `analysis` · `campaigns` (label "Follow-ups"/«متابعة المرضى», incl. empty chairs and the birthdays segment) · `birthdays` (the birthday automation toggle + template, moved out of Reviews) · `reviews` · `referrals`.
- [ ] **Step 2: Files.** Delete the five files; `grep -rn "CasesTab\|CaseComposer\|DesignStudio\|marketing-content\|marketing/cases" src` returns nothing. Keep `marketing_consents` in `permissions.ts`, rules and `restorePlan.ts` (data stays).
- [ ] **Step 3: Catalogues.** `marketingText`: labelEn "Marketing analysis", labelAr «تحليل التسويق», descEn "Which ads and sources bring patients and money, with advice; plus follow-ups, birthdays, reviews and referrals.", descAr «إعلاناتك ومصادرك جابت كام مريض وكام فلوس، مع نصايح؛ ومعاها متابعة المرضى وأعياد الميلاد والتقييمات والترشيحات.». Remove the `marketingDesign` entry from `FEATURE_CATALOG` only (it stays in `TIER_LIMITS` and `types/saas.ts` so stored clinic features still parse). `access.marketing` labelEn "Marketing", labelAr «التسويق», hint without "studio".
- [ ] **Step 4: Occasion job.** Remove `exports.occasionRadarPush` from `functions/index.js` (keep the function body in `marketingAutomations.js` untouched). Check `.github/workflows` for the functions deploy command: if it runs with `--force`, the deployed function is deleted on the next push; if not, add to the go-live list: `npx firebase-tools@latest functions:delete occasionRadarPush --force` (owner's yes first).
- [ ] **Step 5: Verify.** `npx tsc --noEmit -p tsconfig.json`; `npm run lint` (no new errors vs. main); `npm run test:settings`, `npm run test:permissions`, every `test:marketing-*`; `npm run build`. Browser: all five tabs work for an Admin; a receptionist with only `access.marketing` sees four tabs, no Analysis.
- [ ] **Step 6: Commit** — `git commit -m "Marketing: content studio removed; follow-ups, birthdays, reviews and referrals stay"`

---

## Task 14: Go-live checks (no push without the owner's yes)

- [ ] **Step 1: Real AI report.** With the worktree `.env.local` key, run `writeAdvice("9W2yESJBVvKomhSRkL9m", "2026-11", { force: true })` through a one-off script that writes to a **copy** doc id (`…__2026-11__preview`, deleted afterwards). Show the owner the Arabic and English advice. Record input/output tokens and the dollar cost (current Opus 5 price from the Anthropic pricing page), then set `MARKETING_ADVICE_CREDITS` so one credit stays above our cost like the other features (see ai-credit-cost memory). Commit.
- [ ] **Step 2: Whole-branch review** (fresh reviewer) and fix what it finds.
- [ ] **Step 3: Owner's list**, given in plain words: add `ANTHROPIC_API_KEY` and `MARKETING_AI_MODEL` to Vercel (Production); give the Meta system user `ads_read` and a new token; per clinic, share the ad account read-only; the `occasionRadarPush` delete if Task 13 Step 4 said so.
- [ ] **Step 4: Updates entry (AR/EN) and Help article** (`src/content/help/{en,ar}/` — replace any content-studio article with "Marketing analysis") drafted and shown to the owner; posted only on his yes.
- [ ] **Step 5: Ask the owner to push.** On yes: push, watch Vercel + the functions deploy, run the cron once for Alpha and Asnany, open the page live.
