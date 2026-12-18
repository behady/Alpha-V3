/** Pieces the patient file's tabs share — design/prototype/Profile.dc.html. */
import { Platform, ScrollView, TextInput, View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { FilterChip, Stage3 } from "~/logic/file";
import type { Layer } from "~/logic/toothArt";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Tooth } from "../Tooth";
import { Txt } from "../Txt";

export const cardShadow = { boxShadow: "0px 1px 2px rgba(15,23,42,0.04)" } as const;

/** `big`: the History search (52 tall, white); otherwise the one inside the clinical-notes card (48, grey). */
export function SearchBox({ value, onChange, placeholder, label, big }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; big?: boolean }) {
  const { lang } = useSession();
  const on = !!value.trim();
  return (
    <View
      style={[
        { flexDirection: "row", alignItems: "center", gap: 8, height: big ? 52 : 48, paddingStart: big ? 14 : 12, paddingEnd: 6, borderRadius: big ? 16 : 14, backgroundColor: big ? "#FFFFFF" : "#F8FAFC", borderWidth: 1, borderColor: on ? "#FACC15" : "#E2E8F0" },
        big ? cardShadow : null,
      ]}>
      <Icon name="search" size={big ? 20 : 18} color="#64748B" width={2.2} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#94A3B8"
        accessibilityLabel={label}
        autoCorrect={false}
        autoCapitalize="none"
        style={[{ flex: 1, minWidth: 0, height: big ? 48 : 44, fontFamily: fonts.body, fontSize: 16, color: "#0F172A", textAlign: lang === "ar" ? "right" : "left" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
      />
      {on ? (
        <Press onPress={() => onChange("")} accessibilityLabel={t("patients.clear", lang)} style={{ width: big ? 40 : 36, height: big ? 40 : 36, borderRadius: 20, backgroundColor: big ? "#F1F5F9" : "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
          <Icon name="x" size={big ? 16 : 14} width={2.6} />
        </Press>
      ) : null}
    </View>
  );
}

const STAGE_DOT: Record<Stage3, string> = { done: "#0F172A", ongoing: "#2563EB", planned: "#FFFFFF" };

/** The filter chips: a dot for a stage (hollow and dashed for "planned"), black when picked. */
export function Chips<T extends string>({ chips, onPick, extra }: { chips: Array<FilterChip<T>>; onPick: (id: T) => void; extra?: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingBottom: 2 }} style={{ flexGrow: 0 }}>
      {chips.map((c) => (
        <Press
          key={c.id}
          onPress={() => onPick(c.id)}
          accessibilityState={{ selected: c.on }}
          style={{ height: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: c.on ? "#111318" : "#E2E8F0", backgroundColor: c.on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}>
          {c.stage ? (
            <View
              style={[
                { width: 8, height: 8, borderRadius: 4, backgroundColor: STAGE_DOT[c.stage] },
                c.stage === "planned" ? { borderWidth: 1.5, borderStyle: "dashed", borderColor: c.on ? "#FFFFFF" : "#64748B", backgroundColor: c.on ? "#111318" : "#FFFFFF" } : c.on && c.stage === "done" ? { borderWidth: 1.5, borderColor: "#FFFFFF" } : null,
              ]}
            />
          ) : null}
          <Txt size={14} weight="600" color={c.on ? "#FFFFFF" : "#0F172A"}>
            {c.label}
          </Txt>
        </Press>
      ))}
      {extra}
    </ScrollView>
  );
}

/** The yellow tooth badge with the small drawing under it. */
export function ToothBadge({ tooth, art, small }: { tooth: string; art: { layers: Layer[]; flip: string } | null; small?: boolean }) {
  // "UR6 +2": the badge holds the first tooth; "+2 more" sits under it, so the tooth is never cut.
  const [first, more] = tooth.split(" +");
  return (
    <View style={{ width: small ? 52 : 58, alignItems: "center", gap: small ? 4 : 6 }}>
      <View style={{ alignSelf: "stretch", height: small ? 26 : 28, paddingHorizontal: 4, borderRadius: 8, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
        <Txt m size={small ? 12 : 13} weight="700" color="#7A5C00" center numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
          {first}
        </Txt>
      </View>
      {more ? (
        <Txt size={11} weight="600" color="#7A5C00" center numberOfLines={1} style={{ marginTop: -2 }}>
          +{more}
        </Txt>
      ) : null}
      {art ? <Tooth layers={art.layers} flip={art.flip} width={small ? 26 : 30} height={small ? 40 : 46} /> : null}
    </View>
  );
}

/** A plain white card holding one sentence. */
export function Say({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <View style={{ paddingVertical: 24, paddingHorizontal: 16, borderRadius: 20, backgroundColor: "#FFFFFF", gap: 12, alignItems: "flex-start" }}>
      <Txt color="#475569" lh={1.5}>
        {text}
      </Txt>
      {children}
    </View>
  );
}
