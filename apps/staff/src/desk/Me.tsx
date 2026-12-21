/**
 * Me on the desk app — design/desk-prototype/Main.dc.html (isMe): who is signed in, then language,
 * clinic and sign out, the same sheets as the dentist app's Me; Settings: receipts on WhatsApp by
 * themselves (off until turned on); Phone alerts: every new WhatsApp message (off until turned on)
 * and the website's alerts by kind (on until switched off, the same list the website's own page edits).
 */
import { useEffect, useState } from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useReceiptAuto } from "~/data/deskPrefs";
import { startBackground, stopBackground } from "~/data/smsBackground";
import { available as smsAvailable, askPermission as askSmsPermission } from "~/data/smsPhone";
import { onStats, onSwitch, readStats, senderClinic, sendWaiting, setSender, type SmsStats, waitingCount } from "~/data/smsSender";
import { askForToken, pushPermission } from "~/data/push";
import { sendToken } from "~/data/pushMark";
import { useSession } from "~/data/SessionProvider";
import { mayUseDeskApp } from "~/logic/access";
import { initialsOf } from "~/logic/card";
import { deskAlertRows, toggleDeskGroup } from "~/logic/desk/alerts";
import { lastRunWords } from "~/logic/desk/sms";
import { type PushPermission } from "~/logic/push";
import { roleLabel, t } from "~/logic/strings";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Sheet } from "~/ui/Sheet";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

export default function DeskMe() {
  const { session, lang, access, role, setLanguage, chooseClinic, signOut, mutes, setMutes, newMessageAlert, setNewMessageAlert } = useSession();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<"lang" | "clinic" | "out" | null>(null);
  const [receiptAuto, setReceiptAuto] = useReceiptAuto();
  // A switch moves the moment it is tapped; the saved list takes over once it is back.
  const [tapped, setTapped] = useState<string[] | null>(null);
  const [newTapped, setNewTapped] = useState<boolean | null>(null);
  const [phone, setPhone] = useState<PushPermission>("granted");
  const [smsFor, setSmsFor] = useState("");
  const [smsBusy, setSmsBusy] = useState(false);
  const [smsStats, setSmsStats] = useState<SmsStats | null>(null);
  const [smsWaiting, setSmsWaiting] = useState(0);
  const smsClinic = session.phase === "in" ? session.clinicId : "";
  useEffect(() => {
    let live = true;
    senderClinic().then((c) => live && setSmsFor(c));
    readStats().then((st) => live && setSmsStats(st));
    const a = onSwitch((c) => setSmsFor(c));
    const b = onStats((st) => {
      setSmsStats(st);
      if (smsClinic) waitingCount(smsClinic).then((n) => live && setSmsWaiting(n));
    });
    if (smsClinic) waitingCount(smsClinic).then((n) => live && setSmsWaiting(n));
    return () => {
      live = false;
      a();
      b();
    };
  }, [smsClinic]);
  useEffect(() => {
    let live = true;
    pushPermission().then((p) => live && setPhone(p));
    return () => {
      live = false;
    };
  }, []);
  if (session.phase !== "in") return null;
  const ar = lang === "ar";
  const muted = tapped ?? mutes;
  const newOn = newTapped ?? newMessageAlert;
  const notSaved = () => say(ar ? "ما اتحفظش. جرّب تاني." : "Not saved. Try again.");
  const flipGroup = async (groupId: string) => {
    const next = toggleDeskGroup(muted, groupId);
    setTapped(next);
    const ok = await setMutes(next);
    setTapped(null);
    if (!ok) notSaved();
  };
  const flipNew = async () => {
    const next = !newOn;
    setNewTapped(next);
    const ok = await setNewMessageAlert(next);
    setNewTapped(null);
    if (!ok) notSaved();
    // Turning it on is the moment to make sure this phone can ring at all.
    if (ok && next && phone !== "granted") await turnOn();
  };
  const turnOn = async () => {
    // The phone's own question while it still allows one; after that only its settings can.
    const token = await askForToken(true);
    const now = await pushPermission();
    setPhone(now);
    if (token) void sendToken(session.uid, token);
    else if (now !== "granted") Linking.openSettings().catch(() => {});
  };
  const smsOn = !!smsFor && smsFor === session.clinicId;
  const flipSms = async () => {
    if (smsBusy) return;
    setSmsBusy(true);
    try {
      if (smsOn) {
        if (await setSender("")) await stopBackground();
        else notSaved();
        return;
      }
      if (!(await askSmsPermission())) {
        say(ar ? "لازم تسمح للتطبيق يبعت رسايل من إعدادات الموبايل." : "Allow the app to send texts in the phone's settings.");
        Linking.openSettings().catch(() => {});
        return;
      }
      // The wake-up push needs alerts allowed on this phone.
      if (phone !== "granted") await turnOn();
      if (await setSender(session.clinicId)) await startBackground();
      else notSaved();
    } finally {
      setSmsBusy(false);
    }
  };
  const toggle = (key: string, label: string, sub: string, on: boolean, onPress: () => void, first: boolean) => (
    <Press
      key={key}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: "#EEF2F6" }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt weight="600">{label}</Txt>
        <Txt size={13} color="#64748B" lh={1.4}>
          {sub}
        </Txt>
      </View>
      <View style={{ width: 50, height: 30, borderRadius: 15, backgroundColor: on ? "#16A34A" : "#CBD5E1", padding: 3, alignItems: on ? "flex-end" : "flex-start" }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: "#FFFFFF" }} />
      </View>
    </Press>
  );
  const clinics = (access ?? []).filter((a) => mayUseDeskApp(a.role)).sort((a, b) => a.clinicName.localeCompare(b.clinicName));
  const canSwitch = session.canSwitch && clinics.length > 1;

  const pickLang = async (next: "en" | "ar") => {
    setSheet(null);
    if (next === lang) return;
    if (!(await setLanguage(next))) say(ar ? "لم يُحفظ. حاول مرة أخرى." : "Not saved. Try again.");
  };

  const choice = (key: string, label: string, sub: string, on: boolean, onPress: () => void) => (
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
      <View style={{ opacity: onPress && !danger ? 1 : 0, transform: [{ scaleX: ar ? -1 : 1 }] }}>
        <Icon name="chevronRight" size={16} color="#94A3B8" width={2.4} />
      </View>
    </Press>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView contentContainerStyle={{ paddingTop: Math.max(24, insets.top + 8), paddingHorizontal: 16, paddingBottom: 24, gap: 16 }}>
        <Txt m size={20} weight="700">
          {ar ? "أنا" : "Me"}
        </Txt>
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, flexDirection: "row", alignItems: "center", gap: 12 }, shadow.card]}>
          <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
            <Txt m size={18} weight="700" color="#FACC15" center>
              {initialsOf(session.me.name)}
            </Txt>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt size={16} weight="600">
              {session.me.name}
            </Txt>
            <Txt size={13} color="#64748B">
              {t("me.role", lang, { role: roleLabel(role, lang), clinic: session.clinicName })}
            </Txt>
          </View>
        </View>
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 4, paddingHorizontal: 16 }, shadow.hairline]}>
          {row(ar ? "اللغة" : "Language", ar ? "العربية" : "English", () => setSheet("lang"), true)}
          {row(t("me.clinic", lang), session.clinicName, canSwitch ? () => setSheet("clinic") : null, false)}
          {row(t("me.signOut", lang), "", () => setSheet("out"), false, true)}
        </View>
        <Txt size={13} weight="600" color="#64748B">
          {ar ? "الإعدادات" : "Settings"}
        </Txt>
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 12, paddingHorizontal: 16 }, shadow.hairline]}>
          <Press
            accessibilityRole="switch"
            accessibilityState={{ checked: receiptAuto }}
            onPress={() => setReceiptAuto(!receiptAuto)}
            style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt>{ar ? "ابعت الإيصال على واتساب لوحده" : "Send receipts on WhatsApp by themselves"}</Txt>
              <Txt size={13} color="#64748B" lh={1.4}>
                {ar ? "بعد كل دفعة الإيصال يروح للمريض من غير ما تدوس. مقفول من الأول." : "After each payment the receipt goes to the patient without a tap. Off to start with."}
              </Txt>
            </View>
            <View style={{ width: 50, height: 30, borderRadius: 15, backgroundColor: receiptAuto ? "#16A34A" : "#CBD5E1", padding: 3, alignItems: receiptAuto ? "flex-end" : "flex-start" }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: "#FFFFFF" }} />
            </View>
          </Press>
        </View>
        <Txt size={13} weight="600" color="#64748B">
          {ar ? "رسائل SMS" : "Text messages (SMS)"}
        </Txt>
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 4, paddingHorizontal: 16 }, shadow.hairline]}>
          {smsAvailable() ? (
            toggle(
              "sms",
              ar ? "ابعت SMS من الموبايل ده" : "Send SMS from this phone",
              ar ? "رسايل المرضى تطلع من شريحة الموبايل ده وتتحسب على رصيدها." : "Patient texts go out from this phone's SIM, paid from its credit.",
              smsOn,
              flipSms,
              true
            )
          ) : (
            <View style={{ minHeight: 56, paddingVertical: 12, gap: 2 }}>
              <Txt weight="600">{ar ? "ابعت SMS من الموبايل ده" : "Send SMS from this phone"}</Txt>
              <Txt size={13} color="#64748B" lh={1.4}>
                {ar ? "الموبايل ده مش بيقدر يبعت SMS (مفيش شريحة)." : "This phone cannot send SMS (no SIM service)."}
              </Txt>
            </View>
          )}
          {smsOn ? (
            <View style={{ borderTopWidth: 1, borderTopColor: "#EEF2F6", paddingVertical: 12, gap: 10 }}>
              <Txt size={14} lh={1.45}>
                {lastRunWords(lang, smsStats?.at ?? 0, smsStats?.sent ?? 0, smsStats?.tried ?? 0, smsStats?.problem ?? "", Date.now())}
              </Txt>
              <Txt size={13} color="#64748B" lh={1.4}>
                {ar ? `مستني: ${smsWaiting} · اتبعت من الموبايل ده: ${smsStats?.total ?? 0}` : `Waiting: ${smsWaiting} · Sent from this phone: ${smsStats?.total ?? 0}`}
              </Txt>
              <Press onPress={() => void sendWaiting("button")} style={{ height: 44, borderRadius: 12, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
                <Txt size={15} weight="600" color="#FFFFFF">
                  {ar ? "ابعت اللي مستني دلوقتي" : "Send what is waiting now"}
                </Txt>
              </Press>
            </View>
          ) : null}
        </View>
        <Txt size={13} color="#64748B" lh={1.4}>
          {ar
            ? "سيب الموبايل ده على النت والشاحن. إيه الرسايل اللي تطلع بيتحدد من الموقع: الإعدادات ← الرسائل النصية."
            : "Keep this phone online and charging. Which texts go out is set on the website: Settings → SMS."}
        </Txt>
        <Txt size={13} weight="600" color="#64748B">
          {ar ? "تنبيهات الموبايل" : "Phone alerts"}
        </Txt>
        {phone !== "granted" ? (
          <View style={{ paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16, backgroundColor: "#FEF3C7", gap: 10 }}>
            <Txt size={15} lh={1.45} color="#92400E">
              {ar ? "الموبايل مش بيسمح للتطبيق ده يبعت تنبيهات." : "This phone does not let the app send alerts."}
            </Txt>
            <Press onPress={turnOn} style={{ height: 44, borderRadius: 12, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
              <Txt size={15} weight="600" color="#FFFFFF">
                {ar ? "شغّل التنبيهات" : "Turn alerts on"}
              </Txt>
            </Press>
          </View>
        ) : null}
        <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 4, paddingHorizontal: 16 }, shadow.hairline]}>
          {toggle(
            "new",
            ar ? "كل رسالة واتساب جديدة" : "Every new WhatsApp message",
            ar ? "حتى لو البوت رد. مقفول من الأول." : "Even when the bot answers. Off to start with.",
            newOn,
            flipNew,
            true
          )}
          {deskAlertRows(muted, lang).map((r) => toggle(r.id, r.label, r.sub, r.on, () => flipGroup(r.id), false))}
        </View>
        <Txt size={13} color="#64748B" lh={1.4}>
          {ar ? "اللي تقفله هنا بيتقفل ليك إنت بس، وعلى الموقع كمان." : "What you switch off here is off for you only, on the website too."}
        </Txt>
      </ScrollView>

      <Sheet open={sheet === "lang"} title={ar ? "اللغة" : "Language"} sub={ar ? "التطبيق كله يتغيّر، والعربية تُقرأ من اليمين لليسار." : "The whole app changes, Arabic reads right to left."} onClose={() => setSheet(null)}>
        {choice("en", "English", "Left to right", lang === "en", () => pickLang("en"))}
        {choice("ar", "العربية", "من اليمين لليسار", lang === "ar", () => pickLang("ar"))}
      </Sheet>

      <Sheet
        open={sheet === "clinic"}
        title={t("me.clinic", lang)}
        sub={clinics.length === 2 ? t("me.clinicSubTwo", lang) : t("me.clinicSub", lang, { count: clinics.length })}
        onClose={() => setSheet(null)}>
        {clinics.map((c) =>
          choice(c.clinicId, c.clinicName, roleLabel(c.role, lang), c.clinicId === session.clinicId, () => {
            setSheet(null);
            if (c.clinicId !== session.clinicId) chooseClinic(c.clinicId);
          })
        )}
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
