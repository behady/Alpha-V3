"use client";

/**
 * Lab Tracking — where every case is, right now.
 *
 * The page exists because the money half of lab work was already handled and the physical half was
 * not: a service flagged `requiresLab` has its fee deducted before commission, but nothing knew
 * which crown was at which lab or when it was promised back.
 *
 * Three counts sit at the top, and the third is the one worth having. Overdue and due-this-week
 * are obvious. "Back and waiting" is the pile nobody measures — finished work sitting in a drawer
 * because nobody called the patient — and it is money already spent.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { getDoc, getDocs, onSnapshot, query, orderBy, where } from "firebase/firestore";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronRight,
  FlaskConical,
  Inbox,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Truck,
  X,
} from "lucide-react";
import PermissionGuard from "@/components/PermissionGuard";
import PageHeader, { headerButtonGhost, headerButtonPrimary } from "@/components/dashboard/PageHeader";
import LabCaseModal from "@/components/lab/LabCaseModal";
import LabAccountsPanel from "@/components/lab/LabAccountsPanel";
import LabRemakeModal from "@/components/lab/LabRemakeModal";
import LabDriverDialog from "@/components/lab/LabDriverDialog";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useRouter } from "next/navigation";
import { useUI } from "@/context/UIContext";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useActiveBranch } from "@/lib/useActiveBranch";
import { localYmd } from "@/lib/clinicDate";
import { matchesTokenizedSubstring } from "@/lib/flexibleSearch";
import { LABS_SETTINGS_DOC, parseDentalLabs, parseLabPaper, type DentalLab } from "@/lib/dentalLabs";
import {
  DEFAULT_LAB_PAPER,
  LAB_CASES_COLLECTION,
  LAB_CASE_STATUSES,
  addDays,
  dueStateFor,
  formatPalmer,
  matchesLabCode,
  nextStatuses,
  pendingChangeRequests,
  statusFor,
  statusLabel,
  summarise,
  toLabCase,
  workTypeLabel,
  type DueState,
  type LabCase,
  type LabCaseStatus,
  type LabOrderPaper,
} from "@/lib/labCases";
import { advanceLabCase, createRemake } from "@/lib/labCaseWrite";
import { LAB_PAYMENTS_COLLECTION, parseLabPaymentCases, type LabPayment } from "@/lib/labAccounts";
import { loadLabOrderClinic, printLabOrder } from "@/lib/labOrderPrint";
import { notifyLabCaseReady } from "@/lib/labNotify";
import { buildLabOrderMessage } from "@/lib/labMessages";
import { buildChaseMessage, receiveStep, visitsAtRisk, type RoundAppointment, type VisitAtRisk } from "@/lib/labRounds";
import { labMessagingNumber, findLab, labsWithCaseLabs } from "@/lib/dentalLabs";
import { openWhatsAppWithText } from "@/lib/whatsappManual";
import FeatureGate from "@/components/FeatureGate";

/**
 * "out" is not a status, it is the two statuses that mean the case is physically at a lab.
 *
 * The overdue and due-this-week counts are computed over `statusFor(c.status).atLab`, which is
 * true for both `at_lab` and `returned_to_lab` — so a tile that filtered to the literal "at_lab"
 * hid part of what it had just counted. Clicking a number that says 3 and seeing 2 rows is the
 * kind of thing that makes people stop trusting the board.
 */
type StatusFilter = "open" | "all" | "out" | LabCaseStatus;



const DUE_STYLE: Record<DueState, { pill: string; en: (n: number) => string; ar: (n: number) => string }> = {
  overdue: {
    pill: "bg-rose-50 text-rose-700 border-rose-200",
    en: (n) => `Overdue ${n}d`,
    ar: (n) => `متأخرة ${n} يوم`,
  },
  due_today: { pill: "bg-amber-50 text-amber-700 border-amber-200", en: () => "Due today", ar: () => "النهارده" },
  due_soon: {
    pill: "bg-amber-50 text-amber-700 border-amber-200",
    en: (n) => `Due in ${n}d`,
    ar: (n) => `باقي ${n} يوم`,
  },
  on_time: { pill: "bg-surface-muted text-ink-muted border-line", en: () => "", ar: () => "" },
  none: { pill: "", en: () => "", ar: () => "" },
};

function LabTrackingPage() {
  const { language, isRTL } = useLanguage();
  const { user } = useAuth();
  const { clinic, clinicId } = useClinic();
  const router = useRouter();
  const { showToast, confirm } = useUI();
  const { branches, matches, activeBranchId } = useActiveBranch();
  const isAr = language === "ar";

  const [cases, setCases] = useState<LabCase[]>([]);
  const [directoryLabs, setLabs] = useState<DentalLab[]>([]);
  // A lab typed into an order by someone who cannot write the lab list lives on its cases alone,
  // and still belongs in the filter, the money view and the WhatsApp lookup.
  const labs = useMemo(() => labsWithCaseLabs(directoryLabs, cases), [directoryLabs, cases]);
  const [paper, setPaper] = useState<LabOrderPaper>(DEFAULT_LAB_PAPER);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [labFilter, setLabFilter] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LabCase | null>(null);
  const [busyId, setBusyId] = useState("");
  /** Cases, or what the clinic owes. Two different questions, so two views rather than one page. */
  const [view, setView] = useState<"cases" | "money">("cases");
  const [payments, setPayments] = useState<LabPayment[]>([]);
  const [remaking, setRemaking] = useState<LabCase | null>(null);
  /** The case that just came back, held so reception can be asked about the fitting. */
  const [arrived, setArrived] = useState<LabCase | null>(null);
  const [driverOpen, setDriverOpen] = useState(false);
  /** Today's and tomorrow's visits, read once: enough to say whose lab work is not back for them. */
  const [soonVisits, setSoonVisits] = useState<RoundAppointment[]>([]);

  const today = localYmd();

  // Ordered newest-first by the code number, which is also the order cases were raised in — and,
  // unlike createdAt, is a plain number on every record including any written by hand.
  useEffect(() => {
    const unsub = onSnapshot(
      query(getClinicCollection(LAB_CASES_COLLECTION), orderBy("codeNumber", "desc")),
      (snap) => {
        setCases(snap.docs.map((d) => toLabCase(d.id, d.data() as Record<string, unknown>)));
        setLoading(false);
      },
      (err) => {
        console.error("Lab cases subscription failed", err);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  // What has been paid to each lab. Without this the Money view saved a payment and then showed
  // "Paid 0" forever, because nothing ever read the payments back.
  useEffect(() => {
    const unsub = onSnapshot(
      getClinicCollection(LAB_PAYMENTS_COLLECTION),
      (snap) => {
        setPayments(
          snap.docs.map((d) => {
            const p = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              labId: String(p.labId || ""),
              labName: String(p.labName || ""),
              amount: Number(p.amount) || 0,
              date: String(p.date || ""),
              method: String(p.method || "cash"),
              reference: p.reference ? String(p.reference) : undefined,
              note: p.note ? String(p.note) : undefined,
              createdAt: p.createdAt ? String(p.createdAt) : undefined,
              createdBy: p.createdBy ? String(p.createdBy) : undefined,
              cases: parseLabPaymentCases(p.cases),
              expenseLedgerId: p.expenseLedgerId ? String(p.expenseLedgerId) : undefined,
              expenseAmount: Number(p.expenseAmount) || 0,
            };
          })
        );
      },
      (err) => console.error("Lab payments subscription failed", err)
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    getDoc(getClinicDoc("settings", LABS_SETTINGS_DOC))
      .then((snap) => {
        const data = snap.exists() ? snap.data() : null;
        setLabs(parseDentalLabs(data));
        setPaper(parseLabPaper(data));
      })
      .catch(() => {
        /* An unreadable directory still lets the board render what already exists. */
      });
  }, []);

  const branchScoped = useMemo(() => cases.filter((c) => matches(c.branchId)), [cases, matches]);

  useEffect(() => {
    getDocs(query(getClinicCollection("appointments"), where("date", "in", [today, addDays(today, 1)])))
      .then((snap) =>
        setSoonVisits(
          snap.docs.map((d) => {
            const a = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              patientId: String(a.patientId || ""),
              patientName: String(a.patientName || ""),
              date: String(a.date || ""),
              time: String(a.time || ""),
              status: String(a.status || ""),
              branchId: a.branchId ? String(a.branchId) : undefined,
            };
          })
        )
      )
      .catch(() => {
        /* Somebody who may not read the calendar simply gets the board without the warning. */
      });
  }, [today]);

  /** Visits today and tomorrow whose lab work is still out (see labRounds.ts). */
  const atRisk = useMemo(() => visitsAtRisk(branchScoped, soonVisits, today), [branchScoped, soonVisits, today]);

  const summary = useMemo(() => summarise(branchScoped, today), [branchScoped, today]);

  const visible = useMemo(() => {
    const q = search.trim();
    const shown = branchScoped.filter((c) => {
      if (labFilter && c.labId !== labFilter) return false;

      if (statusFilter === "open") {
        if (statusFor(c.status).closed) return false;
      } else if (statusFilter === "out") {
        if (!statusFor(c.status).atLab) return false;
      } else if (statusFilter !== "all" && c.status !== statusFilter) {
        return false;
      }

      if (!q) return true;
      // The code is the primary key people actually use — somebody reads "142" off a bag.
      if (matchesLabCode(c.code, q)) return true;
      return matchesTokenizedSubstring(
        [c.patientName, c.patientPhone, c.labName, c.doctorName, c.workDescription].filter(Boolean).join(" "),
        q
      );
    });
    // Desk orders (W9) are pinned on top: they wait for somebody here, not for the lab. A stable
    // sort, so everything else keeps the newest-first order it always had.
    return shown.sort((a, b) => Number(b.status === "requested") - Number(a.status === "requested"));
  }, [branchScoped, search, statusFilter, labFilter]);

  const openNew = useCallback(() => {
    setEditing(null);
    setModalOpen(true);
  }, []);

  const handlePrint = useCallback(
    async (labCase: LabCase) => {
      setBusyId(labCase.id);
      try {
        const clinicHeader = await loadLabOrderClinic(labCase.branchName);
        await printLabOrder({ labCase, clinic: clinicHeader, language, paper });
        showToast(isAr ? "بيفتح أمر المعمل للطباعة" : "Opening the lab order to print", "success");
      } catch (err) {
        console.error("Lab order print failed", err);
        showToast(isAr ? "فشلت الطباعة" : "Could not print the order", "error");
      } finally {
        setBusyId("");
      }
    },
    [language, paper, showToast, isAr]
  );

  /**
   * Send the order to the lab on WhatsApp.
   *
   * Nothing is awaited before the window opens. Browsers only allow `window.open` during a real
   * click, and the moment this hands off to a promise the popup is blocked — so the message is
   * built from what is already in memory and opened synchronously.
   *
   * A lab is a business the clinic buys from, so this deliberately does not go through the patient
   * messaging path: there is no opt-out to honour on a work order, and the footer that path staples
   * on exists to protect patients from their clinic.
   */
  const handleWhatsApp = useCallback(
    (labCase: LabCase) => {
      const lab = findLab(labs, labCase.labId);
      const number = labMessagingNumber(lab);
      if (!number) {
        showToast(
          isAr
            ? `مفيش رقم واتساب لـ ${labCase.labName} — ضيفه في الإعدادات ← المعامل`
            : `No WhatsApp number for ${labCase.labName} — add one in Settings → Dental Labs`,
          "error"
        );
        return;
      }
      openWhatsAppWithText(number, buildLabOrderMessage(labCase, clinic?.name || "", language));
    },
    [labs, clinic, language, showToast, isAr]
  );

  const handleAdvance = useCallback(
    async (labCase: LabCase, next: LabCaseStatus) => {
      setBusyId(labCase.id);
      try {
        await advanceLabCase(labCase, next, { by: user?.name });
        if (next === "back") {
          // The bell, and then the person. The alert is for whoever is not looking at this screen;
          // the prompt is for whoever just clicked, because they are the one holding the case.
          void notifyLabCaseReady(labCase, language, clinic?.alertPreferences, clinicId);
          showToast(
            isAr
              ? `${labCase.code} وصلت — كلّم المريض واحجزله التركيب`
              : `${labCase.code} is back — call the patient and book the fitting`,
            "success"
          );
          setArrived(labCase);
        } else {
          showToast(`${labCase.code} · ${statusLabel(next, language)}`, "success");
        }
      } catch (err) {
        console.error("Lab case status change failed", err);
        showToast(isAr ? "فشل التحديث" : "Could not update the case", "error");
      } finally {
        setBusyId("");
      }
    },
    [user, showToast, isAr, language, clinic]
  );

  /**
   * Sign several cases back in at once, for the driver screen.
   *
   * Each takes the same step its own button would (a try-in comes back as a try-in), and finished
   * work rings the same bell. One that fails is left out of the answer rather than stopping the rest.
   */
  const receiveMany = useCallback(
    async (picked: LabCase[]): Promise<LabCase[]> => {
      const done: LabCase[] = [];
      for (const labCase of picked) {
        const step = receiveStep(labCase);
        if (!step) continue;
        try {
          await advanceLabCase(labCase, step, { by: user?.name });
          if (step === "back") void notifyLabCaseReady(labCase, language, clinic?.alertPreferences, clinicId);
          done.push({ ...labCase, status: step });
        } catch (err) {
          console.error("Lab case receive failed", labCase.code, err);
        }
      }
      return done;
    },
    [user, language, clinic, clinicId]
  );

  /** Drafts handed to the driver: now they are sent. */
  const sendDrafts = useCallback(
    async (picked: LabCase[]) => {
      let failed = 0;
      for (const labCase of picked) {
        try {
          await advanceLabCase(labCase, "at_lab", { by: user?.name });
        } catch (err) {
          failed += 1;
          console.error("Lab draft send failed", labCase.code, err);
        }
      }
      if (failed > 0) showToast(isAr ? "بعض الأوامر ماتبعتتش — جرّب تاني" : "Some orders were not sent. Try again.", "error");
    },
    [user, showToast, isAr]
  );

  /** Ask the lab about one piece of work a patient is coming for. Opened during the click itself. */
  const handleChase = useCallback(
    (item: VisitAtRisk) => {
      const number = labMessagingNumber(findLab(labs, item.labCase.labId));
      if (!number) {
        showToast(
          isAr
            ? `مفيش رقم واتساب لـ ${item.labCase.labName} — ضيفه في الإعدادات ← المعامل`
            : `No WhatsApp number for ${item.labCase.labName} — add one in Settings → Dental Labs`,
          "error"
        );
        return;
      }
      openWhatsAppWithText(number, buildChaseMessage(item, clinic?.name || "", language));
    },
    [labs, clinic, language, showToast, isAr]
  );

  /** Opens the dialog. The work happens in `confirmRemake` once fault and price are answered. */
  const handleRemake = useCallback((labCase: LabCase) => {
    setRemaking(labCase);
  }, []);

  const confirmRemake = useCallback(
    async (args: { reason: string; fault: NonNullable<LabCase["remakeFault"]>; agreedPrice: number }) => {
      if (!remaking) return;
      try {
        const created = await createRemake(remaking, { ...args, by: user?.name });
        showToast(
          isAr ? `اتعمل أمر إعادة ${created.code}` : `Remake ${created.code} raised`,
          "success"
        );
        setRemaking(null);
      } catch (err) {
        console.error("Remake failed", err);
        showToast(isAr ? "فشل إنشاء الإعادة" : "Could not raise the remake", "error");
      }
    },
    [remaking, isAr, showToast, user]
  );

  return (
    <PermissionGuard permission="access.lab">
      <div
        className={`min-h-full pb-24 lg:pb-8 flex flex-col font-sans text-slate-800 ${
          isRTL ? "text-right" : "text-left"
        }`}
        dir={isRTL ? "rtl" : "ltr"}
      >
        <div className="w-full max-w-[1920px] mx-auto px-4 md:px-6 xl:px-10 2xl:px-12 pt-5 xl:pt-7 pb-8 space-y-6 xl:space-y-8 flex-1 flex flex-col min-h-0 animate-in fade-in">
          <PageHeader
            title={isAr ? "متابعة المعمل" : "Lab Tracking"}
            phoneTitle={isAr ? "المعمل" : "Lab"}
            subtitle={
              isAr
                ? "كل حالة خرجت للمعمل: فين دلوقتي، ومتى المفروض ترجع"
                : "Every case out at a lab: where it is, and when it is due back"
            }
          >
            {/* Two questions, not one screen: "where is the crown" and "what do we owe them" are
                asked by different people on different days. On a phone the switch is the first
                thing under the header, which keeps the header to one line. */}
            <div className="flex rounded-full border border-white/15 bg-white/5 p-1 max-lg:hidden">
              {([
                ["cases", isAr ? "الحالات" : "Cases"],
                ["money", isAr ? "الحسابات" : "Money"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setView(id)}
                  className={`rounded-full px-4 py-1.5 text-xs font-black uppercase tracking-wide transition-colors ${
                    view === id ? "bg-white text-ink shadow-sm" : "text-white/60 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {view === "cases" && (
              <button onClick={() => setDriverOpen(true)} data-tour="lab-driver-open" className={headerButtonGhost}>
                <Truck size={16} /> {isAr ? "المندوب جه" : "Driver is here"}
              </button>
            )}
            {view === "cases" && (
              <button onClick={openNew} data-tour="lab-new-order" className={headerButtonPrimary}>
                <Plus size={16} />
                <span className="lg:hidden">{isAr ? "أمر جديد" : "New order"}</span>
                <span className="max-lg:hidden">{isAr ? "أمر معمل جديد" : "New lab order"}</span>
              </button>
            )}
          </PageHeader>

          <div className="flex shrink-0 rounded-full border border-line bg-surface p-1 lg:hidden">
            {([
              ["cases", isAr ? "الحالات" : "Cases"],
              ["money", isAr ? "الحسابات" : "Money"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => setView(id)}
                className={`min-h-10 flex-1 rounded-full text-[13px] font-bold transition-colors ${view === id ? "bg-ink-slab text-white" : "text-ink-muted"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {view === "money" && (
            <LabAccountsPanel
              labs={labs}
              cases={branchScoped}
              payments={payments}
              currentUserName={user?.name}
            />
          )}

          {view === "cases" && (
          <>


          {/* Hero + counts */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 xl:gap-6 shrink-0">
            <div className="xl:col-span-5 rounded-3xl bg-slate-900 text-white p-5 sm:p-6 xl:p-8 shadow-xl shadow-slate-900/25 relative overflow-hidden border border-slate-800">
              <div className="absolute -top-24 -end-24 w-72 h-72 rounded-full bg-accent-soft/15 blur-3xl pointer-events-none" aria-hidden />
              <div className="absolute -bottom-16 -start-16 w-56 h-56 rounded-full bg-sky-500/10 blur-3xl pointer-events-none" aria-hidden />
              <div className="relative">
                <div className="flex items-center gap-2 text-slate-400">
                  <Truck className="w-4 h-4 text-accent-soft" />
                  <p className="text-xs font-bold uppercase tracking-widest">
                    {isAr ? "برّه في المعامل" : "Out at labs"}
                  </p>
                </div>
                <p className="text-4xl xl:text-5xl font-black mt-3 tabular-nums tracking-tight text-white">
                  {summary.atLab}
                </p>
                <p className="text-slate-500 text-sm mt-2 font-medium leading-snug">
                  {isAr
                    ? "حالات مسلّمة للمعمل ولسه ما رجعتش"
                    : "Cases handed over and not yet back"}
                </p>
                <dl className="mt-5 pt-4 sm:mt-8 sm:pt-6 border-t border-white/10 space-y-3 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-400 font-semibold">{isAr ? "متأخرة" : "Overdue"}</dt>
                    <dd className={`font-black tabular-nums ${summary.overdue > 0 ? "text-rose-300" : "text-ink-muted"}`}>
                      {summary.overdue}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-400 font-semibold">{isAr ? "مستحقة الأسبوع ده" : "Due this week"}</dt>
                    <dd className="font-black tabular-nums text-amber-300">{summary.dueThisWeek}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-400 font-semibold">{isAr ? "إجمالي الحالات" : "Cases in total"}</dt>
                    <dd className="font-black tabular-nums text-slate-300">{summary.total}</dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Two across on a phone too: one per row, four tiles and the hero were ~1800px of
                mostly zeros before the first case. */}
            <div className="xl:col-span-7 grid grid-cols-2 gap-3 sm:gap-4">
              <Tile
                label={isAr ? "متأخرة" : "Overdue"}
                sub={isAr ? "عدّى ميعادها" : "Past the promised date"}
                value={summary.overdue}
                tone={summary.overdue > 0 ? "rose" : "slate"}
                icon={<AlertTriangle size={22} />}
                onClick={() => setStatusFilter("out")}
              />
              <Tile
                label={isAr ? "قرب ميعادها" : "Due this week"}
                sub={isAr ? "خلال ٧ أيام" : "Within seven days"}
                value={summary.dueThisWeek}
                tone="amber"
                icon={<CalendarClock size={22} />}
                onClick={() => setStatusFilter("out")}
              />
              <Tile
                label={isAr ? "وصلت ومستنية المريض" : "Back — waiting for the patient"}
                sub={isAr ? "محتاجة مكالمة وحجز" : "Needs a call and a fitting booked"}
                value={summary.waitingForPatient}
                tone={summary.waitingForPatient > 0 ? "emerald" : "slate"}
                icon={<Inbox size={22} />}
                onClick={() => setStatusFilter("back")}
              />
              <Tile
                label={isAr ? "معامل مسجلة" : "Labs on file"}
                sub={isAr ? "الإعدادات ← المعامل" : "Settings → Dental Labs"}
                value={labs.length}
                tone="sky"
                icon={<FlaskConical size={22} />}
              />
            </div>
          </div>

          {/* The visit the work has to be back for. Shown only when there is one. */}
          {atRisk.length > 0 && (
            <div className="shrink-0 rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5" data-tour="lab-at-risk">
              <div className="flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0 text-rose-600" />
                <p className="text-sm font-black text-ink">
                  {isAr ? "مرضى جايين وشغلهم لسه ما رجعش من المعمل" : "Patients coming in, and their lab work is not back"}
                </p>
              </div>
              <ul className="mt-3 divide-y divide-slate-100">
                {atRisk.map((item) => (
                  <li
                    key={`${item.appointment.id}-${item.labCase.id}`}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-x-2 text-[13px] font-black text-ink">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${item.when === "today" ? "bg-rose-50 text-rose-700" : "bg-surface-muted text-ink-muted"}`}>
                          {item.when === "today" ? (isAr ? "النهارده" : "Today") : isAr ? "بكرة" : "Tomorrow"}
                          {item.appointment.time ? ` · ${item.appointment.time}` : ""}
                        </span>
                        <bdi>{item.labCase.patientName || item.appointment.patientName}</bdi>
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] font-bold text-ink-muted">
                        <span dir="ltr" className="font-black tabular-nums text-ink">{item.labCase.code}</span>
                        <span>· {workTypeLabel(item.labCase.workType, language)}</span>
                        <bdi>· {item.labCase.labName}</bdi>
                        <span>· {statusLabel(item.labCase.status, language)}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleChase(item)}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-black text-ink transition-colors hover:bg-surface-subtle"
                    >
                      <MessageCircle size={14} />
                      {isAr ? "اسأل المعمل" : "Ask the lab"}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Filters */}
          <div className="flex flex-col lg:flex-row gap-3 shrink-0">
            <div className="relative flex-1 min-w-0">
              <Search size={16} className="absolute start-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isAr ? "دور بالكود (142) أو اسم المريض أو المعمل…" : "Search the code (142), patient, or lab…"
                }
                className="w-full ps-11 pe-4 py-3 bg-surface border border-line rounded-2xl text-sm font-bold text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10 transition-all"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="absolute end-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded-lg"
                  aria-label={isAr ? "مسح" : "Clear"}
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <div className="flex gap-3">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="px-4 py-3 bg-surface border border-line rounded-2xl text-sm font-bold text-slate-700 focus:outline-none focus:border-sky-500 transition-all"
              >
                <option value="open">{isAr ? "الشغّالة" : "Open cases"}</option>
                <option value="all">{isAr ? "الكل" : "All"}</option>
                {LAB_CASE_STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {isAr ? s.ar : s.en}
                  </option>
                ))}
              </select>
              <select
                value={labFilter}
                onChange={(e) => setLabFilter(e.target.value)}
                className="px-4 py-3 bg-surface border border-line rounded-2xl text-sm font-bold text-slate-700 focus:outline-none focus:border-sky-500 transition-all"
              >
                <option value="">{isAr ? "كل المعامل" : "All labs"}</option>
                {labs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* The board */}
          <div className="bg-surface border border-slate-200/80 rounded-2xl xl:rounded-3xl shadow-sm ring-1 ring-slate-100 overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-6 h-6 text-slate-400 animate-spin" />
              </div>
            ) : visible.length === 0 ? (
              <div className="py-20 px-6 text-center">
                <div className="w-14 h-14 rounded-2xl bg-surface-subtle text-slate-300 flex items-center justify-center mx-auto mb-4">
                  <FlaskConical size={26} />
                </div>
                <p className="text-sm font-bold text-ink-muted">
                  {cases.length === 0
                    ? isAr
                      ? "مفيش حالات معمل لسه."
                      : "No lab cases yet."
                    : isAr
                      ? "مفيش حالات مطابقة للفلاتر."
                      : "No cases match these filters."}
                </p>
                {cases.length === 0 && (
                  <p className="text-xs font-semibold text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                    {isAr
                      ? "أول أمر معمل تعمله هياخد كود زي MAD-0001 — اطبعه، وحطه مع الشغل، واكتب الرقم على الكيس."
                      : "Your first order gets a code like MAD-0001 — print it, put it in the bag, and write the number on the bag itself."}
                  </p>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visible.map((c) => (
                  <CaseRow
                    key={c.id}
                    labCase={c}
                    today={today}
                    language={language}
                    busy={busyId === c.id}
                    onPrint={() => void handlePrint(c)}
                    onWhatsApp={() => handleWhatsApp(c)}
                    onEdit={() => {
                      setEditing(c);
                      setModalOpen(true);
                    }}
                    onAdvance={(next) => void handleAdvance(c, next)}
                    onRemake={() => void handleRemake(c)}
                  />
                ))}
              </div>
            )}
          </div>
          </>
          )}
        </div>
      </div>

      {/* The moment a case is signed back in, reception is holding it and the patient does not
          know it exists. This is the shortest path from "it arrived" to "they have an appointment"
          — the pile of finished work waiting in a drawer is what the whole feature exists to
          prevent, and it forms one case at a time, right here. */}
      {arrived && (
        <div className="fixed inset-x-0 bottom-20 lg:bottom-0 z-40 p-4 sm:p-6 pointer-events-none animate-in slide-in-from-bottom">
          <div className="max-w-lg mx-auto bg-slate-900 text-white rounded-2xl shadow-2xl border border-slate-700 p-4 flex items-start gap-3 pointer-events-auto">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
              <Inbox size={20} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-black tracking-tight">
                {arrived.code} {isAr ? "وصلت" : "is back"}
              </p>
              <p className="text-xs font-semibold text-slate-400 mt-0.5 leading-relaxed">
                {arrived.patientName
                  ? isAr
                    ? `كلّم ${arrived.patientName} واحجزله ميعاد التركيب.`
                    : `Call ${arrived.patientName} and book the fitting.`
                  : isAr
                    ? "الحالة دي مش مربوطة بمريض، فمفيش حد نكلّمه."
                    : "This case has no patient attached, so there is nobody to call."}
              </p>
              <div className="flex items-center gap-2 mt-3 flex-wrap">
                {arrived.patientId && (
                  <button
                    onClick={() => {
                      const id = arrived.patientId;
                      setArrived(null);
                      router.push(`/patients/${id}`);
                    }}
                    className="px-4 py-2 rounded-xl bg-white text-slate-900 text-[11px] font-black uppercase tracking-wide hover:bg-slate-200 transition-colors"
                  >
                    {isAr ? "افتح ملف المريض" : "Open the patient"}
                  </button>
                )}
                {arrived.patientPhone && (
                  <a
                    href={`tel:${arrived.patientPhone}`}
                    onClick={() => setArrived(null)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-[11px] font-black uppercase tracking-wide hover:bg-emerald-700 transition-colors"
                  >
                    {isAr ? "اتصل" : "Call"}
                  </a>
                )}
                <button
                  onClick={() => setArrived(null)}
                  className="px-3 py-2 rounded-xl text-[11px] font-black uppercase tracking-wide text-slate-400 hover:text-white transition-colors"
                >
                  {isAr ? "بعدين" : "Later"}
                </button>
              </div>
            </div>
            <button
              onClick={() => setArrived(null)}
              className="p-1 text-slate-500 hover:text-white transition-colors shrink-0"
              aria-label={isAr ? "إغلاق" : "Dismiss"}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      <LabDriverDialog
        open={driverOpen}
        onClose={() => setDriverOpen(false)}
        cases={branchScoped}
        labs={labs}
        today={today}
        onReceive={receiveMany}
        onSendDrafts={sendDrafts}
      />

      <LabRemakeModal
        open={Boolean(remaking)}
        labCase={remaking}
        onClose={() => setRemaking(null)}
        onConfirm={confirmRemake}
      />

      <LabCaseModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        existing={editing}
        labs={labs}
        branches={branches}
        defaultBranchId={activeBranchId && activeBranchId !== "__all__" ? activeBranchId : ""}
        currentUserName={user?.name}
        onSaved={() => setModalOpen(false)}
      />
    </PermissionGuard>
  );
}

// ---------------------------------------------------------------------------

function Tile({
  label,
  sub,
  value,
  tone,
  icon,
  onClick,
}: {
  label: string;
  sub: string;
  value: number;
  tone: "rose" | "amber" | "emerald" | "sky" | "slate";
  icon: React.ReactNode;
  onClick?: () => void;
}) {
  const tones: Record<string, { chip: string; text: string }> = {
    rose: { chip: "bg-rose-50 text-rose-600", text: "text-rose-600" },
    amber: { chip: "bg-amber-50 text-amber-600", text: "text-amber-600" },
    emerald: { chip: "bg-emerald-50 text-emerald-600", text: "text-emerald-600" },
    sky: { chip: "bg-sky-50 text-sky-600", text: "text-sky-600" },
    slate: { chip: "bg-surface-muted text-slate-400", text: "text-slate-400" },
  };
  const t = tones[tone];
  const Wrapper = onClick ? "button" : "div";
  return (
    <Wrapper
      {...(onClick ? { onClick, type: "button" as const } : {})}
      className={`min-w-0 rounded-2xl xl:rounded-3xl bg-surface border border-slate-200/80 p-4 sm:p-5 xl:p-6 shadow-sm flex flex-col justify-between sm:min-h-[120px] ring-1 ring-slate-100 text-start ${
        onClick ? "hover:border-line-strong transition-colors" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-black text-slate-400 uppercase tracking-wider">{label}</p>
          <p className="text-xs text-ink-muted mt-1 font-medium">{sub}</p>
        </div>
        <div className={`max-sm:hidden w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${t.chip}`}>{icon}</div>
      </div>
      <p className={`text-2xl xl:text-3xl font-black tabular-nums mt-2 sm:mt-4 ${t.text}`}>{value}</p>
    </Wrapper>
  );
}

function CaseRow({
  labCase,
  today,
  language,
  busy,
  onPrint,
  onWhatsApp,
  onEdit,
  onAdvance,
  onRemake,
}: {
  labCase: LabCase;
  today: string;
  language: "en" | "ar";
  busy: boolean;
  onPrint: () => void;
  onWhatsApp: () => void;
  onEdit: () => void;
  onAdvance: (next: LabCaseStatus) => void;
  onRemake: () => void;
}) {
  const isAr = language === "ar";
  const status = statusFor(labCase.status);
  const due = dueStateFor(labCase, today);
  const dueDays = labCase.dueDate
    ? Math.abs(Math.round((Date.parse(`${labCase.dueDate}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 86_400_000))
    : 0;
  // A desk order has no lab yet: it is completed and sent from the case window, never by a quick move.
  const moves = labCase.status === "requested" ? [] : nextStatuses(labCase.status, labCase.needsTryIn);
  const changeAsked = pendingChangeRequests(labCase).length > 0;

  // Kept as parts and isolated one by one when drawn: an English description beside Arabic text and
  // Palmer brackets otherwise reorders itself in an Arabic row.
  const workParts = [
    workTypeLabel(labCase.workType, language),
    labCase.workDescription,
    // Palmer, not FDI: the board is read by the same people who read the printed order.
    formatPalmer(labCase.teeth),
  ].filter(Boolean) as string[];

  return (
    <div className="flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-4 p-4 hover:bg-slate-50/60 transition-colors">
      {/* Code */}
      <div className="lg:w-32 shrink-0">
        <p className="text-sm font-black text-ink tabular-nums tracking-tight" dir="ltr">
          {labCase.code}
        </p>
        <p className="text-[11px] font-bold text-slate-400 mt-0.5">{labCase.labName || "—"}</p>
      </div>

      {/* Who and what */}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold text-slate-700 truncate">
          {labCase.patientName || (isAr ? "بدون مريض" : "No patient")}
        </p>
        <p className="text-xs font-semibold text-slate-400 truncate mt-0.5">
          {workParts.map((part, i) => (
            <span key={i}>
              {i > 0 && " · "}
              <bdi>{part}</bdi>
            </span>
          ))}
        </p>
      </div>

      {/* State */}
      <div className="flex items-center gap-2 flex-wrap lg:w-64 shrink-0">
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black uppercase tracking-wide ${status.pill}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
          {isAr ? status.ar : status.en}
        </span>
        {due !== "none" && due !== "on_time" && (
          <span className={`px-2.5 py-1 rounded-lg text-[11px] font-black uppercase tracking-wide border ${DUE_STYLE[due].pill}`}>
            {isAr ? DUE_STYLE[due].ar(dueDays) : DUE_STYLE[due].en(dueDays)}
          </span>
        )}
        {due === "on_time" && labCase.dueDate && (
          <span className="text-[11px] font-bold text-slate-400 tabular-nums" dir="ltr">
            {labCase.dueDate}
          </span>
        )}
        {changeAsked && (
          <span className="px-2.5 py-1 rounded-lg text-[11px] font-black border border-amber-200 bg-amber-50 text-amber-800">
            {isAr ? "طلب تعديل" : "Change asked"}
          </span>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1 shrink-0 flex-wrap">
        {busy ? (
          <Loader2 size={16} className="text-slate-400 animate-spin mx-3" />
        ) : (
          <>
            {labCase.status === "requested" && (
              <button
                onClick={onEdit}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 text-white text-[11px] font-black uppercase tracking-wide transition-colors"
              >
                <ChevronRight size={13} className={isAr ? "rotate-180" : ""} />
                {isAr ? "كمّل وابعت" : "Complete and send"}
              </button>
            )}
            {moves.slice(0, 2).map((next) => (
              <button
                key={next}
                onClick={() => onAdvance(next)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-700 text-[11px] font-black uppercase tracking-wide transition-colors"
              >
                {next === "back" ? <Check size={13} /> : <ChevronRight size={13} className={isAr ? "rotate-180" : ""} />}
                {statusLabel(next, language)}
              </button>
            ))}
            <button
              onClick={onPrint}
              className="p-2 text-slate-400 hover:text-sky-600 hover:bg-sky-50 rounded-lg transition-colors"
              aria-label={isAr ? "طباعة الأمر" : "Print the order"}
              title={isAr ? "طباعة الأمر" : "Print the order"}
            >
              <Printer size={16} />
            </button>
            <button
              onClick={onWhatsApp}
              className="p-2 text-ink-muted hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
              aria-label={isAr ? "ابعت للمعمل على واتساب" : "Send to the lab on WhatsApp"}
              title={isAr ? "ابعت للمعمل على واتساب" : "Send to the lab on WhatsApp"}
            >
              <MessageCircle size={16} />
            </button>
            <button
              onClick={onEdit}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-surface-muted rounded-lg transition-colors"
              aria-label={isAr ? "تعديل" : "Edit"}
              title={isAr ? "تعديل" : "Edit"}
            >
              <Pencil size={16} />
            </button>
            {!statusFor(labCase.status).closed && labCase.status !== "draft" && labCase.status !== "requested" && (
              <button
                onClick={onRemake}
                className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                aria-label={isAr ? "إعادة عمل" : "Remake"}
                title={isAr ? "إعادة عمل" : "Remake"}
              >
                <RotateCcw size={16} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Sold as an add-on: the page renders only once the clinic's subscription says so. */
export default function LabTrackingPageGated() {
  return (
    <FeatureGate feature="lab">
      <LabTrackingPage />
    </FeatureGate>
  );
}
