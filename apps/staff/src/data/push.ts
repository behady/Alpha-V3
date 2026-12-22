/**
 * Phone alerts in a browser (the local checks): there are none. The phone build uses push.native.ts,
 * which has the same functions. The only thing that happens here is a made-up tap, so the page a tap
 * opens can be checked without a phone:
 *   window.dispatchEvent(new CustomEvent("alpha-alert-tap", { detail: { screen: "lab", … } }))
 */
import type { Lang } from "~/logic/format";
import type { PushPermission } from "~/logic/push";

export type TapData = Record<string, unknown>;

const local = process.env.EXPO_PUBLIC_EMULATORS === "1" && typeof window !== "undefined";

export async function preparePush(_lang: Lang): Promise<void> {}

export async function pushPermission(): Promise<PushPermission> {
  const made = local ? (window as { __alphaPush?: PushPermission }).__alphaPush : undefined;
  return made ?? "granted";
}

/** The phone's token, asking for the permission when `mayAsk`; empty when there is none. */
export async function askForToken(_mayAsk: boolean): Promise<string> {
  return "";
}

export function onTokenChange(_cb: (token: string) => void): () => void {
  return () => {};
}

export function onAlertTap(cb: (data: TapData) => void): () => void {
  if (!local) return () => {};
  const handler = (e: Event) => cb(((e as CustomEvent).detail ?? {}) as TapData);
  window.addEventListener("alpha-alert-tap", handler);
  return () => window.removeEventListener("alpha-alert-tap", handler);
}

/** The tap that opened the app from closed, if one did. */
export async function firstAlertTap(): Promise<TapData | null> {
  return null;
}

/** At sign-out: the phone gives up its token, so nothing sent to it arrives any more. */
export async function dropDeviceToken(): Promise<void> {}
