/**
 * Putting a new picture on the patient's file from the ortho case page.
 *
 * The picture is shrunk in the browser first (a phone photo is 4-8 MB), stored in the patient's own
 * media folder, and then listed in `patient_media` so it also shows on the X-Rays & Photos tab.
 * That last write needs `patients.edit`; a dentist without it still gets the picture on the case,
 * only not in the gallery.
 */
import { addDoc, serverTimestamp } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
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
 * The Storage path inside a Firebase download link ("/o/<encoded path>?"), or "" when the link has
 * another shape. Only a convenience for the page: the server works the path out again by itself.
 */
export function pathFromDownloadUrl(url: string): string {
  const match = /\/v0\/b\/[^/]+\/o\/([^?#]+)/.exec(url || "");
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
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
}): Promise<PickedImage> {
  const { clinicId, patientId, patientName, file, kind, maxSide, user } = input;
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

  const path = patientMediaPath(clinicId, patientId, ext, "ortho_");
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, blob, { contentType });
  const url = await getDownloadURL(storageRef);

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
