/** The Teeth tab — design/prototype/Profile.dc.html: the whole mouth, and the clinical notes under it. */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { ClinChip, ClinicalView } from "~/logic/chart";
import type { NoteTap } from "~/logic/file";
import type { Chip } from "~/logic/lab";
import type { Layer } from "~/logic/toothArt";
import { t } from "~/logic/strings";

import { Icon } from "../Icon";
import { MouthChart, type MouthChartData } from "../MouthChart";
import { Press } from "../Press";
import { Tooth } from "../Tooth";
import { Txt } from "../Txt";
import { Chips, SearchBox, ToothBadge, cardShadow } from "./Bits";

type Chart = MouthChartData;

export function TeethTab({
  fillIn,
  chart,
  sel,
  view,
  q,
  onQ,
  onChip,
  onInsurer,
  onTooth,
  onOpenRow,
  labChips,
}: {
  fillIn: boolean;
  chart: Chart;
  sel: { code: string; name: string; layers: Layer[]; flip: string } | null;
  view: ClinicalView;
  q: string;
  onQ: (v: string) => void;
  onChip: (c: ClinChip) => void;
  onInsurer: (name: string | null) => void;
  onTooth: (fdi: string | null) => void;
  /** A treatment tapped: it opens, and its note is read and changed there. */
  onOpenRow: (id: string, tap: NoteTap) => void;
  /** Where a treatment's lab work is, by the treatment's id. */
  labChips?: Map<string, Chip>;
}) {
  const { lang } = useSession();
  const tap = (fdi: string) => onTooth(fdi);
  return (
    <View style={{ gap: 12 }}>
      <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, paddingTop: 16, paddingHorizontal: 12, paddingBottom: 8, gap: 8 }, cardShadow]}>
        <MouthChart chart={chart} onTap={tap} hint={t("file.zoomHint", lang)} fillIn={fillIn} />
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
              <Press key={r.id} onPress={() => onOpenRow(r.id, r.tap)} disabled={!r.tap} accessibilityLabel={`${r.name} · ${t(r.tap === "do" ? "file.openDo" : "file.openEdit", lang)}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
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
                    {labChips?.get(r.id) ? (
                      <View style={{ height: 24, paddingHorizontal: 8, borderRadius: 8, backgroundColor: labChips.get(r.id)!.bg, justifyContent: "center" }}>
                        <Txt size={12} weight="700" color={labChips.get(r.id)!.ink}>
                          {labChips.get(r.id)!.label}
                        </Txt>
                      </View>
                    ) : null}
                  </View>
                  {r.text ? (
                    <View style={{ paddingStart: 10, borderStartWidth: 3, borderStartColor: "#E2E8F0" }}>
                      <Txt size={14} color="#475569" lh={1.45} numberOfLines={3}>
                        {r.text}
                      </Txt>
                    </View>
                  ) : r.tap === "edit" ? (
                    <Txt size={13} color="#94A3B8">
                      {t("file.noNoteYet", lang)}
                    </Txt>
                  ) : null}
                </View>
                <View style={{ alignItems: "flex-end", gap: 6, paddingTop: 2 }}>
                  {r.price ? (
                    <Txt m size={15} weight="600">
                      {r.price}
                    </Txt>
                  ) : null}
                  {r.tap ? <Icon name="pencil" size={16} color="#94A3B8" /> : null}
                </View>
              </Press>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}
