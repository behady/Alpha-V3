/**
 * "Up next" and the treatment history on a booking's card — design/prototype/Main.dc.html. Reading
 * only: a row opens its procedure note once that part is built.
 */
import { seesPatientMoney } from "@/lib/permissions";
import { useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { usePatientNotes, useToothNumbering } from "~/data/usePatientNotes";
import { treatView } from "~/logic/treat";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Tooth } from "./Tooth";
import { Txt } from "./Txt";

export function TreatBox({ patientId, apptId, isToday, dark }: { patientId: string; apptId: string; isToday: boolean; dark?: boolean }) {
  const { lang, role, permissions } = useSession();
  const { today } = useClock();
  const numbering = useToothNumbering();
  const notes = usePatientNotes(patientId, true);
  const [open, setOpen] = useState(false);
  if (!patientId || !notes) return null;
  const view = treatView(notes, apptId, { isToday, showMoney: seesPatientMoney(role, permissions), numbering, today, lang });
  const line = dark ? "rgba(245,246,248,0.24)" : "#E2E8F0";
  const ink = dark ? "#F5F6F8" : "#0F172A";
  const sub = dark ? "rgba(245,246,248,0.64)" : "#64748B";
  const label = dark ? "rgba(245,246,248,0.72)" : dark === undefined ? "#64748B" : "#475569";
  const badge = (tooth: string) => (
    <View style={{ minWidth: 44, height: 28, paddingHorizontal: 8, borderRadius: 8, backgroundColor: dark ? "rgba(245,246,248,0.12)" : "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
      <Txt m size={13} weight="700" color={dark ? "#F5F6F8" : "#7A5C00"} numberOfLines={1}>
        {tooth}
      </Txt>
    </View>
  );
  return (
    <View style={{ borderWidth: 1, borderColor: line, borderRadius: 16, overflow: "hidden" }}>
      <View style={{ paddingVertical: 12, paddingHorizontal: 16, gap: 8 }}>
        <Txt size={13} weight="600" color={label}>
          {view.nextLabel}
        </Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {badge(view.next.tooth)}
          <Txt weight="600" lh={1.35} color={ink} style={{ flex: 1 }}>
            {view.next.name}
          </Txt>
          {view.next.price ? (
            <Txt m weight="600" color={ink}>
              {view.next.price}
            </Txt>
          ) : null}
        </View>
      </View>
      <Press onPress={() => setOpen((v) => !v)} accessibilityState={{ expanded: open }} style={{ height: 48, borderTopWidth: 1, borderTopColor: line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 }}>
        <Txt size={13} weight="600" color={ink}>
          {view.summary}
        </Txt>
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Icon name="chevronDown" size={16} color={ink} width={2.5} />
        </View>
      </Press>
      {open ? (
        <View style={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
          {view.groups.map((g) => (
            <View key={g.title} style={{ gap: 8 }}>
              <Txt size={13} weight="600" color={sub}>
                {g.title}
              </Txt>
              {g.rows.map((r) => (
                <View key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingVertical: 4 }}>
                  <View style={{ width: 48, alignItems: "center", gap: 6 }}>
                    {badge(r.tooth)}
                    {r.art ? <Tooth layers={r.art.layers} flip={r.art.flip} width={30} height={46} /> : null}
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Txt lh={1.35} color={ink}>
                      {r.name}
                    </Txt>
                    {r.meta ? (
                      <Txt size={13} color={sub}>
                        {r.meta}
                      </Txt>
                    ) : null}
                  </View>
                  {r.price ? (
                    <Txt m weight="600" color={ink}>
                      {r.price}
                    </Txt>
                  ) : null}
                </View>
              ))}
            </View>
          ))}
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: 12, borderTopWidth: 1, borderTopColor: line }}>
            <Txt size={13} weight="600" color={label}>
              {view.leftLabel}
            </Txt>
            {view.leftTotal ? (
              <Txt m size={20} weight="700" color={ink}>
                {view.leftTotal}
              </Txt>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
