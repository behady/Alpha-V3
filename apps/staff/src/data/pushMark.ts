/**
 * What this phone last told the website about its alert token, and the two things done with it:
 * send the token (`/api/push/register-token`, which keeps it on the person's own profile) and take
 * it back at sign-out, so the next person to pick up this phone does not get this dentist's alerts.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { arrayRemove, doc, updateDoc } from "firebase/firestore";

import { needsRegister, type PushMark } from "~/logic/push";

import { callApi } from "./api";
import { db } from "./firebase";

const KEY = "push:mark";
const ASKED = "push:asked";

async function getMark(): Promise<PushMark | null> {
  try {
    const m = JSON.parse((await AsyncStorage.getItem(KEY)) || "null") as Partial<PushMark> | null;
    return m && typeof m.uid === "string" && typeof m.token === "string" && typeof m.atMs === "number" ? { uid: m.uid, token: m.token, atMs: m.atMs } : null;
  } catch {
    return null;
  }
}

/** Hands the website this phone's token, unless it already has it. Never throws: alerts are not worth a broken screen. */
export async function sendToken(uid: string, token: string): Promise<void> {
  try {
    if (!needsRegister(uid, token, await getMark(), Date.now())) return;
    const result = await callApi("/api/push/register-token", { token });
    if (result.ok) await AsyncStorage.setItem(KEY, JSON.stringify({ uid, token, atMs: Date.now() } satisfies PushMark));
  } catch {
    // tried again at the next start
  }
}

/** At sign-out: this phone stops being one of the person's phones. Waits three seconds at most. */
export async function forgetToken(uid: string): Promise<void> {
  try {
    const mark = await getMark();
    await AsyncStorage.removeItem(KEY);
    if (!mark || mark.uid !== uid || !mark.token) return;
    await Promise.race([updateDoc(doc(db, "users", uid), { fcmTokens: arrayRemove(mark.token) }), new Promise((done) => setTimeout(done, 3000))]);
  } catch {
    // no signal: the website drops a token the first time a send to it fails
  }
}

/** The phone's own "may this app alert you?" question is put once by itself; after that only from Me. */
export async function wasAsked(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(ASKED)) === "1";
  } catch {
    return true;
  }
}
export async function markAsked(): Promise<void> {
  try {
    await AsyncStorage.setItem(ASKED, "1");
  } catch {
    // asked again next time, which the phone itself limits
  }
}
