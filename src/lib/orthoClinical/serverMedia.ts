/**
 * The images of an ortho clinical case, checked by the server before they are pinned to it.
 *
 * The browser uploads a file to Storage itself (or picks one already on the patient's file) and
 * then only tells the route which one it means. A request is just text, so the route must not take
 * its word: an image is accepted only when it provably belongs to THIS patient in THIS clinic.
 * Otherwise a request could pin another clinic's film, or any web address, to a patient's record,
 * and the tracing route would then go and fetch it.
 */

import { adminClinicDoc } from "@/lib/adminClinicDb";
import { adminBucket } from "@/lib/firebaseAdmin";

const DOWNLOAD_HOSTNAME = "firebasestorage.googleapis.com";

/** Matches the Storage rule (`sizeOk`): nothing bigger can have been uploaded from the app. */
export const CASE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

export type CaseImage = { url: string; path: string; mediaId: string | null };

/**
 * The Storage path inside one of Firebase's download links
 * (`https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<encoded path>?alt=media&token=…`),
 * or null when the address is anything else. Pure.
 */
export function storagePathFromDownloadUrl(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 2000) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== DOWNLOAD_HOSTNAME || parsed.port || parsed.username || parsed.password) return null;
  // A download link always carries its query (`?alt=media&token=…`); a bare object address is not one.
  if (!parsed.search) return null;
  const match = /^\/v0\/b\/[^/]+\/o\/([^/]+)$/.exec(parsed.pathname);
  if (!match) return null;
  let path: string;
  try {
    path = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!path || path.startsWith("/") || path.endsWith("/")) return null;
  // No climbing out of a folder, and nothing a path comparison could be fooled by.
  if (path.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  for (let i = 0; i < path.length; i += 1) {
    if (path.charCodeAt(i) < 32 || path[i] === "\\") return null;
  }
  return path;
}

/** A clinic, patient or document id that is safe to put in a path. */
function plainId(v: unknown): string {
  const id = typeof v === "string" ? v.trim() : "";
  if (!id || id.length > 200 || id.includes("/") || id === "." || id === "..") return "";
  return id;
}

/**
 * Whether a Storage path is a place this patient's case images may live. Pure.
 *
 * Normally that is this clinic's folder. One older place is also let through: until Aug 2026 the
 * app uploaded to `patients/{patientId}/...` with no clinic in front, and those files were left
 * where they were, so a long-standing patient's ceph or photos still sit there.
 */
export function caseImagePathAllowed(path: unknown, clinicId: string, patientId: string): boolean {
  if (typeof path !== "string" || !path) return false;
  const clinic = plainId(clinicId);
  const patient = plainId(patientId);
  if (!clinic || !patient) return false;
  if (path.split("/").some((part) => part === "" || part === "." || part === "..")) return false;
  return path.startsWith(`clinics/${clinic}/`) || path.startsWith(`patients/${patient}/`);
}

/**
 * The image a request means, or null when it does not belong to this patient.
 *
 * - With `mediaId`: the entry on the patient's file is the truth. It must be this patient's, and
 *   its file must sit in this clinic's folder (or, for an old upload, in this patient's own
 *   pre-clinic folder). Whatever `url` / `path` the request also sent is ignored.
 * - Without it (a file the page just uploaded, when the person may not add to the patient's file):
 *   the path must be this patient's media folder plus a plain file name, and the URL must be
 *   Firebase's download link for exactly that path.
 */
export async function resolveCaseImage(clinicId: string, patientId: string, raw: unknown): Promise<CaseImage | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const clinic = plainId(clinicId);
  const patient = plainId(patientId);
  if (!clinic || !patient) return null;
  const { mediaId, url, path } = raw as Record<string, unknown>;

  if (typeof mediaId === "string" && mediaId.trim()) {
    const id = plainId(mediaId);
    if (!id) return null;
    const snap = await adminClinicDoc(clinic, "patient_media", id).get();
    const data = snap.data() as Record<string, unknown> | undefined;
    if (!snap.exists || !data || String(data.patientId || "") !== patient) return null;
    const storedPath = storagePathFromDownloadUrl(data.url);
    if (!storedPath || !caseImagePathAllowed(storedPath, clinic, patient)) return null;
    return { url: data.url as string, path: storedPath, mediaId: id };
  }

  if (typeof url !== "string" || typeof path !== "string") return null;
  const folder = `clinics/${clinic}/patients/${patient}/media/`;
  if (!path.startsWith(folder)) return null;
  const file = path.slice(folder.length);
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(file) || file.includes("..")) return null;
  if (storagePathFromDownloadUrl(url) !== path) return null;
  return { url, path, mediaId: null };
}

/** Why a stored image could not be fetched; `reason` lets a route say something useful. */
export class CaseImageError extends Error {
  constructor(readonly reason: "bad_path" | "too_large" | "missing") {
    super(`case image: ${reason}`);
    this.name = "CaseImageError";
  }
}

/**
 * The bytes of a case image, by its Storage path. Only paths that were stored on a case (and so
 * passed `resolveCaseImage`) should reach here, but a stored path is still not taken on trust: it
 * is fetched with the server's own rights, so it must sit where this clinic's patient's images
 * may live. Otherwise a path written into a case some other way could name another clinic's file.
 */
export async function downloadCaseImage(path: string, owner: { clinicId: string; patientId: string }): Promise<Buffer> {
  if (!caseImagePathAllowed(path, owner.clinicId, owner.patientId)) throw new CaseImageError("bad_path");
  const file = adminBucket().file(path);
  // Asked first, so a huge file is refused before it is pulled into memory.
  let size: number;
  try {
    const [metadata] = await file.getMetadata();
    size = Number(metadata.size);
  } catch (error) {
    if ((error as { code?: number } | null)?.code === 404) throw new CaseImageError("missing");
    throw error;
  }
  if (Number.isFinite(size) && size > CASE_IMAGE_MAX_BYTES) throw new CaseImageError("too_large");
  const [bytes] = await file.download();
  if (bytes.length > CASE_IMAGE_MAX_BYTES) throw new CaseImageError("too_large");
  return bytes;
}
