import { FieldValue } from "firebase-admin/firestore";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { LAB_CASES_COLLECTION, LAB_CASE_STATUSES, daysUntil, statusFor } from "@/lib/labCases";
import { NOTIFY_EVENTS, notifyEvent, notifyTiming, reportPrefs, resolveNotify, type AlertPreferences } from "@/lib/notificationCatalog";
import { clinicHourNow, deliverClinicNotification, readAlertPreferences } from "@/lib/notificationDelivery";
import { getAiCreditLimit } from "@/lib/subscriptions";
import { creditPeriodKey, isFreePlan } from "@/lib/freePlan";
import { whatsappAddon } from "@/lib/plans";
import type { Clinic } from "@/types/saas";
import { sendDueCallReminders, sendMissedCalls } from "@/lib/alerts/callReminderSweep";
import { attendanceAlertsDue, shiftRemindersDue, type RosterRow } from "@/lib/alerts/attendanceAlerts";
import { dentistUidFor, type StaffLite } from "@/lib/alerts/dentistOf";

/**
 * The alerts that nobody's click raises: they are true for a while before anyone notices.
 *
 * A patient who has been in the waiting room twenty minutes, a dentist whose shift started and
 * who has not clocked in, a lab case a day past its due date, an AI balance about to run out.
 * A ten-minute tick asks each question against the clinic's own thresholds and raises the alert
 * once — a marker document per subject per day means the owner is told a patient has waited
 * twenty minutes, not told again at thirty, forty and fifty.
 *
 * The same tick flushes the batched alerts: those the clinic asked to receive as an hourly digest
 * go at the top of the hour, those folded into the evening go at the close-out hour.
 */

const TZ = clinicTimeZone();
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function toMs(v: unknown): number {
  if (!v) return 0;
  if (typeof v === "object" && v !== null && typeof (v as { toMillis?: () => number }).toMillis === "function") return (v as { toMillis: () => number }).toMillis();
  if (typeof v === "object" && v !== null && "seconds" in v) return num((v as { seconds: unknown }).seconds) * 1000;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : 0;
}

/** Minutes past midnight on the clinic's clock. */
function clinicMinutesNow(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (get("hour") % 24) * 60 + get("minute");
}


/** Claim a marker; false when this subject was already alerted. */
async function once(clinicId: string, key: string): Promise<boolean> {
  try {
    await adminClinicDoc(clinicId, "alert_marks", key.replace(/[^\w.\-]+/g, "_").slice(0, 300)).create({ at: FieldValue.serverTimestamp() });
    return true;
  } catch {
    return false;
  }
}

async function raise(
  clinicId: string,
  event: string,
  title: string,
  body: string,
  opts: { screen?: string; channel?: string; uids?: string[]; data?: Record<string, string | undefined> } = {},
) {
  try {
    await deliverClinicNotification(
      clinicId,
      { title, body },
      // `data` carries the ids the dentist app opens on tap; `screen` stays first so it is never lost.
      { event, channel: opts.channel || "alpha_bookings", data: { screen: opts.screen || "day", ...(opts.data || {}) }, whatsappText: `*${title}*\n${body}`, ...(opts.uids ? { uids: opts.uids } : {}) },
    );
  } catch (error) {
    console.warn(`${event} failed:`, error);
  }
}

/** Switched on somewhere — bell, phone or WhatsApp. */
function isOn(eventId: string, prefs: AlertPreferences): boolean {
  const r = resolveNotify(eventId, prefs);
  return Boolean(r && (r.bell || r.push || r.whatsapp));
}

/* --- the checks -------------------------------------------------------------------------------- */

/** The clinic's staff rows, read at most once per sweep (see runAlertSweep). */
type StaffLoader = () => Promise<StaffLite[]>;

function staffLoader(clinicId: string): StaffLoader {
  let rows: Promise<StaffLite[]> | null = null;
  return () =>
    (rows ??= adminClinicCollection(clinicId, "staff")
      .get()
      .then((snap) =>
        snap.docs.map((d) => {
          const x = d.data() || {};
          return { id: d.id, uid: str(x.uid), name: str(x.name), role: str(x.role) };
        }),
      ));
}

/** "1:30 PM" on the clinic's clock. */
function time12(ms: number): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ms));
}

async function waitingPatients(clinicId: string, prefs: AlertPreferences, today: string, now: Date, out: string[], staff: StaffLoader) {
  const desk = isOn("patientWaitingLong", prefs);
  const dentist = isOn("dentistPatientWaiting", prefs);
  if (!desk && !dentist) return;
  // The dentist's alert has no minutes of its own: it waits as long as the desk's does.
  const minutes = notifyTiming("patientWaitingLong", "minutes", prefs);
  const snap = await adminClinicCollection(clinicId, "appointments").where("date", "==", today).get();
  for (const doc of snap.docs) {
    const a = doc.data() || {};
    const status = str(a.status);
    if (status !== "Checked In" && status !== "Arrived") continue;
    const since = toMs(a.checkInTime);
    if (!since) continue;
    const waited = Math.round((now.getTime() - since) / 60_000);
    if (waited < minutes) continue;
    const name = str(a.patientName) || "A patient";
    if (desk && (await once(clinicId, `patientWaitingLong_${doc.id}`))) {
      const doctor = str(a.doctorName) || str(a.doctor);
      await raise(clinicId, "patientWaitingLong", `⏳ ${name} has waited ${waited} min`, `${doctor ? `${doctor} · ` : ""}${str(a.time)}`, {
        screen: "day",
        data: { appointmentId: doc.id, patientId: str(a.patientId) || undefined },
      });
      out.push(`patientWaitingLong:${doc.id}`);
    }
    if (dentist) {
      // Nobody to tell ("General", an unknown name) is a skip, never a broadcast.
      const uid = dentistUidFor(a, await staff());
      if (uid && (await once(clinicId, `dentistPatientWaiting_${doc.id}`))) {
        await raise(clinicId, "dentistPatientWaiting", `${name} has waited ${waited} min`, `In the waiting room since ${time12(since)}`, {
          screen: "day",
          uids: [uid],
          channel: "alpha_arrivals",
          data: { appointmentId: doc.id, patientId: str(a.patientId) || undefined },
        });
        out.push(`dentistPatientWaiting:${doc.id}`);
      }
    }
  }
}

async function rosteredToday(clinicId: string, today: string): Promise<RosterRow[]> {
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const snap = await adminClinicCollection(clinicId, "staff").get();
  const rows: RosterRow[] = [];
  for (const doc of snap.docs) {
    const d = doc.data() || {};
    const uid = str(d.uid);
    if (!uid) continue;
    const cfg = (d.attendanceSchedule as Record<string, { active?: boolean; start?: string; end?: string }> | undefined)?.[String(weekday)];
    if (!cfg || !cfg.active) continue;
    rows.push({ uid, name: str(d.name) || "Staff", start: str(cfg.start) || null, end: str(cfg.end) || null });
  }
  return rows;
}

/** Who punched today at all, and who is still clocked in (an `active` row). */
async function attendanceToday(clinicId: string, today: string): Promise<{ punched: Set<string>; open: Set<string> }> {
  const snap = await adminClinicCollection(clinicId, "attendance").where("date", "==", today).get();
  const punched = new Set<string>();
  const open = new Set<string>();
  for (const doc of snap.docs) {
    const uid = str(doc.data()?.userId);
    if (!uid) continue;
    punched.add(uid);
    if (str(doc.data()?.status) === "active") open.add(uid);
  }
  return { punched, open };
}

async function staffAttendance(clinicId: string, prefs: AlertPreferences, today: string, now: Date, out: string[]) {
  const late = isOn("staffLate", prefs);
  const absent = isOn("staffAbsent", prefs);
  if (!late && !absent) return;
  const roster = await rosteredToday(clinicId, today);
  if (roster.length === 0) return;
  const { punched } = await attendanceToday(clinicId, today);
  // Each person measured from their own shift start — see attendanceAlerts.ts.
  const due = attendanceAlertsDue({
    roster,
    punched,
    minutesNow: clinicMinutesNow(now),
    late: { on: late, graceMinutes: notifyTiming("staffLate", "minutes", prefs) },
    absent: { on: absent, hours: notifyTiming("staffAbsent", "hours", prefs) },
  });
  for (const a of due) {
    if (!(await once(clinicId, `${a.event}_${a.uid}_${today}`))) continue;
    await raise(clinicId, a.event, a.title, a.body, { screen: "settings" });
    out.push(`${a.event}:${a.uid}`);
  }
}

/** Reminders to the person on shift themselves — see shiftRemindersDue. Every tick. */
async function shiftReminders(clinicId: string, prefs: AlertPreferences, today: string, now: Date, out: string[]) {
  const on = { notClockedIn: isOn("shiftNotClockedIn", prefs), endingSoon: isOn("shiftEndingSoon", prefs), forgot: isOn("forgotClockOut", prefs) };
  if (!on.notClockedIn && !on.endingSoon && !on.forgot) return;
  const roster = await rosteredToday(clinicId, today);
  if (roster.length === 0) return;
  const { punched, open } = await attendanceToday(clinicId, today);
  const due = shiftRemindersDue({ roster, punched, open, minutesNow: clinicMinutesNow(now), on });
  for (const r of due) {
    if (!(await once(clinicId, `${r.event}_${r.uid}_${today}`))) continue;
    await raise(clinicId, r.event, r.title, r.body, { screen: "me", uids: [r.uid] });
    out.push(`${r.event}:${r.uid}`);
  }
}

/** "9 Dec" for a YYYY-MM-DD day. */
function shortDay(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(d) : ymd;
}

async function overdueLabCases(clinicId: string, prefs: AlertPreferences, today: string, out: string[], staff: StaffLoader) {
  const desk = isOn("labCaseOverdue", prefs);
  const dentist = isOn("dentistLabCaseLate", prefs);
  if (!desk && !dentist) return;
  // The dentist's alert uses the desk's "overdue by" days.
  const days = notifyTiming("labCaseOverdue", "days", prefs);
  // Only the cases still at the lab, by status — not the clinic's whole lab history every hour.
  const atLab = LAB_CASE_STATUSES.filter((m) => m.atLab).map((m) => m.id);
  const snap = await adminClinicCollection(clinicId, LAB_CASES_COLLECTION).where("status", "in", atLab).get();
  for (const doc of snap.docs) {
    const c = doc.data() || {};
    if (!statusFor(str(c.status)).atLab) continue;
    const due = str(c.dueDate);
    if (!due) continue;
    const d = daysUntil(due, today);
    if (d === null || -d < days) continue;
    if (desk && (await once(clinicId, `labCaseOverdue_${doc.id}_${due}`))) {
      const label = str(c.code) || str(c.patientName) || doc.id;
      await raise(clinicId, "labCaseOverdue", `🧪 Lab case ${label} is ${-d} day${-d === 1 ? "" : "s"} overdue`, `${str(c.patientName)}${str(c.labName) ? ` · ${str(c.labName)}` : ""} · due ${due}`, {
        screen: "lab",
        data: { labCaseId: doc.id, patientId: str(c.patientId) || undefined },
      });
      out.push(`labCaseOverdue:${doc.id}`);
    }
    if (dentist) {
      const uid = dentistUidFor(c, await staff());
      if (uid && (await once(clinicId, `dentistLabCaseLate_${doc.id}_${due}`))) {
        await raise(clinicId, "dentistLabCaseLate", `Lab case late · ${str(c.patientName) || "A patient"}`, `${str(c.code) || "The case"} was due ${shortDay(due)}.`, {
          screen: "lab",
          uids: [uid],
          data: { labCaseId: doc.id, patientId: str(c.patientId) || undefined },
        });
        out.push(`dentistLabCaseLate:${doc.id}`);
      }
    }
  }
}

async function aiCreditsLow(clinicId: string, prefs: AlertPreferences, out: string[]) {
  if (!isOn("aiCreditsLow", prefs)) return;
  const floor = notifyTiming("aiCreditsLow", "credits", prefs);
  const db = adminDb();
  const clinicSnap = await db.collection("clinics").doc(clinicId).get();
  if (!clinicSnap.exists) return;
  const clinic = { id: clinicSnap.id, ...clinicSnap.data() } as Clinic;
  const limit = getAiCreditLimit(clinic);
  if (limit <= 0) return;
  const monthKey = creditPeriodKey(clinic);
  const usage = await db.collection("clinics").doc(clinicId).collection("ai_usage").doc(monthKey).get();
  const used = usage.exists ? num(usage.data()?.creditsUsed) : 0;
  const left = limit - used;
  if (left > floor || left <= 0) return;
  if (!(await once(clinicId, `aiCreditsLow_${monthKey}`))) return;
  await raise(clinicId, "aiCreditsLow", isFreePlan(clinic) ? `🤖 ${left} of Sara's free credits left` : `🤖 ${left} AI credits left this month`, isFreePlan(clinic) ? `Out of ${limit}. They are a one-time gift and do not renew.` : whatsappAddon(clinic) ? `Out of ${limit}. Sara stops answering when they run out. The WhatsApp bot has its own replies.` : `Out of ${limit}. The bot's AI answers stop when they run out.`, { screen: "settings", channel: "alpha_system" });
  out.push("aiCreditsLow");
}

/* --- the batched alerts ------------------------------------------------------------------------ */

export interface QueuedAlert {
  id: string;
  event: string;
  title: string;
  body: string;
  whatsappText: string;
  bucket: "hourly" | "daily";
  date: string;
}

/** One message per event, listing what queued up. Pure, so the wording is testable. */
export function groupQueued(items: QueuedAlert[], language: "ar" | "en"): { event: string; title: string; body: string; whatsappText: string }[] {
  const byEvent = new Map<string, QueuedAlert[]>();
  for (const it of items) byEvent.set(it.event, [...(byEvent.get(it.event) || []), it]);
  const out: { event: string; title: string; body: string; whatsappText: string }[] = [];
  for (const [event, list] of byEvent) {
    const meta = notifyEvent(event);
    const label = meta ? (language === "ar" ? meta.ar : meta.en) : event;
    const title = `${list.length} × ${label}`;
    const lines = list.slice(0, 20).map((it) => `• ${it.body || it.title}`);
    if (list.length > 20) lines.push(language === "ar" ? `… و${list.length - 20} كمان` : `… and ${list.length - 20} more`);
    out.push({ event, title, body: lines.slice(0, 3).join(" · ").slice(0, 300), whatsappText: `*${title}*\n${lines.join("\n")}` });
  }
  return out;
}

async function flushQueue(clinicId: string, bucket: "hourly" | "daily", prefs: AlertPreferences, today: string, out: string[]) {
  const snap = await adminClinicCollection(clinicId, "alert_queue").where("bucket", "==", bucket).limit(400).get();
  if (snap.empty) return;
  const items: QueuedAlert[] = snap.docs.map((d) => {
    const x = d.data() || {};
    return { id: d.id, event: str(x.event), title: str(x.title), body: str(x.body), whatsappText: str(x.whatsappText), bucket, date: str(x.date) };
  });
  // Daily items from an earlier day (a clinic whose close-out hour moved) go out now too.
  const language = reportPrefs("eveningDigest", prefs).language;
  for (const group of groupQueued(items, language)) {
    try {
      await deliverClinicNotification(clinicId, { title: group.title, body: group.body }, { event: group.event, whatsappText: group.whatsappText, flushingBatch: true, data: { screen: "day" } });
      out.push(`flush:${bucket}:${group.event}:${items.filter((i) => i.event === group.event).length}`);
    } catch (error) {
      console.warn("queue flush failed:", error);
    }
  }
  const db = adminDb();
  let batch = db.batch();
  let n = 0;
  for (const d of snap.docs) {
    batch.delete(d.ref);
    if (++n % 400 === 0) {
      await batch.commit();
      batch = db.batch();
    }
  }
  await batch.commit();
  void today;
}

/* --- the tick ------------------------------------------------------------------------------------ */

export async function runAlertSweep(clinicId: string, now = new Date()): Promise<{ raised: string[] }> {
  const prefs = await readAlertPreferences(clinicId);
  const today = ymdInTimeZone(TZ, now);
  const out: string[] = [];
  const staff = staffLoader(clinicId);

  // Anything switched on that this sweep knows how to check.
  const wanted = new Set(NOTIFY_EVENTS.filter((e) => isOn(e.id, prefs)).map((e) => e.id));
  const any = (...ids: string[]) => ids.some((id) => wanted.has(id));

  // Every ten minutes: the two that are about people standing in the building.
  if (any("patientWaitingLong", "dentistPatientWaiting")) await waitingPatients(clinicId, prefs, today, now, out, staff).catch((e) => console.warn("waiting sweep:", e));
  if (any("staffLate", "staffAbsent")) await staffAttendance(clinicId, prefs, today, now, out).catch((e) => console.warn("attendance sweep:", e));
  if (any("shiftNotClockedIn", "shiftEndingSoon", "forgotClockOut")) await shiftReminders(clinicId, prefs, today, now, out).catch((e) => console.warn("shift reminders sweep:", e));
  // Call reminders set for a day and time by the desk (lib/alerts/callReminderSweep.ts).
  if (any("callReminderDue")) await sendDueCallReminders(clinicId, now, out).catch((e) => console.warn("call reminders sweep:", e));

  // Once an hour, in the first tick: the slow-moving ones, and the batched digests.
  const minute = clinicMinutesNow(now) % 60;
  if (minute < 10) {
    if (any("labCaseOverdue", "dentistLabCaseLate")) await overdueLabCases(clinicId, prefs, today, out, staff).catch((e) => console.warn("lab sweep:", e));
    if (any("aiCreditsLow")) await aiCreditsLow(clinicId, prefs, out).catch((e) => console.warn("credits sweep:", e));
    if (any("callRemindersMissed")) await sendMissedCalls(clinicId, prefs, today, now, out).catch((e) => console.warn("missed calls sweep:", e));
    await flushQueue(clinicId, "hourly", prefs, today, out).catch((e) => console.warn("hourly flush:", e));
    if (clinicHourNow(now) === notifyTiming("eveningDigest", "hour", prefs)) {
      await flushQueue(clinicId, "daily", prefs, today, out).catch((e) => console.warn("daily flush:", e));
    }
  }
  return { raised: out };
}
