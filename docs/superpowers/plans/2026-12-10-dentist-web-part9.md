# Dentist web part 9 — Agreed work in the booking pop-up + clinical-notes tab (W5 + W6) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reception can book a patient's agreed plan work into an appointment from the booking pop-up (tick boxes, next plan visit pre-ticked, length = the ticked jobs' minutes) without charging anything, and the clinical-notes tab shows upcoming plan visits on top, then past visits, with search and filter chips.

**Architecture:** A booking stores which plan jobs it holds on the appointment doc: optional `planItems: [{ planId, optionId, lineId, visit, serviceName, teeth, minutes }]`. Nothing is written to the plan or the ledger. "Booked" is derived: an appointment holding that line+visit whose status is not cancelled / no-show. A cancelled or no-show appointment therefore releases the job by itself (no trigger, no money). Plan Start (part 8) passes the booked appointment's id when that appointment is today, so the note lands on it.

**Tech Stack:** Next.js 15, Firebase client + Admin, `npx tsx` tests, emulator route tests.

**Sources:** spec `docs/superpowers/specs/2026-12-06-dentist-app-design.md` W5, W6, decision 6 (final); part 8 code `src/lib/planProgress.ts` (`lineStates`, `nextAction`, `stateWords`), `src/components/patients/plan-v2/` (`jobActions.ts`, `PlanBuilder.tsx`), `src/lib/plansV2.ts` (`buildSchedule`, `lineVisitIndexes`).

## Global Constraints

- **Owner's top rule: old records are not affected.** Appointments without `planItems` save, show, move, cancel and delete exactly as today. Hand-typed treatments in the booking pop-up work exactly as today (still created and charged on save the way they are now). No backfill.
- **Money (owner, final):** booking never charges; cancel / no-show never removes money. → this part writes no ledger rows and calls no money route from the booking path.
- Agreed-work box: shown only when the patient has an Active v2 plan with jobs that are not done, not cancelled and not already booked in a live appointment. Grouped by plan visit ("Plan "{title}" · Visit 2"); the next unbooked plan visit is pre-ticked. Labels: "Agreed work" / "الشغل المتفق عليه"; empty → box hidden.
- Booking length: when the desk has not typed a length, it becomes the sum of the ticked jobs' minutes (min 15); the desk can still change it.
- Ticked jobs are written to `planItems` on the appointment (omit the key when none). Editing an existing appointment can add or remove agreed jobs. Rules: appointments are already member-writable — confirm no rules change is needed (if one is, stop and report).
- Plan tab: each line visit shows "Booked · Sat 14 Dec" / "محجوز · السبت ١٤ ديسمبر" from live appointments; part 8 Start passes `appointmentId` when that booked appointment's date is today (clinic timezone).
- Clinical-notes tab (W6), keep today's sort/group settings working: new optional top section "Coming up" / "اللي جاي": upcoming plan visits from Active plans ("Plan A · Visit 2 · not booked yet" / "… · Sat 14 Dec"), then past visits as today. A search box (service, tooth, dentist, note text), status chips (Planned / Ongoing / Completed), insurer chips (from the notes' payers), and a "Plan "{title}" · Visit 2" chip on cards that carry plan fields. Filters are view-only, nothing saved.
- Never write `undefined`. Repo CRLF. No regex lookbehind in client code. Android frozen. Tests never touch the live project. Design: luxury by restraint; yellow accent is a fill only.

## Review Focus

1. An appointment without `planItems`: create / edit / move / cancel / no-show / delete payloads byte-identical to today.
2. The same plan job ticked in two appointments: the second booking pop-up no longer offers it while the first is live; after the first is cancelled it is offered again.
3. Booking a job that was already charged (part 8) and Start on the booked day: the note goes on that appointment, still one charge.
4. A plan edited after booking (line deleted or option switched): the appointment chip shows the stored service name, nothing crashes, nothing is charged.
5. Clinical-notes filters with 200+ notes and Arabic search text; old notes (no plan fields) still show in the same order with today's settings.

---

### Task 1: `src/lib/planBooking.ts` — derive bookings, offer list

**Produces:** `PlanItem` type; `toPlanItems(raw)` (tolerant parse); `liveBookings(appointments) → Map<"lineId:visit", { appointmentId, date }>`; `agreedWorkOffer(plans, notes, appointments, today) → Array<{ planId, title, visit, items: PlanItem[], preTicked }>`; `bookingMinutes(items)`; `upcomingPlanVisits(plans, notes, appointments)` for the notes tab.
- [ ] Failing tests (Review Focus 2, 4; cancelled / no-show release; done / cancelled / charged-and-started lines not offered as new work but a charged-not-started line is; minutes sum) → implement → PASS → commit "Plan booking: what can be booked, what is booked".

### Task 2: Booking pop-up "Agreed work"

**Files:** `src/components/BookingModal.tsx`, `src/lib/bookingService.ts` (pass `planItems` through create / update only when present), appointment edit path; Test `tests/agreedWorkUi.test.mts` (`test:agreed-work-ui`, add to CI).
- [ ] Failing tests (box hidden with no plan; pre-tick; length auto; payload has `planItems` only when ticked; no money call from the agreed-work path; old payload unchanged) → implement → PASS (+ `npx tsc --noEmit`) → commit "Booking pop-up: agreed work from the plan, no charge".

### Task 3: Plan tab "Booked" + Start on the booked day

**Files:** `src/components/patients/plan-v2/PlanBuilder.tsx`, `PlanSheet.tsx`, `jobActions.ts`; tests in `tests/planActionsUi.test.mts`.
- [ ] Failing tests (booked label; Start passes appointmentId only for today's booking; Review Focus 3) → implement → PASS → commit "Plan tab: booked visits, Start lands on today's appointment".

### Task 4: Clinical-notes tab (W6)

**Files:** `src/components/clinical-notes/index.tsx`, `TimelineCard.tsx`, `ordering.ts`; Create `src/components/clinical-notes/NotesFilters.tsx`; Test `tests/clinicalNotesFilters.test.mts` (`test:notes-filters`, add to CI).
- [ ] Failing tests (filter logic as pure functions incl. Arabic search; plan chip text; "Coming up" section from `upcomingPlanVisits`; Review Focus 5) → implement → PASS → commit "Clinical notes: coming-up plan visits, search and filters".

### Task 5: Spec "as built" + full suite

- [ ] Spec W5/W6 "as built". Prepush (first-line cd to this worktree; add new suites; if 127.0.0.1:8085 is busy, run emulator suites with a temporary `--config` copy of firebase.json on port 8095 — never against another session's emulator). All PASS. Commit "Spec: W5 and W6 as built".
