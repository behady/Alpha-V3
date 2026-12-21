/**
 * This phone as the clinic's SMS sender (Me → "رسائل SMS من الموبايل ده"). The same queue, fields and
 * rules as the old clinic app (src/logic/desk/sms.ts says how it works). Runs from three places:
 * the app while it is open (DeskSmsHost), the website's wake-up push (`sms_wake`), and Android's
 * every-15-minutes background round (src/data/smsBackground.native.ts).
 *
 * The switch is kept on this phone, not on the person: it is the phone's SIM that pays.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { collection, doc, getDocs, limit, query, runTransaction, setDoc, updateDoc, where } from "firebase/firestore";
import * as Notifications from "expo-notifications";

import { BATCH, claimable, claimPatch, errorWords, resultPatch } from "~/logic/desk/sms";

import { auth, db } from "./firebase";
import { deviceId, deviceName, hasPermission, sendText } from "./smsPhone";

const SENDER_KEY = "desk:smsSender";
const STATS_KEY = "desk:smsStats";

export interface SmsStats {
  at: number;
  sent: number;
  tried: number;
  /** "" | "permission" | "signin" | "network" */
  problem: string;
  total: number;
}

const EMPTY: SmsStats = { at: 0, sent: 0, tried: 0, problem: "", total: 0 };
const listeners = new Set<(s: SmsStats) => void>();
const switchListeners = new Set<(clinicId: string) => void>();

/** Me's switch moved (clinicId "" = off). */
export function onSwitch(cb: (clinicId: string) => void): () => void {
  switchListeners.add(cb);
  return () => switchListeners.delete(cb);
}

/** The clinic this phone sends for, or "" when the switch is off. */
export async function senderClinic(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(SENDER_KEY);
    const v = raw ? (JSON.parse(raw) as { clinicId?: unknown }) : null;
    return typeof v?.clinicId === "string" ? v.clinicId : "";
  } catch {
    return "";
  }
}

export async function readStats(): Promise<SmsStats> {
  try {
    const raw = await AsyncStorage.getItem(STATS_KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<SmsStats>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function onStats(cb: (s: SmsStats) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

async function record(next: Omit<SmsStats, "total">): Promise<void> {
  const old = await readStats();
  const s = { ...next, total: old.total + next.sent };
  listeners.forEach((l) => l(s));
  await AsyncStorage.setItem(STATS_KEY, JSON.stringify(s)).catch(() => undefined);
}

async function pushToken(): Promise<string> {
  try {
    const p = await Notifications.getPermissionsAsync();
    if (!p.granted) return "";
    const t = await Notifications.getDevicePushTokenAsync();
    return typeof t.data === "string" ? t.data : "";
  } catch {
    return "";
  }
}

/**
 * Check in on the website's list of sender phones (`sms_devices`). The website queues texts only
 * while a sender checked in within the hour, and wakes this phone through `fcmToken`.
 */
async function checkIn(clinicId: string, enabled: boolean): Promise<void> {
  const id = deviceId();
  if (!id) return;
  const row: Record<string, unknown> = { name: deviceName(), platform: "android", app: "desk", lastSeenAt: new Date().toISOString(), enabled };
  if (enabled) {
    const token = await pushToken();
    if (token) row.fcmToken = token;
  }
  await setDoc(doc(db, "clinics", clinicId, "sms_devices", id), row, { merge: true });
}

/** Turn the switch on for this clinic (permission already given), or off (clinicId ""). */
export async function setSender(clinicId: string): Promise<boolean> {
  const was = await senderClinic();
  try {
    if (clinicId) {
      await checkIn(clinicId, true);
      await AsyncStorage.setItem(SENDER_KEY, JSON.stringify({ clinicId }));
      switchListeners.forEach((l) => l(clinicId));
    } else {
      await AsyncStorage.removeItem(SENDER_KEY);
      switchListeners.forEach((l) => l(""));
      // Off on the website's list at once, so it stops counting on this phone.
      if (was) await checkIn(was, false).catch(() => undefined);
    }
    return true;
  } catch {
    return false;
  }
}

let running: Promise<void> | null = null;

/** One round: check in, take what is due, send it, write back. Never two rounds at once. */
export function sendWaiting(_why: string): Promise<void> {
  if (running) return running;
  running = round().finally(() => {
    running = null;
  });
  return running;
}

async function round(): Promise<void> {
  const clinicId = await senderClinic();
  if (!clinicId) return;
  if (!hasPermission()) return record({ at: Date.now(), sent: 0, tried: 0, problem: "permission" });
  await auth.authStateReady().catch(() => undefined);
  if (!auth.currentUser) return record({ at: Date.now(), sent: 0, tried: 0, problem: "signin" });
  const me = deviceId();
  try {
    await checkIn(clinicId, true);
    const box = collection(db, "clinics", clinicId, "sms_outbox");
    const waiting = await getDocs(query(box, where("status", "in", ["queued", "sending"]), limit(BATCH * 4)));
    let sent = 0;
    let tried = 0;
    for (const d of waiting.docs) {
      if (tried >= BATCH) break;
      if (!claimable(d.data(), Date.now())) continue;
      // Each claim re-reads the message in a transaction, so two sender phones never both take it.
      const claimed = await runTransaction(db, async (tx) => {
        const snap = await tx.get(d.ref);
        if (!snap.exists()) return null;
        const row = snap.data();
        if (!claimable(row, Date.now())) return null;
        const patch = claimPatch(row.attempts, me, Date.now());
        tx.update(d.ref, patch);
        return { to: String(row.to ?? ""), text: String(row.text ?? ""), attempts: patch.attempts };
      }).catch(() => null);
      if (!claimed) continue;
      tried += 1;
      const r = await sendText(claimed.to, claimed.text);
      if (r.sent) sent += 1;
      await updateDoc(d.ref, resultPatch(r.sent, claimed.attempts, r.sent ? "" : errorWords(r.error), Date.now())).catch(() => undefined);
    }
    await record({ at: Date.now(), sent, tried, problem: "" });
  } catch {
    await record({ at: Date.now(), sent: 0, tried: 0, problem: "network" });
  }
}

/** For the Me page: how many texts wait for a phone right now (held reminders included). */
export async function waitingCount(clinicId: string): Promise<number> {
  try {
    const snap = await getDocs(query(collection(db, "clinics", clinicId, "sms_outbox"), where("status", "in", ["queued", "sending"]), limit(200)));
    return snap.size;
  } catch {
    return 0;
  }
}
