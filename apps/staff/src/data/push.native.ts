/**
 * Phone alerts on the phone. The website sends them (Firebase Cloud Messaging); this file gives it
 * the phone's token, keeps the Android channels, shows an alert that arrives while the app is open,
 * and hands a tap over. Where the tap goes is `alertTarget` (src/logic/push.ts).
 */
import * as Notifications from "expo-notifications";

import type { Lang } from "~/logic/format";
import { channelRows, type PushPermission } from "~/logic/push";

import { markAsked, wasAsked } from "./pushMark";

export type TapData = Record<string, unknown>;

// An alert that arrives while the app is open still drops down: the dentist may be on another page.
// The website's SMS wake-up (`sms_wake`) is a data-only nudge for the sender phone: never shown.
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const c = n.request.content;
    const quiet = c.data?.type === "sms_wake" || (!c.title && !c.body);
    return { shouldShowBanner: !quiet, shouldShowList: !quiet, shouldPlaySound: !quiet, shouldSetBadge: false };
  },
});

/** Makes (or renames, after a language change) the channels the website sends to. */
export async function preparePush(lang: Lang): Promise<void> {
  try {
    for (const c of channelRows(lang)) {
      await Notifications.setNotificationChannelAsync(c.id, {
        name: c.name,
        importance: c.loud ? Notifications.AndroidImportance.HIGH : Notifications.AndroidImportance.DEFAULT,
      });
    }
  } catch {
    // a phone without channels (very old Android) still shows alerts
  }
}

export async function pushPermission(): Promise<PushPermission> {
  try {
    const p = await Notifications.getPermissionsAsync();
    return p.granted ? "granted" : p.status === "undetermined" ? "undetermined" : "denied";
  } catch {
    return "undetermined";
  }
}

/**
 * The phone's token, or empty when alerts are not allowed. The phone's own question is put by
 * itself once (`mayAsk` false after that); from Me it is put again while the phone still allows.
 */
export async function askForToken(mayAsk: boolean): Promise<string> {
  try {
    let p = await Notifications.getPermissionsAsync();
    if (!p.granted && p.canAskAgain && (mayAsk || !(await wasAsked()))) {
      await markAsked();
      p = await Notifications.requestPermissionsAsync();
    }
    if (!p.granted) return "";
    const token = await Notifications.getDevicePushTokenAsync();
    return typeof token.data === "string" ? token.data : "";
  } catch {
    return ""; // no Google services on this phone: the app works, alerts do not
  }
}

export function onTokenChange(cb: (token: string) => void): () => void {
  const sub = Notifications.addPushTokenListener((token) => {
    if (typeof token.data === "string" && token.data) cb(token.data);
  });
  return () => sub.remove();
}

const dataOf = (r: Notifications.NotificationResponse): TapData => ({ ...(r.notification.request.content.data ?? {}), __id: r.notification.request.identifier });

export function onAlertTap(cb: (data: TapData) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => cb(dataOf(r)));
  return () => sub.remove();
}

/** The tap that opened the app from closed, if one did. Read once. */
export async function firstAlertTap(): Promise<TapData | null> {
  try {
    const r = await Notifications.getLastNotificationResponseAsync();
    if (!r) return null;
    Notifications.clearLastNotificationResponse();
    return dataOf(r);
  } catch {
    return null;
  }
}

/**
 * At sign-out: the phone gives up its token, so an alert sent to the old one never arrives and the
 * website drops it at its next send. The next sign-in gets a fresh token. Three seconds at most.
 */
export async function dropDeviceToken(): Promise<void> {
  try {
    await Promise.race([Notifications.unregisterForNotificationsAsync(), new Promise((done) => setTimeout(done, 3000))]);
  } catch {
    // no signal: the profile no longer lists it (forgetToken), which is the first of the two locks
  }
}
