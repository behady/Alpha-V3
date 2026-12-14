/**
 * The rules for writing a lab case, shared by the browser and the server.
 *
 * The website writes lab cases from the browser (`labCaseWrite.ts`, client SDK). The desk app
 * (and later the dentist app) writes them through `/api/lab/cases`, which runs on the server
 * (`server/labCaseServer.ts`, admin SDK). Both must build the SAME documents: the same code, the
 * same fields, the same first-arrival dates, the same event log. Two copies of those rules is how
 * they drift apart, so the pure parts live here once and both writers call them.
 *
 * Nothing in this file touches Firebase. Every function takes plain values and returns plain
 * values, so `tests/labCaseRules.test.mts` can pin them without a database.
 *
 * The one thing every builder here is careful about: **Firestore rejects `undefined`.** An
 * optional field set to undefined kills the whole write, so optional values are dropped
 * (`compactLabFields`) or written only when present, never written empty by accident.
 */

import {
  BRIDGE_KINDS,
  DEFAULT_BRANCH_CODE,
  LAB_CASE_STATUSES,
  nextStatuses,
  statusFor,
  type LabCase,
  type LabCaseEvent,
  type LabCaseStatus,
  type LabChangeRequest,
} from "@/lib/labCases";

/** Numbering starts here so the first printed code is a four-digit `-0001`, not `-0000`. */
export const FIRST_CASE_NUMBER = 1;

export type NewLabCaseInput = Omit<
  LabCase,
  "id" | "code" | "codeNumber" | "events" | "createdAt" | "updatedAt" | "createdBy"
> & {
  createdBy?: string;
};

export type CreatedLabCase = { id: string; code: string; codeNumber: number };

/**
 * Strip every key whose value is undefined, empty string, or NaN.
 *
 * Written as one pass rather than a spread per field because a lab case has thirty optional
 * fields and thirty conditional spreads at the call site is where one gets missed.
 */
export function compactLabFields<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    out[k] = typeof v === "string" ? v.trim() : v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The code on the bag
// ---------------------------------------------------------------------------

/** The branch code a new case is filed under: upper case, `LAB` when there is none. */
export function labCaseBranchCode(branchCode: string | null | undefined): string {
  return (branchCode || DEFAULT_BRANCH_CODE).toUpperCase();
}

/**
 * The field in `lab_counters/branches` that holds a branch code's last number.
 *
 * Keyed by the printed CODE rather than the branch id: two branches an admin gave the same three
 * letters share one sequence instead of both handing out `MAD-0142`.
 */
export function labCounterKey(branchCode: string | null | undefined): string {
  return (branchCode || DEFAULT_BRANCH_CODE).replace(/[^A-Z0-9]/gi, "").toUpperCase() || DEFAULT_BRANCH_CODE;
}

/** The next number after what the counter holds (absent, broken or below 1: start at 1). */
export function nextLabCaseNumber(stored: unknown): number {
  const current = Number(stored);
  return Number.isFinite(current) && current >= FIRST_CASE_NUMBER ? current + 1 : FIRST_CASE_NUMBER;
}

// ---------------------------------------------------------------------------
// A new case
// ---------------------------------------------------------------------------

/** The stages a case may be created in: a dentist's order, a draft, or sent straight away. */
export const LAB_CREATE_STATUSES: readonly LabCaseStatus[] = ["requested", "draft", "at_lab"];

export function canCreateWithStatus(status: unknown): status is LabCaseStatus {
  return LAB_CREATE_STATUSES.includes(status as LabCaseStatus);
}

/**
 * The document a new case is written as, without the server timestamp (each writer adds its own
 * `createdAtServer`). Exactly what `createLabCase` has always written.
 */
export function buildNewLabCasePayload(
  input: NewLabCaseInput,
  minted: { code: string; codeNumber: number; branchCode: string; stamp: string }
): Record<string, unknown> {
  const { code, codeNumber, branchCode, stamp } = minted;
  const firstEvent: LabCaseEvent = {
    status: input.status,
    at: stamp,
    ...(input.createdBy ? { by: input.createdBy } : {}),
  };

  return {
    ...compactLabFields({
      code,
      codeNumber,
      branchCode,
      branchId: input.branchId,
      branchName: input.branchName,
      patientId: input.patientId,
      patientName: input.patientName,
      patientFirstName: input.patientFirstName,
      patientPhone: input.patientPhone,
      doctorId: input.doctorId,
      doctorName: input.doctorName,
      clinicalNoteId: input.clinicalNoteId,
      ledgerId: input.ledgerId,
      labId: input.labId,
      labName: input.labName,
      workType: input.workType,
      workDescription: input.workDescription,
      units: input.units,
      bodyShade: input.bodyShade,
      cervicalShade: input.cervicalShade,
      gumShade: input.gumShade,
      material: input.material,
      implantSystem: input.implantSystem,
      implantPlatform: input.implantPlatform,
      abutmentType: input.abutmentType,
      retention: input.retention,
      guideType: input.guideType,
      sleeveSystem: input.sleeveSystem,
      notes: input.notes,
      sentAt: input.sentAt,
      dueDate: input.dueDate,
      remakeOfId: input.remakeOfId,
      remakeOfCode: input.remakeOfCode,
      remakeReason: input.remakeReason,
      remakeFault: input.remakeFault,
      remakeRound: input.remakeRound,
      createdBy: input.createdBy,
      // W9: only on a bridge, and only when somebody picked a kind.
      bridgeKind: input.bridge === true ? input.bridgeKind : undefined,
    }),
    // Written unconditionally: these are never absent, and `agreedPrice: 0` is a real answer
    // (a remake the lab is redoing at its own cost) that compact() would have dropped.
    teeth: Array.isArray(input.teeth) ? input.teeth : [],
    // Written only on a joined order, so an order of separate crowns keeps the shape it always had.
    ...(input.bridge === true ? { bridge: true, pontics: Array.isArray(input.pontics) ? input.pontics : [] } : {}),
    agreedPrice: Number(input.agreedPrice) || 0,
    sentVia: input.sentVia === "digital" ? "digital" : "driver",
    status: input.status,
    needsTryIn: input.needsTryIn === true,
    events: [firstEvent],
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** The fields only a remake carries. A plain create never sets them: remakes go through `remake`. */
export const REMAKE_FIELDS = ["remakeOfId", "remakeOfCode", "remakeReason", "remakeFault", "remakeRound"] as const;

/**
 * What a remake is created from: the original's clinical details, a fresh trip to the lab, and a
 * pointer back. `day` is the clinic's today (it becomes `sentAt`).
 */
export function buildRemakeInput(
  original: LabCase,
  options: {
    reason: string;
    fault: LabCase["remakeFault"];
    dueDate?: string;
    agreedPrice?: number;
    by?: string;
  },
  day: string
): NewLabCaseInput {
  const round = Math.max(2, (original.remakeRound || 1) + 1);

  return {
    branchCode: original.branchCode,
    branchId: original.branchId,
    branchName: original.branchName,
    patientId: original.patientId,
    patientName: original.patientName,
    patientFirstName: original.patientFirstName,
    patientPhone: original.patientPhone,
    doctorId: original.doctorId,
    doctorName: original.doctorName,
    clinicalNoteId: original.clinicalNoteId,
    ledgerId: original.ledgerId,
    labId: original.labId,
    labName: original.labName,
    workType: original.workType,
    workDescription: original.workDescription,
    units: original.units,
    teeth: original.teeth,
    // A remade bridge is still a bridge.
    bridge: original.bridge,
    pontics: original.pontics,
    bridgeKind: original.bridgeKind,
    bodyShade: original.bodyShade,
    cervicalShade: original.cervicalShade,
    gumShade: original.gumShade,
    material: original.material,
    implantSystem: original.implantSystem,
    implantPlatform: original.implantPlatform,
    abutmentType: original.abutmentType,
    retention: original.retention,
    guideType: original.guideType,
    sleeveSystem: original.sleeveSystem,
    notes: original.notes,
    // A remake the lab owns costs nothing; the caller decides, and 0 is a real answer.
    agreedPrice: options.agreedPrice ?? 0,
    sentVia: original.sentVia,
    status: "at_lab",
    needsTryIn: original.needsTryIn,
    sentAt: day,
    dueDate: options.dueDate,
    remakeOfId: original.id,
    remakeOfCode: original.code,
    remakeReason: options.reason,
    remakeFault: options.fault,
    remakeRound: round,
    createdBy: options.by,
  };
}

// ---------------------------------------------------------------------------
// Moving a case along
// ---------------------------------------------------------------------------

/** May a case at `current` move to `next`? Exactly the moves the Lab page offers. */
export function canAdvance(current: string | null | undefined, next: string | null | undefined, needsTryIn: boolean): boolean {
  if (!current || !next) return false;
  return nextStatuses(current as LabCaseStatus, needsTryIn === true).includes(next as LabCaseStatus);
}

/** Sending needs a lab: a move into a stage at the lab is refused while the case names none. */
export function needsLabToAdvance(next: string | null | undefined, labName: string | null | undefined): boolean {
  return statusFor(next).atLab && !String(labName || "").trim();
}

/**
 * The server twin of `needsLabToAdvance`, stricter: a case at a lab stage needs the lab directory
 * id as well as the name, because the lab balance, statement and payable list key on `labId`. The
 * case window always resolves one (`resolveLab`); a write from the apps must send it.
 */
export function labMissingForStage(next: string | null | undefined, labId: string | null | undefined, labName: string | null | undefined): boolean {
  return statusFor(next).atLab && (!String(labId || "").trim() || !String(labName || "").trim());
}

/**
 * The one move a Dentist makes through the route: Back at clinic → Fitted (the work is in the
 * mouth). Every other move (sending, marking back, cancelling) is the desk's (W9, ruling I2).
 */
export function dentistMayAdvance(current: string | null | undefined, next: string | null | undefined): boolean {
  return current === "back" && next === "fitted";
}

/**
 * The write for one stage move: the new status, the event log with one event appended, and the
 * date this stage owns, set only on the first arrival.
 *
 * The whole log is rewritten (not arrayUnion) because two identical moves seconds apart are a
 * real thing a nervous assistant does, and arrayUnion would silently swallow the second.
 */
export function buildLabAdvanceBody(
  current: Pick<LabCase, "events" | "sentAt" | "receivedAt" | "fittedAt">,
  next: LabCaseStatus,
  options: { stamp: string; day: string; by?: string; note?: string }
): Record<string, unknown> {
  const { stamp, day } = options;
  const event: LabCaseEvent = {
    status: next,
    at: stamp,
    ...(options.by ? { by: options.by } : {}),
    ...(options.note ? { note: options.note } : {}),
  };

  const body: Record<string, unknown> = {
    status: next,
    events: [...(current.events || []), event],
    updatedAt: stamp,
  };

  // Each stage owns one date, and only the first arrival at that stage sets it. Re-entering
  // "back at clinic" after a remake must not rewrite the day the original case first came in.
  if (statusFor(next).atLab && !current.sentAt) body.sentAt = day;
  if (next === "back" && !current.receivedAt) body.receivedAt = day;
  if (next === "fitted" && !current.fittedAt) body.fittedAt = day;

  return body;
}

/**
 * The sent day a new case is written with on the server: a case created at the lab was sent today
 * (the caller's valid day, else the clinic's today), as the case window stamps it; a case created
 * in any other stage has not been sent, so it carries none.
 */
export function labCreateSentAt(status: unknown, sentAt: unknown, today: string): string | undefined {
  return status === "at_lab" ? labDayOr(sentAt, today) : undefined;
}

/** A stage-move note: trimmed, at most 500 characters. Undefined when there is none. */
export function cleanLabNote(note: unknown): string | undefined {
  const clean = typeof note === "string" ? note.trim().slice(0, 500).trim() : "";
  return clean || undefined;
}

/**
 * The stages the Lab page offers Remake from: the work is out or back, and the case is not closed
 * (fitted, cancelled), not a draft and not a desk order. Same test as the page's button.
 */
export function canRemakeFrom(status: unknown): boolean {
  const s = String(status || "");
  return LAB_CASE_STATUSES.some((x) => x.id === s && !x.closed) && s !== "draft" && s !== "requested";
}

/** A usable document id: non-empty, no "/", not "." or "..". */
export function isLabDocId(id: unknown): id is string {
  return typeof id === "string" && id.trim() === id && id !== "" && !id.includes("/") && id !== "." && id !== ".." && id.length <= 700;
}

/** A `yyyy-mm-dd` the caller sent, or the fallback when it is missing or malformed. */
export function labDayOr(date: unknown, fallback: string): string {
  const d = typeof date === "string" ? date.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : fallback;
}

// ---------------------------------------------------------------------------
// Editing a case's details
// ---------------------------------------------------------------------------

/**
 * The write for a details edit. Status never moves here.
 *
 * compact() drops empty strings, which is right for a create and wrong for an edit: a shade the
 * user deleted has to reach Firestore as "" or the old value survives the save, so the fields the
 * caller deliberately `cleared` are written as "".
 */
export function buildLabUpdateBody(patch: Partial<LabCase>, cleared: string[], stamp: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ...compactLabFields(patch as Record<string, unknown>),
    updatedAt: stamp,
  };
  for (const key of cleared) body[key] = "";
  if (Array.isArray(patch.teeth)) body.teeth = patch.teeth;
  // Un-joining an order has to clear its pontics too, or the paper keeps a cross on a tooth.
  if (patch.bridge !== undefined) {
    body.bridge = patch.bridge === true;
    body.pontics = patch.bridge === true && Array.isArray(patch.pontics) ? patch.pontics : [];
  }
  if (patch.agreedPrice !== undefined) body.agreedPrice = Number(patch.agreedPrice) || 0;
  if (patch.needsTryIn !== undefined) body.needsTryIn = patch.needsTryIn === true;
  return body;
}

/** Fields a details edit may clear to "" (the case window's list). The lab and the work type are never cleared. */
export const LAB_CLEARABLE_FIELDS = [
  "workDescription", "bodyShade", "cervicalShade", "gumShade", "material", "implantSystem", "implantPlatform",
  "abutmentType", "retention", "guideType", "sleeveSystem", "notes",
  "dueDate", "patientPhone", "doctorName", "patientName", "patientFirstName",
  "patientId", "doctorId", "bridgeKind",
] as const;

const CLEARABLE = new Set<string>(LAB_CLEARABLE_FIELDS);
/** Text fields a details edit may set. */
const TEXT_FIELDS = new Set<string>(["labId", "labName", "workType", ...LAB_CLEARABLE_FIELDS.filter((k) => k !== "bridgeKind")]);

function toothList(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.map((t) => Number(t)).filter((n) => Number.isFinite(n));
}

/**
 * The part of an edit sent from outside the website that a details edit may write: the fields the
 * case window edits, each only in its own type. Everything else (status, events, code, the
 * remake pointer, the photos, the change requests) is dropped, so an edit can never move a case
 * or rewrite its history.
 */
export function pickLabEditableFields(patch: Record<string, unknown> | null | undefined): Partial<LabCase> {
  const src = patch && typeof patch === "object" ? patch : {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (TEXT_FIELDS.has(k) && typeof v === "string") out[k] = v;
  }
  if (typeof src.bridgeKind === "string" && BRIDGE_KINDS.some((b) => b.id === src.bridgeKind)) out.bridgeKind = src.bridgeKind;
  if (typeof src.units === "number" && Number.isFinite(src.units)) out.units = src.units;
  const price = labPriceOrNull(src.agreedPrice);
  if (price !== null) out.agreedPrice = price;
  const teeth = toothList(src.teeth);
  if (teeth) out.teeth = teeth;
  if (typeof src.bridge === "boolean") {
    out.bridge = src.bridge;
    const pontics = toothList(src.pontics);
    if (pontics) out.pontics = pontics;
  }
  if (typeof src.needsTryIn === "boolean") out.needsTryIn = src.needsTryIn;
  if (src.sentVia === "digital" || src.sentVia === "driver") out.sentVia = src.sentVia;
  return out as Partial<LabCase>;
}

/**
 * A lab fee sent from outside: a finite number of 0 or more, or a plain numeric string ("1200",
 * "99.5"). Anything else (empty, "1,200", "abc", negative) is null: the field is left alone,
 * never turned into 0, because a blank price box must not wipe the fee the lab balance runs on.
 * Server only; the website's own writer keeps its `Number(x) || 0`.
 */
export function labPriceOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string" && /^\s*\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return null;
}

/** The cleared-field list, kept to the fields an edit may clear. */
export function pickLabClearable(cleared: unknown): string[] {
  if (!Array.isArray(cleared)) return [];
  return [...new Set(cleared.filter((k): k is string => typeof k === "string" && CLEARABLE.has(k)))];
}

// ---------------------------------------------------------------------------
// Dentists (W9): clinical fields only
// ---------------------------------------------------------------------------

/** What only the desk decides: which lab, what it costs, when it is due. */
export const DESK_ONLY_FIELDS = ["agreedPrice", "labId", "labName", "dueDate"] as const;

/**
 * A Dentist's order or edit, with the desk's fields taken out.
 *
 * On `create` the order also goes to the desk as `requested`: no `sentVia`, never sent
 * (`sentAt`), whatever stage was asked for. Never changes the object it was given.
 */
export function stripDeskOnlyFields<T extends Record<string, unknown>>(fields: T, mode: "create" | "update"): T {
  const out: Record<string, unknown> = { ...fields };
  for (const k of DESK_ONLY_FIELDS) delete out[k];
  if (mode === "create") {
    delete out.sentVia;
    delete out.sentAt;
    out.status = "requested";
  }
  return out as T;
}

/** A Dentist may not clear the desk's fields either ("" on the due date is still a change). */
export function stripDeskOnlyCleared(cleared: string[]): string[] {
  const deskOnly = new Set<string>(DESK_ONLY_FIELDS);
  return cleared.filter((k) => !deskOnly.has(k));
}

// ---------------------------------------------------------------------------
// Change requests (W9)
// ---------------------------------------------------------------------------

/** A change request's text: trimmed, at most 1000 characters. "" means there is nothing to ask. */
export function cleanLabChangeText(text: unknown): string {
  return String(text || "").trim().slice(0, 1000);
}

/** A new pending change request. `at` is epoch milliseconds. */
export function buildLabChangeRequest(text: string, by: { uid: string; name: string }, at: number): LabChangeRequest {
  return {
    id: `cr${at.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    text,
    byUid: by.uid || "",
    byName: by.name || "",
    at,
    status: "pending",
  };
}

// ---------------------------------------------------------------------------
// Photos: the shade photo and the lab slip
// ---------------------------------------------------------------------------

export type LabPhotoKind = "shade" | "slip";

/** The case field each photo kind is kept in. */
export function labPhotoField(kind: LabPhotoKind): "shadePhoto" | "slipPhoto" {
  return kind === "slip" ? "slipPhoto" : "shadePhoto";
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function plainSegment(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.includes("/") || s === "." || s === "..") return "";
  return s;
}

/**
 * Is `path` a photo of this kind, for this case, in this clinic's lab folder? Exactly the shape
 * `labShadePhotoPath` / `labSlipPhotoPath` make: `clinics/{clinic}/lab/{case}/{kind}-{ms}.{jpg|png|webp}`.
 * Another clinic, another case, another kind, a sub-folder or `..` is refused.
 */
export function isLabPhotoPathFor(clinicId: unknown, caseId: unknown, kind: unknown, path: unknown): boolean {
  const clinic = plainSegment(clinicId);
  const id = plainSegment(caseId);
  if (!clinic || !id || (kind !== "shade" && kind !== "slip") || typeof path !== "string") return false;
  const re = new RegExp(`^clinics/${escapeRe(clinic)}/lab/${escapeRe(id)}/${kind}-\\d+\\.(jpg|png|webp)$`);
  return re.test(path);
}
