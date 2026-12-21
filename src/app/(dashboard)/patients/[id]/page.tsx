"use client";
import { useHistoryOpen } from "@/lib/useHistoryOpen";
import { signalLater } from "@/lib/historySignalLater";
import { patientAvatarPath, patientMediaPath } from "@/lib/storagePaths";
import { patientHeaderTotals } from "@/lib/patientLedgerBalance";

import { deleteRecord, isOrphanWarning, RecycleBinError } from "@/lib/recycleBinApi";
import { describeLinked } from "@/lib/recycleBin";
import { Fragment, useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { 
  ArrowLeft, ArrowRight, MapPin, Edit2, X, Loader2, AlertTriangle, 
  Activity, User, CalendarDays, Stethoscope, Trash2, 
  ChevronDown, MessageCircle, AlertCircle, Wallet, LayoutDashboard, Users, History, CreditCard,
  PhoneForwarded, CheckCircle2, UserX, Globe, MessageCircleOff, MessageSquare, MessageSquareOff, ScrollText,
  BellPlus, Star, Printer, Pill, Check, Calendar, Camera, UploadCloud, FilePlus, Eye, Download, StickyNote, ClipboardList, ShieldCheck, MoreHorizontal, Plus,
  ChevronLeft, ChevronRight, FlaskConical, Megaphone, CalendarClock, Receipt
} from "lucide-react";
import { auth, db, storage } from "@/lib/firebase";
import { doc, onSnapshot, updateDoc, deleteDoc, collection, query, where, limit, orderBy, addDoc, serverTimestamp, deleteField } from "firebase/firestore";
import PatientSourceSelect from "@/components/marketing/PatientSourceSelect";
import { usePatientSourceOptions } from "@/lib/marketing/usePatientSourceOptions";
import { optionValueFor, sourceFields } from "@/lib/marketing/patientSource";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { smsPreferenceState, type PatientContactPreferences } from "@/lib/patientMessaging";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { useUI } from "@/context/UIContext";
import { useLanguage } from "@/context/LanguageContext";
import { getAppointmentStageLabel } from "@/lib/appointmentStages";
import { currencyUnit } from "@/lib/currencyUnit";
import { generalDoctorLabel } from "@/lib/generalDentist";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useChairMode } from "@/lib/useChairMode";
import { holdsPermission, permissionsInClinic } from "@/lib/permissions";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { logActivity } from "@/lib/logger";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { PRIVATE_PAYER_ID } from "@/lib/payers";
import { readInsurance, writeInsurance, type PatientInsuranceEntry } from "@/lib/patientInsurance";
import { phoneIndexFields } from "@/lib/patientPhone";
import PatientInsuranceTab from "@/components/insurance/PatientInsuranceTab";
import PatientLabTab from "@/components/lab/PatientLabTab";
import PatientReceiptsTab from "@/components/finance/PatientReceiptsTab";
import OrthoCaseCard from "@/components/ortho/OrthoCaseCard";
import OrthoDiagnosisSection from "@/components/ortho/OrthoDiagnosisSection";
import OrthoVisitsSection from "@/components/ortho/OrthoVisitsSection";
import { usePatientOrthoClinical } from "@/components/ortho/usePatientOrthoClinical";
import OrthoNextVisitHost, { type OrthoNextVisitRequest } from "@/components/ortho/OrthoNextVisitHost";
import { orthoVisitTag } from "@/lib/ortho/visitTag";
import type { OrthoVisit } from "@/lib/ortho/clinical";
import { parseApptTimeToMinutes } from "@/lib/appointmentTime";
import { isDentistStaff } from "@/lib/staffRoles";
import { hasFeature } from "@/lib/subscriptions";
import { isAnyUnlocked } from "@/lib/featureCatalog";
import PermissionGuard from "@/components/PermissionGuard";
import Protect from "@/components/Protect";
import PatientFinance from "@/components/PatientFinance";
import PatientClinical from "@/components/PatientClinical";
import PatientTimelineTab from "@/components/patients/PatientTimelineTab";
import PatientNotesTab from "@/components/patients/PatientNotesTab";
import CallReminderDialog from "@/components/calls/CallReminderDialog";
import PatientCallsPanel from "@/components/calls/PatientCallsPanel";
import PatientMediaGallery from "@/components/patients/PatientMediaGallery";
import PatientTreatmentPlanTab from "@/components/patients/PatientTreatmentPlanTab";
import XrayCodeField from "@/components/patients/XrayCodeField";
import { prescriptionPayloadToPdfBlob, type RxItem } from "@/lib/prescriptionPdfHtml";
import { handleWhatsAppApiResult } from "@/lib/whatsappManual";
import {
  DEFAULT_COUNTRY_CODE,
  COUNTRY_CODE_OPTIONS,
  buildE164FromCountryCode,
  splitE164ToCountryAndLocal,
} from "@/lib/phoneNumber";
import PageHeader from "@/components/dashboard/PageHeader";
import { isUnlocked } from "@/lib/featureCatalog";
import { doctorWithTitle } from "@/lib/rxText";

// Helper for the CRM Timeline Icons, Colors & Human Titles
function formatWhatsAppLogType(type: string) {
  switch (type) {
    case "new":
      return "New booking";
    case "edit":
      return "Reschedule";
    case "cancel":
      return "Cancel";
    case "invoice":
      return "Invoice";
    case "treatment":
      return "Treatment";
    case "prescription_pdf":
      return "Prescription (PDF)";
    case "treatment_plan_pdf":
      return "Treatment Plan (PDF)";
    case "receipt":
      return "Receipt Summary";
    case "lab_order":
      return "Lab Order";
    case "google_review":
      return "Google review";
    case "appointment_new":
      return "New booking";
    case "appointment_edit":
      return "Reschedule";
    case "appointment_cancel":
      return "Cancel";
    default:
      return type || "—";
  }
}

function messageSnippet(text: unknown, max = 100) {
  const s = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  if (!s) return "—";
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

const WHATSAPP_LOG_PAGE_SIZE = 10;
const PRESCRIPTION_HISTORY_PAGE_SIZE = 10;

function pageRange(current: number, total: number, max = 7): number[] {
  if (total <= max) return Array.from({ length: total }, (_, i) => i + 1);
  const half = Math.floor(max / 2);
  let start = Math.max(1, current - half);
  const end = Math.min(total, start + max - 1);
  if (end - start < max - 1) start = Math.max(1, end - max + 1);
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

function whatsappLogTimestampMs(row: { createdAt?: { toMillis?: () => number }; timestamp?: unknown }) {
  const ms = row.createdAt?.toMillis?.();
  if (typeof ms === "number" && !Number.isNaN(ms)) return ms;
  if (typeof row.timestamp === "string") {
    const t = Date.parse(row.timestamp);
    if (!Number.isNaN(t)) return t;
  }
  return 0;
}

function normalizeRxItemsFromRecord(raw: unknown): RxItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x: any, i) => ({
    id: typeof x?.id === "string" ? x.id : `rx_${i}`,
    name: String(x?.name ?? "—"),
    dose: String(x?.dose ?? ""),
    note: String(x?.note ?? ""),
  }));
}

function prescriptionCreatedMs(row: { createdAt?: { toMillis?: () => number } }) {
  const ms = row.createdAt?.toMillis?.();
  return typeof ms === "number" && !Number.isNaN(ms) ? ms : 0;
}

function prescriptionPreviewText(record: any): string {
  const dx = typeof record?.diagnosis === "string" ? record.diagnosis.replace(/\s+/g, " ").trim() : "";
  const items = normalizeRxItemsFromRecord(record?.drugs);
  const names = items.slice(0, 4).map((i) => i.name);
  const suffix = items.length > 4 ? "…" : "";
  const drugPart = names.length ? names.join(" · ") + suffix : "";
  if (dx && drugPart) return `${dx} — ${drugPart}`;
  return dx || drugPart || "—";
}

function formatPrescriptionCardDate(record: any): string {
  const dt = record?.createdAt?.toDate?.() ?? null;
  if (dt) {
    return dt.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (typeof record?.date === "string" && record.date.trim()) {
    return record.date.trim();
  }
  const ms = prescriptionCreatedMs(record);
  if (ms) {
    return new Date(ms).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return "—";
}

const getTimelineStyle = (status: string, ar = false) => {
    const s = (status || "").toLowerCase();
    if (s.includes('book') || s.includes('sched')) return { color: 'bg-emerald-500 ring-emerald-100', icon: CalendarDays, title: ar ? 'تم حجز موعد' : 'Appointment Scheduled' };
    if (s.includes('contact') || s.includes('call')) return { color: 'bg-amber-500 ring-amber-100', icon: PhoneForwarded, title: ar ? 'تم التواصل مع المريض' : 'Patient Contacted' };
    if (s.includes('hot')) return { color: 'bg-rose-500 ring-rose-100', icon: Activity, title: ar ? 'عميل محتمل مهم' : 'High Priority Lead' };
    if (s.includes('cold') || s.includes('lost')) return { color: 'bg-slate-400 ring-slate-100', icon: UserX, title: ar ? 'عميل محتمل فتر / ضاع' : 'Lead Cooled / Lost' };
    if (s.includes('complete') || s.includes('done')) return { color: 'bg-accent-soft ring-blue-100', icon: CheckCircle2, title: ar ? 'العلاج اكتمل' : 'Treatment Completed' };
    return { color: 'bg-accent-tint0 ring-blue-100', icon: MessageCircle, title: ar ? 'تحديث' : 'Pipeline Update' };
};

export default function PatientProfile() {
  const { showToast, confirm } = useUI();
  const { t, language, isRTL } = useLanguage();
  const { user, loading: authLoading } = useAuth();
  const { isAdmin, clinicId, clinic, role, isReadOnly } = useClinic();
  const { sources: sourceOptions, ads: adOptions } = usePatientSourceOptions();
  /** Chair mode: a dentist's file view has no money tabs and no balance (spec 2026-10-08). */
  const { chair } = useChairMode();
  /**
   * Money shows unless this is chair mode — and in chair mode it shows anyway for a dentist the
   * clinic gave "See patient money" (finance.see). Then the Money tab is read only.
   * Chair mode already means this clinic's role is Dentist, so only THIS clinic's list is read: the
   * user doc's top-level role/permissions belong to whichever clinic was edited last.
   */
  const moneyOk = !chair || listHoldsPermission(permissionsInClinic(user, clinicId), "finance.see");
  // Sold as an add-on; the route refuses the send too, this only keeps a dead button off the screen.
  const canSendPdf = isUnlocked(clinic, "clinicalPdfs");
  
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams?.get("tab");
  
  // FIX: Decode the URI component to handle Arabic names correctly when used as document IDs
  const rawId = (params?.id as string) || "";
  const id = rawId ? decodeURIComponent(rawId) : "";
  useHistoryOpen("patient_file", id);

  const [patient, setPatient] = useState<any>(null);
  const [balance, setBalance] = useState<number>(0);
  const [totalBilled, setTotalBilled] = useState<number>(0);
  const [totalPaid, setTotalPaid] = useState<number>(0);
  const [servicesDone, setServicesDone] = useState<number>(0);
  const [recentTransactions, setRecentTransactions] = useState<any[]>([]);
  
  const [familyMembers, setFamilyMembers] = useState<any[]>([]);
  const [appointmentTimeline, setAppointmentTimeline] = useState<any[]>([]);
  const [whatsappLogs, setWhatsappLogs] = useState<any[]>([]);
  const [whatsappLogPage, setWhatsappLogPage] = useState(1);
  const [whatsappOptOutSaving, setWhatsappOptOutSaving] = useState(false);
  const [smsOptOutSaving, setSmsOptOutSaving] = useState(false);
  const [sendingReviewRequest, setSendingReviewRequest] = useState(false);
  const [selectedPrescription, setSelectedPrescription] = useState<any | null>(null);
  const [sendingPrescriptionPdf, setSendingPrescriptionPdf] = useState(false);
  const [downloadingPrescriptionPdf, setDownloadingPrescriptionPdf] = useState(false);
  const [prescriptionsHistory, setPrescriptionsHistory] = useState<any[]>([]);
  const [prescriptionHistoryPage, setPrescriptionHistoryPage] = useState(1);
  const [clinicRxInfo, setClinicRxInfo] = useState<Record<string, unknown> | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const canViewClinical = isAdmin || user?.role === "Admin" || user?.role === "Dentist" || user?.permissions?.includes("access.clinical");
  const canViewOrtho = isAdmin || user?.role === "Admin" || user?.role === "Dentist" || user?.permissions?.includes("access.ortho");
  /** The Lab tab opens for whoever may open the Lab page: the add-on is on and they hold access.lab. */
  const canViewLab = !!clinic && isAnyUnlocked(clinic, "lab") && (isAdmin || !!user?.permissions?.includes("access.lab"));

  // Start empty so we don't flash the wrong tab during auth load
  const [activeTab, setActiveTab] = useState<"overview" | "clinical" | "plan" | "finance" | "receipts" | "ortho" | "insurance" | "lab" | "timeline" | "xrays" | "prescriptions" | "notes" | "">("");
  // A hidden tab stays hidden: the overview's "full ledger" button and a ?tab=finance link used
  // to land on it anyway. Adjusted during render, not in an effect.
  if ((!moneyOk && activeTab === "finance") || (chair && activeTab === "insurance")) setActiveTab(canViewClinical ? "clinical" : "overview");
  // The Receipts tab is money too: it shows wherever the Finance tab does.
  if (!moneyOk && activeTab === "receipts") setActiveTab(canViewClinical ? "clinical" : "overview");
  /**
   * Ortho instalment cases (money): the clinic's switch is on and this person may see patient money
   * (moneyOk, the same check as the Finance tab). Chair mode too, for a dentist with "See patient
   * money" (owner, 2026-12-09, overturning R32): the case card's buttons keep their own permission
   * checks, so a dentist without finance.add / ortho.manage sees the case and no money buttons.
   */
  const canViewOrthoMoney = hasFeature(clinic, "orthoPlans") && moneyOk;
  /**
   * The Ortho tab itself (diagnosis, visits, and the money card when canViewOrthoMoney): every
   * staff member who can open the file, once the clinic's switch is on (spec 2026-12-11 §1).
   * Writing the clinical record is for dentists and Owner / Admin; the server checks it again.
   */
  const canViewOrthoTab = hasFeature(clinic, "orthoPlans");
  const canWriteOrtho = !isReadOnly && (isAdmin || isDentistStaff({ role: role ?? undefined }));
  /** Removing a visit is Owner / Admin only (a soft removal); the server checks it again. */
  const canRemoveOrthoVisit = !isReadOnly && isAdmin;
  /** The ortho clinical record, read once here while the Ortho tab is open, for the Diagnosis and Visits sections. */
  const orthoClinical = usePatientOrthoClinical(id, activeTab === "ortho" && canViewOrthoTab);
  /**
   * "Book next visit" after a visit is recorded: only for someone who may book appointments in this
   * clinic (appointments.add, the same right the rules check on a new booking). Otherwise the
   * button is not offered at all.
   */
  const canBookOrthoNext = !isReadOnly && (isAdmin || holdsPermission(role, permissionsInClinic(user, clinicId), "appointments.add"));
  const [orthoNext, setOrthoNext] = useState<OrthoNextVisitRequest | null>(null);
  /**
   * The time and length come from the patient's latest ortho visit on the book (not an emergency),
   * taken from the appointments this page already listens to, so pressing the button reads nothing
   * more. None: the time is left for the desk to pick.
   */
  const bookOrthoNext = (visit: OrthoVisit) => {
    let last: { date: string; time: string; duration: unknown } | null = null;
    for (const a of appointmentTimeline as { date?: unknown; time?: unknown; duration?: unknown; visitType?: unknown; orthoEmergency?: unknown }[]) {
      if (orthoVisitTag(a) !== "ortho" || typeof a.date !== "string" || typeof a.time !== "string" || !a.time) continue;
      const later = !last || a.date > last.date || (a.date === last.date && parseApptTimeToMinutes(a.time) > parseApptTimeToMinutes(last.time));
      if (later) last = { date: a.date, time: a.time, duration: a.duration };
    }
    const minutes = Number(last?.duration);
    setOrthoNext({
      patientId: id,
      patientName: String(patient?.name || ""),
      visit,
      time: last?.time || "",
      duration: Number.isInteger(minutes) && minutes > 0 && minutes <= 480 ? minutes : 0,
    });
  };
  // ?tab=ortho on a clinic without the switch lands on the default tab, not an empty page. Waits
  // for the clinic, so a deep link is not thrown away before the switch is known.
  if (activeTab === "ortho" && clinic && !canViewOrthoTab) setActiveTab(canViewClinical ? "clinical" : "overview");
  const [hasSetInitialTab, setHasSetInitialTab] = useState(false);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [dismissedAlert, setDismissedAlert] = useState(false);
  /** The ⋯ menu beside Edit: Rx, diagnosis, ortho, review request. */
  const [moreOpen, setMoreOpen] = useState(false);
  /** "Call this patient on Thursday" — the window beside Edit. */
  const [callReminderOpen, setCallReminderOpen] = useState(false);
  /**
   * Phones only: the rarely-needed fields (file and x-ray codes, address, insurer codes) fold
   * behind "More details" so the tabs and the treatment record start on the first screen. From
   * `md` up the full list is always shown and this flag does nothing.
   */
  const [detailsOpen, setDetailsOpen] = useState(false);

  /**
   * The tab strip. Below `lg` nine tabs do not fit, so the strip scrolls sideways — and a strip
   * that scrolls with nothing to say so looked like two tabs. These track whether there is more
   * to find at either end (the fades and arrows), and keep the open tab in view when it changes.
   * scrollLeft is negative in RTL, so positions are read as distance from the inline start.
   */
  const tabStripRef = useRef<HTMLElement | null>(null);
  const tabStripObserver = useRef<ResizeObserver | null>(null);
  const [tabEdges, setTabEdges] = useState({ start: false, end: false });
  const measureTabEdges = useCallback(() => {
    const el = tabStripRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pos = Math.abs(el.scrollLeft);
    const next = { start: pos > 2, end: max - pos > 2 };
    setTabEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
  }, []);
  const setTabStrip = useCallback((el: HTMLElement | null) => {
    tabStripObserver.current?.disconnect();
    tabStripObserver.current = null;
    tabStripRef.current = el;
    if (!el) return;
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measureTabEdges);
      ro.observe(el);
      tabStripObserver.current = ro;
    }
    measureTabEdges();
  }, [measureTabEdges]);
  /** Nudge the strip by most of its width toward one end; dir is +1 for the inline end. */
  const scrollTabStrip = (dir: 1 | -1) => {
    const el = tabStripRef.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl";
    el.scrollBy({ left: dir * (rtl ? -1 : 1) * el.clientWidth * 0.6, behavior: "smooth" });
  };
  /**
   * Which tabs exist. Clinical/Plan, Finance and Insurance appear or vanish as the role, chair
   * mode and the clinic's add-ons resolve after the first render, and a different list changes
   * how far the strip scrolls — so the fades are re-measured when it changes. Mirrors `tabs`.
   */
  const visibleTabsKey = [
    canViewClinical ? "clinical,plan" : "",
    moneyOk ? "finance" : "",
    moneyOk ? "receipts" : "",
    canViewOrthoTab ? "ortho" : "",
    clinic && isAnyUnlocked(clinic, "insurance") && !chair ? "insurance" : "",
    canViewLab ? "lab" : "",
  ].join("|");
  const lastCentredTab = useRef<string | null>(null);
  useEffect(() => {
    const strip = tabStripRef.current;
    if (!strip || !activeTab) return;
    const btn = strip.querySelector<HTMLElement>(`[data-tour="patient-tab-${activeTab}"]`);
    if (btn) {
      // Horizontal only: scrollIntoView would also scroll the page to the strip.
      const s = strip.getBoundingClientRect();
      const b = btn.getBoundingClientRect();
      const delta = b.left + b.width / 2 - (s.left + s.width / 2);
      // An absolute target, and smooth only when the user changed tab: a relative smooth
      // scroll issued while the page was still settling (Arabic arrives after the first paint
      // and flips the strip) stacked onto the previous one and left the open tab off-screen.
      const smooth = lastCentredTab.current !== null && lastCentredTab.current !== activeTab;
      lastCentredTab.current = activeTab;
      if (Math.abs(delta) > 1 && strip.scrollWidth > strip.clientWidth) {
        strip.scrollTo({ left: strip.scrollLeft + delta, behavior: smooth ? "smooth" : "auto" });
      }
    }
    measureTabEdges();
    // `loading`: the strip only mounts once the patient has loaded, which may be after the
    // first tab was chosen (a ?tab= link to a tab at the far end). `language`: switching to
    // Arabic flips the strip end for end, and the old offset would hide the open tab.
  }, [activeTab, measureTabEdges, loading, authLoading, language, visibleTabsKey]);
  /**
   * Picking a tab while the strip is stuck to the top of a phone screen: bring the page back to
   * the start of the tab's content, or a short tab would open scrolled past its own top.
   */
  const tabsCardRef = useRef<HTMLDivElement | null>(null);
  const selectTab = (tab: Exclude<typeof activeTab, "">) => {
    setActiveTab(tab);
    const card = tabsCardRef.current;
    const strip = tabStripRef.current?.parentElement;
    if (!card || !strip || typeof window === "undefined") return;
    if (!window.matchMedia("(max-width: 1023.98px)").matches) return;
    const stuck = strip.getBoundingClientRect().top <= 0.5 && card.getBoundingClientRect().top < 0;
    if (stuck) window.scrollTo({ top: window.scrollY + card.getBoundingClientRect().top });
  };
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  // X-Rays & Media State
  const [patientMedia, setPatientMedia] = useState<any[]>([]);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [mediaCategoryFilter, setMediaCategoryFilter] = useState<string>("All");
  const [selectedLightboxMedia, setSelectedLightboxMedia] = useState<any | null>(null);
  const [uploadCategory, setUploadCategory] = useState<string>("X-Ray");

  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editCountryCode, setEditCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [editPhone, setEditPhone] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editXrayCode, setEditXrayCode] = useState("");
  const [editDob, setEditDob] = useState("");
  const [editReferral, setEditReferral] = useState("");
  const [editAllergies, setEditAllergies] = useState("");
  const [editGender, setEditGender] = useState("Male");
  const [editStatus, setEditStatus] = useState("Active");
  const [historyTags, setHistoryTags] = useState<string[]>([]);
  const [editMedicalHistory, setEditMedicalHistory] = useState("");
  // One member number per insurer: what the insurer's claim statement prints in front of the name.
  const [editInsurance, setEditInsurance] = useState<Record<string, PatientInsuranceEntry | string>>({});
  const { payers } = usePricingPolicy();
  const insurers = payers.filter((p) => p.id !== PRIVATE_PAYER_ID && p.active);
  // A plain insurer takes one member-number string; a MetLife-format one takes the entry's three boxes.
  const insuranceEntry = (id: string): PatientInsuranceEntry => {
    const v = editInsurance[id];
    return typeof v === "object" && v ? v : { memberNumber: v || "" };
  };
  const setMetlifeBox = (id: string, field: "policyNumber" | "certificateNumber" | "dependentCode", value: string) =>
    // Certificate and dependent make the member number, so a stale one must not outlive an edit to them.
    setEditInsurance((prev) => ({ ...prev, [id]: { ...insuranceEntry(id), [field]: value, ...(field === "policyNumber" ? {} : { memberNumber: "" }) } }));

  // Set the SMART default tab based on roles
  useEffect(() => {
      if (!authLoading && !hasSetInitialTab) {
          // Every tab id is a valid deep link — the list used to stop at three, so ?tab=notes
          // (or xrays, prescriptions, timeline) silently landed on the default tab instead.
          if (
              tabParam === "finance" || tabParam === "clinical" || tabParam === "overview" ||
              tabParam === "timeline" || tabParam === "xrays" || tabParam === "prescriptions" ||
              tabParam === "notes" || tabParam === "plan" || tabParam === "receipts" ||
              // The Insurance tab locks itself when the add-on is off, and chair mode moves off it.
              tabParam === "insurance" || tabParam === "lab" || tabParam === "ortho"
          ) {
              setActiveTab(tabParam);
          } else {
              setActiveTab(canViewClinical ? "clinical" : "overview");
          }
          setHasSetInitialTab(true);
      }
  }, [authLoading, canViewClinical, hasSetInitialTab, tabParam]);
  // A link to this same file that only changes ?tab= (Sara's «open it on the Plan tab» after saving
  // a plan) does not remount the page: follow it to the Plan tab.
  const lastTabParam = useRef(tabParam);
  useEffect(() => {
    if (!hasSetInitialTab || tabParam === lastTabParam.current) return;
    lastTabParam.current = tabParam;
    if (tabParam === "plan" && canViewClinical) setActiveTab("plan");
  }, [tabParam, hasSetInitialTab, canViewClinical]);

  const calculateAge = (dob: string) => {
    if (!dob) return "N/A";
    const birthDate = new Date(dob);
    const diff = Date.now() - birthDate.getTime();
    const ageDate = new Date(diff);
    return Math.abs(ageDate.getUTCFullYear() - 1970);
  };

  const openWhatsApp = (phone: string) => {
      if (!phone) return;
      let cleaned = phone.replace(/\D/g, '');
      if (cleaned.startsWith('0')) cleaned = '2' + cleaned;
      else if (!cleaned.startsWith('20') && cleaned.length >= 10) cleaned = '20' + cleaned;
      window.open(`https://wa.me/${cleaned}`, '_blank');
  };

  const handleSendGoogleReview = async () => {
    if (!id) return;
    setSendingReviewRequest(true);
    try {
      const u = auth.currentUser;
      if (!u) {
        showToast(language === "ar" ? "سجّل الدخول" : "Sign in required", "error");
        return;
      }
      const token = await u.getIdToken();
      const res = await fetch("/api/whatsapp/send-google-review", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ patientId: id, clinicId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(typeof data?.error === "string" ? data.error : "Request failed");
      }
      if (data.manual) {
        handleWhatsAppApiResult(data, patient?.name);
        showToast(
          language === "ar" ? "افتح واتساب من الرسالة عشان تبعت" : "Open WhatsApp from the prompt to send it",
          "info"
        );
      } else {
        showToast(language === "ar" ? "تم إرسال طلب التقييم" : "Review request sent", "success");
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : language === "ar" ? "فشل الإرسال" : "Send failed", "error");
    } finally {
      setSendingReviewRequest(false);
    }
  };

  // Fetch Patient, Balance, Family, and CRM Tickets
  useEffect(() => {
    if (!id) return;
    
    const unsubPatient = onSnapshot(getClinicDoc("patients", id), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setPatient({ id: docSnap.id, ...data });
        
        const fullName = data.name || "";
        const parts = fullName.split(" ");
        if (parts.length > 1) {
          setEditFirstName(parts.slice(0, -1).join(" "));
          setEditLastName(parts[parts.length - 1]);
        } else {
          setEditFirstName(fullName);
          setEditLastName("");
        }
        
        const split = splitE164ToCountryAndLocal(String(data.phone || ""));
        setEditCountryCode(split.countryCode);
        setEditPhone(split.localNumber);
        setEditAddress(data.address || "");
        setEditXrayCode(data.xrayCode || "");
        setEditDob(data.dateOfBirth || "");
        setEditReferral(optionValueFor(data.referral, data.referralAd));
        setEditAllergies(data.allergies || "");
        setEditGender(data.gender || "Male");
        setEditStatus(data.status || "Active");
        setEditInsurance(readInsurance(data));
        
        if (data.medicalHistory && data.medicalHistory !== "None (Healthy)") {
          setHistoryTags(data.medicalHistory.split(', ').filter((s: string) => s.trim() !== ""));
          // "None (Healthy)" was written automatically for every patient, so it is not a real
          // clinician statement — show the field as empty rather than carrying it forward.
          setEditMedicalHistory(data.medicalHistory === "None (Healthy)" ? "" : data.medicalHistory);
        } else {
          setHistoryTags([]);
        }
        setError(null);

        if (data.phone) {
            const familyQuery = query(getClinicCollection("patients"), where("phone", "==", data.phone));
            onSnapshot(familyQuery, (familySnap) => {
                const members = familySnap.docs
                    .map(d => ({ id: d.id, ...d.data() } as any))
                    .filter((p: any) => p.id !== id); 
                setFamilyMembers(members);
            });
        }
      } else {
        if (!isDeleting) setError(t('patientNotFound') || "Patient record not found.");
      }
      setLoading(false);
    }, (err: any) => {
      console.error("Patient snapshot error:", err);
      if (err.code === 'permission-denied') {
        setError(language === "ar" ? "يرجى التواصل مع المسؤول للحصول على الصلاحيات" : "Please contact admin for permissions");
      } else {
        setError(err.message);
      }
      setLoading(false);
    });

    const q = query(getClinicCollection("ledger"), where("patientId", "==", id));
    const unsubLedger = onSnapshot(q, (snap) => {
        const allTrans: any[] = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        // What an insurer (or a company such as GASCO) still owes on its rows is the clinic's
        // receivable from them, not this patient's debt: the same rule as the Finance tab below.
        // Ortho rows are left out of the figures: they belong to the ortho case.
        const totals = patientHeaderTotals(allTrans);

        allTrans.sort((a: any, b: any) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        
        setTotalBilled(totals.billed);
        setTotalPaid(totals.paid);
        setServicesDone(totals.servicesDone);
        setBalance(totals.balance);
        setRecentTransactions(allTrans.slice(0, 5)); 
    });

    return () => { unsubPatient(); unsubLedger(); };
  }, [id, t, isDeleting]);

  useEffect(() => {
    if (!id) return;
    const logsQuery = query(getClinicCollection("whatsapp_logs"), where("patientId", "==", id), limit(200));
    const unsub = onSnapshot(logsQuery, (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as any));
      rows.sort((a, b) => whatsappLogTimestampMs(b) - whatsappLogTimestampMs(a));
      setWhatsappLogs(rows);
    });
    return () => unsub();
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const unsub = onSnapshot(getClinicDoc("settings", "clinic_info"), (snap) => {
      setClinicRxInfo(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
    });
    return () => unsub();
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const prescQuery = query(getClinicCollection("prescriptions"), where("patientId", "==", id), limit(200));
    const unsub = onSnapshot(prescQuery, (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as any));
      rows.sort((a, b) => prescriptionCreatedMs(b) - prescriptionCreatedMs(a));
      setPrescriptionsHistory(rows);
    });
    return () => unsub();
  }, [id]);

  // Fetch Patient X-Rays & Clinical Media
  useEffect(() => {
    if (!id) return;
    const q = query(getClinicCollection("patient_media"), where("patientId", "==", id));
    const unsub = onSnapshot(q, (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as any));
      rows.sort((a: any, b: any) => {
        const aTime = a.createdAt?.toMillis?.() || a.createdAt || 0;
        const bTime = b.createdAt?.toMillis?.() || b.createdAt || 0;
        return bTime - aTime;
      });
      setPatientMedia(rows);
    });
    return () => unsub();
  }, [id]);

  const prescriptionHistoryPageCount = Math.max(
    1,
    Math.ceil(prescriptionsHistory.length / PRESCRIPTION_HISTORY_PAGE_SIZE)
  );

  const paginatedPrescriptions = useMemo(() => {
    const start = (prescriptionHistoryPage - 1) * PRESCRIPTION_HISTORY_PAGE_SIZE;
    return prescriptionsHistory.slice(start, start + PRESCRIPTION_HISTORY_PAGE_SIZE);
  }, [prescriptionsHistory, prescriptionHistoryPage]);

  useEffect(() => {
    setPrescriptionHistoryPage((p) => Math.min(Math.max(1, p), prescriptionHistoryPageCount));
  }, [prescriptionHistoryPageCount]);

  const whatsappLogPageCount = Math.max(1, Math.ceil(whatsappLogs.length / WHATSAPP_LOG_PAGE_SIZE));

  const paginatedWhatsappLogs = useMemo(() => {
    const start = (whatsappLogPage - 1) * WHATSAPP_LOG_PAGE_SIZE;
    return whatsappLogs.slice(start, start + WHATSAPP_LOG_PAGE_SIZE);
  }, [whatsappLogs, whatsappLogPage]);

  useEffect(() => {
    setWhatsappLogPage((p) => Math.min(Math.max(1, p), whatsappLogPageCount));
  }, [whatsappLogPageCount]);

  useEffect(() => {
    if (!id) return;
    const appointmentsQuery = query(
      getClinicCollection("appointments"),
      where("patientId", "==", id),
      orderBy("createdAt", "desc"),
      limit(200)
    );
    const unsub = onSnapshot(appointmentsQuery, (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as any));
      rows.sort((a, b) => {
        const aMs = a.createdAt?.toMillis?.() ?? 0;
        const bMs = b.createdAt?.toMillis?.() ?? 0;
        return bMs - aMs;
      });
      setAppointmentTimeline(rows);
    });
    return () => unsub();
  }, [id]);

  const handleWhatsAppOptOutChange = async (optOut: boolean) => {
    if (!id) return;
    try {
      setWhatsappOptOutSaving(true);
      await updateDoc(getClinicDoc("patients", id), { whatsappOptOut: optOut });
      showToast(
        optOut
          ? (t("whatsappOptOutOn") || "Patient will not receive automated WhatsApp messages.")
          : (t("whatsappOptOutOff") || "Patient can receive automated WhatsApp messages again."),
        "success"
      );
    } catch (e) {
      console.error(e);
      showToast(t("updateError") || "Could not update preference.", "error");
    } finally {
      setWhatsappOptOutSaving(false);
    }
  };

  /**
   * Turn automated SMS on or off for this patient.
   *
   * Always writes an explicit true/false, never clears the field. That is what lets a patient who
   * is opted out of WhatsApp still be marked as reachable by text — the common case being someone
   * who simply does not use WhatsApp.
   */
  const smsState = smsPreferenceState(patient as PatientContactPreferences | null);
  const smsBlocked = smsState !== "allowed";

  const handleSmsOptOutChange = async (optOut: boolean) => {
    if (!id) return;
    try {
      setSmsOptOutSaving(true);
      await updateDoc(getClinicDoc("patients", id), { smsOptOut: optOut });
      showToast(
        optOut
          ? "Patient will not receive automated text messages."
          : "Patient can receive automated text messages.",
        "success"
      );
    } catch (e) {
      console.error(e);
      showToast(t("updateError") || "Could not update preference.", "error");
    } finally {
      setSmsOptOutSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const normalizedPhone = buildE164FromCountryCode(editCountryCode, editPhone);
      if (!normalizedPhone) {
        showToast(
          language === "ar"
            ? "رقم الهاتف لازم يبدأ بكود الدولة (مثال: +201001234567)"
            : "Phone must include country code first (e.g. +201001234567)",
          "error"
        );
        return;
      }
      const combinedName = `${editFirstName} ${editLastName}`.trim();
      // historyTags is only ever populated from the loaded record and no control mutates it, so
      // this previously reset medicalHistory to "None (Healthy)" on every save — overwriting
      // whatever was recorded at intake with a clean bill of health nobody gave.
      const finalHistory = editMedicalHistory.trim();
      // Allergies and history are read as clinical statements, so they need a byline. Stamped only
      // when one of them actually changes — a name or address edit must not reattribute them.
      const medicalChanged =
        finalHistory !== String(patient?.medicalHistory || "").trim() ||
        editAllergies.trim() !== String(patient?.allergies || "").trim();
      const medicalAuthorFields = medicalChanged
        ? {
            medicalNotesBy: user?.name || user?.email || "",
            medicalNotesAt: new Date().toISOString(),
          }
        : {};
      // Only when the pick changed: re-saving an untouched ad that has aged out of the list would
      // otherwise replace its stored name. A plain source also clears an ad left from before.
      const sourceChanged = editReferral !== optionValueFor(patient?.referral, patient?.referralAd);
      const sourceUpdate = sourceChanged
        ? (() => {
            const sf = sourceFields(editReferral, adOptions);
            return { referral: sf.referral, referralAd: sf.referralAd ?? deleteField() };
          })()
        : {};
      await updateDoc(getClinicDoc("patients", id), {
        ...medicalAuthorFields,
        name: combinedName,
        phone: normalizedPhone,
        // The keys come from the whole patient after this save: the form only edits `phone`, so a
        // second number stored on the file (whatsapp, mobile) keeps its key.
        ...phoneIndexFields({ ...(patient || {}), phone: normalizedPhone }),
        address: editAddress,
        xrayCode: editXrayCode.trim().slice(0, 80),
        dateOfBirth: editDob,
        ...sourceUpdate,
        medicalHistory: finalHistory,
        allergies: editAllergies,
        gender: editGender,
        status: editStatus,
        insurance: writeInsurance(editInsurance),
      });
      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Patient Updated",
        `Updated patient profile: ${combinedName} (${id})`
      );
      setIsEditModalOpen(false);
      showToast(t('updateSuccess') || "Profile Updated", "success");
    } catch (error) {
      showToast(t('updateError') || "Failed to update profile", "error");
    }
  };

  const handleDeletePatient = async () => {
    const ar = language === "ar";
    const isConfirmed = await confirm(
      ar
        ? "سيُنقل المريض إلى المحذوفات، ويمكن استعادته من الإعدادات ← المحذوفات."
        : "The patient moves to Recently Deleted, and can be restored from Settings → Recently deleted.",
      {
        title: ar ? "حذف المريض" : "Delete patient",
        confirmLabel: ar ? "احذف" : "Delete",
        tone: "danger",
      }
    );

    if (!isConfirmed) return;

    try {
      setIsDeleting(true);
      // The patient's whole file goes with them — charges and payments, visits, notes, approvals —
      // and comes back with them. The route answers the first call with what that file holds, so
      // the choice is made with the numbers in view.
      let result;
      try {
        result = await deleteRecord(clinicId || "", "patients", id);
      } catch (err) {
        if (!isOrphanWarning(err)) throw err;
        const goAhead = await confirm(
          ar
            ? `سيُنقل معه إلى المحذوفات: ${describeLinked(err.counts, true)}. استعادة المريض تُعيد كل ذلك معه.`
            : `This also moves ${describeLinked(err.counts, false)} to Recently Deleted. Restoring the patient brings all of it back.`,
          { confirmLabel: ar ? "احذف" : "Delete", tone: "danger" }
        );
        if (!goAhead) {
          setIsDeleting(false);
          return;
        }
        result = await deleteRecord(clinicId || "", "patients", id, { acknowledgeOrphans: true });
      }
      // The route answers per item: a patient whose file could not move comes back with the reason.
      const item = result.results?.[0];
      if (item && item.status !== "deleted") {
        setIsDeleting(false);
        showToast(item.error || t('deleteError') || "Failed to delete patient.", "error");
        return;
      }
      showToast(
        ar ? "تم نقل المريض وملفه إلى المحذوفات" : "Patient and their file moved to Recently Deleted.",
        "success"
      );
      router.push("/patients");
    } catch (err) {
      setIsDeleting(false);
      showToast(
        err instanceof RecycleBinError
          ? err.message
          : t('deleteError') || "Failed to delete patient.",
        "error"
      );
    }
  };

  const buildPrescriptionPayloadFromRecord = (record: any) => {
    if (!patient) throw new Error("Patient not loaded");
    const rxItems = normalizeRxItemsFromRecord(record?.drugs);
    const doctor = String(record?.doctor || "");
    const agePart =
      patient.dateOfBirth != null && String(patient.dateOfBirth).trim() !== ""
        ? calculateAge(String(patient.dateOfBirth))
        : patient.age != null && String(patient.age).trim() !== ""
          ? patient.age
          : "?";
    const ageSex = `${agePart} Y / ${String(patient.gender || "U").charAt(0) || "U"}`;
    const ci = clinicRxInfo || {};
    const clinicName =
      (typeof ci.name === "string" && ci.name.trim()) ||
      (typeof ci.clinicName === "string" && ci.clinicName.trim()) ||
      "Dental Clinic";
    const dateLabel =
      typeof record?.date === "string" && record.date.trim()
        ? record.date.trim()
        : prescriptionCreatedMs(record) > 0
          ? new Date(prescriptionCreatedMs(record)).toLocaleDateString("en-GB")
          : new Date().toLocaleDateString("en-GB");
    return {
      clinicName,
      rxHeader:
        (typeof ci.rxHeader === "string" && ci.rxHeader.trim()) || doctorWithTitle(doctor),
      dateLabel,
      patientName: String(record?.patientName || patient.name || "Patient"),
      ageSex,
      diagnosis: String(record?.diagnosis || ""),
      doctor,
      address: typeof ci.address === "string" ? ci.address : "",
      phone: typeof ci.phone === "string" ? ci.phone : "",
      rxItems,
    };
  };

  const handleDownloadPrescriptionPdf = async (record: any) => {
    const rxItems = normalizeRxItemsFromRecord(record?.drugs);
    if (rxItems.length === 0) {
      showToast(
        language === "ar" ? "لا توجد أدوية في هذه الوصفة" : "This prescription has no medications.",
        "error"
      );
      return;
    }
    if (!patient) return;
    setDownloadingPrescriptionPdf(true);
    try {
      const payload = buildPrescriptionPayloadFromRecord(record);
      const blob = await prescriptionPayloadToPdfBlob(payload);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      signalLater({ kind: "export", action: "prescription", patientId: String(params.id || "") || null });
      a.download = `Prescription-${String(record.id).slice(0, 8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(language === "ar" ? "تم تحميل الملف" : "PDF downloaded.", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : language === "ar" ? "فشل PDF" : "PDF failed", "error");
    } finally {
      setDownloadingPrescriptionPdf(false);
    }
  };

  const handleSendPrescriptionPdfWhatsApp = async (record: any) => {
    if (!id || !patient) return;
    const u = auth.currentUser;
    if (!u) {
      showToast(language === "ar" ? "سجّل الدخول" : "Sign in required", "error");
      return;
    }
    const rxItems = normalizeRxItemsFromRecord(record?.drugs);
    if (rxItems.length === 0) {
      showToast(
        language === "ar" ? "لا توجد أدوية في هذه الوصفة" : "This prescription has no medications.",
        "error"
      );
      return;
    }
    setSendingPrescriptionPdf(true);
    try {
      const payload = buildPrescriptionPayloadFromRecord(record);
      const blob = await prescriptionPayloadToPdfBlob(payload);
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read PDF"));
        reader.readAsDataURL(blob);
      });
      const comma = dataUrl.indexOf(",");
      const pdfBase64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
      const token = await u.getIdToken();
      const res = await fetch("/api/whatsapp/send-prescription-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ patientId: id, pdfBase64, clinicId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(typeof data?.error === "string" ? data.error : "WhatsApp send failed");
      }
      if (data.manual) {
        handleWhatsAppApiResult(data, patient?.name);
        // Said explicitly, because this is the one case where manual delivers something
        // different from automatic: a download link rather than the PDF as an attachment.
        showToast(
          language === "ar"
            ? "افتح واتساب من الرسالة عشان تبعت — المريض هيستلم رابط الروشتة"
            : "Open WhatsApp from the prompt — the patient will receive a link to the prescription",
          "info"
        );
      } else {
        showToast(
          language === "ar" ? "تم إرسال الوصفة على واتساب" : "Prescription PDF sent on WhatsApp.",
          "success"
        );
      }
      setSelectedPrescription(null);
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : language === "ar" ? "فشل الإرسال" : "Send failed",
        "error"
      );
    } finally {
      setSendingPrescriptionPdf(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !id) return;

    if (!file.type.startsWith("image/")) {
      showToast(language === "ar" ? "الرجاء اختيار صورة" : "Please select an image file", "error");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      showToast(language === "ar" ? "حجم الصورة كبير جدا (الحد الأقصى 5 ميجابايت)" : "Image too large (max 5MB)", "error");
      return;
    }

    setIsUploadingImage(true);
    try {
      const ext = file.name.split('.').pop() || 'jpg';
      const storageRef = ref(storage, patientAvatarPath(clinicId, id, ext));
      
      await uploadBytes(storageRef, file);
      const downloadURL = await getDownloadURL(storageRef);
      
      await updateDoc(getClinicDoc("patients", id as string), {
        imageUrl: downloadURL
      });
      
      showToast(language === "ar" ? "تم تحديث الصورة بنجاح" : "Profile picture updated", "success");
    } catch (err: any) {
      console.error("Image upload error:", err);
      showToast(language === "ar" ? "فشل تحديث الصورة" : "Failed to update picture", "error");
    } finally {
      setIsUploadingImage(false);
      // Reset input
      e.target.value = '';
    }
  };

  const handleMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>, cat: string = "X-Ray") => {
    const files = e.target.files;
    if (!files || files.length === 0 || !id) return;

    setIsUploadingMedia(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = file.name.split('.').pop() || 'jpg';
        const storageRef = ref(storage, patientMediaPath(clinicId, id, ext));
        
        await uploadBytes(storageRef, file);
        const downloadURL = await getDownloadURL(storageRef);

        await addDoc(getClinicCollection("patient_media"), {
          patientId: id,
          patientName: patient?.name || "",
          url: downloadURL,
          filename: file.name,
          category: cat,
          notes: "",
          uploadedBy: user?.name || "Staff",
          createdAt: serverTimestamp(),
        });
      }

      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Media Uploaded",
        `Uploaded ${files.length} X-Ray/Photo(s) for patient ${patient?.name}`
      );

      showToast(language === "ar" ? "تم رفع الصور/الأشعة بنجاح" : "Media uploaded successfully", "success");
    } catch (err: any) {
      console.error("Media upload error:", err);
      showToast(language === "ar" ? "فشل رفع الصور" : "Failed to upload media", "error");
    } finally {
      setIsUploadingMedia(false);
      e.target.value = '';
    }
  };

  const filteredMedia = useMemo(() => {
    if (mediaCategoryFilter === "All") return patientMedia;
    return patientMedia.filter((m) => m.category === mediaCategoryFilter);
  }, [patientMedia, mediaCategoryFilter]);

  if (loading || authLoading || activeTab === "") return <div className="h-screen flex items-center justify-center bg-surface-subtle"><Loader2 className="animate-spin text-accent" size={40}/></div>;
  if (error) return <div className="p-10 text-center text-ink-muted font-bold">{error}</div>;

  const displayAge = patient.dateOfBirth ? calculateAge(patient.dateOfBirth) : (patient.age || "N/A");
  // No age on file shows nothing, not "N/A سنة".
  const ageText = displayAge === "N/A" || displayAge === "" ? "" : `${displayAge} ${t('yearSymbol') || 'Y'}`;
  // The stored value is English (Male / Female); the screen shows it in the reader's language.
  const genderText = patient?.gender === "Male" ? t('male') : patient?.gender === "Female" ? t('female') : patient?.gender || "";
  const hasAlerts = patient.allergies || (patient.medicalHistory && patient.medicalHistory !== "None (Healthy)");
  /**
   * Nothing on file is not the same as nothing wrong. Intake did not ask for allergies or history
   * until recently, so a blank record means "never screened" for most existing patients — showing
   * no banner at all would read as a clean bill of health.
   */
  const medicalNotScreened = !patient.allergies && (!patient.medicalHistory || patient.medicalHistory === "None (Healthy)");
  const initials = (patient.name || "?")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p: string) => p.charAt(0).toUpperCase())
    .join("");
  const avatarPalette = [
    "from-blue-500 to-indigo-600",
    "from-emerald-500 to-teal-600",
    "from-rose-500 to-pink-600",
    "from-amber-500 to-orange-600",
    "from-violet-500 to-purple-600",
    "from-sky-500 to-cyan-600",
  ];
  const avatarGradient = avatarPalette[(patient.name || "").length % avatarPalette.length];

  const tabs: Array<{ id: "clinical" | "overview" | "plan" | "finance" | "receipts" | "ortho" | "insurance" | "lab" | "timeline" | "xrays" | "prescriptions" | "notes"; label: string; icon: any; show: boolean }> = [
    { id: "clinical", label: language === "ar" ? "السجل السريري" : "Clinical", icon: Activity, show: !!canViewClinical },
    { id: "plan", label: language === "ar" ? "خطة العلاج" : "Treatment Plan", icon: ClipboardList, show: !!canViewClinical },
    { id: "finance", label: language === "ar" ? "المالية" : "Finance", icon: Wallet, show: moneyOk },
    { id: "receipts", label: language === "ar" ? "الإيصالات" : "Receipts", icon: Receipt, show: moneyOk },
    { id: "ortho", label: language === "ar" ? "تقويم" : "Ortho", icon: CalendarClock, show: canViewOrthoTab },
    // Only a clinic with the insurance add-on has approvals to show; others never see the tab.
    { id: "insurance", label: language === "ar" ? "التأمين" : "Insurance", icon: ShieldCheck, show: !!clinic && isAnyUnlocked(clinic, "insurance") && !chair },
    // Lab work follows the Lab page: the add-on must be on and the person must be allowed in there.
    { id: "lab", label: language === "ar" ? "المعمل" : "Lab", icon: FlaskConical, show: canViewLab },
    { id: "timeline", label: language === "ar" ? "سجل الزيارات" : "Timeline", icon: History, show: true },
    { id: "overview", label: language === "ar" ? "نظرة عامة" : "Overview", icon: LayoutDashboard, show: true },
    { id: "xrays", label: language === "ar" ? "الأشعة والصور" : "X-Rays & Photos", icon: Camera, show: true },
    { id: "prescriptions", label: language === "ar" ? "الروشتات والوصفات" : "Prescriptions", icon: Pill, show: true },
    { id: "notes", label: language === "ar" ? "الملاحظات" : "Notes", icon: StickyNote, show: true },
  ];

  return (
    <PermissionGuard permission="access.patients">
      {/* The patient's name and the way back are in the layout's black band. The name still
          appears over the photo below, where it reads as the caption of that portrait rather
          than as a second page title. */}
      <PageHeader
        eyebrow={language === "ar" ? "المرضى" : "Patients"}
        title={patient.name}
        subtitle={[ageText, genderText].filter(Boolean).join(" · ")}
        backHref="/patients"
      />

      <div className="min-h-full p-4 md:p-8 animate-in fade-in lg:pb-0">
        
        {/*
          * The patient, and nothing else: who they are and how to reach them, the clinic's file
          * number, their code with each insurer, and what they are allergic to. Every empty field
          * says so and offers to fill it. The counters, the presence widget, the recent-activity
          * card and the quick-action bar that used to share this space are gone on the owner's
          * word; the actions live in the ⋯ menu beside Edit, and the visits on the tabs below.
          */}
        {/*
          * On a phone this card used to fill the whole first screen — the name a second time, then
          * every field including one empty row per insurer — and the tabs began two screens down.
          * Below `md` it is a header instead: photo, phone, balance, Edit and ⋯ on one row (the
          * name and age are in the black band directly above), the medical line as a chip because
          * it is a safety cue, and everything else behind "More details".
          */}
        <section className="max-w-[1600px] mx-auto mb-4 rounded-3xl border border-line bg-surface px-5 py-4 max-md:px-4 max-md:py-3">
          <div className="flex flex-wrap items-center justify-between gap-3 max-md:flex-nowrap">
            <div className="flex min-w-0 items-center gap-3 max-md:flex-1">
              <div className="group relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle max-md:h-11 max-md:w-11">
                <img
                  src={patient.imageUrl || (patient.gender === "Female" ? "https://cdn-icons-png.flaticon.com/512/4140/4140047.png" : "https://cdn-icons-png.flaticon.com/512/4140/4140048.png")}
                  alt={patient.name}
                  className="h-full w-full object-cover"
                />
                <label className="absolute inset-0 flex cursor-pointer items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                  <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={isUploadingImage} />
                  {isUploadingImage ? <Loader2 size={16} className="animate-spin text-white" /> : <Camera size={16} className="text-white" />}
                </label>
              </div>
              <div className="min-w-0 max-md:hidden">
                <h1 className="truncate text-xl font-black text-ink">{patient.name}</h1>
                <p className="text-[13px] font-semibold text-ink-muted">
                  {[ageText, genderText].filter(Boolean).join(" · ")}
                  <FromAdChip attribution={patient.adAttribution} language={language} />
                </p>
              </div>
              {/* Phones: how to reach them and what they owe, in the name's place. */}
              <div className="min-w-0 md:hidden">
                {patient.phone ? (
                  // The invisible ::before widens the tap target to ~41px without moving the text.
                  <button onClick={() => openWhatsApp(patient.phone)} className="relative max-lg:before:absolute max-lg:before:-inset-x-1 max-lg:before:-inset-y-2.5 max-lg:before:content-[''] inline-flex max-w-full items-center gap-1.5 text-[14px] font-bold text-ink hover:text-emerald-700">
                    <MessageCircle size={14} className="shrink-0 text-emerald-600" /> <bdi dir="ltr" className="truncate font-figure">{patient.phone}</bdi>
                  </button>
                ) : (
                  <Protect permission="patients.edit" fallback={<span className="text-sm font-semibold text-ink-faint">—</span>}>
                    <button type="button" onClick={() => setIsEditModalOpen(true)} className="relative max-lg:before:absolute max-lg:before:-inset-x-1 max-lg:before:-inset-y-2.5 max-lg:before:content-[''] inline-flex items-center gap-1 text-sm font-bold text-ink-muted hover:text-ink">
                      <Plus size={14} /> {language === 'ar' ? 'أضف تليفون' : 'Add phone'}
                    </button>
                  </Protect>
                )}
                {moneyOk && (
                  <p className="text-[13px] font-semibold text-ink-muted">
                    {language === 'ar' ? 'المستحق' : 'Balance'}{' '}
                    <span className={`font-figure font-bold ${balance > 0 ? "text-rose-700" : "text-ink"}`}>
                      <bdi dir="ltr">{balance > 0 ? balance.toLocaleString() : '0'}</bdi> {language === 'ar' ? 'ج.م' : 'EGP'}
                    </span>
                  </p>
                )}
                <FromAdChip attribution={patient.adAttribution} language={language} className="ms-0" />
              </div>
            </div>
            <div className="flex items-center gap-2 max-md:shrink-0">
              <button
                type="button"
                onClick={() => setCallReminderOpen(true)}
                aria-label={language === 'ar' ? 'ملاحظة متابعة' : 'Follow-up note'}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-bold text-ink transition-colors hover:bg-surface-subtle max-md:w-10 max-md:justify-center max-md:px-0"
              >
                <BellPlus size={15} /> <span className="max-md:sr-only">{language === 'ar' ? 'ملاحظة متابعة' : 'Follow-up note'}</span>
              </button>
              <Protect permission="patients.edit">
                <button
                  data-tour="patient-edit"
                  onClick={() => setIsEditModalOpen(true)}
                  aria-label={language === 'ar' ? 'تعديل البيانات' : 'Edit details'}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-ink-slab px-4 text-sm font-bold text-white transition-colors hover:bg-ink max-md:w-10 max-md:justify-center max-md:px-0"
                >
                  <Edit2 size={15} /> <span className="max-md:sr-only">{language === 'ar' ? 'تعديل البيانات' : 'Edit details'}</span>
                </button>
              </Protect>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMoreOpen((v) => !v)}
                  data-tour="patient-more"
                  aria-label={language === 'ar' ? 'إجراءات أكتر' : 'More actions'}
                  aria-expanded={moreOpen}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface text-ink-body transition-colors hover:bg-surface-subtle"
                >
                  <MoreHorizontal size={18} />
                </button>
                {moreOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setMoreOpen(false)} aria-hidden="true" />
                    <div className="absolute end-0 top-12 z-40 w-56 overflow-hidden rounded-2xl border border-line bg-surface py-1.5 shadow-xl">
                      <Protect permission="clinical.edit">
                        <button onClick={() => { setMoreOpen(false); router.push(`/patients/${encodeURIComponent(id)}/rx`); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-start text-sm font-semibold text-ink hover:bg-surface-subtle">
                          <Pill size={15} /> {language === 'ar' ? 'وصفة طبية' : 'Write Rx'}
                        </button>
                      </Protect>
                      {canViewClinical && (
                        <button onClick={() => { setMoreOpen(false); router.push(`/patients/${encodeURIComponent(id)}/diagnosis`); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-start text-sm font-semibold text-ink hover:bg-surface-subtle">
                          <Stethoscope size={15} /> {language === 'ar' ? 'تشخيص' : 'Diagnosis'}
                        </button>
                      )}
                      {canViewOrtho && (
                        <button onClick={() => { setMoreOpen(false); router.push(`/ortho/${id}`); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-start text-sm font-semibold text-ink hover:bg-surface-subtle">
                          <Activity size={15} /> {language === 'ar' ? 'تقويم' : 'Ortho'}
                        </button>
                      )}
                      {/* The clinic's history of this patient: owner, admins and the platform only (the server checks too). */}
                      {isAdmin && (
                        <button onClick={() => { setMoreOpen(false); router.push(`/settings/activity?patient=${encodeURIComponent(id)}`); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-start text-sm font-semibold text-ink hover:bg-surface-subtle">
                          <History size={15} /> {language === 'ar' ? 'السجل' : 'History'}
                        </button>
                      )}
                      <button onClick={() => { setMoreOpen(false); void handleSendGoogleReview(); }} disabled={sendingReviewRequest} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-start text-sm font-semibold text-ink hover:bg-surface-subtle disabled:opacity-50">
                        <Star size={15} /> {language === 'ar' ? 'طلب تقييم' : 'Request review'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <PatientCallsPanel patientId={id} />

          {(() => {
            const ar = language === 'ar';
            const addButton = (
              <Protect permission="patients.edit" fallback={<span className="text-sm font-semibold text-ink-faint">—</span>}>
                <button type="button" onClick={() => setIsEditModalOpen(true)} className="relative max-lg:before:absolute max-lg:before:-inset-x-1 max-lg:before:-inset-y-2.5 max-lg:before:content-[''] inline-flex items-center gap-1 text-sm font-bold text-ink-muted underline-offset-4 hover:text-ink hover:underline">
                  <Plus size={14} /> {ar ? 'أضف' : 'Add'}
                </button>
              </Protect>
            );
            // Fields flow on one line and wrap only when the screen runs out; the medical line
            // may grow wide, everything else stays its own width.
            // `phoneHidden`: already shown in the phone header above, so not repeated in its
            // "More details" list.
            const field = (label: string, value: React.ReactNode, wide = false, phoneHidden = false) => (
              <div className={`${wide ? "min-w-[12rem] grow basis-64" : "min-w-[8rem]"} ${phoneHidden ? "max-md:hidden" : ""}`}>
                <dt className="text-[11px] font-bold text-ink-muted">{label}</dt>
                <dd className="mt-0.5 text-[15px] font-bold text-ink">{value}</dd>
              </div>
            );
            const fileNumber = String((patient as { fileId?: unknown }).fileId || "").trim();
            const insurance = readInsurance(patient as Record<string, unknown>);
            const hasMedical = !!patient.allergies || (!!patient.medicalHistory && patient.medicalHistory !== "None (Healthy)");
            const medicalText = [patient.allergies && `${ar ? 'حساسية' : 'Allergies'}: ${patient.allergies}`, patient.medicalHistory && patient.medicalHistory !== "None (Healthy)" && patient.medicalHistory]
              .filter(Boolean)
              .join(" · ");
            const xrayCode = String((patient as { xrayCode?: string }).xrayCode || "").trim();
            const detailsPreview = [
              fileNumber && `${ar ? 'ملف' : 'File'} ${fileNumber}`,
              xrayCode && `${ar ? 'أشعة' : 'X-ray'} ${xrayCode}`,
            ].filter(Boolean).join(" · ");
            return (
              <>
              {/* Phones: the medical line stays in view whatever is folded — recorded allergies
                  in red, or the amber "ask before prescribing" when nobody has asked yet. */}
              <div className="mt-3 md:hidden">
                {hasMedical ? (
                  <p className="flex items-start gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-[13px] font-bold leading-snug text-rose-700">
                    <AlertCircle size={14} className="mt-0.5 shrink-0" />
                    <span>{medicalText}</span>
                  </p>
                ) : (
                  <div className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] font-bold leading-snug">
                    <AlertTriangle size={14} className="shrink-0 text-amber-700" />
                    <span className="min-w-0 flex-1 text-amber-800">{ar ? 'الحساسية لسه ماتسجلتش — اسأل قبل أي دوا' : 'Allergies not recorded — ask before prescribing'}</span>
                    {addButton}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setDetailsOpen((v) => !v)}
                  aria-expanded={detailsOpen}
                  className="mt-2 flex w-full items-center gap-2 rounded-xl border border-line px-3 py-2 text-start text-[13px] font-bold text-ink-body hover:bg-surface-subtle"
                >
                  <span className="shrink-0">{ar ? 'تفاصيل أكتر' : 'More details'}</span>
                  {detailsPreview && <span className="min-w-0 flex-1 truncate font-semibold text-ink-muted" dir="auto">{detailsPreview}</span>}
                  <ChevronDown size={16} className={`ms-auto shrink-0 transition-transform ${detailsOpen ? "rotate-180" : ""}`} />
                </button>
              </div>
              <dl className={`mt-3 flex-wrap gap-x-8 gap-y-3 border-t border-line pt-3 md:flex ${detailsOpen ? "flex" : "hidden"}`}>
                {field(ar ? 'رقم الملف' : 'File number', fileNumber ? <bdi dir="ltr" className="font-figure">{fileNumber}</bdi> : <span className="text-ink-faint">—</span>)}
                {field(ar ? 'كود ملف الأشعة' : 'X-ray file code', <XrayCodeField patientId={id} value={(patient as { xrayCode?: string }).xrayCode} />)}
                {field(
                  ar ? 'التليفون' : 'Phone',
                  patient.phone ? (
                    <button onClick={() => openWhatsApp(patient.phone)} className="inline-flex items-center gap-1.5 hover:text-emerald-700">
                      <MessageCircle size={14} className="text-emerald-600" /> <bdi dir="ltr" className="font-figure">{patient.phone}</bdi>
                    </button>
                  ) : addButton,
                  false,
                  true,
                )}
                {field(ar ? 'العنوان' : 'Address', patient.address ? <span className="block truncate">{patient.address}</span> : addButton)}
                {moneyOk && field(
                  ar ? 'المستحق' : 'Balance',
                  <span className={`font-figure ${balance > 0 ? "text-rose-700" : ""}`}>
                    <bdi dir="ltr">{balance > 0 ? balance.toLocaleString() : '0'}</bdi> {ar ? 'ج.م' : 'EGP'}
                  </span>,
                  false,
                  true,
                )}
                {insurers.map((p) => {
                  const e = insurance[p.id];
                  const code =
                    p.format === "metlife"
                      ? [e?.certificateNumber, e?.dependentCode].filter(Boolean).join(" / ")
                      : [e?.certificateNumber, e?.memberNumber].filter(Boolean).join(" · ");
                  return (
                    <Fragment key={p.id}>
                      {field(
                        `${ar ? 'كود التأمين' : 'Insurance code'} · ${ar ? p.nameAr || p.name : p.name}`,
                        code ? <bdi dir="ltr" className="font-figure">{code}</bdi> : addButton,
                      )}
                    </Fragment>
                  );
                })}
                {field(
                  ar ? 'الحساسية والتاريخ الطبي' : 'Allergies & medical history',
                  hasMedical ? (
                    <span className="text-rose-700">
                      {[patient.allergies && `${ar ? 'حساسية' : 'Allergies'}: ${patient.allergies}`, patient.medicalHistory && patient.medicalHistory !== "None (Healthy)" && patient.medicalHistory]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : (
                    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-amber-700">{ar ? 'لسه ماتسجلش — اسأل المريض قبل أي دوا' : 'Not recorded — ask before prescribing'}</span>
                      {addButton}
                    </span>
                  ),
                  true,
                  true,
                )}
              </dl>
              </>
            );
          })()}
        </section>

        {/* MAIN TABS AREA */}
        <div ref={tabsCardRef} className="max-w-[1600px] mx-auto bg-surface border border-line rounded-[2rem] p-4 md:p-6 lg:p-8">
            {/*
              * Below `lg` the strip sticks to the top of the screen while the tab scrolls, and
              * fades out at whichever end has more tabs past it, with an arrow to nudge it. A
              * 3×3 grid of chips was the alternative; it shows every tab at once but costs three
              * rows on every screen once it sticks, or a scroll back up when it does not. One
              * row that stays put, with a visible "more", costs one.
              */}
            <div className="relative mb-8 border-b border-line max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:-mx-4 max-lg:mb-6 max-lg:bg-surface max-lg:px-4 max-lg:pt-2 md:max-lg:-mx-6 md:max-lg:px-6">
            {/* The open tab is a black slab with the brand yellow on it — the one place yellow type reads. */}
            <nav ref={setTabStrip} onScroll={measureTabEdges} className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-3">
              {tabs.filter(tb => tb.show).map(tb => {
                const Icon = tb.icon;
                const active = activeTab === tb.id;
                return (
                  <button
                    key={tb.id}
                    data-tour={`patient-tab-${tb.id}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => selectTab(tb.id)}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-[15px] font-bold transition-all whitespace-nowrap max-md:px-4 ${
                      active ? 'bg-ink-slab text-[#FACC15] shadow-sm' : 'text-ink-body hover:bg-surface-subtle'
                    }`}
                  >
                    <Icon size={16} className={active ? 'text-[#FACC15]' : 'text-slate-400'} />
                    {tb.label}
                  </button>
                );
              })}
            </nav>
            {tabEdges.start && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => scrollTabStrip(-1)}
                aria-label={language === "ar" ? "تبويبات قبل كده" : "Earlier tabs"}
                className="absolute bottom-3 start-0 top-0 flex w-12 items-center justify-start bg-gradient-to-r from-surface from-40% to-transparent ps-1 text-ink-body rtl:bg-gradient-to-l lg:hidden"
              >
                <ChevronLeft size={18} className="rtl:rotate-180" />
              </button>
            )}
            {tabEdges.end && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => scrollTabStrip(1)}
                aria-label={language === "ar" ? "تبويبات أكتر" : "More tabs"}
                className="absolute bottom-3 end-0 top-0 flex w-12 items-center justify-end bg-gradient-to-l from-surface from-40% to-transparent pe-1 text-ink-body rtl:bg-gradient-to-r lg:hidden"
              >
                <ChevronRight size={18} className="rtl:rotate-180" />
              </button>
            )}
            </div>

          {/* --- OVERVIEW DASHBOARD --- */}
          {activeTab === "overview" && (
             <div className="animate-in fade-in duration-300 space-y-6">
                
                {/* Connected Family Members */}
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
                  <div className="bg-surface rounded-2xl p-5 border border-slate-100 shadow-[0_2px_10px_-3px_rgba(6,81,237,0.05)] lg:col-span-1">
                    <h3 className="text-[10px] font-bold text-ink-muted uppercase tracking-widest mb-4 flex items-center gap-2">
                      <MessageCircle size={14} className="text-emerald-500" /> {language === "ar" ? "رسائل الواتساب التلقائية" : "WhatsApp automation"}
                    </h3>
                    <p className="text-xs font-semibold text-ink-body leading-relaxed mb-5">
                      {t("whatsappOptOutHint") || "Turn off automated appointment messages from the clinic (reminders and booking alerts)."}
                    </p>
                    <label className="flex items-center justify-between gap-4 cursor-pointer group">
                      <span className="flex items-start gap-3 min-w-0">
                        <MessageCircleOff size={18} className="text-slate-400 shrink-0 mt-0.5 group-hover:text-rose-500 transition-colors" />
                        <span className="text-sm font-bold text-slate-800 leading-snug">
                          {t("whatsappOptOutLabel")}
                        </span>
                      </span>
                      {/* ON = messages are sent. The stored field is still the opt-out flag and the
                          click still flips it exactly as before — only the wording and the
                          announced state follow what the green switch shows. */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={patient.whatsappOptOut !== true}
                        disabled={whatsappOptOutSaving}
                        onClick={() => handleWhatsAppOptOutChange(!(patient.whatsappOptOut === true))}
                        className={`relative w-12 h-7 rounded-full shrink-0 transition-colors border-2 ${
                          patient.whatsappOptOut === true
                            ? "bg-rose-500 border-rose-600"
                            : "bg-emerald-500 border-emerald-600"
                        } ${whatsappOptOutSaving ? "opacity-60 pointer-events-none" : ""}`}
                      >
                        <span
                          className={`absolute top-0.5 start-0.5 w-5 h-5 rounded-full bg-surface shadow-md transition-transform duration-200 ${
                            patient.whatsappOptOut === true ? "translate-x-0" : "translate-x-[1.35rem] rtl:-translate-x-[1.35rem]"
                          }`}
                        />
                      </button>
                    </label>
                    <p className="text-[10px] font-bold text-slate-400 mt-3 uppercase tracking-wider">
                      {patient.whatsappOptOut === true
                        ? t("whatsappOptOutStatusOff") || "Status: opted out"
                        : t("whatsappOptOutStatusOn") || "Status: eligible for automation"}
                    </p>
                  </div>

                  {/* SMS automation — a separate switch from WhatsApp, because a patient with no
                      WhatsApp is still reachable by text, and the reverse happens too. */}
                  <div className="bg-surface rounded-2xl p-5 border border-slate-100 shadow-[0_2px_10px_-3px_rgba(6,81,237,0.05)] lg:col-span-1">
                    <h3 className="text-[10px] font-bold text-ink-muted uppercase tracking-widest mb-4 flex items-center gap-2">
                      <MessageSquare size={14} className="text-emerald-500" /> {language === "ar" ? "الرسائل النصية التلقائية" : "SMS automation"}
                    </h3>
                    <p className="text-xs font-semibold text-ink-body leading-relaxed mb-5">
                      {language === "ar"
                        ? "إيقاف رسائل التذكير النصية التلقائية للمريض ده. الرسائل بتتحسب على شريحة العيادة."
                        : "Turn off automated text-message reminders for this patient. Texts are charged to the clinic's SIM."}
                    </p>
                    <label className="flex items-center justify-between gap-4 cursor-pointer group">
                      <span className="flex items-start gap-3 min-w-0">
                        <MessageSquareOff size={18} className="text-slate-400 shrink-0 mt-0.5 group-hover:text-rose-500 transition-colors" />
                        <span className="text-sm font-bold text-slate-800 leading-snug">
                          {language === "ar" ? "الرسائل النصية التلقائية" : "Automated SMS"}
                        </span>
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!smsBlocked}
                        disabled={smsOptOutSaving}
                        onClick={() => handleSmsOptOutChange(!smsBlocked)}
                        className={`relative w-12 h-7 rounded-full shrink-0 transition-colors border-2 ${
                          smsBlocked ? "bg-rose-500 border-rose-600" : "bg-emerald-500 border-emerald-600"
                        } ${smsOptOutSaving ? "opacity-60 pointer-events-none" : ""}`}
                      >
                        <span
                          className={`absolute top-0.5 start-0.5 w-5 h-5 rounded-full bg-surface shadow-md transition-transform duration-200 ${
                            smsBlocked ? "translate-x-0" : "translate-x-[1.35rem] rtl:-translate-x-[1.35rem]"
                          }`}
                        />
                      </button>
                    </label>

                    {/* Says WHY it is off. A patient blocked only because of the WhatsApp switch
                        looks identical to one blocked deliberately, and staff would otherwise
                        toggle the wrong control trying to fix it. */}
                    <p className="text-[10px] font-bold text-slate-400 mt-3 uppercase tracking-wider">
                      {smsState === "blocked_explicitly"
                        ? language === "ar" ? "الحالة: موقوف" : "Status: opted out"
                        : smsState === "blocked_by_whatsapp"
                          ? language === "ar" ? "الحالة: موقوف — تبعًا لإيقاف الواتساب" : "Status: off — following the WhatsApp opt-out"
                          : language === "ar" ? "الحالة: يستقبل الرسائل" : "Status: eligible for automation"}
                    </p>
                    {smsState === "blocked_by_whatsapp" && (
                      <p className="text-[11px] font-semibold text-ink-muted mt-2 leading-relaxed">
                        {language === "ar"
                          ? "المريض ده موقف رسائل الواتساب، فالرسائل النصية متوقفة كمان. شغّل المفتاح ده لو عايز تبعتله رسائل نصية برضه."
                          : "This patient opted out of WhatsApp, so texts are held too. Switch this on to send them texts anyway."}
                      </p>
                    )}
                  </div>

                  <div className="bg-surface rounded-2xl border border-slate-100 shadow-[0_2px_10px_-3px_rgba(6,81,237,0.05)] overflow-hidden lg:col-span-2 flex flex-col min-h-[280px]">
                    <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
                      <h3 className="text-[10px] font-bold text-ink-muted uppercase tracking-widest flex items-center gap-2">
                        <ScrollText size={14} className="text-indigo-500" />{" "}
                        {t("whatsappCommLog") || "WhatsApp communication log"}
                      </h3>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        {whatsappLogs.length} {t("entries") || "entries"}
                      </span>
                    </div>
                    <div className="flex flex-col flex-1 min-h-0">
                      <div className="overflow-x-auto flex-1 min-h-0">
                        {whatsappLogs.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 text-slate-400 px-6">
                          <MessageCircle size={40} className="mb-2 opacity-40" />
                          <p className="font-bold text-sm text-center">
                            {t("whatsappNoLogs") || "No automated WhatsApp messages logged for this patient yet."}
                          </p>
                        </div>
                      ) : (
                        <table className="w-full text-start text-sm">
                          <thead>
                            <tr className="bg-slate-50/80 text-[10px] font-black uppercase tracking-widest text-ink-muted border-b border-slate-100">
                              <th className="px-6 py-3">{t("date") || "Date"}</th>
                              <th className="px-4 py-3">{t("type") || "Type"}</th>
                              <th className="px-4 py-3 min-w-[200px]">{t("message") || "Snippet"}</th>
                              <th className="px-6 py-3 text-end">{t("status") || "Status"}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {paginatedWhatsappLogs.map((row: any) => {
                              const dt = row.createdAt?.toDate?.() ?? null;
                              const fallbackMs = whatsappLogTimestampMs(row);
                              const dateStr = dt
                                ? dt.toLocaleString(language === "ar" ? "ar-EG" : "en-US", {
                                    month: "short",
                                    day: "numeric",
                                    year: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })
                                : fallbackMs
                                  ? new Date(fallbackMs).toLocaleString(language === "ar" ? "ar-EG" : "en-US", {
                                      month: "short",
                                      day: "numeric",
                                      year: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })
                                  : "—";
                              const st = String(row.status || "").toLowerCase();
                              /*
                               * Five states, not two.
                               *
                               * This read `ok = st === "success"` and painted everything else red
                               * as "Failed" — so a message sitting healthily in the send list, or
                               * composed and waiting for a staff member to tap, was reported to the
                               * clinic as a message the patient never got. The clinic's own log was
                               * the least trustworthy thing on the screen: during the hours before
                               * a gateway is connected every message queues, and every one of them
                               * claimed to have failed.
                               *
                               * "received" is the patient writing to us (an opt-out reply), which
                               * is not an outgoing delivery at all and must not be coloured like a
                               * success or a failure.
                               */
                              const tone =
                                st === "success"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-100"
                                  : st === "queued" || st === "manual"
                                    ? "bg-amber-50 text-amber-700 border-amber-100"
                                    : st === "received"
                                      ? "bg-surface-muted text-ink-body border-line"
                                      : "bg-rose-50 text-rose-700 border-rose-100";
                              const label =
                                st === "success"
                                  ? t("sent") || "Sent"
                                  : st === "queued"
                                    ? t("queued") || "In send list"
                                    : st === "manual"
                                      ? t("readyToSend") || "Ready to send"
                                      : st === "received"
                                        ? t("received") || "Received"
                                        : t("failed") || "Failed";
                              return (
                                <tr key={row.id} className="hover:bg-slate-50/50 transition-colors">
                                  <td className="px-6 py-3.5 text-xs font-semibold text-ink-body whitespace-nowrap tabular-nums">
                                    {dateStr}
                                  </td>
                                  <td className="px-4 py-3.5 text-xs font-bold text-slate-800">
                                    {formatWhatsAppLogType(row.type)}
                                  </td>
                                  <td className="px-4 py-3.5 text-xs text-ink-body max-w-md">
                                    <span className="line-clamp-2" title={typeof row.message === "string" ? row.message : ""}>
                                      {messageSnippet(row.message)}
                                    </span>
                                  </td>
                                  <td className="px-6 py-3.5 text-end">
                                    <span
                                      className={`inline-flex items-center px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wide border ${tone}`}
                                    >
                                      {label}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                      </div>

                      {whatsappLogs.length > 0 && whatsappLogPageCount > 1 ? (
                        <div
                          className={`flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50/50 shrink-0 ${
                            isRTL ? "flex-row-reverse" : ""
                          }`}
                        >
                          <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider tabular-nums">
                            {language === "ar"
                              ? `صفحة ${whatsappLogPage} من ${whatsappLogPageCount}`
                              : `Page ${whatsappLogPage} of ${whatsappLogPageCount}`}
                          </span>
                          <div className={`flex flex-wrap items-center gap-2 ${isRTL ? "flex-row-reverse" : ""}`}>
                            <button
                              type="button"
                              disabled={whatsappLogPage <= 1}
                              onClick={() => setWhatsappLogPage((p) => Math.max(1, p - 1))}
                              className="px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wide border border-line bg-surface text-slate-700 hover:bg-surface-subtle disabled:opacity-40 disabled:pointer-events-none transition-colors"
                            >
                              {language === "ar" ? "السابق" : "Prev"}
                            </button>
                            <div className={`flex items-center gap-1 ${isRTL ? "flex-row-reverse" : ""}`}>
                              {pageRange(whatsappLogPage, whatsappLogPageCount).map((num) => (
                                <button
                                  key={num}
                                  type="button"
                                  onClick={() => setWhatsappLogPage(num)}
                                  className={`min-w-[2.25rem] px-2 py-1.5 rounded-xl text-[11px] font-black tabular-nums transition-colors ${
                                    num === whatsappLogPage
                                      ? "bg-slate-900 text-white shadow-sm"
                                      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                                  }`}
                                >
                                  {num}
                                </button>
                              ))}
                            </div>
                            <button
                              type="button"
                              disabled={whatsappLogPage >= whatsappLogPageCount}
                              onClick={() => setWhatsappLogPage((p) => Math.min(whatsappLogPageCount, p + 1))}
                              className="px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wide border border-line bg-surface text-slate-700 hover:bg-surface-subtle disabled:opacity-40 disabled:pointer-events-none transition-colors"
                            >
                              {language === "ar" ? "التالي" : "Next"}
                            </button>
                          </div>
                        </div>
                      ) : null}

                      <div className="border-t border-slate-100 px-6 py-5 bg-surface shrink-0">
                        <div
                          className={`flex flex-wrap items-center justify-between gap-3 mb-1 ${
                            isRTL ? "flex-row-reverse" : ""
                          }`}
                        >
                          <h4
                            className={`text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2 ${
                              isRTL ? "flex-row-reverse" : ""
                            }`}
                          >
                            <Pill size={14} className="text-violet-600 shrink-0" />
                            {language === "ar" ? "سجل الوصفات الطبية" : "Prescription history"}
                          </h4>
                          <button
                            type="button"
                            onClick={() => router.push(`/patients/${encodeURIComponent(id)}/rx`)}
                            className="text-[10px] font-black uppercase tracking-widest text-violet-600 hover:text-violet-800 hover:underline"
                          >
                            {language === "ar" ? "استوديو الوصفات ←" : "Prescription studio →"}
                          </button>
                        </div>
                        <p className="text-[11px] text-ink-muted mb-4 leading-relaxed">
                          {language === "ar"
                            ? "كل الوصفات المحفوظة من الاستوديو (بما فيها الطباعة فقط أو إرسال واتساب). افتح البطاقة للتفاصيل أو إعادة الإرسال."
                            : "All prescriptions saved from Prescription Studio—including print-only saves and WhatsApp shares. Open a card for details, PDF, or WhatsApp."}
                        </p>
                        {prescriptionsHistory.length === 0 ? (
                          <p className="text-xs font-semibold text-slate-400 py-4 text-center rounded-2xl border border-dashed border-line bg-slate-50/50">
                            {language === "ar"
                              ? "لا توجد وصفات محفوظة بعد. أنشئ واحدة من استوديو الوصفات."
                              : "No saved prescriptions yet. Create one in Prescription Studio."}
                          </p>
                        ) : (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                              {paginatedPrescriptions.map((row: any) => {
                                const sentWa = row.sharedViaWhatsapp === true;
                                return (
                                  <button
                                    key={row.id}
                                    type="button"
                                    onClick={() => setSelectedPrescription(row)}
                                    className="text-left rounded-2xl border border-line bg-slate-50/40 hover:bg-surface hover:border-violet-200/80 hover:shadow-md transition-all p-4 group"
                                  >
                                    <div
                                      className={`flex flex-wrap items-center justify-between gap-2 ${
                                        isRTL ? "flex-row-reverse" : ""
                                      }`}
                                    >
                                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider tabular-nums">
                                        {formatPrescriptionCardDate(row)}
                                      </span>
                                      <span
                                        className={`shrink-0 inline-flex px-2 py-0.5 rounded-lg text-[9px] font-black uppercase tracking-wide border ${
                                          sentWa
                                            ? "bg-emerald-50 text-emerald-800 border-emerald-100"
                                            : "bg-surface-muted text-ink-body border-line"
                                        }`}
                                      >
                                        {sentWa
                                          ? language === "ar"
                                            ? "واتساب"
                                            : "WhatsApp sent"
                                          : language === "ar"
                                            ? "محفوظ"
                                            : "Saved"}
                                      </span>
                                    </div>
                                    {row.doctor ? (
                                      <p className="text-[10px] font-bold text-ink-muted mt-2 uppercase tracking-wide">
                                        {String(row.doctor)}
                                      </p>
                                    ) : null}
                                    <p
                                      className={`text-xs text-slate-800 mt-1.5 line-clamp-3 leading-relaxed ${
                                        isRTL ? "text-right" : ""
                                      }`}
                                    >
                                      {prescriptionPreviewText(row)}
                                    </p>
                                    <span className="inline-flex mt-3 text-[10px] font-black text-violet-700 uppercase tracking-wide group-hover:underline">
                                      {language === "ar" ? "اضغط للفتح" : "Tap to open"}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                            {prescriptionHistoryPageCount > 1 ? (
                              <div
                                className={`flex flex-wrap items-center justify-between gap-3 mt-5 pt-4 border-t border-slate-100 ${
                                  isRTL ? "flex-row-reverse" : ""
                                }`}
                              >
                                <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider tabular-nums">
                                  {language === "ar"
                                    ? `صفحة ${prescriptionHistoryPage} من ${prescriptionHistoryPageCount}`
                                    : `Page ${prescriptionHistoryPage} of ${prescriptionHistoryPageCount}`}
                                </span>
                                <div className={`flex flex-wrap items-center gap-2 ${isRTL ? "flex-row-reverse" : ""}`}>
                                  <button
                                    type="button"
                                    disabled={prescriptionHistoryPage <= 1}
                                    onClick={() =>
                                      setPrescriptionHistoryPage((p) => Math.max(1, p - 1))
                                    }
                                    className="px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wide border border-line bg-surface text-slate-700 hover:bg-surface-subtle disabled:opacity-40 disabled:pointer-events-none transition-colors"
                                  >
                                    {language === "ar" ? "السابق" : "Prev"}
                                  </button>
                                  <div className={`flex items-center gap-1 ${isRTL ? "flex-row-reverse" : ""}`}>
                                    {pageRange(prescriptionHistoryPage, prescriptionHistoryPageCount).map(
                                      (num) => (
                                        <button
                                          key={num}
                                          type="button"
                                          onClick={() => setPrescriptionHistoryPage(num)}
                                          className={`min-w-[2.25rem] px-2 py-1.5 rounded-xl text-[11px] font-black tabular-nums transition-colors ${
                                            num === prescriptionHistoryPage
                                              ? "bg-violet-700 text-white shadow-sm"
                                              : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                                          }`}
                                        >
                                          {num}
                                        </button>
                                      )
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={prescriptionHistoryPage >= prescriptionHistoryPageCount}
                                    onClick={() =>
                                      setPrescriptionHistoryPage((p) =>
                                        Math.min(prescriptionHistoryPageCount, p + 1)
                                      )
                                    }
                                    className="px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wide border border-line bg-surface text-slate-700 hover:bg-surface-subtle disabled:opacity-40 disabled:pointer-events-none transition-colors"
                                  >
                                    {language === "ar" ? "التالي" : "Next"}
                                  </button>
                                </div>
                              </div>
                            ) : null}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {familyMembers.length > 0 && (
                   <div className="bg-surface rounded-2xl p-5 border border-slate-100 shadow-[0_2px_10px_-3px_rgba(6,81,237,0.05)]">
                      <h3 className="text-[10px] font-bold text-ink-muted uppercase tracking-widest mb-4 flex items-center gap-2"><Users size={14} className="text-blue-500"/> {language === "ar" ? "أفراد العيلة المرتبطين" : "Connected Family Profile"}</h3>
                      <div className="flex flex-wrap gap-3">
                         {familyMembers.map((member: any) => (
                            <button key={member.id} onClick={() => router.push(`/patients/${member.id}`)} className="flex items-center gap-3 px-4 py-2.5 bg-surface-subtle hover:bg-accent-tint border border-slate-100 hover:border-accent-soft rounded-xl transition-all duration-200 hover:shadow-sm group">
                               <div className="text-left">
                                  <div className="text-sm font-bold text-ink group-hover:text-accent-strong transition-colors">{member.name}</div>
                                  <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mt-0.5">{calculateAge(member.dateOfBirth)} {language === "ar" ? "سنة" : "Y"} · {language === "ar" ? ({ Male: "ذكر", Female: "أنثى" } as Record<string, string>)[member.gender] ?? member.gender : member.gender}</div>
                               </div>
                            </button>
                         ))}
                      </div>
                   </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                   {/* Integrated Financial Summary Snapshot — not for a dentist in chair mode without See patient money. */}
                   <div className={`bg-surface rounded-2xl p-5 md:p-6 border border-slate-100 shadow-[0_2px_10px_-3px_rgba(6,81,237,0.05)] flex flex-col h-[480px] ${moneyOk ? "" : "hidden"}`}>
                       <div className="flex items-center justify-between mb-5 shrink-0">
                           <h3 className="text-[10px] font-bold text-ink-muted uppercase tracking-widest flex items-center gap-2"><Wallet size={14} className="text-emerald-500"/> {language === "ar" ? "ملخص الحساب" : "Financial Snapshot"}</h3>
                           <button onClick={() => selectTab('finance')} className="text-[10px] font-bold text-accent uppercase tracking-widest hover:underline">{language === "ar" ? "عرض الحساب كامل" : "View Full Ledger"}</button>
                       </div>

                       <div className="grid grid-cols-2 gap-3 mb-6 shrink-0">
                           <div className="bg-surface-subtle p-4 rounded-xl border border-slate-100 hover:border-line transition-colors">
                               <p className="text-[9px] font-bold text-ink-muted uppercase tracking-widest">{language === "ar" ? "إجمالي المطلوب" : "Total Billed"}</p>
                               <p className="text-xl font-bold text-ink mt-1 tabular-nums tracking-tight">{totalBilled.toLocaleString()} <span className="text-xs text-slate-400">{currencyUnit(clinicRxInfo?.currency as string | undefined, language === "ar")}</span></p>
                           </div>
                           <div className="bg-emerald-50/50 p-4 rounded-xl border border-emerald-100/50 hover:border-emerald-200 transition-colors">
                               <p className="text-[9px] font-bold text-emerald-600/70 uppercase tracking-widest">{language === "ar" ? "إجمالي المدفوع" : "Total Paid"}</p>
                               <p className="text-xl font-bold text-emerald-600 mt-1 tabular-nums tracking-tight">{totalPaid.toLocaleString()} <span className="text-xs text-emerald-400">{currencyUnit(clinicRxInfo?.currency as string | undefined, language === "ar")}</span></p>
                           </div>
                       </div>

                       <div className="flex-1 flex flex-col overflow-hidden">
                           <h4 className="text-[10px] font-bold text-ink-muted uppercase tracking-widest mb-3 pb-2 border-b border-slate-100 shrink-0">{language === "ar" ? "آخر الحركات" : "Recent Activity"}</h4>
                           <div className="flex-1 overflow-y-auto custom-scrollbar pr-2 space-y-3">
                               {recentTransactions.length === 0 ? (
                                   <div className="h-full flex flex-col items-center justify-center text-slate-400 opacity-60">
                                       <CreditCard size={32} className="mb-2"/>
                                       <p className="font-bold text-xs">{language === "ar" ? "مفيش حركات متسجلة لسه." : "No transactions logged yet."}</p>
                                   </div>
                               ) : (
                                   recentTransactions.map((t: any) => (
                                       <div key={t.id} className="flex justify-between items-center bg-surface border border-slate-100 hover:border-line p-4 rounded-2xl shadow-sm transition-all group">
                                           <div>
                                               <p className="text-xs font-black text-ink group-hover:text-accent transition-colors">{t.description}</p>
                                               <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mt-1">{t.createdAt ? new Date(t.createdAt.toMillis()).toLocaleDateString(language === "ar" ? "ar-EG" : "en-US") : ''}</p>
                                           </div>
                                           <div className={`text-sm font-black tabular-nums bg-surface-subtle px-3 py-1.5 rounded-xl border border-slate-100 ${t.type === 'payment' ? 'text-emerald-600' : 'text-ink'}`}>
                                               {t.type === 'payment' ? `+${Number(t.paid).toLocaleString()}` : `-${Number(t.cost).toLocaleString()}`} {currencyUnit(clinicRxInfo?.currency as string | undefined, language === "ar")}
                                           </div>
                                       </div>
                                   ))
                               )}
                           </div>
                       </div>
                   </div>

                   {/* Appointments Timeline (Visual Stepper with fixed container) */}
                   <div className="bg-surface rounded-2xl p-5 md:p-6 border border-slate-100 shadow-[0_2px_10px_-3px_rgba(6,81,237,0.05)] flex flex-col h-[480px]">
                      <h3 className="text-[10px] font-bold text-ink-muted uppercase tracking-widest mb-5 flex items-center gap-2 shrink-0"><CalendarDays size={14} className="text-blue-500"/> {language === "ar" ? "سجل المواعيد" : "Appointments Timeline"}</h3>
                      
                      <div className="flex-1 overflow-y-auto custom-scrollbar pr-4">
                          {appointmentTimeline.length === 0 ? (
                              <div className="h-full flex flex-col items-center justify-center text-slate-400 opacity-60">
                                  <CalendarDays size={48} className="mb-3"/>
                                  <p className="font-bold text-sm">{language === "ar" ? "مفيش مواعيد للمريض ده." : "No appointments found for this patient."}</p>
                              </div>
                          ) : (
                              <div className="relative pl-6 border-l-2 border-slate-100 space-y-8 ml-3 py-2">
                                 {appointmentTimeline.map((appt: any) => {
                                     const style = getTimelineStyle(appt.status, language === "ar");
                                     const Icon = style.icon;
                                     const appointmentDate = appt.date || "—";
                                     const appointmentTime = appt.time || "—";
                                     const appointmentDoctor = appt.doctorName || appt.doctor || generalDoctorLabel(language);
                                     const appointmentReason = appt.treatment || (t("generalConsultation") || "General consultation");
                                     const appointmentNotes = appt.notes || (language === "ar" ? "مفيش ملاحظات إضافية." : "No extra notes.");
                                     const eventTime = appt.createdAt
                                       ? new Date(appt.createdAt.toMillis()).toLocaleString(language === "ar" ? "ar-EG" : "en-US", { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
                                       : '';

                                     return (
                                        <div key={appt.id} className="relative group">
                                            {/* Stepper Node */}
                                            <div className={`absolute -left-[37px] top-0 w-8 h-8 rounded-full ring-4 ring-white shadow-sm flex items-center justify-center ${style.color} transition-transform group-hover:scale-110`}>
                                                <Icon size={14} className="text-white" />
                                            </div>
                                            
                                            {/* Content Bubble */}
                                            <div className="bg-white border border-slate-100 shadow-sm rounded-[1.5rem] rounded-tl-sm p-5 hover:shadow-md hover:border-slate-200 transition-all duration-300 relative before:absolute before:top-3 before:-left-[7px] before:w-3 before:h-3 before:bg-white before:border-l before:border-b before:border-slate-100 before:rotate-45">
                                                <div className="flex flex-wrap gap-y-2 justify-between items-center mb-4">
                                                    <div className="flex items-center gap-3">
                                                        <span className={`text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-lg border shadow-sm ${style.color.split(' ')[0].replace('bg-', 'text-')} bg-surface-subtle border-slate-200/60`}>
                                                            {language === "ar" ? getAppointmentStageLabel(appt.status || "Scheduled", "ar") : appt.status || "Scheduled"}
                                                        </span>
                                                        <span className="text-sm font-black text-slate-800">{language === "ar" ? "تحديث الموعد" : "Appointment Update"}</span>
                                                    </div>
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-surface-subtle px-2 py-1 rounded-md">
                                                        {eventTime}
                                                    </span>
                                                </div>
                                                
                                                <div className="bg-surface-subtle rounded-xl p-4 mb-4 border border-slate-100">
                                                    <p className="text-sm font-semibold text-slate-700 leading-relaxed">
                                                        {appointmentNotes}
                                                    </p>
                                                </div>
                                                
                                                <div className="flex flex-wrap gap-2">
                                                    <span className="text-[10px] font-bold uppercase tracking-widest text-ink-muted bg-surface border border-line px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                                                        <CalendarDays size={12} className="text-blue-500"/> {language === "ar" ? "التاريخ:" : "Date:"} {appointmentDate} {appointmentTime}
                                                    </span>
                                                    <span className="text-[10px] font-bold uppercase tracking-widest text-ink-muted bg-surface border border-line px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                                                        <User size={12} className="text-emerald-500"/> {language === "ar" ? "الطبيب:" : "Doctor:"} {appointmentDoctor}
                                                    </span>
                                                    <span className="text-[10px] font-bold uppercase tracking-widest text-ink-muted bg-surface border border-line px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                                                        <Stethoscope size={12} className="text-rose-500"/> {t("reasonForVisit") || "Reason for Visit"}: {appointmentReason}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                     );
                                 })}
                              </div>
                          )}
                      </div>
                   </div>
                </div>
             </div>
          )}

          {activeTab === "clinical" && canViewClinical && (
            <div className="animate-in fade-in duration-300 mt-6">
              <PatientClinical patient={patient} onOpenLab={canViewLab ? () => selectTab("lab") : undefined} />
            </div>
          )}

          {/* --- TREATMENT PLAN TAB --- */}
          {activeTab === "plan" && canViewClinical && (
            <div className="animate-in fade-in duration-300 mt-6">
              <PatientTreatmentPlanTab patientId={id} patient={patient} clinicInfo={clinicRxInfo} />
            </div>
          )}

          {/* --- TIMELINE TAB --- */}
          {activeTab === "timeline" && (
             <div className="animate-in fade-in duration-300">
                {/* Treatment prices show to a dentist too (owner 2026-12-15); only the balance and Money tab follow moneyOk. */}
                <PatientTimelineTab patientId={patient.id} hideMoney={false} />
             </div>
          )}
          
          {/* --- FINANCE TAB --- */}
          {activeTab === "finance" && (
            <div className="animate-in fade-in duration-300 mt-6">
                <PatientFinance
                  patientId={id}
                  readOnly={chair}
                  showOrtho={canViewOrthoMoney}
                  onOpenOrtho={canViewOrthoMoney ? () => selectTab("ortho") : undefined}
                />
            </div>
          )}

          {/* --- RECEIPTS TAB (every receipt printed for this patient) --- */}
          {activeTab === "receipts" && moneyOk && (
            <div className="animate-in fade-in duration-300 mt-6">
                <PatientReceiptsTab patientId={id} patientName={patient.name || ""} />
            </div>
          )}
          {activeTab === "ortho" && canViewOrthoTab && (
            <div className="animate-in fade-in duration-300 mt-6 space-y-6">
                <OrthoDiagnosisSection
                  patientId={id}
                  canWrite={canWriteOrtho}
                  file={orthoClinical.file}
                  oldRecord={orthoClinical.oldRecord}
                  loading={orthoClinical.loading}
                />
                <OrthoVisitsSection
                  patientId={id}
                  canWrite={canWriteOrtho}
                  canRemove={canRemoveOrthoVisit}
                  file={orthoClinical.file}
                  visits={orthoClinical.visits}
                  loading={orthoClinical.loading}
                  {...(canBookOrthoNext ? { onBookNext: bookOrthoNext } : {})}
                />
                {canViewOrthoMoney && <OrthoCaseCard patientId={id} />}
            </div>
          )}

          {activeTab === "lab" && canViewLab && (
            <div className="animate-in fade-in duration-300 mt-6">
                <PatientLabTab patientId={id} patient={patient} hideMoney={!moneyOk} />
            </div>
          )}

          {activeTab === "insurance" && (
            <div className="animate-in fade-in duration-300 mt-6">
                <PatientInsuranceTab patientId={id} patient={patient} />
            </div>
          )}

          {/* --- NOTES TAB (every note in the system, one timeline) --- */}
          {activeTab === "notes" && (
            <div className="animate-in fade-in duration-300 mt-6">
              <PatientNotesTab
                patientId={id as string}
                patient={patient}
                appointments={appointmentTimeline}
                media={patientMedia}
                prescriptions={prescriptionsHistory}
                onJumpToTab={(tab) => selectTab(tab)}
              />
            </div>
          )}

          {/* --- X-RAYS & CLINICAL PHOTOS TAB --- */}
          {activeTab === "xrays" && (
            <div className="animate-in fade-in duration-300 mt-6">
              <PatientMediaGallery
                patientId={id as string}
                patientName={patient?.name || ""}
                patientMedia={patientMedia}
                language={language}
                isRTL={isRTL}
                user={user}
              />
            </div>
          )}

          {/* --- PRESCRIPTIONS TAB --- */}
          {activeTab === "prescriptions" && (
            <div className="animate-in fade-in duration-300 space-y-6 mt-6">
              <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-surface p-6 rounded-2xl border border-slate-100 shadow-sm ${isRTL ? "text-right" : ""}`}>
                <div>
                  <h3 className="text-lg font-black text-ink flex items-center gap-2">
                    <Pill className="text-violet-600" size={22} />
                    {language === "ar" ? "سجل الروشتات والوصفات الطبية" : "Prescriptions & Medications"}
                  </h3>
                  <p className="text-xs text-ink-muted font-medium mt-1">
                    {language === "ar"
                      ? "عرض كل الوصفات الطبية المسجلة للمريض أو كتابة روشتة جديدة وتحميلها PDF."
                      : "View all prescription records, print PDF copies, or write a new prescription for this patient."}
                  </p>
                </div>
                
                <button
                  onClick={() => router.push(`/patients/${id}/rx`)}
                  data-tour="rx-open"
                  className="bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs px-5 py-3 rounded-xl transition-all shadow-md shadow-violet-600/20 flex items-center gap-2 shrink-0 active:scale-95"
                >
                  <FilePlus size={16} />
                  <span>{language === "ar" ? "كتابة روشتة جديدة" : "Write New Prescription"}</span>
                </button>
              </div>

              {/* Prescriptions History Grid */}
              {prescriptionsHistory.length === 0 ? (
                <div className="text-center py-16 px-4 bg-surface rounded-3xl border border-dashed border-line space-y-3">
                  <div className="w-16 h-16 bg-violet-50 text-violet-600 rounded-2xl flex items-center justify-center mx-auto shadow-sm">
                    <Pill size={32} />
                  </div>
                  <h4 className="font-bold text-slate-800 text-sm">
                    {language === "ar" ? "لا توجد روشتات مسجلة للمريض بعد" : "No saved prescriptions yet"}
                  </h4>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    {language === "ar"
                      ? "اضغط على زر كتابة روشتة جديدة بالأعلى لإعداد وتجهيز وصفة طبية قابلة للطباعة والإرسال."
                      : "Click the write prescription button above to generate a print-ready or WhatsApp prescription."}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {paginatedPrescriptions.map((row: any) => {
                      const sentWa = row.sharedViaWhatsapp === true;
                      return (
                        <div
                          key={row.id}
                          className="bg-surface rounded-2xl border border-slate-200/80 p-5 shadow-sm hover:shadow-md hover:border-violet-200 transition-all flex flex-col justify-between gap-3"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <span className="text-xs font-black text-slate-400 uppercase tracking-wider tabular-nums">
                                {formatPrescriptionCardDate(row)}
                              </span>
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide border ${
                                  sentWa
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-surface-muted text-ink-body border-line"
                                }`}
                              >
                                {sentWa
                                  ? language === "ar" ? "تم الإرسال واتساب" : "WhatsApp sent"
                                  : language === "ar" ? "محفوظة" : "Saved"}
                              </span>
                            </div>

                            {row.doctor && (
                              <p className="text-xs font-bold text-slate-700 flex items-center gap-1 mb-2">
                                <Stethoscope size={14} className="text-violet-600" />
                                {String(row.doctor)}
                              </p>
                            )}

                            <p className="text-xs text-ink-body line-clamp-3 leading-relaxed bg-surface-subtle p-3 rounded-xl border border-slate-100 font-medium">
                              {prescriptionPreviewText(row)}
                            </p>
                          </div>

                          <div className="flex items-center justify-between pt-3 border-t border-slate-100 gap-2">
                            <button
                              onClick={() => setSelectedPrescription(row)}
                              className="text-xs font-bold text-violet-700 hover:text-violet-900 hover:underline flex items-center gap-1"
                            >
                              <Eye size={14} /> {language === "ar" ? "عرض الروشتة والطباعة" : "View PDF & Print"}
                            </button>
                            <button
                              onClick={async () => {
                                try {
                                  await deleteRecord(clinicId || "", "prescriptions", row.id);
                                  showToast(
                                    language === "ar" ? "تم النقل إلى المحذوفات" : "Moved to Recently Deleted",
                                    "success"
                                  );
                                } catch (e) {
                                  showToast(
                                    e instanceof RecycleBinError
                                      ? e.message
                                      : language === "ar" ? "تعذر الحذف" : "Failed to delete",
                                    "error"
                                  );
                                }
                              }}
                              className="text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50 transition-colors"
                              title={language === "ar" ? "حذف" : "Delete"}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {prescriptionHistoryPageCount > 1 && (
                    <div className="flex items-center justify-between pt-4 border-t border-line">
                      <span className="text-xs font-bold text-ink-muted">
                        {language === "ar"
                          ? `صفحة ${prescriptionHistoryPage} من ${prescriptionHistoryPageCount}`
                          : `Page ${prescriptionHistoryPage} of ${prescriptionHistoryPageCount}`}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          disabled={prescriptionHistoryPage <= 1}
                          onClick={() => setPrescriptionHistoryPage((p) => p - 1)}
                          className="px-3 py-1.5 rounded-lg border border-line text-xs font-bold text-slate-700 disabled:opacity-40"
                        >
                          {language === "ar" ? "السابق" : "Prev"}
                        </button>
                        <button
                          disabled={prescriptionHistoryPage >= prescriptionHistoryPageCount}
                          onClick={() => setPrescriptionHistoryPage((p) => p + 1)}
                          className="px-3 py-1.5 rounded-lg border border-line text-xs font-bold text-slate-700 disabled:opacity-40"
                        >
                          {language === "ar" ? "التالي" : "Next"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Prescription detail (from prescriptions collection) */}
        {selectedPrescription && (
          <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center z-[110] p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div
              className={`bg-white rounded-[1.75rem] w-full max-w-lg shadow-2xl border border-slate-100 max-h-[min(90vh,680px)] flex flex-col animate-in zoom-in-95 duration-200 ${
                isRTL ? "text-right" : ""
              }`}
              dir={isRTL ? "rtl" : "ltr"}
            >
              <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4 border-b border-slate-100 shrink-0">
                <div className="min-w-0">
                  <h2 className="text-lg font-black text-ink tracking-tight flex items-center gap-2">
                    <Pill size={18} className="text-violet-600 shrink-0" />
                    {language === "ar" ? "تفاصيل الوصفة" : "Prescription"}
                  </h2>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1 tabular-nums">
                    {formatPrescriptionCardDate(selectedPrescription)}
                    {selectedPrescription.sharedViaWhatsapp === true ? (
                      <span className="ms-2 text-emerald-600">
                        {language === "ar" ? "· أُرسل واتساب" : "· WhatsApp sent"}
                      </span>
                    ) : (
                      <span className="ms-2 text-ink-muted">
                        {language === "ar" ? "· محفوظ محلياً" : "· Saved locally"}
                      </span>
                    )}
                  </p>
                  {selectedPrescription.doctor ? (
                    <p className="text-xs font-bold text-ink-body mt-2">
                      {String(selectedPrescription.doctor)}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPrescription(null)}
                  className="p-2.5 rounded-xl bg-surface-subtle hover:bg-surface-muted text-ink-muted hover:text-ink transition-colors shrink-0"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-6 py-4 custom-scrollbar min-h-0 space-y-4">
                {selectedPrescription.diagnosis ? (
                  <div>
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
                      {language === "ar" ? "التشخيص" : "Diagnosis"}
                    </p>
                    <p className="text-sm font-semibold text-slate-800 mt-1 leading-relaxed">
                      {String(selectedPrescription.diagnosis)}
                    </p>
                  </div>
                ) : null}
                <div>
                  <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2">
                    {language === "ar" ? "الأدوية" : "Medications"}
                  </p>
                  <ul className="space-y-3">
                    {normalizeRxItemsFromRecord(selectedPrescription.drugs).map((item, idx) => (
                      <li
                        key={item.id}
                        className="text-sm border border-slate-100 rounded-xl p-3 bg-slate-50/60"
                      >
                        <span className="font-black text-ink">
                          {idx + 1}. {item.name}
                        </span>
                        {item.dose ? (
                          <p className="text-xs font-bold text-slate-700 mt-1">• {item.dose}</p>
                        ) : null}
                        {item.note ? (
                          <p className="text-[11px] font-semibold text-ink-muted mt-1">
                            {language === "ar" ? "ملاحظة: " : "Note: "}
                            {item.note}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {normalizeRxItemsFromRecord(selectedPrescription.drugs).length === 0 ? (
                    <p className="text-xs text-ink-muted font-semibold">
                      {language === "ar" ? "لا توجد أدوية مسجلة." : "No medications on file."}
                    </p>
                  ) : null}
                </div>
              </div>
              <div
                className={`flex flex-wrap gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/60 shrink-0 ${
                  isRTL ? "flex-row-reverse" : ""
                }`}
              >
                <button
                  type="button"
                  disabled={downloadingPrescriptionPdf}
                  onClick={() => void handleDownloadPrescriptionPdf(selectedPrescription)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-xs font-black uppercase tracking-wide border border-line bg-surface text-slate-800 hover:bg-surface-subtle transition-colors disabled:opacity-50"
                >
                  {downloadingPrescriptionPdf ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Printer size={16} />
                  )}
                  {language === "ar" ? "PDF / طباعة" : "PDF / print"}
                </button>
                {canSendPdf && (
                <button
                  type="button"
                  disabled={
                    sendingPrescriptionPdf ||
                    patient?.whatsappOptOut === true ||
                    normalizeRxItemsFromRecord(selectedPrescription.drugs).length === 0
                  }
                  onClick={() => void handleSendPrescriptionPdfWhatsApp(selectedPrescription)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-xs font-black uppercase tracking-wide bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 disabled:pointer-events-none"
                  title={
                    patient?.whatsappOptOut === true
                      ? language === "ar"
                        ? "المريض خارج أتمتة واتساب"
                        : "Patient opted out of WhatsApp"
                      : undefined
                  }
                >
                  {sendingPrescriptionPdf ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <MessageCircle size={16} />
                  )}
                  {language === "ar" ? "واتساب (PDF)" : "WhatsApp (PDF)"}
                </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedPrescription(null)}
                  className={`inline-flex items-center justify-center px-4 py-3 rounded-xl text-xs font-black uppercase tracking-wide text-ink-body hover:bg-surface-muted transition-colors ${
                    isRTL ? "mr-auto" : "ml-auto"
                  }`}
                >
                  {language === "ar" ? "إغلاق" : "Close"}
                </button>
              </div>
            </div>
          </div>
        )}

        {patient && (
          <CallReminderDialog
            isOpen={callReminderOpen}
            onClose={() => setCallReminderOpen(false)}
            patient={{ id, name: String(patient.name || "") }}
            source="patient"
          />
        )}

        {/* The Ortho tab's "Book next visit": the booking pop-up, nothing saved until its confirm. */}
        <OrthoNextVisitHost request={orthoNext} onClose={() => setOrthoNext(null)} />

        {/* --- EDIT MODAL --- */}
        {isEditModalOpen && (
           <div className="fixed inset-0 bg-slate-900/30 flex items-center justify-center z-[100] p-4 backdrop-blur-md animate-in fade-in duration-200">
              <div className="bg-white rounded-[2.5rem] p-5 sm:p-8 w-full max-w-lg shadow-[0_20px_60px_-15px_rgba(0,0,0,0.1)] border border-slate-100 animate-in zoom-in-95 flex flex-col max-h-[90vh]">
                 <div className="flex justify-between items-center gap-3 mb-6 pb-4 border-b border-slate-100">
                    <div className="min-w-0">
                        <h2 className="text-xl font-black text-slate-900 tracking-tight">{t('editProfile')}</h2>
                        <p className="text-xs font-semibold text-ink-muted mt-1">{t('editProfileSubtitle')}</p>
                    </div>
                    <button onClick={() => setIsEditModalOpen(false)} aria-label={language === 'ar' ? 'إغلاق' : 'Close'} className="shrink-0 bg-surface-subtle hover:bg-surface-muted text-slate-400 hover:text-ink p-2.5 rounded-full transition-colors"><X size={18}/></button>
                 </div>

                 <form onSubmit={handleUpdate} className="space-y-4 overflow-y-auto pe-2 flex-1 custom-scrollbar">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                       <Input label={t('firstName')} value={editFirstName} onChange={setEditFirstName} />
                       <Input label={t('lastName')} value={editLastName} onChange={setEditLastName} />
                    </div>
                    {/* Phone gets its own full-width row: inside half a column on a phone the country
                        select and the number squeezed to "Egy" + four digits. */}
                    <div>
                       <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">{t('phone')}</label>
                       <div className="flex gap-2">
                         <select
                           value={editCountryCode}
                           onChange={e => setEditCountryCode(e.target.value)}
                           className="shrink-0 w-auto max-w-[45%] px-3 py-3 bg-surface-subtle border border-slate-200/60 rounded-xl font-bold text-ink outline-none focus:bg-surface focus:ring-4 focus:ring-accent-soft/10 focus:border-blue-400 transition-all appearance-none cursor-pointer"
                         >
                           {COUNTRY_CODE_OPTIONS.map((opt) => (
                             <option key={opt.code} value={opt.code}>{opt.label}</option>
                           ))}
                         </select>
                         <input
                           value={editPhone}
                           onChange={e => setEditPhone(e.target.value)}
                           placeholder="1001234567"
                           dir="ltr"
                           inputMode="tel"
                           className="flex-1 min-w-0 px-4 py-3 bg-surface-subtle border border-slate-200/60 rounded-xl font-bold text-ink outline-none focus:bg-surface focus:ring-4 focus:ring-accent-soft/10 focus:border-blue-400 transition-all"
                         />
                       </div>
                    </div>
                    <div>
                       <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">{t('patientBirthDate')}</label>
                       <input type="date" value={editDob} onChange={e => setEditDob(e.target.value)} className="w-full min-w-0 px-4 py-3 bg-surface-subtle border border-slate-200/60 rounded-xl font-bold text-ink outline-none focus:bg-surface focus:ring-4 focus:ring-accent-soft/10 focus:border-blue-400 transition-all"/>
                    </div>
                    <Input label={t('address')} value={editAddress} onChange={setEditAddress} />
                    <Input label={language === 'ar' ? 'كود ملف الأشعة' : 'X-ray file code'} value={editXrayCode} onChange={setEditXrayCode} />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                       <div>
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">{t('gender')}</label>
                          <div className="relative">
                              <select value={editGender} onChange={e => setEditGender(e.target.value)} className="w-full px-4 py-3 bg-surface-subtle border border-slate-200/60 rounded-xl font-bold text-ink outline-none appearance-none focus:bg-surface focus:ring-4 focus:ring-accent-soft/10 focus:border-blue-400 transition-all cursor-pointer">
                                 <option value="Male">{t('male')}</option>
                                 <option value="Female">{t('female')}</option>
                              </select>
                              <ChevronDown size={14} className="absolute top-1/2 -translate-y-1/2 end-4 text-slate-400 pointer-events-none"/>
                          </div>
                       </div>
                       <div>
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">{t('status')}</label>
                          <div className="relative">
                              <select value={editStatus} onChange={e => setEditStatus(e.target.value)} className="w-full px-4 py-3 bg-surface-subtle border border-slate-200/60 rounded-xl font-bold text-ink outline-none appearance-none focus:bg-surface focus:ring-4 focus:ring-accent-soft/10 focus:border-blue-400 transition-all cursor-pointer">
                                 <option value="Active">{t('statusActive')}</option>
                                 <option value="Archived">{t('statusArchived')}</option>
                              </select>
                              <ChevronDown size={14} className="absolute top-1/2 -translate-y-1/2 end-4 text-slate-400 pointer-events-none"/>
                          </div>
                       </div>
                    </div>
                    <div>
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">{t('referralSource') || "Referral"}</label>
                        <div className="relative">
                            <PatientSourceSelect
                              value={editReferral}
                              onChange={setEditReferral}
                              sources={sourceOptions}
                              ads={adOptions}
                              isAr={language === "ar"}
                              currentAd={patient?.referralAd}
                              placeholder={t('selectPlaceholder')}
                              className="w-full px-4 py-3 pe-10 bg-surface-subtle border border-slate-200/60 rounded-xl font-bold text-ink outline-none appearance-none focus:bg-surface focus:ring-4 focus:ring-accent-soft/10 focus:border-blue-400 transition-all cursor-pointer"
                            />
                        </div>
                    </div>
                    <div>
                        <label className="text-[10px] font-black text-rose-500 uppercase tracking-widest mb-2 flex items-center gap-1.5"><AlertCircle size={12}/> {t('allergies') || "Allergies"}</label>
                        <input value={editAllergies} onChange={e => setEditAllergies(e.target.value)} placeholder={language === 'ar' ? 'مثال: بنسلين — اتركه فارغاً إن لم يُسأل' : 'e.g. Penicillin — leave blank if not asked'} className="w-full px-4 py-3 bg-rose-50/50 border border-rose-200 rounded-xl font-bold text-rose-900 outline-none focus:bg-surface focus:ring-4 focus:ring-rose-500/10 focus:border-rose-400 transition-all placeholder:font-medium placeholder:text-rose-300"/>
                    </div>
                    <div>
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">{language === 'ar' ? 'التاريخ الطبي' : 'Medical history'}</label>
                        <input value={editMedicalHistory} onChange={e => setEditMedicalHistory(e.target.value)} placeholder={language === 'ar' ? 'مثال: سكري، ضغط — اتركه فارغاً إن لم يُسأل' : 'e.g. Diabetes, hypertension — leave blank if not asked'} className="w-full px-4 py-3 bg-surface-subtle border border-line rounded-xl font-bold text-ink outline-none focus:bg-surface focus:ring-4 focus:ring-primary-500/10 focus:border-primary-400 transition-all placeholder:font-medium placeholder:text-slate-300"/>
                    </div>

                    {/* Only clinics that do insurance work see this: a clinic with no insurer configured has
                        no number to record, and the block would only ask a question nobody can answer. */}
                    {insurers.length > 0 && (
                      <div className="pt-4 border-t border-slate-100">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">
                          {language === 'ar' ? 'أرقام العضوية في التأمين' : 'Insurance member numbers'}
                        </label>
                        <p className="text-[11px] font-semibold text-slate-400 mb-3">
                          {language === 'ar' ? 'يُطبع قبل الاسم في كشف حساب شركة التأمين، مثل (A1B2).' : "Printed in front of the name on the insurer's claim statement, e.g. (A1B2)."}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {insurers.map((p) => p.format === "metlife" ? (
                            <div key={p.id} className="sm:col-span-2">
                              <label className="text-[11px] font-bold text-ink-body mb-1 block">{language === 'ar' ? (p.nameAr || p.name) : p.name}</label>
                              <div className="grid gap-3 sm:grid-cols-3">
                                {([
                                  ["policyNumber", language === 'ar' ? 'رقم الوثيقة' : 'Policy number'],
                                  ["certificateNumber", language === 'ar' ? 'رقم الشهادة' : 'Certificate number'],
                                  ["dependentCode", language === 'ar' ? 'كود المعال' : 'Dependent code'],
                                ] as const).map(([field, label]) => (
                                  <div key={field}>
                                    <label className="text-[10px] font-bold text-slate-400 mb-1 block">{label}</label>
                                    <input
                                      value={insuranceEntry(p.id)[field] || ""}
                                      onChange={(e) => setMetlifeBox(p.id, field, e.target.value)}
                                      dir="ltr"
                                      className="w-full px-4 py-3 bg-surface-subtle border border-line rounded-xl font-bold text-ink outline-none focus:bg-surface focus:ring-4 focus:ring-primary-500/10 focus:border-primary-400 transition-all placeholder:font-medium placeholder:text-slate-300"
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div key={p.id}>
                              <label className="text-[11px] font-bold text-ink-body mb-1 block">{language === 'ar' ? (p.nameAr || p.name) : p.name}</label>
                              <input
                                value={insuranceEntry(p.id).memberNumber}
                                onChange={(e) => setEditInsurance((prev) => ({ ...prev, [p.id]: e.target.value }))}
                                placeholder="A1B2"
                                dir="ltr"
                                className="w-full px-4 py-3 bg-surface-subtle border border-line rounded-xl font-bold text-ink outline-none focus:bg-surface focus:ring-4 focus:ring-primary-500/10 focus:border-primary-400 transition-all placeholder:font-medium placeholder:text-slate-300"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    
                    <div className="flex gap-4 pt-6 border-t border-slate-100 mt-6">
                       <Protect permission="patients.delete">
                         <button 
                             type="button" 
                             onClick={handleDeletePatient} data-tour="patient-delete"
                             disabled={isDeleting}
                             title="Delete Patient"
                             className="px-5 py-4 bg-rose-50 text-rose-600 rounded-2xl font-black shadow-sm border border-rose-100 hover:-translate-y-0.5 active:scale-95 transition-all flex items-center justify-center hover:bg-rose-100 disabled:opacity-50 shrink-0"
                         >
                             {isDeleting ? <Loader2 size={20} className="animate-spin" /> : <Trash2 size={20} />}
                         </button>
                       </Protect>
                       <button type="submit" className="flex-1 bg-accent text-ink-on-accent py-4 rounded-2xl font-black text-sm shadow-lg hover:shadow-xl hover:-translate-y-0.5 active:scale-95 transition-all hover:bg-accent-strong">
                          {t('updateProfile') || "Save Changes"}
                       </button>
                    </div>
                 </form>
              </div>
           </div>
        )}
        {/* LIGHTBOX PREVIEW MODAL FOR X-RAYS & PHOTOS */}
        {selectedLightboxMedia && (
          <div className="fixed inset-0 bg-slate-955/90 z-[120] flex flex-col items-center justify-between p-4 sm:p-8 backdrop-blur-md animate-in fade-in duration-200">
            <div className="w-full max-w-5xl flex items-center justify-between text-white shrink-0 mb-4">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Camera size={18} className="text-accent" />
                  {selectedLightboxMedia.filename || "Radiograph Preview"}
                </h3>
                <p className="text-xs text-slate-400">
                  {selectedLightboxMedia.category} • {selectedLightboxMedia.uploadedBy || "Staff"}
                </p>
              </div>
              
              <div className="flex items-center gap-3">
                <a
                  href={selectedLightboxMedia.url}
                  target="_blank"
                  rel="noreferrer"
                  download
                  className="bg-white/10 hover:bg-white/20 text-white font-bold text-xs px-4 py-2 rounded-xl transition-all flex items-center gap-1.5"
                >
                  <Download size={16} /> {language === "ar" ? "تحميل" : "Download"}
                </a>
                <button
                  onClick={() => setSelectedLightboxMedia(null)}
                  className="p-2 text-slate-400 hover:text-white hover:bg-white/10 rounded-full transition-colors"
                >
                  <X size={22} />
                </button>
              </div>
            </div>

            <div className="flex-1 w-full max-w-5xl flex items-center justify-center overflow-hidden">
              <img
                src={selectedLightboxMedia.url}
                alt="Fullsize preview"
                className="max-w-full max-h-[75vh] object-contain rounded-2xl shadow-2xl border border-white/10"
              />
            </div>
          </div>
        )}
      </div>
    </PermissionGuard>
  );
}

/**
 * "From ad": this patient first wrote to the clinic by tapping a Click-to-WhatsApp ad.
 *
 * Read from `adAttribution`. Every ad click is kept on the WhatsApp chat in every clinic; it reaches
 * the patient file in two ways only: on a patient the bot registers from an ad, and — for a patient
 * who already existed — once the clinic has the Meta ad-results card switched on and one of their
 * bookings is processed. So an existing patient who tapped an ad in a clinic with the card off has
 * no chip; that is expected, not a missed click. The desk sees where the patient came from without
 * opening the chat; the tooltip says which ad and when.
 * Quiet on purpose — a grey chip, not a colour: it is context, not an alert. Nothing renders for
 * a patient with no click id.
 */
function FromAdChip({ attribution, language, className = "ms-1.5" }: { attribution: unknown; language: string; className?: string }) {
  const a = attribution && typeof attribution === "object" ? (attribution as Record<string, unknown>) : null;
  const clid = a && typeof a.ctwaClid === "string" ? a.ctwaClid.trim() : "";
  if (!clid) return null;
  const isAr = language === "ar";
  const headline = typeof a?.headline === "string" ? a.headline.trim() : "";
  const at = Number(a?.clickedAt) || 0;
  const date = at ? new Date(at).toLocaleDateString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
  const tip = [headline, date].filter(Boolean).join(" · ") || (isAr ? "جه من إعلان واتساب" : "Came from a WhatsApp ad");
  return (
    <span
      title={tip}
      className={`${className} inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2 py-0.5 align-middle text-[10px] font-black uppercase tracking-wide text-ink-body`}
    >
      <Megaphone size={10} className="shrink-0" aria-hidden />
      {isAr ? "من إعلان" : "From ad"}
    </span>
  );
}

const Input = ({ label, value, onChange }: any) => (
  <div>
    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">{label}</label>
    <input value={value} onChange={e => onChange(e.target.value)} className="w-full px-4 py-3 bg-surface-subtle border border-slate-200/60 rounded-xl font-bold text-ink outline-none focus:bg-surface focus:ring-4 focus:ring-accent-soft/10 focus:border-blue-400 transition-all"/>
  </div>
);