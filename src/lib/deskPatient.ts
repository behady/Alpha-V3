/**
 * A new patient from the desk phone app: the rules behind POST /api/patients/create.
 *
 * The website's "New patient" form (components/NewPatientModal) writes from the browser; the phone
 * writes through this route instead, with the same file: the clinic's next file number from
 * `settings/counters.patientId` (PT-1000 first), the mobile with its country code, the phone index,
 * gender, how they heard about the clinic, allergies, and an insurer's member number when one was
 * typed (`insurance: { [payerId]: { memberNumber } }`, lib/patientInsurance). A birth year is kept
 * as the file's `age` (the field the website and the apps already read when there is no birthday).
 *
 * Pure: the route does the reading and the writing.
 */
import { buildE164FromCountryCode, DEFAULT_COUNTRY_CODE } from "@/lib/phoneNumber";
import { newPatientFields } from "@/lib/deskBooking";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const NAME_MAX = 120;
const SHORT_MAX = 80;
const ALLERGY_MAX = 300;
const PAYER_ID = /^[a-z0-9_-]{1,60}$/;
const KEY = /^[A-Za-z0-9_-]{8,100}$/;

export type NewPatientInput = {
  clinicId: string;
  name: string;
  /** As typed; the route stores `phoneE164`. */
  phone: string;
  phoneE164: string;
  gender: "Male" | "Female";
  birthYear: number | null;
  referral: string;
  allergies: string;
  payerId: string;
  memberNumber: string;
  /** The desk saw the duplicate warning and said the number is shared (a child on a parent's phone). */
  allowDuplicate: boolean;
  requestKey: string;
};

export type ParsedPatient = { ok: true; input: NewPatientInput } | { ok: false; reason: string; error: string };

export function parseNewPatientBody(body: Record<string, unknown>, thisYear: number): ParsedPatient {
  const clinicId = str(body.clinicId);
  if (!clinicId || clinicId.includes("/")) return { ok: false, reason: "badClinic", error: "clinicId is required" };
  const name = str(body.name).slice(0, NAME_MAX);
  if (!name) return { ok: false, reason: "noName", error: "Type the patient's name." };
  const phone = str(body.phone).slice(0, 40);
  const phoneE164 = buildE164FromCountryCode(DEFAULT_COUNTRY_CODE, phone);
  if (!phoneE164) return { ok: false, reason: "badPhone", error: "Type the mobile number." };
  const gender = body.gender === "Female" ? "Female" : "Male";
  let birthYear: number | null = null;
  if (body.birthYear !== undefined && body.birthYear !== null && str(String(body.birthYear)) !== "") {
    const y = Number(body.birthYear);
    if (!Number.isInteger(y) || y < thisYear - 120 || y > thisYear) return { ok: false, reason: "badYear", error: "That birth year does not look right." };
    birthYear = y;
  }
  const payerId = str(body.payerId);
  if (payerId && !PAYER_ID.test(payerId)) return { ok: false, reason: "badPayer", error: "Unknown insurer." };
  const requestKey = str(body.requestKey);
  if (!KEY.test(requestKey)) return { ok: false, reason: "badKey", error: "requestKey is required" };
  return {
    ok: true,
    input: {
      clinicId,
      name,
      phone,
      phoneE164,
      gender,
      birthYear,
      referral: str(body.referral).slice(0, SHORT_MAX),
      allergies: str(body.allergies).slice(0, ALLERGY_MAX),
      payerId,
      memberNumber: payerId ? str(body.memberNumber).slice(0, SHORT_MAX) : "",
      allowDuplicate: body.allowDuplicate === true,
      requestKey,
    },
  };
}

/** The patient document, the website form's shape plus the phone's extras. Never an undefined value. */
export function newPatientDoc(input: NewPatientInput, fileId: string, thisYear: number): Record<string, unknown> {
  return {
    ...newPatientFields({ name: input.name, phone: input.phoneE164 }, fileId),
    gender: input.gender,
    referral: input.referral,
    allergies: input.allergies,
    ...(input.birthYear ? { age: thisYear - input.birthYear } : {}),
    ...(input.payerId && input.memberNumber ? { insurance: { [input.payerId]: { memberNumber: input.memberNumber } } } : {}),
    // Not `source`: that field is read as how the patient heard about the clinic.
    createdVia: "desk_app",
  };
}
