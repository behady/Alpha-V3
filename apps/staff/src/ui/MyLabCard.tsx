/** Me → "My lab cases" — design/prototype/Me.dc.html: this dentist's open lab work, by where it is. */
import { holdsPermission } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useOpenLabCases } from "~/data/useLab";
import { useToothNumbering } from "~/data/usePatientNotes";
import { myCases, myCasesHint, type LabStage } from "~/logic/lab";
import { shadow } from "~/theme";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Txt, alignFor } from "./Txt";

const GROUPS: Array<["open" | LabStage, string, string]> = [
  ["open", "Open", "المفتوحة"],
  ["requested", "Waiting for desk", "مستنية الاستقبال"],
  ["at", "At the lab", "في المعمل"],
  ["back", "Back", "رجعت"],
];

export function MyLabCard() {
  const { session, lang, role, permissions } = useSession();
  const router = useRouter();
  const { today } = useClock();
  const numbering = useToothNumbering();
  const mayLab = holdsPermission(role, permissions, "access.lab");
  const open = useOpenLabCases(mayLab);
  const [group, setGroup] = useState<"open" | LabStage>("open");
  if (session.phase !== "in" || !mayLab) return null;
  const ar = lang === "ar";
  const all = myCases(open, session.me.staffId, { numbering, lang, today });
  const count = (g: "open" | LabStage) => (g === "open" ? all.length : all.filter((r) => r.stage === g).length);
  const rows = group === "open" ? all : all.filter((r) => r.stage === group);
  const hint = myCasesHint(all, lang);
  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, padding: 16, gap: 12 }, shadow.hairline]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <Txt m weight="700">
          {ar ? "حالات المعمل بتاعتي" : "My lab cases"}
        </Txt>
        {hint.text ? (
          <Txt size={13} color={hint.ink}>
            {hint.text}
          </Txt>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {GROUPS.filter((g) => g[0] === "open" || count(g[0]) > 0 || group === g[0]).map((g) => {
          const on = group === g[0];
          return (
            <Press key={g[0]} onPress={() => setGroup(g[0])} accessibilityState={{ selected: on }} style={{ height: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", justifyContent: "center" }}>
              <Txt size={14} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                {`${ar ? g[2] : g[1]} ${count(g[0])}`}
              </Txt>
            </Press>
          );
        })}
      </ScrollView>
      {rows.length ? null : (
        <Txt size={15} color="#64748B">
          {ar ? "مفيش حاجة هنا." : "Nothing here."}
        </Txt>
      )}
      {rows.map((l) => (
        <Press
          key={l.id}
          onPress={() => l.patientId && router.push({ pathname: "/lab-order", params: { patientId: l.patientId, name: l.name, caseId: l.id } })}
          accessibilityLabel={`${ar ? "افتح حالة المعمل" : "Open lab case"} ${l.sub}`}
          style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: l.iconBg, alignItems: "center", justifyContent: "center" }}>
            <Icon name="flask" size={20} color={l.ink} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt weight="600" lh={1.3} numberOfLines={1}>
              {l.title}
            </Txt>
            <Txt size={13} color="#64748B" numberOfLines={1}>
              {l.sub}
            </Txt>
          </View>
          <Txt size={13} weight="700" color={l.ink} style={{ maxWidth: 120, textAlign: alignFor(lang, "end") }}>
            {l.status}
          </Txt>
        </Press>
      ))}
    </View>
  );
}
