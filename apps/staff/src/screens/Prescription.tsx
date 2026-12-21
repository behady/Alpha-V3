/**
 * A new prescription, written on the phone: the diagnosis, then medicines picked from the clinic's
 * own list and the built-in one (the website's own list), each with its dose line. It saves the
 * website's own record, so the website lists it, prints it and sends it like one written there.
 */
import { holdsPermission } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { savePrescription, useDrugList } from "~/data/usePrescriptions";
import { addDrug, addOwnDrug, canSaveRx, doseText, dropDrug, drugChoices, newRx, noteText, rxFields, setDose, setNote, RX_MAX_DRUGS } from "~/logic/rx";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { procCard } from "~/ui/proc/TeethCard";
import { SpeakButton } from "~/ui/SpeakButton";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;

export function Prescription({ patientId, name }: { patientId: string; name: string }) {
  const { session, lang, uid, role, permissions, personName } = useSession();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { today } = useClock();
  const all = useDrugList();
  const [rx, setRx] = useState(newRx);
  const [q, setQ] = useState("");
  // "Write it yourself": a medicine that is on no list, typed whole.
  const [own, setOwn] = useState<{ name: string; dose: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (session.phase !== "in") return null;
  const ar = lang === "ar";
  const clinicId = session.clinicId;
  const back = () => (router.canGoBack() ? router.back() : router.replace("/patients"));
  const mayWrite = holdsPermission(role, permissions, "clinical.edit");
  const full = rx.items.length >= RX_MAX_DRUGS;
  const choices = full ? [] : drugChoices(all, q, rx.items, lang);
  const typed = q.trim();
  // Arabic typed inside the English app still takes Cairo: the Latin face has no Arabic letters.
  const face = (text: string) => (ar || /[\u0600-\u06FF]/.test(text) ? { fontFamily: fonts.ar } : null);
  const input = { borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 14, paddingHorizontal: 16, fontSize: 16, color: "#0F172A", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left", backgroundColor: "#FFFFFF" } as const;

  const save = async () => {
    if (!canSaveRx(rx) || busy) return;
    setBusy(true);
    setError("");
    try {
      const how = await savePrescription(clinicId, rxFields(rx, { patientId, patientName: name, doctor: session.me.name || personName, uid: uid ?? "", today }));
      say(how === "queued" ? (ar ? "لا توجد إشارة — سيُحفظ عند عودتها" : "No signal — it will be saved when the signal is back") : ar ? "الروشتة اتحفظت" : "Prescription saved");
      back();
    } catch {
      setError(t("save.noPermission", lang));
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "web" ? undefined : "padding"} style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <View style={{ paddingTop: insets.top + 24, paddingHorizontal: 16, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Press onPress={back} accessibilityLabel={t("file.back", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }}>
          <Icon name={ar ? "chevronRight" : "chevronLeft"} size={20} width={2.4} />
        </Press>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt m size={20} weight="700" numberOfLines={1}>
            {ar ? "روشتة جديدة" : "New prescription"}
          </Txt>
          <Txt size={13} color="#64748B" numberOfLines={1}>
            {name}
          </Txt>
        </View>
      </View>
      {!mayWrite ? (
        <View style={{ padding: 24 }}>
          <Txt color="#475569" center lh={1.5}>
            {t("save.noPermission", lang)}
          </Txt>
        </View>
      ) : (
        <>
          <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
            <View style={[procCard, { padding: 16, gap: 8 }]}>
              <Txt size={13} weight="600" color="#64748B">
                {ar ? "التشخيص · اختياري" : "Diagnosis · optional"}
              </Txt>
              <View>
                <TextInput value={rx.diagnosis} onChangeText={(v) => setRx({ ...rx, diagnosis: v })} maxLength={300} placeholder={ar ? "مثال: خلع ضرس العقل" : "For example: wisdom tooth extraction"} placeholderTextColor="#94A3B8" accessibilityLabel={ar ? "التشخيص" : "Diagnosis"} style={[input, { height: 52, paddingEnd: 64 }, noOutline]} />
                <View style={{ position: "absolute", end: 6, top: 4 }}>
                  <SpeakButton shape="round" value={rx.diagnosis} onChange={(v) => setRx({ ...rx, diagnosis: v })} max={300} label={ar ? "قول التشخيص" : "Speak the diagnosis"} />
                </View>
              </View>
            </View>

            <View style={[procCard, { padding: 16, gap: 12 }]}>
              <Txt m size={20} weight="700">
                {ar ? "الأدوية" : "Medicines"}
              </Txt>
              {rx.items.map((it) => (
                <View key={it.id} style={{ padding: 12, borderRadius: 14, backgroundColor: "#F5F6F8", gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Txt weight="700" style={{ flex: 1, minWidth: 0 }} lh={1.35}>
                      {it.name}
                    </Txt>
                    <Press onPress={() => setRx(dropDrug(rx, it.id))} accessibilityLabel={ar ? `شيل ${it.name}` : `Remove ${it.name}`} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                      <Icon name="x" size={16} width={2.4} color="#475569" />
                    </Press>
                  </View>
                  <TextInput value={doseText(it, lang)} onChangeText={(v) => setRx(setDose(rx, it.id, v))} maxLength={200} multiline placeholder={ar ? "الجرعة: مثال قرص كل ٨ ساعات" : "Dose: for example 1 tablet every 8 hours"} placeholderTextColor="#94A3B8" accessibilityLabel={ar ? `جرعة ${it.name}` : `Dose of ${it.name}`} style={[input, { minHeight: 48, paddingVertical: 12, lineHeight: 22 }, face(doseText(it, lang)), noOutline]} />
                  <TextInput value={noteText(it, lang)} onChangeText={(v) => setRx(setNote(rx, it.id, v))} maxLength={200} multiline placeholder={ar ? "تعليمات · اختياري: مثال بعد الأكل" : "Instructions · optional: for example after food"} placeholderTextColor="#94A3B8" accessibilityLabel={ar ? `تعليمات ${it.name}` : `Instructions for ${it.name}`} style={[input, { minHeight: 48, paddingVertical: 12, lineHeight: 22, fontSize: 15 }, face(noteText(it, lang)), noOutline]} />
                </View>
              ))}
              {full ? (
                <Txt size={13} color="#64748B">
                  {ar ? `أقصى عدد ${RX_MAX_DRUGS} دواء في الروشتة.` : `A prescription holds up to ${RX_MAX_DRUGS} medicines.`}
                </Txt>
              ) : (
                <>
                  {own ? (
                    <View style={{ padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: "#111318", backgroundColor: "#FFFFFF", gap: 8 }}>
                      <Txt size={13} weight="600" color="#475569">
                        {ar ? "اكتب الدوا بنفسك" : "Write the medicine yourself"}
                      </Txt>
                      <TextInput value={own.name} onChangeText={(v) => setOwn({ ...own, name: v })} maxLength={120} autoFocus placeholder={ar ? "اسم الدوا" : "Medicine name"} placeholderTextColor="#94A3B8" accessibilityLabel={ar ? "اسم الدوا" : "Medicine name"} style={[input, { height: 52 }, face(own.name), noOutline]} />
                      <View>
                        <TextInput value={own.dose} onChangeText={(v) => setOwn({ ...own, dose: v })} maxLength={200} multiline placeholder={ar ? "الجرعة: مثال قرص كل ٨ ساعات" : "Dose: for example 1 tablet every 8 hours"} placeholderTextColor="#94A3B8" accessibilityLabel={ar ? "الجرعة" : "Dose"} style={[input, { minHeight: 52, paddingVertical: 14, paddingEnd: 60, lineHeight: 22 }, face(own.dose), noOutline]} />
                        <View style={{ position: "absolute", end: 6, top: 4 }}>
                          <SpeakButton shape="round" value={own.dose} onChange={(v) => setOwn({ ...own, dose: v })} max={200} label={ar ? "قول الجرعة" : "Speak the dose"} />
                        </View>
                      </View>
                      <View>
                        <TextInput value={own.note} onChangeText={(v) => setOwn({ ...own, note: v })} maxLength={200} multiline placeholder={ar ? "تعليمات · اختياري" : "Instructions · optional"} placeholderTextColor="#94A3B8" accessibilityLabel={ar ? "تعليمات" : "Instructions"} style={[input, { minHeight: 52, paddingVertical: 14, paddingEnd: 60, lineHeight: 22 }, face(own.note), noOutline]} />
                        <View style={{ position: "absolute", end: 6, top: 4 }}>
                          <SpeakButton shape="round" value={own.note} onChange={(v) => setOwn({ ...own, note: v })} max={200} label={ar ? "قول التعليمات" : "Speak the instructions"} />
                        </View>
                      </View>
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <Press onPress={() => setOwn(null)} style={{ flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
                          <Txt weight="600" color="#475569" center numberOfLines={1}>
                            {ar ? "إلغاء" : "Cancel"}
                          </Txt>
                        </Press>
                        <Press
                          onPress={() => {
                            setRx(addOwnDrug(rx, own, Date.now()));
                            setOwn(null);
                          }}
                          disabled={!own.name.trim()}
                          accessibilityLabel={ar ? "أضف الدوا للروشتة" : "Add the medicine to the prescription"}
                          style={{ flex: 1, height: 48, borderRadius: 14, paddingHorizontal: 12, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: own.name.trim() ? 1 : 0.45 }}>
                          <Icon name="plus" size={18} width={2.4} color="#FFFFFF" />
                          <Txt weight="700" color="#FFFFFF" numberOfLines={1}>
                            {ar ? "أضف" : "Add"}
                          </Txt>
                        </Press>
                      </View>
                    </View>
                  ) : (
                    <Press onPress={() => setOwn({ name: q.trim(), dose: "", note: "" })} style={{ height: 52, borderRadius: 14, backgroundColor: "#F1F5F9", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
                      <Icon name="pencil" size={18} width={2.2} />
                      <Txt weight="700">{ar ? "اكتب الدوا بنفسك" : "Write a medicine yourself"}</Txt>
                    </Press>
                  )}
                  <TextInput value={q} onChangeText={setQ} maxLength={120} placeholder={ar ? "دوّر على دوا أو اكتب اسمه" : "Search a medicine or type its name"} placeholderTextColor="#94A3B8" accessibilityLabel={ar ? "دوّر على دوا" : "Search a medicine"} style={[input, { height: 52 }, noOutline]} />
                  {typed && !choices.some((c) => c.name.toLowerCase() === typed.toLowerCase()) ? (
                    <Press
                      onPress={() => {
                        setRx(addDrug(rx, { key: "typed", name: typed, dose: "", doseAr: "", sub: "" }, Date.now()));
                        setQ("");
                      }}
                      style={{ minHeight: 52, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1.5, borderStyle: "dashed", borderColor: "#CBD5E1", flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Icon name="plus" size={16} width={2.4} />
                      <Txt weight="600" style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>
                        {ar ? `أضف "${typed}"` : `Add "${typed}"`}
                      </Txt>
                    </Press>
                  ) : null}
                  {choices.map((c) => (
                    <Press
                      key={c.key}
                      onPress={() => {
                        setRx(addDrug(rx, c, Date.now()));
                        setQ("");
                      }}
                      style={{ minHeight: 56, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Txt weight="600" numberOfLines={1}>
                          {c.name}
                        </Txt>
                        {(ar && c.doseAr) || c.dose || c.sub ? (
                          <Txt size={13} color="#64748B" numberOfLines={1}>
                            {(ar && c.doseAr) || c.dose || c.sub}
                          </Txt>
                        ) : null}
                      </View>
                      <Icon name="plus" size={18} width={2.4} color="#475569" />
                    </Press>
                  ))}
                </>
              )}
            </View>
          </ScrollView>
          <View style={{ paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16 + insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#EEF2F6", gap: 8 }}>
            {error ? (
              <Txt size={14} weight="600" color="#B91C1C">
                {error}
              </Txt>
            ) : null}
            <Press onPress={() => void save()} disabled={!canSaveRx(rx) || busy} style={{ height: 56, borderRadius: 16, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center", opacity: canSaveRx(rx) && !busy ? 1 : 0.45 }}>
              <Txt weight="700" color="#422006">
                {busy ? (ar ? "بيحفظ…" : "Saving…") : ar ? "حفظ الروشتة" : "Save prescription"}
              </Txt>
            </Press>
            <Txt size={13} color="#64748B" center>
              {canSaveRx(rx) ? (ar ? "بعد الحفظ: ابعتها واتساب أو افتحها PDF من قائمة الروشتات." : "After saving: send it on WhatsApp or open the PDF from the list.") : ar ? "أضف دوا واحد على الأقل." : "Add at least one medicine."}
            </Txt>
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}
