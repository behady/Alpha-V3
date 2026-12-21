/** The last day list, kept on the phone for a day with no signal. Keys never cross logins or clinics. */
import AsyncStorage from "@react-native-async-storage/async-storage";

import type { Row } from "~/logic/access";
import { localYmd } from "~/logic/format";
import { toPlain } from "~/logic/plain";
import { staleDayKeys } from "~/logic/today";

export async function saveDay(key: string, rows: Row[]): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(toPlain(rows)));
    // Lists older than yesterday leave the phone.
    const old = staleDayKeys(await AsyncStorage.getAllKeys(), localYmd(new Date()));
    if (old.length) await AsyncStorage.multiRemove(old);
  } catch {
    // A full store costs the offline copy, never the live list.
  }
}

export async function loadDay(key: string): Promise<Row[] | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const rows: unknown = JSON.parse(raw);
    return Array.isArray(rows) ? (rows.filter((r) => r && typeof r === "object") as Row[]) : null;
  } catch {
    return null;
  }
}
