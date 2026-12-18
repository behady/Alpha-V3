/**
 * The booking pop-up's Service, Payment and History tabs (desk part 4) —
 * design/desk-prototype/Booking.dc.html `tSvc`, `tPay`, `tHist`.
 *
 *   Service: what this visit charged; "+ Add a treatment" opens the Dentist app's teeth chart for
 *            the visit's dentist (needs "clinical.edit", as on the website).
 *   Payment: Owed · Paid · Total, tick what the money is for, Cash / Card / InstaPay, the amount;
 *            saved through /api/finance/ledger ("create-payment", the website's pay pop-up rules),
 *            then the receipt: Print, or Send on WhatsApp (automatic only if Me → Settings says so).
 *   History: every booking and payment of the patient, newest first.
 */
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Linking, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { holdsPermission } from "@/lib/permissions";
import { callApi } from "~/data/api";
import { useReceiptAuto } from "~/data/deskPrefs";
import { printHtml } from "~/data/pdf";
import { useSession } from "~/data/SessionProvider";
import { useDeskVisit } from "~/data/useDeskVisit";
import { saveErrorText } from "~/logic/api";
import type { Row } from "~/logic/access";
import {
  egp,
  historyOf,
  METHODS,
  methodWord,
  overLine,
  owingOf,
  payCall,
  receiptHtml,
  receiptOf,
  receiptText,
  creditLine,
  shortDate,
  startAmount,
  totalsOf,
  visitServices,
  type Method,
  type Receipt,
} from "~/logic/desk/visit";
import { fonts } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

export type VisitTab = "svc" | "pay" | "hist";

function Card({ children, gap = 12 }: { children: React.ReactNode; gap?: number }) {
  return <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap }}>{children}</View>;
}

function Note({ children }: { children: string }) {
  return (
    <Txt size={13} color="#64748B" lh={1.5}>
      {children}
    </Txt>
  );
}

const firstOf = (name: string) => name.trim().split(/\s+/)[0] || name;

export function VisitPane({
  tab,
  booking,
  today,
  onGoTab,
}: {
  tab: VisitTab;
  booking: Row & { id: string };
  today: string;
  onGoTab: (t: "app" | VisitTab) => void;
}) {
  const { session, lang, role, permissions } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const clinicName = session.phase === "in" ? session.clinicName : "";
  const meName = session.phase === "in" ? session.me.name : "";
  const patientId = String(booking.patientId || "");
  const patientName = String(booking.patientName || "").trim();
  const visit = useDeskVisit(patientId);
  const [auto] = useReceiptAuto();

  const owing = useMemo(() => owingOf(visit.ledger), [visit.ledger]);
  const totals = useMemo(() => totalsOf(visit.ledger), [visit.ledger]);
  const services = useMemo(
    () => visitServices(visit.ledger, { id: booking.id, date: String(booking.date || ""), doctorName: String(booking.doctorName || "") }, lang),
    [visit.ledger, booking.id, booking.date, booking.doctorName, lang],
  );
  const history = useMemo(() => historyOf(visit.bookings, visit.ledger, today, lang), [visit.bookings, visit.ledger, today, lang]);

  // Payment: ticks start on this visit's own unpaid treatments (or all of them when none is from today).
  const [ticked, setTicked] = useState<string[] | null>(null);
  const [method, setMethod] = useState<Method>("Cash");
  const [amount, setAmount] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const [phase, setPhase] = useState<"idle" | "counting" | "done">("idle");
  const [shown, setShown] = useState(0);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  const startTicks = useMemo(() => {
    const mine = owing.filter((o) => o.appointmentId === booking.id || o.date === String(booking.date || ""));
    return (mine.length ? mine : owing).map((o) => o.id);
  }, [owing, booking.id, booking.date]);
  const tick = ticked ?? startTicks;
  const start = startAmount(owing, tick, totals.owed);
  const amountText = amount ?? (start ? String(start) : "");

  // The count-up after a payment: the figure climbs, then the receipt.
  useEffect(() => {
    if (phase !== "counting" || !receipt) return;
    const goal = receipt.amount;
    const t0 = Date.now();
    const id = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / 700);
      setShown(Math.round(goal * k));
      if (k >= 1) {
        clearInterval(id);
        setPhase("done");
      }
    }, 40);
    return () => clearInterval(id);
  }, [phase, receipt]);

  const toggle = (id: string) => {
    const next = tick.includes(id) ? tick.filter((x) => x !== id) : [...tick, id];
    setTicked(next);
    setAmount(null);
    setWarn("");
  };
  const allOn = owing.length > 0 && owing.every((o) => tick.includes(o.id));

  const saveReceiptRecord = (r: Receipt) =>
    callApi("/api/finance/receipts", { action: "create", clinicId, patientId, paymentIds: [r.paymentId], date: r.date }).catch(() => undefined);

  const sendWa = async (r: Receipt) => {
    if (sending) return;
    setSending(true);
    void saveReceiptRecord(r);
    const text = receiptText(r, { clinicName: clinicName || (a ? "العيادة" : "The clinic"), patientName, lang });
    const res = await callApi<{ manual?: boolean; phone?: string; text?: string }>("/api/whatsapp/send-patient-message", {
      clinicId,
      kind: "receipt",
      patientId,
      message: text,
    });
    setSending(false);
    if (!res.ok) {
      say(saveErrorText(res, lang));
      return;
    }
    if (res.data.manual && res.data.phone) {
      // The clinic sends by hand: WhatsApp opens with the receipt written; the desk presses send.
      void Linking.openURL(`https://wa.me/${String(res.data.phone).replace(/\D/g, "")}?text=${encodeURIComponent(String(res.data.text || text))}`);
      say(a ? "بنفتح واتساب — اضغط إرسال هناك" : "Opening WhatsApp — press send there");
      return;
    }
    setSent(true);
    say(a ? `اتبعت الإيصال لواتساب ${firstOf(patientName)}` : `Receipt sent to ${firstOf(patientName)}'s WhatsApp`);
  };

  const printIt = async (r: Receipt) => {
    void saveReceiptRecord(r);
    try {
      await printHtml(receiptHtml(r, { clinicName, patientName, takenBy: meName, lang }));
    } catch {
      say(a ? "الطباعة ما اشتغلتش" : "Printing did not start");
    }
  };

  const take = async () => {
    if (busy) return;
    const call = payCall({ clinicId, patient: { id: patientId, name: patientName }, owing, ticked: tick, amount: amountText, method, lang });
    if (!call.ok) {
      setWarn(call.warn);
      return;
    }
    setBusy(true);
    setWarn("");
    // The ledger route takes no repeat key: the busy guard keeps one tap one payment.
    const res = await callApi<{ id?: string; receiptNumber?: string; date?: string; movedFromClosedDay?: string }>("/api/finance/ledger", call.body);
    setBusy(false);
    if (!res.ok) {
      const said = typeof res.data?.error === "string" ? String(res.data.error) : "";
      setWarn(said || saveErrorText(res, lang));
      return;
    }
    const r = receiptOf(call, owing, res.data, today);
    setReceipt(r);
    setSent(false);
    setShown(0);
    setPhase("counting");
    setTicked(null);
    setAmount(null);
    if (res.data.movedFromClosedDay) say(a ? `اليوم اتقفل · الدفعة اتسجلت على ${res.data.date}` : `That day is closed · saved on ${res.data.date}`);
    if (auto) void sendWa(r);
  };

  const footer = (text: string, onPress: () => void, plain = false, line = "") => (
    <View style={{ backgroundColor: "#FFFFFF", paddingTop: 12, paddingHorizontal: 16, paddingBottom: 20 + insets.bottom, borderTopWidth: 1, borderTopColor: "#E7EAF0", gap: 6 }}>
      {line ? (
        <Txt size={13} color="#B45309" center accessibilityLiveRegion="polite">
          {line}
        </Txt>
      ) : null}
      <Press
        onPress={onPress}
        disabled={busy}
        accessibilityState={{ busy }}
        style={{ height: 54, borderRadius: 16, backgroundColor: plain ? "#111318" : "#FACC15", alignItems: "center", justifyContent: "center" }}
      >
        {busy ? (
          <Spinner size={22} color="#1A1206" />
        ) : (
          <Txt size={16} weight="600" color={plain ? "#FFFFFF" : "#1A1206"} numberOfLines={1}>
            {text}
          </Txt>
        )}
      </Press>
    </View>
  );

  if (!visit.ready) {
    return (
      <View style={{ flex: 1, alignItems: "center", paddingTop: 40, gap: 10 }}>
        {visit.failed ? <Note>{a ? "مقدرناش نقرا حساب المريض" : "Could not read the patient's account"}</Note> : <Spinner />}
      </View>
    );
  }

  if (tab === "svc") {
    const total = services.reduce((t, s) => t + s.amount, 0);
    const dentistId = String(booking.doctorId || "");
    const mayAdd = holdsPermission(role, permissions ?? [], "clinical.edit");
    return (
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
        <Card>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Txt size={13} weight="600" color="#64748B">
              {a ? "الزيارة دي" : "This visit"}
            </Txt>
            <Txt m size={15} weight="700">
              {egp(total, lang)}
            </Txt>
          </View>
          {services.map((s) => (
            <View key={s.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 }}>
              <View style={{ minWidth: 44, height: 32, borderRadius: 10, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center", paddingHorizontal: 6 }}>
                <Txt m size={13} weight="700">
                  {s.tooth || "—"}
                </Txt>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt size={15} weight="600" numberOfLines={1}>
                  {s.tx}
                </Txt>
                {s.meta ? (
                  <Txt size={12} color="#64748B" numberOfLines={1}>
                    {s.meta}
                  </Txt>
                ) : null}
              </View>
              <Txt m size={14} weight="700">
                {s.price}
              </Txt>
            </View>
          ))}
          {services.length === 0 ? <Note>{a ? "لسه مفيش حاجة. دوس تحت تزوّد علاج." : "Nothing added yet. Tap below to add a treatment."}</Note> : null}
        </Card>
        {mayAdd && dentistId ? (
          <Press
            onPress={() =>
              router.push({
                pathname: "/procedure",
                params: { patientId, name: patientName, apptId: booking.id, time: String(booking.time || ""), dentistId },
              })
            }
            style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1.5, borderColor: "#111318" }}
          >
            <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center" }}>
              <Txt size={22} weight="700" color="#1A1206">
                +
              </Txt>
            </View>
            <View style={{ flex: 1 }}>
              <Txt size={16} weight="600">
                {a ? "+ زوّد علاج" : "+ Add a treatment"}
              </Txt>
              <Txt size={13} color="#64748B">
                {a ? "خريطة الأسنان · زي تطبيق الدكتور" : "Teeth chart · same as the Dentist app"}
              </Txt>
            </View>
            <Txt size={18} color="#64748B">
              {a ? "‹" : "›"}
            </Txt>
          </Press>
        ) : (
          <Card>
            <Note>
              {!dentistId
                ? a
                  ? "الحجز ده من غير دكتور. اختار الدكتور في تبويب الميعاد الأول."
                  : "This booking has no dentist. Pick the dentist on the Appointment tab first."
                : a
                  ? "تسجيل العلاج محتاج صلاحية «تعديل الملف الطبي». الدكتور يقدر يسجّله من تطبيقه."
                  : "Adding a treatment needs the “Edit clinical records” permission. The dentist can add it from the Dentist app."}
            </Note>
            {!dentistId ? (
              <Press onPress={() => onGoTab("app")} style={{ alignSelf: "flex-start", height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: "#111318", justifyContent: "center" }}>
                <Txt size={14} weight="600" color="#FFFFFF">
                  {a ? "روح للميعاد" : "Go to Appointment"}
                </Txt>
              </Press>
            ) : null}
          </Card>
        )}
      </ScrollView>
    );
  }

  if (tab === "hist") {
    return (
      <ScrollView contentContainerStyle={{ paddingVertical: 16, paddingStart: 20, paddingEnd: 16 }}>
        {history.length === 0 ? <Note>{a ? "مفيش زيارات قبل كده" : "No visits before this one"}</Note> : null}
        {history.map((h, i) => (
          <View key={h.key} style={{ flexDirection: "row", gap: 14 }}>
            <View style={{ alignItems: "center" }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 6, backgroundColor: h.dot, borderWidth: 2, borderColor: "#111318" }} />
              {i < history.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: "#E2E8F0" }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: 18, gap: 2 }}>
              <Txt size={13} weight="600" color="#64748B">
                {h.when}
              </Txt>
              <Txt size={15} weight="600">
                {h.what}
              </Txt>
              {h.who ? (
                <Txt size={13} color="#475569">
                  {h.who}
                </Txt>
              ) : null}
            </View>
          </View>
        ))}
      </ScrollView>
    );
  }

  // ---- Payment ----
  if (phase !== "idle" && receipt) {
    return (
      <View style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
          {phase === "counting" ? (
            <View style={{ backgroundColor: "#FFFFFF", borderRadius: 24, padding: 24, alignItems: "center", gap: 10 }}>
              <Txt m size={40} weight="700">
                {egp(shown, lang)}
              </Txt>
              <Txt size={14} color="#64748B">
                {a ? `في الدرج · ${methodWord(receipt.method, lang)}` : `Into the drawer · ${methodWord(receipt.method, lang)}`}
              </Txt>
            </View>
          ) : (
            <>
              <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 18, gap: 8, borderWidth: 1, borderColor: "#E2E8F0" }}>
                <Txt m size={16} weight="700">
                  {clinicName}
                </Txt>
                <Txt size={12} color="#64748B">
                  {`${a ? "إيصال" : "Receipt"} ${receipt.number} · ${shortDate(receipt.date, today, lang)}`}
                </Txt>
                <View style={{ height: 1, backgroundColor: "#E2E8F0", marginVertical: 4 }} />
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Txt size={14} color="#475569">
                    {a ? "المريض" : "Patient"}
                  </Txt>
                  <Txt size={14} weight="600">
                    {patientName}
                  </Txt>
                </View>
                {receipt.lines.map((l, i) => (
                  <View key={i} style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <Txt size={14} color="#475569" numberOfLines={1} style={{ flex: 1 }}>
                      {l.service ? `${l.service}${l.teeth ? ` · ${l.teeth}` : ""}` : a ? "تحت الحساب" : "On account"}
                    </Txt>
                    <Txt m size={14} weight="600">
                      {egp(l.amount, lang)}
                    </Txt>
                  </View>
                ))}
                <View style={{ height: 1, backgroundColor: "#E2E8F0", marginVertical: 4 }} />
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Txt size={15} weight="700">
                    {`${a ? "المدفوع" : "Paid"} · ${methodWord(receipt.method, lang)}`}
                  </Txt>
                  <Txt m size={15} weight="700">
                    {egp(receipt.amount, lang)}
                  </Txt>
                </View>
                <Txt size={12} color="#64748B">
                  {a ? `استلمها ${firstOf(meName)} · شكراً` : `Taken by ${firstOf(meName)} · thank you`}
                </Txt>
              </View>
              {sent ? (
                <View style={{ backgroundColor: "#DCFCE7", borderRadius: 14, padding: 12, flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Icon name="tick" size={18} color="#166534" width={2.6} />
                  <Txt size={14} weight="600" color="#166534">
                    {a ? `اتبعت لواتساب ${firstOf(patientName)}` : `Sent to ${firstOf(patientName)}’s WhatsApp`}
                  </Txt>
                </View>
              ) : (
                <Note>{a ? "الإيصال جاهز · ما اتبعتش. الإرسال لوحده مقفول (أنا ← الإعدادات)." : "Receipt ready · not sent. Auto-send is off (Me → Settings)."}</Note>
              )}
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Press onPress={() => void printIt(receipt)} style={{ flex: 1, height: 50, borderRadius: 14, borderWidth: 1.5, borderColor: "#111318", alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" }}>
                  <Txt size={15} weight="600">
                    {a ? "اطبع" : "Print"}
                  </Txt>
                </Press>
                <Press
                  onPress={() => void sendWa(receipt)}
                  disabled={sending}
                  style={{ flex: 1.4, height: 50, borderRadius: 14, backgroundColor: "#16A34A", alignItems: "center", justifyContent: "center" }}
                >
                  {sending ? (
                    <Spinner size={20} color="#FFFFFF" />
                  ) : (
                    <Txt size={15} weight="600" color="#FFFFFF">
                      {sent ? (a ? "ابعت تاني" : "Send again") : a ? "ابعت على واتساب" : "Send on WhatsApp"}
                    </Txt>
                  )}
                </Press>
              </View>
            </>
          )}
        </ScrollView>
        {phase === "done" ? footer(a ? "تمام" : "Done", () => setPhase("idle"), true) : null}
      </View>
    );
  }

  const box = (label: string, value: number, warnIt = false) => (
    <View style={{ flex: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 12, gap: 2 }}>
      <Txt size={12} weight="600" color="#64748B">
        {label}
      </Txt>
      <Txt m size={20} weight="700" color={warnIt && value > 0 ? "#B45309" : "#111318"}>
        {Math.round(value).toLocaleString("en-US")}
      </Txt>
      <Txt size={11} color="#94A3B8">
        {a ? "ج.م" : "EGP"}
      </Txt>
    </View>
  );
  const over = overLine(owing, tick, amountText, lang);
  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: "row", gap: 10 }}>
          {box(a ? "عليه" : "Owed", totals.owed, true)}
          {box(a ? "دفع" : "Paid", totals.paid)}
          {box(a ? "الإجمالي" : "Total", totals.total)}
        </View>
        <Card>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Txt size={13} weight="600" color="#64748B">
              {a ? "الدفعة دي عن إيه؟" : "What is this payment for?"}
            </Txt>
            {owing.length ? (
              <Press onPress={() => { setTicked(allOn ? [] : owing.map((o) => o.id)); setAmount(null); }} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                <Txt size={13} weight="600" color="#2563EB">
                  {allOn ? (a ? "شيل الكل" : "Untick all") : a ? "علّم الكل" : "Tick all"}
                </Txt>
              </Press>
            ) : null}
          </View>
          {owing.map((o) => {
            const on = tick.includes(o.id);
            return (
              <Press
                key={o.id}
                onPress={() => toggle(o.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 }}
              >
                <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: "#111318", backgroundColor: on ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                  {on ? <Icon name="tick" size={15} color="#FFFFFF" width={3} /> : null}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt size={15} weight="600" numberOfLines={1}>
                    {`${o.service}${o.teeth ? ` · ${o.teeth}` : ""}`}
                  </Txt>
                  <Txt size={12} color="#64748B" numberOfLines={1}>
                    {[shortDate(o.date, today, lang), o.doctorName].filter(Boolean).join(" · ")}
                  </Txt>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Txt m size={14} weight="700">
                    {egp(o.due, lang)}
                  </Txt>
                  {o.due < o.part ? (
                    <Txt size={11} color="#94A3B8">
                      {a ? `من ${egp(o.part, lang)}` : `of ${egp(o.part, lang)}`}
                    </Txt>
                  ) : null}
                </View>
              </Press>
            );
          })}
          {creditLine(owing, totals.owed, firstOf(patientName), lang) ? <Note>{creditLine(owing, totals.owed, firstOf(patientName), lang)}</Note> : null}
          {owing.length === 0 ? (
            <Note>{a ? "مفيش حاجة عليه. زوّد اللي اتعمل من تبويب العلاج، أو خد مقدم تحت." : "Nothing to pay yet. Add what was done on the Service tab, or take an advance below."}</Note>
          ) : null}
        </Card>
        <Card>
          <Txt size={13} weight="600" color="#64748B">
            {a ? "إزاي" : "How"}
          </Txt>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {METHODS.map((m) => {
              const on = m === method;
              return (
                <Press
                  key={m}
                  onPress={() => setMethod(m)}
                  accessibilityState={{ selected: on }}
                  style={{ flex: 1, height: 44, borderRadius: 22, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}
                >
                  <Txt size={14} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                    {methodWord(m, lang)}
                  </Txt>
                </Press>
              );
            })}
          </View>
          <Txt size={13} weight="600" color="#64748B">
            {a ? "المبلغ (ج.م)" : "Amount (EGP)"}
          </Txt>
          <View style={{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", paddingHorizontal: 14, justifyContent: "center" }}>
            <TextInput
              value={amountText}
              onChangeText={(v) => {
                setAmount(v.replace(/[^\d.]/g, ""));
                setWarn("");
              }}
              keyboardType="numeric"
              accessibilityLabel={a ? "المبلغ" : "Amount"}
              placeholder="0"
              placeholderTextColor="#94A3B8"
              style={[{ fontSize: 22, fontFamily: fonts.heading, color: "#0F172A" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
            />
          </View>
          {over ? <Note>{over}</Note> : null}
          <Note>
            {auto
              ? a
                ? `الإيصال هيروح لواتساب ${firstOf(patientName)} لوحده · إنت فتحت ده من الإعدادات.`
                : `The receipt goes to ${firstOf(patientName)}’s WhatsApp by itself · you turned this on in Me → Settings.`
              : a
                ? "الإرسال لوحده مقفول · بعد الدفع اطبع الإيصال أو دوس ابعت على واتساب."
                : "Auto-send is off · after paying, print the receipt or tap Send on WhatsApp."}
          </Note>
        </Card>
      </ScrollView>
      {footer(
        amountText ? `${a ? "خد" : "Take"} ${egp(Number(amountText) || 0, lang)} · ${methodWord(method, lang)}` : a ? "خد الدفعة" : "Take payment",
        () => void take(),
        false,
        warn,
      )}
    </View>
  );
}
