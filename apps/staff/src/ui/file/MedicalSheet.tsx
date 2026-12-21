/**
 * The patient's medical alert, opened: what is recorded, and — for someone who may edit a patient —
 * the website's own two boxes (allergies, medical history). A save names the person who wrote it,
 * exactly as the website's "Edit patient" does.
 */
import { useState } from "react";
import { Platform, TextInput, View } from "react-native";

import { savePatientMedical } from "~/data/usePatientFile";
import { useSession } from "~/data/SessionProvider";
import type { Row } from "~/logic/access";
import { medicalForm, medicalPatch } from "~/logic/patients";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { Button } from "../Button";
import { Sheet } from "../Sheet";
import { SpeakButton } from "../SpeakButton";
import { say } from "../Toast";
import { Txt } from "../Txt";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;
const MAX = 500;

export function MedicalSheet({ patientId, patient, name, canEdit, onClose }: { patientId: string; patient: Row; name: string; canEdit: boolean; onClose: () => void }) {
  const { session, lang, personName } = useSession();
  const ar = lang === "ar";
  const [form, setForm] = useState(() => medicalForm(patient));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const by = session.me.name || personName;
  const changed = !!medicalPatch(patient, form, by, "");

  const save = async () => {
    const patch = medicalPatch(patient, form, by, new Date().toISOString());
    if (!patch || busy) return;
    setBusy(true);
    setError("");
    try {
      const how = await savePatientMedical(clinicId, patientId, patch);
      say(how === "queued" ? (ar ? "لا توجد إشارة — سيُحفظ عند عودتها" : "No signal — it will be saved when the signal is back") : ar ? "التنبيه الطبي اتحفظ" : "Medical alert saved");
      onClose();
    } catch {
      setError(ar ? "لم يُحفظ · مش مسموح لك تعدّل بيانات المريض" : "Not saved · you are not allowed to edit this patient");
    } finally {
      setBusy(false);
    }
  };

  const box = (label: string, hint: string, value: string, set: (v: string) => void) => (
    <View style={{ gap: 8 }}>
      <Txt size={13} weight="600" color="#475569">
        {label}
      </Txt>
      {canEdit ? (
        <View>
          <TextInput
            value={value}
            onChangeText={set}
            multiline
            numberOfLines={2}
            maxLength={MAX}
            placeholder={hint}
            placeholderTextColor="#94A3B8"
            accessibilityLabel={label}
            textAlignVertical="top"
            style={[{ minHeight: 76, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 16, paddingVertical: 12, paddingStart: 16, paddingEnd: 64, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left" }, noOutline]}
          />
          <View style={{ position: "absolute", end: 8, bottom: 12 }}>
            <SpeakButton shape="round" value={value} onChange={set} max={MAX} label={label} />
          </View>
        </View>
      ) : (
        <Txt lh={1.45} color={value ? "#0F172A" : "#64748B"}>
          {value || (ar ? "مش متسجل" : "Not recorded")}
        </Txt>
      )}
    </View>
  );

  return (
    <Sheet open title={t("file.alert", lang)} sub={name} onClose={onClose} closeLabel={canEdit ? t("note.cancel", lang) : undefined} gap={14}>
      {box(ar ? "حساسية" : "Allergies", ar ? "مثال: بنسلين" : "For example: penicillin", form.allergies, (v) => setForm({ ...form, allergies: v }))}
      {box(ar ? "أمراض وأدوية" : "Conditions and medicines", ar ? "مثال: سكر، سيولة" : "For example: diabetes, blood thinner", form.history, (v) => setForm({ ...form, history: v }))}
      {canEdit ? (
        <Txt size={13} color="#64748B" lh={1.45}>
          {ar ? "الخانة الفاضية معناها إن محدش سأل، مش إن المريض سليم." : "An empty box means nobody asked — not that the patient is healthy."}
        </Txt>
      ) : null}
      {error ? (
        <Txt size={14} weight="600" color="#B91C1C" lh={1.4}>
          {error}
        </Txt>
      ) : null}
      {canEdit ? <Button variant="main" label={busy ? (ar ? "بيحفظ…" : "Saving…") : ar ? "حفظ" : "Save"} onPress={() => void save()} disabled={!changed || busy} /> : null}
    </Sheet>
  );
}
