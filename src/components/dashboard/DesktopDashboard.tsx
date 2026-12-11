"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { 
    Calendar, Plus, ChevronRight, ChevronLeft, Wallet, User, Clock, Check,
    Loader2, Edit, Printer, UserX, MessageCircle, Pill, Receipt,
    X, Save, Trash2, ChevronDown, Bell, UserPlus, AlertCircle, Building2, ScanLine
} from "lucide-react";
import ApprovalReadSheet from "@/components/insurance/ApprovalReadSheet";
import NoApprovalTag from "@/components/appointments/NoApprovalTag";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { hasInsurers } from "@/lib/payers";
import { isAnyUnlocked } from "@/lib/featureCatalog";
import { db, auth } from "@/lib/firebase";
import { 
    collection, query, where, getDocs, orderBy, 
    doc, updateDoc, deleteDoc, onSnapshot, limit, addDoc, serverTimestamp, getDoc, arrayUnion
} from "firebase/firestore";
import PatientHistoryDrawer from "@/components/appointments/PatientHistoryDrawer";
import StarRating from "@/components/StarRating";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useUI } from "@/context/UIContext";
import BookingModal, { type BookingEditSnapshot } from "@/components/BookingModal";
import WeeklyScheduleView from "@/components/dashboard/WeeklyScheduleView";
import RoomScheduleView from "@/components/dashboard/RoomScheduleView";
import ScheduleListView from "@/components/dashboard/ScheduleListView";
import {
  parseApptTimeToMinutes,
  normalizeDateKey,
  saveBooking,
  normalizeTimeKey,
  updateBookingTime,
} from "@/lib/bookingService";
import NewPatientModal from "@/components/NewPatientModal";
import PageHeader, { headerButtonPrimary, headerButtonGhost } from "@/components/dashboard/PageHeader";
import CallsTodayCard from "@/components/calls/CallsTodayCard";
import HomeViewTabs from "@/components/dashboard/HomeViewTabs";
import QuickPaymentModal from "@/components/QuickPaymentModal";
import AppointmentSidePanel from "@/components/appointments/AppointmentSidePanel";
import AppointmentAvatarPanel from "@/components/appointments/AppointmentAvatarPanel";
import AppointmentStagePicker from "@/components/appointments/AppointmentStagePicker";
import PrescriptionPrintFinderModal from "@/components/PrescriptionPrintFinderModal";
import WaitingMoodPicker from "@/components/appointments/WaitingMoodPicker";
import DeleteAppointmentDialog from "@/components/appointments/DeleteAppointmentDialog";
import ServiceCombobox from "@/components/shared/ServiceCombobox";
import ServiceEditorDrawer from "@/components/clinical-notes/ServiceEditorDrawer";
import { logActivity } from "@/lib/logger";
import { MoneyApiError, deleteAppointment } from "@/lib/moneyApi";
import { isDentistStaff } from "@/lib/staffRoles";
import { GENERAL_DOCTOR_VALUE, doctorCardLabel, generalDoctorLabel, pickerValueFromDoctorField } from "@/lib/generalDentist";
import { parseClinicSchedule, dayBoundsCovering, visitStartInDay, type ClinicScheduleConfig } from "@/lib/clinicSchedule";
import { weekDaysFrom } from "@/lib/weekSchedule";
import InsurerBadge from "@/components/shared/InsurerBadge";
import type { ClaimLink } from "@/lib/insurance/appointments";
import { holdsPermission, isFullAccessRole } from "@/lib/permissions";
import DiscountsWaitingCard from "@/components/dashboard/DiscountsWaitingCard";
import { useClinic } from "@/context/ClinicContext";
import { hasFeature } from "@/lib/subscriptions";
import { rowInScope } from "@/lib/branchAccess";
import { useActiveBranch, ALL_BRANCHES } from "@/lib/useActiveBranch";
import BranchSelector from "@/components/shared/BranchSelector";
import type { OwnerAlertKey } from "@/types/whatsapp";
import { sendPatientAppointmentWhatsApp } from "@/lib/sendPatientAppointmentWhatsAppClient";
import { prescriptionPayloadToPdfBlob } from "@/lib/prescriptionPdfHtml";
import {
  buildPrescriptionPayloadFromRecord,
  normalizeRxItemsFromRecord,
  openPrescriptionPdf,
  prescriptionCreatedMs,
} from "@/lib/prescriptionRecord";
import { printPatientReceipt } from "@/lib/printPatientReceipt";
import ReceptionSummonPanel from "@/components/summon/ReceptionSummonPanel";
import { getAppointmentStatusStyles } from "@/lib/appointmentStages";
import {
  cardTiming, detailOrder, historyByPatient, medicalAlert, moneyByAppointment, planDetails, timeRange,
  type PatientHistory, type VisitMoney,
} from "@/lib/scheduleCard";
import ScheduleCardDetails, { AlertBadge, ChairProgress } from "@/components/dashboard/ScheduleCardDetails";
import XrayCodeField from "@/components/patients/XrayCodeField";
import UserClockWidget from "@/components/dashboard/UserClockWidget";
import { currentClinicId, getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { normalizeOrthoDays } from "@/lib/ortho/orthoDays";
import { orthoVisitFields, orthoVisitTag } from "@/lib/ortho/visitTag";
import OrthoVisitTag from "@/components/appointments/OrthoVisitTag";
import { syncClaimLineFromAppointment } from "@/lib/insurance/appointmentSync";
function getLocalDateKey(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
}

function getWelcomeName(name?: string): string {
  if (!name) return "";
  const parts = name.split(" ").filter(Boolean);
  if (parts.length > 1) {
    const firstLower = parts[0].toLowerCase().replace(/\.$/, ""); // remove trailing dot
    if (["dr", "د", "دكتور", "doctor", "prof", "أستاذ", "استاذ"].includes(firstLower)) {
      return `${parts[0]} ${parts[1]}`;
    }
  }
  return parts[0] || "";
}



type DashboardAppointment = {
  id: string;
  patientId?: string;
  patientName?: string;
  treatment?: string;
  doctor?: string;
  date?: string;
  time?: string;
  duration?: number;
  status?: string;
  waitingMood?: string | null;
  clinicalNoteId?: string | null;
  serviceId?: string | null;
  serviceName?: string | null;
  cost?: number;
  listPrice?: number;
  discountMode?: string;
  discountPercent?: number;
  discountFixed?: number;
  discountAmount?: number;
  notes?: string;
};

/**
 * What the booking editor needs from a dashboard card.
 *
 * Built field by field, this used to leave out the dentist's id, the branch, the room and the
 * insurance link — and the editor saves what it was given, so editing a visit from its card could
 * quietly clear its room or detach it from the approval it was booked against.
 */
function editSnapshotOf(apt: DashboardAppointment): BookingEditSnapshot {
  const raw = apt as DashboardAppointment & {
    doctorId?: string | null;
    branchId?: string | null;
    roomId?: string | null;
    claimId?: string | null;
    claimLine?: number | null;
    claimLinks?: unknown;
    patientKind?: string | null;
    workKind?: string | null;
    payerId?: string | null;
    visitType?: unknown;
    orthoEmergency?: unknown;
  };
  return {
    patientKind: raw.patientKind ?? null, workKind: raw.workKind ?? null, payerId: raw.payerId,
    // The ortho visit fields, so the pop-up opens with "Ortho visit" on for an ortho appointment.
    ...orthoVisitFields({ ortho: orthoVisitTag(raw) !== null, emergency: orthoVisitTag(raw) === "emergency" }),
    id: apt.id, patientId: String(apt.patientId), patientName: apt.patientName!,
    treatment: apt.treatment!, doctor: apt.doctor!, doctorId: raw.doctorId ?? null, date: apt.date!,
    time: apt.time!, duration: apt.duration!, clinicalNoteId: apt.clinicalNoteId ?? null,
    branchId: raw.branchId ?? null, roomId: raw.roomId ?? null,
    claimId: raw.claimId ?? null, claimLine: raw.claimLine ?? null, claimLinks: raw.claimLinks,
    cost: apt.cost!,
    listPrice: apt.listPrice ?? undefined, discountMode: apt.discountMode ?? undefined,
    discountPercent: apt.discountPercent ?? undefined, discountFixed: apt.discountFixed ?? undefined,
    discountAmount: apt.discountAmount ?? undefined, notes: apt.notes!, status: apt.status || "Scheduled",
  };
}

export default function DesktopDashboard() {
  const { language, isRTL, t } = useLanguage();
  const { user } = useAuth();
  const { showToast, confirm, appointmentEditorMode, appointmentPanelMode, setAppointmentPanelMode } = useUI();
  const router = useRouter();
  const { isAdmin, role, clinic } = useClinic();
  const [readApproval, setReadApproval] = useState(false);
  // The same gate the finance pages use. The week view prints money above each day, and a
  // receptionist without the finance permission should not read the clinic's week in pounds.
  const canSeeMoney = isAdmin || holdsPermission(role, user?.permissions, "access.finance");
  // A dentist reaches this calendar from their menu now (it is the only calendar). The clinic's
  // takings for the day are not theirs to read unless they hold the finance permission.
  const hideIncome = role === "Dentist" && !canSeeMoney;

  const [allAppointments, setAllAppointments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [viewMode, setViewMode] = useState<'day' | 'week'>('day');
  /**
   * How a single day is drawn: one timeline, a column per room (offered only when rooms exist), a
   * column per dentist, or a plain list. The week view has one layout of its own.
   */
  const [dayLayout, setDayLayout] = useState<"timeline" | "rooms" | "doctors" | "list">("timeline");
  
  const [patientsList, setPatientsList] = useState<any[]>([]);
  const [doctorsList, setDoctorsList] = useState<any[]>([]);
  const [servicesList, setServicesList] = useState<any[]>([]); // NEW: Added services state
  

  // Modal State
  const [activeModal, setActiveModal] = useState<'patient' | 'booking' | 'payment' | null>(null);
  const [pendingCheckoutPayload, setPendingCheckoutPayload] = useState<any | null>(null);
  const [paymentPatient, setPaymentPatient] = useState<{id: string, name: string} | null>(null);
  const [preSelectedTime, setPreSelectedTime] = useState<string>("");
  const [preSelectedPatient, setPreSelectedPatient] = useState<{ id: string; name: string } | null>(null);
  const [preSelectedDoctor, setPreSelectedDoctor] = useState<string>("");
  // A booking started from an empty room slot: that room, and the branch it belongs to.
  const [preSelectedRoomId, setPreSelectedRoomId] = useState<string>("");
  const [preSelectedRoomBranchId, setPreSelectedRoomBranchId] = useState<string>("");
  const [showDelayPrompt, setShowDelayPrompt] = useState(false);
  const [delayedAppointmentData, setDelayedAppointmentData] = useState<any>(null);
  
  const [historyDrawerPatientId, setHistoryDrawerPatientId] = useState("");
  const [historyDrawerPatientName, setHistoryDrawerPatientName] = useState("");
  const [config, setConfig] = useState<ClinicScheduleConfig>({
    startHour: 9,
    startMinute: 0,
    endHour: 21,
    endMinute: 0,
    slotDuration: 30,
    offDays: [],
    // Placeholder until the clinic's own settings load.
    isConfigured: false,
  });
  const [selectedAppointment, setSelectedAppointment] = useState<DashboardAppointment | null>(null);
  const [appointmentToEdit, setAppointmentToEdit] = useState<BookingEditSnapshot | null>(null);
  /** Which tab the booking popup opens on: the card's Pay button asks for Payment. */
  const [bookingTab, setBookingTab] = useState<"appointment" | "service" | "payment" | "insurance">("appointment");
  /** The popup opened as Quick Pay: pick a patient, pay what they owe, no booking. */
  /** The approved service the patient file's Book button asked for; cleared when the popup closes. */
  const [preSelectedClaimLine, setPreSelectedClaimLine] = useState<ClaimLink | null>(null);
  // /?book=<patientId>&claim=<claimId>&line=<n> — the patient file's Insurance tab booking one
  // approved service. Read once, then the address is cleared so refresh/back does not reopen it.
  // Read from window, not useSearchParams: the hook would need a Suspense boundary on the home page.
  const bookRequest = useRef<{ patientId: string; claim: ClaimLink | null } | null>(null);
  const [bookRequestTick, setBookRequestTick] = useState(0);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const patientId = q.get("book");
    if (!patientId) return;
    const claimId = q.get("claim") || "";
    const line = Number(q.get("line"));
    bookRequest.current = { patientId, claim: claimId && Number.isInteger(line) && line >= 0 ? { claimId, claimLine: line } : null };
    setBookRequestTick((n) => n + 1);
    router.replace(window.location.pathname);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const req = bookRequest.current;
    if (!req || patientsList.length === 0) return;
    bookRequest.current = null;
    const open = (name: string) => {
      setSelectedAppointment(null);
      setAppointmentToEdit(null);
      setPreSelectedTime("");
      setPreSelectedDoctor("");
      setPreSelectedPatient({ id: req.patientId, name });
      setPreSelectedClaimLine(req.claim);
      setBookingTab(req.claim ? "insurance" : "appointment");
      setActiveModal("booking");
    };
    const known = patientsList.find((p) => String(p.id) === req.patientId);
    if (known) {
      open(String(known.name || ""));
      return;
    }
    // Past the picker's first 2,500 names: read the one patient.
    getDoc(getClinicDoc("patients", req.patientId))
      .then((snap) => {
        if (snap.exists()) open(String(snap.data().name || ""));
      })
      .catch((err) => console.error("Book from patient file: patient read failed", err));
  }, [patientsList, bookRequestTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (activeModal !== "booking") setPreSelectedClaimLine(null);
  }, [activeModal]);
  const openReadApproval = () => setReadApproval(true);
  /** The paper found or registered this patient: book them, the popup open on the visit. */
  const bookFromApproval = (p: { id: string; name: string }) => {
    setReadApproval(false);
    setAppointmentToEdit(null);
    setPreSelectedPatient(p);
    setBookingTab("appointment");
    setActiveModal("booking");
  };
  const [scheduleViewDate, setScheduleViewDate] = useState(getLocalDateKey);
  // Where this desk is working today. Shared with booking below, so an appointment created from
  // the dashboard is stamped with the branch whose schedule you were looking at.
  const {
    branches,
    allowedBranches,
    canChooseAll,
    activeBranchId,
    setActiveBranchId,
    scopeBranchId,
    matches: branchMatches,
  } = useActiveBranch();
  const scheduleDateInputRef = useRef<HTMLInputElement>(null);
  const lastTapRef = useRef<{ time: number; id: string } | null>(null);
  const [printingRxPatientId, setPrintingRxPatientId] = useState<string | null>(null);
  const [printingReceiptPatientId, setPrintingReceiptPatientId] = useState<string | null>(null);
  const [prescriptionFinderOpen, setPrescriptionFinderOpen] = useState(false);


  // Inline editor state
  const [inlineEdit, setInlineEdit] = useState<Record<string, any>>({});

  const [inlineSaving, setInlineSaving] = useState(false);
  const [patientLedger, setPatientLedger] = useState<any[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  // Inline payment state
  const [showInlinePayment, setShowInlinePayment] = useState(false);
  const [unpaidProcedures, setUnpaidProcedures] = useState<any[]>([]);
  const [selectedProcedure, setSelectedProcedure] = useState<any>(null);
  const [inlinePayAmount, setInlinePayAmount] = useState<number | "">("");
  const [inlinePayLoading, setInlinePayLoading] = useState(false);
  const [unpaidLoading, setUnpaidLoading] = useState(false);

  const [dailyIncome, setDailyIncome] = useState<number | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(false);

  // Fetch Daily Income (Cash-basis)
  useEffect(() => {
    if (hideIncome) return;
    const today = getLocalDateKey();
    const q = query(
      getClinicCollection("ledger"),
      where("date", "==", today)
    );
    const unsub = onSnapshot(q, (snap) => {
      let income = 0;
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (!rowInScope(d, scopeBranchId)) return; // only the branch on screen
        const typ = String(d.type || "");
        
        let val = 0;
        if (typ === "expense") val = Number(d.cost ?? d.amount ?? 0) || 0;
        else val = Number(d.paid ?? d.amount ?? 0) || 0;

        if (typ === "procedure") return; // Ignore procedures
        if (val <= 0) return; // Ignore zero value transactions

        if (typ !== "expense") {
          income += val;
        }
      });
      setDailyIncome(income);
    });
    return () => unsub();
  }, [hideIncome, scopeBranchId]);

  /**
   * What each visit on the schedule came to, for the DAY ON SCREEN.
   *
   * The income listener above is pinned to today, which is right for "what came in today" and
   * wrong for a card on Thursday's schedule — so this is its own listener, keyed to the day being
   * viewed. One bounded read of that day's ledger, grouped by appointment.
   */
  const [visitMoney, setVisitMoney] = useState<Map<string, VisitMoney>>(new Map());
  const [patientHistory, setPatientHistory] = useState<Map<string, PatientHistory>>(new Map());
  /** The clinic's insurers, for the "No approval" tag on a card (components/appointments/NoApprovalTag). */
  const { payers } = usePricingPolicy();
  /** "Read an approval" sits where Quick Pay was; it needs the insurance add-on, and an insurer
      set up — with none there is no approval to read. */
  const insuranceOn = !!clinic && isAnyUnlocked(clinic, "insurance") && hasInsurers(payers);

  const fireOwnerWhatsAppAlert = async (alertKey: OwnerAlertKey, message: string) => {
    try {
      const u = auth.currentUser;
      if (!u) return;
      const idToken = await u.getIdToken();
      await fetch("/api/whatsapp/owner-alert", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ alertKey, message, clinicId: currentClinicId() }),
      });
    } catch (e) {
      console.warn("Owner WhatsApp alert", e);
    }
  };

  useEffect(() => {
    if (!scheduleViewDate) return;
    // The week view marks its cards from the same map, so in week mode the whole week's treatment
    // rows are read — seven days, not one — and the day view keeps its single-day query.
    const days = viewMode === "week" ? weekDaysFrom(scheduleViewDate) : [scheduleViewDate];
    const unsub = onSnapshot(
      query(getClinicCollection("ledger"), where("date", ">=", days[0]), where("date", "<=", days[days.length - 1])),
      (snap) => setVisitMoney(moneyByAppointment(snap.docs.map((d) => d.data() as Record<string, unknown>).filter((r) => rowInScope(r, scopeBranchId)))),
      () => setVisitMoney(new Map()),
    );
    return () => unsub();
  }, [scheduleViewDate, viewMode, scopeBranchId]);

  /**
   * What the clinic already knows about each patient on the day being viewed: what they still owe
   * from earlier visits, how often they have been, and when they were last in.
   *
   * One read of those patients' treatment rows — `in` takes 30 ids, so a busy day is a few chunks,
   * not a read per card. Keyed on the SORTED id list rather than the appointments array, so a
   * status change on one card does not tear the listeners down and read everything again.
   */
  const dayPatientKey = useMemo(
    () =>
      Array.from(
        new Set(
          allAppointments
            // In week mode the whole week is on screen, so every patient on it gets a history —
            // the "owes from before" mark on a week card comes from the same read.
            .filter((a) => a.patientId && (viewMode === "week" || a.date === scheduleViewDate))
            .map((a) => String(a.patientId)),
        ),
      )
        .sort()
        .join(","),
    [allAppointments, scheduleViewDate, viewMode],
  );

  useEffect(() => {
    const ids = dayPatientKey ? dayPatientKey.split(",") : [];
    if (ids.length === 0) {
      setPatientHistory(new Map());
      return;
    }
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
    const rowsByChunk = new Map<number, Record<string, unknown>[]>();
    // "Before" means before the day on screen — or, on the week view, before the week on screen,
    // so a visit earlier in the same week is not counted as old debt on Thursday's card.
    const beforeDate = viewMode === "week" ? weekDaysFrom(scheduleViewDate)[0] : scheduleViewDate;
    const recompute = () =>
      setPatientHistory(historyByPatient(Array.from(rowsByChunk.values()).flat(), beforeDate));
    const unsubs = chunks.map((chunk, i) =>
      onSnapshot(
        query(getClinicCollection("ledger"), where("patientId", "in", chunk)),
        (snap) => {
          rowsByChunk.set(i, snap.docs.map((d) => d.data() as Record<string, unknown>));
          recompute();
        },
        () => {
          rowsByChunk.set(i, []);
          recompute();
        },
      ),
    );
    return () => unsubs.forEach((u) => u());
  }, [dayPatientKey, scheduleViewDate, viewMode]);

  // 1. Clock Timer
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  // Fetch ledger entries when selected appointment changes
  useEffect(() => {
    if (!selectedAppointment?.patientId) {
      setPatientLedger([]);
      return;
    }
    setLedgerLoading(true);
    const q = query(
      getClinicCollection("ledger"),
      where("patientId", "==", selectedAppointment.patientId)
    );
    const unsub = onSnapshot(q, (snap) => {
      const records = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      // Client-side sort by createdAt descending
      records.sort((a: any, b: any) => {
        const tA = a.createdAt?.toMillis?.() || 0;
        const tB = b.createdAt?.toMillis?.() || 0;
        return tB - tA;
      });
      setPatientLedger(records);
      setLedgerLoading(false);
    }, (error) => {
      console.error("Ledger query error:", error);
      setLedgerLoading(false);
    });
    return () => unsub();
  }, [selectedAppointment?.patientId]);

  // Initialize inline edit form when appointment is selected
  useEffect(() => {
    if (selectedAppointment) {
      setInlineEdit({
        patientName: selectedAppointment.patientName || '',
        treatment: selectedAppointment.treatment || '',
        doctor: selectedAppointment.doctor || '',
        date: selectedAppointment.date || '',
        time: selectedAppointment.time || '',
        duration: selectedAppointment.duration || 30,
        status: selectedAppointment.status || 'Scheduled',
        cost: selectedAppointment.cost || 0,
        serviceId: selectedAppointment.serviceId || '',
        serviceName: selectedAppointment.serviceName || '',
      });
    }
  }, [selectedAppointment?.id]);

  const hasUnsavedChanges = useMemo(() => {
    if (!selectedAppointment) return false;
    // Not 'notes': the visit note is signed lines saved one at a time (VisitNoteLines). Comparing it
    // here read a line added from the phone as an unsaved edit, and "Save" then wiped that line.
    const fields = ['patientName', 'treatment', 'doctor', 'date', 'time', 'duration', 'status', 'cost', 'serviceId'];
    for (const key of fields) {
      let oldVal = (selectedAppointment as any)[key];
      let newVal = inlineEdit[key];
      if (oldVal == null) oldVal = '';
      if (newVal == null) newVal = '';
      if (String(oldVal) !== String(newVal)) return true;
    }
    return false;
  }, [selectedAppointment, inlineEdit]);

  const saveInlineEdit = async (): Promise<boolean> => {
    if (!selectedAppointment) return false;
    if (inlineEdit.status === "Delayed" && selectedAppointment.status !== "Delayed") {
      setDelayedAppointmentData({ ...inlineEdit, id: selectedAppointment.id });
      setShowDelayPrompt(true);
      return false;
    }
    setInlineSaving(true);
    try {
      const updatePayload: any = {
        patientName: inlineEdit.patientName,
        treatment: inlineEdit.treatment,
        doctor: inlineEdit.doctor,
        date: inlineEdit.date,
        time: inlineEdit.time,
        duration: Number(inlineEdit.duration) || 30,
        status: inlineEdit.status,
        cost: Number(inlineEdit.cost) || 0,
        serviceId: inlineEdit.serviceId || null,
        serviceName: inlineEdit.serviceName || null,
        modifiedBy: user?.name || 'System',
        updatedAt: serverTimestamp(),
      };
      
      Object.keys(updatePayload).forEach(key => {
        if (updatePayload[key] === undefined) delete updatePayload[key];
      });

      await updateDoc(getClinicDoc("appointments", selectedAppointment.id), updatePayload);
      void syncClaimLineFromAppointment(currentClinicId(), { ...selectedAppointment, status: inlineEdit.status });
      showToast(language === 'ar' ? 'تم الحفظ' : 'Saved!', 'success');
      return true;
    } catch (e) {
      console.error(e);
      showToast(language === 'ar' ? 'خطأ' : 'Error saving', 'error');
      return false;
    } finally {
      setInlineSaving(false);
    }
  };

  const handleSelectAppointmentWrapper = async (apt: DashboardAppointment | null, time?: string, date?: string) => {
    if (hasUnsavedChanges && selectedAppointment && apt?.id !== selectedAppointment.id) {
      const wantToSave = await confirm(
        language === "ar" 
          ? "لديك تغييرات غير محفوظة. هل تريد حفظها قبل المتابعة؟" 
          : "You have unsaved changes. Do you want to save them before proceeding?",
        { confirmLabel: language === "ar" ? "حفظ" : "Save", cancelLabel: language === "ar" ? "تجاهل" : "Discard" }
      );
      if (wantToSave) {
        const success = await saveInlineEdit();
        if (!success) return; // if save failed or hit delay prompt, abort switch
      }
    }
    setSelectedAppointment(apt);
    if (!apt && (time || date)) {
      setAppointmentToEdit(null);
      if (time) setPreSelectedTime(time);
      if (date) setScheduleViewDate(date);
      setPreSelectedPatient(null);
      setPreSelectedDoctor("");
      setActiveModal("booking");
    }
  };

  // Fetch only appointments for the current view date (or week range) to prevent severe performance degradation
  // and browser freezes when saving.
  useEffect(() => {
    setLoading(true);
    
    let q;
    if (viewMode === 'day') {
      const viewKey = normalizeDateKey(scheduleViewDate) || scheduleViewDate;
      q = query(getClinicCollection("appointments"), where("date", "==", viewKey));
    } else {
      // The same seven days the week grid draws, from the same function, so the query and the
      // columns can never disagree about which days are "this week".
      const days = weekDaysFrom(scheduleViewDate);
      q = query(
        getClinicCollection("appointments"),
        where("date", ">=", days[0]),
        where("date", "<=", days[6])
      );
    }

    const unsubAppts = onSnapshot(
      q,
      (snap) => {
        setAllAppointments(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
      },
      (err) => {
        console.warn("Dashboard appointments listener failed:", err);
        setLoading(false);
      }
    );
    return () => unsubAppts();
  }, [scheduleViewDate, viewMode]);

  const appointments = useMemo(() => {
    // Branch first: a receptionist at one desk should not be reading the names of people booked
    // across town. `branchMatches` passes everything through when the clinic has no branches, and
    // always passes rows booked before branches existed, which carry no branchId to judge.
    const inBranch = allAppointments.filter((a) => branchMatches(a.branchId));
    if (viewMode === 'day') {
      const viewKey = normalizeDateKey(scheduleViewDate) || scheduleViewDate;
      return inBranch
        .filter((a) => normalizeDateKey(a.date) === viewKey)
        .sort((a, b) => normalizeTimeKey(a.time).localeCompare(normalizeTimeKey(b.time)));
    } else {
      return inBranch.sort((a, b) => normalizeTimeKey(a.time).localeCompare(normalizeTimeKey(b.time)));
    }
  }, [allAppointments, scheduleViewDate, viewMode, branchMatches]);

  // 2. Live lists (patients, doctors, services) so dashboard actions sync without refresh.
  useEffect(() => {
    const unsubPatients = onSnapshot(
      // Feeds the booking picker, which filters by name in the browser. Capped like the
      // patients screen's own name search, so it cannot grow into an unbounded read.
      query(getClinicCollection("patients"), orderBy("name"), limit(2500)),
      // Allergies and history ride along for the medical-alert badge on the cards. Without them
      // `medicalAlert()` had nothing to read and the badge never appeared, on any card.
      (snap) => setPatientsList(snap.docs.map((d) => ({
        id: d.id,
        name: d.data().name,
        phone: d.data().phone,
        allergies: d.data().allergies,
        medicalHistory: d.data().medicalHistory,
        // The x-ray machine's name for the patient, shown and edited on each card.
        xrayCode: d.data().xrayCode,
      })))
    );
    const unsubDoctors = onSnapshot(getClinicCollection("staff"), (snap) => {
      setDoctorsList(
        snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as { id: string; name?: string; role?: string; isDentist?: boolean }))
          .filter((s) => isDentistStaff(s))
          // doesOrtho / orthoDays: the booking pop-up's ortho visit (its dentists and days).
          .map((s) => ({ id: s.id, name: s.name as string, doesOrtho: (s as { doesOrtho?: unknown }).doesOrtho === true, orthoDays: normalizeOrthoDays((s as { orthoDays?: unknown }).orthoDays) }))
      );
    });
    const unsubServices = onSnapshot(
      getClinicCollection("services"),
      (snap) => setServicesList(snap.docs.map((d) => ({ id: d.id, name: d.data().name, nameAr: d.data().nameAr, price: d.data().price, /* the per-list overrides — without them an insurer's tariff can never reach this screen */ prices: d.data().prices, category: d.data().category, icon: d.data().icon, /* which list owns it, if one does — the menu filter hides it everywhere else */ listId: d.data().listId, /* per tooth / flat / per arch — without it every treatment multiplies by the teeth picked */ pricingMode: d.data().pricingMode })))
    );
    return () => {
      unsubPatients();
      unsubDoctors();
      unsubServices();
    };
  }, []);

  useEffect(() => {
    const unsub = onSnapshot(getClinicDoc("settings", "clinic_info"), (snap) => {
      if (snap.exists()) setConfig(parseClinicSchedule(snap.data() as Record<string, unknown>));
    });
    return () => unsub();
  }, []);


  const summaryStats = useMemo(() => {
    let confirmed = 0, delayed = 0, canceled = 0, checkedIn = 0, inChair = 0, checkingOut = 0, completed = 0, unconfirmed = 0, rescheduled = 0;
    appointments.forEach(app => {
      const s = app.status?.toLowerCase();
      if (s === 'confirmed') confirmed++;
      else if (s === 'delayed') delayed++;
      else if (s === 'canceled' || s === 'cancelled') canceled++;
      else if (s === 'checked in') checkedIn++;
      else if (s === 'in chair') inChair++;
      else if (s === 'checking out') checkingOut++;
      else if (s === 'completed') completed++;
      // A "Rescheduled" marker is kept visible on its original day on purpose (so the slot doesn't
      // look like it was never booked), but it is not a real visit anymore — the catch-all
      // "unconfirmed" bucket exists to flag bookings that still need action, and this one doesn't.
      else if (s === 'rescheduled') rescheduled++;
      else unconfirmed++;
    });
    return { confirmed, delayed, canceled, checkedIn, inChair, checkingOut, completed, unconfirmed, rescheduled };
  }, [appointments]);

  // "Appointments today" and the status breakdown should count real visits, not a moved-away
  // booking's leftover marker — otherwise a reschedule inflates today's count right after the
  // whole point was to make the schedule honest about what's actually happening.
  const activeAppointmentsCount = appointments.length - summaryStats.rescheduled;

  const handleSaveBooking = async (data: any) => {
    await executeSaveBooking(data);
  };

  /**
   * A new booking confirmed from the popup's Payment tab: saved with its services, and the popup
   * stays open on the saved visit's Payment tab so the money is taken at once.
   */
  const handleSaveBookingAndStay = async (data: any) => {
    try {
      const saved = await saveBooking(
        data,
        { uid: user?.uid || "", name: user?.name || "System", role: user?.role || "", language: language as "en" | "ar" },
        async (key: string, msg: string) => {
          void fireOwnerWhatsAppAlert(key as OwnerAlertKey, msg);
        },
      );
      setAppointmentToEdit({
        id: saved.appointmentId,
        patientId: saved.patientId,
        patientName: String(data.patientName || ""),
        treatment: String(data.treatment || ""),
        doctor: String(data.doctor || ""),
        doctorId: data.doctorId ?? null,
        date: String(data.date || ""),
        time: String(data.time || ""),
        duration: Number(data.duration) || 30,
        clinicalNoteId: null,
        branchId: data.branchId ?? null,
        roomId: data.roomId ?? null,
        claimId: data.claimId ?? null,
        claimLine: data.claimLine ?? null,
        claimLinks: data.claimLinks,
        cost: Number(data.cost) || 0,
        notes: String(data.notes || ""),
        status: String(data.status || "Scheduled"),
        patientKind: data.patientKind ?? null,
        workKind: data.workKind ?? null,
        payerId: data.payerId,
        ...orthoVisitFields({ ortho: data.orthoVisit === true, emergency: data.orthoEmergency === true }),
      } as BookingEditSnapshot);
      setBookingTab("payment");
      showToast(language === "ar" ? "الحجز اتسجّل — حصّل من هنا" : "Booked — take the payment here", "success");
    } catch (error) {
      console.error("Booking save error:", error);
      showToast(language === "ar" ? "حدث خطأ" : "Error saving appointment", "error");
    }
  };

  /**
   * The same write as a deliberate save, minus the two things that end the interaction: it does
   * not close the panel and it does not toast. The booking panel autosaves an appointment that
   * already exists while it stays open, so a person is still looking at the form they just
   * changed; closing it under them, or stacking a toast every few seconds, is not a save — it is
   * an interruption. Failure still speaks up, because that one they have to know about.
   */
  const handleAutosaveBooking = async (data: Parameters<typeof saveBooking>[0]) => {
    await saveBooking(
      data,
      {
        uid: user?.uid || "",
        name: user?.name || "System",
        role: user?.role || "",
        language: language as "en" | "ar",
      },
      async (key: string, msg: string) => {
        void fireOwnerWhatsAppAlert(key as OwnerAlertKey, msg);
      }
    );
  };

  const executeSaveBooking = async (data: any) => {
    try {
      await saveBooking(
        data,
        {
          uid: user?.uid || "",
          name: user?.name || "System",
          role: user?.role || "",
          language: language as "en" | "ar",
        },
        async (key: string, msg: string) => {
          // This calls the global function defined outside, wait it's inside `DashboardContent`? Let me pass the alert sender.
          // Wait, `fireOwnerWhatsAppAlert` is defined locally in the component!
          void fireOwnerWhatsAppAlert(key as OwnerAlertKey, msg);
        }
      );
      setAppointmentToEdit(null);
      setActiveModal(null);
      setPreSelectedRoomId("");
      setPreSelectedRoomBranchId("");
      showToast(language === "ar" ? "تم الحفظ بنجاح" : "Saved Successfully", "success");
    } catch (error) {
      console.error("Booking save error:", error);
      showToast(language === "ar" ? "حدث خطأ" : "Error saving appointment", "error");
    }
  };



  const handleWaitingMoodChange = async (id: string, waitingMood: string) => {
    try {
      await updateDoc(getClinicDoc("appointments", id), {
        waitingMood,
        updatedAt: serverTimestamp(),
      });
      setAllAppointments((prev) =>
        prev.map((a) => (a.id === id ? { ...a, waitingMood } : a))
      );
      setSelectedAppointment((prev) =>
        prev?.id === id ? { ...prev, waitingMood } : prev
      );
    } catch (error) {
      console.error(error);
      showToast(language === "ar" ? "تعذّر تحديث المزاج" : "Could not update mood", "error");
    }
  };

  const handleStatusChange = async (id: string, nextStatus: string) => {
    const appt = allAppointments.find((a) => a.id === id);
    if (!appt) return;
    const prevStatus = appt.status || "Scheduled";
    if (prevStatus === nextStatus) return;



    try {
      const updatePayload: any = {
        status: nextStatus,
        modifiedBy: user?.name || "System",
        updatedAt: serverTimestamp(),
        ...(nextStatus === "Checked In" && !appt.waitingMood ? { waitingMood: "neutral" } : {}),
        statusHistory: arrayUnion({
          status: nextStatus,
          timestamp: new Date(),
          modifiedBy: user?.name || "System",
        })
      };

      if (nextStatus === "Checked In" && prevStatus !== "Checked In" && !appt.checkInTime) {
        updatePayload.checkInTime = serverTimestamp();
      }
      if ((nextStatus === "Checking Out" || nextStatus === "Completed") && prevStatus !== nextStatus && !appt.checkOutTime) {
        updatePayload.checkOutTime = serverTimestamp();
      }

      await updateDoc(getClinicDoc("appointments", id), updatePayload);
      // A finished visit for an insurance service marks that service done on its approval.
      void syncClaimLineFromAppointment(currentClinicId(), { ...appt, status: nextStatus });

      // The flow alerts. Same keys the booking service sends; the server maps them to the catalogue.
      if (nextStatus === "No Show") {
        void fireOwnerWhatsAppAlert("appointment_no_show" as OwnerAlertKey, `No-show: ${appt.patientName || ""} — ${appt.time || ""} — ${appt.doctor || ""}`);
      }
      if (nextStatus === "Cancelled" && String(appt.date || "") === new Intl.DateTimeFormat("en-CA").format(new Date())) {
        void fireOwnerWhatsAppAlert("appointment_same_day_cancel" as OwnerAlertKey, `Cancelled today: ${appt.patientName || ""} — ${appt.time || ""} — ${appt.doctor || ""}`);
      }

      // Cancelling is the one status change the patient has to hear about — everything else is
      // clinic-side bookkeeping, but a cancelled patient is still expecting to be seen. It lives
      // here rather than in bookingService because a cancellation is a status change on the
      // appointment, not a deletion of it, so it never passed through the booking helpers that
      // send the "booked" and "moved" messages.
      if (nextStatus === "Cancelled" && prevStatus !== "Cancelled" && appt.patientId) {
        void sendPatientAppointmentWhatsApp({
          template: "cancel",
          patientId: String(appt.patientId),
          date: String(appt.date || ""),
          time: String(appt.time || ""),
          doctor: String(appt.doctor || ""),
          patientName: appt.patientName,
        });
      }

      if (nextStatus === "Checked In" && prevStatus !== "Checked In") {
        await addDoc(getClinicCollection("attendance"), {
          patientId: appt.patientId,
          patientName: appt.patientName,
          appointmentId: id,
          checkInTime: serverTimestamp(),
          doctor: appt.doctor,
          status: "waiting",
        });
      }
      setAllAppointments((prev) =>
        prev.map((a) =>
          a.id === id
            ? {
                ...a,
                status: nextStatus,
                ...(nextStatus === "Checked In" && !a.waitingMood ? { waitingMood: "neutral" } : {}),
                checkInTime: updatePayload.checkInTime ? new Date() : a.checkInTime,
                checkOutTime: updatePayload.checkOutTime ? new Date() : a.checkOutTime,
              }
            : a
        )
      );
      setSelectedAppointment((prev) =>
        prev?.id === id
          ? {
              ...prev,
              status: nextStatus,
              ...(nextStatus === "Checked In" && !prev.waitingMood ? { waitingMood: "neutral" } : {}),
            }
          : prev
      );
      showToast(language === "ar" ? "تم تحديث المرحلة" : "Stage updated", "success");
    } catch (error) {
      console.error(error);
      showToast(language === "ar" ? "حدث خطأ" : "Error", "error");
    }
  };

  const handleRatingChange = async (appointmentId: string, newRating: number) => {
    try {
      await updateDoc(getClinicDoc("appointments", appointmentId), { rating: newRating });
      showToast(language === "ar" ? "تم حفظ التقييم" : "Rating saved", "success");
    } catch (e) {
      console.error("Error saving rating", e);
      showToast(language === "ar" ? "حدث خطأ" : "Error", "error");
    }
  };

  /** A card opened from the room, dentist or list view: the popup or the side panel, as everywhere. */
  const openFromColumns = (apt: DashboardAppointment) => {
    if (appointmentEditorMode === "modal") {
      setAppointmentToEdit(editSnapshotOf(apt));
      setActiveModal("booking");
    } else {
      void handleSelectAppointmentWrapper(apt);
    }
  };

  /**
   * A card dropped in another dentist's column on the doctors view. Changing who treats the
   * patient is not the same act as moving a time, so it asks first; the save goes through the
   * normal booking path, which tells the patient if the time moved.
   */
  const moveToDentist = async (apt: DashboardAppointment, doctor: { id: string; name: string } | null, date: string, droppedTime: string) => {
    // A drop is a clock position ("21:30"); asked and saved in the clinic's 12-hour form.
    const time = normalizeTimeKey(droppedTime);
    const who = doctor ? doctor.name : generalDoctorLabel(language);
    const ok = await confirm(
      language === "ar" ? `تنقل زيارة ${apt.patientName || ""} لـ ${who} الساعة ${time}؟` : `Move ${apt.patientName || "this visit"} to ${who} at ${time}?`,
      { title: language === "ar" ? "تغيير الطبيب" : "Change dentist", confirmLabel: language === "ar" ? "انقل" : "Move" },
    );
    if (!ok) return;
    try {
      await handleAutosaveBooking({
        ...(apt as unknown as Parameters<typeof saveBooking>[0]),
        existingAppointmentId: apt.id,
        date,
        time,
        doctor: doctor ? doctor.name : "",
        // Sent explicitly: spreading the visit would carry the previous dentist's id with the new name.
        doctorId: doctor ? doctor.id : null,
      } as Parameters<typeof saveBooking>[0]);
      showToast(language === "ar" ? "اتنقلت" : "Moved", "success");
    } catch (error) {
      console.error("Move to dentist failed", error);
      showToast(error instanceof MoneyApiError ? error.message : language === "ar" ? "مقدرناش ننقلها" : "Could not move that visit", "error");
    }
  };

  /**
   * Deleting a visit asks what happens to the treatments recorded on it (keep them in the
   * patient's history, or delete them too while nothing is paid) — see DeleteAppointmentDialog.
   * Every entry point (the calendar card, the booking popup, the side panel) opens it.
   */
  const [pendingDelete, setPendingDelete] = useState<{ id: string; patientName?: string } | null>(null);
  const handleDeleteAppointment = async (e: React.MouseEvent | null | string, id?: string) => {
    const appointmentId = typeof e === 'string' ? e : id;
    if (typeof e !== 'string' && e?.stopPropagation) e.stopPropagation();
    if (!appointmentId) return;
    const appt = allAppointments.find((a) => a.id === appointmentId);
    setPendingDelete({ id: appointmentId, patientName: appt?.patientName });
  };

  const performDelete = async (servicesAction: "keep" | "delete") => {
    if (!pendingDelete) return;
    const appointmentId = pendingDelete.id;
    try {
      const result = await deleteAppointment(appointmentId, servicesAction);
      setPendingDelete(null);
      setAllAppointments((prev) => prev.filter((appt) => appt.id !== appointmentId));
      showToast(
        result.detachedNotes > 0
          ? language === "ar"
            ? `تم حذف الموعد، واتحفظ ${result.detachedNotes} علاج في سجل المريض`
            : `Appointment deleted; ${result.detachedNotes} treatment(s) kept in the patient's record`
          : language === "ar" ? "تم الحذف" : "Deleted",
        "success"
      );
      if (selectedAppointment?.id === appointmentId) {
        setSelectedAppointment(null);
      }
      if (appointmentToEdit?.id === appointmentId) {
        setAppointmentToEdit(null);
        setActiveModal(null);
      }
    } catch (error) {
      // A refused delete must say so; swallowing it looked like nothing had happened at all.
      console.error(error);
      showToast(
        error instanceof MoneyApiError
          ? error.message
          : language === "ar" ? "حدث خطأ أثناء الحذف" : "Could not delete that appointment",
        "error"
      );
    }
  };


  const handlePrintReceipt = async (
    e: React.MouseEvent,
    appt: { patientId?: string; patientName?: string }
  ) => {
    e.stopPropagation();
    const patientId = appt.patientId ? String(appt.patientId) : "";
    if (!patientId) {
      showToast(language === "ar" ? "معرّف المريض غير متوفر" : "Patient ID missing", "error");
      return;
    }

    setPrintingReceiptPatientId(patientId);
    try {
      const result = await printPatientReceipt(patientId, {
        fallbackName: appt.patientName,
        language: language === "ar" ? "ar" : "en",
        orthoOn: hasFeature(clinic, "orthoPlans"),
      });
      if (!result.ok) {
        showToast(result.message, result.reason === "no_records" ? "info" : "error");
        return;
      }
      showToast(
        language === "ar" ? "جاري فتح الإيصال للطباعة" : "Opening receipt to print",
        "success"
      );
    } catch (err) {
      console.error(err);
      showToast(
        language === "ar"
          ? "تعذّر طباعة الإيصال. حاول مرة أخرى."
          : "Could not print receipt. Please try again.",
        "error"
      );
    } finally {
      setPrintingReceiptPatientId(null);
    }
  };

  const handlePrintLastPrescription = async (
    e: React.MouseEvent,
    appt: { patientId?: string; patientName?: string }
  ) => {
    e.stopPropagation();
    const patientId = appt.patientId ? String(appt.patientId) : "";
    if (!patientId) {
      showToast(language === "ar" ? "معرّف المريض غير متوفر" : "Patient ID missing", "error");
      return;
    }

    setPrintingRxPatientId(patientId);
    try {
      const prescSnap = await getDocs(
        query(getClinicCollection("prescriptions"), where("patientId", "==", patientId), limit(50))
      );
      const records = prescSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as Record<string, unknown> & { id: string }))
        .sort((a, b) => prescriptionCreatedMs(b) - prescriptionCreatedMs(a));

      const latest = records[0];
      if (!latest) {
        showToast(
          language === "ar"
            ? "لا توجد وصفة محفوظة لهذا المريض"
            : "No saved prescription for this patient",
          "error"
        );
        return;
      }

      const rxItems = normalizeRxItemsFromRecord(latest.drugs);
      if (rxItems.length === 0) {
        showToast(
          language === "ar" ? "الوصفة الأخيرة لا تحتوي على أدوية" : "Last prescription has no medications",
          "error"
        );
        return;
      }

      const [patientSnap, clinicSnap] = await Promise.all([
        getDoc(getClinicDoc("patients", patientId)),
        getDoc(getClinicDoc("settings", "clinic_info")),
      ]);
      const patient = patientSnap.exists()
        ? (patientSnap.data() as { name?: string; dateOfBirth?: string; age?: string | number; gender?: string })
        : { name: appt.patientName || "Patient" };
      const clinicInfo = clinicSnap.exists() ? clinicSnap.data() : {};

      const payload = buildPrescriptionPayloadFromRecord(latest, patient, clinicInfo);
      const blob = await prescriptionPayloadToPdfBlob(payload);
      openPrescriptionPdf(blob, `Prescription-${patientId.slice(0, 8)}.pdf`);
      showToast(language === "ar" ? "جاري فتح الوصفة للطباعة" : "Opening prescription to print", "success");
    } catch (err) {
      console.error(err);
      showToast(
        language === "ar" ? "تعذّر طباعة الوصفة" : "Could not print prescription",
        "error"
      );
    } finally {
      setPrintingRxPatientId(null);
    }
  };

  // (Removed handleEditAppointment as it is dead code and contained buggy sync logic)

  const formatTime = (ts: any) => {
      if (!ts) return "";
      const date = ts.toDate ? ts.toDate() : new Date(ts);
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return language === 'ar' ? "صباح الخير" : "Good Morning";
    return language === 'ar' ? "مساء الخير" : "Good Evening";
  }, [language]);

  const isScheduleToday = scheduleViewDate === getLocalDateKey();
  /**
   * Whether the right-hand column has anything to hold. Three things can fill it, and the column
   * has to stay open for all of them, not just a selected appointment:
   *   - an appointment is selected (the editor or the assistant is showing it)
   *   - the assistant is the chosen panel, which stays available with nothing selected precisely
   *     so it can be asked to find something
   *   - a booking is being made in drawer mode, which renders the form in this column
   * Anything else and it closes, handing the width to the schedule.
   */
  const sidePanelOpen =
    !!selectedAppointment ||
    (appointmentPanelMode === "avatar" && activeModal !== "booking") ||
    (activeModal === "booking" && appointmentEditorMode === "drawer");


  const summaryHeading = useMemo(() => {
    if (isScheduleToday) {
      return language === "ar" ? "ملخص اليوم" : "Daily Summary";
    }
    const d = new Date(`${scheduleViewDate}T12:00:00`);
    const formatted = d.toLocaleDateString(language === "ar" ? "ar-EG" : "en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    return language === "ar" ? `ملخص ${formatted}` : `Summary · ${formatted}`;
  }, [isScheduleToday, scheduleViewDate, language]);

  const scheduleDateSubtitle = useMemo(() => {
    const d = new Date(`${scheduleViewDate}T12:00:00`);
    return d.toLocaleDateString(language === "ar" ? "ar-EG" : "en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }, [scheduleViewDate, language]);

  return (
    // No `font-sans` on the root: it overrode the layout's face (Cairo in Arabic) for the whole dashboard with the system font.
    <div className={`min-h-full lg:min-h-0 lg:h-full relative overflow-hidden pb-24 lg:pb-0 text-ink-slab lg:text-white ${isRTL ? 'text-right' : 'text-left'}`}>
      <div className="relative z-10 w-full max-w-[1920px] mx-auto p-4 md:p-6 md:pt-8 lg:p-4 lg:pt-3 space-y-3 md:space-y-4 lg:space-y-3 animate-in fade-in slide-in-from-bottom-4 duration-500 lg:h-full lg:flex lg:flex-col">
        {/* The desk is height-locked, so this is the compact strip: one line, and the clock
        moves up into the eyebrow where a subtitle would normally go. Hidden in full-screen
        schedule mode, which deliberately has no chrome at all. */}
        {!isFullScreen && (
          <PageHeader
            compact
            title={
              <>
                <span className="font-light">{language === 'ar' ? 'أهلاً بك،' : 'Welcome in,'}</span>{" "}
                {getWelcomeName(user?.name)}
              </>
            }
            eyebrow={
              <span className="inline-flex items-center gap-2">
                <span className="inline-flex items-center gap-1"><Calendar size={12} /> {currentTime.toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                <span className="inline-block w-1 h-1 rounded-full bg-white/30" />
                <span className="inline-flex items-center gap-1"><Clock size={12} /> {currentTime.toLocaleTimeString(language === 'ar' ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}</span>
              </span>
            }
          >
            <HomeViewTabs />
            <button onClick={() => setActiveModal('patient')} className={headerButtonPrimary}>
              <Plus size={17} strokeWidth={3} className="shrink-0" />
              <span className="hidden xl:inline whitespace-nowrap">{language === 'ar' ? 'مريض جديد' : 'New Patient'}</span>
            </button>
            {insuranceOn && (
              <button onClick={openReadApproval} className={headerButtonGhost}>
                <ScanLine size={17} strokeWidth={2.5} className="shrink-0" />
                <span className="hidden xl:inline whitespace-nowrap">{language === 'ar' ? 'اقرأ موافقة' : 'Read approval'}</span>
              </button>
            )}
          </PageHeader>
        )}

        {/* Discounts above someone's limit, waiting for the Owner or an Admin (W7); nothing when none wait. */}
        {!isFullScreen && isFullAccessRole(user?.role) && <DiscountsWaitingCard />}

        {/* === DESKTOP: Compact Command Bar (greeting + stats + actions in one strip) === */}
        {!isFullScreen && (
          <div className="hidden lg:flex items-center gap-3 shrink-0 py-1">

            {/* Stat strip. The greeting and the two quick actions that used to open this row are
                in the layout's black band now — see the <PageHeader> below. This page is locked
                to the viewport height, so the header there is the compact one-line form. */}
            <div className="flex items-center gap-2 flex-1 min-w-0 justify-end">
              <div className="flex items-center gap-2 min-w-0 bg-surface rounded-2xl border border-slate-100 shadow-sm px-4 py-2">

                {/* Daily Income */}
                <div className="flex flex-col justify-center px-2 shrink-0">
                  <span className="text-[12px] font-bold uppercase tracking-wider text-slate-500 leading-none">{language === 'ar' ? 'دخل اليوم' : 'Income'}</span>
                  <span className="flex items-center text-2xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-slate-800 to-slate-600 leading-none mt-1.5 drop-shadow-sm">
                    {hideIncome ? "—" : dailyIncome === null
                      ? <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                      : <>{dailyIncome.toLocaleString(language === 'ar' ? 'ar-EG' : 'en-US')}<span className="text-[11px] font-medium text-slate-400 ms-1 uppercase tracking-widest">{language === 'ar' ? 'ج.م' : 'EGP'}</span></>}
                  </span>
                </div>

                <span className="w-px h-8 bg-slate-200/70 shrink-0 mx-1" />

                {/* Appointments */}
                <div className="flex flex-col justify-center px-2 shrink-0">
                  <span className="text-[12px] font-bold uppercase tracking-wider text-slate-500 leading-none">{language === 'ar' ? 'المواعيد' : 'Appts'}</span>
                  <span className="text-2xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-slate-800 to-slate-600 leading-none mt-1.5 drop-shadow-sm">{activeAppointmentsCount}</span>
                </div>

                <span className="w-px h-8 bg-slate-200/70 shrink-0" />

                {/* Appointment status chips */}
                <div className="flex items-center gap-2 px-1 shrink-0 ml-2">
                  <div className="flex items-center gap-1.5 rounded-xl bg-surface border border-slate-100 px-3 py-1.5 shadow-sm" title={language === 'ar' ? 'مؤكد' : 'Confirmed'}>
                    <span className="w-2 h-2 rounded-full bg-slate-700 shrink-0" />
                    <span className="hidden xl:inline text-[12.5px] font-bold text-slate-600">{language === 'ar' ? 'مؤكد' : 'Confirmed'}</span>
                    <span className="text-base font-black text-slate-700 leading-none">{summaryStats.confirmed}</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-xl bg-surface border border-slate-100 px-3 py-1.5 shadow-sm" title={language === 'ar' ? 'غير مؤكد' : 'Unconfirmed'}>
                    <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                    <span className="hidden xl:inline text-[12.5px] font-bold text-slate-600">{language === 'ar' ? 'غير مؤكد' : 'Unconfirmed'}</span>
                    <span className="text-base font-black text-slate-700 leading-none">{summaryStats.unconfirmed}</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-xl bg-surface border border-slate-100 px-3 py-1.5 shadow-sm" title={language === 'ar' ? 'مكتمل' : 'Completed'}>
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    <span className="hidden xl:inline text-[12.5px] font-bold text-slate-600">{language === 'ar' ? 'مكتمل' : 'Completed'}</span>
                    <span className="text-base font-black text-slate-700 leading-none">{summaryStats.completed}</span>
                  </div>
                </div>


              </div>

              {/* Attendance / shift clock */}
              <UserClockWidget compact />
            </div>

          </div>
        )}


        {/* === MOBILE: Widget Cards Grid (hidden on desktop) === */}
        {!isFullScreen && (
          <div className="grid grid-cols-2 gap-4 lg:hidden">
            {/* 1. LIVE DATE WIDGET (1x1, Top Left) */}
            {/* 1. LIVE DATE WIDGET (1x1, Top Left) */}
            <div className="col-span-1 row-span-1 bg-surface text-slate-800 rounded-2xl p-4 shadow-[0_8px_20px_rgb(0,0,0,0.08)] flex flex-col justify-center items-center text-center">
                <span className="text-4xl md:text-5xl lg:text-7xl font-black tracking-tighter leading-none">
                    {currentTime.getDate()}
                </span>
                <div className="flex flex-col mt-2">
                    <span className="text-[10px] md:text-xs lg:text-sm font-extrabold text-ink-muted lg:text-ink-body uppercase tracking-widest">
                        {currentTime.toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US', { month: 'short' })}
                    </span>
                    <span className="text-[10px] md:text-xs lg:text-sm font-extrabold text-ink-muted lg:text-ink-body">
                        {currentTime.toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US', { weekday: 'long' })}
                    </span>
                </div>
            </div>

            {/* 2. QUICK ACTIONS WIDGET (1x2, Top Right) */}
            <div className="col-span-1 row-span-2 bg-white text-slate-800 rounded-2xl p-4 shadow-[0_8px_20px_rgb(0,0,0,0.05)] border border-slate-100 flex flex-col justify-center">
                <div className="grid grid-cols-2 gap-3 h-full">
                    <button onClick={() => setActiveModal('patient')} className="flex flex-col items-center justify-center gap-1.5 lg:gap-2 hover:scale-[1.05] transition-transform group">
                        <div className="w-12 h-12 md:w-14 md:h-14 lg:w-16 lg:h-16 rounded-full bg-accent-tint text-accent flex items-center justify-center group-hover:bg-accent group-hover:text-ink transition-colors shadow-sm">
                            <User size={28} className="scale-75 lg:scale-100" strokeWidth={2.5} />
                        </div>
                        <span className="text-[10px] md:text-xs lg:text-sm font-extrabold text-slate-600 lg:text-slate-700">{language === 'ar' ? 'مريض' : 'Patient'}</span>
                    </button>
                    <button data-tour="appointment-add" onClick={() => { setAppointmentToEdit(null); setActiveModal('booking'); }} className="flex flex-col items-center justify-center gap-1.5 lg:gap-2 hover:scale-[1.05] transition-transform group">
                        <div className="w-12 h-12 md:w-14 md:h-14 lg:w-16 lg:h-16 rounded-full bg-accent-tint text-accent flex items-center justify-center group-hover:bg-accent group-hover:text-ink transition-colors shadow-sm">
                            <Calendar size={28} className="scale-75 lg:scale-100" strokeWidth={2.5} />
                        </div>
                        <span className="text-[10px] md:text-xs lg:text-sm font-extrabold text-slate-600 lg:text-slate-700">{language === 'ar' ? 'زيارة' : 'Visit'}</span>
                    </button>
                    {insuranceOn && (
                    <button onClick={openReadApproval} className="flex flex-col items-center justify-center gap-1.5 lg:gap-2 hover:scale-[1.05] transition-transform group">
                        <div className="w-12 h-12 md:w-14 md:h-14 lg:w-16 lg:h-16 rounded-full bg-accent-tint text-accent flex items-center justify-center group-hover:bg-accent group-hover:text-ink transition-colors shadow-sm">
                            <ScanLine size={28} className="scale-75 lg:scale-100" strokeWidth={2.5} />
                        </div>
                        <span className="text-[10px] md:text-xs lg:text-sm font-extrabold text-slate-600 lg:text-slate-700">{language === 'ar' ? 'موافقة' : 'Approval'}</span>
                    </button>
                    )}
                    <div className="flex flex-col items-center justify-center gap-1.5 lg:gap-2 hover:scale-[1.05] transition-transform group relative">
                        <div className="w-12 h-12 md:w-14 md:h-14 lg:w-16 lg:h-16 rounded-full bg-warn-tint text-warn flex items-center justify-center group-hover:bg-warn group-hover:text-white transition-colors shadow-sm relative z-10">
                            <div className="opacity-0 absolute inset-0"><ReceptionSummonPanel /></div>
                            <Bell size={28} className="scale-75 lg:scale-100" strokeWidth={2.5} />
                        </div>
                        <span className="text-[10px] md:text-xs lg:text-sm font-extrabold text-slate-600 lg:text-slate-700">
                            {language === 'ar' ? 'استدعاء' : 'Summon'}
                        </span>
                    </div>
                </div>
            </div>

            {/* 3. DAILY INCOME WIDGET (1x2, Middle Left) */}
            <div className="col-span-1 row-span-2 bg-ink-slab text-white rounded-2xl p-5 shadow-lg flex flex-col justify-between relative overflow-hidden">
                <div className="absolute -top-10 -right-10 w-32 h-32 bg-white/20 rounded-full blur-[20px]"></div>
                
                <div className="flex flex-col h-full z-10 relative">
                    <div className="flex items-center gap-1.5 opacity-90">
                        <Wallet size={16} />
                        <span className="text-[10px] lg:text-xs font-extrabold uppercase tracking-widest">{language === 'ar' ? 'دخل اليوم' : 'Daily Income'}</span>
                    </div>
                    <div className="flex-1 flex items-center justify-center">
                        <div className="flex items-baseline gap-1.5">
                            <span className="text-3xl md:text-4xl lg:text-5xl font-black tracking-tight drop-shadow-sm">
                                {hideIncome ? "—" : dailyIncome === null ? <Loader2 className="w-8 h-8 animate-spin inline-block" /> : `$${dailyIncome.toLocaleString(language === 'ar' ? 'ar-EG' : 'en-US')}`}
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {/* 4. QUICK SUMMARY WIDGET (1x1, Middle Right) */}
            <div className="col-span-1 row-span-1 bg-info-tint text-info rounded-2xl p-4 shadow-[0_8px_20px_rgb(0,0,0,0.08)] flex items-center">
                <div className="w-full flex flex-col gap-3 justify-center h-full">
                    <div className="flex items-center justify-between w-full">
                        <div className="flex items-center gap-3">
                            <div className="w-8 h-8 lg:w-10 lg:h-10 rounded-full bg-emerald-100 lg:bg-emerald-50 lg:border lg:border-emerald-100 flex items-center justify-center"><div className="w-3 h-3 lg:w-4 lg:h-4 rounded-full bg-emerald-500"></div></div>
                            <span className="text-[10px] lg:text-xs font-extrabold text-ink-muted lg:text-ink-body uppercase tracking-wide">{language === 'ar' ? 'مؤكد' : 'Confirmed'}</span>
                        </div>
                        <span className="text-lg lg:text-2xl font-black">{summaryStats.confirmed}</span>
                    </div>
                    <div className="flex items-center justify-between w-full">
                        <div className="flex items-center gap-3">
                            <div className="w-8 h-8 lg:w-10 lg:h-10 rounded-full bg-amber-100 lg:bg-amber-50 lg:border lg:border-amber-100 flex items-center justify-center"><div className="w-3 h-3 lg:w-4 lg:h-4 rounded-full bg-amber-500"></div></div>
                            <span className="text-[10px] lg:text-xs font-extrabold text-ink-muted lg:text-ink-body uppercase tracking-wide">{language === 'ar' ? 'متأخر' : 'Delayed'}</span>
                        </div>
                        <span className="text-lg lg:text-2xl font-black">{summaryStats.delayed}</span>
                    </div>
                    <div className="flex items-center justify-between w-full">
                        <div className="flex items-center gap-3">
                            <div className="w-8 h-8 lg:w-10 lg:h-10 rounded-full bg-rose-100 lg:bg-rose-50 lg:border lg:border-rose-100 flex items-center justify-center"><div className="w-3 h-3 lg:w-4 lg:h-4 rounded-full bg-rose-500"></div></div>
                            <span className="text-[10px] lg:text-xs font-extrabold text-ink-muted lg:text-ink-body uppercase tracking-wide">{language === 'ar' ? 'ملغي' : 'Canceled'}</span>
                        </div>
                        <span className="text-lg lg:text-2xl font-black">{summaryStats.canceled}</span>
                    </div>
                </div>
            </div>
        </div>
        )}

        {/* Today's calls the desk promised to make; renders nothing when there are none. */}
        {!isFullScreen && (
          <div className="mt-4 lg:mb-4 lg:mt-0">
            <CallsTodayCard />
          </div>
        )}

        {/* === MAIN DASHBOARD CONTENT: Schedule + Detail === */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4 lg:gap-0 mt-4 lg:mt-0">
            
            {/* 5. SCHEDULE LIST WIDGET */}
            <div className="flex-1 flex flex-col bg-white/80 backdrop-blur-3xl border border-white rounded-[2.5rem] shadow-[0_8px_40px_rgb(0,0,0,0.05)] h-[600px] lg:h-full lg:min-h-0 overflow-hidden">
                <div className="flex justify-between items-center gap-3 px-6 py-5 border-b border-slate-100/50 bg-transparent shrink-0">
                    <div className="relative flex min-w-0 flex-1 flex-wrap items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-ink-slab text-white flex items-center justify-center shrink-0 shadow-md">
                        <Calendar size={20} />
                      </div>
                      <div className="flex items-center gap-1 shrink-0 bg-slate-100/80 rounded-xl p-1 shadow-inner mr-1">
                        <button 
                          type="button"
                          onClick={() => {
                            const d = new Date(`${scheduleViewDate}T12:00:00`);
                            d.setDate(d.getDate() - (viewMode === 'week' ? 7 : 1));
                            setScheduleViewDate(d.toISOString().split("T")[0]);
                          }}
                          className="p-1.5 rounded-lg text-ink-muted hover:bg-surface hover:text-slate-800 hover:shadow-sm transition-all"
                          aria-label={viewMode === 'week' ? (language === 'ar' ? 'الأسبوع السابق' : 'Previous Week') : (language === 'ar' ? 'اليوم السابق' : 'Previous Day')}
                        >
                          <ChevronLeft size={16} className={isRTL ? "rotate-180" : ""} />
                        </button>
                        <button 
                          type="button"
                          onClick={() => {
                            const d = new Date(`${scheduleViewDate}T12:00:00`);
                            d.setDate(d.getDate() + (viewMode === 'week' ? 7 : 1));
                            setScheduleViewDate(d.toISOString().split("T")[0]);
                          }}
                          className="p-1.5 rounded-lg text-ink-muted hover:bg-surface hover:text-slate-800 hover:shadow-sm transition-all"
                          aria-label={viewMode === 'week' ? (language === 'ar' ? 'الأسبوع التالي' : 'Next Week') : (language === 'ar' ? 'اليوم التالي' : 'Next Day')}
                        >
                          <ChevronRight size={16} className={isRTL ? "rotate-180" : ""} />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const el = scheduleDateInputRef.current;
                          if (!el) return;
                          try {
                            const sp = (el as HTMLInputElement & { showPicker?: () => void }).showPicker;
                            if (typeof sp === "function") sp.call(el);
                            else el.click();
                          } catch {
                            el.click();
                          }
                        }}
                        className="flex min-w-0 max-w-full items-center gap-2 rounded-xl py-1 text-start transition hover:opacity-80 focus:outline-none"
                        aria-label={language === "ar" ? "اختر يوماً لعرض المواعيد" : "Pick a day to view appointments"}
                      >
                        <span className="flex min-w-0 flex-col justify-center leading-tight">
                          <span className="text-lg font-light tracking-widest text-slate-800">
                            {language === 'ar' ? 'جدول المواعيد' : 'Schedule'}
                          </span>
                          <span className="text-xs font-bold text-ink-muted lg:text-ink-body mt-0.5">
                            {viewMode === "week"
                              ? `${weekDaysFrom(scheduleViewDate)[0]} – ${weekDaysFrom(scheduleViewDate)[6]}`
                              : scheduleViewDate}
                            {viewMode !== "week" && scheduleViewDate === getLocalDateKey()
                              ? language === "ar"
                                ? " · اليوم"
                                : " · Today"
                              : ""}
                          </span>
                        </span>
                      </button>
                      <input
                        ref={scheduleDateInputRef}
                        type="date"
                        value={scheduleViewDate}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v) setScheduleViewDate(v);
                        }}
                        className="pointer-events-none absolute h-0 w-0 opacity-0"
                        tabIndex={-1}
                        aria-hidden
                      />
                      {!isScheduleToday && (
                        <button
                          type="button"
                          onClick={() => setScheduleViewDate(getLocalDateKey())}
                          className="shrink-0 rounded-full border border-primary-200 bg-primary-50 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-primary-700 transition hover:bg-primary-100 ml-2"
                        >
                          {language === "ar" ? "اليوم" : "Today"}
                        </button>
                      )}
                      <div className="flex items-center gap-1 shrink-0 bg-slate-100/80 rounded-xl p-1 shadow-inner ml-2">
                        <button
                          type="button"
                          onClick={() => { setViewMode("day"); setDayLayout("timeline"); }}
                          className={`px-3 py-1 rounded-lg text-xs font-black transition-all ${viewMode === 'day' && dayLayout === "timeline" ? 'bg-surface text-slate-800 shadow-sm' : 'text-ink-muted hover:text-slate-800'}`}
                        >
                          {language === 'ar' ? 'يومي' : 'Day'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode("week")}
                          className={`px-3 py-1 rounded-lg text-xs font-black transition-all ${viewMode === 'week' ? 'bg-surface text-slate-800 shadow-sm' : 'text-ink-muted hover:text-slate-800'}`}
                        >
                          {language === 'ar' ? 'أسبوعي' : 'Week'}
                        </button>
                        {branches.some((b) => (b.rooms?.length ?? 0) > 0) && (
                          <button
                            type="button"
                            onClick={() => { setViewMode("day"); setDayLayout("rooms"); }}
                            className={`px-3 py-1 rounded-lg text-xs font-black transition-all ${viewMode === 'day' && dayLayout === "rooms" ? 'bg-surface text-slate-800 shadow-sm' : 'text-ink-muted hover:text-slate-800'}`}
                          >
                            {language === 'ar' ? 'الغرف' : 'Rooms'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => { setViewMode("day"); setDayLayout("doctors"); }}
                          className={`px-3 py-1 rounded-lg text-xs font-black transition-all ${viewMode === 'day' && dayLayout === "doctors" ? 'bg-surface text-slate-800 shadow-sm' : 'text-ink-muted hover:text-slate-800'}`}
                        >
                          {language === 'ar' ? 'الأطباء' : 'Doctors'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setViewMode("day"); setDayLayout("list"); }}
                          className={`px-3 py-1 rounded-lg text-xs font-black transition-all ${viewMode === 'day' && dayLayout === "list" ? 'bg-surface text-slate-800 shadow-sm' : 'text-ink-muted hover:text-slate-800'}`}
                        >
                          {language === 'ar' ? 'قائمة' : 'List'}
                        </button>
                      </div>
                      
                      {/* Full Screen Toggle */}
                      <button
                        type="button"
                        onClick={() => setIsFullScreen(!isFullScreen)}
                        className={`ml-2 p-1.5 rounded-lg transition-all ${isFullScreen ? 'bg-primary-100 text-primary-700 shadow-inner' : 'bg-slate-100/80 text-ink-muted hover:text-slate-800 hover:bg-slate-200'}`}
                        aria-label="Toggle Full Screen"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                           {isFullScreen ? (
                             <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                           ) : (
                             <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
                           )}
                        </svg>
                      </button>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 self-center">
                      {/* Which branch's day this is. Renders nothing for a single-site clinic. */}
                      <BranchSelector
                        branches={branches}
                        allowed={allowedBranches}
                        value={activeBranchId}
                        onChange={setActiveBranchId}
                        allowAll={canChooseAll}
                      />
                      <button
                        type="button"
                        onClick={() => setPrescriptionFinderOpen(true)}
                        className="flex items-center gap-1.5 rounded-full bg-ink-strong px-5 py-2 text-xs font-bold text-white transition hover:bg-ink-slab shadow-sm hover:shadow-md"
                      >
                        <Pill size={14} />
                        {language === "ar" ? "طباعة وصفة" : "Print Rx"}
                      </button>
                    </div>
                </div>
                <div className="flex flex-col flex-1 min-h-[400px] overflow-hidden relative">
                    {loading ? (
                        <div className="py-32 flex justify-center"><Loader2 className="animate-spin text-primary-500" size={32} /></div>
                    ) : (
                        <div className="flex-1 overflow-y-auto overflow-x-auto custom-scrollbar relative">
                            {viewMode === "week" ? (
                                <WeeklyScheduleView
                                    appointments={appointments}
                                    currentDate={scheduleViewDate}
                                    language={language === "ar" ? "ar" : "en"}
                                    config={config}
                                    patientsList={patientsList}
                                    onSelectAppointment={(apt, time, date) => {
                                        // In pop-up mode a card opens the booking popup on that visit, as the day view does.
                                        if (apt && appointmentEditorMode === "modal") {
                                            setAppointmentToEdit(editSnapshotOf(apt));
                                            setActiveModal("booking");
                                            return;
                                        }
                                        void handleSelectAppointmentWrapper(apt, time, date);
                                    }}
                                    currentTime={currentTime}
                                    todayKey={getLocalDateKey()}
                                    canSeeMoney={canSeeMoney}
                                    patientHistory={patientHistory}
                                    visitMoney={visitMoney}
                                />
                            ) : dayLayout === "list" ? (
                                <ScheduleListView
                                    appointments={appointments}
                                    language={language === "ar" ? "ar" : "en"}
                                    multiBranch={branches.length > 1}
                                    selectedId={selectedAppointment?.id ?? null}
                                    onOpenAppointment={openFromColumns}
                                />
                            ) : dayLayout === "doctors" ? (
                                <RoomScheduleView
                                    by="doctor"
                                    doctors={doctorsList}
                                    appointments={appointments}
                                    date={normalizeDateKey(scheduleViewDate) || scheduleViewDate}
                                    language={language === "ar" ? "ar" : "en"}
                                    config={config}
                                    branches={branches}
                                    scopeBranchId={scopeBranchId}
                                    currentTime={currentTime}
                                    todayKey={getLocalDateKey()}
                                    onOpenAppointment={openFromColumns}
                                    onBookSlot={(time, doctorId) => {
                                        handleSelectAppointmentWrapper(null);
                                        setAppointmentToEdit(null);
                                        setPreSelectedTime(time);
                                        const doctor = doctorsList.find((d) => d.id === doctorId);
                                        setPreSelectedDoctor(doctor ? String(doctor.name) : GENERAL_DOCTOR_VALUE);
                                        setActiveModal("booking");
                                    }}
                                    onDoctorDrop={(apt, doctor, date, time) => void moveToDentist(apt, doctor, date, time)}
                                />
                            ) : dayLayout === "rooms" && branches.some((b) => (b.rooms?.length ?? 0) > 0) ? (
                                <RoomScheduleView
                                    appointments={appointments}
                                    date={normalizeDateKey(scheduleViewDate) || scheduleViewDate}
                                    language={language === "ar" ? "ar" : "en"}
                                    config={config}
                                    branches={branches}
                                    scopeBranchId={scopeBranchId}
                                    currentTime={currentTime}
                                    todayKey={getLocalDateKey()}
                                    onOpenAppointment={openFromColumns}
                                    onBookSlot={(time, roomId, branchId) => {
                                        handleSelectAppointmentWrapper(null);
                                        setAppointmentToEdit(null);
                                        setPreSelectedTime(time);
                                        setPreSelectedRoomId(roomId);
                                        setPreSelectedRoomBranchId(branchId);
                                        setActiveModal("booking");
                                    }}
                                />
                            ) : (() => {
                                const sched = config;
                                // Widened to cover every visit on the day — a booking outside the
                                // clinic's hours is still a booking, and used to be dropped here.
                                const bounds = dayBoundsCovering(
                                    sched,
                                    appointments.map((apt) => {
                                        const startMin = parseApptTimeToMinutes(apt.time);
                                        return { startMin, endMin: startMin + (apt.duration || 30) };
                                    }),
                                );
                                const slotDuration = sched.slotDuration || 30;
                                const rowHeight = 148;
                                const pixelsPerMinute = rowHeight / slotDuration;
                                const totalMinutes = bounds.end - bounds.start;
                                const containerHeight = totalMinutes * pixelsPerMinute;
                                
                                const timeSlots = [];
                                for (let m = bounds.start; m < bounds.end; m += slotDuration) {
                                    const h = Math.floor(m / 60);
                                    const mins = m % 60;
                                    const ampm = h >= 12 ? 'PM' : 'AM';
                                    const h12 = h % 12 || 12;
                                    const label = `${h12.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')} ${ampm}`;
                                    // Shaded when the clinic is closed at that hour, so a visit drawn
                                    // there reads as "outside hours", not as the hours being wrong.
                                    const outside = m < bounds.clinicStart || m >= bounds.clinicEnd;
                                    timeSlots.push({ minutes: m, label, outside });
                                }

                                return (
                                    <div 
                                        className="relative min-w-0 lg:min-w-[600px] bg-white/40 backdrop-blur-xl rounded-[2rem] border border-white/60 shadow-[0_8px_30px_rgb(0,0,0,0.02)] overflow-hidden" 
                                        style={{ height: `${containerHeight}px` }}
                                        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                        onDrop={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            const dataStr = e.dataTransfer.getData("text/plain");
                                            if (!dataStr) return;
                                            try {
                                                const data = JSON.parse(dataStr);
                                                const rect = e.currentTarget.getBoundingClientRect();
                                                const y = e.clientY - rect.top;
                                                
                                                const minsFromStart = Math.round((y / pixelsPerMinute) / 5) * 5;
                                                const m = bounds.start + minsFromStart;
                                                const h = Math.floor(m / 60);
                                                const mins = m % 60;
                                                const newTime = `${h.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
                                                
                                                void updateBookingTime(data.id, scheduleViewDate, newTime);
                                            } catch(err) { console.error(err); }
                                        }}
                                    >
                                        <div className="absolute inset-0 flex flex-col pointer-events-none">
                                            {timeSlots.map((slot, idx) => (
                                                <div 
                                                    key={idx} 
                                                    className={`border-b border-dashed border-slate-300/60 flex-1 relative pointer-events-auto cursor-pointer hover:bg-white/50 transition-colors group/slot ${slot.outside ? 'bg-slate-900/[0.04]' : ''}`}
                                                    style={{ height: `${rowHeight}px` }}
                                                    onClick={() => {
                                                        handleSelectAppointmentWrapper(null);
                                                        setAppointmentToEdit(null);
                                                        setPreSelectedTime(slot.label);
                                                        setActiveModal('booking');
                                                    }}
                                                >
                                                    <div className="absolute left-2 md:left-4 top-0 -translate-y-1/2 bg-white/40 backdrop-blur-md px-3 py-0.5 text-[13px] font-semibold text-ink-muted group-hover/slot:text-ink transition-colors z-0 w-[84px] text-center rounded-full border border-white shadow-sm">
                                                        {slot.label}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                        <div className="absolute inset-0 left-[88px] md:left-[104px] right-2 md:right-4 pointer-events-none">
                                            {(() => {
                                                // Every visit on the day is drawn: the bounds above were
                                                // widened to fit them, so nothing is filtered out here.
                                                const visibleAppts = appointments.map(apt => {
                                                    const startMin = visitStartInDay(parseApptTimeToMinutes(apt.time), bounds);
                                                    return {
                                                        ...apt,
                                                        startMin,
                                                        endMin: startMin + (apt.duration || 30),
                                                    };
                                                }).sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

                                                const blocks: (typeof visibleAppts)[] = [];
                                                let currentBlock: typeof visibleAppts = [];
                                                let currentBlockEnd = 0;

                                                visibleAppts.forEach(apt => {
                                                    if (currentBlock.length > 0 && apt.startMin >= currentBlockEnd) {
                                                        blocks.push(currentBlock);
                                                        currentBlock = [];
                                                        currentBlockEnd = 0;
                                                    }
                                                    currentBlock.push(apt);
                                                    currentBlockEnd = Math.max(currentBlockEnd, apt.endMin);
                                                });
                                                if (currentBlock.length > 0) blocks.push(currentBlock);

                                                const positionedAppts: (typeof visibleAppts[0] & { colIndex: number, totalCols: number })[] = [];
                                                blocks.forEach(block => {
                                                    const columns: typeof visibleAppts[] = [];
                                                    block.forEach(apt => {
                                                        let placed = false;
                                                        for (let i = 0; i < columns.length; i++) {
                                                            const lastInCol = columns[i][columns[i].length - 1];
                                                            if (lastInCol.endMin <= apt.startMin) {
                                                                columns[i].push(apt);
                                                                positionedAppts.push({ ...apt, colIndex: i, totalCols: 0 });
                                                                placed = true;
                                                                break;
                                                            }
                                                        }
                                                        if (!placed) {
                                                            columns.push([apt]);
                                                            positionedAppts.push({ ...apt, colIndex: columns.length - 1, totalCols: 0 });
                                                        }
                                                    });
                                                    const numCols = columns.length;
                                                    block.forEach(apt => {
                                                        const pApt = positionedAppts.find(p => p.id === apt.id);
                                                        if (pApt) pApt.totalCols = numCols;
                                                    });
                                                });

                                                return positionedAppts.map((apt) => {
                                                    const topOffset = (apt.startMin - bounds.start) * pixelsPerMinute;
                                                    const durationMinutes = apt.endMin - apt.startMin;
                                                    const height = Math.max(durationMinutes * pixelsPerMinute, 120);
                                                    const aptStyles = getAppointmentStatusStyles(apt.status);
                                                    
                                                    const leftPercent = (apt.colIndex / apt.totalCols) * 100;
                                                    const widthPercent = (100 / apt.totalCols);

                                                    /*
                                                      Type that grows with the card. This used to key off the
                                                      duration and then set the SAME `lg:` size on every tier,
                                                      so on a laptop or a tablet in landscape the name was 16px
                                                      on a 15-minute card and on a two-hour one alike. Keyed off
                                                      the card's real height now, which is what the eye compares.
                                                    */
                                                    const tall = height >= 260;
                                                    const roomy = height >= 170;
                                                    const nameFontSize = tall ? "text-xl lg:text-2xl" : roomy ? "text-lg lg:text-xl" : "text-base lg:text-lg";
                                                    const timeFontSize = tall ? "text-[13px] lg:text-sm" : "text-xs lg:text-[13px]";
                                                    const infoFontSize = tall ? "text-[15px] lg:text-base" : roomy ? "text-sm lg:text-[15px]" : "text-[13px] lg:text-sm";

                                                    /*
                                                      What fills the space, in the order the desk needs it —
                                                      which depends on whether the patient has arrived. Before:
                                                      medical alert, money owed from before, confirmed or not,
                                                      first visit or last seen. After: medical alert, how long
                                                      they have been here, what this visit comes to, what they
                                                      owe from before. The booking note takes whatever lines are
                                                      left. See src/lib/scheduleCard.ts.
                                                    */
                                                    const patient = patientsList.find(p => p.id === apt.patientId);
                                                    const phone = patient?.phone;
                                                    const timing = cardTiming(apt, currentTime);
                                                    const visit = visitMoney.get(apt.id) ?? null;
                                                    const history = patientHistory.get(String(apt.patientId)) ?? null;
                                                    const alert = medicalAlert(patient);
                                                    const note = String(apt.notes ?? "").trim();
                                                    const arrived = timing.kind !== "none" || ["Checked In", "In Chair", "Checking Out", "Completed"].includes(String(apt.status));
                                                    const order = detailOrder(arrived, {
                                                        alert: alert.length > 0,
                                                        timing: timing.kind !== "none",
                                                        money: Boolean(visit && visit.charged > 0),
                                                        owes: Boolean(history && history.owedBefore > 0),
                                                        // Confirmation and history are only worth a line before
                                                        // they arrive, and only for a visit that is still coming.
                                                        status: !arrived && ["Scheduled", "Confirmed"].includes(String(apt.status || "Scheduled")),
                                                    });
                                                    const plan = planDetails(height, order, note.length > 0);

                                                    return (
                                                        <div 
                                                            key={apt.id}
                                                            className="absolute group pointer-events-auto p-0.5 hover:!z-[60]"
                                                            style={{ top: `${topOffset}px`, height: `${height}px`, left: `${leftPercent}%`, width: `${widthPercent}%`, zIndex: 10 + apt.colIndex }}
                                                        >
                                                            <div data-tour="dashboard-appointment"
                                                                draggable={true}
                                                                onDragStart={(e) => {
                                                                    e.dataTransfer.setData("text/plain", JSON.stringify({ id: apt.id }));
                                                                    setTimeout(() => { if (e.target instanceof HTMLElement) e.target.style.opacity = '0.5'; }, 0);
                                                                }}
                                                                onDragEnd={(e) => {
                                                                    if (e.currentTarget instanceof HTMLElement) e.currentTarget.style.opacity = '1';
                                                                }}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    // In pop-up mode a card opens the booking popup on that visit, the same
                                                                    // window a new booking uses, instead of the side panel.
                                                                    if (appointmentEditorMode === "modal") {
                                                                        setAppointmentToEdit(editSnapshotOf(apt));
                                                                        setActiveModal("booking");
                                                                        return;
                                                                    }
                                                                    const currentTime = new Date().getTime();
                                                                    const tapDelay = 300;
                                                                    if (lastTapRef.current && (currentTime - lastTapRef.current.time) < tapDelay && lastTapRef.current.id === apt.id) {
                                                                        setAppointmentToEdit(editSnapshotOf(apt));
                                                                        setActiveModal("booking");
                                                                        lastTapRef.current = null;
                                                                    } else {
                                                                        lastTapRef.current = { time: currentTime, id: apt.id };
                                                                        handleSelectAppointmentWrapper(apt);
                                                                    }
                                                                }}
                                                                className={`w-full h-full rounded-2xl transition-all hover:shadow-2xl hover:-translate-y-1 hover:z-[60] cursor-grab active:cursor-grabbing flex flex-col relative pl-4 shadow-sm hover:ring-2 hover:ring-white/50 ${selectedAppointment?.id === apt.id ? 'ring-4 ring-white shadow-[0_8px_30px_rgba(0,0,0,0.12)] z-20 -translate-y-1' : ''} bg-accent-tint border border-accent-soft/80 text-slate-800`}
                                                                style={{ zIndex: selectedAppointment?.id === apt.id ? 20 : 1 }}
                                                            >
                                                            <div className={`absolute left-0 top-0 bottom-0 w-2 ${aptStyles.accent}`}></div>
                                                            <div className="flex flex-col h-full p-2 lg:p-3 relative">
                                                                {/* Three columns on one centre line: the service, state and stars at the start;
                                                                    the name and phone in the middle; the buttons and the time at the end. */}
                                                                <div className="grid w-full flex-1 min-h-0 grid-cols-[1fr_auto_1fr] items-center gap-2">
                                                                    {/* Name and phone in the middle of the card, where the eye lands first. */}
                                                                    <div className="col-start-2 row-start-1 flex min-w-0 max-w-full flex-col items-center justify-center text-center">
                                                                        <div className="flex items-center justify-center gap-1.5 min-w-0 max-w-full">
                                                                            <h4 className={`font-bold truncate ${nameFontSize}`}>
                                                                                {apt.patientName}
                                                                            </h4>
                                                                            <AlertBadge alert={alert} isAr={language === "ar"} />
                                                                            {/* An insurance visit wears the insurer's mark beside the name, so
                                                                                the desk can tell it apart before opening the card. */}
                                                                            {visit && visit.payers.length > 0 && (
                                                                                <span className="shrink-0 inline-flex items-center gap-0.5" title={visit.payers.join(", ")}>
                                                                                    {visit.payers.slice(0, 2).map((p) => <InsurerBadge key={p} name={p} size={16} />)}
                                                                                </span>
                                                                            )}
                                                                            <NoApprovalTag appointment={apt} payers={payers} isAr={language === "ar"} />
                                                                            <OrthoVisitTag appointment={apt} isAr={language === "ar"} />

                                                                            {/* Only while looking at every branch at once — inside a single
                                                                                branch the chip would repeat the same word on every card. */}
                                                                            {activeBranchId === ALL_BRANCHES && apt.branchName && (
                                                                                <span className="shrink-0 inline-flex items-center gap-1 rounded bg-white/60 px-1.5 py-0.5 text-[10px] font-bold text-ink-body">
                                                                                    <Building2 size={9} />
                                                                                    {apt.branchName}
                                                                                </span>
                                                                            )}
                                                                            {(apt.status === "Checked In" || apt.waitingMood) && (
                                                                                <span onClick={(e) => e.stopPropagation()} className="shrink-0 scale-75 lg:scale-100 origin-left">
                                                                                    <WaitingMoodPicker
                                                                                        value={apt.waitingMood || "neutral"}
                                                                                        onChange={(m) => void handleWaitingMoodChange(apt.id, m)}
                                                                                        language={language === "ar" ? "ar" : "en"}
                                                                                    />
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        {phone && (
                                                                            <span className="font-figure text-[13px] text-ink-body font-semibold truncate mt-0.5" dir="ltr">
                                                                                {phone}
                                                                            </span>
                                                                        )}
                                                                        {/* The scan's name on the x-ray PC, read and written from the card.
                                                                            Its clicks and drags stay here, so editing it neither opens the
                                                                            visit nor picks the card up. */}
                                                                        {apt.patientId && apt.patientId !== "NEW_PATIENT" && (
                                                                            <span
                                                                                className="mt-0.5"
                                                                                draggable
                                                                                onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                                                onClick={(e) => e.stopPropagation()}
                                                                                onDoubleClick={(e) => e.stopPropagation()}
                                                                            >
                                                                                <XrayCodeField patientId={String(apt.patientId)} value={patient?.xrayCode} variant="card" />
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <div className="col-start-3 row-start-1 flex flex-col items-end justify-center gap-2 shrink-0 z-20">
                                                                    <div className="flex items-center gap-0.5 shrink-0">
                                                                        {(() => {
                                                                           const getAction = () => {
                                                                               // Must be the canonical stage values: handleStatusChange keys the checkInTime stamp
                                                                               // and the attendance record off the exact string "Checked In", so the old
                                                                               // "Arrived"/"Seated" pair silently skipped both.
                                                                               if (apt.status === "Scheduled" || apt.status === "Confirmed") return { label: language === 'ar' ? 'وصول' : 'Arrive', next: "Checked In" };
                                                                               if (apt.status === "Checked In") return { label: language === 'ar' ? 'دخول' : 'Seat', next: "In Chair" };
                                                                               if (apt.status === "In Chair") return { label: language === 'ar' ? 'خروج' : 'Check Out', next: "Checking Out" };
                                                                               return null;
                                                                           };
                                                                           const action = getAction();
                                                                           if (!action) return null;
                                                                           return (
                                                                               <button data-tour="appointment-stage"
                                                                                   onClick={(e) => { e.stopPropagation(); handleStatusChange(apt.id, action.next); }} 
                                                                                   className={`px-4 py-1.5 text-[11px] font-extrabold rounded-full mr-2 transition-all shadow-md hover:-translate-y-0.5 bg-ink-strong text-white hover:shadow-lg hover:bg-slate-800 border border-white/20`}
                                                                               >
                                                                                   {action.label}
                                                                               </button>
                                                                           );
                                                                        })()}
                                                                        <button onClick={(e) => { 
                                                                          e.stopPropagation(); 
                                                                          setHistoryDrawerPatientId(String(apt.patientId));
                                                                          setHistoryDrawerPatientName(apt.patientName!);
                                                                        }} className="p-1 text-amber-600 bg-surface shadow-sm ring-1 ring-amber-600/20 hover:text-amber-700 hover:bg-amber-50 hover:ring-amber-600/40 hover:shadow rounded-lg transition-all" title={language === 'ar' ? 'سجل الزيارات' : 'Visit History'}><Clock strokeWidth={2.5} className="w-3.5 h-3.5 lg:w-4 lg:h-4" /></button>
                                                                        <button onClick={(e) => { e.stopPropagation(); router.push(`/patients/${apt.patientId}`); }} className="p-1 text-blue-600 bg-surface shadow-sm ring-1 ring-blue-600/20 hover:text-blue-700 hover:bg-blue-50 hover:ring-blue-600/40 hover:shadow rounded-lg transition-all" title={language === 'ar' ? 'الملف الشخصي' : 'Profile'}><User strokeWidth={2.5} className="w-3.5 h-3.5 lg:w-4 lg:h-4" /></button>
                                                                        <button onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            if (appointmentEditorMode === "modal") {
                                                                                setAppointmentToEdit(editSnapshotOf(apt));
                                                                                setBookingTab("payment");
                                                                                setActiveModal("booking");
                                                                                return;
                                                                            }
                                                                            setPaymentPatient({ id: apt.patientId!, name: apt.patientName! });
                                                                            setActiveModal('payment');
                                                                        }} className="p-1 text-emerald-600 bg-surface shadow-sm ring-1 ring-emerald-600/20 hover:text-emerald-700 hover:bg-emerald-50 hover:ring-emerald-600/40 hover:shadow rounded-lg transition-all" title={language === 'ar' ? 'دفع' : 'Pay'}><Wallet strokeWidth={2.5} className="w-3.5 h-3.5 lg:w-4 lg:h-4" /></button>
                                                                        <button onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setAppointmentToEdit(editSnapshotOf(apt));
                                                                            setActiveModal("booking");
                                                                        }} className="p-1 text-indigo-600 bg-surface shadow-sm ring-1 ring-indigo-600/20 hover:text-indigo-700 hover:bg-indigo-50 hover:ring-indigo-600/40 hover:shadow rounded-lg transition-all" title={language === 'ar' ? 'تعديل' : 'Edit'}><Edit strokeWidth={2.5} className="w-4 h-4 lg:w-4 lg:h-4" /></button>
                                                                        <button onClick={(e) => handleDeleteAppointment(e, apt.id)} className="p-1 text-rose-600 bg-surface shadow-sm ring-1 ring-rose-600/20 hover:text-rose-700 hover:bg-rose-50 hover:ring-rose-600/40 hover:shadow rounded-lg transition-all" title={language === 'ar' ? 'حذف' : 'Delete'}><Trash2 strokeWidth={2.5} className="w-4 h-4 lg:w-4 lg:h-4" /></button>
                                                                    </div>
                                                                    {/* "09:00 – 09:45" rather than "09:00 (45m)": the end time is
                                                                        the thing being checked against the clock on the wall. */}
                                                                    <span className={`font-figure font-black text-ink-body opacity-80 whitespace-nowrap shrink-0 bg-white/40 px-1.5 py-0.5 rounded-md ${timeFontSize}`} dir="ltr">
                                                                        {timeRange(apt.time || "", durationMinutes)}
                                                                    </span>
                                                                    </div>

                                                                {/* The service, the visit's state and the stars, at the start side. */}
                                                                <div className="col-start-1 row-start-1 flex min-w-0 flex-col items-start justify-center gap-1.5">
                                                                <p className={`max-w-full text-slate-800 truncate font-bold bg-white/60 lg:bg-white/80 backdrop-blur-sm px-2 py-0.5 rounded-md shadow-sm min-w-0 ${infoFontSize}`}>
                                                                    {apt.treatment || "Consultation"} <span className="text-slate-400 mx-1 font-normal">•</span> {doctorCardLabel(apt.doctor, language)}
                                                                </p>

                                                                <ScheduleCardDetails
                                                                    plan={plan}
                                                                    order={order}
                                                                    timing={timing}
                                                                    visit={visit}
                                                                    history={history}
                                                                    alert={alert}
                                                                    status={String(apt.status || "Scheduled")}
                                                                    note={note}
                                                                    isAr={language === "ar"}
                                                                />

                                                                <div className="ps-1">
                                                                    <StarRating rating={apt.rating || 0} onRatingChange={(r) => handleRatingChange(apt.id, r)} size={18} />
                                                                </div>
                                                                </div>
                                                                </div>
                                                                <ChairProgress timing={timing} />
                                                            </div>
                                                         </div>
                                                     </div>
                                                 );
                                             })
                                             })()}
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>
                    )}
                </div>
            </div>

            {/* 6. PATIENT LEDGER / EDIT PANEL */}
            {/*
              The column collapses to nothing when there is nothing to put in it, so the schedule
              gets the width back instead of staring at a placeholder. It animates rather than
              snapping, because in Week view an instant change re-flows seven day columns and reads
              as a glitch; the slide makes it legible as one thing giving way to another.

              The gap lives on this element rather than on the row, so a collapsed panel leaves no
              orphaned 16px between the schedule and the edge. The inner shell keeps its full width
              throughout, so the panel slides out of view instead of squashing on the way.
            */}
            <div
              className={`hidden lg:flex shrink-0 min-w-0 flex-col z-20 overflow-hidden transition-[width,margin,opacity] duration-300 ease-out motion-reduce:transition-none ${
                sidePanelOpen
                  ? "lg:w-[400px] xl:w-[450px] lg:ms-4 opacity-100"
                  : "lg:w-[0px] lg:ms-[0px] opacity-0 pointer-events-none"
              }`}
              aria-hidden={!sidePanelOpen}
            >
             <div className="w-[400px] xl:w-[450px] h-full flex flex-col gap-4">
               {/* The assistant stays available with nothing selected — that is when you ask it to
                   find an appointment. The editor has nothing to show without one, so the column
                   simply closes. */}
               {selectedAppointment || (appointmentPanelMode === 'avatar' && activeModal !== 'booking') ? (
                   (() => {
                       // Both panels take the same props and fill the same column, so which one
                       // renders is purely the user's preference — nothing else shifts.
                       const panelProps = {
                           selectedAppointment,
                           onClose: () => handleSelectAppointmentWrapper(null),
                           onEditFull: (appt: any) => {
                               setAppointmentToEdit(appt);
                               setActiveModal("booking");
                           },
                           onDelete: (id: string) => handleDeleteAppointment(null, id),
                           onSaveBooking: handleSaveBooking,
                           onQuickPay: (pid: string, pname: string) => {
                               setPaymentPatient({ id: pid, name: pname });
                               setActiveModal("payment");
                           },
                           doctorsList,
                           servicesList,
                       };
                       return appointmentPanelMode === 'avatar' ? (
                           <AppointmentAvatarPanel
                               {...panelProps}
                               onSwitchToEditor={() => setAppointmentPanelMode('editor')}
                               onAppointmentReplaced={(newAppt) => setSelectedAppointment(newAppt)}
                           />
                       ) : (
                           <AppointmentSidePanel
                               {...panelProps}
                               onSwitchToAvatar={() => setAppointmentPanelMode('avatar')}
                           />
                       );
                   })()
               ) : activeModal === 'booking' && appointmentEditorMode === 'drawer' ? (
                        <BookingModal 
                            isOpen={activeModal === 'booking'} 
                            inlineDesktop={true}
                            onClose={() => { setActiveModal(null); setAppointmentToEdit(null); setPreSelectedTime(''); setPreSelectedPatient(null); setPreSelectedDoctor(''); setPreSelectedRoomId(''); setPreSelectedRoomBranchId(''); }} 
                            onSave={handleSaveBooking}
                            onAutosave={handleAutosaveBooking}
                            patients={patientsList}
                            doctors={doctorsList}
                            servicesList={servicesList}

                            settingsConfig={config}
                            editAppointment={appointmentToEdit}
                            preSelectedDate={normalizeDateKey(scheduleViewDate)}
                            preSelectedTime={preSelectedTime}
                            preSelectedDoctor={preSelectedDoctor}
                            preSelectedPatient={preSelectedPatient}
                            preSelectedBranchId={preSelectedRoomBranchId || scopeBranchId}
                            preSelectedRoomId={preSelectedRoomId}
                            preSelectedClaimLine={preSelectedClaimLine}
                        />
                    ) : null}
             </div>
            </div>
        </div>
      </div>

      {activeModal === 'booking' && appointmentEditorMode === 'modal' && (
        <BookingModal 
          isOpen={true} 
          inlineDesktop={false}
          wide
          initialTab={bookingTab}
          onSaveAndStay={handleSaveBookingAndStay}
          // The owner's rule (2026-10-12): an existing visit's edits in the pop-up save by themselves.
          onAutosave={handleAutosaveBooking}
          onClose={() => { setActiveModal(null); setAppointmentToEdit(null); setBookingTab("appointment"); setPreSelectedTime(''); setPreSelectedPatient(null); setPreSelectedDoctor(''); setPreSelectedRoomId(''); setPreSelectedRoomBranchId(''); }} 
          onSave={handleSaveBooking} 
          patients={patientsList} 
          doctors={doctorsList} 
          servicesList={servicesList} 

          settingsConfig={config}
          editAppointment={appointmentToEdit}
          preSelectedDate={normalizeDateKey(scheduleViewDate)}
          preSelectedTime={preSelectedTime}
          preSelectedDoctor={preSelectedDoctor}
          preSelectedPatient={preSelectedPatient}
          preSelectedBranchId={preSelectedRoomBranchId || scopeBranchId}
          preSelectedRoomId={preSelectedRoomId}
          preSelectedClaimLine={preSelectedClaimLine}
        />
      )}

      <NewPatientModal
        isOpen={activeModal === 'patient'}
        onClose={() => setActiveModal(null)}
        onSuccess={() => {}}
        preSelectedBranchId={scopeBranchId}
      />
      <QuickPaymentModal isOpen={activeModal === 'payment'} onClose={() => setActiveModal(null)} onSave={() => {}} patients={patientsList} preSelectedPatient={paymentPatient} />
      <ApprovalReadSheet isOpen={readApproval} onClose={() => setReadApproval(false)} onPatient={bookFromApproval} />
      {pendingDelete && (
        <DeleteAppointmentDialog
          appointmentId={pendingDelete.id}
          patientName={pendingDelete.patientName}
          onCancel={() => setPendingDelete(null)}
          onConfirm={performDelete}
        />
      )}

      <PrescriptionPrintFinderModal
        isOpen={prescriptionFinderOpen}
        onClose={() => setPrescriptionFinderOpen(false)}
        patients={patientsList}
        language={language === "ar" ? "ar" : "en"}
      />




      {showDelayPrompt && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[9999] p-4">
          <div className="bg-white rounded-[32px] p-6 max-w-md w-full shadow-2xl border border-slate-100 animate-in fade-in zoom-in-95 duration-200">
            <h3 className="text-xl font-black text-slate-900 mb-2">
              {language === 'ar' ? 'تأجيل الموعد' : 'Delay Appointment'}
            </h3>
            <p className="text-sm font-medium text-ink-body mb-6 leading-relaxed">
              {language === 'ar' 
                ? 'هل تريد جدولة موعد جديد لهذا المريض الآن، أم تركه غير محدد بعد؟' 
                : 'Would you like to schedule a new appointment for this patient now, or leave it as not set yet?'}
            </p>
            <div className="flex flex-col gap-2">
              <button
                onClick={async () => {
                  setShowDelayPrompt(false);
                  setInlineSaving(true);
                  try {
                    await updateDoc(getClinicDoc("appointments", delayedAppointmentData.id), {
                      patientName: delayedAppointmentData.patientName,
                      treatment: delayedAppointmentData.treatment,
                      doctor: delayedAppointmentData.doctor,
                      date: delayedAppointmentData.date,
                      time: delayedAppointmentData.time,
                      duration: Number(delayedAppointmentData.duration) || 30,
                      status: "Delayed",
                      cost: Number(delayedAppointmentData.cost) || 0,
                      serviceId: delayedAppointmentData.serviceId || null,
                      serviceName: delayedAppointmentData.serviceName || null,
                      modifiedBy: user?.name || 'System',
                      updatedAt: serverTimestamp(),
                    });
                    
                    setAppointmentToEdit(null);
                    setPreSelectedPatient({
                      id: selectedAppointment!.patientId!,
                      name: selectedAppointment!.patientName!
                    });
                    // A visit that was General stays General when it is rebooked.
                    setPreSelectedDoctor(pickerValueFromDoctorField(selectedAppointment!.doctor));
                    setActiveModal("booking");
                    
                    showToast(language === 'ar' ? 'تم تأجيل الموعد، افتح حجز جديد' : 'Appointment delayed, opening new booking...', 'success');
                    handleSelectAppointmentWrapper(null);
                  } catch (e) {
                    console.error(e);
                    showToast('Error saving', 'error');
                  } finally {
                    setInlineSaving(false);
                  }
                }}
                className="w-full bg-accent-soft hover:bg-accent text-ink font-black py-3 rounded-xl transition-colors text-sm shadow-sm shadow-accent-soft/30"
              >
                {language === 'ar' ? 'جدولة موعد جديد' : 'Schedule New Appointment'}
              </button>
              <button
                onClick={async () => {
                  setShowDelayPrompt(false);
                  setInlineSaving(true);
                  try {
                    await updateDoc(getClinicDoc("appointments", delayedAppointmentData.id), {
                      patientName: delayedAppointmentData.patientName,
                      treatment: delayedAppointmentData.treatment,
                      doctor: delayedAppointmentData.doctor,
                      date: delayedAppointmentData.date,
                      time: delayedAppointmentData.time,
                      duration: Number(delayedAppointmentData.duration) || 30,
                      status: "Delayed",
                      cost: Number(delayedAppointmentData.cost) || 0,
                      serviceId: delayedAppointmentData.serviceId || null,
                      serviceName: delayedAppointmentData.serviceName || null,
                      modifiedBy: user?.name || 'System',
                      updatedAt: serverTimestamp(),
                    });
                    showToast(language === 'ar' ? 'تم التأجيل' : 'Appointment delayed', 'success');
                    handleSelectAppointmentWrapper(null);
                  } catch (e) {
                    console.error(e);
                    showToast('Error saving', 'error');
                  } finally {
                    setInlineSaving(false);
                  }
                }}
                className="w-full bg-surface-muted hover:bg-slate-200 text-slate-700 font-black py-3 rounded-xl transition-colors text-sm"
              >
                {language === 'ar' ? 'غير محدد بعد' : 'Not Set Yet'}
              </button>
              <button
                onClick={() => setShowDelayPrompt(false)}
                className="w-full bg-surface hover:bg-surface-subtle text-ink-muted font-bold py-2.5 rounded-xl border border-line transition-colors text-sm mt-2"
              >
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Patient History Drawer */}
      <PatientHistoryDrawer
        isOpen={!!historyDrawerPatientId}
        onClose={() => {
          setHistoryDrawerPatientId("");
          setHistoryDrawerPatientName("");
        }}
        patientId={historyDrawerPatientId}
        patientName={historyDrawerPatientName}
      />


    </div>
  );
}