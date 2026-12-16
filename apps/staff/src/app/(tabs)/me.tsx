/**
 * Me — design/prototype/Me.dc.html: its top row, the clock card and its settings card. The month, lab
 * cases, notes, phone alerts and the language choice arrive with their own parts.
 */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { mayUseDentistApp } from "~/logic/access";
import { initialsOf } from "~/logic/card";
import { roleLabel, t } from "~/logic/strings";
import { ClockCard } from "~/ui/ClockCard";
import { MyLabCard } from "~/ui/MyLabCard";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Sheet } from "~/ui/Sheet";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

export default function Me() {
  const { session, lang, access, chooseClinic, signOut } = useSession();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<"clinic" | "out" | null>(null);
  if (session.phase !== "in") return null;

  const clinics = (access ?? []).filter((a) => mayUseDentistApp(a.role, a.staff)).sort((a, b) => a.clinicName.localeCompare(b.clinicName));
  const role = access?.find((a) => a.clinicId === session.clinicId)?.role ?? "Dentist";
  const canSwitch = session.canSwitch && clinics.length > 1;

  const row = (label: string, value: string, onPress: (() => void) | null, first: boolean, danger = false) => (
    <Press
      onPress={onPress ?? (() => {})}
      disabled={!onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, borderTopWidth: first ? 0 : 1, borderTopColor: "#EEF2F6" }}>
      <Txt weight={danger ? "600" : "400"} color={danger ? "#B91C1C" : "#0F172A"} style={{ flex: 1 }}>
        {label}
      </Txt>
      {value ? (
        <Txt size={14} color="#64748B" style={{ maxWidth: 200 }}>
          {value}
        </Txt>
      ) : null}
      <View style={{ opacity: onPress && !danger ? 1 : 0, transform: [{ scaleX: lang === "ar" ? -1 : 1 }] }}>
        <Icon name="chevronRight" size={16} color="#94A3B8" width={2.4} />
      </View>
    </Press>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView>
        <View style={{ paddingTop: Math.max(24, insets.top + 8), paddingHorizontal: 16, paddingBottom: 8, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
            <Txt m size={18} weight="700" color="#FACC15" center>
              {initialsOf(session.me.name)}
            </Txt>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt m size={20} weight="700">
              {session.me.name}
            </Txt>
            <Txt size={13} color="#64748B">
              {t("me.role", lang, { role: roleLabel(role, lang), clinic: session.clinicName })}
            </Txt>
          </View>
        </View>
        <View style={{ paddingTop: 8, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
          <ClockCard />
          <MyLabCard />
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 4, paddingHorizontal: 16 }, shadow.hairline]}>
            {row(t("me.clinic", lang), session.clinicName, canSwitch ? () => setSheet("clinic") : null, true)}
            {row(t("me.signOut", lang), "", () => setSheet("out"), false, true)}
          </View>
        </View>
      </ScrollView>

      <Sheet
        open={sheet === "clinic"}
        title={t("me.clinic", lang)}
        sub={clinics.length === 2 ? t("me.clinicSubTwo", lang) : t("me.clinicSub", lang, { count: clinics.length })}
        onClose={() => setSheet(null)}>
        {clinics.map((c) => {
          const on = c.clinicId === session.clinicId;
          return (
            <Press
              key={c.clinicId}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => {
                setSheet(null);
                if (!on) chooseClinic(c.clinicId);
              }}
              style={{ minHeight: 64, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: on ? "#FACC15" : "#E2E8F0", backgroundColor: on ? "#FFFBEB" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Txt weight="600">{c.clinicName}</Txt>
                <Txt size={13} color="#64748B">
                  {roleLabel(c.role, lang)}
                </Txt>
              </View>
              <View style={{ opacity: on ? 1 : 0 }}>
                <Icon name="tick" size={22} color="#7A5C00" width={2.6} />
              </View>
            </Press>
          );
        })}
      </Sheet>

      <Sheet open={sheet === "out"} title={t("me.signOutAsk", lang)} sub={t("me.signOutSub", lang)} onClose={() => setSheet(null)}>
        <Press onPress={signOut} style={{ height: 56, borderRadius: 16, backgroundColor: "#B91C1C", alignItems: "center", justifyContent: "center" }}>
          <Txt weight="600" color="#FFFFFF" center>
            {t("me.signOut", lang)}
          </Txt>
        </Press>
      </Sheet>
    </View>
  );
}
