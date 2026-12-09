"use client";

/**
 * The owner's plan builder on the Treatment Plan tab (dentist web part 7).
 *
 * PLANS row → OPTIONS row → the tooth chart and the plan summary → the sheet. Only plans saved with
 * `planVersion: 2` open here; old plans stay in the old list underneath, untouched.
 *
 * Saves are explicit ("Save plan"), like the old editor: one write per press, so an autosave can
 * never replay a stale copy over somebody else's edit. Each save writes the v2 fields AND the old
 * shape (lib/plansV2 `planWritePayload`), so Reports, the marketing audience, print / PDF / WhatsApp
 * and the AI translation read a v2 plan as they read any plan.
 *
 * No money moves in this part: nothing is charged, started, completed or billed.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addDoc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { Download, Loader2, MessageCircle, Printer, Save, Trash2 } from "lucide-react";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useAuth } from "@/context/AuthContext";
import { useUI } from "@/context/UIContext";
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
  doneWords,
  hasUndefined,
  isLiveLine,
  planSummary,
  planWritePayload,
  shownOption,
  toPlanV2,
  type Lang,
  type PlanStatusV2,
  type PlanV2,
} from "@/lib/plansV2";
import {
  chooseOption,
  closeDropdown,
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
import PlanSheet, { type PayerChoice, type Person } from "./PlanSheet";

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
  const { showToast, confirm } = useUI();
  const { priceLists, payers } = usePricingPolicy();
  const numbering = useToothNumbering();

  const [openId, setOpenId] = useState<string | null>(null);
  const [st, setSt] = useState<BuilderState | null>(null);
  const [listId, setListId] = useState("");
  const [saving, setSaving] = useState(false);
  const [notes, setNotes] = useState<TreatmentSourceNote[]>([]);
  const [staff, setStaff] = useState<Array<Record<string, unknown> & { id: string }>>([]);

  const sorted = useMemo(() => docs.slice().sort((a, b) => createdMs(b.data) - createdMs(a.data)), [docs]);
  const openDoc = openId && openId !== NEW_ID ? sorted.find((d) => d.id === openId) || null : null;

  // Done work for the chart: the patient's clinical notes, read live (nothing is written).
  useEffect(() => {
    if (!patientId) return;
    const q = query(getClinicCollection("clinical_notes"), where("patientId", "==", patientId));
    return onSnapshot(
      q,
      (snap) => setNotes(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TreatmentSourceNote, "id">) }))),
      () => setNotes([]),
    );
  }, [patientId]);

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

  const save = async () => {
    if (!st || saving) return;
    const plan: PlanV2 = { ...st.plan, title: st.plan.title.trim() || (ar ? "خطة علاج" : "Treatment plan") };
    if (!plan.options.some((o) => o.lines.some(isLiveLine))) {
      showToast(ar ? "ضيف علاج واحد على الأقل" : "Add at least one treatment", "error");
      return;
    }
    const fields = {
      ...planWritePayload(plan, openDoc?.data.status),
      currency,
      priceListId: listId,
      ...payerStamp(payers, payerForPriceList(payers, listId).id),
    };
    if (hasUndefined(fields)) {
      showToast(ar ? "في خانة فاضية غلط — مقدرناش نحفظ" : "Something in the plan is blank — not saved", "error");
      return;
    }
    setSaving(true);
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
        setSt((s) => (s ? savedAs(s, plan) : s));
        setOpenId(ref.id);
        await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Treatment Plan Created", `Created treatment plan "${plan.title}" for ${patient?.name || patientId}`);
      } else if (openDoc) {
        await updateDoc(getClinicDoc("treatment_plans", openDoc.id), { ...fields, updatedAt: serverTimestamp() });
        setSt((s) => (s ? savedAs(s, plan) : s));
        await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Treatment Plan Updated", `Updated treatment plan "${plan.title}" for ${patient?.name || patientId}`);
      }
      showToast(ar ? "تم حفظ الخطة" : "Plan saved", "success");
    } catch (e) {
      console.error(e);
      showToast(ar ? "فشل حفظ الخطة" : "Failed to save the plan", "error");
    } finally {
      setSaving(false);
    }
  };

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
      return { id: d.id, name, sub: [date(d.data), doneWords(p, lang)].filter(Boolean).join(" · ") + extra, status: p.planStatus, unsaved: d.id === openId && !!st?.dirty };
    });
    if (openId === NEW_ID && st) {
      out.unshift({ id: NEW_ID, name: st.plan.title || (ar ? "خطة جديدة" : "New plan"), sub: ar ? "النهارده" : "Today", status: st.plan.planStatus, unsaved: true });
    }
    return out;
  }, [sorted, openId, st, ar, lang]);

  const option = st ? currentOption(st) : null;
  const schedule = useMemo(() => (option && st ? buildSchedule(option, st.plan.dentistId) : []), [option, st]);
  const lineById = useMemo(() => new Map((option?.lines || []).map((l) => [l.id, l])), [option]);

  const treatments = useMemo(() => {
    const categoryById = new Map(services.map((s) => [String(s.id), s.category]));
    const cat = (id: string) => categoryById.get(id) || undefined;
    const done = treatmentsByTooth(notes, cat, (n) => suggestCategory(n));
    // Planned: the open plan's open option only (owner, round 5). Done work comes from every plan.
    const mine = (option?.lines || []).filter(isLiveLine);
    return mergeTreatments(done, plannedFromPlanLines(mine, cat, (n) => suggestCategory(n)));
  }, [notes, services, option]);

  const payerChoices: PayerChoice[] = useMemo(
    () =>
      payers
        .filter((p) => p.active)
        .map((p) => ({ id: p.id, name: (ar && p.nameAr) || p.name, priceListId: p.priceListId || "", allowed: !needsApproval(p) })),
    [payers, ar],
  );

  const dentistName = (id: string) => (id && dentists.find((d) => d.id === id)?.name) || st?.plan.dentistName || "";

  if (!st || !option) {
    return (
      <div className="space-y-4" dir={isRTL ? "rtl" : "ltr"}>
        <PlansRow cards={cards} openId={openId} onOpen={(id) => { const d = sorted.find((x) => x.id === id); if (d) openPlan(d); }} onNew={startNew} lang={lang} />
      </div>
    );
  }

  const { draft } = visibleLines(st);
  const selLine = st.sel ? option.lines.find((l) => l.id === st.sel) : null;
  const picked = st.ft.length ? st.ft : selLine ? selLine.teeth : [];
  const hint = draft && !isLiveLine(draft)
    ? ar ? "دوس على أسنان تانية لو محتاج، وبعدين اختار العلاج" : "Tap more teeth if needed, then pick the treatment"
    : st.ft.length
      ? ar ? `بيعرض ${st.ft.map(ctx.toothLabel).join(" ")} بس · دوس عليها تاني عشان تشوف كله` : `Showing ${st.ft.map(ctx.toothLabel).join(" ")} only · tap them again to show everything`
      : selLine && isLiveLine(selLine)
        ? `${lineName(selLine, ctx)} · ${ar ? "متعلّم" : "highlighted"}`
        : ar ? "دوس على سنة عشان تضيف لها علاج" : "Tap a tooth to add a treatment for it";
  const mouthChips = option.lines.filter((l) => isLiveLine(l) && l.teeth.length === 0).map((l) => lineName(l, ctx));
  const saved = openId !== NEW_ID && !st.dirty;
  const busy = busyPlanId === openId;
  const savedTip = saved ? undefined : ar ? "احفظ الأول" : "Save first";
  // Built when the button is pressed, from the option on screen.
  const viewed = () => printCopy(st.plan, option.id, services, openDoc?.data.status);
  const btn = "flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-bold text-ink-body transition-colors hover:bg-surface-subtle disabled:opacity-40";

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

      {/* The open plan: name, status, the plan's dentist, and the plan's buttons. */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
        <input
          value={st.plan.title}
          onChange={(e) => act((s) => setPlan(s, { title: e.target.value }))}
          placeholder={ar ? "اسم الخطة (مثلاً: زرعة للسنة الناقصة)" : "Plan name (e.g. Implant for the missing tooth)"}
          aria-label={ar ? "اسم الخطة" : "Plan name"}
          className="min-w-[220px] flex-1 border-b-[1.5px] border-dashed border-line-strong bg-transparent px-1 py-1 text-[17px] font-black text-ink outline-none placeholder:text-ink-faint focus:border-ink-slab"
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
        <span className="flex-1" />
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
        <button
          type="button"
          onClick={save}
          disabled={saving || (!st.dirty && openId !== NEW_ID)}
          className="flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-ink-on-accent shadow-sm transition-colors hover:bg-accent-strong disabled:opacity-50"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} aria-hidden />}
          {st.dirty || openId === NEW_ID ? (ar ? "احفظ الخطة" : "Save plan") : ar ? "محفوظة" : "Saved"}
        </button>
      </div>

      <OptionsRow
        options={st.plan.options}
        openId={option.id}
        chosenId={st.plan.chosenOptionId}
        onOpen={(id) => act((s) => setOptionView(s, id))}
        onNew={() => act((s) => newOption(s, lang))}
        onRename={(name) => act((s) => renameOption(s, name))}
        onChoose={() => act((s) => chooseOption(s, option.id, lang))}
        summaryFor={(o) => planSummary(o, lang)}
        lang={lang}
      />

      {/* A tap outside an open list closes it; the chart sits above so teeth can still be tapped. */}
      {st.dd && <div className="fixed inset-0 z-[40]" aria-hidden onClick={() => act((s) => closeDropdown(s, ctx))} />}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <PlanChart
          treatments={treatments}
          picked={picked}
          onTap={(t) => act((s) => tapTooth(s, t, ctx))}
          hint={hint}
          hintStrong={!!draft && !isLiveLine(draft)}
          mouthChips={mouthChips}
          lang={lang}
        />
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
      />
    </div>
  );
}
