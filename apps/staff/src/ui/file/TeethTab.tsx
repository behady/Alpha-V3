/** The Teeth tab — design/prototype/Profile.dc.html: the whole mouth, and the clinical notes under it. */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useSession } from "~/data/SessionProvider";
import type { Cell, ClinChip, ClinicalView } from "~/logic/chart";
import type { Layer } from "~/logic/toothArt";
import { t } from "~/logic/strings";

import { Press } from "../Press";
import { Tooth } from "../Tooth";
import { Txt } from "../Txt";
import { Chips, SearchBox, ToothBadge, cardShadow } from "./Bits";

type Chart = { UR: Cell[]; UL: Cell[]; LR: Cell[]; LL: Cell[] };

function Half({ cells, onTap }: { cells: Cell[]; onTap: (fdi: string) => void }) {
  return (
    <View style={{ flex: 1, flexDirection: "row", gap: 1 }}>
      {cells.map((c) => (
        <Press key={c.fdi} onPress={() => onTap(c.fdi)} accessibilityLabel={c.aria} accessibilityState={{ selected: c.picked }} style={{ flex: 1, aspectRatio: 80 / 124 }}>
          <Tooth layers={c.layers} flip={c.flip} width="100%" height="100%" />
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

function Mouth({ chart, onTap }: { chart: Chart; onTap: (fdi: string) => void }) {
  // Always left-to-right: a chart is a picture of the mouth, not a line of text.
  const row = { flexDirection: "row", gap: 7, direction: "ltr" } as const;
  return (
    <View>
      <View style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 2, marginLeft: -1, backgroundColor: "#CBD5E1" }} />
      <View style={row}>
        <Half cells={chart.UR} onTap={onTap} />
        <Half cells={chart.UL} onTap={onTap} />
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
        <Half cells={chart.LR} onTap={onTap} />
        <Half cells={chart.LL} onTap={onTap} />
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

export function TeethTab({
  chart,
  sel,
  view,
  q,
  onQ,
  onChip,
  onInsurer,
  onTooth,
}: {
  chart: Chart;
  sel: { code: string; name: string; layers: Layer[]; flip: string } | null;
  view: ClinicalView;
  q: string;
  onQ: (v: string) => void;
  onChip: (c: ClinChip) => void;
  onInsurer: (name: string | null) => void;
  onTooth: (fdi: string | null) => void;
}) {
  const { lang } = useSession();
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const corner = { position: "absolute", fontSize: 9 } as const;
  const tap = (fdi: string) => onTooth(fdi);
  return (
    <View style={{ gap: 12 }}>
      <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, paddingTop: 16, paddingHorizontal: 12, paddingBottom: 8, gap: 8 }, cardShadow]}>
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width - 12)} style={{ borderRadius: 16, backgroundColor: "#F8FAFC", paddingVertical: 10, paddingHorizontal: 6, overflow: "hidden" }}>
          {zoom > 1 ? (
            <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
              <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
                <View style={{ width: Math.max(1, width) * zoom }}>
                  <Mouth chart={chart} onTap={tap} />
                </View>
              </ScrollView>
            </ScrollView>
          ) : (
            <>
              <Mouth chart={chart} onTap={tap} />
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
            {t(zoom > 1 ? "file.zoomSlide" : "file.zoomHint", lang)}
          </Txt>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <RoundButton label={t("file.zoomLess", lang)} off={zoom <= 1} onPress={() => setZoom((z) => Math.max(1, z - 1))} />
            <Txt m size={13} weight="700" center style={{ minWidth: 28 }}>
              {zoom}×
            </Txt>
            <RoundButton plus label={t("file.zoomMore", lang)} off={zoom >= 3} onPress={() => setZoom((z) => Math.min(3, z + 1))} />
          </View>
        </View>
      </View>

      <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 12 }, cardShadow]}>
        {sel ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ width: 56, height: 76, borderRadius: 14, backgroundColor: "#F8FAFC", alignItems: "center", justifyContent: "center" }}>
              <Tooth layers={sel.layers} flip={sel.flip} width={40} height={62} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt m size={20} weight="700">
                {sel.code}
              </Txt>
              <Txt size={13} color="#64748B">
                {sel.name}
              </Txt>
            </View>
            <Press onPress={() => onTooth(null)} style={{ height: 40, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", justifyContent: "center" }}>
              <Txt size={14} weight="600">
                {t("file.allTeeth", lang)}
              </Txt>
            </Press>
          </View>
        ) : (
          <View style={{ gap: 2 }}>
            <Txt m size={18} weight="700">
              {t("file.clinical", lang)}
            </Txt>
            <Txt size={13} color="#64748B">
              {t("file.clinicalSub", lang)}
            </Txt>
          </View>
        )}
        <SearchBox value={q} onChange={onQ} placeholder={t("file.tq", lang)} label={t("file.tqLabel", lang)} />
        <Chips
          chips={view.chips}
          onPick={onChip}
          extra={view.insChips.map((c) => (
            <Press
              key={c.name}
              onPress={() => onInsurer(c.on ? null : c.name)}
              accessibilityState={{ selected: c.on }}
              style={{ height: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: c.on ? "#111318" : "#E2E8F0", backgroundColor: c.on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.bg, alignItems: "center", justifyContent: "center" }}>
                <Txt size={8} weight="700" color="#FFFFFF">
                  {c.mono}
                </Txt>
              </View>
              <Txt size={14} weight="600" color={c.on ? "#FFFFFF" : "#0F172A"}>
                {c.label}
              </Txt>
            </Press>
          ))}
        />
        {view.empty ? (
          <Txt color="#475569" lh={1.5}>
            {view.empty}
          </Txt>
        ) : null}
        {view.groups.map((g) => (
          <View key={g.key} style={{ paddingTop: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 8 }}>
              <View style={[{ width: 10, height: 10, borderRadius: 5, backgroundColor: g.dot }, g.ring === "dashed" ? { borderWidth: 1.5, borderStyle: "dashed", borderColor: "#64748B" } : null]} />
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Txt size={15} weight="700">
                  {g.title}
                </Txt>
                <Txt size={13} color={g.warn ? "#B45309" : "#64748B"}>
                  {g.sub}
                </Txt>
              </View>
            </View>
            {g.rows.map((r) => (
              <View key={r.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
                <ToothBadge small tooth={r.tooth} art={r.art} />
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Txt lh={1.35}>{r.name}</Txt>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <View style={{ height: 24, paddingHorizontal: 8, borderRadius: 999, backgroundColor: r.pill.bg, justifyContent: "center" }}>
                      <Txt size={12} weight="700" color={r.pill.ink}>
                        {r.pill.label}
                      </Txt>
                    </View>
                    {r.ins ? (
                      <View style={{ height: 24, paddingStart: 3, paddingEnd: 8, borderRadius: 999, backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#E2E8F0", flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: r.ins.bg, alignItems: "center", justifyContent: "center" }}>
                          <Txt size={8} weight="700" color="#FFFFFF">
                            {r.ins.mono}
                          </Txt>
                        </View>
                        <Txt size={12} weight="600">
                          {r.ins.name}
                        </Txt>
                      </View>
                    ) : null}
                  </View>
                </View>
                {r.price ? (
                  <Txt m size={15} weight="600" style={{ paddingTop: 2 }}>
                    {r.price}
                  </Txt>
                ) : null}
              </View>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}
