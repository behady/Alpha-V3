"use client";

/**
 * The ortho clinical case on screen: it loads the case, owns it, and is the only thing that saves.
 *
 * The four steps (ceph, photos, diagnosis, plan) are handed the case and three verbs: `save`,
 * `onCase` and `goTo`. A step never talks to the server about the case itself, so there is one
 * place where two saves could race, and that place sends them one at a time.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, ArrowRight, Eye, Loader2, RefreshCw, SearchX } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { permissionsInClinic } from "@/lib/permissions";
import { OrthoClinicalError, getOrthoCase, orthoErrorText, saveOrthoCase, setOrthoCaseStatus } from "@/lib/orthoClinical/client";
import type { OrthoCasePatch, OrthoClinicalCase, OrthoPhoto, OrthoStep } from "@/lib/orthoClinical/types";
import StepBar, { orthoStepMarks, type OrthoSaveState } from "./StepBar";

function StepLoading() {
  return (
    <div className="flex justify-center py-20">
      <Loader2 className="animate-spin text-ink-muted" size={28} />
    </div>
  );
}

// Each step arrives when it is opened: the ceph step carries the film viewer and the maths, and a
// dentist who came to dictate a plan should not wait for it.
const CephStep = dynamic(() => import("./CephStep"), { ssr: false, loading: StepLoading });
const PhotosStep = dynamic(() => import("./PhotosStep"), { ssr: false, loading: StepLoading });
const NoteStep = dynamic(() => import("./NoteStep"), { ssr: false, loading: StepLoading });
const CaseDoneView = dynamic(() => import("./CaseDoneView"), { ssr: false, loading: StepLoading });

// --- pure helpers ------------------------------------------------------------------------------

function withoutUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** A key set to `undefined` means "not mentioned"; left in, it would wipe an earlier change when two patches are joined. */
function tidyPatch(patch: OrthoCasePatch): OrthoCasePatch {
  const out = withoutUndefined(patch);
  if (out.ceph) out.ceph = withoutUndefined(out.ceph);
  if (out.diagnosis) out.diagnosis = withoutUndefined(out.diagnosis);
  if (out.plan) out.plan = withoutUndefined(out.plan);
  return out;
}

/** Two changes as one request, the later one winning key by key. */
function mergePatches(a: OrthoCasePatch, b: OrthoCasePatch): OrthoCasePatch {
  const out: OrthoCasePatch = { ...a, ...b };
  if (a.ceph && b.ceph) out.ceph = { ...a.ceph, ...b.ceph };
  if (a.diagnosis && b.diagnosis) out.diagnosis = { ...a.diagnosis, ...b.diagnosis };
  if (a.plan && b.plan) out.plan = { ...a.plan, ...b.plan };
  return out;
}

/**
 * The case as it will look once `patch` is saved, so the screen answers the dentist's finger
 * without waiting for the server. Photos are only shown early when every one already has its
 * link; otherwise the server's answer brings them.
 */
function previewPatch(c: OrthoClinicalCase, patch: OrthoCasePatch): OrthoClinicalCase {
  let next = c;
  if (patch.step) next = { ...next, step: patch.step };
  if (patch.ceph) next = { ...next, ceph: { ...next.ceph, ...patch.ceph } };
  if (patch.diagnosis) next = { ...next, diagnosis: { ...next.diagnosis, ...patch.diagnosis } };
  if (patch.plan) next = { ...next, plan: { ...next.plan, ...patch.plan } };
  if (patch.photos) {
    const known = new Map((c.photos || []).map((p) => [p.id, p]));
    const photos: OrthoPhoto[] = [];
    let complete = true;
    for (const p of patch.photos) {
      const old = known.get(p.id);
      const url = p.url || old?.url || "";
      if (!url) {
        complete = false;
        break;
      }
      photos.push({
        id: p.id,
        slot: p.slot,
        url,
        path: p.path ?? old?.path ?? "",
        mediaId: p.mediaId ?? old?.mediaId ?? null,
        addedAtMs: p.addedAtMs ?? old?.addedAtMs ?? c.updatedAtMs,
      });
    }
    if (complete) next = { ...next, photos };
  }
  return next;
}

/**
 * Did the server look at the change and say no (as opposed to never getting it)? A refused change
 * is dropped; one the network lost is kept and sent again.
 */
function wasRefused(error: unknown): boolean {
  if (!(error instanceof OrthoClinicalError)) return false;
  const s = error.status;
  return s >= 400 && s < 500 && s !== 401 && s !== 408 && s !== 429;
}

// --- end pure helpers --------------------------------------------------------------------------

/** Bring the top of the workspace back under the bar, but only when the dentist had scrolled past it. */
function scrollToTop(root: HTMLElement | null): void {
  if (root && root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: "start" });
}

type Waiter = (saved: OrthoClinicalCase | null) => void;
type LoadError = { error: unknown; notFound: boolean };

export default function OrthoWorkspace({
  patientId,
  caseId,
  onPatientName,
}: {
  patientId: string;
  caseId: string;
  /** The page's title is the patient's name, and the case is what knows it. */
  onPatientName?: (name: string) => void;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const { user } = useAuth();
  const { clinicId, isAdmin, isReadOnly } = useClinic();
  const { showToast } = useUI();

  const [orthoCase, setOrthoCase] = useState<OrthoClinicalCase | null>(null);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The step on screen. Null until the dentist moves: then the case's own last step shows. */
  const [view, setView] = useState<OrthoStep | null>(null);
  const [saveState, setSaveState] = useState<OrthoSaveState>("idle");
  const [statusBusy, setStatusBusy] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  /** The last case the server answered. The screen is this plus whatever is still on its way. */
  const confirmed = useRef<OrthoClinicalCase | null>(null);
  /** Changes waiting for the request in flight to come back, already joined into one. */
  const queued = useRef<{ patch: OrthoCasePatch; waiters: Waiter[] } | null>(null);
  const flying = useRef<OrthoCasePatch | null>(null);
  /** A change the network dropped. It rides with the next save, or with Retry. */
  const held = useRef<OrthoCasePatch | null>(null);
  const pumping = useRef<Promise<void> | null>(null);
  const statusLock = useRef(false);
  const savedTimer = useRef<number | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    };
  }, []);

  /** The screen is always the last answered case plus every change still on its way, oldest first. */
  const redraw = useCallback(() => {
    if (!alive.current || !confirmed.current) return;
    let shown = confirmed.current;
    for (const waiting of [held.current, flying.current, queued.current?.patch]) {
      if (waiting) shown = previewPatch(shown, waiting);
    }
    setOrthoCase(shown);
  }, []);

  /**
   * Take a case a route answered. An answer older than the one already held never replaces it: a
   * slow save can come back after the tracing that was started later, and must not undo it.
   * The screen is redrawn either way, because the change that answer carried has now landed.
   */
  const accept = useCallback(
    (next: OrthoClinicalCase) => {
      if (!confirmed.current || next.updatedAtMs >= confirmed.current.updatedAtMs) confirmed.current = next;
      redraw();
    },
    [redraw],
  );

  useEffect(() => {
    if (!clinicId || !caseId || !patientId) return;
    let on = true;
    getOrthoCase(clinicId, caseId).then(
      (loaded) => {
        if (!on) return;
        // A case reached through another patient's link is treated as not there at all.
        if (loaded.patientId !== patientId) {
          setLoadError({ error: null, notFound: true });
          return;
        }
        setLoadError(null);
        accept(loaded);
        onPatientName?.(loaded.patientName);
      },
      (error: unknown) => {
        // A failed refresh of a case already on screen is not worth replacing it with an error page.
        if (!on || confirmed.current) return;
        const notFound = error instanceof OrthoClinicalError && (error.status === 404 || error.reason === "not_found");
        setLoadError({ error, notFound });
      },
    );
    return () => {
      on = false;
    };
  }, [clinicId, caseId, patientId, attempt, accept, onPatientName]);

  /** Sends what is waiting, one request at a time, until nothing is. Never rejects. */
  const pump = useCallback((): Promise<void> => {
    if (pumping.current) return pumping.current;
    if (!clinicId) return Promise.resolve();
    const run = async () => {
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
      if (alive.current) setSaveState("saving");
      let lastSaved = false;
      while (queued.current) {
        const job = queued.current;
        queued.current = null;
        const patch = held.current ? mergePatches(held.current, job.patch) : job.patch;
        held.current = null;
        if (Object.keys(patch).length === 0) {
          job.waiters.forEach((w) => w(confirmed.current));
          continue;
        }
        flying.current = patch;
        let saved: OrthoClinicalCase | null = null;
        let failure: unknown = null;
        try {
          saved = await saveOrthoCase(clinicId, caseId, patch);
        } catch (error) {
          failure = error ?? new Error("save failed");
        }
        flying.current = null;
        if (saved) {
          lastSaved = true;
          accept(saved);
        } else {
          lastSaved = false;
          if (wasRefused(failure)) {
            // Show what is really saved again, keeping anything changed since.
            redraw();
            // Someone else finished or removed the case meanwhile: fetch how it stands now.
            const e = failure as OrthoClinicalError;
            if (alive.current && (e.reason === "case_done" || e.status === 404)) setAttempt((n) => n + 1);
          } else {
            held.current = patch;
          }
          if (alive.current) showToast(orthoErrorText(failure, ar), "error");
        }
        job.waiters.forEach((w) => w(saved));
      }
      // Cleared here, in the same breath as the loop ending, so a save that arrives right after
      // always finds the pump stopped and starts it again.
      pumping.current = null;
      if (!alive.current) return;
      if (held.current) {
        setSaveState("failed");
      } else if (lastSaved) {
        setSaveState("saved");
        savedTimer.current = window.setTimeout(() => setSaveState((s) => (s === "saved" ? "idle" : s)), 1800);
      } else {
        setSaveState("idle");
      }
    };
    pumping.current = run();
    return pumping.current;
  }, [clinicId, caseId, accept, redraw, showToast, ar]);

  const save = useCallback(
    (patch: OrthoCasePatch) =>
      new Promise<OrthoClinicalCase | null>((resolve) => {
        if (!clinicId) {
          resolve(null);
          return;
        }
        const clean = tidyPatch(patch);
        queued.current = queued.current
          ? { patch: mergePatches(queued.current.patch, clean), waiters: [...queued.current.waiters, resolve] }
          : { patch: clean, waiters: [resolve] };
        setOrthoCase((c) => (c ? previewPatch(c, clean) : c));
        void pump();
      }),
    [clinicId, pump],
  );

  const retrySave = useCallback(() => {
    if (!held.current) return;
    if (!queued.current) queued.current = { patch: {}, waiters: [] };
    void pump();
  }, [pump]);

  const mayEdit = !isReadOnly && (isAdmin || listHoldsPermission(permissionsInClinic(user, clinicId), "clinical.edit"));
  const canEdit = mayEdit && !!orthoCase && orthoCase.status !== "done";
  const step: OrthoStep = view ?? orthoCase?.step ?? 1;

  const goTo = useCallback(
    (next: OrthoStep) => {
      setView(next);
      scrollToTop(rootRef.current);
      // Remembered on the case so reopening lands here. Someone who may only look changes nothing.
      if (canEdit && next !== step) void save({ step: next });
    },
    [canEdit, step, save],
  );

  const changeStatus = useCallback(
    async (status: "open" | "done") => {
      if (!clinicId || statusLock.current) return;
      statusLock.current = true;
      setStatusBusy(true);
      try {
        // The last words typed must reach the case before it is closed.
        while (pumping.current) await pumping.current;
        if (held.current || queued.current) {
          showToast(
            ar ? "في تعديلات لسه متحفظتش. اتأكد من النت وجرّب تاني." : "Some changes are not saved yet. Check the connection and try again.",
            "error",
          );
          return;
        }
        accept(await setOrthoCaseStatus(clinicId, caseId, status));
        scrollToTop(rootRef.current);
      } catch (error) {
        showToast(orthoErrorText(error, ar), "error");
      } finally {
        statusLock.current = false;
        if (alive.current) setStatusBusy(false);
      }
    },
    [clinicId, caseId, accept, showToast, ar],
  );

  // Closing the tab while a change is still on its way would lose it without a word.
  useEffect(() => {
    if (saveState !== "saving" && saveState !== "failed") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);

  const backHref = `/patients/${encodeURIComponent(patientId)}?tab=ortho`;
  const Back = ar ? ArrowRight : ArrowLeft;
  const backLink = (primary: boolean) => (
    <Link
      href={backHref}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-6 text-[15px] ${
        primary ? "bg-ink-slab font-black text-white hover:bg-ink" : "border border-line bg-surface font-bold text-ink-strong hover:bg-surface-muted"
      }`}
    >
      <Back size={18} />
      {ar ? "رجوع لملف المريض" : "Back to patient"}
    </Link>
  );

  if (!caseId || !patientId || loadError?.notFound) {
    return (
      <Screen
        icon={<SearchX size={30} />}
        title={ar ? "الحالة دي مش موجودة" : "This case was not found"}
        text={ar ? "ممكن تكون اتمسحت، أو اللينك مش مظبوط." : "It may have been removed, or the link is not right."}
      >
        {backLink(true)}
      </Screen>
    );
  }

  if (loadError) {
    return (
      <Screen icon={<AlertTriangle size={30} />} title={ar ? "الحالة مش راضية تفتح" : "The case could not be opened"} text={orthoErrorText(loadError.error, ar)}>
        <button
          type="button"
          onClick={() => {
            setLoadError(null);
            setAttempt((n) => n + 1);
          }}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink"
        >
          <RefreshCw size={18} />
          {ar ? "جرّب تاني" : "Try again"}
        </button>
        {backLink(false)}
      </Screen>
    );
  }

  if (!orthoCase) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6 text-center">
        <Loader2 className="animate-spin text-ink-muted" size={30} />
        <p className="text-[15px] font-bold text-ink-body">{ar ? "بنفتح الحالة…" : "Opening the case…"}</p>
      </div>
    );
  }

  if (orthoCase.status === "done") {
    return (
      <div ref={rootRef} className="mx-auto max-w-[1100px] px-4 py-4 lg:px-8 lg:py-6">
        <CaseDoneView ar={ar} orthoCase={orthoCase} canReopen={mayEdit} busy={statusBusy} onReopen={() => void changeStatus("open")} backHref={backHref} />
      </div>
    );
  }

  const stepProps = { ar, clinicId: clinicId || "", orthoCase, canEdit, onCase: accept, save, goTo };

  return (
    <div ref={rootRef} className="min-h-full">
      <StepBar ar={ar} current={step} marks={orthoStepMarks(orthoCase)} onStep={goTo} saveState={saveState} onRetry={retrySave} />
      <div className="mx-auto max-w-[1400px] px-4 py-4 lg:px-8 lg:py-6">
        {!mayEdit && (
          <p className="mb-4 flex items-start gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-sm font-bold text-ink-body">
            <Eye size={18} className="mt-0.5 shrink-0 text-ink-muted" />
            {isReadOnly
              ? ar
                ? "العيادة للقراءة بس دلوقتي: تقدر تشوف الحالة من غير ما تعدّل."
                : "The clinic is read-only for now: you can look at this case but not change it."
              : ar
                ? "تقدر تشوف الحالة، بس التعديل محتاج صلاحية تعديل السجل الإكلينيكي."
                : "You can look at this case. Changing it needs the permission to edit clinical records."}
          </p>
        )}
        {/* Keyed on the step, so the diagnosis and the plan (one component) never share what was typed. */}
        <div key={step} aria-busy={statusBusy} className={`animate-in fade-in duration-200 ${statusBusy ? "pointer-events-none opacity-60" : ""}`}>
          {step === 1 && <CephStep {...stepProps} />}
          {step === 2 && <PhotosStep {...stepProps} />}
          {step === 3 && <NoteStep {...stepProps} kind="diagnosis" />}
          {step === 4 && <NoteStep {...stepProps} kind="plan" onFinish={() => void changeStatus("done")} />}
        </div>
      </div>
    </div>
  );
}

/** A whole-page message: one icon, one sentence of what happened, and the way out. */
function Screen({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 py-10 text-center animate-in fade-in">
      <div className="grid size-16 place-items-center rounded-full bg-surface-muted text-ink-muted">{icon}</div>
      <h2 className="mt-5 text-lg font-black text-ink">{title}</h2>
      <p className="mt-2 max-w-md text-sm text-ink-body">{text}</p>
      <div className="mt-7 flex w-full max-w-sm flex-col gap-3 sm:w-auto sm:max-w-none sm:flex-row">{children}</div>
    </div>
  );
}
