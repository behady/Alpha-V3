# Media buying, Part 2: Advisor (implementation plan)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (owner rule: no subagents).

**Goal:** Every morning Claude reads each Advisor clinic's ad scores, playbook and recent actions and proposes
moves (raise / lower budget, pause, resume, new ideas). A code guard drops unsafe moves. Staff Approve (one or
all), which applies the move on Meta and logs it with Undo. A red **Stop all** pauses every managed campaign.

**Architecture:** A small Marketing API client (`src/lib/ads/meta*.ts`) reads the managed campaigns' structure
and writes only two things: a daily budget and an ACTIVE/PAUSED status. Claude (`decide.ts`) returns structured
moves via JSON-schema output, like the marketing advice. `guard.ts` is pure and has the final say. Suggestions,
actions and the playbook are top-level server-only docs.

**Spec:** `docs/superpowers/specs/2026-12-20-media-buying-design.md` §1 (lanes/playbook), §2 (modes), §6, §7, §11.2.

## Global Constraints

- Branch `claude/ads-advisor` from origin/main. CRLF in new src files is fine (git normalises).
- Meta writes only: `POST /{id}` with `daily_budget` or `status` (ACTIVE|PAUSED), and only on objects inside
  `settings.managedCampaignIds`. Nothing else ever writes to Meta in Part 2.
- Meta budgets are in the account's minor unit (EGP piasters): `daily_budget: "50000"` = 500 EGP.
- Guard limits (from spec §6): budget change ≤ ±20% per move and per day per object; never above daily cap
  (sum of managed daily budgets) or a monthly cap projection; only managed objects; never undo a human change
  from the last 48 h; resume never on a "weak" ad; raise never on an ad set whose ads are all weak or fatigued.
- Modes: `off | advisor`. Autopilot stays "coming soon" (Part 3).
- Moves in Part 2: `raise | lower | pause | resume | propose_idea`. promote / retire / widen_area / tune_value
  are Part 3 (they need new ad sets or tuning).
- Claude model: `DEFAULT_MARKETING_AI_MODEL`; credits per morning run: `ADS_ADVISOR_CREDITS = 30` from the
  clinic's monthly AI credits (reserve, charge after the suggestions are stored).
- Every Approve / Undo / Stop all writes `ad_actions/{id}` and a history row.
- Unapproved suggestions expire at the next morning run.

## Review Focus

1. Approving a suggestion made yesterday after someone changed the budget on Meta: re-read Meta, re-guard, and
   refuse if the object no longer matches the suggestion's `from`.
2. Undo after someone changed the object again on Meta: refuse, say why.
3. Claude returns a move for an ad set that is not managed / a made-up id: dropped by the guard, never applied.
4. A clinic with mode advisor but no managed campaigns or no target: no Claude call, no credits spent.
5. Stop all when Meta refuses one campaign: the others still pause; the failures are listed.

---

### Task 1: Marketing API client
- Create `src/lib/ads/metaAds.ts` (pure): `structureUrl(actId, token)` (campaigns with `id,name,status,effective_status,daily_budget,lifetime_budget,objective,updated_time` and nested `adsets{id,name,status,effective_status,daily_budget,updated_time,campaign_id}`); `parseStructure(json): MetaCampaign[]`; `toMajor(minor: string|number): number`; `toMinor(major: number): string` (rounded).
- Types: `MetaAdSet = { id; name; status; effectiveStatus; dailyBudget: number | null; updatedTime: number | null; campaignId }`; `MetaCampaign = { id; name; status; effectiveStatus; dailyBudget: number | null; objective; updatedTime; adsets: MetaAdSet[] }` (budgets in major units; a campaign budget means CBO).
- Create `src/lib/ads/metaAdsServer.ts`: `type MetaFetch = (url: string, init?: RequestInit) => Promise<unknown>`; `fetchStructure(clinicId, f?): Promise<MetaCampaign[]>`; `setDailyBudget(objectId, major, f?)`; `setStatus(objectId, "ACTIVE"|"PAUSED", f?)`. Token via the system-user token; errors token-free.
- Test `tests/adsMetaClient.test.mts`: parse nested structure, minor/major, a write builds `POST https://graph.facebook.com/v23.0/{id}` with the right form field and never a token in a thrown message.

### Task 2: Settings for Advisor + structure route
- `settings.ts`: `mode: "off" | "advisor"`; `managedCampaignIds: string[]` (≤50, digits only). Tests extended.
- `GET /api/marketing/ads/structure?clinicId=` (permission `marketing.ads`): the account's campaigns for the
  "which campaigns may the system manage" picker.

### Task 3: Guard (pure)
- `src/lib/ads/guard.ts`: `type Move = { id; kind; objectId?; objectType?: "campaign"|"adset"|"ad"; from?: number|string; to?: number|string; reason; evidence }`; `guardMoves(moves, ctx): { kept: Move[]; dropped: Array<{ move: Move; why: string }> }` with `ctx = { structure, managedCampaignIds, settings, scores, recentActions, now }`.
- Tests: one per rule in Global Constraints, plus made-up ids and duplicate moves on one object.

### Task 4: Claude decides
- `src/lib/ads/decide.ts` (pure): `advisorInput(...)`, `advisorRequest(model, input)` (JSON schema: `moves[]`, `playbookNotes[]` ≤ 12 Arabic lines), `readAdvisorReply(text): { moves; notes } | null`.
- `src/lib/ads/advisorServer.ts`: `runAdvisor(clinicId, today, opts)` → skip reasons (`mode_off`, `no_managed`, `no_target`, `no_scores`, `no_key`, `no_credits`), else call Claude, guard, store `ad_suggestions/{clinicId}__{day}` (`{ moves: [...{status:"pending"}], dropped, model, builtAt }`), expire older pending, update `ads_playbook/{clinicId}` (`notes`, `labels` pools, `updatedAt`), charge credits.
- Tests with a recorded reply: bad JSON → null; the stored doc keeps only guarded moves.

### Task 5: Approve, Reject, Undo, Stop all
- `src/lib/ads/apply.ts` (pure): `checkStillValid(move, structure)`; `undoPlan(action, structure)`.
- `src/lib/ads/applyServer.ts`: `approveMove`, `rejectMove`, `undoAction`, `stopAll` (with injectable `MetaFetch`).
- Routes under `/api/marketing/ads/`: `approve` (`{clinicId, day, moveIds[]}`), `reject`, `undo` (`{clinicId, actionId}`), `stop-all`. All `marketing.ads` + add-on; history rows.
- Tests with a fake Meta: approve applies and logs before/after; stale `from` refused; undo refused after a later change; stop-all partial failure listed.

### Task 6: Morning cron
- `GET /api/automation/ads-advisor` (cron 10 1 * * *, also `?clinicId=`), each clinic in try/catch; `vercel.json`.

### Task 7: UI
- Mode switch (Off / Advisor; Autopilot "قريباً"); managed-campaigns picker in settings; Suggestions card
  (reason, from → to, Approve / Reject, Approve all); History with Undo; Playbook card; red Stop all with a
  confirm.
- Source test: only `/api/marketing/ads*` paths; Stop all asks for confirmation.

### Task 8: Ship
- tsc, eslint, all ads/marketing tests, restorePlan lists `ad_suggestions`, `ad_actions`, `ads_playbook`.
- Push branch, CI green, owner's yes, fast-forward main. Then Alpha Dental: pick the managed campaigns, set
  the target, switch to Advisor.
