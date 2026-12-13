import { getDoc, getDocs, query, where } from "firebase/firestore";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import {
  buildDentalReceiptPayloadFromLedger,
  buildPaymentReceiptPayload,
  buildPaymentsReceiptPayload,
  downloadDentalReceiptPdf,
  receiptGroupRowIds,
  statementRowsAndTotals,
  withReceiptOverrides,
  type ReceiptLedgerTransaction,
  type ReceiptOrthoLines,
} from "@/lib/receiptPdfHtml";
import { loadReceiptSettings } from "@/lib/receiptSettingsClient";
import { LOCATIONS_DOC, parseClinicBranches, type ClinicBranch } from "@/lib/clinicLocations";
import { localYmd } from "@/lib/clinicDate";
import { orthoCaseFromDoc } from "@/lib/ortho/caseDoc";
import { mainOrthoSummary, patientOrthoSummaries, type PatientOrthoSummary } from "@/lib/ortho/patientSummary";
import { orthoAsideLines, orthoStatementBlock } from "@/lib/ortho/receiptLines";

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
  /** The ortho rows as stored (payments and refunds of the patient's ortho cases), for the ortho figures. */
  orthoRows: Record<string, unknown>[];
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
  const orthoRows: Record<string, unknown>[] = ledgerSnap.docs
    .filter((d) => typeof d.data().orthoCaseId === "string")
    .map((d) => ({ id: d.id, ...d.data() }));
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
        // The rows of one payment split over several services: one receipt (lib/paymentSplit).
        receiptGroupId: typeof data.receiptGroupId === "string" && data.receiptGroupId.trim() ? data.receiptGroupId : null,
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
    orthoRows,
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

/**
 * The patient's ortho case to print beside the account: the active one, else the newest with money
 * still to pay, else the newest. Read only when the clinic has the ortho add-on on (`orthoOn`), so
 * a clinic without it costs no extra read and prints exactly as before. A failed read prints
 * without the ortho lines rather than failing the receipt.
 */
async function loadOrthoSummary(patientId: string, orthoRows: Record<string, unknown>[], orthoOn: boolean | undefined): Promise<PatientOrthoSummary | null> {
  if (!orthoOn) return null;
  try {
    const snap = await getDocs(query(getClinicCollection("ortho_plans"), where("patientId", "==", patientId)));
    if (snap.empty) return null;
    const cases = snap.docs.map((d) => orthoCaseFromDoc(d.id, d.data() as Record<string, unknown>));
    const list = patientOrthoSummaries(cases, orthoRows, localYmd());
    return mainOrthoSummary(list) ?? list[0] ?? null;
  } catch (err) {
    console.error("Ortho case for the receipt could not be read", err);
    return null;
  }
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
  options?: {
    fallbackName?: string;
    language?: "en" | "ar";
    /** The clinic's ortho add-on is on: the patient's ortho case prints as its own block. */
    orthoOn?: boolean;
  }
): Promise<PrintReceiptResult> {
  const language = options?.language ?? "en";
  const patientLabel = options?.fallbackName?.trim() || (language === "ar" ? "هذا المريض" : "this patient");

  const [ctx, settings] = await Promise.all([
    loadReceiptContext(patientId, options?.fallbackName, language),
    loadReceiptSettings(),
  ]);

  if (!ctx.patientExists) return notFound(language);

  // Ortho rows belong to the ortho case: they are neither listed nor counted in the account's
  // figures. The case prints after them as its own block (owner, 2026-12-09).
  const statement = statementRowsAndTotals(ctx.rows);
  const ortho = await loadOrthoSummary(patientId, ctx.orthoRows, options?.orthoOn);

  if (statement.rows.length === 0 && !ortho) {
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
    ...(ortho ? { ortho: orthoStatementBlock(ortho) } : {}),
  });

  await downloadDentalReceiptPdf(payload, settings, patientId);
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
    /**
     * The clinic's ortho add-on is on: a NORMAL payment for a patient whose ortho case still has
     * money to pay gets one more line, "Remaining on the ortho case".
     */
    orthoOn?: boolean;
    /**
     * A saved receipt (lib/printedReceipts): its chosen date. Left out, or the payment's own date,
     * prints exactly as before.
     */
    receiptDate?: string;
  }
): Promise<PrintReceiptResult> {
  const language = options?.language ?? "en";

  const [ctx, settings] = await Promise.all([
    loadReceiptContext(patientId, options?.fallbackName, language),
    loadReceiptSettings(),
  ]);

  if (!ctx.patientExists) return notFound(language);

  // An ortho payment prints its own four lines (options.ortho); only a normal one takes the aside.
  const isOrthoPayment = ctx.orthoRows.some((r) => r.id === paymentId);
  const aside = !isOrthoPayment && !options?.ortho ? orthoAsideLines(await loadOrthoSummary(patientId, ctx.orthoRows, options?.orthoOn)) : null;

  // One payment split over several services is ONE receipt: whichever of its rows was picked, the
  // whole payment prints, under its one number. A payment never split prints exactly as before.
  const groupIds = receiptGroupRowIds(ctx.rows, paymentId);
  const payload =
    groupIds.length > 1
      ? buildPaymentsReceiptPayload({
          ...ctx.clinic,
          ...ctx.patient,
          patientId,
          paymentIds: groupIds,
          transactions: ctx.rows,
          language: settings.language,
          ...(aside ? { orthoAside: aside } : {}),
        })
      : buildPaymentReceiptPayload({
          ...ctx.clinic,
          ...ctx.patient,
          patientId,
          paymentId,
          transactions: ctx.rows,
          ...(options?.ortho ? { ortho: options.ortho } : {}),
          ...(aside ? { orthoAside: aside } : {}),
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

  const dated = options?.receiptDate ? withReceiptOverrides(payload, { date: options.receiptDate }) : payload;
  await downloadDentalReceiptPdf(branch ? { ...dated, branch } : dated, settings, patientId);
  return { ok: true };
}

/**
 * ONE receipt for several receipts ticked together (the «طباعة إيصال» pop-up), printed from its
 * saved record (lib/printedReceipts): the record's NEW number, its chosen date, and the payments
 * on it, each with its own number in the list. Reads the account fresh, like the single receipt.
 *
 * The amount is the record's (summed by the server). The sheet's own sum, from the rows read here,
 * must agree with it; if a payment changed in between, nothing is printed.
 */
export async function printPaymentsReceipt(
  patientId: string,
  paymentIds: readonly string[],
  options: {
    fallbackName?: string;
    language?: "en" | "ar";
    orthoOn?: boolean;
    receiptNumber: string;
    receiptDate?: string;
    expectedAmount: number;
    branchId?: string | null;
  }
): Promise<PrintReceiptResult> {
  const language = options.language ?? "en";

  const [ctx, settings] = await Promise.all([
    loadReceiptContext(patientId, options.fallbackName, language),
    loadReceiptSettings(),
  ]);

  if (!ctx.patientExists) return notFound(language);

  // The ortho aside only when none of the payments is an ortho payment; never the ortho lines.
  const anyOrtho = paymentIds.some((id) => ctx.orthoRows.some((r) => r.id === id));
  const aside = !anyOrtho ? orthoAsideLines(await loadOrthoSummary(patientId, ctx.orthoRows, options.orthoOn)) : null;

  const payload = buildPaymentsReceiptPayload({
    ...ctx.clinic,
    ...ctx.patient,
    patientId,
    paymentIds,
    transactions: ctx.rows,
    language: settings.language,
    ...(aside ? { orthoAside: aside } : {}),
  });

  if (!payload || !payload.payment) {
    return {
      ok: false,
      reason: "payment_not_found",
      message:
        language === "ar"
          ? "إحدى الدفعات في هذا الإيصال لم تعد في حساب المريض (اتمسحت أو اتعدلت)."
          : "One of the payments on this receipt is no longer on the patient's account.",
    };
  }
  if (Math.abs(payload.payment.amount - (Number(options.expectedAmount) || 0)) > 0.005) {
    return {
      ok: false,
      reason: "payment_not_found",
      message:
        language === "ar"
          ? "مبلغ إحدى الدفعات اتغير بعد حفظ الإيصال، فلم تتم الطباعة. حدّث الصفحة."
          : "A payment on this receipt changed after it was saved, so nothing was printed. Refresh the page.",
    };
  }

  // The branch the record was numbered at; else the one every payment was taken at, if they share one.
  const branchIds = paymentIds.map((id) => ctx.branchByRow.get(id) ?? "");
  const sameBranch = branchIds[0] && branchIds.every((b) => b === branchIds[0]) ? branchIds[0] : "";
  const branchId = options.branchId || sameBranch;
  const branch = branchId ? ctx.branches.find((b) => b.id === branchId) ?? null : null;

  const final = withReceiptOverrides(payload, { receiptNumber: options.receiptNumber, date: options.receiptDate });
  await downloadDentalReceiptPdf(branch ? { ...final, branch } : final, settings, patientId);
  return { ok: true };
}
