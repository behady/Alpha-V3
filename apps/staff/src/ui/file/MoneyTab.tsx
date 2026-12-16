/** Money — design/prototype/Profile.dc.html: read only, and only for a dentist the owner allowed. */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { PatientMoney } from "~/data/usePatientMoney";
import type { MoneyRow, MoneyView } from "~/logic/money";
import { t } from "~/logic/strings";

import { Press } from "../Press";
import { Txt } from "../Txt";
import { Say, cardShadow } from "./Bits";

function Block({ title, count, empty, rows, totalLabel, total }: { title: string; count: string; empty?: string; rows: MoneyRow[]; totalLabel: string; total: string }) {
  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 4 }, cardShadow]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingBottom: 4 }}>
        <Txt m weight="700">
          {title}
        </Txt>
        <Txt size={13} color="#64748B">
          {count}
        </Txt>
      </View>
      {!rows.length && empty ? <Txt color="#475569">{empty}</Txt> : null}
      {rows.map((r, i) => (
        <View key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: "#EEF2F6" }}>
          <View style={{ minWidth: 48, height: 26, paddingHorizontal: 6, borderRadius: 8, backgroundColor: r.tagBg, alignItems: "center", justifyContent: "center" }}>
            <Txt m size={12} weight="700" color={r.tagInk}>
              {r.tag}
            </Txt>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt lh={1.35}>{r.name}</Txt>
            {r.meta ? (
              <Txt size={13} color="#64748B">
                {r.meta}
              </Txt>
            ) : null}
          </View>
          <Txt m weight="600" color={r.ink}>
            {r.amount}
          </Txt>
        </View>
      ))}
      {rows.length ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: 12, marginTop: 4, borderTopWidth: 1, borderTopColor: "#E2E8F0" }}>
          <Txt size={13} weight="600" color="#64748B">
            {totalLabel}
          </Txt>
          <Txt m size={18} weight="700">
            {total}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

export function MoneyTab({ money, view }: { money: PatientMoney; view: MoneyView | null }) {
  const { lang } = useSession();
  if (!view) {
    if (money.phase === "loading" || money.phase === "idle") return <Say text={t("money.loading", lang)} />;
    if (money.phase === "refused") return <Say text={t("money.refused", lang)} />;
    return (
      <Say text={t(money.phase === "offline" ? "money.offline" : "money.failed", lang)}>
        <Press onPress={money.retry} style={{ height: 44, paddingHorizontal: 16, borderRadius: 12, backgroundColor: "#111318", justifyContent: "center" }}>
          <Txt weight="600" color="#FFFFFF">
            {t("money.retry", lang)}
          </Txt>
        </Press>
      </Say>
    );
  }
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {view.boxes.map((b) => (
          <View key={b.label} style={{ flex: 1, minWidth: 0, backgroundColor: b.warn ? "#FEF3C7" : "#FFFFFF", borderRadius: 16, padding: 12, gap: 4 }}>
            <Txt size={13} weight="600" color={b.warn ? "#7A5C00" : "#64748B"} numberOfLines={1}>
              {b.label}
            </Txt>
            <Txt m weight="700" color={b.warn ? "#7A5C00" : "#0F172A"} numberOfLines={1} adjustsFontSizeToFit>
              {b.value}
            </Txt>
          </View>
        ))}
      </View>
      {view.awaiting ? (
        <View style={{ paddingVertical: 12, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#EFF6FF" }}>
          <Txt size={14} lh={1.45} color="#1E40AF">
            {view.awaiting}
          </Txt>
        </View>
      ) : null}
      {view.split ? (
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 10 }, cardShadow]}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingBottom: 4 }}>
            <Txt m weight="700">
              {t("money.who", lang)}
            </Txt>
            <Txt size={13} color="#64748B">
              {view.pays.total}
            </Txt>
          </View>
          <View style={{ flexDirection: "row", height: 12, borderRadius: 6, overflow: "hidden", backgroundColor: "#F1F5F9" }}>
            <View style={{ width: `${view.split.patientPct}%`, backgroundColor: "#111318" }} />
            <View style={{ width: `${view.split.insurerPct}%`, backgroundColor: "#93C5FD" }} />
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            {[
              ["#111318", `${t("money.patient", lang)} · ${view.split.patient}`],
              ["#93C5FD", `${view.split.insurerName} · ${view.split.insurer}`],
            ].map(([c, text]) => (
              <View key={c} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: c }} />
                <Txt size={14}>{text}</Txt>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      <Block title={t("money.charged", lang)} count={view.charged.count} empty={t("money.noCharged", lang)} rows={view.charged.rows} totalLabel={t("money.totalCharged", lang)} total={view.charged.total} />
      <Block title={t("money.pays", lang)} count={view.pays.count} empty={t("money.noPays", lang)} rows={view.pays.rows} totalLabel={t("money.totalPaid", lang)} total={view.pays.total} />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingVertical: 14, paddingHorizontal: 16, borderRadius: 16, backgroundColor: view.owed.bg }}>
        <Txt size={14} weight="700" color={view.owed.ink}>
          {view.owed.label}
        </Txt>
        <Txt m size={20} weight="700" color={view.owed.ink}>
          {view.owed.value}
        </Txt>
      </View>
      {view.agreed.rows.length ? <Block title={t("money.agreed", lang)} count={view.agreed.count} rows={view.agreed.rows} totalLabel={t("money.whenDone", lang)} total={view.agreed.total} /> : null}
      <Txt size={13} color="#64748B" lh={1.5} style={{ paddingHorizontal: 4 }}>
        {t("money.readOnly", lang)}
      </Txt>
    </View>
  );
}
