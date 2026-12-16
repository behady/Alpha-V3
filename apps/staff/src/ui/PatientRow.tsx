/** One patient in a list — design/prototype/Patients.dc.html: badge, name, the line under it, the first alert. */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { PatientRow as RowView } from "~/logic/patients";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Txt } from "./Txt";

export function PatientRow({ row, first, onOpen }: { row: RowView; first: boolean; onOpen: (id: string) => void }) {
  const { lang } = useSession();
  return (
    <Press
      onPress={() => onOpen(row.id)}
      accessibilityLabel={row.aria}
      style={{ minHeight: 72, paddingVertical: 8, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: first ? 0 : 1, borderTopColor: "#EEF2F6" }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: row.avBg, alignItems: "center", justifyContent: "center" }}>
        <Txt m size={13} weight="700" color={row.avInk}>
          {row.initials}
        </Txt>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt weight="600" numberOfLines={1}>
          {row.name}
        </Txt>
        {row.sub ? (
          <Txt size={13} color="#475569" numberOfLines={1}>
            {row.sub}
          </Txt>
        ) : null}
      </View>
      {row.alert ? (
        <View style={{ flexShrink: 1, maxWidth: 96, height: 24, paddingHorizontal: 8, borderRadius: 8, backgroundColor: "#FEF2F2", flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Icon name="alert" size={12} color="#991B1B" width={2.6} />
          <Txt size={13} weight="600" color="#991B1B" numberOfLines={1} style={{ flexShrink: 1 }}>
            {row.alert}
          </Txt>
        </View>
      ) : null}
      <View style={{ opacity: 0.5 }}>
        <Icon name={lang === "ar" ? "chevronLeft" : "chevronRight"} size={16} width={2.4} />
      </View>
    </Press>
  );
}
