"use client";

/**
 * Steps 3 and 4 of the ortho case: the diagnosis and the treatment plan. Both are the same screen.
 *
 * The dentist says or types it in his own words (Egyptian Arabic, English, or both); the AI sorts
 * those words under fixed headings and rewrites them in professional English. The result is saved
 * at once and every section stays editable by hand. New words can be added at any time: the route
 * merges them into the note that is already saved, so nothing written earlier is lost.
 *
 * The screen also works with no AI at all (plan without it, or credits used up): sections can be
 * added and typed by hand.
 */

import { useEffect, useLayoutEffect, useRef, useState, type TextareaHTMLAttributes } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Ear, Loader2, Mic, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import PhoneSheet from "@/components/shared/PhoneSheet";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { hasFeature } from "@/lib/subscriptions";
import { composeOrthoNote, OrthoClinicalError, orthoErrorText } from "@/lib/orthoClinical/client";
import {
  DIAGNOSIS_SECTION_KEYS, ORTHO_LIMITS, PLAN_SECTION_KEYS,
  type OrthoClinicalCase, type OrthoNoteKind, type OrthoNoteSection,
} from "@/lib/orthoClinical/types";
import CephQuickCard from "./CephQuickCard";
import DictationBox, { type DictationAudio } from "./DictationBox";
import type { OrthoStepProps } from "./stepProps";

export type NoteStepProps = OrthoStepProps & { kind: OrthoNoteKind; onFinish?: () => void };

/** The fixed headings. The note itself is always English; the heading follows the reader's language. */
const SECTION_LABELS: Record<string, { en: string; ar: string }> = {
  chief_complaint: { en: "Chief complaint", ar: "شكوى المريض" },
  extraoral: { en: "Extraoral examination", ar: "فحص الوش (Extraoral)" },
  intraoral: { en: "Intraoral examination", ar: "فحص الفم (Intraoral)" },
  functional: { en: "Functional findings", ar: "الوظيفة والعادات (Functional)" },
  cephalometric: { en: "Cephalometric findings", ar: "أرقام الـ Ceph" },
  skeletal: { en: "Skeletal", ar: "العظام (Skeletal)" },
  dental: { en: "Dental", ar: "الأسنان (Dental)" },
  soft_tissue: { en: "Soft tissue", ar: "Soft tissue" },
  problem_list: { en: "Problem list", ar: "قائمة المشاكل" },
  summary: { en: "Diagnostic summary", ar: "ملخص التشخيص" },
  objectives: { en: "Treatment objectives", ar: "أهداف العلاج" },
  extractions: { en: "Extractions", ar: "الخلع (Extractions)" },
  appliance: { en: "Appliance", ar: "الجهاز (Appliance)" },
  sequence: { en: "Treatment sequence", ar: "خطوات العلاج" },
  anchorage: { en: "Anchorage", ar: "Anchorage" },
  adjuncts: { en: "Adjuncts", ar: "إضافات (Adjuncts)" },
  retention: { en: "Retention", ar: "التثبيت (Retention)" },
  duration: { en: "Estimated duration", ar: "مدة العلاج" },
  notes: { en: "Notes", ar: "ملاحظات" },
};

export function orthoSectionLabel(key: string, ar: boolean): string {
  const label = SECTION_LABELS[key];
  if (!label) return key;
  return ar ? label.ar : label.en;
}

/** Written by code from the tracing, never by the AI or by hand. */
const CEPH_KEY = "cephalometric";
/** Longest typed message sent in one go; the same cap the other AI chats use. */
const MAX_TYPED = 4000;

function keysOf(kind: OrthoNoteKind): readonly string[] {
  return kind === "diagnosis" ? DIAGNOSIS_SECTION_KEYS : PLAN_SECTION_KEYS;
}

/** Known keys only, one per key, in the fixed order: the same shape the server stores. */
function tidy(kind: OrthoNoteKind, sections: OrthoNoteSection[]): OrthoNoteSection[] {
  const out: OrthoNoteSection[] = [];
  keysOf(kind).forEach((key) => {
    const found = sections.find((s) => s.key === key && typeof s.body === "string" && s.body.trim());
    if (found) out.push({ key, body: found.body.trim().slice(0, ORTHO_LIMITS.sectionBody) });
  });
  return out.slice(0, ORTHO_LIMITS.sections);
}

/** The dentist's own words, oldest first. When it outgrows the limit the oldest words go. */
function joinSource(...parts: string[]): string {
  const text = parts.map((p) => (p || "").trim()).filter(Boolean).join("\n\n");
  return text.length > ORTHO_LIMITS.source ? text.slice(text.length - ORTHO_LIMITS.source) : text;
}

function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function draftKey(caseId: string, kind: OrthoNoteKind): string {
  return `ortho-note-draft:${caseId}:${kind}`;
}

function readDraft(caseId: string, kind: OrthoNoteKind): string {
  try {
    return typeof window === "undefined" ? "" : window.sessionStorage.getItem(draftKey(caseId, kind)) || "";
  } catch {
    return "";
  }
}

function writeDraft(caseId: string, kind: OrthoNoteKind, text: string) {
  try {
    if (text) window.sessionStorage.setItem(draftKey(caseId, kind), text);
    else window.sessionStorage.removeItem(draftKey(caseId, kind));
  } catch {
    // Private mode or a full store: the draft just does not survive leaving the step.
  }
}

/** A textarea as tall as its text, so a section is read and edited whole, without a scroll inside a scroll. */
function GrowingTextarea({ value, minHeight, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; minHeight: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(minHeight, el.scrollHeight + 2)}px`;
  }, [value, minHeight]);
  return <textarea ref={ref} value={value} className={className} {...rest} />;
}

const cardCls = "rounded-2xl border border-line bg-surface p-4 md:p-6";
const primaryCls = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink active:scale-[0.99] disabled:opacity-40";
const secondaryCls = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-[15px] font-bold text-ink-strong hover:bg-surface-muted active:scale-[0.99] disabled:opacity-40";
const textareaCls = "block w-full resize-none rounded-xl border border-line-strong bg-surface px-4 py-3 text-[16px] leading-relaxed text-ink outline-none placeholder:text-ink-faint focus:border-ink focus:ring-2 focus:ring-accent/40 disabled:bg-surface-muted";

/** The plan step's look back at the diagnosis: closed by default so the plan stays the subject. */
function DiagnosisRecap({ ar, orthoCase, onOpen }: { ar: boolean; orthoCase: OrthoClinicalCase; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const sections = tidy("diagnosis", orthoCase.diagnosis.sections);
  if (sections.length === 0) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ortho-line bg-ortho-tint px-4 py-3">
        <p className="text-sm font-bold text-ink-strong">{ar ? "التشخيص لسه متكتبش." : "The diagnosis is not written yet."}</p>
        <button type="button" onClick={onOpen} className="inline-flex min-h-11 items-center rounded-xl border border-ortho-line bg-surface px-4 text-sm font-bold text-ortho hover:bg-surface-subtle">
          {ar ? "اكتب التشخيص" : "Write the diagnosis"}
        </button>
      </section>
    );
  }
  const lead = sections.find((s) => s.key === "summary") || sections.find((s) => s.key === "problem_list") || sections.find((s) => s.key !== CEPH_KEY) || sections[0];
  return (
    <section className="rounded-2xl border border-ortho-line bg-ortho-tint">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-start"
      >
        <span className="text-[15px] font-black text-ortho">{ar ? "التشخيص" : "Diagnosis"}</span>
        <span className="inline-flex items-center gap-1 text-sm font-bold text-ink-muted">
          {open ? (ar ? "اقفل" : "Hide") : (ar ? "اعرض الكل" : "Show all")}
          <ChevronDown size={18} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open ? (
        <div className="grid gap-3 border-t border-ortho-line px-4 py-3">
          {sections.map((s) => (
            <div key={s.key}>
              <p className="text-sm font-bold text-ink-muted">{orthoSectionLabel(s.key, ar)}</p>
              <p dir="ltr" className="mt-0.5 whitespace-pre-wrap break-words text-left text-[15px] leading-relaxed text-ink">{s.body}</p>
            </div>
          ))}
          <button type="button" onClick={onOpen} className="justify-self-start text-sm font-bold text-ortho underline underline-offset-4">
            {ar ? "عدّل التشخيص" : "Edit the diagnosis"}
          </button>
        </div>
      ) : (
        <p dir="ltr" className="line-clamp-2 whitespace-pre-wrap break-words px-4 pb-3 text-left text-[15px] leading-relaxed text-ink-body">{lead.body}</p>
      )}
    </section>
  );
}

function NoteStepBody({ ar, clinicId, orthoCase, canEdit, save, goTo, kind, onFinish }: NoteStepProps) {
  const { clinic } = useClinic();
  const { confirm } = useUI();
  const caseId = orthoCase.id;
  const note = kind === "diagnosis" ? orthoCase.diagnosis : orthoCase.plan;

  const [text, setText] = useState(() => readDraft(caseId, kind));
  const [recording, setRecording] = useState<DictationAudio | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [heard, setHeard] = useState("");
  const [credits, setCredits] = useState(0);
  const [outOfCredits, setOutOfCredits] = useState(false);
  const [lockedByRoute, setLockedByRoute] = useState(false);
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  // What was just written, shown at once while the save is on its way (and kept if the save fails).
  const [draft, setDraft] = useState<OrthoNoteSection[] | null>(null);
  const [unsaved, setUnsaved] = useState(false);

  const draftRef = useRef<OrthoNoteSection[] | null>(null);
  // The same value as `editing`, readable by a handler that fires twice (leaving the box, then "Done").
  const editRef = useRef<{ key: string; text: string } | null>(null);
  const lastPatchRef = useRef<{ source?: string; sections: OrthoNoteSection[] } | null>(null);
  const pendingRef = useRef<Promise<unknown>>(Promise.resolve());
  const saveCountRef = useRef(0);
  // The saved note as of the newest render, for work that finishes seconds after it started.
  const noteRef = useRef(note);
  useEffect(() => {
    noteRef.current = note;
  }, [note]);

  // Known before the dentist records three minutes for nothing.
  const aiLocked = lockedByRoute || (clinic ? !hasFeature(clinic, "aiChat") : false);
  const sections = tidy(kind, draft ?? note.sections);
  const shown = editing && !sections.some((s) => s.key === editing.key)
    ? keysOf(kind).filter((k) => k === editing.key || sections.some((s) => s.key === k)).map((k) => sections.find((s) => s.key === k) || { key: k, body: "" })
    : sections;
  const missing = keysOf(kind).filter((k) => k !== CEPH_KEY && !sections.some((s) => s.key === k));
  const showInput = canEdit && !aiLocked;
  const hasInput = showInput && (text.trim().length > 0 || recording !== null);
  const hasNote = sections.length > 0;

  const currentSections = () => tidy(kind, draftRef.current ?? noteRef.current.sections);

  const commit = (change: { source?: string; sections: OrthoNoteSection[] }) => {
    const turn = (saveCountRef.current += 1);
    // A change made while an earlier one is unsaved must not drop the dentist's words that one carried.
    const carried = lastPatchRef.current?.source;
    const patch = change.source === undefined && carried !== undefined ? { ...change, source: carried } : change;
    lastPatchRef.current = patch;
    draftRef.current = patch.sections;
    setDraft(patch.sections);
    const work = save(kind === "diagnosis" ? { diagnosis: patch } : { plan: patch }).then((saved) => {
      // A newer change is already on its way: its answer decides what shows.
      if (turn !== saveCountRef.current) return saved;
      if (saved) {
        draftRef.current = null;
        lastPatchRef.current = null;
        setDraft(null);
        setUnsaved(false);
      } else {
        // The page already said the save failed. Keep the words on screen so nothing is retyped.
        setUnsaved(true);
      }
      return saved;
    });
    pendingRef.current = work;
    return work;
  };

  const retrySave = () => (lastPatchRef.current ? commit(lastPatchRef.current) : Promise.resolve(null));

  const setEdit = (value: { key: string; text: string } | null) => {
    editRef.current = value;
    setEditing(value);
  };

  const changeText = (value: string) => {
    setText(value);
    writeDraft(caseId, kind, value);
  };

  const organise = async () => {
    if (busy || !canEdit || aiLocked) return;
    const typed = text.trim().slice(0, MAX_TYPED);
    const audio = recording;
    if (!typed && !audio) return;
    setBusy(true);
    setProblem("");
    setHeard("");
    setCredits(0);
    try {
      // The route merges the new words into the note as it is SAVED, so every edit must be there first.
      await pendingRef.current;
      let retriedSource: string | null = null;
      if (lastPatchRef.current) {
        const again = await retrySave();
        if (!again) return;
        retriedSource = (kind === "diagnosis" ? again.diagnosis : again.plan).source;
      }
      const result = await composeOrthoNote(clinicId, caseId, kind, {
        text: typed,
        audio: audio ? { base64: audio.base64, mimeType: audio.mimeType } : null,
      });
      const organised = tidy(kind, result.sections || []);
      setOutOfCredits(false);
      setCredits(Number(result.creditsUsed) || 0);
      if (organised.length === 0) {
        // Never replace a written note with an empty answer.
        setProblem(ar ? "مطلعش من الكلام ملاحظة. جرّب تاني بكلام أوضح." : "No note came out of those words. Try again with a little more detail.");
        return;
      }
      // The answer is the whole note, old and new together. Should it ever leave a written section
      // out, that section stays as it was: nothing the dentist wrote disappears by itself. (The ceph
      // section is the exception: code rewrites it from the tracing every time.)
      const kept = currentSections().filter((s) => s.key !== CEPH_KEY && !organised.some((o) => o.key === s.key));
      setHeard((result.transcript || "").trim());
      setRecording(null);
      changeText("");
      await commit({
        source: joinSource(retriedSource ?? noteRef.current.source, typed, result.transcript),
        sections: tidy(kind, [...organised, ...kept]),
      });
    } catch (error) {
      const reason = error instanceof OrthoClinicalError ? error.reason : "";
      if (reason === "feature_locked") setLockedByRoute(true);
      else if (reason === "no_credits") setOutOfCredits(true);
      // Every other refusal comes with the route's own plain sentence in both languages.
      else setProblem(orthoErrorText(error, ar));
    } finally {
      setBusy(false);
    }
  };

  const closeEdit = () => {
    const edit = editRef.current;
    if (!edit) return;
    setEdit(null);
    const body = edit.text.trim().slice(0, ORTHO_LIMITS.sectionBody);
    const now = currentSections();
    const before = now.find((s) => s.key === edit.key)?.body ?? "";
    if (body === before) return;
    const next = now.filter((s) => s.key !== edit.key);
    if (body) next.push({ key: edit.key, body });
    void commit({ sections: tidy(kind, next) });
  };

  const removeSection = async (key: string) => {
    const ok = await confirm(
      ar ? `تمسح "${orthoSectionLabel(key, ar)}" من الملاحظة؟` : `Remove "${orthoSectionLabel(key, ar)}" from the note?`,
      { confirmLabel: ar ? "امسح" : "Remove", cancelLabel: ar ? "إلغاء" : "Cancel", tone: "danger" },
    );
    if (!ok) return;
    void commit({ sections: currentSections().filter((s) => s.key !== key) });
  };

  const leave = async (go: () => void, finishing: boolean) => {
    if (finishing && hasInput) {
      const ok = await confirm(
        ar ? "في كلام لسه متنظّمش ومش هيتحفظ في الخطة. تنهي الحالة كده؟" : "Some words are not organised yet and will not be in the plan. Finish anyway?",
        { confirmLabel: ar ? "إنهاء الحالة" : "Finish case", cancelLabel: ar ? "ارجع" : "Go back" },
      );
      if (!ok) return;
    }
    // A finished case refuses saves, so the last edit has to land before the case is closed.
    await pendingRef.current;
    go();
  };

  const Next = ar ? ArrowLeft : ArrowRight;
  const title = kind === "diagnosis" ? (ar ? "التشخيص" : "Diagnosis") : (ar ? "خطة العلاج" : "Treatment plan");
  // One dark button at a time: the way forward once a note is written and no words are waiting.
  const nextIsPrimary = !canEdit || (hasNote && !hasInput);
  const startEdit = (section: OrthoNoteSection) => setEdit({ key: section.key, text: section.body });

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      {kind === "diagnosis" ? (
        <CephQuickCard ar={ar} ceph={orthoCase.ceph} onOpen={() => goTo(1)} />
      ) : (
        <DiagnosisRecap ar={ar} orthoCase={orthoCase} onOpen={() => goTo(3)} />
      )}

      {showInput && (
        <section className={cardCls}>
          <h2 className="text-xl font-black text-ink">{title}</h2>
          <p className="mt-1 text-sm text-ink-body">
            {hasNote
              ? (ar ? "عايز تزوّد حاجة؟ قولها أو اكتبها، وهتتضاف على المكتوب." : "Something to add? Say it or type it, and it joins what is written.")
              : (ar ? "قول أو اكتب بكلامك، والـ AI ينظّمه ويكتبه بإنجليزي مهني." : "Say it or type it in your own words. AI organises it and writes it in professional English.")}
          </p>

          <div className="mt-4">
            <DictationBox
              ar={ar}
              disabled={busy}
              maxSeconds={ORTHO_LIMITS.audioSeconds}
              maxBytes={ORTHO_LIMITS.audioBytes}
              onRecorded={(audio) => {
                setProblem("");
                setRecording(audio);
              }}
              onError={(message) => setProblem(message)}
            />
          </div>

          {recording && (
            <div className="mt-3 flex items-center gap-3 rounded-xl border border-ortho-line bg-ortho-tint ps-4 pe-1.5">
              <Mic size={18} className="shrink-0 text-ortho" />
              <p className="min-w-0 flex-1 py-3 text-[15px] font-bold text-ink">
                {ar ? "التسجيل جاهز" : "Recording ready"} <bdi dir="ltr" className="font-figure text-ink-muted">{clock(recording.seconds)}</bdi>
              </p>
              <button
                type="button"
                onClick={() => setRecording(null)}
                disabled={busy}
                aria-label={ar ? "امسح التسجيل" : "Discard the recording"}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface disabled:opacity-40"
              >
                <X size={18} />
              </button>
            </div>
          )}

          <label className="mt-4 block">
            <span className="mb-1.5 block text-sm font-bold text-ink-strong">{ar ? "أو اكتب" : "Or type"}</span>
            <GrowingTextarea
              value={text}
              minHeight={120}
              dir="auto"
              maxLength={MAX_TYPED}
              disabled={busy}
              onChange={(e) => changeText(e.target.value)}
              placeholder={ar ? "اكتب بالعربي أو بالإنجليزي، بكلامك" : "Write in Arabic or English, in your own words"}
              className={textareaCls}
            />
          </label>

          {problem && (
            <p role="alert" className="mt-3 rounded-xl border border-danger/20 bg-danger-tint px-4 py-3 text-[15px] font-bold text-danger">{problem}</p>
          )}
          {outOfCredits && (
            <p role="status" className="mt-3 rounded-xl bg-warn-tint px-4 py-3 text-[15px] font-bold text-warn">
              {ar
                ? "رصيد الـ AI خلص. كلامك موجود زي ما هو، وتقدر تكتب الأقسام بإيدك من \"ضيف قسم\"."
                : "AI credits have run out. Your words are still here, and you can write the sections yourself with \"Add section\"."}
            </p>
          )}

          <button
            type="button"
            onClick={() => void organise()}
            disabled={busy || !hasInput}
            className={`mt-4 w-full ${nextIsPrimary ? secondaryCls : primaryCls}`}
          >
            {busy ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}
            {busy ? (ar ? "بننظّم كلامك…" : "Organising your words…") : (ar ? "نظّم بالـ AI" : "Organise with AI")}
          </button>
          {busy && (
            <p className="mt-2 text-center text-sm text-ink-muted" role="status">
              {ar ? "بياخد ثواني قليلة. خلّي الصفحة مفتوحة." : "This takes a few seconds. Keep the page open."}
            </p>
          )}
        </section>
      )}

      {canEdit && aiLocked && (
        <section className={cardCls}>
          <h2 className="text-xl font-black text-ink">{title}</h2>
          <p className="mt-2 rounded-xl bg-surface-subtle px-4 py-3 text-[15px] font-bold text-ink-strong">
            {ar
              ? "تنظيم الكلام بالـ AI مش في باقتك. اكتب الأقسام بإيدك من \"ضيف قسم\"."
              : "Organising with AI is not in your plan. Write the sections yourself with \"Add section\"."}
          </p>
        </section>
      )}

      {heard && (
        <section className="flex items-start gap-3 rounded-2xl border border-line bg-surface-subtle px-4 py-3">
          <Ear size={18} className="mt-1 shrink-0 text-ink-muted" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-ink-muted">{ar ? "اللي سمعته" : "What I heard"}</p>
            <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink-body">{heard}</p>
            <p className="mt-1 text-sm text-ink-muted">
              {ar ? "لو في كلمة اتسمعت غلط، صلّحها في القسم بتاعها تحت." : "If a word was misheard, fix it in its section below."}
            </p>
          </div>
        </section>
      )}

      {unsaved && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/20 bg-danger-tint px-4 py-3">
          <p className="text-[15px] font-bold text-danger">{ar ? "الملاحظة متحفظتش لسه." : "The note is not saved yet."}</p>
          <button type="button" onClick={() => void retrySave()} className="inline-flex min-h-11 items-center rounded-xl bg-surface px-4 text-sm font-black text-ink">
            {ar ? "احفظ تاني" : "Save again"}
          </button>
        </div>
      )}

      {shown.length > 0 ? (
        <div className="grid gap-3">
          {!canEdit && <h2 className="text-xl font-black text-ink">{title}</h2>}
          {shown.map((section) => {
            const isCeph = section.key === CEPH_KEY;
            const isEditing = editing?.key === section.key;
            const editable = canEdit && !isCeph && !busy;
            return (
              <article key={section.key} className={`rounded-2xl border bg-surface ${isEditing ? "border-ink" : "border-line"}`}>
                <header className="flex min-h-12 items-center justify-between gap-2 ps-4 pe-1.5 pt-1.5">
                  <h3 className="min-w-0 text-sm font-black text-ink-muted">{orthoSectionLabel(section.key, ar)}</h3>
                  {isCeph ? (
                    <span className="me-2.5 inline-flex shrink-0 items-center rounded-full border border-ortho-line bg-ortho-tint px-2.5 py-0.5 text-[12px] font-bold text-ortho">
                      {ar ? "من الـ tracing" : "From the tracing"}
                    </span>
                  ) : isEditing ? (
                    // Leaving the box saves. The button keeps the focus where it is and saves itself, so
                    // the save never swaps the buttons under a finger that is still coming up.
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={closeEdit}
                      className="me-1 inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-accent px-3.5 text-[13px] font-bold text-ink-on-accent"
                    >
                      <Check size={15} strokeWidth={3} /> {ar ? "تمام" : "Done"}
                    </button>
                  ) : editable ? (
                    <span className="flex shrink-0 items-center">
                      <button
                        type="button"
                        onClick={() => startEdit(section)}
                        aria-label={ar ? "عدّل القسم" : "Edit this section"}
                        className="grid h-11 w-11 place-items-center rounded-full text-ink-muted hover:bg-surface-muted"
                      >
                        <Pencil size={17} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeSection(section.key)}
                        aria-label={ar ? "امسح القسم" : "Remove this section"}
                        className="grid h-11 w-11 place-items-center rounded-full text-ink-muted hover:bg-danger-tint hover:text-danger"
                      >
                        <Trash2 size={17} />
                      </button>
                    </span>
                  ) : null}
                </header>
                {isEditing ? (
                  <div className="px-3 pb-3">
                    <GrowingTextarea
                      value={editing.text}
                      minHeight={96}
                      dir="ltr"
                      autoFocus
                      maxLength={ORTHO_LIMITS.sectionBody}
                      onChange={(e) => setEdit({ key: section.key, text: e.target.value })}
                      onBlur={closeEdit}
                      placeholder="Write this section in English"
                      className={`${textareaCls} text-left`}
                    />
                  </div>
                ) : editable ? (
                  // Not a <button>: the note must stay selectable, so it can be copied into a letter.
                  <div
                    role="button"
                    tabIndex={0}
                    dir="ltr"
                    onClick={() => {
                      if (!window.getSelection()?.toString()) startEdit(section);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        startEdit(section);
                      }
                    }}
                    className="cursor-text whitespace-pre-wrap break-words rounded-b-2xl px-4 pb-4 pt-0.5 text-left text-[16px] leading-relaxed text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink"
                  >
                    {section.body}
                  </div>
                ) : (
                  <p dir="ltr" className="whitespace-pre-wrap break-words px-4 pb-4 pt-0.5 text-left text-[16px] leading-relaxed text-ink">{section.body}</p>
                )}
              </article>
            );
          })}
        </div>
      ) : !canEdit ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface-subtle px-6 py-10 text-center">
          <p className="text-lg font-black text-ink">{title}</p>
          <p className="mt-1 text-sm text-ink-body">{ar ? "مفيش حاجة مكتوبة لسه." : "Nothing is written yet."}</p>
        </div>
      ) : null}

      {canEdit && missing.length > 0 && !editing && (
        <button type="button" onClick={() => setAdding(true)} disabled={busy} className={`${aiLocked && !hasNote ? primaryCls : secondaryCls} w-full sm:w-auto sm:justify-self-start`}>
          <Plus size={18} /> {ar ? "ضيف قسم" : "Add section"}
        </button>
      )}

      {credits > 0 && (
        <p className="text-sm text-ink-muted">
          {ar ? (
            <>
              اتخصم <bdi dir="ltr">{credits}</bdi> من رصيد الـ AI.
            </>
          ) : (
            <>Used {credits} AI {credits === 1 ? "credit" : "credits"}.</>
          )}
        </p>
      )}

      {(onFinish ? canEdit : kind === "diagnosis") && (
        <div className="flex justify-end pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void leave(onFinish || (() => goTo(4)), !!onFinish)}
            className={`w-full sm:w-auto ${nextIsPrimary ? primaryCls : secondaryCls}`}
          >
            {onFinish ? (
              <>
                <Check size={18} /> {ar ? "إنهاء الحالة" : "Finish case"}
              </>
            ) : (
              <>
                {ar ? "التالي: خطة العلاج" : "Next: treatment plan"} <Next size={18} />
              </>
            )}
          </button>
        </div>
      )}

      {adding && (
        <PhoneSheet title={ar ? "ضيف قسم" : "Add section"} onClose={() => setAdding(false)}>
          <div className="grid gap-2">
            {missing.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setAdding(false);
                  setEdit({ key, text: "" });
                }}
                className="flex min-h-12 w-full items-center rounded-xl border border-line bg-surface px-4 text-start text-[15px] font-bold text-ink hover:bg-surface-subtle"
              >
                {orthoSectionLabel(key, ar)}
              </button>
            ))}
          </div>
        </PhoneSheet>
      )}
    </div>
  );
}

/**
 * Diagnosis and plan are one component, so the page may hand over from one to the other without
 * unmounting it. The key makes each kind (and each case) start clean: no half-typed diagnosis
 * showing up in the plan's box.
 */
export default function NoteStep(props: NoteStepProps) {
  return <NoteStepBody key={`${props.orthoCase.id}:${props.kind}`} {...props} />;
}
