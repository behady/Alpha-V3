/**
 * The desk's Insurance page (desk part 9b), read-only: the open approvals and this month's finished
 * ones, with the company, the approval number, the services and the patient's share. A row opens the
 * patient's card. New approvals (read from the paper), collecting the share and the month's sheet
 * are done on the website for now — the page says so.
 * Prototype: apps/staff/design/desk-prototype/Insurance.dc.html (its scan and sheet parts wait).
 */
import { holdsPermission } from "@/lib/permissions";
import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePatientBook } from "~/data/PatientBook";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useClinicSchedule, useDeskTeam } from "~/data/useDeskCalendar";
import { columnsFor } from "~/logic/desk/calendar";
import { useDeskClaims } from "~/data/useDeskClaims";
import { INS_TABS, insCounts, insRows, monthLine, type InsTab } from "~/logic/desk/insurance";
import { shadow } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { Txt } from "~/ui/Txt";

import { BookingSheet, type BookingOpen } from "./BookingSheet";
import { PatientSheet, type PatientMode } from "./Patients";

export function Insurance() {
  const { lang, role, permissions } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { now, today } = useClock();
  const team = useDeskTeam();
  const schedule = useClinicSchedule();
  const day = useDay(today);
  const columns = useMemo(() => columnsFor(team, day.rows, lang), [team, day.rows, lang]);
  const [mode, setMode] = useState<PatientMode>("card");
  const [booking, setBooking] = useState<BookingOpen | null>(null);
  const book = usePatientBook();
  const { ready, claims, payers } = useDeskClaims(`${today.slice(0, 7)}-01`);
  const [tab, setTab] = useState<InsTab>("open");
  const [openId, setOpenId] = useState("");
  const counts = insCounts(claims, today);
  const rows = insRows(claims, payers, tab, today, lang);
  const meta = INS_TABS.find((t) => t.id === tab)!;
  const line = monthLine(claims, today, lang);

  if (!holdsPermission(role, permissions, "access.finance")) {
    return (
      <View style={{ flex: 1, backgroundColor: "#F5F6F8", padding: 24, paddingTop: Math.max(40, insets.top + 24) }}>
        <Txt size={15} color="#475569" center>
          {a ? "صفحة التأمين محتاجة صلاحية «الحسابات». اطلبها من صاحب العيادة." : "The Insurance page needs the Finance permission. Ask the clinic owner."}
        </Txt>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView contentContainerStyle={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, paddingBottom: 120 + insets.bottom, gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Txt m size={22} weight="700">
            {a ? "التأمين" : "Insurance"}
          </Txt>
          <Txt size={13} color="#64748B">
            {line || (a ? "موافقات شركات التأمين" : "The insurers' approvals")}
          </Txt>
        </View>

        <View style={{ flexDirection: "row", gap: 8 }}>
          {INS_TABS.map((t) => {
            const on = t.id === tab;
            return (
              <Press
                key={t.id}
                onPress={() => setTab(t.id)}
                accessibilityState={{ selected: on }}
                style={{ flex: 1, height: 44, borderRadius: 22, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}
              >
                <Txt size={14} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                  {a ? t.ar : t.en}
                </Txt>
                <Txt size={12} color={on ? "#FFFFFF" : "#0F172A"} style={{ opacity: 0.65 }}>
                  {String(counts[t.id])}
                </Txt>
              </Press>
            );
          })}
        </View>

        {!ready ? (
          <View style={{ padding: 24, alignItems: "center" }}>
            <Spinner size={22} />
          </View>
        ) : rows.length ? (
          rows.map((r) => (
            <Press key={r.id} accessibilityLabel={`${r.name} · ${r.company}`} onPress={() => {
              if (!r.patientId) return;
              book.open();
              setMode("card");
              setOpenId(r.patientId);
            }} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap: 6 }, shadow.card]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Txt size={16} weight="700" numberOfLines={1} style={{ flex: 1 }}>
                  {r.name}
                </Txt>
                <View style={{ paddingHorizontal: 10, height: 26, borderRadius: 13, backgroundColor: "#EEF2FF", justifyContent: "center" }}>
                  <Txt size={12} weight="700" color="#3730A3">
                    {r.company}
                  </Txt>
                </View>
              </View>
              <Txt size={14} color="#334155" numberOfLines={2}>
                {r.line}
              </Txt>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <Txt size={13} color="#64748B">
                  {r.when}
                </Txt>
                <Txt size={13} weight="700">
                  {r.amount}
                </Txt>
                {r.sent ? (
                  <Txt size={12} weight="700" color="#166534">
                    {a ? "اتبعتت ✓" : "Sent ✓"}
                  </Txt>
                ) : null}
              </View>
              {r.share ? (
                <Txt size={13} weight="600" color="#B45309">
                  {r.share}
                </Txt>
              ) : null}
            </Press>
          ))
        ) : (
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 24, alignItems: "center" }, shadow.card]}>
            <Txt size={15} color="#64748B" center>
              {a ? meta.emptyAr : meta.emptyEn}
            </Txt>
          </View>
        )}

        <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", padding: 14, borderRadius: 16, backgroundColor: "#F1F5F9" }}>
          <Icon name="info" size={18} color="#475569" />
          <Txt size={13} color="#475569" style={{ flex: 1 }}>
            {a
              ? "تسجيل موافقة جديدة من الورقة، وتحصيل نصيب المريض، وشيت الشهر للشركة — على الموقع دلوقتي."
              : "Saving a new approval from its paper, taking the patient's share and the month's sheet for the company are on the website for now."}
          </Txt>
        </View>
      </ScrollView>
      {openId ? (
        <PatientSheet
          id={openId}
          mode={mode}
          fresh={(() => {
            const r = rows.find((x) => x.patientId === openId);
            return r ? { id: openId, name: r.name, phone: "", fileId: "" } : null;
          })()}
          today={today}
          owes={null}
          payerName={(id) => payers.find((p) => p.id === id)?.name || id}
          onMode={setMode}
          onClose={() => setOpenId("")}
          onBook={() => {
            setBooking({ mode: "new", column: columns[0]?.id ?? "", date: today, time: null, patientId: openId });
            setOpenId("");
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
          nowMin={new Date(now).getHours() * 60 + new Date(now).getMinutes()}
          onClose={() => setBooking(null)}
          onSaved={() => setBooking(null)}
        />
      ) : null}
    </View>
  );
}
