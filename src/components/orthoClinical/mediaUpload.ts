/**
 * Putting a new picture on the patient's file from the ortho case page.
 *
 * The picture is shrunk in the browser first (a phone photo is 4-8 MB), stored in the patient's own
 * media folder, and then listed in `patient_media` so it also shows on the X-Rays & Photos tab.
 * That last write needs `patients.edit`; a dentist without it still gets the picture on the case,
 * only not in the gallery.
 */
import { addDoc, serverTimestamp } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytesResumable, type StorageReference } from "firebase/storage";
import { storage } from "@/lib/firebase";
import { currentClinicId, getClinicCollection } from "@/lib/db-utils";
import { patientMediaPath } from "@/lib/storagePaths";
import { compressImage } from "@/components/clinical-notes/utils";

/** One image ready to attach to the case: already on the file (mediaId) and/or just uploaded (url + path). */
export type PickedImage = { mediaId: string | null; url: string; path: string; width: number; height: number };

export type ImageKind = "xray" | "photo";

/** Storage refuses anything larger (storage.rules `sizeOk`). */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "avif", "tif", "tiff"];

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Some phones and Windows hand over a HEIC with an empty type, so the name counts too. */
export function looksLikeImage(file: File): boolean {
  if (file.type) return file.type.startsWith("image/");
  return IMAGE_EXTENSIONS.includes(extensionOf(file.name));
}

/**
 * The size the browser shows a picture at (EXIF rotation applied), or null when it cannot open it.
 * Case points are stored against this frame, so this is the size that matters.
 */
export function measureImage(source: Blob | string, timeoutMs = 20_000): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl = typeof source === "string" ? "" : URL.createObjectURL(source);
    const img = new Image();
    let settled = false;
    const finish = (size: { width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(size);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    img.onerror = () => finish(null);
    img.src = objectUrl || (source as string);
  });
}

/**
 * The Storage path inside one of Firebase's download links
 * (`https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<encoded path>?alt=media&token=…`), or
 * "" for any other address.
 *
 * This is the server's own test, line for line (`storagePathFromDownloadUrl` in
 * lib/orthoClinical/serverMedia.ts, which cannot be imported here: it carries the Admin SDK). The
 * picker uses it to offer only pictures the route will take, so the two must stay in step.
 */
export function pathFromDownloadUrl(url: string): string {
  if (typeof url !== "string" || url.length > 2000) return "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "firebasestorage.googleapis.com" || parsed.port || parsed.username || parsed.password) return "";
  if (!parsed.search) return "";
  const match = /^\/v0\/b\/[^/]+\/o\/([^/]+)$/.exec(parsed.pathname);
  if (!match) return "";
  let path: string;
  try {
    path = decodeURIComponent(match[1]);
  } catch {
    return "";
  }
  if (!path || path.startsWith("/") || path.endsWith("/")) return "";
  if (path.split("/").some((part) => part === "" || part === "." || part === "..")) return "";
  for (let i = 0; i < path.length; i += 1) {
    if (path.charCodeAt(i) < 32 || path[i] === "\\") return "";
  }
  return path;
}

/**
 * Can a picture that is already on the patient's file join one of this patient's cases?
 *
 * The server takes it only when its link is a real Firebase download link and its file sits in
 * this clinic's folder, or, for a picture uploaded before files moved under the clinic (Aug 2026),
 * in this patient's own old folder (`caseImagePathAllowed` in serverMedia.ts). Anything else would
 * be answered with "that picture cannot be used", so the picker does not offer it.
 */
export function fileImageUsable(url: string, clinicId: string, patientId: string): boolean {
  const path = pathFromDownloadUrl(url);
  if (!path || !clinicId || !patientId) return false;
  return path.startsWith(`clinics/${clinicId}/`) || path.startsWith(`patients/${patientId}/`);
}

/** Thrown when the dentist stopped an upload himself. Never shown as an error. */
export class UploadCancelledError extends Error {
  constructor() {
    super("The upload was cancelled. / الرفع اتلغى.");
    this.name = "UploadCancelledError";
  }
}

const UPLOAD_STOPPED = "The upload stopped. Check the internet and try again. / الرفع وقف. اتأكد من النت وجرّب تاني.";

/**
 * An upload that moves no bytes for this long is given up. Firebase keeps retrying a dead line for
 * ten minutes by itself; a slow upload that is still moving is left alone however long it takes.
 */
const UPLOAD_STALL_MS = 45_000;

/** Has an upload been standing still too long? `lastMoveMs` is when its byte count last changed. */
export function uploadStalled(lastMoveMs: number, nowMs: number, limitMs = UPLOAD_STALL_MS): boolean {
  return nowMs - lastMoveMs > limitMs;
}

/** Puts the file in Storage, and stops when the dentist cancels or the line goes dead. */
function putFile(storageRef: StorageReference, blob: Blob, contentType: string, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }
    const task = uploadBytesResumable(storageRef, blob, { contentType });
    let sent = -1;
    let lastMoveMs = Date.now();
    let stalled = false;
    const watch = window.setInterval(() => {
      if (!uploadStalled(lastMoveMs, Date.now())) return;
      stalled = true;
      task.cancel();
    }, 5_000);
    const onAbort = () => {
      task.cancel();
    };
    signal?.addEventListener("abort", onAbort);
    const tidy = () => {
      window.clearInterval(watch);
      signal?.removeEventListener("abort", onAbort);
    };
    task.on(
      "state_changed",
      (snapshot) => {
        if (snapshot.bytesTransferred === sent) return;
        sent = snapshot.bytesTransferred;
        lastMoveMs = Date.now();
      },
      (error) => {
        tidy();
        reject(signal?.aborted ? new UploadCancelledError() : stalled ? new Error(UPLOAD_STOPPED) : error);
      },
      () => {
        tidy();
        resolve();
      },
    );
  });
}

function withTimeout<T>(work: Promise<T>, ms: number, message = "timeout"): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    work.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function uploadPatientImage(input: {
  clinicId: string;
  patientId: string;
  patientName: string;
  file: File;
  kind: ImageKind;
  /** Longest side after shrinking. */
  maxSide: number;
  user: { name?: string | null } | null;
  /** Aborting it stops the upload; the call then fails with UploadCancelledError. */
  signal?: AbortSignal;
}): Promise<PickedImage> {
  const { clinicId, patientId, patientName, file, kind, maxSide, user, signal } = input;
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new UploadCancelledError();
  };
  if (!looksLikeImage(file)) {
    throw new Error("This file is not a picture. Choose a JPG or PNG. / الملف ده مش صورة. اختار JPG أو PNG.");
  }

  let blob: Blob = file;
  let ext = extensionOf(file.name) || "jpg";
  let contentType = file.type || "image/jpeg";
  // Asked first because `compressImage` never answers for a picture the browser cannot open
  // (HEIC on some desktops); such a file goes up as it is, like the treatment photos do.
  let size = await measureImage(file);
  if (size) {
    try {
      // X-rays keep more detail: the tracing reads fine bone edges.
      const packed = await withTimeout(compressImage(file, maxSide, kind === "xray" ? 0.92 : 0.85), 45_000);
      const packedSize = await measureImage(packed);
      if (packedSize) {
        blob = packed;
        ext = "jpg";
        contentType = "image/jpeg";
        size = packedSize;
      }
    } catch {
      // Keep the original.
    }
  }
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new Error("This picture is too large (over 20 MB). / الصورة دي كبيرة قوي (أكتر من 20 ميجا).");
  }

  // Shrinking a large photo takes a while and cannot be interrupted; a cancel during it lands here.
  stopIfCancelled();
  const path = patientMediaPath(clinicId, patientId, ext, "ortho_");
  const storageRef = ref(storage, path);
  await putFile(storageRef, blob, contentType, signal);
  const url = await withTimeout(getDownloadURL(storageRef), 30_000, UPLOAD_STOPPED);
  // A cancelled picture must not turn up on the patient's file afterwards.
  stopIfCancelled();

  let mediaId: string | null = null;
  // `getClinicCollection` writes to the clinic that is open in the app; never list a picture under
  // another clinic than the one it was stored in.
  if (currentClinicId() === clinicId) {
    try {
      const baseName = file.name ? file.name.replace(/\.[^.]*$/, "") : "";
      const created = await withTimeout(
        addDoc(getClinicCollection("patient_media"), {
          patientId,
          patientName: patientName || "",
          url,
          filename: `${baseName || (kind === "xray" ? "ortho_xray" : "ortho_photo")}.${ext}`,
          category: kind === "xray" ? "X-Ray" : "Clinical Photo",
          notes: "",
          uploadedBy: user?.name || "Staff",
          createdAt: serverTimestamp(),
        }),
        15_000,
      );
      mediaId = created.id;
    } catch {
      // Refused without `patients.edit` (or too slow): the picture still joins the case by its path.
      mediaId = null;
    }
  }

  return { mediaId, url, path, width: size ? size.width : 0, height: size ? size.height : 0 };
}
