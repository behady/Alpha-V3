/**
 * Small parts the Stock page's tabs and sheets share: the number stepper a count is typed with, a
 * text box, a list to pick one thing from, and the page's pills and tags.
 */
import { parseCount, toAsciiDigits } from "@/lib/stock/input";
import { matches } from "@/lib/stock/math";
import { useState } from "react";
import { Image, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fonts } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { Txt } from "~/ui/Txt";

import { Label } from "./BookingSheet";
import { Sheet, SheetHead } from "./Patients";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;

/**
 * How many: minus, the number, plus. The number can be typed too (Arabic digits are digits), and an
 * empty box while typing is "no answer yet", never zero.
 */
export function Stepper({ value, onChange, min = 0, changed = false, label }: { value: number; onChange: (n: number) => void; min?: number; changed?: boolean; label: string }) {
  const [text, setText] = useState<string | null>(null);
  const step = (by: number) => {
    const next = Math.max(min, value + by);
    if (text !== null) setText(String(next));
    onChange(next);
  };
  const round = { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" } as const;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, direction: "ltr" }}>
      <Press accessibilityLabel={`${label} −1`} onPress={() => step(-1)} disabled={value <= min} style={[round, value <= min ? { opacity: 0.4 } : null]}>
        <Txt m size={20} weight="700">
          −
        </Txt>
      </Press>
      <TextInput
        accessibilityLabel={label}
        value={text ?? String(value)}
        onFocus={() => setText(String(value))}
        onBlur={() => setText(null)}
        onChangeText={(raw) => {
          const clean = toAsciiDigits(raw).replace(/[^\d]/g, "").slice(0, 5);
          setText(clean);
          const n = parseCount(clean, { min });
          if (n != null) onChange(n);
        }}
        keyboardType="number-pad"
        selectTextOnFocus
        style={[{ width: 58, height: 44, borderRadius: 12, borderWidth: changed ? 2 : 1, borderColor: changed ? "#FACC15" : "#E2E8F0", backgroundColor: changed ? "#FEF9E6" : "#FFFFFF", textAlign: "center", fontSize: 18, color: "#0F172A", fontFamily: fonts.heading, padding: 0 }, noOutline]}
      />
      <Press accessibilityLabel={`${label} +1`} onPress={() => step(1)} style={round}>
        <Txt m size={20} weight="700">
          +
        </Txt>
      </Press>
    </View>
  );
}

/** One line of text. `ltr` is for what is printed on a box (a brand, a barcode, a price): it stays left to right in Arabic too. */
export function TextBox({ label, value, onChange, placeholder, keyboard, ltr, a, max = 80 }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; keyboard?: "number-pad" | "decimal-pad"; ltr?: boolean; a: boolean; max?: number }) {
  // An Arabic name typed in the English app still reads from the right.
  const right = !ltr && (a || /[\u0600-\u06FF]/.test(value));
  return (
    <View style={{ gap: 6 }}>
      <Label>{label}</Label>
      <TextInput
        value={value}
        onChangeText={(v) => onChange(keyboard ? toAsciiDigits(v) : v)}
        placeholder={placeholder}
        placeholderTextColor="#94A3B8"
        keyboardType={keyboard}
        maxLength={max}
        accessibilityLabel={label}
        autoCorrect={false}
        style={[{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", paddingHorizontal: 14, fontSize: 17, color: "#0F172A", fontFamily: right ? fonts.ar : fonts.body, textAlign: right ? "right" : "left" }, noOutline]}
      />
    </View>
  );
}

/** The search line on top of a list. */
export function SearchBox({ value, onChange, placeholder, a }: { value: string; onChange: (v: string) => void; placeholder: string; a: boolean }) {
  return (
    <View style={{ height: 52, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", paddingHorizontal: 14, gap: 10 }}>
      <Icon name="search" size={18} color="#64748B" />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#94A3B8"
        accessibilityLabel={placeholder}
        autoCorrect={false}
        returnKeyType="search"
        style={[{ flex: 1, height: 50, fontSize: 16, color: "#0F172A", fontFamily: a ? fonts.ar : fonts.body, textAlign: a ? "right" : "left", padding: 0 }, noOutline]}
      />
      {value ? (
        <Press accessibilityLabel={a ? "امسح البحث" : "Clear the search"} onPress={() => onChange("")} style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" }}>
          <Icon name="x" size={16} color="#64748B" />
        </Press>
      ) : null}
    </View>
  );
}

export type PickOption = { id: string; label: string; sub?: string; tag?: string };

/** A list to pick one thing from (a drawer, an item, a unit). Long lists get a search line. */
export function PickSheet({ title, sub = "", options, picked, onPick, onClose, a, empty }: { title: string; sub?: string; options: PickOption[]; picked?: string; onPick: (id: string) => void; onClose: () => void; a: boolean; empty?: string }) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const shown = q.trim() ? options.filter((o) => matches([o.label, o.sub || "", o.tag || ""], q)) : options;
  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={title} sub={sub} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {options.length > 8 ? <SearchBox a={a} value={q} onChange={setQ} placeholder={a ? "دوّر…" : "Search…"} /> : null}
        <View style={{ borderRadius: 16, backgroundColor: "#FFFFFF", overflow: "hidden" }}>
          {shown.map((o, i) => (
            <Press
              key={o.id}
              onPress={() => onPick(o.id)}
              accessibilityState={{ selected: picked === o.id }}
              style={{ minHeight: 56, paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: i ? 1 : 0, borderTopColor: "#F1F5F9", backgroundColor: picked === o.id ? "#F1F5F9" : "#FFFFFF" }}
            >
              {o.tag ? <CodeBadge code={o.tag} /> : null}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt size={15} weight={picked === o.id ? "700" : "600"} numberOfLines={2}>
                  {o.label}
                </Txt>
                {o.sub ? (
                  <Txt size={13} color="#64748B" numberOfLines={1}>
                    {o.sub}
                  </Txt>
                ) : null}
              </View>
              {picked === o.id ? <Icon name="tick" size={18} /> : null}
            </Press>
          ))}
          {!shown.length ? (
            <View style={{ padding: 18 }}>
              <Txt size={14} color="#64748B" center>
                {empty || (a ? "مفيش نتيجة." : "Nothing found.")}
              </Txt>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  );
}

/** A drawer's code as it is printed on the drawer: always left to right, always in ink. */
export function CodeBadge({ code, big }: { code: string; big?: boolean }) {
  return (
    <View style={{ paddingHorizontal: big ? 10 : 7, height: big ? 30 : 22, borderRadius: big ? 9 : 7, backgroundColor: "#111318", justifyContent: "center", direction: "ltr" }}>
      <Txt m size={big ? 15 : 12} weight="700" color="#FFFFFF">
        {code}
      </Txt>
    </View>
  );
}

/** "low" / "finished": yellow is a fill here, with ink on it. */
export function LowTag({ kind, a }: { kind: "low" | "finished"; a: boolean }) {
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: "#FACC15", justifyContent: "center" }}>
      <Txt size={12} weight="700" color="#1A1206">
        {kind === "finished" ? (a ? "خلص" : "finished") : a ? "ناقص" : "low"}
      </Txt>
    </View>
  );
}

export function Pill({ label, onPress, dark, danger, busy, disabled, icon }: { label: string; onPress: () => void; dark?: boolean; danger?: boolean; busy?: boolean; disabled?: boolean; icon?: "plus" | "camera" | "pencil" }) {
  const ink = dark ? "#FFFFFF" : danger ? "#B91C1C" : "#0F172A";
  return (
    <Press
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled || busy}
      style={{ height: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: dark ? 0 : 1, borderColor: danger ? "#FECACA" : "#E2E8F0", backgroundColor: dark ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, opacity: disabled ? 0.45 : 1 }}
    >
      {busy ? <Spinner size={16} color={ink} /> : icon ? <Icon name={icon} size={16} color={ink} /> : null}
      <Txt size={14} weight="600" color={ink}>
        {label}
      </Txt>
    </Press>
  );
}

/** The one main button of a screen. `yellow` is the page's single accent: Save count, Receive. */
export function MainButton({ label, onPress, busy, disabled, yellow }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; yellow?: boolean }) {
  const off = !!disabled;
  const bg = off ? "#94A3B8" : yellow ? "#FACC15" : "#111318";
  const ink = off ? "#FFFFFF" : yellow ? "#1A1206" : "#FFFFFF";
  return (
    <Press accessibilityLabel={label} onPress={onPress} disabled={off || busy} style={{ minHeight: 56, borderRadius: 18, backgroundColor: bg, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 }}>
      {busy ? (
        <Spinner size={20} color={ink} />
      ) : (
        <Txt size={16} weight="700" color={ink} center>
          {label}
        </Txt>
      )}
    </Press>
  );
}

/** A photo of the thing, when the clinic took one. Nothing is drawn in its place: no photo, no box. */
export function Thumb({ uri, size = 48 }: { uri: string | null; size?: number }) {
  if (!uri) return null;
  return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: 10, backgroundColor: "#F1F5F9" }} />;
}

/** A plain sentence in a white card: a page with nothing to show, or a step the person may not take. */
export function Notice({ text }: { text: string }) {
  return (
    <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 22 }}>
      <Txt size={15} lh={1.5} color="#475569" center>
        {text}
      </Txt>
    </View>
  );
}

export function Warn({ text }: { text: string }) {
  if (!text) return null;
  return (
    <Txt size={14} lh={1.4} weight="600" color="#B91C1C">
      {text}
    </Txt>
  );
}
