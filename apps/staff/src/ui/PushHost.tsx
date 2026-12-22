/**
 * Phone alerts, for the whole app: gives the website this phone's token once the dentist is in a
 * clinic, and takes a tap on an alert to its page — switching to the clinic that sent it first,
 * when the dentist works there too. Draws nothing.
 */
import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";

import { askForToken, firstAlertTap, onAlertTap, onTokenChange, preparePush, type TapData } from "~/data/push";
import { sendToken } from "~/data/pushMark";
import { useSession } from "~/data/SessionProvider";
import { mayUseDentistApp } from "~/logic/access";
import { alertTarget, type AlertTarget } from "~/logic/push";

export function PushHost() {
  const { session, uid, lang, access, chooseClinic } = useSession();
  const router = useRouter();
  const [tap, setTap] = useState<AlertTarget | null>(null);
  const seen = useRef("");

  // 1. The phone's token goes to the website (the person's own profile), and again if it changes.
  const signedIn = session.phase === "in" ? session.uid : "";
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    (async () => {
      await preparePush(lang);
      const token = await askForToken(false);
      if (live && token) await sendToken(signedIn, token);
    })();
    const stop = onTokenChange((token) => {
      if (live) void sendToken(signedIn, token);
    });
    return () => {
      live = false;
      stop();
    };
  }, [signedIn, lang]);

  // 2. A tap on an alert, now or the one that opened the app.
  useEffect(() => {
    const take = (data: TapData) => {
      const id = typeof data.__id === "string" ? data.__id : "";
      if (id && id === seen.current) return; // the same tap, told twice
      seen.current = id;
      setTap(alertTarget(data));
    };
    firstAlertTap().then((data) => {
      if (data) take(data);
    });
    return onAlertTap(take);
  }, []);

  // 3. Take the tap to its page once the dentist is in the right clinic.
  useEffect(() => {
    if (!tap) return;
    if (session.phase === "loading") return; // the phone is still remembering who is signed in
    const mine = (clinicId: string) => (access ?? []).some((a) => a.clinicId === clinicId && mayUseDentistApp(a.role, a.staff));
    let act: () => void;
    if (session.phase === "gate" && session.gate.kind === "pick" && tap.clinicId && session.gate.clinics.some((c) => c.clinicId === tap.clinicId)) {
      act = () => chooseClinic(tap.clinicId); // the tap chooses the clinic for them
    } else if (session.phase !== "in") {
      act = () => setTap(null); // signed out, or no clinic to enter: nothing to open
    } else if (tap.clinicId && tap.clinicId !== session.clinicId) {
      // Another clinic's alert: go there if this dentist works there, else stay put.
      act = session.canSwitch && mine(tap.clinicId) ? () => chooseClinic(tap.clinicId) : () => setTap(null);
    } else {
      act = () => {
        // `t`: the same note tapped twice opens twice.
        router.push({ pathname: tap.pathname, params: tap.pathname === "/me" && tap.params.note ? { ...tap.params, t: String(Date.now()) } : tap.params } as Href);
        setTap(null);
      };
    }
    // A moment, so the pages of a clinic just entered are there to be pushed onto.
    const timer = setTimeout(act, 80);
    return () => clearTimeout(timer);
  }, [tap, session, access, chooseClinic, router]);

  return null;
}
