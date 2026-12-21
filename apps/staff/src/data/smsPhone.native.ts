/**
 * The phone's own SIM sender (modules/alpha-sms, Android only). Missing on iPhone and on an APK
 * built before the module existed: then `available()` is false and the Me switch says so.
 */
import * as Application from "expo-application";
import * as Device from "expo-device";
import { requireOptionalNativeModule } from "expo";
import { PermissionsAndroid, Platform } from "react-native";

import { phoneName } from "~/logic/desk/sms";

type Native = {
  canSend(): boolean;
  hasPermission(): boolean;
  send(to: string, body: string): Promise<{ sent: boolean; error: string | null }>;
};

const native = Platform.OS === "android" ? requireOptionalNativeModule<Native>("AlphaSms") : null;

/** This app build can send texts and the phone has a SIM service. */
export function available(): boolean {
  try {
    return !!native && native.canSend();
  } catch {
    return false;
  }
}

export function hasPermission(): boolean {
  try {
    return !!native && native.hasPermission();
  } catch {
    return false;
  }
}

/** Puts the phone's own question. True once allowed. */
export async function askPermission(): Promise<boolean> {
  if (!native) return false;
  if (hasPermission()) return true;
  try {
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.SEND_SMS);
    return r === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

export async function sendText(to: string, body: string): Promise<{ sent: boolean; error: string | null }> {
  if (!native) return { sent: false, error: "no_sms_service" };
  try {
    return await native.send(to, body);
  } catch {
    return { sent: false, error: "other" };
  }
}

/** Stable per phone (and per app), like the old app's device id. */
export function deviceId(): string {
  try {
    const id = Application.getAndroidId();
    if (id) return id;
  } catch {
    // fall through
  }
  return "";
}

export function deviceName(): string {
  return phoneName(Device.manufacturer, Device.modelName);
}
