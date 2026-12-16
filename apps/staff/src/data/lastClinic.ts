/**
 * Two small things kept on the phone per login: the clinic entered last ("Last time" on the clinic
 * choice), and the last session entered, which stands in on a cold start with no signal.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

import type { SavedSession } from "~/logic/session";

const lastKey = (uid: string) => `lastClinic:${uid}`;
const sessionKey = (uid: string) => `session:${uid}`;

export async function getLastClinic(uid: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(lastKey(uid));
  } catch {
    return null;
  }
}

export async function setLastClinic(uid: string, clinicId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(lastKey(uid), clinicId);
  } catch {
    // A full or locked store must never stop the dentist entering the clinic.
  }
}

export async function getSavedSession(uid: string): Promise<SavedSession | null> {
  try {
    const raw = await AsyncStorage.getItem(sessionKey(uid));
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<SavedSession> | null;
    if (!s || typeof s.clinicId !== "string" || typeof s.clinicName !== "string" || !s.me || typeof s.me.staffId !== "string") return null;
    return {
      clinicId: s.clinicId,
      clinicName: s.clinicName,
      canSwitch: s.canSwitch === true,
      me: { staffId: s.me.staffId, name: String(s.me.name ?? ""), isDentist: s.me.isDentist === true, commissionPct: Number(s.me.commissionPct) || 0 },
    };
  } catch {
    return null;
  }
}

export async function setSavedSession(uid: string, session: SavedSession | null): Promise<void> {
  try {
    if (session) await AsyncStorage.setItem(sessionKey(uid), JSON.stringify(session));
    else await AsyncStorage.removeItem(sessionKey(uid));
  } catch {
    // as above
  }
}

/** On sign-out: nothing of one login's day stays on the phone for the next one. */
export async function clearSavedData(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const mine = keys.filter((k) => k.startsWith("day:") || k.startsWith("session:"));
    if (mine.length) await AsyncStorage.multiRemove(mine);
  } catch {
    // as above
  }
}
