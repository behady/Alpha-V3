/**
 * The drawings on the big patient card, copied point for point from design/prototype/Main.dc.html
 * (the 358 × 172 scenes), with their small movements: the clock's hand, the sip of coffee, the
 * tapping foot, the lamp's glow, the walk to the desk. Each moving part is its own layer over the
 * still drawing, turning about the same point the prototype turns it about. With "Moving drawings"
 * off (or the phone set to reduce motion) every layer rests where the prototype draws it still.
 */
import { useState, type ReactNode } from "react";
import { Animated, Easing, View } from "react-native";
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Rect } from "react-native-svg";

import type { Stage } from "~/logic/today";

import { EASE, frames, useMoves, useRun } from "./Motion";

const INK = "#111318";
const PAPER = "#F5F6F8";
const YELLOW = "#FACC15";
const W = 358;
const H = 172;

/** One layer of the scene: the same 358 × 172 sheet, so every point is where the prototype puts it. */
function Sheet({ children, ink = INK, style }: { children: ReactNode; ink?: string; style?: object }) {
  return (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, width: W, height: H }, style]}>
      <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <G fill="none" stroke={ink} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
          {children}
        </G>
      </Svg>
    </Animated.View>
  );
}
/** A layer that turns about a point of the sheet. */
const about = (x: number, y: number, rotate: Animated.AnimatedInterpolation<string | number>) => ({ transformOrigin: `${x}px ${y}px`, transform: [{ rotate }] });
const turn = (v: Animated.Value, list: Array<[number, string]>, ease = EASE) => frames(v, list, ease);

const Floor = () => <Line x1={16} y1={156} x2={342} y2={156} opacity={0.2} />;
const Seat = () => <Path d="M146 76 L150 122 L214 122 M156 122 L156 156 M208 122 L208 156" />;

/** The wall clock; its hand goes round once in `ms`. */
function Clock({ ms, on, ink }: { ms: number; on: boolean; ink?: string }) {
  const v = useRun(ms, on);
  return (
    <>
      <Sheet ink={ink}>
        <Circle cx={64} cy={70} r={20} />
        <Line x1={64} y1={70} x2={64} y2={59} />
      </Sheet>
      <Sheet ink={ink} style={about(64, 70, turn(v, [[0, "0deg"], [1, "360deg"]], Easing.linear))}>
        <Line x1={64} y1={70} x2={77} y2={70} />
      </Sheet>
    </>
  );
}

function Booked({ on }: { on: boolean }) {
  return (
    <>
      <Sheet>
        <Floor />
        <Seat />
        <Rect x={270} y={52} width={50} height={104} rx={3} />
        <Path d="M270 52 L292 62 L292 150 L270 156" fill={YELLOW} />
        <Circle cx={286} cy={106} r={2} />
        <Path d="M262 152 L226 152" strokeDasharray="3 9" opacity={0.5} />
      </Sheet>
      <Clock ms={20000} on={on} />
    </>
  );
}

function Waiting({ on }: { on: boolean }) {
  const sip = useRun(4800, on);
  const steam = useRun(2400, on);
  const steam2 = useRun(2400, on, { delay: 1200 });
  const puff = (v: Animated.Value) => ({ opacity: on ? frames(v, [[0, 0], [0.35, 0.8], [1, 0]], Easing.out(Easing.ease)) : 0.5, transform: [{ translateY: on ? frames(v, [[0, 6], [1, -14]], Easing.out(Easing.ease)) : 0 }] });
  return (
    <>
      <Sheet>
        <Floor />
        <Path d="M290 156 L294 128 L318 128 L322 156 M306 128 C300 108 290 102 282 100 M306 128 C310 106 322 98 330 96 M306 128 L306 94" />
        <Seat />
        <Path d="M172 71 L170 118 L206 120 L208 152 L222 152" />
        <Path d="M171 84 L160 104 L178 112" />
      </Sheet>
      <Clock ms={12000} on={on} />
      <Sheet style={about(172, 72, turn(sip, [[0, "0deg"], [0.3, "0deg"], [0.44, "-9deg"], [0.62, "-9deg"], [0.8, "0deg"], [1, "0deg"]]))}>
        <Circle cx={172} cy={58} r={12} fill="#FEF9E6" />
        <Path d="M176 60 q3 2 6 0" />
      </Sheet>
      {/* The arm, the cup and its steam move as one, as in the prototype. */}
      <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, width: W, height: H }, about(172, 84, turn(sip, [[0, "0deg"], [0.28, "0deg"], [0.44, "-52deg"], [0.62, "-52deg"], [0.8, "0deg"], [1, "0deg"]]))]}>
        <Sheet>
          <Path d="M172 84 L190 102 L198 90" />
          <Rect x={193} y={76} width={12} height={13} rx={2} fill={YELLOW} />
          <Path d="M205 80 q5 1 0 6" />
        </Sheet>
        <Sheet style={puff(steam)}>
          <Path d="M196 70 q-4 -5 0 -10 q4 -5 0 -10" strokeWidth={2} />
        </Sheet>
        <Sheet style={puff(steam2)}>
          <Path d="M203 70 q-4 -5 0 -10 q4 -5 0 -10" strokeWidth={2} />
        </Sheet>
      </Animated.View>
    </>
  );
}

function Restless({ on }: { on: boolean }) {
  const tap = useRun(400, on);
  const shake = useRun(1100, on);
  return (
    <>
      <Sheet>
        <Floor />
        <Seat />
        <Path d="M174 71 L170 118 L206 120 L208 152" />
        <Path d="M171 86 L160 106 L176 114" />
        <Path d="M173 84 L188 100 L182 80" />
        <Rect x={177} y={73} width={10} height={8} rx={2} fill={YELLOW} />
        <Path d="M232 126 L268 126 M250 126 L250 156" />
        <Rect x={243} y={112} width={12} height={14} rx={2} />
      </Sheet>
      <Clock ms={1600} on={on} />
      <Sheet style={about(208, 152, turn(tap, [[0, "0deg"], [0.5, "-22deg"], [1, "0deg"]]))}>
        <Path d="M208 152 L222 152" />
      </Sheet>
      <Sheet style={about(174, 70, on ? turn(shake, [[0, "-6deg"], [0.5, "6deg"], [1, "-6deg"]]) : turn(shake, [[0, "0deg"], [1, "0deg"]]))}>
        <Circle cx={174} cy={58} r={12} fill="#FCEFD6" />
        <Path d="M168 54 l5 2 M177 56 l5 -2 M171 63 q3 -2 6 0" />
      </Sheet>
      <Sheet style={{ opacity: on ? frames(shake, [[0, 0], [0.4, 1], [0.6, 1], [1, 0]]) : 1 }}>
        <Path d="M152 42 l-9 -6 M148 54 l-11 0 M156 31 l-4 -9" />
      </Sheet>
    </>
  );
}

function InChair({ on }: { on: boolean }) {
  const glow = useRun(2600, on);
  const breathe = useRun(3000, on);
  return (
    <>
      <Sheet ink={PAPER}>
        <Floor />
      </Sheet>
      <Sheet ink={PAPER} style={{ opacity: on ? frames(glow, [[0, 0.12], [0.5, 0.32], [1, 0.12]]) : 0.22 }}>
        <Polygon points="246,48 270,48 96,110 46,74" fill={YELLOW} stroke="none" />
      </Sheet>
      <Sheet ink={PAPER}>
        <Path d="M342 8 L302 8 L266 36" />
        <Ellipse cx={258} cy={44} rx={16} ry={7} fill={YELLOW} stroke="none" />
        <Path d="M150 156 L150 128 M118 156 L182 156 M52 88 L92 128 L196 128 L236 104" />
        <Rect x={38} y={74} width={18} height={12} rx={4} />
        <Path d="M272 120 L320 120 M296 120 L296 156 M280 114 L288 114 M298 114 L310 114" opacity={0.7} />
      </Sheet>
      <Sheet ink={PAPER} style={{ transform: [{ translateY: frames(breathe, [[0, 0], [0.5, -1.5], [1, 0]]) }] }}>
        <Circle cx={64} cy={84} r={11} fill={INK} />
        <Path d="M74 92 L110 118 L188 118 L226 98 M110 112 L140 102" />
      </Sheet>
    </>
  );
}

/** Done was pressed: a yellow tick is drawn, and the patient walks to the desk on the right. */
function Leaving({ on }: { on: boolean }) {
  const draw = useRun(600, on, { once: true, delay: 200, rest: 1, js: true, ease: Easing.out(Easing.ease) });
  const walk = useRun(1800, on, { once: true, rest: 0.3, ease: Easing.in(Easing.ease) });
  const legs = useRun(450, on);
  const swing = (from: string, to: string) => (on ? turn(legs, [[0, from], [0.5, to], [1, from]]) : turn(legs, [[0, "0deg"], [1, "0deg"]]));
  return (
    <>
      <Sheet>
        <Floor />
        <Circle cx={72} cy={82} r={26} fill={YELLOW} stroke="none" />
        <Path d="M286 110 L342 110 M298 110 L298 156" />
      </Sheet>
      {/* The tick appears from its start to its end: a window that opens over it. */}
      <Animated.View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, height: H, overflow: "hidden", width: draw.interpolate({ inputRange: [0, 1], outputRange: [56, 90] }) }}>
        <Sheet>
          <Path d="M60 82 l8 8 l16 -18" />
        </Sheet>
      </Animated.View>
      <Animated.View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: W, height: H, transform: [{ translateX: walk.interpolate({ inputRange: [0, 1], outputRange: [0, 240] }) }] }}>
        <Sheet>
          <Circle cx={170} cy={58} r={12} fill="#EEF2F6" />
          <Path d="M170 71 L170 112 M170 84 L182 104" />
        </Sheet>
        <Sheet style={about(170, 112, swing("16deg", "-16deg"))}>
          <Path d="M170 112 L162 152" />
        </Sheet>
        <Sheet style={about(170, 112, swing("-16deg", "16deg"))}>
          <Path d="M170 112 L178 152" />
        </Sheet>
      </Animated.View>
    </>
  );
}

export function Scene({ stage }: { stage: Stage }) {
  const on = useMoves();
  // The sheet is 358 wide; on a narrower card it is scaled down whole, as the prototype's drawing is.
  const [wide, setWide] = useState(W);
  const scale = Math.min(1, wide / W);
  return (
    <View onLayout={(e) => setWide(e.nativeEvent.layout.width)} style={{ height: H, alignItems: "center", overflow: "hidden" }}>
      <View style={{ width: W, height: H, transform: [{ scale }] }}>
        {stage === "chair" ? <InChair on={on} /> : stage === "leaving" ? <Leaving key="leaving" on={on} /> : stage === "late" ? <Restless on={on} /> : stage === "waiting" ? <Waiting on={on} /> : <Booked on={on} />}
      </View>
    </View>
  );
}

/** The scene's own backdrop (prototype: sceneBg). */
export function sceneBg(stage: Stage): string {
  if (stage === "chair") return "#111318";
  if (stage === "late") return "#FCEFD6";
  if (stage === "waiting") return "#FEF9E6";
  return "#EEF2F6";
}
