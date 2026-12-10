// Ortho money: the WhatsApp message a patient gets after each ortho (braces instalment) payment,
// the `ortho_payment` template. Its own wording, separate from the normal `invoice` receipt, and
// only ever for a live ortho payment row in a clinic with the `orthoPlans` add-on on.
//
// Pure, no Firebase: every read and the delivery itself come in as `deps`, so the gates can be
// tested without Firestore. `sendOrthoPaymentMessage` in lib/patientNotifications wires the real
// reads. WhatsApp only: there is no SMS leg for ortho.
import type { PatientMessageOutcome } from "@/lib/patientNotifications";
import { patientSendablePhone } from "@/lib/patientPhone";
import { isDeletedLedger } from "@/lib/patientLedgerBalance";
import { isTemplatePack, resolveWhatsappTemplateForPatient, type WhatsAppTemplatePack } from "@/lib/whatsappDefaultBodies";
import { mergeWhatsAppTemplate } from "@/lib/whatsappTemplateMerge";
import { patientOrthoSummaries, type PatientOrthoSummary } from "./patientSummary";
import type { OrthoCase } from "./types";
import { ORTHO_PAYMENT_CATEGORY } from "./workRows";

export const ORTHO_PAYMENT_TEMPLATE = "ortho_payment" as const;

/** Every placeholder the ortho template fills, in the order the settings hint lists them. */
export const ORTHO_PAYMENT_PLACEHOLDERS = [
  "patient_name",
  "amount",
  "date",
  "method",
  "doctor",
  "clinic_name",
  "ortho_total",
  "ortho_paid",
  "ortho_remaining",
  "next_due_amount",
  "next_due_date",
  "late_amount",
] as const;

export type OrthoPaymentValues = Record<(typeof ORTHO_PAYMENT_PLACEHOLDERS)[number], string>;

/** "6,000" — whole pounds, pennies only when there are any. The unit is in the wording. */
export function orthoAmountWords(n: number): string {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** "5 يناير 2027" from YYYY-MM-DD: Arabic month names, 0-9 digits, read as a calendar day. */
export function orthoDayWords(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd || "")) return ymd || "—";
  const d = new Date(`${ymd}T00:00:00Z`);
  return d.toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** The saved payment method as a patient reads it; an unknown one is shown as saved. */
export function orthoMethodWords(method: string): string {
  const m = String(method || "").trim();
  if (m === "Cash") return "كاش";
  if (m === "Visa") return "كارت";
  return m || "—";
}

/** The values for one payment, from the ledger row and its case as they stand after it. */
export function orthoPaymentValues(args: {
  patientName: string;
  clinicName: string;
  ledger: Record<string, unknown>;
  summary: PatientOrthoSummary;
}): OrthoPaymentValues {
  const { ledger: L, summary: s } = args;
  const late = s.lateAmount > 0.005 ? s.lateAmount : 0;
  return {
    patient_name: args.patientName,
    amount: orthoAmountWords(Number(L.paid) || 0),
    date: orthoDayWords(String(L.date || "")),
    method: orthoMethodWords(String(L.method || "")),
    doctor: String(L.doctorName || s.doctorName || "—"),
    clinic_name: args.clinicName,
    ortho_total: orthoAmountWords(s.total),
    ortho_paid: orthoAmountWords(s.totalPaid),
    ortho_remaining: orthoAmountWords(s.remaining),
    next_due_amount: s.nextDue ? orthoAmountWords(s.nextDue.amount) : "",
    next_due_date: s.nextDue ? orthoDayWords(s.nextDue.date) : "",
    late_amount: late ? orthoAmountWords(late) : "",
  };
}

/**
 * Fill the template. A line that speaks about the next instalment is left out when there is none
 * (the plan is paid in full), and a line about late money when nothing is late: a patient never
 * reads "next instalment: — on —". Works the same for a clinic's own edited wording, because it
 * looks only at which placeholders a line carries.
 */
export function mergeOrthoPaymentTemplate(template: string, values: OrthoPaymentValues): string {
  const drop: string[] = [];
  if (!values.next_due_amount) drop.push("{{next_due_amount}}", "{{next_due_date}}");
  if (!values.late_amount) drop.push("{{late_amount}}");
  const kept = drop.length
    ? template
        .split("\n")
        .filter((line) => !drop.some((p) => line.includes(p)))
        .join("\n")
    : template;
  return mergeWhatsAppTemplate(kept, values);
}

/** A live ortho payment row: an ortho case payment, not a refund, not deleted. */
export function isLiveOrthoPaymentRow(L: Record<string, unknown>): boolean {
  return (
    String(L.type || "") === "payment" &&
    L.category === ORTHO_PAYMENT_CATEGORY &&
    typeof L.orthoCaseId === "string" &&
    L.orthoCaseId.trim() !== "" &&
    !isDeletedLedger(L)
  );
}

export type OrthoPaymentMessageDeps = {
  /** The clinic's `orthoPlans` add-on switch. Checked first: with it off nothing else is read. */
  featureOn: () => Promise<boolean>;
  readPatient: () => Promise<Record<string, unknown> | null>;
  /** settings/whatsapp, or {} when it does not exist. */
  readSettings: () => Promise<Record<string, unknown>>;
  /** The ledger row, retried briefly: the message can race the write it is about. */
  readLedger: () => Promise<Record<string, unknown> | null>;
  readCase: (caseId: string) => Promise<OrthoCase | null>;
  /** Every ledger row of the case (payments and refunds). */
  readCaseRows: (caseId: string) => Promise<Record<string, unknown>[]>;
  clinicName: () => Promise<string>;
  /** The clinic's calendar day, YYYY-MM-DD. */
  today: () => string;
  deliver: (args: {
    phone: string;
    text: string;
    patientName: string;
    type: string;
    queueKey: string;
    /** The Meta template twin, used only on the official channel (free text dies outside 24h). */
    metaTemplate: { kind: string; params: string[] };
  }) => Promise<PatientMessageOutcome>;
};

/**
 * One Meta template parameter as Meta accepts it: no newlines, tabs or runs of spaces (Meta
 * refuses those), and never empty ("-" stands in).
 */
export function metaTemplateParam(value: unknown): string {
  const v = String(value ?? "").replace(/\s+/g, " ").trim();
  return v || "-";
}

/** The `alpha_ortho_payment_ar` params, in order: amount, clinic, paid so far, total, remaining. */
export function orthoPaymentMetaParams(values: OrthoPaymentValues): string[] {
  return [values.amount, values.clinic_name, values.ortho_paid, values.ortho_total, values.ortho_remaining].map(metaTemplateParam);
}

/** The outbox key: one ortho message per payment row, however often the send is retried. */
export function orthoPaymentQueueKey(ledgerId: string): string {
  return `${ledgerId.trim().replace(/[/\s]+/g, "-")}_${ORTHO_PAYMENT_TEMPLATE}`;
}

/**
 * The message for one ortho payment. Same gates, in the same order, as the invoice receipt
 * (opt-out, phone, the clinic's patient-automation switch, the template's on/off), plus the
 * add-on switch first and an ortho-payment check on the row. Every reason not to send is a skip,
 * never a thrown error: the payment is already recorded.
 */
export async function composeAndSendOrthoPayment(
  args: { patientId: string; ledgerId: string },
  deps: OrthoPaymentMessageDeps,
): Promise<PatientMessageOutcome> {
  const patientId = String(args.patientId || "").trim();
  const ledgerId = String(args.ledgerId || "").trim();
  if (!patientId) return { status: "skipped", reason: "no_patient" };
  if (!ledgerId) return { status: "skipped", reason: "no_ledger" };

  let on = false;
  try {
    on = (await deps.featureOn()) === true;
  } catch {
    on = false;
  }
  if (!on) return { status: "skipped", reason: "ortho_off" };

  const patient = await deps.readPatient();
  if (!patient) return { status: "skipped", reason: "patient_not_found" };

  if (patient.whatsappOptOut === true) return { status: "skipped", reason: "whatsapp_opt_out" };

  const phone = patientSendablePhone(patient);
  if (!phone) return { status: "skipped", reason: "missing_phone" };

  const settings = await deps.readSettings();
  if (!Boolean(settings?.isPatientAutomationEnabled)) return { status: "skipped", reason: "patient_automation_disabled" };

  const pack: WhatsAppTemplatePack = isTemplatePack(settings?.templatePack) ? settings.templatePack : "bilingual";
  const tplText = resolveWhatsappTemplateForPatient(settings?.templates, ORTHO_PAYMENT_TEMPLATE, pack);
  if (!tplText?.trim()) return { status: "skipped", reason: "template_disabled" };

  const L = await deps.readLedger();
  if (!L) return { status: "skipped", reason: "ledger_not_ready" };
  if (String(L.patientId) !== patientId) return { status: "failed", error: "Ledger entry does not belong to this patient" };
  if (isDeletedLedger(L)) return { status: "skipped", reason: "ledger_deleted" };
  if (!isLiveOrthoPaymentRow(L)) return { status: "skipped", reason: "not_an_ortho_payment" };

  const caseId = String(L.orthoCaseId).trim();
  const c = await deps.readCase(caseId);
  if (!c || c.patientId !== patientId) return { status: "skipped", reason: "ortho_case_not_found" };
  const rows = await deps.readCaseRows(caseId);
  const summary = patientOrthoSummaries([c], rows, deps.today())[0];
  if (!summary) return { status: "skipped", reason: "ortho_case_not_found" };

  const patientName = typeof patient.name === "string" && patient.name.trim() ? patient.name.trim() : "Patient";
  const values = orthoPaymentValues({ patientName, clinicName: await deps.clinicName(), ledger: L, summary });

  return deps.deliver({
    phone,
    text: mergeOrthoPaymentTemplate(tplText, values),
    patientName,
    type: ORTHO_PAYMENT_TEMPLATE,
    queueKey: orthoPaymentQueueKey(ledgerId),
    metaTemplate: { kind: ORTHO_PAYMENT_TEMPLATE, params: orthoPaymentMetaParams(values) },
  });
}
