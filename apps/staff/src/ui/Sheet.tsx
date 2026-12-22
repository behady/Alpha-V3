/**
 * A sheet that rises from the bottom — design/prototype/Me.dc.html: dimmed page, white panel, 24 radius
 * on top. It lives INSIDE the screen, as in the prototype: the bottom bar stays in sight under it.
 * The screen's root must be `flex: 1` and this must be its last child.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, BackHandler, Easing, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { t } from "~/logic/strings";

import { Press } from "./Press";
import { sheetShown } from "./Toast";
import { Txt } from "./Txt";

export function Sheet({
  open,
  title,
  sub,
  onClose,
  children,
  closeLabel,
  gap = 10,
  head,
}: {
  open: boolean;
  title: string;
  sub?: string;
  onClose: () => void;
  children: ReactNode;
  /** The word on the top-right button; "Close" unless the sheet holds something typed ("Cancel"). */
  closeLabel?: string;
  /** Me's sheets sit 10 apart, Today's 16 (each as its prototype has it). */
  gap?: number;
  /** In place of the title: the follow-up note sheet opens with a coloured chip. */
  head?: ReactNode;
}) {
  const { lang } = useSession();
  const insets = useSafeAreaInsets();
  const rise = useRef(new Animated.Value(0)).current;
  // The caller's onClose is a new function on every render; opening must not restart for that.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  // The message bar moves to the top while a sheet covers the bottom of the screen.
  useEffect(() => {
    if (!open) return;
    sheetShown(true);
    return () => sheetShown(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    rise.setValue(0);
    // Prototype: opacity 0 → 1 and 8 px up, .35s ease-out.
    Animated.timing(rise, { toValue: 1, duration: 350, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
    // Android's back button closes the sheet instead of leaving the app.
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      close.current();
      return true;
    });
    return () => back.remove();
  }, [open, rise]);

  if (!open) return null;
  return (
    // A sheet with a text box rises with the keyboard instead of hiding under it.
    <KeyboardAvoidingView
      accessibilityViewIsModal
      behavior={Platform.OS === "web" ? undefined : "padding"}
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 20, justifyContent: "flex-end" }}>
      <Pressable accessibilityLabel={t("me.close", lang)} onPress={onClose} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "rgba(17,19,24,0.44)" }} />
      <Animated.View style={{ maxHeight: "92%", opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }}>
        <ScrollView
          style={{ flexGrow: 0, backgroundColor: "#FFFFFF", borderTopLeftRadius: 24, borderTopRightRadius: 24 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingTop: 24, paddingHorizontal: 16, paddingBottom: 24 + insets.bottom, gap }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            {head ?? (
              <Txt m size={20} weight="700">
                {title}
              </Txt>
            )}
            <Press onPress={onClose} style={{ height: 44, paddingHorizontal: 8, justifyContent: "center" }}>
              <Txt color="#475569">{closeLabel ?? t("me.close", lang)}</Txt>
            </Press>
          </View>
          {sub ? (
            <Txt size={14} lh={1.5} color="#64748B">
              {sub}
            </Txt>
          ) : null}
          {children}
        </ScrollView>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}
