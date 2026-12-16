/** Photos & x-rays — design/prototype/Profile.dc.html: three across, newest first, under the two camera buttons. */
import { Image } from "expo-image";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { dayTitle, type FileMedia } from "~/logic/file";
import { t } from "~/logic/strings";

import { Press } from "../Press";
import { Icon } from "../Icon";
import { Txt } from "../Txt";
import { Say } from "./Bits";

/** `onTake`: left out for a login that may not add to a patient's file. `busy`: a picture is on its way up. */
export function PhotosTab({ media, today, onOpen, onTake, busy }: { media: FileMedia[]; today: string; onOpen: (m: FileMedia) => void; onTake?: (kind: "photo" | "xray") => void; busy?: boolean }) {
  const { lang } = useSession();
  return (
    <View style={{ gap: 12 }}>
      {onTake ? (
        <>
          <View style={{ flexDirection: "row", gap: 8, opacity: busy ? 0.5 : 1 }}>
            <Press onPress={() => onTake("photo")} disabled={busy} style={{ flex: 1, height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
              <Icon name="camera" size={20} color="#1A1206" />
              <Txt weight="600" color="#1A1206">
                {t("file.takePhoto", lang)}
              </Txt>
            </Press>
            <Press onPress={() => onTake("xray")} disabled={busy} style={{ flex: 1, height: 56, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
              <Icon name="xray" size={20} />
              <Txt weight="600">{t("file.xrayPhoto", lang)}</Txt>
            </Press>
          </View>
          <Txt size={13} color="#64748B" lh={1.5} style={{ paddingHorizontal: 4 }}>
            {busy ? t("file.photoBusy", lang) : t("file.photoHint", lang)}
          </Txt>
        </>
      ) : null}
      {media.length ? <Grid media={media} today={today} onOpen={onOpen} /> : <Say text={t("file.noMedia", lang)} />}
    </View>
  );
}

function Grid({ media, today, onOpen }: { media: FileMedia[]; today: string; onOpen: (m: FileMedia) => void }) {
  const { lang } = useSession();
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
