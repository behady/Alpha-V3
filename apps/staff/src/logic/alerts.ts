/**
 * Me → "Phone alerts" — design/prototype/Me.dc.html: six switches. Each one stands for the
 * website's own alerts of that kind; off means the alert's id sits in this person's mute list for
 * this clinic (users/{uid}.notificationMutes[clinicId]) — the very list the website's Notifications
 * page edits and its sender reads.
 */
import type { Lang } from "./format";

export type AlertGroup = { id: string; en: string; ar: string; subEn: string; subAr: string; events: readonly string[] };

export const ALERT_GROUPS: readonly AlertGroup[] = [
  { id: "patient", en: "My patient arrived", ar: "المريض بتاعي وصل", subEn: "When the desk marks your patient as here", subAr: "لما الاستقبال يسجّل إن مريضك وصل", events: ["patientArrived", "dentistPatientWaiting"] },
  { id: "booking", en: "Booking changes", ar: "تغييرات الحجز", subEn: "Added, moved or cancelled for you", subAr: "حجز اتضاف أو اتنقل أو اتلغى ليك", events: ["dentistBookingChanged", "noteLineAdded"] },
  { id: "lab", en: "Lab cases", ar: "حالات المعمل", subEn: "Back, late, or a change answered", subAr: "رجعت، اتأخرت، أو اترد على تغيير", events: ["dentistLabCaseBack", "dentistLabCaseLate", "dentistLabChangeAnswered"] },
  { id: "notes", en: "Follow-up notes", ar: "ملاحظات المتابعة", subEn: "Calls and reminders when they are due", subAr: "المكالمات والتذكيرات في ميعادها", events: ["callReminderDue"] },
  { id: "clock", en: "Clock-in reminders", ar: "تذكير الحضور", subEn: "Shift start, shift end, forgot to clock out", subAr: "بداية الدوام، نهايته، ونسيت تسجّل انصراف", events: ["shiftNotClockedIn", "shiftEndingSoon", "forgotClockOut"] },
  { id: "disc", en: "Discount answers", ar: "ردود الخصم", subEn: "When the owner answers a discount you asked for", subAr: "لما صاحب العيادة يرد على خصم طلبته", events: ["discountApproved", "discountDeclined"] },
];

const isOn = (g: AlertGroup, muted: string[]) => !g.events.some((id) => muted.includes(id));

export function alertRows(muted: string[], lang: Lang): Array<{ id: string; label: string; sub: string; on: boolean }> {
  return ALERT_GROUPS.map((g) => ({ id: g.id, label: lang === "ar" ? g.ar : g.en, sub: lang === "ar" ? g.subAr : g.subEn, on: isOn(g, muted) }));
}

export function alertSummary(muted: string[], lang: Lang): string {
  const on = ALERT_GROUPS.filter((g) => isOn(g, muted)).length;
  if (on === ALERT_GROUPS.length) return lang === "ar" ? "كلها شغّالة" : "All on";
  return lang === "ar" ? `${on} من ${ALERT_GROUPS.length} شغّالة` : `${on} of ${ALERT_GROUPS.length} on`;
}

/** The mute list after flipping one switch: off mutes every alert in the group, on clears them all. */
export function toggleGroup(muted: string[], groupId: string): string[] {
  const g = ALERT_GROUPS.find((x) => x.id === groupId);
  if (!g) return [...muted].sort();
  const set = new Set(muted);
  if (isOn(g, muted)) g.events.forEach((id) => set.add(id));
  else g.events.forEach((id) => set.delete(id));
  return [...set].sort();
}
