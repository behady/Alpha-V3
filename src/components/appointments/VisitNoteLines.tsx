"use client";

/**
 * A booking's visit note as signed lines: "Mona · desk · 9:10 AM" above each person's words, the
 * old unsigned note tagged "written before signing", and an "Add a line" box.
 *
 * Only the writer sees a pencil and a bin on a line (the server refuses anyone else anyway — owner
 * included). Every change goes through /api/appointments/note-lines, which signs the line from its
 * own records and rebuilds `notes`; nothing here writes the booking directly.
 *
 * Live: from the parent's row when it already listens to the booking (`appointment`), otherwise
 * this listens to the one booking itself — so a line added from the dentist's phone shows up here
 * without a reload, and no save on this screen can overwrite it.
 */

import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { onSnapshot } from "firebase/firestore";
import { Check, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { getClinicDoc } from "@/lib/db-utils";
import { canChangeLine, linesOf, NOTE_LINE_MAX, type NoteLine } from "@/lib/noteLines";
import { NoteLineError, postNoteLine } from "@/lib/noteLinesClient";
import { flushNoteDraft, type DraftOutcome } from "@/lib/noteLineDraft";
import Protect from "@/components/Protect";

/**
 * For the screen around it: is a line typed but not saved, and send it now. The booking pop-up's
 * Save calls `flush()`; its close button asks first when `hasDraft()` (lib/noteLineDraft).
 */
export type VisitNoteLinesHandle = {
  hasDraft: () => boolean;
  flush: () => Promise<DraftOutcome>;
};

type Props = {
  appointmentId: string;
  /** The booking as the parent already reads it live. Absent = this component listens itself. */
  appointment?: Record<string, unknown> | null;
  /** "dark" for the dentist home's black hero card. */
  tone?: "light" | "dark";
};

const ROLE_WORDS: Record<string, { en: string; ar: string }> = {
  Receptionist: { en: "desk", ar: "الاستقبال" },
  Dentist: { en: "dentist", ar: "دكتور" },
  Assistant: { en: "assistant", ar: "مساعد" },
  Owner: { en: "owner", ar: "المالك" },
  Admin: { en: "admin", ar: "الإدارة" },
};

function clock(ms: number, isAr: boolean): string {
  if (!ms) return "";
  const d = new Date(ms);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  const sameDay = d.toDateString() === new Date().toDateString();
  if (sameDay) return time;
  const day = d.toLocaleDateString(isAr ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short" });
  return `${day} ${time}`;
}

const VisitNoteLines = forwardRef<VisitNoteLinesHandle, Props>(function VisitNoteLines({ appointmentId, appointment, tone = "light" }, ref) {
  const { user } = useAuth();
  const { language } = useLanguage();
  const { showToast, confirm } = useUI();
  const isAr = language === "ar";
  const dark = tone === "dark";
  const ownSource = appointment === undefined;

  const [listened, setListened] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!ownSource || !appointmentId) return;
    const unsub = onSnapshot(
      getClinicDoc("appointments", appointmentId),
      (snap) => setListened(snap.exists() ? (snap.data() as Record<string, unknown>) : null),
      () => setListened(null)
    );
    return () => unsub();
  }, [ownSource, appointmentId]);
  const source = ownSource ? listened : appointment;

  // The server's answer, shown until the live copy catches up with it.
  const [answered, setAnswered] = useState<NoteLine[] | null>(null);
  useEffect(() => setAnswered(null), [source]);
  const lines = answered ?? linesOf(source);

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [editId, setEditId] = useState("");
  const [editDraft, setEditDraft] = useState("");
  const [busy, setBusy] = useState(false);

  // Another booking on the same screen starts clean: a half-typed line must never land on it.
  useEffect(() => {
    setAdding(false);
    setDraft("");
    setEditId("");
    setEditDraft("");
  }, [appointmentId]);

  const fail = (e: unknown) => {
    const reason = e instanceof NoteLineError ? e.reason : undefined;
    const msg =
      reason === "branch_forbidden"
        ? isAr ? "الحجز ده تبع فرع تاني" : "This booking belongs to another branch"
        : reason === "notYours" || reason === "locked"
        ? isAr ? "تقدر تعدّل أو تمسح السطر بتاعك بس" : "You can only change your own line"
        : reason === "badText"
          ? isAr ? `السطر لازم يكون من حرف لـ ${NOTE_LINE_MAX} حرف` : `A line is 1 to ${NOTE_LINE_MAX} characters`
          : isAr ? "مقدرناش نحفظ الملاحظة" : "Could not save the note";
    showToast(msg, "error");
  };

  const run = async (change: Parameters<typeof postNoteLine>[1], done: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await postNoteLine(appointmentId, change);
      setAnswered(res.lines);
      done();
    } catch (e) {
      console.error("Visit note line failed:", e);
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const editedLine = editId ? lines.find((l) => l.id === editId) : undefined;
  const editPending = !!editedLine && !!editDraft.trim() && editDraft.trim() !== editedLine.text;
  const addPending = adding && !!draft.trim();

  useImperativeHandle(
    ref,
    () => ({
      hasDraft: () => addPending || editPending,
      flush: async () => {
        const outcomes: DraftOutcome[] = [];
        if (addPending) {
          const o = await flushNoteDraft(draft, async (text) => setAnswered((await postNoteLine(appointmentId, { action: "add", text })).lines));
          if (o === "saved") {
            setDraft("");
            setAdding(false);
          }
          outcomes.push(o);
        }
        if (editPending && editedLine) {
          const o = await flushNoteDraft(editDraft, async (text) =>
            setAnswered((await postNoteLine(appointmentId, { action: "edit", lineId: editedLine.id, text })).lines)
          );
          if (o === "saved") setEditId("");
          outcomes.push(o);
        }
        if (outcomes.includes("failed")) {
          showToast(isAr ? "مقدرناش نحفظ سطر الملاحظة اللي كتبته" : "Could not save the note line you typed", "error");
          return "failed";
        }
        return outcomes.includes("saved") ? "saved" : "none";
      },
    }),
    [addPending, editPending, editedLine, draft, editDraft, appointmentId, showToast, isAr]
  );

  const add = () => {
    const text = draft.trim();
    if (!text) return setAdding(false);
    void run({ action: "add", text }, () => {
      setDraft("");
      setAdding(false);
    });
  };
  const saveEdit = (line: NoteLine) => {
    const text = editDraft.trim();
    if (!text || text === line.text) return setEditId("");
    void run({ action: "edit", lineId: line.id, text }, () => setEditId(""));
  };
  const remove = async (line: NoteLine) => {
    const ok = await confirm(isAr ? "تمسح السطر بتاعك؟" : "Delete your line?", {
      confirmLabel: isAr ? "امسح" : "Delete",
      tone: "danger",
    });
    if (ok) void run({ action: "delete", lineId: line.id }, () => {});
  };

  const meta = (line: NoteLine) => {
    if (line.kind === "legacy") return isAr ? "مكتوبة قبل التوقيع" : "written before signing";
    const who = line.kind === "system" ? (isAr ? "النظام" : "System") : line.name;
    const role = line.kind ? "" : ROLE_WORDS[line.role]?.[isAr ? "ar" : "en"] || line.role.toLowerCase();
    const parts = [who, role, clock(line.at, isAr)].filter(Boolean);
    return parts.join(" · ") + (line.editedAt ? (isAr ? " · اتعدّلت" : " · edited") : "");
  };

  const textCls = dark ? "text-white" : "text-ink";
  const metaCls = dark ? "text-white/60" : "text-ink-muted";
  const iconBtn = `shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-full transition-colors disabled:opacity-50 ${
    dark ? "text-white/70 hover:bg-white/10 hover:text-white" : "text-ink-muted hover:bg-surface-muted hover:text-ink"
  }`;
  const box = `w-full rounded-2xl px-3.5 py-2.5 text-[14px] font-medium leading-snug resize-y outline-none focus:ring-2 ${
    dark
      ? "bg-white/10 border border-white/20 text-white placeholder:text-white/45 focus:ring-white/40"
      : "bg-surface-subtle border border-line text-ink placeholder:text-ink-faint focus:ring-line-strong"
  }`;
  const pill = "inline-flex items-center gap-1 h-8 px-3.5 rounded-full text-[12px] font-bold whitespace-nowrap transition-colors disabled:opacity-50";
  const cancelCls = `${pill} ${dark ? "border border-white/30 text-white hover:bg-white/10" : "border border-line text-ink hover:bg-surface-subtle"}`;
  const saveCls = `${pill} ${dark ? "bg-accent text-ink-on-accent hover:opacity-90" : "bg-ink-slab text-white hover:opacity-90"}`;

  const editor = (value: string, setValue: (v: string) => void, onSave: () => void, onCancel: () => void, label: string) => (
    <div className="flex flex-col gap-2">
      <textarea
        autoFocus
        rows={2}
        dir="auto"
        maxLength={NOTE_LINE_MAX}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          // Typing Arabic or with an IME: the Enter that picks a word is not ours.
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            // Esc drops this line only; it must not also close the pop-up around it.
            e.stopPropagation();
            onCancel();
            return;
          }
          // As the old note box: Enter is a new row, Ctrl/Cmd+Enter saves.
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSave();
          }
        }}
        placeholder={isAr ? "اكتب سطر للزيارة…" : "Write a line for this visit…"}
        aria-label={label}
        className={box}
      />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className={cancelCls}>
          {isAr ? "إلغاء" : "Cancel"}
        </button>
        <button type="button" onClick={onSave} disabled={busy} className={saveCls}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} strokeWidth={2.6} />}
          {isAr ? "احفظ" : "Save"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      {lines.length > 0 && (
        <ul className="flex flex-col gap-2">
          {lines.map((line) => {
            const mine = canChangeLine(line, user?.uid);
            return (
              <li key={line.id} className="flex items-start gap-1.5">
                {editId === line.id ? (
                  <div className="min-w-0 flex-1">
                    {editor(editDraft, setEditDraft, () => saveEdit(line), () => setEditId(""), isAr ? "عدّل السطر بتاعك" : "Edit your line")}
                  </div>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className={`text-[11px] font-bold ${metaCls}`}>
                        <bdi>{meta(line)}</bdi>
                      </p>
                      <p dir="auto" className={`text-[14px] font-medium leading-snug whitespace-pre-line break-words ${textCls}`}>
                        {line.text}
                      </p>
                    </div>
                    {mine && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setEditId(line.id);
                            setEditDraft(line.text);
                          }}
                          aria-label={isAr ? "عدّل السطر بتاعك" : "Edit your line"}
                          title={isAr ? "عدّل" : "Edit"}
                          className={iconBtn}
                        >
                          <Pencil size={14} strokeWidth={2.4} />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void remove(line)}
                          aria-label={isAr ? "امسح السطر بتاعك" : "Delete your line"}
                          title={isAr ? "امسح" : "Delete"}
                          className={iconBtn}
                        >
                          <Trash2 size={14} strokeWidth={2.4} />
                        </button>
                      </>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {/* Adding needs access.appointments, as the server asks; without it there is no box to fail. */}
      <Protect permission="access.appointments">
        {adding ? (
          editor(draft, setDraft, add, () => { setAdding(false); setDraft(""); }, isAr ? "سطر جديد" : "New line")
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className={`self-start inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-dashed text-[12px] font-bold transition-colors ${
              dark ? "border-white/30 text-white/75 hover:text-white" : "border-line-strong text-ink-muted hover:text-ink"
            }`}
          >
            <Plus size={12} strokeWidth={2.6} /> {isAr ? "أضف سطر" : "Add a line"}
          </button>
        )}
      </Protect>
    </div>
  );
});

export default VisitNoteLines;
