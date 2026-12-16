/**
 * One follow-up note, opened from "My notes" — design/prototype/Main.dc.html, the note sheet. It
 * calls the patient (the phone's own dialer), closes the note with an optional line, moves it to
 * another day ("Call again later") or hands the booking to the desk ("Ask the desk to book"). A
 * note that is already closed only says how it ended.
 */
import type { CallReminder, NoteViewer } from "@/lib/callReminders";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Platform, TextInput, View } from "react-native";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { saveErrorText } from "~/logic/api";
import { againBody, againView, askDesk, closedText, dueSheetView } from "~/logic/notes";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { CalendarSheet } from "./CalendarSheet";
import { Icon } from "./Icon";
import { Press } from "./Press";
import { Sheet } from "./Sheet";
import { SpeakButton } from "./SpeakButton";
import { Spinner } from "./Spinner";
import { say } from "./Toast";
import { Txt } from "./Txt";

type Mode = "main" | "done" | "again";

function Inner({ note, me, today, onClose }: { note: CallReminder; me: NoteViewer; today: string; onClose: () => void }) {
  const { session, lang } = useSession();
  const router = useRouter();
  const ar = lang === "ar";
  const [mode, setMode] = useState<Mode>("main");
  const [said, setSaid] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "desk">("");
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  /** The desk's reminder already went: a second press only closes this note. */
  const [asked, setAsked] = useState(false);
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const view = dueSheetView(note, me, today, lang);
  const again = againView(day, today, lang);
  const ended = closedText(note, lang);
  // A note that already sits with the desk is not handed to the desk again.
  const atDesk = note.recipient.kind === "role" && note.recipient.role === "Receptionist";

  const fail = (result: Parameters<typeof saveErrorText>[0]) => {
    setBusy("");
    setError(saveErrorText(result, lang));
    setFailed(true);
  };
  const start = (kind: "save" | "desk") => {
    setBusy(kind);
    setError("");
  };

  const close = async () => {
    if (busy) return;
    start("save");
    const result = await callApi("/api/call-reminders", { clinicId, action: "done", id: note.id, note: said.trim() });
    if (!result.ok) return fail(result);
    setBusy("");
    say(t(note.kind === "call" ? "due.closedCall" : "due.closedReminder", lang, { name: note.patientName }));
    onClose();
  };

  const move = async () => {
    if (busy || !day) return;
    start("save");
    const result = await callApi("/api/call-reminders", againBody(clinicId, note, day, said));
    if (!result.ok) return fail(result);
    setBusy("");
    say(ar ? `اتنقلت ليوم ${again.dayLabel}` : `Moved to ${again.dayLabel}`);
    onClose();
  };

  const toDesk = async () => {
    if (busy) return;
    start("desk");
    const ask = askDesk(clinicId, note, today, lang);
    if (!asked) {
      const made = await callApi("/api/call-reminders", ask.create);
      if (!made.ok) return fail(made);
      setAsked(true);
    }
    const done = await callApi("/api/call-reminders", ask.done);
    if (!done.ok) return fail(done);
    setBusy("");
    say(ask.toast);
    onClose();
  };

  if (picking) {
    return (
      <CalendarSheet
        open
        today={today}
        value={day ?? today}
        onClose={() => setPicking(false)}
        onPick={(ymd) => {
          // A note is for today or later.
          if (ymd >= today) setDay(ymd);
          setPicking(false);
        }}
      />
    );
  }

  const outline = { flex: 1, height: 56, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 } as const;
  const sayBox = (hint: string) => (
    <View>
      <TextInput
        value={said}
        onChangeText={setSaid}
        multiline
        numberOfLines={3}
        maxLength={500}
        editable={!busy}
        accessibilityLabel={t("due.said", lang)}
        placeholder={hint}
        placeholderTextColor="#94A3B8"
        textAlignVertical="top"
        style={[
          { minHeight: 94, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 16, paddingVertical: 12, paddingStart: 16, paddingEnd: 60, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left" },
          Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
        ]}
      />
      <View style={{ position: "absolute", end: 8, bottom: 10 }}>
        <SpeakButton shape="round" icon={18} value={said} onChange={setSaid} max={500} disabled={!!busy} />
      </View>
    </View>
  );
  const problem = error ? (
    <Txt size={14} color="#B42318" accessibilityRole="alert">
      {error}
    </Txt>
  ) : null;
  const backLink = (
    <Press
      onPress={() => {
        setMode("main");
        setError("");
        setFailed(false);
      }}
      disabled={!!busy}
      style={{ height: 44, alignItems: "center", justifyContent: "center" }}>
      <Txt size={15} color="#475569">
        {t("due.back", lang)}
      </Txt>
    </Press>
  );
  const fileLink = note.patientId ? (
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
  ) : null;

  return (
    <Sheet
      open
      title=""
      gap={14}
      onClose={onClose}
      head={
        <View style={{ height: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: view.kindBg, justifyContent: "center" }}>
          <Txt size={13} weight="700" color={view.kindInk}>
            {view.kind}
          </Txt>
        </View>
      }>
      <View style={{ gap: 4 }}>
        <Txt m size={22} weight="700">
          {view.title}
        </Txt>
        <Txt size={14} color={ended ? "#64748B" : view.metaInk}>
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
      {ended ? (
        <View style={{ gap: 10 }}>
          <View style={{ paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: "#DCFCE7" }}>
            <Txt size={15} lh={1.5} color="#166534">
              {ended}
            </Txt>
          </View>
          {fileLink}
        </View>
      ) : mode === "main" ? (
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
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Press onPress={() => setMode("done")} disabled={!!busy} style={outline}>
              <Txt weight="600">{t("due.done", lang)}</Txt>
            </Press>
            <Press onPress={() => setMode("again")} disabled={!!busy} style={outline}>
              <Txt weight="600" center>
                {note.kind === "call" ? (ar ? "اتصل تاني بعدين" : "Call again later") : ar ? "انقلها ليوم تاني" : "Move to another day"}
              </Txt>
            </Press>
          </View>
          {note.patientId && !atDesk ? (
            <Press onPress={toDesk} disabled={!!busy} style={[outline, { flex: 0 }]}>
              {busy === "desk" ? <Spinner size={20} color="#0F172A" /> : null}
              <Txt weight="600">{failed && !busy ? t("today.tryAgain", lang) : ar ? "اطلب من الاستقبال يحجز" : "Ask the desk to book"}</Txt>
            </Press>
          ) : null}
          {problem}
          {fileLink}
        </View>
      ) : mode === "done" ? (
        <View style={{ gap: 10 }}>
          <Txt size={13} weight="600" color="#475569">
            {t("due.said", lang)}
          </Txt>
          {sayBox(t("due.saidHint", lang))}
          {problem}
          <Press onPress={close} disabled={!!busy} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
            {busy ? <Spinner size={20} color="#FFFFFF" /> : null}
            <Txt weight="600" color="#FFFFFF">
              {t(failed && !busy ? "today.tryAgain" : "due.saveDone", lang)}
            </Txt>
          </Press>
          {backLink}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <Txt size={13} weight="600" color="#475569">
            {note.kind === "call" ? (ar ? "اتصل تاني يوم" : "Call again on") : ar ? "انقلها ليوم" : "Move it to"}
          </Txt>
          <Press
            onPress={() => setPicking(true)}
            disabled={!!busy}
            accessibilityLabel={ar ? "اختار يوم" : "Pick a day"}
            style={{ height: 56, paddingHorizontal: 16, borderRadius: 14, borderWidth: day ? 2 : 1, borderColor: day ? "#FACC15" : "#E2E8F0", backgroundColor: day ? "#FFFBEB" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <View>
              <Txt size={11} weight="700" color="#64748B" style={{ letterSpacing: ar ? 0 : 0.66 }}>
                {again.daySub}
              </Txt>
              <Txt m size={18} weight="700" color={day ? "#0F172A" : "#94A3B8"}>
                {again.dayLabel}
              </Txt>
            </View>
            <Icon name="calendar" size={22} color="#0F172A" />
          </Press>
          <Txt size={13} weight="600" color="#475569">
            {ar ? "إيه اللي اتقال المرة دي؟ بيروح مع المكالمة الجاية" : "What was said this time? It goes with the next call"}
          </Txt>
          {sayBox(ar ? "مثلاً: ما ردّش. / لسه فيه ورم بسيط." : "e.g. No answer. / Still a little swelling.")}
          {problem}
          <Press
            onPress={move}
            disabled={!!busy || !again.canSave}
            accessibilityState={{ disabled: !again.canSave }}
            style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: again.canSave ? 1 : 0.4 }}>
            {busy ? <Spinner size={20} color="#FFFFFF" /> : null}
            <Txt weight="600" color="#FFFFFF">
              {failed && !busy ? t("today.tryAgain", lang) : again.saveLabel}
            </Txt>
          </Press>
          {backLink}
        </View>
      )}
    </Sheet>
  );
}

export function DueNoteSheet({ note, me, today, onClose }: { note: CallReminder | null; me: NoteViewer; today: string; onClose: () => void }) {
  return note ? <Inner key={note.id} note={note} me={me} today={today} onClose={onClose} /> : null;
}
