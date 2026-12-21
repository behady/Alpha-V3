/**
 * Desk part 10: phone alerts in the desk app, and "the dentist is calling you".
 *   - `DeskPushHost` gives the website this phone's token (as the dentist app's PushHost does), so the
 *     clinic's alerts reach the reception phone, and opens a tapped alert on its desk page;
 *   - `SummonCard` covers the screen while a dentist's "Call the desk" waits for this person:
 *     "I'm coming" answers it, and the dentist sees it was seen.
 */
import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { askForToken, firstAlertTap, onAlertTap, onTokenChange, preparePush, type TapData } from "~/data/push";
import { sendToken } from "~/data/pushMark";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { answerSummon, useMySummon } from "~/data/useSummon";
import { deskAlertPath, summonAgo, summonTitle } from "~/logic/desk/alerts";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

export function DeskPushHost() {
  const { session, lang } = useSession();
  const router = useRouter();
  const [path, setPath] = useState("");
  const seen = useRef("");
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

  useEffect(() => {
    const take = (data: TapData) => {
      const id = typeof data.__id === "string" ? data.__id : "";
      if (id && id === seen.current) return;
      seen.current = id;
      setPath(deskAlertPath(data));
    };
    firstAlertTap().then((data) => data && take(data));
    return onAlertTap(take);
  }, []);

  useEffect(() => {
    if (!path || session.phase !== "in") return;
    const timer = setTimeout(() => {
      router.navigate(path as Href);
      setPath("");
    }, 80);
    return () => clearTimeout(timer);
  }, [path, session.phase, router]);

  return null;
}

export function SummonCard() {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const summon = useMySummon();
  const { now } = useClock();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState("");
  const a = lang === "ar";
  if (!summon || busy === summon.id + ":done") return null;

  const answer = async () => {
    if (busy) return;
    setBusy(summon.id);
    const ok = await answerSummon(clinicId, summon.id);
    setBusy(ok ? summon.id + ":done" : "");
    if (!ok) say(a ? "ما اتحفظش. جرّب تاني." : "Not saved. Try again.");
  };

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 300, backgroundColor: "rgba(17,19,24,0.55)", justifyContent: "center", padding: 20, paddingTop: insets.top + 20 }}>
      <View accessibilityRole="alert" style={{ backgroundColor: "#FFFFFF", borderRadius: 28, padding: 24, gap: 18, alignItems: "center" }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
          <Icon name="bell" size={34} color="#92400E" />
        </View>
        <View style={{ gap: 4, alignItems: "center" }}>
          <Txt m size={22} weight="700" center>
            {summonTitle(summon.fromName, lang)}
          </Txt>
          <Txt size={15} color="#475569" center>
            {a ? "تعالى العيادة" : "Please come to the room"} · {summonAgo(summon.createdMs, now, lang)}
          </Txt>
        </View>
        <Press accessibilityLabel={a ? "جاي" : "I'm coming"} onPress={answer} style={{ alignSelf: "stretch", height: 56, borderRadius: 18, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
          <Txt size={17} weight="700" color="#FFFFFF">
            {busy === summon.id ? "…" : a ? "جاي ✓" : "I'm coming ✓"}
          </Txt>
        </Press>
      </View>
    </View>
  );
}
