/**
 * The bottom bar — design/prototype/Main.dc.html <nav>: 76 tall, three equal tabs, the open one in
 * ink on a pale pill. When the phone has no signal, the prototype's dark-orange bar sits just above it.
 */
import { useNetInfo } from "@react-native-community/netinfo";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useMyClock } from "~/data/MyClockProvider";
import { useSession } from "~/data/SessionProvider";
import { t, type StringKey } from "~/logic/strings";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { useSheetOpen } from "./Toast";
import { Txt } from "./Txt";

const TABS: Record<string, { label: StringKey; icon: "calendar" | "search" | "person" }> = {
  index: { label: "tab.today", icon: "calendar" },
  patients: { label: "tab.patients", icon: "search" },
  me: { label: "tab.me", icon: "person" },
};

type BarProps = {
  state: { index: number; routes: Array<{ key: string; name: string }> };
  navigateToTab: (routeKey: string) => void;
};

export function TabBar({ state, navigateToTab }: BarProps) {
  const { lang } = useSession();
  const insets = useSafeAreaInsets();
  const net = useNetInfo();
  const clock = useMyClock();
  // The prototype's sheets cover the whole phone, the bottom bar included.
  const covered = useSheetOpen();
  if (covered) return null;
  return (
    <View>
      {net.isConnected === false ? (
        <View
          accessibilityRole="alert"
          style={{ position: "absolute", left: 12, right: 12, bottom: 76 + insets.bottom + 8, minHeight: 48, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: "#7C2D12", flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Icon name="noSignal" size={18} color="#FFF7ED" width={2.2} />
          <Txt size={14} lh={1.35} color="#FFF7ED" style={{ flex: 1 }}>
            {t("offline.bar", lang)}
          </Txt>
        </View>
      ) : null}
      <View style={{ height: 77 + insets.bottom, paddingBottom: insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", flexDirection: "row" }}>
        {state.routes.map((route, i) => {
          const tab = TABS[route.name];
          if (!tab) return null;
          const on = state.index === i;
          const ink = on ? "#0F172A" : "#64748B";
          return (
            <Press
              key={route.key}
              onPress={() => navigateToTab(route.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 4 }}>
              <View style={{ width: 56, height: 32, borderRadius: 16, backgroundColor: on ? "#EEF2F6" : "transparent", alignItems: "center", justifyContent: "center" }}>
                <Icon name={tab.icon} size={20} color={ink} />
                {/* Not clocked in yet on a working day: the prototype's orange dot. */}
                {route.name === "me" && clock.dot ? (
                  <View style={{ position: "absolute", top: 2, right: 12, width: 14, height: 14, borderRadius: 7, backgroundColor: "#F59E0B", borderWidth: 2, borderColor: "#FFFFFF" }} />
                ) : null}
              </View>
              <Txt size={13} weight="600" color={ink} center>
                {t(tab.label, lang)}
              </Txt>
            </Press>
          );
        })}
      </View>
    </View>
  );
}
