/**
 * The patient file's small movements — design/prototype/Profile.dc.html, each with its own switch
 * on "Me · Chart animations": the medical alert's heartbeat, visits dropping in one after the
 * other, the chart filling in tooth by tooth, the x-ray's scanner light, the plan's progress ring,
 * the new patient's wave, the birthday cake, and the glow on a treatment just saved.
 */
import { type ReactNode } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Rect, Stop, type CircleProps } from "react-native-svg";

import { frames, useMoves, useRun } from "../Motion";
import { Txt } from "../Txt";

/** The prototype's entrance curve, cubic-bezier(.2,.8,.2,1). */
const SOFT = Easing.bezier(0.2, 0.8, 0.2, 1);
const OUT = Easing.out(Easing.ease);

/** pfBeat, once: the red card swells a hair, a red ring spreads and fades, and its icon jumps. */
export function AlertBeat({ icon, children, style }: { icon: ReactNode; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const on = useMoves("file:alert");
  const v = useRun(1000, on, { once: true, delay: 350, rest: 1, ease: OUT });
  return (
    <Animated.View style={{ transform: [{ scale: frames(v, [[0, 1], [0.3, 1.025], [0.65, 1], [1, 1]], Easing.linear) }] }}>
      {on ? (
        <Animated.View
          pointerEvents="none"
          style={{ position: "absolute", top: -12, bottom: -12, left: -12, right: -12, borderRadius: 28, borderWidth: 12, borderColor: "#DC2626", opacity: frames(v, [[0, 0], [0.3, 0.18], [0.65, 0], [1, 0]], Easing.linear), transform: [{ scale: frames(v, [[0, 0.93], [0.3, 0.965], [0.65, 1], [1, 1]], Easing.linear) }] }}
        />
      ) : null}
      <Animated.View accessibilityRole="alert" style={style}>
        <Animated.View style={{ marginTop: 1, transform: [{ scale: frames(v, [[0, 1], [0.3, 1.3], [1, 1]], Easing.linear) }] }}>{icon}</Animated.View>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

/** pfWave: the hand waves twice (1.8 s each, after 0.4 s), turning about its wrist. */
export function Wave({ label }: { label: string }) {
  const on = useMoves("file:wave");
  const v = useRun(3600, on, { once: true, delay: 400, rest: 1 });
  const one: Array<[number, string]> = [[0, "0deg"], [0.1, "18deg"], [0.2, "-10deg"], [0.3, "18deg"], [0.4, "-10deg"], [0.6, "0deg"], [1, "0deg"]];
  const twice = [...one.map(([t, d]) => [t / 2, d] as [number, string]), ...one.slice(1).map(([t, d]) => [0.5 + t / 2, d] as [number, string])];
  return (
    <Animated.View accessible accessibilityLabel={label} style={{ transformOrigin: "70% 80%", transform: [{ rotate: frames(v, twice) }] }}>
      <Txt size={20}>👋</Txt>
    </Animated.View>
  );
}

/** pfCake: the cake hops three times (0.6 s each, after 0.4 s). */
export function Cake({ label }: { label: string }) {
  const on = useMoves("file:cake");
  const v = useRun(1800, on, { once: true, delay: 400, rest: 1 });
  const hops: Array<[number, number]> = [[0, 0], [1 / 6, -5], [2 / 6, 0], [3 / 6, -5], [4 / 6, 0], [5 / 6, -5], [1, 0]];
  return (
    <Animated.View accessible accessibilityLabel={label} style={{ transform: [{ translateY: frames(v, hops) }] }}>
      <Txt size={20}>🎂</Txt>
    </Animated.View>
  );
}

/** pfDrop: one visit of the list drops in, 0.12 s after the one above it. `still` while the list is being searched. */
export function VisitDrop({ index, still, children, style }: { index: number; still?: boolean; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const on = useMoves("file:visits") && !still;
  const v = useRun(450, on, { once: true, delay: Math.min(index, 8) * 120, rest: 1, ease: SOFT });
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }] }]}>{children}</Animated.View>;
}

/** pfLine: the timeline's line grows down from its dot, a quarter second after its visit. */
export function VisitLine({ index, still, style }: { index: number; still?: boolean; style?: StyleProp<ViewStyle> }) {
  const on = useMoves("file:visits") && !still;
  const v = useRun(500, on, { once: true, delay: 250 + Math.min(index, 8) * 120, rest: 1, ease: OUT });
  return <Animated.View style={[style, { transformOrigin: "top", transform: [{ scaleY: v }] }]} />;
}

/** pfTooth: one tooth of the chart appears, 0.05 s after the one before it in its half. */
export function ToothIn({ index, on, children, style }: { index: number; on: boolean; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const moves = useMoves("file:chart") && on;
  const v = useRun(350, moves, { once: true, delay: (index + 1) * 50, rest: 1, ease: OUT });
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }]}>{children}</Animated.View>;
}

/** pfGrow + pfScan: an x-ray opens growing from small, and a band of light runs down it once. */
export function XrayIn({ xray, children, style }: { xray: boolean; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const on = useMoves("file:xray");
  const grow = useRun(400, on, { once: true, rest: 1, ease: SOFT });
  const scan = useRun(1400, on && xray, { once: true, delay: 250, rest: 1 });
  return (
    <Animated.View style={[style, { opacity: grow.interpolate({ inputRange: [0, 1], outputRange: [0.2, 1] }), transform: [{ scale: grow.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) }] }]}>
      {children}
      {on && xray ? (
        <Animated.View
          pointerEvents="none"
          style={{ position: "absolute", left: 0, right: 0, top: 0, height: 70, opacity: frames(scan, [[0, 1], [0.95, 1], [1, 0]], Easing.linear), transform: [{ translateY: frames(scan, [[0, -70], [1, 560]]) }] }}>
          <Svg width="100%" height={70} preserveAspectRatio="none" viewBox="0 0 10 70">
            <Defs>
              <LinearGradient id="scan" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#7DD3FC" stopOpacity={0} />
                <Stop offset="0.75" stopColor="#7DD3FC" stopOpacity={0.35} />
                <Stop offset="1" stopColor="#E0F2FE" stopOpacity={0.95} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={10} height={70} fill="url(#scan)" />
          </Svg>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const BareCircle = ({ collapsable: _phoneOnly, ...rest }: CircleProps & { collapsable?: boolean }) => <Circle {...rest} />;
const MovingCircle = Animated.createAnimatedComponent(BareCircle);
const ROUND = 113.1;

/** pfRing: the plan's progress ring; its green arc runs from empty to its share (1.2 s, after 0.2 s). */
export function ProgressRing({ share, pct, label }: { share: number; pct: string; label: string }) {
  const on = useMoves("file:ring");
  const v = useRun(1200, on, { once: true, delay: 200, rest: 1, js: true, ease: SOFT });
  const end = ROUND * (1 - Math.max(0, Math.min(1, share)));
  return (
    <Animated.View accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: 52, height: 52, alignItems: "center", justifyContent: "center" }}>
      <Svg width={52} height={52} viewBox="0 0 48 48" style={{ position: "absolute" }}>
        <Circle cx={24} cy={24} r={18} fill="none" stroke="#EEF2F6" strokeWidth={6} />
        <MovingCircle cx={24} cy={24} r={18} fill="none" stroke="#16A34A" strokeWidth={6} strokeLinecap="round" strokeDasharray={`${ROUND}`} strokeDashoffset={v.interpolate({ inputRange: [0, 1], outputRange: [ROUND, end] })} transform="rotate(-90 24 24)" />
      </Svg>
      <Txt m size={12} weight="700">
        {pct}
      </Txt>
    </Animated.View>
  );
}

/** pfFresh: a treatment just saved glows yellow once (1.6 s, after 0.3 s). */
export function Fresh({ on: fresh, children, style }: { on: boolean; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const on = useMoves("file:saved") && fresh;
  const v = useRun(1600, on, { once: true, delay: 300, rest: 1, ease: OUT });
  return (
    <Animated.View style={style}>
      {on ? <Animated.View pointerEvents="none" style={{ position: "absolute", top: -4, bottom: -4, left: -8, right: -8, borderRadius: 12, backgroundColor: "#FACC15", opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }) }} /> : null}
      {children}
    </Animated.View>
  );
}
