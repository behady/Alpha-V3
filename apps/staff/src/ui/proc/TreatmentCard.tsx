/** The procedure note's Treatment card — design/prototype/Procedure.dc.html: the search, then who pays, the price and the discount. */
import { Platform, TextInput, View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { clearService, nextPayer, pickService, type Catalog, type ProcState, type ProcView } from "~/logic/procedure";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Txt } from "../Txt";
import { procCard } from "./TeethCard";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;
/** Digits only; `dot` lets one decimal point through (a percent, a price with piastres). */
const digits = (v: string, dot: boolean) => (dot ? v.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1") : v.replace(/[^0-9]/g, ""));
const field = { height: 56, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", justifyContent: "center", gap: 2 } as const;

/** `option`: a step of a plan option — private price only, no discount (those are given on the website). */
export function TreatmentCard({ view, state, set, catalog, planOnly, option }: { view: ProcView; state: ProcState; set: (next: ProcState) => void; catalog: Catalog; planOnly: boolean; option?: boolean }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  const number = { padding: 0, height: 22, fontFamily: fonts.heading, fontSize: 16, color: "#0F172A", textAlign: ar ? "right" : "left" } as const;
  return (
    <View style={[procCard, { paddingVertical: 20, paddingHorizontal: 16, gap: 16 }]}>
      <Txt m size={20} weight="700">
        {t("proc.treatment", lang)}
      </Txt>
      {state.service ? (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: "#FEF3C7" }}>
            <Txt weight="600" lh={1.35} style={{ flex: 1 }}>
              {view.serviceLabel}
            </Txt>
            <Press onPress={() => set(clearService(state))} style={{ height: 36, paddingHorizontal: 12, borderRadius: 999, backgroundColor: "#FFFFFF", justifyContent: "center" }}>
              <Txt size={13} weight="600">
                {t("proc.change", lang)}
              </Txt>
            </Press>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {option ? null : <Press onPress={() => set(nextPayer(state, catalog))} style={[field, { flex: 1, minWidth: 0, backgroundColor: "#FFFFFF", alignItems: "flex-start" }]}>
              <Txt size={13} color="#64748B" numberOfLines={1}>
                {t("proc.whoPays", lang)}
              </Txt>
              <Txt weight="600" numberOfLines={1}>
                {view.payerLabel}
              </Txt>
            </Press>}
            {view.showMoney ? (
              <View style={[field, { flex: 1, minWidth: 0 }]}>
                <Txt size={13} color="#64748B" numberOfLines={1}>
                  {view.priceLabel}
                </Txt>
                <TextInput value={state.price} onChangeText={(v) => set({ ...state, price: digits(v, true) })} inputMode="decimal" accessibilityLabel={t("proc.priceAria", lang)} style={[number, noOutline]} />
              </View>
            ) : null}
          </View>
          {planOnly && !option ? (
            <Txt size={13} color="#64748B" lh={1.5}>
              {t("proc.planOnly", lang)}
            </Txt>
          ) : null}
          {view.showMoney && !option ? (
            <>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={[field, { flex: 1, minWidth: 0 }]}>
                  <Txt size={13} color="#64748B">
                    {t("proc.discount", lang)}
                  </Txt>
                  <TextInput
                    value={state.discount}
                    onChangeText={(v) => set({ ...state, discount: digits(v, state.dmode === "pct") })}
                    inputMode="decimal"
                    placeholder="0"
                    placeholderTextColor="#94A3B8"
                    accessibilityLabel={t("proc.discount", lang)}
                    style={[number, noOutline]}
                  />
                </View>
                <View style={{ flexDirection: "row", padding: 4, borderRadius: 14, backgroundColor: "#F1F5F9" }}>
                  {(["egp", "pct"] as const).map((m) => {
                    const on = state.dmode === m;
                    return (
                      <Press key={m} onPress={() => set({ ...state, dmode: m })} accessibilityLabel={t(m === "egp" ? "proc.discEgp" : "proc.discPct", lang)} accessibilityState={{ selected: on }} style={{ width: 56, height: 48, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: on ? "#FFFFFF" : "transparent" }}>
                        <Txt size={m === "egp" ? 13 : 16} weight="600" color={on ? "#0F172A" : "#64748B"}>
                          {m === "egp" ? t("proc.egp", lang) : "%"}
                        </Txt>
                      </Press>
                    );
                  })}
                </View>
              </View>
              {view.discLine ? (
                <Txt size={13} lh={1.5} weight={view.over ? "600" : "400"} color={view.over ? "#B91C1C" : "#64748B"} style={{ paddingHorizontal: 4 }}>
                  {view.discLine}
                </Txt>
              ) : null}
              {view.reasons.length ? (
                <View style={{ gap: 8 }}>
                  <Txt size={13} weight="600" color="#64748B" style={{ paddingHorizontal: 4 }}>
                    {t("proc.why", lang)}
                  </Txt>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {view.reasons.map((r) => (
                      <Press key={r.id} onPress={() => set({ ...state, reason: r.id })} accessibilityState={{ selected: r.on }} style={{ height: 44, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: r.on ? "#111318" : "#E2E8F0", backgroundColor: r.on ? "#111318" : "#FFFFFF", justifyContent: "center" }}>
                        <Txt size={14} weight="600" color={r.on ? "#FFFFFF" : "#0F172A"}>
                          {r.label}
                        </Txt>
                      </Press>
                    ))}
                  </View>
                </View>
              ) : null}
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: view.over ? "#FEF2F2" : "#F5F6F8" }}>
                <Txt size={13} color="#475569" style={{ flex: 1 }}>
                  {view.payNote}
                </Txt>
                <Txt m size={20} weight="700">
                  {view.payTotal}
                </Txt>
              </View>
            </>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <View style={{ height: 48, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Icon name="search" size={18} color="#64748B" />
            <TextInput
              value={state.query}
              onChangeText={(v) => set({ ...state, query: v })}
              placeholder={t("proc.search", lang)}
              placeholderTextColor="#94A3B8"
              accessibilityLabel={t("proc.search", lang)}
              autoCorrect={false}
              autoCapitalize="none"
              style={[{ flex: 1, minWidth: 0, height: 44, fontFamily: ar ? fonts.ar : fonts.body, fontSize: 16, color: "#0F172A", textAlign: ar ? "right" : "left" }, noOutline]}
            />
          </View>
          <Txt size={13} weight="600" color="#64748B">
            {view.resultsTitle}
          </Txt>
          {view.results.map((r) => (
            <Press
              key={r.id}
              onPress={() => {
                const svc = catalog.services.find((s) => s.id === r.id);
                if (svc) set(pickService(state, svc, catalog));
              }}
              style={{ height: 52, paddingHorizontal: 16, borderRadius: 14, backgroundColor: "#F5F6F8", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <Txt numberOfLines={1} style={{ flex: 1 }}>
                {r.label}
              </Txt>
              {r.price ? (
                <Txt m weight="600">
                  {r.price}
                </Txt>
              ) : null}
            </Press>
          ))}
        </View>
      )}
    </View>
  );
}
