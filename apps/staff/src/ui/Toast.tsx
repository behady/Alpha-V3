/**
 * The black message bar — design/prototype/Main.dc.html "toast": yellow tick, one sentence, gone
 * after 2.8 s. It sits just above the bottom bar, or at the top while a sheet covers the bottom.
 */
import { useEffect, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "./Icon";
import { Txt } from "./Txt";

/**
 * What the bar shows, as one value that is replaced, never changed in place: the screen reads it
 * through React's own store hook, so a new sentence — or none — always redraws the bar.
 */
type Shown = { text: string; id: number; top: boolean };
let shown: Shown | null = null;
let lastId = 0;
let sheets = 0;
const listeners = new Set<() => void>();
const set = (next: Shown | null) => {
  shown = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const read = () => shown;

/** Show one sentence; a newer one replaces it. */
export function say(text: string) {
  if (!text) return;
  lastId += 1;
  set({ text, id: lastId, top: sheets > 0 });
}

const sheetListeners = new Set<() => void>();
const subscribeSheets = (l: () => void) => {
  sheetListeners.add(l);
  return () => {
    sheetListeners.delete(l);
  };
};
const anySheet = () => sheets > 0;

/** A sheet tells the bar it is open, so the bar moves out of its way. */
export function sheetShown(open: boolean) {
  sheets = Math.max(0, sheets + (open ? 1 : -1));
  sheetListeners.forEach((l) => l());
  if (shown && shown.top !== sheets > 0) set({ ...shown, top: sheets > 0 });
}

/**
 * True while any sheet is open. The bottom bar steps aside then, so a sheet covers the whole
 * screen as it does in the prototype.
 */
export function useSheetOpen(): boolean {
  return useSyncExternalStore(subscribeSheets, anySheet, anySheet);
}

export function ToastHost() {
  const insets = useSafeAreaInsets();
  const current = useSyncExternalStore(subscribe, read, read);
  const shownId = current?.id ?? 0;
  useEffect(() => {
    if (!shownId) return;
    const timer = setTimeout(() => {
      if (shown?.id === shownId) set(null);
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
        current.top ? { top: 16 + insets.top } : { bottom: 92 + insets.bottom },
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
