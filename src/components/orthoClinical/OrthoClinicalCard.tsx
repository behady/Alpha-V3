"use client";

/**
 * The clinical side of the patient file's Ortho tab: start the case, or see at a glance how far
 * it has got and go back into it. The money side (instalments) is the card under this one and
 * knows nothing about this.
 *
 * The cases are read through /api/ortho/clinical like everything else about them, once per visit
 * to the tab: the work itself happens on the case's own page.
 */

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Loader2, Plus, RefreshCw, ScanFace } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { permissionsInClinic } from "@/lib/permissions";
import { listOrthoCases, mayOpenOrthoClinical, orthoErrorText, startOrthoCase } from "@/lib/orthoClinical/client";
import type { OrthoClinicalCase, OrthoStep } from "@/lib/orthoClinical/types";
import { NBSP, ORTHO_SURFACE } from "@/components/ortho/orthoUi";
import { ORTHO_STEPS, StepMarkDot, orthoStepMarks, type OrthoStepMark } from "./StepBar";

type Load = { status: "loading" } | { status: "failed"; error: unknown } | { status: "ready"; cases: OrthoClinicalCase[] };

const PRIMARY = "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink disabled:opacity-50 sm:w-auto";
const SECONDARY = "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-[15px] font-bold text-ink-strong hover:bg-surface-muted disabled:opacity-50 sm:w-auto";

function fmtStamp(ms: number, ar: boolean): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms)
    .toLocaleDateString(ar ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", year: "numeric" })
    .replace(/ /g, NBSP);
}

const caseHref = (patientId: string, caseId: string) => `/patients/${encodeURIComponent(patientId)}/ortho/${encodeURIComponent(caseId)}`;

/** The few words beside a step's name: what is there, not just that something is. */
function stepDetail(c: OrthoClinicalCase, step: OrthoStep, mark: OrthoStepMark, ar: boolean): ReactNode {
  if (step === 1) {
    if (mark === "filled") return ar ? "اتعمل Tracing" : "Traced";
    if (mark === "skipped") return ar ? "اتأجّل" : "Skipped";
    return c.ceph?.image ? (ar ? "الأشعة موجودة، من غير Tracing" : "Film added, not traced") : ar ? "لسه" : "Not yet";
  }
  if (step === 2) {
    const n = (c.photos || []).length;
    if (n === 0) return ar ? "لسه" : "Not yet";
    if (!ar) return <><bdi dir="ltr">{n}</bdi> {n === 1 ? "photo" : "photos"}</>;
    // Arabic counts its nouns four ways; one and two have their own words.
    if (n === 1) return "صورة واحدة";
    if (n === 2) return "صورتين";
    return <><bdi dir="ltr">{n}</bdi> {n <= 10 ? "صور" : "صورة"}</>;
  }
  return mark === "filled" ? (ar ? "مكتوب" : "Written") : ar ? "لسه" : "Not yet";
}

export default function OrthoClinicalCard({ patientId, patientName }: { patientId: string; patientName: string }) {
  const router = useRouter();
  const { language } = useLanguage();
  const ar = language === "ar";
  const { user } = useAuth();
  const { clinicId, role, isAdmin, isReadOnly } = useClinic();

  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<unknown>(null);

  // The same tests the routes apply, with this clinic's own role and permissions: no point showing
  // the card to someone they will refuse, or Start to someone who may only look.
  const permissions = permissionsInClinic(user, clinicId);
  const mayOpen = mayOpenOrthoClinical({ isAdmin, role, permissions });
  const canEdit = !isReadOnly && (isAdmin || listHoldsPermission(permissions, "clinical.edit"));

  useEffect(() => {
    if (!clinicId || !patientId || !mayOpen) return;
    let on = true;
    listOrthoCases(clinicId, patientId).then(
      (cases) => {
        if (on) setLoad({ status: "ready", cases: Array.isArray(cases) ? cases : [] });
      },
      (error: unknown) => {
        if (on) setLoad({ status: "failed", error });
      },
    );
    return () => {
      on = false;
    };
  }, [clinicId, patientId, attempt, mayOpen]);

  const start = async () => {
    if (!clinicId || starting) return;
    setStarting(true);
    setStartError(null);
    try {
      const made = await startOrthoCase(clinicId, patientId);
      router.push(caseHref(patientId, made.id));
    } catch (error) {
      setStartError(error);
    } finally {
      // Freed even on success: coming back to this tab must not find the button stuck. A second
      // tap meanwhile is harmless, the server answers the same open case.
      setStarting(false);
    }
  };

  const title = ar ? "الحالة الإكلينيكية" : "Clinical case";
  const label = patientName ? `${title} · ${patientName}` : title;
  const Forward = ar ? ArrowLeft : ArrowRight;

  const startButton = (isNew: boolean, primary: boolean) => (
    <button type="button" onClick={start} disabled={starting} className={primary ? PRIMARY : SECONDARY}>
      {starting ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
      {isNew ? (ar ? "ابدأ حالة جديدة" : "Start a new case") : ar ? "ابدأ الحالة الإكلينيكية" : "Start clinical case"}
    </button>
  );
  const startProblem = startError !== null && (
    <p role="alert" className="mt-3 text-sm font-bold text-danger">{orthoErrorText(startError, ar)}</p>
  );

  // The patient file decides who sees this tab from the person's general permissions. In this
  // clinic they may hold less; the routes would only answer "no access", so there is nothing to show.
  if (!mayOpen) return null;

  if (load.status === "loading") {
    return (
      <section aria-label={label} aria-busy className="flex min-h-28 items-center justify-center rounded-2xl border border-line bg-surface">
        <Loader2 className="animate-spin text-ink-muted" size={24} />
      </section>
    );
  }

  // Not "no case": a Start button here could open a second case for a patient who has one.
  if (load.status === "failed") {
    return (
      <section aria-label={label} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-4">
        <div className="min-w-0">
          <h3 className="text-[15px] font-black text-ink">{title}</h3>
          <p className="mt-0.5 text-sm text-ink-body">{orthoErrorText(load.error, ar)}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setLoad({ status: "loading" });
            setAttempt((n) => n + 1);
          }}
          className={SECONDARY}
        >
          <RefreshCw size={17} />
          {ar ? "جرّب تاني" : "Retry"}
        </button>
      </section>
    );
  }

  // The server sends them newest first. The open one is the one being worked on; there is at most one.
  const current = load.cases.find((c) => c.status === "open") || load.cases[0] || null;

  if (!current) {
    return (
      <section aria-label={label} className="rounded-2xl border border-dashed border-line-strong bg-surface-subtle px-6 py-10 text-center">
        <ScanFace size={32} className="mx-auto mb-3 text-ink-faint" />
        <h3 className="text-lg font-black text-ink">{title}</h3>
        <p className="mx-auto mt-1 max-w-md text-sm text-ink-body">
          {ar
            ? "تحليل الـ Ceph، صور الحالة، التشخيص وخطة العلاج في مكان واحد."
            : "The ceph analysis, the clinical photos, the diagnosis and the treatment plan, in one place."}
        </p>
        {canEdit ? (
          <div className="mt-5">{startButton(false, true)}</div>
        ) : (
          <p className="mt-4 text-sm text-ink-muted">
            {isReadOnly
              ? ar ? "العيادة للقراءة بس دلوقتي." : "The clinic is read-only for now."
              : ar ? "البدء محتاج صلاحية تعديل السجل الإكلينيكي." : "Starting one needs the permission to edit clinical records."}
          </p>
        )}
        {startProblem}
      </section>
    );
  }

  const open = current.status === "open";
  const marks = orthoStepMarks(current);
  const updated = fmtStamp(current.updatedAtMs, ar);
  const others = load.cases.filter((c) => c.id !== current.id);

  return (
    <div className="space-y-3">
      <section aria-label={label} className={`rounded-[1.5rem] p-5 md:p-6 ${ORTHO_SURFACE}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xl font-black text-ink">{title}</h3>
          <span className={`rounded-full px-3 py-1 text-sm font-bold ${open ? "bg-ok-tint text-ok" : "bg-surface-muted text-ink-body"}`}>
            {open ? (ar ? "مفتوحة" : "Open") : ar ? "خلصت" : "Finished"}
          </span>
        </div>
        {(updated || current.updatedByName) && (
          <p className="mt-1 text-sm text-ink-body">
            {updated && (
              <span className="whitespace-nowrap">
                {ar ? "آخر تعديل" : "Last updated"} {updated}
              </span>
            )}
            {updated && current.updatedByName && " · "}
            {current.updatedByName && <span className="break-words">{current.updatedByName}</span>}
          </p>
        )}

        <ul className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {ORTHO_STEPS.map(({ step, en, ar: arLabel }) => (
            <li key={step} className="flex min-w-0 items-center gap-3 rounded-xl border border-ortho-line bg-surface px-3.5 py-3">
              <StepMarkDot mark={marks[step]} n={step} large />
              <span className="min-w-0">
                <span className="block text-[15px] font-bold leading-tight text-ink">{ar ? arLabel : en}</span>
                <span className="block truncate text-sm text-ink-body">{stepDetail(current, step, marks[step], ar)}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Link href={caseHref(patientId, current.id)} className={PRIMARY}>
            {open && canEdit ? (ar ? "كمّل الحالة" : "Continue") : ar ? "افتح الحالة" : "Open"}
            <Forward size={18} />
          </Link>
          {/* A finished case can be followed by another (a second phase, a retreatment). */}
          {!open && canEdit && startButton(true, false)}
        </div>
        {startProblem}
      </section>

      {others.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {others.map((c) => (
            <li key={c.id}>
              <Link href={caseHref(patientId, c.id)} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-[15px] hover:bg-surface-muted">
                <span className="min-w-0 truncate font-bold text-ink-strong">
                  {c.status === "open" ? (ar ? "حالة مفتوحة" : "Open case") : ar ? "حالة خلصت" : "Finished case"}
                  {fmtStamp(c.updatedAtMs, ar) && <span className="font-normal text-ink-body"> · {fmtStamp(c.updatedAtMs, ar)}</span>}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-ink-body">
                  {ar ? "افتح" : "Open"}
                  <Forward size={16} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
