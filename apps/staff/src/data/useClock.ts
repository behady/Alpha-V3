/** The time, and which days "today" and "tomorrow" are — refreshed so midnight and a night in the background are noticed. */
import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { dayKeys } from "~/logic/today";

export function useClock(): { now: number; today: string; tomorrow: string } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30_000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") tick();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
  const { today, tomorrow } = dayKeys(new Date(now));
  return { now, today, tomorrow };
}
