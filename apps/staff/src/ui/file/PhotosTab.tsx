/** Photos & x-rays — design/prototype/Profile.dc.html: three across, newest first. Taking a picture arrives with the procedure note. */
import { Image } from "expo-image";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { dayTitle, type FileMedia } from "~/logic/file";
import { t } from "~/logic/strings";

import { Press } from "../Press";
import { Txt } from "../Txt";
import { Say } from "./Bits";

export function PhotosTab({ media, today, onOpen }: { media: FileMedia[]; today: string; onOpen: (m: FileMedia) => void }) {
  const { lang } = useSession();
  if (!media.length) return <Say text={t("file.noMedia", lang)} />;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {media.map((m) => (
        // Three across with two 8 px gaps: a third of the row, less a third of the gaps.
        <Press key={m.id} onPress={() => onOpen(m)} accessibilityLabel={m.label} style={{ width: "31.6%", flexGrow: 1, maxWidth: "32.2%", gap: 6 }}>
          <View style={{ width: "100%", aspectRatio: 1, borderRadius: 16, overflow: "hidden", backgroundColor: m.kind === "xray" ? "#0B1220" : "#F1F5F9" }}>
            <Image source={{ uri: m.url }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
          </View>
          <Txt size={13} weight="600" lh={1.3} numberOfLines={2}>
            {m.label}
          </Txt>
          <Txt size={13} color="#64748B" style={{ marginTop: -4 }}>
            {dayTitle(m.ymd, today, lang)}
          </Txt>
        </Press>
      ))}
    </View>
  );
}
