/**
 * Start a braces case for one patient: the website's own form, on the phone. Nothing is charged
 * here — it writes the agreed plan (total, down payment, monthly instalments); payments are taken
 * afterwards, as on the website.
 */
import { holdsPermission } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { startOrthoCase, useOrthoDoctors } from "~/data/ortho";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { refreshPatientMoney } from "~/data/usePatientMoney";
import { saveErrorText } from "~/logic/api";
import { dayHeader } from "~/logic/format";
import { cleanMoney, newOrthoStart, orthoRefusalText, orthoStartBody, orthoStartPreview, orthoStartProblem, type OrthoStart as Form } from "~/logic/orthoStart";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";
import { CalendarSheet } from "~/ui/CalendarSheet";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { procCard } from "~/ui/proc/TeethCard";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;

export function OrthoStart({ patientId, name }: { patientId: string; name: string }) {
  const { session, lang, uid, role, permissions, orthoOn } = useSession();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { today } = useClock();
  const doctors = useOrthoDoctors();
  // The form waits for the team once, so "me" can be chosen for a dentist starting their own case.
  const [typed, setTyped] = useState<Form | null>(null);
  const [calendar, setCalendar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (session.phase !== "in") return null;
  const ar = lang === "ar";
  const clinicId = session.clinicId;
  const back = () => (router.canGoBack() ? router.back() : router.replace("/patients"));
  const mayStart = holdsPermission(role, permissions, "finance.add");
  const form = typed ?? newOrthoStart(today, doctors ?? [], uid ?? "");
  const set = (patch: Partial<Form>) => {
    setError("");
    setTyped({ ...form, ...patch });
  };
  const problem = orthoStartProblem(form, lang);
  const preview = orthoStartPreview(form, today, lang);
  const months = Number(form.months) || 0;

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setError("");
    const res = await startOrthoCase(orthoStartBody(form, { clinicId, patientId }));
    if (!res.ok) {
      setBusy(false);
      const said = res.kind === "refused" ? orthoRefusalText(res.data.error, lang) : "";
      return setError(said || saveErrorText(res, lang));
    }
    refreshPatientMoney();
    say(ar ? "حالة التقويم بدأت" : "Ortho case started");
    back();
  };

  const input = { height: 52, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 14, paddingHorizontal: 16, fontSize: 17, color: "#0F172A", fontFamily: fonts.bodySemi, textAlign: ar ? "right" : "left", backgroundColor: "#FFFFFF" } as const;
  const label = (text: string, hint?: string) => (
    <View style={{ gap: 2 }}>
      <Txt size={13} weight="600" color="#475569">
        {text}
      </Txt>
      {hint ? (
        <Txt size={12} color="#64748B">
          {hint}
        </Txt>
      ) : null}
    </View>
  );
  const moneyBox = (text: string, hint: string, value: string, onChange: (v: string) => void, placeholder: string) => (
    <View style={{ gap: 8 }}>
      {label(text, hint)}
      <TextInput value={value} onChangeText={(v) => onChange(cleanMoney(v))} keyboardType="decimal-pad" inputMode="decimal" placeholder={placeholder} placeholderTextColor="#94A3B8" accessibilityLabel={text} style={[input, noOutline]} />
    </View>
  );
  const stepper = (text: string, hint: string, value: number, min: number, max: number, onChange: (n: number) => void) => {
    const round = (enabled: boolean) => ({ width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", opacity: enabled ? 1 : 0.4 }) as const;
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>{label(text, hint)}</View>
        <Press onPress={() => onChange(Math.max(min, value - 1))} disabled={value <= min} accessibilityLabel={`${text} −`} style={round(value > min)}>
          <Txt size={22} weight="600">
            −
          </Txt>
        </Press>
        <Txt m size={20} weight="700" style={{ minWidth: 32, textAlign: "center" }}>
          {String(value)}
        </Txt>
        <Press onPress={() => onChange(Math.min(max, value + 1))} disabled={value >= max} accessibilityLabel={`${text} +`} style={round(value < max)}>
          <Txt size={22} weight="600">
            +
          </Txt>
        </Press>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "web" ? undefined : "padding"} style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <View style={{ paddingTop: insets.top + 24, paddingHorizontal: 16, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Press onPress={back} accessibilityLabel={t("file.back", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }}>
          <Icon name={ar ? "chevronRight" : "chevronLeft"} size={20} width={2.4} />
        </Press>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt m size={20} weight="700" numberOfLines={1}>
            {ar ? "بداية حالة تقويم" : "Start an ortho case"}
          </Txt>
          <Txt size={13} color="#64748B" numberOfLines={1}>
            {name}
          </Txt>
        </View>
      </View>
      {!mayStart || !orthoOn ? (
        <View style={{ padding: 24 }}>
          <Txt color="#475569" center lh={1.5}>
            {!orthoOn ? (ar ? "خطط التقويم مش متفعّلة للعيادة دي." : "Ortho plans are not switched on for this clinic.") : ar ? "بداية حالة تقويم محتاجة صلاحية إضافة مدفوعات. اطلبها من المالك." : "Starting an ortho case needs permission to add payments. Ask the owner."}
          </Txt>
        </View>
      ) : (
        <>
          <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
            <View style={[procCard, { padding: 16, gap: 16 }]}>
              {moneyBox(ar ? "إجمالي الحالة · جنيه" : "Total for the case · EGP", "", form.total, (v) => set({ total: v }), "30000")}
              {moneyBox(ar ? "المقدم · جنيه" : "Down payment · EGP", ar ? "مستحق يوم البداية، وممكن يتدفع قبلها" : "Due on the start day; it can be taken earlier", form.down, (v) => set({ down: v }), "0")}
              {stepper(ar ? "عدد الشهور" : "Months", ar ? "من 1 لـ 60" : "1 to 60", months, 1, 60, (n) => set({ months: String(n) }))}
              {stepper(ar ? "يوم القسط في الشهر" : "Instalment day of the month", ar ? "من 1 لـ 28" : "1 to 28", form.dueDay, 1, 28, (n) => set({ dueDay: n }))}
              <View style={{ gap: 8 }}>
                {label(ar ? "تاريخ البداية" : "Start date", ar ? "ممكن يبقى يوم جاي" : "It can be a later day")}
                <Press onPress={() => setCalendar(true)} accessibilityLabel={ar ? "غيّر تاريخ البداية" : "Change the start date"} style={{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Icon name="calendar" size={18} color="#475569" />
                  <Txt weight="600" style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>
                    {form.startDate === today ? `${ar ? "النهارده" : "Today"} · ${dayHeader(form.startDate, lang)}` : `${dayHeader(form.startDate, lang)} ${form.startDate.slice(0, 4)}`}
                  </Txt>
                </Press>
              </View>
            </View>

            <View style={[procCard, { padding: 16, gap: 12 }]}>
              <Txt m size={18} weight="700">
                {ar ? "أخصائي التقويم" : "Orthodontist"}
              </Txt>
              {doctors === null ? <Txt color="#64748B">{ar ? "بنحمّل الفريق…" : "Loading the team…"}</Txt> : null}
              {doctors && !doctors.length ? <Txt color="#64748B">{ar ? "مفيش دكاترة في قائمة الفريق." : "No dentists on the team list."}</Txt> : null}
              {(doctors ?? []).map((d) => {
                const on = d.id === form.doctorId;
                return (
                  <Press key={d.id} onPress={() => set({ doctorId: d.id })} accessibilityState={{ selected: on }} style={{ minHeight: 52, paddingHorizontal: 12, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#FEF9C3" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? "#111318" : "#CBD5E1", alignItems: "center", justifyContent: "center" }}>{on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: "#111318" }} /> : null}</View>
                    <Txt weight="600" style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>
                      {d.name || d.id}
                    </Txt>
                  </Press>
                );
              })}
            </View>

            <View style={[procCard, { padding: 16, gap: 12 }]}>
              <Press onPress={() => set({ paidBefore: !form.paidBefore })} accessibilityRole="checkbox" accessibilityState={{ checked: form.paidBefore }} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 }}>
                <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: form.paidBefore ? "#111318" : "#CBD5E1", backgroundColor: form.paidBefore ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>{form.paidBefore ? <Icon name="tick" size={16} width={3} color="#FFFFFF" /> : null}</View>
                <Txt weight="600" lh={1.4} style={{ flex: 1, minWidth: 0 }}>
                  {ar ? "المريض دفع جزء قبل كده (قبل ما الحالة تتسجّل هنا)" : "The patient already paid some before (before the case was entered here)"}
                </Txt>
              </Press>
              {form.paidBefore ? moneyBox(ar ? "المدفوع قبل كده · جنيه" : "Already paid before · EGP", ar ? "مش هيتسجّل كدفعة النهارده" : "Not recorded as a payment today", form.opening, (v) => set({ opening: v }), "0") : null}
            </View>

            {preview ? (
              <View style={[procCard, { padding: 16, gap: 8 }]}>
                <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                  <Txt m size={18} weight="700">
                    {ar ? "الجدول قبل الحفظ" : "The table before saving"}
                  </Txt>
                  <Txt size={13} weight="600" color="#475569">
                    {ar ? "الباقي" : "Remaining"} · {preview.remaining}
                  </Txt>
                </View>
                {preview.rows.map((r) => (
                  <View key={r.label} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Txt weight="600">{r.label}</Txt>
                      <Txt size={13} color="#64748B">
                        {r.day}
                        {r.paid ? (ar ? " · مدفوع قبل كده" : " · paid before") : ""}
                      </Txt>
                    </View>
                    <Txt m weight="700">{r.amount}</Txt>
                  </View>
                ))}
                {preview.more ? (
                  <Txt size={13} color="#64748B" lh={1.4} style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
                    {preview.more}
                  </Txt>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
          <View style={{ paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16 + insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#EEF2F6", gap: 8 }}>
            {error || (problem && form.total.trim() !== "") ? (
              <Txt size={14} weight="600" color={error ? "#B91C1C" : "#475569"} lh={1.4}>
                {error || problem}
              </Txt>
            ) : null}
            <Press onPress={() => void save()} disabled={!!problem || busy} style={{ height: 56, borderRadius: 16, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center", opacity: !problem && !busy ? 1 : 0.45 }}>
              <Txt weight="700" color="#422006">
                {busy ? (ar ? "بيحفظ…" : "Saving…") : ar ? "ابدأ الحالة" : "Start the case"}
              </Txt>
            </Press>
            <Txt size={13} color="#64748B" center>
              {ar ? "مفيش فلوس بتتسجّل دلوقتي — دي الخطة بس." : "No money is recorded now — this is the plan only."}
            </Txt>
          </View>
        </>
      )}
      <CalendarSheet
        open={calendar}
        today={today}
        value={form.startDate}
        onPick={(ymd) => {
          set({ startDate: ymd });
          setCalendar(false);
        }}
        onClose={() => setCalendar(false)}
      />
    </KeyboardAvoidingView>
  );
}
