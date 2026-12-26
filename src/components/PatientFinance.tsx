"use client";

import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import { 
  Plus, Wallet, Trash2, Printer, CreditCard, Edit2, 
  X, Save, Link as LinkIcon, ChevronDown, ChevronRight, Check, User, MessageCircle, Loader2, ScrollText, Clock, ShieldCheck,
  AlertTriangle, Receipt
} from "lucide-react";
import { auth, db } from "@/lib/firebase";
import { isDentistStaff } from "@/lib/staffRoles";
import {
  collection,
  addDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  deleteDoc,
  doc,
  updateDoc,
  serverTimestamp,
  getDoc,
  getDocs,
} from "firebase/firestore";
import { useUI } from "@/context/UIContext";
import { useLanguage } from "@/context/LanguageContext";
import { currencyUnit } from "@/lib/currencyUnit";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import {
  buildDentalReceiptPayloadFromLedger,
  downloadDentalReceiptPdf,
} from "@/lib/receiptPdfHtml";
import { loadReceiptSettings } from "@/lib/receiptSettingsClient";
import { recordAndPrintReceipt } from "@/lib/receiptRecordClient";
import { parseLedgerProcedureDescription } from "@/lib/ledgerProcedureParse";
import InsurerBadge from "@/components/shared/InsurerBadge";
import ServiceEditorDrawer from "@/components/clinical-notes/ServiceEditorDrawer";
import type { Service as EditorService, Staff as EditorStaff } from "@/components/clinical-notes/types";
import { PRIVATE_PAYER_ID } from "@/lib/payers";
import { discountReasonLabel } from "@/lib/priceLists";
import { patchClaim } from "@/components/insurance/api";
import RowShareDiscount from "@/components/insurance/RowShareDiscount";
import { isApprovalRow, patientPortion } from "@/lib/ledgerInsurer";
import { patientMoneyTotals } from "@/lib/patientMoneyTotals";
import { sendPatientPaymentWhatsApp } from "@/lib/sendPatientPaymentWhatsAppClient";
import { handleWhatsAppApiResult } from "@/lib/whatsappManual";
import {
  MoneyApiError,
  createPayment,
  deleteLedgerRow,
  tellIfMovedToNextDay,
  updateLedgerRow,
} from "@/lib/moneyApi";
import { allocationMessage, allocationMessageAr, checkAllocation, overAllocation } from "@/lib/paymentAllocation";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { useBranchForMoney } from "@/lib/useBranchForMoney";
import { useActiveBranch } from "@/lib/useActiveBranch";
import { creditSuggestions, type CreditRow } from "@/lib/creditSuggestions";
import { withoutOrthoRows } from "@/lib/ortho/isOrthoRow";
import { hasFeature } from "@/lib/subscriptions";
import { localYmd } from "@/lib/clinicDate";
import { mainOrthoSummary, patientOrthoSummaries, type PatientOrthoSummary } from "@/lib/ortho/patientSummary";
import { orthoStatementBlock } from "@/lib/ortho/receiptLines";
import OrthoMoneyCard from "@/components/ortho/OrthoMoneyCard";
import { usePatientOrthoCases } from "@/components/ortho/usePatientOrthoCases";
import { usePatientOrthoRows } from "@/components/ortho/usePatientOrthoRows";
import CreditSuggestionsCard from "@/components/finance/CreditSuggestionsCard";
import StatementFilterBar from "@/components/finance/StatementFilterBar";
import { preTickedPayments, receiptList } from "@/lib/receiptPick";
import PrintReceiptPicker, { type PrintReceiptChoice } from "@/components/finance/PrintReceiptPicker";
import { usePrintedReceipts } from "@/components/finance/usePrintedReceipts";
import { PaymentPrintedChip, ServicePrintedChip } from "@/components/finance/PrintedMarks";
import { printedByPayment, printedNumbersOf, servicePrintStatus } from "@/lib/printedReceipts";
import ReceiptSheet, { type ReceiptSheetState } from "@/components/finance/ReceiptSheet";
import PayServicesPicker, { SplitPreview, type PayService } from "@/components/finance/PayServicesPicker";
import { allocationsOf, money2, splitPaymentOldestFirst } from "@/lib/paymentSplit";
import { receiptServicesShort, receiptSummaryOf, serviceAndTeeth, type ReceiptSummary } from "@/lib/receiptShare";
import { paymentFallbackSerial } from "@/lib/receiptRender";
import { NO_FILTER, applyStatementFilter, isFilterActive, servicesInRange, togglePicked, type StatementFilter } from "@/lib/statementFilter";
function formatWhatsAppLedgerMessage(
  patientName: string,
  clinicName: string,
  totalTreatment: number,
  totalPaid: number,
  balance: number,
  ledgerItems: LedgerItem[],
  /** The patient's ortho case, sent as its own short part (never added into the figures above). */
  ortho?: PatientOrthoSummary | null
): string {
  const toArDigits = (val: string | number): string => {
    const arabicNumbers = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
    return String(val).replace(/[0-9]/g, (w) => arabicNumbers[Number(w)]);
  };

  const today = new Date().toLocaleDateString("en-GB");

  let message = `أهلاً بيك ${patientName}، ✨\n`;
  message += `ده كشف حسابك من عيادة ${clinicName} 🏥\n\n`;
  message += `📅 التاريخ: ${toArDigits(today)}\n`;
  message += `👤 المريض: ${patientName}\n\n`;

  message += `💰 إجمالي العلاج: ${toArDigits(totalTreatment.toLocaleString("en-US"))} ج.م\n`;
  message += `💵 إجمالي المدفوع: ${toArDigits(totalPaid.toLocaleString("en-US"))} ج.م\n`;
  message += `❗ المتبقي المطلوب: ${toArDigits(balance.toLocaleString("en-US"))} ج.م\n\n`;

  if (ortho) {
    const egp = (n: number) => `${toArDigits(n.toLocaleString("en-US"))} ج.م`;
    message += `🦷 التقويم (حساب لوحده):\n`;
    message += `إجمالي الحالة: ${egp(ortho.total)}\n`;
    message += `اتدفع: ${egp(ortho.totalPaid)}\n`;
    message += `الباقي: ${ortho.remaining > 0.005 ? egp(ortho.remaining) : "خالص"}\n`;
    if (ortho.nextDue) message += `القسط الجاي: ${toArDigits(ortho.nextDue.date)} - ${egp(ortho.nextDue.amount)}\n`;
    if (ortho.lateAmount > 0.005) message += `متأخر: ${egp(ortho.lateAmount)}\n`;
    message += `\n`;
  }

  message += `آخر التفاصيل 📋:\n`;

  const activeProcedures = ledgerItems
    .filter((t) => t.type === "procedure" && t.status !== "deleted" && t.status !== "cancelled")
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  activeProcedures.forEach((item) => {
    const parsed = parseLedgerProcedureDescription(item.description);
    const dateAr = toArDigits(item.date || "—");
    const costAr = toArDigits(Number(item.cost).toLocaleString("en-US"));
    const teethInfo =
      parsed.teeth && !/^gen$/i.test(parsed.teeth.trim())
        ? ` (أسنان: ${toArDigits(parsed.teeth)})`
        : ` (أسنان: عام)`;

    message += `🔹 ${dateAr} | إجراء: ${parsed.procedureLine}${teethInfo} - ${costAr} ج.م\n`;
  });

  message += `\nلو عندك أي استفسار، إحنا دايماً هنا عشانك! 💙`;

  return message;
}

interface LedgerItem {
    id: string;
    date: string;
    description: string;
    type: 'procedure' | 'payment';
    cost: number;
    paid: number;
    method?: string; 
    procedureId?: string;
    doctorId?: string;
    doctorName?: string;
    doctor?: string; // <--- JUST ADD THIS LINE BACK IN
    doctorCommissionAmount?: number;
    clinicProfit?: number;
    labFee?: number;
    createdAt?: any;
    listPrice?: number;
    discountAmount?: number;
    discountMode?: string;
    discountPercent?: number | null;
    discountFixed?: number | null;
    /** How the treatment screen stores a discount's figure (percent or EGP, by discountMode). */
    discountValue?: number | null;
    discountReason?: string | null;
    status?: string;
    clinicalNoteId?: string;
    doctorCommissionPercentage?: number | null;
    /** Stamped by the ledger API when the payment is created. Older rows have none. */
    receiptNumber?: string | null;
    /** The rows of ONE payment split over several services share this (and their receipt number). */
    receiptGroupId?: string | null;
    addedBy?: string | null;
    receivedBy?: string | null;
    /** The branch that took this row; older rows have none. */
    branchId?: string | null;
    /** Who the row is charged to; a payment inherits its treatment's. Absent (Private) on older rows. */
    payerId?: string | null;
    payerName?: string | null;
    /** Rows recorded from an insurance approval: the insurer's approved part, and when it paid. */
    insurerCovered?: number | null;
    insurerPaidAt?: string | null;
    /** The approval that wrote this treatment; its price changes on the Insurance tab only. */
    claimId?: string | null;
    approvalNumber?: string | null;
    /** On an approval's row: the part the patient pays at the counter. */
    patientShare?: number | null;
  }

/**
 * How a treatment's open amount splits between the insurer and the patient.
 *
 * `open` is what is not yet paid on the row. On a row charged to an insurer the insurer's part is
 * its approved amount (`insurerCovered`), or, on a row with no approval behind it, everything but
 * the patient's share; once the insurer's payment is stamped (`insurerPaidAt`) nothing more is the
 * insurer's. The patient's part is whatever is left. A private row is all the patient's.
 */
function openParts(item: LedgerItem, paidForThis: number): { insurer: number; patient: number } {
  const cost = Number(item.cost) || 0;
  const open = Math.max(0, cost - paidForThis);
  const insured = !!item.claimId || (!!item.payerId && item.payerId !== PRIVATE_PAYER_ID);
  if (!insured || item.insurerPaidAt) return { insurer: 0, patient: open };
  const covered = item.insurerCovered != null && Number.isFinite(Number(item.insurerCovered))
    ? Number(item.insurerCovered)
    : cost - (Number(item.patientShare) || 0);
  const insurer = Math.max(0, Math.min(open, covered));
  return { insurer, patient: Math.max(0, open - insurer) };
}

/**
 * A treatment row ready for the edit dialog. A discount given on the treatment screen is stored as
 * `discountValue`, and the dialog's boxes read `discountPercent`/`discountFixed` — without this the
 * boxes opened empty on every such row, and a Save then looked like it removed the discount.
 */
function withDiscountBoxes(item: LedgerItem): LedgerItem {
  if (item.discountValue == null) return item;
  if (item.discountMode === "percent" && item.discountPercent == null) return { ...item, discountPercent: item.discountValue };
  if (item.discountMode === "fixed" && item.discountFixed == null) return { ...item, discountFixed: item.discountValue };
  return item;
}

/** The insurer's name for a row, or null for the clinic's own work and rows from before payers existed. */
function insurerOf(row: { payerId?: string | null; payerName?: string | null }): string | null {
  return row.payerId && row.payerId !== PRIVATE_PAYER_ID && row.payerName ? row.payerName : null;
}

/**
 * The patient's Money tab. `readOnly` (a dentist in chair mode holding "See patient money") shows
 * the totals, the statement and the rows, and nothing that writes, sends or changes them.
 */
export default function PatientFinance({ patientId, readOnly = false, showOrtho = false, onOpenOrtho }: {
  patientId: string;
  readOnly?: boolean;
  /**
   * The patient page says this person may see the ortho case (the clinic's ortho add-on is on and
   * they may see patient money). Then the case shows as its own card above the account.
   */
  showOrtho?: boolean;
  /** Opens the patient page's Ortho tab. */
  onOpenOrtho?: () => void;
}) {
  const { showToast, confirm } = useUI();
  const { requireBranchForMoney, picker: branchPicker } = useBranchForMoney();
  // The file shows the whole account; with two or more branches each row says which one took it.
  const { branches, allowedBranches } = useActiveBranch();
  const branchName = (id?: string | null) =>
    branches.length >= 2 && id ? branches.find((b) => b.id === id)?.name || "" : "";
  // Another branch's row is shown, never changed: the server refuses it too. A row with no branch,
  // or one whose branch was deleted, stays editable (allowedBranches is every branch for an admin).
  const rowIsMine = (id?: string | null) =>
    !id || !branches.some((b) => b.id === id) || allowedBranches.some((b) => b.id === id);
  const { discountSettings, maxDiscountPercent } = usePricingPolicy();
  const { language } = useLanguage();
  const { user } = useAuth();
  const { clinic, clinicId, isReadOnly, isAdmin } = useClinic();
  
  const searchParams = useSearchParams();
  const highlightTxId = searchParams?.get("tx");

  const formatTxTime = (item: any): string | null => {
    if (item.createdAt?.toDate) {
      return item.createdAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    }
    if (item.createdAt?.seconds) {
      return new Date(item.createdAt.seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    }
    if (typeof item.createdAt === 'string' && item.createdAt.includes('T')) {
      return new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    }
    if (item.time) return item.time;
    return null;
  };

  const getTxUser = (item: any): string | null => {
    const u = item.receivedBy || item.addedBy || item.createdByName || item.createdBy || item.uploadedBy || item.doctorName;
    if (!u) return null;
    if (typeof u === 'string' && u.includes('@')) return u;
    return String(u).replace(/^Dr\.\s*/i, '');
  };

  const hasEditAccess = !readOnly && (isAdmin || user?.permissions?.includes("finance.edit"));
  const hasDeleteAccess = !readOnly && (isAdmin || user?.permissions?.includes("finance.delete"));
  
  const [transactions, setTransactions] = useState<LedgerItem[]>([]);
  /** The patient's ortho rows as stored, for the ortho card only (never the account's figures). */
  const [doctors, setDoctors] = useState<any[]>([]); // NEW: Store doctors for commissions
  const [servicesList, setServicesList] = useState<EditorService[]>([]);
  const [addingTreatment, setAddingTreatment] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isAddingPayment, setIsAddingPayment] = useState(false);
  
  
  const [patientName, setPatientName] = useState("Patient");
  const [patientPhone, setPatientPhone] = useState("");
  const [patientAddress, setPatientAddress] = useState("");
  const [patientDob, setPatientDob] = useState("");
  const [patientGender, setPatientGender] = useState("");
  const [clinicInfo, setClinicInfo] = useState({ name: "Alpha Dental", address: "Cairo", phone: "", email: "", doctorName: "Dr. Ahmed", currency: "EGP" });
  const [patientFileNumber, setPatientFileNumber] = useState("");
  const [printingPaymentId, setPrintingPaymentId] = useState<string | null>(null);
  /** The «طباعة إيصال» pop-up: tick the receipts, print ONE receipt for them (lib/printedReceipts). */
  const [isPickingReceipt, setIsPickingReceipt] = useState(false);
  // The receipt sheet: the card after a payment is saved.
  const [receiptSheet, setReceiptSheet] = useState<ReceiptSheetState>(null);

  const [editingItem, setEditingItem] = useState<LedgerItem | null>(null);

  const [totalCost, setTotalCost] = useState(0);
  const [totalPaid, setTotalPaid] = useState(0);
  const [balance, setBalance] = useState(0);
  const [awaitingInsurer, setAwaitingInsurer] = useState(0);

  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("Cash");
  const [payNote, setPayNote] = useState("");
  const [isAddingPaymentStateLocked, setIsAddingPaymentStateLocked] = useState(false); // Fix Scenario 1: Double submit state lock
  // The services this payment is for (ticked in the pay form). None = a payment on account.
  const [payTicked, setPayTicked] = useState<string[]>([]);
  const [insurerPayingId, setInsurerPayingId] = useState<string | null>(null);
  const payFormRef = useRef<HTMLFormElement>(null);
  const payAmountRef = useRef<HTMLInputElement>(null);
  const [whatsappSendingId, setWhatsappSendingId] = useState<string | null>(null);
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const [expandedProcs, setExpandedProcs] = useState<Record<string, boolean>>({});
  /** Services picked or a date range: the boxes, the list and the statement then show only those. */
  const [statementFilter, setStatementFilter] = useState<StatementFilter>(NO_FILTER);

  const toggleProcExpand = (id: string) => {
    setExpandedProcs(prev => ({ ...prev, [id]: !prev[id] }));
  };

  /** The unit beside every figure on this screen: the clinic's currency, ج.م on Arabic screens. */
  const egp = currencyUnit(clinicInfo.currency, language === 'ar');
  /** A stored payment method as the screen says it. Display only: the stored value is unchanged. */
  const methodText = (m: string | null | undefined): string => {
    const v = String(m ?? "");
    if (language !== 'ar') return v;
    const k = v.trim().toLowerCase();
    if (k === "cash") return "كاش";
    if (k === "visa" || k === "card") return "فيزا";
    if (k === "instapay") return "إنستاباي";
    if (k === "insurance") return "تأمين";
    if (k === "bank transfer") return "تحويل بنكي";
    return v;
  };

  const txt = {
    totalTreatment: language === 'ar' ? "إجمالي العلاج" : "Total Treatment",
    totalPaid: language === 'ar' ? "إجمالي المدفوع" : "Total Paid",
    balanceDue: language === 'ar' ? "المبلغ المستحق" : "Balance Due",
    history: language === 'ar' ? "سجل المعاملات" : "Transaction History",
    print: language === 'ar' ? "طباعة كشف الحساب" : "Print statement",
    printReceipt: language === 'ar' ? "طباعة إيصال الدفعة" : "Print receipt",
    printPaymentReceiptButton: language === 'ar' ? "طباعة إيصال" : "Print receipt",
    noPaymentsForReceipt: language === 'ar' ? "لا توجد دفعات لطباعة إيصال لها بعد" : "No payments to print a receipt for yet",
    printPdfBusy: language === 'ar' ? "جاري الإنشاء…" : "Generating…",
    addPayment: language === 'ar' ? "إضافة دفعة" : "Add Payment",
    receivePayment: language === 'ar' ? "استلام دفعة" : "Receive Payment",
    linkProcedure: language === 'ar' ? "ربط بإجراء (اختياري)" : "Link to Procedure (Optional)",
    generalPayment: language === 'ar' ? "-- دفعة عامة --" : "-- General Payment --",
    descNote: language === 'ar' ? "الوصف / ملاحظات" : "Description / Notes",
    amount: language === 'ar' ? "المبلغ (ج.م)" : "Amount (EGP)",
    confirm: language === 'ar' ? "تأكيد" : "Confirm",
    editTrans: language === 'ar' ? "تعديل المعاملة" : "Edit Transaction",
    saveChanges: language === 'ar' ? "حفظ التعديلات" : "Save Changes",
    date: language === 'ar' ? "التاريخ" : "Date",
    description: language === 'ar' ? "الوصف" : "Description",
    type: language === 'ar' ? "النوع" : "Type",
    cost: language === 'ar' ? "تكلفة" : "Cost",
    paid: language === 'ar' ? "مدفوع" : "Paid",
    action: language === 'ar' ? "إجراء" : "Action",
    noRecords: language === 'ar' ? "لا توجد سجلات مالية" : "No financial records yet",
    payAccount: language === 'ar' ? "دفعة عامة" : "General Payment",
    payFor: language === 'ar' ? "دفعة مقابل" : "Payment for",
    paidSuccess: language === 'ar' ? "تم تسجيل الدفع" : "Payment recorded",
    addError: language === 'ar' ? "خطأ في التسجيل" : "Error adding payment",
    updateSuccess: language === 'ar' ? "تم التحديث" : "Transaction updated",
    updateError: language === 'ar' ? "فشل التحديث" : "Update failed",
    deleteConfirm: language === 'ar' ? "حذف هذه المعاملة؟" : "Delete this transaction?",
    deleteSuccess: language === 'ar' ? "تم الحذف" : "Transaction deleted",
    paidLabel: language === 'ar' ? "مكتمل" : "Paid",
    payCol: language === 'ar' ? "الدفع" : "Pay",
    payNow: language === 'ar' ? "ادفع" : "Pay",
    onInsurer: language === 'ar' ? "على التأمين" : "On insurer",
    insurerPaidBtn: language === 'ar' ? "التأمين دفع" : "Insurer paid",
    insurerPaidDone: language === 'ar' ? "التأمين دفع" : "Insurer paid",
    insurerPaidOk: language === 'ar' ? "اتسجلت دفعة التأمين" : "Insurer payment recorded",
    insurerPaidFail: language === 'ar' ? "ما قدرناش نسجل دفعة التأمين" : "Could not record the insurer's payment",
    linked: language === 'ar' ? "مرتبط" : "Linked",
    method: language === 'ar' ? "الطريقة" : "Method",
    paidAmount: language === 'ar' ? "المبلغ المدفوع" : "Paid Amount",
    discountSummary: language === 'ar' ? "خصم" : "Discount",
    sendWhatsapp: language === 'ar' ? "واتساب" : "WhatsApp",
    sendReceiptWhatsapp: language === 'ar' ? "إرسال كشف حساب واتساب" : "Send Receipt on WhatsApp",
    whatsappSent: language === 'ar' ? "تم الإرسال عبر واتساب" : "Sent on WhatsApp",
    whatsappManual: language === 'ar' ? "افتح واتساب من الرسالة اللي هتظهر عشان تبعت" : "Open WhatsApp from the prompt to send it",
    receiptWhatsappSent: language === 'ar' ? "تم إرسال كشف الحساب عبر واتساب" : "Receipt sent on WhatsApp",
    whatsappFail: language === 'ar' ? "فشل إرسال واتساب" : "WhatsApp send failed",
    receiptWhatsappFail: language === 'ar' ? "فشل إرسال كشف الحساب" : "Receipt send failed",
    whatsappNeedAuth: language === 'ar' ? "سجّل الدخول أولاً" : "Sign in required",
    creditBalance: language === 'ar' ? "رصيد للمريض" : "Patient Credit",
    settlesWhich: language === 'ar' ? "هذه الدفعة تخص" : "This payment settles",
    onAccount: language === 'ar' ? "-- دفعة تحت الحساب --" : "-- Payment on account --",
    overpaidBy: language === 'ar' ? "مدفوع بالزيادة" : "Overpaid by",
    overpaidHint: language === 'ar'
      ? "دفعة أو أكثر مربوطة بهذا العلاج بأكثر من قيمته. عدّل الدفعة وحوّلها للعلاج الصحيح أو تحت الحساب."
      : "One or more payments settle this treatment for more than it costs. Edit the payment and move it to the treatment it belongs to, or to the patient's account.",
    remainingOn: language === 'ar' ? "المتبقي" : "remaining",
    settledFull: language === 'ar' ? "مسدّد بالكامل" : "settled",
    typeProcedure: language === 'ar' ? "علاج" : "Treatment",
    typePayment: language === 'ar' ? "دفعة" : "Payment",
    totalShort: language === 'ar' ? "العلاج" : "Treatment",
    paidShort: language === 'ar' ? "المدفوع" : "Paid",
    dueShort: language === 'ar' ? "المستحق" : "Due",
    creditShort: language === 'ar' ? "رصيد" : "Credit",
    paidOf: language === 'ar' ? "مدفوع" : "paid",
    showPayments: (n: number) => language === 'ar' ? `الدفعات (${n})` : `Payments (${n})`,
    editRow: language === 'ar' ? "تعديل" : "Edit",
    deleteRow: language === 'ar' ? "حذف" : "Delete",
    collectedBy: language === 'ar' ? "المحصل:" : "Collected by:",
  };

  // A user name that is really a Firestore document id (a uid stored in createdBy). The phone
  // card hides it rather than printing 28 random capitals as somebody's name.
  const readableUser = (item: any): string | null => {
    const u = getTxUser(item);
    if (!u || /^[A-Za-z0-9_-]{20,}$/.test(u)) return null;
    return u;
  };

  useEffect(() => {
    if (!patientId) return;

    // Fetch Patient Info + Clinic branding for PDF receipt
    getDoc(getClinicDoc("patients", patientId)).then((snap) => {
        if(snap.exists()) {
            const data = snap.data();
            setPatientName(data.name || "Patient");
            setPatientPhone(data.phone || "");
            setPatientAddress(typeof data.address === "string" ? data.address : "");
            setPatientDob(typeof data.dateOfBirth === "string" ? data.dateOfBirth : "");
            setPatientGender(typeof data.gender === "string" ? data.gender : "");
            setPatientFileNumber(typeof data.fileId === "string" ? data.fileId : "");
        }
    });

    getDoc(getClinicDoc("settings", "clinic_info")).then((snap) => {
      if (!snap.exists()) return;
      const d = snap.data() as Record<string, unknown>;
      setClinicInfo({
        name: (typeof d.name === "string" && d.name.trim() ? d.name : typeof d.clinicName === "string" ? d.clinicName : "Alpha Dental") as string,
        address: (typeof d.address === "string" ? d.address : "Cairo") as string,
        phone: (typeof d.phone === "string" ? d.phone : "") as string,
        email: (typeof d.email === "string" ? d.email : "") as string,
        doctorName: (typeof d.doctorName === "string" ? d.doctorName : "Dr. Ahmed") as string,
        currency: (typeof d.currency === "string" && d.currency.trim() ? d.currency : "EGP") as string,
      });
    });

    // Fetch Doctors for Commission Calculations
    getDocs(getClinicCollection("services")).then((snap) => {
      setServicesList(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as EditorService));
    }).catch(() => setServicesList([]));
    getDocs(getClinicCollection("staff")).then(snap => {
        setDoctors(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter((d: any) => isDentistStaff(d)));
    });

    const q = query(getClinicCollection("ledger"), where("patientId", "==", patientId));

    const unsub = onSnapshot(q, (snap) => {
      // Ortho rows belong to the ortho case (its own card), never to this account: an ortho payment
      // here would read as money paid in advance and cancel the patient's debts on normal treatments.
      const all = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as LedgerItem));
      const data = withoutOrthoRows(all);
      data.sort((a, b) => {
          const dA = a.date || "";
          const dB = b.date || "";
          if (dA !== dB) return dB.localeCompare(dA);
          const tA = (a.createdAt as any)?.toMillis?.() || 0;
          const tB = (b.createdAt as any)?.toMillis?.() || 0;
          return tB - tA;
      });
      setTransactions(data);
      
      // What the insurer still owes on approval-recorded rows is the clinic's receivable from the
      // insurer, not this patient's debt: it leaves the balance until the insurer's payment lands.
      // The same function serves the dentist app (GET /api/patients/money), so the two agree.
      const totals = patientMoneyTotals(data);
      setTotalCost(totals.cost);
      setTotalPaid(totals.paid);
      setAwaitingInsurer(totals.awaitingInsurer);
      setBalance(totals.balance);
      setLoading(false);
    });

    return () => unsub();
  }, [patientId, showToast]);

  useEffect(() => {
    if (highlightTxId && transactions.length > 0) {
      const targetTx = transactions.find(t => t.id === highlightTxId);
      if (targetTx?.type === 'payment' && targetTx.procedureId) {
        setExpandedProcs(prev => ({ ...prev, [targetTx.procedureId!]: true }));
      }
      
      setTimeout(() => {
        // The table row on wide screens, the card on phones — whichever one is actually shown.
        const el = [document.getElementById(`tx-${highlightTxId}`), document.getElementById(`txm-${highlightTxId}`)]
          .find((e) => e && e.offsetParent !== null);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
    }
  }, [highlightTxId, transactions]);

  const proceduresWithBalance = useMemo(() => {
    const rawProcs = transactions.filter(t => t.type === 'procedure');
    const payments = transactions.filter(t => t.type === 'payment');

    return rawProcs.map(proc => {
        const paidForThis = payments.filter(p => p.procedureId === proc.id).reduce((sum, p) => sum + (Number(p.paid) || 0), 0);
        // The patient's part only: on a treatment from an insurance approval the insurer's approved
        // amount is the insurer's to pay until its payment is recorded, so the pay box pre-fills
        // the patient's share rather than the whole charge.
        const remaining = patientPortion(proc) - paidForThis;
        return { ...proc, remaining: remaining > 0 ? remaining : 0, isPaid: remaining <= 0, paidForThis };
    });
  }, [transactions]);

  /** The pay form's list: every service with something of the patient's part still unpaid. */
  const payServices = useMemo<PayService[]>(
    () =>
      proceduresWithBalance
        .filter((p) => money2(p.remaining) > 0)
        .map((p) => {
          const named = serviceAndTeeth(p.description);
          return { id: p.id, name: named.service || p.description.split('(')[0].trim(), ...(named.teeth ? { teeth: named.teeth } : {}), date: p.date || "", remaining: money2(p.remaining) };
        }),
    [proceduresWithBalance],
  );
  /** Tick or untick a service; the amount follows the ticked total until the desk types its own. */
  const togglePayService = (id: string) => {
    const next = payTicked.includes(id) ? payTicked.filter((x) => x !== id) : [...payTicked, id];
    setPayTicked(next);
    const total = money2(payServices.filter((s) => next.includes(s.id)).reduce((t, s) => t + s.remaining, 0));
    setPayAmount(total > 0 ? String(total) : "");
  };

  // The filter (services picked by hand, or From/To dates). Off = everything, exactly as before.
  const filterOn = isFilterActive(statementFilter);
  const filtered = useMemo(() => applyStatementFilter(transactions, statementFilter), [transactions, statementFilter]);
  const shownTransactions = filterOn ? filtered.rows : transactions;
  // The list keeps every service the dates allow, ticked or not, so a row unticked in the list can be
  // ticked again right there; unticked rows are only greyed. The boxes and the paper use the ticks.
  const listTransactions = useMemo(
    () => (filterOn ? applyStatementFilter(transactions, { ...statementFilter, picked: null }).rows : transactions),
    [filterOn, transactions, statementFilter],
  );
  const isPicked = (id: string) => !statementFilter.picked || statementFilter.picked.includes(id);
  const toggleRowTick = (id: string) =>
    setStatementFilter((f) => ({
      ...f,
      picked: togglePicked(f, servicesInRange(transactions, f.from, f.to).map((r) => r.id), id),
    }));
  const tickLabel = language === 'ar' ? 'احسب هذه الخدمة' : 'Count this service';
  const shown = filterOn
    ? { cost: filtered.totals.cost, paid: filtered.totals.paid, balance: filtered.totals.balance, awaiting: filtered.totals.awaitingInsurer }
    : { cost: totalCost, paid: totalPaid, balance, awaiting: awaitingInsurer };

  // The ortho case (owner, 2026-12-09): its own card above the account, never in the boxes above.
  // Read only with the clinic's ortho add-on on; the statement filter never applies to it.
  const orthoOn = showOrtho && hasFeature(clinic, "orthoPlans");
  const orthoCases = usePatientOrthoCases(patientId, orthoOn);
  // Null until every payment is in: a case summed before that would read "paid 0".
  const { rows: orthoRows } = usePatientOrthoRows(patientId, orthoOn);
  const orthoToday = localYmd();
  const orthoSummaries = useMemo(
    () => (orthoOn && orthoCases.length && orthoRows ? patientOrthoSummaries(orthoCases, orthoRows, orthoToday) : []),
    [orthoOn, orthoCases, orthoRows, orthoToday],
  );
  /** The case the statement and the WhatsApp statement carry: the main one, else the newest. */
  const orthoForStatement = orthoSummaries.length ? mainOrthoSummary(orthoSummaries) ?? orthoSummaries[0] : null;

  // The history list, grouped: each treatment with the payments that settle it, then payments that
  // settle nothing. The table (wide screens) and the cards (phones) both draw from this.
  const historyRows = useMemo(() => {
    const rawProcs = listTransactions.filter(t => t.type === 'procedure');
    const payments = listTransactions.filter(t => t.type === 'payment');
    const procs = rawProcs.map(proc => {
        const linkedPayments = payments.filter(p => p.procedureId === proc.id);
        const paidForThis = linkedPayments.reduce((sum, p) => sum + (Number(p.paid) || 0), 0);
        const remaining = (Number(proc.cost) || 0) - paidForThis;
        // Money settling this charge beyond what it costs. The server refuses
        // to create any more of these; this is how the ones already in the
        // books stop being invisible.
        const overpaid = overAllocation(Number(proc.cost) || 0, paidForThis);
        return { ...proc, remaining: remaining > 0 ? remaining : 0, isPaid: remaining <= 0, linkedPayments, paidForThis, overpaid };
    });
    const unlinkedPayments = payments.filter(p => !p.procedureId || !rawProcs.some(rp => rp.id === p.procedureId));
    return { procs, unlinkedPayments };
  }, [listTransactions]);

  /**
   * The Pay button on a treatment row: the usual payment form, already pointed at that treatment
   * with what is left of it (the patient's part only, on an insurance row). The receptionist checks
   * the amount and method and confirms — nothing is recorded by the button itself, so the same
   * checks, receipt and WhatsApp run as for any other payment.
   */
  const openQuickPay = (procId: string) => {
    const target = proceduresWithBalance.find((p) => p.id === procId);
    if (!target) return;
    const { patient } = openParts(target, target.paidForThis);
    if (patient <= 0) return;
    setPayTicked([procId]);
    setPayAmount(String(patient));
    setPayNote("");
    setIsAddingPayment(true);
    requestAnimationFrame(() => {
      payFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      payAmountRef.current?.focus({ preventScroll: true });
      payAmountRef.current?.select();
    });
  };

  /**
   * "Insurer paid" on a treatment row. A row from an approval goes through the approval: the
   * insurer pays the approval as a whole, so every service on it is settled together, each row
   * stamped and its receipt numbered (the same call as the Insurance tab's button). A row charged
   * to an insurer by hand has no approval behind it, so it is one payment, method Insurance.
   */
  const recordInsurerPaid = async (item: LedgerItem, insurerPart: number) => {
    if (insurerPayingId || insurerPart <= 0) return;
    const insurer = item.payerName || (language === 'ar' ? "التأمين" : "the insurer");
    const siblings = item.claimId ? proceduresWithBalance.filter((p) => p.claimId === item.claimId) : [];
    const total = item.claimId ? siblings.reduce((sum, p) => sum + openParts(p, p.paidForThis).insurer, 0) : insurerPart;
    const question = item.claimId
      ? language === 'ar'
        ? `تسجيل إن ${insurer} دفعت ${total.toLocaleString()} جنيه لموافقة ${item.approvalNumber || ""}؟ كل خدمات الموافقة (${siblings.length}) هتتعلّم اتسددت.`
        : `Record that ${insurer} paid ${total.toLocaleString()} EGP for approval ${item.approvalNumber || ""}? All ${siblings.length} services on it will be marked settled.`
      : language === 'ar'
        ? `تسجيل إن ${insurer} دفعت ${total.toLocaleString()} جنيه للعلاج ده؟`
        : `Record that ${insurer} paid ${total.toLocaleString()} EGP for this treatment?`;
    if (!(await confirm(question, { confirmLabel: txt.insurerPaidBtn }))) return;
    // Under "All branches" the insurer's money has to be told where it belongs first.
    const branchId = await requireBranchForMoney();
    if (branchId === null) return;
    setInsurerPayingId(item.id);
    try {
      if (item.claimId) {
        const cid = clinicId || clinic?.id;
        if (!cid) throw new Error("no clinic");
        const error = await patchClaim(cid, item.claimId, { insurerPaid: true }, branchId || undefined);
        if (error) {
          showToast(error, "error");
          return;
        }
      } else {
        tellIfMovedToNextDay(await createPayment({
          patientId,
          patientName,
          amount: insurerPart,
          method: "Insurance",
          description: `${insurer} ${language === 'ar' ? "دفعت" : "paid"} - ${item.description.split('(')[0].trim()}`,
          procedureId: item.id,
          clinicId: clinic?.id,
          ...(branchId ? { branchId } : {}),
        }));
      }
      showToast(txt.insurerPaidOk, "success");
    } catch (err) {
      showToast(err instanceof MoneyApiError ? err.message : txt.insurerPaidFail, "error");
    } finally {
      setInsurerPayingId(null);
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAddingPaymentStateLocked) return; // Fix Scenario 1: Double submit lock
    if (!payAmount) return;

    const payNum = Number(payAmount);
    if (payNum < 0) {
        showToast(language === 'ar' ? "لا يمكن إضافة مبلغ بالسالب" : "Cannot add negative payment amount", "error");
        return;
    } // Fix Scenario 2: Negative Typo protection

    // What it is for. One ticked service the money fits on is the payment it always was: one row,
    // checked here so the receptionist finds out before the patient hands the money over (and
    // checked again by the server, which is the one that counts). Several ticked services, or more
    // money than the one ticked still owes, is ONE payment split over them, oldest first, anything
    // beyond them on account — one receipt number either way (lib/paymentSplit).
    const chosen = payServices.filter((s) => payTicked.includes(s.id));
    const onlyOne = chosen.length === 1 ? proceduresWithBalance.find((p) => p.id === chosen[0].id) : undefined;
    const fitsOne =
      !!onlyOne && checkAllocation({ cost: Number(onlyOne.cost) || 0, otherPaymentsTotal: onlyOne.paidForThis, amount: payNum }).ok;
    const allocations = chosen.length > 0 && !fitsOne ? allocationsOf(splitPaymentOldestFirst(chosen, payNum)) : [];
    const split = allocations.length > 1;
    const linkedId = fitsOne && onlyOne ? onlyOne.id : allocations.length === 1 ? allocations[0].procedureId : null;

    // Under "All branches" the money has to be told where it belongs before it is written.
    const branchId = await requireBranchForMoney();
    if (branchId === null) return;

    setIsAddingPaymentStateLocked(true);

    let finalDescription = payNote;

    // Description is the only thing worth composing here. The dentist, the lab fee and the
    // commission are resolved server-side from the procedure being settled — this screen used to
    // work them out itself, and the three other screens that took payments each had their own
    // version, two of which left them out entirely. A split payment's rows are named by the server.
    if (linkedId) {
      const linkedProc = proceduresWithBalance.find(p => p.id === linkedId);
      if (linkedProc && !finalDescription) {
        finalDescription = `${txt.payFor} ${linkedProc.description.split('(')[0].trim()}`;
      }
    }
    if (!finalDescription) finalDescription = txt.payAccount;

    try {
      const placed = await createPayment({
        patientId,
        patientName,
        amount: payNum,
        method: payMethod,
        description: finalDescription,
        procedureId: split ? null : linkedId,
        ...(split ? { allocations } : {}),
        clinicId: clinic?.id,
        ...(branchId ? { branchId } : {}),
      });
      const paymentId = placed.id;

      // The automatic WhatsApp invoice speaks for one row; a split payment's receipt goes from the
      // card's «إرسال واتساب» instead, with every service on it.
      if (!split) {
        const wa = await sendPatientPaymentWhatsApp({ patientId, ledgerId: paymentId });
        if (wa.error) {
          showToast(`${txt.whatsappFail}: ${wa.error}`.trim(), "error");
        }
      }
      const nameOf = (id: string | null) => {
        const proc = id ? proceduresWithBalance.find((p) => p.id === id) : undefined;
        return proc ? serviceAndTeeth(proc.description) : { service: "" };
      };
      const receipt: ReceiptSummary = {
        paymentId,
        receiptNumber: placed.receiptNumber || paymentFallbackSerial(paymentId),
        date: placed.date || localYmd(),
        amount: money2(payNum),
        method: payMethod,
        lines: split ? allocations.map((a) => ({ ...nameOf(a.procedureId), amount: a.amount })) : [{ ...nameOf(linkedId), amount: money2(payNum) }],
      };
      setIsAddingPayment(false);
      setPayAmount(""); setPayNote(""); setPayTicked([]);
      showToast(txt.paidSuccess, "success");
      tellIfMovedToNextDay(placed);
      setReceiptSheet({ kind: "card", receipt, fresh: true });
      // A desk with a printer beside it: the receipt comes out as the payment is saved.
      const receiptSettings = await loadReceiptSettings();
      if (receiptSettings.autoPrintAfterPayment) void handlePrintPaymentReceipt(paymentId);
    } catch (err) {
      showToast(err instanceof MoneyApiError ? err.message : txt.addError, "error");
    } finally {
      setIsAddingPaymentStateLocked(false);
    }
  };

  const buildProcedureDiscountDescription = (
    baseDescription: string,
    listPrice: number,
    finalCost: number,
    discountAmount: number,
    mode: string | undefined,
    pct: number | null | undefined
  ) => {
    const base = baseDescription.split("—")[0].trim() || baseDescription;
    if (!listPrice || !discountAmount || discountAmount <= 0 || finalCost >= listPrice) return baseDescription;
    const tag =
      mode === "percent" && pct != null ? `${pct}% off` : mode === "fixed" ? `${discountAmount} EGP off` : "discount";
    return `${base} — Before ${listPrice} → After ${finalCost} (${tag})`;
  };

  // General payments a treatment could now take — a deposit paid before the work was recorded.
  // Offered to whoever may edit money, on rows of the branch on screen; linked only on their click.
  const credits = hasEditAccess && !isReadOnly
    ? creditSuggestions(transactions as unknown as CreditRow[]).filter((c) => rowIsMine(c.branchId || null))
    : [];
  const applyCredit = async (paymentId: string, procedureId: string) => {
    try {
      // Only the link: the route keeps the amount and date, and moves the dentist and the share.
      await updateLedgerRow(paymentId, { procedureId }, clinic?.id);
      showToast(language === 'ar' ? "اتربطت بالعلاج" : "Linked to the treatment", "success");
    } catch (error) {
      showToast(error instanceof MoneyApiError ? error.message : txt.updateError, "error");
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    try {
      // Inputs only. The charged amount, the commission and the linked note's copy of the cost are
      // all derived server-side — this screen used to compute them and send the answer, which meant
      // the stored figure was whatever the browser decided it was.
      // A treatment from an insurance approval is priced by the approval: only its date and
      // wording change here; the server refuses anything that would re-price it.
      const patch: Record<string, unknown> =
        editingItem.type === "procedure" && isApprovalRow(editingItem)
          ? { date: editingItem.date, description: editingItem.description }
          : editingItem.type === "procedure"
          ? {
              date: editingItem.date,
              description: editingItem.description,
              listPrice: Number(editingItem.listPrice) || Number(editingItem.cost) || 0,
              discountMode: editingItem.discountMode || "none",
              discountPercent: editingItem.discountPercent ?? null,
              discountFixed: editingItem.discountFixed ?? null,
              // Sent on every save so an edit to the date does not quietly strip the reason the
              // discount was given under — and so the server has one to check when it grows.
              discountReason: editingItem.discountReason || null,
            }
          : {
              date: editingItem.date,
              description: editingItem.description,
              paid: Number(editingItem.paid),
              method: editingItem.method || null,
              // Sent on every payment edit, not only when it changed: the server treats an
              // unchanged link as a no-op, and leaving it out on some saves is how a screen ends up
              // with two behaviours nobody can predict from the outside.
              ...(editingItem.type === "payment" ? { procedureId: editingItem.procedureId || null } : {}),
            };

      const saved = await updateLedgerRow(editingItem.id, patch, clinic?.id);

      setEditingItem(null);
      // A discount sent to the owner already said so (lib/moneyApi); no "Updated" beside it.
      if (!saved.discountRequested) showToast(txt.updateSuccess, "success");
    } catch (error) {
      showToast(error instanceof MoneyApiError ? error.message : txt.updateError, "error");
    }
  };

  const buildReceiptLedgerPayload = () => {
    let ageSex = "";
    if (patientDob) {
      const birth = new Date(patientDob);
      if (!Number.isNaN(birth.getTime())) {
        const age = Math.abs(new Date(Date.now() - birth.getTime()).getUTCFullYear() - 1970);
        ageSex = `${age} ${language === "ar" ? "سنة" : "yr"}`;
        if (patientGender) ageSex += ` · ${patientGender}`;
      }
    } else if (patientGender) {
      ageSex = patientGender;
    }

    // With the filter on, the paper carries the ticked services / the date range, and the same
    // three figures the boxes show. Off, it is the whole account exactly as it always printed.
    const active = shownTransactions.filter((t) => t.status !== "deleted" && t.status !== "cancelled");
    const totalTreatmentPdf = active.reduce((s, t) => s + (t.type === "procedure" ? Number(t.cost) || 0 : 0), 0);
    const totalPaidPdf = active.reduce((s, t) => s + (t.type === "payment" ? Number(t.paid) || 0 : 0), 0);

    return buildDentalReceiptPayloadFromLedger({
      // The clinic's own letterhead, or nothing. This used to fall back to one specific clinic's
      // name, phone and street, which every other clinic then printed on its receipts.
      clinicName: clinicInfo.name?.trim() || "Alpha Dental",
      clinicPhone: clinicInfo.phone?.trim() || "",
      clinicAddress: clinicInfo.address?.trim() || "",
      clinicEmail: clinicInfo.email?.trim() || undefined,
      leadDoctorName: clinicInfo.doctorName?.trim() || undefined,
      currency: clinicInfo.currency,
      patientName,
      patientPhone,
      patientAddress,
      patientAgeSex: ageSex || undefined,
      patientFileNumber: patientFileNumber || undefined,
      patientId,
      transactions: active.map((t) => ({
        id: t.id,
        date: t.date,
        description: t.description,
        type: t.type,
        cost: Number(t.cost) || 0,
        paid: Number(t.paid) || 0,
        method: t.method,
        doctorName: t.doctorName || t.doctor,
        listPrice: t.listPrice,
        discountAmount: t.discountAmount,
        status: t.status,
        procedureId: t.procedureId || null,
        receiptNumber: t.receiptNumber || null,
        addedBy: t.receivedBy || t.addedBy || null,
      })),
      totals: {
        totalTreatment: totalTreatmentPdf,
        totalPaid: totalPaidPdf,
        balance: filterOn ? filtered.totals.balance : totalTreatmentPdf - totalPaidPdf,
      },
      // The whole-account statement carries the ortho case as its own block; a filtered one (some
      // services or dates) is about those only.
      ...(!filterOn && orthoForStatement ? { ortho: orthoStatementBlock(orthoForStatement) } : {}),
    });
  };

  // Async since the receipt embeds the clinic's uploaded logo, which has to be fetched first.
  const handlePrintReceipt = async () => {
    const payload = buildReceiptLedgerPayload();
    await downloadDentalReceiptPdf(payload, await loadReceiptSettings(), patientId);
  };

  /**
   * The numbered receipt for one payment — what the patient is handed. Saved first (the Receipts
   * tab), on the payment's own date, so it prints exactly as it always did (lib/receiptRecordClient).
   */
  const handlePrintPaymentReceipt = async (paymentId: string) => {
    setPrintingPaymentId(paymentId);
    try {
      const own = transactions.find((t) => t.id === paymentId);
      const result = await recordAndPrintReceipt({
        patientId,
        paymentIds: [paymentId],
        receiptCount: 1,
        date: own?.date || undefined,
        options: { fallbackName: patientName, language, orthoOn },
      });
      if (!result.ok) showToast(result.message, "error");
      else if (!result.recorded) showToast(result.message, "info");
    } finally {
      setPrintingPaymentId(null);
    }
  };

  /** Payment row id → the saved receipts it is printed on (the «مطبوع» marks). */
  const { receipts: printedReceipts } = usePrintedReceipts(patientId);
  const printedMarks = useMemo(() => printedByPayment(printedReceipts), [printedReceipts]);
  const printedOn = (paymentId: string) => printedNumbersOf(printedMarks, paymentId);
  const serviceStatus = (procedureId: string) => servicePrintStatus(procedureId, transactions, printedMarks);

  /**
   * The «طباعة إيصال» button beside the statement: one row per receipt — one payment received,
   * the parts of a split payment together (one tick) — newest first. Tick any; one prints under its
   * own number, two or more print ONE receipt with a new number from the server.
   */
  const receiptChoices = useMemo<PrintReceiptChoice[]>(() => {
    const treatments = transactions.filter((t) => t.type === 'procedure');
    return receiptList(transactions).map((item) => {
      const summary = receiptSummaryOf(item, treatments);
      const ids = item.rows.map((r) => r.id);
      const printed: string[] = [];
      for (const id of ids) for (const n of printedNumbersOf(printedMarks, id)) if (!printed.includes(n)) printed.push(n);
      return {
        id: item.paymentId,
        paymentIds: ids,
        date: item.date,
        description: receiptServicesShort(summary.lines, language === 'ar'),
        methodLabel: methodText(item.method),
        amount: item.amount,
        receiptNumber: summary.receiptNumber,
        printedNumbers: printed,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions, printedMarks, language]);
  const handleReceiptButton = () => {
    if (receiptChoices.length === 0) {
      showToast(txt.noPaymentsForReceipt, "info");
      return;
    }
    setIsPickingReceipt(true);
  };
  /** The pop-up's Print: save the receipt (the server sums it and numbers a combined one), then print. */
  const handlePrintPicked = async (picked: PrintReceiptChoice[], date: string): Promise<boolean> => {
    const result = await recordAndPrintReceipt({
      patientId,
      paymentIds: picked.flatMap((c) => c.paymentIds),
      receiptCount: picked.length,
      date,
      options: { fallbackName: patientName, language, orthoOn },
    });
    if (!result.ok) {
      showToast(result.message, "error");
      return false;
    }
    if (!result.recorded) showToast(result.message, "info");
    return true;
  };
  const handleSendLedgerWhatsApp = async (item: LedgerItem) => {
    const u = auth.currentUser;
    if (!u) {
      showToast(txt.whatsappNeedAuth, "error");
      return;
    }
    if (isReadOnly) {
      showToast(language === 'ar' ? 'غير مسموح في وضع القراءة فقط' : 'Not allowed in read-only mode', 'error');
      return;
    }
    setWhatsappSendingId(item.id);
    try {
      const token = await u.getIdToken();
      const res = await fetch("/api/whatsapp/send-patient-message", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ clinicId, kind: "invoice", patientId, ledgerId: item.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(typeof data?.error === "string" ? data.error : "Request failed");
      // "ok: true" here does not mean the patient received anything yet. Without a WhatsApp
      // gateway connected, the server hands back the composed message instead of sending it, and
      // this call used to report success regardless — the toast said "Sent" while nothing had
      // gone anywhere, which is exactly what was reported: a success message with no delivery.
      if (data.manual) {
        handleWhatsAppApiResult(data, patientName);
        showToast(txt.whatsappManual, "info");
      } else {
        showToast(txt.whatsappSent, "success");
      }
    } catch (e) {
      showToast(`${txt.whatsappFail}: ${e instanceof Error ? e.message : ""}`.trim(), "error");
    } finally {
      setWhatsappSendingId(null);
    }
  };

  const handleSendReceiptWhatsApp = async () => {
    const u = auth.currentUser;
    if (!u) {
      showToast(txt.whatsappNeedAuth, "error");
      return;
    }
    if (isReadOnly) {
      showToast(language === 'ar' ? 'غير مسموح في وضع القراءة فقط' : 'Not allowed in read-only mode', 'error');
      return;
    }
    setSendingReceipt(true);
    try {
      const token = await u.getIdToken();
      const text = formatWhatsAppLedgerMessage(
        patientName,
        clinicInfo.name?.trim() || "عيادة الأسنان",
        shown.cost,
        shown.paid,
        shown.balance,
        shownTransactions,
        filterOn ? null : orthoForStatement
      );
      const res = await fetch("/api/whatsapp/send-patient-message", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ clinicId, kind: "receipt", patientId, message: text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(typeof data?.error === "string" ? data.error : "Request failed");
      if (data.manual) {
        handleWhatsAppApiResult(data, patientName);
        showToast(txt.whatsappManual, "info");
      } else {
        showToast(txt.receiptWhatsappSent, "success");
      }
    } catch (e) {
      showToast(`${txt.receiptWhatsappFail}: ${e instanceof Error ? e.message : ""}`.trim(), "error");
    } finally {
      setSendingReceipt(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!(await confirm(txt.deleteConfirm))) return;
    try {
      // The rule about what may be deleted, and the rebalancing that follows a payment being
      // removed, both live server-side now — the same rule the finance page and the clinical
      // timeline reach, rather than three screens each deciding for themselves.
      await deleteLedgerRow(id, clinic?.id);
      showToast(txt.deleteSuccess, "info");
    } catch (error) {
      showToast(
        error instanceof MoneyApiError
          ? error.message
          : language === "ar"
            ? "تعذر الحذف"
            : "Could not delete that.",
        "error"
      );
    }
  };

  /** A payment on a phone: folded under its treatment, or standing alone when it is on account. */
  const renderPaymentCardBody = (payment: LedgerItem, standalone: boolean) => {
    const payTime = formatTxTime(payment);
    const payUser = readableUser(payment);
    const insurer = insurerOf(payment);
    return (
      <div key={payment.id} id={`txm-${payment.id}`} className={`p-4 ${!standalone && highlightTxId === payment.id ? 'bg-blue-50/80 ring-2 ring-blue-500 ring-inset' : ''}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-bold text-gray-500">
              <span>{payment.date}</span>
              {payTime && <span className="inline-flex items-center gap-1 text-slate-400"><Clock size={10} className="text-emerald-500" />{payTime}</span>}
              {branchName(payment.branchId) && <span className="text-slate-400">{branchName(payment.branchId)}</span>}
              <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase bg-green-50 text-green-600">{txt.typePayment}</span>
            </div>
            <div className={`mt-1 text-sm leading-snug break-words ${standalone ? 'font-black text-gray-900' : 'font-bold text-gray-700'}`}>{payment.description}</div>
          </div>
          <div className="text-end shrink-0">
            <div className="text-lg font-black text-green-600 tabular-nums leading-tight">{payment.paid > 0 ? payment.paid.toLocaleString() : "-"}</div>
            <div className="text-[10px] font-bold text-gray-400">{egp}</div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {payment.method && (
            <span className="px-2 py-0.5 rounded bg-surface-muted text-ink-body text-[10px] uppercase font-extrabold border border-line">{methodText(payment.method)}</span>
          )}
          {insurer && (
            <span className="px-2 py-0.5 rounded bg-surface-subtle text-ink-body border border-line text-[10px] font-bold inline-flex items-center gap-1">
              <InsurerBadge name={insurer} size={12} /> {insurer}
            </span>
          )}
          {payUser && (
            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-extrabold inline-flex items-center gap-1">
              <User size={10} className="text-emerald-600" /> {txt.collectedBy} {payUser}
            </span>
          )}
          <PaymentPrintedChip numbers={printedOn(payment.id)} ar={language === 'ar'} />
          <div className="ms-auto flex items-center gap-1">
            <button
              type="button"
              title={txt.printReceipt}
              aria-label={txt.printReceipt}
              disabled={printingPaymentId === payment.id}
              onClick={() => void handlePrintPaymentReceipt(payment.id)}
              className="h-10 w-10 inline-flex items-center justify-center text-gray-400 hover:text-ink hover:bg-surface-muted rounded-xl disabled:opacity-50"
            >
              {printingPaymentId === payment.id ? <Loader2 size={18} className="animate-spin" /> : <Printer size={18} />}
            </button>
            {!readOnly && standalone && (
              <button
                type="button"
                title={txt.sendWhatsapp}
                aria-label={txt.sendWhatsapp}
                disabled={whatsappSendingId === payment.id}
                onClick={() => void handleSendLedgerWhatsApp(payment)}
                className="h-10 w-10 inline-flex items-center justify-center text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-xl disabled:opacity-50"
              >
                {whatsappSendingId === payment.id ? <Loader2 size={18} className="animate-spin" /> : <MessageCircle size={18} />}
              </button>
            )}
            {hasEditAccess && rowIsMine(payment.branchId) && (
              <button type="button" title={txt.editRow} aria-label={txt.editRow} onClick={() => setEditingItem(payment)} className="h-10 w-10 inline-flex items-center justify-center text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl"><Edit2 size={18}/></button>
            )}
            {hasDeleteAccess && rowIsMine(payment.branchId) && (
              <button type="button" data-tour="finance-row-delete" title={txt.deleteRow} aria-label={txt.deleteRow} onClick={() => handleDelete(payment.id)} className="h-10 w-10 inline-flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl"><Trash2 size={18}/></button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 relative">
      {branchPicker}
      {/* The same editor the clinical tab uses: name, price, payer, dentist. The treatment is
          written through /api/clinical/procedures and appears here through the ledger listener.
          Mounted only while open: outside `inline` mode the drawer ignores isOpen and always
          portals its full-screen backdrop, which would cover this tab for good. */}
      {!readOnly && addingTreatment && (
        <ServiceEditorDrawer
          isOpen
          onClose={() => setAddingTreatment(false)}
          patientId={patientId}
          patientName={patientName}
          appointmentId={null}
          initialNote={null}
          servicesList={servicesList}
          doctors={doctors as EditorStaff[]}
          onSaved={() => setAddingTreatment(false)}
        />
      )}
      
      {/* 💻 SCREEN UI */}
      <div className="print:hidden space-y-6">
        {orthoOn && orthoRows && orthoSummaries.length > 0 && (
          <OrthoMoneyCard
            patientId={patientId}
            today={orthoToday}
            cases={orthoCases}
            summaries={orthoSummaries}
            orthoRows={orthoRows}
            staff={doctors}
            readOnly={readOnly}
            onOpenOrtho={onOpenOrtho}
          />
        )}
        <StatementFilterBar
          services={transactions}
          filter={statementFilter}
          onChange={setStatementFilter}
          generalLeftOut={filterOn ? filtered.generalLeftOut : 0}
          isAr={language === 'ar'}
          currency={egp}
        />
        {/* Phones: the three totals as one compact row instead of three full-width cards. */}
        <div className="md:hidden bg-surface rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="grid grid-cols-3 divide-x divide-gray-100">
            <div className="px-2 py-3 text-center min-w-0">
              <div className="text-[10px] font-black text-gray-400 uppercase tracking-wide truncate">{txt.totalShort}</div>
              <div className="text-base font-black text-gray-900 tabular-nums truncate">{shown.cost.toLocaleString()}</div>
            </div>
            <div className="px-2 py-3 text-center min-w-0">
              <div className="text-[10px] font-black text-gray-400 uppercase tracking-wide truncate">{txt.paidShort}</div>
              <div className="text-base font-black text-green-600 tabular-nums truncate">{shown.paid.toLocaleString()}</div>
            </div>
            <div className={`px-2 py-3 text-center min-w-0 ${shown.balance > 0 ? 'bg-red-50' : shown.balance < 0 ? 'bg-amber-50' : 'bg-green-50'}`}>
              <div className={`text-[10px] font-black uppercase tracking-wide truncate ${shown.balance > 0 ? 'text-red-400' : shown.balance < 0 ? 'text-amber-600' : 'text-green-600'}`}>{shown.balance < 0 ? txt.creditShort : txt.dueShort}</div>
              <div className={`text-base font-black tabular-nums truncate ${shown.balance > 0 ? 'text-red-600' : shown.balance < 0 ? 'text-amber-700' : 'text-green-600'}`}>{Math.abs(shown.balance).toLocaleString()}</div>
            </div>
          </div>
          {shown.awaiting > 0 && (
            <div className="border-t border-gray-100 px-3 py-1.5 text-center text-[11px] font-bold text-ink-muted">
              {language === 'ar' ? `في انتظار شركة التأمين: ${shown.awaiting.toLocaleString()} ج.م` : `Awaiting the insurer: ${shown.awaiting.toLocaleString()} EGP`}
            </div>
          )}
        </div>
        <div className="hidden md:grid md:grid-cols-3 gap-4">
            <div className="bg-surface p-5 rounded-2xl border border-gray-200 shadow-sm flex flex-col items-center justify-center gap-2">
            <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{txt.totalTreatment}</span>
            <span className="text-2xl font-black text-gray-900">{shown.cost.toLocaleString()} <span className="text-xs text-gray-400">{egp}</span></span>
            </div>
            <div className="bg-surface p-5 rounded-2xl border border-gray-200 shadow-sm flex flex-col items-center justify-center gap-2">
            <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{txt.totalPaid}</span>
            <span className="text-2xl font-black text-green-600">{shown.paid.toLocaleString()} <span className="text-xs text-green-400">{egp}</span></span>
            </div>
            {/*
              A negative balance is not a smaller amount owed — it is money the clinic is holding.
              It used to render as "-1,200" under a green heading reading BALANCE DUE, which is how
              a patient sat for weeks looking as though she were owed 1,200 EGP nobody had given
              her. Credit gets its own name and its own colour.
            */}
            <div className={`p-5 rounded-2xl border shadow-sm flex flex-col items-center justify-center gap-2 ${shown.balance > 0 ? 'bg-red-50 border-red-100' : shown.balance < 0 ? 'bg-amber-50 border-amber-200' : 'bg-green-50 border-green-100'}`}>
            <span className={`text-[10px] font-black uppercase tracking-widest ${shown.balance > 0 ? 'text-red-400' : shown.balance < 0 ? 'text-amber-600' : 'text-green-500'}`}>{shown.balance < 0 ? txt.creditBalance : txt.balanceDue}</span>
            <span className={`text-2xl font-black ${shown.balance > 0 ? 'text-red-600' : shown.balance < 0 ? 'text-amber-700' : 'text-green-600'}`}>{Math.abs(shown.balance).toLocaleString()} <span className="text-xs opacity-50">{egp}</span></span>
            {shown.awaiting > 0 && (
              <span className="text-[11px] font-bold text-ink-muted">
                {language === 'ar' ? `في انتظار شركة التأمين: ${shown.awaiting.toLocaleString()} ج.م` : `Awaiting the insurer: ${shown.awaiting.toLocaleString()} EGP`}
              </span>
            )}
            </div>
        </div>

        <CreditSuggestionsCard suggestions={credits} isAr={language === 'ar'} currency={egp} onApply={applyCredit} />

        <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center bg-surface p-4 rounded-xl border border-gray-200 shadow-sm gap-4 overflow-hidden">
            <h3 className="text-xs font-black text-gray-400 uppercase tracking-widest flex items-center gap-2 min-w-0">
            <Wallet size={16} className="text-blue-600"/> {txt.history}
            </h3>
            <div className={`grid grid-cols-2 ${readOnly ? '' : 'sm:grid-cols-3'} lg:flex gap-2 w-full lg:w-auto min-w-0`}>
            <button
              type="button"
              onClick={() => void handlePrintReceipt()}
              className="min-w-0 justify-center text-xs font-bold text-slate-700 hover:text-ink flex items-center gap-2 px-3 py-2.5 hover:bg-surface-muted rounded-xl transition-colors border border-line bg-surface leading-tight whitespace-normal text-center"
            >
              <Printer size={16} className="shrink-0"/>
              <span className="min-w-0 break-words">{txt.print}</span>
            </button>
            <button
              type="button"
              onClick={handleReceiptButton}
              aria-haspopup="dialog"
              className="min-w-0 justify-center text-xs font-bold text-slate-700 hover:text-ink flex items-center gap-2 px-3 py-2.5 hover:bg-surface-muted rounded-xl transition-colors border border-line bg-surface leading-tight whitespace-normal text-center"
            >
              <Receipt size={16} className="shrink-0" />
              <span className="min-w-0 break-words">{txt.printPaymentReceiptButton}</span>
            </button>
            {!readOnly && (<>
            <button
              type="button"
              onClick={() => void handleSendReceiptWhatsApp()}
              disabled={sendingReceipt}
              className="min-w-0 justify-center text-xs font-bold text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 flex items-center gap-2 px-3 py-2.5 rounded-xl transition-colors disabled:opacity-60 leading-tight whitespace-normal text-center"
            >
              {sendingReceipt ? <Loader2 size={16} className="animate-spin shrink-0" /> : <ScrollText size={16} className="shrink-0" />}
              <span className="min-w-0 break-words">{txt.sendReceiptWhatsapp}</span>
            </button>
            <button
              type="button"
              onClick={() => setAddingTreatment(true)}
              className="min-w-0 justify-center text-xs font-bold text-slate-700 hover:text-ink flex items-center gap-2 px-3 py-2.5 hover:bg-surface-muted rounded-xl transition-colors border border-line bg-surface leading-tight whitespace-normal text-center"
            >
              <Plus size={16} className="shrink-0" /> <span className="min-w-0 break-words">{language === 'ar' ? 'إضافة علاج' : 'Add treatment'}</span>
            </button>
            <button data-tour="finance-add-payment" onClick={() => {
                const opening = !isAddingPayment;
                setIsAddingPayment(opening);
                // On a phone the form opens below the fold, so the tap looked like it did nothing.
                if (opening && typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) {
                  requestAnimationFrame(() => payFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
                }
              }} className="min-w-0 col-span-2 justify-center bg-green-600 text-white px-3 py-2.5 rounded-xl font-black text-xs uppercase shadow-md shadow-green-100 hover:bg-green-700 transition-all flex items-center gap-2 leading-tight whitespace-normal text-center">
                <Plus size={16} className="shrink-0"/> <span className="min-w-0 break-words">{txt.addPayment}</span>
            </button>
            </>)}
            </div>
        </div>

        {isPickingReceipt && receiptChoices.length > 0 && (
          <PrintReceiptPicker
            ar={language === 'ar'}
            currencyLabel={egp}
            choices={receiptChoices}
            initiallyTicked={preTickedPayments(receiptChoices, localYmd())}
            today={localYmd()}
            onPrint={handlePrintPicked}
            onClose={() => setIsPickingReceipt(false)}
          />
        )}

        <ReceiptSheet
          state={receiptSheet}
          onClose={() => setReceiptSheet(null)}
          patientId={patientId}
          patientName={patientName}
          ar={language === 'ar'}
          currencyLabel={egp}
          clinicName={clinicInfo.name}
          orthoOn={orthoOn}
          canSend={!isReadOnly}
        />

        {!readOnly && isAddingPayment && (
            <form ref={payFormRef} onSubmit={handleAddPayment} className="scroll-mt-28 bg-green-50/50 p-6 rounded-2xl border border-green-100 animate-in slide-in-from-top-2">
            <h4 className="font-black text-green-800 mb-4 flex items-center gap-2 text-sm uppercase"><CreditCard size={16}/> {txt.receivePayment}</h4>
            
            <div className="mb-4">
                <label className="text-[10px] font-black text-green-700 uppercase mb-1 block flex items-center gap-1">
                   <LinkIcon size={12}/> {txt.linkProcedure}
                </label>
                {payServices.length > 0 ? (
                  <PayServicesPicker
                    ar={language === 'ar'}
                    currencyLabel={egp}
                    services={payServices}
                    ticked={payTicked}
                    onToggle={togglePayService}
                    disabled={isAddingPaymentStateLocked}
                  />
                ) : (
                  <p className="rounded-xl border border-green-200 bg-surface p-3.5 text-sm font-bold text-gray-500">{txt.generalPayment}</p>
                )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                <div className="md:col-span-2">
                    <label className="text-[10px] font-black text-green-700 uppercase mb-1 block">{txt.descNote}</label>
                    <input data-tour="finance-pay-note" value={payNote} onChange={e => setPayNote(e.target.value)} placeholder={payTicked.length ? "Auto-generated..." : txt.payAccount} className="w-full p-3.5 rounded-xl border border-green-200 text-sm font-bold focus:border-green-500 outline-none placeholder-green-700/30" />
                </div>
                <div>
                    <label className="text-[10px] font-black text-green-700 uppercase mb-1 block">{txt.amount}</label>
                    <input ref={payAmountRef} data-tour="finance-pay-amount" type="number" value={payAmount} onChange={e => setPayAmount(e.target.value)} placeholder="0.00" className="w-full p-3.5 rounded-xl border border-green-200 text-sm font-black focus:border-green-500 outline-none" />
                </div>
                <div className="md:col-span-4 md:order-last">
                    <SplitPreview ar={language === 'ar'} currencyLabel={egp} services={payServices} ticked={payTicked} amount={Number(payAmount) || 0} />
                </div>
                {/* Phones: the method sits above Confirm, every choice in view, so it is picked
                    before the payment is recorded. From md up it stays in its row below. */}
                <div className="md:hidden">
                    <label className="text-[10px] font-black text-green-700 uppercase mb-1 block">{txt.method}</label>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={txt.method}>
                        {['Cash', 'Visa', 'InstaPay', 'Insurance'].map(m => (
                            <button key={m} type="button" role="radio" aria-checked={payMethod === m} onClick={() => setPayMethod(m)} className={`min-h-10 px-3.5 rounded-lg text-xs font-black uppercase border whitespace-nowrap transition-all ${payMethod === m ? 'bg-green-600 text-white border-green-600 shadow-sm' : 'bg-white text-green-600 border-green-200 hover:border-green-300'}`}>{methodText(m)}</button>
                        ))}
                    </div>
                </div>
                <div>
                    <button data-tour="finance-pay-confirm" type="submit" className="w-full bg-green-600 text-white py-3.5 rounded-xl font-black text-xs uppercase shadow-lg hover:bg-green-700 flex items-center justify-center gap-2 transition-all active:scale-95">
                       <Check size={16}/> {txt.confirm}
                    </button>
                </div>
            </div>

            <div className="hidden md:flex gap-4 mt-3 overflow-x-auto pb-2 no-scrollbar">
                {['Cash', 'Visa', 'InstaPay', 'Insurance'].map(m => (
                    <button key={m} type="button" onClick={() => setPayMethod(m)} className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase border whitespace-nowrap transition-all ${payMethod === m ? 'bg-green-600 text-white border-green-600 shadow-sm' : 'bg-white text-green-600 border-green-200 hover:border-green-300'}`}>{methodText(m)}</button>
                ))}
            </div>
            </form>
        )}

        {!readOnly && editingItem && (
            <div className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4 backdrop-blur-sm">
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 max-h-[92dvh] flex flex-col">
                    <div className="shrink-0 px-6 py-4 bg-gray-50 border-b border-gray-100 flex justify-between items-center">
                        <h3 className="font-black text-gray-900 uppercase">{txt.editTrans}</h3>
                        <button onClick={() => setEditingItem(null)} aria-label={language === 'ar' ? "إغلاق" : "Close"} className="p-1 max-lg:grid max-lg:size-10 max-lg:place-items-center hover:bg-gray-200 rounded-full"><X size={20}/></button>
                    </div>
                    <form onSubmit={handleUpdate} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 space-y-4">
                        <div><label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{txt.date}</label><input type="date" value={editingItem.date} onChange={e => setEditingItem({...editingItem, date: e.target.value})} className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-blue-500"/></div>
                        <div><label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{txt.description}</label><input type="text" value={editingItem.description} onChange={e => setEditingItem({...editingItem, description: e.target.value})} className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-blue-500"/></div>
                        {editingItem.type === 'procedure' && isApprovalRow(editingItem) ? (
                            // An approval prices this row: no price or discount boxes that would
                            // save nothing. The patient's-share discount is the one that applies.
                            <RowShareDiscount
                              clinicId={clinicId || clinic?.id}
                              claimId={String(editingItem.claimId)}
                              ledgerId={editingItem.id}
                              cost={Number(editingItem.cost) || 0}
                              unit={egp}
                              language={language}
                              onApplied={() => setEditingItem(null)}
                            />
                        ) : editingItem.type === 'procedure' ? (
                            <div className="space-y-3">
                              <div><label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{language === "ar" ? "قبل الخصم (قائمة)" : "List price (EGP)"}</label><input type="number" value={Number(editingItem.listPrice) || ""} onChange={e => setEditingItem({...editingItem, listPrice: Number(e.target.value)})} className="w-full p-3 border border-gray-200 rounded-xl font-black text-sm outline-none focus:border-blue-500"/></div>
                              <div>
                                <label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{txt.discountSummary}</label>
                                <select value={editingItem.discountMode || "none"} onChange={e => setEditingItem({ ...editingItem, discountMode: e.target.value })} className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-blue-500 bg-surface">
                                  <option value="none">{language === "ar" ? "بدون خصم" : "No discount"}</option>
                                  <option value="percent">{language === "ar" ? "نسبة %" : "Percent %"}</option>
                                  <option value="fixed">{language === "ar" ? "مبلغ ثابت" : "Fixed EGP"}</option>
                                </select>
                              </div>
                              {editingItem.discountMode === "percent" && (
                                <div><label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">%</label><input type="number" value={editingItem.discountPercent ?? ""} onChange={e => setEditingItem({...editingItem, discountPercent: Number(e.target.value)})} className="w-full p-3 border border-gray-200 rounded-xl font-black text-sm outline-none focus:border-blue-500"/></div>
                              )}
                              {editingItem.discountMode === "fixed" && (
                                <div><label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{egp}</label><input type="number" value={editingItem.discountFixed ?? ""} onChange={e => setEditingItem({...editingItem, discountFixed: Number(e.target.value)})} className="w-full p-3 border border-gray-200 rounded-xl font-black text-sm outline-none focus:border-blue-500"/></div>
                              )}
                              {editingItem.discountMode !== "none" && (
                                <div>
                                  <label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">
                                    {language === "ar" ? "سبب الخصم" : "Discount reason"}
                                  </label>
                                  <select
                                    value={editingItem.discountReason || ""}
                                    onChange={e => setEditingItem({ ...editingItem, discountReason: e.target.value })}
                                    className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-blue-500 bg-surface"
                                  >
                                    <option value="">{language === "ar" ? "اختر السبب" : "Choose a reason"}</option>
                                    {discountSettings.reasons.map(reason => (
                                      <option key={reason} value={reason}>{discountReasonLabel(reason, language === "ar")}</option>
                                    ))}
                                  </select>
                                  <p className="text-[10px] font-bold text-gray-400 mt-1">
                                    {maxDiscountPercent === null
                                      ? (language === "ar" ? "مفيش حد أقصى للخصم" : "No ceiling on your discounts")
                                      : (language === "ar" ? `أقصى خصم مسموح ليك ${maxDiscountPercent}%` : `Your ceiling is ${maxDiscountPercent}%`)}
                                  </p>
                                </div>
                              )}
                              {editingItem.discountMode === "none" && (
                                <div><label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{txt.cost} ({egp})</label><input type="number" value={editingItem.cost} onChange={e => setEditingItem({...editingItem, cost: Number(e.target.value), listPrice: Number(e.target.value) })} className="w-full p-3 border border-gray-200 rounded-xl font-black text-sm outline-none focus:border-blue-500"/></div>
                              )}
                              <p className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1.5">
                                {language === "ar" ? "المبلغ النهائي بعد الخصم:" : "Final after discount:"}{" "}
                                <span className="font-black">
                                  {((): string => {
                                    const list = Number(editingItem.listPrice) || 0;
                                    const mode = editingItem.discountMode || "none";
                                    if (mode === "percent") {
                                      const p = Math.min(100, Math.max(0, Number(editingItem.discountPercent) || 0));
                                      const da = Math.round(((list * p) / 100) * 100) / 100;
                                      return `${Math.max(0, list - da).toLocaleString()} ${egp}`;
                                    }
                                    if (mode === "fixed") {
                                      const f = Math.min(list, Math.max(0, Number(editingItem.discountFixed) || 0));
                                      return `${Math.max(0, list - f).toLocaleString()} ${egp}`;
                                    }
                                    return `${(Number(editingItem.cost) || 0).toLocaleString()} ${egp}`;
                                  })()}
                                </span>
                              </p>
                            </div>
                        ) : (
                          <>
                            {/*
                              Which treatment this payment settles.
                              Until this existed there was no way to move money off the wrong charge
                              except deleting the row and typing it again — which loses the date, the
                              method, who collected it, and the fact that it ever happened. The
                              server re-derives the dentist and the commission on both charges.
                            */}
                            {editingItem.type === 'payment' && (
                              <div>
                                <label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{txt.settlesWhich}</label>
                                <select
                                  value={editingItem.procedureId || ""}
                                  onChange={e => setEditingItem({ ...editingItem, procedureId: e.target.value || undefined })}
                                  className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-blue-500 bg-surface"
                                >
                                  <option value="">{txt.onAccount}</option>
                                  {/*
                                    The charge is gone but the row still points at it. Without an
                                    option carrying that id the select would fall back to showing
                                    "payment on account" while the state still held the dangling
                                    link — so the screen would say one thing and the database
                                    another, and saving without touching it would look like a no-op.
                                  */}
                                  {editingItem.procedureId && !proceduresWithBalance.some(p => p.id === editingItem.procedureId) && (
                                    <option value={editingItem.procedureId}>
                                      {language === 'ar' ? "علاج محذوف" : "Deleted treatment"} ({editingItem.procedureId})
                                    </option>
                                  )}
                                  {proceduresWithBalance.map(proc => (
                                    <option key={proc.id} value={proc.id}>
                                      {proc.date} · {proc.description.split('(')[0].trim()} · {(Number(proc.cost) || 0).toLocaleString()} {egp}
                                      {proc.remaining > 0 ? ` (${proc.remaining.toLocaleString()} ${txt.remainingOn})` : ` (${txt.settledFull})`}
                                    </option>
                                  ))}
                                </select>
                                {/* The charge this row points at has been deleted since. Say so, rather
                                    than showing "payment on account" for money that is not on account. */}
                                {editingItem.procedureId && !proceduresWithBalance.some(p => p.id === editingItem.procedureId) && (
                                  <p className="mt-1.5 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1.5">
                                    {language === 'ar'
                                      ? "العلاج المرتبط بهذه الدفعة لم يعد موجودًا. اختر العلاج الصحيح أو حوّلها تحت الحساب."
                                      : "The treatment this payment settled no longer exists. Pick the right one, or move it to the patient's account."}
                                  </p>
                                )}
                              </div>
                            )}
                            <div className="grid grid-cols-2 gap-4">
                                <div><label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{txt.paidAmount}</label><input type="number" value={editingItem.paid} onChange={e => setEditingItem({...editingItem, paid: Number(e.target.value)})} className="w-full p-3 border border-gray-200 rounded-xl font-black text-green-600 outline-none focus:border-green-500"/></div>
                                <div>
                                    <label className="text-[10px] font-black text-gray-400 uppercase mb-1 block">{txt.method}</label>
                                    <select value={editingItem.method || "Cash"} onChange={e => setEditingItem({...editingItem, method: e.target.value})} className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-green-500 bg-surface">
                                        {['Cash', 'Visa', 'InstaPay', 'Insurance'].map(m => <option key={m} value={m}>{methodText(m)}</option>)}
                                        {editingItem.method && !['Cash', 'Visa', 'InstaPay', 'Insurance'].includes(editingItem.method) ? <option value={editingItem.method}>{methodText(editingItem.method)}</option> : null}
                                    </select>
                                </div>
                            </div>
                          </>
                        )}
                        <button type="submit" className="w-full bg-blue-600 text-white py-3.5 rounded-xl font-black text-xs uppercase shadow-lg hover:bg-blue-700 flex items-center justify-center gap-2 mt-2 transition-all active:scale-95"><Save size={16}/> {txt.saveChanges}</button>
                    </form>
                </div>
            </div>
        )}

        {/* Phones: one card per treatment (its payments fold under it), then payments on account.
            The 700px table below squeezed the amounts off-screen at 375px. */}
        <div className="md:hidden space-y-3">
          {transactions.length === 0 ? (
            <div className="bg-surface rounded-2xl border border-gray-200 p-8 text-center text-gray-400 font-bold text-xs uppercase">{txt.noRecords}</div>
          ) : (
            <>
              {historyRows.procs.map((item) => {
                const procTime = formatTxTime(item);
                const user = readableUser(item);
                const doctor = item.doctorName?.replace(/^Dr\.\s*/i, '');
                const parts = openParts(item, item.paidForThis);
                const expanded = !!expandedProcs[item.id];
                const canEdit = hasEditAccess && rowIsMine(item.branchId);
                const canDelete = hasDeleteAccess && rowIsMine(item.branchId);
                return (
                  <div
                    key={item.id}
                    id={`txm-${item.id}`}
                    className={`bg-surface rounded-2xl border shadow-sm overflow-hidden transition-opacity ${highlightTxId === item.id ? 'border-blue-500 ring-2 ring-blue-500' : 'border-gray-200'} ${isPicked(item.id) ? '' : 'opacity-50'}`}
                  >
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <input
                          type="checkbox"
                          checked={isPicked(item.id)}
                          onChange={() => toggleRowTick(item.id)}
                          aria-label={tickLabel}
                          title={tickLabel}
                          className="w-5 h-5 mt-0.5 shrink-0 accent-black cursor-pointer"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-bold text-gray-500">
                            <span>{item.date}</span>
                            {procTime && <span className="inline-flex items-center gap-1 text-slate-400"><Clock size={10} className="text-emerald-500" />{procTime}</span>}
                            {branchName(item.branchId) && <span className="text-slate-400">{branchName(item.branchId)}</span>}
                            <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase bg-blue-50 text-blue-600">{txt.typeProcedure}</span>
                          </div>
                          <div className="mt-1 font-black text-gray-900 text-sm leading-snug break-words">{item.description}</div>
                        </div>
                        <div className="text-end shrink-0">
                          <div className="text-lg font-black text-gray-900 tabular-nums leading-tight">{item.cost > 0 ? item.cost.toLocaleString() : "-"}</div>
                          <div className="text-[10px] font-bold text-gray-400">{egp}</div>
                        </div>
                      </div>

                      {(insurerOf(item) || doctor || user) && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {insurerOf(item) && (
                            <span className="px-1.5 py-0.5 rounded bg-surface-subtle text-ink-body border border-line text-[10px] font-bold inline-flex items-center gap-1">
                              <InsurerBadge name={insurerOf(item)!} size={12} /> {insurerOf(item)}
                            </span>
                          )}
                          {doctor && <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-600 border border-indigo-100 text-[10px] font-bold inline-flex items-center gap-1"><User size={10}/> {doctor}</span>}
                          {user && user !== doctor && (
                            <span className="px-1.5 py-0.5 rounded bg-surface-muted text-ink-body border border-line text-[10px] font-bold inline-flex items-center gap-1"><User size={10}/> {user}</span>
                          )}
                        </div>
                      )}
                      {item.linkedPayments.length > 0 && (
                        <div className="mt-2">
                          <ServicePrintedChip status={serviceStatus(item.id)} ar={language === 'ar'} />
                        </div>
                      )}

                      {Number(item.discountAmount) > 0 && Number(item.listPrice) > 0 && (
                        <div className="mt-2 rounded-lg border border-amber-100 bg-amber-50/90 px-2 py-1.5 text-[10px] font-bold leading-relaxed text-amber-900">
                          {language === "ar"
                            ? <>قبل الخصم: {Number(item.listPrice).toLocaleString()} جنيه ← بعد: {Number(item.cost).toLocaleString()} جنيه</>
                            : <>Before {Number(item.listPrice).toLocaleString()} EGP → After {Number(item.cost).toLocaleString()} EGP</>}
                          <span className="text-amber-700"> (−{Number(item.discountAmount).toLocaleString()} {txt.discountSummary}{item.discountMode === "percent" && item.discountPercent != null ? ` ${item.discountPercent}%` : ""})</span>
                        </div>
                      )}

                      {item.overpaid > 0 && (
                        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-100/80 px-2 py-1.5 text-[10px] font-black leading-relaxed text-amber-900">
                          <span className="inline-flex items-center gap-1"><AlertTriangle size={11} className="shrink-0" />{txt.overpaidBy} {item.overpaid.toLocaleString()} {egp}</span>
                          <div className="font-bold text-amber-800 mt-0.5">{txt.overpaidHint}</div>
                        </div>
                      )}

                      <div className="mt-3 flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${item.isPaid ? 'bg-green-500' : 'bg-primary-500'}`}
                            style={{ width: `${Math.min(100, item.cost > 0 ? (item.paidForThis / item.cost) * 100 : 0)}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-black text-green-600 tabular-nums shrink-0">
                          {item.paidForThis.toLocaleString()} {txt.paidOf}
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {parts.insurer <= 0 && parts.patient <= 0 ? (
                          (Number(item.cost) || 0) > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-green-50 px-2.5 py-1.5 text-[11px] font-black text-green-700">
                              <Check size={12} /> {item.insurerPaidAt ? txt.insurerPaidDone : txt.paidLabel}
                            </span>
                          )
                        ) : (
                          <>
                            {!readOnly && parts.insurer > 0 && (
                              <button
                                type="button"
                                disabled={!!insurerPayingId}
                                onClick={() => void recordInsurerPaid(item, parts.insurer)}
                                className="min-h-10 inline-flex items-center gap-1.5 rounded-xl bg-ink px-3 text-xs font-black text-white shadow-sm disabled:opacity-50"
                              >
                                {insurerPayingId === item.id ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                                {txt.insurerPaidBtn} <span className="font-figure tabular-nums">{parts.insurer.toLocaleString()}</span>
                              </button>
                            )}
                            {!readOnly && parts.patient > 0 && (
                              <button
                                type="button"
                                onClick={() => openQuickPay(item.id)}
                                className="min-h-10 inline-flex items-center gap-1.5 rounded-xl bg-green-600 px-3 text-xs font-black text-white shadow-sm hover:bg-green-700"
                              >
                                <CreditCard size={14} /> {txt.payNow} <span className="font-figure tabular-nums">{parts.patient.toLocaleString()}</span>
                              </button>
                            )}
                          </>
                        )}
                        <div className="ms-auto flex items-center gap-1">
                          {!readOnly && (
                          <button
                            type="button"
                            title={txt.sendWhatsapp}
                            aria-label={txt.sendWhatsapp}
                            disabled={whatsappSendingId === item.id}
                            onClick={() => void handleSendLedgerWhatsApp(item)}
                            className="h-10 w-10 inline-flex items-center justify-center text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-xl disabled:opacity-50"
                          >
                            {whatsappSendingId === item.id ? <Loader2 size={18} className="animate-spin" /> : <MessageCircle size={18} />}
                          </button>
                          )}
                          {canEdit && (
                            <button type="button" title={txt.editRow} aria-label={txt.editRow} onClick={() => setEditingItem(withDiscountBoxes(item))} className="h-10 w-10 inline-flex items-center justify-center text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl"><Edit2 size={18}/></button>
                          )}
                          {canDelete && (
                            <button type="button" title={txt.deleteRow} aria-label={txt.deleteRow} onClick={() => handleDelete(item.id)} className="h-10 w-10 inline-flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl"><Trash2 size={18}/></button>
                          )}
                        </div>
                      </div>
                    </div>

                    {item.linkedPayments.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => toggleProcExpand(item.id)}
                          aria-expanded={expanded}
                          className="w-full min-h-10 flex items-center justify-between gap-2 px-4 border-t border-gray-100 bg-gray-50 text-xs font-black text-gray-600"
                        >
                          <span>{txt.showPayments(item.linkedPayments.length)}</span>
                          <ChevronDown size={16} className={`text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                        </button>
                        {expanded && (
                          <div className="divide-y divide-gray-100 border-t border-gray-100 bg-slate-50/50">
                            {item.linkedPayments.map((payment) => renderPaymentCardBody(payment, false))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}

              {historyRows.unlinkedPayments.map((payment) => (
                <div
                  key={payment.id}
                  className={`bg-surface rounded-2xl border shadow-sm overflow-hidden ${highlightTxId === payment.id ? 'border-blue-500 ring-2 ring-blue-500' : 'border-gray-200'} ${statementFilter.picked ? 'opacity-50' : ''}`}
                >
                  {renderPaymentCardBody(payment, true)}
                </div>
              ))}
            </>
          )}
        </div>

        <div className="hidden md:block bg-surface rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-sm text-start min-w-[700px]">
                    <thead className="bg-gray-50 text-gray-500 font-black text-[10px] uppercase tracking-wider">
                    <tr><th className="p-4 text-start whitespace-nowrap">{txt.date}</th><th className="p-4 text-start whitespace-nowrap">{txt.description}</th><th className="p-4 text-center whitespace-nowrap no-print">{txt.payCol}</th><th className="p-4 text-center whitespace-nowrap">{txt.type}</th><th className="p-4 text-end whitespace-nowrap">{txt.cost}</th><th className="p-4 text-end whitespace-nowrap">{txt.paid}</th><th className="p-4 text-center whitespace-nowrap no-print">{txt.action}</th></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                    {transactions.length === 0 ? (
                        <tr><td colSpan={7} className="p-8 text-center text-gray-400 font-bold text-xs uppercase">{txt.noRecords}</td></tr>
                    ) : (
                        (() => {
                            const { procs: proceduresWithBalance, unlinkedPayments } = historyRows;

                            return (
                                <>
                                    {proceduresWithBalance.map((item) => {
                                        const procTime = formatTxTime(item);
                                        return (
                                        <Fragment key={item.id}>
                                            <tr 
                                              id={`tx-${item.id}`}
                                              className={`transition-colors group cursor-pointer ${highlightTxId === item.id ? 'bg-blue-50/50 ring-2 ring-blue-500 ring-inset' : 'hover:bg-gray-50'} ${isPicked(item.id) ? '' : 'opacity-50'}`}
                                              onClick={() => item.linkedPayments.length > 0 && toggleProcExpand(item.id)}
                                            >
                                                <td className="p-4 font-bold text-gray-500 text-xs">
                                                    <div className="flex items-center gap-2">
                                                        <input
                                                          type="checkbox"
                                                          checked={isPicked(item.id)}
                                                          onChange={() => toggleRowTick(item.id)}
                                                          onClick={(e) => e.stopPropagation()}
                                                          aria-label={tickLabel}
                                                          title={tickLabel}
                                                          className="w-5 h-5 shrink-0 accent-black cursor-pointer"
                                                        />
                                                        {item.linkedPayments.length > 0 ? (
                                                            <div className="text-gray-400">
                                                                {expandedProcs[item.id] ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                                            </div>
                                                        ) : (
                                                            <div className="w-4"></div>
                                                        )}
                                                        <div>
                                                            <div>{item.date}{branchName(item.branchId) && <span className="text-[10px] font-bold text-slate-400 ms-1.5">{branchName(item.branchId)}</span>}</div>
                                                            {procTime && (
                                                                <div className="text-[10px] text-slate-400 font-semibold flex items-center gap-1 mt-0.5">
                                                                    <Clock size={10} className="text-emerald-500 shrink-0" />
                                                                    <span>{procTime}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="p-4 font-black text-gray-900 w-full">
                                                   <div className="leading-snug">{item.description}</div>
                                                   {item.linkedPayments.length > 0 && (
                                                     <div className="mt-1.5">
                                                       <ServicePrintedChip status={serviceStatus(item.id)} ar={language === 'ar'} />
                                                     </div>
                                                   )}
                                                   {Number(item.discountAmount) > 0 && Number(item.listPrice) > 0 && (
                                                       <div className="mt-1.5 rounded-lg border border-amber-100 bg-amber-50/90 px-2 py-1.5 text-[10px] font-bold leading-relaxed text-amber-900 w-fit">
                                                         {language === "ar" ? (
                                                           <>
                                                             قبل الخصم: {Number(item.listPrice).toLocaleString()} جنيه ← بعد: {Number(item.cost).toLocaleString()} جنيه
                                                             <span className="text-amber-700"> (−{Number(item.discountAmount).toLocaleString()} {txt.discountSummary}{item.discountMode === "percent" && item.discountPercent != null ? ` ${item.discountPercent}%` : ""})</span>
                                                           </>
                                                         ) : (
                                                           <>
                                                             Before {Number(item.listPrice).toLocaleString()} EGP → After {Number(item.cost).toLocaleString()} EGP
                                                             <span className="text-amber-700"> (−{Number(item.discountAmount).toLocaleString()} {txt.discountSummary}{item.discountMode === "percent" && item.discountPercent != null ? ` ${item.discountPercent}%` : ""})</span>
                                                           </>
                                                         )}
                                                       </div>
                                                   )}
                                                   {insurerOf(item) && (
                                                     <span className="mt-2 px-1.5 py-0.5 rounded bg-surface-subtle text-ink-body border border-line text-[9px] font-bold inline-flex items-center gap-1 me-2">
                                                       <InsurerBadge name={insurerOf(item)!} size={12} /> {insurerOf(item)}
                                                     </span>
                                                   )}
                                                   {item.doctorName && <span className="mt-2 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-600 border border-indigo-100 text-[9px] uppercase font-bold inline-flex items-center gap-1 me-2"><User size={8}/> {item.doctorName.replace(/^Dr\.\s*/i, '')}</span>}
                                                   {readableUser(item) && readableUser(item) !== item.doctorName?.replace(/^Dr\.\s*/i, '') && (
                                                     <span className="mt-2 px-1.5 py-0.5 rounded bg-surface-muted text-ink-body border border-line text-[9px] uppercase font-bold inline-flex items-center gap-1 me-2">
                                                       <User size={8}/> {readableUser(item)}
                                                     </span>
                                                   )}
                                                   
                                                   {item.overpaid > 0 && (
                                                       <div className="mt-1.5 rounded-lg border border-amber-300 bg-amber-100/80 px-2 py-1.5 text-[10px] font-black leading-relaxed text-amber-900 w-fit max-w-sm">
                                                         <span className="inline-flex items-center gap-1">
                                                           <AlertTriangle size={11} className="shrink-0" />
                                                           {txt.overpaidBy} {item.overpaid.toLocaleString()} {egp}
                                                         </span>
                                                         <div className="font-bold text-amber-800 mt-0.5">{txt.overpaidHint}</div>
                                                       </div>
                                                   )}

                                                   {/* Progress Bar */}
                                                   <div className="mt-3 w-full max-w-sm h-1.5 bg-gray-100 rounded-full overflow-hidden flex">
                                                       <div 
                                                         className={`h-full transition-all duration-500 ${item.isPaid ? 'bg-green-500' : 'bg-primary-500'}`} 
                                                         style={{ width: `${Math.min(100, item.cost > 0 ? (item.paidForThis / item.cost) * 100 : 0)}%` }}
                                                       ></div>
                                                   </div>
                                                </td>
                                                <td className="p-4 text-center whitespace-nowrap no-print">
                                                    {(() => {
                                                        // Two buttons on an insurance row: the insurer's part and the
                                                        // patient's part are settled by different people.
                                                        const parts = openParts(item, item.paidForThis);
                                                        if (parts.insurer <= 0 && parts.patient <= 0) {
                                                            if ((Number(item.cost) || 0) <= 0) return <span className="text-gray-300">-</span>;
                                                            return (
                                                                <span className="inline-flex items-center gap-1 rounded-lg bg-green-50 px-2 py-1 text-[10px] font-black text-green-700">
                                                                    <Check size={12} /> {item.insurerPaidAt ? txt.insurerPaidDone : txt.paidLabel}
                                                                </span>
                                                            );
                                                        }
                                                        return (
                                                            <div className="flex flex-col items-center gap-1.5">
                                                                {!readOnly && parts.insurer > 0 && (
                                                                    <button
                                                                      type="button"
                                                                      disabled={!!insurerPayingId}
                                                                      onClick={(e) => { e.stopPropagation(); void recordInsurerPaid(item, parts.insurer); }}
                                                                      className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[11px] font-black text-white shadow-sm hover:opacity-90 transition-opacity disabled:opacity-50"
                                                                    >
                                                                      {insurerPayingId === item.id ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                                                                      {txt.insurerPaidBtn} <span className="font-figure tabular-nums">{parts.insurer.toLocaleString()}</span>
                                                                    </button>
                                                                )}
                                                                {!readOnly && parts.patient > 0 && (
                                                                    <button
                                                                      type="button"
                                                                      onClick={(e) => { e.stopPropagation(); openQuickPay(item.id); }}
                                                                      className="inline-flex items-center gap-1.5 rounded-lg bg-green-500 px-3 py-1.5 text-[11px] font-black text-white shadow-sm hover:bg-green-600 transition-colors"
                                                                    >
                                                                      <CreditCard size={13} /> {txt.payNow} <span className="font-figure tabular-nums">{parts.patient.toLocaleString()}</span>
                                                                    </button>
                                                                )}
                                                            </div>
                                                        );
                                                    })()}
                                                </td>
                                                <td className="p-4 text-center"><span className="px-2 py-1 rounded-lg text-[10px] font-black uppercase bg-blue-50 text-blue-600">{txt.typeProcedure}</span></td>
                                                <td className="p-4 text-end font-bold text-gray-900">{item.cost > 0 ? item.cost.toLocaleString() : "-"}</td>
                                                <td className="p-4 text-end font-bold text-green-600">{item.paidForThis > 0 ? item.paidForThis.toLocaleString() : "-"}</td>
                                                <td className="p-4 text-center no-print">
                                                    <div className="flex items-center justify-center gap-2 transition-opacity">
                                                        {!readOnly && (
                                                        <button
                                                          type="button"
                                                          title={txt.sendWhatsapp}
                                                          disabled={whatsappSendingId === item.id}
                                                          onClick={(e) => { e.stopPropagation(); void handleSendLedgerWhatsApp(item); }}
                                                          className="p-1.5 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors disabled:opacity-50"
                                                        >
                                                          {whatsappSendingId === item.id ? <Loader2 size={16} className="animate-spin" /> : <MessageCircle size={16} />}
                                                        </button>
                                                        )}
                                                        {hasEditAccess && rowIsMine(item.branchId) && (
                                                            <button onClick={(e) => { e.stopPropagation(); setEditingItem(withDiscountBoxes(item)); }} className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"><Edit2 size={16}/></button>
                                                        )}
                                                        {hasDeleteAccess && rowIsMine(item.branchId) && (
                                                            <button onClick={(e) => { e.stopPropagation(); handleDelete(item.id); }} className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"><Trash2 size={16}/></button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>

                                            {/* Nested Payments */}
                                            {expandedProcs[item.id] && item.linkedPayments.map(payment => {
                                                const payTime = formatTxTime(payment);
                                                const payUser = readableUser(payment);
                                                return (
                                                <tr id={`tx-${payment.id}`} key={payment.id} className={`transition-colors ${highlightTxId === payment.id ? 'bg-blue-50/80 ring-2 ring-blue-500 ring-inset' : 'bg-slate-50/50 hover:bg-surface-subtle'} ${isPicked(item.id) ? '' : 'opacity-50'}`}>
                                                    <td className="p-4 pl-12 font-bold text-gray-400 text-xs">
                                                        <div className="flex items-center gap-2">
                                                            <div className="w-1.5 h-1.5 rounded-full bg-slate-300"></div>
                                                            <div>
                                                                <div>{payment.date}{branchName(payment.branchId) && <span className="text-[10px] font-bold text-slate-400 ms-1.5">{branchName(payment.branchId)}</span>}</div>
                                                                {payTime && (
                                                                    <div className="text-[10px] text-slate-400 font-bold flex items-center gap-1 mt-0.5">
                                                                        <Clock size={10} className="text-emerald-500 shrink-0" />
                                                                        <span>{payTime}</span>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="p-4 font-bold text-gray-700 text-sm">
                                                        <div className="leading-snug">{payment.description}</div>
                                                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                                            {payment.method && (
                                                                <span className="px-2 py-0.5 rounded bg-surface-muted text-ink-body text-[9px] uppercase font-extrabold inline-block border border-line">
                                                                    {methodText(payment.method)}
                                                                </span>
                                                            )}
                                                            {insurerOf(payment) && (
                                                                <span className="px-2 py-0.5 rounded bg-surface-subtle text-ink-body border border-line text-[9px] font-bold inline-flex items-center gap-1">
                                                                    <InsurerBadge name={insurerOf(payment)!} size={12} /> {insurerOf(payment)}
                                                                </span>
                                                            )}
                                                            {payUser && (
                                                                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[9px] font-extrabold inline-flex items-center gap-1 shadow-2xs">
                                                                    <User size={10} className="text-emerald-600" />
                                                                    {language === "ar" ? "المحصل:" : "Collected by:"} {payUser}
                                                                </span>
                                                            )}
                                                            <PaymentPrintedChip numbers={printedOn(payment.id)} ar={language === 'ar'} />
                                                        </div>
                                                    </td>
                                                    <td className="no-print" /><td className="p-4 text-center"><span className="px-2 py-1 rounded-lg text-[10px] font-black uppercase bg-green-50 text-green-600">{txt.typePayment}</span></td>
                                                    <td className="p-4 text-end font-bold text-gray-400">-</td>
                                                    <td className="p-4 text-end font-bold text-green-600">{payment.paid > 0 ? payment.paid.toLocaleString() : "-"}</td>
                                                    <td className="p-4 text-center no-print">
                                                        <div className="flex items-center justify-center gap-2">
                                                            <button
                                                              type="button"
                                                              title={txt.printReceipt}
                                                              disabled={printingPaymentId === payment.id}
                                                              onClick={() => void handlePrintPaymentReceipt(payment.id)}
                                                              className="p-1.5 text-gray-400 hover:text-ink hover:bg-surface-muted rounded-lg transition-colors disabled:opacity-50"
                                                            >
                                                              {printingPaymentId === payment.id ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}
                                                            </button>
                                                            {hasEditAccess && rowIsMine(payment.branchId) && (
                                                                <button onClick={() => setEditingItem(payment)} className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"><Edit2 size={16}/></button>
                                                            )}
                                                            {hasDeleteAccess && rowIsMine(payment.branchId) && (
                                                                <button data-tour="finance-row-delete" onClick={() => handleDelete(payment.id)} className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"><Trash2 size={16}/></button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            );})}
                                        </Fragment>
                                    );})}

                                    {/* Unlinked Payments */}
                                    {unlinkedPayments.map((payment) => {
                                        const payTime = formatTxTime(payment);
                                        const payUser = readableUser(payment);
                                        return (
                                        <tr id={`tx-${payment.id}`} key={payment.id} className={`transition-colors ${highlightTxId === payment.id ? 'bg-blue-50/80 ring-2 ring-blue-500 ring-inset' : 'hover:bg-gray-50'} ${statementFilter.picked ? 'opacity-50' : ''}`}>
                                            <td className="p-4 font-bold text-gray-500 text-xs pl-8">
                                                <div>
                                                    <div>{payment.date}{branchName(payment.branchId) && <span className="text-[10px] font-bold text-slate-400 ms-1.5">{branchName(payment.branchId)}</span>}</div>
                                                    {payTime && (
                                                        <div className="text-[10px] text-slate-400 font-bold flex items-center gap-1 mt-0.5">
                                                            <Clock size={10} className="text-emerald-500 shrink-0" />
                                                            <span>{payTime}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="p-4 font-black text-gray-900">
                                               <div className="leading-snug">{payment.description}</div>
                                               <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                                   {payment.method && (
                                                       <span className="px-2 py-0.5 rounded bg-surface-muted text-ink-body text-[9px] uppercase font-extrabold inline-block border border-line">
                                                           {methodText(payment.method)}
                                                       </span>
                                                   )}
                                                   {payUser && (
                                                       <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[9px] font-extrabold inline-flex items-center gap-1 shadow-2xs">
                                                           <User size={10} className="text-emerald-600" />
                                                           {language === "ar" ? "المحصل:" : "Collected by:"} {payUser}
                                                       </span>
                                                   )}
                                                   <PaymentPrintedChip numbers={printedOn(payment.id)} ar={language === 'ar'} />
                                               </div>
                                            </td>
                                            <td className="no-print" /><td className="p-4 text-center"><span className="px-2 py-1 rounded-lg text-[10px] font-black uppercase bg-green-50 text-green-600">{txt.typePayment}</span></td>
                                            <td className="p-4 text-end font-bold text-gray-900">-</td>
                                            <td className="p-4 text-end font-bold text-green-600">{payment.paid > 0 ? payment.paid.toLocaleString() : "-"}</td>
                                            <td className="p-4 text-center no-print">
                                                <div className="flex items-center justify-center gap-2">
                                                    <button
                                                      type="button"
                                                      title={txt.printReceipt}
                                                      disabled={printingPaymentId === payment.id}
                                                      onClick={() => void handlePrintPaymentReceipt(payment.id)}
                                                      className="p-1.5 text-gray-400 hover:text-ink hover:bg-surface-muted rounded-lg transition-colors disabled:opacity-50"
                                                    >
                                                      {printingPaymentId === payment.id ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}
                                                    </button>
                                                    {!readOnly && (
                                                    <button
                                                      type="button"
                                                      title={txt.sendWhatsapp}
                                                      disabled={whatsappSendingId === payment.id}
                                                      onClick={() => void handleSendLedgerWhatsApp(payment)}
                                                      className="p-1.5 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors disabled:opacity-50"
                                                    >
                                                      {whatsappSendingId === payment.id ? <Loader2 size={16} className="animate-spin" /> : <MessageCircle size={16} />}
                                                    </button>
                                                    )}
                                                    {hasEditAccess && rowIsMine(payment.branchId) && (
                                                        <button onClick={() => setEditingItem(payment)} className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"><Edit2 size={16}/></button>
                                                    )}
                                                    {hasDeleteAccess && rowIsMine(payment.branchId) && (
                                                        <button data-tour="finance-row-delete" onClick={() => handleDelete(payment.id)} className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"><Trash2 size={16}/></button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );})}
                                </>
                            );
                        })()
                    )}
                    </tbody>
                </table>
            </div>
        </div>
      </div>
    </div>
  );
}