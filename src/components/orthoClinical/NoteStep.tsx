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
 *
 * Nothing the dentist said may vanish. The page takes this step off the screen whenever he looks
 * at another one, so what is not saved yet (typed words, a recording, an organise still running)
 * is kept outside the component and is there when he comes back. And after the AI rewrites the
 * note, his own words stay one tap away and one button puts the note back as it was.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type TextareaHTMLAttributes } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Loader2, MessageSquareText, Mic, Pencil, Plus, Sparkles, Trash2, Undo2, X } from "lucide-react";
import PhoneSheet from "@/components/shared/PhoneSheet";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { hasFeature } from "@/lib/subscriptions";
import { composeOrthoNote, OrthoClinicalError, orthoErrorText } from "@/lib/orthoClinical/client";
import { changedSectionKeys, sameNoteSections, sectionsBeforeAnswer } from "@/lib/orthoClinical/compose";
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

/** The same draft in memory, for a browser that refuses sessionStorage (private mode, a full store). */
const memoryDrafts = new Map<string, string>();

function readDraft(caseId: string, kind: OrthoNoteKind): string {
  const key = draftKey(caseId, kind);
  try {
    const stored = typeof window === "undefined" ? null : window.sessionStorage.getItem(key);
    if (stored) return stored;
  } catch {
    // Fall through to the copy in memory.
  }
  return memoryDrafts.get(key) || "";
}

function writeDraft(caseId: string, kind: OrthoNoteKind, text: string) {
  const key = draftKey(caseId, kind);
  if (text) memoryDrafts.set(key, text);
  else memoryDrafts.delete(key);
  try {
    if (text) window.sessionStorage.setItem(key, text);
    else window.sessionStorage.removeItem(key);
  } catch {
    // The copy in memory still carries it across a step change; only a reload loses it.
  }
}

function noteKey(caseId: string, kind: OrthoNoteKind): string {
  return `${caseId}:${kind}`;
}

/**
 * A small memory that outlives the step, keyed by case and kind like the typed draft. A step that
 * has left the screen can still write to it (a recording cut short by leaving arrives late), and
 * the step on screen is told. Only the newest `max` entries are kept, the oldest going first.
 */
function keptStore<T>(max: number) {
  const items = new Map<string, T>();
  const listeners = new Set<() => void>();
  return {
    get: (key: string): T | null => items.get(key) ?? null,
    set(key: string, value: T | null) {
      items.delete(key);
      if (value !== null) items.set(key, value);
      for (const oldest of items.keys()) {
        if (items.size <= max) break;
        items.delete(oldest);
      }
      listeners.forEach((tell) => tell());
    },
    subscribe(tell: () => void) {
      listeners.add(tell);
      return () => {
        listeners.delete(tell);
      };
    },
  };
}

function useKept<T>(store: ReturnType<typeof keptStore<T>>, key: string): T | null {
  return useSyncExternalStore(store.subscribe, () => store.get(key), () => null);
}

/** What the last "Organise with AI" did to a note: enough to show it, to question it and to take it back. */
type LastAnswer = {
  /** The note as it was, and as the answer left it. Undo is offered only while it still reads like `after`. */
  before: OrthoNoteSection[];
  after: OrthoNoteSection[];
  /** Sections that left the note because he cancelled or moved what was in them. */
  removed: string[];
  /** His own words of that run: what he typed and what was heard. */
  typed: string;
  heard: string;
  /** Clinical words the AI found no place for in this note. */
  leftOut: string;
};

type OrganiseEnd = { ok: true; credits: number } | { ok: false; reason: string; problem: string };

// A recording is up to 4 MB of text, far too big for sessionStorage and not worth keeping for
// every case opened today: the last few are enough for "I looked at another step and came back".
const unsentRecordings = keptStore<DictationAudio>(4);
const lastAnswers = keptStore<LastAnswer>(12);
/** An organise that is on its way, so the same words are never sent (and paid for) twice. */
const organising = new Map<string, Promise<OrganiseEnd>>();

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
          <button type="button" onClick={onOpen} className="inline-flex min-h-11 items-center justify-self-start text-sm font-bold text-ortho underline underline-offset-4">
            {ar ? "عدّل التشخيص" : "Edit the diagnosis"}
          </button>
        </div>
      ) : (
        <p dir="ltr" className="line-clamp-2 whitespace-pre-wrap break-words px-4 pb-3 text-left text-[15px] leading-relaxed text-ink-body">{lead.body}</p>
      )}
    </section>
  );
}

/**
 * The dentist's own words, one tap away. Once the AI has rewritten them the box is emptied, and
 * without this line there would be nothing left to compare the note with. `latest` is what he
 * sent last (shown as a two-line peek while closed); `all` is everything the note was made from.
 */
function OwnWords({ ar, latest, heard, all }: { ar: boolean; latest: string; heard: boolean; all: string }) {
  const [open, setOpen] = useState(false);
  const words = latest || all;
  if (!words) return null;
  return (
    <section className="rounded-2xl border border-line bg-surface-subtle">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-start"
      >
        <span className="inline-flex min-w-0 items-center gap-2 text-sm font-bold text-ink-muted">
          <MessageSquareText size={18} className="shrink-0" /> {ar ? "اللي قلته" : "What you said"}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-ink-muted">
          {open ? (ar ? "اقفل" : "Hide") : (ar ? "اعرض" : "Show")}
          <ChevronDown size={18} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open ? (
        <div className="border-t border-line px-4 py-3">
          <p dir="auto" className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink-body">{words}</p>
          {heard && (
            <p className="mt-2 text-sm text-ink-muted">
              {ar ? "لو في كلمة اتسمعت غلط، صلّحها في القسم بتاعها تحت." : "If a word was misheard, fix it in its section below."}
            </p>
          )}
        </div>
      ) : latest ? (
        <p dir="auto" className="line-clamp-2 whitespace-pre-wrap break-words px-4 pb-3 text-[15px] leading-relaxed text-ink-body">{latest}</p>
      ) : null}
    </section>
  );
}

type NoteChange = { source?: string; sections: OrthoNoteSection[]; ai?: boolean };

function NoteStepBody({ ar, clinicId, orthoCase, canEdit, save, goTo, kind, onFinish }: NoteStepProps) {
  const { clinic } = useClinic();
  const { confirm } = useUI();
  const caseId = orthoCase.id;
  const storeKey = noteKey(caseId, kind);
  const note = kind === "diagnosis" ? orthoCase.diagnosis : orthoCase.plan;

  const [text, setText] = useState(() => readDraft(caseId, kind));
  // Both live outside the step, so they are still here after a look at another step.
  const recording = useKept(unsentRecordings, storeKey);
  const answer = useKept(lastAnswers, storeKey);
  const [micActive, setMicActive] = useState(false);
  // Already busy on the first render when an organise started before he looked away is still running.
  const [busy, setBusy] = useState(() => organising.has(storeKey));
  const [problem, setProblem] = useState("");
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
  const lastPatchRef = useRef<NoteChange | null>(null);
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

  const commit = (change: NoteChange) => {
    const turn = (saveCountRef.current += 1);
    // A change made while an earlier one is unsaved must not drop the dentist's words that one
    // carried, nor the mark that the AI wrote the note they belong to.
    const carried = lastPatchRef.current;
    const patch: NoteChange = change.source === undefined && carried?.source !== undefined
      ? { ...change, source: carried.source, ai: carried.ai || change.ai }
      : change;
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

  /** Puts the end of an organise run on screen: in this step, or in one opened while it was running. */
  const showEnd = useCallback((end: OrganiseEnd) => {
    if (end.ok) {
      // His words are in the note now (and under "What you said"); the box is free for the next ones.
      setText("");
      setProblem("");
      setOutOfCredits(false);
      setCredits(end.credits);
    } else if (end.reason === "feature_locked") setLockedByRoute(true);
    else if (end.reason === "no_credits") setOutOfCredits(true);
    // Every other refusal comes with the route's own plain sentence in both languages.
    else setProblem(end.problem);
  }, []);

  // An organise started before he looked at another step is still running, and still being paid
  // for. This step waits for it instead of offering the same words a second time.
  useEffect(() => {
    const running = organising.get(storeKey);
    if (!running) return;
    let on = true;
    void running.then((end) => {
      if (!on) return;
      showEnd(end);
      setBusy(false);
    });
    return () => {
      on = false;
    };
  }, [storeKey, showEnd]);

  /** One organise run, start to saved note. Never throws; it may finish after this step has left the screen. */
  const send = async (typed: string, audio: DictationAudio | null): Promise<OrganiseEnd> => {
    try {
      // The route merges the new words into the note as it is SAVED, so every edit must be there first.
      await pendingRef.current;
      let retriedSource: string | null = null;
      if (lastPatchRef.current) {
        const again = await retrySave();
        // The page has already said the save failed; his words stay where they are.
        if (!again) return { ok: false, reason: "unsaved", problem: "" };
        retriedSource = (kind === "diagnosis" ? again.diagnosis : again.plan).source;
      }
      const result = await composeOrthoNote(clinicId, caseId, kind, {
        text: typed,
        audio: audio ? { base64: audio.base64, mimeType: audio.mimeType } : null,
      });
      // `removed` and `leftOut` are newer than the shared type of this answer.
      const extra = result as typeof result & { removed?: unknown; leftOut?: unknown };
      const organised = tidy(kind, result.sections || []);
      const before = currentSections();
      // A section leaves the note only when the route names it: he cancelled or moved what was in it.
      const named: unknown[] = Array.isArray(extra.removed) ? extra.removed : [];
      const removed = before
        .map((s) => s.key)
        .filter((key) => key !== CEPH_KEY && named.includes(key) && !organised.some((o) => o.key === key));
      if (organised.length === 0 && removed.length === 0) {
        // Never replace a written note with an empty answer.
        return {
          ok: false,
          reason: "empty",
          problem: ar ? "مطلعش من الكلام ملاحظة. جرّب تاني بكلام أوضح." : "No note came out of those words. Try again with a little more detail.",
        };
      }
      // The answer is the whole note, old and new together. Should it ever leave a written section
      // out without naming it as removed, that section stays as it was: nothing the dentist wrote
      // disappears by itself. (The ceph section is the exception: code writes it from the tracing.)
      const kept = before.filter((s) => s.key !== CEPH_KEY && !removed.includes(s.key) && !organised.some((o) => o.key === s.key));
      const after = tidy(kind, [...organised, ...kept]);
      const heard = (result.transcript || "").trim();

      // Only what was sent is cleared: a recording finished during the wait is still waiting.
      if (audio && unsentRecordings.get(storeKey) === audio) unsentRecordings.set(storeKey, null);
      writeDraft(caseId, kind, "");
      lastAnswers.set(storeKey, {
        before,
        after,
        removed,
        typed,
        heard,
        leftOut: typeof extra.leftOut === "string" ? extra.leftOut.trim() : "",
      });
      const end: OrganiseEnd = { ok: true, credits: Number(result.creditsUsed) || 0 };
      showEnd(end);
      await commit({ source: joinSource(retriedSource ?? noteRef.current.source, typed, heard), sections: after, ai: true });
      return end;
    } catch (error) {
      return { ok: false, reason: error instanceof OrthoClinicalError ? error.reason : "", problem: orthoErrorText(error, ar) };
    }
  };

  const organise = async () => {
    // The microphone first: organising while it is still open would send the typed words alone.
    if (busy || micActive || !canEdit || aiLocked || organising.has(storeKey)) return;
    const typed = text.trim().slice(0, MAX_TYPED);
    const audio = recording;
    if (!typed && !audio) return;
    setBusy(true);
    setProblem("");
    setCredits(0);
    const running = send(typed, audio).finally(() => {
      organising.delete(storeKey);
    });
    organising.set(storeKey, running);
    const end = await running;
    if (!end.ok) showEnd(end);
    setBusy(false);
  };

  /**
   * Puts the note back as it was before the last answer, and his words of that run back in the box
   * (what he typed, and what was heard from a recording that is gone by now), so he can correct
   * them and send them again instead of saying it all a second time.
   */
  const undo = () => {
    if (!answer || busy) return;
    const words = joinSource(answer.typed, answer.heard).slice(0, MAX_TYPED);
    if (!text.trim() && words) changeText(words);
    lastAnswers.set(storeKey, null);
    void commit({ sections: tidy(kind, sectionsBeforeAnswer(answer.before, currentSections())), ai: false });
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
    void commit({ sections: tidy(kind, next), ai: false });
  };

  const removeSection = async (key: string) => {
    const ok = await confirm(
      ar ? `تمسح "${orthoSectionLabel(key, ar)}" من الملاحظة؟` : `Remove "${orthoSectionLabel(key, ar)}" from the note?`,
      { confirmLabel: ar ? "امسح" : "Remove", cancelLabel: ar ? "إلغاء" : "Cancel", tone: "danger" },
    );
    if (!ok) return;
    void commit({ sections: currentSections().filter((s) => s.key !== key), ai: false });
  };

  const leave = async (go: () => void, finishing: boolean) => {
    // Going to another step loses nothing (words and recording are kept), so only finishing asks.
    // It asks about both notes: a diagnosis typed but never organised would otherwise end up as
    // "no diagnosis was written" without a word.
    if (finishing && showInput) {
      const waiting = (["diagnosis", "plan"] as const).filter((k) =>
        k === kind
          ? hasInput || micActive
          : readDraft(caseId, k).trim().length > 0 || unsentRecordings.get(noteKey(caseId, k)) !== null,
      );
      if (waiting.length > 0) {
        const en = waiting.length === 2 ? "the diagnosis and the treatment plan" : waiting[0] === "diagnosis" ? "the diagnosis" : "the treatment plan";
        const arabic = waiting.length === 2 ? "للتشخيص ولخطة العلاج" : waiting[0] === "diagnosis" ? "للتشخيص" : "لخطة العلاج";
        const ok = await confirm(
          ar
            ? `في كلام ${arabic} لسه متنظّمش ومش هيتحفظ في الحالة. تنهي الحالة كده؟`
            : `Words for ${en} are not organised yet and will not be in the case. Finish anyway?`,
          { confirmLabel: ar ? "إنهاء الحالة" : "Finish case", cancelLabel: ar ? "ارجع" : "Go back" },
        );
        if (!ok) return;
      }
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
  // The way back is offered only while the note still reads as the AI left it: the next edit by
  // hand makes the note his again, and an undo would then throw that edit away.
  const undoable = canEdit && answer && sameNoteSections(sections, answer.after) && !sameNoteSections(answer.before, answer.after) ? answer : null;
  const changedKeys = undoable ? changedSectionKeys(undoable.before, undoable.after) : [];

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
                // Into the store, not this step's state: a recording cut short by leaving the step
                // arrives after the step is gone, and must be there when he comes back.
                unsentRecordings.set(storeKey, audio);
                setProblem("");
              }}
              onError={(message) => setProblem(message)}
              onActiveChange={setMicActive}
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
                onClick={() => unsentRecordings.set(storeKey, null)}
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
            disabled={busy || micActive || !hasInput}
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

      <OwnWords
        ar={ar}
        latest={answer ? joinSource(answer.typed, answer.heard) : ""}
        heard={!!answer?.heard}
        all={note.source.trim()}
      />

      {answer?.leftOut && (
        <section role="status" className="rounded-2xl bg-warn-tint px-4 py-3">
          <p className="text-sm font-bold text-warn">{ar ? "كلام متحطّش في الملاحظة دي" : "Not placed in this note"}</p>
          <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{answer.leftOut}</p>
          <p className="mt-1 text-sm text-ink-body">
            {kind === "diagnosis"
              ? (ar ? "لو ده علاج، قوله في خطوة خطة العلاج." : "If it is treatment, say it in the treatment plan step.")
              : (ar ? "لو ده فحص، قوله في خطوة التشخيص." : "If it is a finding, say it in the diagnosis step.")}
          </p>
        </section>
      )}

      {undoable && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-ink">
              {ar ? "الـ AI عدّل الملاحظة." : "AI changed the note."}
              {changedKeys.length > 0 && (ar ? " راجع الأقسام اللي عليها علامة." : " Check the marked sections.")}
            </p>
            {undoable.removed.length > 0 && (
              <p className="mt-0.5 text-sm text-ink-body">
                {ar ? "اتشال: " : "Removed: "}
                {undoable.removed.map((key) => orthoSectionLabel(key, ar)).join(ar ? "، " : ", ")}
              </p>
            )}
          </div>
          <button type="button" onClick={undo} disabled={busy} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-bold text-ink-strong hover:bg-surface-muted disabled:opacity-40">
            <Undo2 size={18} /> {ar ? "رجّع الملاحظة زي ما كانت" : "Undo the AI's change"}
          </button>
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
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="min-w-0 text-sm font-black text-ink-muted">{orthoSectionLabel(section.key, ar)}</h3>
                    {changedKeys.includes(section.key) && (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-info-tint px-2.5 py-0.5 text-[12px] font-bold text-info">
                        {ar ? "الـ AI عدّله" : "Changed by AI"}
                      </span>
                    )}
                  </span>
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
                      className="me-1 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-accent px-3.5 text-[13px] font-bold text-ink-on-accent"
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
