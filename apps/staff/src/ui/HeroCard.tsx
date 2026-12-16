/**
 * The big card: who is in the chair, else who is waiting, else who is next —
 * design/prototype/Main.dc.html, the "hero". Start / Done, the next treatment and the Profile and
 * Procedure buttons belong to later parts and are not drawn yet.
 */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { Row } from "~/logic/access";
import { dotOf, tagsOf } from "~/logic/card";
import { time12 } from "~/logic/format";
import { heroLabel, stageOf } from "~/logic/today";
import { shadow } from "~/theme";

import { NoteBox } from "./NoteBox";
import { Scene, sceneBg } from "./Scenes";
import { Tags } from "./Tags";
import { Txt } from "./Txt";

export function HeroCard({ row, now }: { row: Row; now: number }) {
  const { lang } = useSession();
  const { stage, minutes } = stageOf(row, now);
  const dark = stage === "chair";
  const ink = dark ? "#F5F6F8" : "#0F172A";
  const sub = dark ? "rgba(245,246,248,0.72)" : "#475569";
  return (
    <View style={[{ backgroundColor: dark ? "#111318" : "#FFFFFF", borderRadius: 24, overflow: "hidden" }, shadow.hero]}>
      <View style={{ height: 172, backgroundColor: sceneBg(stage) }}>
        <Scene stage={stage} />
        <View
          style={{
            position: "absolute",
            start: 16,
            top: 16,
            height: 28,
            paddingHorizontal: 12,
            borderRadius: 999,
            backgroundColor: dark ? "rgba(245,246,248,0.12)" : "rgba(255,255,255,0.88)",
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dotOf(stage) }} />
          <Txt size={13} weight="600" color={ink}>
            {heroLabel(stage, minutes, lang)}
          </Txt>
        </View>
      </View>
      <View style={{ paddingTop: 16, paddingHorizontal: 24, paddingBottom: 24, gap: 12 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
          <Txt m size={28} weight="700" lh={1.15} color={ink} style={{ flexShrink: 1 }}>
            {String(row.patientName || "")}
          </Txt>
          <Txt m size={20} weight="600" color={ink} opacity={0.72}>
            {time12(row.time, lang)}
          </Txt>
        </View>
        {row.treatment ? <Txt color={sub}>{String(row.treatment)}</Txt> : null}
        <Tags tags={tagsOf(row, lang)} dark={dark} />
        <NoteBox
          row={row}
          now={now}
          look={{ bg: dark ? "rgba(245,246,248,0.08)" : "#F5F6F8", label: sub, ink, sub: dark ? "rgba(245,246,248,0.64)" : "#64748B" }}
        />
      </View>
    </View>
  );
}
