/**
 * What a clock-in tap sends with it: which phone this is, and where it is right now. The clinic
 * decides on the server whether that is good enough (the website's /api/attendance/punch).
 *
 * Location is read once, at the tap, with the app open — never in the background.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Application from "expo-application";
import * as Location from "expo-location";
import { Platform } from "react-native";

const DEVICE_KEY = "staff:deviceId";

/**
 * A stable name for this phone, for the clinic's "only your own phone" lock. Android's own id
 * survives reinstalling the app; elsewhere a random one is kept on the phone.
 */
export async function deviceId(): Promise<string> {
  try {
    if (Platform.OS === "android") {
      const id = Application.getAndroidId();
      if (id) return `andr_${id}`;
    }
    if (Platform.OS === "ios") {
      const id = await Application.getIosIdForVendorAsync();
      if (id) return `ios_${id}`;
    }
  } catch {
    // fall through to the kept one
  }
  const kept = await AsyncStorage.getItem(DEVICE_KEY).catch(() => null);
  if (kept) return kept;
  const fresh = `dev_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}_${Date.now()}`;
  await AsyncStorage.setItem(DEVICE_KEY, fresh).catch(() => {});
  return fresh;
}

export type Where = { ok: true; lat: number; lng: number; accuracy: number } | { ok: false; reason: "denied" | "noLocation" | "timeout" };

const LOCATION_WAIT_MS = 15_000;

export async function whereAmI(): Promise<Where> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return { ok: false, reason: "denied" };
    const fix = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), LOCATION_WAIT_MS)),
    ]);
    if (!fix) return { ok: false, reason: "timeout" };
    return { ok: true, lat: fix.coords.latitude, lng: fix.coords.longitude, accuracy: fix.coords.accuracy ?? 9999 };
  } catch {
    return { ok: false, reason: "noLocation" };
  }
}
