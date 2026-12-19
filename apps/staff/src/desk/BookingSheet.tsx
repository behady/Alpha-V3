/**
 * The booking pop-up, Appointment tab — design/desk-prototype/Booking.dc.html (`tApp`): the patient
 * (search, or a new one), Dentist, Day, Session length, Time, Reason, new/old patient and new
 * work/follow-up, Status when editing, and the visit note. "Book · {when}" or "Save changes".
 *
 * Saved through the website: /api/appointments/book (book, move, cancel, no-show) and
 * /api/appointments/status (Confirmed, Arrived). A saved booking also has Service, Payment and
 * History (./VisitTabs); Plan and Insurance come with later parts.
 */
import { linesOf } from "@/lib/noteLines";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Platform,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { usePatientBook } from "~/data/PatientBook";
import { useDay } from "~/data/useDay";
import { useNewPatientLists } from "~/data/useDeskPatients";
import { usePatientClaims } from "~/data/usePatientTabs";
import { isLinked, linkOffers, linksOf, toggleLink } from "~/logic/desk/claimLink";
import type { ClaimLink } from "@/lib/insurance/appointments";
import { useDeskVisit } from "~/data/useDeskVisit";
import { usePatientNotesRaw, useToothNumbering } from "~/data/usePatientNotes";
import { usePlans } from "~/data/usePlans";
import { agreedOffer, firstTicks, groupTitle, isTicked, itemLine, lengthFor, reasonFor, toggle } from "~/logic/desk/agreed";
import { useSession } from "~/data/SessionProvider";
import { useLocations } from "~/data/useLocations";
import { saveErrorText } from "~/logic/api";
import {
  bookingDays,
  dayChipWord,
  dayNumber,
  deskStatusChoices,
  deskStatusOf,
  deskStatusWord,
  inTheChair,
  NEW_BOOKING_STATUSES,
  firstName,
  kindOf,
  lengthOf,
  LENGTHS,
  minutesOf,
  REASONS,
  saveCalls,
  savedToast,
  slotGroups,
  workOf,
  clock,
  columnOf,
  type BookForm,
  type Column,
  type DeskStatus,
  type TeamMember,
} from "~/logic/desk/calendar";
import type { ClinicScheduleConfig } from "@/lib/clinicSchedule";
import type { Row } from "~/logic/access";
import { avatarOf, phoneShown, searchBook } from "~/logic/patients";
import { fonts } from "~/theme";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say, sheetShown } from "~/ui/Toast";
import { Icon } from "~/ui/Icon";
import { NewNoteSheet, type NoteTarget } from "~/ui/NewNoteSheet";
import { Txt } from "~/ui/Txt";

import type { PlanItem } from "@/lib/planBooking";

import { DeleteBooking } from "./DeleteBooking";
import { InsuranceTab } from "./PatientTabs";
import { VisitPane, type VisitTab } from "./VisitTabs";

export type BookingOpen =
  | { mode: "new"; column: string; date: string; time: number | null; patientId?: string }
  | { mode: "edit"; row: Row };


export function pill(on: boolean) {
  return {
    backgroundColor: on ? "#111318" : "#FFFFFF",
    borderColor: on ? "#111318" : "#E2E8F0",
    ink: on ? "#FFFFFF" : "#0F172A",
  };
}

export function Chip({
  on,
  onPress,
  label,
  dot,
  h = 44,
  grow,
}: {
  on: boolean;
  onPress: () => void;
  label: string;
  dot?: string;
  h?: number;
  grow?: boolean;
}) {
  const p = pill(on);
  return (
    <Press
      onPress={onPress}
      accessibilityState={{ selected: on }}
      style={{
        height: h,
        paddingHorizontal: 14,
        borderRadius: h / 2,
        borderWidth: 1,
        borderColor: p.borderColor,
        backgroundColor: p.backgroundColor,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        flex: grow ? 1 : undefined,
      }}
    >
      {dot ? (
        <View
          style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }}
        />
      ) : null}
      <Txt size={14} weight="600" color={p.ink}>
        {label}
      </Txt>
    </Press>
  );
}

export function Card({
  children,
  gap = 14,
}: {
  children: React.ReactNode;
  gap?: number;
}) {
  return (
    <View
      style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap }}
    >
      {children}
    </View>
  );
}

export function Label({ children }: { children: string }) {
  return (
    <Txt size={13} weight="600" color="#64748B">
      {children}
    </Txt>
  );
}

export const newKey = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

export function BookingSheet({
  open,
  columns,
  team,
  schedule,
  today,
  nowMin,
  onClose,
  onSaved,
}: {
  open: BookingOpen;
  columns: Column[];
  team: TeamMember[];
  schedule: ClinicScheduleConfig;
  today: string;
  nowMin: number;
  onClose: () => void;
  onSaved: (ymd: string, column: string, id: string | null) => void;
}) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const book = usePatientBook();
  const before = open.mode === "edit" ? open.row : null;
  const requestKey = useRef(newKey()).current;
  const branches = useLocations();

  const [form, setForm] = useState<BookForm>(() =>
    before
      ? {
          patientId: String(before.patientId || "") || null,
          newPatient: null,
          column: columnOf(before, team),
          date: String(before.date || today),
          time: minutesOf(before),
          len: lengthOf(before),
          reason: String(before.treatment || "").trim(),
          patientKind: kindOf(before),
          workKind: workOf(before),
          status: deskStatusOf(before) ?? "Booked",
          note: "",
          branchId: typeof before.branchId === "string" && before.branchId ? before.branchId : null,
          roomId: typeof before.roomId === "string" && before.roomId ? before.roomId : null,
        }
      : {
          patientId: open.mode === "new" && open.patientId ? open.patientId : null,
          newPatient: null,
          column: open.mode === "new" ? open.column : "",
          date: open.mode === "new" ? open.date : today,
          time: open.mode === "new" ? open.time : null,
          len:
            schedule.slotDuration &&
            (LENGTHS as readonly number[]).includes(schedule.slotDuration)
              ? schedule.slotDuration
              : 30,
          reason: "",
          patientKind: "old",
          workKind: "new",
          status: "Booked",
          note: "",
        },
  );
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const [saved, setSaved] = useState(false);
  const [lineDraft, setLineDraft] = useState("");
  /** "Follow-up note" (owner, 2026-12-19): the Calls page's new-note sheet, for this patient. */
  const [noteFor, setNoteFor] = useState<NoteTarget | null>(null);
  const noteOpen = useRef(false);
  noteOpen.current = !!noteFor;
  const [lines, setLines] = useState(() => (before ? linesOf(before) : []));
  /** Service, Payment and History need a saved booking with a patient on file. */
  const [tab, setTab] = useState<"app" | VisitTab | "ins">("app");
  const withFile = !!before && !!String(before.patientId || "");
  const TABS: Array<{ id: "app" | VisitTab | "ins"; en: string; ar: string }> = withFile
    ? [
        { id: "app", en: "Appointment", ar: "الميعاد" },
        { id: "svc", en: "Service", ar: "العلاج" },
        { id: "pay", en: "Payment", ar: "الدفع" },
        { id: "ins", en: "Insurance", ar: "التأمين" },
        { id: "hist", en: "History", ar: "اللي فات" },
      ]
    : [{ id: "app", en: "Appointment", ar: "الميعاد" }];
  const set = (patch: Partial<BookForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setWarn("");
  };

  useEffect(() => {
    book.open();
    sheetShown(true);
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      // Back closes the follow-up note first, then the booking.
      if (noteOpen.current) setNoteFor(null);
      else onClose();
      return true;
    });
    return () => {
      sheetShown(false);
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const was = before ? deskStatusOf(before) : null;
  /** Ended (left, cancelled, no-show): nothing to change here. */
  const closed = before ? deskStatusChoices(was).length === 0 : false;
  /** In the chair or done: only the stage moves. */
  const chairOnly = !!before && inTheChair(was);
  const statusChoices = before ? deskStatusChoices(was) : NEW_BOOKING_STATUSES;
  const branch = branches.find((b) => b.id === form.branchId) ?? null;
  // A new booking starts at this person's first branch, and in its room when it has only one.
  useEffect(() => {
    if (before || form.branchId !== undefined || !branches.length) return;
    const first = branches[0];
    setForm((f) => ({ ...f, branchId: first.id, roomId: first.rooms.length === 1 ? first.rooms[0].id : null }));
  }, [before, branches, form.branchId]);
  const statusCard = (
    <View style={{ gap: 8 }}>
      <Label>{a ? "الحالة" : "Status"}</Label>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {statusChoices.map((s) => (
          <Chip key={s} h={40} on={form.status === s} onPress={() => set({ status: s })} label={deskStatusWord(s, lang)} />
        ))}
      </ScrollView>
    </View>
  );
  const placeCard =
    branches.length > 1 || (branch && branch.rooms.length > 0) ? (
      <Card>
        {branches.length > 1 ? (
          <View style={{ gap: 8 }}>
            <Label>{a ? "الفرع" : "Branch"}</Label>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {branches.map((b) => (
                <Chip
                  key={b.id}
                  on={form.branchId === b.id}
                  onPress={() => set({ branchId: b.id, roomId: b.rooms.length === 1 ? b.rooms[0].id : null })}
                  label={b.name}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}
        {branch && branch.rooms.length > 0 ? (
          <View style={{ gap: 8 }}>
            <Label>{a ? "الأوضة / الكرسي" : "Room / chair"}</Label>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {branch.rooms.map((r) => (
                <Chip key={r.id} on={form.roomId === r.id} onPress={() => set({ roomId: form.roomId === r.id ? null : r.id })} label={r.name} />
              ))}
            </ScrollView>
          </View>
        ) : null}
      </Card>
    ) : null;
  const patient = form.patientId ? book.byId.get(form.patientId) : null;
  const name = before
    ? String(before.patientName || "").trim()
    : patient
      ? patient.name
      : form.newPatient
        ? form.newPatient.name
        : "";
  const phone = patient
    ? patient.phone
    : form.newPatient
      ? form.newPatient.phone
      : "";
  const hasPatient = !!before || !!patient || !!form.newPatient;

  // The chosen day's bookings, to grey out the times already taken.
  const day = useDay(form.date);
  const found = useMemo(
    () =>
      hasPatient || !q.trim() ? [] : searchBook(book.patients, q).slice(0, 4),
    [book.patients, q, hasPatient],
  );
  const days = bookingDays(
    today,
    schedule,
    before ? String(before.date || "") : form.date,
  );
  const groups = slotGroups({
    schedule,
    rows: day.rows,
    column: form.column,
    team,
    len: form.len,
    exceptId: before ? String(before.id ?? "") : null,
    isToday: form.date === today,
    nowMin,
    picked: form.time,
    lang,
  });
  const when =
    form.time === null
      ? a
        ? "اختار الميعاد"
        : "Pick a time"
      : `${dayChipWord(form.date, today, lang)} ${dayNumber(form.date)} · ${clock(form.time, lang)}`;
  const avatar = avatarOf(name || "+");

  const save = async () => {
    if (busy || saved) return;
    const calls = saveCalls(form, before, team, requestKey);
    if ("missing" in calls) {
      setWarn(
        calls.missing === "patient"
          ? a
            ? "اختار المريض الأول"
            : "Pick the patient first"
          : calls.missing === "name"
            ? a
              ? "اكتب اسم المريض"
              : "Type the patient's name"
            : a
              ? "اختار الميعاد"
              : "Pick a time",
      );
      return;
    }
    if (!calls.book && !calls.status) {
      onClose();
      return;
    }
    setBusy(true);
    setWarn("");
    let whatsapp = "none";
    let id: string | null = before ? String(before.id ?? "") : null;
    if (calls.book) {
      const res = await callApi<{ appointmentId?: string; whatsapp?: string }>(
        "/api/appointments/book",
        { clinicId, ...calls.book },
      );
      if (!res.ok) {
        setBusy(false);
        setWarn(
          res.reason === "closed"
            ? a
              ? "الزيارة دي مينفعش تتغير من هنا"
              : "This visit can't be changed from here"
            : saveErrorText(res, lang),
        );
        return;
      }
      whatsapp = res.data.whatsapp || "none";
      if (res.data.appointmentId) id = res.data.appointmentId;
    }
    if (calls.status && id) {
      const res = await callApi("/api/appointments/status", {
        clinicId,
        appointmentId: id,
        status: calls.status.status,
      });
      if (!res.ok) {
        setBusy(false);
        setWarn(saveErrorText(res, lang));
        return;
      }
    }
    setBusy(false);
    setSaved(true);
    say(
      savedToast(
        before ? "edit" : "new",
        firstName(name),
        form.time,
        whatsapp,
        form,
        lang,
      ),
    );
    setTimeout(() => onSaved(form.date, form.column, id), 700);
  };

  const addLine = async () => {
    const text = lineDraft.trim();
    if (!text) return;
    if (!before) {
      set({ note: form.note ? `${form.note}\n${text}` : text });
      setLineDraft("");
      return;
    }
    const res = await callApi<{
      line?: { id: string; text: string; name: string };
    }>("/api/appointments/note-lines", {
      clinicId,
      appointmentId: String(before.id ?? ""),
      action: "add",
      text,
    });
    if (!res.ok) {
      setWarn(saveErrorText(res, lang));
      return;
    }
    const line = res.data.line;
    setLines((l) => [
      ...l,
      {
        id: line?.id ?? newKey(),
        text,
        uid: null,
        name: line?.name ?? (session.phase === "in" ? session.me.name : ""),
        role: "",
        at: Date.now(),
      },
    ]);
    setLineDraft("");
  };

  const inputStyle = [
    {
      flex: 1,
      minWidth: 0,
      fontSize: 16,
      color: "#0F172A",
      fontFamily: a ? fonts.ar : fonts.body,
      textAlign: a ? ("right" as const) : ("left" as const),
    },
    Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
  ];

  const mainText = saved
    ? before
      ? a
        ? "اتحفظ"
        : "Saved"
      : a
        ? "اتحجز"
        : "Booked"
    : before
      ? a
        ? "احفظ التغييرات"
        : "Save changes"
      : `${a ? "احجز" : "Book"} · ${when}`;

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 30,
        backgroundColor: "rgba(15,23,42,0.42)",
      }}
    >
      <Press
        accessibilityLabel={a ? "اقفل الحجز" : "Close the booking"}
        onPress={onClose}
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      >
        <View />
      </Press>
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          top: 28 + insets.top,
          backgroundColor: "#F5F6F8",
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          overflow: "hidden",
        }}
      >
        {/* Head: who, when, close; the single Appointment tab */}
        <View
          style={{
            backgroundColor: "#FFFFFF",
            paddingTop: 10,
            paddingHorizontal: 16,
            gap: 12,
            borderBottomWidth: 1,
            borderBottomColor: "#E7EAF0",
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
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: "#111318",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Txt m size={15} weight="700" color="#FFFFFF">
                {hasPatient ? avatar.initials : "+"}
              </Txt>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt size={17} weight="600" numberOfLines={1}>
                {hasPatient
                  ? name || (a ? "مريض جديد" : "New patient")
                  : a
                    ? "حجز جديد"
                    : "New booking"}
              </Txt>
              <Txt size={13} color="#64748B" numberOfLines={1}>
                {hasPatient
                  ? [phone ? phoneShown(phone, lang) : "", when]
                      .filter(Boolean)
                      .join(" · ")
                  : a
                    ? "اختار المريض تحت"
                    : "Pick the patient below"}
              </Txt>
            </View>
            {form.patientId ? (
              <Press
                accessibilityLabel={a ? "ملاحظة متابعة" : "Follow-up note"}
                onPress={() => setNoteFor({ patientId: form.patientId!, name, phone, source: "patient" })}
                style={{ height: 40, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Icon name="bell" size={16} />
                <Txt size={13} weight="600">
                  {a ? "متابعة" : "Follow-up"}
                </Txt>
              </Press>
            ) : null}
            <Press
              accessibilityLabel={a ? "اقفل" : "Close"}
              onPress={onClose}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: "#F1F5F9",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Txt size={20} weight="600">
                ×
              </Txt>
            </Press>
          </View>
          {patient && patient.alerts.length ? (
            <View style={{ flexDirection: "row", gap: 6 }}>
              <View
                style={{
                  height: 26,
                  paddingHorizontal: 10,
                  borderRadius: 13,
                  backgroundColor: "#FEE2E2",
                  justifyContent: "center",
                }}
              >
                <Txt size={12} weight="600" color="#991B1B">
                  {`⚠ ${patient.alerts[0]}`}
                </Txt>
              </View>
            </View>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: "row" }}>
            {TABS.map((t) => {
              const on = t.id === tab;
              return (
                <Press
                  key={t.id}
                  onPress={() => {
                    setTab(t.id);
                    setWarn("");
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  style={{ height: 46, paddingHorizontal: 13, justifyContent: "center" }}
                >
                  <Txt size={14} weight="600" color={on ? "#111318" : "#64748B"}>
                    {a ? t.ar : t.en}
                  </Txt>
                  {on ? (
                    <View style={{ position: "absolute", left: 13, right: 13, bottom: 0, height: 3, borderRadius: 2, backgroundColor: "#111318" }} />
                  ) : null}
                </Press>
              );
            })}
          </ScrollView>
        </View>

        {tab === "ins" && before ? (
          <VisitInsurance patientId={String(before.patientId || "")} />
        ) : tab !== "app" && tab !== "ins" && before ? (
          <VisitPane tab={tab} booking={before as Row & { id: string }} today={today} onGoTab={setTab} />
        ) : (
        <>
        <ScrollView
          contentContainerStyle={{ padding: 16, gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          {!hasPatient ? (
            <Card gap={10}>
              <Label>{a ? "المريض" : "Patient"}</Label>
              <View
                style={{
                  height: 48,
                  borderRadius: 14,
                  backgroundColor: "#F5F6F8",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingHorizontal: 12,
                }}
              >
                <Txt size={16} color="#64748B">
                  ⌕
                </Txt>
                <TextInput
                  value={q}
                  onChangeText={setQ}
                  placeholder={
                    a
                      ? "الاسم، أو أي جزء من الموبايل"
                      : "Name, or any part of the phone"
                  }
                  placeholderTextColor="#94A3B8"
                  accessibilityLabel={a ? "دوّر على مريض" : "Search patients"}
                  style={inputStyle}
                />
              </View>
              {book.phase === "loading" && !found.length ? (
                <Spinner size={22} />
              ) : null}
              {found.map((p) => {
                const av = avatarOf(p.name);
                return (
                  <Press
                    key={p.id}
                    onPress={() => {
                      set({
                        patientId: p.id,
                        newPatient: null,
                        patientKind: "old",
                      });
                      setQ("");
                    }}
                    style={{
                      minHeight: 52,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: "#EEF1F5",
                      backgroundColor: "#FFFFFF",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                      paddingHorizontal: 12,
                    }}
                  >
                    <View
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 17,
                        backgroundColor: "#EEF2F6",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Txt m size={12} weight="700">
                        {av.initials}
                      </Txt>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Txt size={15} weight="600" numberOfLines={1}>
                        {p.name}
                      </Txt>
                      {p.phone ? (
                        <Txt size={13} color="#64748B">
                          {phoneShown(p.phone, lang)}
                        </Txt>
                      ) : null}
                    </View>
                  </Press>
                );
              })}
              <Press
                onPress={() => {
                  const typed = q.trim();
                  const digits = typed.replace(/[\s-]/g, "");
                  const isPhone = /^\+?\d{6,}$/.test(digits);
                  set({
                    patientId: null,
                    newPatient: {
                      name: isPhone ? "" : typed,
                      phone: isPhone ? typed : "",
                    },
                    patientKind: "new",
                  });
                  setQ("");
                }}
                style={{
                  height: 48,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderStyle: "dashed",
                  borderColor: "#94A3B8",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Txt size={15} weight="600">
                  {`${a ? "+ مريض جديد" : "+ New patient"}${q.trim() ? ` “${q.trim()}”` : ""}`}
                </Txt>
              </Press>
            </Card>
          ) : null}

          {form.newPatient ? (
            <Card gap={10}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <Label>{a ? "مريض جديد" : "New patient"}</Label>
                <Press
                  onPress={() => set({ newPatient: null, patientKind: "old" })}
                  style={{
                    height: 32,
                    paddingHorizontal: 10,
                    justifyContent: "center",
                  }}
                >
                  <Txt size={13} weight="600" color="#64748B">
                    {a ? "غيّر" : "Change"}
                  </Txt>
                </Press>
              </View>
              {(["name", "phone"] as const).map((k) => (
                <View
                  key={k}
                  style={{
                    height: 48,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: "#E2E8F0",
                    paddingHorizontal: 12,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <TextInput
                    value={form.newPatient![k]}
                    onChangeText={(v) =>
                      set({ newPatient: { ...form.newPatient!, [k]: v } })
                    }
                    placeholder={
                      k === "name"
                        ? a
                          ? "الاسم بالكامل"
                          : "Full name"
                        : a
                          ? "الموبايل"
                          : "Mobile"
                    }
                    placeholderTextColor="#94A3B8"
                    keyboardType={k === "phone" ? "phone-pad" : "default"}
                    accessibilityLabel={
                      k === "name"
                        ? a
                          ? "الاسم"
                          : "Name"
                        : a
                          ? "الموبايل"
                          : "Mobile"
                    }
                    style={inputStyle}
                  />
                </View>
              ))}
            </Card>
          ) : patient && !before ? (
            <Press
              onPress={() => set({ patientId: null })}
              style={{
                alignSelf: "flex-start",
                height: 32,
                justifyContent: "center",
              }}
            >
              <Txt size={13} weight="600" color="#64748B">
                {a ? "غيّر المريض" : "Change patient"}
              </Txt>
            </Press>
          ) : null}

          {chairOnly ? (
            <Card gap={6}>
              <Txt size={13} color="#64748B">
                {a ? "المريض على الكرسي: الميعاد نفسه مش بيتغير، الحالة بس." : "The patient is in the chair: the booking stays as it is, only the stage moves."}
              </Txt>
              {statusCard}
            </Card>
          ) : closed ? (
            <Card gap={6}>
              <Txt size={15} weight="600">
                {a
                  ? "الزيارة دي مينفعش تتنقل من هنا"
                  : "This visit can't be moved from here"}
              </Txt>
              <Txt size={13} color="#64748B">
                {a
                  ? "على الكرسي، خلصت، اتلغت أو مجاش."
                  : "It is in the chair, finished, cancelled or a no-show."}
              </Txt>
            </Card>
          ) : (
            <>
              <Card>
                <View style={{ gap: 8 }}>
                  <Label>{a ? "الدكتور" : "Dentist"}</Label>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {columns.map((c) => (
                      <Chip
                        key={c.id || "general"}
                        on={form.column === c.id}
                        onPress={() =>
                          set({ column: c.id, time: before ? form.time : null })
                        }
                        label={c.name}
                        dot={c.color}
                      />
                    ))}
                  </ScrollView>
                </View>
                <View style={{ gap: 8 }}>
                  <Label>{a ? "اليوم" : "Day"}</Label>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {days.map((d) => {
                      const p = pill(form.date === d);
                      return (
                        <Press
                          key={d}
                          onPress={() =>
                            set({
                              date: d,
                              time:
                                before && d === String(before.date)
                                  ? minutesOf(before)
                                  : null,
                            })
                          }
                          accessibilityState={{ selected: form.date === d }}
                          style={{
                            width: 58,
                            height: 62,
                            borderRadius: 16,
                            borderWidth: 1,
                            borderColor: p.borderColor,
                            backgroundColor: p.backgroundColor,
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 2,
                          }}
                        >
                          <Txt
                            size={12}
                            weight="600"
                            color={p.ink}
                            opacity={0.75}
                            numberOfLines={1}
                          >
                            {dayChipWord(d, today, lang)}
                          </Txt>
                          <Txt m size={18} weight="700" color={p.ink}>
                            {String(dayNumber(d))}
                          </Txt>
                        </Press>
                      );
                    })}
                  </ScrollView>
                </View>
                <View style={{ gap: 8 }}>
                  <Label>{a ? "مدة الجلسة" : "Session length"}</Label>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    {LENGTHS.map((l) => {
                      const p = pill(form.len === l);
                      return (
                        <Press
                          key={l}
                          onPress={() => set({ len: l })}
                          accessibilityState={{ selected: form.len === l }}
                          style={{
                            flex: 1,
                            height: 44,
                            borderRadius: 12,
                            borderWidth: 1,
                            borderColor: p.borderColor,
                            backgroundColor: p.backgroundColor,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Txt size={14} weight="600" color={p.ink}>
                            {a ? `${l} د` : `${l}m`}
                          </Txt>
                        </Press>
                      );
                    })}
                  </View>
                </View>
              </Card>

              <Card gap={12}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                  }}
                >
                  <Txt size={15} weight="600">
                    {a ? "الميعاد" : "Time"}
                  </Txt>
                  <Txt size={13} color="#64748B">
                    {form.time === null
                      ? a
                        ? "الأحمر = محجوز"
                        : "Red = taken"
                      : `${clock(form.time, lang)} – ${clock(form.time + form.len, lang)}`}
                  </Txt>
                </View>
                {groups.map((g) => (
                  <View key={g.key} style={{ gap: 8 }}>
                    <Txt
                      size={12}
                      weight="600"
                      color="#64748B"
                      style={{ letterSpacing: a ? 0 : 0.5 }}
                    >
                      {g.label}
                    </Txt>
                    <View
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
                    >
                      {g.slots.map((s) => {
                        const off = s.taken && !s.picked;
                        return (
                          <Press
                            key={s.t}
                            disabled={off}
                            onPress={() => set({ time: s.t })}
                            accessibilityLabel={clock(s.t, lang)}
                            accessibilityState={{
                              selected: s.picked,
                              disabled: off,
                            }}
                            style={{
                              width: "23.5%",
                              height: 44,
                              borderRadius: 12,
                              borderWidth: 1,
                              borderColor: s.picked
                                ? "#EAB308"
                                : off
                                  ? "#FEE2E2"
                                  : "#E2E8F0",
                              backgroundColor: s.picked
                                ? "#FACC15"
                                : off
                                  ? "#FEE2E2"
                                  : "#FFFFFF",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Txt
                              size={14}
                              weight="600"
                              color={
                                s.picked
                                  ? "#1A1206"
                                  : off
                                    ? "#B91C1C"
                                    : "#0F172A"
                              }
                              style={
                                off
                                  ? { textDecorationLine: "line-through" }
                                  : undefined
                              }
                            >
                              {s.label}
                            </Txt>
                          </Press>
                        );
                      })}
                    </View>
                  </View>
                ))}
                <View style={{ flexDirection: "row", gap: 14 }}>
                  {[
                    ["#FEE2E2", a ? "محجوز" : "Booked"],
                    ["#FACC15", a ? "اختيارك" : "Your pick"],
                  ].map(([c, t]) => (
                    <View
                      key={t}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <View
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 3,
                          backgroundColor: c,
                        }}
                      />
                      <Txt size={12} color="#64748B">
                        {t}
                      </Txt>
                    </View>
                  ))}
                </View>
              </Card>

              {form.patientId ? (
                <AgreedWork
                  key={form.patientId}
                  patientId={form.patientId}
                  before={before}
                  today={today}
                  ticked={form.planItems}
                  onTick={(items) =>
                    setForm((f) => {
                      const was = f.planItems ?? [];
                      const auto = !f.reason || f.reason === reasonFor(was);
                      return {
                        ...f,
                        planItems: items,
                        ...(auto ? { reason: reasonFor(items) } : {}),
                        ...(!before && lengthFor(items) ? { len: lengthFor(items)! } : {}),
                      };
                    })
                  }
                />
              ) : null}

              {form.patientId ? (
                <ClaimLinkBox
                  key={`claims:${form.patientId}`}
                  patientId={form.patientId}
                  links={form.claimLinks ?? linksOf(before)}
                  onChange={(links) => set({ claimLinks: links })}
                />
              ) : null}

              <Card>
                <View style={{ gap: 8 }}>
                  <Label>{a ? "سبب الزيارة" : "Reason for the visit"}</Label>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {REASONS.map((r) => {
                      const word = a ? r.ar : r.en;
                      const on =
                        form.reason === word ||
                        form.reason === r.en ||
                        form.reason === r.ar;
                      return (
                        <Chip
                          key={r.en}
                          h={40}
                          on={on}
                          onPress={() => set({ reason: on ? "" : word })}
                          label={word}
                        />
                      );
                    })}
                  </ScrollView>
                </View>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {[
                    {
                      k: a ? "المريض" : "Patient",
                      v:
                        form.patientKind === "new"
                          ? a
                            ? "مريض جديد"
                            : "New patient"
                          : a
                            ? "مريض قديم"
                            : "Old patient",
                      tap: () =>
                        set({
                          patientKind:
                            form.patientKind === "new" ? "old" : "new",
                        }),
                    },
                    {
                      k: a ? "الشغل" : "Work",
                      v:
                        form.workKind === "followup"
                          ? a
                            ? "متابعة"
                            : "Follow-up"
                          : a
                            ? "شغل جديد"
                            : "New work",
                      tap: () =>
                        set({
                          workKind:
                            form.workKind === "followup" ? "new" : "followup",
                        }),
                    },
                  ].map((x) => (
                    <Press
                      key={x.k}
                      onPress={x.tap}
                      style={{
                        flex: 1,
                        minHeight: 52,
                        borderRadius: 14,
                        borderWidth: 1,
                        borderColor: "#E2E8F0",
                        backgroundColor: "#FFFFFF",
                        justifyContent: "center",
                        paddingHorizontal: 12,
                      }}
                    >
                      <Txt size={12} color="#64748B">
                        {x.k}
                      </Txt>
                      <Txt size={14} weight="600">
                        {x.v}
                      </Txt>
                    </Press>
                  ))}
                </View>
                {statusCard}
              </Card>
              {placeCard}
            </>
          )}

          <Card gap={10}>
            <Txt size={15} weight="600">
              {a ? "ملاحظة الزيارة" : "Visit note"}
            </Txt>
            {lines.map((l) => (
              <View key={l.id} style={{ flexDirection: "row", gap: 8 }}>
                <Txt
                  size={14}
                  weight="600"
                >{`${l.name || (a ? "النظام" : "System")}:`}</Txt>
                <Txt size={14} color="#334155" style={{ flex: 1 }}>
                  {l.text}
                </Txt>
              </View>
            ))}
            {!before && form.note ? (
              <Txt size={14} color="#334155">
                {form.note}
              </Txt>
            ) : null}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View
                style={{
                  flex: 1,
                  height: 44,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: "#E2E8F0",
                  paddingHorizontal: 12,
                  flexDirection: "row",
                  alignItems: "center",
                }}
              >
                <TextInput
                  value={lineDraft}
                  onChangeText={setLineDraft}
                  placeholder={a ? "اكتب سطرك…" : "Add your line…"}
                  placeholderTextColor="#94A3B8"
                  accessibilityLabel={a ? "زوّد سطر" : "Add a note line"}
                  style={inputStyle}
                />
              </View>
              <Press
                onPress={addLine}
                style={{
                  height: 44,
                  paddingHorizontal: 14,
                  borderRadius: 12,
                  backgroundColor: "#111318",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Txt size={14} weight="600" color="#FFFFFF">
                  {a ? "زوّد" : "Add"}
                </Txt>
              </Press>
            </View>
            <Txt size={12} color="#64748B">
              {a
                ? "بيتمضي باسمك · محدش يغيّر سطرك غيرك"
                : "Signed with your name · only you can change your line"}
            </Txt>
          </Card>
          {before ? <DeleteBooking appointmentId={String(before.id ?? "")} onDeleted={() => onSaved(form.date, form.column, null)} /> : null}
        </ScrollView>

        {closed && !chairOnly ? null : (
          <View
            style={{
              backgroundColor: "#FFFFFF",
              paddingTop: 12,
              paddingHorizontal: 16,
              paddingBottom: 20 + insets.bottom,
              borderTopWidth: 1,
              borderTopColor: "#E7EAF0",
              gap: 6,
            }}
          >
            {warn ? (
              <Txt
                size={13}
                color="#B45309"
                center
                accessibilityLiveRegion="polite"
              >
                {warn}
              </Txt>
            ) : null}
            <Press
              onPress={save}
              disabled={busy}
              accessibilityState={{ busy }}
              style={{
                height: 54,
                borderRadius: 16,
                backgroundColor: saved ? "#16A34A" : "#FACC15",
                alignItems: "center",
                justifyContent: "center",
                flexDirection: "row",
                gap: 10,
              }}
            >
              {busy ? (
                <Spinner size={22} color="#1A1206" />
              ) : (
                <Txt
                  size={16}
                  weight="600"
                  color={saved ? "#FFFFFF" : "#1A1206"}
                  numberOfLines={1}
                >
                  {saved ? `✓ ${mainText}` : mainText}
                </Txt>
              )}
            </Press>
          </View>
        )}
        </>
        )}
      </View>
      <NewNoteSheet key={noteFor ? `note:${noteFor.patientId}` : "note"} target={noteFor} onClose={() => setNoteFor(null)} />
    </View>
  );
}

/**
 * The booking's Insurance tab (owner, 2026-12-19): the patient file's own Insurance tab — the
 * patient's companies, each approval with its services, and "Take the patient's share".
 */
function VisitInsurance({ patientId }: { patientId: string }) {
  const { lang } = useSession();
  const book = usePatientBook();
  const visit = useDeskVisit(patientId);
  const lists = useNewPatientLists(true);
  const ids = book.extras.get(patientId)?.insurers ?? [];
  const names = ids.map((id) => {
    const p = lists.payers.find((x) => x.id === id);
    return p ? (lang === "ar" && p.nameAr ? p.nameAr : p.name) : id;
  });
  return <InsuranceTab patientId={patientId} insurers={names.join(" · ")} visit={visit} />;
}

/**
 * "Insurance approval" (owner, 2026-12-19): the patient's approved services not done yet, ticked
 * for the ones this visit is for — the website's pop-up link. Hidden when the patient has none.
 */
function ClaimLinkBox({ patientId, links, onChange }: { patientId: string; links: ClaimLink[]; onChange: (links: ClaimLink[]) => void }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const { claims, payers } = usePatientClaims(patientId, true);
  const offers = useMemo(() => (claims ? linkOffers(claims, payers, links, lang) : []), [claims, payers, links, lang]);
  if (!offers.length) return null;
  return (
    <Card gap={10}>
      <View style={{ gap: 2 }}>
        <Label>{a ? "موافقة التأمين" : "Insurance approval"}</Label>
        <Txt size={13} color="#64748B">
          {a ? "علّم الخدمة اللي الزيارة دي عشانها. لما الزيارة تخلص، الخدمة بتتعلّم إنها خلصت في الموافقة." : "Tick the service this visit is for. When the visit is done, the service is marked done on the approval."}
        </Txt>
      </View>
      {offers.map((o) => (
        <View key={o.claimId} style={{ gap: 6 }}>
          <Txt size={14} weight="700">
            {o.title}
          </Txt>
          {o.lines.map((l) => {
            const on = isLinked(links, o.claimId, l.line);
            return (
              <Press
                key={l.line}
                onPress={() => onChange(toggleLink(links, o.claimId, l.line))}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${l.label} · ${o.title}`}
                style={{ minHeight: 48, borderRadius: 14, borderWidth: on ? 1.5 : 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#F1F5F9" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 }}
              >
                <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: on ? "#111318" : "#94A3B8", backgroundColor: on ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                  {on ? (
                    <Txt size={13} weight="700" color="#FFFFFF">
                      ✓
                    </Txt>
                  ) : null}
                </View>
                <Txt size={14} weight="600" style={{ flex: 1 }} numberOfLines={2}>
                  {l.label}
                </Txt>
                <Txt m size={13} color="#475569">
                  {l.amount}
                </Txt>
              </Press>
            );
          })}
        </View>
      ))}
    </Card>
  );
}

/**
 * "Agreed work" (desk part 11): the patient's plan jobs not booked yet, by plan visit, with ticks.
 * Ticking records which jobs this booking is for; booking never charges (the dentist's Start does).
 * Hidden when the patient has nothing agreed.
 */
function AgreedWork({ patientId, before, today, ticked, onTick }: { patientId: string; before: Row | null; today: string; ticked: PlanItem[] | undefined; onTick: (items: PlanItem[]) => void }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const numbering = useToothNumbering();
  const plans = usePlans(patientId);
  const notes = usePatientNotesRaw(patientId, true);
  const visit = useDeskVisit(patientId);
  const editingId = before ? String(before.id ?? "") : null;
  const ready = plans !== null && notes !== null && visit.ready;
  const offer = useMemo(
    () => (ready ? agreedOffer(plans ?? [], notes ?? [], visit.bookings.map((b) => ({ id: String(b.id ?? ""), data: b as Record<string, unknown> })), today, editingId) : []),
    [ready, plans, notes, visit.bookings, today, editingId],
  );
  // The first ticks, once the offer is known (a new booking: the next plan visit).
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current || ticked !== undefined) return;
    started.current = true;
    if (offer.length) onTick(firstTicks(offer, before));
  }, [ready, offer, ticked, before, onTick]);
  if (!offer.length) return null;
  const on = ticked ?? [];
  return (
    <Card gap={10}>
      <Label>{a ? "الشغل المتفق عليه" : "Agreed work"}</Label>
      <Txt size={13} color="#64748B">
        {a ? "علّم اللي هيتعمل في الميعاد ده. الحجز مش بيحسب فلوس." : "Tick what this visit is for. Booking does not charge anything."}
      </Txt>
      {offer.map((g) => (
        <View key={`${g.planId}:${g.visit}`} style={{ gap: 6 }}>
          <Txt size={13} weight="700" color="#475569">
            {groupTitle(g, lang)}
          </Txt>
          {g.items.map((it) => {
            const yes = isTicked(on, it);
            const label = itemLine(it, numbering, lang);
            return (
              <Press
                key={`${it.lineId}:${it.visit}`}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: yes }}
                accessibilityLabel={label}
                onPress={() => onTick(toggle(on, it))}
                style={{ minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: yes ? "#111318" : "#E2E8F0", backgroundColor: yes ? "#F8FAFC" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12 }}
              >
                <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: "#111318", backgroundColor: yes ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                  {yes ? (
                    <Txt size={13} weight="700" color="#FFFFFF">
                      ✓
                    </Txt>
                  ) : null}
                </View>
                <Txt size={15} weight="600" style={{ flex: 1 }}>
                  {label}
                </Txt>
                {it.minutes ? (
                  <Txt size={13} color="#64748B">
                    {a ? `${it.minutes} د` : `${it.minutes} min`}
                  </Txt>
                ) : null}
              </Press>
            );
          })}
        </View>
      ))}
    </Card>
  );
}
