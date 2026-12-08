// Teeth numbering (W3): teeth are STORED as FDI everywhere and a clinic may choose to SEE them in
// Palmer. One rule for the label, the lab's Palmer code reused, and the screens that must never
// change (insurer sheets, the AI x-ray reading, anything saved) kept away from the helper.
// Run: npm run test:tooth-numbering
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateTeeth, readToothNumbering, teethLabel, toothLabel, toPalmer } from "../src/lib/toothNumbering";
import * as labCases from "../src/lib/labCases";

let checks = 0;
function eq(actual: unknown, expected: unknown, message?: string) {
  assert.equal(actual, expected, message);
  checks++;
}
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}

// --- 1. The full table ---------------------------------------------------------------------------

// Quadrant 1 = upper right, 2 = upper left, 3 = lower left, 4 = lower right (5-8 the same for baby
// teeth). The second digit counts out from the midline, so it IS the Palmer position.
const ADULT: Record<number, string> = { 1: "UR", 2: "UL", 3: "LL", 4: "LR" };
for (const [q, quad] of Object.entries(ADULT)) {
  for (let i = 1; i <= 8; i++) {
    const fdi = Number(q) * 10 + i;
    eq(toothLabel(fdi, "palmer"), `${quad}${i}`, `adult ${fdi}`);
    eq(toothLabel(String(fdi), "palmer"), `${quad}${i}`, `adult ${fdi} as text`);
    eq(toothLabel(fdi, "fdi"), String(fdi), `adult ${fdi} stays FDI`);
  }
}
const BABY: Record<number, string> = { 5: "UR", 6: "UL", 7: "LL", 8: "LR" };
const LETTERS = ["A", "B", "C", "D", "E"];
for (const [q, quad] of Object.entries(BABY)) {
  for (let i = 1; i <= 5; i++) {
    const fdi = Number(q) * 10 + i;
    eq(toothLabel(fdi, "palmer"), `${quad}${LETTERS[i - 1]}`, `baby ${fdi}`);
    eq(toothLabel(fdi, "fdi"), String(fdi), `baby ${fdi} stays FDI`);
  }
}

// The ones named in the spec.
eq(toothLabel(16, "palmer"), "UR6");
eq(toothLabel(21, "palmer"), "UL1");
eq(toothLabel(38, "palmer"), "LL8");
eq(toothLabel(45, "palmer"), "LR5");
eq(toothLabel(55, "palmer"), "URE");
eq(toothLabel(51, "palmer"), "URA");
eq(toothLabel(74, "palmer"), "LLD");

// --- 2. Anything that is not a tooth passes through ------------------------------------------------

for (const raw of ["Gen", "gen", "", "Full mouth", "الفم كله", "19", "56", "99", "0", "UR6", "Upper"]) {
  eq(toothLabel(raw, "palmer"), raw, `"${raw}" passes through`);
  eq(toothLabel(raw, "fdi"), raw, `"${raw}" passes through in FDI too`);
}
eq(toothLabel(" 16 ", "palmer"), "UR6", "spaces around a number are not a different tooth");
eq(toothLabel(" 16 ", "fdi"), "16");

// --- 3. Lists -----------------------------------------------------------------------------------

eq(teethLabel([16, 17], "palmer"), "UR6, UR7", "array, picked order kept");
eq(teethLabel(["16", "55"], "palmer"), "UR6, URE");
eq(teethLabel([16, 17], "fdi"), "16, 17");
eq(teethLabel([], "palmer"), "");
eq(teethLabel("16,17", "palmer"), "UR6, UR7", "a note's comma string");
eq(teethLabel("16, 17", "palmer"), "UR6, UR7");
eq(teethLabel("16 17", "palmer"), "UR6, UR7");
eq(teethLabel("16,17", "fdi"), "16,17", "FDI leaves the stored text exactly as it was");
eq(teethLabel("Gen", "palmer"), "Gen", "Gen is not a tooth");
eq(teethLabel("", "palmer"), "");
eq(teethLabel("16, Gen", "palmer"), "UR6, Gen", "a word in a list passes through in place");
eq(teethLabel("Full mouth", "palmer"), "Full mouth", "free text is not chopped into a list");
eq(teethLabel("الفك العلوي", "palmer"), "الفك العلوي");
// Free text is shown exactly as stored: relabelling happens only when EVERY token is a real tooth
// (or "Gen"). A stored tooth can be free text (api/clinical/procedures, old and imported notes), and
// a number in it is not necessarily a tooth.
for (const raw of [
  "upper 16-17",
  "13-23",
  "16 years",
  "Full mouth 28 teeth",
  "12/2026",
  "25.5 mm",
  "16,19",
  "19, 16",
  "16;17",
  "Gen Gen",
]) {
  eq(teethLabel(raw, "palmer"), raw, `"${raw}" is not a plain list of teeth, so it stays as written`);
  eq(teethLabel(raw, "fdi"), raw);
}
eq(teethLabel("16, 51, 85", "palmer"), "UR6, URA, LRE", "adult and baby teeth together are still a list");

// --- 3b. Old browsers --------------------------------------------------------------------------------
//
// This module ships in almost every dashboard chunk. A regex lookbehind (or named group) is a parse
// error in Safari/iOS before 16.4, which would blank every page for those phones.
for (const rel of ["src/lib/toothNumbering.ts", "src/lib/useToothNumbering.ts"]) {
  const source = fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  ok(!source.includes("(?<"), `${rel} uses no lookbehind or named group`);
}

// --- 3c. Bidi marks only where Palmer needs them --------------------------------------------------------

eq(isolateTeeth("16, 17", "fdi"), "16, 17", "FDI output is exactly as before: no marks");
eq(isolateTeeth("UR6, UR7", "palmer"), "⁦UR6, UR7⁩", "Palmer is LTR-isolated inside Arabic");

// --- 4. The stored choice ---------------------------------------------------------------------------

eq(readToothNumbering("palmer"), "palmer");
eq(readToothNumbering("fdi"), "fdi");
eq(readToothNumbering(undefined), "fdi", "missing = International, so no live clinic changes");
eq(readToothNumbering(null), "fdi");
eq(readToothNumbering("Palmer"), "fdi", "only the exact value switches it");
eq(readToothNumbering(1), "fdi");

// --- 5. One implementation: the lab's Palmer code lives here now ------------------------------------

ok(labCases.toPalmer === toPalmer, "labCases re-exports the same toPalmer, not a copy");
eq(labCases.formatPalmerShorthand([13, 23]), "UR3, UL3", "lab shorthand unchanged");
eq(labCases.formatPalmer([15, 14]), "5┘ 4┘", "lab bracket form unchanged");

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8");
const labSource = read("src/lib/labCases.ts");
ok(!/PALMER_BY_FDI_QUADRANT\s*:/.test(labSource), "the Palmer table is not kept twice");

// --- 6. The setting: Admin only, one field on clinic_info, labels as agreed ----------------------

const { SETTINGS_SECTIONS } = await import("../src/config/settingsRegistry");
const { SETTINGS_TEXT } = await import("../src/config/settingsText");
const teethSection = SETTINGS_SECTIONS.find((s) => s.id === "teeth");
ok(teethSection, "a Teeth numbering section in the settings registry");
eq(teethSection!.labelEn, "Teeth numbering");
eq(teethSection!.labelAr, "ترقيم الأسنان");
eq(teethSection!.group, "clinic", "with the clinic's own settings");
eq(JSON.stringify(teethSection!.writes), JSON.stringify([{ kind: "settingsDoc", docId: "clinic_info" }]));
eq(teethSection!.view.kind, "admin", "Owner/Admin only, like the other clinic settings");
eq(teethSection!.edit.kind, "admin");
const teethText = (SETTINGS_TEXT as unknown as Record<string, Record<string, { en: string; ar: string }>>).teeth;
ok(teethText, "settingsText has a teeth block");
eq(teethText.fdi.en, "International (16)");
eq(teethText.fdi.ar, "دولي (16)");
eq(teethText.palmer.en, "Palmer (UR6)");
eq(teethText.palmer.ar, "بالمر (UR6)");

const host = read("src/components/settings/hosts/TeethNumberingHost.tsx");
ok(/fields=\{\["toothNumbering"\]\}/.test(host), "the host saves the one field and nothing else");
ok(/ClinicInfoHost/.test(host), "through the shared clinic_info host (merge write, no undefined)");
const panels = read("src/components/settings/panels.tsx");
ok(/teeth:\s*panel\(\(\) => import\("@\/components\/settings\/hosts\/TeethNumberingHost"\)\)/.test(panels), "panel registered");
const panelUi = read("src/components/settings/TeethNumberingSettings.tsx");
ok(/"palmer"/.test(panelUi) && /"fdi"/.test(panelUi), "the panel writes only the two agreed values");

// --- 7. The hook: one listener per clinic, International until told otherwise ----------------------

const hook = read("src/lib/useToothNumbering.ts");
const hookCode = hook.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
eq((hookCode.match(/onSnapshot\(/g) || []).length, 1, "one onSnapshot in the hook");
ok(/useSyncExternalStore/.test(hookCode), "components share the one listener through a store");
ok(/"clinic_info"/.test(hookCode) && /toothNumbering/.test(hookCode), "reads clinic_info.toothNumbering");
ok(/readToothNumbering\(/.test(hookCode), "missing or odd values mean International");
ok(/useClinic\(\)/.test(hookCode), "keyed on the clinic on screen, so a switch reads the new clinic");

// --- 8. Every screen that shows a tooth asks the clinic, and nothing saved or sent does -----------

const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

/** Screens that SHOW a tooth number: each reads the setting and labels through the helper. */
const DISPLAY_SITES = [
  "src/components/TeethChart.tsx",
  "src/components/clinical-notes/ServiceEditorDrawer.tsx",
  "src/components/clinical-notes/ChartWorkspace.tsx",
  "src/components/clinical-notes/ServiceItem.tsx",
  "src/components/dashboard/DentistHome.tsx",
  "src/components/BookingModal.tsx",
  "src/components/appointments/AppointmentMoneyTab.tsx",
  "src/components/appointments/PatientHistoryDrawer.tsx",
  "src/components/appointments/DeleteAppointmentDialog.tsx",
  "src/components/chair/ChairNoteCard.tsx",
  "src/components/patients/PatientTimelineTab.tsx",
  "src/app/(dashboard)/patients/[id]/diagnosis/page.tsx",
  "src/components/perio/PerioInputModal.tsx",
];
for (const rel of DISPLAY_SITES) {
  const text = code(rel);
  ok(/useToothNumbering\(\)/.test(text), `${rel} reads the clinic's numbering`);
  ok(/\b(toothLabel|teethLabel|toothListLabel)\(/.test(text), `${rel} labels teeth through the one helper`);
}

/**
 * What must stay International whatever the clinic picks: insurer sheets and claims, the AI x-ray
 * reading, exports and reports, patient-facing PDFs and messages.
 */
const NEVER_SITES = [
  "src/lib/insuranceStatement.ts",
  "src/components/insurance/ClaimsTable.tsx",
  "src/components/insurance/LineTeethField.tsx",
  "src/components/patients/XrayReportView.tsx",
  "src/components/reports/TreatmentStatusReport.tsx",
  "src/lib/treatmentPlanPdfHtml.ts",
  "src/lib/diagnosisReportPdf.ts",
];
for (const rel of NEVER_SITES) {
  if (!fs.existsSync(path.join(REPO, rel))) continue;
  ok(!/toothNumbering|useToothNumbering/.test(read(rel)), `${rel} stays International`);
}
const insurance = read("src/lib/insuranceStatement.ts");
ok(/function insurerToothLabel|insurerToothLabel/.test(insurance), "insurerToothLabel is still there, FDI");

// The chart: the number under each tooth follows the setting; the FDI number stays findable.
const chart = code("src/components/TeethChart.tsx");
ok(!/>\s*\{id\}\s*</.test(chart), "no bare {id} printed as a tooth's number");
ok(/FDI \{activeTooth\}/.test(chart), "the diagnosis pop-up still names the FDI number");

// The diagnosis page: a search for "UR6" finds tooth 16 when the clinic reads Palmer, and the PDF
// report it prints stays FDI (diagnosisReportPdf is on the never list above).
const diagnosis = code("src/app/(dashboard)/patients/[id]/diagnosis/page.tsx");
ok(
  /numbering === "palmer"\s*\?\s*toothLabel\(row\.id, numbering\)\.toLowerCase\(\)\.includes\(term\)\s*:\s*row\.id\.includes\(term\)/.test(diagnosis),
  "Palmer search matches the label only; FDI search is unchanged"
);

// International (every live clinic today) renders exactly as before: no bidi marks and no new
// <bdi> wrappers. Those are added for Palmer only, through isolateTeeth / <ToothText>.
for (const rel of DISPLAY_SITES) {
  const text = code(rel);
  ok(!/\\u2066|⁦/.test(text), `${rel} adds bidi marks only through isolateTeeth (Palmer only)`);
  ok(
    !/<bdi dir="ltr">\{(teethLabel|toothListLabel|toothLabel)\(/.test(text),
    `${rel} wraps a tooth label in <bdi> unconditionally; use <ToothText> so FDI is unchanged`
  );
}
// ServiceItem's full card: FDI keeps the old Arabic layout, "سن 16" whole inside one LTR bdi.
ok(
  /<bdi dir="ltr">\{language === 'ar' \? `سن \$\{note\.tooth\}` : `Tooth \$\{note\.tooth\}`\}<\/bdi>/.test(code("src/components/clinical-notes/ServiceItem.tsx")),
  "ServiceItem keeps the old FDI layout"
);

// The listener reopens after an error (permission-denied while the token is not ready, or a sign-out
// and back in within the minute): the error handler forgets the dead listener.
ok(/\(\)\s*=>\s*\{\s*entry\.stop = null;/.test(hookCode), "the snapshot error handler clears entry.stop");

console.log(`toothNumbering: ${checks} checks passed`);
