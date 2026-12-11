# Record everything: one history for every clinic

Owner approved the design in chat on 2026-12-10 ("Approve build"). This file is the brief the build
follows. It replaces the unbuilt `2026-10-13-activity-log-v2-design.md` (branch `claude/activity-log-v2`).

## Why

The owner could not answer "who did this, and when?" for an insurance approval whose treatments
vanished. Two logs exist (`system_logs`: one sentence, browser-written, forgeable; `ledger_audit`:
money rows only). Permission changes, approval status changes, logins, exports, prints and file
opens are recorded nowhere. Sara (next project) needs one place to read.

## Owner decisions

- Record every change to a business record (who, when, old value, new value), plus logins, exports,
  prints, and who opened which patient file.
- Readable by the clinic owner and admins only. Reception and dentists never see it.
- Kept forever. No automatic deletion.
- No notice to staff.
- Same database. No second database.
- Nobody can edit or delete a history row, the owner included.

## Where it lives

A ROOT collection, outside `clinics/`: `clinic_history/{clinicId}/rows/{rowId}`.

Why root: every path under `clinics/{clinicId}/` falls under the blanket member grant in
`firestore.rules` unless it is added to the `memberMayWrite` exclusion list, and a rules deploy is
manual and all-or-nothing. A root path that no rule matches is denied to every client by default
(same as `clinic_secrets`). So part 1 needs NO rules change. The build must confirm no rule matches
the path, with a rules-emulator test that a signed-in owner can neither read nor write it.

Reads go through one server route that checks owner/admin. Writes are Admin SDK only.

`system_logs` and `ledger_audit` stay exactly as they are; their readers (old log screen, frozen
Android app, staff report, Sara's `payment_changes`, MCP) keep working.

## The row

```
at            server timestamp
day           "YYYY-MM-DD" in Africa/Cairo (for day filters; never a UTC day)
kind          "change" | "login" | "export" | "print" | "open"
action        change: "create" | "update" | "delete" | "restore" | "purge"
              others: a short stable id, e.g. "sign_in", "app_open", "finance_sheet_xlsx", "receipt"
area          stable id of the kind of record: "patient", "appointment", "payment", "treatment",
              "insurance_approval", "staff", "permissions", "settings", "price", "stock", "lab", ...
collection    Firestore collection name (changes only)
docId         document id (changes only)
patientId     when the row is about one patient
patientName   snapshot at write time
label         short human label of the record ("Approval C0099000111/1", "Composite filling #16")
byUid, byName, byRole   the person; "system" + the job name for crons and the bot
via           the route or screen that did it ("insurance/claims:not-treated", "browser")
source        "server" | "watcher" | "beacon"
changes       [{ field, from, to }] only fields that differ; max 40; each value cut at 500 chars
               with `cut: true`; a big map/array (teeth chart, lines) lists the changed keys
device        short label from the user agent ("Chrome on Windows", "Android app") for login/open
```

Never stored: passwords, tokens, anything under `clinic_secrets`, raw file bytes. No field is ever
`undefined` (Firestore rejects the write).

## Three ways a row gets written

1. **Server routes (part 1).** One helper, `src/lib/server/history.ts`: a pure `buildHistoryRow`
   (diff, caps, Cairo day) and two writers: `addHistoryToBatch(batch|tx, row)` so the row commits with
   the change where the route already uses a batch or transaction, and `writeHistory(row)` for the
   rest, which catches and reports and never fails the business action.
   Covered in part 1: money (`ledger_audit` writer also emits a history row), treatments
   (`/api/clinical/procedures`), appointment delete, insurance approvals (create, edit, every status
   change, line status, finish month, collect share), staff settlements, stock, call reminders,
   discount requests, recycle bin (delete, restore, purge), users and permissions
   (`admin/update-user`, `delete-user`, `staff/create`, `invites/accept`, `transfer-ownership`,
   `reset-password`, `rename-staff`), and settings written by a server route.
2. **The watcher (part 2).** Browser writes get a signature (`_by` uid, `_at` server time) and one
   Cloud Function with an explicit list of collections writes the row with before/after. Writes
   within two minutes by the same person on the same record merge into one row. Browser hard deletes
   (lab cases, lab payments) move to a server route. Chat traffic, notification read marks, queues and
   AI counters are not watched.
3. **Signals (part 1).** One authenticated route `POST /api/history/event` (modelled on
   `/api/usage/beat`: Bearer token, clinic membership read server-side, name and role taken from the
   server, never from the body). The body carries only `kind`, `action`, optional `patientId`, optional
   `label`. Sent fire-and-forget with `keepalive` from: explicit sign-in; first app open of the day;
   every Excel/PDF export and every print (wrap the shared helpers: `printSrcDoc`, `reportExcelUtils`,
   then the remaining direct callers); a patient file opening (patient page, diagnosis, prescription,
   ortho case, chair pop-up, booking pop-up when it shows a saved patient).
   Opens use a deterministic id (`open_{uid}_{patientId}_{10-minute bucket}` with `.create()`) so a
   re-render or refresh does not write twice. `app_open` is one row per person per day per clinic.

Part 3 is the rules lock (`_by == request.auth.uid`, `_at == request.time` on watched collections).

## Reading it

`GET /api/history?clinicId=&day=|from=&to=&byUid=&patientId=&kind=&area=&cursor=` — owner and admin
only (`clinicRoles` Owner/Admin or superadmin), 50 rows a page, newest first.

Screen: the existing Settings → Activity log entry opens the new **History** screen. Filters in one
row: person, patient (search), date, type. Each row is one sentence in the user's language built
from `kind`/`action`/`area`/`label` ("Faten marked approval C0099000111/1 not treated"), time in
Cairo time, and opens to show old → new per field. A small "Older log" link shows the previous list,
since history starts on the day this goes live. The patient file gets a **History** button (owner
and admins only) that opens the same screen filtered to that patient. English and Arabic. Follows
the existing page header and list styling; no new visual language.

## Indexes

Queries are `where(<one field> ==) + orderBy(at desc)`. Add the composite indexes to
`firestore.indexes.json` (`rows`: day+at, byUid+at, patientId+at, kind+at, area+at). The build must
probe production read-only to learn whether this Enterprise-edition database needs them deployed
before the screen works, and report it; an index deploy is a separate step with the owner's yes.

## What this does not do

- No history before go-live.
- Exports, prints and opens are sent by the browser, so a technical person could block them.
- No alerts, no proactive reports, no Sara tool (next project).
- No Android work (frozen).
- No change to `system_logs`, `ledger_audit`, backups' clinic collection lists, or any rule in part 1.

## Safety for live clinics

Part 1 adds writes to a new path and one new screen. It changes no existing record, no rule, no
Cloud Function. A history write that fails never fails the action it describes. Proof before push:
all CI suites, the rules-emulator test for the new path, route tests on the Firestore emulator for
at least insurance status change, permissions change, and the event route.

## Cost

About 1 KB a row. Estimated earlier at $9 to $23 a month at 50 clinics for all changes; opens and
prints add a little. Revisit at 20 GB or $25 a month.
