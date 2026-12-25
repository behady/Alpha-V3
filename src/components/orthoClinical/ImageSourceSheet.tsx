"use client";

/**
 * "Where does this picture come from?": the one sheet every step of the ortho case uses to get an
 * image: one already on the patient's file, a new photo from the phone's camera, or a file from
 * the device. A bottom sheet on phones, a centred dialog on wider screens.
 *
 * When images are picked the sheet calls `onPicked` and then `onClose` itself, so the caller only
 * has to stop rendering it in `onClose`.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { onSnapshot, query, where } from "firebase/firestore";
import { ArrowLeft, ArrowRight, Camera, Check, FolderOpen, ImageOff, Loader2, Upload, X } from "lucide-react";
import { cairo } from "@/lib/fonts/arabic";
import { getClinicCollection } from "@/lib/db-utils";
import { logActivity } from "@/lib/logger";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { orthoErrorText } from "@/lib/orthoClinical/client";
import { fileImageUsable, measureImage, pathFromDownloadUrl, uploadPatientImage, looksLikeImage, type PickedImage } from "./mediaUpload";

export type ImageSourceSheetProps = {
  ar: boolean;
  clinicId: string;
  patientId: string;
  patientName: string;
  title: string;
  /** Which images of the file to show first, and the category new uploads get. */
  kind: "xray" | "photo";
  /** Longest side after compression (ceph 2400, photos 1600). */
  maxSide: number;
  multiple?: boolean;
  onPicked: (images: PickedImage[]) => void;
  onClose: () => void;
};

type FileImage = { id: string; url: string; category: string; createdMs: number };

/** A picker never needs more at once; it also keeps a slip of the finger from attaching a whole gallery. */
const MAX_AT_ONCE = 20;

function createdMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const toMillis = (value as { toMillis?: () => number } | null)?.toMillis;
  if (typeof toMillis === "function") {
    try {
      return toMillis.call(value);
    } catch {
      return 0;
    }
  }
  // A picture added a moment ago has no server time yet: it is the newest.
  return value == null ? Number.MAX_SAFE_INTEGER : 0;
}

/** One of the three big ways in. */
function Choice({ icon, label, hint, onClick, disabled = false }: { icon: ReactNode; label: string; hint: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-[76px] w-full items-center gap-4 rounded-2xl border border-line bg-surface px-4 py-3 text-start transition-colors hover:bg-surface-subtle active:scale-[0.99] disabled:opacity-50"
    >
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-ortho-tint text-ortho">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-black leading-snug text-ink">{label}</span>
        <span className="mt-0.5 block text-sm leading-snug text-ink-body">{hint}</span>
      </span>
    </button>
  );
}

export default function ImageSourceSheet({
  ar, clinicId, patientId, patientName, title, kind, maxSide, multiple = false, onPicked, onClose,
}: ImageSourceSheetProps) {
  const { user } = useAuth();
  const { clinicId: openClinicId } = useClinic();
  const { showToast } = useUI();

  const [view, setView] = useState<"menu" | "file">("menu");
  const [rows, setRows] = useState<FileImage[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [broken, setBroken] = useState<Record<string, true>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<{ done: number; total: number } | "reading" | null>(null);

  const boxRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  /** The pictures being read or uploaded right now: the way to stop them, and what is already up. */
  const batchRef = useRef<{ stop: AbortController; uploaded: PickedImage[] } | null>(null);
  // An upload can outlive several renders of the caller; always answer through its newest handlers.
  const handlersRef = useRef({ onPicked, onClose });
  useEffect(() => {
    handlersRef.current = { onPicked, onClose };
  }, [onPicked, onClose]);

  // The list reads the clinic that is open in the app. It is the case's clinic in practice; if it
  // ever is not, show nothing from the file rather than another clinic's pictures.
  const sameClinic = !!openClinicId && openClinicId === clinicId;

  useEffect(() => {
    aliveRef.current = true;
    const before = document.activeElement as HTMLElement | null;
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyRef.current) handlersRef.current.onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      aliveRef.current = false;
      // Nobody is left to take the picture: stop it rather than let it land on the file unseen.
      batchRef.current?.stop.abort();
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  useEffect(() => {
    if (!sameClinic || !patientId) return;
    let unsubscribe = () => {};
    try {
      const q = query(getClinicCollection("patient_media"), where("patientId", "==", patientId));
      unsubscribe = onSnapshot(
        q,
        (snap) => {
          const next: FileImage[] = [];
          snap.docs.forEach((d) => {
            const data = d.data();
            const url = typeof data.url === "string" ? data.url : "";
            if (!url) return;
            next.push({ id: d.id, url, category: typeof data.category === "string" ? data.category : "", createdMs: createdMs(data.createdAt) });
          });
          next.sort((a, b) => b.createdMs - a.createdMs);
          setRows(next);
          setListFailed(false);
        },
        () => {
          setRows([]);
          setListFailed(true);
        },
      );
    } catch {
      // No clinic is open yet: there is nothing to list.
    }
    return () => unsubscribe();
  }, [sameClinic, patientId]);

  const wanted = kind === "xray" ? "X-Ray" : "Clinical Photo";
  const { first, rest, hiddenOld } = useMemo(() => {
    const usable: FileImage[] = [];
    let hidden = 0;
    (sameClinic ? rows || [] : []).forEach((row) => {
      // Only what the server will take is offered: a real Storage link to a file in this clinic's
      // folder, or in this patient's own folder from before files moved under the clinic. A row
      // with any other link would only earn the dentist "that picture cannot be used".
      if (fileImageUsable(row.url, clinicId, patientId)) usable.push(row);
      else hidden += 1;
    });
    return {
      first: usable.filter((r) => r.category === wanted),
      rest: usable.filter((r) => r.category !== wanted),
      hiddenOld: hidden,
    };
  }, [rows, sameClinic, clinicId, patientId, wanted]);
  const loadingList = sameClinic && rows === null;
  const fileCount = first.length + rest.length;

  const setWorking = (value: { done: number; total: number } | "reading" | null) => {
    busyRef.current = value !== null;
    setBusy(value);
  };

  const finish = (images: PickedImage[]) => {
    if (!aliveRef.current || images.length === 0) return;
    handlersRef.current.onPicked(images);
    handlersRef.current.onClose();
  };

  const close = () => {
    if (!busyRef.current) onClose();
  };

  /** The same audit line the X-Rays & Photos tab writes for its own uploads. */
  const logUploads = (uploaded: PickedImage[]) => {
    if (!uploaded.some((u) => u.mediaId)) return;
    void logActivity(
      { uid: user?.uid || "", name: user?.name || "", role: user?.role || "" },
      "Media Uploaded",
      `Uploaded ${uploaded.length} photo(s) for patient ${patientName} (ortho case)`,
    );
  };

  /** The Cancel button on the busy cover: stop now, and keep what has already gone up. */
  const cancelWork = () => {
    const batch = batchRef.current;
    if (!batch) return;
    batchRef.current = null;
    batch.stop.abort();
    setWorking(null);
    if (batch.uploaded.length === 0) return;
    logUploads(batch.uploaded);
    showToast(
      ar ? `اللي اترفع اتضاف (${batch.uploaded.length}). الباقي مترفعش.` : `${batch.uploaded.length} added. The rest were not uploaded.`,
      "info",
    );
    finish(batch.uploaded);
  };

  const pickFromFile = async (picks: FileImage[]) => {
    if (busyRef.current || picks.length === 0) return;
    const batch = { stop: new AbortController(), uploaded: [] as PickedImage[] };
    batchRef.current = batch;
    setWorking("reading");
    try {
      const measured = await Promise.all(
        picks.map(async (row): Promise<PickedImage | null> => {
          const size = await measureImage(row.url);
          return size ? { mediaId: row.id, url: row.url, path: pathFromDownloadUrl(row.url), width: size.width, height: size.height } : null;
        }),
      );
      if (!aliveRef.current || batch.stop.signal.aborted) return;
      batchRef.current = null;
      const good = measured.filter((m): m is PickedImage => m !== null);
      if (good.length < picks.length) {
        showToast(ar ? "في صورة مفتحتش. جرّب تاني أو اختار غيرها." : "A picture could not be opened. Try again or choose another.", "error");
      }
      setWorking(null);
      finish(good);
    } catch {
      if (!aliveRef.current || batch.stop.signal.aborted) return;
      batchRef.current = null;
      setWorking(null);
      showToast(ar ? "حصلت مشكلة. جرّب تاني." : "Something went wrong. Please try again.", "error");
    }
  };

  const onFiles = async (list: FileList | null) => {
    const all = Array.from(list || []);
    if (all.length === 0 || busyRef.current) return;
    const images = all.filter(looksLikeImage).slice(0, multiple ? MAX_AT_ONCE : 1);
    if (images.length === 0) {
      showToast(ar ? "الملف ده مش صورة. اختار JPG أو PNG." : "That file is not a picture. Choose a JPG or PNG.", "error");
      return;
    }
    const batch = { stop: new AbortController(), uploaded: [] as PickedImage[] };
    batchRef.current = batch;
    const { signal } = batch.stop;
    const { uploaded } = batch;
    setWorking({ done: 0, total: images.length });
    let lastError: unknown = null;
    for (let i = 0; i < images.length; i += 1) {
      try {
        const done = await uploadPatientImage({ clinicId, patientId, patientName, file: images[i], kind, maxSide, user: user ? { name: user.name } : null, signal });
        // Cancelled: the Cancel button has already answered for this batch.
        if (signal.aborted) return;
        uploaded.push(done);
      } catch (error) {
        if (signal.aborted) return;
        lastError = error;
      }
      if (!aliveRef.current) return;
      setWorking({ done: i + 1, total: images.length });
    }
    batchRef.current = null;
    logUploads(uploaded);
    setWorking(null);
    if (lastError) {
      const failed = images.length - uploaded.length;
      const reason = orthoErrorText(lastError, ar);
      showToast(
        failed === images.length
          ? (ar ? `الصورة مترفعتش. ${reason}` : `The picture was not uploaded. ${reason}`)
          : (ar ? `${failed} من ${images.length} مترفعوش. ${reason}` : `${failed} of ${images.length} were not uploaded. ${reason}`),
        "error",
      );
    }
    finish(uploaded);
  };

  const toggle = (id: string) => {
    setSelected((now) => (now.includes(id) ? now.filter((x) => x !== id) : now.length >= MAX_AT_ONCE ? now : [...now, id]));
  };

  if (typeof document === "undefined") return null;

  const Back = ar ? ArrowRight : ArrowLeft;
  const byId = new Map([...first, ...rest].map((r) => [r.id, r] as const));
  const chosen = selected.map((id) => byId.get(id)).filter((r): r is FileImage => !!r && !broken[r.id]);

  const tile = (row: FileImage) => {
    if (broken[row.id]) return null;
    const order = selected.indexOf(row.id);
    const on = order >= 0;
    return (
      <button
        key={row.id}
        type="button"
        aria-pressed={multiple ? on : undefined}
        aria-label={ar ? "اختار الصورة دي" : "Choose this picture"}
        onClick={() => (multiple ? toggle(row.id) : void pickFromFile([row]))}
        className={`relative aspect-square overflow-hidden rounded-xl border bg-surface-muted outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98] ${on ? "border-ink-slab ring-2 ring-ink-slab" : "border-line"}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- Storage download URL, not optimisable */}
        <img
          src={row.url}
          alt=""
          loading="lazy"
          draggable={false}
          className="h-full w-full object-cover"
          onError={() => setBroken((now) => ({ ...now, [row.id]: true }))}
        />
        {on && (
          <span className="absolute end-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-accent text-ink-on-accent shadow">
            <Check size={16} strokeWidth={3} />
          </span>
        )}
      </button>
    );
  };

  const fileHint = !sameClinic
    ? (ar ? "مش متاح دلوقتي" : "Not available right now")
    : loadingList
      ? (ar ? "بنحمّل الصور…" : "Loading the pictures…")
      : fileCount === 0
        ? (ar ? "مفيش صور على الملف لسه" : "No pictures on the file yet")
        : ar
          ? "صور وأشعة اترفعت قبل كده"
          : "Photos and X-rays uploaded before";

  return createPortal(
    <div
      dir={ar ? "rtl" : "ltr"}
      // The sheet hangs off <body>, outside the dashboard wrapper that carries the Arabic font.
      className={`fixed inset-0 z-[300] flex items-end justify-center bg-ink-slab/60 sm:items-center sm:p-6 ${ar ? cairo.className : ""}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface text-ink outline-none animate-in fade-in slide-in-from-bottom-8 sm:max-w-2xl sm:rounded-3xl"
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          {view === "file" ? (
            <button
              type="button"
              onClick={() => {
                setView("menu");
                setSelected([]);
              }}
              aria-label={ar ? "رجوع" : "Back"}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-strong hover:bg-surface-muted"
            >
              <Back size={20} />
            </button>
          ) : (
            <span className="w-1 shrink-0" />
          )}
          <h2 className="min-w-0 flex-1 truncate text-[16px] font-black">
            {view === "file" ? (ar ? "من ملف المريض" : "From the patient's file") : title}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label={ar ? "قفل" : "Close"}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface-muted"
          >
            <X size={20} />
          </button>
        </div>

        {view === "menu" ? (
          <div className="grid gap-3 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <Choice
              icon={<FolderOpen size={22} />}
              label={ar ? "من ملف المريض" : "From the patient's file"}
              hint={fileHint}
              onClick={() => setView("file")}
              disabled={!sameClinic}
            />
            <Choice
              icon={<Camera size={22} />}
              label={ar ? "صوّر دلوقتي" : "Take a photo"}
              hint={ar ? "افتح كاميرا الموبايل" : "Open the phone's camera"}
              onClick={() => cameraRef.current?.click()}
            />
            <Choice
              icon={<Upload size={22} />}
              label={ar ? "ارفع من الجهاز" : "Upload"}
              hint={multiple ? (ar ? "اختار صورة أو أكتر من جهازك" : "Choose one or more pictures from this device") : (ar ? "اختار صورة من جهازك" : "Choose a picture from this device")}
              onClick={() => uploadRef.current?.click()}
            />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {loadingList ? (
              <div className="grid place-items-center py-16 text-ink-muted">
                <Loader2 size={24} className="animate-spin" />
              </div>
            ) : fileCount === 0 ? (
              <div className="rounded-2xl border border-dashed border-line-strong bg-surface-subtle px-6 py-10 text-center">
                <ImageOff size={32} className="mx-auto mb-3 text-ink-faint" />
                <p className="text-lg font-black text-ink">
                  {listFailed ? (ar ? "الصور محمّلتش" : "The pictures did not load") : (ar ? "مفيش صور على الملف" : "No pictures on the file")}
                </p>
                <p className="mt-1 text-sm text-ink-body">
                  {ar ? "ارجع وصوّر أو ارفع صورة." : "Go back and take a photo or upload one."}
                </p>
              </div>
            ) : (
              <div className="grid gap-5">
                {first.length > 0 && (
                  <section>
                    <h3 className="mb-2 text-sm font-bold text-ink-muted">
                      {kind === "xray" ? (ar ? "الأشعة" : "X-rays") : (ar ? "الصور الإكلينيكية" : "Clinical photos")}
                    </h3>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{first.map(tile)}</div>
                  </section>
                )}
                {rest.length > 0 && (
                  <section>
                    {first.length > 0 && (
                      <h3 className="mb-2 text-sm font-bold text-ink-muted">{ar ? "باقي صور الملف" : "Other pictures on the file"}</h3>
                    )}
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{rest.map(tile)}</div>
                  </section>
                )}
              </div>
            )}
            {hiddenOld > 0 && !loadingList && (
              <p className="mt-4 text-sm text-ink-muted">
                {ar ? (
                  hiddenOld === 1 ? (
                    "في صورة واحدة على الملف مش هتنفع هنا. ارفعها تاني لو محتاجها."
                  ) : hiddenOld === 2 ? (
                    "في صورتين على الملف مش هينفعوا هنا. ارفعهم تاني لو محتاجهم."
                  ) : (
                    <>
                      في <bdi dir="ltr">{hiddenOld}</bdi> {hiddenOld <= 10 ? "صور" : "صورة"} على الملف مش هينفعوا هنا. ارفعهم تاني لو محتاجهم.
                    </>
                  )
                ) : (
                  <>
                    {hiddenOld} {hiddenOld === 1 ? "picture" : "pictures"} on the file cannot be used here. Upload {hiddenOld === 1 ? "it" : "them"} again if needed.
                  </>
                )}
              </p>
            )}
            {multiple && fileCount > 0 && (
              // Stays in reach under a long grid.
              <div className="sticky bottom-0 -mx-4 mt-4 border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  disabled={chosen.length === 0}
                  onClick={() => void pickFromFile(chosen)}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink disabled:opacity-40"
                >
                  {chosen.length === 0 ? (
                    ar ? "اختار الصور" : "Choose pictures"
                  ) : ar ? (
                    <>
                      ضيف <bdi dir="ltr">{chosen.length}</bdi>
                    </>
                  ) : (
                    <>Add {chosen.length}</>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {busy && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-surface/90 px-6 text-center">
            <div>
              <Loader2 size={28} className="mx-auto animate-spin text-ink" />
              <p className="mt-3 text-[16px] font-black text-ink" role="status" aria-live="polite">
                {busy === "reading" ? (
                  ar ? "بنجهّز الصورة…" : "Getting the picture ready…"
                ) : busy.total === 1 ? (
                  ar ? "بنرفع الصورة…" : "Uploading the picture…"
                ) : ar ? (
                  <>
                    بنرفع <bdi dir="ltr">{Math.min(busy.done + 1, busy.total)}</bdi> من <bdi dir="ltr">{busy.total}</bdi>…
                  </>
                ) : (
                  <>
                    Uploading {Math.min(busy.done + 1, busy.total)} of {busy.total}…
                  </>
                )}
              </p>
              <p className="mt-1 text-sm text-ink-body">{ar ? "خلّي الصفحة مفتوحة." : "Keep this page open."}</p>
              {/* A dead line would otherwise hold the sheet shut: the X and a tap outside are off while it works. */}
              <button
                type="button"
                onClick={cancelWork}
                className="mt-5 inline-flex min-h-12 items-center justify-center rounded-xl border border-line bg-surface px-6 text-[15px] font-bold text-ink-strong hover:bg-surface-muted"
              >
                {busy !== "reading" && busy.done > 0 ? (ar ? "كفاية كده" : "Stop here") : ar ? "إلغاء" : "Cancel"}
              </button>
            </div>
          </div>
        )}

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const files = e.target.files;
            void onFiles(files).finally(() => {
              if (cameraRef.current) cameraRef.current.value = "";
            });
          }}
        />
        <input
          ref={uploadRef}
          type="file"
          accept="image/*"
          multiple={multiple}
          className="hidden"
          onChange={(e) => {
            const files = e.target.files;
            void onFiles(files).finally(() => {
              if (uploadRef.current) uploadRef.current.value = "";
            });
          }}
        />
      </div>
    </div>,
    document.body,
  );
}
