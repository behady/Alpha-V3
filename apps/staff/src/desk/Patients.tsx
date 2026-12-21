/**
 * The desk's Patients page (desk part 5): search by name, phone or file number, five chips
 * (All, Today, Owes money, Insurance, New this week), a card per patient with its call and WhatsApp
 * buttons, next visit, balance, insurance and last visits, and the New patient form.
 *
 * The card's Book opens the Calendar's booking pop-up with the patient already picked; Take payment
 * and History open the booking pop-up's own Payment and History tabs (./VisitTabs).
 *
 * Prototype: apps/staff/design/desk-prototype/Patients.dc.html.
 */
import { parseApptTimeToMinutes } from "@/lib/appointmentTime";
import { holdsPermission } from "@/lib/permissions";
import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, FlatList, Linking, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { usePatientBook } from "~/data/PatientBook";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useClinicSchedule, useDeskTeam } from "~/data/useDeskCalendar";
import { useOwes, useNewPatientLists } from "~/data/useDeskPatients";
import { useDeskVisit } from "~/data/useDeskVisit";
import type { Row } from "~/logic/access";
import { saveErrorText } from "~/logic/api";
import { columnsFor } from "~/logic/desk/calendar";
import {
  CHIPS,
  chipCount,
  createBody,
  EMPTY_FORM,
  formProblem,
  headLine,
  nextVisit,
  sameNumber,
  shownPatients,
  tagsOf,
  todayMap,
  waDigits,
  type ChipId,
  type Facts,
  type ListPatient,
  type NewForm,
} from "~/logic/desk/patients";
import { egp, shortDate, totalsOf } from "~/logic/desk/visit";
import { avatarOf, phoneShown } from "~/logic/patients";
import { fonts, shadow } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say, sheetShown } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { BookingSheet, Card, Chip, Label, newKey, type BookingOpen } from "./BookingSheet";
import { FinanceTab, InsuranceTab, NotesTab } from "./PatientTabs";
import { PaymentFix } from "./PaymentFix";
import type { PayFix } from "~/logic/desk/payEdit";
import { VisitPane } from "./VisitTabs";

/** The patient file's tabs: the card, Finance, Insurance, Notes, History, and the Payment screen. */
export type PatientMode = "card" | "pay" | "hist" | "fin" | "ins" | "notes";

const timeOf = (s: string) => {
  const m = parseApptTimeToMinutes(s);
  return Number.isFinite(m) ? m : 24 * 60;
};

/** The sheet frame the booking pop-up uses: dimmed page, a rounded panel from below. */
export function Sheet({ onClose, label, children }: { onClose: () => void; label: string; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    sheetShown(true);
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => {
      sheetShown(false);
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 30, backgroundColor: "rgba(15,23,42,0.42)" }}>
      <Press accessibilityLabel={label} onPress={onClose} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
        <View />
      </Press>
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, top: 28 + insets.top, backgroundColor: "#F5F6F8", borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: "hidden" }}>
        {children}
      </View>
    </View>
  );
}

export function SheetHead({ title, sub, onClose, closeLabel, avatar }: { title: string; sub: string; onClose: () => void; closeLabel: string; avatar?: { initials: string; bg: string; ink: string } }) {
  return (
    <View style={{ backgroundColor: "#FFFFFF", paddingTop: 10, paddingHorizontal: 16, paddingBottom: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: "#E7EAF0" }}>
      <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: "#CBD5E1" }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {avatar ? (
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: avatar.bg, alignItems: "center", justifyContent: "center" }}>
            <Txt m size={19} weight="700" color={avatar.ink}>
              {avatar.initials}
            </Txt>
          </View>
        ) : null}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt m size={19} weight="700" numberOfLines={1}>
            {title}
          </Txt>
          {sub ? (
            <Txt size={13} color="#64748B" numberOfLines={1}>
              {sub}
            </Txt>
          ) : null}
        </View>
        <Press accessibilityLabel={closeLabel} onPress={onClose} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
          <Icon name="x" size={18} />
        </Press>
      </View>
    </View>
  );
}

function Tags({ tags }: { tags: Array<{ text: string; bg: string; ink: string }> }) {
  if (!tags.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 4 }}>
      {tags.map((t) => (
        <View key={t.text} style={{ height: 24, paddingHorizontal: 9, borderRadius: 12, backgroundColor: t.bg, justifyContent: "center" }}>
          <Txt size={12} weight="600" color={t.ink} numberOfLines={1}>
            {t.text}
          </Txt>
        </View>
      ))}
    </View>
  );
}

type Fresh = { id: string; name: string; phone: string; fileId: string };

export function Patients() {
  const { session, lang, role, permissions } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { now, today } = useClock();
  const nowDate = new Date(now);
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const book = usePatientBook();
  const owes = useOwes();
  const day = useDay(today);
  const team = useDeskTeam();
  const schedule = useClinicSchedule();
  const lists = useNewPatientLists(true);
  const can = (id: string) => holdsPermission(role, permissions, id);

  const [q, setQ] = useState("");
  const [chip, setChip] = useState<ChipId>("all");
  const [open, setOpen] = useState<{ id: string; mode: PatientMode } | null>(null);
  const [booking, setBooking] = useState<BookingOpen | null>(null);
  const [adding, setAdding] = useState<{ name: string } | null>(null);
  const [fresh, setFresh] = useState<Fresh | null>(null);

  useEffect(() => {
    book.open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const all: ListPatient[] = useMemo(
    () =>
      book.patients.map((p) => {
        const x = book.extras.get(p.id);
        return { id: p.id, name: p.name, phone: p.phone, alerts: p.alerts, fileId: x?.fileId ?? "", createdMs: x?.createdMs ?? 0, insured: !!x?.insurers.length };
      }),
    [book.patients, book.extras],
  );
  const facts: Facts = useMemo(() => ({ today: todayMap(day.rows, timeOf), owes: owes.map, nowMs: now }), [day.rows, owes.map, now]);
  const chips = CHIPS.filter((c) => c.id !== "owes" || owes.can);
  const rows = useMemo(() => shownPatients(all, chip, q, facts, timeOf), [all, chip, q, facts]);
  const fmt = (n: number) => egp(n, lang);
  const columns = useMemo(() => columnsFor(team, day.rows, lang), [team, day.rows, lang]);

  const openPatient = (id: string) => setOpen({ id, mode: "card" });
  const filtered = !!q.trim() || chip !== "all";

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <View style={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, gap: 12, paddingBottom: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt m size={22} weight="700">
              {a ? "المرضى" : "Patients"}
            </Txt>
            <Txt size={13} color="#64748B">
              {book.phase === "ready" ? headLine(all.length, facts.today.size, lang) : a ? "بيحمّل…" : "Loading…"}
            </Txt>
          </View>
          {can("patients.add") ? (
            <Press
              accessibilityLabel={a ? "مريض جديد" : "New patient"}
              onPress={() => setAdding({ name: "" })}
              style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", gap: 6 }}
            >
              <Icon name="plus" size={16} color="#FFFFFF" />
              <Txt size={14} weight="600" color="#FFFFFF">
                {a ? "مريض جديد" : "New patient"}
              </Txt>
            </Press>
          ) : null}
        </View>
        <View style={[{ height: 52, borderRadius: 16, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E2E8F0", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 }]}>
          <Icon name="search" size={18} color="#64748B" />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={a ? "الاسم، الموبايل أو رقم الملف" : "Name, phone or file number"}
            placeholderTextColor="#94A3B8"
            accessibilityLabel={a ? "دوّر على مريض" : "Search patients"}
            style={[{ flex: 1, minWidth: 0, fontSize: 16, color: "#0F172A", fontFamily: a ? fonts.ar : fonts.body, textAlign: a ? "right" : "left" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
          />
          {q ? (
            <Press accessibilityLabel={a ? "امسح" : "Clear"} onPress={() => setQ("")} style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" }}>
              <Icon name="x" size={16} color="#64748B" />
            </Press>
          ) : null}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -16, paddingHorizontal: 16, flexGrow: 0 }}>
          {chips.map((c) => {
            const on = chip === c.id;
            return (
              <Press
                key={c.id}
                onPress={() => setChip(c.id)}
                accessibilityState={{ selected: on }}
                style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Txt size={14} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                  {a ? c.ar : c.en}
                </Txt>
                <Txt size={12} color={on ? "#FFFFFF" : "#0F172A"} style={{ opacity: 0.65 }}>
                  {String(chipCount(all, c.id, facts))}
                </Txt>
              </Press>
            );
          })}
          <View style={{ width: 16 }} />
        </ScrollView>
      </View>

      {book.phase === "loading" && !all.length ? (
        <View style={{ paddingTop: 40 }}>
          <Spinner size={26} />
        </View>
      ) : book.phase === "failed" ? (
        <View style={{ padding: 24, alignItems: "center", gap: 12 }}>
          <Txt size={15} color="#475569" center>
            {a ? "مقدرناش نجيب المرضى. اتأكد من النت." : "Could not load the patients. Check the internet."}
          </Txt>
          <Press onPress={book.retry} style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: "#111318", justifyContent: "center" }}>
            <Txt size={14} weight="600" color="#FFFFFF">
              {a ? "جرّب تاني" : "Try again"}
            </Txt>
          </Press>
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(p) => p.id}
          initialNumToRender={20}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 + insets.bottom, gap: 8 }}
          ListEmptyComponent={
            <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 20, alignItems: "center", gap: 12, marginTop: 8 }, shadow.card]}>
              <Txt size={15} color="#475569" center>
                {filtered ? (a ? "مفيش مريض بالشكل ده." : "No patient matches.") : a ? "لسه مفيش مرضى." : "No patients yet."}
              </Txt>
              {q.trim() && can("patients.add") ? (
                <Press onPress={() => setAdding({ name: /\d/.test(q) ? "" : q.trim() })} style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: "#E2E8F0", justifyContent: "center" }}>
                  <Txt size={14} weight="600">
                    {a ? "+ ضيفه مريض جديد" : "+ Add as a new patient"}
                  </Txt>
                </Press>
              ) : null}
            </View>
          }
          renderItem={({ item: p }) => {
            const av = avatarOf(p.name);
            const phone = phoneShown(p.phone, lang);
            return (
              <Press
                accessibilityLabel={a ? `افتح ${p.name}` : `Open ${p.name}${p.fileId ? `, file ${p.fileId}` : ""}`}
                onPress={() => openPatient(p.id)}
                style={[{ minHeight: 72, borderRadius: 20, backgroundColor: "#FFFFFF", padding: 14, flexDirection: "row", alignItems: "center", gap: 12 }, shadow.card]}
              >
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: av.bg, alignItems: "center", justifyContent: "center" }}>
                  <Txt m size={15} weight="700" color={av.ink}>
                    {av.initials}
                  </Txt>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Txt size={16} weight="600" numberOfLines={1}>
                    {p.name || (a ? "بدون اسم" : "No name")}
                  </Txt>
                  <Txt size={13} color="#64748B" numberOfLines={1}>
                    {[phone, p.fileId].filter(Boolean).join(" · ")}
                  </Txt>
                  <Tags tags={tagsOf(p, facts, lang, fmt)} />
                </View>
              </Press>
            );
          }}
        />
      )}

      {open ? (
        <PatientSheet
          key={`${open.id}:${open.mode}`}
          id={open.id}
          mode={open.mode}
          fresh={fresh && fresh.id === open.id ? fresh : null}
          today={today}
          owes={owes.can ? (facts.owes.get(open.id) ?? 0) : null}
          payerName={(id) => {
            const p = lists.payers.find((x) => x.id === id);
            return p ? (a && p.nameAr ? p.nameAr : p.name) : id;
          }}
          onMode={(mode) => setOpen({ id: open.id, mode })}
          onClose={() => {
            setOpen(null);
            owes.reload();
          }}
          onBook={() => {
            setBooking({ mode: "new", column: columns[0]?.id ?? "", date: today, time: null, patientId: open.id });
          }}
        />
      ) : null}

      {adding ? (
        <NewPatientSheet
          startName={adding.name}
          lists={lists}
          onClose={() => setAdding(null)}
          onOpen={(id) => {
            setAdding(null);
            setOpen({ id, mode: "card" });
          }}
          onSaved={(made) => {
            setAdding(null);
            setFresh(made);
            book.retry();
            setQ("");
            setChip("all");
            setOpen({ id: made.id, mode: "card" });
          }}
        />
      ) : null}

      {booking ? (
        <BookingSheet
          open={booking}
          columns={columns}
          team={team}
          schedule={schedule}
          today={today}
          nowMin={nowMin}
          onClose={() => setBooking(null)}
          onSaved={() => {
            setBooking(null);
          }}
        />
      ) : null}
    </View>
  );
}

function Row2({ label, children, right }: { label: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt size={13} color="#64748B">
          {label}
        </Txt>
        {children}
      </View>
      {right}
    </View>
  );
}

function RoundButton({ label, icon, onPress, tint }: { label: string; icon: "phone" | "chat"; onPress: () => void; tint?: boolean }) {
  return (
    <Press accessibilityLabel={label} onPress={onPress} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: tint ? "#DCFCE7" : "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
      <Icon name={icon} size={18} color={tint ? "#166534" : "#0F172A"} />
    </Press>
  );
}

export function PatientSheet({
  id,
  mode,
  fresh,
  today,
  owes,
  payerName,
  onMode,
  onClose,
  onBook,
}: {
  id: string;
  mode: PatientMode;
  fresh: Fresh | null;
  today: string;
  owes: number | null;
  payerName: (id: string) => string;
  onMode: (m: PatientMode) => void;
  onClose: () => void;
  onBook: () => void;
}) {
  const { lang, role, permissions } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const book = usePatientBook();
  const visit = useDeskVisit(id);
  const can = (p: string) => holdsPermission(role, permissions, p);
  const lite = book.byId.get(id);
  const extra = book.extras.get(id);
  const name = lite?.name || fresh?.name || "";
  /** A payment being fixed from the Finance tab (drawn over the whole file). */
  const [fixing, setFixing] = useState<PayFix | null>(null);
  const phone = lite?.phone || fresh?.phone || "";
  const fileId = extra?.fileId || fresh?.fileId || "";
  const alerts = lite?.alerts ?? [];
  const insurers = extra?.insurers ?? [];
  const av = avatarOf(name);
  const totals = useMemo(() => totalsOf(visit.ledger), [visit.ledger]);
  const next = useMemo(() => nextVisit(visit.bookings, today, timeOf), [visit.bookings, today]);
  const past = useMemo(
    () =>
      visit.bookings
        .filter((b) => String(b.date || "") < today && String(b.status || "") !== "Cancelled" && String(b.status || "") !== "Rescheduled")
        .sort((x, y) => String(y.date || "").localeCompare(String(x.date || "")))
        .slice(0, 3),
    [visit.bookings, today],
  );
  const seeMoney = can("finance.see") || can("access.finance");
  const owed = visit.ready ? totals.owed : (owes ?? 0);
  // Payment and History are the booking pop-up's own tabs, on a stand-in with this patient on it.
  const standIn = useMemo(() => ({ id: `patient:${id}`, patientId: id, patientName: name, date: "0000-00-00" }) as Row & { id: string }, [id, name]);

  const call = () => {
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => say(a ? "الموبايل ده مش بيعمل مكالمات" : "This device cannot make calls"));
  };
  const whatsapp = () => {
    Linking.openURL(`https://wa.me/${waDigits(phone)}`).catch(() => say(a ? "مقدرناش نفتح واتساب" : "Could not open WhatsApp"));
  };

  const sub = [fileId ? (a ? `ملف ${fileId}` : `File ${fileId}`) : "", mode === "pay" ? (a ? "الدفع" : "Payment") : ""].filter(Boolean).join(" · ");
  const TABS: Array<[PatientMode, string]> = [
    ["card", a ? "الملف" : "Overview"],
    ...(seeMoney ? ([["fin", a ? "الحسابات" : "Finance"]] as Array<[PatientMode, string]>) : []),
    ["ins", a ? "التأمين" : "Insurance"],
    ["notes", a ? "الملاحظات" : "Notes"],
    ["hist", a ? "الزيارات" : "History"],
  ];

  return (
    <>
    <Sheet onClose={onClose} label={a ? "اقفل الملف" : "Close the file"}>
      <SheetHead title={name || (a ? "مريض" : "Patient")} sub={sub} onClose={mode === "pay" ? () => onMode("card") : onClose} closeLabel={mode === "pay" ? (a ? "ارجع للملف" : "Back to the file") : a ? "اقفل" : "Close"} avatar={av} />
      {mode !== "pay" ? (
        <View style={{ borderBottomWidth: 1, borderBottomColor: "#E7EAF0" }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 8 }}>
            {TABS.map(([m, t]) => (
              <Chip key={m} h={38} on={mode === m} onPress={() => onMode(m)} label={t} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      {mode === "fin" ? (
        <FinanceTab visit={visit} today={today} canPay={can("finance.add")} onPay={() => onMode("pay")} who={name} onFixPay={setFixing} />
      ) : mode === "ins" ? (
        <InsuranceTab patientId={id} insurers={insurers.map(payerName).join(" · ")} visit={visit} />
      ) : mode === "notes" ? (
        <NotesTab patientId={id} visit={visit} />
      ) : mode === "pay" || mode === "hist" ? (
        <VisitPane tab={mode} booking={standIn} today={today} onGoTab={() => onMode("card")} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 + insets.bottom }}>
          {alerts.length ? (
            <View style={{ backgroundColor: "#FEF2F2", borderRadius: 20, padding: 14, flexDirection: "row", gap: 12 }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: "#DC2626", alignItems: "center", justifyContent: "center" }}>
                <Txt size={16} weight="700" color="#FFFFFF">
                  !
                </Txt>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt size={15} weight="600" color="#B91C1C">
                  {alerts.join(" · ")}
                </Txt>
                <Txt size={13} color="#B91C1C">
                  {a ? "قول للدكتور قبل الكشف." : "Tell the dentist before the visit."}
                </Txt>
              </View>
            </View>
          ) : null}

          <Card gap={10}>
            <Row2
              label={a ? "الموبايل" : "Mobile"}
              right={
                phone ? (
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <RoundButton label={a ? `كلّم ${name}` : `Call ${name}`} icon="phone" onPress={call} />
                    <RoundButton label={a ? `واتساب ${name}` : `WhatsApp ${name}`} icon="chat" onPress={whatsapp} tint />
                  </View>
                ) : null
              }
            >
              <Txt size={16} weight="600">
                {phone ? phoneShown(phone, lang) : a ? "مفيش رقم" : "No number"}
              </Txt>
            </Row2>
          </Card>

          <Card gap={10}>
            <Row2 label={a ? "الزيارة الجاية" : "Next visit"}>
              {next ? (
                <>
                  <Txt size={16} weight="600">
                    {`${shortDate(String(next.date || ""), today, lang)} · ${String(next.time || "")}`}
                  </Txt>
                  <Txt size={13} color="#475569" numberOfLines={1}>
                    {[String(next.treatment || ""), String(next.doctor || next.doctorName || "")].filter(Boolean).join(" · ")}
                  </Txt>
                </>
              ) : (
                <Txt size={16} weight="600">
                  {visit.ready ? (a ? "مفيش ميعاد محجوز" : "Nothing booked") : "…"}
                </Txt>
              )}
            </Row2>
            {seeMoney ? (
              <Row2 label={a ? "الحساب" : "Balance"}>
                <Txt size={16} weight="600" color={owed > 0 ? "#92400E" : "#166534"}>
                  {owed > 0 ? (a ? `عليه ${egp(owed, lang)}` : `Owes ${egp(owed, lang)}`) : a ? "مفيش عليه حاجة" : "Nothing owed"}
                </Txt>
              </Row2>
            ) : null}
            <Row2 label={a ? "التأمين" : "Insurance"}>
              <Txt size={16} weight="600">
                {insurers.length ? insurers.map(payerName).join(" · ") : a ? "مفيش" : "None"}
              </Txt>
            </Row2>
          </Card>

          {past.length ? (
            <Card gap={8}>
              <Label>{a ? "آخر زيارات" : "Last visits"}</Label>
              {past.map((b) => (
                <View key={b.id} style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
                  <Txt size={13} weight="600" color="#475569" style={{ width: 72 }}>
                    {shortDate(String(b.date || ""), today, lang)}
                  </Txt>
                  <Txt size={14} numberOfLines={1} style={{ flex: 1 }}>
                    {[String(b.treatment || "") || (a ? "زيارة" : "Visit"), String(b.doctor || b.doctorName || "")].filter(Boolean).join(" · ")}
                  </Txt>
                </View>
              ))}
            </Card>
          ) : null}

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {[
              can("appointments.add") ? { k: "book", t: a ? "احجز" : "Book", tap: onBook, dark: true } : null,
              can("finance.add") ? { k: "pay", t: a ? "خد فلوس" : "Take payment", tap: () => onMode("pay"), dark: false } : null,
              { k: "hist", t: a ? "اللي فات" : "History", tap: () => onMode("hist"), dark: false },
            ]
              .filter((x): x is { k: string; t: string; tap: () => void; dark: boolean } => !!x)
              .map((x) => (
                <Press
                  key={x.k}
                  onPress={x.tap}
                  style={{ flexGrow: 1, flexBasis: "45%", height: 52, borderRadius: 16, borderWidth: 1, borderColor: x.dark ? "#111318" : "#E2E8F0", backgroundColor: x.dark ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}
                >
                  <Txt size={15} weight="600" color={x.dark ? "#FFFFFF" : "#0F172A"}>
                    {x.t}
                  </Txt>
                </Press>
              ))}
          </View>
        </ScrollView>
      )}
    </Sheet>
    {fixing ? <PaymentFix pay={fixing} today={today} onClose={() => setFixing(null)} /> : null}
    </>
  );
}

export function Field({ label, value, onChange, placeholder, keyboard, a, max }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; keyboard?: "phone-pad" | "number-pad"; a: boolean; max?: number }) {
  return (
    <View style={{ gap: 6 }}>
      <Label>{label}</Label>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#94A3B8"
        keyboardType={keyboard}
        maxLength={max}
        accessibilityLabel={label}
        style={[
          { height: 52, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", paddingHorizontal: 14, fontSize: 17, color: "#0F172A", fontFamily: a ? fonts.ar : fonts.body, textAlign: a ? "right" : "left" },
          Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
        ]}
      />
    </View>
  );
}

/** Words for the clinic's stored source names; anything else as the clinic wrote it. */
const SOURCE_AR: Record<string, string> = { "Walk-in": "جه بنفسه", "Social Media": "السوشيال ميديا", "Friend / Family": "صاحب / قريب", "Other Doctor": "دكتور تاني", Google: "جوجل" };

function NewPatientSheet({
  startName,
  lists,
  onClose,
  onOpen,
  onSaved,
}: {
  startName: string;
  lists: { sources: string[]; requireSource: boolean; payers: Array<{ id: string; name: string; nameAr?: string }>; nextFile: string };
  onClose: () => void;
  onOpen: (id: string) => void;
  onSaved: (made: Fresh) => void;
}) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const book = usePatientBook();
  const requestKey = useRef(newKey()).current;
  const [f, setF] = useState<NewForm>({ ...EMPTY_FORM, name: startName });
  const [shared, setShared] = useState(false);
  const [serverDup, setServerDup] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const thisYear = new Date().getFullYear();
  const set = (patch: Partial<NewForm>) => {
    setF((x) => ({ ...x, ...patch }));
    setWarn("");
    if (patch.phone !== undefined) {
      setServerDup(null);
      setShared(false);
    }
  };
  const dup = serverDup ?? sameNumber(book.patients, f.phone);

  const save = async () => {
    const problem = formProblem(f, thisYear, lang);
    if (problem) return setWarn(problem);
    if (lists.requireSource && !f.referral) return setWarn(a ? "اختار المريض عرفنا منين." : "Choose how the patient heard about us.");
    if (dup && !shared) return setWarn(a ? `الرقم ده بتاع ${dup.name}. افتح ملفه، أو قول إن الرقم مشترك.` : `This number is ${dup.name}'s. Open the file, or say the number is shared.`);
    setBusy(true);
    const res = await callApi<{ patientId: string; fileId: string; reason?: string; patient?: { id: string; name: string } }>("/api/patients/create", createBody(clinicId, f, requestKey, shared));
    setBusy(false);
    if (res.ok) {
      say(a ? `اتحفظ · ملف ${res.data.fileId}` : `Saved · file ${res.data.fileId}`);
      onSaved({ id: res.data.patientId, name: f.name.trim(), phone: f.phone.trim(), fileId: res.data.fileId });
      return;
    }
    if (res.reason === "duplicate" && res.data && (res.data as { patient?: { id: string; name: string } }).patient) {
      setServerDup((res.data as { patient: { id: string; name: string } }).patient);
      return;
    }
    setWarn(saveErrorText(res, lang));
  };

  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? "مريض جديد" : "New patient"} sub={lists.nextFile ? (a ? `هياخد ملف ${lists.nextFile}` : `Gets file ${lists.nextFile}`) : ""} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <Field a={a} label={a ? "الاسم بالكامل" : "Full name"} value={f.name} onChange={(v) => set({ name: v })} max={120} />
        <View style={{ gap: 8 }}>
          <Field a={a} label={a ? "الموبايل" : "Mobile"} value={f.phone} onChange={(v) => set({ phone: v })} keyboard="phone-pad" placeholder="01xx xxx xxxx" max={20} />
          {dup ? (
            <View style={{ backgroundColor: "#FEF3C7", borderRadius: 16, padding: 12, gap: 10 }}>
              <Txt size={14} weight="600" color="#92400E">
                {a ? `الرقم ده بتاع ${dup.name}. تفتح ملفه؟` : `This number is ${dup.name}'s. Open the file?`}
              </Txt>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Press onPress={() => onOpen(dup.id)} style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: "#111318", justifyContent: "center" }}>
                  <Txt size={14} weight="600" color="#FFFFFF">
                    {a ? `افتح ملف ${dup.name}` : `Open ${dup.name}'s file`}
                  </Txt>
                </Press>
                <Chip h={40} on={shared} onPress={() => setShared(!shared)} label={a ? "رقم مشترك، احفظ" : "Shared number, save anyway"} />
              </View>
            </View>
          ) : null}
        </View>
        <View style={{ gap: 6 }}>
          <Label>{a ? "النوع" : "Gender"}</Label>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Chip grow on={f.gender === "Female"} onPress={() => set({ gender: "Female" })} label={a ? "أنثى" : "Female"} />
            <Chip grow on={f.gender === "Male"} onPress={() => set({ gender: "Male" })} label={a ? "ذكر" : "Male"} />
          </View>
        </View>
        <Field a={a} label={a ? "سنة الميلاد (لو تعرفها)" : "Birth year (optional)"} value={f.birthYear} onChange={(v) => set({ birthYear: v.replace(/[^\d٠-٩]/g, "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))) })} keyboard="number-pad" placeholder={String(thisYear - 30)} max={4} />
        <View style={{ gap: 6 }}>
          <Label>{a ? "عرفنا منين" : "How they heard about us"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {lists.sources.map((s) => (
              <Chip key={s} h={40} on={f.referral === s} onPress={() => set({ referral: f.referral === s ? "" : s })} label={a ? (SOURCE_AR[s] ?? s) : s} />
            ))}
          </View>
        </View>
        <View style={{ gap: 6 }}>
          <Label>{a ? "التأمين" : "Insurance"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Chip h={40} on={!f.payerId} onPress={() => set({ payerId: "", memberNumber: "" })} label={a ? "مفيش" : "None"} />
            {lists.payers.map((p) => (
              <Chip key={p.id} h={40} on={f.payerId === p.id} onPress={() => set({ payerId: p.id })} label={a && p.nameAr ? p.nameAr : p.name} />
            ))}
          </View>
          {f.payerId ? <Field a={a} label={a ? "رقم الكارت" : "Card number"} value={f.memberNumber} onChange={(v) => set({ memberNumber: v })} max={80} /> : null}
        </View>
      </ScrollView>
      <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, gap: 8, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0" }}>
        {warn ? (
          <Txt size={14} weight="600" color="#B91C1C">
            {warn}
          </Txt>
        ) : null}
        <Press disabled={busy} onPress={save} accessibilityLabel={a ? "احفظ المريض" : "Save the patient"} style={{ height: 56, borderRadius: 18, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: busy ? 0.6 : 1 }}>
          {busy ? (
            <Spinner size={20} color="#FFFFFF" />
          ) : (
            <Txt size={16} weight="700" color="#FFFFFF">
              {a ? "احفظ المريض" : "Save the patient"}
            </Txt>
          )}
        </Press>
      </View>
    </Sheet>
  );
}
