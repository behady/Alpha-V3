/**
 * The live waiting room on To-do — design/desk-prototype/Main.dc.html ("Waiting room" card): a drawn
 * room (clock, plant, door), up to four seated people, one per waiting patient, with the first name
 * and minutes under each; at least three chairs, the free ones faded. The people move (desk part 10):
 * a newcomer slides into the chair, the calm ones breathe, the dozer nods, the restless fidget — the
 * prototype's slideIn / bob / doze / buzz, on the whole figure. Still when moving drawings are off.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { Animated, View } from "react-native";
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from "react-native-svg";

import { useSession } from "~/data/SessionProvider";
import { minutesWord, type Seat } from "~/logic/desk/todo";
import { EASE, frames, useMoves, useRun } from "~/ui/Motion";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

import { ROOM_ART, type ArtEl } from "./roomArt";

const INK = "#111318";
// One loose type for the four shapes: the attributes come from the prototype as plain strings.
const TAGS = { path: Path, circle: Circle, rect: Rect, ellipse: Ellipse } as unknown as Record<ArtEl[0], ComponentType<Record<string, string | number>>>;

/** SVG attribute names as react-native-svg spells them. */
function propsOf(attrs: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) out[k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  return out;
}

function Person({ art, faded }: { art: ArtEl[]; faded?: boolean }) {
  return (
    <Svg width={56} height={73} viewBox="140 40 92 120" opacity={faded ? 0.28 : 1}>
      <G fill="none" stroke={INK} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
        {art.map(([tag, attrs], i) => createElement(TAGS[tag], { key: i, ...propsOf(attrs) }))}
      </G>
    </Svg>
  );
}

/** Each scene's way of moving: [ms, keyframes on the whole figure]. */
const MOVES: Record<string, { ms: number; prop: "rotate" | "translateX" | "translateY"; list: Array<[number, number | string]> }> = {
  doze: { ms: 3200, prop: "rotate", list: [[0, "0deg"], [0.6, "5deg"], [0.68, "-1deg"], [0.8, "0deg"], [1, "0deg"]] },
  shake: { ms: 1600, prop: "translateX", list: [[0, 0], [0.7, 0], [0.74, -2], [0.78, 2], [0.82, -2], [0.86, 2], [0.9, 0], [1, 0]] },
  cross: { ms: 2000, prop: "translateY", list: [[0, 0], [0.5, 1.5], [1, 0]] },
  watch: { ms: 2600, prop: "rotate", list: [[0, "0deg"], [0.36, "-3deg"], [0.72, "-3deg"], [0.88, "0deg"], [1, "0deg"]] },
  music: { ms: 900, prop: "rotate", list: [[0, "-2deg"], [0.5, "2deg"], [1, "-2deg"]] },
};
const BREATHE = { ms: 2600, prop: "translateY" as const, list: [[0, 0], [0.5, -1.5], [1, 0]] as Array<[number, number | string]> };

function Moving({ scene, children }: { scene: string; children: ReactNode }) {
  const on = useMoves();
  const m = MOVES[scene] ?? BREATHE;
  const loop = useRun(m.ms, on);
  const arrive = useRun(450, on, { once: true, rest: 1, ease: EASE });
  const move = { [m.prop]: frames(loop, m.list) } as Record<string, Animated.AnimatedInterpolation<number | string>>;
  return (
    <Animated.View
      style={{
        opacity: arrive,
        transform: [{ translateX: arrive.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }, { scale: arrive.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }, move],
      }}>
      {children}
    </Animated.View>
  );
}

export function WaitingRoom({ seats, count, longest }: { seats: Seat[]; count: number; longest: number }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  const label = count
    ? ar
      ? `${count} في الانتظار · الأطول ${minutesWord(longest, lang)}`
      : `${count} waiting · longest ${minutesWord(longest, lang)}`
    : ar
      ? "لا أحد في الانتظار"
      : "No one waiting";
  const chairs: Array<Seat | null> = [...seats];
  while (chairs.length < 3) chairs.push(null);
  return (
    <View style={[{ marginHorizontal: 16, backgroundColor: "#FFFFFF", borderRadius: 24, paddingTop: 16, paddingHorizontal: 16, paddingBottom: 12, gap: 8 }, shadow.card]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <Txt m size={16} weight="700">
          {ar ? "غرفة الانتظار" : "Waiting room"}
        </Txt>
        <Txt size={13} color="#64748B">
          {label}
        </Txt>
      </View>
      {/* The room is a drawing: it keeps the prototype's left-to-right layout in Arabic too. */}
      <View style={{ height: 150, borderRadius: 16, backgroundColor: "#FBFAF6", overflow: "hidden", direction: "ltr" }}>
        <View style={{ position: "absolute", left: 12, top: 10 }}>
          <Svg width={40} height={40} viewBox="0 0 40 40">
            <G fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round">
              <Circle cx={20} cy={20} r={14} />
              <Line x1={20} y1={20} x2={20} y2={11} />
              <Line x1={20} y1={20} x2={29} y2={20} />
            </G>
          </Svg>
        </View>
        <View style={{ position: "absolute", right: 10, bottom: 40 }}>
          <Svg width={44} height={70} viewBox="0 0 44 70">
            <G fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <Rect x={4} y={2} width={36} height={66} rx={2} />
              <Path d="M4 2 L22 10 L22 62 L4 68" fill="#FACC15" />
              <Circle cx={17} cy={38} r={1.6} />
            </G>
          </Svg>
        </View>
        <View style={{ position: "absolute", left: 14, bottom: 41 }}>
          <Svg width={30} height={46} viewBox="0 0 30 46">
            <G fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <Path d="M15 32 C14 22 8 16 3 14 C8 22 11 26 15 32 M15 32 C16 20 21 12 27 10 C22 20 19 25 15 32 M15 32 C15 22 15 12 15 4" fill="#DCFCE7" />
              <Path d="M8 32 h14 l-2 12 h-10 z" fill="#FFFFFF" />
            </G>
          </Svg>
        </View>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 40, height: 2, backgroundColor: INK, opacity: 0.12 }} />
        <View style={{ position: "absolute", left: 44, right: 58, bottom: 2, flexDirection: "row", justifyContent: "space-around", alignItems: "flex-end" }}>
          {chairs.map((s, i) => {
            const ink = s ? (s.restless ? "#92400E" : "#475569") : "#94A3B8";
            return (
              <View
                key={s ? s.id : `free${i}`}
                accessible
                accessibilityLabel={s ? `${s.name} · ${minutesWord(s.minutes, lang)}` : ar ? "كرسي فاضي" : "Free seat"}
                style={{ width: 56, alignItems: "center" }}>
                {s ? (
                  <Moving scene={s.scene}>
                    <Person art={ROOM_ART[s.scene] ?? ROOM_ART.empty} />
                  </Moving>
                ) : (
                  <Person art={ROOM_ART.empty} faded />
                )}
                <View style={{ height: 36, paddingTop: 2, alignItems: "center" }}>
                  <Txt size={13} weight="600" lh={1.25} color={s ? "#0F172A" : "#94A3B8"} center numberOfLines={1}>
                    {s ? s.name : ar ? "فاضي" : "Free"}
                  </Txt>
                  <Txt size={12} weight="600" lh={1.25} color={ink} center>
                    {s ? minutesWord(s.minutes, lang) : " "}
                  </Txt>
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}
