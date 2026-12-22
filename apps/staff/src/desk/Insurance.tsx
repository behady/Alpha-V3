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

import { callApi } from "~/data/api";
import { usePatientBook } from "~/data/PatientBook";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useClinicSchedule, useDeskTeam } from "~/data/useDeskCalendar";
import { columnsFor } from "~/logic/desk/calendar";
import { useDeskClaims } from "~/data/useDeskClaims";
import { INS_TABS, insCounts, insRows, monthLine, sendGroups, sentPatchBody, type InsTab, type SendGroup } from "~/logic/desk/insurance";
import { shadow } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { ApprovalScan } from "./ApprovalScan";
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
  const groups = sendGroups(claims, payers, today, lang);
  const canSend = holdsPermission(role, permissions, "insurance.send");
  const canScan = holdsPermission(role, permissions, "patients.edit");
  const [scanning, setScanning] = useState(false);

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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt m size={22} weight="700">
              {a ? "التأمين" : "Insurance"}
            </Txt>
            <Txt size={13} color="#64748B">
              {line || (a ? "موافقات شركات التأمين" : "The insurers' approvals")}
            </Txt>
          </View>
          {canScan ? (
            <Press accessibilityLabel={a ? "موافقة جديدة" : "New approval"} onPress={() => setScanning(true)} style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="plus" size={16} />
              <Txt size={14} weight="600">
                {a ? "موافقة" : "Approval"}
              </Txt>
            </Press>
          ) : null}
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

        {ready && tab === "month" && canSend ? groups.map((g) => <SendCard key={g.payerId} g={g} />) : null}

        {!ready ? (
          <View style={{ padding: 24, alignItems: "center" }}>
            <Spinner size={22} />
          </View>
        ) : rows.length ? (
          rows.map((r) => (
            <Press key={r.id} accessibilityLabel={`${r.name} · ${r.company}`} onPress={() => {
              if (!r.patientId) return;
              book.open();
              setMode("ins");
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
              ? "نصيب المريض بيتحصّل من ملفه (التأمين). ملف الإكسل للشركة على الموقع."
              : "Take a patient's share from their file (Insurance tab). The company's Excel sheet is on the website."}
          </Txt>
        </View>
      </ScrollView>
      {scanning ? (
        <ApprovalScan
          payers={payers}
          onClose={() => setScanning(false)}
          onSaved={(pid) => {
            setScanning(false);
            if (pid) {
              setMode("ins");
              setOpenId(pid);
            }
          }}
        />
      ) : null}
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

/** One insurer's finished month: tap, then confirm, and every approval in it is marked as sent. */
function SendCard({ g }: { g: SendGroup }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = g.ids.length;
  const send = async () => {
    setBusy(true);
    let failed = 0;
    // One after another, as the website does: a failure halfway leaves a clear line.
    for (const id of g.ids) {
      const res = await callApi("/api/insurance/claims", sentPatchBody(clinicId, id), "PATCH");
      if (!res.ok) failed += 1;
    }
    setBusy(false);
    setAsking(false);
    say(failed ? (a ? `${failed} ما اتعلّمتش. جرّب تاني.` : `${failed} not marked. Try again.`) : a ? `اتعلّم ${n} إنها اتبعتت` : `${n} marked as sent`);
  };
  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap: 10 }, shadow.card]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt size={16} weight="700">
            {g.company}
          </Txt>
          <Txt size={13} color="#64748B">
            {a ? `${n} موافقة خلصت · ${g.totalText}` : `${n} finished · ${g.totalText}`}
          </Txt>
        </View>
      </View>
      {asking ? (
        <View style={{ gap: 8 }}>
          <Txt size={14} weight="600">
            {a ? `بعتّ شيت الشهر لـ ${g.company}؟ هنعلّم الـ ${n} إنها اتبعتت.` : `Sent this month's sheet to ${g.company}? All ${n} will be marked as sent.`}
          </Txt>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Press disabled={busy} onPress={() => setAsking(false)} style={{ flex: 1, height: 46, borderRadius: 23, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
              <Txt size={14} weight="600">
                {a ? "لأ" : "Not yet"}
              </Txt>
            </Press>
            <Press disabled={busy} onPress={send} style={{ flex: 2, height: 46, borderRadius: 23, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: busy ? 0.6 : 1 }}>
              {busy ? (
                <Spinner size={18} color="#FFFFFF" />
              ) : (
                <Txt size={14} weight="700" color="#FFFFFF">
                  {a ? "أيوه، اتبعتت" : "Yes, it's sent"}
                </Txt>
              )}
            </Press>
          </View>
        </View>
      ) : (
        <Press onPress={() => setAsking(true)} style={{ height: 46, borderRadius: 23, backgroundColor: "#F1F5F9", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon name="tick" size={16} />
          <Txt size={14} weight="600">
            {a ? "علّم الشهر إنه اتبعت" : "Mark the month as sent"}
          </Txt>
        </Press>
      )}
    </View>
  );
}
