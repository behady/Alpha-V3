/** Today — design/prototype/Main.dc.html: the day, and acting on it (Start, Done, the visit note). */
import { useEffect, useRef, useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { saveErrorText } from "~/logic/api";
import { isFinished } from "~/logic/card";
import { countLabel, dayHeader } from "~/logic/format";
import { t } from "~/logic/strings";
import { dayView, stageOf, type Stage } from "~/logic/today";
import { DayItem } from "~/ui/DayItem";
import { HeroCard } from "~/ui/HeroCard";
import { NoteSheet, type NoteTarget } from "~/ui/NoteSheet";
import { Press } from "~/ui/Press";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

type Tab = "today" | "tomorrow";

/** The prototype's grey blocks while the first list is on its way. */
function Loading({ text, top }: { text: string; top: number }) {
  const block = (height: number, radius: number, width?: `${number}%`) => <View style={{ height, width, borderRadius: radius, backgroundColor: "#E9EDF2" }} />;
  return (
    <View accessibilityState={{ busy: true }} style={{ flex: 1, backgroundColor: "#F5F6F8", paddingTop: top, paddingHorizontal: 16, gap: 12 }}>
      <Txt size={14} color="#64748B">
        {text}
      </Txt>
      {block(28, 10, "60%")}
      {block(52, 16)}
      {block(220, 24)}
      {block(76, 20)}
      {block(76, 20)}
    </View>
  );
}

export default function Today() {
  const { session, lang } = useSession();
  const insets = useSafeAreaInsets();
  const { now, today, tomorrow } = useClock();
  const [tab, setTab] = useState<Tab>("today");
  const todayDay = useDay(today);
  const tomorrowDay = useDay(tomorrow);
  const [note, setNote] = useState<NoteTarget | null>(null);
  // Start / Done on the big card: which booking, whether it is on its way, and what went wrong.
  const [act, setAct] = useState<{ id: string; busy: boolean; error: string } | null>(null);
  // A change the website accepted, shown at once: the live list catches up a moment later.
  const [accepted, setAccepted] = useState<{ id: string; status: string } | null>(null);
  // Done was just pressed on this booking: it keeps the big card for the walking-out moment.
  const [heldId, setHeldId] = useState<string | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const acceptedLive = accepted ? todayDay.rows.find((r) => String(r.id) === accepted.id)?.status === accepted.status : false;
  useEffect(() => {
    if (acceptedLive) setAccepted(null);
  }, [acceptedLive]);
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;

  // The prototype's 24 px on top includes the phone's status bar; a taller bar pushes the date down.
  const top = Math.max(24, insets.top + 8);
  if (todayDay.loading) return <Loading text={t("today.loading", lang, { clinic: session.clinicName })} top={top} />;

  const me = { staffId: session.me.staffId, name: session.me.name, commissionPct: session.me.commissionPct };
  const todayRows = accepted ? todayDay.rows.map((r) => (String(r.id) === accepted.id ? { ...r, status: accepted.status } : r)) : todayDay.rows;
  const todayView = dayView(todayRows, me, true, heldId);
  const tomorrowView = dayView(tomorrowDay.rows, me, false);
  const isToday = tab === "today";
  const day = isToday ? todayDay : tomorrowDay;
  const view = isToday ? todayView : tomorrowView;
  const progress = isToday && view.total > 0 ? Math.round((100 * view.done) / view.total) : 0;

  // Tomorrow nobody has arrived yet, whatever a stray status says.
  const stageFor = (row: (typeof view.items)[number]): Stage => (isToday ? stageOf(row, now).stage : "booked");
  const firstOpenIndex = view.items.findIndex((row) => !isFinished(stageFor(row)));

  const pressMain = async (row: (typeof view.items)[number], next: "In Chair" | "Checking Out") => {
    const id = String(row.id);
    if (act?.busy) return;
    setAct({ id, busy: true, error: "" });
    const result = await callApi("/api/appointments/status", { clinicId, appointmentId: id, status: next });
    if (!result.ok) {
      setAct({ id, busy: false, error: saveErrorText(result, lang) });
      return;
    }
    setAct(null);
    setAccepted({ id, status: next });
    // The live list normally confirms within a second; never show a change it does not confirm.
    timers.current.push(setTimeout(() => setAccepted((a) => (a?.id === id && a.status === next ? null : a)), 8000));
    if (next === "Checking Out") {
      setHeldId(id);
      timers.current.push(
        setTimeout(() => {
          setHeldId((h) => (h === id ? null : h));
          say(t("today.sent", lang, { name: String(row.patientName || "") }));
        }, 1900),
      );
    }
  };
  const writeFor = (row: (typeof view.items)[number]) => () => setNote({ appointmentId: String(row.id), patientName: String(row.patientName || "") });
  const editFor = (row: (typeof view.items)[number]) => (line: { id: string; text: string }) =>
    setNote({ appointmentId: String(row.id), patientName: String(row.patientName || ""), line });

  const segment = (which: Tab, label: string, count: number) => {
    const on = tab === which;
    const ink = on ? "#FFFFFF" : "#475569";
    return (
      <Press onPress={() => setTab(which)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1, height: 44, borderRadius: 12, backgroundColor: on ? "#111318" : "transparent", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
        <Txt weight="600" color={ink}>
          {label}
        </Txt>
        <Txt m size={13} weight="600" color={ink} opacity={0.64}>
          {count}
        </Txt>
      </Press>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
    <ScrollView style={{ flex: 1, backgroundColor: "#F5F6F8" }} stickyHeaderIndices={[0]}>
      <View
        style={[
          { backgroundColor: "rgba(245,246,248,0.86)", paddingTop: top, paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
          Platform.OS === "web" ? ({ backdropFilter: "blur(16px)" } as object) : null,
        ]}>
        {/* 44 tall like the prototype's row, whose height comes from its round buttons (pick a day: a later part). */}
        <View style={{ gap: 2, minHeight: 44, justifyContent: "center" }}>
          <Txt m size={20} weight="700">
            {dayHeader(isToday ? today : tomorrow, lang)}
          </Txt>
          <Txt size={13} color="#64748B">
            {session.me.name} · {session.clinicName}
          </Txt>
        </View>
        <View style={[{ flexDirection: "row", padding: 4, borderRadius: 16, backgroundColor: "#FFFFFF" }, shadow.soft]}>
          {segment("today", t("today.today", lang), todayView.total)}
          {segment("tomorrow", t("today.tomorrow", lang), tomorrowView.total)}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: "#E2E8F0", overflow: "hidden" }}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: "#111318", width: `${progress}%` }} />
          </View>
          <Txt size={13} weight="600" color="#64748B">
            {countLabel(tab, view.done, view.total, lang)}
          </Txt>
        </View>
      </View>

      {/* 15 at the bottom, not 16: the prototype's bottom bar overlaps its list by its 1 px top line. */}
      <View style={{ padding: 16, paddingBottom: 15, gap: 12 }}>
        {view.hero ? (
          <HeroCard
            row={view.hero}
            now={now}
            leaving={heldId === String(view.hero.id)}
            main={act && act.id === String(view.hero.id) ? act : { busy: false, error: "" }}
            onMain={(next) => view.hero && pressMain(view.hero, next)}
            onWrite={writeFor(view.hero)}
            onEditLine={editFor(view.hero)}
          />
        ) : null}

        {isToday && !view.hero && view.total > 0 ? (
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, padding: 24, gap: 8 }, shadow.quiet]}>
            <Txt m size={20} weight="700">
              {t("today.finished.title", lang)}
            </Txt>
            <Txt color="#475569">{t("today.finished.body", lang)}</Txt>
          </View>
        ) : null}

        {!view.hero && view.items.length === 0 ? (
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, padding: 24 }, shadow.quiet]}>
            <Txt color="#475569">{t(day.from === "none" ? "offline.nothing" : isToday ? "today.empty" : "today.emptyTomorrow", lang)}</Txt>
          </View>
        ) : null}

        {view.items.length > 0 ? (
          <View style={{ paddingTop: 8, paddingHorizontal: 4 }}>
            <Txt size={13} weight="600" color="#64748B">
              {t(isToday ? (view.hero ? "today.later" : "today.today") : "today.tomorrow", lang)}
            </Txt>
          </View>
        ) : null}
        {view.items.map((row, i) => (
          <DayItem key={`${tab}:${String(row.id)}`} row={row} stage={stageFor(row)} firstOpen={i === firstOpenIndex} now={now} onWrite={writeFor(row)} onEditLine={editFor(row)} />
        ))}
      </View>
    </ScrollView>
    <NoteSheet target={note} onClose={() => setNote(null)} />
    </View>
  );
}
