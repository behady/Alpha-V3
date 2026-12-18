/**
 * The desk's Money page (desk part 6): cash in the drawer, Close the day, and three tabs — Today
 * (the day's figures and every payment and expense), Who owes (biggest first: Call, a WhatsApp
 * reminder from the phone, Take payment) and Expenses (spent today, Add expense).
 *
 * Every figure is the website's: the day-close route's status and the Follow-up dues route. Writes go
 * through the live routes: an expense through `/api/finance/ledger` create-entry, the close through
 * `/api/finance/day-close`. Prototype: apps/staff/design/desk-prototype/Money.dc.html.
 */
import { categoryLabel } from "@/lib/expenseCategories";
import { holdsPermission } from "@/lib/permissions";
import { useMemo, useRef, useState } from "react";
import { Linking, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDeskMoney } from "~/data/useDeskMoney";
import { saveErrorText } from "~/logic/api";
import {
  boxes,
  closeBody,
  closeRefusal,
  countedOf,
  debtorsOf,
  DIFF_REASONS,
  diffWord,
  EMPTY_EXPENSE,
  EMPTY_NOTES,
  EXPENSE_CHOICES,
  expenseBody,
  expenseProblem,
  movesOf,
  NOTE_VALUES,
  notesSum,
  remindText,
  type Debtor,
  type ExpenseForm,
  type Move,
  type Notes,
} from "~/logic/desk/money";
import { waDigits } from "~/logic/desk/patients";
import { egp, shortDate } from "~/logic/desk/visit";
import { phoneShown } from "~/logic/patients";
import { fonts, shadow } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Card, Chip, Label } from "./BookingSheet";
import { Field, PatientSheet, Sheet, SheetHead } from "./Patients";

type Tab = "today" | "owe" | "exp";

function MoveRow({ m, lang, first }: { m: Move; lang: "en" | "ar"; first: boolean }) {
  const out = m.kind === "exp";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: "#EEF1F5" }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: out ? "#DC2626" : "#16A34A" }} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt size={15} weight="600" numberOfLines={1}>
          {m.title}
        </Txt>
        <Txt size={12} color="#64748B" numberOfLines={1}>
          {m.sub}
        </Txt>
      </View>
      <Txt size={15} weight="700" color={out ? "#B91C1C" : "#166534"}>
        {`${out ? "−" : "+"}${egp(m.amount, lang)}`}
      </Txt>
    </View>
  );
}

export function Money() {
  const { session, lang, role, permissions } = useSession();
  const clinicName = session.phase === "in" ? session.clinicName : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  const day = useDeskMoney(today);
  const can = (p: string) => holdsPermission(role, permissions, p);
  const [tab, setTab] = useState<Tab>("today");
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState(false);
  const [remind, setRemind] = useState<Debtor | null>(null);
  const [paying, setPaying] = useState<string | null>(null);

  const moves = useMemo(() => movesOf(day.rows, lang), [day.rows, lang]);
  const expenses = moves.filter((m) => m.kind === "exp");
  const spent = expenses.reduce((s, m) => s + m.amount, 0);
  const debtors = useMemo(() => debtorsOf(day.debtors), [day.debtors]);
  const closed = day.closure?.status === "closed";

  const call = (phone: string) => {
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => say(a ? "الموبايل ده مش بيعمل مكالمات" : "This device cannot make calls"));
  };

  const TABS: Array<{ id: Tab; t: string; n?: number }> = [
    { id: "today", t: a ? "النهارده" : "Today" },
    { id: "owe", t: a ? "مين عليه" : "Who owes", n: debtors.length },
    { id: "exp", t: a ? "المصاريف" : "Expenses" },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView contentContainerStyle={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, paddingBottom: 120 + insets.bottom, gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt m size={22} weight="700">
              {a ? "الحسابات" : "Money"}
            </Txt>
            <Txt size={13} color="#64748B">
              {shortDate(day.date, today, lang)}
            </Txt>
          </View>
          {can("finance.add") ? (
            <Press accessibilityLabel={a ? "مصروف جديد" : "Add expense"} onPress={() => setAdding(true)} style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="plus" size={16} />
              <Txt size={14} weight="600">
                {a ? "مصروف" : "Expense"}
              </Txt>
            </Press>
          ) : null}
        </View>

        {/* The drawer */}
        <View style={[{ backgroundColor: "#111318", borderRadius: 24, padding: 18, gap: 12 }, shadow.card]}>
          <Txt size={13} color="#CBD5E1">
            {a ? "الكاش في الدرج" : "Cash in drawer"}
          </Txt>
          {day.ready ? (
            <Txt m size={32} weight="700" color="#FFFFFF">
              {egp(day.summary.expectedCash, lang)}
            </Txt>
          ) : day.failed ? (
            <Txt size={15} color="#FCA5A5">
              {a ? "مقدرناش نجيب الأرقام." : "Could not load the figures."}
            </Txt>
          ) : (
            <Spinner size={22} color="#FFFFFF" />
          )}
          {closed && day.closure ? (
            <View style={{ backgroundColor: "#1F2937", borderRadius: 14, padding: 12, gap: 2 }}>
              <Txt size={14} weight="700" color="#FFFFFF">
                {a ? "اليوم اتقفل" : "Day closed · locked"}
              </Txt>
              <Txt size={12} color="#CBD5E1">
                {a
                  ? `اتعد ${egp(day.closure.countedCash, lang)} · ${day.closure.closedByName}. أي حاجة جديدة بتروح على شيت بكره.`
                  : `Counted ${egp(day.closure.countedCash, lang)} · ${day.closure.closedByName}. Anything new goes on tomorrow's sheet.`}
              </Txt>
            </View>
          ) : day.enabled && can("finance.add") && day.ready ? (
            <Press onPress={() => setClosing(true)} accessibilityLabel={a ? "اقفل اليوم" : "Close the day"} style={{ height: 52, borderRadius: 16, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center" }}>
              <Txt size={16} weight="700" color="#111318">
                {a ? "اقفل اليوم" : "Close the day"}
              </Txt>
            </Press>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", gap: 8 }}>
          {TABS.map((t) => (
            <Chip key={t.id} grow h={44} on={tab === t.id} onPress={() => setTab(t.id)} label={t.n ? `${t.t} ${t.n}` : t.t} />
          ))}
        </View>

        {tab === "today" ? (
          <>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {boxes(day.summary, lang).map((b) => (
                <View key={b.key} style={{ flexBasis: "47%", flexGrow: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, gap: 4 }}>
                  <Txt size={12} color="#64748B">
                    {b.label}
                  </Txt>
                  <Txt size={17} weight="700">
                    {b.value}
                  </Txt>
                </View>
              ))}
            </View>
            <Card gap={0}>
              <Label>{a ? "فلوس النهارده" : "Today's money"}</Label>
              {moves.length ? (
                moves.map((m, i) => <MoveRow key={m.key} m={m} lang={lang} first={i === 0} />)
              ) : (
                <Txt size={14} color="#64748B" style={{ paddingTop: 10 }}>
                  {a ? "لسه مفيش فلوس النهارده." : "No money in or out yet today."}
                </Txt>
              )}
            </Card>
          </>
        ) : tab === "owe" ? (
          !day.debtorsReady ? (
            <Spinner size={24} />
          ) : debtors.length ? (
            <>
              <Txt size={13} color="#64748B">
                {a ? "الأكبر الأول" : "Biggest first"}
              </Txt>
              {debtors.map((d) => (
                <View key={d.patientId} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap: 10 }, shadow.card]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Txt size={16} weight="600" numberOfLines={1}>
                        {d.name || (a ? "بدون اسم" : "No name")}
                      </Txt>
                      <Txt size={12} color="#64748B" numberOfLines={1}>
                        {[d.since ? (a ? `من ${shortDate(d.since, today, lang)}` : `Since ${shortDate(d.since, today, lang)}`) : "", d.phone ? phoneShown(d.phone, lang) : ""].filter(Boolean).join(" · ")}
                      </Txt>
                    </View>
                    <Txt size={17} weight="700" color="#92400E">
                      {egp(d.amount, lang)}
                    </Txt>
                  </View>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {d.phone ? (
                      <>
                        <Press accessibilityLabel={a ? `كلّم ${d.name}` : `Call ${d.name}`} onPress={() => call(d.phone)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
                          <Icon name="phone" size={18} />
                        </Press>
                        <Press accessibilityLabel={a ? `فكّر ${d.name} على واتساب` : `Remind ${d.name} on WhatsApp`} onPress={() => setRemind(d)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#DCFCE7", alignItems: "center", justifyContent: "center" }}>
                          <Icon name="chat" size={18} color="#166534" />
                        </Press>
                      </>
                    ) : null}
                    {can("finance.add") ? (
                      <Press onPress={() => setPaying(d.patientId)} style={{ flex: 1, height: 44, borderRadius: 22, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
                        <Txt size={14} weight="600" color="#FFFFFF">
                          {a ? "خد فلوس" : "Take payment"}
                        </Txt>
                      </Press>
                    ) : null}
                  </View>
                </View>
              ))}
            </>
          ) : (
            <Card>
              <Txt size={15} color="#475569">
                {a ? "محدش عليه فلوس." : "Nobody owes money."}
              </Txt>
            </Card>
          )
        ) : (
          <>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, gap: 4 }}>
                <Txt size={12} color="#64748B">
                  {a ? "اتصرف النهارده" : "Spent today"}
                </Txt>
                <Txt size={17} weight="700">
                  {egp(spent, lang)}
                </Txt>
              </View>
              <View style={{ flex: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, gap: 4 }}>
                <Txt size={12} color="#64748B">
                  {a ? "الكاش في الدرج" : "Cash in drawer"}
                </Txt>
                <Txt size={17} weight="700">
                  {egp(day.summary.expectedCash, lang)}
                </Txt>
              </View>
            </View>
            <Card gap={0}>
              <Label>{a ? "مصاريف النهارده" : "Today's expenses"}</Label>
              {expenses.length ? (
                expenses.map((m, i) => <MoveRow key={m.key} m={m} lang={lang} first={i === 0} />)
              ) : (
                <Txt size={14} color="#64748B" style={{ paddingTop: 10 }}>
                  {a ? "مفيش مصاريف النهارده." : "No expenses today."}
                </Txt>
              )}
            </Card>
            {can("finance.add") ? (
              <Press onPress={() => setAdding(true)} style={{ height: 52, borderRadius: 16, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
                <Txt size={15} weight="600" color="#FFFFFF">
                  {a ? "+ ضيف مصروف" : "+ Add expense"}
                </Txt>
              </Press>
            ) : null}
          </>
        )}
      </ScrollView>

      {adding ? (
        <ExpenseSheet
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setTab("exp");
            day.refresh();
          }}
        />
      ) : null}
      {closing ? (
        <CloseSheet
          date={day.date}
          expected={day.summary.expectedCash}
          onClose={() => setClosing(false)}
          onClosed={() => day.refresh()}
        />
      ) : null}
      {remind ? <RemindSheet d={remind} clinicName={clinicName} onClose={() => setRemind(null)} /> : null}
      {paying ? (
        <PatientSheet
          key={paying}
          id={paying}
          mode="pay"
          fresh={(() => {
            const d = debtors.find((x) => x.patientId === paying);
            return d ? { id: d.patientId, name: d.name, phone: d.phone, fileId: "" } : null;
          })()}
          today={today}
          owes={null}
          payerName={(id) => id}
          onMode={(m) => {
            if (m === "card") {
              setPaying(null);
              day.refresh();
            }
          }}
          onClose={() => {
            setPaying(null);
            day.refresh();
          }}
          onBook={() => undefined}
        />
      ) : null}
    </View>
  );
}

function ExpenseSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const [f, setF] = useState<ExpenseForm>(EMPTY_EXPENSE);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const sent = useRef(false);
  const set = (p: Partial<ExpenseForm>) => {
    setF((x) => ({ ...x, ...p }));
    setWarn("");
  };
  const save = async () => {
    const problem = expenseProblem(f, lang);
    if (problem) return setWarn(problem);
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    const res = await callApi<{ id: string; movedFromClosedDay?: string }>("/api/finance/ledger", expenseBody(clinicId, f));
    setBusy(false);
    if (res.ok) {
      say(res.data.movedFromClosedDay ? (a ? "اتحفظ على شيت بكره" : "Saved on tomorrow's sheet") : a ? "المصروف اتحفظ" : "Expense saved");
      onSaved();
      return;
    }
    sent.current = false;
    setWarn(saveErrorText(res, lang));
  };
  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? "مصروف جديد" : "Add expense"} sub="" onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 6 }}>
          <Label>{a ? "لإيه؟" : "What for?"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {EXPENSE_CHOICES.map((c) => (
              <Chip key={c} h={44} on={f.category === c} onPress={() => set({ category: c })} label={categoryLabel(c, a)} />
            ))}
          </View>
        </View>
        <Field a={a} label={a ? "ملاحظة (لو حابب)" : "Note (optional)"} value={f.note} onChange={(v) => set({ note: v })} max={200} />
        <View style={{ gap: 6 }}>
          <Label>{a ? "اتدفع من" : "Paid from"}</Label>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Chip grow on={f.from === "Drawer"} onPress={() => set({ from: "Drawer" })} label={a ? "الدرج (كاش)" : "Drawer (cash)"} />
            <Chip grow on={f.from === "Card"} onPress={() => set({ from: "Card" })} label={a ? "فيزا" : "Card"} />
          </View>
        </View>
        <Field a={a} label={a ? "المبلغ (جنيه)" : "Amount (EGP)"} value={f.amount} onChange={(v) => set({ amount: v })} keyboard="number-pad" max={10} />
      </ScrollView>
      <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, gap: 8, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0" }}>
        {warn ? (
          <Txt size={14} weight="600" color="#B91C1C">
            {warn}
          </Txt>
        ) : null}
        <Press disabled={busy} onPress={save} accessibilityLabel={a ? "احفظ المصروف" : "Save the expense"} style={{ height: 56, borderRadius: 18, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: busy ? 0.6 : 1 }}>
          {busy ? (
            <Spinner size={20} color="#FFFFFF" />
          ) : (
            <Txt size={16} weight="700" color="#FFFFFF">
              {a ? "احفظ المصروف" : "Save the expense"}
            </Txt>
          )}
        </Press>
      </View>
    </Sheet>
  );
}

function CloseSheet({ date, expected, onClose, onClosed }: { date: string; expected: number; onClose: () => void; onClosed: () => void }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<"count" | "check" | "done">("count");
  const [typed, setTyped] = useState("");
  const [notes, setNotes] = useState<Notes>(EMPTY_NOTES);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const [sentToOwner, setSentToOwner] = useState(false);
  const counted = countedOf(typed, notes);
  const diff = counted === null ? null : diffWord(counted, expected, lang);

  const bump = (v: number, d: number) => {
    setTyped("");
    setNotes((n) => ({ ...n, [String(v)]: Math.max(0, (n[String(v)] || 0) + d) }));
    setWarn("");
  };

  const close = async () => {
    if (counted === null) return;
    if (diff && !diff.ok && !reason.trim()) return setWarn(closeRefusal("reason-needed", lang));
    setBusy(true);
    const res = await callApi<{ alertSent?: boolean; error?: string }>("/api/finance/day-close", closeBody(clinicId, date, counted, expected, reason, typed.trim() ? null : notes));
    setBusy(false);
    if (res.ok) {
      setWarn("");
      setSentToOwner(res.data.alertSent === true);
      setStep("done");
      onClosed();
      return;
    }
    const code = res.data && typeof (res.data as { error?: unknown }).error === "string" ? String((res.data as { error: string }).error) : "";
    setWarn(code ? closeRefusal(code, lang) : saveErrorText(res, lang));
  };

  const big = (text: string, label: string, color = "#0F172A") => (
    <View style={{ flex: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, gap: 4 }}>
      <Txt size={12} color="#64748B">
        {label}
      </Txt>
      <Txt size={18} weight="700" color={color}>
        {text}
      </Txt>
    </View>
  );

  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? "اقفل اليوم" : "Close the day"} sub={shortDate(date, date, lang)} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
        {step === "count" ? (
          <>
            <View style={{ gap: 6 }}>
              <Label>{a ? "اكتب الكاش اللي في الدرج" : "Type the total in the drawer"}</Label>
              <TextInput
                value={typed}
                onChangeText={(v) => {
                  setTyped(v);
                  setWarn("");
                }}
                keyboardType="number-pad"
                maxLength={9}
                accessibilityLabel={a ? "الكاش في الدرج" : "Cash counted"}
                placeholder="0"
                placeholderTextColor="#94A3B8"
                style={[{ height: 60, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", paddingHorizontal: 16, fontSize: 24, fontFamily: fonts.heading, color: "#0F172A", textAlign: a ? "right" : "left" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
              />
            </View>
            <Card gap={8}>
              <Label>{a ? "أو عدّ الورق · بيجمع لوحده" : "Or count the notes · it adds up for you"}</Label>
              {NOTE_VALUES.map((v) => (
                <View key={v} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Txt size={15} weight="600" style={{ width: 64 }}>
                    {String(v)}
                  </Txt>
                  <Press accessibilityLabel={a ? `شيل ورقة ${v}` : `One less ${v}`} onPress={() => bump(v, -1)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
                    <Txt size={20} weight="700">
                      −
                    </Txt>
                  </Press>
                  <Txt size={17} weight="700" center style={{ width: 40 }}>
                    {String(notes[String(v)] || 0)}
                  </Txt>
                  <Press accessibilityLabel={a ? `زوّد ورقة ${v}` : `One more ${v}`} onPress={() => bump(v, 1)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
                    <Icon name="plus" size={16} />
                  </Press>
                  <Txt size={14} color="#64748B" style={{ flex: 1, textAlign: a ? "left" : "right" }}>
                    {egp(v * (notes[String(v)] || 0), lang)}
                  </Txt>
                </View>
              ))}
              {notesSum(notes) > 0 ? (
                <Txt size={15} weight="700">
                  {a ? `المجموع ${egp(notesSum(notes), lang)}` : `Total ${egp(notesSum(notes), lang)}`}
                </Txt>
              ) : null}
            </Card>
          </>
        ) : step === "check" ? (
          <>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {big(egp(expected, lang), a ? "المفروض" : "Should be")}
              {big(egp(counted ?? 0, lang), a ? "إنت عدّيت" : "You counted")}
            </View>
            {diff ? (
              <View style={{ backgroundColor: diff.ok ? "#DCFCE7" : "#FEF3C7", borderRadius: 18, padding: 14 }}>
                <Txt size={17} weight="700" color={diff.ok ? "#166534" : "#92400E"}>
                  {diff.text}
                </Txt>
              </View>
            ) : null}
            {diff && !diff.ok ? (
              <View style={{ gap: 8 }}>
                <Label>{a ? "ليه فيه فرق؟ · لازم" : "Why is it different? · needed"}</Label>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {DIFF_REASONS.map((r) => {
                    const word = a ? r.ar : r.en;
                    return (
                      <Chip
                        key={r.en}
                        h={40}
                        on={reason === word}
                        onPress={() => {
                          setReason(reason === word ? "" : word);
                          setWarn("");
                        }}
                        label={word}
                      />
                    );
                  })}
                </View>
                <Field
                  a={a}
                  label={a ? "أو اكتب السبب" : "Or type the reason"}
                  value={reason}
                  onChange={(v) => {
                    setReason(v);
                    setWarn("");
                  }}
                  max={300}
                />
              </View>
            ) : null}
            <Txt size={13} lh={1.45} color="#475569">
              {a ? "بعد القفل، شيت النهارده بيتقفل. أي حاجة جديدة بتروح على شيت بكره. صاحب العيادة بيوصله الملخص على واتساب." : "After closing, today's list is locked. Anything new goes on tomorrow's sheet. The owner gets this summary on WhatsApp."}
            </Txt>
          </>
        ) : (
          <View style={{ alignItems: "center", gap: 10, paddingTop: 24 }}>
            <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: "#DCFCE7", alignItems: "center", justifyContent: "center" }}>
              <Icon name="tick" size={28} color="#166534" />
            </View>
            <Txt m size={20} weight="700">
              {a ? "اليوم اتقفل" : "Day closed"}
            </Txt>
            {sentToOwner ? (
              <Txt size={14} color="#475569">
                {a ? "الملخص اتبعت لصاحب العيادة" : "Summary sent to the owner"}
              </Txt>
            ) : null}
          </View>
        )}
      </ScrollView>
      <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, gap: 8, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0" }}>
        {warn ? (
          <Txt size={14} weight="600" color="#B91C1C">
            {warn}
          </Txt>
        ) : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          {step === "check" ? (
            <Press onPress={() => setStep("count")} style={{ height: 56, paddingHorizontal: 20, borderRadius: 18, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
              <Txt size={15} weight="600">
                {a ? "رجوع" : "Back"}
              </Txt>
            </Press>
          ) : null}
          <Press
            disabled={busy || (step === "count" && counted === null)}
            onPress={() => (step === "count" ? setStep("check") : step === "check" ? close() : onClose())}
            accessibilityLabel={step === "count" ? (a ? "التالي" : "Next · check it") : step === "check" ? (a ? "اقفل اليوم" : "Close the day") : a ? "تمام" : "Done"}
            style={{ flex: 1, height: 56, borderRadius: 18, backgroundColor: step === "check" ? "#FACC15" : "#111318", alignItems: "center", justifyContent: "center", opacity: busy || (step === "count" && counted === null) ? 0.5 : 1 }}
          >
            {busy ? (
              <Spinner size={20} />
            ) : (
              <Txt size={16} weight="700" color={step === "check" ? "#111318" : "#FFFFFF"}>
                {step === "count" ? (a ? "التالي · راجع" : "Next · check it") : step === "check" ? (a ? "اقفل اليوم" : "Close the day") : a ? "تمام" : "Done"}
              </Txt>
            )}
          </Press>
        </View>
      </View>
    </Sheet>
  );
}

function RemindSheet({ d, clinicName, onClose }: { d: Debtor; clinicName: string; onClose: () => void }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(() => remindText(d, clinicName, lang));
  const send = () => {
    Linking.openURL(`https://wa.me/${waDigits(d.phone)}?text=${encodeURIComponent(text)}`).catch(() => say(a ? "مقدرناش نفتح واتساب" : "Could not open WhatsApp"));
    onClose();
  };
  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? `فكّر ${d.name}` : `Remind ${d.name}`} sub={egp(d.amount, lang)} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
        <Txt size={13} color="#64748B">
          {a ? "تقدر تغيّر الكلام قبل ما تبعت." : "You can change the words before sending."}
        </Txt>
        <TextInput
          value={text}
          onChangeText={setText}
          multiline
          accessibilityLabel={a ? "الرسالة" : "Message"}
          style={[{ minHeight: 160, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#F8FAFC", padding: 14, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: a ? fonts.ar : fonts.body, textAlign: a ? "right" : "left", textAlignVertical: "top" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
        />
      </ScrollView>
      <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0" }}>
        <Press onPress={send} style={{ height: 56, borderRadius: 18, backgroundColor: "#16A34A", alignItems: "center", justifyContent: "center" }}>
          <Txt size={16} weight="700" color="#FFFFFF">
            {a ? "ابعت على واتساب" : "Send on WhatsApp"}
          </Txt>
        </Press>
      </View>
    </Sheet>
  );
}
