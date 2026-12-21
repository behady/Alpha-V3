/**
 * The frame of every screen before Today (sign-in, the clinic choice, "this app is for dentists"):
 * the page colour, the prototype's 56 / 24 / 24 padding, and the logo row on top.
 */
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { t } from "~/logic/strings";
import { colors } from "~/theme";
import { APP } from "~/variant";

import { Txt } from "./Txt";

export function AuthShell({ children }: { children: ReactNode }) {
  const { lang } = useSession();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.page }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          // The prototype's 56 px includes the phone's status bar; a taller bar pushes the logo down, never under it.
          paddingTop: Math.max(56, insets.top + 24),
          paddingHorizontal: 24,
          paddingBottom: 24 + insets.bottom,
          gap: 20,
        }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: colors.slab, alignItems: "center", justifyContent: "center" }}>
            <Txt m size={24} weight="700" color={colors.accent} center>
              A
            </Txt>
          </View>
          <View style={{ gap: 2 }}>
            <Txt m size={20} weight="700">
              {t("brand.name", lang)}
            </Txt>
            <View style={{ alignSelf: "flex-start", height: 24, paddingHorizontal: 10, borderRadius: 999, backgroundColor: colors.accentChip, justifyContent: "center" }}>
              <Txt size={13} weight="600" color={colors.accentInk}>
                {t(APP === "desk" ? "brand.desk" : "brand.dentist", lang)}
              </Txt>
            </View>
          </View>
        </View>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
