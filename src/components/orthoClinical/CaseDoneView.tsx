"use client";

/**
 * A finished ortho clinical case, read from top to bottom: the film and what it says, the photos,
 * the diagnosis and the plan. Nothing here can be changed; "Edit again" reopens the case and the
 * four steps come back.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2, PencilLine, X } from "lucide-react";
import { analyzeCeph } from "@/lib/orthoClinical/cephMath";
import {
  CEPH_LANDMARK_IDS, DIAGNOSIS_SECTION_KEYS, ORTHO_PHOTO_SLOTS, PLAN_SECTION_KEYS,
  type OrthoClinicalCase, type OrthoNote, type OrthoNoteKind, type OrthoPhoto, type OrthoPhotoSlot,
} from "@/lib/orthoClinical/types";
import { NBSP, ORTHO_LABEL, ORTHO_SURFACE } from "@/components/ortho/orthoUi";

type Words = { en: string; ar: string };

/** Headings for the fixed section keys. Clinical words stay English in Arabic, as dentists say them. */
const SECTION_WORDS: Record<string, Words> = {
  chief_complaint: { en: "Chief complaint", ar: "شكوى المريض" },
  extraoral: { en: "Extraoral examination", ar: "الفحص خارج الفم" },
  intraoral: { en: "Intraoral examination", ar: "الفحص داخل الفم" },
  functional: { en: "Functional assessment", ar: "الفحص الوظيفي" },
  cephalometric: { en: "Cephalometric findings", ar: "قياسات الـ Ceph" },
  skeletal: { en: "Skeletal pattern", ar: "الـ Skeletal" },
  dental: { en: "Dental findings", ar: "الأسنان (Dental)" },
  soft_tissue: { en: "Soft tissue", ar: "الـ Soft tissue" },
  problem_list: { en: "Problem list", ar: "قائمة المشاكل" },
  summary: { en: "Diagnostic summary", ar: "ملخص التشخيص" },
  objectives: { en: "Treatment objectives", ar: "أهداف العلاج" },
  extractions: { en: "Extractions", ar: "الخلع" },
  appliance: { en: "Appliance", ar: "الجهاز (Appliance)" },
  sequence: { en: "Treatment sequence", ar: "خطوات العلاج" },
  anchorage: { en: "Anchorage", ar: "الـ Anchorage" },
  adjuncts: { en: "Adjuncts", ar: "إضافات مساعدة" },
  retention: { en: "Retention", ar: "التثبيت (Retention)" },
  duration: { en: "Estimated duration", ar: "المدة المتوقعة" },
  notes: { en: "Notes", ar: "ملاحظات" },
};

const SLOT_WORDS: Record<OrthoPhotoSlot, Words> = {
  face_front: { en: "Face, at rest", ar: "الوجه من قدام" },
  face_smile: { en: "Face, smiling", ar: "الوجه بابتسامة" },
  face_profile: { en: "Profile", ar: "بروفايل" },
  intra_front: { en: "Teeth, front", ar: "الأسنان من قدام" },
  intra_right: { en: "Right side", ar: "الجنب اليمين" },
  intra_left: { en: "Left side", ar: "الجنب الشمال" },
  intra_upper: { en: "Upper arch", ar: "الفك العلوي" },
  intra_lower: { en: "Lower arch", ar: "الفك السفلي" },
  extra: { en: "Other", ar: "صورة تانية" },
};

const pick = (w: Words, ar: boolean) => (ar ? w.ar : w.en);

/** A key the map does not know (a newer build wrote it) still gets a readable heading. */
function sectionHeading(key: string, ar: boolean): string {
  const known = SECTION_WORDS[key];
  if (known) return pick(known, ar);
  const plain = key.replace(/_/g, " ").trim();
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : "—";
}

/** "24 Dec 2026" / "24 ديسمبر 2026", digits 0-9 in both, never split across lines. */
function fmtStamp(ms: number, ar: boolean): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms)
    .toLocaleDateString(ar ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", year: "numeric" })
    .replace(/ /g, NBSP);
}

const CARD = "rounded-2xl border border-line bg-surface p-4 md:p-6";
const CARD_TITLE = "text-[15px] font-black text-ink md:text-lg";
const QUIET = "text-sm text-ink-muted";

export default function CaseDoneView({
  ar,
  orthoCase,
  canReopen,
  busy,
  onReopen,
  backHref,
}: {
  ar: boolean;
  orthoCase: OrthoClinicalCase;
  /** Only someone who may edit clinical records, in a clinic that is not read-only. */
  canReopen: boolean;
  busy: boolean;
  onReopen: () => void;
  backHref: string;
}) {
  const [viewing, setViewing] = useState<OrthoPhoto | null>(null);
  const { ceph } = orthoCase;
  const film = ceph.image;

  const findings = useMemo(() => {
    if (!film) return [];
    try {
      return analyzeCeph(ceph.landmarks, { width: film.width, height: film.height }, ceph.mmPerPx).summary.lines;
    } catch {
      // The summary is a convenience on this page; a film with odd points must not take the page down.
      return [];
    }
  }, [film, ceph.landmarks, ceph.mmPerPx]);

  const points = useMemo(
    () => CEPH_LANDMARK_IDS.flatMap((id) => {
      const p = ceph.landmarks[id];
      return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? [{ id, x: p.x, y: p.y }] : [];
    }),
    [ceph.landmarks],
  );

  // The standard views first, in their fixed order, then the extras as they were added.
  const photos = useMemo(
    () => [...(orthoCase.photos || [])].sort(
      (a, b) => ORTHO_PHOTO_SLOTS.indexOf(a.slot) - ORTHO_PHOTO_SLOTS.indexOf(b.slot) || a.addedAtMs - b.addedAtMs,
    ),
    [orthoCase.photos],
  );

  useEffect(() => {
    if (!viewing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setViewing(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [viewing]);

  const Back = ar ? ArrowRight : ArrowLeft;
  const handMoved = new Set(ceph.moved || []).size;
  const updated = fmtStamp(orthoCase.updatedAtMs, ar);
  const filmRatio = film && film.width > 0 && film.height > 0 ? `${film.width} / ${film.height}` : "4 / 5";

  return (
    <div className="space-y-4 md:space-y-5 animate-in fade-in">
      {/* --- what this is, and the two ways on ---------------------------------------------- */}
      <section className={`rounded-[1.5rem] p-5 md:p-6 ${ORTHO_SURFACE}`}>
        <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={ORTHO_LABEL}>{ar ? "حالة تقويم" : "Ortho case"}</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ok-tint px-3 py-1 text-sm font-bold text-ok">
                <CheckCircle2 size={15} />
                {ar ? "خلصت" : "Finished"}
              </span>
            </div>
            <h2 className="mt-3 break-words text-xl font-black text-ink">{orthoCase.patientName || (ar ? "حالة تقويم" : "Ortho case")}</h2>
            {(updated || orthoCase.updatedByName) && (
              <p className="mt-1 text-sm text-ink-body">
                {updated && (
                  <span className="whitespace-nowrap">
                    {ar ? "آخر تعديل" : "Last updated"} {updated}
                  </span>
                )}
                {updated && orthoCase.updatedByName && " · "}
                {orthoCase.updatedByName && <span className="break-words">{orthoCase.updatedByName}</span>}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            {canReopen && (
              <button
                type="button"
                onClick={onReopen}
                disabled={busy}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-[15px] font-bold text-ink-strong hover:bg-surface-muted disabled:opacity-50"
              >
                {busy ? <Loader2 size={18} className="animate-spin" /> : <PencilLine size={18} />}
                {ar ? "عدّل تاني" : "Edit again"}
              </button>
            )}
            <Link
              href={backHref}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink"
            >
              <Back size={18} />
              {ar ? "رجوع لملف المريض" : "Back to patient"}
            </Link>
          </div>
        </div>
      </section>

      {/* --- the film and what it says ------------------------------------------------------ */}
      <section className={CARD}>
        <h3 className={CARD_TITLE}>{ar ? "تحليل الـ Ceph" : "Cephalometric analysis"}</h3>
        {!film ? (
          <p className={`mt-2 ${QUIET}`}>
            {ceph.skipped ? (ar ? "الخطوة دي اتأجّلت." : "This step was skipped.") : ar ? "مفيش أشعة Ceph في الحالة." : "No ceph film was added."}
          </p>
        ) : (
          <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,260px)_minmax(0,1fr)] md:items-start">
            {/* The film is always drawn left-to-right, so the points sit where they were placed. */}
            <div dir="ltr" className="relative mx-auto w-full max-w-[260px] overflow-hidden rounded-xl border border-line bg-ink-slab" style={{ aspectRatio: filmRatio }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={film.url} alt={ar ? "أشعة الـ Ceph" : "Lateral ceph film"} className="absolute inset-0 size-full object-fill" loading="lazy" />
              {points.map((p) => (
                <span
                  key={p.id}
                  aria-hidden
                  className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-1 ring-ink-slab"
                  style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                />
              ))}
            </div>
            <div className="min-w-0">
              {findings.length > 0 ? (
                <ul className="space-y-2">
                  {findings.map((line, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-[15px] font-bold text-ink">
                      <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-ortho" />
                      <span className="min-w-0 break-words">{pick(line, ar)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={QUIET}>
                  {points.length === 0
                    ? ar ? "الأشعة موجودة، بس النقط لسه متحطّتش." : "The film is here, but no points were placed on it."
                    : ar ? "النقط مش كفاية علشان تطلع قراءة." : "Not enough points for a reading."}
                </p>
              )}
              {points.length > 0 && (
                <p className={`mt-3 ${QUIET}`}>
                  <bdi dir="ltr">{points.length}</bdi>
                  {ar ? " نقطة من " : " of "}
                  <bdi dir="ltr">{CEPH_LANDMARK_IDS.length}</bdi>
                  {ar ? "" : " points placed"}
                  {/* Says who placed them, not that anyone checked them: only the dentist knows that. */}
                  {!ceph.model
                    ? ar ? " · اتحطّت بالإيد" : " · placed by hand"
                    : handMoved === 0
                      ? ar ? " · Tracing بالـ AI" : " · AI tracing"
                      : (
                        <>
                          {ar ? " · Tracing بالـ AI، واتعدّل منها بالإيد " : " · AI tracing, "}
                          <bdi dir="ltr">{handMoved}</bdi>
                          {ar ? "" : " corrected by hand"}
                        </>
                      )}
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* --- photos --------------------------------------------------------------------------- */}
      <section className={CARD}>
        <h3 className={CARD_TITLE}>
          {ar ? "صور الحالة" : "Clinical photos"}
          {photos.length > 0 && (
            <span className="ms-2 font-figure text-sm font-bold text-ink-muted">
              <bdi dir="ltr">{photos.length}</bdi>
            </span>
          )}
        </h3>
        {photos.length === 0 ? (
          <p className={`mt-2 ${QUIET}`}>{ar ? "مفيش صور في الحالة." : "No photos were added."}</p>
        ) : (
          <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 md:gap-3 lg:grid-cols-6">
            {photos.map((photo) => (
              <li key={photo.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => setViewing(photo)}
                  aria-label={`${ar ? "كبّر الصورة" : "View photo"}: ${pick(SLOT_WORDS[photo.slot] || SLOT_WORDS.extra, ar)}`}
                  className="block w-full overflow-hidden rounded-xl border border-line bg-surface-muted outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.url} alt="" className="aspect-square w-full object-cover" loading="lazy" />
                </button>
                <p className="mt-1 truncate text-center text-[11px] font-bold text-ink-muted">{pick(SLOT_WORDS[photo.slot] || SLOT_WORDS.extra, ar)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <NoteCard ar={ar} kind="diagnosis" note={orthoCase.diagnosis} />
      <NoteCard ar={ar} kind="plan" note={orthoCase.plan} />

      {/* --- one photo, large ----------------------------------------------------------------- */}
      {viewing && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={pick(SLOT_WORDS[viewing.slot] || SLOT_WORDS.extra, ar)}
          className="fixed inset-0 z-[210] flex flex-col bg-ink-slab/95 animate-in fade-in"
          onClick={() => setViewing(null)}
        >
          <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <p className="min-w-0 truncate text-[15px] font-bold text-white">{pick(SLOT_WORDS[viewing.slot] || SLOT_WORDS.extra, ar)}</p>
            <button
              type="button"
              onClick={() => setViewing(null)}
              aria-label={ar ? "قفل" : "Close"}
              className="grid size-12 shrink-0 place-items-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20"
            >
              <X size={22} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={viewing.url} alt="" className="max-h-full max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The diagnosis or the plan as it was left: the organised English note, section by section. */
function NoteCard({ ar, kind, note }: { ar: boolean; kind: OrthoNoteKind; note: OrthoNote }) {
  const order: readonly string[] = kind === "diagnosis" ? DIAGNOSIS_SECTION_KEYS : PLAN_SECTION_KEYS;
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i < 0 ? order.length : i;
  };
  const sections = (note?.sections || [])
    .filter((s) => (s.body || "").trim() !== "")
    .map((s, i) => ({ ...s, i }))
    .sort((a, b) => rank(a.key) - rank(b.key) || a.i - b.i);
  const source = (note?.source || "").trim();

  return (
    <section className={CARD}>
      <h3 className={CARD_TITLE}>{kind === "diagnosis" ? (ar ? "التشخيص" : "Diagnosis") : ar ? "خطة العلاج" : "Treatment plan"}</h3>
      {sections.length > 0 ? (
        <dl className="mt-4 space-y-4">
          {sections.map((s) => (
            <div key={`${s.key}-${s.i}`} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
              <dt className="text-sm font-black text-ink">{sectionHeading(s.key, ar)}</dt>
              {/* The note is written in English whatever the screen's language. */}
              <dd dir="ltr" className="mt-1 whitespace-pre-wrap break-words text-start text-[15px] leading-relaxed text-ink-body">
                {s.body.trim()}
              </dd>
            </div>
          ))}
        </dl>
      ) : source ? (
        // Words that were typed or dictated but never organised are still part of the case.
        <div className="mt-3">
          <p className="text-sm font-bold text-ink-muted">{ar ? "كلام الدكتور زي ما هو" : "In the dentist's own words"}</p>
          <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink-body">{source}</p>
        </div>
      ) : (
        <p className={`mt-2 ${QUIET}`}>
          {kind === "diagnosis" ? (ar ? "التشخيص لسه متكتبش." : "No diagnosis was written.") : ar ? "خطة العلاج لسه متكتبتش." : "No treatment plan was written."}
        </p>
      )}
    </section>
  );
}
