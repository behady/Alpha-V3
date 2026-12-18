/**
 * Me on the desk app — design/desk-prototype/Main.dc.html (isMe): who is signed in, then language,
 * clinic and sign out, the same sheets as the dentist app's Me; Settings: receipts on WhatsApp by
 * themselves (off until turned on). Clock in, phone alerts and arranging the pages come later.
 */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useReceiptAuto } from "~/data/deskPrefs";
import { useSession } from "~/data/SessionProvider";
import { mayUseDeskApp } from "~/logic/access";
import { initialsOf } from "~/logic/card";
import { roleLabel, t } from "~/logic/strings";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Sheet } from "~/ui/Sheet";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

export default function DeskMe() {
  const { session, lang, access, role, setLanguage, chooseClinic, signOut } = useSession();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<"lang" | "clinic" | "out" | null>(null);
  const [receiptAuto, setReceiptAuto] = useReceiptAuto();
  if (session.phase !== "in") return null;
  const ar = lang === "ar";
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
