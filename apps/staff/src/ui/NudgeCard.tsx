/**
 * The dentist app's side of "Remind the dentist": while a reminder from the desk waits for this
 * dentist, it covers the screen; "Coming now" or "5 more minutes" answers it and the desk sees
 * the answer on its card.
 */
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useState } from "react";

import { useSession } from "~/data/SessionProvider";
import { answerNudge, useMyNudge } from "~/data/useNudge";
import { NUDGE_REPLIES, nudgeTitle, type NudgeReply } from "~/logic/desk/nudge";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { say } from "./Toast";
import { Txt } from "./Txt";

export function NudgeCard() {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const nudge = useMyNudge();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState("");
  const a = lang === "ar";
  if (!nudge || busy === nudge.id + ":done") return null;

  const answer = async (reply: NudgeReply) => {
    if (busy) return;
    setBusy(nudge.id);
    const ok = await answerNudge(clinicId, nudge.id, reply);
    setBusy(ok ? nudge.id + ":done" : "");
    if (!ok) say(a ? "ما اتحفظش. جرّب تاني." : "Not saved. Try again.");
  };

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 300, backgroundColor: "rgba(17,19,24,0.55)", justifyContent: "center", padding: 20, paddingTop: insets.top + 20 }}>
      <View accessibilityRole="alert" style={{ backgroundColor: "#FFFFFF", borderRadius: 28, padding: 24, gap: 18, alignItems: "center" }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
          <Icon name="clock" size={34} color="#92400E" />
        </View>
        <View style={{ gap: 4, alignItems: "center" }}>
          <Txt m size={22} weight="700" center>
            {nudgeTitle(nudge.patientName, nudge.waitedMin, lang)}
          </Txt>
          <Txt size={15} color="#475569" center>
            {a ? `من ${nudge.fromName || "الاستقبال"}` : `From ${nudge.fromName || "the desk"}`}
          </Txt>
        </View>
        {NUDGE_REPLIES.map((r, i) => (
          <Press
            key={r.id}
            accessibilityLabel={a ? r.ar : r.en}
            onPress={() => answer(r.id)}
            style={{ alignSelf: "stretch", height: 56, borderRadius: 18, backgroundColor: i === 0 ? "#111318" : "#F1F5F9", alignItems: "center", justifyContent: "center" }}
          >
            <Txt size={17} weight="700" color={i === 0 ? "#FFFFFF" : "#0F172A"}>
              {busy === nudge.id ? "…" : a ? r.ar : r.en}
            </Txt>
          </Press>
        ))}
      </View>
    </View>
  );
}
