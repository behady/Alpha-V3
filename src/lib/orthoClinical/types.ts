/**
 * The ortho clinical case: the dentist's working file for one orthodontic patient.
 *
 * Four steps, each one skippable and resumable: the cephalometric tracing, the clinical photos,
 * the diagnosis and the treatment plan. This is the clinical side only. The money side (instalment
 * cases in `ortho_plans`) is separate and unchanged, and nothing here reads or writes it.
 *
 * Every write goes through /api/ortho/clinical (Admin SDK). Nothing in the browser writes the case.
 */

/**
 * Stored in `ortho_ai_reports`, NOT in `ortho_cases`: the old Android app still on clinic phones
 * reads every document in `ortho_cases` and fails its whole ortho list on one of this shape.
 * `ortho_ai_reports` is one the phones never read, the database rules already close it to browser
 * writes, and deleting a patient already takes it along. Older AI report documents of another
 * shape may sit in it, so `schema` tells ours from those.
 */
export const ORTHO_CLINICAL_COLLECTION = "ortho_ai_reports";
export const ORTHO_CLINICAL_SCHEMA = "clinical-2";

/** A point on the film as fractions of its width and height (0..1), so it survives any resize. */
export type CephPoint = { x: number; y: number };

/** The 29 landmarks our own tracing model places. Order here is the order they are shown in. */
export const CEPH_LANDMARK_IDS = [
  "S", "N", "Or", "Po", "ANS", "PNS", "A", "B", "Pog", "Gn", "Me", "Go", "Ar", "Co", "R",
  "U1T", "U1A", "L1T", "L1A", "U6", "L6", "U5", "L5",
  "Ns", "Prn", "Sn", "Ls", "Li", "Pogs",
] as const;
export type CephLandmarkId = (typeof CEPH_LANDMARK_IDS)[number];

/** The model's own names (Aariz symbols) for our ids. `N\`` and `Pog\`` end in a literal backtick. */
export const CEPH_MODEL_NAME_TO_ID: Record<string, CephLandmarkId> = {
  A: "A", ANS: "ANS", B: "B", Me: "Me", N: "N", Or: "Or", Pog: "Pog", PNS: "PNS", Pn: "Prn", R: "R",
  S: "S", Ar: "Ar", Co: "Co", Gn: "Gn", Go: "Go", Po: "Po", LPM: "L5", LIT: "L1T", LMT: "L6",
  UPM: "U5", UIA: "U1A", UIT: "U1T", UMT: "U6", LIA: "L1A", Li: "Li", Ls: "Ls",
  "N`": "Ns", "Pog`": "Pogs", Sn: "Sn",
};

export type CephLandmarks = Partial<Record<CephLandmarkId, CephPoint>>;

export type CephImage = {
  url: string;
  /**
   * Storage path: inside clinics/{clinicId}/, or, for a picture from the patient's file that was
   * uploaded before files moved under the clinic (Aug 2026), inside patients/{patientId}/.
   */
  path: string;
  /** The patient_media doc, when the film is also on the patient's file. */
  mediaId: string | null;
  /** Pixel size of the stored file. */
  width: number;
  height: number;
};

export type CephData = {
  image: CephImage | null;
  /** Where the points are now, after any dentist corrections. */
  landmarks: CephLandmarks;
  /** Exactly what the model answered. Never edited: the pair (ai, corrected) is future training data. */
  aiLandmarks: CephLandmarks;
  /** The model's peak score per point, 0..1. Low means "look at this one". */
  aiConfidence: Partial<Record<CephLandmarkId, number>>;
  /** Points the dentist placed or moved by hand. */
  moved: CephLandmarkId[];
  /** Which model traced it, e.g. "mixed-2026-12-24"; "" when traced by hand only. */
  model: string;
  tracedAtMs: number | null;
  /** Millimetres per pixel of the stored file, from the dentist's ruler calibration; null = angles only. */
  mmPerPx: number | null;
  /** The dentist chose to leave this step for later. */
  skipped: boolean;
  /** Who accepted the "AI tracing needs your review" notice for this case, and when. */
  noticeAckBy: string;
  noticeAckAtMs: number | null;
};

export const ORTHO_PHOTO_SLOTS = [
  "face_front", "face_smile", "face_profile",
  "intra_front", "intra_right", "intra_left", "intra_upper", "intra_lower",
  "extra",
] as const;
export type OrthoPhotoSlot = (typeof ORTHO_PHOTO_SLOTS)[number];

export type OrthoPhoto = {
  id: string;
  slot: OrthoPhotoSlot;
  url: string;
  /** Storage path when the photo was uploaded from this page; "" when picked from the file by mediaId. */
  path: string;
  mediaId: string | null;
  addedAtMs: number;
};

/**
 * Fixed section keys, so the page can order and label them without trusting the model's wording.
 * "cephalometric" is never written by the AI: code writes it from the measured numbers.
 */
export const DIAGNOSIS_SECTION_KEYS = [
  "chief_complaint", "extraoral", "intraoral", "functional", "cephalometric", "skeletal", "dental", "soft_tissue",
  "problem_list", "summary",
] as const;
export const PLAN_SECTION_KEYS = [
  "objectives", "extractions", "appliance", "sequence", "anchorage", "adjuncts", "retention",
  "duration", "notes",
] as const;
export type DiagnosisSectionKey = (typeof DIAGNOSIS_SECTION_KEYS)[number];
export type PlanSectionKey = (typeof PLAN_SECTION_KEYS)[number];
export type OrthoNoteKind = "diagnosis" | "plan";

export type OrthoNoteSection = { key: string; body: string };

export type OrthoNote = {
  /** The dentist's own words: what was typed, plus what was heard from each recording. Any language. */
  source: string;
  /** The organised, professional English version. Editable by the dentist after the AI writes it. */
  sections: OrthoNoteSection[];
  updatedAtMs: number | null;
  /** When the AI last wrote `sections`; null when they were typed by hand or are empty. */
  aiAtMs: number | null;
};

export type OrthoStep = 1 | 2 | 3 | 4;

export type OrthoClinicalCase = {
  id: string;
  schema: typeof ORTHO_CLINICAL_SCHEMA;
  patientId: string;
  patientName: string;
  status: "open" | "done";
  /** The step the dentist was last on, so reopening lands there. */
  step: OrthoStep;
  ceph: CephData;
  photos: OrthoPhoto[];
  diagnosis: OrthoNote;
  plan: OrthoNote;
  createdAtMs: number;
  updatedAtMs: number;
  createdBy: string;
  createdByName: string;
  updatedBy: string;
  updatedByName: string;
};

/** What `save` accepts. Every key is optional; only the keys present are changed. */
export type OrthoCasePatch = {
  step?: OrthoStep;
  ceph?: {
    landmarks?: CephLandmarks;
    moved?: CephLandmarkId[];
    mmPerPx?: number | null;
    skipped?: boolean;
  };
  /** The whole list, in order. The server checks every photo belongs to this patient. */
  photos?: Array<{ id: string; slot: OrthoPhotoSlot; url?: string; path?: string; mediaId?: string | null; addedAtMs?: number }>;
  /**
   * `ai`: true on the save that follows "Organise with AI", false on a hand edit. It decides
   * `aiAtMs`. Left out, the server falls back to guessing from whether new words came along.
   */
  diagnosis?: { source?: string; sections?: OrthoNoteSection[]; ai?: boolean };
  plan?: { source?: string; sections?: OrthoNoteSection[]; ai?: boolean };
};

/** An image the page wants attached: one already on the file (mediaId) or one it just uploaded (url + path). */
export type OrthoImageRef = { mediaId?: string | null; url?: string; path?: string; width?: number; height?: number };

export const ORTHO_LIMITS = {
  source: 8000,
  sectionBody: 4000,
  sections: 12,
  photos: 40,
  /** Raw audio bytes for one recording. Base64 grows it by a third and the platform caps a request near 4.5 MB. */
  audioBytes: 3_000_000,
  audioSeconds: 180,
} as const;

export function emptyCeph(): CephData {
  return {
    image: null, landmarks: {}, aiLandmarks: {}, aiConfidence: {}, moved: [], model: "", tracedAtMs: null,
    mmPerPx: null, skipped: false, noticeAckBy: "", noticeAckAtMs: null,
  };
}

export function emptyNote(): OrthoNote {
  return { source: "", sections: [], updatedAtMs: null, aiAtMs: null };
}
