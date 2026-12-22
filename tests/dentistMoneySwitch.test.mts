/**
 * "See patient money" (finance.see) on the website: a dentist in chair mode with the switch ON
 * gets the patient file's Money tab, read only. With the switch OFF nothing changes. The website
 * only ADDS: the booking pop-up, side panel, lab page and dentist home are not touched.
 * Run: npm run test:money-switch
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let checks = 0;
const ok = (v: unknown, m: string) => { assert.ok(v, m); checks += 1; };
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

/** Spans of every `{<guard>` JSX block: from its opening brace to the matching close. */
function guardSpans(src: string, guard: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let from = 0;
  for (;;) {
    const start = src.indexOf(`{${guard}`, from);
    if (start < 0) break;
    let depth = 0;
    let end = start;
    for (let i = start; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    spans.push([start, end]);
    from = start + 1;
  }
  return spans;
}

/** Every occurrence of `marker` sits inside a block opened by one of `guards`. */
function allGuarded(src: string, marker: string, guards: string[]): boolean {
  const spans = guards.flatMap((g) => guardSpans(src, g));
  let found = 0;
  for (let at = src.indexOf(marker); at >= 0; at = src.indexOf(marker, at + 1)) {
    found++;
    if (!spans.some(([s, e]) => at > s && at < e)) return false;
  }
  return found > 0;
}

function noneGuarded(src: string, marker: string, guard: string): boolean {
  const spans = guardSpans(src, guard);
  let found = 0;
  for (let at = src.indexOf(marker); at >= 0; at = src.indexOf(marker, at + 1)) {
    found++;
    if (spans.some(([s, e]) => at > s && at < e)) return false;
  }
  return found > 0;
}

// --- 1. The patient page ---------------------------------------------------------------------------
{
  const page = read("src/app/(dashboard)/patients/[id]/page.tsx");
  // Chair mode already means this clinic's role is Dentist, so only THIS clinic's switch decides.
  // The user doc's top-level role/permissions belong to whichever clinic was edited last.
  const moneyDecision = page.match(/const moneyOk =[\s\S]*?;/)?.[0] ?? "";
  ok(moneyDecision.includes('(!chair || listHoldsPermission(permissionsInClinic(user, clinicId), "finance.see"))'), "page computes moneyOk from this clinic's list");
  ok(moneyDecision.includes("!moneyReadBlocked(isAdmin, permissionsInClinic(user, clinicId))"), "a person whose switch is off sees no balance outside chair mode either");
  ok(/import \{[^}]*\bpermissionsInClinic\b[^}]*\} from "@\/lib\/permissions"/.test(page), "page imports permissionsInClinic");
  ok(/import \{[^}]*\blistHoldsPermission\b[^}]*\} from "@\/config\/permissionsCatalog"/.test(page), "page imports listHoldsPermission");
  ok(!moneyDecision.includes("user?.role") && !moneyDecision.includes("user?.permissions") && !page.includes("seesPatientMoney("), "the money decision never reads the top-level role or permissions");
  ok(/id: "finance",[^\n]*show: moneyOk\b/.test(page), "Finance tab shows on moneyOk");
  ok(!/id: "finance",[^\n]*show: !chair/.test(page), "Finance tab no longer keyed on !chair");
  ok(page.includes('moneyOk ? "finance" : ""'), "tab-strip key follows moneyOk");
  ok(page.includes('if ((!moneyOk && activeTab === "finance") || (chair && activeTab === "insurance"))'), "redirect guard: finance on moneyOk, insurance still on chair");
  ok(page.includes('${moneyOk ? "" : "hidden"}'), "overview money summary follows moneyOk");
  ok(!page.includes('${chair ? "hidden" : ""}'), "overview money summary no longer keyed on chair");
  ok(page.includes("<PatientTimelineTab patientId={patient.id} hideMoney={false} />"), "timeline treatment prices show to everyone (owner 2026-12-15)");
  ok(page.includes("<PatientLabTab patientId={id} patient={patient} hideMoney={!moneyOk} />"), "lab tab hideMoney follows moneyOk");
  ok(/<PatientFinance\s+patientId=\{id\}\s+readOnly=\{chair\}/.test(page), "chair mode passes readOnly");
  ok(!/\{!chair && (\(|field\()/.test(page), "header balances follow moneyOk, not !chair");
  ok(/show: !!clinic && isAnyUnlocked\(clinic, "insurance"\) && !chair/.test(page), "Insurance tab stays hidden in chair mode");
}

// --- 2. PatientFinance read only ------------------------------------------------------------------
{
  const pf = read("src/components/PatientFinance.tsx");
  ok(/export default function PatientFinance\(\{ patientId, readOnly = false[,\s}]/.test(pf) && /readOnly\?: boolean;?/.test(pf), "PatientFinance takes readOnly");
  ok(/const hasEditAccess = !readOnly && /.test(pf), "readOnly removes edit access");
  ok(/const hasDeleteAccess = !readOnly && /.test(pf), "readOnly removes delete access");

  const RO = ["!readOnly &&"];
  for (const marker of [
    "setAddingTreatment(true)",
    'data-tour="finance-add-payment"',
    "handleSendReceiptWhatsApp()",
    "handleSendLedgerWhatsApp(item)",
    "handleSendLedgerWhatsApp(payment)",
    "recordInsurerPaid(item, parts.insurer)",
    "openQuickPay(item.id)",
    "<RowShareDiscount",
    "<ServiceEditorDrawer",
    "onSubmit={handleAddPayment}",
    "onSubmit={handleUpdate}",
  ]) {
    ok(allGuarded(pf, marker, RO), `read only hides: ${marker}`);
  }
  for (const marker of ["setEditingItem(payment)", "setEditingItem(withDiscountBoxes(item))"]) {
    ok(allGuarded(pf, marker, ["hasEditAccess &&", "canEdit &&"]), `edit opener behind edit access: ${marker}`);
  }
  for (const marker of ["handleDelete(payment.id)", "handleDelete(item.id)"]) {
    ok(allGuarded(pf, marker, ["hasDeleteAccess &&", "canDelete &&"]), `delete behind delete access: ${marker}`);
  }
  ok(/const credits = hasEditAccess && /.test(pf), "credit suggestions (a write) follow edit access");

  // Still there when read only: the three totals, the statement filter and the statement print.
  for (const marker of ["<StatementFilterBar", "handlePrintReceipt()", "txt.totalTreatment", "txt.totalPaid", "txt.balanceDue"]) {
    ok(noneGuarded(pf, marker, "!readOnly &&"), `read only keeps: ${marker}`);
  }
}

// --- 3. Website only adds ---------------------------------------------------------------------------
for (const f of [
  "src/components/BookingModal.tsx",
  "src/components/appointments/AppointmentSidePanel.tsx",
  "src/components/appointments/AppointmentMoneyTab.tsx",
  "src/app/(dashboard)/lab/page.tsx",
  "src/components/dashboard/DentistHome.tsx",
  "src/components/chair/ChairPopup.tsx",
]) {
  const src = read(f);
  ok(!src.includes("finance.see") && !src.includes("seesPatientMoney"), `${f} is untouched by See patient money`);
}

console.log(`money switch: ${checks} checks passed`);
