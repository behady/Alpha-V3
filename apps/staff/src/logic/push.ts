/**
 * Phone alerts (part 8). The website sends every alert itself (src/lib/notificationDelivery.ts):
 * the phone's part is to hand the website its token, keep the Android channels the website names,
 * and decide where a tap lands from the `data` that rides with the alert.
 */
import type { Lang } from "./format";

/** What arrives with an alert is text from outside: an id is letters, digits, "_" and "-", or it is nothing. */
function idOf(v: unknown): string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : "";
}

/** The clinic that sent the alert: `clinicId`, else the `?clinic=` the website puts on the alert's link. */
function clinicOf(data: Record<string, unknown>): string {
  const own = idOf(data.clinicId);
  if (own) return own;
  const url = typeof data.url === "string" ? data.url : "";
  const q = url.indexOf("?");
  if (q < 0) return "";
  for (const part of url.slice(q + 1).split("#")[0].split("&")) {
    const [key, value = ""] = part.split("=");
    if (key !== "clinic") continue;
    try {
      return idOf(decodeURIComponent(value));
    } catch {
      return "";
    }
  }
  return "";
}

export type AlertTarget = { clinicId: string; pathname: "/" | "/me" | "/patient/[id]" | "/lab-order"; params: Record<string, string> };

/**
 * Where a tap on an alert goes, by the `screen` the website sends:
 * day → Today · lab → that lab case · calls → Me with that note open · me → Me (the clock card) ·
 * discount → the patient's file · anything the app has no page for → Today.
 */
export function alertTarget(data: unknown): AlertTarget {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const clinicId = clinicOf(d);
  const patientId = idOf(d.patientId);
  switch (d.screen) {
    case "lab": {
      const caseId = idOf(d.labCaseId);
      return caseId && patientId ? { clinicId, pathname: "/lab-order", params: { patientId, caseId } } : { clinicId, pathname: "/me", params: {} };
    }
    case "calls": {
      const note = idOf(d.noteId);
      return { clinicId, pathname: "/me", params: note ? { note } : {} };
    }
    case "me":
      return { clinicId, pathname: "/me", params: {} };
    case "discount":
      return patientId ? { clinicId, pathname: "/patient/[id]", params: { id: patientId } } : { clinicId, pathname: "/", params: {} };
    default:
      return { clinicId, pathname: "/", params: {} };
  }
}

/** The channel an alert falls into when the website names none (lab, notes, discounts, clock-in). */
export const DEFAULT_CHANNEL = "alpha_general";

/**
 * Android channels, by the ids the website sends (a test holds this list to the website's code).
 * `loud` = heads-up with sound; the rest arrive quietly in the tray's own way.
 */
export const CHANNELS: ReadonlyArray<{ id: string; en: string; ar: string; loud: boolean }> = [
  { id: "alpha_arrivals", en: "Patient arrived", ar: "المريض وصل", loud: true },
  { id: "alpha_bookings", en: "Bookings", ar: "الحجوزات", loud: true },
  { id: "alpha_reminders", en: "Reminders", ar: "التذكيرات", loud: true },
  { id: DEFAULT_CHANNEL, en: "Lab, notes and answers", ar: "المعمل والملاحظات والردود", loud: true },
  { id: "alpha_clinic", en: "Clinic", ar: "العيادة", loud: false },
  { id: "alpha_money", en: "Money", ar: "الفلوس", loud: false },
  { id: "alpha_leads", en: "New enquiries", ar: "استفسارات جديدة", loud: false },
  { id: "alpha_system", en: "System", ar: "النظام", loud: false },
];

export function channelRows(lang: Lang): Array<{ id: string; name: string; loud: boolean }> {
  return CHANNELS.map((c) => ({ id: c.id, name: lang === "ar" ? c.ar : c.en, loud: c.loud }));
}

/** The website keeps eight tokens a person and drops dead ones, so the phone says "still here" weekly. */
export const REGISTER_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
export type PushMark = { uid: string; token: string; atMs: number };

/** Whether the phone's token must be sent to the website now. */
export function needsRegister(uid: string, token: string, last: PushMark | null, nowMs: number): boolean {
  if (!uid || !token) return false;
  if (!last || last.uid !== uid || last.token !== token) return true;
  return nowMs - last.atMs > REGISTER_EVERY_MS;
}

export type PushPermission = "granted" | "denied" | "undetermined";

/** The line over the alert switches when the phone itself blocks this app's alerts; empty otherwise. */
export function alertsBlockedLine(permission: PushPermission, lang: Lang): string {
  if (permission !== "denied") return "";
  return lang === "ar" ? "التنبيهات مقفولة للتطبيق ده من إعدادات الموبايل." : "Alerts are switched off for this app in the phone's settings.";
}
