"use client";

/**
 * The visits in the patient's Ortho tab (spec 2026-12-11 §1b): the case stage, "Record today's
 * visit", and one card per visit, newest first.
 *
 * The parent reads the record once (usePatientOrthoClinical) and hands down the sheet and the
 * visits; every write goes through /api/ortho/clinical (lib/orthoClinicalApi), which never throws.
 *
 * `?orthoVisit=<appointmentId>` (the "Ortho record" button on the dentist's home and chair mode)
 * opens the form for that appointment — read after mount, in an effect, because on an in-app link
 * the page renders before the address changes. It is handled once per appointment: when a visit
 * for that appointment already exists, that visit opens for editing instead of a second one.
 */

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getDocs } from "firebase/firestore";
import { Check, Loader2, PenLine, Plus, Stethoscope, Trash2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { getClinicCollection } from "@/lib/db-utils";
import { isDentistStaff } from "@/lib/staffRoles";
import { removeOrthoVisit, setOrthoStage } from "@/lib/orthoClinicalApi";
import { ORTHO_STAGES, ORTHO_VISIT_MAX_PHOTOS, orthoDoneLabel, orthoStageLabel, type OrthoFile, type OrthoStage, type OrthoVisit } from "@/lib/ortho/clinical";
import OrthoPhotos from "./OrthoPhotos";
import OrthoVisitForm, { type OrthoDentistOption } from "./OrthoVisitForm";
import { fmtDay, NBSP, ORTHO_LABEL, refusalText } from "./orthoUi";

/** Which form is open: none, a new visit (maybe for an appointment), or an existing visit. */
type FormTarget = { kind: "new"; appointmentId: string; n: number } | { kind: "edit"; visitId: string } | null;

const NO_PHOTOS_CHANGE = async () => {};

export default function OrthoVisitsSection({
  patientId,
  canWrite,
  canRemove,
  file,
  visits,
  loading,
  onBookNext,
}: {
  patientId: string;
  canWrite: boolean;
  canRemove: boolean;
  file: OrthoFile;
  /** Newest first, removed ones already left out. */
  visits: OrthoVisit[];
  loading: boolean;
  /** Opens the booking pop-up for the next visit; the button is hidden while this is absent. */
  onBookNext?: (visit: OrthoVisit) => void;
}) {
  const ar = useLanguage().language === "ar";
  const { user } = useAuth();
  const { clinicId, isAdmin } = useClinic();
  const { showToast, confirm } = useUI();
  const searchParams = useSearchParams();

  const [form, setForm] = useState<FormTarget>(null);
  const [removing, setRemoving] = useState("");

  // ------------------------------------------------------------------ dentists (writers only)
  const [dentists, setDentists] = useState<OrthoDentistOption[]>([]);
  const [dentistsRead, setDentistsRead] = useState(false);
  useEffect(() => {
    if (!canWrite || !clinicId) return;
    let live = true;
    getDocs(getClinicCollection("staff"))
      .then((snap) => {
        if (!live) return;
        setDentists(
          snap.docs
            .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
            .filter((s) => isDentistStaff(s.data as Parameters<typeof isDentistStaff>[0]))
            .map((s) => ({ id: s.id, name: typeof s.data.name === "string" ? s.data.name : "", uid: typeof s.data.uid === "string" ? s.data.uid : "" }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
        setDentistsRead(true);
      })
      .catch((e) => {
        console.error("Dentist list could not be read", e);
        if (live) setDentistsRead(true);
      });
    return () => {
      live = false;
    };
  }, [canWrite, clinicId]);
  /** A dentist recording his own visit is the doctor; Owner / Admin without a dentist row pick one. */
  const ownDentistRow = !!user?.uid && dentists.some((d) => d.uid === user.uid);
  const pickDentist = isAdmin && dentistsRead && !ownDentistRow;

  // ------------------------------------------------------------------ ?orthoVisit=<appointmentId>
  const handled = useRef("");
  const wantedAppointment = searchParams?.get("orthoVisit") ?? "";
  useEffect(() => {
    if (!canWrite || loading || !wantedAppointment || handled.current === wantedAppointment) return;
    handled.current = wantedAppointment;
    const existing = visits.find((v) => v.appointmentId === wantedAppointment);
    // Opening the form from a link the page was reached by; deliberate, once per appointment.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForm(existing ? { kind: "edit", visitId: existing.id } : { kind: "new", appointmentId: wantedAppointment, n: Date.now() });
  }, [canWrite, loading, wantedAppointment, visits]);

  // ------------------------------------------------------------------ stage and tray
  const [pendingStage, setPendingStage] = useState<OrthoStage | null>(null);
  const stage = pendingStage ?? file.stage;
  const changeStage = async (next: OrthoStage) => {
    if (!canWrite || pendingStage || next === file.stage) return;
    setPendingStage(next);
    const r = await setOrthoStage({ clinicId: clinicId ?? "", patientId, stage: next });
    // On success the live sheet already says the new stage (or soon will); on failure it never
    // changed, so dropping the pending step puts the stepper back.
    setPendingStage(null);
    if (!r.ok) showToast(refusalText(r.error, ar), "error");
  };

  const [trayText, setTrayText] = useState<string | null>(null);
  const [traySaving, setTraySaving] = useState(false);
  const trayShown = trayText ?? (file.currentTray === null ? "" : String(file.currentTray));
  const saveTray = async () => {
    if (trayText === null || traySaving) return;
    const t = trayText.trim();
    const n = t === "" ? null : Math.round(Number(t));
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 999)) {
      showToast(ar ? "اكتب رقم طقم صحيح" : "Type a valid tray number", "error");
      return;
    }
    if (n === file.currentTray) {
      setTrayText(null);
      return;
    }
    setTraySaving(true);
    const r = await setOrthoStage({ clinicId: clinicId ?? "", patientId, stage: file.stage, currentTray: n });
    setTraySaving(false);
    if (!r.ok) {
      showToast(refusalText(r.error, ar), "error");
      return;
    }
    setTrayText(null);
    showToast(ar ? "رقم الطقم اتحفظ" : "Tray number saved", "success");
  };

  // ------------------------------------------------------------------ remove
  const remove = async (v: OrthoVisit) => {
    const ok = await confirm(ar ? `تشيل زيارة ${fmtDay(v.date, ar)}؟` : `Remove the visit of ${fmtDay(v.date, ar)}?`, {
      confirmLabel: ar ? "شيل" : "Remove",
      cancelLabel: ar ? "إلغاء" : "Cancel",
      tone: "danger",
    });
    if (!ok) return;
    setRemoving(v.id);
    const r = await removeOrthoVisit({ clinicId: clinicId ?? "", visitId: v.id });
    setRemoving("");
    if (!r.ok) showToast(refusalText(r.error, ar), "error");
    else {
      showToast(ar ? "الزيارة اتشالت" : "Visit removed", "success");
      if (form?.kind === "edit" && form.visitId === v.id) setForm(null);
    }
  };

  // ------------------------------------------------------------------ render
  const editing = form?.kind === "edit" ? visits.find((v) => v.id === form.visitId) ?? null : null;
  const formOpen = form !== null && (form.kind === "new" || editing !== null);
  const stageIndex = ORTHO_STAGES.indexOf(stage);

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Stethoscope size={20} className="text-ortho" />
          <h3 className="text-lg font-black text-ink">{ar ? "الزيارات" : "Visits"}</h3>
          <span className={ORTHO_LABEL}>{ar ? "تقويم" : "Ortho"}</span>
        </div>
        {canWrite && !formOpen && !loading && (
          <button
            type="button"
            onClick={() => setForm({ kind: "new", appointmentId: "", n: Date.now() })}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-ink-slab px-5 text-[15px] font-black text-white hover:bg-ink"
          >
            <Plus size={16} /> {ar ? "سجّل زيارة النهاردة" : "Record today's visit"}
          </button>
        )}
      </div>

      {loading ? (
        <p className="flex items-center gap-2 text-[15px] text-ink-muted">
          <Loader2 size={16} className="animate-spin" /> {ar ? "بيحمّل…" : "Loading…"}
        </p>
      ) : (
        <>
          {/* The case stage */}
          <div className="space-y-2">
            <p className="text-sm font-bold text-ink-strong">{ar ? "الحالة وصلت لفين" : "Where the case is"}</p>
            <div className="flex flex-wrap items-end gap-3">
              <ol className="flex flex-wrap gap-2">
                {ORTHO_STAGES.map((s, i) => {
                  const current = s === stage;
                  const past = i < stageIndex;
                  const busy = pendingStage === s;
                  const cls = current
                    ? "border-ortho bg-ortho text-white"
                    : past
                      ? "border-ortho-line bg-ortho-tint text-ortho"
                      : "border-line-strong bg-surface text-ink-muted";
                  const body = (
                    <>
                      {busy ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : past ? (
                        <Check size={15} />
                      ) : (
                        <span className="font-figure text-sm opacity-80">{i + 1}</span>
                      )}
                      {orthoStageLabel(s, ar)}
                    </>
                  );
                  return (
                    <li key={s}>
                      {canWrite ? (
                        <button
                          type="button"
                          onClick={() => void changeStage(s)}
                          disabled={!!pendingStage}
                          aria-current={current ? "step" : undefined}
                          className={`inline-flex min-h-12 items-center gap-2 rounded-xl border px-4 text-[15px] font-bold transition-colors disabled:cursor-wait ${cls} ${current ? "" : "hover:border-ortho"}`}
                        >
                          {body}
                        </button>
                      ) : (
                        <span aria-current={current ? "step" : undefined} className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-[15px] font-bold ${cls}`}>
                          {body}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
              {file.appliance === "aligners" &&
                (canWrite ? (
                  <label className="flex items-center gap-2">
                    <span className="text-[15px] font-bold text-ink-strong">{ar ? "الطقم الحالي" : "Current tray"}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={999}
                      dir="ltr"
                      value={trayShown}
                      onChange={(e) => setTrayText(e.target.value)}
                      onBlur={() => void saveTray()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void saveTray();
                        }
                      }}
                      disabled={traySaving}
                      className="min-h-12 w-24 rounded-xl border border-line-strong bg-surface px-3 text-center text-[16px] font-bold text-ink outline-none focus:border-ink focus:ring-2 focus:ring-accent/40 disabled:bg-surface-muted"
                    />
                    {traySaving && <Loader2 size={16} className="animate-spin text-ink-muted" />}
                  </label>
                ) : (
                  file.currentTray !== null && (
                    <p className="text-[15px] text-ink-body">
                      {ar ? "الطقم الحالي" : "Current tray"}: <span className="font-figure font-bold text-ink">{file.currentTray}</span>
                    </p>
                  )
                ))}
            </div>
          </div>

          {form && formOpen && (
            <OrthoVisitForm
              key={form.kind === "new" ? `new-${form.n}` : `edit-${form.visitId}`}
              patientId={patientId}
              file={file}
              visit={editing}
              liveVisits={visits}
              {...(form.kind === "new" && form.appointmentId ? { appointmentId: form.appointmentId } : {})}
              dentists={dentists}
              pickDentist={pickDentist}
              onClose={() => setForm(null)}
              {...(onBookNext ? { onBookNext } : {})}
            />
          )}

          {visits.length === 0 ? (
            <p className="text-[15px] text-ink-muted">{ar ? "لسه مفيش زيارات متسجلة." : "No visits recorded yet."}</p>
          ) : (
            <ul className="space-y-3">
              {visits.map((v) => (
                <VisitCard
                  key={v.id}
                  v={v}
                  ar={ar}
                  canWrite={canWrite}
                  canRemove={canRemove}
                  removing={removing === v.id}
                  onEdit={() => setForm({ kind: "edit", visitId: v.id })}
                  onRemove={() => void remove(v)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function VisitCard({
  v,
  ar,
  canWrite,
  canRemove,
  removing,
  onEdit,
  onRemove,
}: {
  v: OrthoVisit;
  ar: boolean;
  canWrite: boolean;
  canRemove: boolean;
  removing: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const wires = [v.wireUpper && `${ar ? "علوي" : "Upper"}: ${v.wireUpper}`, v.wireLower && `${ar ? "سفلي" : "Lower"}: ${v.wireLower}`].filter(Boolean).join(" · ");
  const trays =
    v.traysFrom !== null || v.traysTo !== null
      ? v.traysFrom !== null && v.traysTo !== null && v.traysFrom !== v.traysTo
        ? `${v.traysFrom}–${v.traysTo}`
        : String(v.traysFrom ?? v.traysTo)
      : "";
  const edited = !!v.updatedByName && v.updatedByName !== v.createdByName;

  return (
    <li className="space-y-3 rounded-2xl border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-[16px] font-black text-ink whitespace-nowrap">{fmtDay(v.date, ar)}</span>
            {v.emergency && <span className="inline-flex items-center rounded-full bg-danger-tint px-3 py-0.5 text-sm font-black text-danger">{ar ? "طوارئ" : "Emergency"}</span>}
          </p>
          {v.doctorName && <p className="text-[15px] text-ink-body">{`${ar ? "د." : "Dr"}${NBSP}${v.doctorName}`}</p>}
        </div>
        {(canWrite || canRemove) && (
          <div className="flex shrink-0 items-center gap-2">
            {canWrite && (
              <button type="button" onClick={onEdit} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line-strong px-4 text-[15px] font-bold text-ink hover:bg-surface-subtle">
                <PenLine size={15} /> {ar ? "تعديل" : "Edit"}
              </button>
            )}
            {canRemove && (
              <button
                type="button"
                onClick={onRemove}
                disabled={removing}
                aria-label={ar ? "شيل الزيارة" : "Remove visit"}
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-3 text-[15px] font-bold text-danger hover:bg-danger-tint disabled:opacity-50"
              >
                {removing ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                <span className="hidden sm:inline">{ar ? "شيل" : "Remove"}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {v.done.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {v.done.map((id) => (
            <li key={id} className="rounded-full border border-ortho-line bg-ortho-tint px-3 py-1 text-sm font-bold text-ortho">
              {orthoDoneLabel(id, ar)}
            </li>
          ))}
        </ul>
      )}

      {(wires || trays) && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-[15px]">
          {wires && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-bold text-ink-muted">{ar ? "السلك" : "Wires"}</dt>
              <dd className="text-ink" dir="auto">
                {wires}
              </dd>
            </div>
          )}
          {trays && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-bold text-ink-muted">{ar ? "الأطقم" : "Trays"}</dt>
              <dd className="font-figure text-ink">{trays}</dd>
            </div>
          )}
        </dl>
      )}

      {v.note && <p className="whitespace-pre-wrap text-[15px] text-ink-body">{v.note}</p>}
      {v.nextStep && (
        <p className="text-[15px] text-ink-body">
          <span className="font-bold text-ink-muted">{ar ? "الزيارة الجاية:" : "Next time:"}</span> {v.nextStep}
        </p>
      )}

      {v.photos.length > 0 && <OrthoPhotos photos={v.photos} max={ORTHO_VISIT_MAX_PHOTOS} canWrite={false} onAdd={NO_PHOTOS_CHANGE} onRemove={NO_PHOTOS_CHANGE} />}

      {edited && <p className="text-sm text-ink-muted">{ar ? `اتعدّلت بواسطة ${v.updatedByName}` : `Edited by ${v.updatedByName}`}</p>}
    </li>
  );
}
