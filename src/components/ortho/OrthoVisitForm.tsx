"use client";

/**
 * "Record today's visit" — the short form a dentist fills at the chair (spec 2026-12-11 §1b).
 *
 * What was done as large tap chips, the two wires (a common size or "Other" typed), the aligner
 * trays (aligners only), an Emergency tick, a note and the next step. One Save, through
 * /api/ortho/clinical; a refusal keeps everything typed and shows the server's own sentence.
 *
 * Photos need the visit's id, so they come after the first save: the form stays open, the photo
 * strip appears, and later saves change the same visit. After a NEW visit is saved, "Book next
 * visit" appears when the parent passed `onBookNext`.
 *
 * The dentist: a dentist recording his own visit is the doctor (the server knows him). Owner /
 * Admin without a dentist row of their own pick one (default: the case's orthodontist). If the
 * server still answers that a dentist must be named, the picker appears and nothing typed is lost.
 */

import { useState } from "react";
import { CalendarPlus, Check, Loader2, Save } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { orthoVisitPhotoPath } from "@/lib/storagePaths";
import { addOrthoPhotos, removeOrthoPhoto, saveOrthoVisit } from "@/lib/orthoClinicalApi";
import { ORTHO_DONE, ORTHO_VISIT_MAX_PHOTOS, ORTHO_WIRES, orthoDoneLabel, type OrthoFile, type OrthoVisit } from "@/lib/ortho/clinical";
import OrthoPhotos, { uploadOrthoPhotoFiles } from "./OrthoPhotos";
import { Field, inputCls, Panel, refusalText } from "./orthoUi";

/** The "Other" choice of a wire select: the size is typed instead. */
const OTHER = "__other";

export type OrthoDentistOption = { id: string; name: string; uid: string };

/** What the form edits. Numbers stay as typed text until the server cleans them. */
type Draft = {
  date: string;
  done: string[];
  upper: string;
  upperOther: string;
  lower: string;
  lowerOther: string;
  traysFrom: string;
  traysTo: string;
  emergency: boolean;
  note: string;
  nextStep: string;
  doctorId: string;
};

const numText = (n: number | null) => (n === null ? "" : String(n));

/** A stored wire → the select's value and the typed text ("Other" when it is not a listed size). */
function wireParts(w: string): [string, string] {
  if (!w) return ["", ""];
  return ORTHO_WIRES.includes(w) ? [w, ""] : [OTHER, w];
}

function draftFrom(visit: OrthoVisit | null, file: OrthoFile): Draft {
  const [upper, upperOther] = wireParts(visit?.wireUpper ?? "");
  const [lower, lowerOther] = wireParts(visit?.wireLower ?? "");
  return {
    date: visit?.date || ymdInTimeZone(clinicTimeZone()),
    done: visit?.done ?? [],
    upper,
    upperOther,
    lower,
    lowerOther,
    traysFrom: numText(visit?.traysFrom ?? null),
    traysTo: numText(visit?.traysTo ?? null),
    emergency: visit?.emergency ?? false,
    note: visit?.note ?? "",
    nextStep: visit?.nextStep ?? "",
    doctorId: visit?.doctorId || file.doctorId,
  };
}

const wireValue = (choice: string, other: string) => (choice === OTHER ? other.trim() : choice);

export default function OrthoVisitForm({
  patientId,
  file,
  visit,
  liveVisits,
  appointmentId,
  dentists,
  pickDentist,
  onClose,
  onBookNext,
}: {
  patientId: string;
  file: OrthoFile;
  /** The visit being changed; null records a new one. */
  visit: OrthoVisit | null;
  /** The patient's visits, live — the saved visit's photos are read from here. */
  liveVisits: OrthoVisit[];
  /** The appointment this visit belongs to (from `?orthoVisit=`), sent on create only. */
  appointmentId?: string;
  dentists: OrthoDentistOption[];
  /** Show the dentist picker from the start (Owner / Admin who is not a dentist himself). */
  pickDentist: boolean;
  onClose: () => void;
  onBookNext?: (visit: OrthoVisit) => void;
}) {
  const ar = useLanguage().language === "ar";
  const { clinicId } = useClinic();
  const { showToast } = useUI();

  const [draft, setDraft] = useState<Draft>(() => draftFrom(visit, file));
  /** The saved visit's id: the visit being changed, or the one this form just created. */
  const [visitId, setVisitId] = useState(visit?.id ?? "");
  /** True once this form created a NEW visit (the "Book next visit" button shows). */
  const [created, setCreated] = useState(false);
  const [showPicker, setShowPicker] = useState(pickDentist && !visit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedOnce, setSavedOnce] = useState(false);

  const aligners = file.appliance === "aligners";
  const live = visitId ? liveVisits.find((v) => v.id === visitId) ?? null : null;
  const editingExisting = !!visit;

  const edit = (change: Partial<Draft>) => {
    setError("");
    setDraft((d) => ({ ...d, ...change }));
  };

  const toggleDone = (id: string) => edit({ done: draft.done.includes(id) ? draft.done.filter((x) => x !== id) : [...draft.done, id] });

  const payload = () => ({
    date: draft.date,
    emergency: draft.emergency,
    // Kept in the list's own order, whatever order they were tapped in.
    done: ORTHO_DONE.filter((id) => draft.done.includes(id)),
    wireUpper: wireValue(draft.upper, draft.upperOther),
    wireLower: wireValue(draft.lower, draft.lowerOther),
    traysFrom: draft.traysFrom.trim(),
    traysTo: draft.traysTo.trim(),
    note: draft.note.trim(),
    nextStep: draft.nextStep.trim(),
  });

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    const isNew = !visitId;
    const r = await saveOrthoVisit({
      clinicId: clinicId ?? "",
      patientId,
      visit: payload(),
      ...(visitId ? { visitId } : {}),
      ...(isNew && appointmentId ? { appointmentId } : {}),
      ...(isNew && showPicker && draft.doctorId ? { doctorId: draft.doctorId } : {}),
    });
    setSaving(false);
    if (!r.ok) {
      // The server needs a dentist named (the caller has no dentist row of his own): show the
      // picker; everything typed stays.
      if (isNew && /choose the dentist/i.test(r.error)) setShowPicker(true);
      setError(refusalText(r.error, ar));
      return;
    }
    if (isNew) {
      setVisitId(r.visitId);
      setCreated(true);
    }
    setSavedOnce(true);
    showToast(ar ? "الزيارة اتحفظت" : "Visit saved", "success");
  };

  const addPhotos = async (files: File[]) => {
    if (!visitId) return;
    try {
      const uploaded = await uploadOrthoPhotoFiles(files, (ext) => orthoVisitPhotoPath(clinicId, visitId, ext));
      if (uploaded.length === 0) return;
      const r = await addOrthoPhotos({ clinicId: clinicId ?? "", target: "visit", patientId, visitId, photos: uploaded });
      if (!r.ok) showToast(refusalText(r.error, ar), "error");
      else showToast(ar ? `اتضاف ${uploaded.length} صورة` : `${uploaded.length} photo${uploaded.length === 1 ? "" : "s"} added`, "success");
    } catch (e) {
      console.error("Ortho visit photo upload failed", e);
      showToast(ar ? "الصورة مارفعتش" : "Photo upload failed", "error");
    }
  };

  const removePhoto = async (path: string) => {
    if (!visitId) return;
    const r = await removeOrthoPhoto({ clinicId: clinicId ?? "", target: "visit", patientId, visitId, path });
    showToast(r.ok ? (ar ? "الصورة اتشالت" : "Photo removed") : refusalText(r.error, ar), r.ok ? "success" : "error");
  };

  /** The visit to book after: the live record, or (before the listener catches up) what was saved. */
  const bookNext = () => {
    if (!onBookNext) return;
    const v: OrthoVisit = live ?? {
      id: visitId,
      patientId,
      caseId: "",
      appointmentId: appointmentId ?? "",
      date: draft.date,
      doctorId: draft.doctorId,
      doctorName: dentists.find((d) => d.id === draft.doctorId)?.name ?? "",
      emergency: draft.emergency,
      done: payload().done,
      wireUpper: payload().wireUpper,
      wireLower: payload().wireLower,
      traysFrom: null,
      traysTo: null,
      note: payload().note,
      nextStep: payload().nextStep,
      photos: [],
      removed: false,
      createdByName: "",
      updatedByName: "",
    };
    onBookNext(v);
  };

  const textarea = `${inputCls} min-h-24 py-3 font-normal resize-y`;
  const title = editingExisting ? (ar ? "تعديل الزيارة" : "Change this visit") : ar ? "سجّل زيارة النهاردة" : "Record today's visit";
  const doctorName = live?.doctorName || visit?.doctorName || "";

  return (
    <Panel title={title} onClose={onClose} ar={ar}>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={ar ? "تاريخ الزيارة" : "Visit date"}>
            <input type="date" dir="ltr" value={draft.date} onChange={(e) => edit({ date: e.target.value })} className={inputCls} required />
          </Field>
          {showPicker && !visitId ? (
            <Field label={ar ? "الدكتور اللي عمل الزيارة" : "Dentist who saw the patient"}>
              <select value={draft.doctorId} onChange={(e) => edit({ doctorId: e.target.value })} className={inputCls}>
                <option value="" disabled>
                  {ar ? "اختار الدكتور" : "Choose the dentist"}
                </option>
                {draft.doctorId && !dentists.some((d) => d.id === draft.doctorId) && <option value={draft.doctorId}>{file.doctorName || draft.doctorId}</option>}
                {dentists.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name || d.id}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            doctorName && (
              <div>
                <span className="mb-1.5 block text-sm font-bold text-ink-strong">{ar ? "الدكتور" : "Dentist"}</span>
                <p className="flex min-h-12 items-center text-[16px] font-bold text-ink">{doctorName}</p>
              </div>
            )
          )}
        </div>

        <fieldset>
          <legend className="mb-2 block text-sm font-bold text-ink-strong">{ar ? "اتعمل إيه؟ (اختار كل اللي اتعمل)" : "What was done? (tap all that apply)"}</legend>
          <div className="flex flex-wrap gap-2">
            {ORTHO_DONE.map((id) => {
              const on = draft.done.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleDone(id)}
                  className={`inline-flex min-h-12 items-center gap-2 rounded-xl border px-4 text-[15px] font-bold transition-colors active:scale-[0.98] ${
                    on ? "border-ortho bg-ortho-tint text-ortho" : "border-line-strong bg-surface text-ink-body hover:bg-surface-subtle"
                  }`}
                >
                  {on && <Check size={16} className="shrink-0" />}
                  {orthoDoneLabel(id, ar)}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <WireField label={ar ? "السلك العلوي" : "Upper wire"} choice={draft.upper} other={draft.upperOther} ar={ar} onChoice={(v) => edit({ upper: v })} onOther={(v) => edit({ upperOther: v })} />
          <WireField label={ar ? "السلك السفلي" : "Lower wire"} choice={draft.lower} other={draft.lowerOther} ar={ar} onChoice={(v) => edit({ lower: v })} onOther={(v) => edit({ lowerOther: v })} />
        </div>

        {aligners && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={ar ? "الأطقم من رقم" : "Trays given: from"}>
              <input type="number" inputMode="numeric" min={0} max={999} dir="ltr" value={draft.traysFrom} onChange={(e) => edit({ traysFrom: e.target.value })} className={inputCls} />
            </Field>
            <Field label={ar ? "لحد رقم" : "to"}>
              <input type="number" inputMode="numeric" min={0} max={999} dir="ltr" value={draft.traysTo} onChange={(e) => edit({ traysTo: e.target.value })} className={inputCls} />
            </Field>
          </div>
        )}

        <label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 ${draft.emergency ? "border-danger bg-danger-tint" : "border-line-strong bg-surface"}`}>
          <input type="checkbox" checked={draft.emergency} onChange={(e) => edit({ emergency: e.target.checked })} className="h-5 w-5 shrink-0 accent-danger" />
          <span className={`text-[15px] font-bold ${draft.emergency ? "text-danger" : "text-ink"}`}>{ar ? "زيارة طوارئ (مش في ميعادها)" : "Emergency visit (not a planned one)"}</span>
        </label>

        <Field label={ar ? "ملاحظة" : "Note"}>
          <textarea value={draft.note} onChange={(e) => edit({ note: e.target.value })} className={textarea} />
        </Field>
        <Field label={ar ? "الزيارة الجاية هنعمل إيه" : "Next visit: what to do"}>
          <input value={draft.nextStep} onChange={(e) => edit({ nextStep: e.target.value })} className={`${inputCls} font-normal`} />
        </Field>

        <div>
          <span className="mb-2 block text-sm font-bold text-ink-strong">{ar ? "صور الزيارة" : "Visit photos"}</span>
          {visitId ? (
            <OrthoPhotos photos={live?.photos ?? visit?.photos ?? []} max={ORTHO_VISIT_MAX_PHOTOS} canWrite onAdd={addPhotos} onRemove={removePhoto} />
          ) : (
            <p className="text-[15px] text-ink-muted">{ar ? "احفظ الزيارة الأول، وبعدها تقدر تضيف صور." : "Save the visit first, then you can add photos."}</p>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-danger-tint px-4 py-3 text-[15px] font-bold text-danger">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white transition-all hover:bg-ink active:scale-[0.98] disabled:opacity-50"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {visitId ? (ar ? "حفظ التعديل" : "Save changes") : ar ? "حفظ الزيارة" : "Save visit"}
          </button>
          {created && onBookNext && (
            <button
              type="button"
              onClick={bookNext}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-ortho-line bg-ortho-tint px-5 text-[15px] font-black text-ortho hover:bg-surface"
            >
              <CalendarPlus size={16} /> {ar ? "احجز الزيارة الجاية" : "Book next visit"}
            </button>
          )}
          {savedOnce && (
            <button type="button" onClick={onClose} className="inline-flex min-h-12 items-center justify-center rounded-xl px-4 text-[15px] font-bold text-ink-muted hover:bg-surface-muted">
              {ar ? "تمام، اقفل" : "Done"}
            </button>
          )}
        </div>
      </form>
    </Panel>
  );
}

function WireField({
  label,
  choice,
  other,
  ar,
  onChoice,
  onOther,
}: {
  label: string;
  choice: string;
  other: string;
  ar: boolean;
  onChoice: (v: string) => void;
  onOther: (v: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Field label={label}>
        <select value={choice} onChange={(e) => onChoice(e.target.value)} className={inputCls} dir="ltr">
          <option value="">{ar ? "— مفيش —" : "— none —"}</option>
          {ORTHO_WIRES.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
          <option value={OTHER}>{ar ? "مقاس تاني (اكتبه)" : "Other (type it)"}</option>
        </select>
      </Field>
      {choice === OTHER && (
        <input value={other} onChange={(e) => onOther(e.target.value)} className={inputCls} dir="ltr" placeholder={ar ? "اكتب السلك" : "Type the wire"} aria-label={label} />
      )}
    </div>
  );
}
