/**
 * "A new version is ready" — a small card above the bottom bar with Update and Later. It never
 * blocks the work: only the main pages (the ones with the bottom bar) show it, so it can sit on no
 * page's own button; it steps aside while a sheet is open, and Later puts it away for a day.
 */
import { useSegments } from "expo-router";
import { Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { useUpdate } from "~/data/useUpdate";
import { downloadPage } from "~/logic/update";
import { colors, shadow } from "~/theme";
import { APP } from "~/variant";

import { Press } from "./Press";
import { say, useSheetOpen } from "./Toast";
import { Txt } from "./Txt";

export function UpdateBar() {
  const { code, later } = useUpdate();
  const { session, lang } = useSession();
  const page = useSegments()[0] as string | undefined;
  const sheet = useSheetOpen();
  const insets = useSafeAreaInsets();
  const main = session.phase === "in" && (page === "(tabs)" || page === "(pages)");
  if (!code || sheet || !main) return null;
  const a = lang === "ar";
  const open = () =>
    Linking.openURL(downloadPage(APP, lang)).catch(() => say(a ? "مقدرناش نفتح صفحة التحميل" : "Could not open the download page"));
  return (
    <View
      accessibilityRole="alert"
      style={[
        { position: "absolute", left: 16, right: 16, bottom: 92 + insets.bottom, zIndex: 30, backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 12 },
        shadow.hero,
      ]}>
      <View style={{ gap: 2 }}>
        <Txt size={16} weight="700">
          {a ? "فيه نسخة جديدة من التطبيق" : "A new version is ready"}
        </Txt>
        <Txt size={14} color={colors.body}>
          {a ? "حمّلها وثبّتها فوق القديمة. مش هتدخل من جديد." : "Download it and install it over this one. You stay signed in."}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Press accessibilityLabel={a ? "تحديث" : "Update"} onPress={open} style={{ flex: 1, height: 48, borderRadius: 16, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" }}>
          <Txt weight="700" color={colors.onAccent}>
            {a ? "تحديث" : "Update"}
          </Txt>
        </Press>
        <Press accessibilityLabel={a ? "بعدين" : "Later"} onPress={later} style={{ height: 48, paddingHorizontal: 20, borderRadius: 16, backgroundColor: colors.chip, alignItems: "center", justifyContent: "center" }}>
          <Txt weight="600">{a ? "بعدين" : "Later"}</Txt>
        </Press>
      </View>
    </View>
  );
}
