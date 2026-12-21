/**
 * Ortho — the patient's braces case as the website keeps it: the agreed total, what came in, the
 * rest of the plan (not a debt), and the one red line: an instalment past its day.
 */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { PatientMoney } from "~/data/usePatientMoney";
import type { OrthoCard } from "~/logic/ortho";
import { t } from "~/logic/strings";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Txt } from "../Txt";
import { Say, cardShadow } from "./Bits";

export function OrthoTab({ money, cards, canMoney, offer, onStart }: { money: PatientMoney; cards: OrthoCard[]; canMoney: boolean; offer: { button: boolean; note: string }; onStart: () => void }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  if (!canMoney) return <Say text={ar ? "حساب التقويم بيظهر للي مسموح له يشوف حساب المريض. اطلبها من المالك." : "The ortho account shows for someone allowed to see patient money. Ask the owner."} />;
  if (money.phase === "loading" || money.phase === "idle") return <Say text={ar ? "بنحمّل حالة التقويم…" : "Loading the ortho case…"} />;
  if (money.phase === "refused") return <Say text={t("money.refused", lang)} />;
  if (money.phase !== "ready") {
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
  const start = offer.button ? (
    <Press onPress={onStart} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
      <Icon name="plus" size={18} width={2.4} color="#FFFFFF" />
      <Txt weight="600" color="#FFFFFF">
        {ar ? "ابدأ حالة تقويم" : "Start an ortho case"}
      </Txt>
    </Press>
  ) : null;
  if (!cards.length) {
    return (
      <View style={{ gap: 12 }}>
        {start}
        <Say text={[ar ? "مفيش حالة تقويم للمريض ده." : "No ortho case for this patient.", offer.note].filter(Boolean).join(" ")} />
      </View>
    );
  }
  return (
    <View style={{ gap: 12 }}>
      {start}
      {cards.map((c, i) => (
        <View key={i} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 12 }, cardShadow]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ height: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: c.live ? "#DCFCE7" : "#F1F5F9", justifyContent: "center" }}>
              <Txt size={13} weight="700" color={c.live ? "#166534" : "#475569"}>
                {c.status}
              </Txt>
            </View>
            <Txt size={13} color="#64748B" numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
              {c.who}
            </Txt>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {c.boxes.map((b) => (
              <View key={b.label} style={{ flex: 1, minWidth: 0, paddingVertical: 12, paddingHorizontal: 10, borderRadius: 14, backgroundColor: "#F5F6F8", gap: 4 }}>
                <Txt size={12} weight="600" color="#64748B" numberOfLines={1}>
                  {b.label}
                </Txt>
                {/* The figure alone: three tiles are too narrow for the currency word, and the line under them carries it. */}
                <Txt m size={15} weight="700" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {b.value.replace(/\s+\D+$/, "")}
                </Txt>
              </View>
            ))}
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: "#EEF2F6", overflow: "hidden" }}>
            <View style={{ width: `${c.pct}%`, height: 8, borderRadius: 4, backgroundColor: "#16A34A" }} />
          </View>
          {c.late ? (
            <View style={{ paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA" }}>
              <Txt weight="600" color="#991B1B" lh={1.35}>
                {c.late}
              </Txt>
            </View>
          ) : null}
          {c.next ? <Txt lh={1.4}>{c.next}</Txt> : null}
          {c.last ? (
            <Txt size={14} color="#64748B" lh={1.4}>
              {c.last}
            </Txt>
          ) : null}
        </View>
      ))}
      <Txt size={13} color="#64748B" lh={1.45} style={{ paddingHorizontal: 4 }}>
        {ar ? "الباقي على الخطة مش مديونية. المتأخر بس هو اللي مطلوب دلوقتي. الدفع بيتسجل من الموقع." : "The rest of the plan is not a debt. Only a late instalment is owed now. Payments are taken on the website."}
      </Txt>
    </View>
  );
}
