/**
 * Asks the website whether a newer build of this app is out (logic/update.ts). Android only, and
 * never in a Google Play build: Play updates its own apps and forbids an app sending people elsewhere.
 * Any failure is silence: an update is never worth an error on the screen.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";

import { APPS_URL, ASK_EVERY_MS, LATER_MS, newerBuild, putOff } from "~/logic/update";
import { APP } from "~/variant";

const KEY = "alpha.update.later";
const ON = Platform.OS === "android" && Constants.expoConfig?.extra?.play !== true;

async function readLater(): Promise<unknown> {
  try {
    return JSON.parse((await AsyncStorage.getItem(KEY)) ?? "null");
  } catch {
    return null;
  }
}

/** `code` is the newer build's number, 0 while there is nothing to show. */
export function useUpdate(): { code: number; later: () => void } {
  const [code, setCode] = useState(0);
  const asked = useRef(0);

  useEffect(() => {
    if (!ON) return;
    let gone = false;
    const ask = async () => {
      const now = Date.now();
      if (asked.current && now - asked.current < ASK_EVERY_MS) return;
      asked.current = now;
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 10_000);
      try {
        const res = await fetch(APPS_URL, { signal: stop.signal });
        if (!res.ok) throw new Error(String(res.status));
        const next = newerBuild(await res.json(), APP, Application.nativeBuildVersion);
        const hide = next > 0 && putOff(await readLater(), next, now);
        if (!gone) setCode(hide ? 0 : next);
      } catch {
        asked.current = 0; // no signal: ask again the next time the app comes to the front
      } finally {
        clearTimeout(timer);
      }
    };
    ask();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") ask();
    });
    return () => {
      gone = true;
      sub.remove();
    };
  }, []);

  const later = useCallback(() => {
    AsyncStorage.setItem(KEY, JSON.stringify({ code, until: Date.now() + LATER_MS })).catch(() => {});
    setCode(0);
  }, [code]);

  return { code, later };
}
