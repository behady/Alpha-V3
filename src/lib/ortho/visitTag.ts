/**
 * An ortho visit on the appointment book: the two optional fields a booking stores, the tag a card
 * shows, and which dentists the booking pop-up offers.
 *
 * The appointment carries `visitType: "ortho"` and, for an emergency, `orthoEmergency: true`. An
 * ordinary appointment carries neither key — not false, not null, and never undefined (Firestore
 * refuses a whole write for one undefined value). Everything here keeps to that.
 *
 * Pure: no database, no browser.
 */

export type OrthoVisitFields = { visitType?: "ortho"; orthoEmergency?: true };

/** The fields a NEW booking stores: {} when it is not an ortho visit; an emergency needs ortho. */
export function orthoVisitFields(args: { ortho: boolean; emergency: boolean }): OrthoVisitFields {
  if (args.ortho !== true) return {};
  return args.emergency === true ? { visitType: "ortho", orthoEmergency: true } : { visitType: "ortho" };
}

/**
 * The fields an EDIT writes. `orthoVisit` undefined = the caller never touched the ortho choice (an
 * autosave from a screen without it, a drag, a status-only save): nothing. Turned off: only the keys
 * the appointment really has are removed (`remove` is Firestore's deleteField()), so an ordinary
 * visit gains and loses nothing. Turned on: visitType, and the emergency key set or removed.
 */
export function orthoVisitEditFields<D>(
  data: { orthoVisit?: boolean; orthoEmergency?: boolean },
  prev: Record<string, unknown>,
  remove: D,
): Record<string, "ortho" | true | D> {
  if (data.orthoVisit === undefined) return {};
  const out: Record<string, "ortho" | true | D> = {};
  if (data.orthoVisit !== true) {
    if (prev.visitType === "ortho") out.visitType = remove;
    if (prev.orthoEmergency !== undefined) out.orthoEmergency = remove;
    return out;
  }
  out.visitType = "ortho";
  if (data.orthoEmergency === true) out.orthoEmergency = true;
  else if (prev.orthoEmergency !== undefined) out.orthoEmergency = remove;
  return out;
}

/**
 * What the booking pop-up sends about the ortho choice: nothing at all unless the clinic's ortho
 * add-on is on AND the desk changed the choice in this pop-up. So an ordinary booking, and a visit
 * opened and saved without touching it, carry no ortho key and keep exactly what is stored.
 */
export function orthoSavePart(args: { featureOn: boolean; touched: boolean; ortho: boolean; emergency: boolean }): { orthoVisit?: boolean; orthoEmergency?: boolean } {
  if (args.featureOn !== true || args.touched !== true) return {};
  const ortho = args.ortho === true;
  return { orthoVisit: ortho, orthoEmergency: ortho && args.emergency === true };
}

/**
 * The patient's orthodontist, as a dentist still on the clinic's list: the active case's dentist,
 * else the diagnosis sheet's (a case dentist who left does not hide the sheet's), else null.
 */
export function orthoKnownDoctorId(doctors: readonly { id: string }[], caseDoctorId: string | null, sheetDoctorId: string | null): string | null {
  for (const id of [caseDoctorId, sheetDoctorId]) if (id && doctors.some((d) => d.id === id)) return id;
  return null;
}

/** The tag an appointment card shows: an emergency wins; nothing for an ordinary visit. */
export function orthoVisitTag(appt: { visitType?: unknown; orthoEmergency?: unknown } | null | undefined): "ortho" | "emergency" | null {
  if (!appt || appt.visitType !== "ortho") return null;
  return appt.orthoEmergency === true ? "emergency" : "ortho";
}

/**
 * The dentists an ortho booking offers: the patient's own orthodontist when known (even if his
 * "Does ortho" tick was removed since — the case is still his), else every dentist ticked "Does
 * ortho". An empty answer means nobody is set up; the pop-up then shows everyone with a hint.
 */
export function orthoDoctorChoices<T extends { id: string; doesOrtho?: unknown }>(doctors: T[], caseDoctorId: string | null): T[] {
  if (caseDoctorId) {
    const own = doctors.find((d) => d.id === caseDoctorId);
    if (own) return [own];
  }
  return doctors.filter((d) => d.doesOrtho === true);
}

const DAY_KEYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_AR = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];

/**
 * The weekdays an ortho visit can go on, in week order, for the "available days" line: the
 * dentist's ortho days (none = every day) minus the clinic's weekly days off ("friday" …).
 */
export function orthoWeekdayNames(orthoDays: readonly number[], clinicOffDays: readonly string[], isAr: boolean): string[] {
  const names = isAr ? DAYS_AR : DAYS_EN;
  const out: string[] = [];
  for (let wd = 0; wd < 7; wd++) {
    if (orthoDays.length > 0 && !orthoDays.includes(wd)) continue;
    if (clinicOffDays.includes(DAY_KEYS[wd])) continue;
    out.push(names[wd]);
  }
  return out;
}

/**
 * The dentist's "Ortho record" button (dentist home, chair pop-up): the patient's file on the Ortho
 * tab, with the visit form opened for this appointment.
 */
export function orthoRecordHref(patientId: string, appointmentId: string): string {
  return `/patients/${encodeURIComponent(patientId)}?tab=ortho&orthoVisit=${encodeURIComponent(appointmentId)}`;
}
