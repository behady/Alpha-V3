"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getDoc, getDocs, onSnapshot, query, where } from "firebase/firestore";
import {
  AlertTriangle, Banknote, Check, ChevronDown, History, Loader2, Pencil, Plus, Printer, Receipt, ShieldCheck, Tag, Trash2, User,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { isDentistStaff } from "@/lib/staffRoles";
import { treatmentsByTooth } from "@/lib/toothTreatments";
import { suggestCategory } from "@/lib/dentalIcons";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { useBranchForMoney } from "@/lib/useBranchForMoney";
import { useActiveBranch } from "@/lib/useActiveBranch";
import { checkAllocation, allocationMessage, allocationMessageAr } from "@/lib/paymentAllocation";
import {
  MoneyApiError, createPayment, createProcedure, deleteProcedure, tellDiscountRequested, tellIfMovedToNextDay, updateLedgerRow,
} from "@/lib/moneyApi";
import { sendPatientPaymentWhatsApp } from "@/lib/sendPatientPaymentWhatsAppClient";
import { askLinkToPlan } from "@/lib/planLinkAsk";
import { cancelLabCasesOfDeletedTreatment } from "@/lib/labCaseWrite";
import { labDeleteNotice } from "@/lib/labCases";
import { recordAndPrintReceipt } from "@/lib/receiptRecordClient";
import { loadReceiptSettings } from "@/lib/receiptSettingsClient";
import { preTickedPayments, receiptList } from "@/lib/receiptPick";
import { receiptServicesShort, receiptSummaryOf, serviceAndTeeth, type ReceiptSummary } from "@/lib/receiptShare";
import PrintReceiptPicker, { type PrintReceiptChoice } from "@/components/finance/PrintReceiptPicker";
import { usePrintedReceipts } from "@/components/finance/usePrintedReceipts";
import { PaymentPrintedChip } from "@/components/finance/PrintedMarks";
import { printedByPayment, printedNumbersOf } from "@/lib/printedReceipts";
import { localYmd } from "@/lib/clinicDate";
import { paymentFallbackSerial } from "@/lib/receiptRender";
import { withoutOrthoRows } from "@/lib/ortho/isOrthoRow";
import ReceiptSheet, { type ReceiptSheetState } from "@/components/finance/ReceiptSheet";
import ServiceCombobox from "@/components/shared/ServiceCombobox";
import ServiceEditorDrawer, { TeethChartSelector } from "@/components/clinical-notes/ServiceEditorDrawer";
import { stagedLineTotal, stagedMode, stagedUnits, toothListLabel } from "@/lib/stagedProcedures";
import type { Note, Service, Staff } from "@/components/clinical-notes/types";
import { resolveListPrice } from "@/lib/discountMath";
import { PRIVATE_PAYER_ID, findPayer, payerForPriceList } from "@/lib/payers";
import { discountReasonLabel, listsForBranch, priceListLabel, priceListLockHint, resolveActiveListId } from "@/lib/priceLists";
import { needsApproval, storedVisitPayer } from "@/lib/visitPayer";
import { parseClaimLinks } from "@/lib/insurance/appointments";
import { serviceMenuById } from "@/lib/serviceMenu";
import { serviceDisplayName, serviceMatchesName } from "@/lib/serviceName";
import InsurerBadge from "@/components/shared/InsurerBadge";
import { patientAccount } from "@/lib/ledgerInsurer";
import Protect from "@/components/Protect";
import { useClinic } from "@/context/ClinicContext";
import { hasFeature } from "@/lib/subscriptions";
import { patchClaim, InsuranceCallError } from "@/components/insurance/api";
import { isolateTeeth, teethLabel } from "@/lib/toothNumbering";
import { useToothNumbering } from "@/lib/useToothNumbering";

/**
 * The money and the treatments it is for, on one screen.
 *
 * They used to be two tabs, and they are the same fact: a receptionist reading a cost in Services
 * had to switch to Ledger, find the same treatment again among charges and payments mixed into one
 * list, and hold the subtraction in her head while a patient waited. Here each treatment is one
 * row carrying its own money — charged, paid, left — with Collect and Discount on the row itself.
 *
 * Nothing here computes what is owed from scratch: the server keeps a charge's `paid` in step with
 * its payments, so "750 left on the crown" is read, not derived, and cannot drift from the books.
 */

type Charge = {
  id: string;
  description: string;
  date: string;
  cost: number;
  paid: number;
  listPrice: number;
  discountAmount: number;
  clinicalNoteId: string | null;
  /** What the PATIENT still owes on it; on an approval row, of their share only. */
  remaining: number;
  /** Written by an insurance approval: priced, edited and deleted on the Insurance tab, not here. */
  approval: boolean;
  /** Charged to a company with no approval (Gasco): the company's bill, collected on Finance, never from the patient. */
  company: boolean;
  /** The insurer's approved part of an approval row, and what the insurer has paid of it. */
  insurerPart: number;
  insurerPaid: number;
  /** Who this treatment is charged to; null for the clinic's own (Private) work and for old rows. */
  payerName: string | null;
  /** The dentist who did it, by name; "" when nobody is on it yet (no money is taken until there is). */
  dentistName: string;
  /** The branch that took it, named only when the clinic has two or more; "" otherwise. */
  branchName: string;
  /** False when another branch took it: shown, never changed from here (the server refuses it too). */
  mine: boolean;
  /** On an approval row: the approval it came from, and the clinic's discount on the patient's share. */
  claimId: string | null;
  shareDiscount: number;
  shareDiscountReason: string;
};

type Payment = {
  id: string;
  date: string;
  amount: number;
  method: string;
  description: string;
  procedureId: string | null;
  branchName: string;
  mine: boolean;
};

/** Cash, and the two things Egyptian clinics are actually handed instead of it. */
const METHODS = [
  { id: "Cash", en: "Cash", ar: "كاش" },
  { id: "Card", en: "Card", ar: "فيزا" },
  { id: "Instapay", en: "Instapay", ar: "انستاباي" },
];

const money = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export default function AppointmentMoneyTab({
  appointment,
  doctorsList = [],
  servicesList = [],
  onQuickPay,
  section = "all",
  scope = "visit",
}: {
  appointment: any;
  doctorsList?: any[];
  servicesList?: any[];
  onQuickPay?: (patientId: string, patientName: string) => void;
  /**
   * Which half to draw. The booking popup splits this tab in two — treatments on its Service tab,
   * money on its Payment tab — while the side panel keeps everything on one ("all").
   */
  section?: "all" | "service" | "payment";
  /**
   * "visit" (the default) lists this appointment's treatments and keeps the rest under "older";
   * "patient" (the Quick Pay popup, which has no visit) lists everything the patient owes as one
   * list, and the payment it takes belongs to no appointment.
   */
  scope?: "visit" | "patient";
}) {
  const { language } = useLanguage();
  // How this clinic reads a tooth ("16" or "UR6"). Labels only.
  const numbering = useToothNumbering();
  const { showToast, confirm } = useUI();
  const { requireBranchForMoney, picker: branchPicker } = useBranchForMoney();
  const { branches, allowedBranches } = useActiveBranch();
  const isAr = language === "ar";
  const { priceLists, payers, discountSettings, maxDiscountPercent, canChangeList } = usePricingPolicy();

  /**
   * Which list this quick-added treatment is charged on — and therefore who is paying for it.
   *
   * This box had no list at all. It read `service.price`, sent no list, and the server fell back
   * to the clinic's default, so a treatment added from the appointment panel could never be an
   * insurance case: it was charged at clinic rates and counted as private revenue, whatever the
   * clinic had set up. It is also the fastest way to record a treatment, which means it is the
   * one the front desk actually uses.
   */
  // The lists the visit's branch charges: its own, plus every clinic-wide one, and the branch's own
  // default first — the same answer the booking pop-up gives. A visit with no branch offers all.
  const visitBranchId: string | null = typeof appointment?.branchId === "string" && appointment.branchId ? appointment.branchId : null;
  const activeLists = useMemo(() => listsForBranch(priceLists, visitBranchId).filter((l) => l.active), [priceLists, visitBranchId]);
  const defaultListId = useMemo(() => resolveActiveListId(activeLists, null, null, visitBranchId), [activeLists, visitBranchId]);
  const [procListId, setProcListId] = useState("");
  useEffect(() => {
    if (activeLists.length === 0) return;
    if (activeLists.some((l) => l.id === procListId)) return;
    setProcListId(defaultListId);
  }, [activeLists, procListId, defaultListId]);

  // Re-price a catalogue pick when the prefill list changes; a free-typed name keeps its typed price.
  useEffect(() => {
    const name = procName.trim();
    if (!name) return;
    const svc = services.find((x) => serviceMatchesName(x, name));
    if (svc) setProcCost(resolveListPrice(svc as { price?: number; prices?: Record<string, number> }, procListId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procListId]);
  // Who pays, chosen outright. Picking an insurer points the prefill at its own list when it has one.
  const [procPayerId, setProcPayerId] = useState(PRIVATE_PAYER_ID);
  const activePayers = useMemo(() => {
    const live = payers.filter((p) => p.active);
    return [...live.filter((p) => p.id === PRIVATE_PAYER_ID), ...live.filter((p) => p.id !== PRIVATE_PAYER_ID)];
  }, [payers]);
  const pickPayer = (id: string) => {
    setProcPayerId(id);
    const own = findPayer(payers, id)?.priceListId;
    if (own && activeLists.some((l) => l.id === own)) {
      setProcListId(own);
    } else if (payerForPriceList(payers, procListId).id !== PRIVATE_PAYER_ID && activeLists.length > 0) {
      // A payer with no list of its own (Private, always) must not keep another payer's list:
      // that recorded a private case at the insurer's tariff. Back to the default list.
      setProcListId(defaultListId);
    }
  };

  /**
   * Who pays, as two buttons: the patient, or an insurance company. The price list above stays
   * a separate choice (a contract company's prices can be paid by the patient in cash), but
   * picking a list that belongs to a company starts the answer at that company, and any other
   * list at the patient — so the two only disagree when someone chose that on purpose.
   */
  const insurerPayers = activePayers.filter((p) => p.id !== PRIVATE_PAYER_ID);
  const insurerPays = procPayerId !== PRIVATE_PAYER_ID;
  const pickList = (listId: string) => {
    setProcListId(listId);
    setProcPayerId(payerForPriceList(payers, listId).id);
  };
  const chooseWhoPays = (who: "patient" | "insurer") => {
    if (who === "patient") {
      // Deliberately keeps the list: the patient pays, at whichever prices were picked.
      setProcPayerId(PRIVATE_PAYER_ID);
      return;
    }
    if (insurerPays || insurerPayers.length === 0) return;
    const owner = payerForPriceList(payers, procListId);
    pickPayer(owner.id !== PRIVATE_PAYER_ID ? owner.id : insurerPayers[0].id);
  };
  const insurerName = (id: string) => {
    const p = insurerPayers.find((x) => x.id === id);
    return p ? (isAr ? p.nameAr || p.name : p.name) : "";
  };
  /**
   * Start on the payer the desk booked the visit under (lib/visitPayer), once per visit and once
   * the payers have loaded. A visit with none stored starts on the patient, exactly as before.
   */
  const startedPayerFor = useRef("");
  useEffect(() => {
    const aid = String(appointment?.id || "");
    if (!aid || payers.length === 0 || startedPayerFor.current === aid) return;
    startedPayerFor.current = aid;
    const stored = storedVisitPayer(appointment, payers);
    if (stored && stored.id !== PRIVATE_PAYER_ID) pickPayer(stored.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit, not on every list change
  }, [appointment?.id, payers]);
  /** Charging a company that sends approval paper, on a visit linked to no approval: say so, allow it. */
  const chargeWithoutApproval =
    insurerPays && needsApproval(findPayer(payers, procPayerId)) && parseClaimLinks(appointment).length === 0;

  const patientId = appointment?.patientId as string | undefined;
  const appointmentId = appointment?.id as string | undefined;

  const [ledger, setLedger] = useState<any[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [notes, setNotes] = useState<Note[]>([]);
  const [teethData, setTeethData] = useState<Record<string, any>>({});

  /**
   * Lookups the panel may or may not have been handed. The appointments page passes no services at
   * all and no screen passes dentists in the shape the editor wants, so whatever is missing is
   * fetched here — otherwise the same tab behaves differently depending on which page opened it.
   */
  const [fetchedServices, setFetchedServices] = useState<Service[] | null>(null);
  const [fetchedDoctors, setFetchedDoctors] = useState<Staff[] | null>(null);

  // Collect
  const [collectOpen, setCollectOpen] = useState(false);
  /** A charge id, "all" (spread over everything owed) or "general" (on account). */
  const [collectTarget, setCollectTarget] = useState<string>("all");
  const [collectAmount, setCollectAmount] = useState<number | "">("");
  const [collectMethod, setCollectMethod] = useState("Cash");
  const [collecting, setCollecting] = useState(false);

  // Discount
  const [discountTarget, setDiscountTarget] = useState<string | null>(null); // charge id or "visit"
  const [discountMode, setDiscountMode] = useState<"percent" | "fixed">("percent");
  const [discountValue, setDiscountValue] = useState<number | "">("");
  const [discountReason, setDiscountReason] = useState("");
  const [discounting, setDiscounting] = useState(false);

  /**
   * A discount on the patient's share of an insurance row (dentists and admins). It goes through the
   * approval, not the ledger: the approval keeps it, so rows it rebuilds later carry it too, and
   * the insurer's approved part never moves.
   */
  const { clinicId, clinic } = useClinic();
  const [shareTarget, setShareTarget] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<"percent" | "fixed">("fixed");
  const [shareValue, setShareValue] = useState<number | "">("");
  const [shareReason, setShareReason] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  /** The row's whole patient share, as the approval set it (before any discount). */
  const fullShareOf = (c: { cost: number; insurerPart: number; shareDiscount: number }) => money(c.cost + c.shareDiscount - c.insurerPart);
  const openShareDiscount = (c: { id: string; shareDiscount: number; shareDiscountReason: string }) => {
    setShareTarget(c.id);
    setShareMode("fixed");
    setShareValue(c.shareDiscount > 0 ? c.shareDiscount : "");
    setShareReason(c.shareDiscount > 0 && discountSettings.reasons.includes(c.shareDiscountReason) ? c.shareDiscountReason : "");
  };
  const saveShareDiscount = async (c: { id: string; claimId: string | null; cost: number; insurerPart: number; shareDiscount: number }, remove = false) => {
    if (!clinicId || !c.claimId || shareBusy) return;
    const full = fullShareOf(c);
    const value = Number(shareValue) || 0;
    const amount = remove ? 0 : money(shareMode === "percent" ? (full * value) / 100 : value);
    if (!remove) {
      if (amount <= 0) {
        showToast(isAr ? "اكتب قيمة الخصم" : "Enter a discount", "error");
        return;
      }
      if (amount > full + 0.009) {
        showToast(isAr ? `الخصم أكبر من نصيب المريض (${full})` : `That is more than the patient's share (${full})`, "error");
        return;
      }
      if (!shareReason) {
        showToast(isAr ? "اختار سبب الخصم" : "Choose a reason for this discount", "error");
        return;
      }
    }
    setShareBusy(true);
    try {
      const error = await patchClaim(clinicId, c.claimId, { shareDiscount: { ledgerId: c.id, amount, reason: remove ? "" : shareReason } });
      if (error) {
        showToast(error, "error");
        return;
      }
      showToast(remove ? (isAr ? "اتشال الخصم" : "Discount removed") : isAr ? "تم الخصم على نصيب المريض" : "Discount applied to the patient's share", "success");
      setShareTarget(null);
    } catch (e) {
      showToast(
        e instanceof InsuranceCallError && e.kind === "signed_out"
          ? isAr ? "سجّل دخول تاني" : "Please sign in again"
          : isAr ? "مقدرناش نطبق الخصم" : "Could not apply that discount",
        "error",
      );
    } finally {
      setShareBusy(false);
    }
  };

  // Quick add
  /** The service as typed or picked: a catalogue name prefills the price, anything else is recorded as typed. */
  const [procName, setProcName] = useState("");
  const [procCost, setProcCost] = useState<number | "">("");
  /**
   * Teeth picked on the chart for the quick add (FDI codes) — the booking popup's Service tab only;
   * the side panel keeps its compact form. Empty = a general treatment, as before.
   */
  const [procTeeth, setProcTeeth] = useState<string[]>([]);
  const [addingProcedure, setAddingProcedure] = useState(false);

  // Full editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [editorApptId, setEditorApptId] = useState<string | null>(null);

  // Open on the Payment tab: its figures include earlier visits, so the rows behind them are shown.
  const [showOlder, setShowOlder] = useState(section === "payment");
  /** The receipt being corrected, and its draft. */
  const [editPaymentId, setEditPaymentId] = useState<string | null>(null);
  const [editPayAmount, setEditPayAmount] = useState<number | "">("");
  const [editPayMethod, setEditPayMethod] = useState("Cash");
  const [editPayDate, setEditPayDate] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  // On a tab that is only about money, the receipts are the content, not a footnote.
  const [showReceipts, setShowReceipts] = useState(section === "payment");
  const [printingId, setPrintingId] = useState<string | null>(null);
  // The receipt card after money is collected.
  const [receiptSheet, setReceiptSheet] = useState<ReceiptSheetState>(null);
  /** The «طباعة إيصال» pop-up: tick the receipts, print ONE receipt (lib/printedReceipts). */
  const [pickingReceipt, setPickingReceipt] = useState(false);

  /** One payment's receipt, saved first (the Receipts tab), on its own date: prints as it always did. */
  const printReceipt = async (paymentId: string) => {
    if (!patientId) return;
    setPrintingId(paymentId);
    try {
      const own = ledger.find((r) => r.id === paymentId);
      const result = await recordAndPrintReceipt({
        patientId,
        paymentIds: [paymentId],
        receiptCount: 1,
        date: typeof own?.date === "string" && own.date ? own.date : undefined,
        options: { fallbackName: appointment?.patientName, language, orthoOn: hasFeature(clinic, "orthoPlans") },
      });
      if (!result.ok) showToast(result.message, "error");
      else if (!result.recorded) showToast(result.message, "info");
    } finally {
      setPrintingId(null);
    }
  };

  useEffect(() => {
    if (!patientId) {
      setLedger([]);
      setLedgerLoading(false);
      return;
    }
    setLedgerLoading(true);
    const unsub = onSnapshot(
      query(getClinicCollection("ledger"), where("patientId", "==", patientId)),
      (snap) => {
        setLedger(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLedgerLoading(false);
      },
      () => setLedgerLoading(false)
    );
    return () => unsub();
  }, [patientId]);

  useEffect(() => {
    if (!patientId) {
      setNotes([]);
      return;
    }
    const unsub = onSnapshot(
      query(getClinicCollection("clinical_notes"), where("patientId", "==", patientId)),
      (snap) => setNotes(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Note))),
      () => setNotes([])
    );
    return () => unsub();
  }, [patientId]);

  // The charted mouth, so the editor's teeth chart shows this patient's history, not a healthy one.
  useEffect(() => {
    if (!patientId) return;
    getDoc(getClinicDoc("patients", patientId))
      .then((snap) => setTeethData(snap.exists() ? snap.data().teethData || {} : {}))
      .catch(() => setTeethData({}));
  }, [patientId]);

  useEffect(() => {
    if (servicesList.length > 0 || fetchedServices) return;
    getDocs(getClinicCollection("services"))
      .then((snap) =>
        setFetchedServices(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as Service)).sort((a, b) => a.name.localeCompare(b.name))
        )
      )
      .catch(() => setFetchedServices([]));
  }, [servicesList.length, fetchedServices]);

  useEffect(() => {
    if (fetchedDoctors) return;
    getDocs(getClinicCollection("staff"))
      .then((snap) =>
        setFetchedDoctors(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Staff)).filter((s) => isDentistStaff(s)))
      )
      .catch(() => setFetchedDoctors([]));
  }, [fetchedDoctors]);

  const services: Service[] = useMemo(
    () => (servicesList.length > 0 ? (servicesList as Service[]) : fetchedServices || []),
    [servicesList, fetchedServices]
  );
  const doctors: Staff[] = fetchedDoctors && fetchedDoctors.length > 0 ? fetchedDoctors : (doctorsList as Staff[]);

  /**
   * Only what the selected list actually covers.
   *
   * A treatment the insurer does not pay for is not offered at all, so the menu means what it
   * says. Leaving it visible and quietly recording it as private would be a screen that lets
   * somebody pick a wrong answer and then overrules them without saying so.
   */
  // Every service, whoever pays: the price box is the price.
  // Every service whoever pays (coverage lists are gone); only the price list's own menu applies:
  // another list's own treatments are left out, and the shared ones this list hides.
  const offeredServices = useMemo(() => {
    const offered = serviceMenuById(priceLists, payers, procListId, services);
    return services.filter((s) => offered(String(s.id)));
  }, [services, priceLists, payers, procListId]);
  /**
   * A name that is not in the catalogue has no price to fall back on: a blank box would record the
   * treatment with no charge and still say "Service added". 0 typed is a real answer and allowed.
   */
  const quickNeedsPrice =
    !!procName.trim() && procCost === "" && !services.some((s) => String(s.name) === procName.trim());
  const quickNeedsPriceText = isAr ? "اكتب سعر للعلاج اللي مش في قائمتك" : "Type a price for a treatment that is not in your list";
  /** The picked service's own billing rule (per tooth / per jaw / flat); a free-typed name is per tooth, as on the server. */
  const quickPricingMode = (services.find((x) => serviceMatchesName(x, procName)) as { pricingMode?: string } | undefined)?.pricingMode ?? null;

  const treatments = useMemo(() => {
    const categoryById = new Map(services.map((s) => [s.id, s.category]));
    return treatmentsByTooth(notes, (id) => categoryById.get(id) || undefined, (name) => suggestCategory(name));
  }, [notes, services]);

  /** The patient's own side of every row: an approval's insurer part and insurer payments left out. */
  const account = useMemo(() => patientAccount(ledger), [ledger]);

  /** A row's branch by name, only where there is more than one branch to tell apart. */
  const branchNameOf = useCallback(
    (id: unknown) =>
      branches.length >= 2 && typeof id === "string" && id ? branches.find((b) => b.id === id)?.name || "" : "",
    [branches]
  );
  /** A row with no branch, or one whose branch was deleted, stays editable; allowedBranches is every branch for an admin. */
  const rowIsMine = useCallback(
    (id: unknown) =>
      typeof id !== "string" || !id || !branches.some((b) => b.id === id) || allowedBranches.some((b) => b.id === id),
    [branches, allowedBranches]
  );

  const charges: Charge[] = useMemo(
    () =>
      ledger
        .filter((r) => r.type === "procedure")
        .map((r) => {
          const cost = money(r.cost);
          const paid = money(r.paid);
          const side = account.byCharge.get(r.id);
          const approval = !!side?.approval;
          const company = !!side?.company;
          return {
            id: r.id,
            description: String(r.description || (isAr ? "إجراء" : "Treatment")),
            date: String(r.date || ""),
            cost,
            paid,
            listPrice: money(r.listPrice || r.cost),
            discountAmount: money(r.discountAmount),
            clinicalNoteId: typeof r.clinicalNoteId === "string" ? r.clinicalNoteId : null,
            remaining: approval || company ? side!.patientLeft : money(cost - paid),
            approval,
            company,
            insurerPart: side?.insurerPart ?? 0,
            insurerPaid: side?.insurerPaid ?? 0,
            payerName:
              typeof r.payerId === "string" && r.payerId && r.payerId !== PRIVATE_PAYER_ID && r.payerName
                ? String(r.payerName)
                : null,
            dentistName: String(r.doctorName || r.doctor || (r.doctorId ? "—" : "")).trim(),
            branchName: branchNameOf(r.branchId),
            mine: rowIsMine(r.branchId),
            claimId: typeof r.claimId === "string" && r.claimId ? r.claimId : null,
            shareDiscount: money(r.shareDiscount),
            shareDiscountReason: typeof r.shareDiscountReason === "string" ? r.shareDiscountReason : "",
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date)),
    [ledger, account, isAr, branchNameOf, rowIsMine]
  );

  const payments: Payment[] = useMemo(
    () =>
      ledger
        .filter((r) => r.type === "payment")
        .map((r) => ({
          id: r.id,
          date: String(r.date || ""),
          // A payment's money lives in `paid`; `amount` mirrors it, and older rows left one of the
          // two as a placeholder zero — so take whichever is actually non-zero.
          amount: money(Number(r.paid) || Number(r.amount) || 0),
          method: String(r.method || "Cash"),
          description: String(r.description || ""),
          procedureId: typeof r.procedureId === "string" && r.procedureId ? r.procedureId : null,
          branchName: branchNameOf(r.branchId),
          mine: rowIsMine(r.branchId),
        }))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [ledger, branchNameOf, rowIsMine]
  );

  const chargeById = useMemo(() => new Map(charges.map((c) => [c.id, c])), [charges]);

  /** Payment row id → the saved receipts it is printed on (the «مطبوع» marks). */
  const { receipts: printedReceipts } = usePrintedReceipts(String(patientId || ""), !!patientId);
  const printedMarks = useMemo(() => printedByPayment(printedReceipts), [printedReceipts]);

  /** Every receipt on the account, newest first: one per payment received, a split one once (lib/receiptPick). */
  const receipts = useMemo<PrintReceiptChoice[]>(() => {
    const rows = withoutOrthoRows(ledger);
    const treatments = rows.filter((r) => r.type === "procedure");
    return receiptList(rows).map((item) => {
      const summary = receiptSummaryOf(item, treatments);
      const ids = item.rows.map((r) => r.id);
      const printed: string[] = [];
      for (const id of ids) for (const n of printedNumbersOf(printedMarks, id)) if (!printed.includes(n)) printed.push(n);
      const method = METHODS.find((m) => m.id === item.method);
      return {
        id: item.paymentId,
        paymentIds: ids,
        date: item.date,
        description: receiptServicesShort(summary.lines, isAr),
        methodLabel: method ? (isAr ? method.ar : method.en) : item.method,
        amount: item.amount,
        receiptNumber: summary.receiptNumber,
        printedNumbers: printed,
      };
    });
  }, [ledger, printedMarks, isAr]);
  /** The pop-up's Print: save (the server sums it and numbers a combined one), then print. */
  const printPicked = async (picked: PrintReceiptChoice[], date: string): Promise<boolean> => {
    if (!patientId) return false;
    const result = await recordAndPrintReceipt({
      patientId,
      paymentIds: picked.flatMap((c) => c.paymentIds),
      receiptCount: picked.length,
      date,
      options: { fallbackName: appointment?.patientName, language, orthoOn: hasFeature(clinic, "orthoPlans") },
    });
    if (!result.ok) {
      showToast(result.message, "error");
      return false;
    }
    if (!result.recorded) showToast(result.message, "info");
    return true;
  };
  const noteByLedgerId = useMemo(() => {
    const m = new Map<string, Note>();
    notes.forEach((n) => {
      if (n.ledgerId) m.set(String(n.ledgerId), n);
    });
    return m;
  }, [notes]);
  const noteById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  /**
   * The treatment behind a charge. A charge names its note by `clinicalNoteId`; older notes name
   * their charge by `ledgerId` instead. Looking the note id up in the ledger-id map — what this did
   * before — matched nothing, so the row's Edit button never appeared.
   */
  const noteForCharge = (charge: { id: string; clinicalNoteId: string | null }) =>
    (charge.clinicalNoteId ? noteById.get(charge.clinicalNoteId) : undefined) ?? noteByLedgerId.get(charge.id);

  const visitNoteIds = useMemo(
    () => new Set(notes.filter((n) => n.appointmentId === appointmentId).map((n) => n.id)),
    [notes, appointmentId]
  );
  const patientWide = scope === "patient";
  const visitCharges = useMemo(
    () => (patientWide ? [...charges].reverse() : charges.filter((c) => c.clinicalNoteId && visitNoteIds.has(c.clinicalNoteId))),
    [charges, visitNoteIds, patientWide]
  );
  /**
   * The visit's own treatments. The ones an approval wrote (AXA, MetLife, NextCare) are not listed
   * on this tab at all — the desk asked for them to live on the Insurance tab only — but their
   * patient share still counts in the figures above, so one line below says how many sit there.
   */
  const ownVisitCharges = useMemo(() => visitCharges.filter((c) => !c.approval), [visitCharges]);
  const olderCharges = useMemo(
    () => (patientWide ? [] : charges.filter((c) => !c.approval && !(c.clinicalNoteId && visitNoteIds.has(c.clinicalNoteId))).reverse()),
    [charges, visitNoteIds, patientWide]
  );
  const approvalCharges = useMemo(() => charges.filter((c) => c.approval), [charges]);
  const approvalInsurers = useMemo(
    () => [...new Set(approvalCharges.map((c) => c.payerName || (isAr ? "التأمين" : "Insurance")))],
    [approvalCharges, isAr]
  );
  const approvalShareOwed = money(approvalCharges.reduce((t, c) => t + c.remaining, 0));
  /** What each company (Gasco…) still owes on its own treatments: left out of the patient's figures above. */
  const companyOwed = useMemo(() => {
    const byName = new Map<string, number>();
    for (const c of charges) {
      if (!c.company) continue;
      const name = c.payerName || (isAr ? "الشركة" : "Company");
      byName.set(name, money((byName.get(name) ?? 0) + Math.max(0, c.insurerPart - c.insurerPaid)));
    }
    return [...byName].filter(([, owed]) => owed > 0.009);
  }, [charges, isAr]);

  /** Treatments the dentist recorded on this visit that were never billed. */
  const unbilledNotes = useMemo(
    () => notes.filter((n) => (patientWide || n.appointmentId === appointmentId) && !n.ledgerId),
    [notes, appointmentId, patientWide]
  );

  // The patient's figures: an insurer's approved part is billed to the insurer, and its payment is
  // the insurer's money, so neither is counted here. They are listed on their own, under the insurer.
  const totalCost = account.cost;
  const totalDiscount = account.discount;
  const totalPaid = account.paid;
  const remaining = account.remaining;
  /** Paid beyond everything the patient owes: as a rule, an insurer's part collected from them. */
  const overpaidTotal = money(Math.max(0, -remaining));
  /** Money taken on account: paid to the clinic but settling no particular treatment. */
  const credit = money(totalPaid - charges.reduce((s, c) => s + (account.byCharge.get(c.id)?.patientPaid ?? c.paid), 0));
  const unpaidCharges = useMemo(() => charges.filter((c) => c.remaining > 0.009), [charges]);

  /**
   * How one amount is spread over what is owed: oldest charge first, never more than each is short.
   *
   * The server refuses a payment bigger than the treatment it settles, one call at a time. So
   * "collect the lot" is not one payment against one charge — it is the split, made here, shown
   * before it is taken, and written as one payment per charge.
   */
  const allocationPlan = useMemo(() => {
    const amount = Number(collectAmount) || 0;
    if (amount <= 0) return [] as { charge: Charge; amount: number }[];
    if (collectTarget === "general") return [];
    if (collectTarget !== "all") {
      const charge = chargeById.get(collectTarget);
      return charge ? [{ charge, amount: money(Math.min(amount, charge.remaining)) }] : [];
    }
    let left = amount;
    const plan: { charge: Charge; amount: number }[] = [];
    for (const charge of unpaidCharges) {
      if (left <= 0.009) break;
      const take = money(Math.min(left, charge.remaining));
      plan.push({ charge, amount: take });
      left = money(left - take);
    }
    return plan;
  }, [collectAmount, collectTarget, unpaidCharges, chargeById]);

  const plannedTotal = money(allocationPlan.reduce((s, r) => s + r.amount, 0));
  const overflow = money((Number(collectAmount) || 0) - plannedTotal);

  const openCollect = (target: string) => {
    setCollectTarget(target);
    setCollectOpen(true);
    if (target === "all") setCollectAmount(remaining > 0 ? remaining : "");
    else if (target === "general") setCollectAmount("");
    else setCollectAmount(chargeById.get(target)?.remaining || "");
  };

  const openDiscount = (target: string) => {
    const charge = target === "visit" ? null : chargeById.get(target);
    setDiscountTarget(target);
    setDiscountMode("percent");
    setDiscountValue("");
    setDiscountReason(charge && charge.discountAmount > 0 ? "" : "");
  };

  const handleCollect = async () => {
    const amount = Number(collectAmount) || 0;
    if (amount <= 0) {
      showToast(isAr ? "اكتبي المبلغ" : "Enter an amount", "error");
      return;
    }

    // What the server will refuse, refused here first — before the money is in the drawer and the
    // patient is halfway out of the door.
    const rows =
      collectTarget === "general"
        ? [{ charge: null as Charge | null, amount }]
        : allocationPlan.map((r) => ({ charge: r.charge as Charge | null, amount: r.amount }));

    if (rows.length === 0) {
      showToast(isAr ? "مفيش حاجة متبقية على المريض ده" : "Nothing is outstanding for this patient", "error");
      return;
    }
    // The owner's rule: no money for a treatment that names no dentist. Checked before the first
    // payment, so a payment spread over several treatments is never taken half way.
    const noDentist = rows.filter((r) => r.charge && !r.charge.dentistName).map((r) => r.charge!.description);
    if (noDentist.length > 0) {
      showToast(
        isAr
          ? `اختار الطبيب الأول لـ: ${noDentist.join("، ")}`
          : `Choose the dentist first for: ${noDentist.join(", ")}`,
        "error",
      );
      return;
    }
    if (overflow > 0.009 && collectTarget !== "general") {
      showToast(
        isAr
          ? `المبلغ أكبر من المتبقي بـ ${overflow.toLocaleString()} ج.م — سجّلي الزيادة كدفعة عامة`
          : `That is ${overflow.toLocaleString()} EGP more than is owed — record the extra as a general payment`,
        "error"
      );
      return;
    }
    for (const row of rows) {
      if (!row.charge) continue;
      const verdict = checkAllocation({
        cost: row.charge.cost,
        otherPaymentsTotal: row.charge.paid,
        amount: row.amount,
      });
      if (!verdict.ok) {
        showToast(
          isAr ? allocationMessageAr(verdict, row.charge.description) : allocationMessage(verdict, row.charge.description),
          "error"
        );
        return;
      }
    }

    // Under "All branches" the money has to be told where it belongs before any of it is written.
    const branchId = await requireBranchForMoney();
    if (branchId === null) return;

    setCollecting(true);
    const today = new Date();
    const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().split("T")[0];
    // ONE payment, however many treatments it settles: one row each under one receipt number
    // (lib/paymentSplit). A payment on one treatment, or on account, is the row it always was.
    const split = rows.length > 1;
    try {
      const only = rows[0];
      const placed = await createPayment({
        patientId: appointment.patientId,
        patientName: appointment.patientName,
        amount: split ? money(rows.reduce((t, r) => t + r.amount, 0)) : only.amount,
        method: collectMethod,
        description: !split && only.charge ? `Payment for ${only.charge.description}` : "Payment on account",
        procedureId: !split && only.charge ? only.charge.id : null,
        ...(split ? { allocations: rows.map((r) => ({ procedureId: r.charge ? r.charge.id : null, amount: r.amount })) } : {}),
        date: localDate,
        ...(branchId ? { branchId } : {}),
      });
      const paymentId = placed.id;
      const taken = money(rows.reduce((t, r) => t + r.amount, 0));

      // Fire-and-forget, as everywhere else that takes money: the payment is recorded either
      // way, and a messaging outage must not look like the payment failed. The automatic message
      // speaks for one row; a split payment's receipt is sent from its card instead.
      if (!split) {
        void sendPatientPaymentWhatsApp({
          patientId: String(appointment.patientId),
          ledgerId: paymentId,
          patientName: appointment.patientName,
        });
      }
      showToast(
        isAr ? `اتسجل ${taken.toLocaleString()} ج.م` : `Recorded ${taken.toLocaleString()} EGP`,
        "success"
      );
      tellIfMovedToNextDay(placed);
      const receipt: ReceiptSummary = {
        paymentId,
        receiptNumber: placed.receiptNumber || paymentFallbackSerial(paymentId),
        date: placed.date || localDate,
        amount: taken,
        method: collectMethod,
        lines: rows.map((r) => ({ ...(r.charge ? serviceAndTeeth(r.charge.description) : { service: "" }), amount: r.amount })),
      };
      setReceiptSheet({ kind: "card", receipt, fresh: true });
      const receiptSettings = await loadReceiptSettings();
      if (receiptSettings.autoPrintAfterPayment) void printReceipt(paymentId);
      setCollectOpen(false);
      setCollectAmount("");
      setCollectTarget("all");
    } catch (e) {
      showToast(
        e instanceof MoneyApiError
          ? e.message
          : isAr
          ? "خطأ في تسجيل الدفعة"
          : "Could not record that payment",
        "error"
      );
    } finally {
      setCollecting(false);
    }
  };

  const handleDiscount = async () => {
    const value = Number(discountValue) || 0;
    if (value <= 0) {
      showToast(isAr ? "اكتبي قيمة الخصم" : "Enter a discount", "error");
      return;
    }
    if (!discountReason) {
      showToast(isAr ? "اختاري سبب الخصم" : "Choose a reason for this discount", "error");
      return;
    }

    // An approval row's price is the insurer's tariff: no discount reaches it from here.
    const targets = (discountTarget === "visit" ? visitCharges : [chargeById.get(discountTarget || "")].filter(Boolean) as Charge[]).filter((c) => !c.approval && !c.company && c.mine);
    if (targets.length === 0) {
      showToast(isAr ? "مفيش إجراءات على الزيارة دي" : "There is nothing to discount on this visit", "error");
      return;
    }

    /**
     * A discount on a visit is a discount on each treatment in it.
     *
     * The books hold a discount against the treatment that was cheapened — there is no such row as
     * "the visit" — so a percentage goes on each line unchanged (which is the same result), and a
     * fixed amount is split in proportion to what each line costs. The largest line absorbs the
     * rounding so the pennies add up to what she typed.
     */
    const listTotal = money(targets.reduce((s, c) => s + (c.listPrice || c.cost), 0));
    const patches = targets.map((charge) => {
      const list = money(charge.listPrice || charge.cost);
      if (discountMode === "percent") {
        return { charge, patch: { listPrice: list, discountMode: "percent", discountPercent: value, discountFixed: null, discountReason } };
      }
      const share = listTotal > 0 ? money((value * list) / listTotal) : 0;
      return { charge, patch: { listPrice: list, discountMode: "fixed", discountPercent: null, discountFixed: share, discountReason } };
    });
    if (discountMode === "fixed") {
      const spread = money(patches.reduce((s, p) => s + Number(p.patch.discountFixed || 0), 0));
      const drift = money(value - spread);
      if (Math.abs(drift) > 0.009) {
        const biggest = patches.reduce((a, b) => (Number(a.patch.discountFixed) >= Number(b.patch.discountFixed) ? a : b));
        biggest.patch.discountFixed = money(Number(biggest.patch.discountFixed) + drift);
      }
    }

    setDiscounting(true);
    try {
      // Above the limit, each charge saves without the extra discount and is sent to the owner:
      // said once for the whole visit, and never next to "Discount applied".
      let requested = false;
      for (const { charge, patch } of patches) {
        const res = await updateLedgerRow(charge.id, patch, undefined, { quiet: true });
        if (res.discountRequested) requested = true;
      }
      if (requested) tellDiscountRequested();
      else showToast(isAr ? "تم الخصم" : "Discount applied", "success");
      setDiscountTarget(null);
      setDiscountValue("");
      setDiscountReason("");
    } catch (e) {
      showToast(
        e instanceof MoneyApiError ? e.message : isAr ? "مقدرناش نطبق الخصم" : "Could not apply that discount",
        "error"
      );
    } finally {
      setDiscounting(false);
    }
  };

  const handleQuickAdd = async () => {
    const name = procName.trim();
    if (!name) {
      showToast(isAr ? "اكتب اسم الخدمة" : "Name the treatment", "error");
      return;
    }
    if (quickNeedsPrice) {
      showToast(quickNeedsPriceText, "error");
      return;
    }
    const branchId = await requireBranchForMoney();
    if (branchId === null) return;
    setAddingProcedure(true);
    try {
      const today = new Date();
      const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().split("T")[0];
      // Attribution follows the appointment's dentist, never whoever is clicking — a receptionist
      // recording a treatment must not become the person it pays out to. A visit with no dentist
      // is charged all the same and simply earns nobody a commission.
      const added = await createProcedure({
        patientId: appointment.patientId,
        appointmentId: appointment.id,
        procedures: [name],
        // The chart's teeth (popup only); none = a general treatment. The server multiplies the
        // price by the units they make under the service's rule, as it does from the patient's file.
        selectedTeeth: [...procTeeth],
        tooth: "Gen",
        // The box is the price of one unit; blank means "price it from the catalogue".
        unitCost: procCost === "" ? null : Number(procCost),
        ...(quickPricingMode ? { pricingMode: quickPricingMode } : {}),
        priceListId: procListId || null,
        payerId: procPayerId || null,
        doctorId: appointment.doctorId || null,
        status: "Completed",
        date: localDate,
        addToLedger: true,
        ...(branchId ? { branchId } : {}),
      });
      // A discount sent to the owner already said so (lib/moneyApi); no second, contradicting toast.
      if (!added.discountRequested) showToast(isAr ? "اتضافت الخدمة" : "Service added", "success");
      // In the patient's Active plan? Ask once to mark it there (part 8). Never charges.
      if (!added.repeat) void askLinkToPlan(appointment.patientId, added.noteId);
      setProcName("");
      setProcCost("");
      setProcTeeth([]);
    } catch (err) {
      showToast(
        err instanceof MoneyApiError ? err.message : isAr ? "خطأ في إضافة الخدمة" : "Could not add that service",
        "error"
      );
    } finally {
      setAddingProcedure(false);
    }
  };

  const handleDeleteCharge = async (charge: Charge) => {
    if (!charge.clinicalNoteId) return;
    const ok = await confirm(
      isAr ? "حذف الإجراء ده؟ هيتشال كمان من الحساب." : "Delete this treatment? Its charge goes with it."
    );
    if (!ok) return;
    try {
      await deleteProcedure(charge.clinicalNoteId);
      const lab = await cancelLabCasesOfDeletedTreatment(charge.clinicalNoteId);
      showToast(labDeleteNotice(lab, isAr ? "ar" : "en") || (isAr ? "تم الحذف" : "Deleted"), "info");
    } catch (e) {
      showToast(
        e instanceof MoneyApiError ? e.message : isAr ? "خطأ في الحذف" : "Could not delete that",
        "error"
      );
    }
  };

  const openPaymentEdit = (p: Payment) => {
    setEditPaymentId(p.id);
    setEditPayAmount(p.amount);
    setEditPayMethod(METHODS.some((m) => m.id === p.method) ? p.method : "Cash");
    setEditPayDate(p.date);
  };

  /**
   * Correct a payment as it was taken. The ledger route re-checks it: a payment may not settle more
   * than its treatment is worth, and only someone allowed to edit money may change it.
   */
  const savePaymentEdit = async (p: Payment) => {
    const amount = money(Number(editPayAmount) || 0);
    if (amount <= 0) {
      showToast(isAr ? "اكتب مبلغ أكبر من صفر" : "Enter an amount above zero", "error");
      return;
    }
    const patch: Record<string, unknown> = {};
    if (amount !== p.amount) patch.paid = amount;
    if (editPayMethod !== p.method) patch.method = editPayMethod;
    if (/^\d{4}-\d{2}-\d{2}$/.test(editPayDate) && editPayDate !== p.date) patch.date = editPayDate;
    if (Object.keys(patch).length === 0) {
      setEditPaymentId(null);
      return;
    }
    setSavingPayment(true);
    try {
      await updateLedgerRow(p.id, patch);
      showToast(isAr ? "اتعدّلت الدفعة" : "Payment updated", "success");
      setEditPaymentId(null);
    } catch (e) {
      showToast(e instanceof MoneyApiError ? e.message : isAr ? "تعذر التعديل" : "Could not update the payment", "error");
    } finally {
      setSavingPayment(false);
    }
  };

  const openEditor = (note: Note | null) => {
    setEditingNote(note);
    setEditorApptId(note ? note.appointmentId || null : appointmentId || null);
    setEditorOpen(true);
  };

  if (!patientId) {
    return (
      <p className="text-sm text-center text-slate-400 italic py-6">
        {isAr ? "الموعد ده مش مربوط بمريض" : "This appointment has no patient on file"}
      </p>
    );
  }

  const capHint =
    maxDiscountPercent === null
      ? isAr ? "مفيش حد أقصى للخصم" : "No ceiling on your discounts"
      : isAr ? `أقصى خصم مسموح ليكي ${maxDiscountPercent}%` : `Your ceiling is ${maxDiscountPercent}%`;

  const chargeRow = (charge: Charge, dim = false) => {
    const note = noteForCharge(charge);
    const settled = charge.remaining <= 0.009;
    if (charge.approval) return approvalRow(charge, note, settled, dim);
    const companyLeft = charge.company ? money(charge.insurerPart - charge.insurerPaid) : 0;
    return (
      <div
        key={charge.id}
        className={`rounded-xl border px-3 py-2.5 ${dim ? "border-line bg-surface-subtle" : settled ? "border-line bg-surface" : "border-line-strong bg-surface shadow-sm"}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-800 truncate">{charge.description}</p>
            <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
              {charge.date}
              {note?.tooth && note.tooth !== "Gen" ? ` · ${isolateTeeth(teethLabel(note.tooth, numbering), numbering)}` : ""}
              {charge.branchName && <span className="ms-1 text-slate-500">· {charge.branchName}</span>}
            </p>
            {!charge.dentistName && (!settled || companyLeft > 0.009) && (
              <p className="mt-1 text-[11px] font-bold text-danger">
                {isAr ? "مفيش طبيب على العلاج ده — اختاره قبل ما تحصّل" : "No dentist on this treatment — choose one before taking money"}
              </p>
            )}
            {/* The insurer is a fact of the charge, not of the patient: say it on the row it belongs to. */}
            {charge.payerName && !charge.company && (
              <p className="mt-1 flex items-center gap-1.5 text-[11px] font-bold text-ink-body">
                <InsurerBadge name={charge.payerName} size={14} />
                <span className="truncate">
                  {isAr ? "على حساب" : "Charged to"} {charge.payerName}
                </span>
              </p>
            )}
          </div>
          <span className="text-sm font-black text-ink shrink-0">{charge.cost.toLocaleString()}</span>
        </div>

        {charge.discountAmount > 0 && (
          <p className="text-[11px] font-semibold text-slate-400 mt-1">
            {isAr ? "قبل الخصم" : "Was"} {charge.listPrice.toLocaleString()} · {isAr ? "خصم" : "discount"}{" "}
            {charge.discountAmount.toLocaleString()}
          </p>
        )}

        {/* The company's bill, not the patient's: who pays, how much, and whether it came in. */}
        {charge.company && (
          <div className="mt-1.5 space-y-1 text-[11px] font-bold">
            <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-ink-body">
              <span className="flex items-center gap-1.5">
                <InsurerBadge name={charge.payerName || ""} size={14} />
                <span>
                  {isAr ? `${charge.payerName} تدفع` : `${charge.payerName} pays`} {charge.insurerPart.toLocaleString()}
                </span>
              </span>
              <span className={`shrink-0 ${companyLeft > 0.009 ? "text-ink-muted" : "text-emerald-600"}`}>
                {companyLeft > 0.009 ? (isAr ? "مستني الشركة" : "Awaiting the company") : isAr ? "اتدفع" : "Paid"}
              </span>
            </p>
            <p className="flex items-center gap-1.5 text-ink-body">
              <User size={13} className="text-ink-muted" />
              {isAr ? "مفيش حاجة على المريض" : "Nothing for the patient to pay"}
              {charge.paid - charge.insurerPaid > 0.009 &&
                (isAr
                  ? ` · دفع ${money(charge.paid - charge.insurerPaid).toLocaleString()} وده رصيد ليه`
                  : ` · the ${money(charge.paid - charge.insurerPaid).toLocaleString()} they paid is their credit`)}
            </p>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 mt-2">
          {charge.company ? (
            <span />
          ) : settled ? (
            <span className="text-[11px] font-bold text-emerald-600">{isAr ? "مدفوع بالكامل" : "Paid in full"}</span>
          ) : (
            <span className="text-[11px] font-bold text-amber-600">
              {isAr ? "متبقي" : "Left"} {charge.remaining.toLocaleString()}
            </span>
          )}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Collecting opens the box on the balance card, which the Service half does not draw. */}
            {!settled && section !== "service" && (
              <button
                onClick={() => openCollect(charge.id)}
                className="text-[11px] font-bold rounded-full border border-line-strong px-3 py-1 flex items-center gap-1 hover:bg-surface-muted transition-colors"
              >
                <Banknote size={13} className="text-emerald-600" /> {isAr ? "تحصيل" : "Collect"}
              </button>
            )}
            {charge.mine && !charge.company && (
              <button
                onClick={() => openDiscount(charge.id)}
                className="text-[11px] font-bold rounded-full border border-line px-3 py-1 flex items-center gap-1 text-ink-muted hover:bg-surface-muted transition-colors"
              >
                <Tag size={13} className="text-pink-500" /> {isAr ? "خصم" : "Discount"}
              </button>
            )}
            {note && charge.mine && (
              <Protect permission="clinical.edit">
                <button
                  onClick={() => openEditor(note)}
                  title={isAr ? "تعديل الخدمة وسعرها" : "Edit the service and its price"}
                  className="text-[11px] font-bold rounded-full border border-line px-3 py-1 flex items-center gap-1 text-ink-muted hover:bg-surface-muted transition-colors"
                >
                  <Pencil size={13} className="text-violet-600" /> {isAr ? "تعديل" : "Edit"}
                </button>
              </Protect>
            )}
            {charge.mine && (
              <button
                onClick={() => handleDeleteCharge(charge)}
                title={isAr ? "حذف" : "Delete"}
                className="p-1.5 rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-100 transition-colors"
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        </div>

        {discountTarget === charge.id && discountBox}
      </div>
    );
  };

  /**
   * A treatment an insurance approval wrote. Its money is two bills on one row: the insurer's
   * approved part, which the clinic claims from the insurer, and the patient's share, which is
   * collected here. Only the share counts in the patient's figures. The price, dentist and the row
   * itself belong to the approval, so the changes are made on the Insurance tab.
   */
  const approvalRow = (charge: Charge, note: Note | undefined, settled: boolean, dim: boolean) => {
    const insurer = charge.payerName || (isAr ? "التأمين" : "Insurance");
    const share = money(charge.cost - charge.insurerPart);
    const insurerSettled = charge.insurerPaid >= charge.insurerPart - 0.009;
    // Cash the patient paid beyond their share: the insurer's part, taken from the wrong person.
    const overpaid = money(charge.paid - charge.insurerPaid - share);
    return (
      <div key={charge.id} className={`rounded-xl border px-3 py-2.5 ${dim ? "border-line bg-surface-subtle" : "border-line bg-surface"}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-800 truncate">{charge.description}</p>
            <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
              {charge.date}
              {note?.tooth && note.tooth !== "Gen" ? ` · ${isolateTeeth(teethLabel(note.tooth, numbering), numbering)}` : ""}
              {charge.branchName && <span className="ms-1 text-slate-500">· {charge.branchName}</span>}
            </p>
          </div>
          <span className="text-sm font-black text-ink shrink-0">{charge.cost.toLocaleString()}</span>
        </div>

        <div className="mt-2 space-y-1 text-[11px] font-bold">
          <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-ink-body">
            <span className="flex items-center gap-1.5">
              <InsurerBadge name={insurer} size={14} />
              <span>
                {isAr ? `${insurer} تدفع` : `${insurer} pays`} {charge.insurerPart.toLocaleString()}
              </span>
            </span>
            <span className={`shrink-0 ${insurerSettled ? "text-emerald-600" : "text-ink-muted"}`}>
              {insurerSettled ? (isAr ? "اتدفع" : "Paid") : isAr ? "مستني الشركة" : "Awaiting insurer"}
            </span>
          </p>
          <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-ink-body">
            <span className="flex items-center gap-1.5">
              <User size={13} className="text-ink-muted" />
              {share > 0.009 ? `${isAr ? "نصيب المريض" : "Patient share"} ${share.toLocaleString()}` : isAr ? "مفيش نصيب على المريض" : "No patient share"}
            </span>
            {share > 0.009 &&
              (settled ? (
                <span className="text-emerald-600">{isAr ? "اتدفع" : "Paid"}</span>
              ) : (
                <span className="text-amber-600">
                  {isAr ? "متبقي" : "Left"} {charge.remaining.toLocaleString()}
                </span>
              ))}
          </p>
          {charge.shareDiscount > 0 && (
            <p className="flex items-center gap-1.5 text-ink-muted">
              <Tag size={12} className="text-pink-500" />
              {isAr
                ? `خصم على نصيب المريض ${charge.shareDiscount.toLocaleString()} من ${fullShareOf(charge).toLocaleString()}`
                : `Share discount ${charge.shareDiscount.toLocaleString()} of ${fullShareOf(charge).toLocaleString()}`}
              {charge.shareDiscountReason ? ` · ${charge.shareDiscountReason}` : ""}
            </p>
          )}
        </div>

        {overpaid > 0.009 && (
          <p className="mt-1.5 flex items-start gap-1 text-[11px] font-bold text-amber-700">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            {isAr
              ? `المريض دفع ${overpaid.toLocaleString()} من نصيب ${insurer} — رجّعهاله أو امسح الدفعة من تبويب المالية في ملف المريض`
              : `The patient paid ${overpaid.toLocaleString()} of ${insurer}'s part — refund it, or delete that payment on the patient's Finance tab`}
          </p>
        )}

        {!charge.dentistName && !settled && (
          <p className="mt-1 text-[11px] font-bold text-danger">
            {isAr ? "مفيش طبيب على العلاج ده — اختاره قبل ما تحصّل" : "No dentist on this treatment — choose one before taking money"}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 mt-2">
          <span className="text-[11px] font-semibold text-ink-faint">
            {isAr ? "السعر والطبيب بيتعدلوا من تبويب التأمين" : "Price and dentist change on the Insurance tab"}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {charge.mine && charge.claimId && fullShareOf(charge) > 0.009 && (
              <Protect permission="clinical.edit">
                <button
                  onClick={() => (shareTarget === charge.id ? setShareTarget(null) : openShareDiscount(charge))}
                  className="text-[11px] font-bold rounded-full border border-line px-3 py-1 flex items-center gap-1 text-ink-muted hover:bg-surface-muted transition-colors"
                >
                  <Tag size={13} className="text-pink-500" /> {isAr ? "خصم على النصيب" : "Discount share"}
                </button>
              </Protect>
            )}
            {!settled && section !== "service" && (
              <button
                onClick={() => openCollect(charge.id)}
                className="text-[11px] font-bold rounded-full border border-line-strong px-3 py-1 flex items-center gap-1 shrink-0 hover:bg-surface-muted transition-colors"
              >
                <Banknote size={13} className="text-emerald-600" /> {isAr ? "تحصيل النصيب" : "Collect share"}
              </button>
            )}
          </div>
        </div>

        {shareTarget === charge.id && (
          <div className="mt-3 rounded-xl border border-pink-200 bg-pink-50/60 p-3 animate-in slide-in-from-top-2 duration-200">
            <div className="flex items-center gap-1.5 text-xs font-black text-slate-800 mb-2">
              <Tag size={14} className="text-pink-500" />
              {isAr
                ? `خصم على نصيب المريض (${fullShareOf(charge).toLocaleString()})`
                : `Discount the patient's share (${fullShareOf(charge).toLocaleString()})`}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex rounded-full border border-line overflow-hidden shrink-0 bg-surface">
                {(["fixed", "percent"] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setShareMode(m)}
                    className={`text-[11px] font-bold px-3 py-1.5 transition-colors ${shareMode === m ? "bg-ink-slab text-white" : "text-ink-muted hover:bg-surface-muted"}`}
                  >
                    {m === "percent" ? "%" : isAr ? "مبلغ" : "EGP"}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={0}
                value={shareValue}
                onChange={(e) => setShareValue(e.target.value ? Number(e.target.value) : "")}
                placeholder="0"
                className="flex-1 min-w-0 rounded-lg border border-line bg-surface px-3 py-2 text-sm font-black text-slate-800 outline-none focus:ring-2 focus:ring-pink-300"
              />
            </div>
            {discountSettings.reasons.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {discountSettings.reasons.map((reason) => (
                  <button
                    key={reason}
                    onClick={() => setShareReason(reason)}
                    className={`text-[11px] font-bold rounded-full px-3 py-1 border transition-colors ${
                      shareReason === reason ? "bg-ink-slab text-white border-ink-slab" : "border-line text-ink-muted hover:bg-surface-muted bg-surface"
                    }`}
                  >
                    {discountReasonLabel(reason, isAr)}
                  </button>
                ))}
              </div>
            ) : (
              <input
                value={shareReason}
                onChange={(e) => setShareReason(e.target.value)}
                placeholder={isAr ? "سبب الخصم" : "Reason for the discount"}
                className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-pink-300"
              />
            )}
            <p className="text-[10px] font-semibold text-slate-400 mt-2">
              {isAr
                ? "شركة التأمين بتدفع زي ما هي · السبب مطلوب · الطبيب المتعيّن من ١٦ نوفمبر بيشيل نسبته من الخصم"
                : "The insurer still pays its full part · a reason is required · a dentist assigned from 16 Nov shares it at their rate"}
            </p>
            <div className="flex gap-2 mt-3">
              <button
                disabled={shareBusy}
                onClick={() => void saveShareDiscount(charge)}
                className="flex-1 bg-ink-slab hover:bg-slate-800 text-white text-sm font-bold rounded-lg py-2 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {shareBusy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                {isAr ? "تطبيق" : "Apply"}
              </button>
              {charge.shareDiscount > 0 && (
                <button
                  disabled={shareBusy}
                  onClick={() => void saveShareDiscount(charge, true)}
                  className="text-sm font-bold text-danger border border-line rounded-lg px-3 bg-surface hover:bg-surface-muted transition-colors disabled:opacity-50"
                >
                  {isAr ? "شيل الخصم" : "Remove"}
                </button>
              )}
              <button
                onClick={() => setShareTarget(null)}
                className="text-sm font-bold text-ink-muted border border-line rounded-lg px-4 bg-surface hover:bg-surface-muted transition-colors"
              >
                {isAr ? "إلغاء" : "Cancel"}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const discountBox = (
    <div className="mt-3 rounded-xl border border-pink-200 bg-pink-50/60 p-3 animate-in slide-in-from-top-2 duration-200">
      <div className="flex items-center gap-1.5 text-xs font-black text-slate-800 mb-2">
        <Tag size={14} className="text-pink-500" />
        {discountTarget === "visit" ? (isAr ? "خصم على الزيارة كلها" : "Discount the whole visit") : isAr ? "خصم" : "Discount"}
      </div>

      <div className="flex items-center gap-2">
        <div className="flex rounded-full border border-line overflow-hidden shrink-0 bg-surface">
          {(["percent", "fixed"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setDiscountMode(m)}
              className={`text-[11px] font-bold px-3 py-1.5 transition-colors ${
                discountMode === m ? "bg-ink-slab text-white" : "text-ink-muted hover:bg-surface-muted"
              }`}
            >
              {m === "percent" ? "%" : isAr ? "مبلغ" : "EGP"}
            </button>
          ))}
        </div>
        <input
          type="number"
          value={discountValue}
          onChange={(e) => setDiscountValue(e.target.value ? Number(e.target.value) : "")}
          placeholder="0"
          className="flex-1 min-w-0 rounded-lg border border-line bg-surface px-3 py-2 text-sm font-black text-slate-800 outline-none focus:ring-2 focus:ring-pink-300"
        />
      </div>

      <div className="flex flex-wrap gap-1.5 mt-2">
        {discountSettings.reasons.map((reason) => (
          <button
            key={reason}
            onClick={() => setDiscountReason(reason)}
            className={`text-[11px] font-bold rounded-full px-3 py-1 border transition-colors ${
              discountReason === reason
                ? "bg-ink-slab text-white border-ink-slab"
                : "border-line text-ink-muted hover:bg-surface-muted bg-surface"
            }`}
          >
            {discountReasonLabel(reason, isAr)}
          </button>
        ))}
      </div>

      <p className="text-[10px] font-semibold text-slate-400 mt-2">
        {capHint} · {isAr ? "السبب مطلوب" : "a reason is required"}
      </p>

      <div className="flex gap-2 mt-3">
        <button
          disabled={discounting}
          onClick={handleDiscount}
          className="flex-1 bg-ink-slab hover:bg-slate-800 text-white text-sm font-bold rounded-lg py-2 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
        >
          {discounting ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
          {isAr ? "تطبيق" : "Apply"}
        </button>
        <button
          onClick={() => setDiscountTarget(null)}
          className="text-sm font-bold text-ink-muted border border-line rounded-lg px-4 bg-surface hover:bg-surface-muted transition-colors"
        >
          {isAr ? "إلغاء" : "Cancel"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {branchPicker}
      {/* Balance — the one figure she is asked for, and the two actions that change it */}
      {section !== "service" && (
      <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
        {section === "payment" ? (
          // The booking popup's Payment tab: the three figures side by side, for the whole account.
          <>
          <p className="mb-2 text-[12px] font-bold text-ink-muted">{isAr ? "حساب المريض كله — كل الزيارات" : "The patient's whole account — every visit"}</p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {[
              {
                label: isAr ? "إجمالي الخدمات" : "Total services",
                value: totalCost,
                note: totalDiscount > 0 ? `${isAr ? "بعد خصم" : "after"} ${totalDiscount.toLocaleString()} ${isAr ? "" : "discount"}`.trim() : "",
                tone: "text-ink",
              },
              { label: isAr ? "المدفوع" : "Paid", value: totalPaid, note: "", tone: "text-ink" },
              overpaidTotal > 0.009
                ? { label: isAr ? "دفع زيادة" : "Overpaid", value: overpaidTotal, note: isAr ? "العيادة مدينة للمريض بيها" : "The clinic owes the patient this", tone: "text-amber-700" }
                : { label: isAr ? "المتبقي" : "Remaining", value: remaining, note: "", tone: remaining > 0 ? "text-ink" : "text-ok" },
            ].map((tile, i) => (
              <div key={i} className={`rounded-xl border px-4 py-3 ${i === 2 ? "border-ink-slab" : "border-line"}`}>
                <p className="text-[11px] font-black uppercase tracking-widest text-ink-muted">{tile.label}</p>
                <p className={`mt-0.5 font-figure text-2xl font-semibold tabular-nums ${tile.tone}`}>
                  {tile.value.toLocaleString()}
                  <span className="ms-1 text-[11px] font-bold text-ink-faint">{isAr ? "ج.م" : "EGP"}</span>
                </p>
                {tile.note && <p className="text-[11px] font-semibold text-ink-faint">{tile.note}</p>}
              </div>
            ))}
          </div>
          </>
        ) : (
          <>
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-black text-ink-muted uppercase tracking-widest">
            {overpaidTotal > 0.009 ? (isAr ? "دفع زيادة" : "Overpaid") : isAr ? "المتبقي" : "Remaining"}
          </span>
          <span className={`text-3xl font-black tabular-nums ${overpaidTotal > 0.009 ? "text-amber-700" : remaining > 0 ? "text-ink" : "text-emerald-600"}`}>
            {(overpaidTotal > 0.009 ? overpaidTotal : remaining).toLocaleString()}
            <span className="text-[11px] font-bold text-slate-400 ms-1">EGP</span>
          </span>
        </div>
        <p className="text-[11px] font-semibold text-slate-400 mt-1">
          {isAr ? "الإجمالي" : "Total"} {totalCost.toLocaleString()}
          {totalDiscount > 0 ? ` · ${isAr ? "خصم" : "discount"} ${totalDiscount.toLocaleString()}` : ""} ·{" "}
          {isAr ? "المدفوع" : "paid"} {totalPaid.toLocaleString()}
        </p>
          </>
        )}

        {companyOwed.length > 0 && (
          <p className="mt-2 flex items-start gap-1.5 text-[11px] font-bold text-ink-body">
            <ShieldCheck size={13} className="mt-px shrink-0 text-ink-muted" />
            <span>
              {companyOwed
                .map(([name, owed]) => (isAr ? `${owed.toLocaleString()} على حساب ${name}` : `${owed.toLocaleString()} on ${name}'s account`))
                .join(isAr ? "، " : ", ")}
              {isAr
                ? " — مش على المريض، ومش محسوبة فوق. بتتحصل من المالية ← تبويب الشركة."
                : " — not the patient's, and not counted above. Collected on Finance → the company's tab."}
            </span>
          </p>
        )}

        {credit > 0.009 && (
          <p className="text-[11px] font-bold text-sky-600 mt-1.5">
            {isAr ? "رصيد غير مخصص" : "Unallocated credit"} {credit.toLocaleString()} EGP
          </p>
        )}

        <div className="flex gap-2 mt-3">
          <button
            onClick={() => (collectOpen ? setCollectOpen(false) : openCollect("all"))}
            className="flex-1 bg-ink-slab hover:bg-slate-800 text-white text-sm font-bold rounded-xl py-2.5 flex items-center justify-center gap-1.5 transition-colors shadow-sm"
          >
            <Banknote size={15} className="text-emerald-300" />
            {collectOpen ? (isAr ? "إغلاق" : "Close") : isAr ? "تحصيل دفعة" : "Collect payment"}
          </button>
          {ownVisitCharges.some((c) => c.mine) && (
            <button
              onClick={() => (discountTarget === "visit" ? setDiscountTarget(null) : openDiscount("visit"))}
              className="text-sm font-bold text-ink-body border border-line bg-surface hover:bg-surface-muted rounded-xl px-4 flex items-center gap-1.5 transition-colors"
            >
              <Tag size={15} className="text-pink-500" /> {isAr ? "خصم" : "Discount"}
            </button>
          )}
        </div>

        {discountTarget === "visit" && discountBox}

        {collectOpen && (
          <div className="mt-3 rounded-xl border border-line bg-surface-subtle p-3 animate-in slide-in-from-top-2 duration-200">
            <p className="text-[11px] font-bold text-ink-muted mb-2">
              {collectTarget === "general"
                ? isAr ? "دفعة عامة — من غير إجراء محدد" : "On account — not against a treatment"
                : collectTarget === "all"
                ? isAr ? "هيتوزع على المتبقي، الأقدم الأول" : "Spread over what is owed, oldest first"
                : `${isAr ? "على" : "Against"} ${chargeById.get(collectTarget)?.description || ""}`}
            </p>

            <div className="flex gap-2 items-center">
              <input
                type="number"
                value={collectAmount}
                onChange={(e) => setCollectAmount(e.target.value ? Number(e.target.value) : "")}
                placeholder="0"
                className="flex-1 min-w-0 rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-lg font-black text-slate-800 outline-none focus:ring-2 focus:ring-emerald-300"
              />
              <button
                disabled={collecting || !collectAmount}
                onClick={handleCollect}
                className="bg-ink-slab hover:bg-slate-800 text-white text-sm font-bold rounded-lg px-5 py-2.5 flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {collecting ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                {isAr ? "تأكيد" : "Confirm"}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 mt-2">
              {remaining > 0 && (
                <button
                  onClick={() => openCollect("all")}
                  className={`text-[11px] font-bold rounded-full px-3 py-1 border transition-colors ${
                    collectTarget === "all" ? "bg-ink-slab text-white border-ink-slab" : "bg-surface border-line text-ink-muted"
                  }`}
                >
                  {isAr ? "كل المتبقي" : "Everything owed"} {remaining.toLocaleString()}
                </button>
              )}
              <button
                onClick={() => openCollect("general")}
                className={`text-[11px] font-bold rounded-full px-3 py-1 border transition-colors ${
                  collectTarget === "general" ? "bg-ink-slab text-white border-ink-slab" : "bg-surface border-line text-ink-muted"
                }`}
              >
                {isAr ? "دفعة عامة" : "On account"}
              </button>
              {METHODS.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setCollectMethod(m.id)}
                  className={`text-[11px] font-bold rounded-full px-3 py-1 border transition-colors ${
                    collectMethod === m.id ? "bg-ink-slab text-white border-ink-slab" : "bg-surface border-line text-ink-muted"
                  }`}
                >
                  {isAr ? m.ar : m.en}
                </button>
              ))}
            </div>

            {allocationPlan.length > 1 && (
              <p className="text-[11px] font-semibold text-slate-500 mt-2">
                {isAr ? "هيتوزع:" : "Splits as:"}{" "}
                {allocationPlan.map((r) => `${r.charge.description} ${r.amount.toLocaleString()}`).join(" · ")}
              </p>
            )}
            {overflow > 0.009 && collectTarget !== "general" && (
              <p className="text-[11px] font-bold text-amber-600 mt-2 flex items-center gap-1">
                <AlertTriangle size={12} />
                {isAr
                  ? `أكبر من المتبقي بـ ${overflow.toLocaleString()} — سجّليها كدفعة عامة`
                  : `${overflow.toLocaleString()} more than is owed — record it on account`}
              </p>
            )}
          </div>
        )}
      </div>
      )}

      {/* Today's visit */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-black text-ink-muted uppercase tracking-widest">
            {patientWide ? (isAr ? "كل العلاجات" : "All treatments") : isAr ? "زيارة اليوم" : "This visit"}
          </h3>
          {onQuickPay && (
            <button
              onClick={() => onQuickPay(appointment.patientId, appointment.patientName)}
              className="text-[11px] font-bold text-ink-muted hover:text-ink-body transition-colors"
            >
              {isAr ? "شاشة الدفع" : "Payment window"}
            </button>
          )}
        </div>

        {ledgerLoading ? (
          <div className="flex justify-center p-4">
            <Loader2 className="animate-spin text-slate-300" size={22} />
          </div>
        ) : ownVisitCharges.length === 0 && unbilledNotes.length === 0 ? (
          <p className="text-sm text-center text-slate-400 italic py-3">
            {patientWide ? (isAr ? "مفيش علاجات متسجلة على المريض ده" : "No treatments on file for this patient") : isAr ? "مفيش خدمات على الزيارة دي" : "No treatments on this visit yet"}
          </p>
        ) : (
          <div className="space-y-2">
            {ownVisitCharges.map((c) => chargeRow(c))}
            {unbilledNotes.map((note) => (
              <div key={note.id} className="rounded-xl border border-dashed border-line-strong bg-surface-subtle px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800 truncate">{note.procedure || note.serviceName}</p>
                    <p className="text-[11px] font-bold text-amber-600 mt-0.5">{isAr ? "غير مفوتر" : "Not billed"}</p>
                  </div>
                  <button
                    onClick={() => openEditor(note)}
                    className="text-[11px] font-bold rounded-full border border-line-strong px-3 py-1 shrink-0 hover:bg-surface-muted transition-colors"
                  >
                    {isAr ? "افوترها" : "Bill it"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add a treatment — service and price, everything else in the full editor */}
      {section !== "payment" && (
      <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3">
        <div className="flex items-center gap-1.5 text-xs font-black text-slate-800 mb-2">
          <Plus size={14} className="text-emerald-600" /> {isAr ? "إضافة خدمة" : "Add a treatment"}
        </div>
        <div className="flex flex-col gap-2">
          {activeLists.length > 1 && (
            <label className="block">
            <span className="mb-1 block text-[11px] font-bold text-ink-muted">{isAr ? "الأسعار من" : "Prices from"}</span>
            <select
              value={procListId}
              onChange={(e) => pickList(e.target.value)}
              disabled={!canChangeList}
              title={canChangeList ? undefined : priceListLockHint(isAr)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm font-bold text-ink outline-none"
            >
              {activeLists.map((l) => {
                // The company behind the list, in the option itself. A list called "AXA" that no
                // insurer points at charges exactly like the clinic's own, and looked identical
                // here — so the case was recorded as private and vanished from AXA's report.
                const owner = payerForPriceList(payers, l.id);
                return (
                  <option key={l.id} value={l.id}>
                    {priceListLabel(l, isAr)}
                    {owner.id !== PRIVATE_PAYER_ID ? ` · ${owner.name}` : ""}
                  </option>
                );
              })}
            </select>
            </label>
          )}
          {insurerPayers.length > 0 && (
            <div>
              <span className="mb-1 block text-[11px] font-bold text-ink-muted">{isAr ? "مين بيدفع؟" : "Who pays?"}</span>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={isAr ? "مين بيدفع" : "Who pays"}>
                {([
                  { who: "patient" as const, on: !insurerPays, icon: <User size={16} />, label: isAr ? "المريض" : "Patient" },
                  {
                    who: "insurer" as const,
                    on: insurerPays,
                    icon: <ShieldCheck size={16} />,
                    label: (isAr ? "شركة التأمين" : "Insurance") + (insurerPays && insurerPayers.length === 1 ? ` · ${insurerName(procPayerId)}` : ""),
                  },
                ]).map((o) => (
                  <button
                    key={o.who}
                    type="button"
                    role="radio"
                    aria-checked={o.on}
                    onClick={() => chooseWhoPays(o.who)}
                    className={`flex h-11 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-bold transition-colors ${
                      o.on ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink-body hover:border-ink"
                    }`}
                  >
                    {o.icon}
                    <span className="truncate">{o.label}</span>
                  </button>
                ))}
              </div>
              {/* Which company, only when there is more than one to choose from. */}
              {insurerPays && insurerPayers.length > 1 && (
                <select
                  value={procPayerId}
                  onChange={(e) => pickPayer(e.target.value)}
                  aria-label={isAr ? "شركة التأمين" : "Insurance company"}
                  className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm font-bold text-ink outline-none"
                >
                  {insurerPayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {isAr ? p.nameAr || p.name : p.name}
                    </option>
                  ))}
                </select>
              )}
              {chargeWithoutApproval && (
                <p role="status" className="mt-2 flex items-start gap-2 rounded-lg border border-accent/40 bg-accent-tint px-3 py-2 text-xs font-semibold text-accent-ink">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <span>
                    {isAr
                      ? `الزيارة دي مش مربوطة بموافقة من ${insurerName(procPayerId)}. الشركة غالبًا مش هتدفع من غير موافقة — ارفعها من تبويب التأمين، أو خلّي المريض يدفع.`
                      : `This visit is not linked to a ${insurerName(procPayerId)} approval. The company usually won't pay without one — upload it on the Insurance tab, or charge the patient.`}
                  </span>
                </p>
              )}
            </div>
          )}
          <ServiceCombobox
            priceListId={procListId}
            services={offeredServices}
            value={procName}
            onChange={(val: string, svc: any) => {
              setProcName(svc ? serviceDisplayName(svc, isAr) : val);
              if (svc) setProcCost(resolveListPrice(svc, procListId));
            }}
            valueKey="name"
            allowFreeText
            placeholder={isAr ? "اكتب أو اختار الخدمة..." : "Type or pick a treatment..."}
            language={language}
            className="w-full text-sm py-2 font-bold border border-line rounded-lg bg-surface"
          />
          {section === "service" && (
            <div>
              <TeethChartSelector
                selected={procTeeth}
                onToggle={(code) => setProcTeeth((prev) => (prev.includes(code) ? prev.filter((t) => t !== code) : [...prev, code]))}
                onSetSelected={setProcTeeth}
                teethData={teethData}
                treatments={treatments}
                isAr={isAr}
                narrow={false}
                patientId={patientId}
              />
              <p className="mt-1.5 text-xs font-semibold text-ink-body">
                {procTeeth.length
                  ? `${isAr ? "الأسنان:" : "Teeth:"} ${isolateTeeth(toothListLabel(procTeeth, numbering), numbering)}`
                  : isAr ? "من غير أسنان = علاج عام" : "No teeth picked = a general treatment"}
                {procTeeth.length > 0 && (
                  <button type="button" onClick={() => setProcTeeth([])} className="ms-3 text-xs font-bold text-ink-muted underline hover:text-ink">
                    {isAr ? "امسح" : "Clear"}
                  </button>
                )}
              </p>
              {procTeeth.length > 0 && stagedMode({ pricingMode: quickPricingMode }) !== "flat" && (
                <p className="mt-1 text-xs font-bold text-ink-muted">
                  {stagedMode({ pricingMode: quickPricingMode }) === "per_arch"
                    ? isAr ? "السعر تحت للفك الواحد" : "The price below is per jaw"
                    : isAr ? "السعر تحت للسنة الواحدة" : "The price below is per tooth"}
                </p>
              )}
            </div>
          )}
          <div className="flex gap-2">
            <input
              type="number"
              value={procCost}
              onChange={(e) => setProcCost(e.target.value ? Number(e.target.value) : "")}
              placeholder="0"
              className="flex-1 min-w-0 rounded-lg border border-line bg-surface px-3 py-2 text-sm font-black text-slate-800 outline-none focus:ring-2 focus:ring-emerald-300"
            />
            <button
              disabled={addingProcedure || !procName.trim() || quickNeedsPrice}
              onClick={handleQuickAdd}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-lg px-4 flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {addingProcedure ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              {isAr ? "إضافة" : "Add"}
            </button>
            <button
              onClick={() => openEditor(null)}
              title={isAr ? "أسنان، خصم، حالة، صور" : "Teeth, discount, status, photos"}
              className="text-sm font-bold text-ink-body border border-line bg-surface hover:bg-surface-muted rounded-lg px-3 transition-colors"
            >
              {isAr ? "تفاصيل" : "More"}
            </button>
          </div>
          {section === "service" && procTeeth.length > 0 && procCost !== "" && (() => {
            const pricing = { cost: Number(procCost) || 0, addToLedger: true, teeth: procTeeth, pricingMode: quickPricingMode };
            const units = stagedUnits(pricing);
            return (
              <p className="text-sm font-bold text-ink tabular-nums">
                {units > 1
                  ? `${Number(procCost).toLocaleString("en-US")} × ${units} = ${stagedLineTotal(pricing).toLocaleString("en-US")} ${isAr ? "ج.م" : "EGP"}`
                  : `${isAr ? "الإجمالي" : "Total"} ${stagedLineTotal(pricing).toLocaleString("en-US")} ${isAr ? "ج.م" : "EGP"}`}
              </p>
            );
          })()}
          {quickNeedsPrice && <p className="text-[11px] font-semibold text-amber-700">{quickNeedsPriceText}</p>}
        </div>
      </div>
      )}

      {/* Earlier visits */}
      {/* On the Payment tab too: the figures above cover every visit, so what they add up must be visible here. */}
      {olderCharges.length > 0 && (
        <div>
          <button
            onClick={() => setShowOlder((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-black text-ink-muted uppercase tracking-widest py-2"
          >
            <span className="flex items-center gap-1.5">
              <History size={14} className="text-violet-500" />
              {isAr ? "زيارات سابقة" : "Earlier visits"} ({olderCharges.length})
              {money(olderCharges.reduce((t, c) => t + c.remaining, 0)) > 0 && (
                <span className="normal-case tracking-normal text-amber-700">
                  · {isAr ? "عليه" : "owed"} {money(olderCharges.reduce((t, c) => t + c.remaining, 0)).toLocaleString()}
                </span>
              )}
            </span>
            <ChevronDown size={16} className={`transition-transform ${showOlder ? "rotate-180" : ""}`} />
          </button>
          {showOlder && (
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1 animate-in slide-in-from-top-2 duration-200">
              {olderCharges.map((c) => chargeRow(c, true))}
            </div>
          )}
        </div>
      )}

      {/* Insurance approvals are not listed here; the Insurance tab owns them. */}
      {approvalCharges.length > 0 && (
        <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-faint px-1">
          <ShieldCheck size={12} />
          {isAr
            ? `${approvalCharges.length} علاج على التأمين (${approvalInsurers.join("، ")}) في تبويب التأمين`
            : `${approvalCharges.length} insurance treatment${approvalCharges.length === 1 ? "" : "s"} (${approvalInsurers.join(", ")}) on the Insurance tab`}
          {approvalShareOwed > 0 && (
            <span className="text-amber-700">
              · {isAr ? "نصيب المريض المتبقي" : "patient share owed"} {approvalShareOwed.toLocaleString()}
            </span>
          )}
        </p>
      )}

      <ReceiptSheet
        state={receiptSheet}
        onClose={() => setReceiptSheet(null)}
        patientId={String(patientId || "")}
        patientName={String(appointment?.patientName || "")}
        ar={isAr}
        currencyLabel={isAr ? "ج.م" : "EGP"}
        orthoOn={hasFeature(clinic, "orthoPlans")}
      />

      {pickingReceipt && receipts.length > 0 && patientId && (
        <PrintReceiptPicker
          ar={isAr}
          currencyLabel={isAr ? "ج.م" : "EGP"}
          choices={receipts}
          initiallyTicked={preTickedPayments(receipts, localYmd())}
          today={localYmd()}
          onPrint={printPicked}
          onClose={() => setPickingReceipt(false)}
        />
      )}

      {/* Receipts */}
      {payments.length > 0 && section !== "service" && (
        <div>
          <div className="flex items-center gap-2">
          <button
            onClick={() => setShowReceipts((v) => !v)}
            className="min-w-0 flex-1 flex items-center justify-between text-xs font-black text-ink-muted uppercase tracking-widest py-2"
          >
            <span className="flex items-center gap-1.5">
              <Receipt size={14} className="text-amber-500" />
              {isAr ? "الإيصالات" : "Receipts"} ({payments.length})
            </span>
            <ChevronDown size={16} className={`transition-transform ${showReceipts ? "rotate-180" : ""}`} />
          </button>
          {receipts.length > 0 && patientId && (
            <button
              type="button"
              onClick={() => setPickingReceipt(true)}
              className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-black text-ink transition hover:bg-surface-muted"
            >
              <Printer size={14} className="text-ink-muted" />
              {isAr ? "طباعة إيصال" : "Print receipt"}
            </button>
          )}
          </div>
          {showReceipts && (
            <div className="space-y-1 max-h-[300px] overflow-y-auto pr-1 animate-in slide-in-from-top-2 duration-200">
              {payments.map((p) => (
                <div key={p.id} className="py-2 border-b border-slate-100 last:border-b-0">
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-700 truncate">
                      {p.procedureId ? chargeById.get(p.procedureId)?.description || p.description : isAr ? "دفعة عامة" : "On account"}
                    </p>
                    <p className="text-[11px] font-semibold text-slate-400">
                      {p.date} · {p.method}
                      {p.branchName && <span className="ms-1 text-slate-500">· {p.branchName}</span>}
                    </p>
                    {printedNumbersOf(printedMarks, p.id).length > 0 && (
                      <p className="mt-1">
                        <PaymentPrintedChip numbers={printedNumbersOf(printedMarks, p.id)} ar={isAr} />
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-black text-emerald-600">
                      +{p.amount.toLocaleString()}
                    </span>
                    {p.mine && <Protect permission="finance.edit">
                      <button
                        type="button"
                        title={isAr ? "تعديل المدفوع" : "Edit what was paid"}
                        aria-label={isAr ? "تعديل المدفوع" : "Edit what was paid"}
                        onClick={() => (editPaymentId === p.id ? setEditPaymentId(null) : openPaymentEdit(p))}
                        className="p-1.5 text-violet-600 hover:bg-violet-50 rounded-lg transition-colors"
                      >
                        <Pencil size={14} />
                      </button>
                    </Protect>}
                    <button
                      type="button"
                      title={isAr ? "طباعة الإيصال" : "Print receipt"}
                      disabled={printingId === p.id}
                      onClick={() => void printReceipt(p.id)}
                      className="p-1.5 text-slate-400 hover:text-ink hover:bg-surface-muted rounded-lg transition-colors disabled:opacity-50"
                    >
                      {printingId === p.id ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                    </button>
                  </div>
                </div>
                {editPaymentId === p.id && (
                  <div className="mt-2 rounded-xl border border-violet-200 bg-violet-50/60 p-3 space-y-2 animate-in slide-in-from-top-2 duration-200">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <label className="block">
                        <span className="text-[11px] font-bold text-ink-muted">{isAr ? "المبلغ" : "Amount"}</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          value={editPayAmount}
                          onChange={(e) => setEditPayAmount(e.target.value ? Number(e.target.value) : "")}
                          className="mt-0.5 w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-sm font-bold text-ink outline-none focus:border-ink font-figure"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-ink-muted">{isAr ? "طريقة الدفع" : "Method"}</span>
                        <select
                          value={editPayMethod}
                          onChange={(e) => setEditPayMethod(e.target.value)}
                          className="mt-0.5 w-full h-10 rounded-lg border border-line-strong bg-surface px-2 text-sm font-bold text-ink outline-none focus:border-ink"
                        >
                          {METHODS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {isAr ? m.ar : m.en}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-ink-muted">{isAr ? "التاريخ" : "Date"}</span>
                        <input
                          type="date"
                          value={editPayDate}
                          onChange={(e) => setEditPayDate(e.target.value)}
                          className="mt-0.5 w-full h-10 rounded-lg border border-line-strong bg-surface px-2 text-sm font-bold text-ink outline-none focus:border-ink"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingPayment}
                        onClick={() => void savePaymentEdit(p)}
                        className="h-9 rounded-lg bg-ink-slab px-4 text-sm font-bold text-white disabled:opacity-50 flex items-center gap-1.5"
                      >
                        {savingPayment ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                        {isAr ? "حفظ" : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditPaymentId(null)}
                        className="h-9 rounded-lg border border-line-strong px-4 text-sm font-bold text-ink-body"
                      >
                        {isAr ? "إلغاء" : "Cancel"}
                      </button>
                    </div>
                  </div>
                )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {editorOpen && (
        <ServiceEditorDrawer
          isOpen={editorOpen}
          inline={false}
          // This tab lives inside the booking popup (z-[200]); the editor has to open above it.
          layerClass="z-[260]"
          onClose={() => {
            setEditorOpen(false);
            setEditingNote(null);
            setEditorApptId(null);
          }}
          patientId={patientId}
          patientName={appointment?.patientName || ""}
          appointmentId={editorApptId}
          branchId={appointment?.branchId || null}
          initialNote={editingNote}
          servicesList={services}
          teethData={teethData}
          treatments={treatments}
          doctors={doctors}
          onSaved={() => {
            setEditorOpen(false);
            setEditingNote(null);
            setEditorApptId(null);
          }}
        />
      )}
    </div>
  );
}
