/**
 * The procedure note — design/prototype/Procedure.dc.html: pick the teeth, the treatment, who pays
 * and where it stands; one yellow button saves it through the website, signed with the dentist's name.
 *
 * Nothing typed is lost on a failed save: the form stays, the line under the button says why, and
 * the button reads "Try again". A repeated save is answered once (the request carries a key).
 */
import { holdsPermission, seesPatientMoney } from "@/lib/permissions";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { attachNotePhotos, filePatientMedia, takeShot, type Shot } from "~/data/media";
import { useSession } from "~/data/SessionProvider";
import { useCatalog } from "~/data/useCatalog";
import { useClock } from "~/data/useClock";
import { usePatientDoc } from "~/data/usePatientDoc";
import { usePatientNotesRaw, useToothNumbering } from "~/data/usePatientNotes";
import { saveErrorText } from "~/logic/api";
import { noteFromDoc, type Stage3 } from "~/logic/file";
import { jobNotesOf, newRequestKey, newState, procView, saveBody, savedLine, stateFromNote, type ProcCtx, type ProcState } from "~/logic/procedure";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { procCard, TeethCard } from "~/ui/proc/TeethCard";
import { TreatmentCard } from "~/ui/proc/TreatmentCard";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;

type Props = { patientId: string; name: string; apptId: string; time: string; noteId: string; jobId: string; startStatus: Stage3 | null };

export function Procedure({ patientId, name, apptId, time, noteId, jobId, startStatus }: Props) {
  const { session, lang, role, permissions } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  const catalog = useCatalog();
  const raw = usePatientNotesRaw(patientId, true);
  const patient = usePatientDoc(patientId);
  const numbering = useToothNumbering();
  const [edited, setEdited] = useState<ProcState | null>(null);
  const [requestKey, setRequestKey] = useState(() => newRequestKey(Date.now(), Math.random()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ reason: string; line: string } | null>(null);
  const [saved, setSaved] = useState(false);
  /** The note this form already saved: a second press only sends the pictures that are left. */
  const [doneId, setDoneId] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const ar = lang === "ar";
  const header = (title: string, who: string) => (
    <View style={{ paddingTop: insets.top + 24, paddingHorizontal: 16, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Press onPress={back} accessibilityLabel={t("file.back", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }}>
        <Icon name={ar ? "chevronRight" : "chevronLeft"} size={20} width={2.4} />
      </Press>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt m size={20} weight="700" numberOfLines={1}>
          {title}
        </Txt>
        {who ? (
          <Txt size={13} color="#64748B" numberOfLines={1}>
            {who}
          </Txt>
        ) : null}
      </View>
    </View>
  );

  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const me = { staffId: session.me.staffId, name: session.me.name };
  const patientName = (typeof patient?.name === "string" && patient.name.trim()) || name;
  const mayWrite = holdsPermission(role, permissions, "clinical.edit");
  const fromNote = noteId || jobId;
  const stored = fromNote && raw ? raw.find((n) => n.id === fromNote) : undefined;

  if (!mayWrite || !catalog || !raw || (fromNote && !stored && !edited)) {
    const line = !mayWrite ? t("save.noPermission", lang) : catalog && raw ? t("proc.gone", lang) : "";
    return (
      <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
        {header(noteId ? (ar ? "تعديل الإجراء" : "Edit procedure") : ar ? "تسجيل إجراء" : "Procedure note", patientName)}
        <View style={{ padding: 24, alignItems: "center", gap: 12 }}>
          {line ? (
            <Txt color="#475569" center lh={1.5}>
              {line}
            </Txt>
          ) : (
            <>
              <Spinner />
              <Txt size={13} color="#64748B">
                {t("proc.loading", lang)}
              </Txt>
            </>
          )}
        </View>
      </View>
    );
  }

  const state = edited ?? (stored ? stateFromNote(stored.id, stored.data, !noteId) : newState(catalog.payers, startStatus));
  const set = (next: ProcState) => {
    setEdited(next);
    if (error) setError(null);
  };
  const ctx: ProcCtx = {
    catalog,
    notes: raw.map((n) => noteFromDoc(n.id, n.data)),
    // A plan's visit opened from the Plan tab is this form's one job: no other card to switch to.
    jobs: stored && typeof stored.data.planId === "string" && stored.data.planId ? [] : jobNotesOf(raw),
    teethData: patient?.teethData,
    apptId,
    clinicId,
    patient: { id: patientId, name: patientName },
    time,
    me,
    role,
    permissions: permissions ?? [],
    showMoney: seesPatientMoney(role, permissions),
    numbering,
    lang,
    today,
    requestKey,
    mode: noteId ? "edit" : "new",
    startStatus,
    error: error ? error.reason : "",
    saved,
    busy,
  };
  const view = procView(state, ctx);

  const pickJob = (id: string) => {
    if (state.fromJob && state.noteId === id) return set(newState(catalog.payers, startStatus));
    const note = raw.find((n) => n.id === id);
    if (note) set(stateFromNote(note.id, note.data, true));
  };

  const addShot = async (kind: Shot["kind"]) => {
    const shot = await takeShot(kind).catch(() => null);
    if (shot) setShots((list) => list.concat([shot]));
  };

  const save = async (again: boolean) => {
    if (!view.canSave) return;
    setBusy(true);
    setError(null);
    let id = doneId;
    let answer: Record<string, unknown> = { ok: true };
    if (!id) {
      const res = await callApi("/api/clinical/procedures", saveBody(state, ctx));
      if (!res.ok) {
        setBusy(false);
        const said = typeof res.data.error === "string" ? res.data.error : "";
        setError(res.kind === "offline" ? { reason: "no internet", line: "" } : said ? { reason: said, line: "" } : { reason: "failed", line: saveErrorText(res, lang) });
        return;
      }
      answer = res.data;
      id = String(res.data.noteId || state.noteId || `req_${requestKey}`);
      setDoneId(id);
    }
    // Pictures go one at a time; each that lands leaves the list, so "Try again" sends only the rest.
    let left = shots;
    for (const shot of shots) {
      try {
        if (shot.kind === "photo") await attachNotePhotos(clinicId, id, [shot]);
        else await filePatientMedia(clinicId, { id: patientId, name: patientName }, shot, me.name, state.service ?? "");
        left = left.filter((x) => x !== shot);
      } catch {
        break;
      }
    }
    setShots(left);
    setBusy(false);
    if (left.length) return setError({ reason: "pictures", line: t("proc.picsFailed", lang) });
    say(savedLine(answer, lang));
    if (again) {
      // The next treatment of the same plan: a clean form, the same payer.
      setEdited({ ...newState(catalog.payers, startStatus), payerId: state.payerId, child: state.child });
      setRequestKey(newRequestKey(Date.now(), Math.random()));
      setDoneId("");
      return;
    }
    setSaved(true);
    setTimeout(back, 600);
  };

  let photoN = 0;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "web" ? undefined : "padding"} style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      {header(view.title, view.who)}
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
        {view.jobs.length ? (
          <View style={{ gap: 8 }}>
            <Txt size={13} weight="700" color="#7A5C00" style={{ paddingHorizontal: 4 }}>
              {view.jobsTitle}
            </Txt>
            {view.jobs.map((j) =>
              j.booked ? (
                // The treatment agreed for this very visit: the prototype's one-tap card.
                <Press key={j.id} onPress={() => pickJob(j.id)} accessibilityState={{ selected: j.on }} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderRadius: 20, backgroundColor: "#FEF3C7", borderWidth: 2, borderColor: j.on ? "#FACC15" : "#FEF3C7" }}>
                  <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center" }}>
                    <Icon name="tick" size={20} width={2.6} color="#1A1206" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Txt size={13} weight="600" color="#7A5C00">
                      {j.tag}
                    </Txt>
                    <Txt weight="600" lh={1.35} color="#1A1206">
                      {j.text}
                    </Txt>
                  </View>
                </Press>
              ) : (
                <Press
                  key={j.id}
                  onPress={() => pickJob(j.id)}
                  accessibilityState={{ selected: j.on }}
                  // The picked card's line is 1 px thicker; the padding gives that pixel back so nothing moves.
                  style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: j.on ? 13 : 14, paddingHorizontal: j.on ? 15 : 16, borderRadius: 20, borderWidth: j.on ? 2 : 1, borderColor: j.on ? "#FACC15" : "#FDE68A", backgroundColor: j.on ? "#FEF3C7" : "#FFFFFF" }}>
                  <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: j.on ? "#FACC15" : "#FFFFFF", borderWidth: j.on ? 0 : 2, borderColor: "#FDE68A", alignItems: "center", justifyContent: "center" }}>{j.on ? <Icon name="tick" size={20} width={2.6} color="#1A1206" /> : null}</View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Txt size={12} weight="700" color="#7A5C00">
                      {j.tag}
                    </Txt>
                    <Txt weight="600" lh={1.35} color="#1A1206">
                      {j.text}
                    </Txt>
                  </View>
                  {j.price ? (
                    <Txt m size={15} weight="700" color="#1A1206">
                      {j.price}
                    </Txt>
                  ) : null}
                </Press>
              ),
            )}
            <Txt size={13} color="#64748B" lh={1.5} style={{ paddingHorizontal: 4 }}>
              {view.jobsHint}
            </Txt>
          </View>
        ) : null}

        <TeethCard view={view} state={state} set={set} />
        <TreatmentCard view={view} state={state} set={set} catalog={catalog} planOnly={startStatus === "planned"} />

        <View style={[procCard, { paddingVertical: 20, paddingHorizontal: 16, gap: 16 }]}>
          <Txt m size={20} weight="700">
            {t("proc.status", lang)}
          </Txt>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {view.statuses.map((s) => (
              <Press key={s.id} onPress={() => set({ ...state, status: s.id })} accessibilityState={{ selected: s.on }} style={{ flex: 1, height: 56, borderRadius: 14, borderWidth: 1, borderColor: s.on ? "#111318" : "#E2E8F0", backgroundColor: s.on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: s.dot }} />
                <Txt weight="600" color={s.on ? "#FFFFFF" : "#0F172A"}>
                  {s.label}
                </Txt>
              </Press>
            ))}
          </View>
        </View>

        <View style={[procCard, { paddingVertical: 20, paddingHorizontal: 16, gap: 16 }]}>
          <Txt m size={20} weight="700">
            {t("proc.details", lang)}
          </Txt>
          <TextInput
            value={state.details}
            onChangeText={(v) => set({ ...state, details: v })}
            multiline
            numberOfLines={4}
            maxLength={4000}
            placeholder={t("proc.detailsHint", lang)}
            placeholderTextColor="#94A3B8"
            accessibilityLabel={t("proc.detailsAria", lang)}
            textAlignVertical="top"
            style={[{ minHeight: 118, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left" }, noOutline]}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            {view.shotKinds.map((kind) => (
              <Press key={kind} onPress={() => addShot(kind)} style={{ flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
                <Icon name={kind === "photo" ? "camera" : "xray"} size={18} />
                <Txt weight="600">{t(kind === "photo" ? "proc.photo" : "proc.xray", lang)}</Txt>
              </Press>
            ))}
          </View>
          {shots.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {shots.map((shot) => {
                const label = shot.kind === "xray" ? t("proc.xray", lang) : t("proc.photoN", lang, { n: ++photoN });
                return (
                  <Press key={shot.uri} onPress={() => setShots((list) => list.filter((x) => x !== shot))} accessibilityLabel={`${label} · ${t("proc.removePic", lang)}`} style={{ width: 72, height: 72, borderRadius: 14, overflow: "hidden", backgroundColor: shot.kind === "xray" ? "#111318" : "#F1F5F9" }}>
                    <Image source={{ uri: shot.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                    <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingVertical: 2, backgroundColor: "rgba(17,19,24,0.6)" }}>
                      <Txt size={11} weight="600" color="#F5F6F8" center>
                        {label}
                      </Txt>
                    </View>
                    <View style={{ position: "absolute", top: 4, right: 4, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(17,19,24,0.6)", alignItems: "center", justifyContent: "center" }}>
                      <Icon name="x" size={10} width={3} color="#FFFFFF" />
                    </View>
                  </Press>
                );
              })}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View style={{ minHeight: 112 + insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16 + insets.bottom, gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {startStatus === "planned" && !noteId ? (
            <Press onPress={() => save(true)} disabled={!view.canSave} style={{ flex: 1, height: 56, borderRadius: 16, borderWidth: 1.5, borderColor: "#0F172A", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", opacity: view.canSave ? 1 : 0.4 }}>
              <Txt weight="600">{t("proc.again", lang)}</Txt>
            </Press>
          ) : null}
          <Press onPress={() => save(false)} disabled={!view.canSave} accessibilityState={{ disabled: !view.canSave, busy }} style={{ flex: 1, height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: view.canSave || busy || saved ? 1 : 0.4 }}>
            {busy ? <Spinner size={20} color="#1A1206" /> : null}
            <Txt weight="600" color="#1A1206">
              {view.saveLabel}
            </Txt>
          </Press>
        </View>
        {error ? (
          <Txt size={14} weight="600" color="#B91C1C" center lh={1.4} accessibilityRole="alert">
            {error.line || view.errorLine}
          </Txt>
        ) : null}
        <Txt size={13} color="#64748B" center>
          {view.footHint}
        </Txt>
      </View>
    </KeyboardAvoidingView>
  );
}
