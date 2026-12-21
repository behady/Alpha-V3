/**
 * Prescriptions — every prescription written for this patient, newest first, a way to write one,
 * and for each: send it to the patient on WhatsApp, or open it as a PDF to save or print.
 */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { RxCard } from "~/logic/rx";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Txt } from "../Txt";
import { Say, cardShadow } from "./Bits";

/** `busy`: "send:<id>" or "pdf:<id>" while that one is being made. */
export function RxTab({ cards, canWrite, busy, error, onNew, onSend, onPdf }: { cards: RxCard[] | null; canWrite: boolean; busy: string; error: { id: string; text: string } | null; onNew: () => void; onSend: (card: RxCard) => void; onPdf: (card: RxCard) => void }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  return (
    <View style={{ gap: 12 }}>
      {canWrite ? (
        <Press onPress={onNew} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon name="plus" size={18} width={2.4} color="#FFFFFF" />
          <Txt weight="600" color="#FFFFFF">
            {ar ? "روشتة جديدة" : "New prescription"}
          </Txt>
        </Press>
      ) : null}
      {cards === null ? <Say text={ar ? "بنحمّل الروشتات…" : "Loading the prescriptions…"} /> : null}
      {cards && !cards.length ? <Say text={ar ? "مفيش روشتات للمريض ده لسه." : "No prescriptions for this patient yet."} /> : null}
      {(cards ?? []).map((c) => {
        const sending = busy === `send:${c.id}`;
        const making = busy === `pdf:${c.id}`;
        return (
          <View key={c.id} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 8 }, cardShadow]}>
            <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
              <Txt m weight="700">
                {c.day}
              </Txt>
              {c.doctor ? (
                <Txt size={13} color="#64748B" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {c.doctor}
                </Txt>
              ) : null}
            </View>
            {c.diagnosis ? (
              <Txt size={14} color="#475569" lh={1.4}>
                {c.diagnosis}
              </Txt>
            ) : null}
            {c.empty ? <Txt color="#64748B">{c.empty}</Txt> : null}
            {c.drugs.map((d, i) => (
              <View key={`${d.name}:${i}`} style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6", gap: 2 }}>
                <Txt weight="600" lh={1.35}>
                  {d.name}
                </Txt>
                {d.dose ? (
                  <Txt size={14} color="#475569" lh={1.4}>
                    {d.dose}
                  </Txt>
                ) : null}
                {d.note ? (
                  <Txt size={13} color="#64748B" lh={1.4}>
                    {d.note}
                  </Txt>
                ) : null}
              </View>
            ))}
            {c.drugs.length ? (
              <View style={{ flexDirection: "row", gap: 8, paddingTop: 8 }}>
                {canWrite ? (
                  <Press
                    onPress={() => onSend(c)}
                    disabled={!!busy}
                    accessibilityLabel={ar ? `ابعت روشتة ${c.day} واتساب` : `Send the ${c.day} prescription on WhatsApp`}
                    style={{ flex: 1, height: 48, borderRadius: 14, backgroundColor: "#DCFCE7", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: busy && !sending ? 0.5 : 1 }}>
                    <Icon name="chat" size={18} width={2.2} color="#166534" />
                    <Txt weight="700" color="#166534" numberOfLines={1}>
                      {sending ? (ar ? "بيبعت…" : "Sending…") : ar ? "واتساب" : "WhatsApp"}
                    </Txt>
                  </Press>
                ) : null}
                <Press
                  onPress={() => onPdf(c)}
                  disabled={!!busy}
                  accessibilityLabel={ar ? `افتح روشتة ${c.day} PDF` : `Open the ${c.day} prescription as a PDF`}
                  style={{ flex: 1, height: 48, borderRadius: 14, backgroundColor: "#F1F5F9", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: busy && !making ? 0.5 : 1 }}>
                  <Icon name="download" size={18} width={2.2} color="#111318" />
                  <Txt weight="700" numberOfLines={1}>{making ? (ar ? "بيجهّز…" : "Opening…") : ar ? "PDF / طباعة" : "PDF / Print"}</Txt>
                </Press>
              </View>
            ) : null}
            {error && error.id === c.id ? (
              <Txt size={14} weight="600" color="#B91C1C" lh={1.4}>
                {error.text}
              </Txt>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
