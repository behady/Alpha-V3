/** One picture, full screen on black — design/prototype/Profile.dc.html. */
import { Image } from "expo-image";
import { useEffect } from "react";
import { BackHandler, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { dayTitle, type FileMedia } from "~/logic/file";
import { t } from "~/logic/strings";

import { Icon } from "../Icon";
import { XrayIn } from "./FileMotion";
import { Press } from "../Press";
import { Txt } from "../Txt";

export function Viewer({ media, at, today, onAt, onClose }: { media: FileMedia[]; at: number; today: string; onAt: (i: number) => void; onClose: () => void }) {
  const { lang } = useSession();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);
  const m = media[at];
  if (!m) return null;
  const many = media.length > 1;
  const round = { borderRadius: 999, backgroundColor: "rgba(245,246,248,0.12)", alignItems: "center", justifyContent: "center" } as const;
  return (
    <View accessibilityViewIsModal style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 30, backgroundColor: "#0B0D12" }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: insets.top + 24, paddingHorizontal: 16, paddingBottom: 8 }}>
        <Press onPress={onClose} accessibilityLabel={t("file.viewClose", lang)} style={[round, { width: 44, height: 44 }]}>
          <Icon name="x" size={20} color="#F5F6F8" width={2.4} />
        </Press>
        <Txt size={13} weight="600" color="rgba(245,246,248,0.7)">
          {t("file.viewCount", lang, { at: at + 1, all: media.length })}
        </Txt>
      </View>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16 }}>
        {/* Another picture is another opening: it grows in again, and an x-ray is scanned again. */}
        <XrayIn key={m.id} xray={m.kind === "xray"} style={{ width: "100%", maxWidth: 420, flex: 1, maxHeight: 560, borderRadius: 24, overflow: "hidden", backgroundColor: m.kind === "xray" ? "#0B1220" : "#111318" }}>
          <Image source={{ uri: m.url }} style={{ width: "100%", height: "100%" }} contentFit="contain" />
        </XrayIn>
      </View>
      <View style={{ paddingTop: 8, paddingHorizontal: 24, paddingBottom: 16, gap: 4 }}>
        <Txt weight="600" center color="#F5F6F8">
          {m.label}
        </Txt>
        <Txt size={13} center color="rgba(245,246,248,0.7)">
          {dayTitle(m.ymd, today, lang)}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 16, paddingHorizontal: 16, paddingBottom: 32 + insets.bottom, direction: "ltr" }}>
        <Press onPress={() => onAt((at - 1 + media.length) % media.length)} disabled={!many} accessibilityLabel={t("file.viewPrev", lang)} style={[round, { width: 56, height: 56, opacity: many ? 1 : 0.35 }]}>
          <Icon name="chevronLeft" size={22} color="#F5F6F8" width={2.4} />
        </Press>
        <Press onPress={() => onAt((at + 1) % media.length)} disabled={!many} accessibilityLabel={t("file.viewNext", lang)} style={[round, { width: 56, height: 56, opacity: many ? 1 : 0.35 }]}>
          <Icon name="chevronRight" size={22} color="#F5F6F8" width={2.4} />
        </Press>
      </View>
    </View>
  );
}
