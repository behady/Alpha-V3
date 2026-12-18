/**
 * What the desk's buttons send and say — design/desk-prototype/Main.dc.html (bookRow's Arrived /
 * Mark confirmed, a call note's "How did the call go?"). Pure: the screen calls the website's
 * routes with these bodies.
 */
import type { CallReminder } from "@/lib/callReminders";

import type { Lang } from "../format";

const ar = (lang: Lang) => lang === "ar";
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

export type DeskStatus = "Checked In" | "Confirmed" | "In Chair" | "Checking Out" | "Completed";

/**
 * A card's one button, by where the visit stands: booked → Arrived (or Mark confirmed while it is
 * still early), waiting → Send in, in the chair → Done, at the desk → Left.
 */
export type MainAct = "arrive" | "confirm" | "send" | "done" | "left";

const STATUS_OF: Record<MainAct, DeskStatus> = { arrive: "Checked In", confirm: "Confirmed", send: "In Chair", done: "Checking Out", left: "Completed" };

export function statusBody(clinicId: string, appointmentId: string, which: MainAct): { clinicId: string; appointmentId: string; status: DeskStatus } {
  return { clinicId, appointmentId, status: STATUS_OF[which] };
}

/** The line that shows after the save. */
export function statusToast(which: MainAct, name: string, dentist: string, lang: Lang): string {
  const who = firstName(name);
  if (which === "confirm") return ar(lang) ? `${who} اتأكد` : `${who} confirmed`;
  if (which === "send") return ar(lang) ? `${who} دخل الكرسي` : `${who} is in the chair`;
  if (which === "done") return ar(lang) ? `${who} خلص · مستني عند الاستقبال` : `${who} is done · at the desk`;
  if (which === "left") return ar(lang) ? `${who} مشي` : `${who} has left`;
  if (ar(lang)) return dentist ? `${who} في غرفة الانتظار · ${dentist} اتبلغ` : `${who} في غرفة الانتظار`;
  return dentist ? `${who} is in the waiting room · ${dentist} told` : `${who} is in the waiting room`;
}

export function mainLabel(which: MainAct, lang: Lang): string {
  const l = ar(lang);
  switch (which) {
    case "arrive":
      return l ? "وصل" : "Arrived";
    case "confirm":
      return l ? "تأكيد الحجز" : "Mark confirmed";
    case "send":
      return l ? "دخّله الكرسي" : "Send in";
    case "done":
      return l ? "خلص الكشف" : "Done";
    case "left":
      return l ? "مشي" : "Left";
  }
}

export type CallAnswer = "booked" | "later" | "noAnswer" | "done";

export const CALL_ANSWERS: CallAnswer[] = ["booked", "later", "noAnswer", "done"];

export function answerLabel(a: CallAnswer, lang: Lang): string {
  const l = ar(lang);
  switch (a) {
    case "booked":
      return l ? "اتحجز" : "Booked";
    case "later":
      return l ? "اتصل بعدين" : "Call later";
    case "noAnswer":
      return l ? "مردّش" : "No answer";
    case "done":
      return l ? "تم" : "Done";
  }
}

/**
 * The note route's request for each answer. "Call later" and "No answer" move the note to
 * tomorrow (the full date picker is on the Calls page); "Booked" and "Done" close it with a line
 * saying how the call ended.
 */
export function answerBody(a: CallAnswer, clinicId: string, note: CallReminder, tomorrow: string, lang: Lang): Record<string, unknown> {
  const l = ar(lang);
  if (a === "later") return { clinicId, action: "reschedule", id: note.id, date: tomorrow, time: null, note: l ? "طلب نتصل بعدين." : "Asked to be called later." };
  if (a === "noAnswer") return { clinicId, action: "reschedule", id: note.id, date: tomorrow, time: null, note: l ? "مردّش." : "No answer." };
  if (a === "booked") return { clinicId, action: "done", id: note.id, note: l ? "اتحجز له ميعاد." : "Booked a visit." };
  return { clinicId, action: "done", id: note.id, note: "" };
}

export function answerToast(a: CallAnswer, note: CallReminder, lang: Lang): string {
  const l = ar(lang);
  const who = firstName(note.patientName);
  switch (a) {
    case "booked":
      return l ? `تم · ${who} اتحجز` : `Call done · ${who} booked`;
    case "later":
      return l ? "اتنقلت لبكرة" : "Moved to tomorrow";
    case "noAnswer":
      return l ? "مردّش · اتنقلت لبكرة" : "No answer · moved to tomorrow";
    case "done":
      return l ? "تم · الملاحظة اتقفلت" : "Call done · note closed";
  }
}

/** A phone number the dialer takes: digits and a leading plus only. */
export function dialable(phone: unknown): string {
  const s = typeof phone === "string" ? phone.trim() : "";
  const plus = s.startsWith("+") ? "+" : "";
  return plus + s.replace(/[^\d]/g, "");
}
