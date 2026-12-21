/**
 * To-do — the desk app's first page, design/desk-prototype/Main.dc.html: the day's date and who is
 * at the desk, the progress line, the "Now" strip, the live waiting room, then the day as a
 * timeline: who is in the clinic now, the red "Now" line, and every booking and desk note still to
 * come. Finished visits fold under "Earlier today".
 *
 * Buttons (part 2): Arrived / Mark confirmed and Call under a booking not here yet, saved through
 * the website's /api/appointments/status; "Call now" on a call note dials and asks how the call
 * went, saved through /api/call-reminders. Take payment, Next visit and Remind the dentist come
 * with later parts.
 */
import { pickPatientPhone } from "@/lib/patientPhone";
import { doc, getDoc } from "firebase/firestore";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { db } from "~/data/firebase";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useClinicSchedule, useDeskTeam } from "~/data/useDeskCalendar";
import { useOpenNotes } from "~/data/useMyNotes";
import { remindDentist, useNudgeStatus } from "~/data/useNudge";
import { useStaffRow } from "~/data/useStaffRow";
import { saveErrorText } from "~/logic/api";
import { answerBody, answerLabel, answerToast, CALL_ANSWERS, dialable, mainLabel, statusBody, statusToast, type CallAnswer } from "~/logic/desk/actions";
import { nudgeButton } from "~/logic/desk/nudge";
import { time12 } from "~/logic/format";
import { dueNotes } from "~/logic/notes";
import { columnsFor } from "~/logic/desk/calendar";
import { todoDate, todoView, type BookingItem, type NowCard, type TaskItem } from "~/logic/desk/todo";
import { roleLabel } from "~/logic/strings";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

import { BookingSheet, type BookingOpen } from "./BookingSheet";
import { PathIcon } from "./PathIcon";
import { WaitingRoom } from "./WaitingRoom";

const IC = {
  wait: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2",
  call: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
};

/** Lines up with the cards, past the 64-wide time column, on whichever side the language starts. */
function Indented({ children }: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: "row" }}>
      <View style={{ width: 64 }} />
      {children}
    </View>
  );
}

function TimeCol({ t, ap }: { t: string; ap: string }) {
  return (
    <View style={{ width: 52, alignItems: "flex-end", paddingTop: 14 }}>
      <Txt m size={15} weight="700" style={{ textAlign: "right" }}>
        {t}
      </Txt>
      {ap ? (
        <Txt size={12} color="#64748B" style={{ textAlign: "right" }}>
          {ap}
        </Txt>
      ) : null}
    </View>
  );
}

type RowAct = { busy: boolean; error: string; hide: boolean; onMain: () => void; onCall: () => void };

function ErrorLine({ text }: { text: string }) {
  return text ? (
    <Txt size={13} color="#B91C1C" accessibilityLiveRegion="polite">
      {text}
    </Txt>
  ) : null;
}

function BookingRow({ b, lang, act, onOpen }: { b: BookingItem; lang: "en" | "ar"; act?: RowAct; onOpen: () => void }) {
  const main = act && !act.hide ? b.act.main : null;
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <TimeCol t={b.time?.t ?? "—"} ap={b.time?.ap ?? ""} />
      <Press onPress={onOpen} accessibilityLabel={`${b.name} · ${lang === "ar" ? "افتح الزيارة" : "open the visit"}`} style={[{ flex: 1, minWidth: 0, backgroundColor: "#FFFFFF", borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, gap: 6 }, shadow.card]}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <Txt size={16} weight="600" numberOfLines={1} style={{ flex: 1 }}>
            {b.name}
          </Txt>
          <View style={{ height: 24, paddingHorizontal: 9, borderRadius: 12, backgroundColor: b.chip.bg, justifyContent: "center" }}>
            <Txt size={12} weight="600" color={b.chip.ink}>
              {b.chip.text}
            </Txt>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: b.dentistColor }} />
          <Txt size={13} color="#475569" numberOfLines={1} style={{ flex: 1 }}>
            {[b.dentist || (lang === "ar" ? "بدون طبيب" : "No dentist"), b.what].filter(Boolean).join(" · ")}
          </Txt>
        </View>
        {b.tag ? (
          <View style={{ alignSelf: "flex-start", height: 22, paddingHorizontal: 8, borderRadius: 6, backgroundColor: b.tag.bg, justifyContent: "center" }}>
            <Txt size={12} weight="600" color={b.tag.ink}>
              {b.tag.text}
            </Txt>
          </View>
        ) : null}
        {main && act ? (
          <View style={{ flexDirection: "row", gap: 8, paddingTop: 4 }}>
            <Press
              onPress={act.onMain}
              disabled={act.busy}
              accessibilityState={{ busy: act.busy }}
              style={{ flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
              {act.busy ? (
                <Spinner size={20} />
              ) : (
                <Txt size={14} weight="600" color="#111318" center>
                  {mainLabel(main, lang)}
                </Txt>
              )}
            </Press>
            {b.act.call ? (
              <Press onPress={act.onCall} style={{ height: 44, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                <Txt size={14} weight="600" center>
                  {lang === "ar" ? "اتصال" : "Call"}
                </Txt>
              </Press>
            ) : null}
          </View>
        ) : null}
        {act ? <ErrorLine text={act.error} /> : null}
      </Press>
    </View>
  );
}

type TaskAct = { open: boolean; busy: CallAnswer | "" ; error: string; onOpen: () => void; onAnswer: (a: CallAnswer) => void };

function TaskRow({ k, lang, act }: { k: TaskItem; lang: "en" | "ar"; act: TaskAct }) {
  const ar = lang === "ar";
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <TimeCol t={k.time.t} ap={k.time.ap} />
      <View style={{ flex: 1, minWidth: 0, backgroundColor: "#FFFFFF", borderWidth: 1, borderStyle: "dashed", borderColor: "#CBD5E1", borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, gap: 10 }}>
       <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: k.call ? "#E0E7FF" : "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
          <PathIcon d={k.call ? IC.call : IC.bell} size={18} color={k.call ? "#3730A3" : "#92400E"} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt size={15} weight="600">
            {k.name}
          </Txt>
          <Txt size={13} lh={1.35} color="#475569">
            {k.sub}
          </Txt>
        </View>
       </View>
        {!act.open ? (
          <Press
            onPress={act.onOpen}
            style={{ height: 44, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
            <Txt size={14} weight="600" center>
              {k.call ? (ar ? "اتصل الآن" : "Call now") : ar ? "تم" : "Done"}
            </Txt>
          </Press>
        ) : (
          <View style={{ gap: 8 }}>
            <Txt size={13} color="#64748B">
              {ar ? "المكالمة كانت إزاي؟" : "How did the call go?"}
            </Txt>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {CALL_ANSWERS.map((a) => (
                <Press
                  key={a}
                  onPress={() => act.onAnswer(a)}
                  disabled={!!act.busy}
                  style={{ flexBasis: "47%", flexGrow: 1, height: 44, borderRadius: 12, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
                  {act.busy === a ? (
                    <Spinner size={20} />
                  ) : (
                    <Txt size={14} weight="600" center>
                      {answerLabel(a, lang)}
                    </Txt>
                  )}
                </Press>
              ))}
            </View>
          </View>
        )}
        <ErrorLine text={act.error} />
      </View>
    </View>
  );
}

/** "Remind Dr Ali": rings the dentist's phone, then shows their answer. */
function RemindButton({ card, lang }: { card: NowCard; lang: "en" | "ar" }) {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [sentId, setSentId] = useState("");
  const [busy, setBusy] = useState(false);
  const status = useNudgeStatus(clinicId, sentId);
  const state = sentId ? status.state || "pending" : "";
  const send = async () => {
    if (busy || sentId || session.phase !== "in") return;
    setBusy(true);
    const id = await remindDentist(
      clinicId,
      { appointmentId: String(card.row.id || ""), dentistId: card.dentistId, dentistName: card.dentist, patientName: card.patient, waitedMin: card.minutes },
      { uid: session.uid, name: session.me?.name ?? "" },
    );
    setBusy(false);
    if (id) setSentId(id);
    else say(lang === "ar" ? "الدكتور ملوش حساب على التطبيق، أو مفيش نت." : "The dentist has no app account, or there is no signal.");
  };
  return (
    <Press
      disabled={busy || !!sentId}
      onPress={send}
      accessibilityLabel={nudgeButton(card.dentist, state, status.reply, lang)}
      style={{ marginTop: 8, alignSelf: "flex-start", minHeight: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: state === "seen" ? "#DCFCE7" : sentId ? "#FFFFFF" : "#111318", justifyContent: "center", opacity: busy ? 0.6 : 1 }}
    >
      <Txt size={13} weight="600" color={state === "seen" ? "#166534" : sentId ? "#475569" : "#FFFFFF"}>
        {busy ? "…" : nudgeButton(card.dentist, state, status.reply, lang)}
      </Txt>
    </Press>
  );
}

function NowStrip({ cards, lang }: { cards: NowCard[]; lang: "en" | "ar" }) {
  const ar = lang === "ar";
  return (
    <View style={{ gap: 10 }}>
      <View style={{ paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt m size={16} weight="700">
          {ar ? "الآن" : "Now"}
        </Txt>
        <View style={{ minWidth: 22, height: 22, paddingHorizontal: 7, borderRadius: 11, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
          <Txt size={12} weight="600" color="#FFFFFF" center>
            {String(cards.length)}
          </Txt>
        </View>
        <Txt size={13} color="#64748B">
          {ar ? "يبقى حتى تتعامل معه" : "stays until you handle it"}
        </Txt>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingTop: 4, paddingHorizontal: 16, paddingBottom: 12 }}>
        {cards.map((c) => (
          <View key={c.id} style={[{ width: 268, padding: 14, borderRadius: 20, backgroundColor: "#FFFBEB", borderWidth: 1, borderColor: "#FDE68A", flexDirection: "row", gap: 12, alignItems: "flex-start" }, shadow.card]}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
              <PathIcon d={IC.wait} size={20} color="#92400E" />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt size={15} weight="600" lh={1.3} color="#78350F">
                {c.title}
              </Txt>
              <Txt size={13} lh={1.35} color="#475569">
                {c.sub}
              </Txt>
              {c.dentistId ? <RemindButton card={c} lang={lang} /> : null}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

export default function Todo() {
  const { session, lang, role } = useSession();
  const insets = useSafeAreaInsets();
  const ar = lang === "ar";
  const { now, today, tomorrow } = useClock();
  const day = useDay(today);
  const open = useOpenNotes();
  const staffRow = useStaffRow();
  const [earlierOpen, setEarlierOpen] = useState(false);
  /** The row a save is running on, and what each row last failed with. */
  const [busy, setBusy] = useState<{ id: string; what: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** Saved, waiting for the live list to show it: the buttons stay away meanwhile. */
  const [accepted, setAccepted] = useState<Record<string, true>>({});
  const [callOpen, setCallOpen] = useState<string | null>(null);
  const team = useDeskTeam();
  const schedule = useClinicSchedule();
  const [booking, setBooking] = useState<BookingOpen | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const setError = (id: string, text: string) => setErrors((e) => ({ ...e, [id]: text }));

  const dial = async (phone: unknown, patientId: unknown) => {
    let number = dialable(phone);
    if (!number && typeof patientId === "string" && patientId && !patientId.includes("/")) {
      const snap = await getDoc(doc(db, "clinics", clinicId, "patients", patientId)).catch(() => null);
      number = dialable(pickPatientPhone(snap?.exists() ? (snap.data() as Record<string, unknown>) : null));
    }
    if (!number) {
      say(ar ? "مفيش رقم محفوظ للمريض" : "No phone number saved for this patient");
      return;
    }
    await Linking.openURL(`tel:${number}`).catch(() => say(ar ? "الموبايل ده مش بيعمل مكالمات" : "This device cannot make calls"));
  };

  const pressMain = async (b: BookingItem) => {
    const which = b.act.main;
    if (!which || busy) return;
    setBusy({ id: b.id, what: which });
    setError(b.id, "");
    const result = await callApi("/api/appointments/status", statusBody(clinicId, b.id, which));
    setBusy(null);
    if (!result.ok) {
      // The visit moved on elsewhere (another screen saved first): the live list already shows where it stands.
      if (result.reason === "wrongStage") return;
      setError(b.id, saveErrorText(result, lang));
      return;
    }
    setAccepted((a) => ({ ...a, [b.id]: true }));
    timers.current.push(setTimeout(() => setAccepted(({ [b.id]: _gone, ...rest }) => rest), 8000));
    say(statusToast(which, b.name, b.dentist, lang));
  };

  const answer = async (k: TaskItem, a: CallAnswer) => {
    if (busy) return;
    setBusy({ id: k.id, what: a });
    setError(k.id, "");
    const result = await callApi("/api/call-reminders", answerBody(a, clinicId, k.note, tomorrow, lang));
    setBusy(null);
    if (!result.ok) {
      setError(k.id, saveErrorText(result, lang));
      return;
    }
    setCallOpen(null);
    say(answerToast(a, k.note, lang));
  };
  const openTask = (k: TaskItem) => {
    if (!k.call) return void answer(k, "done");
    setCallOpen(k.id);
    void dial(k.note.patientPhone, k.note.patientId);
  };
  const nowDate = new Date(now);
  const notes = dueNotes(open, { uid: session.uid, role, branchIds: staffRow.branchIds }, today);
  const v = todoView(day.rows, notes, nowDate, today, lang);
  const nowLabel = time12(`${String(nowDate.getHours()).padStart(2, "0")}:${String(nowDate.getMinutes()).padStart(2, "0")}`, lang);
  const who = [session.me.name, roleLabel(role, lang), session.clinicName].filter(Boolean).join(" · ");
  const pct = v.total ? Math.round((v.done / v.total) * 100) : 0;

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      {/* The header stays put above the list (a sticky header inside a list stops answering taps on Android). */}
      <View style={{ paddingTop: Math.max(24, insets.top + 8), paddingHorizontal: 16, paddingBottom: 12, gap: 12, backgroundColor: "#F5F6F8" }}>
        <View style={{ gap: 2 }}>
          <Txt m size={20} weight="700">
            {todoDate(nowDate, lang)}
          </Txt>
          <Txt size={13} color="#64748B" numberOfLines={1}>
            {who}
          </Txt>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: "#E2E8F0", overflow: "hidden" }}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: "#111318", width: `${pct}%` }} />
          </View>
          <Txt size={13} weight="600" color="#64748B">
            {ar ? `${v.done} من ${v.total} تم` : `${v.done} of ${v.total} done`}
          </Txt>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingTop: 4, paddingBottom: 24, gap: 20 }}>
        {day.from === "saved" ? (
          <View style={{ marginHorizontal: 16, padding: 12, borderRadius: 14, backgroundColor: "#FFF7ED" }}>
            <Txt size={13} color="#9A3412">
              {ar ? "بدون إنترنت · هذه آخر قائمة محفوظة" : "No internet · this is the last saved list"}
            </Txt>
          </View>
        ) : null}

        {v.nowCards.length ? <NowStrip cards={v.nowCards} lang={lang} /> : null}

        <WaitingRoom seats={v.seats} count={v.waitingCount} longest={v.longestWait} />

        <View style={{ paddingHorizontal: 16, gap: 12 }}>
          {day.loading && !day.rows.length ? (
            <View style={{ paddingVertical: 24, alignItems: "center" }}>
              <Spinner />
            </View>
          ) : null}

          {v.earlier.length ? (
            <Press
              onPress={() => setEarlierOpen((o) => !o)}
              accessibilityState={{ expanded: earlierOpen }}
              style={{ height: 44, borderRadius: 14, backgroundColor: "#EEF2F6", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14 }}>
              <Txt size={14} weight="600" color="#334155">
                {ar ? `في وقت سابق اليوم · ${v.earlier.length} انتهت` : `Earlier today · ${v.earlier.length} finished`}
              </Txt>
              <View style={{ transform: [{ rotate: earlierOpen ? "180deg" : "0deg" }] }}>
                <Icon name="chevronDown" size={18} color="#334155" />
              </View>
            </Press>
          ) : null}
          {earlierOpen
            ? v.earlier.map((e) => (
                <View key={e.id} style={{ flexDirection: "row", gap: 10, alignItems: "center", paddingHorizontal: 4 }}>
                  <Txt m size={13} weight="700" color="#64748B" style={{ width: 62 }}>
                    {e.time ? `${e.time.t} ${e.time.ap}` : "—"}
                  </Txt>
                  <Txt size={14} weight="600" numberOfLines={1} style={{ flex: 1 }}>
                    {e.name}
                  </Txt>
                  <Txt size={14} color="#475569" numberOfLines={1}>
                    {e.dentist}
                  </Txt>
                  <Txt size={14} weight="600" color={e.stage === "noShow" ? "#991B1B" : "#166534"}>
                    {e.chip.text}
                  </Txt>
                </View>
              ))
            : null}

          {v.inClinic.length ? (
            <Indented>
              <Txt size={13} weight="600" color="#64748B" style={{ paddingTop: 4, letterSpacing: ar ? 0 : 0.26 }}>
                {ar ? "في العيادة الآن" : "IN THE CLINIC NOW"}
              </Txt>
            </Indented>
          ) : null}
          {v.inClinic.map((b) => (
            <BookingRow
              key={b.id}
              b={b}
              lang={lang}
              onOpen={() => setBooking({ mode: "edit", row: b.row })}
              act={{ busy: busy?.id === b.id, error: errors[b.id] ?? "", hide: !!accepted[b.id], onMain: () => void pressMain(b), onCall: () => void dial(b.row.patientPhone, b.row.patientId) }}
            />
          ))}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2 }}>
            <Txt size={13} weight="700" color="#DC2626" style={{ width: 52, textAlign: "right" }}>
              {ar ? "الآن" : "Now"}
            </Txt>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: "#DC2626" }} />
            <View style={{ flex: 1, height: 2, backgroundColor: "#DC2626", opacity: 0.35 }} />
            <Txt m size={13} weight="700" color="#DC2626">
              {nowLabel}
            </Txt>
          </View>

          {v.upcoming.map((x) =>
            x.kind === "booking" ? (
              <BookingRow
                key={x.id}
                b={x}
                lang={lang}
                onOpen={() => setBooking({ mode: "edit", row: x.row })}
                act={{ busy: busy?.id === x.id, error: errors[x.id] ?? "", hide: !!accepted[x.id], onMain: () => void pressMain(x), onCall: () => void dial(x.row.patientPhone, x.row.patientId) }}
              />
            ) : (
              <TaskRow
                key={x.id}
                k={x}
                lang={lang}
                act={{
                  open: callOpen === x.id,
                  busy: busy?.id === x.id ? (busy.what as CallAnswer) : "",
                  error: errors[x.id] ?? "",
                  onOpen: () => openTask(x),
                  onAnswer: (a) => void answer(x, a),
                }}
              />
            ),
          )}

          <Indented>
          <Txt size={13} color="#94A3B8" style={{ paddingTop: 8, flex: 1 }}>
            {v.total === 0 && !day.loading
              ? ar
                ? "لا مواعيد اليوم"
                : "No bookings today"
              : v.lastTime
                ? ar
                  ? `نهاية اليوم · آخر موعد ${v.lastTime.t} ${v.lastTime.ap}`
                  : `End of today · ${v.lastTime.t} ${v.lastTime.ap} is the last booking`
                : ""}
          </Txt>
          </Indented>
        </View>
      </ScrollView>
      {booking ? (
        <BookingSheet
          open={booking}
          columns={columnsFor(team, day.rows, lang)}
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
