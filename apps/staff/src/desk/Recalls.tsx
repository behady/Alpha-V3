/**
 * The desk's Recalls page (desk part 8): the website's Recalls work-list on the phone. Four groups —
 * Check-up due, Unfinished plan, Missed and not rebooked, Owes money (only for people who may see
 * money) — and on each card Call, WhatsApp from the desk's own phone, Book now, and the call's answer:
 * No answer (back in 2 hours), Call later, Not interested (off for 3 months, with Undo).
 *
 * The list is GET `/api/recalls`; answers go to `/api/recalls/outcome`, as the website sends them.
 * Prototype: apps/staff/design/desk-prototype/Recalls.dc.html.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { holdsPermission } from "@/lib/permissions";
import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useClinicSchedule, useDeskTeam } from "~/data/useDeskCalendar";
import { useRecalls } from "~/data/useDeskRecalls";
import { saveErrorText } from "~/logic/api";
import { columnsFor } from "~/logic/desk/calendar";
import { waDigits } from "~/logic/desk/patients";
import {
  answerLine,
  detailLine,
  LATER_CHOICES,
  laterUntil,
  outcomeBody,
  outcomeToast,
  REASON_CHOICES,
  RECALL_GROUPS,
  recallText,
  undoBody,
  type LaterChoice,
  type RecallCard,
  type RecallGroup,
  type RecallOutcome,
} from "~/logic/desk/recalls";
import { avatarOf } from "~/logic/patients";
import { shadow } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { BookingSheet, Chip, type BookingOpen } from "./BookingSheet";
import { Field } from "./Patients";

const UNDO_MS = 8000;

export function Recalls() {
  const { session, lang, role, permissions } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const clinicName = session.phase === "in" ? session.clinicName : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { now, today } = useClock();
  const list = useRecalls();
  const team = useDeskTeam();
  const schedule = useClinicSchedule();
  const day = useDay(today);
  const columns = useMemo(() => columnsFor(team, day.rows, lang), [team, day.rows, lang]);
  const showMoney = holdsPermission(role, permissions, "access.finance");
  const canBook = holdsPermission(role, permissions, "appointments.add");

  const [group, setGroup] = useState<RecallGroup>("checkup");
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<{ card: RecallCard; text: string } | null>(null);
  const [booking, setBooking] = useState<{ open: BookingOpen; card: RecallCard } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const groups = RECALL_GROUPS.filter((g) => list.groups[g.id] !== undefined);
  const cards = (list.groups[group] ?? []).filter((c) => !gone.has(`${c.group}_${c.patientId}`));
  const count = (g: RecallGroup) => (list.groups[g] ?? []).filter((c) => !gone.has(`${c.group}_${c.patientId}`)).length;

  const answer = async (c: RecallCard, outcome: RecallOutcome, extra: { laterUntilMs?: number; reason?: string } = {}): Promise<boolean> => {
    const res = await callApi("/api/recalls/outcome", outcomeBody(clinicId, c, outcome, extra));
    if (!res.ok) {
      say(saveErrorText(res, lang));
      return false;
    }
    setGone((s) => new Set(s).add(`${c.group}_${c.patientId}`));
    if (timer.current) clearTimeout(timer.current);
    setUndo({ card: c, text: outcomeToast(outcome, lang) });
    timer.current = setTimeout(() => {
      setUndo(null);
      list.reload();
    }, UNDO_MS);
    return true;
  };

  const doUndo = async () => {
    if (!undo) return;
    const c = undo.card;
    setUndo(null);
    if (timer.current) clearTimeout(timer.current);
    const res = await callApi("/api/recalls/outcome", undoBody(clinicId, c));
    if (!res.ok) {
      say(saveErrorText(res, lang));
      return;
    }
    setGone((s) => {
      const n = new Set(s);
      n.delete(`${c.group}_${c.patientId}`);
      return n;
    });
    say(a ? "رجع للقايمة" : "Back on the list");
    list.reload();
  };

  const meta = RECALL_GROUPS.find((g) => g.id === group)!;

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView contentContainerStyle={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, paddingBottom: 140 + insets.bottom, gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Txt m size={22} weight="700">
            {a ? "المتابعات" : "Recalls"}
          </Txt>
          <Txt size={13} color="#64748B">
            {a ? `كشف دوري كل ${list.months} شهور · بيتغير من الإعدادات على الموقع` : `Check-up every ${list.months} months · change it in Settings on the website`}
          </Txt>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -16, paddingHorizontal: 16, flexGrow: 0 }}>
          {groups.map((g) => {
            const on = g.id === group;
            return (
              <Press
                key={g.id}
                onPress={() => setGroup(g.id)}
                accessibilityState={{ selected: on }}
                style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Txt size={14} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                  {a ? g.ar : g.en}
                </Txt>
                <Txt size={12} color={on ? "#FFFFFF" : "#0F172A"} style={{ opacity: 0.65 }}>
                  {list.ready ? String(count(g.id)) : "…"}
                </Txt>
              </Press>
            );
          })}
          <View style={{ width: 16 }} />
        </ScrollView>

        {!list.ready ? (
          <View style={{ paddingTop: 30 }}>
            <Spinner size={26} />
          </View>
        ) : list.failed ? (
          <View style={{ alignItems: "center", gap: 12, paddingTop: 20 }}>
            <Txt size={15} color="#475569" center>
              {a ? "مقدرناش نجيب القايمة. اتأكد من النت." : "Could not load the list. Check the internet."}
            </Txt>
            <Press onPress={list.reload} style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: "#111318", justifyContent: "center" }}>
              <Txt size={14} weight="600" color="#FFFFFF">
                {a ? "جرّب تاني" : "Try again"}
              </Txt>
            </Press>
          </View>
        ) : cards.length ? (
          cards.map((c) => (
            <RecallRow
              key={`${c.group}_${c.patientId}`}
              c={c}
              today={today}
              now={now}
              showMoney={showMoney}
              canBook={canBook}
              clinicName={clinicName}
              onAnswer={answer}
              onBook={() => setBooking({ card: c, open: { mode: "new", column: columns[0]?.id ?? "", date: today, time: null, patientId: c.patientId } })}
            />
          ))
        ) : (
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 24, alignItems: "center", gap: 6 }, shadow.card]}>
            <Txt size={17} weight="700">
              {a ? "مفيش حد فاضل في القايمة دي" : "Nobody left in this list"}
            </Txt>
            <Txt size={14} color="#64748B" center>
              {a ? meta.emptyAr : meta.emptyEn}
            </Txt>
          </View>
        )}
      </ScrollView>

      {undo ? (
        <View style={{ position: "absolute", left: 16, right: 16, bottom: 92 + insets.bottom, borderRadius: 16, backgroundColor: "#111318", paddingHorizontal: 16, paddingVertical: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Txt size={14} color="#FFFFFF" style={{ flex: 1 }}>
            {undo.text}
          </Txt>
          <Press accessibilityLabel={a ? "تراجع" : "Undo"} onPress={doUndo} style={{ height: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: "#FACC15", justifyContent: "center" }}>
            <Txt size={14} weight="700" color="#1A1206">
              {a ? "تراجع" : "Undo"}
            </Txt>
          </Press>
        </View>
      ) : null}

      {booking ? (
        <BookingSheet
          open={booking.open}
          columns={columns}
          team={team}
          schedule={schedule}
          today={today}
          nowMin={new Date(now).getHours() * 60 + new Date(now).getMinutes()}
          onClose={() => setBooking(null)}
          onSaved={() => {
            const c = booking.card;
            setBooking(null);
            void answer(c, "booked");
          }}
        />
      ) : null}
    </View>
  );
}

function RecallRow({
  c,
  today,
  now,
  showMoney,
  canBook,
  clinicName,
  onAnswer,
  onBook,
}: {
  c: RecallCard;
  today: string;
  now: number;
  showMoney: boolean;
  canBook: boolean;
  clinicName: string;
  onAnswer: (c: RecallCard, o: RecallOutcome, extra?: { laterUntilMs?: number; reason?: string }) => Promise<boolean>;
  onBook: () => void;
}) {
  const { lang } = useSession();
  const a = lang === "ar";
  const [mode, setMode] = useState<"idle" | "later" | "no">("idle");
  const [later, setLater] = useState<LaterChoice>("tomorrow");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const av = avatarOf(c.name);
  const answered = answerLine(c, lang);
  const isWeb = Platform.OS === "web";

  const send = async (o: RecallOutcome, extra: { laterUntilMs?: number; reason?: string } = {}) => {
    if (busy) return;
    setBusy(true);
    const ok = await onAnswer(c, o, extra);
    setBusy(false);
    if (ok) setMode("idle");
  };
  const call = () => {
    Linking.openURL(`tel:${c.phone.replace(/[^\d+]/g, "")}`).catch(() => say(a ? "الموبايل ده مش بيعمل مكالمات" : "This device cannot make calls"));
  };
  const whatsapp = () => {
    Linking.openURL(`https://wa.me/${waDigits(c.phone)}?text=${encodeURIComponent(recallText(c, clinicName, lang))}`).catch(() => say(a ? "واتساب مش موجود على الموبايل ده" : "WhatsApp is not on this phone"));
  };

  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap: 12 }, shadow.card]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: av.bg, alignItems: "center", justifyContent: "center" }}>
          <Txt m size={15} weight="700" color={av.ink}>
            {av.initials}
          </Txt>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt size={16} weight="700" numberOfLines={1}>
            {c.name || (a ? "بدون اسم" : "No name")}
          </Txt>
          <Txt size={13} color="#475569" numberOfLines={2}>
            {detailLine(c, today, lang, showMoney)}
          </Txt>
          {answered ? (
            <Txt size={12} color="#B45309" weight="600">
              {answered}
            </Txt>
          ) : null}
        </View>
        {c.phone && !isWeb ? (
          <Press accessibilityLabel={a ? `كلّم ${c.name}` : `Call ${c.name}`} onPress={call} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
            <Icon name="phone" size={18} />
          </Press>
        ) : null}
        {c.phone && !c.whatsappOptOut ? (
          <Press accessibilityLabel={a ? `واتساب ${c.name}` : `WhatsApp ${c.name}`} onPress={whatsapp} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#DCFCE7", alignItems: "center", justifyContent: "center" }}>
            <Icon name="chat" size={18} color="#166534" />
          </Press>
        ) : null}
      </View>

      {mode === "idle" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {canBook ? <Pill label={a ? "احجز دلوقتي" : "Book now"} dark onPress={onBook} /> : null}
          <Pill label={busy ? "…" : a ? "مردّش" : "No answer"} onPress={() => send("no_answer")} />
          <Pill label={a ? "كلّمه بعدين" : "Call later"} onPress={() => setMode("later")} />
          <Pill label={a ? "مش مهتم" : "Not interested"} onPress={() => setMode("no")} />
        </View>
      ) : mode === "later" ? (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {LATER_CHOICES.map((l) => (
              <Chip key={l.id} h={40} on={later === l.id} onPress={() => setLater(l.id)} label={a ? l.ar : l.en} />
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pill label={busy ? "…" : a ? "احفظ" : "Save"} dark onPress={() => send("call_later", { laterUntilMs: laterUntil(later, today, now) })} />
            <Pill label={a ? "إلغاء" : "Cancel"} onPress={() => setMode("idle")} />
          </View>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {REASON_CHOICES.map((r) => {
              const word = a ? r.ar : r.en;
              return <Chip key={r.en} h={40} on={reason === word} onPress={() => setReason(reason === word ? "" : word)} label={word} />;
            })}
          </View>
          <Field a={a} label={a ? "أو اكتب السبب (اختياري)" : "Or write a short reason (optional)"} value={reason} onChange={setReason} max={200} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pill label={busy ? "…" : a ? "احفظ" : "Save"} dark onPress={() => send("not_interested", { reason })} />
            <Pill label={a ? "إلغاء" : "Cancel"} onPress={() => setMode("idle")} />
          </View>
        </View>
      )}
    </View>
  );
}

function Pill({ label, onPress, dark }: { label: string; onPress: () => void; dark?: boolean }) {
  return (
    <Press accessibilityLabel={label} onPress={onPress} style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: dark ? 0 : 1, borderColor: "#E2E8F0", backgroundColor: dark ? "#111318" : "#FFFFFF", justifyContent: "center" }}>
      <Txt size={14} weight="600" color={dark ? "#FFFFFF" : "#0F172A"}>
        {label}
      </Txt>
    </Press>
  );
}
