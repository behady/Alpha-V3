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
import { Image, Linking, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { takeShot, uploadExpenseReceipt, type Shot } from "~/data/media";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDeskMoney, useMonthRows } from "~/data/useDeskMoney";
import { useLocationsState } from "~/data/useLocations";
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
  EXPENSE_LIST,
  amountOf,
  expenseBody,
  expenseFixPatch,
  receiptPatch,
  expenseWithPhotoBody,
  expenseProblem,
  movesOf,
  NOTE_VALUES,
  notesSum,
  remindText,
  type Debtor,
  type ExpenseFix,
  type ExpenseForm,
  INCOME_LIST,
  INCOME_METHODS,
  incomeFixPatch,
  type IncomeFix,
  type IncomeForm,
  type Move,
  inBranch,
  type KindFilter,
  type MethodFilter,
  monthName,
  monthRange,
  monthView,
  shiftMonth,
  type Notes,
} from "~/logic/desk/money";
import { methodName } from "~/logic/desk/patientTabs";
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
import { PaymentFix } from "./PaymentFix";
import { deleteBody, oneLanguage, updateBody, type PayFix } from "~/logic/desk/payEdit";
import { Field, PatientSheet, Sheet, SheetHead } from "./Patients";

type Tab = "today" | "month" | "owe" | "exp";

function MoveRow({ m, lang, first, onFix }: { m: Move; lang: "en" | "ar"; first: boolean; onFix?: (m: Move) => void }) {
  const out = m.kind === "exp";
  const a = lang === "ar";
  const tappable = !!onFix && (m.kind === "pay" || !!m.fixExp || !!m.fixInc);
  const Wrap = tappable ? Press : View;
  return (
    <Wrap
      {...(tappable && onFix ? { onPress: () => onFix(m), accessibilityLabel: m.kind === "pay" ? (a ? `عدّل دفعة ${m.title}` : `Fix ${m.title}'s payment`) : m.kind === "inc" ? (a ? `عدّل إيراد ${m.title}` : `Fix the income ${m.title}`) : a ? `عدّل مصروف ${m.title}` : `Fix the expense ${m.title}` } : {})}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: "#EEF1F5" }}
    >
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
    </Wrap>
  );
}

export function Money() {
  const { session, lang, role, permissions } = useSession();
  const clinicName = session.phase === "in" ? session.clinicName : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  // A clinic with two or more branches: one drawer a branch, so the desk picks which one.
  const { branches, ready: placesReady } = useLocationsState();
  const [pickedBranch, setBranch] = useState("");
  const branchId = branches.length > 1 ? (branches.some((b) => b.id === pickedBranch) ? pickedBranch : branches[0].id) : "";
  const firstBranch = branches[0]?.id ?? "";
  const day = useDeskMoney(today, branchId, placesReady);
  const can = (p: string) => holdsPermission(role, permissions, p);
  const [tab, setTab] = useState<Tab>("today");
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState(false);
  const [remind, setRemind] = useState<Debtor | null>(null);
  const [paying, setPaying] = useState<string | null>(null);
  /** A payment being fixed or deleted (finance.edit / finance.delete; the route checks again). */
  const [fixing, setFixing] = useState<PayFix | null>(null);
  const [fixingExp, setFixingExp] = useState<ExpenseFix | null>(null);
  const [fixingInc, setFixingInc] = useState<IncomeFix | null>(null);
  const mayFix = can("finance.edit") || can("finance.delete");
  const onFix = mayFix
    ? (m: Move) => {
        if (m.fixExp) setFixingExp(m.fixExp);
        else if (m.fixInc) setFixingInc(m.fixInc);
        else if (m.fix) setFixing(m.fix);
        else say(a ? "الإيصال ده على أكتر من علاج · عدّله من ملف المريض (الحسابات)" : "This receipt covers several treatments · fix it in the patient's file (Finance)");
      }
    : undefined;
  const [ym, setYm] = useState(() => today.slice(0, 7));
  const [kind, setKind] = useState<KindFilter>("all");
  const [method, setMethod] = useState<MethodFilter>("all");
  const range = monthRange(ym);
  const monthRows = useMonthRows(range.first, range.last, tab === "month");
  const month = useMemo(
    () => (monthRows ? monthView(movesOf(monthRows.filter((r) => inBranch(r, branchId, firstBranch)), lang), kind, method) : null),
    [monthRows, lang, kind, method, branchId, firstBranch],
  );

  const moves = useMemo(() => movesOf(day.rows.filter((r) => inBranch(r, branchId, firstBranch)), lang), [day.rows, lang, branchId, firstBranch]);
  const expenses = moves.filter((m) => m.kind === "exp");
  const spent = expenses.reduce((s, m) => s + m.amount, 0);
  const debtors = useMemo(() => debtorsOf(day.debtors), [day.debtors]);
  const closed = day.closure?.status === "closed";

  const call = (phone: string) => {
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => say(a ? "الموبايل ده مش بيعمل مكالمات" : "This device cannot make calls"));
  };

  const TABS: Array<{ id: Tab; t: string; n?: number }> = [
    { id: "today", t: a ? "النهارده" : "Today" },
    { id: "month", t: a ? "الشهر" : "Month" },
    { id: "owe", t: a ? "عليهم" : "Owes", n: debtors.length },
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

        {branches.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {branches.map((b) => (
              <Chip key={b.id} h={38} on={branchId === b.id} onPress={() => setBranch(b.id)} label={b.name} />
            ))}
          </ScrollView>
        ) : null}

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

        {/* The four tabs: one line each, the count in a small badge (no wrapping on a narrow phone). */}
        <View style={{ flexDirection: "row", gap: 4, padding: 4, borderRadius: 24, backgroundColor: "#E9ECF1" }}>
          {TABS.map((t) => {
            const on = tab === t.id;
            return (
              <Press
                key={t.id}
                onPress={() => setTab(t.id)}
                accessibilityState={{ selected: on }}
                accessibilityLabel={t.n ? `${t.t} ${t.n}` : t.t}
                style={{ flex: 1, height: 40, borderRadius: 20, backgroundColor: on ? "#111318" : "transparent", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 4 }}
              >
                <Txt size={13} weight="600" color={on ? "#FFFFFF" : "#0F172A"} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ flexShrink: 1 }}>
                  {t.t}
                </Txt>
                {t.n ? (
                  <View style={{ minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, backgroundColor: on ? "#FACC15" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                    <Txt m size={11} weight="700" color="#111318" numberOfLines={1}>
                      {String(t.n)}
                    </Txt>
                  </View>
                ) : null}
              </Press>
            );
          })}
        </View>

        {tab === "today" ? (
          <>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {boxes(day.summary, lang).map((b) => (
                <View key={b.key} style={{ flexBasis: "47%", flexGrow: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, gap: 4 }}>
                  <Txt size={12} color="#64748B">
                    {b.label}
                  </Txt>
                  <Txt size={17} weight="700" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                    {b.value}
                  </Txt>
                </View>
              ))}
            </View>
            <Card gap={0}>
              <Label>{a ? "فلوس النهارده" : "Today's money"}</Label>
              {moves.length ? (
                moves.map((m, i) => <MoveRow key={m.key} m={m} lang={lang} first={i === 0} onFix={onFix} />)
              ) : (
                <Txt size={14} color="#64748B" style={{ paddingTop: 10 }}>
                  {a ? "لسه مفيش فلوس النهارده." : "No money in or out yet today."}
                </Txt>
              )}
            </Card>
          </>
        ) : tab === "month" ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Press accessibilityLabel={a ? "الشهر اللي فات" : "Previous month"} onPress={() => setYm(shiftMonth(ym, -1))} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                <Txt size={18} weight="700">
                  {a ? "›" : "‹"}
                </Txt>
              </Press>
              <Txt size={17} weight="700" center style={{ flex: 1 }}>
                {monthName(ym, lang)}
              </Txt>
              <Press
                accessibilityLabel={a ? "الشهر اللي بعده" : "Next month"}
                disabled={ym >= today.slice(0, 7)}
                onPress={() => setYm(shiftMonth(ym, 1))}
                style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", opacity: ym >= today.slice(0, 7) ? 0.35 : 1 }}
              >
                <Txt size={18} weight="700">
                  {a ? "‹" : "›"}
                </Txt>
              </Press>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {(
                [
                  ["all", a ? "الكل" : "All"],
                  ["pay", a ? "مدفوعات" : "Payments"],
                  ["exp", a ? "مصاريف" : "Expenses"],
                  ["inc", a ? "إيراد تاني" : "Other income"],
                ] as Array<[KindFilter, string]>
              ).map(([k, t]) => (
                <Chip key={k} h={38} on={kind === k} onPress={() => setKind(k)} label={t} />
              ))}
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {(
                [
                  ["all", a ? "كل الطرق" : "Any way"],
                  ["Cash", a ? "كاش" : "Cash"],
                  ["Card", a ? "فيزا" : "Card"],
                  ["InstaPay", a ? "إنستاباي" : "InstaPay"],
                  ["other", a ? "غير كده" : "Other"],
                ] as Array<[MethodFilter, string]>
              ).map(([k, t]) => (
                <Chip key={k} h={38} on={method === k} onPress={() => setMethod(k)} label={t} />
              ))}
            </ScrollView>
            {!month ? (
              <Spinner size={24} />
            ) : (
              <>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {[
                    [a ? "دخل" : "Money in", month.inn, "#166534"],
                    [a ? "اتصرف" : "Spent", month.out, "#B91C1C"],
                    [a ? "الصافي" : "Net", month.inn - month.out, "#0F172A"],
                  ].map(([k, v, ink]) => (
                    <View key={String(k)} style={{ flex: 1, backgroundColor: "#FFFFFF", borderRadius: 18, padding: 12, gap: 4 }}>
                      <Txt size={12} color="#64748B">
                        {String(k)}
                      </Txt>
                      <Txt size={15} weight="700" color={String(ink)} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                        {egp(Number(v), lang)}
                      </Txt>
                    </View>
                  ))}
                </View>
                {month.days.length === 0 ? (
                  <Card>
                    <Txt size={15} color="#475569">
                      {a ? "مفيش حاجة هنا." : "Nothing here."}
                    </Txt>
                  </Card>
                ) : (
                  month.days.map((d) => (
                    <Card key={d.date} gap={0}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Txt size={14} weight="700" style={{ flex: 1 }}>
                          {shortDate(d.date, today, lang)}
                        </Txt>
                        <Txt size={12} color="#64748B">
                          {[d.inn ? `+${egp(d.inn, lang)}` : "", d.out ? `−${egp(d.out, lang)}` : ""].filter(Boolean).join("  ")}
                        </Txt>
                      </View>
                      {d.moves.map((m) => (
                        <MoveRow key={m.key} m={m} lang={lang} first={false} onFix={onFix} />
                      ))}
                    </Card>
                  ))
                )}
              </>
            )}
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
                expenses.map((m, i) => <MoveRow key={m.key} m={m} lang={lang} first={i === 0} onFix={onFix} />)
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
          branchId={branchId}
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
          branchId={branchId}
          date={day.date}
          expected={day.summary.expectedCash}
          onClose={() => setClosing(false)}
          onClosed={() => day.refresh()}
        />
      ) : null}
      {remind ? <RemindSheet d={remind} clinicName={clinicName} onClose={() => setRemind(null)} /> : null}
      {fixingInc ? (
        <IncomeSheet
          key={fixingInc.id}
          editing={fixingInc}
          rights={{ edit: can("finance.edit"), del: can("finance.delete") }}
          onClose={() => setFixingInc(null)}
          onSaved={() => {
            setFixingInc(null);
            day.refresh();
          }}
        />
      ) : null}
      {fixingExp ? (
        <ExpenseSheet
          key={fixingExp.id}
          branchId={branchId}
          editing={fixingExp}
          rights={{ edit: can("finance.edit"), del: can("finance.delete") }}
          onClose={() => setFixingExp(null)}
          onSaved={() => {
            setFixingExp(null);
            day.refresh();
          }}
        />
      ) : null}
      {fixing ? (
        <PaymentFix
          pay={fixing}
          today={today}
          onClose={() => {
            setFixing(null);
            day.refresh();
          }}
        />
      ) : null}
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

/**
 * Add an expense, or (with `editing`) fix or delete one already saved — the website's
 * /api/finance/ledger "update" (finance.edit) and "delete" (finance.delete), same rules as there.
 */
function ExpenseSheet({ branchId, onClose, onSaved, editing = null, rights = { edit: false, del: false } }: { branchId: string; onClose: () => void; onSaved: () => void; editing?: ExpenseFix | null; rights?: { edit: boolean; del: boolean } }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const [f, setF] = useState<ExpenseForm>(editing ? editing.form : EMPTY_EXPENSE);
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** Editing: the saved receipt photo was taken off (sent on save). */
  const [photoOff, setPhotoOff] = useState(false);
  const { today } = useClock();
  const refusal = (res: Parameters<typeof saveErrorText>[0]) =>
    !res.ok && res.kind === "refused" && typeof res.data.error === "string" && res.data.error.trim() ? oneLanguage(res.data.error.trim(), lang) : saveErrorText(res, lang);
  const remove = async () => {
    if (!editing || deleting) return;
    setDeleting(true);
    setWarn("");
    const res = await callApi("/api/finance/ledger", deleteBody(clinicId, editing.id));
    setDeleting(false);
    if (!res.ok) {
      setAsking(false);
      setWarn(refusal(res));
      return;
    }
    say(a ? "المصروف اتمسح" : "Expense deleted");
    onSaved();
  };
  const [listOpen, setListOpen] = useState(false);
  const [shot, setShot] = useState<Shot | null>(null);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const sent = useRef(false);
  const set = (p: Partial<ExpenseForm>) => {
    setF((x) => ({ ...x, ...p }));
    setWarn("");
  };
  const save = async () => {
    if (editing) {
      const out = expenseFixPatch(editing, f, lang, shot ? "new" : editing.photo && photoOff ? "removed" : "same");
      if ("problem" in out) return setWarn(out.problem);
      if (sent.current) return;
      sent.current = true;
      setBusy(true);
      if (shot) {
        try {
          Object.assign(out.patch, receiptPatch(await uploadExpenseReceipt(clinicId, shot)));
        } catch {
          sent.current = false;
          setBusy(false);
          return setWarn(a ? "صورة الإيصال ما اترفعتش. جرّب تاني." : "The receipt photo did not upload. Try again.");
        }
      }
      const res = await callApi("/api/finance/ledger", updateBody(clinicId, editing.id, out.patch));
      sent.current = false;
      setBusy(false);
      if (!res.ok) return setWarn(refusal(res));
      say(a ? "المصروف اتعدل" : "Expense corrected");
      onSaved();
      return;
    }
    const problem = expenseProblem(f, lang);
    if (problem) return setWarn(problem);
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    let body = expenseBody(clinicId, f, branchId);
    if (shot) {
      try {
        body = expenseWithPhotoBody(clinicId, f, await uploadExpenseReceipt(clinicId, shot), branchId);
      } catch {
        sent.current = false;
        setBusy(false);
        setWarn(a ? "صورة الإيصال ما اترفعتش. جرّب تاني، أو شيل الصورة واحفظ." : "The receipt photo did not upload. Try again, or remove the photo and save.");
        return;
      }
    }
    const res = await callApi<{ id: string; movedFromClosedDay?: string }>("/api/finance/ledger", body);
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
      <SheetHead
        title={editing ? (a ? "تعديل المصروف" : "Fix this expense") : a ? "مصروف جديد" : "Add expense"}
        sub={editing ? [shortDate(editing.date, today, lang), egp(amountOf(editing.form.amount), lang)].filter(Boolean).join(" · ") : ""}
        onClose={onClose}
        closeLabel={a ? "اقفل" : "Close"}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 6 }}>
          <Label>{a ? "لإيه؟" : "What for?"}</Label>
          <Press
            onPress={() => setListOpen((o) => !o)}
            accessibilityState={{ expanded: listOpen }}
            style={{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: f.category ? "#111318" : "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", paddingHorizontal: 14, gap: 8 }}
          >
            <Txt size={15} weight="600" color={f.category ? "#0F172A" : "#94A3B8"} style={{ flex: 1 }}>
              {f.category ? categoryLabel(f.category, a) : a ? "اختار السبب…" : "Choose the reason…"}
            </Txt>
            <Txt size={14} color="#64748B">
              {listOpen ? "▴" : "▾"}
            </Txt>
          </Press>
          {listOpen ? (
            <View style={{ borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", overflow: "hidden" }}>
              {EXPENSE_LIST.map((c, i) => (
                <Press
                  key={c}
                  onPress={() => {
                    set({ category: c });
                    setListOpen(false);
                  }}
                  accessibilityState={{ selected: f.category === c }}
                  style={{ minHeight: 46, paddingHorizontal: 14, justifyContent: "center", borderTopWidth: i ? 1 : 0, borderTopColor: "#F1F5F9", backgroundColor: f.category === c ? "#F1F5F9" : "#FFFFFF" }}
                >
                  <Txt size={15} weight={f.category === c ? "700" : "400"}>
                    {categoryLabel(c, a)}
                  </Txt>
                </Press>
              ))}
            </View>
          ) : null}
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
        <View style={{ gap: 6 }}>
          <Label>{a ? "صورة الإيصال (لو موجود)" : "Receipt photo (optional)"}</Label>
          {!shot && editing?.photo && !photoOff ? (
            <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              <Image source={{ uri: editing.photo }} style={{ width: 88, height: 88, borderRadius: 12, backgroundColor: "#F1F5F9" }} accessibilityLabel={a ? "صورة الإيصال" : "Receipt photo"} />
              <View style={{ flex: 1, gap: 8 }}>
                <Press
                  onPress={async () => {
                    const s2 = await takeShot("photo");
                    if (s2) setShot(s2);
                  }}
                  style={{ height: 40, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}
                >
                  <Txt size={14} weight="600">
                    {a ? "غيّر الصورة" : "Change photo"}
                  </Txt>
                </Press>
                <Press onPress={() => setPhotoOff(true)} style={{ height: 40, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
                  <Txt size={14} weight="600" color="#B91C1C">
                    {a ? "شيل الصورة" : "Remove"}
                  </Txt>
                </Press>
              </View>
            </View>
          ) : shot ? (
            <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              <Image source={{ uri: shot.uri }} style={{ width: 88, height: 88, borderRadius: 12, backgroundColor: "#F1F5F9" }} accessibilityLabel={a ? "صورة الإيصال" : "Receipt photo"} />
              <View style={{ flex: 1, gap: 8 }}>
                <Press onPress={async () => setShot((await takeShot("photo")) ?? shot)} style={{ height: 40, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
                  <Txt size={14} weight="600">
                    {a ? "صوّر تاني" : "Retake"}
                  </Txt>
                </Press>
                <Press onPress={() => setShot(null)} style={{ height: 40, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
                  <Txt size={14} weight="600" color="#B91C1C">
                    {a ? "شيل الصورة" : "Remove"}
                  </Txt>
                </Press>
              </View>
            </View>
          ) : (
            <Press
              onPress={async () => {
                const s2 = await takeShot("photo");
                if (s2) setShot(s2);
              }}
              style={{ height: 52, borderRadius: 14, borderWidth: 1, borderStyle: "dashed", borderColor: "#94A3B8", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}
            >
              <Icon name="camera" size={18} />
              <Txt size={15} weight="600">
                {a ? "صوّر الإيصال" : "Take a photo of the receipt"}
              </Txt>
            </Press>
          )}
          {editing?.photo && photoOff && !shot ? (
            <Press onPress={() => setPhotoOff(false)} style={{ alignSelf: "flex-start", paddingVertical: 6 }}>
              <Txt size={13} weight="600" color="#2563EB">
                {a ? "الصورة هتتشال لما تحفظ · رجّعها" : "The photo comes off when you save · Undo"}
              </Txt>
            </Press>
          ) : null}
        </View>
        {editing && rights.del ? (
          asking ? (
            <Card gap={10}>
              <Txt size={15} weight="700">
                {a ? `تمسح مصروف ${egp(amountOf(editing.form.amount), lang)}؟` : `Delete this ${egp(amountOf(editing.form.amount), lang)} expense?`}
              </Txt>
              <Txt size={13} color="#475569">
                {a ? "مش هيرجع تاني، والمسح بيتسجل باسمك." : "It can't be brought back, and the delete is recorded under your name."}
              </Txt>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Press onPress={() => setAsking(false)} disabled={deleting} style={{ flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                  <Txt size={15} weight="600">
                    {a ? "لا، سيبه" : "No, keep it"}
                  </Txt>
                </Press>
                <Press onPress={() => void remove()} disabled={deleting} accessibilityState={{ busy: deleting }} style={{ flex: 1, height: 48, borderRadius: 14, backgroundColor: "#DC2626", alignItems: "center", justifyContent: "center" }}>
                  {deleting ? (
                    <Spinner size={18} color="#FFFFFF" />
                  ) : (
                    <Txt size={15} weight="700" color="#FFFFFF">
                      {a ? "أيوه، امسحه" : "Yes, delete it"}
                    </Txt>
                  )}
                </Press>
              </View>
            </Card>
          ) : (
            <Press onPress={() => setAsking(true)} disabled={deleting || busy} style={{ height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
              <Txt size={15} weight="600" color="#B91C1C">
                {a ? "امسح المصروف" : "Delete this expense"}
              </Txt>
            </Press>
          )
        ) : null}
      </ScrollView>
      <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, gap: 8, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0" }}>
        {warn ? (
          <Txt size={14} weight="600" color="#B91C1C">
            {warn}
          </Txt>
        ) : null}
        {editing && !rights.edit ? null : (
        <Press disabled={busy} onPress={save} accessibilityLabel={editing ? (a ? "احفظ التعديل" : "Save the change") : a ? "احفظ المصروف" : "Save the expense"} style={{ height: 56, borderRadius: 18, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: busy ? 0.6 : 1 }}>
          {busy ? (
            <Spinner size={20} color="#FFFFFF" />
          ) : (
            <Txt size={16} weight="700" color="#FFFFFF">
              {editing ? (a ? "احفظ التعديل" : "Save the change") : a ? "احفظ المصروف" : "Save the expense"}
            </Txt>
          )}
        </Press>
        )}
      </View>
    </Sheet>
  );
}

/**
 * Fix or delete other income (owner, 2026-12-19): the reason, note, amount and how it came in.
 * Same website route and rules as an expense (finance.edit / finance.delete).
 */
function IncomeSheet({ editing, rights, onClose, onSaved }: { editing: IncomeFix; rights: { edit: boolean; del: boolean }; onClose: () => void; onSaved: () => void }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  const [f, setF] = useState<IncomeForm>(editing.form);
  const [listOpen, setListOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "delete">("");
  const [asking, setAsking] = useState(false);
  const [warn, setWarn] = useState("");
  const set = (p: Partial<IncomeForm>) => {
    setF((x) => ({ ...x, ...p }));
    setWarn("");
  };
  const refusal = (res: Parameters<typeof saveErrorText>[0]) =>
    !res.ok && res.kind === "refused" && typeof res.data.error === "string" && res.data.error.trim() ? oneLanguage(res.data.error.trim(), lang) : saveErrorText(res, lang);
  const save = async () => {
    if (busy) return;
    const out = incomeFixPatch(editing, f, lang);
    if ("problem" in out) return setWarn(out.problem);
    setBusy("save");
    const res = await callApi("/api/finance/ledger", updateBody(clinicId, editing.id, out.patch));
    setBusy("");
    if (!res.ok) return setWarn(refusal(res));
    say(a ? "الإيراد اتعدل" : "Income corrected");
    onSaved();
  };
  const remove = async () => {
    if (busy) return;
    setBusy("delete");
    setWarn("");
    const res = await callApi("/api/finance/ledger", deleteBody(clinicId, editing.id));
    setBusy("");
    if (!res.ok) {
      setAsking(false);
      return setWarn(refusal(res));
    }
    say(a ? "الإيراد اتمسح" : "Income deleted");
    onSaved();
  };
  const reasons = INCOME_LIST.includes(editing.form.category) || !editing.form.category ? INCOME_LIST : [...INCOME_LIST, editing.form.category];
  const methods: string[] = (INCOME_METHODS as readonly string[]).includes(editing.form.method) ? [...INCOME_METHODS] : [...INCOME_METHODS, editing.form.method];
  const shown = egp(amountOf(editing.form.amount), lang);
  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? "تعديل الإيراد" : "Fix this income"} sub={[shortDate(editing.date, today, lang), shown].join(" · ")} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 6 }}>
          <Label>{a ? "من إيه؟" : "From what?"}</Label>
          <Press
            onPress={() => setListOpen((o) => !o)}
            accessibilityState={{ expanded: listOpen }}
            style={{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: f.category ? "#111318" : "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", paddingHorizontal: 14, gap: 8 }}
          >
            <Txt size={15} weight="600" color={f.category ? "#0F172A" : "#94A3B8"} style={{ flex: 1 }}>
              {f.category ? categoryLabel(f.category, a) : a ? "اختار السبب…" : "Choose the reason…"}
            </Txt>
            <Txt size={14} color="#64748B">
              {listOpen ? "▴" : "▾"}
            </Txt>
          </Press>
          {listOpen ? (
            <View style={{ borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", overflow: "hidden" }}>
              {reasons.map((c, i) => (
                <Press
                  key={c}
                  onPress={() => {
                    set({ category: c });
                    setListOpen(false);
                  }}
                  accessibilityState={{ selected: f.category === c }}
                  style={{ minHeight: 46, paddingHorizontal: 14, justifyContent: "center", borderTopWidth: i ? 1 : 0, borderTopColor: "#F1F5F9", backgroundColor: f.category === c ? "#F1F5F9" : "#FFFFFF" }}
                >
                  <Txt size={15} weight={f.category === c ? "700" : "400"}>
                    {categoryLabel(c, a)}
                  </Txt>
                </Press>
              ))}
            </View>
          ) : null}
        </View>
        <Field a={a} label={a ? "ملاحظة (لو حابب)" : "Note (optional)"} value={f.note} onChange={(v) => set({ note: v })} max={200} />
        <View style={{ gap: 6 }}>
          <Label>{a ? "اتدفع إزاي" : "Came in by"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {methods.map((m) => (
              <Chip key={m} h={40} on={f.method === m} onPress={() => set({ method: m })} label={methodName(m, lang)} />
            ))}
          </View>
        </View>
        <Field a={a} label={a ? "المبلغ (جنيه)" : "Amount (EGP)"} value={f.amount} onChange={(v) => set({ amount: v })} keyboard="number-pad" max={10} />
        {rights.del ? (
          asking ? (
            <Card gap={10}>
              <Txt size={15} weight="700">
                {a ? `تمسح إيراد ${shown}؟` : `Delete this ${shown} income?`}
              </Txt>
              <Txt size={13} color="#475569">
                {a ? "مش هيرجع تاني، والمسح بيتسجل باسمك." : "It can't be brought back, and the delete is recorded under your name."}
              </Txt>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Press onPress={() => setAsking(false)} disabled={!!busy} style={{ flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                  <Txt size={15} weight="600">
                    {a ? "لا، سيبه" : "No, keep it"}
                  </Txt>
                </Press>
                <Press onPress={() => void remove()} disabled={!!busy} accessibilityState={{ busy: busy === "delete" }} style={{ flex: 1, height: 48, borderRadius: 14, backgroundColor: "#DC2626", alignItems: "center", justifyContent: "center" }}>
                  {busy === "delete" ? (
                    <Spinner size={18} color="#FFFFFF" />
                  ) : (
                    <Txt size={15} weight="700" color="#FFFFFF">
                      {a ? "أيوه، امسحه" : "Yes, delete it"}
                    </Txt>
                  )}
                </Press>
              </View>
            </Card>
          ) : (
            <Press onPress={() => setAsking(true)} disabled={!!busy} style={{ height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
              <Txt size={15} weight="600" color="#B91C1C">
                {a ? "امسح الإيراد" : "Delete this income"}
              </Txt>
            </Press>
          )
        ) : null}
      </ScrollView>
      <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, gap: 8, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0" }}>
        {warn ? (
          <Txt size={14} weight="600" color="#B91C1C">
            {warn}
          </Txt>
        ) : null}
        {rights.edit ? (
          <Press disabled={!!busy} onPress={() => void save()} accessibilityLabel={a ? "احفظ التعديل" : "Save the change"} style={{ height: 56, borderRadius: 18, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: busy ? 0.6 : 1 }}>
            {busy === "save" ? (
              <Spinner size={20} color="#FFFFFF" />
            ) : (
              <Txt size={16} weight="700" color="#FFFFFF">
                {a ? "احفظ التعديل" : "Save the change"}
              </Txt>
            )}
          </Press>
        ) : null}
      </View>
    </Sheet>
  );
}

function CloseSheet({ branchId, date, expected, onClose, onClosed }: { branchId: string; date: string; expected: number; onClose: () => void; onClosed: () => void }) {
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
    const res = await callApi<{ alertSent?: boolean; error?: string }>("/api/finance/day-close", closeBody(clinicId, date, counted, expected, reason, typed.trim() ? null : notes, branchId));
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
