/**
 * The desk patient file's Finance, Insurance and Notes tabs (owner, 2026-12-18), read-only views of
 * logic/desk/patientTabs. Money is taken on the Payment tab; a payment is tapped here to fix or
 * delete it (PaymentFix, for staff who may).
 */
import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { useDeskTeam } from "~/data/useDeskCalendar";
import { useLocationsState } from "~/data/useLocations";
import { isDentistMember } from "~/logic/desk/calendar";
import type { Visit } from "~/data/useDeskVisit";
import { usePatientNotesRaw } from "~/data/usePatientNotes";
import { usePatientClaims, usePatientRecord } from "~/data/usePatientTabs";
import { saveErrorText } from "~/logic/api";
import { holdsPermission } from "@/lib/permissions";
import { claimCards, type ClaimCard, finFilter, financeOf, methodName, money, noteDate, notesOf, type FinFilter } from "~/logic/desk/patientTabs";
import { shortDate, totalsOf } from "~/logic/desk/visit";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Card, Chip, Label } from "./BookingSheet";
import { usePayFixRights } from "./PaymentFix";
import type { PayFix } from "~/logic/desk/payEdit";
import type { FinPay } from "~/logic/desk/patientTabs";

/** One payment line; tappable to fix it when this person may (the insurer's own money is not the desk's). */
function PayLine({ p, today, onFix }: { p: FinPay; today: string; onFix: ((p: FinPay) => void) | null }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const tappable = onFix && !p.insurer;
  const inner = (
    <>
      <Txt size={13} color="#475569" style={{ width: 80 }}>
        {shortDate(p.date, today, lang)}
      </Txt>
      <Txt size={13} style={{ flex: 1 }}>
        {methodName(p.method, lang)}
      </Txt>
      <Txt m size={13} weight="600">
        {money(p.amount, lang)}
      </Txt>
      {tappable ? (
        <Txt size={12} weight="600" color="#2563EB">
          {a ? "تعديل" : "Fix"}
        </Txt>
      ) : null}
    </>
  );
  if (!tappable) return <View style={{ flexDirection: "row", gap: 8 }}>{inner}</View>;
  return (
    <Press onPress={() => onFix(p)} accessibilityLabel={a ? `عدّل دفعة ${money(p.amount, lang)}` : `Fix the ${money(p.amount, lang)} payment`} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40 }}>
      {inner}
    </Press>
  );
}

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

export function FinanceTab({ visit, today, onPay, canPay, who = "", onFixPay }: { visit: Visit; today: string; onPay: () => void; canPay: boolean; who?: string; onFixPay?: (p: PayFix) => void }) {
  const { lang } = useSession();
  const rights = usePayFixRights();
  const onFix = onFixPay && (rights.edit || rights.del) ? (p: FinPay) => onFixPay({ id: p.id, amount: p.amount, method: p.method, date: p.date, who }) : null;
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
                  l.pays.map((p) => <PayLine key={p.id} p={p} today={today} onFix={onFix} />)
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
            <PayLine key={p.id} p={p} today={today} onFix={onFix} />
          ))}
        </Card>
      ) : null}
    </ScrollView>
  );
}

export function InsuranceTab({ patientId, insurers, visit }: { patientId: string; insurers: string; visit: Visit }) {
  const { lang, role, permissions } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { claims, payers } = usePatientClaims(patientId, true);
  const canTake = holdsPermission(role, permissions, "finance.add");
  if (!claims) return <Loading />;
  const cards = claimCards(claims, payers, lang, visit.ready ? visit.ledger : null);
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
          {c.collectedOn ? (
            <Txt size={13} weight="600" color="#166534">
              {a ? `النصيب اتحصّل يوم ${c.collectedOn} ✓` : `Share collected on ${c.collectedOn} ✓`}
            </Txt>
          ) : c.canCollect && canTake ? (
            <TakeShare card={c} />
          ) : c.share > 0 && c.openShare === 0 ? (
            <Txt size={13} weight="600" color="#166534">
              {a ? "النصيب اتدفع ✓" : "Share paid ✓"}
            </Txt>
          ) : null}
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

/**
 * "Take the patient's share": the website's Collect button (PATCH /api/insurance/claims
 * collectShare), which records the cash on today's sheet against the approval's rows, capped at
 * what is still open. A clinic with two or more branches says which drawer it went into.
 */
function TakeShare({ card }: { card: ClaimCard }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const { branches } = useLocationsState();
  const team = useDeskTeam();
  const dentists = team.filter((m) => m.active && isDentistMember(m));
  const [asking, setAsking] = useState(false);
  const [branch, setBranch] = useState("");
  const [doc, setDoc] = useState("");
  const needDoc = card.noDentist.length > 0;
  const [busy, setBusy] = useState(false);
  const many = branches.length > 1;
  const amount = money(card.openShare ?? 0, lang);
  const take = async () => {
    if (many && !branch) return say(a ? "اختار الفرع" : "Choose the branch");
    if (needDoc && !doc) return say(a ? "اختار الدكتور اللي عمل الشغل" : "Choose the dentist who did the work");
    setBusy(true);
    if (needDoc) {
      // The services with no dentist yet get this one (the website's pick: one visit, one dentist).
      const picks = Object.fromEntries(card.noDentist.map((i) => [String(i), doc]));
      const set = await callApi("/api/insurance/claims", { clinicId, claimId: card.id, patch: { dentists: picks } }, "PATCH");
      if (!set.ok) {
        setBusy(false);
        return say(saveErrorText(set, lang));
      }
    }
    const res = await callApi("/api/insurance/claims", { clinicId, claimId: card.id, patch: { collectShare: true }, ...(branch ? { branchId: branch } : {}) }, "PATCH");
    setBusy(false);
    if (res.ok) {
      setAsking(false);
      say(a ? "نصيب المريض اتسجّل في كاش النهارده" : "Patient's share recorded in today's cash");
    } else say(saveErrorText(res, lang));
  };
  if (!asking) {
    return (
      <Press onPress={() => setAsking(true)} style={{ height: 46, borderRadius: 23, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
        <Txt size={14} weight="700" color="#FFFFFF">
          {a ? `حصّل نصيب المريض · ${amount}` : `Take the patient's share · ${amount}`}
        </Txt>
      </Press>
    );
  }
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 14, backgroundColor: "#F8FAFC" }}>
      <Txt size={14} weight="600">
        {a ? `المريض دفع ${amount} كاش لموافقة ${card.number}؟` : `Did the patient pay ${amount} cash for approval ${card.number}?`}
      </Txt>
      {needDoc ? (
        <View style={{ gap: 6 }}>
          <Txt size={13} color="#64748B">
            {a ? "مين الدكتور اللي عمل الشغل؟" : "Which dentist did the work?"}
          </Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {dentists.map((d) => (
              <Chip key={d.id} h={36} on={doc === d.id} onPress={() => setDoc(d.id)} label={d.name} />
            ))}
          </View>
        </View>
      ) : null}
      {many ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {branches.map((b) => (
            <Chip key={b.id} h={36} on={branch === b.id} onPress={() => setBranch(b.id)} label={b.name} />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Press disabled={busy} onPress={() => setAsking(false)} style={{ flex: 1, height: 44, borderRadius: 22, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
          <Txt size={14} weight="600">
            {a ? "لأ" : "No"}
          </Txt>
        </Press>
        <Press disabled={busy} onPress={take} style={{ flex: 2, height: 44, borderRadius: 22, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: busy ? 0.6 : 1 }}>
          {busy ? (
            <Spinner size={18} color="#FFFFFF" />
          ) : (
            <Txt size={14} weight="700" color="#FFFFFF">
              {a ? "أيوه، دفع" : "Yes, paid"}
            </Txt>
          )}
        </Press>
      </View>
    </View>
  );
}
