/**
 * Calendar — design/desk-prototype/Calendar.dc.html. The week strip, the dentists with their
 * counts, and the day as an hour grid: every dentist side by side by default (owner, 2026-12-18),
 * or one dentist when picked; a Week switch lists the week's bookings day by day. A free
 * half-hour opens the booking pop-up at that time; a booking opens it to edit; a booking held for a
 * moment can be dragged up or down, and "Move X?" asks before it is saved. Swipe sideways for the
 * next dentist. The yellow Book button books without a time.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  PanResponder,
  ScrollView,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import {
  useBookedDays,
  useClinicSchedule,
  useDeskTeam,
  useWeekRows,
} from "~/data/useDeskCalendar";
import { saveErrorText } from "~/logic/api";
import {
  addDays,
  ALL_COLUMN,
  blocksFor,
  clock,
  COMPACT_H,
  columnOf,
  columnsFor,
  dayBounds,
  dayLabel,
  dayNumber,
  firstName,
  freeSlots,
  hourLabels,
  mergedBlocks,
  mergedFree,
  moveToast,
  nowY,
  onCalendar,
  PX,
  shortWeekday,
  snapMove,
  weekAgenda,
  weekDays,
  weekLabel,
  type Block,
  type Column,
} from "~/logic/desk/calendar";
import { Press } from "~/ui/Press";
import { say, sheetShown } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

import { BookingSheet, type BookingOpen } from "./BookingSheet";

const HOLD_MS = 320;
const TABLET_MIN = 700;
const TIME_COL = 62;

type Drag = { id: string; dy: number } | null;

/** One booking on the grid: a tap opens it, a hold lifts it, a drag moves it. */
function BlockView({
  b,
  left,
  right,
  drag,
  onTap,
  onLift,
  onDrag,
  onDrop,
  snapTo,
  lang,
  narrow,
}: {
  b: Block;
  /** A column too thin for the status word: the border colour says it. */
  narrow?: boolean;
  left: number;
  right: number;
  drag: Drag;
  /** Where the booking would land after `dy` pixels (quarter hours). */
  snapTo: (dy: number) => number;
  lang: "en" | "ar";
  onTap: () => void;
  onLift: () => void;
  onDrag: (dy: number) => void;
  onDrop: (dy: number) => void;
}) {
  const props = useRef({ b, onTap, onLift, onDrag, onDrop });
  useEffect(() => {
    props.current = { b, onTap, onLift, onDrag, onDrop };
  });
  const [pan] = useState(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lifted = false;
    let moved = false;
    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        lifted = false;
        moved = false;
        stop();
        timer = setTimeout(() => {
          if (!moved && props.current.b.movable) {
            lifted = true;
            props.current.onLift();
          }
        }, HOLD_MS);
      },
      onPanResponderMove: (_e, g) => {
        if (lifted) props.current.onDrag(g.dy);
        else if (Math.abs(g.dy) > 8 || Math.abs(g.dx) > 8) {
          moved = true;
          stop();
        }
      },
      onPanResponderTerminationRequest: () => !lifted,
      onPanResponderRelease: (_e, g) => {
        stop();
        if (lifted) props.current.onDrop(g.dy);
        else if (!moved) props.current.onTap();
        lifted = false;
      },
      onPanResponderTerminate: () => {
        stop();
        if (lifted) props.current.onDrop(0);
        lifted = false;
      },
    });
  });
  const lifted = drag?.id === b.id;
  // Held: it follows the finger in quarter hours and says where it would land (prototype snapT).
  const landAt = lifted ? snapTo(drag.dy) : b.at;
  const dy = lifted ? ((landAt - b.at) / 60) * PX : 0;
  return (
    <View
      {...pan.panHandlers}
      accessibilityRole="button"
      accessibilityLabel={`${b.name} · ${b.sub}`}
      style={[
        {
          position: "absolute",
          // Arabic: the hour labels sit on the right, so the sides swap (by hand: start/end are not
          // honoured the same on every platform).
          ...(lang === "ar" ? { right: left, left: right } : { left, right }),
          top: b.y,
          height: b.h,
          zIndex: lifted ? 9 : 1,
          borderRadius: 14,
          borderWidth: b.look.dashed ? 1.5 : 1,
          borderStyle: b.look.dashed ? "dashed" : "solid",
          borderColor: b.look.border,
          backgroundColor: b.look.bg,
          paddingVertical: b.h < COMPACT_H ? 3 : 6,
          paddingHorizontal: narrow ? 8 : 12,
          gap: 1,
          overflow: "hidden",
          transform: [{ translateY: dy }, { scale: lifted ? 1.03 : 1 }],
        },
        lifted
          ? { boxShadow: "0px 16px 32px rgba(17,19,24,0.22)" }
          : { boxShadow: "0px 1px 2px rgba(17,19,24,0.04)" },
      ]}
    >
      {b.h < COMPACT_H && !lifted ? (
        <Txt size={13} weight="600" numberOfLines={1}>
          {b.color ? <Txt size={13} color={b.color}>{"● "}</Txt> : null}
          {b.name}
          <Txt size={11} color="#475569">
            {`  ${clock(b.at, lang)}`}
          </Txt>
        </Txt>
      ) : (
        <>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 6 }}>
            {b.color ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: b.color, marginTop: 6 }} /> : null}
            <Txt size={14} weight="600" numberOfLines={b.h >= 80 ? 2 : 1} style={{ flex: 1 }}>
              {b.name}
            </Txt>
            {narrow ? null : (
              <Txt size={11} weight="600" color={b.look.ink}>
                {b.look.text}
              </Txt>
            )}
          </View>
          <Txt size={12} color="#475569" numberOfLines={1}>
            {lifted ? `→ ${clock(landAt, lang)}${b.what ? ` · ${b.what}` : ""}` : b.sub}
          </Txt>
        </>
      )}
    </View>
  );
}

export function Calendar() {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const tablet = width >= TABLET_MIN;
  const { now, today } = useClock();
  const nowDate = new Date(now);
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();

  const [ymd, setYmd] = useState(today);
  /** null = every dentist (the default); an id = that dentist only. */
  const [col, setCol] = useState<string | null>(null);
  const [mode, setMode] = useState<"day" | "week">("day");
  const [drag, setDrag] = useState<Drag>(null);
  const [move, setMove] = useState<{ b: Block; to: number } | null>(null);
  const [tell, setTell] = useState(true);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState("");
  const [sheet, setSheet] = useState<BookingOpen | null>(null);
  const [sheetKey, setSheetKey] = useState(0);

  const day = useDay(ymd);
  const team = useDeskTeam();
  const schedule = useClinicSchedule();
  const week = weekDays(ymd);
  const booked = useBookedDays(week[0], week[6]);
  const weekRows = useWeekRows(week[0], week[6], mode === "week");

  const rows = day.rows;
  const columns = useMemo(
    () => columnsFor(team, rows, lang),
    [team, rows, lang],
  );
  const current = col === null ? null : (columns.find((c) => c.id === col) ?? null);
  const wide = !current;
  const bounds = useMemo(() => dayBounds(schedule, rows), [schedule, rows]);
  const isToday = ymd === today;
  const lineY = isToday ? nowY(nowMin, bounds) : null;
  const gridH = ((bounds.end - bounds.start) / 60) * PX;
  const hours = hourLabels(bounds, lang);
  const countOf = (c: Column) =>
    c.id === ALL_COLUMN
      ? rows.filter(onCalendar).length
      : rows.filter((r) => onCalendar(r) && columnOf(r, team) === c.id).length;

  /** Every dentist (the default) is ONE column: all bookings by time, the dentist's colour on each. */
  const ALL: Column = { id: ALL_COLUMN, name: a ? "كل الدكاترة" : "All dentists", color: "#111318" };
  const shown: Column[] = current ? [current] : [ALL];
  const step = (dir: 1 | -1) => {
    if (!current || columns.length < 2) return;
    const i = columns.findIndex((c) => c.id === current.id);
    setCol(columns[(i + dir + columns.length) % columns.length].id);
  };

  // Sideways swipe on the grid: the next or previous dentist (prototype swDown / swUp).
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: GestureResponderEvent) => {
    touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
  };
  const onTouchEnd = (e: GestureResponderEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s || wide || drag) return;
    const dx = e.nativeEvent.pageX - s.x;
    const dy = e.nativeEvent.pageY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5)
      step(dx < 0 !== a ? 1 : -1);
  };

  const openNew = (column: string, time: number | null) => {
    setSheetKey((k) => k + 1);
    setSheet({ mode: "new", column, date: ymd, time });
  };
  const openEdit = (b: Block) => {
    setSheetKey((k) => k + 1);
    setSheet({ mode: "edit", row: b.row });
  };

  // The move sheet covers the bottom bar, as the booking pop-up does.
  useEffect(() => {
    if (!move) return;
    sheetShown(true);
    return () => sheetShown(false);
  }, [move]);

  const commitMove = async () => {
    if (!move || moving) return;
    setMoving(true);
    setMoveError("");
    const res = await callApi("/api/appointments/book", {
      clinicId,
      action: "edit",
      appointmentId: move.b.id,
      time: `${String(Math.floor(move.to / 60)).padStart(2, "0")}:${String(move.to % 60).padStart(2, "0")}`,
      tell,
    });
    setMoving(false);
    if (!res.ok) {
      setMoveError(
        res.reason === "closed"
          ? a
            ? "الزيارة دي مينفعش تتنقل من هنا"
            : "This visit can't be moved from here"
          : saveErrorText(res, lang),
      );
      return;
    }
    say(moveToast(move.to, tell, lang));
    setMove(null);
  };

  const colWidth = shown.length > 1
    ? Math.max(tablet ? 170 : 138, (width - TIME_COL - (tablet ? 24 : 16)) / shown.length)
    : width - TIME_COL - 16;
  const narrow = colWidth < 190;
  const empty = shown.every((c) => countOf(c) === 0);

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      {/* Header: title, day, Today; the week; the dentists */}
      <View
        style={{
          paddingTop: insets.top + 24,
          paddingHorizontal: 16,
          paddingBottom: 10,
          gap: 12,
          backgroundColor: "rgba(245,246,248,0.96)",
          borderBottomWidth: 1,
          borderBottomColor: "#E7EAF0",
          zIndex: 4,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Txt m size={20} weight="700">
              {a ? "المواعيد" : "Calendar"}
            </Txt>
            <Txt size={13} color="#64748B" numberOfLines={1}>
              {mode === "week"
                ? weekLabel(week[0], week[6], weekRows.filter(onCalendar).filter((r) => !current || columnOf(r, team) === current.id).length, lang)
                : dayLabel(ymd, today, current ? countOf(current) : rows.filter(onCalendar).length, current ? current.name : null, lang)}
            </Txt>
          </View>
          <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          <Press
            onPress={() => setYmd(addDays(ymd, -7))}
            accessibilityLabel={a ? "الأسبوع اللي فات" : "Previous week"}
            style={[{ width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }, { boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }]}
          >
            <Txt size={18} weight="700">{a ? "›" : "‹"}</Txt>
          </Press>
          <Press
            onPress={() => setYmd(addDays(ymd, 7))}
            accessibilityLabel={a ? "الأسبوع الجاي" : "Next week"}
            style={[{ width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }, { boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }]}
          >
            <Txt size={18} weight="700">{a ? "‹" : "›"}</Txt>
          </Press>
          <Press
            onPress={() => setYmd(today)}
            style={[
              {
                height: 40,
                paddingHorizontal: 14,
                borderRadius: 999,
                backgroundColor: "#FFFFFF",
                justifyContent: "center",
              },
              { boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" },
            ]}
          >
            <Txt size={13} weight="600">
              {a ? "النهارده" : "Today"}
            </Txt>
          </Press>
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {week.map((d) => {
            const on = d === ymd && mode === "day";
            const has = booked.has(d) || (d === ymd && rows.some(onCalendar));
            return (
              <Press
                key={d}
                onPress={() => {
                  setYmd(d);
                  setMode("day");
                }}
                accessibilityState={{ selected: on }}
                style={{
                  flex: 1,
                  height: 54,
                  borderRadius: 14,
                  backgroundColor: on ? "#111318" : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 1,
                }}
              >
                <Txt
                  size={11}
                  weight="600"
                  color={on ? "#FFFFFF" : "#0F172A"}
                  opacity={0.75}
                  numberOfLines={1}
                >
                  {shortWeekday(d, lang)}
                </Txt>
                <Txt
                  m
                  size={16}
                  weight="700"
                  color={on ? "#FFFFFF" : d < today ? "#94A3B8" : "#0F172A"}
                >
                  {String(dayNumber(d))}
                </Txt>
                <View
                  style={{
                    width: 4,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: has
                      ? on
                        ? "#FACC15"
                        : "#94A3B8"
                      : "transparent",
                  }}
                />
              </Press>
            );
          })}
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["day", "week"] as const).map((m) => {
            const on = mode === m;
            return (
              <Press
                key={m}
                onPress={() => setMode(m)}
                accessibilityState={{ selected: on }}
                style={{ flex: 1, height: 38, borderRadius: 19, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}
              >
                <Txt size={13} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                  {m === "day" ? (a ? "يوم" : "Day") : a ? "أسبوع" : "Week"}
                </Txt>
              </Press>
            );
          })}
        </View>
        {
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, flexGrow: 1 }}
          >
            <Press
              onPress={() => setCol(null)}
              accessibilityState={{ selected: !current }}
              style={{ minWidth: 92, height: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: !current ? "#111318" : "#E2E8F0", backgroundColor: !current ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}
            >
              <Txt size={14} weight="600" color={!current ? "#FFFFFF" : "#0F172A"}>
                {a ? "كل الدكاترة" : "All dentists"}
              </Txt>
              <Txt size={12} color={!current ? "#FFFFFF" : "#0F172A"} opacity={0.7}>
                {String(rows.filter(onCalendar).length)}
              </Txt>
            </Press>
            {columns.map((c) => {
              const on = current?.id === c.id;
              return (
                <Press
                  key={c.id || "general"}
                  onPress={() => setCol(current?.id === c.id ? null : c.id)}
                  accessibilityState={{ selected: on }}
                  style={{
                    flexGrow: 1,
                    minWidth: 104,
                    height: 44,
                    paddingHorizontal: 12,
                    borderRadius: 22,
                    borderWidth: 1,
                    borderColor: on ? "#111318" : "#E2E8F0",
                    backgroundColor: on ? "#111318" : "#FFFFFF",
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                  }}
                >
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: c.color,
                    }}
                  />
                  <Txt
                    size={14}
                    weight="600"
                    color={on ? "#FFFFFF" : "#0F172A"}
                    numberOfLines={1}
                  >
                    {c.name}
                  </Txt>
                  <Txt
                    size={12}
                    color={on ? "#FFFFFF" : "#0F172A"}
                    opacity={0.7}
                  >
                    {String(countOf(c))}
                  </Txt>
                </Press>
              );
            })}
          </ScrollView>
        }
      </View>

      {mode === "week" ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 110, gap: 14 }}>
          {weekAgenda(weekRows, week, team, current ? current.id : null, now, lang).map((d) => (
            <View key={d.ymd} style={{ gap: 8 }}>
              <Press
                onPress={() => {
                  setYmd(d.ymd);
                  setMode("day");
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <Txt size={15} weight="700" color={d.ymd === today ? "#111318" : d.ymd < today ? "#94A3B8" : "#0F172A"}>
                  {`${shortWeekday(d.ymd, lang)} ${dayNumber(d.ymd)}`}
                </Txt>
                {d.ymd === today ? (
                  <View style={{ paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: "#FACC15", justifyContent: "center" }}>
                    <Txt size={11} weight="700">
                      {a ? "النهارده" : "Today"}
                    </Txt>
                  </View>
                ) : null}
                <Txt size={13} color="#64748B">
                  {d.items.length ? (a ? `${d.items.length} حجز` : `${d.items.length} booking${d.items.length === 1 ? "" : "s"}`) : a ? "مفيش حجوزات" : "No bookings"}
                </Txt>
              </Press>
              {d.items.map((x) => (
                <Press
                  key={x.id}
                  onPress={() => {
                    setSheetKey((k) => k + 1);
                    setSheet({ mode: "edit", row: x.row });
                  }}
                  style={[{ flexDirection: "row", gap: 12, backgroundColor: x.look.bg, borderWidth: 1, borderColor: x.look.border, borderRadius: 16, padding: 12 }]}
                >
                  <Txt m size={13} weight="700" style={{ width: 64 }}>
                    {x.time}
                  </Txt>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt size={15} weight="600">
                      {x.name}
                    </Txt>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: x.color }} />
                      <Txt size={12} color="#475569" numberOfLines={1} style={{ flex: 1 }}>
                        {[x.dentist, x.what].filter(Boolean).join(" · ")}
                      </Txt>
                    </View>
                  </View>
                  <Txt size={11} weight="600" color={x.look.ink}>
                    {x.look.text}
                  </Txt>
                </Press>
              ))}
            </View>
          ))}
        </ScrollView>
      ) : (
      <ScrollView
        scrollEnabled={!drag}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 96 }}
      >
        <ScrollView
          horizontal
          scrollEnabled={shown.length > 1 && !drag}
          showsHorizontalScrollIndicator={false}
        >
          <View
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            style={{
              width: TIME_COL + colWidth * shown.length + 12,
              paddingTop: shown.length > 1 ? 0 : 12,
            }}
          >
            {shown.length > 1 ? (
              <View
                style={{
                  flexDirection: "row",
                  paddingLeft: TIME_COL,
                  paddingVertical: 10,
                }}
              >
                {shown.map((c) => (
                  <View
                    key={c.id || "general"}
                    style={{
                      width: colWidth,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                    }}
                  >
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: c.color,
                      }}
                    />
                    <Txt size={14} weight="600" numberOfLines={1}>
                      {c.name}
                    </Txt>
                    <Txt size={12} opacity={0.7}>
                      {String(countOf(c))}
                    </Txt>
                  </View>
                ))}
              </View>
            ) : null}
            <View
              style={{ height: gridH, position: "relative", marginBottom: 12 }}
            >
              {hours.map((h) => (
                <View
                  key={h.y}
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: h.y,
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                >
                  <Txt
                    size={11}
                    weight="600"
                    color="#94A3B8"
                    style={{
                      width: 52,
                      textAlign: "right",
                      transform: [{ translateY: -7 }],
                    }}
                  >
                    {h.t}
                  </Txt>
                  <View
                    style={{ flex: 1, height: 1, backgroundColor: "#E2E8F0" }}
                  />
                </View>
              ))}
              {shown.map((c, ci) => {
                const merged = c.id === ALL_COLUMN;
                const blocks = merged
                  ? mergedBlocks(rows, columns, team, bounds, now, lang)
                  : blocksFor(rows, c.id, team, bounds, now, lang);
                const free = merged
                  ? mergedFree(rows, columns, team, bounds, isToday, nowMin, now, lang)
                  : freeSlots(blocks, bounds, isToday, nowMin).map((f) => ({ ...f, column: c.id }));
                const x = TIME_COL + ci * colWidth;
                return (
                  <View
                    key={c.id || "general"}
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      ...(a ? { right: x } : { left: x }),
                      width: colWidth,
                    }}
                  >
                    {free.map((s) => (
                      <Press
                        key={s.t}
                        disabled={s.past}
                        onPress={() => openNew(s.column, s.t)}
                        accessibilityLabel={
                          a
                            ? `احجز ${clock(s.t, lang)}`
                            : `Book ${clock(s.t, lang)}`
                        }
                        style={{
                          position: "absolute",
                          ...(a ? { right: 0, left: 4 } : { left: 0, right: 4 }),
                          top: s.y + 1,
                          height: PX / 2 - 2,
                          borderRadius: 10,
                          backgroundColor: s.past ? "#F1F5F9" : "transparent",
                          opacity: s.past ? 0.6 : 1,
                        }}
                      >
                        <View />
                      </Press>
                    ))}
                    {blocks.map((b) => {
                      // Side by side when bookings share a time (the one-column view).
                      const lanes = b.lanes ?? 1;
                      const laneW = (colWidth - 8) / lanes;
                      const lane = b.lane ?? 0;
                      return (
                      <BlockView
                        key={b.id}
                        b={b}
                        lang={lang}
                        snapTo={(dy) => snapMove(b.at, b.len, dy, bounds)}
                        left={4 + lane * laneW + (lane ? 2 : 0)}
                        right={colWidth - 4 - (lane + 1) * laneW + (lane < lanes - 1 ? 2 : 0)}
                        narrow={narrow || laneW < 190}
                        drag={drag}
                        onTap={() => openEdit(b)}
                        onLift={() => setDrag({ id: b.id, dy: 0 })}
                        onDrag={(dy) => setDrag({ id: b.id, dy })}
                        onDrop={(dy) => {
                          setDrag(null);
                          const to = snapMove(b.at, b.len, dy, bounds);
                          if (to !== b.at) {
                            setTell(true);
                            setMoveError("");
                            setMove({ b, to });
                          }
                        }}
                      />
                      );
                    })}
                  </View>
                );
              })}
              {lineY !== null ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    ...(a ? { right: 46, left: 0 } : { left: 46, right: 0 }),
                    top: lineY - 5,
                    zIndex: 2,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: "#DC2626",
                    }}
                  />
                  <View
                    style={{ flex: 1, height: 2, backgroundColor: "#DC2626" }}
                  />
                </View>
              ) : null}
              {empty && !day.loading ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: 48,
                    alignItems: "center",
                  }}
                >
                  <Txt size={14} color="#64748B" center>
                    {a
                      ? "مفيش حجوزات لسه · دوس على ميعاد عشان تحجز"
                      : "No bookings yet · tap a time to book"}
                  </Txt>
                </View>
              ) : null}
            </View>
          </View>
        </ScrollView>
      </ScrollView>
      )}

      {/* The hint and the Book button */}
      {!tablet && mode === "day" ? (
        <View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              left: 16,
              bottom: 16,
              zIndex: 3,
              paddingVertical: 8,
              paddingHorizontal: 12,
              borderRadius: 999,
              backgroundColor: "rgba(255,255,255,0.94)",
              maxWidth: width - 160,
            },
            shadow.soft,
          ]}
        >
          <Txt size={12} color="#475569" numberOfLines={2}>
            {a
              ? current
                ? "اسحب للدكتور اللي بعده · اضغط مطوّل على حجز عشان تنقله"
                : "اختار دكتور فوق عشان تشوف حجوزاته بس · اضغط مطوّل على حجز عشان تنقله"
              : current
                ? "Swipe for the next dentist · hold a booking to move it"
                : "Pick a dentist above to see only theirs · hold a booking to move it"}
          </Txt>
        </View>
      ) : null}
      <Press
        onPress={() => openNew(current?.id ?? columns[0]?.id ?? "", null)}
        style={[
          {
            position: "absolute",
            right: 16,
            bottom: 16,
            zIndex: 3,
            height: 56,
            paddingHorizontal: 20,
            borderRadius: 28,
            backgroundColor: "#FACC15",
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          },
          { boxShadow: "0px 8px 20px rgba(17,19,24,0.18)" },
        ]}
      >
        <Txt size={22} weight="600" color="#1A1206">
          +
        </Txt>
        <Txt size={16} weight="600" color="#1A1206">
          {a ? "احجز" : "Book"}
        </Txt>
      </Press>

      {/* Move X? */}
      {move ? (
        <View
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 20,
            backgroundColor: "rgba(15,23,42,0.4)",
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: "#FFFFFF",
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              paddingTop: 12,
              paddingHorizontal: 16,
              paddingBottom: 24 + insets.bottom,
              gap: 12,
            }}
          >
            <View
              style={{
                alignSelf: "center",
                width: 40,
                height: 4,
                borderRadius: 2,
                backgroundColor: "#CBD5E1",
              }}
            />
            <Txt m size={18} weight="700">
              {a ? `تنقل ${move.b.name}؟` : `Move ${move.b.name}?`}
            </Txt>
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
            >
              <Txt
                size={15}
                color="#64748B"
                style={{ textDecorationLine: "line-through" }}
              >
                {clock(move.b.at, lang)}
              </Txt>
              <Txt size={15}>{a ? "←" : "→"}</Txt>
              <Txt size={15} weight="600">
                {`${clock(move.to, lang)} · ${current && !tablet ? current.name : (columns.find((c) => c.id === columnOf(move.b.row, team))?.name ?? "")}`}
              </Txt>
            </View>
            <Press
              onPress={() => setTell(!tell)}
              accessibilityRole="switch"
              accessibilityState={{ checked: tell }}
              style={{
                minHeight: 52,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: "#E2E8F0",
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 14,
              }}
            >
              <Txt size={15}>
                {a
                  ? `بلّغ ${firstName(move.b.name)} على واتساب`
                  : `Tell ${firstName(move.b.name)} on WhatsApp`}
              </Txt>
              <View
                style={{
                  width: 46,
                  height: 28,
                  borderRadius: 14,
                  backgroundColor: tell ? "#16A34A" : "#CBD5E1",
                }}
              >
                <View
                  style={{
                    position: "absolute",
                    top: 3,
                    left: tell ? 21 : 3,
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: "#FFFFFF",
                  }}
                />
              </View>
            </Press>
            {moveError ? (
              <Txt
                size={13}
                color="#B91C1C"
                center
                accessibilityLiveRegion="polite"
              >
                {moveError}
              </Txt>
            ) : null}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Press
                onPress={() => setMove(null)}
                style={{
                  flex: 1,
                  height: 52,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: "#E2E8F0",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Txt size={16} weight="600">
                  {a ? "سيبه" : "Keep it"}
                </Txt>
              </Press>
              <Press
                onPress={commitMove}
                disabled={moving}
                style={{
                  flex: 1,
                  height: 52,
                  borderRadius: 16,
                  backgroundColor: "#111318",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Txt size={16} weight="600" color="#FFFFFF">
                  {moving ? "…" : a ? "انقله" : "Move"}
                </Txt>
              </Press>
            </View>
          </View>
        </View>
      ) : null}

      {sheet ? (
        <BookingSheet
          key={sheetKey}
          open={sheet}
          columns={columns}
          team={team}
          schedule={schedule}
          today={today}
          nowMin={nowMin}
          onClose={() => setSheet(null)}
          onSaved={(date, column) => {
            setSheet(null);
            setYmd(date);
            setCol(column);
          }}
        />
      ) : null}
    </View>
  );
}
