/**
 * Booking from the desk phone app: the rules behind POST /api/appointments/book.
 *
 * The website's booking pop-up saves in the browser (lib/bookingService `saveBooking`); the phone
 * has no such access, so this is the same save done on the server, for the Appointment tab only:
 * who, which dentist, when, how long, why, new/old patient, new work/follow-up, the first note line,
 * and the status changes Cancel and No show. Money (services, prices, discounts, payer, insurance,
 * plan work) is not touched here: those tabs come in later parts and keep what is stored.
 *
 * Pure, so the route and its tests share one rule. The written shape is saveBooking's own, so every
 * screen that reads a booking reads one made on the phone the same way.
 */
import { buildE164FromCountryCode, DEFAULT_COUNTRY_CODE } from "@/lib/phoneNumber";
import { minutesToTimeKey, normalizeDateKey, normalizeTimeKey, parseApptTimeToMinutes } from "./appointmentTime";
import { normalizeAppointmentStatus } from "./appointmentStages";
import { normalizePatientKind, normalizeWorkKind, type PatientKind, type WorkKind } from "./visitKind";
import { planItemKey, planItemsPayload, toPlanItems, type PlanItem } from "./planBooking";
import { appointmentLinkFields, parseClaimLinks, type ClaimLink } from "./insurance/appointments";

export const NAME_MAX = 120;
export const TREATMENT_MAX = 120;
export const NOTE_MAX = 1000;
export const DURATION_MIN = 5;
export const DURATION_MAX = 480;

/** The statuses this door may set. Arrived and Confirmed go through /api/appointments/status. */
export type DeskEditStatus = "Cancelled" | "No Show";
const EDIT_STATUSES: readonly string[] = ["Cancelled", "No Show"];

/** A visit in the chair, over, cancelled or moved away is not changed from the phone. */
const CLOSED: ReadonlySet<string> = new Set(["In Chair", "Checking Out", "Completed", "Cancelled", "No Show", "Rescheduled"]);

export type NewPatient = { name: string; phone: string };

export type CreateInput = {
  action: "create";
  clinicId: string;
  patientId: string;
  newPatient: NewPatient | null;
  /** null = General (no dentist). */
  doctorId: string | null;
  date: string;
  time: string;
  duration: number;
  treatment: string;
  patientKind: PatientKind | null;
  workKind: WorkKind | null;
  note: string;
  branchId: string | null;
  /** The room / chair (settings/locations), when the clinic has rooms. */
  roomId: string | null;
  tell: boolean;
  requestKey: string;
  /** The agreed plan jobs this booking is for (planBooking) — recorded only, never charged. */
  planItems: PlanItem[];
  /** The insurance approval services this visit is for (lib/insurance/appointments); the route checks they are this patient's. */
  claimLinks: ClaimLink[];
};

export type EditInput = {
  action: "edit";
  clinicId: string;
  appointmentId: string;
  /** Each absent field keeps what is stored. doctorId null = move to General. */
  date?: string;
  time?: string;
  doctorId?: string | null;
  duration?: number;
  treatment?: string;
  patientKind?: PatientKind | null;
  workKind?: WorkKind | null;
  status?: DeskEditStatus;
  /** The plan jobs this booking is for; absent keeps what is stored, [] clears them. */
  planItems?: PlanItem[];
  /** The approval services this visit is for; absent keeps what is stored, [] unlinks. */
  claimLinks?: ClaimLink[];
  /** Branch and room: absent keeps what is stored, null clears. */
  branchId?: string | null;
  roomId?: string | null;
  tell: boolean;
};

/** The names of the branch and room a booking names, read from settings/locations by the route. */
export type Place = { branchName: string | null; roomName: string | null };

export type BookInput = CreateInput | EditInput;
export type Parsed = { ok: true; input: BookInput } | { ok: false; reason: string; error: string };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const isId = (v: string) => !!v && !v.includes("/") && v.length <= 200;
const bad = (reason: string, error: string): Parsed => ({ ok: false, reason, error });

function parseDate(v: unknown): string | null {
  const d = normalizeDateKey(str(v));
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

/** Stored as the website stores it: "09:30 AM". */
function parseTime(v: unknown): string | null {
  const t = normalizeTimeKey(str(v));
  // The shared reader turns anything it cannot read into midnight: only clock times pass here.
  if (!/^\d{1,2}:\d{2}(\s?(AM|PM))?$/.test(t)) return null;
  const min = parseApptTimeToMinutes(t);
  return Number.isFinite(min) && min >= 0 && min < 24 * 60 ? minutesToTimeKey(min) : null;
}

/** At most this many plan jobs on one booking. */
export const PLAN_ITEMS_MAX = 40;
const parsePlanItems = (v: unknown): PlanItem[] => planItemsPayload(toPlanItems(v)).slice(0, PLAN_ITEMS_MAX);
/** At most this many approval services on one visit. */
export const CLAIM_LINKS_MAX = 20;
const parseLinks = (v: unknown): ClaimLink[] => parseClaimLinks({ claimLinks: Array.isArray(v) ? v.slice(0, CLAIM_LINKS_MAX) : [] });

function parseDuration(v: unknown): number | null {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= DURATION_MIN && n <= DURATION_MAX ? n : null;
}

function parseDoctor(v: unknown): string | null | undefined {
  if (v === null || v === "") return null;
  const s = str(v);
  return isId(s) ? s : undefined;
}

export function parseBookBody(body: Record<string, unknown>): Parsed {
  const clinicId = str(body.clinicId);
  if (!isId(clinicId)) return bad("badInput", "clinicId is required");
  const tell = body.tell !== false;

  if (body.action === "create") {
    const patientId = str(body.patientId);
    const np = body.newPatient && typeof body.newPatient === "object" ? (body.newPatient as Record<string, unknown>) : null;
    const newPatient = np ? { name: str(np.name).slice(0, NAME_MAX), phone: str(np.phone).slice(0, 40) } : null;
    if (patientId && newPatient) return bad("badInput", "send patientId or newPatient, not both");
    if (!patientId && !newPatient) return bad("badInput", "patientId or newPatient is required");
    if (patientId && !isId(patientId)) return bad("badInput", "bad patientId");
    if (newPatient && !newPatient.name) return bad("badInput", "the new patient needs a name");
    const claimLinks = parseLinks(body.claimLinks);
    if (newPatient && claimLinks.length) return bad("badClaimLink", "a new patient has no insurance approval yet");
    const doctorId = parseDoctor(body.doctorId);
    if (doctorId === undefined) return bad("badInput", "bad doctorId");
    const date = parseDate(body.date);
    const time = parseTime(body.time);
    const duration = parseDuration(body.duration ?? 30);
    if (!date) return bad("badInput", "date must be YYYY-MM-DD");
    if (!time) return bad("badInput", "bad time");
    if (duration === null) return bad("badInput", `duration must be ${DURATION_MIN}-${DURATION_MAX} minutes`);
    const branchId = str(body.branchId);
    const requestKey = str(body.requestKey);
    if (requestKey && !/^[A-Za-z0-9_-]{8,100}$/.test(requestKey)) return bad("badInput", "bad requestKey");
    return {
      ok: true,
      input: {
        action: "create", clinicId, patientId, newPatient, doctorId, date, time, duration,
        treatment: str(body.treatment).slice(0, TREATMENT_MAX),
        patientKind: normalizePatientKind(body.patientKind),
        workKind: normalizeWorkKind(body.workKind),
        note: str(body.note).slice(0, NOTE_MAX),
        branchId: isId(branchId) ? branchId : null,
        roomId: isId(str(body.roomId)) ? str(body.roomId) : null,
        tell, requestKey,
        planItems: parsePlanItems(body.planItems),
        claimLinks,
      },
    };
  }

  if (body.action === "edit") {
    const appointmentId = str(body.appointmentId);
    if (!isId(appointmentId)) return bad("badInput", "appointmentId is required");
    const input: EditInput = { action: "edit", clinicId, appointmentId, tell };
    if (body.date !== undefined) {
      const d = parseDate(body.date);
      if (!d) return bad("badInput", "date must be YYYY-MM-DD");
      input.date = d;
    }
    if (body.time !== undefined) {
      const t = parseTime(body.time);
      if (!t) return bad("badInput", "bad time");
      input.time = t;
    }
    if (body.doctorId !== undefined) {
      const d = parseDoctor(body.doctorId);
      if (d === undefined) return bad("badInput", "bad doctorId");
      input.doctorId = d;
    }
    if (body.duration !== undefined) {
      const n = parseDuration(body.duration);
      if (n === null) return bad("badInput", `duration must be ${DURATION_MIN}-${DURATION_MAX} minutes`);
      input.duration = n;
    }
    if (body.treatment !== undefined) input.treatment = str(body.treatment).slice(0, TREATMENT_MAX);
    if (body.patientKind !== undefined) input.patientKind = normalizePatientKind(body.patientKind);
    if (body.workKind !== undefined) input.workKind = normalizeWorkKind(body.workKind);
    if (body.planItems !== undefined) input.planItems = parsePlanItems(body.planItems);
    if (body.claimLinks !== undefined) input.claimLinks = parseLinks(body.claimLinks);
    if (body.branchId !== undefined) input.branchId = isId(str(body.branchId)) ? str(body.branchId) : null;
    if (body.roomId !== undefined) input.roomId = isId(str(body.roomId)) ? str(body.roomId) : null;
    if (body.status !== undefined) {
      if (!EDIT_STATUSES.includes(String(body.status))) return bad("badStatus", 'status must be "Cancelled" or "No Show"');
      input.status = body.status as DeskEditStatus;
    }
    return { ok: true, input };
  }

  return bad("badInput", 'action must be "create" or "edit"');
}

/** The new booking, as saveBooking writes one (money fields empty: the Service tab comes later). */
export function newAppointmentFields(
  input: CreateInput,
  ctx: { patientId: string; patientName: string; doctor: string; branchName: string | null; roomName?: string | null; by: string; now: Date },
): Record<string, unknown> {
  return {
    patientId: ctx.patientId,
    patientName: ctx.patientName,
    treatment: input.treatment,
    doctor: ctx.doctor,
    doctorId: input.doctorId,
    date: input.date,
    time: input.time,
    duration: input.duration,
    branchId: input.branchId,
    branchName: input.branchId ? ctx.branchName : null,
    roomId: input.roomId && ctx.roomName ? input.roomId : null,
    roomName: input.roomId && ctx.roomName ? ctx.roomName : null,
    type: "consult",
    patientKind: input.patientKind,
    workKind: input.workKind,
    cost: 0,
    clinicalNoteId: null,
    ...appointmentLinkFields(input.claimLinks ?? []),
    payerId: null,
    serviceId: null,
    serviceName: null,
    listPrice: 0,
    discountMode: "none",
    discountPercent: null,
    discountFixed: null,
    discountAmount: 0,
    status: "Scheduled",
    statusHistory: [{ status: "Scheduled", timestamp: ctx.now, modifiedBy: ctx.by }],
    addedBy: ctx.by,
    source: "desk_app",
    ...(input.planItems?.length ? { planItems: planItemsPayload(input.planItems) } : {}),
  };
}

export type EditJudgement =
  | { ok: false; reason: "closed" | "nothing"; current: string }
  | {
      ok: true;
      /** The fields to write (without updatedAt / statusHistory / moved-from, which the route adds). */
      fields: Record<string, unknown>;
      /** Date, time or dentist moved. */
      scheduleChanged: boolean;
      becameCancelled: boolean;
      becameNoShow: boolean;
      /** Something the owner's "appointment changed" alert is about. */
      ownerSees: boolean;
      next: { date: string; time: string; doctorId: string | null };
    };

/**
 * What an edit writes. `doctor` is the name of `input.doctorId` (looked up by the route). A
 * finished visit, or one in the chair, is refused: the phone does not move or cancel those.
 */
export function judgeEdit(prev: Record<string, unknown>, input: EditInput, doctor: string, place: Place = { branchName: null, roomName: null }): EditJudgement {
  const current = normalizeAppointmentStatus(str(prev.status) || "Scheduled");
  if (CLOSED.has(current)) return { ok: false, reason: "closed", current };
  const fields: Record<string, unknown> = {};
  const prevDate = normalizeDateKey(str(prev.date));
  const prevTime = normalizeTimeKey(str(prev.time));
  const prevDoctorId = typeof prev.doctorId === "string" && prev.doctorId ? prev.doctorId : null;
  if (input.date !== undefined && input.date !== prevDate) fields.date = input.date;
  if (input.time !== undefined && input.time !== prevTime) fields.time = input.time;
  if (input.doctorId !== undefined && input.doctorId !== prevDoctorId) {
    fields.doctorId = input.doctorId;
    fields.doctor = input.doctorId ? doctor : "";
  }
  if (input.duration !== undefined && input.duration !== Number(prev.duration)) fields.duration = input.duration;
  if (input.treatment !== undefined && input.treatment !== str(prev.treatment)) fields.treatment = input.treatment;
  if (input.patientKind !== undefined && input.patientKind !== (prev.patientKind ?? null)) fields.patientKind = input.patientKind;
  if (input.workKind !== undefined && input.workKind !== (prev.workKind ?? null)) fields.workKind = input.workKind;
  if (input.planItems !== undefined) {
    const was = toPlanItems(prev.planItems).map(planItemKey).sort().join(",");
    if (input.planItems.map(planItemKey).sort().join(",") !== was) fields.planItems = planItemsPayload(input.planItems);
  }
  if (input.claimLinks !== undefined) {
    const linkKey = (ls: readonly ClaimLink[]) => ls.map((l) => `${l.claimId}|${l.claimLine}`).sort().join(",");
    if (linkKey(input.claimLinks) !== linkKey(parseClaimLinks(prev))) Object.assign(fields, appointmentLinkFields(input.claimLinks));
  }
  const prevBranch = typeof prev.branchId === "string" && prev.branchId ? prev.branchId : null;
  if (input.branchId !== undefined && input.branchId !== prevBranch) {
    fields.branchId = input.branchId;
    fields.branchName = input.branchId ? place.branchName : null;
  }
  const prevRoom = typeof prev.roomId === "string" && prev.roomId ? prev.roomId : null;
  // A room the clinic's layout no longer has (no name found) is not written.
  const room = input.roomId && place.roomName ? input.roomId : null;
  if (input.roomId !== undefined && room !== prevRoom && (room || input.roomId === null || "branchId" in fields)) {
    fields.roomId = room;
    fields.roomName = room ? place.roomName : null;
  }
  const becameCancelled = input.status === "Cancelled" && current !== "Cancelled";
  const becameNoShow = input.status === "No Show" && current !== "No Show";
  if (becameCancelled || becameNoShow) fields.status = input.status;
  if (Object.keys(fields).length === 0) return { ok: false, reason: "nothing", current };
  const scheduleChanged = "date" in fields || "time" in fields || "doctorId" in fields;
  return {
    ok: true,
    fields,
    scheduleChanged,
    becameCancelled,
    becameNoShow,
    ownerSees: ["date", "time", "doctor", "status", "treatment", "duration"].some((k) => k in fields),
    next: {
      date: (fields.date as string | undefined) ?? prevDate,
      time: (fields.time as string | undefined) ?? prevTime,
      doctorId: input.doctorId !== undefined ? input.doctorId : prevDoctorId,
    },
  };
}

/** A new patient's record, as saveBooking makes one from the booking pop-up. */
export function newPatientFields(np: NewPatient, fileId: string): Record<string, unknown> {
  // Stored with the country code, as the website's new-patient form stores it ("+201001234567").
  const phone = buildE164FromCountryCode(DEFAULT_COUNTRY_CODE, np.phone) || np.phone;
  return {
    fileId,
    name: np.name,
    phone,
    address: "",
    dateOfBirth: "",
    gender: "Male",
    referral: "",
    medicalHistory: "",
    status: "New",
    searchableName: np.name.toLowerCase(),
    searchablePhone: phone.replace(/\D/g, ""),
    teethData: {},
  };
}

/** The owner's alert lines, worded as the website's booking pop-up words them. */
export function ownerLine(kind: "add" | "walkIn" | "edit" | "noShow" | "sameDayCancel", a: { patientName: string; date: string; time: string; doctor: string }, lang: "en" | "ar"): string {
  const ar = lang === "ar";
  switch (kind) {
    case "add":
      return ar ? `موعد جديد: ${a.patientName} — ${a.date} ${a.time} — ${a.doctor}` : `New appointment: ${a.patientName} — ${a.date} ${a.time} — ${a.doctor}`;
    case "walkIn":
      return ar ? `حجز لنفس اليوم: ${a.patientName} — ${a.time} — ${a.doctor}` : `Walk-in: ${a.patientName} — ${a.time} — ${a.doctor}`;
    case "edit":
      return ar ? `تعديل موعد: ${a.patientName} — ${a.date} ${a.time}` : `Appointment edited: ${a.patientName} — ${a.date} ${a.time}`;
    case "noShow":
      return ar ? `مجاش: ${a.patientName} — ${a.time} — ${a.doctor}` : `No-show: ${a.patientName} — ${a.time} — ${a.doctor}`;
    case "sameDayCancel":
      return ar ? `إلغاء النهارده: ${a.patientName} — ${a.time} — ${a.doctor}` : `Cancelled today: ${a.patientName} — ${a.time} — ${a.doctor}`;
  }
}
