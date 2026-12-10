/**
 * The ortho payment WhatsApp message (`ortho_payment` template).
 *
 *   npx tsx tests/orthoPaymentMessage.test.mts
 *
 * Pure: every read and the delivery are stood in for, so nothing is sent and no database is
 * touched. Covers the built-in wording in both packs, the merge with and without a next instalment,
 * the gates (ortho off, opt-out, no phone, automation off, template off, not an ortho row), and
 * that every message that existed before (the invoice receipt above all) is worded exactly as it was.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const bodies = await import("../src/lib/whatsappDefaultBodies");
const pm = await import("../src/lib/ortho/paymentMessage");
const { orthoCaseFromDoc } = await import("../src/lib/ortho/caseDoc");
const { patientOrthoSummaries } = await import("../src/lib/ortho/patientSummary");
type Deps = import("../src/lib/ortho/paymentMessage").OrthoPaymentMessageDeps;

let passed = 0;
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg);
  passed++;
}
function eq<T>(a: T, b: T, msg: string) {
  assert.deepEqual(a, b, msg);
  passed++;
}

// --- 1. Every message that existed before is worded exactly as it was ----------------------------

{
  const hash = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const without = (r: Record<string, string>) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "ortho_payment"));
  // Hashes of both packs as they stood before ortho_payment was added (HEAD d4e56017).
  eq(hash(without(bodies.WHATSAPP_DEFAULT_BODIES)), "7b5b3d8aa98da8d8f1d89b0884da7d6aea441f9b7d908988ac74f3ca30efaab7", "bilingual pack: every older message unchanged");
  eq(hash(without(bodies.WHATSAPP_ARABIC_BODIES)), "828e4da8a136156d3a2417259449113b54e8cf477ddc345f19421322be468377", "arabic pack: every older message unchanged");

  // The invoice receipt resolves exactly as before, edited or not, on or off.
  eq(bodies.resolveWhatsappTemplateForPatient([], "invoice", "arabic"), bodies.WHATSAPP_ARABIC_BODIES.invoice.trim(), "invoice: arabic built-in");
  eq(bodies.resolveWhatsappTemplateForPatient(undefined, "invoice"), bodies.WHATSAPP_DEFAULT_BODIES.invoice.trim(), "invoice: bilingual built-in");
  eq(bodies.resolveWhatsappTemplateForPatient([{ type: "invoice", isActive: true, message: " Paid {{amount}} " }], "invoice"), "Paid {{amount}}", "invoice: the clinic's own wording wins");
  eq(bodies.resolveWhatsappTemplateForPatient([{ type: "invoice", isActive: false, message: "x" }], "invoice"), null, "invoice: switched off stays off");
  // An ortho row in the settings never answers for the invoice, and the other way round.
  eq(bodies.resolveWhatsappTemplateForPatient([{ type: "ortho_payment", isActive: false, message: "x" }], "invoice", "arabic"), bodies.WHATSAPP_ARABIC_BODIES.invoice.trim(), "invoice ignores the ortho row");
  eq(bodies.resolveWhatsappTemplateForPatient([{ type: "invoice", isActive: false, message: "x" }], "ortho_payment", "arabic"), bodies.WHATSAPP_ARABIC_BODIES.ortho_payment.trim(), "ortho ignores the invoice row");
}

// --- 2. The built-in ortho wording, both packs ----------------------------------------------------

for (const pack of ["arabic", "bilingual"] as const) {
  const body = bodies.templatePackBodies(pack).ortho_payment;
  ok(typeof body === "string" && body.trim().length > 0, `${pack}: has an ortho_payment body`);
  for (const p of ["patient_name", "amount", "date", "ortho_paid", "ortho_total", "ortho_remaining", "next_due_amount", "next_due_date", "clinic_name"]) {
    ok(body.includes(`{{${p}}}`), `${pack}: uses {{${p}}}`);
  }
  // Every placeholder it uses is one the merge fills.
  for (const m of body.matchAll(/\{\{(\w+)\}\}/g)) ok((pm.ORTHO_PAYMENT_PLACEHOLDERS as readonly string[]).includes(m[1]), `${pack}: {{${m[1]}}} is a known placeholder`);
  ok(body.includes("التقويم"), `${pack}: says it is about the braces`);
}
ok(!/[A-Za-z]{3,}/.test(bodies.WHATSAPP_ARABIC_BODIES.ortho_payment.replace(/\{\{\w+\}\}/g, "")), "arabic pack: no English words");

// --- 3. Values and merge ---------------------------------------------------------------------------

eq(pm.orthoAmountWords(6000), "6,000", "amount: thousands separator");
eq(pm.orthoAmountWords(1250.5), "1,250.5", "amount: pennies only when there are any");
eq(pm.orthoDayWords("2027-01-05"), "5 يناير 2027", "date: Arabic month name, 0-9 digits");
eq(pm.orthoDayWords("bad"), "bad", "date: anything else shown as saved");
eq(pm.orthoMethodWords("Cash"), "كاش", "method: cash");
eq(pm.orthoMethodWords("Visa"), "كارت", "method: card");
eq(pm.orthoMethodWords("InstaPay"), "InstaPay", "method: InstaPay as is");

const CASE_DOC = {
  patientId: "pt1", patientName: "Mona Ali", doctorId: "d1", doctorName: "Dr Sara",
  total: 30000, downPayment: 6000, months: 12, dueDay: 5, startDate: "2026-11-01", openingPaid: 0, status: "active",
};
const theCase = orthoCaseFromDoc("case1", CASE_DOC);
const payRow = (id: string, date: string, paid: number, extra: Record<string, unknown> = {}) => ({
  id, patientId: "pt1", type: "payment", category: "Ortho Payment", orthoCaseId: "case1", date, paid, amount: paid, cost: 0, method: "Cash", doctorName: "Dr Sara", ...extra,
});
const TODAY = "2026-12-10";
const midRows = [payRow("p0", "2026-11-01", 6000), payRow("p1", "2026-12-05", 2000)];
const mid = patientOrthoSummaries([theCase], midRows, TODAY)[0];
ok(mid && mid.nextDue, "a case mid-plan has a next instalment");

{
  const v = pm.orthoPaymentValues({ patientName: "Mona Ali", clinicName: "Smile Clinic", ledger: midRows[1], summary: mid });
  eq(v.amount, "2,000", "values: this payment");
  eq(v.ortho_paid, "8,000", "values: paid so far includes this payment");
  eq(v.ortho_total, "30,000", "values: case total");
  eq(v.ortho_remaining, "22,000", "values: remaining");
  eq(v.date, "5 ديسمبر 2026", "values: the payment's day in words");
  eq(v.next_due_date, pm.orthoDayWords(mid.nextDue!.date), "values: next due day in words");
  eq(v.late_amount, "", "values: nothing late");

  const ar = pm.mergeOrthoPaymentTemplate(bodies.WHATSAPP_ARABIC_BODIES.ortho_payment, v);
  ok(ar.includes("أهلاً Mona Ali"), "arabic merge: greets the patient");
  ok(ar.includes("استلمنا 2,000 جنيه"), "arabic merge: the amount");
  ok(ar.includes("8,000 من 30,000 جنيه"), "arabic merge: paid of total");
  ok(ar.includes("المتبقي: 22,000 جنيه"), "arabic merge: remaining");
  ok(ar.includes(`القسط الجاي: ${v.next_due_amount} جنيه يوم ${v.next_due_date}`), "arabic merge: next instalment line");
  ok(ar.includes("Smile Clinic"), "arabic merge: clinic name");
  ok(!ar.includes("{{") && !ar.includes("—"), "arabic merge: nothing left unfilled");

  const bi = pm.mergeOrthoPaymentTemplate(bodies.WHATSAPP_DEFAULT_BODIES.ortho_payment, v);
  ok(bi.includes("Next instalment:") && bi.includes("القسط الجاي:"), "bilingual merge: next instalment in both languages");
  ok(!bi.includes("{{") && !bi.includes("—"), "bilingual merge: nothing left unfilled");
}

// Fully paid: no next instalment, and no line pretending there is one.
const fullRows = [payRow("p0", "2026-11-01", 6000), payRow("p1", "2026-12-05", 24000)];
const full = patientOrthoSummaries([theCase], fullRows, TODAY)[0];
ok(full && !full.nextDue && full.remaining < 0.005, "a fully paid case has no next instalment");
{
  const v = pm.orthoPaymentValues({ patientName: "Mona Ali", clinicName: "Smile Clinic", ledger: fullRows[1], summary: full });
  eq(v.next_due_amount, "", "fully paid: no next amount");
  eq(v.next_due_date, "", "fully paid: no next date");
  for (const pack of ["arabic", "bilingual"] as const) {
    const out = pm.mergeOrthoPaymentTemplate(bodies.templatePackBodies(pack).ortho_payment, v);
    ok(!out.includes("القسط الجاي") && !out.includes("Next instalment"), `${pack} fully paid: next-instalment line left out`);
    ok(out.includes("المتبقي: 0 جنيه"), `${pack} fully paid: remaining reads 0`);
    ok(!out.includes("{{") && !out.includes("—") && !/\n\n\n/.test(out), `${pack} fully paid: clean text`);
  }
  // A clinic's own wording works the same way.
  const own = "Hi {{patient_name}}\nNext: {{next_due_amount}} on {{next_due_date}}\nAlso {{next_due_date}} again\nLate: {{late_amount}}\nThanks";
  eq(pm.mergeOrthoPaymentTemplate(own, v), "Hi Mona Ali\nThanks", "edited wording: next-instalment and late lines left out");
  const lateV = { ...v, late_amount: "2,000", next_due_amount: "2,000", next_due_date: "5 يناير 2027" };
  eq(pm.mergeOrthoPaymentTemplate(own, lateV), "Hi Mona Ali\nNext: 2,000 on 5 يناير 2027\nAlso 5 يناير 2027 again\nLate: 2,000\nThanks", "edited wording: kept when there is something to say");
}

// Late money is filled when there is some.
{
  const lateRows = [payRow("p0", "2026-11-01", 6000), payRow("p1", "2027-03-01", 1000)];
  const late = patientOrthoSummaries([theCase], lateRows, "2027-03-01")[0];
  ok(late.lateAmount > 0, "a case behind its plan has late money");
  const v = pm.orthoPaymentValues({ patientName: "A", clinicName: "C", ledger: lateRows[1], summary: late });
  eq(v.late_amount, pm.orthoAmountWords(late.lateAmount), "values: late amount");
}

// --- 4. The gates ----------------------------------------------------------------------------------

type Sent = { phone: string; text: string; patientName: string; type: string; queueKey: string; metaTemplate: { kind: string; params: string[] } };
function world(over: {
  featureOn?: boolean;
  patient?: Record<string, unknown> | null;
  settings?: Record<string, unknown>;
  ledger?: Record<string, unknown> | null;
  caseDoc?: Record<string, unknown> | null;
} = {}) {
  const reads: string[] = [];
  const sent: Sent[] = [];
  const deps: Deps = {
    featureOn: async () => { reads.push("feature"); return over.featureOn ?? true; },
    readPatient: async () => { reads.push("patient"); return over.patient === undefined ? { name: "Mona Ali", phone: "01024348877" } : over.patient; },
    readSettings: async () => { reads.push("settings"); return over.settings ?? { isPatientAutomationEnabled: true, templatePack: "arabic" }; },
    readLedger: async () => { reads.push("ledger"); return over.ledger === undefined ? midRows[1] : over.ledger; },
    readCase: async () => { reads.push("case"); return over.caseDoc === null ? null : orthoCaseFromDoc("case1", over.caseDoc ?? CASE_DOC); },
    readCaseRows: async () => { reads.push("rows"); return midRows; },
    clinicName: async () => "Smile Clinic",
    today: () => TODAY,
    deliver: async (a) => { sent.push(a); return { status: "sent" }; },
  };
  return { deps, reads, sent };
}
const send = (w: ReturnType<typeof world>, args = { patientId: "pt1", ledgerId: "p1" }) => pm.composeAndSendOrthoPayment(args, w.deps);

{
  const w = world();
  eq(await send(w), { status: "sent" }, "happy path: sent");
  eq(w.sent.length, 1, "happy path: exactly one message");
  eq(w.sent[0].type, "ortho_payment", "happy path: its own type");
  eq(w.sent[0].queueKey, "p1_ortho_payment", "happy path: its own outbox key, per payment row");
  ok(w.sent[0].queueKey !== "p1_invoice", "happy path: never the invoice key");
  ok(w.sent[0].text.includes("استلمنا 2,000 جنيه من أقساط التقويم"), "happy path: the arabic pack wording");
  eq(w.sent[0].phone, "+201024348877", "happy path: the sendable phone");
  eq(w.sent[0].metaTemplate.kind, "ortho_payment", "happy path: carries the ortho Meta template");
  eq(w.sent[0].metaTemplate.params, ["2,000", "Smile Clinic", "8,000", "30,000", "22,000"], "happy path: 5 params - amount, clinic, paid, total, remaining");
}
{
  // A clinic name Meta would refuse is cleaned, never sent as is.
  const w = world();
  w.deps.clinicName = async () => "Smile\n\tClinic    Cairo";
  await send(w);
  eq(w.sent[0].metaTemplate.params[1], "Smile Clinic Cairo", "meta params: clinic name cleaned");
}
{
  const w = world({ featureOn: false });
  eq(await send(w), { status: "skipped", reason: "ortho_off" }, "ortho off: skipped");
  eq(w.reads, ["feature"], "ortho off: nothing else is read");
  eq(w.sent.length, 0, "ortho off: nothing sent");
}
{
  const w = world({ patient: { name: "M", phone: "01024348877", whatsappOptOut: true } });
  eq(await send(w), { status: "skipped", reason: "whatsapp_opt_out" }, "opt-out: skipped");
  eq(w.sent.length, 0, "opt-out: nothing sent");
}
eq(await send(world({ patient: { name: "M" } })), { status: "skipped", reason: "missing_phone" }, "no phone: skipped");
eq(await send(world({ patient: null })), { status: "skipped", reason: "patient_not_found" }, "no patient: skipped");
eq(await send(world({ settings: { isPatientAutomationEnabled: false } })), { status: "skipped", reason: "patient_automation_disabled" }, "automation off: skipped");
eq(await send(world({ settings: {} })), { status: "skipped", reason: "patient_automation_disabled" }, "no settings document: skipped");
{
  const w = world({ settings: { isPatientAutomationEnabled: true, templates: [{ type: "ortho_payment", isActive: false, message: "x" }] } });
  eq(await send(w), { status: "skipped", reason: "template_disabled" }, "template off: skipped");
  ok(!w.reads.includes("ledger"), "template off: the ledger is not read");
}
{
  // The invoice switched off says nothing about the ortho message.
  const w = world({ settings: { isPatientAutomationEnabled: true, templates: [{ type: "invoice", isActive: false, message: "x" }] } });
  eq(await send(w), { status: "sent" }, "invoice off: ortho still sent");
  ok(w.sent[0].text.includes("Next instalment"), "no pack set: the bilingual wording");
}
{
  const w = world({ settings: { isPatientAutomationEnabled: true, templates: [{ type: "ortho_payment", isActive: true, message: "Got {{amount}}\nNext {{next_due_amount}}" }] } });
  await send(w);
  ok(w.sent[0].text.startsWith("Got 2,000\nNext "), "the clinic's own wording is used");
}
const normal = { id: "n1", patientId: "pt1", type: "payment", category: "Payment", date: "2026-12-05", paid: 500, method: "Cash" };
eq(await send(world({ ledger: normal })), { status: "skipped", reason: "not_an_ortho_payment" }, "a normal payment: skipped");
eq(await send(world({ ledger: { ...normal, orthoCaseId: "case1" } })), { status: "skipped", reason: "not_an_ortho_payment" }, "an ortho case id without the ortho category: skipped");
eq(await send(world({ ledger: payRow("r1", "2026-12-05", 500, { category: "Ortho Refund" }) })), { status: "skipped", reason: "not_an_ortho_payment" }, "a refund: skipped");
eq(await send(world({ ledger: payRow("p1", "2026-12-05", 500, { type: "procedure" }) })), { status: "skipped", reason: "not_an_ortho_payment" }, "not a payment row: skipped");
eq(await send(world({ ledger: payRow("p1", "2026-12-05", 2000, { status: "deleted" }) })), { status: "skipped", reason: "ledger_deleted" }, "deleted row: skipped");
eq(await send(world({ ledger: null })), { status: "skipped", reason: "ledger_not_ready" }, "row not there: skipped");
eq((await send(world({ ledger: payRow("p1", "2026-12-05", 2000, { patientId: "someone-else" }) }))).status, "failed", "another patient's row: refused");
eq(await send(world({ caseDoc: null })), { status: "skipped", reason: "ortho_case_not_found" }, "case missing: skipped");
eq(await send(world({ caseDoc: { ...CASE_DOC, patientId: "someone-else" } })), { status: "skipped", reason: "ortho_case_not_found" }, "case of another patient: skipped");
eq(await send(world(), { patientId: "", ledgerId: "p1" }), { status: "skipped", reason: "no_patient" }, "no patient id: skipped");
eq(await send(world(), { patientId: "pt1", ledgerId: "" }), { status: "skipped", reason: "no_ledger" }, "no ledger id: skipped");
{
  const w = world();
  w.deps.featureOn = async () => { throw new Error("read failed"); };
  eq(await send(w), { status: "skipped", reason: "ortho_off" }, "a failed switch read counts as off");
}

// --- 5. The Meta template for the official channel -----------------------------------------------

{
  eq(pm.metaTemplateParam("a\nb"), "a b", "meta param: newline becomes a space");
  eq(pm.metaTemplateParam("a\tb"), "a b", "meta param: tab becomes a space");
  eq(pm.metaTemplateParam("a     b"), "a b", "meta param: run of spaces becomes one");
  eq(pm.metaTemplateParam("  x  "), "x", "meta param: trimmed");
  eq(pm.metaTemplateParam(""), "-", "meta param: empty becomes -");
  eq(pm.metaTemplateParam(" \n\t "), "-", "meta param: whitespace only becomes -");
  eq(pm.metaTemplateParam(undefined), "-", "meta param: missing becomes -");

  const { META_TEMPLATE_FOR_KIND } = await import("../src/lib/metaWhatsapp");
  eq(META_TEMPLATE_FOR_KIND.ortho_payment, { name: "alpha_ortho_payment_ar", paramCount: 5 }, "meta map: ortho_payment registered with 5 params");

  const { readFileSync } = await import("node:fs");
  const defs = JSON.parse(readFileSync(new URL("../scripts/meta-templates.json", import.meta.url), "utf8")) as Array<{
    name: string;
    components: Array<{ type: string; text?: string; example?: { body_text?: string[][] } }>;
  }>;
  const def = defs.find((d) => d.name === "alpha_ortho_payment_ar");
  ok(def, "meta-templates.json: alpha_ortho_payment_ar defined");
  const body = def!.components.find((c) => c.type === "BODY")!;
  const placeholders = [...(body.text || "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]).sort();
  eq(placeholders, ["1", "2", "3", "4", "5"], "meta-templates.json: body uses exactly {{1}}..{{5}}");
  eq(body.example?.body_text?.[0]?.length, 5, "meta-templates.json: example has 5 values");
}

console.log(`orthoPaymentMessage: ${passed} checks passed`);
