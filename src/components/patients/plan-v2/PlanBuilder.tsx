"use client";

/**
 * The owner's plan builder on the Treatment Plan tab (dentist web part 7).
 *
 * PLANS row → OPTIONS row → the tooth chart and the plan summary → the sheet. Only plans saved with
 * `planVersion: 2` open here; old plans stay in the old list underneath, untouched.
 *
 * The plan saves itself (owner, 2026-12-11) a moment after this person's last change, once it holds a
 * treatment. It writes only when THIS screen changed something: an untouched screen follows the saved
 * copy instead, so it never replays a stale copy over somebody else's edit. Each save writes the v2 fields AND the old
 * shape (lib/plansV2 `planWritePayload`), so Reports, the marketing audience, print / PDF / WhatsApp
 * and the AI translation read a v2 plan as they read any plan.
 *
 * Part 8: the jobs of the option the patient chose are charged, started, completed, billed and
 * cancelled from the sheet (Start / Charge / Complete / Bill / Cancel). Every charge goes through the
 * clinical procedures route (lib/moneyApi), which charges a job ONCE; a job's progress is read from
 * the patient's clinical notes (lib/planProgress), never written onto the plan. The only plan write
 * a job button makes is `cancelled` on a line.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addDoc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { Check, Download, Loader2, MessageCircle, Plus, Printer, Save, Trash2 } from "lucide-react";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import {
  MoneyApiError,
  cancelPlanJob,
  chargePlanJob,
  continuePlanJob,
  createPayment,
  setPlanJobStatus,
  tellIfMovedToNextDay,
  type PlacedOn,
  type PlanJobRef,
} from "@/lib/moneyApi";
import { cancelLabCasesOfDeletedTreatment } from "@/lib/labCaseWrite";
import { isOrthoRow } from "@/lib/ortho/isOrthoRow";
import { useBranchForMoney } from "@/lib/useBranchForMoney";
import { sendPatientPaymentWhatsApp } from "@/lib/sendPatientPaymentWhatsAppClient";
import { loadReceiptSettings } from "@/lib/receiptSettingsClient";
import { printPaymentReceipt } from "@/lib/printPatientReceipt";
import { ORPHAN_WORDS, doneCountWords, lineStates, orphanNotes, planDoneCount, type ClinicalNoteLite, type LedgerLite } from "@/lib/planProgress";
import { logActivity } from "@/lib/logger";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { findPayer, payerForPriceList, payerStamp } from "@/lib/payers";
import { needsApproval } from "@/lib/visitPayer";
import { resolveActiveListId } from "@/lib/priceLists";
import { serviceMenuById } from "@/lib/serviceMenu";
import { isDentistStaff } from "@/lib/staffRoles";
import { currencyUnit } from "@/lib/currencyUnit";
import { suggestCategory } from "@/lib/dentalIcons";
import { toothLabel } from "@/lib/toothNumbering";
import { useToothNumbering } from "@/lib/useToothNumbering";
import { mergeTreatments, plannedFromPlanLines, treatmentsByTooth, type TreatmentSourceNote } from "@/lib/toothTreatments";
import {
  blankOption,
  buildSchedule,
  hasUndefined,
  isActiveLine,
  isLiveLine,
  newLineId,
  planSummary,
  planWritePayload,
  shownOption,
  toPlanV2,
  type Lang,
  type PlanStatusV2,
  type PlanV2,
} from "@/lib/plansV2";
import {
  addTreatment,
  chooseOption,
  closeDropdown,
  deleteTicked,
  markTooth,
  myDentistFrom,
  planKey,
  printCopy,
  refreshDirty,
  setStatus,
  currentOption,
  initState,
  lineName,
  newOption,
  renameOption,
  setOptionView,
  setPlan,
  tapTooth,
  visibleLines,
  type BuilderCtx,
  type BuilderState,
  type PrintCopy,
  type ServiceLike,
} from "./builderState";
import PlansRow, { statusChipClass, statusWord, type PlanCard } from "./PlansRow";
import OptionsRow from "./OptionsRow";
import PlanChart from "./PlanChart";
import PlanSummary from "./PlanSummary";
import PlanSheet, { type PayerChoice, type Person, type SheetJobs } from "./PlanSheet";
import BillDialog from "./BillDialog";
import AddPicker from "./AddPicker";
import {
  AUTO_SAVE_MS,
  actionGate,
  actionToast,
  allocateOldestFirst,
  autoSaveReady,
  buttonGate,
  needsChoosing,
  optionSwitchBlocked,
  pendingStep,
  refusalWords,
  saveThenQueue,
  say,
  stepsFor,
  withTodaysBooking,
  type BillRow,
  type JobKind,
  type PendingJob,
} from "./jobActions";
import { liveBookings, type ApptLite } from "@/lib/planBooking";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";

export type V2Doc = { id: string; data: Record<string, unknown> };

/** After a save: what was written is the new "saved" point (a blank title was saved as the default). */
function savedAs(s: BuilderState, written: PlanV2): BuilderState {
  const plan = s.plan.title.trim() ? s.plan : { ...s.plan, title: written.title };
  return refreshDirty({ ...s, plan, base: planKey(written) });
}

const NEW_ID = "__new__";

function createdMs(d: Record<string, unknown>): number {
  const c = d.createdAt as { toMillis?: () => number } | undefined;
  return typeof c?.toMillis === "function" ? c.toMillis() : 0;
}

/** Today in the clinic's timezone: whether a booked visit is today's (part 9). */
function clinicToday(): string {
  return ymdInTimeZone(clinicTimeZone());
}

/**
 * Runs a job pressed on an unsaved plan once the save has landed (draws nothing). A component of its
 * own so the job runs with this render's plan, its saved id and where each job stands — never the
 * copy from before the save. Once per job (`lastSeq`), and never when the save did not happen.
 */
function RunAfterSave({
  job,
  saved,
  saving,
  onRun,
  onDrop,
}: {
  job: PendingJob | null;
  saved: boolean;
  saving: boolean;
  onRun: (job: PendingJob) => void;
  onDrop: () => void;
}) {
  const lastSeq = useRef(0);
  useEffect(() => {
    const step = pendingStep(job, { saved, saving, lastSeq: lastSeq.current });
    if (step === "run" && job) {
      lastSeq.current = job.seq;
      onRun(job);
    } else if (step === "drop") onDrop();
  });
  return null;
}

/** Today on this device, as the visit's money tab dates a payment. */
function localToday(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
}

export default function PlanBuilder({
  patientId,
  patient,
  currency,
  services: allServices,
  docs,
  newPlanSignal,
  lang,
  isRTL,
  canSendPdf,
  busyPlanId,
  busyAction,
  pdfLangToggle,
  onPrint,
  onPdf,
  onWhatsApp,
  onDelete,
  onDiscardNew,
}: {
  patientId: string;
  patient: { name?: string } | null;
  currency: string;
  services: ReadonlyArray<{ id: string | number; name: string; nameAr?: string | null; [k: string]: unknown }>;
  docs: V2Doc[];
  /** Bumped by the tab's "New plan" button. */
  newPlanSignal: number;
  lang: Lang;
  isRTL: boolean;
  canSendPdf: boolean;
  busyPlanId: string | null;
  busyAction: string;
  pdfLangToggle: (planId: string) => ReactNode;
  /**
   * Print / PDF / WhatsApp. `over` is the option ON SCREEN when it is not the one the saved copy
   * was written from (null = print the stored plan as it is).
   */
  onPrint: (planId: string, over: PrintCopy | null) => void;
  onPdf: (planId: string, over: PrintCopy | null) => void;
  onWhatsApp: (planId: string, over: PrintCopy | null) => void;
  /** The tab's own delete: asks, then moves the plan to Recently Deleted (recycle bin). */
  onDelete: (planId: string) => Promise<void> | void;
  /** An unsaved new plan was thrown away (the tab shows its empty message again if nothing is left). */
  onDiscardNew: () => void;
}) {
  const ar = lang === "ar";
  const { user } = useAuth();
  const { isAdmin } = useClinic();
  const { showToast, confirm } = useUI();
  const { requireBranchForMoney, picker: branchPicker } = useBranchForMoney();
  const { priceLists, payers } = usePricingPolicy();
  const numbering = useToothNumbering();

  const [openId, setOpenId] = useState<string | null>(null);
  const [st, setSt] = useState<BuilderState | null>(null);
  const [listId, setListId] = useState("");
  const [saving, setSaving] = useState(false);
  /** `planKey` of the plan whose last save failed: the auto-save does not retry it (no loop). */
  const [failedKey, setFailedKey] = useState<string | null>(null);
  /** Plans whose "Updated" activity line was written this sitting: one line, not one per auto-save. */
  const loggedUpdate = useRef(new Set<string>());
  const [notes, setNotes] = useState<TreatmentSourceNote[]>([]);
  /** The same notes with their plan fields: where each plan job stands (part 8). */
  const [planNotes, setPlanNotes] = useState<Array<ClinicalNoteLite & { procedure?: string }>>([]);
  const [ledger, setLedger] = useState<Array<LedgerLite & { date?: string; description?: string }>>([]);
  const [jobBusy, setJobBusy] = useState(false);
  /** The patient's appointments, for "Booked · day" and Start on the booked day (part 9). Read only. */
  const [appts, setAppts] = useState<ApptLite[]>([]);
  const [bill, setBill] = useState<BillRow[] | null>(null);
  /** A job pressed while the plan was unsaved: it runs once the save lands (RunAfterSave). */
  const [pending, setPending] = useState<PendingJob | null>(null);
  const jobSeq = useRef(0);
  /** The sheet is a phone/tablet card list: a tooth tap only marks it; Add opens the Add screen. */
  const [narrow, setNarrow] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The card just added on a phone, flashed for a moment. */
  const [flashId, setFlashId] = useState<string | null>(null);
  // Hidden when not allowed: the same permissions the procedures and ledger routes check.
  const can = (p: string) => isAdmin || listHoldsPermission(user?.permissions, p);
  const canEdit = can("clinical.edit");
  const canDelete = can("clinical.delete");
  const canBill = can("finance.add");
  const [staff, setStaff] = useState<Array<Record<string, unknown> & { id: string }>>([]);

  const sorted = useMemo(() => docs.slice().sort((a, b) => createdMs(b.data) - createdMs(a.data)), [docs]);
  const openDoc = openId && openId !== NEW_ID ? sorted.find((d) => d.id === openId) || null : null;

  // Done work for the chart: the patient's clinical notes, read live (nothing is written).
  useEffect(() => {
    if (!patientId) return;
    const q = query(getClinicCollection("clinical_notes"), where("patientId", "==", patientId));
    return onSnapshot(
      q,
      (snap) => {
        setNotes(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TreatmentSourceNote, "id">) })));
        setPlanNotes(
          snap.docs.map((d) => {
            const x = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              planId: x.planId,
              planOptionId: x.planOptionId,
              planLineId: x.planLineId,
              planVisit: x.planVisit,
              status: x.status,
              ledgerId: x.ledgerId,
              serviceId: x.serviceId,
              tooth: x.tooth,
              procedure: typeof x.procedure === "string" ? x.procedure : "",
              createdMs: createdMs(x),
            };
          }),
        );
      },
      () => {
        setNotes([]);
        setPlanNotes([]);
      },
    );
  }, [patientId]);

  // Which plan jobs are booked: read from the patient's live appointments (nothing is written).
  useEffect(() => {
    if (!patientId) return;
    const q = query(getClinicCollection("appointments"), where("patientId", "==", patientId));
    return onSnapshot(
      q,
      (snap) => setAppts(snap.docs.map((d) => ({ id: d.id, date: d.data().date, status: d.data().status, planItems: d.data().planItems }))),
      () => setAppts([]),
    );
  }, [patientId]);
  const booked = useMemo(() => liveBookings(appts, { today: clinicToday() }), [appts]);

  // The patient's charges and payments, for Bill and "Paid" — only for someone who may take money.
  useEffect(() => {
    if (!patientId || !canBill) return;
    const q = query(getClinicCollection("ledger"), where("patientId", "==", patientId));
    return onSnapshot(
      q,
      (snap) =>
        setLedger(
          snap.docs.map((d) => {
            const x = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              type: x.type,
              cost: x.cost,
              paid: x.paid,
              amount: x.amount,
              procedureId: x.procedureId,
              payerId: x.payerId,
              claimId: x.claimId,
              orthoCaseId: x.orthoCaseId,
              clinicalNoteId: x.clinicalNoteId,
              date: typeof x.date === "string" ? x.date : "",
            };
          }),
        ),
      () => setLedger([]),
    );
  }, [patientId, canBill]);

  // A new plan started before the staff list arrived gets its dentist when it does.
  const staffLoaded = useRef(false);
  const fillDentistOnLoad = useRef(false);
  const uid = user?.uid;
  useEffect(() => {
    getDocs(getClinicCollection("staff"))
      .then((snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
        staffLoaded.current = true;
        setStaff(list);
        if (!fillDentistOnLoad.current) return;
        fillDentistOnLoad.current = false;
        const me = myDentistFrom(list, uid);
        if (!me.id) return;
        setSt((s) => {
          if (!s || s.plan.dentistId) return s;
          const plan = { ...s.plan, dentistId: me.id, dentistName: me.name };
          return { ...s, plan, base: s.dirty ? s.base : planKey(plan) };
        });
      })
      .catch(() => setStaff([]));
  }, [uid]);

  const dentists: Person[] = useMemo(
    () =>
      staff
        .filter((s) => isDentistStaff(s as { role?: string; isDentist?: boolean }))
        .map((s) => ({ id: s.id, name: String(s.name || s.displayName || "").trim() }))
        .filter((d) => d.name),
    [staff],
  );

  const services: ServiceLike[] = useMemo(() => {
    const offered = serviceMenuById(priceLists, payers, listId, allServices as never);
    return allServices
      .filter((s) => offered(String(s.id)))
      .map((s) => ({ ...(s as Record<string, unknown>), id: String(s.id), name: String(s.name || ""), ...(s.nameAr ? { nameAr: String(s.nameAr) } : {}) }) as ServiceLike);
  }, [allServices, priceLists, payers, listId]);

  const ctx: BuilderCtx = useMemo(
    () => ({
      lang,
      services,
      listForPayer: (payerId: string) => (payerId && findPayer(payers, payerId)?.priceListId) || listId,
      toothLabel: (n: number) => toothLabel(n, numbering),
    }),
    [lang, services, payers, listId, numbering],
  );

  // Every change re-checks "unsaved" against the plan as loaded or saved.
  const act = (fn: (s: BuilderState) => BuilderState) => setSt((s) => (s ? refreshDirty(fn(s)) : s));

  // A toast from the builder ("… added as treatment 7 of 7").
  const toastSeq = st?.toastSeq ?? 0;
  useEffect(() => {
    if (st?.toast) showToast(st.toast, st.toastTone);
    // Only when a new toast is raised.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toastSeq]);

  const openPlan = (doc: V2Doc) => {
    setOpenId(doc.id);
    setSt(initState(toPlanV2(doc.data)));
    setListId(typeof doc.data.priceListId === "string" ? doc.data.priceListId : "");
  };

  const startNew = () => {
    // The signed-in dentist; someone who is not a dentist leaves it to "Pick a dentist".
    const me = myDentistFrom(staff, user?.uid);
    fillDentistOnLoad.current = !staffLoaded.current;
    const plan: PlanV2 = {
      planVersion: 2,
      title: "",
      planStatus: "draft",
      options: [blankOption(0, ar ? "الاختيار الأول" : "First option")],
      chosenOptionId: "",
      dentistId: me.id,
      dentistName: me.name,
      planDiscount: { value: 0, mode: "pct" },
    };
    setOpenId(NEW_ID);
    setSt(initState(plan));
    // The list this patient's last plan was quoted on, if it is still active (as the old editor does).
    setListId(resolveActiveListId(priceLists, typeof sorted[0]?.data.priceListId === "string" ? (sorted[0].data.priceListId as string) : null, null, null));
    showToast(ar ? "خطة جديدة · سمّيها، وبعدين دوس على سنة أو «ضيف علاج»" : "New plan · name it, then tap teeth or press Add a treatment", "info");
  };

  const leaveIfClean = async (): Promise<boolean> => {
    if (!st?.dirty) return true;
    // Saves itself first; asks only when that could not happen (no treatment yet, or the save failed).
    if (await save({ quiet: true })) return true;
    return confirm(ar ? "في تعديلات مش محفوظة على الخطة دي. تسيبها؟" : "This plan has changes that are not saved. Leave them?", {
      title: ar ? "تعديلات مش محفوظة" : "Unsaved changes",
      confirmLabel: ar ? "سيبها" : "Leave them",
      tone: "danger",
    });
  };

  // "New plan" in the tab header.
  useEffect(() => {
    if (!newPlanSignal) return;
    (async () => {
      if (await leaveIfClean()) startNew();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newPlanSignal]);

  // Open the newest plan by itself; follow the saved copy while nothing is being edited.
  useEffect(() => {
    if (!openId && sorted.length) {
      openPlan(sorted[0]);
      return;
    }
    if (openId && openId !== NEW_ID && !st?.dirty) {
      const d = sorted.find((x) => x.id === openId);
      if (!d) {
        setOpenId(null);
        setSt(null);
        return;
      }
      const fresh = initState(toPlanV2(d.data));
      setSt((cur) => (cur ? { ...fresh, optionId: fresh.plan.options.some((o) => o.id === cur.optionId) ? cur.optionId : fresh.optionId, ft: cur.ft, sel: cur.sel, toastSeq: cur.toastSeq } : fresh));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorted]);

  /** Every field a save writes (also used when a job button cancels lines). */
  const fieldsFor = (plan: PlanV2) => ({
    ...planWritePayload(plan, openDoc?.data.status),
    currency,
    priceListId: listId,
    ...payerStamp(payers, payerForPriceList(payers, listId).id),
  });

  /**
   * Saves the plan; answers whether it was written (a job pressed on an unsaved plan waits on it).
   * `quiet`: the auto-save — no "saved" toast and no "add a treatment" nag; a failure still says so.
   */
  const save = async (opts?: { quiet?: boolean }): Promise<boolean> => {
    if (!st || saving) return false;
    const quiet = !!opts?.quiet;
    const plan: PlanV2 = { ...st.plan, title: st.plan.title.trim() || (ar ? "خطة علاج" : "Treatment plan") };
    if (!plan.options.some((o) => o.lines.some(isLiveLine))) {
      if (!quiet) showToast(ar ? "ضيف علاج واحد على الأقل" : "Add at least one treatment", "error");
      return false;
    }
    const fields = fieldsFor(plan);
    if (hasUndefined(fields)) {
      setFailedKey(planKey(st.plan));
      showToast(ar ? "في خانة فاضية غلط — مقدرناش نحفظ" : "Something in the plan is blank — not saved", "error");
      return false;
    }
    setSaving(true);
    let written = false;
    try {
      if (openId === NEW_ID) {
        const ref = await addDoc(getClinicCollection("treatment_plans"), {
          ...fields,
          patientId,
          patientName: String(patient?.name || ""),
          source: "manual",
          doctorName: plan.dentistName || user?.name || "",
          createdBy: user?.uid || "",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        written = true;
        setSt((s) => (s ? savedAs(s, plan) : s));
        setOpenId(ref.id);
        await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Treatment Plan Created", `Created treatment plan "${plan.title}" for ${patient?.name || patientId}`);
      } else if (openDoc) {
        await updateDoc(getClinicDoc("treatment_plans", openDoc.id), { ...fields, updatedAt: serverTimestamp() });
        written = true;
        setSt((s) => (s ? savedAs(s, plan) : s));
        if (!loggedUpdate.current.has(openDoc.id)) {
          loggedUpdate.current.add(openDoc.id);
          await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Treatment Plan Updated", `Updated treatment plan "${plan.title}" for ${patient?.name || patientId}`);
        }
      }
      setFailedKey(null);
      if (!quiet) showToast(ar ? "تم حفظ الخطة" : "Plan saved", "success");
    } catch (e) {
      console.error(e);
      setFailedKey(planKey(st.plan));
      showToast(ar ? "فشل حفظ الخطة" : "Failed to save the plan", "error");
    } finally {
      setSaving(false);
    }
    return written;
  };

  // The plan saves itself shortly after the last change (owner, 2026-12-11). Each change restarts the
  // wait; the timer dies with the screen, so a clinic switch never carries a save into another clinic.
  const liveKey = st ? planKey(st.plan) : "";
  const hasLines = !!st?.plan.options.some((o) => o.lines.some(isLiveLine));
  const autoReady = !!st && autoSaveReady({ dirty: st.dirty, hasLines, saving, busy: jobBusy || !!pending, failedKey, key: liveKey });
  useEffect(() => {
    if (!autoReady) return;
    const t = setTimeout(() => void save({ quiet: true }), AUTO_SAVE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoReady, liveKey]);

  const remove = async () => {
    if (!openId) return;
    if (openId === NEW_ID) {
      setOpenId(null);
      setSt(null);
      onDiscardNew();
      return;
    }
    await onDelete(openId);
  };

  const cards: PlanCard[] = useMemo(() => {
    const date = (d: Record<string, unknown>) => {
      const c = d.createdAt as { toDate?: () => Date } | undefined;
      const dt = typeof c?.toDate === "function" ? c.toDate() : null;
      return dt ? dt.toLocaleDateString(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
    };
    const out: PlanCard[] = sorted.map((d) => {
      const p = d.id === openId && st ? st.plan : toPlanV2(d.data);
      const name = p.title || shownOption(p).name || (ar ? "خطة علاج" : "Treatment plan");
      const extra = p.options.length > 1 ? (ar ? ` · ${p.options.length} اختيارات` : ` · ${p.options.length} options`) : "";
      // "x of y done": real progress from the clinical notes (part 8).
      const done = doneCountWords(planDoneCount(d.id, p, planNotes), lang);
      return { id: d.id, name, sub: [date(d.data), done].filter(Boolean).join(" · ") + extra, status: p.planStatus, unsaved: d.id === openId && !!st?.dirty };
    });
    if (openId === NEW_ID && st) {
      out.unshift({ id: NEW_ID, name: st.plan.title || (ar ? "خطة جديدة" : "New plan"), sub: ar ? "النهارده" : "Today", status: st.plan.planStatus, unsaved: true });
    }
    return out;
  }, [sorted, openId, st, ar, lang, planNotes]);

  const option = st ? currentOption(st) : null;
  const schedule = useMemo(() => (option && st ? buildSchedule(option, st.plan.dentistId) : []), [option, st]);
  const lineById = useMemo(() => new Map((option?.lines || []).map((l) => [l.id, l])), [option]);

  const treatments = useMemo(() => {
    // A service the price list never gave a type (the setup wizard's own list has none) is read by
    // its catalogue name, as a plan line already is — else work started or done from a plan never
    // reached the chart. A name that names nothing ("other") stays off it. Every service, not only
    // this list's menu: a note may come from another list.
    const typeOf = (s: (typeof allServices)[number]) => {
      if (typeof s.category === "string" && s.category) return s.category;
      const guess = suggestCategory(String(s.name || ""));
      return guess && guess !== "other" ? guess : undefined;
    };
    const categoryById = new Map(allServices.map((s) => [String(s.id), typeOf(s)]));
    const cat = (id: string) => categoryById.get(id) || undefined;
    const done = treatmentsByTooth(notes, cat, (n) => suggestCategory(n));
    // Planned: the open plan's open option only (owner, round 5). Done work comes from every plan.
    // Cancelled lines are off the chart (part 8).
    const mine = (option?.lines || []).filter(isActiveLine);
    return mergeTreatments(done, plannedFromPlanLines(mine, cat, (n) => suggestCategory(n)));
  }, [notes, allServices, option]);

  const payerChoices: PayerChoice[] = useMemo(
    () =>
      payers
        .filter((p) => p.active)
        .map((p) => ({ id: p.id, name: (ar && p.nameAr) || p.name, priceListId: p.priceListId || "", allowed: !needsApproval(p) })),
    [payers, ar],
  );

  const dentistName = (id: string) => (id && dentists.find((d) => d.id === id)?.name) || st?.plan.dentistName || "";

  // Where each job stands, from the notes (part 8). Only a saved plan has jobs; a plan never saved
  // shows every line as Planned (nothing can be charged before it is saved), so its buttons show too.
  const savedId = openId && openId !== NEW_ID ? openId : null;
  const progress = useMemo(
    () => (st ? (savedId ? lineStates(savedId, st.plan, planNotes, ledger) : lineStates(NEW_ID, st.plan, [], [])) : new Map()),
    [st, savedId, planNotes, ledger],
  );
  const orphans = useMemo(
    () =>
      st && savedId
        ? orphanNotes(savedId, st.plan, planNotes).map((o) => ({
            lineId: o.lineId,
            label: `${String((o.note as { procedure?: string }).procedure || "")} ${String(o.note.tooth || "")}`.trim(),
          }))
        : [],
    [st, savedId, planNotes],
  );

  if (!st || !option) {
    return (
      <div className="space-y-4" dir={isRTL ? "rtl" : "ltr"}>
        <PlansRow cards={cards} openId={openId} onOpen={(id) => { const d = sorted.find((x) => x.id === id); if (d) openPlan(d); }} onNew={startNew} lang={lang} />
      </div>
    );
  }

  const saved = openId !== NEW_ID && !st.dirty;
  const jobRef = (lineId: string, visit = 1): PlanJobRef => ({ planId: savedId || "", optionId: option.id, lineId, visit });

  /**
   * Charge / Start on a Draft plan, or on an option not chosen yet: that option becomes the chosen
   * one and the plan Active first — the same plan write a save makes — then the job is charged.
   * Refused while another option already has charged jobs.
   */
  const chooseBeforeCharging = async (): Promise<boolean> => {
    if (!savedId || !needsChoosing(st.plan, option.id)) return true;
    const blocked = optionSwitchBlocked(st.plan, option.id, progress);
    if (blocked) {
      showToast(say(blocked, lang), "error");
      return false;
    }
    const fields = fieldsFor({ ...st.plan, chosenOptionId: option.id, planStatus: "active" });
    if (hasUndefined(fields)) throw new Error("undefined in plan write");
    await updateDoc(getClinicDoc("treatment_plans", savedId), { ...fields, updatedAt: serverTimestamp() });
    return true;
  };

  /** The job's first visit's note as the screen last saw it (a repeat or alreadyCharged answer). */
  const firstNoteOf = (lineId: string) =>
    planNotes.find((n) => n.planId === savedId && n.planLineId === lineId && (Number(n.planVisit) || 1) === 1);

  /** A server refusal in the person's language when we have the words for it. */
  const refusal = (e: unknown) =>
    e instanceof MoneyApiError
      ? (refusalWords(e.reason) ? say(refusalWords(e.reason)!, lang) : e.message)
      : ar ? "مقدرناش نكمّل · مفيش حاجة اتغيّرت في الباقي" : "Could not finish · nothing else was changed";

  /** A job button on these lines (row button: one line; toolbar: the ticked ones). */
  const runJob = async (kind: JobKind, lineIds: string[]) => {
    if (jobBusy || !savedId) return;
    const gate = actionGate({ saved, plan: st.plan, optionId: option.id });
    if (gate) {
      showToast(say(gate, lang), "error");
      return;
    }
    const lines = option.lines.filter((l) => lineIds.includes(l.id) && isLiveLine(l));
    if (kind === "bill") {
      const rows: BillRow[] = [];
      lines.forEach((l, order) => {
        const p = progress.get(l.id);
        // The patient's own charges: a company's charge is the company's to pay (Money tab rule).
        for (const chargeId of p?.patientChargeRowIds || []) {
          const row = ledger.find((r) => r.id === chargeId);
          const charged = Number(row?.cost) || 0;
          const paid = ledger
            .filter((r) => r.type === "payment" && r.procedureId === chargeId && !isOrthoRow(r))
            .reduce((a, r) => a + (Number(r.paid) || Number(r.amount) || 0), 0);
          const balance = Math.round(Math.max(0, charged - paid) * 100) / 100;
          if (balance > 0) rows.push({ chargeId, lineId: l.id, name: lineName(l, ctx), charged, paid, balance, date: row?.date || "", order });
        }
      });
      if (rows.length) setBill(rows);
      return;
    }
    // Start on the day a visit is booked puts its note on that appointment (part 9).
    const steps = withTodaysBooking(stepsFor(kind, lines, progress, st.plan.dentistId), booked, clinicToday());
    if (!steps.length) return;
    if (kind === "cancel") {
      const names = lines.filter((l) => steps.some((s) => s.lineId === l.id && s.op !== "refuse")).map((l) => lineName(l, ctx));
      if (names.length) {
        const charged = steps.some((s) => s.op === "cancelJob" && s.charged);
        const ok = await confirm(
          ar
            ? `إلغاء ${names.join("، ")}؟${charged ? " الحساب بتاعه هيتشال من على المريض." : ""}`
            : `Cancel ${names.join(", ")}?${charged ? " Its charge comes off the patient's balance." : ""}`,
          { title: ar ? "إلغاء العلاج" : "Cancel treatment", confirmLabel: ar ? "ألغيه" : "Cancel it", tone: "danger" },
        );
        if (!ok) return;
      }
    }
    setJobBusy(true);
    let amount = 0;
    const names: string[] = [];
    try {
      if (steps.some((s) => s.op === "create") && !(await chooseBeforeCharging())) return;
      for (const step of steps) {
        const line = lines.find((l) => l.id === step.lineId);
        const name = line ? lineName(line, ctx) : "";
        if (step.op === "refuse") {
          showToast(`${name}: ${say(step.words, lang)}`, "error");
          continue;
        }
        if (step.op === "create") {
          let r: Awaited<ReturnType<typeof chargePlanJob>> | null = null;
          try {
            r = await chargePlanJob({
              patientId,
              plan: jobRef(step.lineId),
              status: step.status,
              date: localToday(),
              ...(step.appointmentId ? { appointmentId: step.appointmentId } : {}),
            });
          } catch (e) {
            // Charged already from another note (a treatment saved by hand, then linked): no charge.
            if (!(e instanceof MoneyApiError && e.reason === "alreadyCharged")) throw e;
          }
          if (r && !r.repeat) amount += Number(r.cost) || 0;
          // A repeat or alreadyCharged: only the state may move, and only on from Planned (the
          // server refuses a Completed visit going back either way).
          if (step.status === "Ongoing" && (!r || r.repeat)) {
            const held = r ? planNotes.find((n) => n.id === r!.noteId) || firstNoteOf(step.lineId) : firstNoteOf(step.lineId);
            if (held && held.status === "Planned") await setPlanJobStatus(held.id, "Ongoing");
          }
        } else if (step.op === "status") {
          await setPlanJobStatus(step.noteId, step.status);
        } else if (step.op === "continue") {
          await continuePlanJob(step.fromNoteId, jobRef(step.lineId, step.visit), step.appointmentId);
        } else if (step.op === "cancelJob") {
          // One server action: checks every note first, then deletes and marks that one line.
          const done = await cancelPlanJob({ patientId, plan: { planId: savedId, optionId: option.id, lineId: step.lineId } });
          for (const item of done.deleted || []) {
            if (item.collection === "clinical_notes") void cancelLabCasesOfDeletedTreatment(item.id).catch(() => undefined);
          }
        }
        names.push(name);
      }
      if (names.length) showToast(actionToast(kind, names, Math.round(amount * 100) / 100, lang), "success");
    } catch (e) {
      showToast(refusal(e), "error");
    } finally {
      setJobBusy(false);
    }
  };

  /**
   * A job button pressed (row or toolbar). On a saved plan it runs at once. On an unsaved one
   * (owner, 2026-12-11) the plan is saved first, then the same job runs on the same lines (their ids
   * are kept by the save) once the saved plan is on screen — never when the save failed or was refused.
   */
  const pressJob = async (kind: JobKind, lineIds: string[]) => {
    if (jobBusy || saving || pending) return;
    if (saved) return runJob(kind, lineIds);
    const blocked = buttonGate(st.plan);
    if (blocked) {
      showToast(say(blocked, lang), "error");
      return;
    }
    // A plan never saved has charged nothing: Cancel just takes the line off it (as ×), no save.
    if (kind === "cancel" && openId === NEW_ID) {
      const ids = option.lines.filter((l) => lineIds.includes(l.id) && isLiveLine(l)).map((l) => l.id);
      if (!ids.length) return;
      const names = option.lines.filter((l) => ids.includes(l.id)).map((l) => lineName(l, ctx));
      const ok = await confirm(
        ar ? `إلغاء ${names.join("، ")}؟ لسه متحسبش — هيتشال من الخطة.` : `Cancel ${names.join(", ")}? Nothing was charged — it comes off the plan.`,
        { title: ar ? "إلغاء العلاج" : "Cancel treatment", confirmLabel: ar ? "ألغيه" : "Cancel it", tone: "danger" },
      );
      if (!ok) return;
      act((s) => ({ ...deleteTicked({ ...s, ticked: ids }), ticked: s.ticked.filter((x) => !ids.includes(x)) }));
      showToast(actionToast("cancel", names, 0, lang), "success");
      return;
    }
    jobSeq.current += 1;
    const job = await saveThenQueue({ seq: jobSeq.current, kind, lineIds }, () => save({ quiet: true }));
    if (job) setPending(job);
  };

  const takePayment = async (amount: number, method: string): Promise<boolean> => {
    if (!bill) return false;
    const branchId = await requireBranchForMoney();
    if (branchId === null) return false;
    let taken = 0;
    let lastId: string | null = null;
    /** Said once for the sitting, however many rows went to another day's sheet. */
    let moved: PlacedOn | null = null;
    try {
      for (const part of allocateOldestFirst(bill, amount)) {
        const row = bill.find((r) => r.chargeId === part.chargeId);
        // The same door as the Money tab: on a closed day (Close the day) the server moves the
        // payment to the next open day and says so; it is told once below, as the money tab does.
        const placed = await createPayment({
          patientId,
          patientName: String(patient?.name || ""),
          amount: part.amount,
          method,
          description: `Payment for ${row?.name || "treatment"}`,
          procedureId: part.chargeId,
          date: localToday(),
          ...(branchId ? { branchId } : {}),
        });
        const id = placed.id;
        if (placed.movedFromClosedDay) moved = placed;
        taken = Math.round((taken + part.amount) * 100) / 100;
        lastId = id;
        // As everywhere money is taken: the receipt message never decides whether the payment counts.
        void sendPatientPaymentWhatsApp({ patientId, ledgerId: id, patientName: String(patient?.name || "") });
      }
      showToast(ar ? `اتسجل ${taken.toLocaleString()} ${currencyUnit(currency, ar)}` : `Recorded ${taken.toLocaleString()} ${currencyUnit(currency, ar)}`, "success");
      tellIfMovedToNextDay(moved);
      if (lastId) {
        const settings = await loadReceiptSettings();
        if (settings.autoPrintAfterPayment) {
          const r = await printPaymentReceipt(patientId, lastId, { fallbackName: String(patient?.name || ""), language: lang });
          if (!r.ok) showToast(r.message, "error");
        }
      }
      return true;
    } catch (e) {
      tellIfMovedToNextDay(moved);
      const msg = e instanceof MoneyApiError ? e.message : ar ? "خطأ في تسجيل الدفعة" : "Could not record that payment";
      showToast(taken > 0 ? `${msg} ${ar ? `— اتسجل ${taken.toLocaleString()} قبل الخطأ` : `— ${taken.toLocaleString()} was recorded before this failed`}` : msg, "error");
      return taken > 0;
    }
  };

  const jobs: SheetJobs = {
    progress,
    // Off only for a Finished plan; an unsaved one saves first when a button is pressed.
    gate: buttonGate(st.plan),
    can: { edit: canEdit, delete: canDelete, bill: canBill },
    busy: jobBusy || saving || !!pending,
    run: (kind, ids) => void pressJob(kind, ids),
    orphans,
    orphanWords: say(ORPHAN_WORDS, lang),
    planDentistId: st.plan.dentistId,
    booked,
  };

  const { draft } = visibleLines(st);
  const selLine = st.sel ? option.lines.find((l) => l.id === st.sel) : null;
  const picked = st.ft.length ? st.ft : selLine ? selLine.teeth : [];
  const marked = st.ft.map(ctx.toothLabel).join(" ");
  // A phone/tablet sheet: a tap only marks the tooth; "Add a treatment" does the rest.
  const narrowHint = st.ft.length
    ? ar ? `${marked} متعلّمة · دوس «ضيف علاج» · دوس عليها تاني تشيل العلامة` : `${marked} marked · press Add a treatment · tap again to unmark`
    : ar ? "دوس على سنة تعلّمها، وبعدين «ضيف علاج»" : "Tap teeth to mark them, then press Add a treatment";
  const hint = narrow && !(draft && !isLiveLine(draft))
    ? narrowHint
    : draft && !isLiveLine(draft)
    ? ar ? "دوس على أسنان تانية لو محتاج، وبعدين اختار العلاج" : "Tap more teeth if needed, then pick the treatment"
    : st.ft.length
      ? ar ? `بيعرض ${st.ft.map(ctx.toothLabel).join(" ")} بس · دوس عليها تاني عشان تشوف كله` : `Showing ${st.ft.map(ctx.toothLabel).join(" ")} only · tap them again to show everything`
      : selLine && isLiveLine(selLine)
        ? `${lineName(selLine, ctx)} · ${ar ? "متعلّم" : "highlighted"}`
        : ar ? "دوس على سنة عشان تضيف لها علاج" : "Tap a tooth to add a treatment for it";
  const mouthChips = option.lines.filter((l) => isActiveLine(l) && l.teeth.length === 0).map((l) => lineName(l, ctx));
  const busy = busyPlanId === openId;
  const savedTip = saved ? undefined : ar ? "استنى لحد ما الخطة تتحفظ" : "Wait for the plan to save";
  // Built when the button is pressed, from the option on screen.
  const viewed = () => printCopy(st.plan, option.id, services, openDoc?.data.status);
  const btn = "flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-[13px] font-bold text-ink-body transition-colors hover:bg-surface-subtle disabled:opacity-40 sm:px-3.5";

  return (
    <div className="space-y-4" dir={isRTL ? "rtl" : "ltr"}>
      <PlansRow
        cards={cards}
        openId={openId}
        onOpen={async (id) => {
          if (id === openId) return;
          if (!(await leaveIfClean())) return;
          const d = sorted.find((x) => x.id === id);
          if (d) openPlan(d);
        }}
        onNew={async () => {
          if (await leaveIfClean()) startNew();
        }}
        lang={lang}
      />

      {/* The open plan: name, status, the plan's dentist, and the plan's buttons. On a phone: the
          name on its own line, status + dentist on one, the output buttons on one, then Save. */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
        <input
          value={st.plan.title}
          onChange={(e) => act((s) => setPlan(s, { title: e.target.value }))}
          placeholder={ar ? "اسم الخطة (مثلاً: زرعة للسنة الناقصة)" : "Plan name (e.g. Implant for the missing tooth)"}
          aria-label={ar ? "اسم الخطة" : "Plan name"}
          className="min-w-0 flex-1 basis-full border-b-[1.5px] sm:min-w-[220px] sm:basis-auto border-dashed border-line-strong bg-transparent px-1 py-1 text-[17px] font-black text-ink outline-none placeholder:text-ink-faint focus:border-ink-slab"
        />
        <select
          value={st.plan.planStatus}
          onChange={(e) => act((s) => setStatus(s, e.target.value as PlanStatusV2, lang))}
          aria-label={ar ? "حالة الخطة" : "Plan status"}
          className={`h-8 cursor-pointer rounded-full border-0 px-3 text-[12px] font-bold outline-none ${statusChipClass(st.plan.planStatus)}`}
        >
          {(["draft", "active", "finished"] as PlanStatusV2[]).map((x) => (
            <option key={x} value={x}>
              {statusWord(x, lang)}
            </option>
          ))}
        </select>
        <select
          value={st.plan.dentistId}
          onChange={(e) => {
            const d = dentists.find((x) => x.id === e.target.value);
            act((s) => setPlan(s, { dentistId: d ? d.id : "", dentistName: d ? d.name : "" }));
          }}
          aria-label={ar ? "دكتور الخطة" : "The plan's dentist"}
          className={`h-8 cursor-pointer rounded-full border px-3 text-[12px] font-bold outline-none ${
            st.plan.dentistId ? "border-line bg-surface text-ink-body" : "border-warn/40 bg-warn-tint text-warn"
          }`}
        >
          <option value="">{ar ? "اختار دكتور" : "Pick a dentist"}</option>
          {dentists.map((d) => (
            <option key={d.id} value={d.id}>
              {ar ? `د. ${d.name}` : `Dr ${d.name}`}
            </option>
          ))}
          {st.plan.dentistId && !dentists.some((d) => d.id === st.plan.dentistId) && (
            <option value={st.plan.dentistId}>{st.plan.dentistName || st.plan.dentistId}</option>
          )}
        </select>
        <span className="hidden flex-1 sm:block" />
        <span className="flex basis-full flex-wrap items-center gap-2 sm:basis-auto sm:gap-3">
          {saved && pdfLangToggle(openId as string)}
          <button type="button" className={btn} disabled={!saved || busy} title={savedTip} onClick={() => onPrint(openId as string, viewed())}>
            {busy && busyAction === "print" ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} aria-hidden />} {ar ? "طباعة" : "Print"}
          </button>
          <button type="button" className={btn} disabled={!saved || busy} title={savedTip} onClick={() => onPdf(openId as string, viewed())}>
            {busy && busyAction === "pdf" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} aria-hidden />} PDF
          </button>
          {canSendPdf && (
            <button type="button" className={btn} disabled={!saved || busy} title={savedTip} onClick={() => onWhatsApp(openId as string, viewed())}>
              {busy && busyAction === "whatsapp" ? <Loader2 size={14} className="animate-spin" /> : <MessageCircle size={14} className="text-ok" aria-hidden />} WhatsApp
            </button>
          )}
          <button type="button" onClick={remove} className={`${btn} hover:border-danger/40 hover:text-danger`}>
            <Trash2 size={14} aria-hidden /> {ar ? "حذف" : "Delete"}
          </button>
        </span>
        {/* The plan saves itself: this only says where it stands, and offers "Save again" after a failure. */}
        {saving || (st.dirty && hasLines && failedKey !== liveKey) ? (
          <span role="status" className={`flex h-11 w-full items-center justify-center gap-1.5 text-[13px] font-semibold sm:h-10 sm:w-auto text-ink-muted`}>
            <Loader2 size={14} className="animate-spin" aria-hidden /> {ar ? "بتتحفظ…" : "Saving…"}
          </span>
        ) : st.dirty && hasLines && failedKey === liveKey ? (
          <button
            type="button"
            onClick={() => void save()}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-ink-on-accent shadow-sm transition-colors hover:bg-accent-strong sm:h-10 sm:w-auto"
          >
            <Save size={15} aria-hidden /> {ar ? "احفظ تاني" : "Save again"}
          </button>
        ) : !hasLines ? (
          <span role="status" className={`flex h-11 w-full items-center justify-center gap-1.5 text-[13px] font-semibold sm:h-10 sm:w-auto text-ink-muted`}>
            {ar ? "ضيف علاج والخطة هتتحفظ لوحدها" : "Add a treatment — the plan saves itself"}
          </span>
        ) : (
          <span role="status" className={`flex h-11 w-full items-center justify-center gap-1.5 text-[13px] font-semibold sm:h-10 sm:w-auto text-ok`}>
            <Check size={15} aria-hidden /> {ar ? "اتحفظت" : "Saved"}
          </span>
        )}
      </div>

      <OptionsRow
        options={st.plan.options}
        openId={option.id}
        chosenId={st.plan.chosenOptionId}
        onOpen={(id) => act((s) => setOptionView(s, id))}
        onNew={() => act((s) => newOption(s, lang))}
        onRename={(name) => act((s) => renameOption(s, name))}
        onChoose={() => act((s) => chooseOption(s, option.id, lang, optionSwitchBlocked(s.plan, option.id, progress)))}
        summaryFor={(o) => planSummary(o, lang)}
        lang={lang}
      />

      {/* A tap outside an open list closes it; the chart sits above so teeth can still be tapped. */}
      {st.dd && <div className="fixed inset-0 z-[40]" aria-hidden onClick={() => act((s) => closeDropdown(s, ctx))} />}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <PlanChart
          treatments={treatments}
          picked={picked}
          onTap={(t) => act((s) => (narrow ? markTooth(s, t, ctx) : tapTooth(s, t, ctx)))}
          hint={hint}
          hintStrong={!!draft && !isLiveLine(draft)}
          mouthChips={mouthChips}
          lang={lang}
        />
        {/* Phone / tablet: the Add button right under the chart, naming the marked teeth. (Never in
            the two-column layout, where it would take the summary's place; the sheet has its own.) */}
        {narrow && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex h-12 w-full items-center xl:hidden justify-center gap-2 rounded-xl bg-ink-slab px-4 text-[15px] font-bold text-white transition-colors hover:bg-ink-strong"
          >
            <Plus size={17} aria-hidden />
            {st.ft.length ? (ar ? `ضيف علاج لـ ${marked}` : `Add a treatment for ${marked}`) : ar ? "ضيف علاج" : "Add a treatment"}
          </button>
        )}
        <PlanSummary
          title={planSummary(option, lang)}
          schedule={schedule}
          lineById={lineById}
          nameOf={(l) => lineName(l, ctx)}
          dentistName={dentistName}
          lang={lang}
        />
      </div>

      <PlanSheet
        state={st}
        act={act}
        ctx={ctx}
        option={option}
        schedule={schedule}
        services={services}
        dentists={dentists}
        payers={payerChoices}
        planDentistName={st.plan.dentistName}
        currencyLabel={currencyUnit(currency, ar)}
        onPlanDiscount={(value, mode) => act((s) => setPlan(s, { planDiscount: { value, mode } }))}
        jobs={jobs}
        onFit={(f) => setNarrow(f === "narrow")}
        onNarrowAdd={() => setAdding(true)}
        flashId={flashId}
      />
      {adding && (
        <AddPicker
          services={services}
          ctx={ctx}
          marked={st.ft}
          currencyLabel={currencyUnit(currency, ar)}
          onClose={() => setAdding(false)}
          onAdd={(svc, teeth) => {
            const id = newLineId();
            act((s) => addTreatment(s, svc, teeth, ctx, id));
            setAdding(false);
            // The new card stays closed: it flashes for a moment and comes into view.
            setFlashId(id);
            window.setTimeout(() => setFlashId((f) => (f === id ? null : f)), 1200);
          }}
        />
      )}
      <RunAfterSave job={pending} saved={saved} saving={saving} onRun={(job) => { setPending(null); void runJob(job.kind, job.lineIds); }} onDrop={() => setPending(null)} />
      {bill &&<BillDialog rows={bill} currencyLabel={currencyUnit(currency, ar)} lang={lang} onClose={() => setBill(null)} onPay={takePayment} />}
      {branchPicker}
    </div>
  );
}
