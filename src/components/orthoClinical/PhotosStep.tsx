"use client";

/**
 * Step 2 of the ortho case: the clinical photos.
 *
 * The eight standard views are fixed slots, so the set reads the same for every patient and a
 * missing view is obvious at a glance. Anything else goes under "Other photos". Nothing here is
 * required: the dentist can move on with an empty page and come back.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { cairo } from "@/lib/fonts/arabic";
import { useUI } from "@/context/UIContext";
import { ORTHO_LIMITS, type OrthoCasePatch, type OrthoPhoto, type OrthoPhotoSlot } from "@/lib/orthoClinical/types";
import ImageSourceSheet from "./ImageSourceSheet";
import type { PickedImage } from "./mediaUpload";
import type { OrthoStepProps } from "./stepProps";

type StandardSlot = Exclude<OrthoPhotoSlot, "extra">;

const FACE_SLOTS: StandardSlot[] = ["face_front", "face_smile", "face_profile"];
const TEETH_SLOTS: StandardSlot[] = ["intra_front", "intra_right", "intra_left", "intra_upper", "intra_lower"];
const STANDARD_SLOTS: StandardSlot[] = [...FACE_SLOTS, ...TEETH_SLOTS];

const SLOT_LABELS: Record<OrthoPhotoSlot, { en: string; ar: string }> = {
  face_front: { en: "Front, at rest", ar: "الوش من قدام" },
  face_smile: { en: "Front, smiling", ar: "الوش مبتسم" },
  face_profile: { en: "Profile", ar: "البروفايل" },
  intra_front: { en: "Teeth, front", ar: "الأسنان من قدام" },
  intra_right: { en: "Right side", ar: "الجنب اليمين" },
  intra_left: { en: "Left side", ar: "الجنب الشمال" },
  intra_upper: { en: "Upper arch", ar: "الفك العلوي" },
  intra_lower: { en: "Lower arch", ar: "الفك السفلي" },
  extra: { en: "Other photo", ar: "صورة تانية" },
};

export function orthoPhotoSlotLabel(slot: OrthoPhotoSlot, ar: boolean): string {
  const label = SLOT_LABELS[slot] || SLOT_LABELS.extra;
  return ar ? label.ar : label.en;
}

/** A faint drawing of the view, so an empty slot says which photo belongs in it without reading. */
function SlotHint({ slot }: { slot: StandardSlot }) {
  const head = (
    <>
      <ellipse cx="24" cy="20" rx="10" ry="13" />
      <path d="M8 44c1-6 6-9 16-9s15 3 16 9" />
      <path d="M19.5 17.5h1M27.5 17.5h1" />
    </>
  );
  const sideTeeth = (
    <>
      <rect x="6" y="15" width="36" height="18" rx="6" />
      <path d="M6 24h36M17 15v18M27 15v18M34 15v18M39 16.5v15" />
    </>
  );
  const arch = (
    <>
      <path d="M8 40V24a16 16 0 0 1 32 0v16" />
      <path d="M16 40V25a8 8 0 0 1 16 0v15" />
      <path d="M8 40h8M32 40h8M10.5 16l5.5 4M37.5 16L32 20M24 8v9" />
    </>
  );
  let drawing: ReactNode;
  switch (slot) {
    case "face_front":
      drawing = (
        <>
          {head}
          <path d="M20.5 26h7" />
        </>
      );
      break;
    case "face_smile":
      drawing = (
        <>
          {head}
          <path d="M19 25c1.5 3 8.5 3 10 0z" />
        </>
      );
      break;
    case "face_profile":
      drawing = (
        <>
          <path d="M22 8C15 8 11 14 12 22c.5 5 3 8 4 12v8" />
          <path d="M22 8c5 0 9 3 10 8v4l4 5-3.5 2 .5 3-1 2v3c0 2-2 3-4 3h-4v4" />
        </>
      );
      break;
    case "intra_front":
      drawing = (
        <>
          <rect x="6" y="15" width="36" height="18" rx="6" />
          <path d="M6 24h36M24 15v18M17 15v18M31 15v18M11 16v16M37 16v16" />
        </>
      );
      break;
    case "intra_right":
      // The patient's right side: the molars sit on the left of the picture.
      drawing = <g transform="translate(48 0) scale(-1 1)">{sideTeeth}</g>;
      break;
    case "intra_left":
      drawing = sideTeeth;
      break;
    case "intra_upper":
      drawing = arch;
      break;
    default:
      drawing = <g transform="rotate(180 24 24)">{arch}</g>;
  }
  return (
    <svg viewBox="0 0 48 48" className="h-12 w-12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {drawing}
    </svg>
  );
}

function newPhotoId(): string {
  return `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** The standard views in their fixed order, then the other photos in the order they were added. */
function ordered(list: OrthoPhoto[]): OrthoPhoto[] {
  const rank = (p: OrthoPhoto) => {
    const i = STANDARD_SLOTS.indexOf(p.slot as StandardSlot);
    return i < 0 ? STANDARD_SLOTS.length : i;
  };
  return list.map((photo, index) => ({ photo, index })).sort((a, b) => rank(a.photo) - rank(b.photo) || a.index - b.index).map((x) => x.photo);
}

function toPhoto(image: PickedImage, slot: OrthoPhotoSlot): OrthoPhoto {
  return { id: newPhotoId(), slot, url: image.url, path: image.path || "", mediaId: image.mediaId || null, addedAtMs: Date.now() };
}

function toPatch(list: OrthoPhoto[]): NonNullable<OrthoCasePatch["photos"]> {
  return list.map((p) => ({ id: p.id, slot: p.slot, url: p.url, path: p.path, mediaId: p.mediaId, addedAtMs: p.addedAtMs }));
}

/** One photo, large. Portalled to <body>: a fixed overlay inside the scrolling page is clipped by it. */
function PhotoViewer({
  ar, photo, canEdit, onReplace, onRemove, onClose,
}: {
  ar: boolean; photo: OrthoPhoto; canEdit: boolean; onReplace: () => void; onRemove: () => void; onClose: () => void;
}) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (typeof document === "undefined") return null;
  const label = orthoPhotoSlotLabel(photo.slot, ar);

  return createPortal(
    <div
      dir={ar ? "rtl" : "ltr"}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className={`fixed inset-0 z-[200] flex flex-col bg-ink-slab/95 text-white animate-in fade-in ${ar ? cairo.className : ""}`}
      onClick={onClose}
    >
      <div className="flex items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2" onClick={(e) => e.stopPropagation()}>
        <p className="min-w-0 truncate text-[16px] font-black">{label}</p>
        <button type="button" onClick={onClose} aria-label={ar ? "قفل" : "Close"} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 hover:bg-white/20">
          <X size={20} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- Storage download URL, not optimisable */}
        <img src={photo.url} alt={label} className="max-h-full max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
      </div>
      {canEdit && (
        <div className="flex gap-3 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={onReplace} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-white/10 px-4 text-[15px] font-bold hover:bg-white/20">
            <RefreshCw size={18} /> {ar ? "غيّر الصورة" : "Replace"}
          </button>
          <button type="button" onClick={onRemove} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-white/10 px-4 text-[15px] font-bold hover:bg-danger">
            <Trash2 size={18} /> {ar ? "شيلها" : "Remove"}
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}

export default function PhotosStep({ ar, clinicId, orthoCase, canEdit, save, goTo }: OrthoStepProps) {
  const { confirm, showToast } = useUI();
  // What the dentist just did, shown at once while the save is on its way.
  const [draft, setDraft] = useState<OrthoPhoto[] | null>(null);
  const draftRef = useRef<OrthoPhoto[] | null>(null);
  const saveCountRef = useRef(0);
  const [picking, setPicking] = useState<{ slot: OrthoPhotoSlot; replaceId: string | null } | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);

  const photos = draft ?? orthoCase.photos;
  const bySlot = new Map<OrthoPhotoSlot, OrthoPhoto>();
  photos.forEach((p) => {
    if (p.slot !== "extra" && !bySlot.has(p.slot)) bySlot.set(p.slot, p);
  });
  const extras = photos.filter((p) => p.slot === "extra");
  const filled = STANDARD_SLOTS.filter((s) => bySlot.has(s)).length;
  const viewing = viewingId ? photos.find((p) => p.id === viewingId) || null : null;

  const commit = async (next: OrthoPhoto[]) => {
    const list = ordered(next);
    const turn = (saveCountRef.current += 1);
    draftRef.current = list;
    setDraft(list);
    await save({ photos: toPatch(list) });
    // A newer change is already on its way: its answer decides what shows.
    if (turn !== saveCountRef.current) return;
    // Saved: the page's copy now holds it. Failed: the page said so, fall back to what is stored.
    draftRef.current = null;
    setDraft(null);
  };

  const current = () => draftRef.current ?? orthoCase.photos;

  const onPicked = (images: PickedImage[]) => {
    const target = picking;
    if (!target || images.length === 0) return;
    const base = current();
    if (target.slot !== "extra") {
      // One photo per standard view: the new one takes the slot.
      void commit([...base.filter((p) => p.slot !== target.slot), toPhoto(images[0], target.slot)]);
      return;
    }
    if (target.replaceId) {
      // Same place in the row, new photo.
      void commit(base.map((p) => (p.id === target.replaceId ? toPhoto(images[0], "extra") : p)));
      return;
    }
    const have = new Set(base.filter((p) => p.slot === "extra").map((p) => p.url));
    const fresh: OrthoPhoto[] = [];
    images.forEach((image) => {
      if (have.has(image.url)) return;
      have.add(image.url);
      fresh.push(toPhoto(image, "extra"));
    });
    const room = ORTHO_LIMITS.photos - base.length;
    if (fresh.length > room) {
      showToast(
        ar ? `الحالة بتشيل ${ORTHO_LIMITS.photos} صورة بس.` : `A case holds up to ${ORTHO_LIMITS.photos} photos.`,
        "error",
      );
    }
    const adding = fresh.slice(0, Math.max(0, room));
    if (adding.length > 0) void commit([...base, ...adding]);
  };

  const remove = async (photo: OrthoPhoto) => {
    setViewingId(null);
    const ok = await confirm(
      ar ? "تشيل الصورة دي من الحالة؟ هتفضل موجودة في ملف المريض." : "Remove this photo from the case? It stays on the patient's file.",
      { confirmLabel: ar ? "شيلها" : "Remove", cancelLabel: ar ? "إلغاء" : "Cancel", tone: "danger" },
    );
    if (!ok) return;
    void commit(current().filter((p) => p.id !== photo.id));
  };

  const slotTile = (slot: StandardSlot, shape: string, cell = "") => {
    const photo = bySlot.get(slot);
    const label = orthoPhotoSlotLabel(slot, ar);
    const frame = `relative block w-full overflow-hidden rounded-2xl ${shape}`;
    return (
      <div key={slot} className={`min-w-0 ${cell}`}>
        {photo ? (
          <button
            type="button"
            onClick={() => setViewingId(photo.id)}
            aria-label={ar ? `افتح صورة: ${label}` : `Open photo: ${label}`}
            className={`${frame} border border-line bg-surface-muted outline-none focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98]`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- Storage download URL, not optimisable */}
            <img src={photo.url} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
          </button>
        ) : canEdit ? (
          <button
            type="button"
            onClick={() => setPicking({ slot, replaceId: null })}
            aria-label={ar ? `ضيف صورة: ${label}` : `Add photo: ${label}`}
            className={`${frame} grid place-items-center border border-dashed border-line-strong bg-surface-subtle text-ink-faint outline-none transition-colors hover:border-ortho hover:bg-ortho-tint hover:text-ortho focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98]`}
          >
            <SlotHint slot={slot} />
            <span className="absolute end-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-surface text-ink-muted shadow-sm">
              <Plus size={14} strokeWidth={3} />
            </span>
          </button>
        ) : (
          <div className={`${frame} grid place-items-center border border-dashed border-line bg-surface-subtle text-ink-faint`}>
            <SlotHint slot={slot} />
          </div>
        )}
        <p className="mt-1.5 text-center text-[13px] font-bold leading-tight text-ink-strong">{label}</p>
      </div>
    );
  };

  const Next = ar ? ArrowLeft : ArrowRight;

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-5">
      <section className="rounded-2xl border border-line bg-surface p-4 md:p-6">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-xl font-black text-ink">{ar ? "الصور الإكلينيكية" : "Clinical photos"}</h2>
            <p className="mt-1 text-sm text-ink-body">
              {canEdit
                ? (ar ? "دوس على أي خانة عشان تضيف صورتها. ممكن تكمّل وترجع بعدين." : "Tap a slot to add its photo. You can move on and come back later.")
                : (ar ? "صور الحالة." : "The photos of this case.")}
            </p>
          </div>
          <p className="shrink-0 whitespace-nowrap text-sm font-bold text-ink-muted">
            <bdi dir="ltr" className="font-figure text-[18px] font-black text-ink">{filled}</bdi> {ar ? "من" : "of"} <bdi dir="ltr" className="font-figure">{STANDARD_SLOTS.length}</bdi>
          </p>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden="true">
          <div className="h-full rounded-full bg-ortho transition-all" style={{ width: `${(filled / STANDARD_SLOTS.length) * 100}%` }} />
        </div>

        <h3 className="mt-6 mb-2 text-sm font-bold text-ink-muted">{ar ? "الوش" : "Face"}</h3>
        <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:max-w-xl">{FACE_SLOTS.map((s) => slotTile(s, "aspect-[3/4]"))}</div>

        <h3 className="mt-6 mb-2 text-sm font-bold text-ink-muted">{ar ? "الأسنان" : "Teeth"}</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
          {/* On a phone the front view leads, full width, with the two sides and the two arches paired under it. */}
          {TEETH_SLOTS.map((s) => (s === "intra_front" ? slotTile(s, "aspect-[16/9] sm:aspect-[4/3]", "max-sm:col-span-2") : slotTile(s, "aspect-[4/3]")))}
        </div>
      </section>

      {(canEdit || extras.length > 0) && (
        <section className="rounded-2xl border border-line bg-surface p-4 md:p-6">
          <h3 className="text-[16px] font-black text-ink">{ar ? "صور تانية" : "Other photos"}</h3>
          <p className="mt-1 text-sm text-ink-body">{ar ? "أي صورة زيادة تخص الحالة." : "Anything else worth keeping with the case."}</p>
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3 lg:grid-cols-6">
            {extras.map((photo, i) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setViewingId(photo.id)}
                aria-label={ar ? `افتح الصورة ${i + 1}` : `Open photo ${i + 1}`}
                className="relative aspect-square overflow-hidden rounded-2xl border border-line bg-surface-muted outline-none focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- Storage download URL, not optimisable */}
                <img src={photo.url} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
              </button>
            ))}
            {canEdit && photos.length < ORTHO_LIMITS.photos && (
              <button
                type="button"
                onClick={() => setPicking({ slot: "extra", replaceId: null })}
                className="grid aspect-square place-items-center rounded-2xl border border-dashed border-line-strong bg-surface-subtle text-ink-muted outline-none transition-colors hover:border-ortho hover:bg-ortho-tint hover:text-ortho focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98]"
              >
                <span className="grid justify-items-center gap-1">
                  <Plus size={22} />
                  <span className="text-[13px] font-bold">{ar ? "ضيف صور" : "Add photos"}</span>
                </span>
              </button>
            )}
          </div>
        </section>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => goTo(3)}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink active:scale-[0.99] sm:w-auto"
        >
          {ar ? "التالي: التشخيص" : "Next: diagnosis"} <Next size={18} />
        </button>
      </div>

      {viewing && (
        <PhotoViewer
          ar={ar}
          photo={viewing}
          canEdit={canEdit}
          onClose={() => setViewingId(null)}
          onReplace={() => {
            setViewingId(null);
            setPicking({ slot: viewing.slot, replaceId: viewing.id });
          }}
          onRemove={() => void remove(viewing)}
        />
      )}

      {picking && canEdit && (
        <ImageSourceSheet
          ar={ar}
          clinicId={clinicId}
          patientId={orthoCase.patientId}
          patientName={orthoCase.patientName}
          title={picking.slot === "extra" ? (ar ? "ضيف صور" : "Add photos") : orthoPhotoSlotLabel(picking.slot, ar)}
          kind="photo"
          maxSide={1600}
          multiple={picking.slot === "extra" && !picking.replaceId}
          onPicked={onPicked}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}
