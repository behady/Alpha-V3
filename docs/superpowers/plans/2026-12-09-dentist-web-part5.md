# Dentist web part 5 — Discount limits and approvals (W7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each person can have their own maximum discount %. A discount above it no longer bounces: the treatment saves without the extra discount and a discount request goes to the Owner and Admins, who Approve or Decline; the person who asked is told either way.

**Architecture:** A per-staff field `discountLimitPercent` overrides the clinic's rule (`settings/discounts.maxDiscountPercentNonAdmin`, default 20). The two server doors that refuse over-limit discounts today (`/api/clinical/procedures` `priceRequest`, `/api/finance/ledger` `updateRow`) instead save without the extra discount and write a `discount_requests` doc (server-only collection). A new route decides requests; Approve applies the discount through the ledger's existing update logic. Three new alerts; a "Discounts waiting" card for Owner/Admin.

**Tech Stack:** Next.js 15 route handlers, Firebase Admin, Firestore rules, `npx tsx` tests, Firestore-emulator route tests (`tests/punchAlertRoute.test.mts` pattern), rules tests (`npm run test:rules`).

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §5.4, §6 W7.

## Global Constraints

- Owner (2026-12-09): "anything above the limit sends a discount request to the owner and admin." This replaces today's refusal for **every** non-admin (reception too), not only dentists.
- Owner/Admin keep no limit (`isFullAccessRole`), never create requests.
- Limit resolution: the actor's own staff row `discountLimitPercent` (number 0–100) if set, else the clinic rule; `null` clinic rule = no limit. The limit is the **person saving's**, not the treating dentist's.
- Reason rules stay: a discount still needs a reason from the clinic's list, even when it becomes a request.
- "Saved without the extra discount": on create → no discount (full list price); on update → the row keeps its previous discount and price.
- Website dentist mode keeps hiding the discount field (dentists will enter discounts from the phone app).
- New collection `discount_requests` is server-write-only: add it to `memberMayWrite`'s exclusions in `firestore.rules`, read for clinic members. **This push needs a rules deploy** (`--only firestore:default`), after the owner's yes.
- New alert ids (never rename): `discountRequested` (Owner+Admin, bell+push ON by default), `discountApproved`, `discountDeclined` (to the requester only, `rolesFixed`, bell+push ON). Phone group `discount` = `["discountApproved","discountDeclined"]`. Regenerate `functions/notificationCatalog.js` (`npm run gen:notify-catalog`).
- An approval's ledger write must not also raise `discountAbove` (the owner just approved it).
- Repo stores CRLF; keep it on edits. No regex lookbehind in client code. Never write to the live project in tests.

## Review Focus

1. Two quick saves of the same over-limit discount: exactly one pending request per ledger row (a newer request marks the older `stale`).
2. Approve after the row changed (price edited, row deleted, row paid in full): deleted → `stale`, no write; otherwise the discount is applied to the row's current list price and commission recomputed by the existing update logic.
3. Approve/Decline by a non-admin, by an admin of another clinic, or twice: 403 / 403 / 409, no write.
4. Insurance-approval rows (locked today) never produce a request.
5. A receptionist at exactly the limit: saves normally, no request (strictly above only).

---

### Task 1: Limit resolution

**Files:**
- Modify: `src/lib/discountMath.ts` (`allowedDiscount` :124-135, `checkDiscountAllowed` :146-174)
- Test: `tests/discountMath.test.mjs` (`npm run test:discount`)

**Interfaces:**
- Produces: `allowedDiscount(role, permissions, settings, staffLimit?: number | null): number | null` — full-access roles `null`; `staffLimit` (finite 0–100) wins; else today's rule.
- Produces: `discountDecision(input) : { kind: "ok" } | { kind: "refused"; error: string } | { kind: "request"; max: number }` — `refused` only for missing/unknown reason (today's messages), `request` when percent > max.

- [ ] Failing tests: staffLimit 10 beats clinic 20; staffLimit 0 = any discount is a request; staffLimit undefined → clinic 20; clinic `null` → no limit; Admin with staffLimit 5 → `null`; exactly at limit → ok; 10.01% over 10 → request; no reason → refused with today's text.
- [ ] `npm run test:discount` FAIL → implement → PASS (existing checks unchanged) → commit "Discounts: a person's own limit beats the clinic rule".

### Task 2: The request record and the two save doors

**Files:**
- Create: `src/lib/server/discountRequests.ts`
- Modify: `src/app/api/clinical/procedures/route.ts` (`priceRequest` :129-246, refusal at :229-236, 403 at :1367)
- Modify: `src/app/api/finance/ledger/route.ts` (`updateRow` limit check :1128-1140)
- Modify: `firestore.rules` (`memberMayWrite` :208-215; a `match /discount_requests/{id}` read-for-members, write false), `tests/rules*` (whatever `npm run test:rules` runs)
- Modify: callers' toasts — `src/lib/moneyApi.ts` / clinical procedure client helper, `AppointmentMoneyTab.tsx`, `PatientFinance.tsx`, `ServiceEditorDrawer.tsx`: when the answer has `discountRequested: true`, show EN "Saved without the extra discount — sent to the owner for approval." AR "اتحفظ من غير الخصم الزيادة — اتبعت للمالك يوافق عليه."
- Test: `tests/discountRequestsRoute.test.mts` (emulator; `test:discount-requests-route`)

**Interfaces:**
- Consumes: Task 1; `myStaffRow` (`src/lib/server/myStaffRow.ts`) for the actor's `discountLimitPercent`.
- Produces: doc `clinics/{c}/discount_requests/{id}` = `{ status: "pending"|"approved"|"declined"|"stale", ledgerId, clinicalNoteId?, patientId, patientName, description, listPrice, discount: { mode: "percent"|"fixed", value, reason }, percent, limit, requestedByUid, requestedByName, requestedByRole, requestedAt, decidedByUid?, decidedByName?, decidedAt?, branchId? }`.
- Produces: `openDiscountRequest(tx | db, clinicId, fields): Promise<string>` — marks any `pending` request on the same `ledgerId` `stale`, writes the new one, raises `discountRequested` after the response (`after()`), returns the id.
- Route answers gain `discountRequested?: true, discountRequestId?: string`.

- [ ] Failing emulator tests: receptionist (no staff limit, clinic 20) creates a 30% treatment → 200, row `cost` = list price, no discount fields, one pending request with percent 30 / limit 20; same at 20% → no request, discount applied; receptionist with staff limit 35 at 30% → applied; ledger `update` raising 10%→40% → row keeps 10%, request pending; second request on the same row → first `stale`; Admin at 90% → applied, no request; insurance-approval row → unchanged lock error, no request; unknown reason → today's refusal, no request; a member client write to `discount_requests` denied (rules test).
- [ ] FAIL → implement → PASS (+ `npm run test:rules`, `test:ledger`, `test:discount`) → commit "Discounts above the limit become requests instead of refusals".

### Task 3: Decide route + alerts

**Files:**
- Create: `src/app/api/discounts/decide/route.ts`
- Modify: `src/lib/notificationCatalog.ts` (3 events, `PHONE_ALERT_GROUPS.discount`), `functions/notificationCatalog.js` (generated), `tests/notifications.test.mts` (`SOURCES` += the new files)
- Modify: `src/lib/alerts/moneyAlerts.ts` (skip `discountAbove` for an approval write)
- Test: `tests/discountDecideRoute.test.mts` (emulator; `test:discount-decide-route`)

**Interfaces:**
- Produces: `POST /api/discounts/decide { clinicId, requestId, decision: "approve" | "decline" }` → `{ ok: true, status }`. Auth `requireStaffUser(request, clinicId)` then Owner/Admin only (403 otherwise). Not pending → 409 `{ reason: "notPending" }`. Approve: ledger row missing → request `stale`, 409 `{ reason: "rowGone" }`; else apply `{ discountMode, discountPercent|discountFixed, discountReason }` through the same function `updateRow` uses (extract it if needed; do not call the route over HTTP), then request `approved`. Decline: request `declined`, row untouched. Both: alert the requester (`uids: [requestedByUid]`, data `{ screen: "discount", requestId, patientId }`).

- [ ] Failing tests: Owner approves → row discounted, commission recomputed, request approved, `discountApproved` delivered to requester only, no `discountAbove`; Admin declines → row unchanged, `discountDeclined`; receptionist → 403; admin of C2 → 403; approve twice → 409; row deleted → stale + 409; notifications test (every event raised, phone groups list).
- [ ] FAIL → implement → `npm run gen:notify-catalog` → PASS (+ `test:notify`, `test:ledger`) → commit "Discount requests: approve or decline, the asker is told".

### Task 4: Team page limit + "Discounts waiting" card

**Files:**
- Modify: `src/app/(dashboard)/team/SettingsTab.tsx` ("Shifts and pay" :147-164, save rule :249), `team/page.tsx` (`savePay` :537-549 writes `discountLimitPercent`, `deleteField()` when empty), `team/profileKit.tsx` (`ProfileStaff`, `PayDraft`)
- Create: `src/components/dashboard/DiscountsWaitingCard.tsx`
- Modify: `src/components/dashboard/OwnerHome.tsx` (+ `src/lib/ownerAlerts.ts` `NeedsYouKey` "discounts"), `DesktopDashboard.tsx`, `MobileDashboard.tsx` — card shown to Owner/Admin only, only when pending > 0
- Modify: `src/lib/usePricingPolicy.ts` — `maxDiscountPercent` uses the signed-in person's own staff row limit (hint text then matches the server)
- Test: `tests/discountLimitUi.test.mts` (source checks; `test:discount-ui`)

**Interfaces:**
- Consumes: Task 3 route via a client helper `decideDiscount(clinicId, requestId, decision)` in `src/lib/moneyApi.ts`.
- Card: listens to `discount_requests` where `status == "pending"`, newest first; each row: patient, treatment, "30% (limit 20%)", reason, who asked, time; buttons Approve / Decline; empty → card hidden.
- Field label: EN "Discount limit (%)", hint "Empty = the clinic's rule (Settings → Price lists)." AR "أقصى خصم (%)", hint "فاضي = قاعدة العيادة (الإعدادات ← قوائم الأسعار)."

- [ ] Failing source tests: SettingsTab has the field with both labels; savePay writes `discountLimitPercent` and `deleteField()` when blank; card mounted in OwnerHome, DesktopDashboard, MobileDashboard behind an Owner/Admin check; card calls `decideDiscount`; `usePricingPolicy` passes the staff limit into `allowedDiscount`.
- [ ] FAIL → implement → PASS (+ `test:staff`, `test:homeview`, `npx tsc --noEmit`) → commit "Team limit field and the Discounts waiting card".

### Task 5: Spec "as built" + full suite

- [ ] Spec W7 "as built" note (collection, routes, alerts, the reception change, rules deploy needed).
- [ ] Run `scratchpad/prepush.sh` (now reads every CI unit step) plus the three new emulator route tests and `test:rules`; all PASS.
- [ ] Commit "Spec: W7 as built".
