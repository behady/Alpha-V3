/**
 * Movement, the prototype's keyframes as they are written there: one value runs 0 → 1 again and
 * again and each moving thing reads its own keyframes off it. Everything asks `useMoves` first, so
 * the "Moving drawings" switches and the phone's "reduce motion" hold everywhere.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, type StyleProp, type ViewStyle } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { moves } from "~/logic/motion";

const PhoneReduces = createContext(false);

/** Watches the phone's own "reduce motion" setting once, for the whole app. */
export function MotionGate({ children }: { children: ReactNode }) {
  const [reduces, setReduces] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => live && setReduces(!!v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => setReduces(!!v));
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return <PhoneReduces.Provider value={reduces}>{children}</PhoneReduces.Provider>;
}

/** Does this drawing move? `id` names its switch ("tooth:rct", "file:cake"); none = the main switch only. */
export function useMoves(id = ""): boolean {
  const { motion } = useSession();
  return moves(motion, id, useContext(PhoneReduces));
}

const native = Platform.OS !== "web";
export const EASE = Easing.inOut(Easing.ease);

/**
 * A value that runs 0 → 1 in `ms`, again and again (or once), while `on`. Off, it rests at `rest`
 * (0 = the first keyframe, 1 = the last), so a still drawing is the prototype's still drawing.
 */
export function useRun(ms: number, on: boolean, opts: { delay?: number; once?: boolean; rest?: number; js?: boolean; ease?: (t: number) => number } = {}): Animated.Value {
  const { delay = 0, once = false, rest = 0, js = false } = opts;
  const [v] = useState(() => new Animated.Value(on ? 0 : rest));
  // The curve a thing moves on never changes; held from the first draw, so a caller that writes its
  // curve in place (a new function every draw) cannot restart the movement by being drawn again.
  const [ease] = useState(() => opts.ease ?? Easing.linear);
  useEffect(() => {
    if (!on) {
      v.setValue(rest);
      return;
    }
    v.setValue(0);
    const step = Animated.timing(v, { toValue: 1, duration: ms, delay: once ? delay : 0, easing: ease, useNativeDriver: native && !js });
    const run = once ? step : Animated.loop(step);
    const wait = !once && delay ? setTimeout(() => run.start(), delay) : null;
    if (!wait) run.start();
    return () => {
      if (wait) clearTimeout(wait);
      run.stop();
    };
  }, [v, ms, on, delay, once, rest, js, ease]);
  return v;
}

type Frames = Array<[number, number | string]>;
/** CSS keyframes as an interpolation: [[0, "0deg"], [0.44, "-52deg"], …]; each step eases as CSS does. */
export function frames(v: Animated.Value, list: Frames, ease: (t: number) => number = EASE) {
  return v.interpolate({ inputRange: list.map((f) => f[0]), outputRange: list.map((f) => f[1]) as unknown as number[], easing: ease });
}

/** Fades and rises in once (the prototype's pfIn / meIn / siIn / rise / pfDrop / ddIn). Still when motion is off. */
export function Enter({ children, dy = 8, ms = 350, delay = 0, style }: { children: ReactNode; dy?: number; ms?: number; delay?: number; style?: StyleProp<ViewStyle> }) {
  const on = useMoves();
  const v = useRun(ms, on, { once: true, delay, rest: 1, ease: Easing.out(Easing.ease) });
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [dy, 0] }) }] }]}>{children}</Animated.View>;
}

/** Pops in once: small, a little too big, then its size (pfPop). */
export function Pop({ children, ms = 500, delay = 0, id = "", style }: { children: ReactNode; ms?: number; delay?: number; id?: string; style?: StyleProp<ViewStyle> }) {
  const on = useMoves(id);
  const v = useRun(ms, on, { once: true, delay, rest: 1 });
  return <Animated.View style={[style, { opacity: frames(v, [[0, 0], [0.6, 1], [1, 1]]), transform: [{ scale: frames(v, [[0, 0.3], [0.6, 1.12], [1, 1]]) }] }]}>{children}</Animated.View>;
}

/** The AI's ✦, growing and turning a little (pfSpark, 0.9 s). */
export function Spark({ size = 18, color = "#5B21B6" }: { size?: number; color?: string }) {
  const on = useMoves();
  const v = useRun(900, on);
  return (
    <Animated.Text style={{ fontSize: size, lineHeight: size + 4, color, transform: [{ scale: frames(v, [[0, 1], [0.5, 1.35], [1, 1]]) }, { rotate: frames(v, [[0, "0deg"], [0.5, "20deg"], [1, "0deg"]]) }] }}>
      ✦
    </Animated.Text>
  );
}

/** A soft ring that grows and fades around its child, `times` times or for ever (mePulse green, pfGlow yellow). */
export function Ring({ color, reach = 8, ms = 1800, times = 0, radius = 999, id = "", children, style }: { color: string; reach?: number; ms?: number; times?: number; radius?: number; id?: string; children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const on = useMoves(id);
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on) return;
    v.setValue(0);
    const run = Animated.loop(Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.out(Easing.ease), useNativeDriver: native }), times ? { iterations: times } : undefined);
    run.start();
    return () => run.stop();
  }, [v, on, ms, times]);
  return (
    <Animated.View style={style}>
      {on ? (
        <Animated.View
          pointerEvents="none"
          style={{ position: "absolute", top: -reach, bottom: -reach, left: -reach, right: -reach, borderRadius: radius + reach, borderWidth: reach, borderColor: color, opacity: frames(v, [[0, 0.45], [1, 0]], Easing.linear), transform: [{ scale: frames(v, [[0, 0.82], [1, 1]], Easing.linear) }] }}
        />
      ) : null}
      {children}
    </Animated.View>
  );
}
