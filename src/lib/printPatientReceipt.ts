import { getDoc, getDocs, query, where } from "firebase/firestore";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import {
  buildDentalReceiptPayloadFromLedger,
  buildPaymentReceiptPayload,
  downloadDentalReceiptPdf,
  statementRowsAndTotals,
  type ReceiptLedgerTransaction,
  type ReceiptOrthoLines,
} from "@/lib/receiptPdfHtml";
import { loadReceiptSettings } from "@/lib/receiptSettingsClient";
import { LOCATIONS_DOC, parseClinicBranches, type ClinicBranch } from "@/lib/clinicLocations";

function patientAgeSex(
  dateOfBirth?: string,
  age?: string | number,
  gender?: string,
  language: "en" | "ar" = "en"
): string | undefined {
  let ageSex = "";
  if (dateOfBirth) {
    const birth = new Date(dateOfBirth);
    if (!Number.isNaN(birth.getTime())) {
      const yrs = Math.abs(new Date(Date.now() - birth.getTime()).getUTCFullYear() - 1970);
      ageSex = `${yrs} ${language === "ar" ? "سنة" : "yr"}`;
      if (gender) ageSex += ` · ${gender}`;
    }
  } else if (age != null && String(age).trim()) {
    ageSex = `${String(age).trim()} ${language === "ar" ? "سنة" : "yr"}`;
    if (gender) ageSex += ` · ${gender}`;
  } else if (gender) {
    ageSex = gender;
  }
  return ageSex || undefined;
}

export type PrintReceiptFailureReason = "no_records" | "patient_not_found" | "payment_not_found";

export type PrintReceiptResult =
  | { ok: true }
  | { ok: false; reason: PrintReceiptFailureReason; message: string };

type ReceiptContext = {
  patientExists: boolean;
  rows: ReceiptLedgerTransaction[];
  /** Ledger row id to the branch it was recorded at, for the rows that have one. */
  branchByRow: Map<string, string>;
  /** The clinic's branches (empty for a clinic without any). */
  branches: ClinicBranch[];
  clinic: {
    clinicName: string;
    clinicPhone: string;
    clinicAddress: string;
    clinicEmail?: string;
    leadDoctorName?: string;
    currency?: string;
  };
  patient: {
    patientName: string;
    patientPhone: string;
    patientAddress?: string;
    patientAgeSex?: string;
    patientFileNumber?: string;
  };
};

/**
 * Everything both receipts need, in four reads: the patient, the clinic's letterhead, its branches
 * (a payment's receipt names the branch that took it), and every ledger row on the account. The settings are read alongside by the callers.
 */
async function loadReceiptContext(
  patientId: string,
  fallbackName: string | undefined,
  language: "en" | "ar"
): Promise<ReceiptContext> {
  const [patientSnap, clinicSnap, locationsSnap, ledgerSnap] = await Promise.all([
    getDoc(getClinicDoc("patients", patientId)),
    getDoc(getClinicDoc("settings", "clinic_info")),
    // A clinic whose branches cannot be read prints the clinic-wide receipt it always did.
    getDoc(getClinicDoc("settings", LOCATIONS_DOC)).catch(() => null),
    getDocs(query(getClinicCollection("ledger"), where("patientId", "==", patientId))),
  ]);

  const patient = patientSnap.exists() ? patientSnap.data() : {};
  const clinic = clinicSnap.exists() ? clinicSnap.data() : {};

  const branchByRow = new Map<string, string>();
  const rows: ReceiptLedgerTransaction[] = ledgerSnap.docs
    .map((d) => {
      const data = d.data();
      if (typeof data.branchId === "string" && data.branchId) branchByRow.set(d.id, data.branchId);
      return {
        id: d.id,
        date: String(data.date ?? ""),
        description: String(data.description ?? ""),
        type: String(data.type ?? ""),
        cost: Number(data.cost) || 0,
        paid: Number(data.paid) || 0,
        method: typeof data.method === "string" ? data.method : undefined,
        doctorName:
          typeof data.doctorName === "string"
            ? data.doctorName
            : typeof data.doctor === "string"
              ? data.doctor
              : undefined,
        listPrice: typeof data.listPrice === "number" ? data.listPrice : undefined,
        discountAmount: typeof data.discountAmount === "number" ? data.discountAmount : undefined,
        status: typeof data.status === "string" ? data.status : undefined,
        procedureId: typeof data.procedureId === "string" ? data.procedureId : null,
        receiptNumber: typeof data.receiptNumber === "string" ? data.receiptNumber : null,
        insurerCovered: typeof data.insurerCovered === "number" ? data.insurerCovered : null,
        insurerPaidAt: typeof data.insurerPaidAt === "string" ? data.insurerPaidAt : null,
        // Carried so the balances can leave ortho rows out (an ortho payment is still found by id).
        orthoCaseId: typeof data.orthoCaseId === "string" && data.orthoCaseId.trim() ? data.orthoCaseId : null,
        addedBy:
          typeof data.receivedBy === "string"
            ? data.receivedBy
            : typeof data.addedBy === "string"
              ? data.addedBy
              : null,
      };
    })
    .filter((t) => t.status !== "deleted" && t.status !== "cancelled");

  return {
    patientExists: patientSnap.exists(),
    rows,
    branchByRow,
    branches: parseClinicBranches(locationsSnap && locationsSnap.exists() ? locationsSnap.data() : null),
    clinic: {
      clinicName:
        (typeof clinic.name === "string" && clinic.name.trim()) ||
        (typeof clinic.clinicName === "string" && clinic.clinicName.trim()) ||
        "Alpha Dental",
      clinicPhone: typeof clinic.phone === "string" ? clinic.phone : "",
      clinicAddress: typeof clinic.address === "string" ? clinic.address : "",
      clinicEmail: typeof clinic.email === "string" ? clinic.email : undefined,
      leadDoctorName: typeof clinic.doctorName === "string" ? clinic.doctorName : undefined,
      currency: typeof clinic.currency === "string" && clinic.currency.trim() ? clinic.currency : "EGP",
    },
    patient: {
      patientName: (typeof patient.name === "string" && patient.name) || fallbackName || "Patient",
      patientPhone: typeof patient.phone === "string" ? patient.phone : "",
      patientAddress: typeof patient.address === "string" ? patient.address : "",
      patientAgeSex: patientAgeSex(
        typeof patient.dateOfBirth === "string" ? patient.dateOfBirth : undefined,
        patient.age as string | number | undefined,
        typeof patient.gender === "string" ? patient.gender : undefined,
        language
      ),
      patientFileNumber: typeof patient.fileId === "string" ? patient.fileId : undefined,
    },
  };
}

function notFound(language: "en" | "ar"): PrintReceiptResult {
  return {
    ok: false,
    reason: "patient_not_found",
    message:
      language === "ar"
        ? "لم يتم العثور على ملف المريض. افتح المريض من قائمة المرضى أولاً."
        : "Patient record not found. Open the patient from the Patients list first.",
  };
}

/** The whole-account statement. */
export async function printPatientReceipt(
  patientId: string,
  options?: { fallbackName?: string; language?: "en" | "ar" }
): Promise<PrintReceiptResult> {
  const language = options?.language ?? "en";
  const patientLabel = options?.fallbackName?.trim() || (language === "ar" ? "هذا المريض" : "this patient");

  const [ctx, settings] = await Promise.all([
    loadReceiptContext(patientId, options?.fallbackName, language),
    loadReceiptSettings(),
  ]);

  if (!ctx.patientExists) return notFound(language);

  // Ortho rows belong to the ortho case: they are neither listed nor counted on this statement.
  const statement = statementRowsAndTotals(ctx.rows);

  if (statement.rows.length === 0) {
    return {
      ok: false,
      reason: "no_records",
      message:
        language === "ar"
          ? `لا يوجد إيصال لـ ${patientLabel} بعد — لا توجد علاجات أو دفعات في المالية. افتح ملف المريض → المالية لإضافة فاتورة أو دفعة.`
          : `No receipt for ${patientLabel} yet — no treatments or payments on file. Open the patient profile → Finance to add billing.`,
    };
  }

  const payload = buildDentalReceiptPayloadFromLedger({
    ...ctx.clinic,
    ...ctx.patient,
    patientId,
    transactions: statement.rows,
    totals: statement.totals,
  });

  await downloadDentalReceiptPdf(payload, settings);
  return { ok: true };
}

/**
 * The receipt for one payment — the document a patient is handed at the desk.
 *
 * Reads the account fresh rather than trusting whatever list the calling screen holds, because
 * the receipt number is stamped by the server when the payment is created and a screen that has
 * not re-rendered yet would print without it.
 */
export async function printPaymentReceipt(
  patientId: string,
  paymentId: string,
  options?: {
    fallbackName?: string;
    language?: "en" | "ar";
    /** An ortho payment: its case after this payment, printed as the four ortho lines. */
    ortho?: ReceiptOrthoLines;
  }
): Promise<PrintReceiptResult> {
  const language = options?.language ?? "en";

  const [ctx, settings] = await Promise.all([
    loadReceiptContext(patientId, options?.fallbackName, language),
    loadReceiptSettings(),
  ]);

  if (!ctx.patientExists) return notFound(language);

  const payload = buildPaymentReceiptPayload({
    ...ctx.clinic,
    ...ctx.patient,
    patientId,
    paymentId,
    transactions: ctx.rows,
    ...(options?.ortho ? { ortho: options.ortho } : {}),
  });

  if (!payload) {
    return {
      ok: false,
      reason: "payment_not_found",
      message:
        language === "ar"
          ? "لم يتم العثور على هذه الدفعة في حساب المريض."
          : "That payment is not on the patient's account.",
    };
  }

  // The branch that took this payment, from the row itself; a payment with none prints as before.
  const branchId = ctx.branchByRow.get(paymentId);
  const branch = branchId ? ctx.branches.find((b) => b.id === branchId) ?? null : null;

  await downloadDentalReceiptPdf(branch ? { ...payload, branch } : payload, settings);
  return { ok: true };
}
