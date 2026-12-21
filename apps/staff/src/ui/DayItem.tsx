/** One booking in the day list — design/prototype/Main.dc.html, the "item" card. Tap to see its visit note. */
import { useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { usePatientTags } from "~/data/usePatientTags";
import type { Row } from "~/logic/access";
import { itemLook, tagsOf } from "~/logic/card";
import { time12, timeParts } from "~/logic/format";
import { t } from "~/logic/strings";
import { stageLabel, type Stage } from "~/logic/today";
import { shadow } from "~/theme";

import { Icon } from "./Icon";
import { NoteBox } from "./NoteBox";
import { Press } from "./Press";
import { Tags } from "./Tags";
import { CardButtons, ProfileButton } from "./ProfileButton";
import { TreatBox } from "./TreatBox";
import { Txt } from "./Txt";

export function DayItem({
  row,
  stage,
  firstOpen,
  now,
  isToday,
  onWrite,
  onEditLine,
  dentist = "",
}: {
  row: Row;
  stage: Stage;
  firstOpen: boolean;
  now: number;
  /** The list is today's: "Up next · this visit"; any other day: "Planned for this visit". */
  isToday: boolean;
  onWrite?: () => void;
  onEditLine?: (line: { id: string; text: string }) => void;
  /** Another dentist's booking: their name is shown, and the visit is looked at, not worked on. */
  dentist?: string;
}) {
  const { lang } = useSession();
  const [open, setOpen] = useState(false);
  const look = itemLook(stage, firstOpen);
  const time = timeParts(row.time, lang);
  const tags = usePatientTags(tagsOf(row, lang), String(row.patientId || ""), open);
  return (
    <View style={[{ backgroundColor: "#FFFFFF", opacity: look.opacity, borderRadius: 20, padding: 20, gap: 12 }, shadow.card]}>
      <Press onPress={() => setOpen((v) => !v)} accessibilityLabel={t("today.details", lang)} accessibilityState={{ expanded: open }} style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <View style={{ width: 72, height: 72, borderRadius: 18, backgroundColor: look.timeBg, alignItems: "center", justifyContent: "center", gap: 4 }}>
          <Txt m size={20} weight="700" lh={1} color={look.timeInk} center>
            {time ? time.t : "—"}
          </Txt>
          {time ? (
            <Txt m size={13} weight="600" lh={1} color={look.timeInk} opacity={0.72} center>
              {time.ap}
            </Txt>
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Txt m size={20} weight="700">
            {String(row.patientName || "")}
          </Txt>
          {row.treatment ? <Txt color="#475569">{String(row.treatment)}</Txt> : null}
          {dentist ? (
            <View style={{ alignSelf: "flex-start", height: 24, paddingHorizontal: 8, borderRadius: 8, backgroundColor: "#F1F5F9", justifyContent: "center", maxWidth: "100%" }}>
              <Txt size={12} weight="600" color="#475569" numberOfLines={1}>
                {dentist}
              </Txt>
            </View>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: look.dot }} />
            <Txt size={13} color="#64748B">
              {stageLabel(stage, lang)}
            </Txt>
          </View>
        </View>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center", transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Icon name="chevronDown" size={16} width={2.5} />
        </View>
      </Press>
      <Tags tags={tags} />
      {open ? <NoteBox row={row} now={now} look={{ bg: "#F5F6F8", label: "#64748B", ink: "#0F172A", sub: "#64748B", pen: "#FFFFFF" }} onWrite={dentist ? undefined : onWrite} onEditLine={dentist ? undefined : onEditLine} /> : null}
      {open && !dentist ? <TreatBox patientId={String(row.patientId || "")} patientName={String(row.patientName || "")} apptId={String(row.id || "")} time={time12(row.time, lang)} isToday={isToday} /> : null}
      {open && dentist ? <ProfileButton patientId={String(row.patientId || "")} /> : null}
      {open && !dentist ? <CardButtons patientId={String(row.patientId || "")} patientName={String(row.patientName || "")} apptId={String(row.id || "")} time={time12(row.time, lang)} /> : null}
    </View>
  );
}
