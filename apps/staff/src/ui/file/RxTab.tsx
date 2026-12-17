/** Prescriptions — every prescription written for this patient, newest first, and a way to write one. */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { RxCard } from "~/logic/rx";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Txt } from "../Txt";
import { Say, cardShadow } from "./Bits";

export function RxTab({ cards, canWrite, onNew }: { cards: RxCard[] | null; canWrite: boolean; onNew: () => void }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  return (
    <View style={{ gap: 12 }}>
      {canWrite ? (
        <Press onPress={onNew} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon name="plus" size={18} width={2.4} color="#FFFFFF" />
          <Txt weight="600" color="#FFFFFF">
            {ar ? "روشتة جديدة" : "New prescription"}
          </Txt>
        </Press>
      ) : null}
      {cards === null ? <Say text={ar ? "بنحمّل الروشتات…" : "Loading the prescriptions…"} /> : null}
      {cards && !cards.length ? <Say text={ar ? "مفيش روشتات للمريض ده لسه." : "No prescriptions for this patient yet."} /> : null}
      {(cards ?? []).map((c) => (
        <View key={c.id} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 8 }, cardShadow]}>
          <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
            <Txt m weight="700">
              {c.day}
            </Txt>
            {c.doctor ? (
              <Txt size={13} color="#64748B" numberOfLines={1} style={{ flexShrink: 1 }}>
                {c.doctor}
              </Txt>
            ) : null}
          </View>
          {c.diagnosis ? (
            <Txt size={14} color="#475569" lh={1.4}>
              {c.diagnosis}
            </Txt>
          ) : null}
          {c.empty ? <Txt color="#64748B">{c.empty}</Txt> : null}
          {c.drugs.map((d, i) => (
            <View key={`${d.name}:${i}`} style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6", gap: 2 }}>
              <Txt weight="600" lh={1.35}>
                {d.name}
              </Txt>
              {d.dose ? (
                <Txt size={14} color="#475569" lh={1.4}>
                  {d.dose}
                </Txt>
              ) : null}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
