/**
 * Me → "My month" — design/prototype/Me.dc.html: days worked, hours, late minutes and (when the
 * clinic shows it) the dentist's own share this month, with every day under "See every day".
 */
import { useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useMyMonth } from "~/data/useMyMonth";
import { useStaffRow } from "~/data/useStaffRow";
import { monthName, monthTiles, myMonth, myShare } from "~/logic/month";
import { shadow } from "~/theme";

import { Enter } from "./Motion";
import { Press } from "./Press";
import { Txt } from "./Txt";

export function MyMonthCard() {
  const { session, lang } = useSession();
  const { now, today } = useClock();
  const staffRow = useStaffRow();
  const data = useMyMonth();
  const [days, setDays] = useState(false);
  if (session.phase !== "in") return null;
  const ar = lang === "ar";
  const month = myMonth(data.punches ?? [], staffRow.schedule, today, now, lang);
  const me = { staffId: session.me.staffId, name: session.me.name, commissionPct: staffRow.commissionPct };
  const tiles = monthTiles(month, { show: data.showShare, amount: data.payments ? myShare(data.payments, me, today) : null, pct: staffRow.commissionPct }, lang);
  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, padding: 16, gap: 12 }, shadow.hairline]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <Txt m weight="700">
          {ar ? `شهري · ${monthName(today, lang)}` : `My month · ${monthName(today, lang)}`}
        </Txt>
        <Txt size={13} color="#64748B">
          {ar ? "لحد دلوقتي" : "so far"}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {tiles.map((tile) => (
          <View key={tile.label} style={{ flexBasis: "47%", flexGrow: 1, borderRadius: 16, backgroundColor: tile.tone === "money" ? "#FEF9C3" : "#F8FAFC", padding: 12, gap: 2 }}>
            <Txt size={13} weight="600" color="#64748B">
              {tile.label}
            </Txt>
            <Txt m size={20} weight="700" color={tile.tone === "warn" ? "#92400E" : "#0F172A"}>
              {data.punches || tile.tone === "money" ? tile.value : "…"}
            </Txt>
            <Txt size={12} color="#64748B">
              {tile.note}
            </Txt>
          </View>
        ))}
      </View>
      <Press onPress={() => setDays((v) => !v)} accessibilityState={{ expanded: days }} style={{ height: 44, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
        <Txt size={15} weight="600">
          {days ? (ar ? "اخفي الأيام" : "Hide days") : ar ? "شوف كل الأيام" : "See every day"}
        </Txt>
      </Press>
      {days ? (
        <Enter>
          {month.rows.length ? null : (
            <Txt size={15} color="#64748B">
              {ar ? "مفيش حضور مسجّل الشهر ده." : "No clock-ins this month yet."}
            </Txt>
          )}
          {month.rows.map((d) => (
            <View key={d.ymd} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt size={15} weight="600">
                  {d.day}
                </Txt>
                <Txt size={13} color="#64748B">
                  {d.times}
                </Txt>
              </View>
              {d.late ? (
                <View style={{ height: 24, paddingHorizontal: 8, borderRadius: 999, backgroundColor: "#FEF3C7", justifyContent: "center" }}>
                  <Txt size={12} weight="700" color="#92400E">
                    {d.late}
                  </Txt>
                </View>
              ) : null}
              <Txt m size={15} weight="600">
                {d.hours}
              </Txt>
            </View>
          ))}
        </Enter>
      ) : null}
    </View>
  );
}
