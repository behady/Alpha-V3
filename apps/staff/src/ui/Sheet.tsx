/** A sheet that rises from the bottom — design/prototype/Me.dc.html: dimmed page, white panel, 24 radius on top. */
import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { t } from "~/logic/strings";

import { Press } from "./Press";
import { Txt } from "./Txt";

export function Sheet({ open, title, sub, onClose, children }: { open: boolean; title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  const { lang } = useSession();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end", direction: lang === "ar" ? "rtl" : "ltr" }}>
        <Pressable accessibilityLabel={t("me.close", lang)} onPress={onClose} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "rgba(17,19,24,0.44)" }} />
        <ScrollView
          style={{ flexGrow: 0, maxHeight: "92%", backgroundColor: "#FFFFFF", borderTopLeftRadius: 24, borderTopRightRadius: 24 }}
          contentContainerStyle={{ paddingTop: 24, paddingHorizontal: 16, paddingBottom: 24 + insets.bottom, gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Txt m size={20} weight="700">
              {title}
            </Txt>
            <Press onPress={onClose} style={{ height: 44, paddingHorizontal: 8, justifyContent: "center" }}>
              <Txt color="#475569">{t("me.close", lang)}</Txt>
            </Press>
          </View>
          {sub ? (
            <Txt size={14} lh={1.5} color="#64748B">
              {sub}
            </Txt>
          ) : null}
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}
