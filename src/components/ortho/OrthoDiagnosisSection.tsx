"use client";

/**
 * The diagnosis sheet in the patient's Ortho tab (spec 2026-12-11 §1a).
 *
 * Fold-out groups in the spec's order; each header carries a one-line summary of what is filled,
 * so a closed sheet still reads. The examination (complaint and general, bite, space, face and
 * habits) is the existing `OrthoFindingsForm`, reused as it is, so it sits in one fold-out; the
 * other groups are built here. One Save for the sheet, through /api/ortho/clinical; a refusal keeps
 * what was typed. Photos attach on their own, straight away, and are not part of the Save.
 *
 * Readers (anyone who may open the file) see the same sheet as text, with no Save.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { getDocs } from "firebase/firestore";
import { ChevronDown, ClipboardList, Loader2, PenLine, Save } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { getClinicCollection } from "@/lib/db-utils";
import { isDentistStaff } from "@/lib/staffRoles";
import { orthoFilePhotoPath } from "@/lib/storagePaths";
import { addOrthoPhotos, removeOrthoPhoto, saveOrthoFile } from "@/lib/orthoClinicalApi";
import { ORTHO_HABITS, type OrthoClinicalFindings } from "@/lib/orthoAi";
import { ORTHO_APPLIANCES, ORTHO_FILE_MAX_PHOTOS, orthoApplianceLabel, type OrthoFile } from "@/lib/ortho/clinical";
import OrthoFindingsForm from "./OrthoFindingsForm";
import OrthoPhotos, { uploadOrthoPhotoFiles } from "./OrthoPhotos";
import OrthoOldRecord from "./OrthoOldRecord";
import { usePatientOrthoClinical } from "./usePatientOrthoClinical";
import { Field, inputCls, NBSP, ORTHO_LABEL, refusalText } from "./orthoUi";

/** What the form edits. Numbers stay as typed text until the server cleans them. */
type Draft = {
  findings: OrthoClinicalFindings;
  sna: string;
  snb: string;
  anb: string;
  impa: string;
  cephOther: string;
  problemList: string;
  plan: string;
  extraction: OrthoFile["extraction"];
  extractionTeeth: string;
  appliance: OrthoFile["appliance"];
  expectedMonths: string;
  doctorId: string;
};

const numText = (n: number | null) => (n === null ? "" : String(n));

function draftFrom(f: OrthoFile): Draft {
  return {
    findings: f.findings,
    sna: numText(f.ceph.sna),
    snb: numText(f.ceph.snb),
    anb: numText(f.ceph.anb),
    impa: numText(f.ceph.impa),
    cephOther: f.ceph.other,
    problemList: f.problemList,
    plan: f.plan,
    extraction: f.extraction,
    extractionTeeth: f.extractionTeeth,
    appliance: f.appliance,
    expectedMonths: numText(f.expectedMonths),
    doctorId: f.doctorId,
  };
}

const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

/** Does the patient have a sheet at all? A missing doc reads as an empty sheet with no stamps. */
const hasSheet = (f: OrthoFile) => !!(f.updatedAt || f.updatedByName || f.patientName || f.doctorId || f.photos.length);

type Group = "exam" | "ceph" | "problems" | "plan" | "records";

export default function OrthoDiagnosisSection({ patientId, canWrite }: { patientId: string; canWrite: boolean }) {
  const ar = useLanguage().language === "ar";
  const { user } = useAuth();
  const { clinicId } = useClinic();
  const { showToast } = useUI();
  const { file, oldRecord, loading } = usePatientOrthoClinical(patientId, true);

  const base = useMemo(() => draftFrom(file), [file]);
  /** null = nothing typed; the sheet shows the stored values (and follows live changes). */
  const [draft, setDraft] = useState<Draft | null>(null);
  const shown = draft ?? base;
  const dirty = draft !== null && !same(draft, base);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [started, setStarted] = useState(false);
  const [open, setOpen] = useState<Group | null>(null);

  // The dentist list, for writers only (readers see the stored name).
  const [dentists, setDentists] = useState<{ id: string; name: string; uid: string }[]>([]);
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
      })
      .catch((e) => console.error("Dentist list could not be read", e));
    return () => {
      live = false;
    };
  }, [canWrite, clinicId]);

  // A sheet with no orthodontist yet: a dentist writing it is the natural default.
  const ownDentistId = dentists.find((d) => d.uid && d.uid === user?.uid)?.id ?? "";
  const doctorChoice = shown.doctorId || ownDentistId;

  const edit = (change: Partial<Draft>) => {
    setError("");
    setDraft((d) => ({ ...(d ?? base), ...change }));
  };

  const save = async () => {
    if (!dirty) return;
    setSaving(true);
    setError("");
    const d = shown;
    const r = await saveOrthoFile({
      clinicId: clinicId ?? "",
      patientId,
      file: {
        findings: d.findings,
        ceph: { sna: d.sna, snb: d.snb, anb: d.anb, impa: d.impa, other: d.cephOther },
        problemList: d.problemList,
        plan: d.plan,
        extraction: d.extraction,
        extractionTeeth: d.extractionTeeth,
        appliance: d.appliance,
        expectedMonths: d.expectedMonths,
      },
      ...(doctorChoice ? { doctorId: doctorChoice } : {}),
    });
    setSaving(false);
    if (!r.ok) {
      setError(refusalText(r.error, ar));
      return;
    }
    setDraft(null);
    showToast(ar ? "التشخيص اتحفظ" : "Diagnosis saved", "success");
  };

  const addPhotos = async (files: File[]) => {
    try {
      const uploaded = await uploadOrthoPhotoFiles(files, (ext) => orthoFilePhotoPath(clinicId, patientId, ext));
      if (uploaded.length === 0) return;
      const r = await addOrthoPhotos({ clinicId: clinicId ?? "", target: "file", patientId, photos: uploaded });
      if (!r.ok) showToast(refusalText(r.error, ar), "error");
      else showToast(ar ? `اتضاف ${uploaded.length} صورة` : `${uploaded.length} photo${uploaded.length === 1 ? "" : "s"} added`, "success");
    } catch (e) {
      console.error("Ortho photo upload failed", e);
      showToast(ar ? "الصورة مارفعتش" : "Photo upload failed", "error");
    }
  };

  const removePhoto = async (path: string) => {
    const r = await removeOrthoPhoto({ clinicId: clinicId ?? "", target: "file", patientId, path });
    showToast(r.ok ? (ar ? "الصورة اتشالت" : "Photo removed") : refusalText(r.error, ar), r.ok ? "success" : "error");
  };

  const toggle = (g: Group) => setOpen((o) => (o === g ? null : g));

  // ------------------------------------------------------------------ summaries
  const f = shown.findings;
  const cls = (c: string) => (c ? (ar ? `صنف${NBSP}${c}` : `Class${NBSP}${c}`) : "");
  const mm = (n: number | null) => (n === null ? "" : `${n}${NBSP}${ar ? "مم" : "mm"}`);
  const join = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");
  const examSummary = join([
    f.chiefComplaint && (f.chiefComplaint.length > 40 ? `${f.chiefComplaint.slice(0, 40)}…` : f.chiefComplaint),
    (f.molarRight || f.molarLeft) && (f.molarRight === f.molarLeft || !f.molarLeft ? cls(f.molarRight) : !f.molarRight ? cls(f.molarLeft) : `${cls(f.molarRight)}/${f.molarLeft}`),
    f.overjetMm !== null && `${ar ? "أوفرجيت" : "overjet"} ${mm(f.overjetMm)}`,
    f.overbiteMm !== null && `${ar ? "أوفربايت" : "overbite"} ${mm(f.overbiteMm)}`,
    f.crowdingUpperMm !== null && `${ar ? "تزاحم علوي" : "crowding U"} ${mm(f.crowdingUpperMm)}`,
    f.crowdingLowerMm !== null && `${ar ? "تزاحم سفلي" : "crowding L"} ${mm(f.crowdingLowerMm)}`,
    f.habits.length > 0 && (ar ? `${f.habits.length} عادات` : `${f.habits.length} habit${f.habits.length === 1 ? "" : "s"}`),
  ]);
  const cephSummary = join([
    shown.sna && `SNA ${shown.sna}`,
    shown.snb && `SNB ${shown.snb}`,
    shown.anb && `ANB ${shown.anb}`,
    shown.impa && `IMPA ${shown.impa}`,
    shown.cephOther,
  ]);
  const firstLine = (s: string) => {
    const l = s.split("\n").find((x) => x.trim()) ?? "";
    return l.length > 60 ? `${l.slice(0, 60)}…` : l;
  };
  const doctorName = dentists.find((d) => d.id === doctorChoice)?.name || (doctorChoice === file.doctorId ? file.doctorName : "");
  const planSummary = join([
    shown.appliance && orthoApplianceLabel(shown.appliance, ar),
    shown.extraction === "extraction" ? (ar ? "مع خلع" : "Extraction") : shown.extraction === "non_extraction" ? (ar ? "من غير خلع" : "Non-extraction") : "",
    shown.expectedMonths && (ar ? `${shown.expectedMonths}${NBSP}شهر` : `${shown.expectedMonths}${NBSP}months`),
    doctorName && `${ar ? "د." : "Dr"}${NBSP}${doctorName}`,
  ]);
  const photoSummary = file.photos.length ? (ar ? `${file.photos.length} صورة` : `${file.photos.length} photo${file.photos.length === 1 ? "" : "s"}`) : "";

  // ------------------------------------------------------------------ render
  const heading = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <ClipboardList size={20} className="text-ortho" />
        <h3 className="text-lg font-black text-ink">{ar ? "التشخيص" : "Diagnosis"}</h3>
        <span className={ORTHO_LABEL}>{ar ? "تقويم" : "Ortho"}</span>
      </div>
      {file.updatedByName && (
        <p className="text-sm text-ink-muted">
          {ar ? "آخر تعديل" : "Last changed by"} {file.updatedByName}
        </p>
      )}
    </div>
  );

  if (loading) {
    return (
      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
        {heading}
        <p className="flex items-center gap-2 text-[15px] text-ink-muted">
          <Loader2 size={16} className="animate-spin" /> {ar ? "بيحمّل…" : "Loading…"}
        </p>
      </section>
    );
  }

  if (!hasSheet(file) && !started) {
    return (
      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
        {heading}
        <p className="text-[15px] text-ink-muted">{ar ? "لسه مفيش تشخيص تقويم للمريض ده." : "No ortho diagnosis written for this patient yet."}</p>
        {canWrite && (
          <button
            type="button"
            onClick={() => {
              setStarted(true);
              setOpen("exam");
            }}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-ink-slab px-5 text-[15px] font-black text-white hover:bg-ink"
          >
            <PenLine size={16} /> {ar ? "اكتب التشخيص" : "Write diagnosis"}
          </button>
        )}
        {oldRecord && <OrthoOldRecord record={oldRecord} />}
      </section>
    );
  }

  const textarea = `${inputCls} min-h-28 py-3 font-normal resize-y`;

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 md:p-5">
      {heading}

      <Fold id="exam" open={open} onToggle={toggle} title={ar ? "الشكوى والفحص · العضة · المسافات · الوجه والعادات" : "Complaint and general · Bite · Space · Face and habits"} summary={examSummary} ar={ar}>
        {canWrite ? (
          <OrthoFindingsForm value={f} onChange={(next) => edit({ findings: next })} onSave={() => void save()} saving={saving} dirty={dirty} ar={ar} />
        ) : (
          <FindingsText f={f} ar={ar} />
        )}
      </Fold>

      <Fold id="ceph" open={open} onToggle={toggle} title={ar ? "قياسات السيفالومتري" : "Ceph numbers"} summary={cephSummary} ar={ar}>
        {canWrite ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(["sna", "snb", "anb", "impa"] as const).map((k) => (
                <Field key={k} label={`${k.toUpperCase()} (°)`}>
                  <input type="number" inputMode="decimal" step="0.5" dir="ltr" value={shown[k]} onChange={(e) => edit({ [k]: e.target.value })} className={inputCls} />
                </Field>
              ))}
            </div>
            <Field label={ar ? "قياسات تانية" : "Other values"}>
              <input value={shown.cephOther} onChange={(e) => edit({ cephOther: e.target.value })} className={inputCls} placeholder={ar ? "مثلًا FMA 28، Wits ‎-2" : "e.g. FMA 28, Wits -2"} />
            </Field>
          </div>
        ) : (
          <TextRows ar={ar} rows={[["SNA", shown.sna], ["SNB", shown.snb], ["ANB", shown.anb], ["IMPA", shown.impa], [ar ? "تانية" : "Other", shown.cephOther]]} />
        )}
      </Fold>

      <Fold id="problems" open={open} onToggle={toggle} title={ar ? "قائمة المشاكل" : "Problem list"} summary={firstLine(shown.problemList)} ar={ar}>
        {canWrite ? (
          <textarea value={shown.problemList} onChange={(e) => edit({ problemList: e.target.value })} className={textarea} placeholder={ar ? "كل مشكلة في سطر…" : "One problem per line…"} />
        ) : (
          <Para text={shown.problemList} ar={ar} />
        )}
      </Fold>

      <Fold id="plan" open={open} onToggle={toggle} title={ar ? "خطة العلاج" : "Treatment plan"} summary={planSummary} ar={ar}>
        {canWrite ? (
          <div className="space-y-3">
            <Field label={ar ? "الخطة" : "Plan"}>
              <textarea value={shown.plan} onChange={(e) => edit({ plan: e.target.value })} className={textarea} />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={ar ? "خلع" : "Extraction"}>
                <select value={shown.extraction} onChange={(e) => edit({ extraction: e.target.value as Draft["extraction"] })} className={inputCls}>
                  <option value="">—</option>
                  <option value="non_extraction">{ar ? "من غير خلع" : "Non-extraction"}</option>
                  <option value="extraction">{ar ? "مع خلع" : "Extraction"}</option>
                </select>
              </Field>
              {shown.extraction === "extraction" && (
                <Field label={ar ? "الأسنان اللي هتتخلع (FDI)" : "Teeth to extract (FDI)"}>
                  <input value={shown.extractionTeeth} onChange={(e) => edit({ extractionTeeth: e.target.value })} className={inputCls} placeholder="14, 24, 34, 44" dir="ltr" />
                </Field>
              )}
              <Field label={ar ? "نوع الجهاز" : "Appliance"}>
                <select value={shown.appliance} onChange={(e) => edit({ appliance: e.target.value as Draft["appliance"] })} className={inputCls}>
                  <option value="">—</option>
                  {ORTHO_APPLIANCES.map((a) => (
                    <option key={a} value={a}>
                      {orthoApplianceLabel(a, ar)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={ar ? "المدة المتوقعة (شهور)" : "Expected months"}>
                <input type="number" inputMode="numeric" min={1} max={120} dir="ltr" value={shown.expectedMonths} onChange={(e) => edit({ expectedMonths: e.target.value })} className={inputCls} />
              </Field>
              <Field label={ar ? "دكتور التقويم" : "Orthodontist"}>
                <select value={doctorChoice} onChange={(e) => edit({ doctorId: e.target.value })} className={inputCls}>
                  <option value="">—</option>
                  {doctorChoice && !dentists.some((d) => d.id === doctorChoice) && <option value={doctorChoice}>{file.doctorName || doctorChoice}</option>}
                  {dentists.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name || d.id}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Para text={shown.plan} ar={ar} />
            <TextRows
              ar={ar}
              rows={[
                [ar ? "خلع" : "Extraction", shown.extraction === "extraction" ? join([ar ? "مع خلع" : "Extraction", shown.extractionTeeth]) : shown.extraction === "non_extraction" ? (ar ? "من غير خلع" : "Non-extraction") : ""],
                [ar ? "نوع الجهاز" : "Appliance", shown.appliance ? orthoApplianceLabel(shown.appliance, ar) : ""],
                [ar ? "المدة المتوقعة" : "Expected", shown.expectedMonths ? (ar ? `${shown.expectedMonths} شهر` : `${shown.expectedMonths} months`) : ""],
                [ar ? "دكتور التقويم" : "Orthodontist", file.doctorName],
              ]}
            />
          </div>
        )}
      </Fold>

      <Fold id="records" open={open} onToggle={toggle} title={ar ? "الصور والأشعة" : "Records"} summary={photoSummary} ar={ar}>
        <OrthoPhotos photos={file.photos} max={ORTHO_FILE_MAX_PHOTOS} canWrite={canWrite} onAdd={addPhotos} onRemove={removePhoto} />
      </Fold>

      {canWrite && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !dirty}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white transition-all hover:bg-ink active:scale-[0.98] disabled:opacity-50"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} {ar ? "حفظ التشخيص" : "Save diagnosis"}
          </button>
          {dirty && !saving && <span className="text-sm font-bold text-ink-muted">{ar ? "فيه تغييرات لسه ما اتحفظتش" : "Unsaved changes"}</span>}
          {error && (
            <p role="alert" className="basis-full rounded-xl bg-danger-tint px-4 py-3 text-[15px] font-bold text-danger">
              {error}
            </p>
          )}
        </div>
      )}

      {oldRecord && <OrthoOldRecord record={oldRecord} />}
    </section>
  );
}

// ------------------------------------------------------------------ small parts

function Fold({ id, open, onToggle, title, summary, ar, children }: { id: Group; open: Group | null; onToggle: (g: Group) => void; title: string; summary: string; ar: boolean; children: ReactNode }) {
  const isOpen = open === id;
  return (
    <div className="rounded-2xl border border-line">
      <button type="button" onClick={() => onToggle(id)} aria-expanded={isOpen} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-start">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-black text-ink">{title}</span>
          <span className={`block truncate text-sm ${summary ? "text-ink-body" : "text-ink-faint"}`}>{summary || (ar ? "فاضي" : "Not filled")}</span>
        </span>
        <ChevronDown size={18} className={`shrink-0 text-ink-muted transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>
      {isOpen && <div className="border-t border-line p-4">{children}</div>}
    </div>
  );
}

function Para({ text, ar }: { text: string; ar: boolean }) {
  return text ? <p className="whitespace-pre-wrap text-[15px] text-ink-body">{text}</p> : <p className="text-[15px] text-ink-faint">{ar ? "فاضي" : "Not filled"}</p>;
}

function TextRows({ rows, ar }: { rows: [string, string][]; ar: boolean }) {
  const filled = rows.filter(([, v]) => v);
  if (filled.length === 0) return <p className="text-[15px] text-ink-faint">{ar ? "فاضي" : "Not filled"}</p>;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[15px] sm:grid-cols-2">
      {filled.map(([k, v]) => (
        <div key={k} className="flex flex-wrap gap-x-2">
          <dt className="font-bold text-ink-muted">{k}</dt>
          <dd className="text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The examination as text, in the spec's four groups, for staff who read but do not write. */
function FindingsText({ f, ar }: { f: OrthoClinicalFindings; ar: boolean }) {
  const L = (en: string, a: string) => (ar ? a : en);
  const cls = (c: string) => (c ? L(`Class ${c}`, `صنف ${c}`) : "");
  const mm = (n: number | null) => (n === null ? "" : `${n} ${L("mm", "مم")}`);
  const word: Record<string, [string, string]> = {
    primary: ["Primary", "لبني"],
    mixed: ["Mixed", "مختلط"],
    permanent: ["Permanent", "دائم"],
    growing: ["Growing", "في مرحلة نمو"],
    nearly_complete: ["Nearly complete", "شبه مكتمل"],
    complete: ["Complete", "مكتمل"],
    good: ["Good", "جيدة"],
    fair: ["Fair", "متوسطة"],
    poor: ["Poor", "ضعيفة"],
    straight: ["Straight", "مستقيم"],
    convex: ["Convex", "محدب"],
    concave: ["Concave", "مقعر"],
    competent: ["Competent", "منطبقة"],
    incompetent: ["Incompetent", "غير منطبقة"],
    coincident: ["Coincident", "متطابق"],
    upper_left: ["Upper shifted left", "العلوي لليسار"],
    upper_right: ["Upper shifted right", "العلوي لليمين"],
    lower_left: ["Lower shifted left", "السفلي لليسار"],
    lower_right: ["Lower shifted right", "السفلي لليمين"],
    none: ["None", "لا يوجد"],
    anterior: ["Anterior", "أمامية"],
    posterior_unilateral: ["Posterior, one side", "خلفية من جهة"],
    posterior_bilateral: ["Posterior, both sides", "خلفية من الجهتين"],
    anterior_and_posterior: ["Anterior and posterior", "أمامية وخلفية"],
    thumb_sucking: ["Thumb sucking", "مص الإصبع"],
    mouth_breathing: ["Mouth breathing", "تنفس من الفم"],
    tongue_thrust: ["Tongue thrust", "دفع اللسان"],
    nail_biting: ["Nail biting", "قضم الأظافر"],
    lip_biting: ["Lip biting", "عض الشفة"],
    bruxism: ["Bruxism", "صرير الأسنان"],
  };
  const w = (v: string) => (v && word[v] ? L(word[v][0], word[v][1]) : v || "");
  const habits = f.habits.filter((h) => (ORTHO_HABITS as readonly string[]).includes(h)).map(w).join("، ");

  const groups: [string, [string, string][]][] = [
    [
      L("Complaint and general", "الشكوى والحالة العامة"),
      [
        [L("Chief complaint", "شكوى المريض"), f.chiefComplaint],
        [L("Dentition", "الإسنان"), w(f.dentition)],
        [L("Growth", "النمو"), w(f.growth)],
        [L("Oral hygiene", "نظافة الفم"), w(f.oralHygiene)],
        [L("Gums", "اللثة"), f.periodontal],
        [L("Jaw joint", "المفصل الفكي"), f.tmj],
      ],
    ],
    [
      L("Bite", "العضة"),
      [
        [L("Molar R / L", "الضروس يمين / شمال"), [cls(f.molarRight), cls(f.molarLeft)].filter(Boolean).join(" / ")],
        [L("Canine R / L", "الأنياب يمين / شمال"), [cls(f.canineRight), cls(f.canineLeft)].filter(Boolean).join(" / ")],
        [L("Overjet", "أوفرجيت"), mm(f.overjetMm)],
        [L("Overbite", "أوفربايت"), mm(f.overbiteMm)],
        [L("Crossbite", "عضة معكوسة"), w(f.crossbite)],
        [L("Midline", "خط المنتصف"), w(f.midline)],
      ],
    ],
    [
      L("Space", "المسافات"),
      [
        [L("Upper crowding", "تزاحم علوي"), mm(f.crowdingUpperMm)],
        [L("Lower crowding", "تزاحم سفلي"), mm(f.crowdingLowerMm)],
        [L("Missing teeth", "أسنان ناقصة"), f.missingTeeth],
        [L("Impacted teeth", "أسنان منطمرة"), f.impactedTeeth],
      ],
    ],
    [
      L("Face and habits", "الوجه والعادات"),
      [
        [L("Profile", "البروفايل"), w(f.profile)],
        [L("Lips", "الشفايف"), w(f.lips)],
        [L("Habits", "العادات"), habits],
      ],
    ],
  ];

  return (
    <div className="space-y-4">
      {groups.map(([title, rows]) => (
        <div key={title}>
          <h5 className="mb-1.5 text-sm font-black text-ink">{title}</h5>
          <TextRows rows={rows} ar={ar} />
        </div>
      ))}
      {f.notes && (
        <div>
          <h5 className="mb-1.5 text-sm font-black text-ink">{L("Examiner's notes", "ملاحظات الفاحص")}</h5>
          <Para text={f.notes} ar={ar} />
        </div>
      )}
    </div>
  );
}
