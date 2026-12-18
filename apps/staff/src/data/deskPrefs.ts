/**
 * The desk person's own app settings, kept on this phone per login (Me → Settings).
 * Receipts on WhatsApp: OFF until the person turns it on (owner's ruling, desk spec).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";

import { useSession } from "./SessionProvider";

const autoKey = (uid: string) => `desk:receiptAuto:${uid}`;
const listeners = new Set<(on: boolean) => void>();

export function useReceiptAuto(): [boolean, (on: boolean) => void] {
  const { uid } = useSession();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    AsyncStorage.getItem(autoKey(uid))
      .then((v) => alive && setOn(v === "1"))
      .catch(() => undefined);
    listeners.add(setOn);
    return () => {
      alive = false;
      listeners.delete(setOn);
    };
  }, [uid]);
  const set = (next: boolean) => {
    listeners.forEach((l) => l(next));
    if (uid) AsyncStorage.setItem(autoKey(uid), next ? "1" : "0").catch(() => undefined);
  };
  return [on, set];
}
