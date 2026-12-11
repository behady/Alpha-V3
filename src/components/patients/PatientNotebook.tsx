"use client";

import { useEffect, useMemo, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";
import { BookOpen, Loader2 } from "lucide-react";
import { getClinicCollection } from "@/lib/db-utils";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import {
  NOTEBOOK_MAX_CHARS,
  NOTEBOOK_WORDS,
  PATIENT_NOTEBOOK_COLLECTION,
  cleanNotebookText,
  mayHideEntry,
  notebookByline,
  notebookEntryFrom,
  visibleNewestFirst,
  type NotebookEntry,
} from "@/lib/patientNotebook";
import { addNotebookNote, hideNotebookNote, NotebookApiError } from "@/lib/patientNotebookApi";

/**
 * The patient notebook (W10), at the top of the Notes tab: the team's signed notes about this
 * patient, newest first. Read live; added and hidden only through /api/patients/notebook, which
 * signs each entry with the writer's name and role. Everything else on the Notes tab is unchanged.
 */
export default function PatientNotebook({ patientId }: { patientId: string }) {
  const { language, isRTL } = useLanguage();
  const isAr = language === "ar";
  const w = (words: { en: string; ar: string }) => (isAr ? words.ar : words.en);
  const { user } = useAuth();
  const { role, isAdmin } = useClinic();

  const [entries, setEntries] = useState<NotebookEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [hiding, setHiding] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!patientId) return;
    const q = query(getClinicCollection(PATIENT_NOTEBOOK_COLLECTION), where("patientId", "==", patientId));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setEntries(snap.docs.map((d) => notebookEntryFrom(d.id, d.data() as Record<string, unknown>)));
        setLoading(false);
      },
      (err) => {
        console.error("Notes tab — notebook:", err);
        setLoading(false);
      },
    );
    return () => unsub();
  }, [patientId]);

  const shown = useMemo(() => visibleNewestFirst(entries), [entries]);
  // A superadmin reads as an Admin here, as the route treats them.
  const viewer = { uid: user?.uid ?? "", role: isAdmin ? "Admin" : role };
  const verdict = cleanNotebookText(draft);

  const add = async () => {
    if (!verdict.ok || saving) return;
    setSaving(true);
    setError("");
    try {
      await addNotebookNote(patientId, verdict.text);
      setDraft("");
    } catch (e) {
      setError(e instanceof NotebookApiError && e.reason === "tooLong" ? w(NOTEBOOK_WORDS.tooLong) : w(NOTEBOOK_WORDS.failed));
    } finally {
      setSaving(false);
    }
  };

  const hide = async (entryId: string) => {
    if (hiding || !window.confirm(w(NOTEBOOK_WORDS.confirmHide))) return;
    setHiding(entryId);
    setError("");
    try {
      await hideNotebookNote(entryId);
    } catch {
      setError(w(NOTEBOOK_WORDS.failed));
    } finally {
      setHiding(null);
    }
  };

  return (
    <section className={`bg-surface p-5 md:p-6 rounded-2xl border border-line shadow-sm space-y-4 ${isRTL ? "text-right" : ""}`}>
      <h3 className="text-lg font-black text-ink flex items-center gap-2">
        <BookOpen className="text-ink-muted" size={20} />
        {w(NOTEBOOK_WORDS.title)}
      </h3>

      <div className="space-y-2">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={w(NOTEBOOK_WORDS.placeholder)}
          maxLength={NOTEBOOK_MAX_CHARS}
          rows={2}
          dir="auto"
          className="w-full resize-y rounded-xl border border-line bg-surface-subtle px-4 py-3 text-sm font-medium text-ink outline-none transition-colors focus:border-ink focus:bg-surface"
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-ink-muted" role={error ? "alert" : undefined}>
            {error}
          </span>
          <button
            type="button"
            onClick={() => void add()}
            disabled={!verdict.ok || saving}
            className="inline-flex items-center gap-2 h-10 rounded-xl px-5 text-sm font-bold bg-accent text-ink-on-accent hover:bg-accent-strong transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving && <Loader2 className="animate-spin" size={14} />}
            {w(NOTEBOOK_WORDS.add)}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-4 text-ink-muted">
          <Loader2 className="animate-spin" size={20} />
        </div>
      ) : shown.length === 0 ? (
        <p className="text-sm font-medium text-ink-muted">{w(NOTEBOOK_WORDS.empty)}</p>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((e) => (
            <li key={e.id} className="py-3 first:pt-0 last:pb-0">
              <p dir="auto" className="text-sm font-medium text-ink whitespace-pre-wrap break-words">
                {e.text}
              </p>
              <div className="mt-1 flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-ink-muted">{notebookByline(e, isAr)}</span>
                {mayHideEntry(e, viewer) && (
                  <button
                    type="button"
                    onClick={() => void hide(e.id)}
                    disabled={hiding === e.id}
                    className="text-xs font-bold text-ink-muted hover:text-ink underline-offset-2 hover:underline disabled:opacity-40"
                  >
                    {w(NOTEBOOK_WORDS.hide)}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
