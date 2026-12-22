/**
 * The desk's Lab page (desk part 9): the desk's half of the lab work. Three tabs —
 *   - To send: the dentists' orders; pick the lab and the due date, and it goes (`update` + `advance`);
 *   - At the lab: late first; Call the lab, Mark back at the clinic (or back for a try-in);
 *   - Back: Book the fitting, Mark fitted, or send it back to the lab.
 * Every move goes through `/api/lab/cases`, as the website's lab board sends it. The full case window
 * (price, how it travels, the printed order, remakes) stays on the website.
 * Prototype: apps/staff/design/desk-prototype/Lab.dc.html.
 */
import { holdsPermission } from "@/lib/permissions";
import type { DentalLab } from "@/lib/dentalLabs";
import type { LabCase } from "@/lib/labCases";
import { useMemo, useState } from "react";
import { Linking, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useClinicSchedule, useDeskTeam } from "~/data/useDeskCalendar";
import { useClinicLabs, useOpenLabCases } from "~/data/useLab";
import { useToothNumbering } from "~/data/usePatientNotes";
import { saveErrorText } from "~/logic/api";
import { columnsFor } from "~/logic/desk/calendar";
import { advanceBody, advanceToast, defaultDue, deskCases, headLine, LAB_TABS, labCounts, labNumber, sendBodies, type DeskCase, type LabTab } from "~/logic/desk/lab";
import { dayShort } from "~/logic/format";
import { labErrorText } from "~/logic/lab";
import { shadow } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { BookingSheet, Card, Chip, Label, type BookingOpen } from "./BookingSheet";
import { Sheet, SheetHead } from "./Patients";

/** A refused move in plain words: the lab route's own codes first, else the usual save error. */
function refusal(res: Parameters<typeof saveErrorText>[0], lang: "en" | "ar"): string {
  const data = res.ok ? null : res.data;
  const code = data && typeof data === "object" ? String((data as Record<string, unknown>).code || "") : "";
  return (code && labErrorText(code, lang)) || saveErrorText(res, lang);
}

export function Lab() {
  const { session, lang, role, permissions } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { now, today } = useClock();
  const numbering = useToothNumbering();
  const can = (p: string) => holdsPermission(role, permissions, p);
  const cases = useOpenLabCases(can("access.lab"));
  const labs = useClinicLabs();
  const team = useDeskTeam();
  const schedule = useClinicSchedule();
  const day = useDay(today);
  const columns = useMemo(() => columnsFor(team, day.rows, lang), [team, day.rows, lang]);
  const [tab, setTab] = useState<LabTab>("at");
  const [sending, setSending] = useState<LabCase | null>(null);
  const [busy, setBusy] = useState("");
  const [booking, setBooking] = useState<BookingOpen | null>(null);

  const ctx = { numbering, lang, today };
  const counts = labCounts(cases, today);
  const rows = deskCases(cases, tab, ctx);
  const meta = LAB_TABS.find((t) => t.id === tab)!;
  const isWeb = Platform.OS === "web";

  const move = async (r: DeskCase, next: "back" | "tryin_back" | "fitted" | "returned_to_lab") => {
    if (busy) return;
    setBusy(r.id + next);
    const res = await callApi("/api/lab/cases", advanceBody(clinicId, r.id, next, today));
    setBusy("");
    if (!res.ok) say(refusal(res, lang));
    else say(advanceToast(next, r.name, lang));
  };

  const callLab = (r: DeskCase) => {
    const c = cases.find((x) => x.id === r.id);
    const number = c ? labNumber(labs, c) : "";
    if (!number) {
      say(a ? "مفيش رقم للمعمل ده. ضيفه من الموقع: الإعدادات ← المعامل." : "No number for this lab. Add it on the website: Settings → Labs.");
      return;
    }
    Linking.openURL(`tel:${number.replace(/[^\d+]/g, "")}`).catch(() => say(a ? "الموبايل ده مش بيعمل مكالمات" : "This device cannot make calls"));
  };

  if (!can("access.lab")) {
    return (
      <View style={{ flex: 1, backgroundColor: "#F5F6F8", padding: 24, paddingTop: Math.max(40, insets.top + 24) }}>
        <Txt size={15} color="#475569" center>
          {a ? "صفحة المعمل محتاجة صلاحية «المعمل». اطلبها من صاحب العيادة." : "The Lab page needs the Lab permission. Ask the clinic owner."}
        </Txt>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView contentContainerStyle={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, paddingBottom: 120 + insets.bottom, gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Txt m size={22} weight="700">
            {a ? "المعمل" : "Lab"}
          </Txt>
          <Txt size={13} color={counts.late ? "#B91C1C" : "#64748B"}>
            {headLine(counts, lang)}
          </Txt>
        </View>

        <View style={{ flexDirection: "row", gap: 8 }}>
          {LAB_TABS.map((t) => {
            const on = t.id === tab;
            const n = counts[t.id];
            const warn = t.id === "at" && counts.late > 0;
            return (
              <Press
                key={t.id}
                onPress={() => setTab(t.id)}
                accessibilityState={{ selected: on }}
                style={{ flex: 1, height: 44, borderRadius: 22, borderWidth: 1, borderColor: on ? "#111318" : warn ? "#FECACA" : "#E2E8F0", backgroundColor: on ? "#111318" : warn ? "#FEF2F2" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}
              >
                <Txt size={14} weight="600" color={on ? "#FFFFFF" : warn ? "#991B1B" : "#0F172A"}>
                  {a ? t.ar : t.en}
                </Txt>
                <Txt size={12} color={on ? "#FFFFFF" : "#0F172A"} style={{ opacity: 0.65 }}>
                  {String(n)}
                </Txt>
              </Press>
            );
          })}
        </View>

        {rows.length ? (
          rows.map((r) => (
            <View key={r.id} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap: 12, borderWidth: r.late ? 1 : 0, borderColor: "#FECACA" }, shadow.card]}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: r.late ? "#FEE2E2" : tab === "back" ? "#DCFCE7" : "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
                  <Icon name="flask" size={18} color={r.late ? "#B91C1C" : tab === "back" ? "#166534" : "#92400E"} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Txt size={16} weight="700" numberOfLines={1}>
                    {r.title}
                  </Txt>
                  <Txt size={13} color="#475569" numberOfLines={2}>
                    {r.sub}
                  </Txt>
                  <Txt size={13} weight="700" color={r.whenInk}>
                    {r.when}
                  </Txt>
                </View>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {tab === "send" ? (
                  <Pill dark label={a ? "ابعت للمعمل" : "Send to the lab"} onPress={() => setSending(cases.find((c) => c.id === r.id) ?? null)} />
                ) : tab === "at" ? (
                  <>
                    {r.tryIn ? <Pill dark label={busy === r.id + "tryin_back" ? "…" : a ? "رجعت للتجربة" : "Back for try-in"} onPress={() => move(r, "tryin_back")} /> : null}
                    <Pill dark={!r.tryIn} label={busy === r.id + "back" ? "…" : a ? "رجعت العيادة" : "Mark back at clinic"} onPress={() => move(r, "back")} />
                    {!isWeb ? <Pill label={a ? "كلّم المعمل" : "Call the lab"} onPress={() => callLab(r)} /> : null}
                  </>
                ) : (
                  <>
                    {can("appointments.add") && r.patientId ? <Pill dark label={a ? "احجز التركيب" : "Book the fitting"} onPress={() => setBooking({ mode: "new", column: columns[0]?.id ?? "", date: today, time: null, patientId: r.patientId })} /> : null}
                    {r.status === "back" ? <Pill label={busy === r.id + "fitted" ? "…" : a ? "اتركّبت" : "Mark fitted"} onPress={() => move(r, "fitted")} /> : null}
                    <Pill label={busy === r.id + "returned_to_lab" ? "…" : a ? "رجّعها للمعمل" : "Back to the lab"} onPress={() => move(r, "returned_to_lab")} />
                  </>
                )}
              </View>
            </View>
          ))
        ) : (
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 24, alignItems: "center" }, shadow.card]}>
            <Txt size={15} color="#64748B" center>
              {a ? meta.emptyAr : meta.emptyEn}
            </Txt>
          </View>
        )}
      </ScrollView>

      {sending ? <SendSheet c={sending} labs={labs} today={today} onClose={() => setSending(null)} /> : null}
      {booking ? (
        <BookingSheet
          open={booking}
          columns={columns}
          team={team}
          schedule={schedule}
          today={today}
          nowMin={new Date(now).getHours() * 60 + new Date(now).getMinutes()}
          onClose={() => setBooking(null)}
          onSaved={() => setBooking(null)}
        />
      ) : null}
    </View>
  );
}

function SendSheet({ c, labs, today, onClose }: { c: LabCase; labs: DentalLab[]; today: string; onClose: () => void }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const numbering = useToothNumbering();
  const [lab, setLab] = useState<DentalLab | null>(labs.find((l) => l.id === c.labId) ?? (labs.length === 1 ? labs[0] : null));
  const [due, setDue] = useState<string>(defaultDue(lab, today));
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const row = deskCases([c], "send", { numbering, lang, today })[0];
  const choices = [3, 5, 7, 10, 14].map((n) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  });

  const send = async () => {
    if (busy) return;
    if (!lab) {
      setWarn(a ? "اختار المعمل." : "Pick the lab.");
      return;
    }
    setBusy(true);
    const [update, advance] = sendBodies(clinicId, c, lab, due, today);
    const first = await callApi("/api/lab/cases", update);
    const second = first.ok ? await callApi("/api/lab/cases", advance) : first;
    setBusy(false);
    if (!second.ok) {
      setWarn(refusal(second, lang));
      return;
    }
    say(advanceToast("at_lab", c.patientName || c.code, lang));
    onClose();
  };

  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? "ابعت للمعمل" : "Send to the lab"} sub={row ? row.title : c.code} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {row ? (
          <Txt size={14} color="#475569">
            {row.sub}
          </Txt>
        ) : null}
        <Card>
          <Label>{a ? "المعمل" : "Lab"}</Label>
          {labs.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {labs.map((l) => (
                <Chip
                  key={l.id}
                  h={44}
                  on={lab?.id === l.id}
                  onPress={() => {
                    setLab(l);
                    setDue(defaultDue(l, today));
                    setWarn("");
                  }}
                  label={l.name}
                />
              ))}
            </View>
          ) : (
            <Txt size={14} color="#B45309">
              {a ? "مفيش معامل متسجلة. ضيفها من الموقع: الإعدادات ← المعامل." : "No labs saved yet. Add them on the website: Settings → Labs."}
            </Txt>
          )}
        </Card>
        <Card>
          <Label>{a ? "ترجع امتى" : "Due back"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {(choices.includes(due) ? choices : [due, ...choices]).map((d) => (
              <Chip key={d} h={44} on={due === d} onPress={() => setDue(d)} label={dayShort(d, lang)} />
            ))}
          </View>
        </Card>
        {warn ? (
          <Txt size={14} color="#B91C1C" weight="600">
            {warn}
          </Txt>
        ) : null}
        <Press accessibilityLabel={a ? "ابعت" : "Send"} onPress={send} style={{ height: 56, borderRadius: 18, backgroundColor: lab ? "#111318" : "#94A3B8", alignItems: "center", justifyContent: "center" }}>
          {busy ? (
            <Spinner size={20} color="#FFFFFF" />
          ) : (
            <Txt size={16} weight="700" color="#FFFFFF">
              {lab ? (a ? `ابعت لـ ${lab.name}` : `Send to ${lab.name}`) : a ? "اختار المعمل الأول" : "Pick the lab first"}
            </Txt>
          )}
        </Press>
      </ScrollView>
    </Sheet>
  );
}

function Pill({ label, onPress, dark }: { label: string; onPress: () => void; dark?: boolean }) {
  return (
    <Press accessibilityLabel={label} onPress={onPress} style={{ height: 42, paddingHorizontal: 14, borderRadius: 21, borderWidth: dark ? 0 : 1, borderColor: "#E2E8F0", backgroundColor: dark ? "#111318" : "#FFFFFF", justifyContent: "center" }}>
      <Txt size={14} weight="600" color={dark ? "#FFFFFF" : "#0F172A"}>
        {label}
      </Txt>
    </Press>
  );
}
