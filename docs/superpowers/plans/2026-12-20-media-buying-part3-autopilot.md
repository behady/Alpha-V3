# Media buying, Part 3: Autopilot — Implementation Plan

> For agentic workers: executed inline (owner rule: no subagents). TDD per task.

**Goal:** Autopilot mode: the morning moves apply by themselves (still behind the guard), a 30-minute
daily-cap check stops spend, WhatsApp notes say what happened, and the tuned values adjust themselves
within hard limits.

**Spec:** `docs/superpowers/specs/2026-12-20-media-buying-design.md` §2, §4, §6, §11 step 3.

## Global constraints
- Every Meta write goes through `guardMoves` / `planApply` and leaves an `ad_actions` row with Undo.
- Autopilot only after ≥ 7 days in Advisor (spec §11: a week in Advisor first) — enforced in code.
- New ads are never created here (Part 4).
- Money push = SENSITIVE: owner's yes (given 2026-12-20: "start part 3"; push still asks).

## Tasks
1. **Settings:** `mode: "off" | "advisor" | "autopilot"`, `advisorSince` (server-set). The settings route
   refuses autopilot before 7 days of advisor (409 `autopilot_locked`), keeps `advisorSince` while in
   advisor/autopilot, clears it on off. Tests: adsLabelsSettings, adsRoutes.
2. **tune_value move:** `{ kind: "tune_value", key: keyof TunedValues, to }`. Guard: known key, inside
   `cleanSettings` bounds, step ≤ 25% of the current value, one per key per day. Apply = settings
   write with an `ad_actions` row (`objectType: "setting"`), Undo restores. Tests: adsGuard, adsApply.
3. **Autopilot run:** after the guard, `runAdvisor` applies every kept move (ideas stay for a person)
   through `approveMoves` with actor `{ uid: "autopilot", name: "Autopilot" }`. Before Claude, campaigns
   stopped by yesterday's cap check are turned back on (guarded resume). Tests: adsDecide (source pins).
4. **Cap check cron** `/api/automation/ads-cap` every 30 min: for autopilot clinics with a daily cap,
   today's spend of managed campaigns (insights `date_preset=today`, `level=campaign`); at or over the
   cap → pause managed active campaigns, `ad_actions` kind `cap_stop`. Pure `capBreached`. Tests: adsCap.
5. **WhatsApp notes:** catalogue event `adsAutopilot` (Owner/Admin, bell + push + WhatsApp on), one note
   after each autopilot run and each cap stop. Regenerate `functions/notificationCatalog.js`.
6. **UI:** Autopilot choice (locked with days left), tune_value words, "Autopilot" as the actor.
7. **Ship:** full suite, CI, owner's yes.
