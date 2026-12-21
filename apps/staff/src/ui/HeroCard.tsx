/**
 * The big card: who is in the chair, else who is waiting, else who is next —
 * design/prototype/Main.dc.html, the "hero", with its one yellow button: Start, then
 * "Done — to the desk". The next treatment and the Profile and Procedure buttons belong to later
 * parts and are not drawn yet.
 */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { usePatientTags } from "~/data/usePatientTags";
import type { Row } from "~/logic/access";
import { dotOf, tagsOf } from "~/logic/card";
import { time12 } from "~/logic/format";
import { t } from "~/logic/strings";
import { heroLabel, mainAction, stageOf } from "~/logic/today";
import { shadow } from "~/theme";

import { NoteBox } from "./NoteBox";
import { Press } from "./Press";
import { CardButtons } from "./ProfileButton";
import { Scene, sceneBg } from "./Scenes";
import { Spinner } from "./Spinner";
import { Tags } from "./Tags";
import { TreatBox } from "./TreatBox";
import { Txt } from "./Txt";

export type MainState = { busy: boolean; error: string };

export function HeroCard({
  row,
  now,
  leaving,
  main,
  onMain,
  onWrite,
  onEditLine,
}: {
  row: Row;
  now: number;
  /** Done was just pressed here: the walking-out scene, for a moment. */
  leaving: boolean;
  main: MainState;
  onMain: (next: "In Chair" | "Checking Out") => void;
  onWrite: () => void;
  onEditLine: (line: { id: string; text: string }) => void;
}) {
  const { lang } = useSession();
  const live = stageOf(row, now);
  const stage = leaving ? "leaving" : live.stage;
  const minutes = leaving ? null : live.minutes;
  const action = mainAction(stage);
  const dark = stage === "chair";
  const ink = dark ? "#F5F6F8" : "#0F172A";
  const sub = dark ? "rgba(245,246,248,0.72)" : "#475569";
  const tags = usePatientTags(tagsOf(row, lang), String(row.patientId || ""), true);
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
        <Tags tags={tags} dark={dark} />
        <NoteBox
          row={row}
          now={now}
          look={{ bg: dark ? "rgba(245,246,248,0.08)" : "#F5F6F8", label: sub, ink, sub: dark ? "rgba(245,246,248,0.64)" : "#64748B", pen: dark ? "rgba(245,246,248,0.12)" : "#FFFFFF" }}
          onWrite={onWrite}
          onEditLine={onEditLine}
        />
        <TreatBox patientId={String(row.patientId || "")} patientName={String(row.patientName || "")} apptId={String(row.id || "")} time={time12(row.time, lang)} isToday dark={dark} />
        {action ? (
          <Press
            onPress={() => onMain(action.next)}
            disabled={main.busy}
            accessibilityState={{ busy: main.busy }}
            style={{ height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
            {main.busy ? <Spinner size={20} color="#1A1206" /> : null}
            <Txt weight="600" color="#1A1206" center>
              {t(main.error && !main.busy ? "today.tryAgain" : action.labelKey, lang)}
            </Txt>
          </Press>
        ) : null}
        {action && main.error ? (
          <Txt size={14} color={dark ? "#FCA5A5" : "#B42318"} accessibilityRole="alert">
            {main.error}
          </Txt>
        ) : null}
        <CardButtons patientId={String(row.patientId || "")} patientName={String(row.patientName || "")} apptId={String(row.id || "")} time={time12(row.time, lang)} look={{ line: dark ? "rgba(245,246,248,0.24)" : "#E2E8F0", ink }} />
      </View>
    </View>
  );
}
