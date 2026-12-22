/** The procedure note's Teeth card — design/prototype/Procedure.dc.html. */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { setChild, tapArch, tapTooth, type ProcState, type ProcView } from "~/logic/procedure";
import { t } from "~/logic/strings";

import { MouthChart } from "../MouthChart";
import { Press } from "../Press";
import { useMoves } from "../Motion";
import { Txt } from "../Txt";

export const procCard = { backgroundColor: "#FFFFFF", borderRadius: 20, boxShadow: "0px 8px 24px rgba(17,19,24,0.06)" } as const;

const LEGEND = [
  ["proc.legendDone", { backgroundColor: "#0F172A" }],
  ["proc.legendOngoing", { backgroundColor: "#2563EB" }],
  ["proc.legendPlanned", { borderWidth: 1.5, borderStyle: "dashed", borderColor: "#64748B" }],
] as const;

/** `onTap`: a bridge picks its span (first tooth, then last) instead of single teeth. */
export function TeethCard({ view, state, set, onTap }: { view: ProcView; state: ProcState; set: (next: ProcState) => void; onTap?: (fdi: string) => void }) {
  const { lang } = useSession();
  const moving = useMoves();
  return (
    <View style={[procCard, { paddingTop: 20, paddingHorizontal: 12, paddingBottom: 16, gap: 12 }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 4 }}>
        <Txt m size={20} weight="700">
          {view.chartTitle}
        </Txt>
        <View style={{ flexDirection: "row", padding: 4, borderRadius: 12, backgroundColor: "#F1F5F9" }}>
          {([false, true] as const).map((child) => {
            const on = state.child === child;
            return (
              <Press key={String(child)} onPress={() => set(setChild(state, child))} accessibilityState={{ selected: on }} style={{ height: 36, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center", backgroundColor: on ? "#FFFFFF" : "transparent" }}>
                <Txt size={13} weight="600" color={on ? "#0F172A" : "#64748B"}>
                  {t(child ? "proc.child" : "proc.adult", lang)}
                </Txt>
              </Press>
            );
          })}
        </View>
      </View>
      {view.mouthChips.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 4 }}>
          {view.mouthChips.map((c) => (
            <View
              key={c.label}
              style={{ height: 28, paddingHorizontal: 10, borderRadius: 999, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.stage === "planned" ? "#FFFFFF" : "#F1F5F9", borderWidth: 1, borderStyle: c.stage === "planned" ? "dashed" : "solid", borderColor: c.stage === "planned" ? "#94A3B8" : "transparent" }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.stage === "done" ? "#0F172A" : c.stage === "ongoing" ? "#2563EB" : "#94A3B8" }} />
              <Txt size={13} weight="600">
                {c.label}
              </Txt>
            </View>
          ))}
        </View>
      ) : null}
      <MouthChart chart={view.chart} onTap={(fdi) => (onTap ? onTap(fdi) : set(tapTooth(state, fdi)))} hint={t("proc.tapHint", lang)} />
      {view.info ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: "#F5F6F8" }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: view.info.dot }} />
          <Txt lh={1.35} style={{ flex: 1 }}>
            <Txt weight="600">{view.info.tooth}</Txt>
            {` · ${view.info.text}`}
          </Txt>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 4 }}>
        {view.ticks.map((k) => (
          <Press key={k.id} onPress={() => set(tapArch(state, k.id))} accessibilityState={{ selected: k.on }} style={{ height: 44, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: k.on ? "#111318" : "#E2E8F0", backgroundColor: k.on ? "#111318" : "#FFFFFF", justifyContent: "center" }}>
            <Txt weight="600" color={k.on ? "#FFFFFF" : "#0F172A"}>
              {k.label}
            </Txt>
          </Press>
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 60, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: "#F5F6F8" }}>
        <Txt style={{ flex: 1 }}>
          <Txt color="#64748B">{t("proc.picked", lang)}</Txt>
          <Txt weight="600">{view.pickedText}</Txt>
        </Txt>
        {state.teeth.length ? (
          <Press onPress={() => set({ ...state, teeth: [] })} style={{ height: 36, paddingHorizontal: 8, justifyContent: "center" }}>
            <Txt size={13} weight="600" color="#475569">
              {t("proc.clear", lang)}
            </Txt>
          </Press>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", gap: 16, justifyContent: "center", paddingTop: 4 }}>
        {LEGEND.map(([key, look]) => (
          <View key={key} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={[{ width: 14, height: 8, borderRadius: 3 }, look]} />
            <Txt size={13} color="#64748B">
              {t(key, lang)}
              {key === "proc.legendOngoing" && moving ? (lang === "ar" ? " · بيتحرك" : " · moves") : ""}
            </Txt>
          </View>
        ))}
      </View>
    </View>
  );
}
