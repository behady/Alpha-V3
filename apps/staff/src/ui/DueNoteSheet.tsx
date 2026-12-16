/**
 * One follow-up note, opened from "My notes" — design/prototype/Main.dc.html, the note sheet. In
 * this part it calls the patient (the phone's own dialer) and closes the note with an optional
 * line. "Open patient file" opens the file; "Call again later" and "Ask the desk to book" arrive with their part.
 */
import type { CallReminder, NoteViewer } from "@/lib/callReminders";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Platform, TextInput, View } from "react-native";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { saveErrorText } from "~/logic/api";
import { dueSheetView } from "~/logic/notes";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Sheet } from "./Sheet";
import { Spinner } from "./Spinner";
import { say } from "./Toast";
import { Txt } from "./Txt";

function Body({ note, me, today, onClose }: { note: CallReminder; me: NoteViewer; today: string; onClose: () => void }) {
  const { session, lang } = useSession();
  const router = useRouter();
  const [mode, setMode] = useState<"main" | "done">("main");
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const view = dueSheetView(note, me, today, lang);

  const close = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    const result = await callApi("/api/call-reminders", { clinicId, action: "done", id: note.id, note: said.trim() });
    setBusy(false);
    if (!result.ok) {
      setError(saveErrorText(result, lang));
      setFailed(true);
      return;
    }
    say(t(note.kind === "call" ? "due.closedCall" : "due.closedReminder", lang, { name: note.patientName }));
    onClose();
  };

  const outline = { height: 56, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" } as const;
  return (
    <>
      <View style={{ gap: 4 }}>
        <Txt m size={22} weight="700">
          {view.title}
        </Txt>
        <Txt size={14} color={view.metaInk}>
          {view.meta}
        </Txt>
      </View>
      <View style={{ paddingVertical: 14, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#F5F6F8" }}>
        <Txt lh={1.5}>{view.reason}</Txt>
      </View>
      {view.previous ? (
        <View style={{ paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderStyle: "dashed", borderColor: "#CBD5E1" }}>
          <Txt size={14} lh={1.5} color="#475569">
            {t("due.lastCall", lang, { text: view.previous })}
          </Txt>
        </View>
      ) : null}
      {mode === "main" ? (
        <View style={{ gap: 10 }}>
          {view.canCall ? (
            <Press
              onPress={() => Linking.openURL(`tel:${view.phone.replace(/[^\d+]/g, "")}`).catch(() => {})}
              style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
              <Icon name="phone" size={20} color="#FFFFFF" />
              <Txt weight="600" color="#FFFFFF">
                {view.callLabel}
              </Txt>
            </Press>
          ) : null}
          <Press onPress={() => setMode("done")} style={outline}>
            <Txt weight="600">{t("due.done", lang)}</Txt>
          </Press>
          {note.patientId ? (
            <Press
              onPress={() => {
                onClose();
                router.push({ pathname: "/patient/[id]", params: { id: note.patientId } });
              }}
              style={{ height: 44, alignItems: "center", justifyContent: "center" }}>
              <Txt size={15} weight="600" color="#475569">
                {t("due.openFile", lang)}
              </Txt>
            </Press>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <Txt size={13} weight="600" color="#475569">
            {t("due.said", lang)}
          </Txt>
          <TextInput
            value={said}
            onChangeText={setSaid}
            multiline
            numberOfLines={3}
            maxLength={500}
            editable={!busy}
            accessibilityLabel={t("due.said", lang)}
            placeholder={t("due.saidHint", lang)}
            placeholderTextColor="#94A3B8"
            textAlignVertical="top"
            style={[
              { minHeight: 94, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: lang === "ar" ? fonts.ar : fonts.body, textAlign: lang === "ar" ? "right" : "left" },
              Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
            ]}
          />
          {error ? (
            <Txt size={14} color="#B42318" accessibilityRole="alert">
              {error}
            </Txt>
          ) : null}
          <Press onPress={close} disabled={busy} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
            {busy ? <Spinner size={20} color="#FFFFFF" /> : null}
            <Txt weight="600" color="#FFFFFF">
              {t(failed && !busy ? "today.tryAgain" : "due.saveDone", lang)}
            </Txt>
          </Press>
          <Press onPress={() => setMode("main")} disabled={busy} style={{ height: 44, alignItems: "center", justifyContent: "center" }}>
            <Txt size={15} color="#475569">
              {t("due.back", lang)}
            </Txt>
          </Press>
        </View>
      )}
    </>
  );
}

export function DueNoteSheet({ note, me, today, onClose }: { note: CallReminder | null; me: NoteViewer; today: string; onClose: () => void }) {
  const { lang } = useSession();
  const view = note ? dueSheetView(note, me, today, lang) : null;
  return (
    <Sheet
      open={!!note}
      title=""
      gap={14}
      onClose={onClose}
      head={
        view ? (
          <View style={{ height: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: view.kindBg, justifyContent: "center" }}>
            <Txt size={13} weight="700" color={view.kindInk}>
              {view.kind}
            </Txt>
          </View>
        ) : undefined
      }>
      {note ? <Body key={note.id} note={note} me={me} today={today} onClose={onClose} /> : null}
    </Sheet>
  );
}
