# Dentist app part 3 — Patients + patient file (reading) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline; the owner ruled out subagents on 2026-12-16).

**Goal:** The dentist finds any patient by name or phone and reads the whole file: alert, history, clinical notes on the chart, photos and x-rays, the notebook (add / hide), and money when allowed.

**Architecture:** Reads are the website's own queries (`patients`, `appointments where patientId`, `clinical_notes where patientId`, `patient_media where patientId`, `patient_notebook where patientId`, `settings/clinic_info.toothNumbering`); money comes from `GET /api/patients/money`; the notebook saves through `/api/patients/notebook`. Pure rules in `apps/staff/src/logic/*.ts` with tests in `tests/staffApp/`; screens are translations of `design/prototype/Patients.dc.html` and `Profile.dc.html`.

**Tech Stack:** Expo SDK 58, Expo Router (patient file = stack route `app/patient/[id].tsx` above the tabs), Firebase JS 13, react-native-svg.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §4, §5.2, §5.3, W3, W6, W8, W10; roadmap `2026-12-16-dentist-app-roadmap.md`.

## Global Constraints

- Looks exactly like the prototype boards; every difference is fixed or listed in `apps/staff/design/differences.md`.
- No website change in this part. No new index: every query is one the website already runs, or a single-field range.
- The patient book is read whole (no cap — the 2,500 cap hid 215 patients); name search uses the website's `patientMatchesSearch`.
- Teeth are stored as international numbers and shown in the clinic's numbering (`toothLabel`).
- Money only with `seesPatientMoney` (the route answers 403 otherwise; the tab is absent, not empty).
- React Compiler is on: no module-level mutable state read while drawing. Sheets call `sheetShown`.
- Pieces that belong to later parts are absent: Plan tab (5), footer buttons Lab order / Follow-up / Procedure note (4, 6), Take photo (4), insurance approvals block on Money (desk's), tooth tap to edit (4).

## Review Focus

1. A clinic with thousands of patients: the search answers while the book is still loading (says so), and never shows "No patient found" before the book has arrived.
2. A patient with nothing: no visits, no notes, no media — every tab says so plainly, nothing crashes.
3. A note whose tooth is "Gen", a word, several teeth, or missing: listed, never drawn on a wrong tooth.
4. Money refused (403) or failing (500 / offline): the tab is absent or says "could not load", never zeros.
5. A notebook save with no signal keeps the text; hiding someone else's entry is not offered.

---

### Task 1: Patients tab
Files: `apps/staff/src/logic/patients.ts`, `tests/staffApp/patients.test.mts`, `src/data/PatientBook.tsx`, `src/data/useRecent.ts`, `app/(tabs)/patients.tsx`, `ui/PatientRow.tsx`; `shared-libs.json` + `src/lib/flexibleSearch.ts`, `src/lib/patientPhone.ts`.
Produces: `PatientLite {id,name,phone,alerts:string[]}`, `patientFromDoc`, `alertsOf(data, lang)`, `phoneShown`, `searchBook(book,q)`, `myGroups(...)`, `patientRowView(...)`.

### Task 2: Patient file shell + History
Files: `logic/file.ts` (header facts, chips, visits timeline, history search + chips), `tests/staffApp/file.test.mts`, `data/usePatientFile.ts`, `app/patient/[id].tsx`, `ui/file/*`; Today: Profile button, "Up next", treatment history on the big card.

### Task 3: Notebook (read, add, hide)
Files: `logic/notebook.ts`, test, `ui/file/Notebook.tsx`; shared `src/lib/patientNotebook.ts`.

### Task 4: Clinical notes tab + chart
Files: `logic/chart.ts` (tooth shapes + layers from the prototype, record per tooth from notes), `logic/clinical.ts` (groups, search, chips), tests, `ui/file/Chart.tsx`, `ui/file/ClinicalTab.tsx`; shared `src/lib/toothNumbering.ts`.

### Task 5: Photos & x-rays + viewer
Files: `logic/media.ts`, test, `ui/file/PhotosTab.tsx`, `ui/file/Viewer.tsx`.

### Task 6: Money (read only)
Files: `logic/money.ts`, test, `data/usePatientMoney.ts` (GET through `callApiGet`), `ui/file/MoneyTab.tsx`; local API emulator serves `/api/patients/money` and `/api/patients/notebook`.

### Task 7: Check, list, commit
Seed (patients, notes, media, notebook, ledger), Playwright beside the prototype (EN + AR), `differences.md`, README, all suites, tsc, lint baseline, `expo export`.
