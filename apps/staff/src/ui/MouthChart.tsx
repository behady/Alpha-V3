/**
 * The whole mouth — design/prototype/Profile.dc.html and Procedure.dc.html draw the same chart: two
 * rows of teeth with their numbers, and a + / − that makes it bigger and lets it slide.
 */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useSession } from "~/data/SessionProvider";
import type { Cell } from "~/logic/chart";
import { t } from "~/logic/strings";

import { ToothIn } from "./file/FileMotion";
import { Press } from "./Press";
import { Tooth } from "./Tooth";
import { Txt } from "./Txt";

export type MouthChartData = { UR: Cell[]; UL: Cell[]; LR: Cell[]; LL: Cell[] };
type Chart = MouthChartData;

function Half({ cells, onTap, fillIn }: { cells: Cell[]; onTap: (fdi: string) => void; fillIn: boolean }) {
  return (
    <View style={{ flex: 1, flexDirection: "row", gap: 1 }}>
      {cells.map((c, i) => (
        <Press key={c.fdi} onPress={() => onTap(c.fdi)} accessibilityLabel={c.aria} accessibilityState={{ selected: c.picked }} style={{ flex: 1, aspectRatio: 80 / 124 }}>
          <ToothIn index={i} on={fillIn} style={{ flex: 1 }}>
            <Tooth layers={c.layers} flip={c.flip} width="100%" height="100%" />
          </ToothIn>
        </Press>
      ))}
    </View>
  );
}

function Numbers({ cells }: { cells: Cell[] }) {
  return (
    <View style={{ flex: 1, flexDirection: "row", gap: 1 }}>
      {cells.map((c) => (
        <Txt key={c.fdi} m size={9} weight="700" center color={c.picked ? "#7A5C00" : "#94A3B8"} style={{ flex: 1, lineHeight: 12 }}>
          {c.num}
        </Txt>
      ))}
    </View>
  );
}

function Mouth({ chart, onTap, fillIn }: { chart: Chart; onTap: (fdi: string) => void; fillIn: boolean }) {
  // Always left-to-right: a chart is a picture of the mouth, not a line of text.
  const row = { flexDirection: "row", gap: 7, direction: "ltr" } as const;
  return (
    <View>
      <View style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 2, marginLeft: -1, backgroundColor: "#CBD5E1" }} />
      <View style={row}>
        <Half cells={chart.UR} onTap={onTap} fillIn={fillIn} />
        <Half cells={chart.UL} onTap={onTap} fillIn={fillIn} />
      </View>
      <View style={[row, { paddingTop: 4 }]}>
        <Numbers cells={chart.UR} />
        <Numbers cells={chart.UL} />
      </View>
      <View style={{ height: 2, backgroundColor: "#CBD5E1", marginVertical: 3 }} />
      <View style={[row, { paddingBottom: 4 }]}>
        <Numbers cells={chart.LR} />
        <Numbers cells={chart.LL} />
      </View>
      <View style={row}>
        <Half cells={chart.LR} onTap={onTap} fillIn={fillIn} />
        <Half cells={chart.LL} onTap={onTap} fillIn={fillIn} />
      </View>
    </View>
  );
}

function RoundButton({ label, plus, off, onPress }: { label: string; plus?: boolean; off: boolean; onPress: () => void }) {
  return (
    <Press onPress={onPress} disabled={off} accessibilityLabel={label} style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", opacity: off ? 0.4 : 1 }}>
      <Svg width={18} height={18} viewBox="0 0 24 24">
        <Path d={plus ? "M6 12h12M12 6v12" : "M6 12h12"} fill="none" stroke="#0F172A" strokeWidth={2.4} strokeLinecap="round" />
      </Svg>
    </Press>
  );
}

/** `hint`: what a tap does, said under the chart while it is at its normal size. `fillIn`: the teeth appear one after the other (the patient file). */
export function MouthChart({ chart, onTap, hint, fillIn }: { chart: Chart; onTap: (fdi: string) => void; hint: string; fillIn?: boolean }) {
  const { lang } = useSession();
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const corner = { position: "absolute", fontSize: 9 } as const;
  const tap = onTap;
  return (
    <>
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width - 12)} style={{ borderRadius: 16, backgroundColor: "#F8FAFC", paddingVertical: 10, paddingHorizontal: 6, overflow: "hidden" }}>
          {zoom > 1 ? (
            <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
              <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
                <View style={{ width: Math.max(1, width) * zoom }}>
                  <Mouth chart={chart} onTap={tap} fillIn={!!fillIn} />
                </View>
              </ScrollView>
            </ScrollView>
          ) : (
            <>
              <Mouth chart={chart} onTap={tap} fillIn={!!fillIn} />
              {(["UR", "UL", "LR", "LL"] as const).map((c) => (
                <Txt key={c} size={9} weight="700" color="#94A3B8" style={[corner, c[1] === "R" ? { left: 10 } : { right: 10 }, c[0] === "U" ? { top: 8 } : { bottom: 6 }]}>
                  {c}
                </Txt>
              ))}
            </>
          )}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingHorizontal: 4, minHeight: 44 }}>
          <Txt size={13} color="#475569" lh={1.4} style={{ flex: 1 }}>
            {zoom > 1 ? t("file.zoomSlide", lang) : hint}
          </Txt>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <RoundButton label={t("file.zoomLess", lang)} off={zoom <= 1} onPress={() => setZoom((z) => Math.max(1, z - 1))} />
            <Txt m size={13} weight="700" center style={{ minWidth: 28 }}>
              {zoom}×
            </Txt>
            <RoundButton plus label={t("file.zoomMore", lang)} off={zoom >= 3} onPress={() => setZoom((z) => Math.min(3, z + 1))} />
          </View>
        </View>
    </>
  );
}
