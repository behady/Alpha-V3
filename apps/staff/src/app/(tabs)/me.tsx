/**
 * Me — design/prototype/Me.dc.html: the top row, the clock card, my notes, my month, my lab cases and
 * the settings card (phone alerts, language, clinic, sign out).
 */
import type { CallReminder, NoteViewer } from "@/lib/callReminders";
import { holdsPermission } from "@/lib/permissions";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { askForToken, pushPermission } from "~/data/push";
import { sendToken } from "~/data/pushMark";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { mayUseDentistApp } from "~/logic/access";
import { alertRows, alertSummary, toggleGroup } from "~/logic/alerts";
import { initialsOf } from "~/logic/card";
import { motionView } from "~/logic/motion";
import { alertsBlockedLine, type PushPermission } from "~/logic/push";
import { roleLabel, t } from "~/logic/strings";
import type { Switches } from "~/logic/switches";
import { ClockCard } from "~/ui/ClockCard";
import { DueNoteSheet } from "~/ui/DueNoteSheet";
import { MyLabCard } from "~/ui/MyLabCard";
import { MyMonthCard } from "~/ui/MyMonthCard";
import { MyNotesCard } from "~/ui/MyNotesCard";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Sheet } from "~/ui/Sheet";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

export default function Me() {
  const { session, lang, access, permissions, mutes, setMutes, setLanguage, motion, switches, setSwitch, chooseClinic, signOut } = useSession();
  /** A switch as just tapped, until the saved one catches up. */
  const [flipped, setFlipped] = useState<Partial<Switches>>({});
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<"alerts" | "lang" | "clinic" | "out" | null>(null);
  const { today } = useClock();
  const [note, setNote] = useState<{ note: CallReminder; me: NoteViewer } | null>(null);
  /** The switches as just tapped, until the saved list catches up. */
  const [tapped, setTapped] = useState<string[] | null>(null);
  // A tap on a note's phone alert lands here with the note to open (`t` tells two taps apart).
  const asked = useLocalSearchParams<{ note?: string; t?: string }>();
  const askedKey = typeof asked.note === "string" && asked.note ? `${asked.note}|${asked.t ?? ""}` : "";
  const [openedKey, setOpenedKey] = useState("");
  // Whether the phone itself lets this app alert, looked at each time the switches are opened.
  const [phoneAlerts, setPhoneAlerts] = useState<PushPermission>("granted");
  useEffect(() => {
    if (sheet !== "alerts") return;
    let live = true;
    pushPermission().then((p) => {
      if (live) setPhoneAlerts(p);
    });
    return () => {
      live = false;
    };
  }, [sheet]);
  if (session.phase !== "in") return null;

  const clinics = (access ?? []).filter((a) => mayUseDentistApp(a.role, a.staff)).sort((a, b) => a.clinicName.localeCompare(b.clinicName));
  const role = access?.find((a) => a.clinicId === session.clinicId)?.role ?? "Dentist";
  const canSwitch = session.canSwitch && clinics.length > 1;
  const ar = lang === "ar";
  const muted = tapped ?? mutes;
  const notSaved = () => say(ar ? "ما اتحفظش. جرّب تاني." : "Not saved. Try again.");
  const flip = async (groupId: string) => {
    const next = toggleGroup(muted, groupId);
    setTapped(next);
    const ok = await setMutes(next);
    setTapped(null);
    if (!ok) notSaved();
  };
  const turnOn = async () => {
    // The phone's own question while it still allows one; after that only its settings can.
    const token = await askForToken(true);
    const now = await pushPermission();
    setPhoneAlerts(now);
    if (token) void sendToken(session.uid, token);
    else if (now !== "granted") Linking.openSettings().catch(() => {});
  };
  const pickLang = async (next: "en" | "ar") => {
    setSheet(null);
    if (next === lang) return;
    if (!(await setLanguage(next))) notSaved();
  };
  const option = (key: string, label: string, sub: string, on: boolean, onPress: () => void) => (
    <Press
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={{ minHeight: 64, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: on ? "#FACC15" : "#E2E8F0", backgroundColor: on ? "#FFFBEB" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt weight="600">{label}</Txt>
        <Txt size={13} color="#64748B">
          {sub}
        </Txt>
      </View>
      <View style={{ opacity: on ? 1 : 0 }}>
        <Icon name="tick" size={22} color="#7A5C00" width={2.6} />
      </View>
    </Press>
  );

  const shown: Switches = { ...switches, ...flipped };
  const flipSwitch = (name: keyof Switches) => {
    const next = !shown[name];
    setFlipped((f) => ({ ...f, [name]: next }));
    void setSwitch(name, next).then((ok) => {
      // Saved: the saved one stands. Not saved: back to what it was, and say so.
      setFlipped((f) => {
        const rest = { ...f };
        delete rest[name];
        return rest;
      });
      if (!ok) notSaved();
    });
  };

  const row = (label: string, value: string, onPress: (() => void) | null, first: boolean, danger = false) => (
    <Press
      onPress={onPress ?? (() => {})}
      disabled={!onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, borderTopWidth: first ? 0 : 1, borderTopColor: "#EEF2F6" }}>
      <Txt weight={danger ? "600" : "400"} color={danger ? "#B91C1C" : "#0F172A"} style={{ flex: 1 }}>
        {label}
      </Txt>
      {value ? (
        <Txt size={14} color="#64748B" style={{ maxWidth: 200 }}>
          {value}
        </Txt>
      ) : null}
      <View style={{ opacity: onPress && !danger ? 1 : 0, transform: [{ scaleX: lang === "ar" ? -1 : 1 }] }}>
        <Icon name="chevronRight" size={16} color="#94A3B8" width={2.4} />
      </View>
    </Press>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView>
        <View style={{ paddingTop: Math.max(24, insets.top + 8), paddingHorizontal: 16, paddingBottom: 8, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
            <Txt m size={18} weight="700" color="#FACC15" center>
              {initialsOf(session.me.name)}
            </Txt>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt m size={20} weight="700">
              {session.me.name}
            </Txt>
            <Txt size={13} color="#64748B">
              {t("me.role", lang, { role: roleLabel(role, lang), clinic: session.clinicName })}
            </Txt>
          </View>
        </View>
        <View style={{ paddingTop: 8, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
          <ClockCard />
          <MyNotesCard onOpen={(n, who) => setNote({ note: n, me: who })} openId={askedKey && askedKey !== openedKey ? String(asked.note) : ""} onOpened={() => setOpenedKey(askedKey)} />
          <MyMonthCard />
          <MyLabCard />
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 4, paddingHorizontal: 16 }, shadow.hairline]}>
            {row(ar ? "تنبيهات الموبايل" : "Phone alerts", alertSummary(muted, lang), () => setSheet("alerts"), true)}
            {row(ar ? "اللغة" : "Language", ar ? "العربية" : "English", () => setSheet("lang"), false)}
            {row(ar ? "حركة الرسومات" : "Chart animations", motionView(motion, lang, "").countLine, () => router.push("/animations"), false)}
            {holdsPermission(role, permissions, "access.appointments") ? row(ar ? "حجوزات كل الدكاترة" : "Every dentist's bookings", shown.allBookings ? (ar ? "ظاهرة" : "Shown") : ar ? "حجوزاتي بس" : "Mine only", () => flipSwitch("allBookings"), false) : null}
            {row(ar ? "التنبيه الطبي في ملف المريض" : "Medical alert in the file", shown.hideAlert ? (ar ? "مخفي" : "Hidden") : ar ? "ظاهر" : "Shown", () => flipSwitch("hideAlert"), false)}
            {row(t("me.clinic", lang), session.clinicName, canSwitch ? () => setSheet("clinic") : null, false)}
            {row(t("me.signOut", lang), "", () => setSheet("out"), false, true)}
          </View>
        </View>
      </ScrollView>

      <DueNoteSheet note={note?.note ?? null} me={note?.me ?? { uid: "", role: "" }} today={today} onClose={() => setNote(null)} />

      <Sheet
        open={sheet === "alerts"}
        title={ar ? "تنبيهات الموبايل" : "Phone alerts"}
        sub={ar ? "اقفل التنبيهات اللي مش عايزها. الموقع بيمشي على نفس الاختيارات." : "Switch off the alerts you do not want. The website follows the same switches."}
        onClose={() => setSheet(null)}>
        {alertsBlockedLine(phoneAlerts, lang) ? (
          <View style={{ paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16, backgroundColor: "#FEF3C7", gap: 10 }}>
            <Txt size={15} lh={1.45} color="#92400E">
              {alertsBlockedLine(phoneAlerts, lang)}
            </Txt>
            <Press onPress={turnOn} style={{ height: 44, borderRadius: 12, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
              <Txt size={15} weight="600" color="#FFFFFF">
                {ar ? "شغّل التنبيهات" : "Turn alerts on"}
              </Txt>
            </Press>
          </View>
        ) : null}
        {alertRows(muted, lang).map((a) => (
          <Press
            key={a.id}
            accessibilityRole="switch"
            accessibilityState={{ checked: a.on }}
            accessibilityLabel={a.label}
            onPress={() => flip(a.id)}
            style={{ minHeight: 64, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt weight="600">{a.label}</Txt>
              <Txt size={13} color="#64748B">
                {a.sub}
              </Txt>
            </View>
            <View style={{ width: 50, height: 30, borderRadius: 999, backgroundColor: a.on ? "#16A34A" : "#CBD5E1", padding: 3, alignItems: a.on ? "flex-end" : "flex-start" }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: "#FFFFFF" }} />
            </View>
          </Press>
        ))}
      </Sheet>

      <Sheet open={sheet === "lang"} title={ar ? "اللغة" : "Language"} sub={ar ? "التطبيق كله بيتغيّر، والعربي بيتقري من اليمين للشمال." : "The whole app changes, Arabic reads right to left."} onClose={() => setSheet(null)}>
        {option("en", "English", "Left to right", lang === "en", () => pickLang("en"))}
        {option("ar", "العربية", "من اليمين لليسار", lang === "ar", () => pickLang("ar"))}
      </Sheet>

      <Sheet
        open={sheet === "clinic"}
        title={t("me.clinic", lang)}
        sub={clinics.length === 2 ? t("me.clinicSubTwo", lang) : t("me.clinicSub", lang, { count: clinics.length })}
        onClose={() => setSheet(null)}>
        {clinics.map((c) => {
          const on = c.clinicId === session.clinicId;
          return (
            <Press
              key={c.clinicId}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => {
                setSheet(null);
                if (!on) chooseClinic(c.clinicId);
              }}
              style={{ minHeight: 64, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: on ? "#FACC15" : "#E2E8F0", backgroundColor: on ? "#FFFBEB" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Txt weight="600">{c.clinicName}</Txt>
                <Txt size={13} color="#64748B">
                  {roleLabel(c.role, lang)}
                </Txt>
              </View>
              <View style={{ opacity: on ? 1 : 0 }}>
                <Icon name="tick" size={22} color="#7A5C00" width={2.6} />
              </View>
            </Press>
          );
        })}
      </Sheet>

      <Sheet open={sheet === "out"} title={t("me.signOutAsk", lang)} sub={t("me.signOutSub", lang)} onClose={() => setSheet(null)}>
        <Press onPress={signOut} style={{ height: 56, borderRadius: 16, backgroundColor: "#B91C1C", alignItems: "center", justifyContent: "center" }}>
          <Txt weight="600" color="#FFFFFF" center>
            {t("me.signOut", lang)}
          </Txt>
        </Press>
      </Sheet>
    </View>
  );
}
