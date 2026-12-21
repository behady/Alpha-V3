/**
 * A new follow-up note — design/prototype/Main.dc.html (the "Follow-up note" sheet and the
 * "Call … tomorrow?" question after surgery). The note is the website's own (`/api/call-reminders`):
 * it shows on the Notes page there and reaches whoever it is for.
 */
import { useState } from "react";
import { Platform, TextInput, View } from "react-native";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useTeam } from "~/data/useLab";
import { saveErrorText } from "~/logic/api";
import { forGroups, newNote, newNoteView, noteCreateBody, timeChoices, type ForRow, type NewNote } from "~/logic/notes";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { CalendarSheet } from "./CalendarSheet";
import { Icon } from "./Icon";
import { Press } from "./Press";
import { Sheet } from "./Sheet";
import { Spinner } from "./Spinner";
import { say } from "./Toast";
import { Txt } from "./Txt";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;
const TONE: Record<ForRow["tone"], [string, string]> = { me: ["#FEF3C7", "#7A5C00"], role: ["#E0F2FE", "#0369A1"], person: ["#F1F5F9", "#334155"] };
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();

export type NoteTarget = { patientId: string; name: string; phone: string; preset?: Partial<NewNote>; source: "patient" | "treatment"; sourceNoteId?: string };

/** Mount it with a `key` per target, so nothing typed for one patient shows for the next. */
export function NewNoteSheet({ target, onClose }: { target: NoteTarget | null; onClose: () => void }) {
  const { session, lang } = useSession();
  const { today } = useClock();
  const team = useTeam(!!target);
  const [edited, setEdited] = useState<NewNote | null>(null);
  const [step, setStep] = useState<"form" | "day" | "time">("form");
  const [forOpen, setForOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!target || session.phase !== "in") return null;

  const ar = lang === "ar";
  const me = { uid: session.uid, name: session.me.name };
  const note = edited ?? newNote(today, target.preset);
  const set = (next: NewNote) => {
    setEdited(next);
    if (error) setError("");
  };
  const view = newNoteView(note, team, me, today, lang);
  const [toneBg, toneInk] = TONE[view.forTone];

  const save = async () => {
    if (!view.canSave || busy) return;
    setBusy(true);
    const res = await callApi("/api/call-reminders", noteCreateBody(note, { clinicId: session.clinicId, patientId: target.patientId, me, team, source: target.source, sourceNoteId: target.sourceNoteId ?? "" }));
    setBusy(false);
    if (!res.ok) return setError(saveErrorText(res, lang));
    say(note.kind === "call" ? (ar ? "المكالمة اتسجلت" : "Call set") : ar ? "التذكير اتسجل" : "Reminder set");
    onClose();
  };

  if (step === "day") {
    return (
      <CalendarSheet
        open
        today={today}
        value={note.date}
        onClose={() => setStep("form")}
        onPick={(ymd) => {
          // A note is for today or later.
          if (ymd >= today) set({ ...note, date: ymd });
          setStep("form");
        }}
      />
    );
  }
  if (step === "time") {
    return (
      <Sheet open title={ar ? "الساعة كام؟" : "What time?"} onClose={() => setStep("form")}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {timeChoices(lang).map((c) => {
            const on = note.time === c.id;
            return (
              <Press
                key={c.id}
                onPress={() => {
                  set({ ...note, time: c.id });
                  setStep("form");
                }}
                accessibilityState={{ selected: on }}
                style={{ width: "31.5%", height: 48, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? "#FACC15" : "#E2E8F0", backgroundColor: on ? "#FFFBEB" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                <Txt m size={15} weight="700">
                  {c.label}
                </Txt>
              </Press>
            );
          })}
        </View>
      </Sheet>
    );
  }

  const seg = (kind: NewNote["kind"], label: string, icon: "phone" | "bell") => {
    const on = note.kind === kind;
    return (
      <Press onPress={() => set({ ...note, kind })} accessibilityState={{ selected: on }} style={{ flex: 1, height: 44, borderRadius: 10, backgroundColor: on ? "#FFFFFF" : "transparent", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
        <Icon name={icon} size={16} color={on ? "#0F172A" : "#64748B"} />
        <Txt size={15} weight="600" color={on ? "#0F172A" : "#64748B"}>
          {label}
        </Txt>
      </Press>
    );
  };
  const label = (text: string) => (
    <Txt size={13} weight="600" color="#475569">
      {text}
    </Txt>
  );

  return (
    <Sheet open title={ar ? "ملاحظة متابعة" : "Follow-up note"} sub={[target.name, target.phone].filter(Boolean).join(" · ")} onClose={onClose} closeLabel={t("note.cancel", lang)} gap={14}>
      <View style={{ flexDirection: "row", padding: 4, borderRadius: 14, backgroundColor: "#F1F5F9" }}>
        {seg("call", ar ? "مكالمة" : "Call", "phone")}
        {seg("reminder", ar ? "تذكير" : "Reminder", "bell")}
      </View>
      {label(ar ? "عشان إيه؟" : "What for?")}
      <TextInput
        value={note.reason}
        onChangeText={(v) => set({ ...note, reason: v })}
        multiline
        numberOfLines={3}
        maxLength={300}
        placeholder={view.placeholder}
        placeholderTextColor="#94A3B8"
        accessibilityLabel={ar ? "عشان إيه" : "What for"}
        textAlignVertical="top"
        style={[{ minHeight: 92, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left" }, noOutline]}
      />
      {label(ar ? "إمتى" : "When")}
      <Press onPress={() => setStep("day")} accessibilityLabel={ar ? "اختار يوم" : "Pick a day"} style={{ height: 56, paddingHorizontal: 16, borderRadius: 14, borderWidth: 2, borderColor: "#FACC15", backgroundColor: "#FFFBEB", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View>
          <Txt size={11} weight="700" color="#64748B" style={{ letterSpacing: 0.6 }}>
            {view.daySub}
          </Txt>
          <Txt m size={18} weight="700">
            {view.dayLabel}
          </Txt>
        </View>
        <Icon name="calendar" size={20} color="#7A5C00" />
      </Press>
      {label(ar ? "الوقت · اختياري" : "Time · optional")}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Press onPress={() => set({ ...note, time: null })} accessibilityState={{ selected: !note.time }} style={{ height: 56, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: note.time ? "#E2E8F0" : "#111318", backgroundColor: note.time ? "#FFFFFF" : "#111318", justifyContent: "center" }}>
          <Txt size={15} weight="600" color={note.time ? "#0F172A" : "#FFFFFF"}>
            {ar ? "أي وقت" : "Any time"}
          </Txt>
        </Press>
        <Press onPress={() => setStep("time")} accessibilityLabel={ar ? "اختار وقت" : "Pick a time"} style={{ flex: 1, minWidth: 0, height: 56, paddingHorizontal: 16, borderRadius: 14, borderWidth: note.time ? 2 : 1, borderColor: note.time ? "#FACC15" : "#E2E8F0", backgroundColor: note.time ? "#FFFBEB" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View>
            <Txt size={11} weight="700" color="#64748B" style={{ letterSpacing: 0.6 }}>
              {ar ? "الساعة" : "AT"}
            </Txt>
            <Txt m size={18} weight="700" color={note.time ? "#0F172A" : "#64748B"}>
              {view.timeLabel}
            </Txt>
          </View>
          <Icon name="clock" size={20} color="#64748B" />
        </Press>
      </View>
      {label(ar ? "لمين" : "For")}
      <View style={{ gap: 6 }}>
        <Press onPress={() => setForOpen(!forOpen)} accessibilityLabel={ar ? "مين هتوصله" : "Who gets it"} style={{ height: 60, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: forOpen ? "#111318" : "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: toneBg, alignItems: "center", justifyContent: "center" }}>
            <Txt size={14} weight="700" color={toneInk}>
              {initials(view.forLabel)}
            </Txt>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Txt weight="600" numberOfLines={1}>
              {view.forLabel}
            </Txt>
            <Txt size={13} color="#64748B" numberOfLines={1}>
              {view.forSub}
            </Txt>
          </View>
          <Icon name="chevronDown" size={18} color="#64748B" />
        </Press>
        {forOpen ? (
          <View style={{ borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 16, backgroundColor: "#FFFFFF", overflow: "hidden", paddingBottom: 4 }}>
            {forGroups(team, me, lang).map((g) => (
              <View key={g.title}>
                <Txt size={12} weight="700" color="#64748B" style={{ paddingTop: 12, paddingHorizontal: 14, paddingBottom: 4 }}>
                  {g.title}
                </Txt>
                {g.rows.map((f) => {
                  const on = note.to === f.id;
                  return (
                    <Press
                      key={f.id}
                      onPress={() => {
                        set({ ...note, to: f.id });
                        setForOpen(false);
                      }}
                      accessibilityState={{ selected: on }}
                      style={{ height: 52, paddingHorizontal: 14, backgroundColor: on ? "#FFFBEB" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 12 }}>
                      <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: TONE[f.tone][0], alignItems: "center", justifyContent: "center" }}>
                        <Txt size={13} weight="700" color={TONE[f.tone][1]}>
                          {initials(f.label)}
                        </Txt>
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                        <Txt size={15} weight={on ? "700" : "600"} numberOfLines={1}>
                          {f.label}
                        </Txt>
                        <Txt size={12} color="#64748B" numberOfLines={1}>
                          {f.sub}
                        </Txt>
                      </View>
                      {on ? <Icon name="tick" size={18} width={2.6} color="#7A5C00" /> : null}
                    </Press>
                  );
                })}
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <Press onPress={save} disabled={!view.canSave || busy} accessibilityState={{ disabled: !view.canSave, busy }} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: view.canSave ? 1 : 0.4 }}>
        {busy ? <Spinner size={20} color="#FFFFFF" /> : null}
        <Txt weight="600" color="#FFFFFF">
          {view.saveLabel}
        </Txt>
      </Press>
      {error ? (
        <Txt size={14} weight="600" color="#B91C1C" center lh={1.4} accessibilityRole="alert">
          {error}
        </Txt>
      ) : null}
      <Txt size={13} color="#64748B" center lh={1.5}>
        {view.hint}
      </Txt>
    </Sheet>
  );
}

/** "Call Mona tomorrow to check on her?" — after a finished extraction, implant, surgery or graft. */
export function AskCallSheet({ ask, onYes, onNo }: { ask: { title: string; sub: string } | null; onYes: () => void; onNo: () => void }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  if (!ask) return null;
  return (
    <Sheet
      open
      title=""
      onClose={onNo}
      gap={14}
      head={
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
            <Icon name="phone" size={22} color="#7A5C00" />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Txt m size={20} weight="700" lh={1.3}>
              {ask.title}
            </Txt>
            <Txt size={14} color="#64748B" lh={1.5}>
              {ask.sub}
            </Txt>
          </View>
        </View>
      }>
      <Press onPress={onYes} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
        <Txt weight="600" color="#FFFFFF">
          {ar ? "أيوه، سجّل المكالمة" : "Yes, set the call"}
        </Txt>
      </Press>
      <Press onPress={onNo} style={{ height: 56, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
        <Txt weight="600">{ar ? "لا شكراً" : "No thanks"}</Txt>
      </Press>
    </Sheet>
  );
}
