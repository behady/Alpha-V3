/**
 * The note sheet — design/prototype/Main.dc.html, "Note for …": signed automatically, four rows to
 * write in, one yellow button. The same sheet changes or deletes a line the person wrote. The
 * prototype's microphone button is left out: the phone's keyboard has its own (design/differences.md).
 *
 * Nothing typed is lost on a failed save: the text stays and the button reads "Try again".
 */
import { useState } from "react";
import { Platform, TextInput, View } from "react-native";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { saveErrorText } from "~/logic/api";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { Press } from "./Press";
import { Sheet } from "./Sheet";
import { SpeakButton } from "./SpeakButton";
import { Spinner } from "./Spinner";
import { say } from "./Toast";
import { Txt } from "./Txt";

export type NoteTarget = { appointmentId: string; patientName: string; line?: { id: string; text: string } };

function Form({ target, onClose }: { target: NoteTarget; onClose: () => void }) {
  const { session, lang } = useSession();
  const [text, setText] = useState(target.line?.text ?? "");
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const [sure, setSure] = useState(false);
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const myName = session.me.name;

  const send = async (action: "add" | "edit" | "delete") => {
    if (busy) return;
    const clean = text.trim();
    if (action !== "delete" && !clean) {
      if (action === "add") onClose();
      else setError(t("note.empty", lang));
      return;
    }
    setBusy(action === "delete" ? "delete" : "save");
    setError("");
    const result = await callApi("/api/appointments/note-lines", {
      clinicId,
      appointmentId: target.appointmentId,
      action,
      ...(target.line ? { lineId: target.line.id } : null),
      ...(action === "delete" ? null : { text: clean }),
    });
    setBusy(null);
    if (!result.ok) {
      setError(saveErrorText(result, lang));
      setFailed(true);
      return;
    }
    say(action === "add" ? t("note.saved", lang, { name: myName }) : t(action === "edit" ? "note.changed" : "note.deleted", lang));
    onClose();
  };

  return (
    <>
      <View style={{ gap: 8 }}>
        <Txt size={13} color="#64748B">
          {t("note.signed", lang, { name: myName })}
        </Txt>
        <TextInput
          value={text}
          onChangeText={(v) => {
            setText(v);
            setError("");
          }}
          multiline
          numberOfLines={4}
          maxLength={1000}
          autoFocus={Platform.OS !== "web"}
          editable={!busy}
          accessibilityLabel={t("note.placeholder", lang)}
          placeholder={t("note.placeholder", lang)}
          placeholderTextColor="#94A3B8"
          textAlignVertical="top"
          style={[
            { minHeight: 114, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, fontSize: 16, lineHeight: 22, color: "#0F172A", fontFamily: lang === "ar" ? fonts.ar : fonts.body, textAlign: lang === "ar" ? "right" : "left" },
            Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
          ]}
        />
      </View>
      {error ? (
        <Txt size={14} color="#B42318" accessibilityRole="alert">
          {error}
        </Txt>
      ) : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <SpeakButton shape="square" value={text} onChange={setText} max={1000} disabled={!!busy} label={lang === "ar" ? "قول الملاحظة" : "Speak the note"} />
        <Press
          onPress={() => send(target.line ? "edit" : "add")}
          disabled={!!busy}
          style={{ flex: 1, height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
          {busy === "save" ? <Spinner size={20} color="#1A1206" /> : null}
          <Txt weight="600" color="#1A1206" center>
            {t(failed && !busy ? "today.tryAgain" : "note.save", lang)}
          </Txt>
        </Press>
      </View>
      {target.line ? (
        <Press
          onPress={() => (sure ? send("delete") : setSure(true))}
          disabled={!!busy}
          style={{ height: 48, borderRadius: 16, backgroundColor: sure ? "#B91C1C" : "transparent", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
          {busy === "delete" ? <Spinner size={18} color="#FFFFFF" /> : null}
          <Txt weight="600" color={sure ? "#FFFFFF" : "#B91C1C"} center>
            {t(sure ? "note.deleteSure" : "note.delete", lang)}
          </Txt>
        </Press>
      ) : null}
    </>
  );
}

export function NoteSheet({ target, onClose }: { target: NoteTarget | null; onClose: () => void }) {
  const { lang } = useSession();
  return (
    <Sheet
      open={!!target}
      title={target ? (target.line ? t("note.editTitle", lang) : t("note.title", lang, { name: target.patientName })) : ""}
      closeLabel={t("note.cancel", lang)}
      gap={16}
      onClose={onClose}>
      {/* `key`: another booking or another line starts with its own text, never the last one's. */}
      {target ? <Form key={`${target.appointmentId}:${target.line?.id ?? "new"}`} target={target} onClose={onClose} /> : null}
    </Sheet>
  );
}
