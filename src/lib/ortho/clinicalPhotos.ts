/**
 * Photographs on an ortho diagnosis sheet or an ortho visit.
 *
 * Same contract as a clinical note's photos (`acceptNotePhoto` in `src/lib/notePhotos.ts`): the
 * browser uploads the file to Storage itself, under the record's own folder
 * (`orthoFilePhotoFolder` / `orthoVisitPhotoFolder`), then asks /api/ortho/clinical to attach it.
 * The server only accepts a photo whose path sits in THAT folder with nothing but a plain file name
 * after it, and whose URL is Firebase's download link for exactly that path — so a request cannot
 * pin another clinic's, another patient's or another visit's file, or an arbitrary web address, to
 * this record. The link must also be in THIS project's own bucket (`/v0/b/<bucket>/o/…`, the bucket
 * the route passes in from `adminBucketName()`), so a file at the same path in another Firebase
 * project is refused.
 *
 * Pure: shared by the route and the tests.
 */

const DOWNLOAD_HOST = "https://firebasestorage.googleapis.com/";

/**
 * One photo a request wants attached, or null when it does not belong in `folder` of `bucket` (this
 * project's own Storage bucket name; an empty bucket refuses every photo).
 */
export function acceptOrthoPhoto(folder: string, raw: unknown, bucket: string): { url: string; path: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const { url, path } = raw as Record<string, unknown>;
  if (typeof url !== "string" || typeof path !== "string") return null;
  // A folder is always a whole path ending in "/"; anything else would let a sibling with a longer
  // name ("…/visit12" for "…/visit1") pass the prefix check.
  if (typeof folder !== "string" || !folder || !folder.endsWith("/")) return null;

  if (!path.startsWith(folder)) return null;
  const file = path.slice(folder.length);
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(file) || file.includes("..")) return null;

  if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9._-]{1,220}$/.test(bucket)) return null;
  // Exactly Firebase's download link for this path in this bucket: host, bucket and object, then the query.
  if (!url.startsWith(`${DOWNLOAD_HOST}v0/b/${bucket}/o/${encodeURIComponent(path)}?`)) return null;

  return { url, path };
}
