"use client";

/**
 * Photographs on an ortho record (the diagnosis sheet now, a visit in Task 6): a row of
 * thumbnails, an "Add photos" button for writers, and a full-screen viewer.
 *
 * The component only shows and picks: the parent owns the upload (`uploadOrthoPhotoFiles` below,
 * into the record's own Storage folder) and the attach / remove calls to /api/ortho/clinical,
 * because only the parent knows which record and folder the photos belong to.
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { Camera, ChevronLeft, ChevronRight, ExternalLink, Loader2, Trash2, X } from "lucide-react";
import { storage } from "@/lib/firebase";
import { compressImage } from "@/components/clinical-notes/utils";
import { useUI } from "@/context/UIContext";
import { useLanguage } from "@/context/LanguageContext";
import type { OrthoPhoto } from "@/lib/ortho/clinical";

/**
 * Shrink each picture in the browser (same as a treatment photo: 1600px JPEG; a format the browser
 * cannot draw goes up as it is) and upload it to `pathFor(ext)`. Answers what was uploaded, in order.
 */
export async function uploadOrthoPhotoFiles(files: File[], pathFor: (ext: string) => string): Promise<{ url: string; path: string }[]> {
  const out: { url: string; path: string }[] = [];
  for (const file of files) {
    let blob: Blob = file;
    let ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    try {
      blob = await compressImage(file, 1600, 0.85);
      ext = "jpg";
    } catch {
      /* keep the original */
    }
    const path = pathFor(ext);
    const storageRef = ref(storage, path);
    await uploadBytes(storageRef, blob, { contentType: ext === "jpg" ? "image/jpeg" : file.type || "image/jpeg" });
    out.push({ url: await getDownloadURL(storageRef), path });
  }
  return out;
}

export default function OrthoPhotos({
  photos,
  max,
  canWrite,
  onAdd,
  onRemove,
}: {
  photos: OrthoPhoto[];
  max: number;
  canWrite: boolean;
  /** Called with the picked image files, already cut to the room left. */
  onAdd: (files: File[]) => Promise<void>;
  onRemove: (path: string) => Promise<void>;
}) {
  const { showToast } = useUI();
  const ar = useLanguage().language === "ar";
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const room = Math.max(0, max - photos.length);

  const pick = async (list: FileList | null) => {
    const files = Array.from(list || []).filter((f) => f.type.startsWith("image/"));
    if (inputRef.current) inputRef.current.value = "";
    if (files.length === 0) return;
    if (files.length > room) showToast(ar ? `المكان ده بياخد ${max} صورة بس` : `This holds up to ${max} photos`, "error");
    if (room <= 0) return;
    setBusy(true);
    try {
      await onAdd(files.slice(0, room));
    } finally {
      setBusy(false);
    }
  };

  if (photos.length === 0 && !canWrite) {
    return <p className="text-[15px] text-ink-muted">{ar ? "مفيش صور." : "No photos."}</p>;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {photos.map((p, i) => (
        <button
          key={p.path}
          type="button"
          onClick={() => setOpen(i)}
          className="h-20 w-20 overflow-hidden rounded-xl border border-line bg-surface-muted hover:ring-2 hover:ring-ortho-line"
          aria-label={ar ? `صورة ${i + 1}` : `Photo ${i + 1}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- Storage download URLs, not optimisable */}
          <img src={p.url} alt="" loading="lazy" className="h-full w-full object-cover" />
        </button>
      ))}
      {canWrite && room > 0 && (
        <>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="inline-flex h-20 min-w-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line-strong bg-surface px-3 text-sm font-bold text-ink-body hover:bg-surface-subtle disabled:opacity-60"
          >
            {busy ? <Loader2 size={20} className="animate-spin" /> : <Camera size={20} />}
            {ar ? "إضافة صور" : "Add photos"}
          </button>
          <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={(e) => void pick(e.target.files)} />
        </>
      )}
      {open !== null && photos.length > 0 && (
        <Viewer photos={photos} start={open} canWrite={canWrite} ar={ar} onClose={() => setOpen(null)} onRemove={onRemove} />
      )}
    </div>
  );
}

/** Full-screen viewer, portalled to <body> (a fixed overlay inside the scrolling <main> is clipped). */
function Viewer({
  photos,
  start,
  canWrite,
  ar,
  onClose,
  onRemove,
}: {
  photos: OrthoPhoto[];
  start: number;
  canWrite: boolean;
  ar: boolean;
  onClose: () => void;
  onRemove: (path: string) => Promise<void>;
}) {
  const { confirm } = useUI();
  const [index, setIndex] = useState(Math.min(start, photos.length - 1));
  const photo = photos[Math.min(index, photos.length - 1)];
  const step = (d: number) => setIndex((i) => (i + d + photos.length) % photos.length);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setIndex((i) => (i + 1) % photos.length);
      if (e.key === "ArrowLeft") setIndex((i) => (i - 1 + photos.length) % photos.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [photos.length, onClose]);

  if (!photo || typeof document === "undefined") return null;

  const remove = async () => {
    onClose();
    const ok = await confirm(ar ? "تشيل الصورة دي من الملف؟" : "Remove this photo from the record?", {
      confirmLabel: ar ? "شيل" : "Remove",
      cancelLabel: ar ? "إلغاء" : "Cancel",
      tone: "danger",
    });
    if (ok) await onRemove(photo.path);
  };

  const added = photo.addedAt ? new Date(photo.addedAt) : null;

  return createPortal(
    <div className="fixed inset-0 z-[200] flex flex-col bg-black/90" onClick={onClose} role="dialog" aria-modal="true">
      <div className="flex items-center justify-between gap-3 p-3 text-white" onClick={(e) => e.stopPropagation()}>
        <p className="min-w-0 text-sm text-white/70">
          {index + 1} / {photos.length}
          {added && !Number.isNaN(added.getTime()) && ` · ${added.toLocaleDateString(ar ? "ar-EG-u-nu-latn" : "en-GB")}`}
          {photo.addedBy && ` · ${photo.addedBy}`}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={() => void remove()}
              aria-label={ar ? "شيل الصورة" : "Remove photo"}
              className="flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg bg-white/10 px-3 text-sm font-bold hover:bg-rose-600"
            >
              <Trash2 size={15} /> <span className="hidden sm:inline">{ar ? "شيل" : "Remove"}</span>
            </button>
          )}
          <a
            href={photo.url}
            target="_blank"
            rel="noreferrer"
            aria-label={ar ? "فتح الأصل" : "Open original"}
            className="flex h-10 min-w-10 items-center justify-center rounded-lg bg-white/10 px-3 hover:bg-white/20"
          >
            <ExternalLink size={15} />
          </a>
          <button type="button" onClick={onClose} aria-label={ar ? "قفل" : "Close"} className="grid h-10 min-w-10 place-items-center rounded-lg bg-white/10 hover:bg-white/20">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- Storage download URL */}
        <img src={photo.url} alt="" className="max-h-full max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
        {photos.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                step(-1);
              }}
              aria-label={ar ? "السابقة" : "Previous"}
              className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-3 text-white hover:bg-white/25"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                step(1);
              }}
              aria-label={ar ? "التالية" : "Next"}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-3 text-white hover:bg-white/25"
            >
              <ChevronRight size={22} />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
