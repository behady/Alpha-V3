/**
 * While the desk app is open on the clinic's sender phone, texts go out the moment the website
 * queues them (a live look at `sms_outbox`), and the phone checks in every 10 minutes. With the app
 * closed, src/data/smsBackground.native.ts takes over.
 */
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { db } from "~/data/firebase";
import { useSession } from "~/data/SessionProvider";
import { startBackground } from "~/data/smsBackground";
import { onSwitch, senderClinic, sendWaiting } from "~/data/smsSender";

export function DeskSmsHost() {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [sender, setSender] = useState("");

  useEffect(() => {
    let live = true;
    senderClinic().then((c) => live && setSender(c));
    const stop = onSwitch((c) => setSender(c));
    return () => {
      live = false;
      stop();
    };
  }, []);

  const on = !!clinicId && sender === clinicId;

  useEffect(() => {
    if (!on) return;
    void startBackground();
    void sendWaiting("open");
    const every = setInterval(() => void sendWaiting("tick"), 10 * 60 * 1000);
    const app = AppState.addEventListener("change", (s) => {
      if (s === "active") void sendWaiting("back");
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = onSnapshot(
      query(collection(db, "clinics", clinicId, "sms_outbox"), where("status", "==", "queued"), limit(50)),
      (snap) => {
        if (snap.empty) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void sendWaiting("queued"), 1500);
      },
      () => undefined
    );
    return () => {
      clearInterval(every);
      app.remove();
      if (timer) clearTimeout(timer);
      stop();
    };
  }, [on, clinicId]);

  return null;
}
