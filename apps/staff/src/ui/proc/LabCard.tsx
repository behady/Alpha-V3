/**
 * The Lab work and Bridge cards — design/prototype/Procedure.dc.html. The dentist fills the clinical
 * part (what the lab makes, the shade, a note); the desk adds the lab, the price and the due date.
 */
import { Image } from "expo-image";
import { Platform, ScrollView, TextInput, View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { flipPontic, setKind, type BridgeView, type Chip, type LabCardView, type LabState } from "~/logic/lab";
import { fonts } from "~/theme";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Txt } from "../Txt";
import { procCard } from "./TeethCard";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;
const label = { fontSize: 13, color: "#475569" } as const;

type Banner = { code: string; state: string; text: string; bg: string; ink: string; change: string };

export function LabCard({
  view,
  lab,
  set,
  toggle,
  banner,
  others,
  onOpenCase,
  what,
  onWhat,
  editable = true,
  photoUri,
  photoDone,
  onPhoto,
  children,
}: {
  view: LabCardView;
  lab: LabState;
  set: (next: LabState) => void;
  /** On a procedure note the card is a switch; a lab order is always on. */
  toggle?: boolean;
  banner?: Banner | null;
  others?: Array<Chip & { id: string; bd: string }>;
  onOpenCase?: (id: string) => void;
  /** "Single teeth" / "One bridge" — a lab order of its own picks which. */
  what?: boolean;
  onWhat?: (bridge: boolean) => void;
  editable?: boolean;
  photoUri?: string;
  photoDone?: boolean;
  onPhoto?: () => void;
  /** What an opened case adds under the order (the change box). */
  children?: React.ReactNode;
}) {
  const { lang } = useSession();
  const ar = lang === "ar";
  const on = toggle ? lab.on : true;
  return (
    <View style={[procCard, { paddingVertical: 20, paddingHorizontal: 16, gap: 14 }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt m size={20} weight="700">
            {ar ? "شغل المعمل" : "Lab work"}
          </Txt>
          <Txt size={13} color="#64748B">
            {view.sub}
          </Txt>
        </View>
        {toggle ? (
          <Press onPress={() => set({ ...lab, on: !lab.on })} accessibilityState={{ selected: lab.on }} style={{ height: 44, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1.5, borderColor: lab.on ? "#111318" : "#CBD5E1", backgroundColor: lab.on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: lab.on ? "#FACC15" : "#CBD5E1" }} />
            <Txt size={14} weight="600" color={lab.on ? "#FFFFFF" : "#0F172A"}>
              {view.toggle}
            </Txt>
          </Press>
        ) : null}
      </View>

      {banner ? (
        <View style={{ gap: 8, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: banner.bg }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <Txt m weight="700" color={banner.ink}>
              {banner.code}
            </Txt>
            <Txt size={13} weight="700" color={banner.ink}>
              {banner.state}
            </Txt>
          </View>
          <Txt size={14} lh={1.5} color={banner.ink}>
            {banner.text}
          </Txt>
          {banner.change ? (
            <Txt size={13} weight="600" lh={1.5} color={banner.ink}>
              {ar ? `تغيير مطلوب: ${banner.change} · مستني الاستقبال` : `Change asked: ${banner.change} · waiting for the desk`}
            </Txt>
          ) : null}
        </View>
      ) : null}

      {others && others.length ? (
        <View style={{ gap: 6 }}>
          <Txt weight="600" style={label}>
            {ar ? "حالات المعمل للمريض ده · دوس تفتح" : "This patient's lab cases · tap to open"}
          </Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {others.map((o) => (
              <Press key={o.id} onPress={() => onOpenCase?.(o.id)} style={{ minHeight: 44, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: o.bd, backgroundColor: o.bg, justifyContent: "center" }}>
                <Txt size={14} weight="600" color={o.ink}>
                  {o.label}
                </Txt>
              </Press>
            ))}
          </View>
        </View>
      ) : null}

      {what ? (
        <View style={{ flexDirection: "row", padding: 4, borderRadius: 12, backgroundColor: "#F1F5F9" }}>
          {([false, true] as const).map((bridge) => {
            const picked = lab.bridge === bridge;
            return (
              <Press key={String(bridge)} onPress={() => onWhat?.(bridge)} accessibilityState={{ selected: picked }} style={{ flex: 1, height: 40, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: picked ? "#FFFFFF" : "transparent" }}>
                <Txt size={14} weight="600" color={picked ? "#0F172A" : "#64748B"}>
                  {bridge ? (ar ? "كوبري واحد" : "One bridge") : ar ? "أسنان منفردة" : "Single teeth"}
                </Txt>
              </Press>
            );
          })}
        </View>
      ) : null}

      {on ? (
        <View style={{ gap: 14 }}>
          <View pointerEvents={editable ? "auto" : "none"} style={{ gap: 14, opacity: editable ? 1 : 0.6 }}>
            <Txt weight="600" style={label}>
              {ar ? "المعمل يعمل إيه؟" : "What should the lab make?"}
            </Txt>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {view.works.map((w) => (
                <Press key={w.id} onPress={() => set({ ...lab, work: w.id })} accessibilityState={{ selected: w.on }} style={{ height: 44, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: w.on ? "#111318" : "#E2E8F0", backgroundColor: w.on ? "#111318" : "#FFFFFF", justifyContent: "center" }}>
                  <Txt size={15} weight="600" color={w.on ? "#FFFFFF" : "#0F172A"}>
                    {w.label}
                  </Txt>
                </Press>
              ))}
            </View>
            {view.showShade ? (
              <>
                <Txt weight="600" style={label}>
                  {ar ? "اللون · VITA" : "Shade · VITA"}
                </Txt>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {view.shades.map((h) => (
                    <Press key={h.id || "other"} onPress={() => set({ ...lab, shade: h.id })} accessibilityState={{ selected: h.on }} style={{ width: "18.5%", height: 44, borderRadius: 12, borderWidth: 1, borderColor: h.on ? "#FACC15" : "#E2E8F0", backgroundColor: h.on ? "#FACC15" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                      <Txt m size={14} weight="700" color={h.on ? "#1A1206" : "#0F172A"}>
                        {h.label}
                      </Txt>
                    </Press>
                  ))}
                </View>
              </>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: "#F5F6F8" }}>
              <Txt size={15} style={{ flex: 1 }}>
                {view.unitsText}
              </Txt>
              {onPhoto ? (
                <Press onPress={onPhoto} style={{ height: 40, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {photoUri ? <Image source={{ uri: photoUri }} style={{ width: 24, height: 24, borderRadius: 6 }} contentFit="cover" /> : null}
                  <Txt size={14} weight="600">
                    {photoUri || photoDone ? (ar ? "صورة اللون ✓" : "Shade photo ✓") : ar ? "+ صورة اللون" : "+ Shade photo"}
                  </Txt>
                </Press>
              ) : null}
            </View>
            <TextInput
              value={lab.notes}
              onChangeText={(v) => set({ ...lab, notes: v })}
              multiline
              numberOfLines={2}
              maxLength={1000}
              editable={editable}
              placeholder={ar ? "ملاحظات للمعمل (الحافة، التلامس، أي حاجة خاصة)" : "Notes for the lab (margin, contacts, anything special)"}
              placeholderTextColor="#94A3B8"
              accessibilityLabel={ar ? "ملاحظات للمعمل" : "Notes for the lab"}
              textAlignVertical="top"
              style={[{ minHeight: 70, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left" }, noOutline]}
            />
          </View>
          {children}
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: "#FEF9C3" }}>
            <View style={{ marginTop: 1 }}>
              <Icon name="info" size={18} color="#713F12" />
            </View>
            <Txt size={13} lh={1.5} color="#713F12" style={{ flex: 1 }}>
              {view.info}
            </Txt>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function BridgeCard({ view, lab, set, teeth, editable = true }: { view: BridgeView; lab: LabState; set: (next: LabState) => void; teeth: string[]; editable?: boolean }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  return (
    <View pointerEvents={editable ? "auto" : "none"} style={[procCard, { paddingVertical: 20, paddingHorizontal: 16, gap: 14 }]}>
      <View style={{ gap: 2 }}>
        <Txt m size={20} weight="700">
          {ar ? "الكوبري" : "Bridge"}
        </Txt>
        <Txt size={13} color="#64748B">
          {view.sub}
        </Txt>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {view.kinds.map((k) => (
          <Press key={k.id} onPress={() => set(setKind(lab, k.id, teeth))} accessibilityState={{ selected: k.on }} style={{ height: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: k.on ? "#111318" : "#E2E8F0", backgroundColor: k.on ? "#111318" : "#FFFFFF", justifyContent: "center" }}>
            <Txt size={14} weight="600" color={k.on ? "#FFFFFF" : "#0F172A"}>
              {k.label}
            </Txt>
          </Press>
        ))}
      </ScrollView>
      {view.teeth.length ? (
        <View style={{ gap: 6 }}>
          <Txt weight="600" style={label}>
            {ar ? "دوس على سن عشان تبدّله" : "Tap a tooth to switch it"}
          </Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {view.teeth.map((b) => (
              <Press key={b.fdi} onPress={() => set(flipPontic(lab, b.fdi))} accessibilityLabel={`${b.code} · ${b.role}`} style={{ minWidth: 76, height: 56, paddingHorizontal: 10, borderRadius: 14, borderWidth: 1.5, borderStyle: b.pontic ? "dashed" : "solid", borderColor: b.pontic ? "#94A3B8" : "#111318", backgroundColor: b.pontic ? "#FFFFFF" : "#111318", alignItems: "center", justifyContent: "center", gap: 2 }}>
                <Txt m size={15} weight="700" color={b.pontic ? "#0F172A" : "#FFFFFF"}>
                  {b.code}
                </Txt>
                <Txt size={12} weight="600" color={b.pontic ? "#475569" : "#FFFFFF"}>
                  {b.role}
                </Txt>
              </Press>
            ))}
          </View>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: view.ok ? "#DCFCE7" : "#FEF3C7" }}>
        <View style={{ width: 8, height: 8, marginTop: 7, borderRadius: 4, backgroundColor: view.ok ? "#166534" : "#92400E" }} />
        <Txt size={14} lh={1.5} color={view.ok ? "#166534" : "#92400E"} style={{ flex: 1 }}>
          {view.msg}
        </Txt>
      </View>
    </View>
  );
}
