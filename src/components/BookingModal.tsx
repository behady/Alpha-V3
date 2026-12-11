"use client";

import { useHistoryOpen } from "@/lib/useHistoryOpen";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import ServiceCombobox from "./shared/ServiceCombobox";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { listsForBranch, priceListLabel, priceListLockHint, resolveActiveListId } from "@/lib/priceLists";
import { resolveListPrice } from "@/lib/discountMath";
import { autosaveVerdict } from "@/lib/appointmentAutosave";
import {
  X,
  Calendar,
  Clock,
  Loader2,
  User,
  Check,
  CheckCircle2,
  Hourglass,
  Stethoscope,
  Sparkles,
  ClipboardList,
  DollarSign,
  Phone,
  MapPin,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Wallet,
  Trash2,
  CloudOff,
  Pencil,
  BellPlus,
  AlertCircle,
} from "lucide-react";
import CallReminderDialog from "@/components/calls/CallReminderDialog";
import {
  DEFAULT_COUNTRY_CODE,
  COUNTRY_CODE_OPTIONS,
  buildE164FromCountryCode,
} from "@/lib/phoneNumber";
import { db } from "@/lib/firebase";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { collection, query, where, limit, getDocs, doc, getDoc, addDoc, updateDoc, serverTimestamp, deleteDoc, onSnapshot } from "firebase/firestore";
import { appointmentLinkFields, openLines, parseClaimLinks, type ClaimLink } from "@/lib/insurance/appointments";
import { CLAIMS_COLLECTION, parseClaim, type InsuranceClaim } from "@/lib/insurance/claims";
import { useLanguage } from "@/context/LanguageContext";
import PatientSourceSelect from "@/components/marketing/PatientSourceSelect";
import { usePatientSourceOptions } from "@/lib/marketing/usePatientSourceOptions";
import { sourceFields, applySourceHint, type ReferralAd } from "@/lib/marketing/patientSource";
import { fetchSourceHint } from "@/lib/marketing/fetchSourceHint";
import { useUI } from "@/context/UIContext";
import { useClinic } from "@/context/ClinicContext";
import { hasFeature } from "@/lib/subscriptions";
import OrthoCaseCard from "@/components/ortho/OrthoCaseCard";
import Protect from "@/components/Protect";
import { isDentistStaff } from "@/lib/staffRoles";
import { clinicDayBoundsMinutes, type ClinicScheduleConfig } from "@/lib/clinicSchedule";
import { useActiveBranch } from "@/lib/useActiveBranch";
import { patientMatchesSearch } from "@/lib/flexibleSearch";
import {
  findDoctorConflicts,
  findRoomConflicts,
  type ConflictCandidate,
} from "@/lib/appointmentConflicts";
import {
  doctorFieldFromPicker,
  isGeneralDoctorValue,
  pickerValueFromDoctorField,
} from "@/lib/generalDentist";
import PatientPicker from "./appointments/booking/PatientPicker";

import SlotPicker from "./appointments/booking/SlotPicker";
import VisitNoteLines, { type VisitNoteLinesHandle } from "./appointments/VisitNoteLines";
import { settleDraftBeforeLeaving } from "@/lib/noteLineDraft";
import PatientTimeline, { formatDayLabel, formatTimeLabel, type TimelineAppointment } from "./appointments/booking/PatientTimeline";
import AvailabilityPicker from "./appointments/booking/AvailabilityPicker";
import InsuranceApprovals from "./appointments/booking/InsuranceApprovals";
import ApprovalUploadPanel from "./appointments/booking/ApprovalUploadPanel";
import InsuranceShareDue from "./appointments/booking/InsuranceShareDue";
import AppointmentMoneyTab from "./appointments/AppointmentMoneyTab";
import AppointmentStagePicker from "./appointments/AppointmentStagePicker";
import VisitKindPickers from "./appointments/booking/VisitKindPickers";
import OrthoVisitPicker from "./appointments/booking/OrthoVisitPicker";
import { usePatientOrthoCasesRead } from "@/components/ortho/usePatientOrthoCases";
import { isOrthoBookable, normalizeOrthoDays } from "@/lib/ortho/orthoDays";
import { orthoDoctorChoices, orthoKnownDoctorId, orthoSavePart, orthoVisitTag, orthoWeekdayNames } from "@/lib/ortho/visitTag";
import { guessPatientKind, normalizePatientKind, normalizeWorkKind, type PatientKind, type WorkKind } from "@/lib/visitKind";
import { getAppointmentStageLabel } from "@/lib/appointmentStages";
import { minutesToTimeKey, parseApptTimeToMinutes } from "@/lib/appointmentTime";
import { generalDoctorLabel } from "@/lib/generalDentist";
import { cairo } from "@/lib/fonts/arabic";
import { TeethChartSelector } from "./clinical-notes/ServiceEditorDrawer";
import { treatmentsByTooth, type TreatmentSourceNote } from "@/lib/toothTreatments";
import { suggestCategory } from "@/lib/dentalIcons";
import type { ToothData } from "@/lib/diagnosisCatalog";
import { newStagedId, stagedChargeTotal, stagedLineTotal, stagedMode, stagedUnits, toothListLabel } from "@/lib/stagedProcedures";
import { PRIVATE_PAYER_ID, findPayer, payerForPriceList } from "@/lib/payers";
import { approvalWarning, effectiveVisitPayer } from "@/lib/visitPayer";
import { readInsurance } from "@/lib/patientInsurance";
import { serviceMenuById } from "@/lib/serviceMenu";
import { serviceDisplayName } from "@/lib/serviceName";
import InsurerBadge from "@/components/shared/InsurerBadge";
import XrayCodeField from "@/components/patients/XrayCodeField";
import { useToothNumbering } from "@/lib/useToothNumbering";
import { isolateTeeth } from "@/lib/toothNumbering";
import ToothText from "@/components/teeth/ToothText";
import AgreedWorkBox from "@/components/appointments/booking/AgreedWorkBox";
import { agreedWorkOffer, toPlanItems, type ApptLite, type PlanDoc, type PlanItem } from "@/lib/planBooking";
import {
  AGREED_WORK_WORDS,
  autoDuration,
  durationChoices,
  initialTicks,
  planItemsForPayload,
  planItemsKeyOf,
  showAgreedWork,
  storedAfterSave,
  storedExtras,
  tickedItems,
  toggleGroup,
  toggleTick,
} from "@/lib/agreedWorkForm";
import { splitPlanDocs, toPlanV2 } from "@/lib/plansV2";
import type { ClinicalNoteLite } from "@/lib/planProgress";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";

interface AppointmentData {
  patientId: string;
  patientName: string;
  isNewPatient?: boolean;
  newPatientPhone?: string;
  newPatientDob?: string;
  newPatientAddress?: string;
  newPatientSource?: string;
  newPatientReferralAd?: ReferralAd;
  newPatientGender?: string;
  treatment: string;
  doctor: string;
  /** Staff id of the dentist; `doctor` is a display name and not a stable grouping key. */
  doctorId?: string | null;
  date: string;
  time: string;
  duration: number;
  branchId?: string | null;
  branchName?: string | null;
  roomId?: string | null;
  roomName?: string | null;
  type: string;
  notes: string;
  /** New/old patient and new/follow-up work (lib/visitKind). `undefined` = leave what is stored. */
  patientKind?: string | null;
  workKind?: string | null;
  /**
   * An ortho visit (lib/ortho/visitTag), sent only when the desk touched the "Ortho visit" choice;
   * absent = an ordinary booking, or an edit that leaves what is stored.
   */
  orthoVisit?: boolean;
  orthoEmergency?: boolean;
  /** Final amount after discount (ledger / balance) */
  cost: number;
  clinicalNoteId?: string | null;
  /** The insurance approval service this visit is for; null = a plain visit. */
  claimId?: string | null;
  claimLine?: number | null;
  /** Every approved service this visit is for; the pair above mirrors its first entry. */
  claimLinks?: ClaimLink[];
  /** Who pays for the visit (lib/visitPayer). `undefined` = leave what is stored. */
  payerId?: string | null;
  newProcedureName?: string | null;
  /** false = follow-up on existing case, no extra charge unless staff adds an extra procedure */
  chargeForVisit?: boolean;
  /** Catalog list price before discount */
  listPrice?: number;
  discountMode?: "none" | "percent" | "fixed";
  discountPercent?: number | null;
  discountFixed?: number | null;
  /** Applied discount in EGP */
  discountAmount?: number;
  /** When set, parent updates this appointment instead of creating a new one */
  existingAppointmentId?: string | null;
  status?: string;
  discountDistribution?: "total" | "each";
  /**
   * `priceListId` is part of this contract, not an internal detail.
   *
   * The modal stages each treatment against the list chosen above it, and the list is what says
   * who is paying. Dropping it here handed the caller a cost with no idea where it came from: the
   * server then fell back to the clinic default, so a visit booked on an insurer was charged at
   * the insurer's price and filed as private revenue — the cost survived the trip and the payer
   * did not.
   */
  sessionProcedures?: { id?: string; serviceId?: string | null; name: string; cost: number; addToLedger: boolean; priceListId?: string | null; teeth?: string[]; pricingMode?: string | null }[];
  /** Agreed plan jobs (part 9). Absent = not touched; never charged. See lib/agreedWorkForm. */
  planItems?: PlanItem[];
}

export type BookingEditSnapshot = {
  id: string;
  patientId: string;
  patientName: string;
  treatment?: string;
  doctor?: string;
  doctorId?: string | null;
  date?: string;
  time?: string;
  duration?: number;
  branchId?: string | null;
  roomId?: string | null;
  clinicalNoteId?: string | null;
  claimId?: string | null;
  claimLine?: number | null;
  claimLinks?: unknown;
  cost?: number;
  listPrice?: number | null;
  discountMode?: string | null;
  discountPercent?: number | null;
  discountFixed?: number | null;
  discountAmount?: number | null;
  notes?: string;
  status?: string;
  patientKind?: string | null;
  workKind?: string | null;
  /** The stored payer; `undefined` when the opener did not carry it (the editor then leaves it alone). */
  payerId?: string | null;
  /** The stored ortho fields (lib/ortho/visitTag), as the appointment has them; absent = ordinary. */
  visitType?: unknown;
  orthoEmergency?: unknown;
};

export interface SelectedService {
  id: string;
  serviceId: string | null;
  serviceName: string;
  cost: number;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: AppointmentData) => void | Promise<void>;
  /**
   * Save a NEW booking and keep the popup open on it (the Payment tab's "Confirm booking & take
   * payment"): the services are recorded with the visit, and the money can be taken at once
   * instead of saving, closing and opening the visit again. Absent = the button is not offered.
   */
  onSaveAndStay?: (data: AppointmentData) => Promise<void>;
  /**
   * Save without closing or toasting — the panel is still open and being edited.
   *
   * Supplying it turns on autosave, and ONLY for an appointment that already exists. A booking
   * being created stays behind its button on purpose: that press is the moment the clinic commits,
   * and committing writes any staged procedures to the ledger, alerts the owner, and sends the
   * patient "you're booked". None of that should happen because somebody filled in a time and
   * then walked away mid-thought.
   */
  onAutosave?: (data: AppointmentData) => Promise<void>;
  patients: { id: string | number; name: string; phone?: string }[];
  /**
   * The clinic's dentists. `doesOrtho` / `orthoDays` (Team → the dentist's ortho days; 0 = Sunday …
   * 6 = Saturday, none = every working day) are read only for an ortho visit.
   */
  doctors: { id: string; name: string; doesOrtho?: boolean; orthoDays?: unknown }[];
  preSelectedDate?: string;
  preSelectedTime?: string;
  preSelectedDoctor?: string;
  settingsConfig?: Partial<ClinicScheduleConfig>;
  /** Full appointment document for edit mode — same modal as booking */
  editAppointment?: BookingEditSnapshot | null;
  preSelectedPatient?: { id: string; name: string } | null;
  /**
   * Delete the visit on screen. The phone popup hands it straight over (the caller's own dialog does
   * the asking) along with the visit's patient name, since the visit may be on another day than the
   * caller's list.
   */
  onDelete?: (appointmentId: string, visit?: { patientName?: string }) => void | Promise<void>;
  /**
   * Take a payment on the patient's whole account (the phone's "Pay on account", which the old
   * appointment sheet's Quick Pay used to do). The caller closes this popup and opens its own payment
   * window. Absent = the button is not offered.
   */
  onPayAccount?: (patient: { id: string; name: string }) => void;
  inlineDesktop?: boolean;
  servicesList?: any[];
  /**
   * The branch the caller is working at. Used only as the starting value for a NEW appointment —
   * editing an existing one keeps whatever branch it was booked at, because moving a booking
   * between branches has to be a deliberate act, not a side effect of who opened the screen.
   */
  preSelectedBranchId?: string;
  /** A room to start a NEW booking in (a click on the dashboard's room calendar). Ignored when editing. */
  preSelectedRoomId?: string;
  /**
   * An insurance approval's service to book this visit for (the Book button on the patient's
   * Insurance tab). Fills the dentist and the reason from the approval; the desk can still change
   * either. Ignored in edit mode, where the link comes from the appointment itself.
   */
  preSelectedClaimLine?: ClaimLink | null;
  /**
   * Open a NEW booking already set as an ortho visit (the Ortho tab's "Book next visit"), with this
   * visit length when known. The dentist, date and time come from preSelectedDoctor / Date / Time.
   * Nothing is saved until the normal confirm. Ignored in edit mode. Keep the object stable: a new
   * one re-opens the form from scratch.
   */
  preSelectedOrtho?: { duration?: number } | null;
  /**
   * The wide booking popup (desktop only): patient timeline on the left, Appointment / Service /
   * Payment / Insurance tabs on the right, every time of the day shown with taken ones in red.
   * Same form, same save — only the layout differs. Ignored inline and on small screens.
   */
  wide?: boolean;
  /** Which tab the wide popup opens on (the card's Pay button opens it on Payment). */
  initialTab?: "appointment" | "service" | "payment" | "insurance";
  /**
   * Quick Pay: the same popup with no visit. The desk picks the patient, the popup jumps to the
   * Payment tab showing everything they owe, and the payment is recorded there. No booking is
   * made; the only tabs are the patient and the money.
   */
  quickPay?: boolean;
}

/**
 * Exactly the fields this form puts on screen, compared against the appointment on file.
 *
 * Anything else — a discount, a cost, a clinical note id — is carried through untouched, and
 * comparing it would report a change on every render and autosave in a loop.
 */
// Not `notes`: an existing visit's note is signed lines (VisitNoteLines), each saved on its own.
// `planItems` (part 9) is compared as a key text and is quiet: ticking agreed work messages nobody.
const AUTOSAVE_FIELDS = ["date", "time", "doctor", "treatment", "duration", "status", "roomId", "patientKind", "workKind", "payerId", "planItems", "orthoVisit", "orthoEmergency"] as const;

function dateIsClinicClosed(dateStr: string, offDays: string[]): boolean {
  if (!dateStr || !offDays.length) return false;
  const [y, mo, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, mo - 1, d);
  const dayName = dt.toLocaleDateString("en-US", { weekday: "long" }).toLowerCase();
  return offDays.includes(dayName);
}

export default function BookingModal({
  isOpen,
  onClose,
  onSave,
  onSaveAndStay,
  onAutosave,
  patients,
  doctors,
  onDelete,
  onPayAccount,
  preSelectedDate,
  preSelectedTime: preSelectedTimeProp,
  preSelectedDoctor,
  settingsConfig,
  editAppointment: editAppointmentProp = null,
  preSelectedPatient: preSelectedPatientProp = null,
  inlineDesktop = false,
  servicesList = [],
  preSelectedBranchId = "",
  preSelectedRoomId = "",
  preSelectedClaimLine = null,
  preSelectedOrtho = null,
  wide = false,
  initialTab,
  quickPay = false,
}: Props) {
  const { language } = useLanguage();
  // How this clinic reads a tooth ("16" or "UR6"). Labels only; staged teeth stay FDI codes.
  const numbering = useToothNumbering();
  const { showToast, confirm } = useUI();
  const { clinic } = useClinic();
  const router = useRouter();

  /**
   * The wide popup moves between the patient's visits without closing: a card on its timeline
   * opens that visit, "New visit" books another for the same patient. Everything below reads these
   * three names, so a switch reloads the form exactly as closing and reopening would.
   */
  type VisitSwitch = { kind: "edit"; appt: BookingEditSnapshot } | { kind: "new"; patient: { id: string; name: string } };
  const [switchedTo, setSwitchedTo] = useState<VisitSwitch | null>(null);
  useEffect(() => setSwitchedTo(null), [isOpen, editAppointmentProp, preSelectedPatientProp]);
  const editAppointment = switchedTo ? (switchedTo.kind === "edit" ? switchedTo.appt : null) : editAppointmentProp;
  const preSelectedPatient = switchedTo?.kind === "new" ? switchedTo.patient : preSelectedPatientProp;
  const preSelectedTime = switchedTo?.kind === "new" ? "" : preSelectedTimeProp;

  const sched: ClinicScheduleConfig = {
    startHour: settingsConfig?.startHour ?? 9,
    startMinute: settingsConfig?.startMinute ?? 0,
    endHour: settingsConfig?.endHour ?? 21,
    endMinute: settingsConfig?.endMinute ?? 0,
    slotDuration: settingsConfig?.slotDuration ?? 30,
    offDays: settingsConfig?.offDays ?? [],
    isConfigured: settingsConfig?.isConfigured ?? false,
  };

  const getLocalDate = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
  };

  const [searchTerm, setSearchTerm] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const handleResize = () => setIsDesktop(window.innerWidth >= 1024);
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const [selectedPatient, setSelectedPatient] = useState<{ id: string; name: string } | null>(preSelectedPatient);
  /** "Call them Thursday" from the pop-up — only for a patient who already has a file. */
  const [callReminderOpen, setCallReminderOpen] = useState(false);
  // Read by the Esc handler below without re-binding it: Esc in the reminder window closes that
  // window, not the booking (and the half-filled booking) behind it.
  const callReminderOpenRef = useRef(false);
  /**
   * The visit-note lines on an existing visit. A line typed into "Add a line" goes with Save, and
   * closing with one typed asks first — it used to vanish without a word.
   */
  const noteLinesRef = useRef<VisitNoteLinesHandle>(null);
  const settleNoteDraft = () =>
    settleDraftBeforeLeaving(
      !!noteLinesRef.current?.hasDraft(),
      () =>
        confirm(language === "ar" ? "كتبت سطر في ملاحظة الزيارة ولسه ما اتحفظش. تحفظه؟" : "You typed a note line that is not saved yet. Save it?", {
          title: language === "ar" ? "تحفظ سطر الملاحظة؟" : "Save this note line?",
          confirmLabel: language === "ar" ? "احفظه" : "Save it",
          cancelLabel: language === "ar" ? "لأ، سيبه" : "Don't save",
        }),
      async () => (await noteLinesRef.current?.flush()) ?? "none"
    );
  const closeAsking = async () => {
    if (await settleNoteDraft()) onClose();
  };
  const closeAskingRef = useRef(closeAsking);
  closeAskingRef.current = closeAsking;
  useEffect(() => {
    callReminderOpenRef.current = callReminderOpen;
  }, [callReminderOpen]);
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !callReminderOpenRef.current) void closeAskingRef.current();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const [doctor, setDoctor] = useState(preSelectedDoctor || (doctors.length > 0 ? doctors[0].name : ""));
  /**
   * What the picker's choice becomes once stored. "General" is a UI sentinel only — see
   * lib/generalDentist — and lands as no dentist name and no staff id, so nothing downstream reads
   * it as a person: not the conflict check, not a commission, not the payout report.
   *
   * `doctorId` is forced to null rather than falling back to the appointment's old id, otherwise
   * moving a visit off a dentist would leave that dentist still being paid for it.
   */
  const doctorField = doctorFieldFromPicker(doctor);
  const resolvedDoctorId = isGeneralDoctorValue(doctor)
    ? null
    : doctors.find((d) => d.name === doctorField)?.id || editAppointment?.doctorId || null;
  // The branches this person may book into, and their rooms. Not read from settings/locations
  // here any more: the same answer the dashboard uses, so a restricted person cannot pick a
  // branch the schedule would not show them.
  const { allowedBranches, branches: clinicBranches, ready: branchesReady } = useActiveBranch();
  // Until the branch list and (for a non-admin) their own staff row are read, `allowedBranches` is
  // empty — saving then would stamp no branch and skip the room check. Hold every save until then.
  const holdSave = !branchesReady;
  /**
   * An appointment already booked on a branch this person may not work in keeps that branch: it is
   * shown (alone, so there is nothing to switch to) and never re-stamped, so editing the time of
   * a visit cannot quietly move it across town.
   */
  const branches = useMemo(() => {
    const stored = editAppointment?.branchId;
    if (stored && !allowedBranches.some((b) => b.id === stored)) {
      const keep = clinicBranches.find((b) => b.id === stored);
      if (keep) return [keep];
    }
    return allowedBranches;
  }, [allowedBranches, clinicBranches, editAppointment?.branchId]);
  const [branchId, setBranchId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [date, setDate] = useState(preSelectedDate || getLocalDate());
  const [time, setTime] = useState(preSelectedTime || "");
  const [duration, setDuration] = useState(sched.slotDuration);
  /** The desk picked a length by hand: the agreed work's minutes no longer set it (part 9). */
  const durationTouched = useRef(false);
  const setDurationByHand = (n: number) => {
    durationTouched.current = true;
    setDuration(n);
  };
  const [appointmentStatus, setAppointmentStatus] = useState("Scheduled");
  /** New/old patient and new/follow-up work, beside the status. "" = not answered. */
  const [patientKind, setPatientKind] = useState<PatientKind | "">("");
  const [workKind, setWorkKind] = useState<WorkKind | "">("");
  /** Once reception has tapped the Patient switch, the pre-filled guess never overrides them. */
  const patientKindTouched = useRef(false);
  /**
   * An ortho visit, and an ortho emergency (only when the clinic's ortho add-on is on). Opened from
   * what the appointment stores. `orthoTouched`: the desk changed it in this pop-up — only then is it
   * sent, so a visit opened and saved without touching it keeps exactly what it has.
   */
  const orthoFeature = hasFeature(clinic, "orthoPlans");
  const [orthoVisit, setOrthoVisit] = useState(false);
  const [orthoEmergency, setOrthoEmergency] = useState(false);
  const [orthoTouched, setOrthoTouched] = useState(false);
  /**
   * The one automatic dentist choice for a NEW ortho booking: armed when "Ortho visit" is turned on
   * (or the pop-up opens as one with no dentist given), it waits for the patient's case and sheet,
   * picks once, and never again after the desk picks a dentist itself. Never on an existing visit.
   */
  const [orthoAutoArmed, setOrthoAutoArmed] = useState(false);
  const orthoAuto = useRef<{ manual: boolean; done: boolean; lastKnown: string | null }>({ manual: false, done: false, lastKnown: null });
  /** The language at open time, for the preset reason text — a language switch must not reset the form. */
  const languageRef = useRef(language);
  languageRef.current = language;

  // Local State: Services/Pricing
  const [treatment, setTreatment] = useState("");
  const [services, setServices] = useState<SelectedService[]>([]);
  const [cost, setCost] = useState(0);

  // Add Procedure State
  const [showAddProcedure, setShowAddProcedure] = useState(false);
  const [procServiceId, setProcServiceId] = useState("");
  const [procCost, setProcCost] = useState<number | "">("");
  const [addProcToLedger, setAddProcToLedger] = useState(true);
  const [addingProcedure, setAddingProcedure] = useState(false);
  /** The staged procedure whose details are back in the form for changing; null = adding a new one. */
  const [editingProcId, setEditingProcId] = useState<string | null>(null);
  const [sessionProcedures, setSessionProcedures] = useState<{ id: string; serviceId: string | null; name: string; cost: number; addToLedger: boolean; priceListId?: string | null; teeth?: string[]; pricingMode?: string | null }[]>([]);
  /** Teeth picked on the chart for the treatment being added (FDI codes). Empty = a general treatment. */
  const [procTeeth, setProcTeeth] = useState<string[]>([]);

  /**
   * Which price list the desk is booking against.
   *
   * Booking read `service.price` and nothing else, so a clinic could set up an insurer list in
   * Settings and still have reception quote the walk-in rate — the lists existed but only the
   * chair ever saw them. Reception is where a patient's rate is usually known ("she's on the
   * family list"), so the choice belongs here too.
   */
  const { priceLists, payers, canChangeList } = usePricingPolicy();
  const [procListId, setProcListId] = useState("");
  // Only the lists this branch actually charges: its own, plus every clinic-wide one. Booking at
  // the seaside desk must not be able to quote the downtown insurer's rates.
  const activePriceLists = useMemo(
    () => listsForBranch(priceLists, branchId).filter((l) => l.active),
    [priceLists, branchId]
  );
  const effectiveListId = useMemo(
    () => resolveActiveListId(priceLists, procListId, null, branchId),
    [priceLists, procListId, branchId]
  );

  /**
   * Reprice the picked service whenever the list actually in force changes.
   *
   * Changing the BRANCH can change the list without anyone touching the list dropdown — a branch
   * has its own default, and a list the previous branch offered may not be offered here. Without
   * this the cost box keeps the old branch's number, which is the kind of wrong that gets invoiced.
   */
  useEffect(() => {
    if (!procServiceId) return;
    const svc = servicesList.find((x) => String(x.id) === String(procServiceId));
    if (svc) setProcCost(resolveListPrice(svc, effectiveListId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveListId]);
  const selectedPriceList = activePriceLists.find((l) => l.id === effectiveListId) || null;
  const bookingPayer = payerForPriceList(payers, effectiveListId);

  /**
   * Only what the selected list actually covers.
   *
   * A treatment the insurer does not pay for is not offered at all, so the menu means what it
   * says. Leaving it visible and quietly recording it as private would be a screen that lets
   * somebody pick a wrong answer and then overrules them without saying so.
   */
  // Every service, whoever pays: coverage lists are gone; the price list only prefills a price.
  // Every service whoever pays (coverage lists are gone); only the price list's own menu applies:
  // another list's own treatments are left out, and the shared ones this list hides.
  const offeredServices = useMemo(() => {
    const offered = serviceMenuById(priceLists, payers, effectiveListId, servicesList);
    return servicesList.filter((s: { id?: unknown }) => offered(String(s?.id ?? "")));
  }, [servicesList, priceLists, payers, effectiveListId]);

  // Local State: Financial & Payment
  const [chargeForVisit, setChargeForVisit] = useState(true);
  const [visitNotes, setVisitNotes] = useState("");
  
  const [isNewPatient, setIsNewPatient] = useState(false);
  const [newPatientName, setNewPatientName] = useState("");
  const [newPatientPhone, setNewPatientPhone] = useState("");
  const [newPatientCountryCode, setNewPatientCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [newPatientDob, setNewPatientDob] = useState("");
  const [newPatientAddress, setNewPatientAddress] = useState("");
  const [newPatientSource, setNewPatientSource] = useState("");
  const [sourceHintText, setSourceHintText] = useState("");
  // The phone and source as they are *now*, so a slow answer for an old phone is ignored.
  const latestSourceInputs = useRef({ phone: "", source: "" });
  latestSourceInputs.current = { phone: newPatientPhone, source: newPatientSource };
  const fillSourceFromPhone = async () => {
    const asked = newPatientPhone;
    const hint = await fetchSourceHint(buildE164FromCountryCode(newPatientCountryCode, asked) || asked);
    if (latestSourceInputs.current.phone !== asked) return;
    const pick = applySourceHint(latestSourceInputs.current.source, hint, language === "ar");
    if (!pick) return;
    setNewPatientSource(pick.value);
    setSourceHintText(pick.hintText);
  };
  const [newPatientGender, setNewPatientGender] = useState("Male");
  /**
   * A "new patient" whose phone is already on a patient file. The booking pop-up made a second file
   * for the same woman this way (DENT INN, Oct 2026); the Add-patient form already warned, this did not.
   * `waived` holds the number the desk said belongs to someone else (a child on a parent's phone).
   */
  const [phoneOwner, setPhoneOwner] = useState<{ phone: string; id: string; name: string; fileId: string } | null>(null);
  const [phoneOwnerWaived, setPhoneOwnerWaived] = useState("");
  
  useEffect(() => {
    const phone = isNewPatient ? buildE164FromCountryCode(newPatientCountryCode, newPatientPhone) : "";
    if (!phone) {
      setPhoneOwner(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      getDocs(query(getClinicCollection("patients"), where("phone", "==", phone), limit(1)))
        .then((snap) => {
          if (!live) return;
          const d = snap.docs[0];
          setPhoneOwner(d ? { phone, id: d.id, name: String(d.get("name") ?? ""), fileId: String(d.get("fileId") ?? "") } : null);
        })
        .catch((err) => console.error("Phone check failed", err));
    }, 500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [isNewPatient, newPatientCountryCode, newPatientPhone]);
  const phoneOwnerShown = isNewPatient && phoneOwner && phoneOwner.phone !== phoneOwnerWaived ? phoneOwner : null;
  const bookForPhoneOwner = () => {
    if (!phoneOwner) return;
    setIsNewPatient(false);
    setSelectedPatient({ id: phoneOwner.id, name: phoneOwner.name });
  };

  const { sources: sourcesOptions, ads: adOptions, requireOnNew } = usePatientSourceOptions();
  const [visitReasonsOptions, setVisitReasonsOptions] = useState<string[]>(["كشف"]);

  // --- insurance: which approved service this visit is for --------------------------------------
  /** Every approved service this visit is for. A visit can cover several (the wide popup lets you tick them). */
  const [claimLinks, setClaimLinks] = useState<ClaimLink[]>([]);
  const claimLink = claimLinks[0] ?? null;
  const isLinked = (claimId: string, line: number) => claimLinks.some((l) => l.claimId === claimId && l.claimLine === line);
  const [patientClaims, setPatientClaims] = useState<{ patientId: string; claims: InsuranceClaim[] }>({ patientId: "", claims: [] });
  const claimPatientId = selectedPatient && !isNewPatient ? String(selectedPatient.id) : "";
  useHistoryOpen("booking", claimPatientId, isOpen);
  useEffect(() => {
    if (!isOpen || !claimPatientId) return;
    // Clinic members may read claims; only the server writes them. A clinic without the insurance
    // add-on simply gets no rows (or a denied read), and the picker stays hidden either way.
    return onSnapshot(
      query(getClinicCollection(CLAIMS_COLLECTION), where("patientId", "==", claimPatientId)),
      (snap) => setPatientClaims({ patientId: claimPatientId, claims: snap.docs.map((d) => parseClaim(d.id, d.data())).filter((c): c is InsuranceClaim => c !== null) }),
      () => setPatientClaims({ patientId: claimPatientId, claims: [] }),
    );
  }, [isOpen, claimPatientId]);
  const claimsLoaded = !!claimPatientId && patientClaims.patientId === claimPatientId;
  /** Every service still open on this patient's approvals, plus the one already on the appointment. */
  const lineOptions = useMemo(() => {
    if (!claimsLoaded) return [];
    const out: { value: string; link: ClaimLink; label: string; dentistName: string; reason: string }[] = [];
    for (const c of patientClaims.claims) {
      const open = new Set(openLines(c));
      c.lines.forEach((line, i) => {
        const current = isLinked(c.id, i);
        if (!open.has(i) && !current) return;
        const dentistName = c.dentists[i]?.name ?? "";
        out.push({ value: `${c.id}|${i}`, link: { claimId: c.id, claimLine: i }, label: `${line.description} · ${c.approvalNumber}${dentistName ? ` · ${dentistName}` : ""}`, dentistName, reason: line.description });
      });
    }
    return out;
  }, [claimsLoaded, patientClaims, claimLinks]); // eslint-disable-line react-hooks/exhaustive-deps
  /** One service and only that one (the single dropdown, and the Book button's pick). "" = a plain visit. */
  const pickLine = (value: string) => {
    const opt = lineOptions.find((o) => o.value === value) ?? null;
    setPayerTouched(true);
    setClaimLinks(opt ? [opt.link] : []);
    if (!opt) return;
    setTreatment(opt.reason);
    if (opt.dentistName && doctors.some((d) => d.name === opt.dentistName)) setDoctor(opt.dentistName);
  };
  /** Add a service to this visit, or take it off. The first one also fills the reason and dentist, as a single pick did. */
  const toggleLine = (value: string) => {
    const opt = lineOptions.find((o) => o.value === value) ?? null;
    if (!opt) return;
    setPayerTouched(true);
    if (isLinked(opt.link.claimId, opt.link.claimLine)) {
      setClaimLinks((prev) => prev.filter((l) => !(l.claimId === opt.link.claimId && l.claimLine === opt.link.claimLine)));
      return;
    }
    if (claimLinks.length === 0) {
      setTreatment(opt.reason);
      if (opt.dentistName && doctors.some((d) => d.name === opt.dentistName)) setDoctor(opt.dentistName);
    }
    setClaimLinks((prev) => [...prev, opt.link]);
  };
  // Links that do not belong to the patient on screen (the picker moved to someone else) are dropped.
  useEffect(() => {
    if (!claimsLoaded || claimLinks.length === 0) return;
    const mine = claimLinks.filter((l) => patientClaims.claims.some((c) => c.id === l.claimId));
    if (mine.length !== claimLinks.length) setClaimLinks(mine);
  }, [claimsLoaded, patientClaims, claimLinks]);
  // The Book button's pick fills the form once its approval has loaded.
  const appliedPreselect = useRef("");
  useEffect(() => {
    if (!isOpen || editAppointment || !preSelectedClaimLine || !claimsLoaded) return;
    const k = `${claimPatientId}|${preSelectedClaimLine.claimId}|${preSelectedClaimLine.claimLine}`;
    if (appliedPreselect.current === k) return;
    const opt = lineOptions.find((o) => o.link.claimId === preSelectedClaimLine.claimId && o.link.claimLine === preSelectedClaimLine.claimLine);
    if (!opt) return;
    appliedPreselect.current = k;
    pickLine(opt.value);
  });
  useEffect(() => {
    if (!isOpen) appliedPreselect.current = "";
  }, [isOpen]);

  // --- insurance: who pays for this visit (lib/visitPayer) ---------------------------------------
  /** The desk's own pick; "" = none, so the answer follows the approval or the patient's file. */
  const [pickedPayerId, setPickedPayerId] = useState("");
  /**
   * Whether anyone changed who pays (the picker, or the approval services linked) since the
   * editor opened. An edit nobody touched sends nothing, so opening an old visit never rewrites it.
   */
  const [payerTouched, setPayerTouched] = useState(false);
  /** Insurers on the patient's file, read live so a membership added elsewhere shows at once. */
  const [patientInsurerIds, setPatientInsurerIds] = useState<string[]>([]);
  useEffect(() => {
    if (!isOpen || !claimPatientId) { setPatientInsurerIds([]); return; }
    return onSnapshot(
      getClinicDoc("patients", claimPatientId),
      (snap) => setPatientInsurerIds(Object.keys(readInsurance((snap.data() as Record<string, unknown>) || {}))),
      () => setPatientInsurerIds([]),
    );
  }, [isOpen, claimPatientId]);
  const linkedPayerIds = useMemo(
    () => claimLinks.map((l) => patientClaims.claims.find((c) => c.id === l.claimId)?.payerId || "").filter(Boolean),
    [claimLinks, patientClaims],
  );
  const openApprovalPayerIds = useMemo(
    () => (claimsLoaded ? patientClaims.claims.filter((c) => openLines(c).length > 0).map((c) => c.payerId) : []),
    [claimsLoaded, patientClaims],
  );
  const visitPayer = effectiveVisitPayer({ payers, linkedPayerIds, picked: pickedPayerId, patientInsurerIds });
  const visitPayerRow = findPayer(payers, visitPayer.payerId);
  const visitApprovalWarning = approvalWarning({ payer: visitPayerRow, linked: claimLinks.length > 0, openApprovalPayerIds });
  /** What the save sends: always on a new booking; on an edit only once someone changed it. */
  const payerIdToSave = !editAppointment || payerTouched ? visitPayer.payerId : undefined;
  // A person who may not pick a price list (`finance.pricelist` off) still books company patients:
  // the list follows who pays for the visit — that company's own list when this branch offers it,
  // otherwise the branch's own. Everyone else keeps choosing the list themselves, as before.
  const visitPayerListId = visitPayerRow?.priceListId || "";
  useEffect(() => {
    if (canChangeList) return;
    setProcListId(visitPayerListId && activePriceLists.some((l) => l.id === visitPayerListId) ? visitPayerListId : "");
  }, [canChangeList, visitPayerListId, activePriceLists]);
  const pickablePayers = useMemo(() => {
    const live = payers.filter((p) => p.active);
    return [...live.filter((p) => p.id === PRIVATE_PAYER_ID), ...live.filter((p) => p.id !== PRIVATE_PAYER_ID)];
  }, [payers]);
  const clinicHasInsurers = pickablePayers.some((p) => p.id !== PRIVATE_PAYER_ID);

  /** The reason box must be able to show the approved service's wording even when the clinic's list lacks it. */
  const reasonOptions = treatment && !visitReasonsOptions.includes(treatment) ? [treatment, ...visitReasonsOptions] : visitReasonsOptions;

  useEffect(() => {
    getDoc(getClinicDoc("settings", "visit_reasons")).then((snap) => {
      if (snap.exists() && Array.isArray(snap.data().reasons) && snap.data().reasons.length > 0) {
        setVisitReasonsOptions(snap.data().reasons);
      }
    });
  }, []);
  
  const [isChecking, setIsChecking] = useState(false);
  const [availableTimes, setAvailableTimes] = useState<string[]>([]);

  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  const txt = useMemo(
    () => ({
      title: language === "ar" ? "حجز موعد" : "Book Appointment",
      editTitle: language === "ar" ? "تعديل الموعد" : "Edit appointment",
      subtitle:
        language === "ar"
          ? "المواعيد على حسب معاد العيادة اللي محطوط في الإعدادات."
          : "Times follow the clinic hours saved under Settings.",
      searchPlaceholder:
        language === "ar" ? "دور بالاسم أو رقم الموبايل…" : "Search name or phone…",
      patient: language === "ar" ? "المريض" : "Patient",
      sectionService: language === "ar" ? "الخدمة والحساب" : "Service & billing",
      sectionLink: language === "ar" ? "العلاج على السجل" : "Clinical record",
      manualProcedure:
        language === "ar" ? "اسم الإجراء (مفيش قائمة أسعار)" : "Procedure name (no catalog)",
      discountSection: language === "ar" ? "الخصم" : "Discount",
      noDiscount: language === "ar" ? "بدون خصم" : "No discount",
      pctDiscount: language === "ar" ? "نسبة %" : "Percent %",
      amtDiscount: language === "ar" ? "مبلغ ثابت" : "Fixed amount",
      discountPlaceholderPct:
        language === "ar" ? "مثال: 10" : "e.g. 10",
      discountPlaceholderAmt:
        language === "ar" ? "مثال: 50" : "e.g. 50",
      before: language === "ar" ? "قبل الخصم" : "Before",
      after: language === "ar" ? "بعد الخصم" : "After",
      off: language === "ar" ? "خصم" : "off",
      serviceSelect:
        language === "ar" ? "اختار الخدمة من قائمة الأسعار" : "Select service from price list",
      planned: language === "ar" ? "المبلغ المتوقع" : "Planned cost",
      currency: language === "ar" ? "جنيه" : "EGP",
      newLine: language === "ar" ? "علاج جديد" : "New treatment",
      existingLine: language === "ar" ? "متابعة / مراجعة" : "Follow-up visit",
      followUpHint:
        language === "ar"
          ? "متابعة مع نفس الحالة — من غير رسوم إضافية، إلا لو في إجراء جديد النهاردة."
          : "Follow-up on the same case — no extra charge unless you add a paid procedure below.",
      extraPaidToggle:
        language === "ar"
          ? "في إجراء مدفوع النهاردة (خدمة إضافية من القائمة)"
          : "Add a paid procedure today (extra service)",
      ongoingPick: language === "ar" ? "اختار الحالة اللي شغالين عليها" : "Choose ongoing case",
      followUpFreeInfo:
        language === "ar"
          ? "الموعد ده متابعة بس؛ مش هيتسجل عالحساب غير لو علّمت إجراء إضافي فوق."
          : "This visit is follow-up only—nothing posts to finance unless you add an extra procedure.",
      doctor: language === "ar" ? "الدكتور" : "Dentist",
      date: language === "ar" ? "اليوم" : "Date",
      clock: language === "ar" ? "الميعاد" : "Time",
      duration: language === "ar" ? "المدة" : "Duration",
      cancel: language === "ar" ? "إلغاء" : "Cancel",
      // With autosave on, "Cancel" would be a lie — the edits are already in. The button only
      // closes the panel, so it says so.
      done: language === "ar" ? "تم" : "Done",
      confirm: language === "ar" ? "أكّد الحجز" : "Confirm booking",
      saveEdit: language === "ar" ? "حفظ التعديلات" : "Save changes",
      confirmClosedDayTitle: language === "ar" ? "العيادة قفلة اليوم ده" : "Clinic closed this day",
      confirmClosedDayBody:
        language === "ar"
          ? "يا سلام، اليوم ده العيادة قفلة حسب إعداداتك — عايز تكمّل الحجز برضه؟"
          : "This day is closed according to your clinic settings. Do you still want to book anyway?",
      branch: language === "ar" ? "الفرع" : "Branch",
      room: language === "ar" ? "الغرفة" : "Room",
      pickRoom: language === "ar" ? "اختار الغرفة" : "Pick a room",
      noRooms: language === "ar" ? "مفيش غرف للفرع ده" : "No rooms in this branch",
      pickBranchFirst: language === "ar" ? "اختار الفرع الأول" : "Pick a branch first",
      confirmRoomTakenTitle: language === "ar" ? "الغرفة مشغولة" : "Room occupied",
      confirmRoomTakenBody:
        language === "ar"
          ? "الغرفة دي عليها موعد تاني في نفس الوقت — عايز تكمّل الحجز برضه؟"
          : "This room already has another appointment at that time. Do you want to proceed anyway?",
      confirmSlotTakenTitle: language === "ar" ? "الميعاد متاخد" : "Slot already taken",
      confirmSlotTakenBody:
        language === "ar"
          ? "الميعاد ده متاخد على حد تاني — عايز تكمّل الحجز برضه؟"
          : "This time slot is already taken. Do you want to proceed anyway?",
      yesProceed: language === "ar" ? "أيوه، كمّل" : "Yes, proceed",
      noCancel: language === "ar" ? "لأ" : "No",
      error: language === "ar" ? "حصل غلط في الحجز" : "Booking error",
      notFound: language === "ar" ? "مفيش حد بالبيانات دي" : "No match",
      noDoctors: language === "ar" ? "مفيش دكاترة مسجلين" : "No dentists",
      noServices: language === "ar" ? "مفيش خدمات في قائمة الأسعار" : "No catalog services",
      pickService:
        language === "ar" ? "اختار خدمة من قائمة الأسعار الأول" : "Select a catalog service first",
      selectPatient: language === "ar" ? "اختار المريض الأول" : "Select a patient first",
      pickDentist: language === "ar" ? "اختار الدكتور" : "Pick a dentist",
      pickTime: language === "ar" ? "اختار الميعاد" : "Pick a time",
      stillNeeded: language === "ar" ? "ناقص:" : "Still needed:",
      needPatient: language === "ar" ? "المريض" : "a patient",
      needDentist: language === "ar" ? "الطبيب" : "a dentist",
      needDate: language === "ar" ? "التاريخ" : "a date",
      needTime: language === "ar" ? "الوقت" : "a time",
      needRoom: language === "ar" ? "الغرفة" : "a room",
      noFollowCase: language === "ar" ? "مفيش متابعة متاحة للمريض ده" : "No ongoing case to link",
      needLabel:
        language === "ar"
          ? "اكتب اسم الإجراء (مفيش قائمة أسعار)"
          : "Enter a procedure name (no catalog)",
      needServiceOrName:
        language === "ar" ? "اختار خدمة من القائمة" : "Pick a service from the list",
      notesLabel: language === "ar" ? "ملاحظات الموعد" : "Visit notes",
      pickPatientForBilling:
        language === "ar"
          ? "بعد ما تختار المريض، هتظهر خيارات العلاج والأسعار والمتابعة."
          : "After you choose a patient, treatment options, pricing, and follow-up appear here.",
    }),
    [language]
  );

  const displayTime = (timeStr: string) => {
    if (!timeStr) return "";
    if (language !== "ar") return timeStr;
    return timeStr.replace("AM", "ص").replace("PM", "م");
  };

  useEffect(() => {
    if (!isOpen) return;
    const slots: string[] = [];
    const { start, end } = clinicDayBoundsMinutes(sched);
    for (let m = start; m < end; m += sched.slotDuration) {
      const minsMod = ((m % (24 * 60)) + 24 * 60) % (24 * 60);
      const h24 = Math.floor(minsMod / 60);
      const mins = minsMod % 60;
      const hour12 = h24 === 0 ? 12 : h24 > 12 ? h24 - 12 : h24;
      const ampmStandard = h24 < 12 ? "AM" : "PM";
      const pad = (n: number) => n.toString().padStart(2, "0");
      slots.push(`${pad(hour12)}:${pad(mins)} ${ampmStandard}`);
    }
    setAvailableTimes(slots);
    if (!time || !slots.includes(time)) {
      if (preSelectedTime && slots.includes(preSelectedTime)) setTime(preSelectedTime);
      else if (slots.length > 0) setTime(slots[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, sched.startHour, sched.startMinute, sched.endHour, sched.endMinute, sched.slotDuration, preSelectedTime]);

  // --- an ortho visit ------------------------------------------------------------------------------
  /**
   * Live only on the wide pop-up's Appointment tab (where the visit-kind pickers are), with the
   * clinic's ortho add-on on. Nothing ortho is read otherwise.
   */
  const orthoActive = orthoFeature && wide && !inlineDesktop && !quickPay && orthoVisit;
  const orthoPatientId = selectedPatient && !isNewPatient ? String(selectedPatient.id) : "";
  // The patient's orthodontist: the active case's dentist, else the diagnosis sheet's.
  const { cases: orthoCases, loaded: orthoCasesLoaded } = usePatientOrthoCasesRead(orthoPatientId, orthoActive && !!orthoPatientId);
  const caseDoctorId = orthoCases.find((c) => c.status === "active")?.doctorId || null;
  /** The diagnosis sheet's dentist, read ONCE per patient when Ortho visit is on (no listener). */
  const [sheetDoctor, setSheetDoctor] = useState<{ patientId: string; doctorId: string | null } | null>(null);
  useEffect(() => {
    if (!orthoActive || !orthoPatientId || sheetDoctor?.patientId === orthoPatientId) return;
    let live = true;
    getDoc(getClinicDoc("ortho_files", orthoPatientId))
      .then((snap) => {
        const id = snap.exists() ? snap.data()?.doctorId : null;
        if (live) setSheetDoctor({ patientId: orthoPatientId, doctorId: typeof id === "string" && id ? id : null });
      })
      .catch(() => live && setSheetDoctor({ patientId: orthoPatientId, doctorId: null }));
    return () => {
      live = false;
    };
  }, [orthoActive, orthoPatientId, sheetDoctor]);
  const sheetDoctorId = sheetDoctor?.patientId === orthoPatientId ? sheetDoctor.doctorId : null;
  // A case dentist who left the clinic does not hide the diagnosis sheet's dentist.
  const knownOrthoDoctorId = orthoKnownDoctorId(doctors, caseDoctorId, sheetDoctorId);
  /** Both reads for this patient have answered (or there is no saved patient to read). */
  const orthoReadsReady = !orthoPatientId || (orthoCasesLoaded && sheetDoctor?.patientId === orthoPatientId);
  const orthoChoices = useMemo(() => (orthoActive ? orthoDoctorChoices(doctors, knownOrthoDoctorId) : []), [orthoActive, doctors, knownOrthoDoctorId]);
  /** Nobody is marked "Does ortho": every dentist is offered, with a hint to set it up in Team. */
  const orthoNobody = orthoActive && orthoChoices.length === 0;
  /**
   * The dentist list the pop-up offers. The dentist on screen stays in it even when he is not an
   * orthodontist (an existing visit's own dentist, one given by the caller), so the list always has
   * the chosen dentist and any dentist in it is a valid choice.
   */
  const pickerDoctors = useMemo(() => {
    if (!orthoActive || orthoNobody) return doctors;
    const current = doctors.find((d) => d.name === doctorFieldFromPicker(doctor));
    return current && !orthoChoices.includes(current) ? [...orthoChoices, current] : orthoChoices;
  }, [orthoActive, orthoNobody, doctors, orthoChoices, doctor]);
  const knownOrthoDoctor = knownOrthoDoctorId ? doctors.find((d) => d.id === knownOrthoDoctorId) : undefined;
  /** A NEW booking waiting for the patient's case and sheet before its one automatic dentist choice. */
  const orthoAutoWaiting = orthoActive && !editAppointment && orthoAutoArmed && !orthoReadsReady;
  // The one automatic choice (see orthoAutoArmed). Re-runs only to switch to the patient's own
  // orthodontist when he becomes known later (the patient was changed), and only if the desk has not
  // picked a dentist itself. An Emergency tick changes none of this.
  useEffect(() => {
    if (!orthoActive || editAppointment || !orthoAutoArmed || !orthoReadsReady) return;
    const a = orthoAuto.current;
    if (a.manual || (a.done && a.lastKnown === knownOrthoDoctorId)) return;
    a.done = true;
    a.lastKnown = knownOrthoDoctorId;
    const target = knownOrthoDoctor ?? (orthoChoices.some((d) => d.name === doctorFieldFromPicker(doctor)) ? undefined : orthoChoices[0]);
    if (target && target.name !== doctorFieldFromPicker(doctor)) setDoctor(target.name);
  }, [orthoActive, editAppointment, orthoAutoArmed, orthoReadsReady, knownOrthoDoctorId, knownOrthoDoctor, orthoChoices, doctor]);
  /** The dentist picker's own choice: the desk picked, so nothing automatic moves it again. */
  const pickDoctor = (value: string) => {
    if (orthoVisit) orthoAuto.current.manual = true;
    setDoctor(value);
  };
  const orthoDentist = orthoActive ? doctors.find((d) => d.name === doctorFieldFromPicker(doctor)) : undefined;
  const orthoDentistDays = normalizeOrthoDays(orthoDentist?.orthoDays);
  const orthoDayAllowed = orthoActive
    ? (dateKey: string) => isOrthoBookable({ date: dateKey, orthoDays: orthoDentistDays, clinicOffDays: sched.offDays, emergency: orthoEmergency })
    : undefined;
  const orthoOpenDays = orthoActive ? orthoWeekdayNames(orthoEmergency ? [] : orthoDentistDays, sched.offDays, language === "ar") : [];
  /**
   * The chosen date is not open for this ortho visit. An existing visit opened as it is (same date,
   * same dentist, ortho untouched) is exempt: the dentist's days may have changed since, and editing
   * its other fields must not be refused for that. Not judged while the dentist is still being
   * chosen, so the calendar-slot time the desk started from is not thrown away for a passing dentist.
   */
  const orthoKeptAsIs =
    !!editAppointment && !orthoTouched && date === (editAppointment.date || "") && doctorFieldFromPicker(doctor) === (editAppointment.doctor || "");
  const orthoDayBad = !!orthoDayAllowed && !orthoAutoWaiting && !!date && !orthoDayAllowed(date) && !orthoKeptAsIs;
  // A date that stops being open (dentist switched, ortho turned on, emergency unticked): the time
  // goes, the time buttons lock, autosave holds, and the line above the picker says which days are
  // open. Never kept silently, never saved.
  // An existing visit keeps its own time: the buttons are locked and autosave is held while the day
  // is refused, so when the refusal clears (Emergency ticked, Ortho off, dentist switched back) the
  // visit still holds the time it had and nothing is saved as a move. Clearing it here would let the
  // fill effect below put the clinic's first slot in and autosave would move the visit.
  const orthoIsNewBooking = !editAppointment;
  useEffect(() => {
    if (isOpen && orthoDayBad && orthoIsNewBooking) setTime("");
  }, [isOpen, orthoDayBad, orthoIsNewBooking]);
  const ORTHO_TEXTS = ["Ortho visit", "زيارة تقويم"];
  const toggleOrthoVisit = (on: boolean) => {
    setOrthoTouched(true);
    setOrthoVisit(on);
    if (!on) setOrthoEmergency(false);
    // A new booking: the one automatic dentist choice, made once the patient's reads are in.
    orthoAuto.current = { manual: false, done: false, lastKnown: null };
    setOrthoAutoArmed(on && !editAppointment);
    // The reason line: filled when empty, emptied again when it still holds only that text; a
    // reason the desk typed or picked is kept.
    const current = treatment.trim();
    if (on && (!current || ORTHO_TEXTS.includes(current))) setTreatment(language === "ar" ? "زيارة تقويم" : "Ortho visit");
    if (!on && ORTHO_TEXTS.includes(current)) setTreatment("");
  };

  /**
   * Keep the state honest about what the selects are showing.
   *
   * Two effects race on open: the slot builder sets `time` to the first slot, then the reset
   * effect below clears it back to "" whenever booking was not started from a calendar slot. A
   * `<select>` with no matching value silently renders its first option, so the form LOOKED
   * complete — 09:00 AM showing, dentist showing — while `time` was empty and the confirm button
   * stayed disabled with nothing on screen to explain why.
   *
   * It only ever worked by accident: when the clinic's schedule document arrived after the modal
   * mounted, the slot builder re-ran and repaired the empty time. A cached schedule, or one whose
   * values happen to match the defaults, meant no second run and a permanently grey button.
   *
   * `doctor` has the identical trap when the doctors list loads after mount — the select shows the
   * first dentist while the state holds "", and saving is refused for a reason the screen
   * contradicts.
   */
  useEffect(() => {
    // Not on a day that is not open for this ortho visit: that time was cleared on purpose.
    if (isOpen && !time && availableTimes.length > 0 && !orthoDayBad) setTime(availableTimes[0]);
  }, [isOpen, time, availableTimes, orthoDayBad]);

  useEffect(() => {
    if (isOpen && !doctor && doctors.length > 0) setDoctor(doctors[0].name);
  }, [isOpen, doctor, doctors]);
  // Note the repair above is why "General" carries a sentinel value instead of "": an empty string
  // would be treated as "not chosen yet" and snapped back to the first dentist on staff.

  useEffect(() => {
    // Always reset isChecking when the modal opens or closes so a stale
    // "true" from a previous session never permanently disables the button.
    setIsChecking(false);
    if (!isOpen) return;

    setShowAddProcedure(false);
    setProcServiceId("");
    setProcCost("");
    setAddProcToLedger(true);
    setSessionProcedures([]);
    setEditingProcId(null);
    setProcTeeth([]);

    if (editAppointment) {
      setIsNewPatient(false);
      setNewPatientName("");
      setNewPatientPhone("");
      setNewPatientDob("");
      setNewPatientAddress("");
      setNewPatientSource("");
      setSelectedPatient({
        id: String(editAppointment.patientId),
        name: editAppointment.patientName || "",
      });
      // An appointment with no dentist on it reopens on General — it must not be quietly handed to
      // whoever happens to be first on staff.
      setDoctor(pickerValueFromDoctorField(editAppointment.doctor));
      setBranchId(editAppointment.branchId || "");
      setRoomId(editAppointment.roomId || "");
      setDate(editAppointment.date || getLocalDate());
      setTime(editAppointment.time || "");
      setDuration(editAppointment.duration || sched.slotDuration);
      // A stored visit keeps its length: ticking agreed work on it never changes it by itself.
      durationTouched.current = true;
      setTreatment(editAppointment.treatment || "");
      setVisitNotes(editAppointment.notes || "");
      setAppointmentStatus(editAppointment.status || "Scheduled");
      setPatientKind(normalizePatientKind(editAppointment.patientKind) || "");
      setWorkKind(normalizeWorkKind(editAppointment.workKind) || "");
      setOrthoVisit(orthoVisitTag(editAppointment) !== null);
      setOrthoEmergency(orthoVisitTag(editAppointment) === "emergency");
      setOrthoTouched(false);
      setOrthoAutoArmed(false);
      orthoAuto.current = { manual: false, done: false, lastKnown: null };
      setClaimLinks(parseClaimLinks(editAppointment));
      setPickedPayerId(typeof editAppointment.payerId === "string" ? editAppointment.payerId : "");
      setPayerTouched(false);
    } else {
      setIsNewPatient(false);
      setNewPatientName("");
      setNewPatientPhone("");
      setNewPatientDob("");
      setNewPatientAddress("");
      setNewPatientSource("");
      
      if (preSelectedDoctor) setDoctor(preSelectedDoctor);
      setSearchTerm("");
      setSelectedPatient(preSelectedPatient || null);
      
      setDate(preSelectedDate || getLocalDate());
      setTime(preSelectedTime || "");
      // "Book next visit": opened as an ortho visit, as if the desk had ticked it (so it is saved).
      const orthoPreset = orthoFeature && !!preSelectedOrtho;
      const presetDuration = orthoPreset ? Number(preSelectedOrtho?.duration) : NaN;
      setDuration(Number.isFinite(presetDuration) && presetDuration > 0 ? presetDuration : sched.slotDuration);
      durationTouched.current = false;
      // The language at open time (a ref): switching language must not reset the form.
      setTreatment(orthoPreset ? (languageRef.current === "ar" ? "زيارة تقويم" : "Ortho visit") : "");
      setVisitNotes("");
      setAppointmentStatus("Scheduled");
      setPatientKind("");
      setWorkKind("");
      patientKindTouched.current = false;
      setOrthoVisit(orthoPreset);
      setOrthoEmergency(false);
      setOrthoTouched(orthoPreset);
      // Opened as an ortho visit with no dentist given: the one automatic choice, as when ticked.
      setOrthoAutoArmed(orthoPreset && !preSelectedDoctor);
      orthoAuto.current = { manual: false, done: false, lastKnown: null };
      setBranchId("");
      setRoomId(preSelectedRoomId || "");
      setClaimLinks(preSelectedClaimLine ? [preSelectedClaimLine] : []);
      setPickedPayerId("");
      setPayerTouched(false);
    }
  }, [isOpen, editAppointment, doctors, sched.slotDuration, preSelectedDoctor, preSelectedPatient, preSelectedDate, preSelectedTime, preSelectedClaimLine, preSelectedRoomId, preSelectedOrtho, orthoFeature]);

  // A clinic with exactly one branch shouldn't have to pick it on every booking.
  useEffect(() => {
    if (!isOpen || branchId) return;
    // The branch you are standing in, then the only one there is. Both are guesses the user can
    // override; neither applies in edit mode, where branchId is already set from the appointment.
    if (preSelectedBranchId && branches.some((b) => b.id === preSelectedBranchId)) {
      setBranchId(preSelectedBranchId);
    } else if (branches.length === 1) {
      setBranchId(branches[0].id);
    }
  }, [isOpen, branchId, branches, preSelectedBranchId]);

  const selectedBranch = branches.find((b) => b.id === branchId) || null;
  const selectedRoom = selectedBranch?.rooms.find((r) => r.id === roomId) || null;

  // A branch with exactly one room shouldn't have to pick it on every booking.
  useEffect(() => {
    if (!isOpen || roomId || !selectedBranch) return;
    if (selectedBranch.rooms.length === 1) setRoomId(selectedBranch.rooms[0].id);
  }, [isOpen, roomId, selectedBranch]);



  

  /**
   * Agreed work (dentist web part 9, W5): the patient's Active plan jobs not booked yet, as tick
   * boxes. Ticked jobs ride on the appointment as `planItems`; nothing is charged. Read once when
   * the pop-up opens (plans first — a patient with no Active new plan costs one read and shows no
   * box). An existing visit also reads its own stored jobs.
   */
  const [agreedData, setAgreedData] = useState<{ plans: PlanDoc[]; notes: ClinicalNoteLite[]; appts: ApptLite[] }>({ plans: [], notes: [], appts: [] });
  const [storedPlanItems, setStoredPlanItems] = useState<PlanItem[]>([]);
  const [agreedReady, setAgreedReady] = useState(false);
  const [agreedTicks, setAgreedTicks] = useState<Set<string>>(() => new Set());
  const agreedTicksInit = useRef(false);
  const editAppointmentId = editAppointment?.id || null;
  useEffect(() => {
    setAgreedData({ plans: [], notes: [], appts: [] });
    setStoredPlanItems([]);
    setAgreedReady(false);
    setAgreedTicks(new Set());
    agreedTicksInit.current = false;
    if (!isOpen || quickPay) return;
    let live = true;
    (async () => {
      const stored = editAppointmentId
        ? toPlanItems((await getDoc(getClinicDoc("appointments", editAppointmentId))).data()?.planItems)
        : [];
      let data: { plans: PlanDoc[]; notes: ClinicalNoteLite[]; appts: ApptLite[] } = { plans: [], notes: [], appts: [] };
      if (claimPatientId) {
        const planSnap = await getDocs(query(getClinicCollection("treatment_plans"), where("patientId", "==", claimPatientId)));
        const plans = splitPlanDocs(planSnap.docs.map((d) => ({ id: d.id, data: d.data() })))
          .v2.map((d) => ({ id: d.id, plan: toPlanV2(d.data) }))
          .filter((p) => p.plan.planStatus === "active");
        if (plans.length) {
          const [noteSnap, apptSnap] = await Promise.all([
            getDocs(query(getClinicCollection("clinical_notes"), where("patientId", "==", claimPatientId))),
            getDocs(query(getClinicCollection("appointments"), where("patientId", "==", claimPatientId))),
          ]);
          data = {
            plans,
            notes: noteSnap.docs.map((d) => {
              const x = d.data() as Record<string, unknown>;
              const c = x.createdAt as { toMillis?: () => number } | undefined;
              return {
                id: d.id,
                planId: x.planId,
                planOptionId: x.planOptionId,
                planLineId: x.planLineId,
                planVisit: x.planVisit,
                status: x.status,
                createdMs: typeof c?.toMillis === "function" ? c.toMillis() : 0,
              };
            }),
            appts: apptSnap.docs.map((d) => ({ id: d.id, date: d.data().date, status: d.data().status, planItems: d.data().planItems })),
          };
        }
      }
      if (!live) return;
      // The opening ticks in the same render as the data, so autosave never sees a half state:
      // a new booking's next plan visit; an existing visit's own jobs, and nothing else.
      const offer = agreedWorkOffer(data.plans, data.notes, data.appts, ymdInTimeZone(clinicTimeZone()), { excludeAppointmentId: editAppointmentId });
      setAgreedTicks(initialTicks(offer, stored, !!editAppointmentId));
      agreedTicksInit.current = true;
      setStoredPlanItems(stored);
      setAgreedData(data);
      setAgreedReady(true);
    })().catch((e) => {
      // Unreadable: no box, and the save carries no planItems (what is stored stays as it is).
      console.error("Agreed work could not be read", e);
    });
    return () => {
      live = false;
    };
  }, [isOpen, quickPay, editAppointmentId, claimPatientId]);

  const agreedOffer = useMemo(
    () =>
      agreedReady
        ? agreedWorkOffer(agreedData.plans, agreedData.notes, agreedData.appts, ymdInTimeZone(clinicTimeZone()), { excludeAppointmentId: editAppointmentId })
        : [],
    [agreedReady, agreedData, editAppointmentId],
  );
  const agreedExtras = useMemo(() => storedExtras(agreedOffer, storedPlanItems), [agreedOffer, storedPlanItems]);
  const agreedShown = agreedReady && showAgreedWork(agreedOffer, storedPlanItems);
  const agreedItems = useMemo(() => tickedItems(agreedOffer, storedPlanItems, agreedTicks), [agreedOffer, storedPlanItems, agreedTicks]);
  const agreedKey = planItemsKeyOf(agreedItems);
  /** What the payload carries: undefined (no key — an old record saves as before), the items, or [] to clear. */
  const planItemsOut = agreedReady ? planItemsForPayload(agreedItems, storedPlanItems) : undefined;

  // A new booking's length follows the ticked jobs until the desk picks one by hand.
  useEffect(() => {
    if (!isOpen || editAppointmentId || !agreedShown || !agreedTicksInit.current) return;
    const next = autoDuration({ touched: durationTouched.current, items: agreedItems, fallback: sched.slotDuration });
    if (next !== null) setDuration(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- agreedKey stands for agreedItems
  }, [isOpen, editAppointmentId, agreedShown, agreedKey, sched.slotDuration]);

  const agreedWorkBox = agreedShown ? (
    <AgreedWorkBox
      offer={agreedOffer}
      extras={agreedExtras}
      ticked={agreedTicks}
      onToggle={(k) => setAgreedTicks((t) => toggleTick(t, k))}
      onToggleGroup={(g) => setAgreedTicks((t) => toggleGroup(t, g))}
      lang={language === "ar" ? "ar" : "en"}
      numbering={numbering}
    />
  ) : null;

  const durationOptionsBase = [
    { label: language === "ar" ? "15 دقيقة" : "15 min", value: 15 },
    { label: language === "ar" ? "30 دقيقة" : "30 min", value: 30 },
    { label: language === "ar" ? "45 دقيقة" : "45 min", value: 45 },
    { label: language === "ar" ? "ساعة" : "1 hr", value: 60 },
    { label: language === "ar" ? "1.5 ساعة" : "1.5 hr", value: 90 },
    { label: language === "ar" ? "ساعتين" : "2 hr", value: 120 },
  ];
  // A length from the agreed work that is not a button gets its own, so the picker shows it.
  const durationOptions = durationChoices(durationOptionsBase, agreedShown ? Number(duration) : 0, language === "ar" ? "ar" : "en");

  const filteredPatients = useMemo(() => {
    if (!searchTerm.trim()) return [];
    return patients.filter((p) =>
      patientMatchesSearch(searchTerm, String(p.name || ""), p.phone ? String(p.phone) : undefined)
    );
  }, [patients, searchTerm]);

  /**
   * Everything still standing between this form and a saved appointment.
   *
   * One list, used both to disable the button and to say why — so the two can never disagree.
   * `doctor` is included here rather than only being caught inside handleSubmit: a clinic with no
   * dentists on file could previously enable the button and then refuse the save with a toast,
   * which reads as the system losing the booking rather than as missing setup.
   */
  const blockingReasons = useMemo(() => {
    const missing: string[] = [];
    if (isNewPatient) {
      if (!newPatientName.trim() || !newPatientPhone.trim()) missing.push(txt.needPatient);
      if (requireOnNew && !newPatientSource) {
        missing.push(language === "ar" ? "اختار المريض عرفنا منين" : "Choose how the patient heard about us");
      }
    } else if (!selectedPatient) {
      missing.push(txt.needPatient);
    }
    if (!doctor) missing.push(txt.needDentist);
    if (!date) missing.push(txt.needDate);
    if (!time) missing.push(txt.needTime);
    // Every visit sits in a room (the owner's rule): a branch that has rooms must have one picked.
    // A branch with no rooms set up yet cannot be asked for one.
    if (selectedBranch && selectedBranch.rooms.length > 0 && !roomId) missing.push(txt.needRoom);
    // An ortho visit only — an ordinary booking is never held by the ortho days.
    if (orthoDayBad) missing.push(language === "ar" ? "يوم من أيام التقويم" : "a day open for ortho");
    if (orthoAutoWaiting) missing.push(language === "ar" ? "لحظة، بندوّر على دكتور التقويم بتاع المريض" : "a moment, finding the patient's orthodontist");
    return missing;
  }, [isNewPatient, newPatientName, newPatientPhone, requireOnNew, newPatientSource, language, selectedPatient, doctor, date, time, selectedBranch, roomId, txt, orthoDayBad, orthoAutoWaiting]);

  /**
   * The day's appointments, fetched once and filtered in memory.
   *
   * This used to add `where("doctor", "==", name)` to the query. `doctor` is a display string
   * captured at booking time, so renaming a dentist left every appointment they already had
   * unmatchable — the conflict check found nothing and the clinic could double-book them with no
   * warning. Matching now happens in lib/appointmentConflicts, which keys on the stable `doctorId`
   * and falls back to the name only for rows old enough not to have one.
   */
  const fetchDayAppointments = async (checkDate: string): Promise<ConflictCandidate[]> => {
    const snapshot = await getDocs(
      query(getClinicCollection("appointments"), where("date", "==", checkDate))
    );
    return snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ConflictCandidate, "id">) }));
  };

  const handleSubmit = async (stay = false) => {
    if (isChecking || holdSave) return;
    setIsChecking(true);
    try {
      const isValidNew = isNewPatient && newPatientName.trim().length > 0 && newPatientPhone.trim().length > 0;
      const isValidExisting = !isNewPatient && selectedPatient;
      if (!isValidNew && !isValidExisting) {
        showToast(txt.selectPatient, "error");
        return;
      }
      // A new file for a phone that already has one: the desk says, every time, that it is someone else.
      if (isValidNew && phoneOwnerShown) {
        const who = `«${phoneOwnerShown.name}»${phoneOwnerShown.fileId ? ` (${phoneOwnerShown.fileId})` : ""}`;
        const someoneElse = await confirm(
          language === "ar"
            ? `الرقم ده متسجّل عند ${who}. لو هو نفس المريض، دوس «رجوع» واختار «احجز على الملف ده».
لو شخص تاني (زي ابن على رقم أبوه)، كمّل بملف جديد.`
            : `This number is on the file of ${who}. If it is the same patient, press Back and choose "Book for them".
If it is someone else (a child on a parent's phone), go on with a new file.`,
          {
            title: language === "ar" ? "الرقم ده عليه ملف مريض" : "This phone already has a patient file",
            confirmLabel: language === "ar" ? "شخص تاني، ملف جديد" : "Someone else, new file",
            cancelLabel: language === "ar" ? "رجوع" : "Back",
          },
        );
        if (!someoneElse) return;
        setPhoneOwnerWaived(phoneOwnerShown.phone);
      }
      if (!doctor) {
        showToast(txt.pickDentist, "error");
        return;
      }
      if (!time) {
        showToast(txt.pickTime, "error");
        return;
      }
      if (dateIsClinicClosed(date, sched.offDays)) {
        const proceedClosed = await confirm(txt.confirmClosedDayBody, {
          title: txt.confirmClosedDayTitle,
          confirmLabel: txt.yesProceed,
          cancelLabel: txt.noCancel,
        });
        if (!proceedClosed) return;
      }

      // One fetch of the day serves both checks below.
      const dayAppointments = await fetchDayAppointments(date);

      const hasConflict =
        findDoctorConflicts(dayAppointments, {
          time,
          duration: Number(duration),
          doctorId: resolvedDoctorId,
          doctorName: doctorField,
          excludeAppointmentId: editAppointment?.id,
        }).length > 0;
      if (hasConflict) {
        const proceedConflict = await confirm(txt.confirmSlotTakenBody, {
          title: txt.confirmSlotTakenTitle,
          confirmLabel: txt.yesProceed,
          cancelLabel: txt.noCancel,
        });
        if (!proceedConflict) {
          setIsChecking(false);
          return;
        }
      }

      if (roomId) {
        const roomBusy =
          findRoomConflicts(dayAppointments, {
            time,
            duration: Number(duration),
            roomId,
            excludeAppointmentId: editAppointment?.id,
          }).length > 0;
        if (roomBusy) {
          const proceedRoom = await confirm(txt.confirmRoomTakenBody, {
            title: txt.confirmRoomTakenTitle,
            confirmLabel: txt.yesProceed,
            cancelLabel: txt.noCancel,
          });
          if (!proceedRoom) {
            setIsChecking(false);
            return;
          }
        }
      }

      // A line typed into "Add a line" but not saved goes with this Save, not into the bin.
      if (editAppointment && (await noteLinesRef.current?.flush()) === "failed") return;

      if (stay && onSaveAndStay) await onSaveAndStay(buildPayload());
      else await onSave(buildPayload());
    } catch (error) {
      console.error(error);
      showToast(txt.error, "error");
    } finally {
      setIsChecking(false);
    }
  };

  /** The form as one payload. Shared so a deliberate save and an autosave can never disagree. */
  function buildPayload() {
    const sf = isNewPatient ? sourceFields(newPatientSource, adOptions) : null;
    return {
        patientId: isNewPatient ? "NEW_PATIENT" : String(selectedPatient?.id),
        patientName: isNewPatient ? newPatientName.trim() : (selectedPatient?.name || ""),
        isNewPatient,
        newPatientPhone: isNewPatient ? buildE164FromCountryCode(newPatientCountryCode, newPatientPhone) : undefined,
        newPatientDob: isNewPatient ? newPatientDob : undefined,
        newPatientAddress: isNewPatient ? newPatientAddress.trim() : undefined,
        newPatientSource: sf ? sf.referral : undefined,
        ...(sf?.referralAd ? { newPatientReferralAd: sf.referralAd } : {}),
        newPatientGender: isNewPatient ? newPatientGender : undefined,
        treatment: treatment.trim(),
        doctor: doctorField,
        // Resolved from the same list the picker renders, so reports can group on a stable id
        // instead of a display string.
        doctorId: resolvedDoctorId,
        date,
        time,
        duration,
        branchId: branchId || "",
        branchName: selectedBranch?.name || "",
        roomId: roomId || "",
        roomName: selectedRoom?.name || "",
        type: "consult",
        notes: visitNotes.trim(),
        // An edit opened from a snapshot that never carried the answer, with nothing picked, sends
        // `undefined` (= leave what is stored) rather than null, which would wipe it.
        patientKind: patientKind || (editAppointment && editAppointment.patientKind === undefined ? undefined : null),
        workKind: workKind || (editAppointment && editAppointment.workKind === undefined ? undefined : null),
        // Only when the desk changed it here (the add-on on): an untouched visit keeps what it stores,
        // and an ordinary booking sends nothing at all.
        ...orthoSavePart({ featureOn: orthoFeature, touched: orthoTouched, ortho: orthoVisit, emergency: orthoEmergency }),
        cost: editAppointment ? (editAppointment.cost || 0) : 0,
        clinicalNoteId: editAppointment ? editAppointment.clinicalNoteId : null,
        ...appointmentLinkFields(claimLinks),
        payerId: payerIdToSave,
        newProcedureName: null,
        listPrice: editAppointment ? (editAppointment.listPrice || 0) : 0,
        // `as const` because this is now a returned object rather than an inline argument — without
        // it the literal widens to `string` and no longer fits AppointmentData's union.
        discountMode: "none" as const,
        discountPercent: null,
        discountFixed: null,
        discountAmount: editAppointment ? (editAppointment.discountAmount || 0) : 0,
        sessionProcedures,
        discountDistribution: "total" as any,
        ...(planItemsOut !== undefined ? { planItems: planItemsOut } : {}),

        existingAppointmentId: editAppointment?.id ?? null,
        status: appointmentStatus,
    };
  }

  /**
   * Autosave, for an appointment that already exists.
   *
   * Editing here writes itself once the person stops; a note settles in well under a second while
   * moving the visit waits longer, because that one messages the patient (see
   * lib/appointmentAutosave). Creating a booking is deliberately NOT autosaved — see `onAutosave`.
   */
  const autosaveOn = !!onAutosave && !!editAppointment;
  const [autosaveState, setAutosaveState] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const autosaveBusy = useRef(false);
  const autosaveFields = useMemo(
    // `doctorField`, not `doctor`: the comparison is against what is stored, and the General
    // sentinel would otherwise look like an unsaved edit the moment the panel opened.
    () => ({
      date, time, doctor: doctorField, treatment: treatment.trim(), duration, status: appointmentStatus, roomId, patientKind, workKind,
      // Untouched = whatever is stored, so merely opening a visit is never an edit.
      payerId: payerIdToSave ?? String(editAppointment?.payerId ?? ""),
      orthoVisit: orthoVisit ? "ortho" : "",
      orthoEmergency: orthoVisit && orthoEmergency ? "yes" : "",
      planItems: planItemsKeyOf(agreedItems),
    }),
    [date, time, doctorField, treatment, duration, appointmentStatus, roomId, patientKind, workKind, payerIdToSave, editAppointment, orthoVisit, orthoEmergency, agreedItems]
  );
  const savedFields = useMemo(
    () =>
      editAppointment
        ? {
            date: editAppointment.date || "",
            time: editAppointment.time || "",
            doctor: editAppointment.doctor || "",
            treatment: editAppointment.treatment || "",
            duration: editAppointment.duration ?? 0,
            status: editAppointment.status || "",
            roomId: editAppointment.roomId || "",
            patientKind: normalizePatientKind(editAppointment.patientKind) || "",
            workKind: normalizeWorkKind(editAppointment.workKind) || "",
            payerId: String(editAppointment.payerId ?? ""),
            orthoVisit: orthoVisitTag(editAppointment) ? "ortho" : "",
            orthoEmergency: orthoVisitTag(editAppointment) === "emergency" ? "yes" : "",
            // What the visit holds as read when it opened; equal to the ticks until one changes.
            planItems: planItemsKeyOf(storedPlanItems),
          }
        : null,
    [editAppointment, storedPlanItems]
  );

  /**
   * What the last autosave sent. Once a save goes through, THIS is what the form is compared with,
   * not the visit as it opened. Comparing with the opening copy kept one edited field looking
   * unsaved for good, and every re-render (the save itself causes one) saved it again: one edit
   * became a write, an activity line and an owner WhatsApp every second while the pop-up stayed open.
   */
  const [sentFields, setSentFields] = useState<typeof autosaveFields | null>(null);
  useEffect(() => setSentFields(null), [editAppointment]);

  const autosaveRef = useRef<() => Promise<void>>(async () => {});
  // Read when a waiting autosave fires, so one queued before the day became refused writes nothing.
  const orthoDayBadRef = useRef(orthoDayBad);
  orthoDayBadRef.current = orthoDayBad;
  autosaveRef.current = async () => {
    // Never an ortho visit on a day it is not open for (the line above the picker says why).
    if (!onAutosave || !editAppointment || autosaveBusy.current || holdSave || orthoDayBadRef.current) return;
    autosaveBusy.current = true;
    setAutosaveState("saving");
    const sending = autosaveFields;
    try {
      // Never the staged treatments. Autosave fires on every settled edit and the snapshot it
      // compares against is not refreshed after a save, so a treatment riding along here went out
      // again with each later edit — one filling, two charges. Treatments on an existing visit are
      // written on the spot by the Service section (AppointmentMoneyTab), once.
      // The agreed jobs are the exception: the baseline moves to what was sent, so a tick that
      // saved and is then unticked still counts as an edit and deletes the field.
      const sentPlanItems = planItemsOut;
      await onAutosave({ ...buildPayload(), sessionProcedures: [] });
      setStoredPlanItems((s) => storedAfterSave(s, sentPlanItems));
      setSentFields(sending);
      setAutosaveState("saved");
    } catch (e) {
      console.error("Autosave failed:", e);
      setAutosaveState("error");
    } finally {
      autosaveBusy.current = false;
    }
  };

  useEffect(() => {
    if (!autosaveOn || !savedFields || holdSave) return;
    // Held, not written, while an ortho visit sits on a day it is not open for.
    if (orthoDayBad) {
      setAutosaveState((s) => (s === "pending" ? "idle" : s));
      return;
    }
    const verdict = autosaveVerdict(sentFields ?? savedFields, autosaveFields, { fields: AUTOSAVE_FIELDS });
    if (!verdict.save) {
      setAutosaveState((s) => (s === "pending" ? "idle" : s));
      return;
    }
    setAutosaveState("pending");
    const id = setTimeout(() => void autosaveRef.current(), verdict.delayMs);
    return () => clearTimeout(id);
  }, [autosaveOn, savedFields, sentFields, autosaveFields, holdSave, orthoDayBad]);

  useEffect(() => {
    if (autosaveState !== "saved") return;
    const id = setTimeout(() => setAutosaveState("idle"), 2200);
    return () => clearTimeout(id);
  }, [autosaveState]);

  // --- the wide popup ---------------------------------------------------------------------------
  /**
   * The wide popup's features on every screen. Below 1024px it is laid out as a full-screen phone
   * sheet (`isPhone`): same tabs, same form, same save — only the arrangement differs. A caller that
   * did not ask for `wide` still gets the old one-column form.
   */
  const wideLayout = wide && !inlineDesktop;
  const isPhone = !isDesktop;
  /**
   * The patient's charted mouth and treatment history, for the Add-procedure teeth chart: so it
   * shows what is already there, and so ticking a whole arch knows which teeth are gone.
   */
  const [chartTeeth, setChartTeeth] = useState<Record<string, ToothData>>({});
  const [chartNotes, setChartNotes] = useState<TreatmentSourceNote[]>([]);
  useEffect(() => {
    setChartTeeth({});
    setChartNotes([]);
    if (!isOpen || !wideLayout || !claimPatientId) return;
    let live = true;
    getDoc(getClinicDoc("patients", claimPatientId))
      .then((snap) => { if (live) setChartTeeth(snap.exists() ? (snap.data().teethData as Record<string, ToothData>) || {} : {}); })
      .catch(() => {});
    getDocs(query(getClinicCollection("clinical_notes"), where("patientId", "==", claimPatientId)))
      .then((snap) => { if (live) setChartNotes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as TreatmentSourceNote)); })
      .catch(() => {});
    return () => { live = false; };
  }, [isOpen, wideLayout, claimPatientId]);
  /**
   * Pre-fill the Patient switch on a NEW booking, so reception only taps when it is wrong: new for
   * a patient being typed in or one the clinic has never seen, old otherwise (lib/visitKind).
   * Never on an existing visit — filling it there would autosave an answer nobody gave onto every
   * old booking that is merely opened.
   */
  useEffect(() => {
    if (!isOpen || !wideLayout || editAppointment || patientKindTouched.current) return;
    if (isNewPatient) { setPatientKind("new"); return; }
    if (!claimPatientId) { setPatientKind(""); return; }
    let live = true;
    Promise.all([
      getDocs(query(getClinicCollection("appointments"), where("patientId", "==", claimPatientId))),
      getDocs(query(getClinicCollection("clinical_notes"), where("patientId", "==", claimPatientId), limit(1))),
    ])
      .then(([visits, notes]) => {
        if (!live || patientKindTouched.current) return;
        setPatientKind(
          guessPatientKind({
            isNewPatient: false,
            visits: visits.docs.map((d) => d.data() as { date?: unknown; status?: unknown }),
            hasNotes: !notes.empty,
            today: getLocalDate(),
          })
        );
      })
      .catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- getLocalDate is recreated every render
  }, [isOpen, wideLayout, editAppointment, isNewPatient, claimPatientId]);
  const chartTreatments = useMemo(() => {
    const categoryById = new Map((servicesList as Array<{ id?: unknown; category?: string }>).map((sv) => [String(sv.id), sv.category]));
    return treatmentsByTooth(chartNotes, (id) => categoryById.get(id) || undefined, (name) => suggestCategory(name));
  }, [chartNotes, servicesList]);
  /** "history" is the phone's tab for the patient timeline, which sits in a side column on a desktop. */
  type WideTab = "appointment" | "service" | "payment" | "insurance" | "ortho" | "history";
  const [wideTab, setWideTab] = useState<WideTab>("appointment");
  /** The Insurance tab's "add another insurance" / "upload for this company": opens the upload panel on that insurer. */
  const [uploadRequest, setUploadRequest] = useState<{ n: number; payerId?: string }>({ n: 0 });
  useEffect(() => {
    if (isOpen) setWideTab(initialTab ?? "appointment");
  }, [isOpen, initialTab]);
  const headerPatientId = selectedPatient && !isNewPatient ? String(selectedPatient.id) : "";
  /**
   * The Ortho tab (the patient's instalment case, to take a payment without opening the file): the
   * clinic's ortho add-on is on and a saved patient is picked — the same as the Payment tab, which
   * has no money-permission gate either. This pop-up does not change with "See patient money"
   * (tests/dentistMoneySwitch). Otherwise the tab does not exist and the card is never mounted, so
   * no ortho data is read.
   */
  const orthoTabOn = hasFeature(clinic, "orthoPlans") && !!headerPatientId;
  // Quick Pay: the moment a patient is picked, the money is what the desk came for.
  useEffect(() => {
    if (quickPay && isOpen) setWideTab(headerPatientId ? "payment" : "appointment");
  }, [quickPay, isOpen, headerPatientId]);
  const [patientCard, setPatientCard] = useState<{ id: string; fileId: string; phone: string; xrayCode: string | null } | null>(null);
  /** The header's x-ray code: the patient was read once, so a save is written back here to show. */
  const xrayField =
    patientCard && patientCard.id === headerPatientId && patientCard.xrayCode !== null && !isNewPatient ? (
      <XrayCodeField
        patientId={headerPatientId}
        value={patientCard.xrayCode}
        variant="band"
        onSaved={(code) => setPatientCard((c) => (c && c.id === headerPatientId ? { ...c, xrayCode: code } : c))}
      />
    ) : null;
  useEffect(() => {
    if (!wideLayout || !headerPatientId) return;
    let live = true;
    getDoc(getClinicDoc("patients", headerPatientId))
      .then((snap) => {
        if (!live) return;
        const d = snap.exists() ? snap.data() : {};
        setPatientCard({ id: headerPatientId, fileId: String(d.fileId || ""), phone: String(d.phone || ""), xrayCode: String(d.xrayCode || "") });
      })
      // xrayCode null = not read, so the header offers no "add" that could overwrite a code it never saw.
      .catch(() => live && setPatientCard({ id: headerPatientId, fileId: "", phone: "", xrayCode: null }));
    return () => {
      live = false;
    };
  }, [wideLayout, headerPatientId]);

  /**
   * The phone sheet's tab strip. Five tabs are wider than a phone, so it scrolls sideways — and
   * with nothing to say so, the tabs past the edge looked absent and the open one could sit
   * off-screen. Same treatment as the patient file's strip: fades + nudge arrows at whichever
   * end has more, and the open tab brought into view (instantly — a smooth scroll issued while
   * the sheet is still opening stacks up and lands short). scrollLeft is negative in RTL, so
   * positions are read as distance from the inline start.
   */
  const phoneTabStripRef = useRef<HTMLDivElement | null>(null);
  const phoneTabStripObserver = useRef<{ disconnect: () => void } | null>(null);
  const [phoneTabEdges, setPhoneTabEdges] = useState({ start: false, end: false });
  const measurePhoneTabEdges = useCallback(() => {
    const el = phoneTabStripRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pos = Math.abs(el.scrollLeft);
    const next = { start: pos > 2, end: max - pos > 2 };
    setPhoneTabEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
  }, []);
  const setPhoneTabStrip = useCallback(
    (el: HTMLDivElement | null) => {
      phoneTabStripObserver.current?.disconnect();
      phoneTabStripObserver.current = null;
      phoneTabStripRef.current = el;
      if (!el) return;
      // The strip's own box never changes size when a tab appears or a count badge grows — only
      // what is inside it does — so the tabs are watched too: resized (a badge, a language
      // switch) and added or removed (History, Insurance arriving with the patient).
      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measurePhoneTabEdges) : null;
      const watchTabs = () => {
        if (!ro) return;
        ro.disconnect();
        ro.observe(el);
        Array.from(el.children).forEach((child) => ro.observe(child));
      };
      watchTabs();
      const mo =
        typeof MutationObserver !== "undefined"
          ? new MutationObserver(() => {
              watchTabs();
              measurePhoneTabEdges();
            })
          : null;
      mo?.observe(el, { childList: true, subtree: true, characterData: true });
      phoneTabStripObserver.current = {
        disconnect: () => {
          ro?.disconnect();
          mo?.disconnect();
        },
      };
      measurePhoneTabEdges();
    },
    [measurePhoneTabEdges]
  );
  const nudgePhoneTabStrip = (dir: 1 | -1) => {
    const el = phoneTabStripRef.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl";
    el.scrollBy({ left: dir * (rtl ? -1 : 1) * el.clientWidth * 0.6, behavior: "auto" });
  };
  useEffect(() => {
    const strip = phoneTabStripRef.current;
    if (!strip || !isOpen) return;
    const btn = strip.querySelector<HTMLElement>(`[data-phone-tab="${wideTab}"]`);
    if (btn && strip.scrollWidth > strip.clientWidth) {
      // Horizontal only: scrollIntoView would also move the sheet's own scroll.
      const sr = strip.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      const delta = br.left + br.width / 2 - (sr.left + sr.width / 2);
      if (Math.abs(delta) > 1) strip.scrollTo({ left: strip.scrollLeft + delta, behavior: "auto" });
    }
    measurePhoneTabEdges();
  }, [wideTab, isOpen, isPhone, language, headerPatientId, quickPay, measurePhoneTabEdges]);

  /** Edits on screen that a switch to another visit would throw away. */
  const hasUnsavedEdits =
    sessionProcedures.length > 0 ||
    (!!editAppointment &&
      !!savedFields &&
      AUTOSAVE_FIELDS.some((k) => String(autosaveFields[k] ?? "") !== String(savedFields[k] ?? "")));

  const switchVisit = async (next: VisitSwitch) => {
    if (next.kind === "edit" && editAppointment?.id === next.appt.id) return;
    if (next.kind === "new" && !editAppointment) return;
    if (!(await settleNoteDraft())) return;
    if (hasUnsavedEdits && !autosaveOn) {
      const leave = await confirm(
        language === "ar" ? "في تعديلات على الزيارة دي لسه مش متحفظة. تسيبها وتفتح التانية؟" : "This visit has changes that are not saved yet. Leave them and open the other one?",
        {
          title: language === "ar" ? "تعديلات مش متحفظة" : "Unsaved changes",
          confirmLabel: language === "ar" ? "أيوه، سيبها" : "Leave them",
          cancelLabel: language === "ar" ? "لأ" : "Stay",
        }
      );
      if (!leave) return;
    }
    // On a phone the visit picked in the History tab opens on its Appointment tab, as it would beside the timeline.
    setWideTab((t) => ((next.kind === "new" && t !== "appointment" && t !== "service") || t === "history" ? "appointment" : t));
    setSwitchedTo(next);
  };

  /**
   * Leave the popup for somewhere else (the patient file, the account payment window). Asks first
   * when there are edits that would be lost, the same question a switch to another visit asks.
   */
  const leaveFor = async (go: () => void) => {
    if (!(await settleNoteDraft())) return;
    if (hasUnsavedEdits && !autosaveOn) {
      const leave = await confirm(
        language === "ar" ? "في تعديلات على الزيارة دي لسه مش متحفظة. تسيبها؟" : "This visit has changes that are not saved yet. Leave them?",
        {
          title: language === "ar" ? "تعديلات مش متحفظة" : "Unsaved changes",
          confirmLabel: language === "ar" ? "أيوه، سيبها" : "Leave them",
          cancelLabel: language === "ar" ? "لأ" : "Stay",
        }
      );
      if (!leave) return;
    }
    go();
  };

  /**
   * The header's patient name: opens the patient's file and closes the pop-up (the dashboard does
   * not close it on navigation). An existing visit asks only about unsaved edits, as switching
   * visits does; a new booking is not saved at all, so it asks first rather than drop the draft.
   */
  const openPatientFile = async () => {
    if (!headerPatientId) return;
    const go = () => {
      router.push(`/patients/${encodeURIComponent(headerPatientId)}`);
      onClose();
    };
    if (editAppointment || quickPay) {
      await leaveFor(go);
      return;
    }
    const leave = await confirm(
      language === "ar" ? "الحجز ده لسه مش متحفظ. تسيبه وتفتح ملف المريض؟" : "This booking is not saved yet. Leave it and open the patient's file?",
      {
        title: language === "ar" ? "حجز مش متحفظ" : "Booking not saved",
        confirmLabel: language === "ar" ? "أيوه، افتح الملف" : "Open the file",
        cancelLabel: language === "ar" ? "لأ" : "Stay",
      }
    );
    if (!leave || !(await settleNoteDraft())) return;
    go();
  };

  if (!isOpen) return null;

  const patientSection = (
    <>
          <div className="space-y-3">
            {!editAppointment && (
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-black uppercase tracking-widest text-slate-400">
                  {txt.patient}
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isNewPatient}
                    onChange={(e) => setIsNewPatient(e.target.checked)}
                    className="rounded border-line-strong text-primary-600 focus:ring-primary-500"
                  />
                  <span className="text-xs font-bold text-ink-body">
                    {language === "ar" ? "مريض جديد" : "New Patient"}
                  </span>
                </label>
              </div>
            )}
            
            {isNewPatient ? (
              <div className="space-y-3">
                <div className="relative group">
                  <User size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-primary-500" />
                  <input
                    type="text"
                    placeholder={language === "ar" ? "اسم المريض *" : "Patient Name *"}
                    value={newPatientName}
                    onChange={(e) => setNewPatientName(e.target.value)}
                    className="w-full rounded-xl border border-line bg-slate-50/50 py-3 pl-10 pr-4 text-sm font-bold text-slate-700 outline-none transition-all focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/10 placeholder:font-medium placeholder:text-slate-400"
                  />
                </div>
                <div className="flex relative group">
                  <Phone size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-primary-500 z-10" />
                  <select
                    value={newPatientCountryCode}
                    onChange={(e) => setNewPatientCountryCode(e.target.value)}
                    className="w-32 rounded-l-xl border-y border-l border-line bg-slate-50/50 py-3 pl-10 pr-2 text-xs font-bold text-slate-700 outline-none transition-all focus:border-primary-500 focus:bg-surface focus:ring-2 focus:ring-primary-500/20"
                  >
                    {COUNTRY_CODE_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.code} {opt.label.split(" ")[0]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    dir="ltr"
                    placeholder={language === "ar" ? "رقم الموبايل *" : "Phone Number *"}
                    value={newPatientPhone}
                    onChange={(e) => setNewPatientPhone(e.target.value)}
                    onBlur={() => void fillSourceFromPhone()}
                    className="flex-1 rounded-r-xl border border-line bg-slate-50/50 py-3 px-4 text-sm font-bold text-slate-700 outline-none transition-all focus:border-primary-500 focus:bg-surface focus:ring-2 focus:ring-primary-500/20 placeholder:font-medium placeholder:text-slate-400"
                  />
                </div>
                {phoneOwnerShown && (
                  <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12.5px] font-bold text-amber-900" role="status">
                    <p>
                      {language === "ar" ? "الرقم ده متسجّل عند " : "This number is on the file of "}
                      {/* bdi: a Latin name inside the Arabic sentence keeps its own order. */}
                      <bdi>{phoneOwnerShown.name}</bdi>
                      {phoneOwnerShown.fileId ? <> (<bdi>{phoneOwnerShown.fileId}</bdi>)</> : null}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={bookForPhoneOwner} className="rounded-lg bg-ink-slab px-3 py-1.5 text-[12px] font-black text-white">
                        {language === "ar" ? "احجز على الملف ده" : "Book for them"}
                      </button>
                      <button type="button" onClick={() => setPhoneOwnerWaived(phoneOwnerShown.phone)} className="rounded-lg border border-amber-300 px-3 py-1.5 text-[12px] font-black text-amber-900">
                        {language === "ar" ? "شخص تاني" : "Someone else"}
                      </button>
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div className="relative group">
                    <Calendar size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-primary-500" />
                    <input
                      type="date"
                      value={newPatientDob}
                      onChange={(e) => setNewPatientDob(e.target.value)}
                      className="w-full rounded-xl border border-line bg-slate-50/50 py-3 pl-10 pr-4 text-sm font-bold text-slate-700 outline-none transition-all focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/10 text-slate-400"
                    />
                  </div>
                  <div className="flex rounded-xl border border-line overflow-hidden bg-slate-50/50">
                    {["Male", "Female"].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setNewPatientGender(g)}
                        className={`flex-1 py-3 text-xs font-bold transition-colors ${
                          newPatientGender === g 
                            ? "bg-primary-50 text-primary-600" 
                            : "text-ink-muted hover:bg-surface-muted"
                        }`}
                      >
                        {language === "ar" ? (g === "Male" ? "ذكر" : "أنثى") : g}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative group">
                  <MapPin size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-primary-500" />
                  <input
                    type="text"
                    placeholder={language === "ar" ? "العنوان" : "Address"}
                    value={newPatientAddress}
                    onChange={(e) => setNewPatientAddress(e.target.value)}
                    className="w-full rounded-xl border border-line bg-slate-50/50 py-3 pl-10 pr-4 text-sm font-bold text-slate-700 outline-none transition-all focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/10 placeholder:font-medium placeholder:text-slate-400"
                  />
                </div>
                <PatientSourceSelect
                  value={newPatientSource}
                  onChange={(v) => { setNewPatientSource(v); setSourceHintText(""); }}
                  hint={sourceHintText || undefined}
                  sources={sourcesOptions}
                  ads={adOptions}
                  isAr={language === "ar"}
                  placeholder={
                    requireOnNew
                      ? language === "ar" ? "مصدر المريض" : "Patient Source"
                      : language === "ar" ? "مصدر المريض (اختياري)" : "Patient Source (Optional)"
                  }
                  className="w-full rounded-xl border border-line bg-slate-50/50 py-3 ps-4 pe-10 text-sm font-bold text-slate-700 outline-none transition-all focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/10 appearance-none"
                />
              </div>
            ) : (
              <PatientPicker
                searchTerm={searchTerm}
                setSearchTerm={setSearchTerm}
                selectedPatient={selectedPatient}
                setSelectedPatient={setSelectedPatient}
                filteredPatients={filteredPatients}
                showSuggestions={showSuggestions}
                setShowSuggestions={setShowSuggestions}
                txt={txt}
              />
            )}
          </div>

          {!editAppointment && !selectedPatient && !isNewPatient && (
            <p className="rounded-2xl border border-dashed border-line bg-slate-50/90 px-4 py-3 text-xs font-semibold leading-relaxed text-ink-body">
              {txt.pickPatientForBilling}
            </p>
          )}
    </>
  );

  const addProcedureSection = (
servicesList.length > 0 && (
  <div className="border-t border-slate-100 bg-slate-50/50 p-6 pt-0">
    <div className="mt-2">
      <button
        onClick={(e) => {
          e.preventDefault();
          if (editingProcId) {
            setEditingProcId(null);
            setProcServiceId("");
            setProcCost("");
            setProcTeeth([]);
          }
          setShowAddProcedure(prev => !prev);
        }}
        className={`w-full text-sm font-extrabold rounded-xl py-3.5 flex items-center justify-center gap-1.5 transition-colors shadow-sm ${
          showAddProcedure
            ? 'text-ink-body bg-surface-muted border border-line hover:bg-slate-200'
            : 'text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100'
        }`}
      >
        <Sparkles size={16} className={!showAddProcedure ? 'text-emerald-600' : ''}/> {showAddProcedure ? (language === 'ar' ? 'إلغاء' : 'Cancel') : (language === 'ar' ? 'إضافة إجراء' : 'Add Procedure')}
      </button>

      {showAddProcedure && (
        <div className="bg-emerald-50/50 rounded-xl p-3 border border-emerald-100 mt-2 animate-in slide-in-from-top-2 duration-200">
          <div className="flex flex-col gap-3">
            {/* Price list. Shown above the service, because which list you are on decides what
                the service costs — answering it afterwards would mean repricing what was picked. */}
            <div>
              <label className="text-xs font-black text-ink-muted uppercase tracking-wider block mb-1.5">
                {language === 'ar' ? 'قائمة الأسعار' : 'Price list'}
              </label>
              {activePriceLists.length > 1 ? (
                <select
                  value={effectiveListId}
                  disabled={!canChangeList}
                  title={canChangeList ? undefined : priceListLockHint(language === 'ar')}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setProcListId(nextId);
                    // Reprice whatever is already picked, so the cost box can never be left
                    // showing the rate from the list you just moved off.
                    const svc = servicesList.find(s => String(s.id) === String(procServiceId));
                    if (svc) setProcCost(resolveListPrice(svc, nextId));
                  }}
                  className="w-full px-3 py-3 text-sm font-bold text-slate-700 border border-line rounded-xl outline-none focus:ring-2 focus:ring-emerald-400 bg-surface"
                >
                  {activePriceLists.map((list) => {
                    // The company behind the list, named in the option itself. A list called "AXA"
                    // that no insurer actually points at charges exactly like the clinic's own —
                    // and looked identical here until this line existed.
                    const owner = payerForPriceList(payers, list.id);
                    return (
                      <option key={list.id} value={list.id}>
                        {priceListLabel(list, language === 'ar')}
                        {owner.id !== PRIVATE_PAYER_ID ? ` · ${owner.name}` : ""}
                        {list.generalDiscountPercent > 0 ? ` — ${list.generalDiscountPercent}%` : ""}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <p className="w-full px-3 py-3 text-sm font-bold text-ink-body border border-line rounded-xl bg-surface">
                  {selectedPriceList
                    ? priceListLabel(selectedPriceList, language === 'ar')
                    : (language === 'ar' ? 'الأساسي' : 'Standard')}
                </p>
              )}
              {/*
                Who this treatment will count for, said at the moment it is decided.
                The price list IS the payer, but only if a payer points at it — and nothing on
                screen used to distinguish "AXA's list" from a list somebody named AXA. The case
                was then recorded as private and went missing from the insurer's report, with the
                mistake invisible at every step.
              */}
              {activePriceLists.length > 1 && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-ink-muted">
                  {language === 'ar' ? 'هتتحسب على' : 'Charged to'}:
                  {bookingPayer.id === PRIVATE_PAYER_ID ? (
                    <span className="text-ink-body">{language === 'ar' ? 'خاص (العيادة)' : 'Private (the clinic)'}</span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-ink-body">
                      <InsurerBadge name={bookingPayer.name} size={14} /> {bookingPayer.name}
                    </span>
                  )}
                </p>
              )}
              {selectedPriceList && selectedPriceList.generalDiscountPercent > 0 && (
                <p className="mt-1 text-xs font-bold text-emerald-700">
                  {language === 'ar'
                    ? `القائمة دي عليها خصم ${selectedPriceList.generalDiscountPercent}% بيتحط عند التسجيل`
                    : `This list runs at ${selectedPriceList.generalDiscountPercent}% off, applied when the treatment is recorded`}
                </p>
              )}
            </div>
            {/* Service selector */}
            <div>
              <label className="text-xs font-black text-ink-muted uppercase tracking-wider block mb-1.5">
                {language === 'ar' ? 'الخدمة' : 'Service'}
              </label>
              <ServiceCombobox
                priceListId={effectiveListId}
                services={offeredServices}
                value={procServiceId}
                onChange={(val, svc) => {
                  setProcServiceId(val);
                  // The list's price, not the standard one. `resolveListPrice` falls back to
                  // `price` where the list has no entry, so this is right for every list.
                  if (svc) setProcCost(resolveListPrice(svc, effectiveListId));
                }}
                valueKey="id"
                placeholder={language === 'ar' ? 'اختر الخدمة...' : 'Select service...'}
                language={language}
                className="w-full text-sm font-bold border border-line rounded-lg bg-surface"
              />
            </div>
            {/* Teeth: the wide popup only — the narrow drawer has no room for a chart. */}
            {wideLayout && (
              <div>
                <label className="text-xs font-black text-ink-muted uppercase tracking-wider block mb-1.5">
                  {language === 'ar' ? 'الأسنان (اختياري)' : 'Teeth (optional)'}
                </label>
                <TeethChartSelector
                  selected={procTeeth}
                  onToggle={(code) => setProcTeeth((prev) => (prev.includes(code) ? prev.filter((t) => t !== code) : [...prev, code]))}
                  onSetSelected={setProcTeeth}
                  teethData={chartTeeth}
                  treatments={chartTreatments}
                  isAr={language === 'ar'}
                  narrow={isPhone}
                  patientId={headerPatientId || undefined}
                />
                <p className="mt-1.5 text-xs font-semibold text-ink-body">
                  {procTeeth.length
                    ? `${language === 'ar' ? 'الأسنان:' : 'Teeth:'} ${isolateTeeth(toothListLabel(procTeeth, numbering), numbering)}`
                    : language === 'ar' ? 'من غير أسنان = علاج عام' : 'No teeth picked = a general treatment'}
                  {procTeeth.length > 0 && (
                    <button type="button" onClick={() => setProcTeeth([])} className="ms-3 text-xs font-bold text-ink-muted underline hover:text-ink">
                      {language === 'ar' ? 'امسح' : 'Clear'}
                    </button>
                  )}
                </p>
              </div>
            )}
            {/* Cost */}
            <div>
              <label className="text-xs font-black text-ink-muted uppercase tracking-wider block mb-1.5">
                {(() => {
                  // With teeth picked, the box is the price of one unit and the total is shown below it.
                  const mode = stagedMode({ pricingMode: servicesList.find((x) => String(x.id) === String(procServiceId))?.pricingMode });
                  if (!wideLayout || procTeeth.length === 0 || mode === 'flat') return language === 'ar' ? 'التكلفة' : 'Cost';
                  return mode === 'per_arch'
                    ? language === 'ar' ? 'السعر للفك الواحد' : 'Price per jaw'
                    : language === 'ar' ? 'السعر للسنة الواحدة' : 'Price per tooth';
                })()}
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 start-0 ps-2.5 flex items-center pointer-events-none text-slate-400">
                  <DollarSign size={14}/>
                </div>
                <input
                  type="number"
                  value={procCost}
                  onChange={e => setProcCost(e.target.value ? Number(e.target.value) : "")}
                  className="w-full ps-8 pe-3 py-3 text-sm font-black text-slate-800 border border-line rounded-xl outline-none focus:ring-2 focus:ring-emerald-400 bg-surface"
                  placeholder="0"
                />
              </div>
              {wideLayout && procTeeth.length > 0 && procCost !== "" && (() => {
                const pricing = { cost: Number(procCost) || 0, addToLedger: true, teeth: procTeeth, pricingMode: servicesList.find((x) => String(x.id) === String(procServiceId))?.pricingMode };
                const units = stagedUnits(pricing);
                return (
                  <p className="mt-1.5 text-sm font-bold text-ink tabular-nums">
                    {units > 1
                      ? `${Number(procCost).toLocaleString('en-US')} × ${units} = ${stagedLineTotal(pricing).toLocaleString('en-US')} ${language === 'ar' ? 'ج.م' : 'EGP'}`
                      : `${language === 'ar' ? 'الإجمالي' : 'Total'} ${stagedLineTotal(pricing).toLocaleString('en-US')} ${language === 'ar' ? 'ج.م' : 'EGP'}`}
                  </p>
                );
              })()}
            </div>
            {/* Add to ledger toggle */}
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={addProcToLedger}
                onChange={e => setAddProcToLedger(e.target.checked)}
                className="w-4 h-4 rounded border-line-strong text-emerald-600 focus:ring-emerald-500"
              />
              <span className="text-sm font-bold text-ink-body">
                {language === 'ar' ? 'إضافة للسجل المالي' : 'Add to Ledger'}
              </span>
            </label>
            {/* Confirm */}
            <button
              disabled={addingProcedure || !procServiceId || (!procCost && procCost !== 0)}
              onClick={async (e) => {
                e.preventDefault();
                const svc = servicesList.find(s => String(s.id) === String(procServiceId));
                if (!svc) { showToast(language === 'ar' ? 'اختر خدمة' : 'Select a service', 'error'); return; }
                const numCost = Number(procCost) || 0;
                
                setAddingProcedure(true);
                try {
                  const newProcedure = {
                    id: editingProcId || newStagedId(),
                    // The catalog entry this came from. Carried through to the ledger row so
                    // reports can group on a stable id instead of parsing the description.
                    serviceId: String(svc.id),
                    name: serviceDisplayName(svc, language === 'ar'),
                    cost: numCost,
                    addToLedger: addProcToLedger,
                    // Recorded so the note and the ledger row can say which rate was quoted,
                    // rather than leaving a number nobody can trace back to a list.
                    priceListId: effectiveListId,
                    // The chart's teeth and the service's own billing rule: together they decide
                    // how many units the price above is charged for (see lib/stagedProcedures).
                    teeth: wideLayout ? [...procTeeth] : [],
                    pricingMode: typeof svc.pricingMode === 'string' ? svc.pricingMode : null,
                  };
                  
                  showToast(
                    addProcToLedger
                      ? (language === 'ar' ? 'تمت إضافة الإجراء للسجل المالي والملاحظات' : 'Procedure added to ledger & notes')
                      : (language === 'ar' ? 'تمت إضافة الإجراء للملاحظات السريرية' : 'Procedure added to clinical notes'),
                    'success'
                  );
                  // Reset form but keep add procedure open
                  setProcServiceId("");
                  setProcCost("");
                  setProcTeeth([]);
                  setAddProcToLedger(true);
                  if (editingProcId) {
                    setSessionProcedures(prev => prev.map(p => (p.id === editingProcId ? newProcedure : p)));
                    setEditingProcId(null);
                  } else {
                    setSessionProcedures(prev => [...prev, newProcedure]);
                  }
                } catch (err) {
                  console.error('Error adding procedure:', err);
                  showToast(language === 'ar' ? 'خطأ في إضافة الإجراء' : 'Error adding procedure', 'error');
                } finally {
                  setAddingProcedure(false);
                }
              }}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-black py-3.5 px-4 rounded-xl flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 w-full"
            >
              {addingProcedure ? <Loader2 size={16} className="animate-spin"/> : <Check size={16}/>}
              {editingProcId
                ? (language === 'ar' ? 'حفظ التعديل' : 'Update procedure')
                : (language === 'ar' ? 'تأكيد الإجراء' : 'Confirm Procedure')}
            </button>
          </div>
        </div>
      )}

      {sessionProcedures.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          <label className="text-xs font-black text-ink-muted uppercase tracking-wider block">
            {language === 'ar' ? 'الإجراءات المضافة' : 'Added Procedures'}
          </label>
          <div className="bg-surface rounded-xl border border-line divide-y divide-slate-100 overflow-hidden shadow-sm">
            {sessionProcedures.map((sp, idx) => (
              <div key={idx} className="flex items-center justify-between p-3 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
                  <span className="min-w-0">
                    <span className="block font-bold text-slate-700">{sp.name}</span>
                    {sp.teeth && sp.teeth.length > 0 && (
                      <span className="block text-xs font-semibold text-ink-body">
                        {language === 'ar' ? 'الأسنان:' : 'Teeth:'} <ToothText text={toothListLabel(sp.teeth, numbering)} system={numbering} />
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-end">
                    <span className="block font-black text-ink tabular-nums">{stagedLineTotal(sp).toLocaleString('en-US')} {language === 'ar' ? 'ج.م' : 'EGP'}</span>
                    {stagedUnits(sp) > 1 && (
                      <span className="block text-xs font-semibold text-ink-muted tabular-nums">{Number(sp.cost).toLocaleString('en-US')} × {stagedUnits(sp)}</span>
                    )}
                  </span>
                  {/* Back into the form above: change the service, list or price, then "Update procedure". */}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProcId(sp.id);
                      setShowAddProcedure(true);
                      if (sp.priceListId) setProcListId(sp.priceListId);
                      setProcServiceId(sp.serviceId || "");
                      setProcCost(sp.cost);
                      setProcTeeth(sp.teeth ?? []);
                      setAddProcToLedger(sp.addToLedger);
                    }}
                    title={language === 'ar' ? 'تعديل' : 'Edit'}
                    aria-label={language === 'ar' ? 'تعديل' : 'Edit'}
                    className={`p-1.5 rounded-lg border transition-colors ${editingProcId === sp.id ? 'border-ink text-ink bg-surface-muted' : 'border-line text-ink-body hover:border-ink hover:text-ink'}`}
                  >
                    <Pencil size={15} />
                  </button>
                  <button 
                    type="button"
                    title={language === 'ar' ? 'حذف' : 'Delete'}
                    aria-label={language === 'ar' ? 'حذف' : 'Delete'}
                    onClick={async () => {
                      if (await confirm(language === 'ar' ? 'هل أنت متأكد من حذف هذا الإجراء؟' : 'Are you sure you want to delete this procedure?')) {
                        setSessionProcedures(prev => prev.filter(p => p.id !== sp.id));
                        if (editingProcId === sp.id) setEditingProcId(null);
                        showToast(language === 'ar' ? 'تم الحذف بنجاح' : 'Deleted successfully', 'success');
                      }
                    }}
                    className="p-1.5 rounded-lg border border-danger/30 bg-danger-tint text-danger hover:border-danger transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  </div>
)
  );

  const content = (
      <div
        className={
          inlineDesktop && isDesktop
            ? `flex flex-col w-full h-full min-h-0 overflow-hidden rounded-[2rem] border border-white/60 bg-white/80 shadow-[0_8px_40px_rgba(0,0,0,0.04)] backdrop-blur-3xl transition-all duration-300 ${language === "ar" ? "text-right" : "text-left"}`
            : `flex max-h-[90dvh] sm:max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[1.75rem] sm:rounded-b-[1.75rem] border-t sm:border border-slate-200/80 bg-surface shadow-2xl shadow-slate-300/40 ${language === "ar" ? "text-right" : "text-left"}`
        }
      >
        {inlineDesktop && isDesktop ? (
          <div className="shrink-0 px-5 py-4 flex items-center justify-between border-b border-white/40 bg-transparent">
            <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl flex items-center justify-center font-black text-teal-700 bg-teal-50 text-base shadow-sm border border-teal-100">
                  <Calendar size={20} />
                </div>
                <div>
                  <h2 className="font-extrabold text-slate-800 text-lg leading-tight">{editAppointment ? txt.editTitle : txt.title}</h2>
                  <p className="text-sm font-medium text-ink-muted mt-0.5 line-clamp-1">{txt.subtitle}</p>
                </div>
            </div>
            <button onClick={() => void closeAsking()} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"><X size={18}/></button>
          </div>
        ) : (
          <div className="shrink-0 border-b border-slate-100 bg-gradient-to-br from-primary-600 to-primary-800 px-6 py-5 text-white">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-white/70">
                  {language === "ar" ? "جدولة" : "Scheduling"}
                </p>
                <h3 className="mt-1 text-xl font-black tracking-tight">{editAppointment ? txt.editTitle : txt.title}</h3>
                <p className="mt-1 max-w-[280px] text-xs font-medium text-white/85">{txt.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => void closeAsking()}
                className="rounded-full bg-white/10 p-2 max-lg:p-[11px] text-white transition hover:bg-white/20"
                aria-label={language === "ar" ? "إغلاق" : "Close"}
              >
                <X size={18} />
              </button>
            </div>
          </div>
        )}

        <div className={`custom-scrollbar flex-1 overflow-y-auto py-5 space-y-5 ${inlineDesktop && isDesktop ? "px-5" : "px-6"}`}>
          {patientSection}

          {selectedPatient && (
  <div className="border-t border-slate-100 bg-slate-50/50 p-6">
    {claimLinks.length > 1 ? (
      <p className="mb-4 rounded-xl border border-line bg-surface px-4 py-3 text-xs font-bold text-ink-body">
        {language === "ar"
          ? `الزيارة دي مربوطة بـ ${claimLinks.length} خدمات من موافقات التأمين — غيّرها من النافذة المنبثقة.`
          : `This visit covers ${claimLinks.length} approved insurance services — change them in the pop-up booking window.`}
      </p>
    ) : (lineOptions.length > 0 || claimLink) && (
      <div className="mb-4">
        <label className="mb-2 block text-sm font-black uppercase tracking-wider text-indigo-900/40">
          {language === "ar" ? "خدمة موافقة التأمين" : "Approved insurance service"}
        </label>
        <select
          value={claimLink ? `${claimLink.claimId}|${claimLink.claimLine}` : ""}
          onChange={(e) => pickLine(e.target.value)}
          className="w-full rounded-xl border border-line bg-surface py-3 px-4 text-sm font-bold text-slate-700 outline-none transition-all focus:border-primary-500 focus:ring-4 focus:ring-primary-500/10"
        >
          <option value="">{language === "ar" ? "— زيارة عادية —" : "— none, a private visit —"}</option>
          {lineOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        <p className="mt-1.5 text-[11px] font-semibold text-slate-500">
          {language === "ar"
            ? "لما الزيارة تتعلّم خلصت، الخدمة دي بتتعلّم خلصت على الموافقة."
            : "When this visit is marked done, the service is marked completed on the approval."}
        </p>
      </div>
    )}
    <label className="mb-2 block text-sm font-black uppercase tracking-wider text-indigo-900/40">
      {language === "ar" ? "السبب الرئيسي للزيارة" : "Primary Reason for Visit"}
    </label>
    <div className="relative group">
      <ClipboardList size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-primary-500 pointer-events-none" />
      <ChevronDown size={16} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <select
        value={treatment}
        onChange={(e) => setTreatment(e.target.value)}
        className="w-full rounded-xl border border-line bg-surface py-3 pl-10 pr-10 text-sm font-bold text-slate-700 outline-none transition-all focus:border-primary-500 focus:ring-4 focus:ring-primary-500/10 appearance-none"
      >
        <option value="" disabled>{language === "ar" ? "اختر سبب الزيارة" : "Select Reason for Visit"}</option>
        {reasonOptions.map(r => (
          <option key={r} value={r}>{r}</option>
        ))}
      </select>
    </div>
  </div>
)}

{agreedWorkBox && (
  <div className="border-t border-slate-100 px-6 py-5">
    <p className="mb-2 block text-sm font-black uppercase tracking-wider text-indigo-900/40">
      {AGREED_WORK_WORDS.title[language === "ar" ? "ar" : "en"]}
    </p>
    {agreedWorkBox}
  </div>
)}

{editAppointment ? (
  // An existing visit records a treatment the moment it is confirmed, as the pop-up and the phone
  // do. Staging it here meant it only reached the books on some later save — and with autosave on,
  // on every later save, so one filling was charged twice; or on none, and it was lost on Done.
  <div className="border-t border-slate-100 px-6 pb-6">
    <AppointmentMoneyTab key={`svc-${editAppointment.id}`} appointment={{ ...editAppointment, doctorId: resolvedDoctorId }} section="service" doctorsList={doctors} servicesList={servicesList} />
  </div>
) : (
  addProcedureSection
)}


          <SlotPicker
            language={language}
            txt={txt}
            date={date}
            setDate={setDate}
            time={time}
            setTime={setTime}
            availableTimes={availableTimes}
            displayTime={displayTime}
            doctor={doctor}
            setDoctor={setDoctor}
            doctors={doctors}
            branches={branches}
            branchId={branchId}
            setBranchId={(id: string) => {
              setBranchId(id);
              setRoomId("");
            }}
            roomId={roomId}
            setRoomId={setRoomId}
            duration={duration}
            setDuration={setDurationByHand}
            durationOptions={durationOptions}
            appointmentStatus={appointmentStatus}
            setAppointmentStatus={setAppointmentStatus}
            visitNotes={visitNotes}
            setVisitNotes={setVisitNotes}
            notesEditor={editAppointment ? <VisitNoteLines ref={noteLinesRef} appointmentId={editAppointment.id} /> : undefined}
            getLocalDate={getLocalDate}
          />
        </div>

        <div className="flex shrink-0 gap-3 border-t border-slate-100 bg-slate-50/90 px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
          {editAppointment && onDelete && (
            <Protect permission="appointments.delete">
              <button
                type="button"
                onClick={async () => {
                  if (await confirm(language === "ar" ? "هل أنت متأكد من حذف هذا الموعد؟" : "Are you sure you want to delete this appointment?")) {
                    onDelete(editAppointment.id);
                  }
                }}
                className="flex-1 rounded-xl border border-rose-200 bg-rose-50 py-3.5 text-xs font-black uppercase tracking-wide text-rose-600 transition hover:bg-rose-100"
              >
                {language === "ar" ? "حذف" : "Delete"}
              </button>
            </Protect>
          )}
          <button
            type="button"
            onClick={() => void closeAsking()}
            className={`${autosaveOn ? "flex-1" : "flex-1"} rounded-xl border border-line bg-surface py-3.5 text-xs font-black uppercase tracking-wide text-ink-body transition hover:bg-surface-muted`}
          >
            {autosaveOn ? txt.done : txt.cancel}
          </button>
          {/*
            With autosave on there is nothing left for a Save button to do, so the space carries the
            receipt instead. A booking being CREATED keeps its button: that press is the moment the
            clinic commits, and it is the press that tells the patient.
          */}
          {autosaveOn ? (
            <div className="flex-[2] flex items-center justify-center">
              <BookingAutosaveChip state={autosaveState} isAr={language === "ar"} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleSubmit()} data-tour="booking-confirm"
              disabled={isChecking || holdSave || blockingReasons.length > 0}
              className="flex-[2] flex items-center justify-center gap-2 rounded-xl bg-primary-600 py-3.5 text-xs font-black uppercase tracking-widest text-white shadow-lg shadow-primary-200 transition hover:bg-primary-700 disabled:opacity-50"
            >
              {isChecking || holdSave ? <Loader2 size={16} className="animate-spin" /> : editAppointment ? txt.saveEdit : txt.confirm}
            </button>
          )}
        </div>

        {/*
          Why the button is grey, said out loud.

          A disabled button with no explanation is unfixable by the person looking at it, and this
          one was worse than most: the fields it objects to are dropdowns, which display their
          first option when their value is empty, so the form could look complete while the button
          refused. Naming the missing field turns "the system is broken" into one obvious tap.
        */}
        {blockingReasons.length > 0 && !isChecking && (
          <p className="px-1 pb-1 text-center text-xs font-bold text-amber-700">
            {txt.stillNeeded} {blockingReasons.join(language === "ar" ? "، " : ", ")}
          </p>
        )}
      </div>
  );

  /** The wide popup: header band with the patient and the tabs, timeline left, tab content right. */
  function renderWide() {
    const isAr = language === "ar";
    const patientName = isNewPatient ? newPatientName.trim() : selectedPatient?.name || "";
    const initials = patientName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
    const card = patientCard && patientCard.id === headerPatientId ? patientCard : null;
    const durationLabel = durationOptions.find((o) => o.value === duration)?.label || `${duration}`;
    const doctorLabel = isGeneralDoctorValue(doctor) ? generalDoctorLabel(language) : doctor;
    const startMin = time ? parseApptTimeToMinutes(time) : null;
    const tabs: { id: WideTab; label: string; count?: number }[] = quickPay
      ? [
          { id: "appointment", label: isAr ? "المريض" : "Patient" },
          { id: "payment", label: isAr ? "الدفع" : "Payment" },
        ]
      : [
          { id: "appointment", label: isAr ? "الموعد" : "Appointment" },
          { id: "service", label: isAr ? "الخدمة" : "Service", count: editAppointment ? undefined : sessionProcedures.length || undefined },
          { id: "payment", label: isAr ? "الدفع" : "Payment" },
          { id: "insurance", label: isAr ? "التأمين" : "Insurance", count: lineOptions.length || undefined },
        ];
    if (orthoTabOn) tabs.push({ id: "ortho", label: isAr ? "التقويم" : "Ortho" });
    // The phone has no room for the timeline column, so the timeline is a tab of its own.
    if (isPhone) tabs.push({ id: "history", label: isAr ? "الزيارات" : "History" });
    // "history" exists only on a phone; a screen widened past 1024px while on it falls back to the visit.
    // The Ortho tab goes when its patient does (a new patient typed in, the add-on switched off).
    const tab: WideTab = (!isPhone && wideTab === "history") || (wideTab === "ortho" && !orthoTabOn) ? "appointment" : wideTab;
    const whenLabel =
      date && startMin !== null
        ? `${formatDayLabel(date, isAr)} · ${formatTimeLabel(time, isAr)} – ${formatTimeLabel(minutesToTimeKey(startMin + Number(duration)), isAr)}`
        : isAr
          ? "لسه مفيش ميعاد"
          : "No time picked yet";
    const timeline = (
      <PatientTimeline
        patientId={headerPatientId}
        activeId={editAppointment?.id ?? null}
        language={language}
        canBookAnother={!!headerPatientId}
        onPick={(a: TimelineAppointment) => void switchVisit({ kind: "edit", appt: a as unknown as BookingEditSnapshot })}
        onNew={() => selectedPatient && void switchVisit({ kind: "new", patient: { id: String(selectedPatient.id), name: selectedPatient.name } })}
      />
    );
    const visitTitle = editAppointment
      ? isAr
        ? `تعديل زيارة ${formatDayLabel(editAppointment.date || date, true)}`
        : `Editing the ${formatDayLabel(editAppointment.date || date, false)} visit`
      : quickPay
        ? isAr
          ? "حساب المريض كله، من غير زيارة"
          : "The patient's whole account, no visit"
        : isAr
          ? "حجز زيارة جديدة"
          : "Booking a new visit";
    // `subtitle` replaces the visit line for a panel that is not about this one visit (Ortho).
    const panelHead = (title: string, withStatus: boolean, subtitle: string = visitTitle) => (
      <div
        className={
          isPhone
            ? "mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-b border-line pb-4"
            : "mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line pb-5"
        }
      >
        <div>
          <h3 className={`font-figure ${isPhone ? "text-xl" : "text-2xl"} font-semibold leading-tight text-ink`}>{title}</h3>
          <p className="mt-1 text-sm text-ink-body">{subtitle}</p>
        </div>
        {withStatus && (
          <div className={`flex flex-wrap items-center ${isPhone ? "gap-x-4 gap-y-2.5" : "gap-x-6 gap-y-3"}`}>
            <div className="flex items-center gap-3">
              <span className={isPhone ? "text-sm font-semibold text-ink-body" : "text-base font-semibold text-ink-body"}>{isAr ? "الحالة" : "Status"}</span>
              <AppointmentStagePicker value={appointmentStatus} onChange={setAppointmentStatus} language={isAr ? "ar" : "en"} isolateClicks={false} large />
            </div>
            <VisitKindPickers
              patientKind={patientKind}
              workKind={workKind}
              onPatientKind={(next) => { patientKindTouched.current = true; setPatientKind(next); }}
              onWorkKind={setWorkKind}
              isAr={isAr}
              isPhone={isPhone}
            />
            {orthoFeature && (
              <OrthoVisitPicker
                ortho={orthoVisit}
                emergency={orthoEmergency}
                onOrtho={toggleOrthoVisit}
                onEmergency={(next) => {
                  setOrthoTouched(true);
                  setOrthoEmergency(next);
                }}
                isAr={isAr}
                isPhone={isPhone}
              />
            )}
          </div>
        )}
      </div>
    );
    // One label column and one control column for every row in the popup (AvailabilityPicker uses
    // the same measures), so labels and fields line up down the whole tab.
    const fieldRow = "grid grid-cols-1 items-start gap-2 border-t border-line py-5 xl:grid-cols-[168px_minmax(0,1fr)] xl:gap-6";
    const fieldLabel = "pt-3 text-sm font-semibold text-ink-body";
    const input =
      "w-full rounded-xl border border-line-strong bg-surface px-3.5 py-2.5 text-[15px] text-ink outline-none transition-colors focus:border-ink focus:ring-2 focus:ring-ink/10";
    // A booking not yet confirmed has no charges in the books: show what it WILL charge, from the
    // Service tab, so adding a treatment there shows up here at once.
    const stagedTotal = stagedChargeTotal(sessionProcedures);
    const needsVisitFirst = (
      <div className="mt-4 space-y-3">
        <div className="rounded-2xl border border-line-strong px-6 py-5">
          <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-body">{isAr ? "هيتحسب على الزيارة" : "To be charged for this visit"}</p>
          <p className="mt-1 font-figure text-4xl font-semibold tabular-nums text-ink">
            {stagedTotal.toLocaleString("en-US")}
            <span className="ms-1 text-base font-medium text-ink-muted">{isAr ? "ج.م" : "EGP"}</span>
          </p>
        </div>
        {sessionProcedures.length > 0 ? (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
            {sessionProcedures.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3.5 text-[15px]">
                <span className="min-w-0 truncate font-semibold text-ink">
                  {p.name}
                  {p.teeth && p.teeth.length > 0 && <span className="ms-2 text-[13px] font-normal text-ink-body">(<ToothText text={toothListLabel(p.teeth, numbering)} system={numbering} />)</span>}
                  {!p.addToLedger && <span className="ms-2 text-xs font-normal text-ink-muted">{isAr ? "(من غير حساب)" : "(not charged)"}</span>}
                </span>
                <span className="shrink-0 font-figure font-semibold tabular-nums text-ink">{stagedLineTotal(p).toLocaleString("en-US")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed border-line px-4 py-5 text-sm text-ink-muted">
            {isAr ? "مفيش خدمات لسه. ضيفها من تبويب الخدمة." : "No treatments yet. Add them on the Service tab."}
          </p>
        )}
        {onSaveAndStay && sessionProcedures.length > 0 && (
          <button
            type="button"
            onClick={() => void handleSubmit(true)}
            disabled={isChecking || holdSave || blockingReasons.length > 0}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-bold text-white transition-colors hover:bg-ink disabled:opacity-40"
          >
            {(isChecking || holdSave) && <Loader2 size={16} className="animate-spin" />}
            {isAr ? "أكّد الحجز وحصّل دلوقتي" : "Confirm booking & take payment"}
          </button>
        )}
        <p className="text-xs text-ink-muted">
          {isAr
            ? "الخدمات دي بتتسجل مع الحجز. «أكّد الحجز وحصّل دلوقتي» بيحفظ الزيارة ويفضل فاتح هنا عشان تحصّل على طول."
            : "These are recorded with the booking. \"Confirm booking & take payment\" saves the visit and stays here so you can take the money at once."}
        </p>
      </div>
    );

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editAppointment ? txt.editTitle : txt.title}
        // The popup is portalled to <body>, outside any page that sets the direction, so it sets its own.
        dir={isAr ? "rtl" : "ltr"}
        className={
          isPhone
            ? `${cairo.variable} ${isAr ? "booking-popup-ar text-right" : "text-left"} flex h-full w-full flex-col overflow-hidden bg-surface text-[15px] text-ink antialiased`
            : `${cairo.variable} ${isAr ? "booking-popup-ar text-right" : "text-left"} flex h-[min(980px,calc(100vh-1.5rem))] w-[min(1480px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[22px] bg-surface text-[15px] text-ink antialiased shadow-[0_32px_90px_-24px_rgba(0,0,0,0.6)] ring-1 ring-black/10`
        }
      >
        {headerPatientId && !isNewPatient && (
          <CallReminderDialog
            isOpen={callReminderOpen}
            onClose={() => setCallReminderOpen(false)}
            patient={{ id: headerPatientId, name: selectedPatient?.name || editAppointment?.patientName || "" }}
            source="booking"
          />
        )}
        {isPhone ? (
          /* Phone header: who and a close button, then the tabs as one row that scrolls sideways. */
          <div className="shrink-0 bg-ink-slab pt-[env(safe-area-inset-top,0px)] text-white">
            <div className="flex items-center gap-3 px-4 pt-3 pb-3">
              {(() => {
                const who = (
                  <>
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/12 font-figure text-sm font-semibold ring-1 ring-white/15" aria-hidden="true">
                {initials || <User size={18} className="text-white/75" />}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-figure text-lg font-semibold leading-tight">
                  {patientName || (editAppointment ? "" : quickPay ? (isAr ? "دفع سريع" : "Quick pay") : isAr ? "مريض جديد" : "New booking")}
                </h2>
                {(() => {
                  const phoneNo = card?.phone || (isNewPatient && newPatientPhone ? `${newPatientCountryCode} ${newPatientPhone}` : "");
                  if (!card?.fileId && !phoneNo) {
                    return (
                      <p className="truncate text-xs text-white/70">
                        {!patientName && !editAppointment ? (isAr ? "اختار المريض تحت" : "Pick the patient below") : visitTitle}
                      </p>
                    );
                  }
                  return (
                    <p className="truncate text-xs text-white/70">
                      {card?.fileId && (
                        <>
                          {isAr ? "ملف" : "File"} <b className="font-figure font-semibold text-white">{card.fileId}</b>
                        </>
                      )}
                      {card?.fileId && phoneNo ? " · " : null}
                      {phoneNo && (
                        <bdi dir="ltr" className="font-figure font-semibold text-white">
                          {phoneNo}
                        </bdi>
                      )}
                    </p>
                  );
                })()}
              </div>
                  </>
                );
                // A saved patient: the name opens their file (what the old appointment sheet's name did).
                // A new booking asks first: leaving drops its draft (openPatientFile).
                return headerPatientId ? (
                  <button
                    type="button"
                    onClick={() => void openPatientFile()}
                    aria-label={isAr ? `افتح ملف ${patientName}` : `Open ${patientName}'s patient file`}
                    className="-m-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-start transition-colors active:bg-white/10"
                  >
                    {who}
                    <ChevronRight size={18} className={`shrink-0 text-white/60 ${isAr ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-3">{who}</div>
                );
              })()}
              {headerPatientId && !isNewPatient && (
                <button
                  type="button"
                  onClick={() => setCallReminderOpen(true)}
                  aria-label={isAr ? "ملاحظة متابعة" : "Follow-up note"}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/20 text-white/80 transition-colors active:bg-white/10"
                >
                  <BellPlus size={17} />
                </button>
              )}
              <button
                type="button"
                onClick={() => void closeAsking()}
                aria-label={isAr ? "إغلاق" : "Close"}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/20 text-white/80 transition-colors active:bg-white/10"
              >
                <X size={18} />
              </button>
            </div>
            {/* Its own row: the name above may be a button, and a button cannot hold another. */}
            {xrayField && <div className="-mt-1 px-4 pb-3 ps-[68px]">{xrayField}</div>}
            <div className="relative">
            <div
              ref={setPhoneTabStrip}
              onScroll={measurePhoneTabEdges}
              className="no-scrollbar flex gap-1 overflow-x-auto px-3"
              role="tablist"
              aria-label={isAr ? "أقسام الزيارة" : "Visit sections"}
            >
              {tabs.map((t) => (
                <button
                  key={t.id}
                  data-phone-tab={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setWideTab(t.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-t-xl px-4 pt-2.5 pb-3 text-sm font-semibold transition-colors ${
                    tab === t.id ? "bg-surface text-ink" : "text-white/70 active:bg-white/10"
                  }`}
                >
                  {t.label}
                  {t.count ? (
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-bold text-ink-on-accent">{t.count}</span>
                  ) : null}
                </button>
              ))}
            </div>
            {phoneTabEdges.start && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => nudgePhoneTabStrip(-1)}
                aria-label={isAr ? "أقسام قبل كده" : "Earlier sections"}
                className="absolute inset-y-0 start-0 flex w-12 items-center justify-start bg-gradient-to-r from-ink-slab from-40% to-transparent ps-1 text-white/80 rtl:bg-gradient-to-l"
              >
                <ChevronLeft size={18} className="rtl:rotate-180" />
              </button>
            )}
            {phoneTabEdges.end && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => nudgePhoneTabStrip(1)}
                aria-label={isAr ? "أقسام أكتر" : "More sections"}
                className="absolute inset-y-0 end-0 flex w-12 items-center justify-end bg-gradient-to-l from-ink-slab from-40% to-transparent pe-1 text-white/80 rtl:bg-gradient-to-r"
              >
                <ChevronRight size={18} className="rtl:rotate-180" />
              </button>
            )}
            </div>
          </div>
        ) : (
        /* Header band: who, then the tabs sitting on its bottom edge like folder tabs */
        <div className="grid shrink-0 grid-cols-[312px_minmax(0,1fr)_auto] items-end bg-ink-slab ps-7 pe-6 pt-6 text-white">
          <div className="flex min-w-0 items-center gap-4 pb-6">
            <div className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-white/12 font-figure text-lg font-semibold ring-1 ring-white/15" aria-hidden="true">
              {initials || <User size={22} className="text-white/75" />}
            </div>
            <div className="min-w-0 space-y-0.5">
              <h2 className="truncate font-figure text-2xl font-semibold leading-tight">
                {headerPatientId ? (
                  // A saved patient: the name opens their file (see openPatientFile).
                  <button
                    type="button"
                    onClick={() => void openPatientFile()}
                    title={isAr ? "افتح ملف المريض" : "Open the patient's file"}
                    aria-label={isAr ? `افتح ملف ${patientName}` : `Open ${patientName}'s patient file`}
                    className="group inline-flex max-w-full items-center gap-1.5 rounded-lg text-start underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60"
                  >
                    <span className="truncate">{patientName || (isAr ? "ملف المريض" : "Patient file")}</span>
                    <ChevronRight size={20} className={`shrink-0 text-white/60 transition-colors group-hover:text-white ${isAr ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>
                ) : (
                  patientName || (editAppointment ? "" : quickPay ? (isAr ? "دفع سريع" : "Quick pay") : isAr ? "مريض جديد" : "New booking")
                )}
              </h2>
              {card?.fileId && (
                <p className="text-sm text-white/70">
                  {isAr ? "رقم الملف" : "File no."} <b className="font-figure font-semibold text-white">{card.fileId}</b>
                </p>
              )}
              {(card?.phone || (isNewPatient && newPatientPhone)) && (
                <p className={`text-sm text-white/70 ${isAr ? "text-right" : ""}`} dir="ltr">
                  {isAr ? "" : "Phone "}
                  <b className="font-figure font-semibold text-white">{card?.phone || `${newPatientCountryCode} ${newPatientPhone}`}</b>
                </p>
              )}
              {xrayField && <div>{xrayField}</div>}
              {!patientName && !editAppointment && (
                <p className="text-sm text-white/70">{isAr ? "اختار المريض تحت" : "Pick the patient below"}</p>
              )}
              {/* A patient not yet saved has no file for a reminder to belong to. */}
              {headerPatientId && !isNewPatient && (
                <>
                  <button
                    type="button"
                    onClick={() => setCallReminderOpen(true)}
                    className="mt-1 inline-flex items-center gap-1.5 self-start rounded-full bg-white/10 px-3 py-1 text-sm font-bold text-white transition-colors hover:bg-white/20"
                  >
                    <BellPlus size={14} aria-hidden="true" /> {isAr ? "ملاحظة متابعة" : "Follow-up note"}
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="flex gap-1 overflow-x-auto ps-3" role="tablist" aria-label={isAr ? "أقسام الزيارة" : "Visit sections"}>
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setWideTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-t-2xl px-6 pt-3.5 pb-4 text-[15px] font-semibold transition-colors ${
                  tab === t.id ? "bg-surface text-ink" : "text-white/70 hover:bg-white/5 hover:text-white"
                }`}
              >
                {t.label}
                {t.count ? (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-bold text-ink-on-accent">{t.count}</span>
                ) : null}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void closeAsking()}
            aria-label={isAr ? "إغلاق" : "Close"}
            className="mb-auto grid h-10 w-10 place-items-center rounded-full border border-white/20 text-white/75 transition-colors hover:border-white/50 hover:bg-white/5 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>
        )}

        <div className={isPhone ? "flex min-h-0 flex-1 flex-col" : "grid min-h-0 flex-1 grid-cols-[340px_minmax(0,1fr)]"}>
          {!isPhone && (
            <aside className="flex min-h-0 flex-col border-e border-line bg-surface-subtle px-7 pt-6 pb-3" aria-label={isAr ? "سجل الزيارات" : "Patient timeline"}>
              {timeline}
            </aside>
          )}

          <div
            className={isPhone ? "custom-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-5 pb-8" : "custom-scrollbar min-h-0 overflow-y-auto px-9 pt-7 pb-10"}
            role="tabpanel"
          >
            {tab === "history" && (
              <div className="rounded-2xl bg-surface-subtle px-4 pt-4 pb-2" aria-label={isAr ? "سجل الزيارات" : "Patient timeline"}>
                {timeline}
              </div>
            )}
            {tab === "appointment" && quickPay && (
              <>
                {panelHead(isAr ? "المريض" : "Patient", false)}
                <p className="mb-4 text-[15px] font-medium text-ink-body">{isAr ? "اختار المريض، وهتلاقي كل اللي عليه في تبويب الدفع." : "Pick the patient; everything they owe is on the Payment tab."}</p>
                <div className="pb-5">{patientSection}</div>
              </>
            )}
            {tab === "appointment" && !quickPay && (
              <>
                {panelHead(isAr ? "الموعد" : "Appointment", true)}
                {!editAppointment && <div className="pb-5">{patientSection}</div>}
                {claimLink && (
                  <button
                    type="button"
                    onClick={() => setWideTab("insurance")}
                    className="mb-3 flex w-full items-center gap-2 rounded-xl border border-accent/40 bg-accent-tint px-4 py-3 text-start text-sm font-semibold text-accent-ink"
                  >
                    {claimLinks.length > 1
                      ? isAr
                        ? `الزيارة دي مربوطة بـ ${claimLinks.length} خدمات من موافقات التأمين`
                        : `This visit covers ${claimLinks.length} approved insurance services`
                      : isAr
                        ? "الزيارة دي مربوطة بخدمة من موافقة تأمين"
                        : "This visit is booked against an insurance approval"}
                    {claimLinks.length === 1 && treatment ? ` · ${treatment}` : ""}
                  </button>
                )}
                {orthoActive && (
                  <div className="mb-3 space-y-1.5 rounded-xl border border-ortho-line bg-ortho-tint px-4 py-3 text-[15px] text-ortho" role="status">
                    <p className="font-semibold">
                      {orthoEmergency
                        ? isAr
                          ? `طوارئ تقويم: أي يوم العيادة شغالة فيه${orthoDentist ? ` مع ${orthoDentist.name}` : ""}.`
                          : `Ortho emergency: any day the clinic is open${orthoDentist ? `, with ${orthoDentist.name}` : ""}.`
                        : isAr
                          ? `أيام التقويم${orthoDentist ? ` مع ${orthoDentist.name}` : ""}: ${orthoOpenDays.join("، ") || "مفيش"}`
                          : `Ortho days${orthoDentist ? ` with ${orthoDentist.name}` : ""}: ${orthoOpenDays.join(", ") || "none"}`}
                    </p>
                    {orthoDayBad && (
                      <p className="font-bold text-danger">
                        {isAr
                          ? `اليوم ده مش من أيام التقويم، فالساعة اتشالت. اختار يوم من: ${orthoOpenDays.join("، ")}.`
                          : `This day is not open for ortho, so the time was cleared. Pick one of: ${orthoOpenDays.join(", ")}.`}
                      </p>
                    )}
                    {orthoNobody && (
                      <p className="text-ink-body">
                        {isAr
                          ? "مفيش دكتور متعلّم عليه «بيعمل تقويم» — ظاهر كل الدكاترة. حدّد أيام التقويم من صفحة الفريق."
                          : "No dentist is marked \"Does ortho\" yet, so every dentist is shown. Set ortho days in Team."}
                      </p>
                    )}
                    {orthoAutoWaiting && (
                      <p className="text-ink-body">{isAr ? "بندوّر على دكتور التقويم بتاع المريض…" : "Finding the patient's orthodontist…"}</p>
                    )}
                    {/* Said, never done by itself: on an existing visit the dentist is only changed by the desk. */}
                    {!orthoAutoWaiting && knownOrthoDoctor && knownOrthoDoctor.name !== doctorFieldFromPicker(doctor) && (
                      <p className="font-semibold">
                        {isAr ? `دكتور التقويم بتاع المريض: ${knownOrthoDoctor.name}` : `The patient's orthodontist is ${knownOrthoDoctor.name}.`}
                      </p>
                    )}
                  </div>
                )}
                <AvailabilityPicker
                  language={language}
                  sched={sched}
                  date={date}
                  setDate={setDate}
                  time={time}
                  setTime={setTime}
                  duration={duration}
                  setDuration={setDurationByHand}
                  durationOptions={durationOptions}
                  doctor={doctor}
                  setDoctor={pickDoctor}
                  doctors={pickerDoctors}
                  doctorBusy={orthoAutoWaiting}
                  timesLocked={orthoDayBad}
                  excludeAppointmentId={editAppointment?.id ?? null}
                  branches={branches}
                  branchId={branchId}
                  setBranchId={(id) => {
                    setBranchId(id);
                    setRoomId("");
                  }}
                  roomId={roomId}
                  setRoomId={setRoomId}
                  phone={isPhone}
                  dayAllowed={orthoDayAllowed}
                />
                <div className={fieldRow}>
                  <label className={fieldLabel} htmlFor="booking-reason">
                    {isAr ? "سبب الزيارة" : "Reason"}
                  </label>
                  <select id="booking-reason" value={treatment} onChange={(e) => setTreatment(e.target.value)} className={`${input} h-12 max-w-md`}>
                    <option value="">{isAr ? "اختار سبب الزيارة" : "Select reason for visit"}</option>
                    {reasonOptions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                {agreedWorkBox && (
                  <div className={fieldRow}>
                    <span className={fieldLabel}>{AGREED_WORK_WORDS.title[isAr ? "ar" : "en"]}</span>
                    {agreedWorkBox}
                  </div>
                )}
                {clinicHasInsurers && (
                  <div className={fieldRow}>
                    <label className={fieldLabel} htmlFor="booking-payer">
                      {isAr ? "مين بيدفع؟" : "Who pays?"}
                    </label>
                    <div className="flex max-w-2xl flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <select
                          id="booking-payer"
                          value={visitPayer.payerId}
                          disabled={visitPayer.source === "approval"}
                          onChange={(e) => {
                            setPickedPayerId(e.target.value);
                            setPayerTouched(true);
                          }}
                          className={`${input} h-12 max-w-md disabled:cursor-not-allowed disabled:opacity-70`}
                        >
                          {pickablePayers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {isAr ? p.nameAr || p.name : p.name}
                            </option>
                          ))}
                        </select>
                        {visitPayerRow && visitPayerRow.id !== PRIVATE_PAYER_ID && <InsurerBadge name={visitPayerRow.name} size={24} />}
                      </div>
                      {visitPayer.source === "approval" && (
                        <p className="text-sm font-semibold text-ink-muted">
                          {isAr ? "متحدد من الموافقة المربوطة بالزيارة." : "Set by the approval this visit is linked to."}
                        </p>
                      )}
                      {visitPayer.source === "patient" && (
                        <p className="text-sm font-semibold text-ink-muted">
                          {isAr ? "من ملف المريض." : "From the patient's file."}
                        </p>
                      )}
                      {visitApprovalWarning && visitPayerRow && (
                        <button
                          type="button"
                          onClick={() => setWideTab("insurance")}
                          className="flex w-full items-start gap-2 rounded-xl border border-accent/40 bg-accent-tint px-4 py-3 text-start text-sm font-semibold text-accent-ink"
                        >
                          <AlertCircle size={16} className="mt-0.5 shrink-0" />
                          <span>
                            {visitApprovalWarning === "none"
                              ? isAr
                                ? `مفيش موافقة من ${visitPayerRow.nameAr || visitPayerRow.name} للمريض ده. ارفع الموافقة من تبويب التأمين قبل الشغل.`
                                : `No approval from ${visitPayerRow.name} for this patient yet. Upload it on the Insurance tab before treatment.`
                              : isAr
                                ? `فيه موافقة من ${visitPayerRow.nameAr || visitPayerRow.name} — اربط الزيارة بخدماتها من تبويب التأمين.`
                                : `There is a ${visitPayerRow.name} approval on file — link this visit to its services on the Insurance tab.`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
                <div className={fieldRow}>
                  <label className={fieldLabel} htmlFor={editAppointment ? undefined : "booking-notes"}>
                    {txt.notesLabel}
                  </label>
                  {editAppointment ? (
                    // An existing visit's note is signed lines, each saved on its own — never part of
                    // this form's save, so nothing here can wipe a line added from the phone.
                    <div className="max-w-2xl">
                      <VisitNoteLines ref={noteLinesRef} appointmentId={editAppointment.id} />
                    </div>
                  ) : (
                    <textarea
                      id="booking-notes"
                      value={visitNotes}
                      onChange={(e) => setVisitNotes(e.target.value)}
                      rows={3}
                      className={`${input} max-w-2xl resize-none leading-relaxed`}
                    />
                  )}
                </div>
              </>
            )}

            {tab === "service" && (
              <>
                {panelHead(isAr ? "الخدمة" : "Service", false)}
                {editAppointment ? (
                  // A treatment added here belongs to the dentist on screen now, not the one the visit
                  // was opened with: change the dentist on the Appointment tab, add a treatment, and
                  // it follows the new dentist even before Save changes.
                  <AppointmentMoneyTab key={`svc-${editAppointment.id}`} appointment={{ ...editAppointment, doctorId: resolvedDoctorId }} section="service" doctorsList={doctors} servicesList={servicesList} />
                ) : servicesList.length > 0 ? (
                  <div
                    className={
                      isPhone
                        ? "mt-4 overflow-hidden rounded-2xl border border-line [&>div]:border-t-0 [&>div]:px-3 [&>div]:pt-4 [&>div]:pb-4"
                        : "mt-4 overflow-hidden rounded-2xl border border-line [&>div]:border-t-0 [&>div]:pt-6"
                    }
                  >
                    {addProcedureSection}
                  </div>
                ) : (
                  <p className="mt-4 text-[15px] text-ink-body">{txt.noServices}</p>
                )}
              </>
            )}

            {tab === "payment" && (
              <>
                {panelHead(isAr ? "الدفع" : "Payment", false)}
                {/* The patient's whole account, not just this visit: the caller's payment window. */}
                {/* Existing visits only: a new booking's draft is not counted as unsaved, so leaving it would lose it. */}
                {onPayAccount && headerPatientId && editAppointment && !quickPay && (
                  <button
                    type="button"
                    onClick={() =>
                      void leaveFor(() => onPayAccount({ id: headerPatientId, name: selectedPatient?.name || editAppointment?.patientName || "" }))
                    }
                    className="mb-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-line-strong bg-surface px-4 text-[15px] font-semibold text-ink transition-colors active:bg-surface-subtle"
                  >
                    <Wallet size={17} aria-hidden="true" />
                    {isAr ? "دفع على الحساب كله" : "Pay on account"}
                  </button>
                )}
                {claimsLoaded && <InsuranceShareDue claims={patientClaims.claims} language={language} />}
                {editAppointment ? (
                  <AppointmentMoneyTab key={`pay-${editAppointment.id}`} appointment={editAppointment} section="payment" doctorsList={doctors} servicesList={servicesList} />
                ) : quickPay && headerPatientId ? (
                  // No visit: the patient's whole account, and a payment that belongs to no appointment.
                  <AppointmentMoneyTab
                    key={`quickpay-${headerPatientId}`}
                    appointment={{ id: "", patientId: headerPatientId, patientName: selectedPatient?.name ?? "" }}
                    section="payment"
                    scope="patient"
                    doctorsList={doctors}
                    servicesList={servicesList}
                  />
                ) : quickPay ? (
                  <p className="mt-4 text-[15px] font-medium text-ink-muted">{isAr ? "اختار المريض الأول من تبويب المريض." : "Pick the patient first, on the Patient tab."}</p>
                ) : (
                  needsVisitFirst
                )}
              </>
            )}

            {tab === "ortho" && orthoTabOn && (
              <>
                {panelHead(isAr ? "التقويم" : "Ortho", false, isAr ? "الأقساط والمدفوعات" : "Instalments and payments")}
                {/* The patient file's own card: case, instalments, take a payment, each with its own permission checks. */}
                <OrthoCaseCard key={headerPatientId} patientId={headerPatientId} />
              </>
            )}

            {tab === "insurance" && (
              <>
                {panelHead(isAr ? "التأمين" : "Insurance", false)}
                {headerPatientId ? (
                  <>
                    <InsuranceApprovals
                      language={language}
                      loaded={claimsLoaded}
                      claims={patientClaims.claims}
                      claimLinks={claimLinks}
                      onToggle={toggleLine}
                      dentistId={resolvedDoctorId}
                      onUpload={(payerId) => setUploadRequest((r) => ({ n: r.n + 1, payerId }))}
                    />
                    <ApprovalUploadPanel patientId={headerPatientId} patientName={selectedPatient?.name || ""} language={language} request={uploadRequest} />
                  </>
                ) : (
                  <>
                    <p className="mt-4 text-[15px] font-semibold text-ink-body">
                      {isAr
                        ? "مفيش مريض مختار لسه. اختاره من تبويب المريض، أو ارفع ورقة الموافقة هنا وهنجيب المريض منها."
                        : "No patient yet. Pick one on the Patient tab, or upload the approval paper here and the patient comes from it."}
                    </p>
                    {/* Saving the approval picks (or registers) the patient for this booking. */}
                    <ApprovalUploadPanel
                      patientId=""
                      patientName=""
                      language={language}
                      onPatientSaved={(p) => {
                        setIsNewPatient(false);
                        setSearchTerm("");
                        setSelectedPatient(p);
                      }}
                    />
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {isPhone ? (
          /* Phone footer: always on screen, above the home indicator. What will be saved, then the buttons. */
          <div className="shrink-0 border-t border-line-strong bg-surface px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
            {!quickPay && (
              <div className="mb-2.5 min-w-0">
                <p className="truncate font-figure text-[15px] font-semibold tabular-nums text-ink">{whenLabel}</p>
                <p className="truncate text-xs text-ink-body">
                  {doctorLabel} · {durationLabel} · {getAppointmentStageLabel(appointmentStatus, isAr ? "ar" : "en")}
                </p>
                {blockingReasons.length > 0 && !isChecking && (
                  <p className="mt-1 text-xs font-semibold text-warn">
                    {txt.stillNeeded} {blockingReasons.join(isAr ? "، " : ", ")}
                  </p>
                )}
              </div>
            )}
            <div className="flex items-center gap-2">
              {editAppointment && onDelete && (
                <Protect permission="appointments.delete">
                  <button
                    type="button"
                    // No "are you sure" here: the caller's delete dialog asks (and says what happens to
                    // the treatments), so asking first as well made Delete a two-question job.
                    onClick={() => void onDelete(editAppointment.id, { patientName: editAppointment.patientName })}
                    data-tour="appointment-delete"
                    aria-label={isAr ? "حذف الموعد" : "Delete appointment"}
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-danger/30 text-danger transition-colors active:bg-danger-tint"
                  >
                    <Trash2 size={18} />
                  </button>
                </Protect>
              )}
              <button
                type="button"
                onClick={() => void closeAsking()}
                className={`h-12 min-w-0 flex-1 rounded-xl px-3 text-[15px] font-semibold transition-colors ${quickPay ? "bg-accent font-bold text-ink-on-accent active:bg-accent-strong" : "border border-line-strong text-ink-body active:border-ink"}`}
              >
                {autosaveOn || quickPay ? txt.done : txt.cancel}
              </button>
              {quickPay ? null : autosaveOn ? (
                <div className="flex flex-[2] items-center justify-center">
                  <BookingAutosaveChip state={autosaveState} isAr={isAr} />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSubmit()}
                  data-tour="booking-confirm"
                  disabled={isChecking || holdSave || blockingReasons.length > 0}
                  className="inline-flex h-12 min-w-0 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-[15px] font-bold text-ink-on-accent shadow-sm transition-colors active:bg-accent-strong disabled:opacity-40"
                >
                  {(isChecking || holdSave) && <Loader2 size={16} className="animate-spin" />}
                  <span className="truncate">{editAppointment ? txt.saveEdit : txt.confirm}</span>
                </button>
              )}
            </div>
          </div>
        ) : (
        /* Footer: what will be saved, and the buttons */
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line-strong bg-surface px-8 py-5">
          <div className="min-w-0">
            <p className="font-figure text-lg font-semibold tabular-nums text-ink">
              {date && startMin !== null
                ? `${formatDayLabel(date, isAr)} · ${formatTimeLabel(time, isAr)} – ${formatTimeLabel(minutesToTimeKey(startMin + Number(duration)), isAr)}`
                : isAr
                  ? "لسه مفيش ميعاد"
                  : "No time picked yet"}
            </p>
            <p className="mt-0.5 text-sm text-ink-body">
              {doctorLabel} · {durationLabel} · {getAppointmentStageLabel(appointmentStatus, isAr ? "ar" : "en")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {blockingReasons.length > 0 && !isChecking && !quickPay && (
              <span className="text-sm font-semibold text-warn">
                {txt.stillNeeded} {blockingReasons.join(isAr ? "، " : ", ")}
              </span>
            )}
            {editAppointment && onDelete && (
              <Protect permission="appointments.delete">
                <button
                  type="button"
                  onClick={async () => {
                    if (await confirm(isAr ? "هل أنت متأكد من حذف هذا الموعد؟" : "Are you sure you want to delete this appointment?")) {
                      onDelete(editAppointment.id);
                    }
                  }}
                  className="h-12 rounded-xl px-4 text-[15px] font-semibold text-danger transition-colors hover:bg-danger-tint"
                >
                  {isAr ? "حذف" : "Delete"}
                </button>
              </Protect>
            )}
            <button type="button" onClick={() => void closeAsking()} className={`h-12 rounded-xl px-5 text-[15px] font-semibold transition-colors ${quickPay ? "bg-accent text-ink-on-accent hover:bg-accent-strong font-bold px-7" : "border border-line-strong text-ink-body hover:border-ink hover:text-ink"}`}>
              {autosaveOn || quickPay ? txt.done : txt.cancel}
            </button>
            {quickPay ? null : autosaveOn ? (
              <BookingAutosaveChip state={autosaveState} isAr={isAr} />
            ) : (
              <button
                type="button"
                onClick={() => void handleSubmit()}
                data-tour="booking-confirm"
                disabled={isChecking || holdSave || blockingReasons.length > 0}
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-accent px-7 text-[15px] font-bold text-ink-on-accent shadow-sm transition-colors hover:bg-accent-strong disabled:opacity-40"
              >
                {(isChecking || holdSave) && <Loader2 size={16} className="animate-spin" />}
                {editAppointment ? txt.saveEdit : txt.confirm}
              </button>
            )}
          </div>
        </div>
        )}
      </div>
    );
  }

  if (wideLayout) {
    if (!portalTarget) return null;
    if (isPhone) {
      // Full screen on a phone: no backdrop to tap past, nothing beside it to see.
      return createPortal(
        <div className="fixed inset-0 z-[200] flex flex-col bg-surface animate-in fade-in">
          {renderWide()}
        </div>,
        portalTarget
      );
    }
    return createPortal(
      <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-[2px] animate-in fade-in">
        {renderWide()}
      </div>,
      portalTarget
    );
  }

  if (inlineDesktop && isDesktop) {
    return content;
  }

  if (!portalTarget) return null;

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4 pb-[env(safe-area-inset-bottom,0px)] sm:pb-[max(1rem,env(safe-area-inset-bottom,0px))] backdrop-blur-md animate-in fade-in slide-in-from-bottom-10 sm:slide-in-from-bottom-0">
      {content}
    </div>,
    portalTarget
  );
}

/**
 * The receipt where the Save button used to be, for an appointment that is autosaving.
 *
 * Same vocabulary as the appointment side panel's chip, so the two panels that swap places in the
 * same column do not describe the same event in two different ways.
 */
function BookingAutosaveChip({ state, isAr }: { state: "idle" | "pending" | "saving" | "saved" | "error"; isAr: boolean }) {
  if (state === "idle") {
    return <span className="text-xs font-bold text-ink-faint">{isAr ? "بيتحفظ لوحده" : "Saves by itself"}</span>;
  }
  if (state === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-danger">
        <CloudOff size={14} /> {isAr ? "مش متحفظ" : "Not saved"}
      </span>
    );
  }
  if (state === "saved") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ok animate-in fade-in duration-200">
        <Check size={14} /> {isAr ? "اتحفظ" : "Saved"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-faint">
      <Loader2 size={14} className={state === "saving" ? "animate-spin" : "opacity-60"} /> {isAr ? "بيتحفظ…" : "Saving…"}
    </span>
  );
}
