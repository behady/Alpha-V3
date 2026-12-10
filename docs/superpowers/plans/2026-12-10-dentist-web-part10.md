# Dentist web part 10 — Patient notebook (W10) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each patient has one shared notebook of signed entries (who wrote it, when), written through a server route, shown in the website patient file's Notes tab now and the dentist app's Notebook tab later.

**Architecture:** New collection `clinics/{clinicId}/patient_notebook/{entryId}` = `{ patientId, text, uid, name, role, at (server timestamp), branchId? }`. Writes only through `POST /api/patients/notebook` (add) and `DELETE /api/patients/notebook` (hide), Admin SDK, signed with the caller's server-side identity. Reads: client listener (members may read), newest first. Entries are never edited; "Hide" sets `hiddenAt` / `hiddenByName` and the entry disappears from lists.

**Tech Stack:** Next.js 15, Firebase Admin + client, `npx tsx`, emulator route + rules tests.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §6 W10.

## Global Constraints

- **Owner's top rule: old records are not affected.** Only a new collection; the existing Notes tab content (`PatientNotesTab`) keeps everything it shows today — the notebook is added as a new section at its top. No backfill.
- Who may write: any member of the clinic who may open the patient file (same check the existing patient routes use for reading a patient); the name and role are taken from the server, never from the request. Text 1–2000 chars, trimmed.
- Who may hide: the writer of the entry, or the clinic's Owner / Admin. Hidden entries are not shown anywhere (kept for audit).
- Rules: `patient_notebook` is server-written — add it to the list excluded from the member write grant and a `match /patient_notebook/{id}` block (read: clinic members; write: false). Deploy rules by hand before the push (`npx firebase-tools@13 deploy --only firestore:default --project alpha-v2-ffc98`, check "released rules") — only on the owner's yes.
- AI connector: add `patient_notebook` to `MCP_SERVER_ONLY_COLLECTIONS` (`src/lib/mcp/tools.ts`).
- Patient delete cascade: the patient's notebook entries go with the patient to the recycle bin and come back on restore (follow how other per-patient collections are handled in the cascade, memory `patient-delete-cascade`).
- UI (EN / AR): section title "Notebook" / "الدفتر"; box placeholder "Write a note for the team…" / "اكتب ملاحظة للفريق…"; button "Add" / "إضافة"; each entry shows name · role · date/time; "Hide" / "إخفاء" (confirm "Hide this note? It stays in the records." / "نخفي الملاحظة؟ هتفضل محفوظة في السجل."). Empty: "No notes yet." / "لسه مفيش ملاحظات.". Luxury by restraint; yellow is a fill only.
- Never write `undefined`. CRLF. No regex lookbehind in client code. Android frozen. Tests never touch the live project.

## Review Focus

1. A request naming another clinic's patient, a missing patient, or a forged `uid`/`name` in the body.
2. A staff member hiding someone else's entry (refused) vs Owner/Admin (allowed); hiding twice.
3. A browser writing the collection directly → rules deny; members can read only their own clinic's entries.
4. Patient deleted then restored → entries hidden with the patient and back after restore; a permanent delete removes them.
5. Arabic text, 2000-char limit, empty/whitespace text.

---

### Task 1: Route + rules + MCP

**Files:** Create `src/app/api/patients/notebook/route.ts`, `src/lib/server/patientNotebook.ts`; Modify `firestore.rules`, `src/lib/mcp/tools.ts`, `tests/firestore.rules.test.mjs` (notebook section), `tests/mcp.test.mts`; Test `tests/patientNotebookRoute.test.mts` (emulator; `test:notebook-route`, add to the CI emulator job).
- [ ] Failing tests (Review Focus 1-3, 5) → implement → PASS (+ `npm run test:rules`, `test:mcp`) → commit "Patient notebook: signed entries through the server".

### Task 2: Notes tab section + delete cascade

**Files:** Create `src/components/patients/PatientNotebook.tsx`; Modify `src/components/patients/PatientNotesTab.tsx` (section on top; everything else unchanged), the patient delete / restore cascade; Test `tests/patientNotebookUi.test.mts` (`test:notebook-ui`, add to CI) + cascade case in the existing cascade test or the route test.
- [ ] Failing tests (labels EN/AR, newest first, hide shown only to writer/Owner/Admin, cascade Review Focus 4, old Notes tab content still rendered) → implement → PASS (+ `npx tsc --noEmit`) → commit "Notes tab: the patient notebook".

### Task 3: Spec "as built" + full suite

- [ ] Spec W10 "as built". Prepush (first-line cd to this worktree; add new suites; emulator suites only on your own `--config` copy with port 8095 — never 8080/8085). All PASS. Commit "Spec: W10 as built".
