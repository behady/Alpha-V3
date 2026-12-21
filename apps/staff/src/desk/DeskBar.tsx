/**
 * The desk's bottom bar — design/desk-prototype/Main.dc.html <nav>: 76 tall, white, a row of 74-wide
 * pages that scrolls sideways, the open one in ink on a pale pill, a white fade on the far edge.
 * Only the pages this person may open are in it (src/logic/desk/pages.ts).
 */
import { useNetInfo } from "@react-native-community/netinfo";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useSession } from "~/data/SessionProvider";
import { deskPages, pageLabel } from "~/logic/desk/pages";
import { t } from "~/logic/strings";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { useSheetOpen } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { PathIcon } from "./PathIcon";

type BarProps = {
  state: { index: number; routes: Array<{ key: string; name: string }> };
  navigateToTab: (routeKey: string) => void;
};

export function DeskBar({ state, navigateToTab }: BarProps) {
  const { lang, role, permissions } = useSession();
  const insets = useSafeAreaInsets();
  const net = useNetInfo();
  const covered = useSheetOpen();
  if (covered) return null;
  const open = state.routes[state.index]?.name;
  const pages = deskPages(role, permissions);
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
      <View accessibilityLabel={lang === "ar" ? "الصفحات" : "Pages"} style={{ height: 77 + insets.bottom, paddingBottom: insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0" }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 6, flexGrow: 1, justifyContent: "center" }}>
          {pages.map((p) => {
            const route = state.routes.find((r) => r.name === p.id);
            if (!route) return null;
            const on = open === p.id;
            const ink = on ? "#0F172A" : "#64748B";
            return (
              <Press
                key={p.id}
                onPress={() => navigateToTab(route.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                style={{ width: 74, height: 76, alignItems: "center", justifyContent: "center", gap: 4 }}>
                <View style={{ width: 52, height: 32, borderRadius: 16, backgroundColor: on ? "#EEF2F6" : "transparent", alignItems: "center", justifyContent: "center" }}>
                  <PathIcon d={p.icon} size={20} color={ink} />
                </View>
                <Txt size={12} weight="600" color={ink} center numberOfLines={1}>
                  {pageLabel(p, lang)}
                </Txt>
              </Press>
            );
          })}
        </ScrollView>
        {/* The prototype's fade on the far edge says "there is more this way". */}
        <View pointerEvents="none" style={{ position: "absolute", top: 0, height: 76, width: 32, end: 0 }}>
          <Svg width={32} height={76}>
            <Defs>
              <LinearGradient id="fade" x1={lang === "ar" ? "1" : "0"} y1="0" x2={lang === "ar" ? "0" : "1"} y2="0">
                <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0} />
                <Stop offset="1" stopColor="#FFFFFF" stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={32} height={76} fill="url(#fade)" />
          </Svg>
        </View>
      </View>
    </View>
  );
}
