/**
 * The desk's Stock page: the clinic's cupboard on a phone. Three tabs —
 *   - Cupboard: every room, cabinet and drawer; a search; what is running low. A drawer opens with
 *     its rows, where it is counted on its own and its items are added, edited, moved or removed;
 *   - Count: the walk through every drawer, saved as one count;
 *   - Delivery: the boxes that came, which adds them and posts the Supplies expense.
 * Every save goes through the website's `/api/stock` (logic/desk/stock.ts), so the website's stock
 * page and this one show the same cupboard. Building rooms and cabinets, the usage reports, printed
 * labels and "used on a patient" stay on the website.
 */
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useStock, type StockStore } from "~/data/useStock";
import { foundLines, roomsOf, STOCK_TABS, stockErrorText, stockRights, summary, type DeliveryLine, type LineRow, type StockMaps, type StockRights, type StockTab } from "~/logic/desk/stock";
import type { Lang } from "~/logic/format";
import { shadow } from "~/theme";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { Txt } from "~/ui/Txt";
import type { StockSnapshot } from "@/lib/stock/types";

import { CountWalk } from "./StockCount";
import { Delivery, DeliverySheets, type DeliverySheet } from "./StockDelivery";
import { DrawerSheet } from "./StockDrawer";
import { CodeBadge, LowTag, Notice, Pill, SearchBox, Thumb } from "./StockParts";

/** What every tab and sheet of the page is handed: the cupboard as it is now, and how to change it. */
export type StockCtx = { store: StockStore; snap: StockSnapshot; maps: StockMaps; rights: StockRights; clinicId: string; lang: Lang; a: boolean; today: string };

/** A delivery being typed. It is held by the page, so a look at the Cupboard tab does not lose it. */
export type DeliveryDraft = { supplier: string | null; date: string; invoiceUrl: string | null; lines: DeliveryLine[] };

export function Stock() {
  const { session, lang, role, permissions } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  const rights = stockRights(role, permissions);
  const store = useStock(rights.see);
  const [tab, setTab] = useState<StockTab>("cupboard");
  const [q, setQ] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [openId, setOpenId] = useState("");
  const [delivery, setDelivery] = useState<DeliveryDraft>({ supplier: null, date: "", invoiceUrl: null, lines: [] });
  const [deliverySheet, setDeliverySheet] = useState<DeliverySheet>(null);

  const { refreshIfStale } = store;
  useFocusEffect(
    useCallback(() => {
      refreshIfStale();
    }, [refreshIfStale])
  );

  if (!rights.see) {
    return (
      <View style={{ flex: 1, backgroundColor: "#F5F6F8", padding: 24, paddingTop: Math.max(40, insets.top + 24) }}>
        <Txt size={15} color="#475569" center>
          {a ? "صفحة المخزون محتاجة صلاحية «المخزون». اطلبها من صاحب العيادة." : "The Stock page needs the Stock permission. Ask the clinic owner."}
        </Txt>
      </View>
    );
  }

  const { snap, maps } = store;
  const ctx: StockCtx | null = snap && maps ? { store, snap, maps, rights, clinicId, lang, a, today } : null;
  const sum = ctx ? summary(ctx.snap, ctx.maps, today, lang) : null;
  const hasCupboard = !!ctx && ctx.snap.drawers.length > 0;

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView contentContainerStyle={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, paddingBottom: 120 + insets.bottom, gap: 14 }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 2 }}>
          <Txt m size={22} weight="700">
            {a ? "المخزون" : "Stock"}
          </Txt>
          <Txt size={13} color="#64748B">
            {hasCupboard && sum ? sum.headline : a ? "كل صنف له مكان واحد، والمكان له كود." : "Every item has one home, and the home has a code."}
          </Txt>
        </View>

        {!ctx ? (
          store.failed ? (
            <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 18, gap: 12, alignItems: "center" }, shadow.card]}>
              <Txt size={15} lh={1.45} color="#B91C1C" center>
                {stockErrorText(store.failed, lang) || (a ? "الدولاب ما اتحمّلش. جرّب تاني." : "Could not load the cupboard.")}
              </Txt>
              <Pill dark label={a ? "جرّب تاني" : "Try again"} onPress={store.reload} busy={store.loading} />
            </View>
          ) : (
            <View style={{ paddingVertical: 60, alignItems: "center" }}>
              <Spinner />
            </View>
          )
        ) : !hasCupboard ? (
          <Notice text={a ? "لسه مفيش دولاب. اعمل الغرف والدواليب من الموقع: المخزون ← الغرف، وبعدها هتلاقيها هنا." : "No cupboard yet. Build the rooms and cabinets on the website (Stock → Rooms); they will show here."} />
        ) : (
          <>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {STOCK_TABS.map((t) => {
                const on = t.id === tab;
                return (
                  <Press key={t.id} onPress={() => setTab(t.id)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1, height: 44, borderRadius: 22, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                    <Txt size={14} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                      {a ? t.ar : t.en}
                    </Txt>
                  </Press>
                );
              })}
            </View>
            {tab === "cupboard" ? (
              <Cupboard ctx={ctx} q={q} setQ={setQ} lowOnly={lowOnly} setLowOnly={setLowOnly} onOpen={setOpenId} onCount={() => setTab("count")} />
            ) : tab === "count" ? (
              <CountWalk ctx={ctx} onCupboard={() => setTab("cupboard")} />
            ) : (
              <Delivery ctx={ctx} draft={delivery} setDraft={setDelivery} openSheet={setDeliverySheet} onCupboard={() => setTab("cupboard")} />
            )}
          </>
        )}
      </ScrollView>
      {/* Sheets are drawn here, outside the scrolling list: inside it they would sit on the list, not on the screen. */}
      {ctx && openId && ctx.maps.drawers.has(openId) ? <DrawerSheet ctx={ctx} drawerId={openId} onClose={() => setOpenId("")} /> : null}
      {ctx && tab === "delivery" ? <DeliverySheets ctx={ctx} sheet={deliverySheet} draft={delivery} setDraft={setDelivery} onClose={() => setDeliverySheet(null)} /> : null}
    </View>
  );
}

function Cupboard({ ctx, q, setQ, lowOnly, setLowOnly, onOpen, onCount }: { ctx: StockCtx; q: string; setQ: (v: string) => void; lowOnly: boolean; setLowOnly: (on: boolean) => void; onOpen: (drawerId: string) => void; onCount: () => void }) {
  const { snap, maps, a, lang, today, rights } = ctx;
  const sum = summary(snap, maps, today, lang);
  const found = foundLines(snap, maps, q, lowOnly, a);
  const searching = !!q.trim() || lowOnly;
  const rooms = searching ? [] : roomsOf(snap, maps, a);
  return (
    <>
      <SearchBox a={a} value={q} onChange={setQ} placeholder={a ? "دوّر: صنف، ماركة، درج…" : "Search: an item, a brand, a drawer…"} />

      <View style={{ flexDirection: "row", gap: 10 }}>
        <Tile
          label={a ? "قربت تخلص" : "Running low"}
          value={String(sum.low)}
          sub={lowOnly ? (a ? "معروضين · دوس تشوف الكل" : "showing them · tap for all") : sum.low ? (a ? "دوس تشوفهم" : "tap to see them") : a ? "مفيش حاجة ناقصة" : "nothing is low"}
          yellow={sum.low > 0}
          on={lowOnly}
          onPress={sum.low > 0 || lowOnly ? () => setLowOnly(!lowOnly) : undefined}
        />
        <Tile
          label={a ? "العدّ" : "Count"}
          value={sum.countDue ? (a ? "مستحق" : "Due") : a ? "تم" : "Done"}
          sub={`${a ? "آخر عدّ" : "last"} ${sum.lastCount}`}
          yellow={sum.countDue}
          onPress={rights.count ? onCount : undefined}
        />
      </View>

      {searching ? (
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, overflow: "hidden" }, shadow.card]}>
          <View style={{ paddingHorizontal: 14, paddingVertical: 12 }}>
            <Txt size={13} weight="600" color="#64748B">
              {`${lowOnly ? (a ? "قربت تخلص" : "Running low") : a ? "النتيجة" : "Found"} · ${found.total}`}
            </Txt>
          </View>
          {found.rows.map((r) => (
            <FoundRow key={r.id} r={r} a={a} onPress={() => onOpen(r.drawerId)} />
          ))}
          {!found.total ? (
            <View style={{ padding: 16, borderTopWidth: 1, borderTopColor: "#F1F5F9" }}>
              <Txt size={14} color="#64748B">
                {lowOnly && !q.trim() ? (a ? "مفيش حاجة وصلت لحد التنبيه." : "Nothing is at its warning level.") : a ? "مفيش نتيجة. جرّب كلمة تانية أو جزء من الاسم." : "Nothing found. Try another word, or part of the name."}
              </Txt>
            </View>
          ) : null}
          {found.total > found.rows.length ? (
            <View style={{ padding: 14, borderTopWidth: 1, borderTopColor: "#F1F5F9" }}>
              <Txt size={13} color="#64748B">
                {a ? `معروض أول ${found.rows.length}. اكتب أكتر من الاسم.` : `Showing the first ${found.rows.length}. Type more of the name.`}
              </Txt>
            </View>
          ) : null}
        </View>
      ) : (
        rooms.map((room) => (
          <View key={room.code} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap: 12 }, shadow.card]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <CodeBadge code={room.code} />
              <Txt m size={16} weight="700" style={{ flex: 1 }} numberOfLines={1}>
                {room.name}
              </Txt>
            </View>
            {room.cabinets.map((c) => (
              <View key={c.letter} style={{ borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", overflow: "hidden" }}>
                <View style={{ paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#F8FAFC", flexDirection: "row", gap: 8 }}>
                  <Txt size={13} weight="700">
                    {`${a ? "دولاب" : "Cabinet"} ${c.letter}`}
                  </Txt>
                  {c.where ? (
                    <Txt size={13} color="#64748B" style={{ flex: 1 }} numberOfLines={1}>
                      {c.where}
                    </Txt>
                  ) : null}
                </View>
                {c.drawers.map((d) => (
                  <Press key={d.id} accessibilityLabel={`${d.code} ${d.name}`} onPress={() => onOpen(d.id)} style={{ minHeight: 58, paddingHorizontal: 12, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: "#E2E8F0", backgroundColor: "#FFFFFF" }}>
                    <View style={{ width: 46, direction: "ltr" }}>
                      <Txt m size={14} weight="700">
                        {d.short}
                      </Txt>
                    </View>
                    <Thumb uri={d.photoUrl} size={40} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Txt size={15} weight="600" numberOfLines={1}>
                        {d.name}
                      </Txt>
                      <Txt size={13} color="#64748B">
                        {`${d.lines} ${a ? "سطر" : d.lines === 1 ? "line" : "lines"}${d.tracked ? ` · ${a ? "لكل مريض" : "per patient"}` : ""}`}
                      </Txt>
                    </View>
                    {d.low ? (
                      <View style={{ paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: "#FACC15", justifyContent: "center" }}>
                        <Txt size={12} weight="700" color="#1A1206">
                          {`${d.low} ${a ? "ناقص" : "low"}`}
                        </Txt>
                      </View>
                    ) : null}
                  </Press>
                ))}
              </View>
            ))}
          </View>
        ))
      )}
    </>
  );
}

function Tile({ label, value, sub, yellow, on, onPress }: { label: string; value: string; sub: string; yellow?: boolean; on?: boolean; onPress?: () => void }) {
  const body = (
    <>
      <Txt size={13} weight="600" color="#64748B">
        {label}
      </Txt>
      <View style={{ alignSelf: "flex-start", paddingHorizontal: yellow ? 8 : 0, borderRadius: 8, backgroundColor: yellow ? "#FACC15" : "transparent" }}>
        <Txt m size={22} weight="700" color={yellow ? "#1A1206" : "#0F172A"}>
          {value}
        </Txt>
      </View>
      <Txt size={12} color="#64748B" numberOfLines={2}>
        {sub}
      </Txt>
    </>
  );
  const box = [{ flex: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 12, gap: 4, borderWidth: 1, borderColor: on ? "#111318" : "#FFFFFF" }, shadow.soft];
  if (!onPress) return <View style={box}>{body}</View>;
  return (
    <Press accessibilityLabel={`${label} ${value}`} accessibilityState={{ selected: !!on }} onPress={onPress} style={box}>
      {body}
    </Press>
  );
}

function FoundRow({ r, a, onPress }: { r: LineRow; a: boolean; onPress: () => void }) {
  return (
    <Press accessibilityLabel={`${r.title} ${r.drawerCode}`} onPress={onPress} style={{ paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: "#F1F5F9" }}>
      <Thumb uri={r.photoUrl} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Txt size={15} weight="600" numberOfLines={1}>
          {r.title}
        </Txt>
        <Txt size={13} color="#475569" numberOfLines={1}>
          {r.sub}
        </Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <CodeBadge code={r.drawerCode} />
          <Txt size={13} color="#64748B" numberOfLines={1} style={{ flex: 1 }}>
            {r.drawerName}
          </Txt>
        </View>
      </View>
      <View style={{ alignItems: "flex-end", gap: 2 }}>
        <Txt m size={20} weight="700">
          {String(r.qty)}
        </Txt>
        <Txt size={12} color="#64748B">
          {r.unit}
        </Txt>
        {r.low ? <LowTag kind={r.low} a={a} /> : null}
      </View>
    </Press>
  );
}
