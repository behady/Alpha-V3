/** The History tab — design/prototype/Profile.dc.html: one card of visits, newest first, with its own search. */
import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { FileMedia, HistChip, HistoryView, NoteTap } from "~/logic/file";
import { t } from "~/logic/strings";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Txt } from "../Txt";
import { Chips, Say, SearchBox, ToothBadge, cardShadow } from "./Bits";
import { Fresh, VisitDrop, VisitLine } from "./FileMotion";

/** `known`: every treatment in the file, by id — one that arrives after the tab opened was just saved, and glows once. */
export function HistoryTab({ view, q, onQ, onChip, onOpenMedia, onOpenRow, known }: { view: HistoryView; q: string; onQ: (v: string) => void; onChip: (c: HistChip) => void; onOpenMedia: (m: FileMedia) => void; onOpenRow: (id: string, tap: NoteTap) => void; known: string[] }) {
  const { lang } = useSession();
  const [first] = useState(known);
  // The drop-in is for opening the tab, not for every letter typed into its search.
  const [opened] = useState({ q, chip: view.chips.find((c) => c.on)?.id });
  const [still, setStill] = useState(false);
  if (!still && (q !== opened.q || view.chips.find((c) => c.on)?.id !== opened.chip)) setStill(true);
  if (!view.anyVisits) return <Say text={t("file.noVisits", lang)} />;
  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 8 }}>
        <SearchBox big value={q} onChange={onQ} placeholder={t("file.hq", lang)} label={t("file.hqLabel", lang)} />
        <Chips chips={view.chips} onPick={onChip} />
        {view.toothHint ? (
          <Txt size={13} color="#075985" style={{ paddingHorizontal: 4 }}>
            {view.toothHint}
          </Txt>
        ) : null}
      </View>
      {view.noHits ? (
        <Say text={view.noHits}>
          <Press
            onPress={() => {
              onQ("");
              onChip("all");
            }}
            style={{ height: 44, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", justifyContent: "center" }}>
            <Txt weight="600">{t("file.showAll", lang)}</Txt>
          </Press>
        </Say>
      ) : null}
      {view.visits.length ? (
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, paddingTop: 16, paddingHorizontal: 16 }, cardShadow]}>
          <Txt m weight="700" style={{ paddingBottom: 16 }}>
            {view.title}
          </Txt>
          {view.visits.map((v, i) => (
            <VisitDrop key={v.key} index={i} still={still} style={{ paddingBottom: 20, paddingStart: 28, gap: 12 }}>
              {i < view.visits.length - 1 ? <VisitLine index={i} still={still} style={{ position: "absolute", start: 4, top: 24, bottom: 0, width: 2, backgroundColor: "#E2E8F0" }} /> : null}
              <View style={[{ position: "absolute", start: 0, top: 5, width: 10, height: 10, borderRadius: 5, backgroundColor: v.dot }, v.ring === "dashed" ? { borderWidth: 1.5, borderStyle: "dashed", borderColor: "#64748B" } : null]} />
              <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
                <Txt m weight="700">
                  {v.date}
                </Txt>
                <Txt size={13} color="#64748B" style={{ flexShrink: 1 }}>
                  {v.count}
                </Txt>
              </View>
              {v.rows.map((r) => (
                <Fresh key={r.id} on={!first.includes(r.id)}>
                  {/* A treatment opens: its note is read and changed there. */}
                  <Press onPress={() => onOpenRow(r.id, r.tap)} disabled={!r.tap} accessibilityLabel={`${r.name} · ${t(r.tap === "do" ? "file.openDo" : "file.openEdit", lang)}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }}>
                    <ToothBadge tooth={r.tooth} art={r.art} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Txt lh={1.35}>{r.name}</Txt>
                      <Txt size={13} color="#64748B">
                        {r.meta}
                      </Txt>
                    </View>
                    {r.price ? (
                      <Txt m weight="600">
                        {r.price}
                      </Txt>
                    ) : null}
                    {r.tap ? <Icon name="pencil" size={16} color="#94A3B8" /> : null}
                  </Press>
                </Fresh>
              ))}
              {v.notes.map((n) => (
                <View key={n.id} style={{ paddingVertical: 4, paddingStart: 12, borderStartWidth: 3, borderStartColor: "#E2E8F0", gap: 4 }}>
                  <Txt lh={1.5}>{n.text}</Txt>
                  <Txt size={13} color="#64748B">
                    {n.sign}
                  </Txt>
                </View>
              ))}
              {v.media.length ? (
                <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6", paddingTop: 12 }}>
                  <Txt size={13} weight="600" color="#64748B">
                    {v.mediaTitle}
                  </Txt>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                    {v.media.map((m) => (
                      <Press key={m.id} onPress={() => onOpenMedia(m)} accessibilityLabel={m.label} style={{ width: 88, gap: 4 }}>
                        <View style={{ width: 88, height: 72, borderRadius: 14, overflow: "hidden", backgroundColor: m.kind === "xray" ? "#0B1220" : "#F1F5F9" }}>
                          <Image source={{ uri: m.url }} style={{ width: 88, height: 72 }} contentFit="cover" />
                        </View>
                        <Txt size={13} weight="600" lh={1.3}>
                          {t(m.kind === "xray" ? "file.xray" : "file.photo", lang)}
                        </Txt>
                        <Txt size={13} color="#64748B" lh={1.3} numberOfLines={2} style={{ marginTop: -4 }}>
                          {m.label}
                        </Txt>
                      </Press>
                    ))}
                  </View>
                </View>
              ) : null}
            </VisitDrop>
          ))}
        </View>
      ) : null}
    </View>
  );
}
