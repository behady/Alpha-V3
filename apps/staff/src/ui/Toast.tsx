/**
 * The black message bar — design/prototype/Main.dc.html "toast": yellow tick, one sentence, gone
 * after 2.8 s. It sits just above the bottom bar, or at the top while a sheet covers the bottom.
 */
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "./Icon";
import { Txt } from "./Txt";

type Listener = () => void;
let current: { text: string; id: number } | null = null;
let sheets = 0;
const listeners = new Set<Listener>();
const tell = () => listeners.forEach((l) => l());

/** Show one sentence; a newer one replaces it. */
export function say(text: string) {
  if (!text) return;
  current = { text, id: (current?.id ?? 0) + 1 };
  tell();
}

/** A sheet tells the bar it is open, so the bar moves out of its way. */
export function sheetShown(open: boolean) {
  sheets = Math.max(0, sheets + (open ? 1 : -1));
  tell();
}

export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [, redraw] = useState(0);
  useEffect(() => {
    const listener = () => redraw((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  const shownId = current?.id;
  useEffect(() => {
    if (!shownId) return;
    const timer = setTimeout(() => {
      if (current?.id === shownId) {
        current = null;
        tell();
      }
    }, 2800);
    return () => clearTimeout(timer);
  }, [shownId]);

  if (!current) return null;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      pointerEvents="none"
      style={[
        { position: "absolute", left: 16, right: 16, zIndex: 40, backgroundColor: "#111318", borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12 },
        sheets > 0 ? { top: 16 + insets.top } : { bottom: 92 + insets.bottom },
      ]}>
      <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center" }}>
        <Icon name="tick" size={16} color="#1A1206" width={3} />
      </View>
      <Txt color="#F5F6F8" style={{ flex: 1 }}>
        {current.text}
      </Txt>
    </View>
  );
}
