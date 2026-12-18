/**
 * The desk patient file's Finance, Insurance and Notes tabs (owner, 2026-12-18), read-only views of
 * logic/desk/patientTabs. Money is taken on the Payment tab; this only shows it.
 */
import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import type { Visit } from "~/data/useDeskVisit";
import { usePatientNotesRaw } from "~/data/usePatientNotes";
import { usePatientClaims, usePatientRecord } from "~/data/usePatientTabs";
import { claimCards, finFilter, financeOf, methodName, money, noteDate, notesOf, type FinFilter } from "~/logic/desk/patientTabs";
import { shortDate, totalsOf } from "~/logic/desk/visit";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { Txt } from "~/ui/Txt";

import { Card, Chip, Label } from "./BookingSheet";

function Loading() {
  return (
    <View style={{ padding: 32, alignItems: "center" }}>
      <Spinner size={22} />
    </View>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <Card>
      <Txt size={15} color="#64748B" center>
        {text}
      </Txt>
    </Card>
  );
}

export function FinanceTab({ visit, today, onPay, canPay }: { visit: Visit; today: string; onPay: () => void; canPay: boolean }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState<FinFilter>("all");
  const [openId, setOpenId] = useState("");
  const fin = useMemo(() => financeOf(visit.ledger), [visit.ledger]);
  const totals = useMemo(() => totalsOf(visit.ledger), [visit.ledger]);
  if (!visit.ready) return <Loading />;
  const lines = finFilter(fin.lines, filter);
  const FILTERS: Array<[FinFilter, string]> = [
    ["all", a ? "الكل" : "All"],
    ["open", a ? "لسه عليها" : "Unpaid"],
    ["paid", a ? "خالصة" : "Paid"],
  ];
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 + insets.bottom }}>
      <Card gap={10}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {[
            totals.owed < 0 ? [a ? "رصيد ليه" : "Credit", -totals.owed, "#166534"] : [a ? "عليه" : "Owes", totals.owed, totals.owed > 0 ? "#92400E" : "#166534"],
            [a ? "دفع" : "Paid", totals.paid, "#0F172A"],
            [a ? "الإجمالي" : "Total", totals.total, "#0F172A"],
          ].map(([k, v, ink]) => (
            <View key={String(k)} style={{ flex: 1, gap: 2 }}>
              <Txt size={12} color="#64748B">
                {String(k)}
              </Txt>
              <Txt m size={16} weight="700" color={String(ink)}>
                {money(Number(v), lang)}
              </Txt>
            </View>
          ))}
        </View>
        {canPay && totals.owed > 0 ? (
          <Press onPress={onPay} style={{ height: 48, borderRadius: 14, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
            <Txt size={15} weight="600" color="#FFFFFF">
              {a ? "خد فلوس" : "Take payment"}
            </Txt>
          </Press>
        ) : null}
      </Card>

      <View style={{ flexDirection: "row", gap: 8 }}>
        {FILTERS.map(([f, t]) => (
          <Chip key={f} h={40} on={filter === f} onPress={() => setFilter(f)} label={t} />
        ))}
      </View>

      {lines.length === 0 ? <Empty text={a ? "مفيش علاجات هنا" : "No treatments here"} /> : null}
      {lines.map((l) => {
        const open = openId === l.id;
        return (
          <Card key={l.id} gap={8}>
            <Press onPress={() => setOpenId(open ? "" : l.id)} accessibilityState={{ expanded: open }} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt size={15} weight="600">
                    {[l.service, l.teeth].filter(Boolean).join(" · ")}
                  </Txt>
                  <Txt size={12} color="#64748B">
                    {[shortDate(l.date, today, lang), l.doctor, l.payer].filter(Boolean).join(" · ")}
                  </Txt>
                </View>
                <View style={{ alignItems: "flex-end", gap: 2 }}>
                  <Txt m size={15} weight="700">
                    {money(l.part, lang)}
                  </Txt>
                  <Txt size={12} weight="600" color={l.left >= 0.01 ? "#92400E" : "#166534"}>
                    {l.left >= 0.01 ? (a ? `باقي ${money(l.left, lang)}` : `${money(l.left, lang)} left`) : a ? "خالص ✓" : "Paid ✓"}
                  </Txt>
                </View>
                <Txt size={14} color="#94A3B8">
                  {open ? "▴" : "▾"}
                </Txt>
              </View>
            </Press>
            {open ? (
              <View style={{ gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: "#EEF1F5" }}>
                {l.pays.length === 0 ? (
                  <Txt size={13} color="#64748B">
                    {a ? "مفيش مدفوعات على العلاج ده لسه" : "No payments on this treatment yet"}
                  </Txt>
                ) : (
                  l.pays.map((p) => (
                    <View key={p.id} style={{ flexDirection: "row", gap: 8 }}>
                      <Txt size={13} color="#475569" style={{ width: 80 }}>
                        {shortDate(p.date, today, lang)}
                      </Txt>
                      <Txt size={13} style={{ flex: 1 }}>
                        {methodName(p.method, lang)}
                      </Txt>
                      <Txt m size={13} weight="600">
                        {money(p.amount, lang)}
                      </Txt>
                    </View>
                  ))
                )}
              </View>
            ) : null}
          </Card>
        );
      })}

      {fin.loose.length && filter === "all" ? (
        <Card gap={6}>
          <Label>{a ? "مدفوع تحت الحساب" : "Paid on account"}</Label>
          {fin.loose.map((p) => (
            <View key={p.id} style={{ flexDirection: "row", gap: 8 }}>
              <Txt size={13} color="#475569" style={{ width: 80 }}>
                {shortDate(p.date, today, lang)}
              </Txt>
              <Txt size={13} style={{ flex: 1 }}>
                {methodName(p.method, lang)}
              </Txt>
              <Txt m size={13} weight="600">
                {money(p.amount, lang)}
              </Txt>
            </View>
          ))}
        </Card>
      ) : null}
    </ScrollView>
  );
}

export function InsuranceTab({ patientId, insurers }: { patientId: string; insurers: string }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { claims, payers } = usePatientClaims(patientId, true);
  if (!claims) return <Loading />;
  const cards = claimCards(claims, payers, lang);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 + insets.bottom }}>
      <Card gap={4}>
        <Label>{a ? "شركات التأمين" : "Insurance"}</Label>
        <Txt size={16} weight="600">
          {insurers || (a ? "مفيش" : "None")}
        </Txt>
      </Card>
      {cards.length === 0 ? <Empty text={a ? "مفيش موافقات للمريض ده" : "No approvals for this patient"} /> : null}
      {cards.map((c) => (
        <Card key={c.id} gap={8}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Txt size={15} weight="700" style={{ flex: 1 }}>
              {`${c.company} · ${c.number}`}
            </Txt>
            <Txt size={12} weight="600" color={c.statusInk}>
              {c.status}
            </Txt>
          </View>
          {c.lines.map((l, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 8 }}>
              <Txt size={13} style={{ flex: 1 }}>
                {l.text}
              </Txt>
              <Txt m size={13} weight="600">
                {money(l.approved, lang)}
              </Txt>
            </View>
          ))}
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 6, borderTopWidth: 1, borderTopColor: "#EEF1F5" }}>
            <Txt size={13} color="#64748B">
              {a ? `الموافقة ${money(c.approved, lang)}` : `Approved ${money(c.approved, lang)}`}
            </Txt>
            <Txt size={13} weight="600" color={c.share > 0 ? "#B45309" : "#64748B"}>
              {a ? `نصيب المريض ${money(c.share, lang)}` : `Patient's share ${money(c.share, lang)}`}
            </Txt>
          </View>
        </Card>
      ))}
    </ScrollView>
  );
}

export function NotesTab({ patientId, visit }: { patientId: string; visit: Visit }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const clinical = usePatientNotesRaw(patientId, true);
  const record = usePatientRecord(patientId, true);
  const items = useMemo(
    () => (clinical && record ? notesOf({ clinical, bookings: visit.bookings, patient: record }, lang) : null),
    [clinical, record, visit.bookings, lang],
  );
  if (!items) return <Loading />;
  const KIND: Record<string, [string, string, string]> = {
    clinical: ["Dentist", "الدكتور", "#1D4ED8"],
    visit: ["Visit", "الحجز", "#7C3AED"],
    tooth: ["Tooth chart", "الأسنان", "#0F766E"],
    file: ["File", "الملف", "#B91C1C"],
  };
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 + insets.bottom }}>
      {items.length === 0 ? <Empty text={a ? "مفيش ملاحظات لسه" : "No notes yet"} /> : null}
      {items.map((n) => {
        const k = KIND[n.kind];
        return (
          <Card key={n.key} gap={6}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: "#F1F5F9", justifyContent: "center" }}>
                <Txt size={11} weight="700" color={k[2]}>
                  {a ? k[1] : k[0]}
                </Txt>
              </View>
              <Txt size={14} weight="600" numberOfLines={1} style={{ flex: 1 }}>
                {n.title}
              </Txt>
            </View>
            <Txt size={14}>{n.body}</Txt>
            <Txt size={12} color="#64748B">
              {[noteDate(n.ms, lang), n.who, ...n.chips].filter(Boolean).join(" · ")}
            </Txt>
          </Card>
        );
      })}
    </ScrollView>
  );
}
