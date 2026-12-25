/**
 * The ortho clinical case as it is stored: reading it back, making a new one, and turning what the
 * page asks to change into the exact fields to write.
 *
 * Pure (no Firebase), so the route, the tracing route, the note route and the tests all share one
 * reading of the document. Everything that comes from a browser passes through here before it is
 * written, which is why nothing in this file trusts a type.
 */

import { analyzeCeph, cephFindingsText } from "./cephMath";
import {
  CEPH_LANDMARK_IDS, DIAGNOSIS_SECTION_KEYS, ORTHO_CLINICAL_SCHEMA, ORTHO_LIMITS, ORTHO_PHOTO_SLOTS, PLAN_SECTION_KEYS,
  emptyCeph, emptyNote,
  type CephData, type CephImage, type CephLandmarkId, type CephLandmarks, type DiagnosisSectionKey, type OrthoClinicalCase,
  type OrthoNote, type OrthoNoteKind, type OrthoNoteSection, type OrthoPhoto, type OrthoPhotoSlot, type OrthoStep,
} from "./types";

type Bag = Record<string, unknown>;

function isBag(v: unknown): v is Bag {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const text = (v: unknown) => (typeof v === "string" ? v : "");
const msOrNull = (v: unknown) => (isNumber(v) && v > 0 ? v : null);

const PHOTO_SLOTS: readonly string[] = ORTHO_PHOTO_SLOTS;

/** The one diagnosis section code writes (from the measured numbers); nobody types it. */
const CEPH_SECTION: DiagnosisSectionKey = "cephalometric";

/** The millimetres one pixel can honestly stand for: a ceph film is roughly 0.05 to 0.5 mm a pixel. */
const MM_PER_PX_MIN = 0.01;
const MM_PER_PX_MAX = 2;

// ---------------------------------------------------------------------------------------------
// Cleaning what a browser (or the model) sends
// ---------------------------------------------------------------------------------------------

/**
 * The points worth keeping: known landmarks only, each a real number on both axes, pulled back onto
 * the film when it was dragged past an edge. Values are kept exact (not rounded), so an untouched
 * point stays equal to what the model answered.
 */
export function sanitizeLandmarks(raw: unknown): CephLandmarks {
  const out: CephLandmarks = {};
  if (!isBag(raw)) return out;
  for (const id of CEPH_LANDMARK_IDS) {
    const p = raw[id];
    if (!isBag(p) || !isNumber(p.x) || !isNumber(p.y)) continue;
    out[id] = { x: clamp01(p.x), y: clamp01(p.y) };
  }
  return out;
}

/** A list of landmark ids: known ones, once each, in the order the landmarks are shown. */
function sanitizeLandmarkIds(raw: unknown): CephLandmarkId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(raw.filter((v): v is string => typeof v === "string"));
  return CEPH_LANDMARK_IDS.filter((id) => seen.has(id));
}

function sanitizeConfidence(raw: unknown): Partial<Record<CephLandmarkId, number>> {
  const out: Partial<Record<CephLandmarkId, number>> = {};
  if (!isBag(raw)) return out;
  for (const id of CEPH_LANDMARK_IDS) {
    const v = raw[id];
    if (isNumber(v)) out[id] = clamp01(v);
  }
  return out;
}

/** The section keys a note of this kind may carry, in the order they are shown. */
export function orthoSectionKeys(kind: OrthoNoteKind): readonly string[] {
  return kind === "plan" ? PLAN_SECTION_KEYS : DIAGNOSIS_SECTION_KEYS;
}

/**
 * The sections worth keeping, in the fixed order of the note.
 *
 * Two sections under one key are joined, not dropped: when the model splits one heading in two,
 * the dentist's words under the second half must not disappear.
 */
export function sanitizeSections(raw: unknown, kind: OrthoNoteKind): OrthoNoteSection[] {
  if (!Array.isArray(raw)) return [];
  const keys = orthoSectionKeys(kind);
  const bodies = new Map<string, string>();
  for (const item of raw) {
    if (!isBag(item) || typeof item.key !== "string" || typeof item.body !== "string") continue;
    const key = item.key.trim();
    if (!keys.includes(key)) continue;
    const body = item.body.replace(/\r\n?/g, "\n").trim();
    if (!body) continue;
    const before = bodies.get(key);
    bodies.set(key, before ? `${before}\n${body}` : body);
  }
  const out: OrthoNoteSection[] = [];
  for (const key of keys) {
    const body = bodies.get(key);
    if (body) out.push({ key, body: body.slice(0, ORTHO_LIMITS.sectionBody).trimEnd() });
  }
  return out.slice(0, ORTHO_LIMITS.sections);
}

/**
 * The dentist's own words, kept within the limit from the END: that text only grows, the old part
 * is already organised into the sections, and the newest words are the ones he may want to check.
 */
function capSource(source: string): string {
  const clean = source.replace(/\r\n?/g, "\n").trim();
  return clean.length > ORTHO_LIMITS.source ? clean.slice(-ORTHO_LIMITS.source).trimStart() : clean;
}

// ---------------------------------------------------------------------------------------------
// Reading a stored case
// ---------------------------------------------------------------------------------------------

function imageFromDoc(raw: unknown): CephImage | null {
  if (!isBag(raw)) return null;
  // A film without its size cannot be measured (angles need the aspect ratio), so it is no film.
  if (typeof raw.url !== "string" || !raw.url || !isNumber(raw.width) || !isNumber(raw.height)) return null;
  if (raw.width <= 0 || raw.height <= 0) return null;
  return {
    url: raw.url,
    path: text(raw.path),
    mediaId: typeof raw.mediaId === "string" && raw.mediaId ? raw.mediaId : null,
    width: raw.width,
    height: raw.height,
  };
}

function cephFromDoc(raw: unknown): CephData {
  const ceph = emptyCeph();
  if (!isBag(raw)) return ceph;
  ceph.image = imageFromDoc(raw.image);
  ceph.landmarks = sanitizeLandmarks(raw.landmarks);
  ceph.aiLandmarks = sanitizeLandmarks(raw.aiLandmarks);
  ceph.aiConfidence = sanitizeConfidence(raw.aiConfidence);
  ceph.moved = sanitizeLandmarkIds(raw.moved);
  ceph.model = text(raw.model);
  ceph.tracedAtMs = msOrNull(raw.tracedAtMs);
  ceph.mmPerPx = isNumber(raw.mmPerPx) && raw.mmPerPx > 0 ? raw.mmPerPx : null;
  ceph.skipped = raw.skipped === true;
  ceph.noticeAckBy = text(raw.noticeAckBy);
  ceph.noticeAckAtMs = msOrNull(raw.noticeAckAtMs);
  return ceph;
}

function noteFromDoc(raw: unknown, kind: OrthoNoteKind): OrthoNote {
  const note = emptyNote();
  if (!isBag(raw)) return note;
  note.source = text(raw.source);
  note.sections = sanitizeSections(raw.sections, kind);
  note.updatedAtMs = msOrNull(raw.updatedAtMs);
  note.aiAtMs = msOrNull(raw.aiAtMs);
  return note;
}

function photosFromDoc(raw: unknown): OrthoPhoto[] {
  if (!Array.isArray(raw)) return [];
  const out: OrthoPhoto[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isBag(item) || typeof item.id !== "string" || !item.id || typeof item.url !== "string" || !item.url) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({
      id: item.id,
      // A slot this version does not know still shows, among the other photos, instead of vanishing.
      slot: typeof item.slot === "string" && PHOTO_SLOTS.includes(item.slot) ? (item.slot as OrthoPhotoSlot) : "extra",
      url: item.url,
      path: text(item.path),
      mediaId: typeof item.mediaId === "string" && item.mediaId ? item.mediaId : null,
      addedAtMs: isNumber(item.addedAtMs) ? item.addedAtMs : 0,
    });
  }
  return out;
}

/**
 * A stored document as the page reads it, or null when it is not one of ours.
 *
 * The collection is an older one (`ortho_ai_reports`): documents of another shape may still sit in
 * it, and they must stay invisible. Anything missing from one of ours is filled with its empty
 * value, so a case written by an earlier build still opens.
 */
export function orthoCaseFromDoc(id: string, data: unknown): OrthoClinicalCase | null {
  if (!isBag(data) || data.schema !== ORTHO_CLINICAL_SCHEMA) return null;
  const createdAtMs = isNumber(data.createdAtMs) ? data.createdAtMs : 0;
  const step = data.step === 2 || data.step === 3 || data.step === 4 ? data.step : 1;
  return {
    id,
    schema: ORTHO_CLINICAL_SCHEMA,
    patientId: text(data.patientId),
    patientName: text(data.patientName),
    status: data.status === "done" ? "done" : "open",
    step,
    ceph: cephFromDoc(data.ceph),
    photos: photosFromDoc(data.photos),
    diagnosis: noteFromDoc(data.diagnosis, "diagnosis"),
    plan: noteFromDoc(data.plan, "plan"),
    createdAtMs,
    updatedAtMs: isNumber(data.updatedAtMs) ? data.updatedAtMs : createdAtMs,
    createdBy: text(data.createdBy),
    createdByName: text(data.createdByName),
    updatedBy: text(data.updatedBy),
    updatedByName: text(data.updatedByName),
  };
}

/** What is written for a brand-new case. Every field is present, so later dotted updates always have a parent. */
export function newOrthoCaseData(
  patientId: string,
  patientName: string,
  who: { uid: string; name: string },
  nowMs: number,
): Omit<OrthoClinicalCase, "id"> {
  return {
    schema: ORTHO_CLINICAL_SCHEMA,
    patientId,
    patientName: patientName || "",
    status: "open",
    step: 1,
    ceph: emptyCeph(),
    photos: [],
    diagnosis: emptyNote(),
    plan: emptyNote(),
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    createdBy: who.uid || "",
    createdByName: who.name || "",
    updatedBy: who.uid || "",
    updatedByName: who.name || "",
  };
}

// ---------------------------------------------------------------------------------------------
// Applying a change
// ---------------------------------------------------------------------------------------------

/**
 * One photo the page wants on the case, checked for shape only. Whether the file really belongs to
 * this patient is a question for the server (it has to read the patient's file), so the route
 * answers it.
 */
export type OrthoPhotoRef = {
  id: string;
  slot: OrthoPhotoSlot;
  /** null = the page did not say; the route keeps the stored time, or stamps now. */
  addedAtMs: number | null;
  mediaId: string | null;
  url: string;
  path: string;
};

export type OrthoPatchResult =
  | {
      ok: true;
      /** Firestore update map with dotted paths. Never contains `photos`. */
      update: Record<string, unknown>;
      /** The whole photo list the page asked for, or null when the patch does not touch photos. */
      photoRefs: OrthoPhotoRef[] | null;
    }
  | { ok: false; error: string };

const BAD_SHAPE = "That change could not be read. Refresh the page and try again. / التعديل ده مش مفهوم. حدّث الصفحة وجرّب تاني.";
const NEEDS_FILM = "Add the ceph film first. / ضيف صورة الـ ceph الأول.";
const BAD_SCALE = "That scale does not look right. Mark the ruler again. / المقياس ده مش مظبوط. حدّد المسطرة تاني.";
const TOO_MANY_PHOTOS = `A case holds up to ${ORTHO_LIMITS.photos} photos. Remove some first. / الحالة بتشيل لحد ${ORTHO_LIMITS.photos} صورة. امسح شوية الأول.`;
const BAD_PHOTO_LIST = "The photo list could not be read. Refresh the page and try again. / قايمة الصور مش مفهومة. حدّث الصفحة وجرّب تاني.";
const SLOT_TAKEN = "Each standard view holds one photo. Replace the old one instead. / كل وضع ليه صورة واحدة. بدّل الصورة القديمة.";

const fail = (error: string) => ({ ok: false as const, error });

function photoRefsFrom(raw: unknown): OrthoPhotoRef[] | string {
  if (!Array.isArray(raw)) return BAD_PHOTO_LIST;
  if (raw.length > ORTHO_LIMITS.photos) return TOO_MANY_PHOTOS;
  const refs: OrthoPhotoRef[] = [];
  const ids = new Set<string>();
  const slots = new Set<string>();
  for (const item of raw) {
    if (!isBag(item)) return BAD_PHOTO_LIST;
    const id = text(item.id).trim();
    if (!id || id.length > 80 || ids.has(id)) return BAD_PHOTO_LIST;
    if (typeof item.slot !== "string" || !PHOTO_SLOTS.includes(item.slot)) return BAD_PHOTO_LIST;
    const slot = item.slot as OrthoPhotoSlot;
    // The eight standard views are one photo each; only "extra" repeats.
    if (slot !== "extra" && slots.has(slot)) return SLOT_TAKEN;
    for (const key of ["url", "path", "mediaId"] as const) {
      const v = item[key];
      if (v !== undefined && v !== null && typeof v !== "string") return BAD_PHOTO_LIST;
    }
    ids.add(id);
    slots.add(slot);
    refs.push({
      id,
      slot,
      addedAtMs: isNumber(item.addedAtMs) && item.addedAtMs > 0 ? Math.round(item.addedAtMs) : null,
      mediaId: text(item.mediaId).trim() || null,
      url: text(item.url),
      path: text(item.path),
    });
  }
  return refs;
}

/**
 * The photo already stored on the case that this request is talking about, or null when the request
 * names a new file (which then has to be checked against the patient's file).
 *
 * A stored photo was checked when it went in, so sending the list back (to reorder, move a photo to
 * another view, or remove one) costs no reads, and still works after its file entry was deleted.
 */
export function keptOrthoPhoto(stored: readonly OrthoPhoto[], ref: OrthoPhotoRef): OrthoPhoto | null {
  const old = stored.find((p) => p.id === ref.id);
  if (!old) return null;
  if (ref.mediaId === null && !ref.url && !ref.path) return old;
  if (ref.mediaId !== null) return old.mediaId === ref.mediaId ? old : null;
  return old.mediaId === null && old.url === ref.url && old.path === ref.path ? old : null;
}

/**
 * What to write for a change the page asked for, or the sentence to show when it cannot be honoured.
 *
 * Only the keys present in the patch are touched. `photos` is not in the update: the route has to
 * check each file against the patient first, so the list comes back separately as `photoRefs`.
 * The updated-by stamps are the route's job too (it knows who is asking).
 */
export function applyOrthoPatch(current: OrthoClinicalCase, patch: unknown, nowMs: number): OrthoPatchResult {
  if (!isBag(patch)) return fail(BAD_SHAPE);
  const update: Record<string, unknown> = {};

  if (patch.step !== undefined) {
    if (patch.step !== 1 && patch.step !== 2 && patch.step !== 3 && patch.step !== 4) return fail(BAD_SHAPE);
    update.step = patch.step as OrthoStep;
  }

  if (patch.ceph !== undefined) {
    const c = patch.ceph;
    if (!isBag(c)) return fail(BAD_SHAPE);
    const hasFilm = current.ceph.image !== null;

    let landmarks: CephLandmarks | null = null;
    if (c.landmarks !== undefined) {
      if (!isBag(c.landmarks)) return fail(BAD_SHAPE);
      landmarks = sanitizeLandmarks(c.landmarks);
      // Points are places on a film. Without one they mean nothing, and they would land on
      // whichever film is added next.
      if (!hasFilm && Object.keys(landmarks).length > 0) return fail(NEEDS_FILM);
      // `aiLandmarks` is deliberately not touched: it stays exactly what the model answered.
      update["ceph.landmarks"] = landmarks;
    }

    if (c.moved !== undefined && !Array.isArray(c.moved)) return fail(BAD_SHAPE);
    if (c.moved !== undefined || landmarks) {
      // "Moved by hand" only makes sense for a point that is on the film, so a point that was
      // removed leaves the list with it.
      const placed = landmarks ?? current.ceph.landmarks;
      const asked = c.moved !== undefined ? sanitizeLandmarkIds(c.moved) : current.ceph.moved;
      const moved = asked.filter((id) => placed[id] !== undefined);
      if (c.moved !== undefined || moved.length !== current.ceph.moved.length) update["ceph.moved"] = moved;
    }

    if (c.mmPerPx !== undefined) {
      if (c.mmPerPx !== null) {
        if (!isNumber(c.mmPerPx) || c.mmPerPx < MM_PER_PX_MIN || c.mmPerPx > MM_PER_PX_MAX) return fail(BAD_SCALE);
        if (!hasFilm) return fail(NEEDS_FILM);
      }
      update["ceph.mmPerPx"] = c.mmPerPx;
    }

    if (c.skipped !== undefined) {
      if (typeof c.skipped !== "boolean") return fail(BAD_SHAPE);
      update["ceph.skipped"] = c.skipped;
    } else if (current.ceph.skipped && landmarks && Object.keys(landmarks).length > 0) {
      // He came back and placed points: the step is no longer "left for later".
      update["ceph.skipped"] = false;
    }
  }

  for (const kind of ["diagnosis", "plan"] as const) {
    const n = patch[kind];
    if (n === undefined) continue;
    if (!isBag(n)) return fail(BAD_SHAPE);
    let touched = false;
    let source: string | null = null;
    if (n.ai !== undefined && typeof n.ai !== "boolean") return fail(BAD_SHAPE);
    if (n.source !== undefined) {
      if (typeof n.source !== "string") return fail(BAD_SHAPE);
      source = capSource(n.source);
      update[`${kind}.source`] = source;
      touched = true;
    }
    if (n.sections !== undefined) {
      if (!Array.isArray(n.sections)) return fail(BAD_SHAPE);
      const sections = sanitizeSections(n.sections, kind);
      update[`${kind}.sections`] = sections;
      touched = true;
      // The page says which it is (`ai`). A page that does not say is read the old way: it saves
      // the AI's note together with the words it was made from, and a hand edit sends the sections
      // alone, so "new words arrived with the sections" is taken for an AI write.
      const byAi = typeof n.ai === "boolean" ? n.ai : source !== null && source !== current[kind].source;
      if (sections.length === 0) update[`${kind}.aiAtMs`] = null;
      else if (byAi) update[`${kind}.aiAtMs`] = nowMs;
    }
    if (touched) update[`${kind}.updatedAtMs`] = nowMs;
  }

  let photoRefs: OrthoPhotoRef[] | null = null;
  if (patch.photos !== undefined) {
    const refs = photoRefsFrom(patch.photos);
    if (typeof refs === "string") return fail(refs);
    photoRefs = refs;
  }

  return { ok: true, update, photoRefs };
}

/**
 * The document as it will read after `update` (dotted paths) is written, without reading it back.
 * Timestamps are plain numbers in this document, so the answer is exact. Does not change `data`.
 */
export function mergeOrthoUpdate(data: unknown, update: Record<string, unknown>): Record<string, unknown> {
  const out: Bag = isBag(data) ? { ...data } : {};
  for (const [path, value] of Object.entries(update)) {
    const keys = path.split(".");
    let node = out;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const child = node[keys[i]];
      const copy: Bag = isBag(child) ? { ...child } : {};
      node[keys[i]] = copy;
      node = copy;
    }
    node[keys[keys.length - 1]] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The tracing section of the diagnosis
// ---------------------------------------------------------------------------------------------

/** The tracing's numbers as the plain text the diagnosis carries; "" when nothing is measurable. */
export function orthoCephText(ceph: CephData): string {
  const { image, landmarks, mmPerPx } = ceph;
  return cephFindingsText(analyzeCeph(landmarks, image ? { width: image.width, height: image.height } : null, mmPerPx));
}

/**
 * The diagnosis holds one section written by code from the tracing's numbers, and the dentist
 * cannot edit it. So it has to follow the tracing: when points are moved, the ruler is set, the
 * film is replaced or traced again, the numbers in the note would otherwise stay those of before.
 *
 * Given the stored document and the fields about to be written, this answers the diagnosis
 * sections as they will read and the tracing text as it will be, for the route to rewrite that one
 * section in the same write. Null means leave the diagnosis alone: the write does not change the
 * tracing or the diagnosis, or the diagnosis has no such section (it is never created here; only
 * "Organise with AI" adds it). A save that carries the diagnosis sections is included, so an old
 * copy of the note in a browser cannot put outdated numbers back.
 */
export function cephSectionAfter(
  data: unknown,
  update: Record<string, unknown>,
): { sections: OrthoNoteSection[]; cephText: string } | null {
  const concerned = Object.keys(update).some(
    (key) => key === "diagnosis.sections" || key === "ceph.landmarks" || key === "ceph.mmPerPx" || key === "ceph.image" || key.startsWith("ceph.image."),
  );
  if (!concerned) return null;
  const after = orthoCaseFromDoc("", mergeOrthoUpdate(data, update));
  if (!after || !after.diagnosis.sections.some((s) => s.key === CEPH_SECTION)) return null;
  return { sections: after.diagnosis.sections, cephText: orthoCephText(after.ceph) };
}

// ---------------------------------------------------------------------------------------------
// What the clinic's history keeps of a save
// ---------------------------------------------------------------------------------------------

export type OrthoHistoryChange = { field: string; from: string | number | null; to: string | number | null };

/**
 * What a write changed that is worth a row in the clinic's history: the wording of the diagnosis
 * and the plan (so the earlier text is not lost when someone rewrites it), and photos added or
 * removed. Null when it changed none of those. Dragging points and moving between steps are left
 * out on purpose, or every drag would be a row; so is the code-written tracing section, which only
 * mirrors the tracing.
 */
export function orthoNoteHistory(
  before: OrthoClinicalCase,
  after: OrthoClinicalCase,
): { label: string; changes: OrthoHistoryChange[] } | null {
  const changes: OrthoHistoryChange[] = [];
  const parts: string[] = [];

  for (const kind of ["diagnosis", "plan"] as const) {
    const was = new Map(before[kind].sections.map((s) => [s.key, s.body] as const));
    const now = new Map(after[kind].sections.map((s) => [s.key, s.body] as const));
    const count = changes.length;
    for (const key of orthoSectionKeys(kind)) {
      if (key === CEPH_SECTION) continue;
      const from = was.get(key) ?? null;
      const to = now.get(key) ?? null;
      if (from !== to) changes.push({ field: `${kind}.${key}`, from, to });
    }
    if (changes.length > count) parts.push(kind === "plan" ? "Treatment plan" : "Diagnosis");
  }

  const hadIds = new Set(before.photos.map((p) => p.id));
  const hasIds = new Set(after.photos.map((p) => p.id));
  const added = after.photos.filter((p) => !hadIds.has(p.id)).length;
  const removed = before.photos.filter((p) => !hasIds.has(p.id)).length;
  if (added > 0) changes.push({ field: "photosAdded", from: null, to: added });
  if (removed > 0) changes.push({ field: "photosRemoved", from: removed, to: null });
  if (added > 0 || removed > 0) parts.push("Photos");

  return changes.length > 0 ? { label: parts.join(", "), changes } : null;
}
