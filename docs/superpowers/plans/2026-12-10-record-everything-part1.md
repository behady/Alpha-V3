# Record everything, part 1: build plan

Spec: `docs/superpowers/specs/2026-12-10-record-everything-design.md`. Part 1 only: no rules, no
Cloud Functions, no Android, no change to `system_logs` / `ledger_audit`.

## Tasks, in order

1. **Pure core** `src/lib/history.ts` (no Firebase import, used by server and browser):
   `buildHistoryRow` (field diff, 40-change cap, 500-char cut with `cut: true`, big map/array as
   changed keys, secret fields dropped, no `undefined`, Cairo day), `openRowId`, `appOpenRowId`,
   `validateHistoryEvent`, `deviceLabel`.
   Test: `tests/historyRow.test.mts` (`npm run test:history`).
2. **Sentences** `src/lib/historyText.ts`: one line per row in English and Arabic, old → new values.
   Test: `tests/historyText.test.mts` (`npm run test:history-text`).
3. **Server writers** `src/lib/server/history.ts`: `addHistoryToBatch(batch|tx, row)` and
   `writeHistory(row)` (never throws, reports to Sentry), path `clinic_history/{clinicId}/rows`.
4. **Server coverage**: users and permissions routes, insurance claims (POST + one row per PATCH),
   money through the `ledger_audit` writer, procedures, appointment delete, settlements, stock,
   call reminders, discount requests, recycle bin, server-written settings. In the batch where the
   route has one, after the write elsewhere.
   Test: `tests/historyRoutes.test.mts` on the Firestore emulator (`npm run test:history-routes`).
5. **Signals** `POST /api/history/event` + browser `src/lib/historySignal.ts`; senders in sign-in,
   app open, `printSrcDoc`, `reportExcelUtils`, other exports/prints, patient-file opens.
   Covered by `tests/historyRoutes.test.mts` (valid, non-member, body name ignored, open dedupe).
6. **Read** `GET /api/history` (Owner/Admin/superadmin, 50 a page, newest first, one equality
   filter in the query, the rest in memory) + indexes in `firestore.indexes.json`.
   Covered by `tests/historyRoutes.test.mts` (Owner, Admin 200; Receptionist, other clinic 403).
7. **Screen** `src/components/settings/HistoryScreen.tsx` opened by Settings → Activity log, "Older
   log" link to the old list; History button in the patient file (owner/admin only).
8. **Rules proof**: `tests/firestore.rules.test.mjs` gains a case that an owner can neither read
   nor write `clinic_history/{clinicId}/rows/x` (no rule change).
9. CI: each new suite added to `.github/workflows/ci.yml` next to its neighbours.
10. Verify: unit suites, tsc, lint baseline, rules suite, emulator route suites, build; local run
    of the screen; read-only index probe on production.
