/**
 * Me · Chart animations — design/prototype/AnimSettings.dc.html: a preview, the main switch,
 * "Follow my phone", then every drawing that can move, by group. Saved on the person's own profile,
 * so it holds on every phone they sign in to. The lists come from `~/logic/motion`.
 */
import { useRouter } from "expo-router";
import { useState } from "react";
import { Animated, Easing, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { useSession } from "~/data/SessionProvider";
import { motionView, setGroup, toggleItem, type MotionPrefs } from "~/logic/motion";
import { Icon } from "~/ui/Icon";
import { frames, useRun } from "~/ui/Motion";
import { Press } from "~/ui/Press";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

const M = "M14 40 C10 22 18 10 28 12 C34 13 36 18 40 18 C44 18 46 13 52 12 C62 10 70 22 66 40 C64 50 60 54 58 58 C58 76 56 92 52 102 C49 105 46 100 46 92 C45 80 44 68 40 64 C36 68 35 80 34 92 C34 100 31 105 28 102 C24 92 22 76 22 58 C20 54 16 50 14 40 Z";
const BarePath = ({ collapsable: _phoneOnly, ...rest }: React.ComponentProps<typeof Path> & { collapsable?: boolean }) => <Path {...rest} />;
const MovingPath = Animated.createAnimatedComponent(BarePath);

/** The prototype's preview tooth: a root canal under way, moving, or still with its yellow dot. */
function Preview({ moving, label }: { moving: boolean; label: string }) {
  const fill = useRun(3000, moving, { js: true });
  const file = useRun(1000, moving);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: 88, height: 120, borderRadius: 16, backgroundColor: "#F5F6F8", alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 64, height: 100 }}>
        <Svg width={64} height={100} viewBox="0 -14 80 124" fill="none">
          <Path d={M} fill="#FFFFFF" stroke="#0F172A" strokeWidth={2} strokeLinejoin="round" />
          <Path d="M30 52 C29 70 29 86 30 98 M50 52 C51 70 51 86 50 98" stroke="#FBD5DC" strokeWidth={5} strokeLinecap="round" />
          {moving ? (
            <MovingPath d="M30 98 C29 86 29 70 30 52" stroke="#EF7F95" strokeWidth={5} strokeLinecap="round" strokeDasharray="46 60" strokeDashoffset={fill.interpolate({ inputRange: [0, 0.15, 0.7, 1], outputRange: [46, 46, 18, 18], easing: Easing.inOut(Easing.ease) })} />
          ) : (
            <>
              <Path d="M30 52 C29 70 29 86 30 98" stroke="#EF7F95" strokeWidth={5} strokeLinecap="round" strokeDasharray="26 60" />
              <Circle cx={64} cy={0} r={9} fill="#FACC15" stroke="#FFFFFF" strokeWidth={3} />
            </>
          )}
        </Svg>
        {moving ? (
          <Animated.View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, transform: [{ translateY: frames(file, [[0, 0], [0.5, 18 * (100 / 124)], [1, 0]]) }] }}>
            <Svg width={64} height={100} viewBox="0 -14 80 124" fill="none">
              <Path d="M50 -6 L50 70" stroke="#64748B" strokeWidth={2} strokeLinecap="round" />
              <Rect x={44} y={-14} width={12} height={12} rx={3} fill="#FACC15" stroke="#0F172A" strokeWidth={1.5} />
            </Svg>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

function Switch({ on, label, disabled, onPress }: { on: boolean; label: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Press onPress={onPress} disabled={disabled} accessibilityRole="switch" accessibilityState={{ checked: on, disabled: !!disabled }} accessibilityLabel={label} hitSlop={8} style={{ width: 52, height: 32, borderRadius: 16, backgroundColor: on ? "#111318" : "#CBD5E1", justifyContent: "center" }}>
      <View style={[{ width: 26, height: 26, borderRadius: 13, backgroundColor: "#FFFFFF", marginStart: on ? 23 : 3 }, Platform.OS === "web" ? ({ boxShadow: "0 1px 3px rgba(15,23,42,.25)" } as object) : { elevation: 2 }]} />
    </Press>
  );
}

export function Animations() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { lang, motion, setMotion } = useSession();
  const ar = lang === "ar";
  /** The switches as just tapped, until the saved list catches up. */
  const [tapped, setTapped] = useState<MotionPrefs | null>(null);
  const [last, setLast] = useState("tooth:rct");
  const prefs = tapped ?? motion;
  const view = motionView(prefs, lang, last);

  const save = async (next: MotionPrefs) => {
    setTapped(next);
    const ok = await setMotion(next);
    if (!ok) {
      setTapped(null);
      say(ar ? "لم يُحفظ. حاول مرة أخرى." : "Not saved. Try again.");
    }
  };
  const card = [{ backgroundColor: "#FFFFFF", borderRadius: 24, overflow: "hidden" as const }, shadow.hairline];
  const main = (title: string, sub: string, on: boolean, onPress: () => void, first: boolean) => (
    <View style={{ minHeight: 64, paddingVertical: 8, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: first ? 0 : 1, borderTopColor: "#EEF2F6" }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt weight="600">{title}</Txt>
        <Txt size={13} color="#64748B" lh={1.4}>
          {sub}
        </Txt>
      </View>
      <Switch on={on} label={title} onPress={onPress} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <View style={{ paddingTop: Math.max(12, insets.top + 4), paddingHorizontal: 16, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Press onPress={() => router.back()} accessibilityLabel={ar ? "رجوع" : "Back to Me"} style={[{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }, shadow.hairline]}>
          <Icon name={ar ? "chevronRight" : "chevronLeft"} size={20} width={2.5} />
        </Press>
        <View>
          <Txt size={13} color="#64748B">
            {ar ? "أنا" : "Me"}
          </Txt>
          <Txt m size={20} weight="700" lh={1.2}>
            {ar ? "حركة الرسومات" : "Chart animations"}
          </Txt>
        </View>
      </View>
      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingHorizontal: 16, paddingBottom: 32 + insets.bottom, gap: 16 }}>
        <View style={[card, { padding: 16, flexDirection: "row", gap: 16, alignItems: "center" }]}>
          <Preview moving={view.preview.moving} label={view.preview.title} />
          <View style={{ flex: 1, gap: 4 }}>
            <Txt m weight="700">
              {view.preview.title}
            </Txt>
            <Txt size={13} color="#475569" lh={1.5}>
              {view.preview.text}
            </Txt>
          </View>
        </View>

        <View style={card}>
          {main(ar ? "الرسومات المتحركة" : "Moving drawings", view.countLine, prefs.master, () => void save({ ...prefs, master: !prefs.master }), true)}
          {main(ar ? "امشي مع إعدادات موبايلي" : "Follow my phone", ar ? "لو الموبايل متظبط على تقليل الحركة، كله يفضل ثابت" : "If the phone is set to reduce motion, keep everything still", prefs.phone, () => void save({ ...prefs, phone: !prefs.phone }), false)}
        </View>

        <Txt size={13} color="#64748B" lh={1.5} style={{ paddingHorizontal: 8 }}>
          {ar ? "ليك أنت بس، على أي موبايل تدخل منه. الشغل اللي خلص واللي لسه مخطط مش بيتحركوا، فالاختيارات دي بتغيّر شكل الشغل الجاري بس." : "Only for you, on every phone you sign in to. Done and Planned never move, so these only change how ongoing work looks."}
        </Txt>

        {view.groups.map((g) => (
          <View key={g.id} style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 8, paddingHorizontal: 8 }}>
              <Txt m weight="700">
                {g.title}
              </Txt>
              <View style={{ flexDirection: "row", gap: 4, opacity: g.locked ? 0.45 : 1 }}>
                <Press onPress={() => void save(setGroup(prefs, g.id, true))} disabled={g.locked} style={{ height: 44, paddingHorizontal: 12, justifyContent: "center" }}>
                  <Txt size={13} weight="600">
                    {ar ? "شغّل الكل" : "All on"}
                  </Txt>
                </Press>
                <Press onPress={() => void save(setGroup(prefs, g.id, false))} disabled={g.locked} style={{ height: 44, paddingHorizontal: 12, justifyContent: "center" }}>
                  <Txt size={13} weight="600">
                    {ar ? "اقفل الكل" : "All off"}
                  </Txt>
                </Press>
              </View>
            </View>
            <View style={[card, { opacity: g.locked ? 0.45 : 1 }]}>
              {g.rows.map((r, i) => (
                <View key={r.id} style={{ minHeight: 56, paddingVertical: 4, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: "#EEF2F6" }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: r.on ? "#FACC15" : "#CBD5E1" }} />
                  <Txt lh={1.3} style={{ flex: 1 }}>
                    {r.name}
                  </Txt>
                  <Txt size={13} color="#64748B">
                    {r.state}
                  </Txt>
                  <Switch
                    on={r.on}
                    label={r.name}
                    disabled={g.locked}
                    onPress={() => {
                      setLast(r.id);
                      void save(toggleItem(prefs, r.id));
                    }}
                  />
                </View>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
