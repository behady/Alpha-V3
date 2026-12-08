# Dentist app — website part 3 (teeth numbering setting) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A clinic can choose to SEE teeth in Palmer (UR6) instead of International/FDI (16). Display only: every stored tooth stays FDI, and a clinic that never opens the setting sees exactly what it sees today.

**Architecture:** One pure module (`src/lib/toothNumbering.ts`) owns the FDI → Palmer shorthand rule; the lab's existing Palmer code moves into it and `labCases.ts` re-exports it, so there is one implementation. The choice is `clinics/{cid}/settings/clinic_info.toothNumbering` (`"fdi" | "palmer"`, missing = `"fdi"`), saved from a new Admin-only settings section and read by `useToothNumbering()`, which shares ONE Firestore listener per clinic between every component that asks. Display sites call `toothLabel` / `teethLabel` with that answer.

**Tech Stack:** Next.js 15 (TypeScript, React client components), client Firestore SDK, tests with `npx tsx` (plain `node:assert`), source checks in the test file.

**Spec:** `docs/superpowers/specs/2026-12-06-dentist-app-design.md` §5.2 and §6 W3.

## Global Constraints

- Worktree `claude/dentist-web-part3` (on top of parts 1 and 2). Never touch `android/` or `firestore.rules`. Never push; commit locally only. CRLF kept.
- Nothing written changes: no Firestore field, URL param, message, export, PDF or insurer sheet uses the Palmer label. `insurerToothLabel` (insuranceStatement), the AI x-ray reading, claims, the treatment-status report export, treatment-plan PDFs and the follow-up booking reason stay FDI.
- Lab screens and printouts keep what they print today (`formatPalmer`, `PalmerMark`, `formatPalmerShorthand` outputs unchanged — `npm run test:lab` is the guard).
- Palmer code is the same in both languages: Arabic shows `UR6` too, inside an LTR-isolated `<bdi dir="ltr">`.
- "Gen", whole-mouth words and anything that is not a tooth number pass through unchanged.
- The chart's quadrant arrangement does not change with Palmer; only the number labels do.
- `toothNumbering` is written only by the new section's `ClinicInfoHost` with `fields: ["toothNumbering"]` (merge write, never `undefined`).

## Review Focus

- `toothLabel` table: every adult (11–48) and baby (51–85) tooth, both systems; pass-through of "Gen", blanks, 19/56/99, words. → Task 1.
- Lab outputs byte-identical (labCases re-exports the moved code). → Task 1.
- One listener per clinic, not per tooth/component; default `"fdi"` while loading, with no clinic, and for any stored value other than `"palmer"`. → Task 2.
- Settings section Admin-only, writes only `clinic_info`, registry test still green. → Task 2.
- Every display site changed reads the hook; none of the "never" files imports the helper. → Tasks 3–5 (source checks in `tests/toothNumbering.test.mts`).
- No value that is SAVED is produced by the label helper (picker still passes FDI codes; search on the diagnosis page matches both). → Tasks 3–5.

---

### Task 1: Pure tooth-numbering module

**Files:**
- Create: `src/lib/toothNumbering.ts`
- Modify: `src/lib/labCases.ts` — the Palmer table, `toPalmer`, `PalmerTooth`, `PalmerQuadrant` move to `toothNumbering.ts`; labCases re-exports them and keeps calling them.
- Test: `tests/toothNumbering.test.mts`; package.json `"test:tooth-numbering": "npx tsx tests/toothNumbering.test.mts"`

**Interfaces:**
- `type ToothNumbering = "fdi" | "palmer"`; `readToothNumbering(v: unknown): ToothNumbering` (only `"palmer"` gives Palmer).
- `toothLabel(tooth: number | string, system): string` — Palmer = `toPalmer(n).shorthand` (16 → UR6, 21 → UL1, 38 → LL8, 45 → LR5, 55 → URE, 51 → URA, 74 → LLD); anything else unchanged (trimmed string form).
- `teethLabel(teeth: Array<number|string> | string, system): string` — a string is split like `parseTeethString` (comma/space/semicolon/slash/dash); labels joined `", "`; "Gen" / empty pass through.

- [ ] **Step 1: Write the failing test**: full adult + baby table both systems; pass-through; `teethLabel` on arrays and on note strings ("16,17", "16, 17", "Gen", ""); `readToothNumbering`; lab re-export identity (`labCases.toPalmer === toothNumbering.toPalmer`).
- [ ] **Step 2:** `npm run test:tooth-numbering` → FAIL (module missing).
- [ ] **Step 3:** Implement; move the lab code.
- [ ] **Step 4:** `npm run test:tooth-numbering && npm run test:lab` → PASS.
- [ ] **Step 5: Commit** `toothNumbering: one FDI/Palmer label rule; the lab's Palmer code moves into it`.

---

### Task 2: The setting and the hook

**Files:**
- Modify: `src/config/settingsRegistry.ts` — section `teeth`, route `/settings/teeth`, group `clinic`, EN "Teeth numbering" / AR "ترقيم الأسنان", writes `clinic_info`, view/edit ADMIN.
- Modify: `src/config/settingsText.ts` (`teeth` block), `src/components/settings/panels.tsx` (icon + panel).
- Create: `src/components/settings/hosts/TeethNumberingHost.tsx` (ClinicInfoHost, `fields: ["toothNumbering"]`), `src/components/settings/TeethNumberingSettings.tsx` (two options "International (16)" / "Palmer (UR6)", AR "دولي (16)" / "بالمر (UR6)", a live example row).
- Create: `src/lib/useToothNumbering.ts` — `useToothNumbering(): ToothNumbering`; one shared `onSnapshot` per clinic id (ref-counted), keyed on `useClinic().clinicId`.
- Test: `tests/toothNumbering.test.mts` (source checks: one `onSnapshot` in the hook, reads `toothNumbering`, host writes only that field); `npm run test:settings`.

- [ ] Steps: failing test → implement → `npm run test:tooth-numbering && npm run test:settings` → commit `Teeth numbering setting (Admin only, default International) and a shared useToothNumbering hook`.

---

### Task 3: Tooth chart and the picker

**Files:**
- Modify: `src/components/TeethChart.tsx` — number under/over each tooth, tooltip header, aria label, diagnosis pop-up badge and "FDI 16" line (Palmer: "UR6 · FDI 16" so the stored number is still findable).
- Modify: `src/components/clinical-notes/ServiceEditorDrawer.tsx` — `TeethChartSelector`'s "already on these teeth" lines and the missing-teeth question.
- Modify: `src/components/clinical-notes/ChartWorkspace.tsx` — "teeth 16, 17" lines.
- Test: source checks.

- [ ] Steps: failing test → implement → `npm run test:tooth-numbering && npx tsc --noEmit -p .` → commit `Tooth chart and picker show the clinic's numbering`.

---

### Task 4: Clinical notes, booking pop-up, dentist home

**Files:**
- Modify: `src/lib/stagedProcedures.ts` — `toothListLabel(teeth, system = "fdi")` (sort stays by FDI number).
- Modify: `src/components/clinical-notes/ServiceItem.tsx` (both layouts), `src/components/dashboard/DentistHome.tsx` (`teethLabel`), `src/components/BookingModal.tsx` (picked-teeth lines and treatment chips), `src/components/appointments/AppointmentMoneyTab.tsx` (treatment rows, picked teeth), `src/components/appointments/PatientHistoryDrawer.tsx`, `src/components/appointments/DeleteAppointmentDialog.tsx`, `src/components/chair/ChairNoteCard.tsx`, `src/components/chair/ChairPopup.tsx`, `src/components/patients/PatientTimelineTab.tsx`.
- Test: `tests/stagedProcedures.test.mts` (Palmer list in FDI order), source checks.

- [ ] Steps: failing tests → implement → `npm run test:stagedprocedures && npm run test:dentist && npm run test:tooth-numbering` → commit `Clinical notes, booking pop-up and dentist home show the clinic's numbering`.

---

### Task 5: Patient Teeth / diagnosis page

**Files:**
- Modify: `src/app/(dashboard)/patients/[id]/diagnosis/page.tsx` — diagnosis row titles; search matches FDI or the label. The PDF diagnosis report is left FDI.
- Modify: `src/components/perio/PerioInputModal.tsx` — title.

- [ ] Steps: failing source check → implement → commit `Diagnosis page tooth titles follow the clinic's numbering`.

---

### Task 6: Whole-branch check

- [ ] `npx tsc --noEmit -p .`; `npx eslint` on changed files.
- [ ] `test:tooth-numbering test:lab test:teeth test:settings test:dentist test:stagedprocedures test:insurance-statement test:insurance-statement-gasco` → PASS.
- [ ] `npm run build` → succeeds (dummy `demo-` public Firebase values in the shell if `.env.local` is missing; no file written).
- [ ] Commit `Spec: W3 as built` (Arabic shows `UR6`, Latin, as decided in the prototype).
- [ ] Report: commits, pass counts, every display site, every place left FDI, deviations. Ask before any push.
