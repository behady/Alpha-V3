/**
 * A lab order — design/prototype/Procedure.dc.html in its "lab only" and "lab case" states. A new
 * order goes to the desk ("waiting for the desk"); an order not sent yet can still be changed; once
 * it is at the lab a change is a request the desk confirms with the lab. Everything is saved by
 * the website's `POST /api/lab/cases`.
 */
import { hasPrimaryTeeth } from "@/lib/labCases";
import { holdsPermission, seesPatientMoney } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { attachShadePhoto, takeShot, type Shot } from "~/data/media";
import { useSession } from "~/data/SessionProvider";
import { useCatalog } from "~/data/useCatalog";
import { useClock } from "~/data/useClock";
import { useLabCases } from "~/data/useLab";
import { usePatientDoc } from "~/data/usePatientDoc";
import { usePatientNotesRaw, useToothNumbering } from "~/data/usePatientNotes";
import { saveErrorText } from "~/logic/api";
import { noteFromDoc } from "~/logic/file";
import { bridgeView, caseBanner, changeBody, fileCases, labCardView, labErrorText, labFromCase, newLab, orderBody, orderReady, stageOf, tapBridgeTooth, updateBody, type LabCtx, type LabState } from "~/logic/lab";
import { newRequestKey, newState, procView, type ProcCtx, type ProcState } from "~/logic/procedure";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { BridgeCard, LabCard } from "~/ui/proc/LabCard";
import { TeethCard } from "~/ui/proc/TeethCard";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;

/** Tell the desk (best effort: the order is already saved and never depends on this). */
export function raiseLabDesk(clinicId: string, event: "labCaseRequested" | "labChangeRequested", data: Record<string, string>) {
  void callApi("/api/notifications/raise", { clinicId, event, actionUrl: "/lab", data: { screen: "lab", ...data } }).catch(() => undefined);
}

type Form = { proc: ProcState; lab: LabState; change: string };

export function LabOrder({ patientId, name, caseId }: { patientId: string; name: string; caseId: string }) {
  const { session, lang, role, permissions } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  const catalog = useCatalog();
  const raw = usePatientNotesRaw(patientId, true);
  const patient = usePatientDoc(patientId);
  const numbering = useToothNumbering();
  const cases = useLabCases(patientId);
  const [edited, setEdited] = useState<Form | null>(null);
  const [requestKey] = useState(() => newRequestKey(Date.now(), Math.random()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  /** The order this screen already made: a second press only sends the photo that is left. */
  const [madeId, setMadeId] = useState("");
  const [shot, setShot] = useState<Shot | null>(null);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const ar = lang === "ar";
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const me = { staffId: session.me.staffId, name: session.me.name };
  const patientName = (typeof patient?.name === "string" && patient.name.trim()) || name;
  const mayLab = holdsPermission(role, permissions, "access.lab");
  const stored = caseId && cases ? cases.find((c) => c.id === caseId) : undefined;
  const ctxLab: LabCtx = { numbering, lang, today };

  const header = (title: string, who: string) => (
    <View style={{ paddingTop: insets.top + 24, paddingHorizontal: 16, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Press onPress={back} accessibilityLabel={t("file.back", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }}>
        <Icon name={ar ? "chevronRight" : "chevronLeft"} size={20} width={2.4} />
      </Press>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt m size={20} weight="700" numberOfLines={1}>
          {title}
        </Txt>
        <Txt size={13} color="#64748B" numberOfLines={1}>
          {who}
        </Txt>
      </View>
    </View>
  );
  const titleNew = ar ? "طلب معمل" : "Lab order";

  if (!mayLab || !catalog || !raw || !cases || (caseId && !stored && !edited)) {
    const line = !mayLab ? (ar ? "حسابك مش مسموح له بشغل المعمل. اطلبها من صاحب العيادة." : "Your login may not use lab work. Ask the clinic owner.") : catalog && raw && cases ? (ar ? "حالة المعمل دي مش موجودة." : "This lab case is not there any more.") : "";
    return (
      <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
        {header(titleNew, patientName)}
        <View style={{ padding: 24, alignItems: "center", gap: 12 }}>{line ? <Txt color="#475569" center lh={1.5}>{line}</Txt> : <Spinner />}</View>
      </View>
    );
  }

  const first: Form = stored
    ? { proc: { ...newState(catalog.payers, null), teeth: stored.teeth.map(String), child: hasPrimaryTeeth(stored.teeth) }, lab: labFromCase(stored), change: "" }
    : { proc: newState(catalog.payers, null), lab: newLab(true), change: "" };
  const form = edited ?? first;
  const set = (next: Form) => {
    setEdited(next);
    if (error) setError("");
  };
  const stage = stored ? stageOf(stored) : null;
  const editable = !stored || stage === "requested";
  const teeth = form.proc.teeth;

  const ctx: ProcCtx = {
    catalog,
    notes: raw.map((n) => noteFromDoc(n.id, n.data)),
    jobs: [],
    teethData: patient?.teethData,
    apptId: "",
    clinicId,
    patient: { id: patientId, name: patientName },
    time: "",
    me,
    role,
    permissions: permissions ?? [],
    showMoney: seesPatientMoney(role, permissions),
    numbering,
    lang,
    today,
    requestKey,
    mode: "new",
    startStatus: null,
    error: "",
    saved,
    busy,
  };
  const chart = procView(form.proc, ctx);
  const card = labCardView(form.lab, teeth, stored ? "case" : "order", ctxLab);
  const bridge = form.lab.bridge ? bridgeView(teeth, form.lab, ctxLab) : null;
  const ready = orderReady(form.lab, teeth, ctxLab);
  const patch = stored && stage === "requested" ? updateBody(clinicId, stored, form.lab, teeth) : null;
  const asking = stage === "at";
  const canSave = !busy && !saved && (asking ? !!form.change.trim() : stored ? stage === "requested" && ready.ok && (!!patch || !!shot) : ready.ok);

  const saveLabel = saved
    ? ar ? "اتبعت ✓" : "Sent ✓"
    : error
      ? (ar ? "جرّب تاني" : "Try again")
      : !stored
        ? ar ? "ابعت للاستقبال" : "Send to the desk"
        : stage === "requested"
          ? ar ? "احفظ التغييرات" : "Save changes"
          : stage === "at"
            ? ar ? "ابعت التغيير للاستقبال" : "Send change to the desk"
            : stage === "back"
              ? ar ? "رجعت من المعمل ✓" : "Back from the lab ✓"
              : stage === "fitted"
                ? ar ? "اتركّبت ✓" : "Fitted ✓"
                : ar ? "ملغاة" : "Cancelled";
  const footHint = !stored
    ? ready.ok
      ? ar ? `الاستقبال بيختار المعمل ويطبع · بتوقيع ${me.name}` : `The desk picks the lab and prints · signed ${me.name}`
      : ready.hint || (ar ? "اختار السن والمعمل يعمل إيه" : "Pick the tooth and what the lab should make")
    : stage === "requested"
      ? !ready.ok ? ready.hint : patch || shot ? (ar ? `بتوقيع ${me.name}` : `Signed ${me.name}`) : ar ? "غيّر حاجة عشان تحفظ" : "Change something to save"
      : stage === "at"
        ? ar ? "الاستقبال بيكلم المعمل وبيرد عليك" : "The desk calls the lab and answers you"
        : ar ? "للقراءة فقط" : "Read only";

  const fail = (res: { ok: false; kind?: string; data?: Record<string, unknown> } | { ok: true }) => {
    if (res.ok) return;
    const code = typeof res.data?.code === "string" ? res.data.code : "";
    setError(labErrorText(code, lang) || saveErrorText(res as Parameters<typeof saveErrorText>[0], lang));
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError("");
    let id = stored ? stored.id : madeId;
    if (asking && stored) {
      const res = await callApi("/api/lab/cases", changeBody(clinicId, stored.id, form.change));
      setBusy(false);
      if (!res.ok) return fail(res);
      const request = res.data.request as { id?: string } | undefined;
      if (request?.id) raiseLabDesk(clinicId, "labChangeRequested", { labCaseId: stored.id, requestId: request.id });
      say(ar ? "التغيير راح للاستقبال" : "Change sent to the desk");
      setSaved(true);
      return void setTimeout(back, 600);
    }
    if (!stored && !id) {
      const res = await callApi("/api/lab/cases", orderBody({ clinicId, patient: { id: patientId, name: patientName, phone: typeof patient?.phone === "string" ? patient.phone : "" }, me, teeth, lab: form.lab, noteId: "" }));
      if (!res.ok) {
        setBusy(false);
        return fail(res);
      }
      id = String(res.data.id || "");
      setMadeId(id);
      raiseLabDesk(clinicId, "labCaseRequested", { labCaseId: id });
    } else if (stored && patch) {
      const res = await callApi("/api/lab/cases", patch);
      if (!res.ok) {
        setBusy(false);
        return fail(res);
      }
    }
    if (shot && id) {
      try {
        await attachShadePhoto(clinicId, id, shot);
        setShot(null);
      } catch {
        setBusy(false);
        return setError(ar ? "الطلب اتحفظ، بس صورة اللون ما اترفعتش. جرّب تاني." : "The order is saved, but the shade photo did not upload. Try again.");
      }
    }
    setBusy(false);
    say(stored ? (ar ? "اتحفظت التغييرات" : "Changes saved") : ar ? "الطلب راح للاستقبال" : "Sent to the desk");
    setSaved(true);
    setTimeout(back, 600);
  };

  const others = !stored ? fileCases(cases, ctxLab) : [];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "web" ? undefined : "padding"} style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      {header(stored ? (ar ? `حالة معمل ${stored.code}` : `Lab case ${stored.code}`) : titleNew, stored ? patientName : ar ? `${patientName} · بيروح للاستقبال يبعته` : `${patientName} · goes to the desk to send`)}
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
        <View pointerEvents={editable ? "auto" : "none"}>
          <TeethCard view={chart} state={form.proc} set={(proc) => set({ ...form, proc, lab: { ...form.lab, pontics: form.lab.pontics.filter((p) => proc.teeth.includes(p)) } })} onTap={form.lab.bridge ? (fdi) => set({ ...form, proc: { ...form.proc, teeth: tapBridgeTooth(teeth, fdi) }, lab: { ...form.lab, pontics: [] } }) : undefined} />
        </View>
        {bridge ? <BridgeCard view={bridge} lab={form.lab} set={(lab) => set({ ...form, lab })} teeth={teeth} editable={editable} /> : null}
        <LabCard
          view={card}
          lab={form.lab}
          set={(lab) => set({ ...form, lab })}
          banner={stored ? caseBanner(stored, ctxLab) : null}
          others={others}
          onOpenCase={(id) => router.push({ pathname: "/lab-order", params: { patientId, name: patientName, caseId: id } })}
          what={editable}
          onWhat={(isBridge) => set({ ...form, proc: { ...form.proc, teeth: [] }, lab: { ...form.lab, bridge: isBridge, pontics: [] } })}
          editable={editable}
          photoUri={shot?.uri}
          photoDone={!!stored?.shadePhoto}
          onPhoto={editable ? async () => setShot((await takeShot("photo").catch(() => null)) ?? shot) : undefined}>
          {asking ? (
            <View style={{ gap: 6 }}>
              <Txt size={13} weight="600" color="#475569">
                {ar ? "إيه اللي يتغيّر؟" : "What should change?"}
              </Txt>
              <TextInput
                value={form.change}
                onChangeText={(v) => set({ ...form, change: v })}
                multiline
                numberOfLines={2}
                maxLength={500}
                placeholder={ar ? "مثلاً: اللون A3 مش A2" : "e.g. Shade A3, not A2"}
                placeholderTextColor="#94A3B8"
                accessibilityLabel={ar ? "التغيير المطلوب" : "The change you want"}
                textAlignVertical="top"
                style={[{ minHeight: 70, borderWidth: 2, borderColor: "#FACC15", borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16, fontSize: 16, lineHeight: 23, color: "#0F172A", backgroundColor: "#FFFBEB", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left" }, noOutline]}
              />
            </View>
          ) : null}
        </LabCard>
      </ScrollView>

      <View style={{ minHeight: 112 + insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16 + insets.bottom, gap: 8 }}>
        <Press onPress={save} disabled={!canSave} accessibilityState={{ disabled: !canSave, busy }} style={{ height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: canSave || busy || saved ? 1 : 0.4 }}>
          {busy ? <Spinner size={20} color="#1A1206" /> : null}
          <Txt weight="600" color="#1A1206">
            {saveLabel}
          </Txt>
        </Press>
        {error ? (
          <Txt size={14} weight="600" color="#B91C1C" center lh={1.4} accessibilityRole="alert">
            {error}
          </Txt>
        ) : null}
        <Txt size={13} color="#64748B" center>
          {footHint}
        </Txt>
      </View>
    </KeyboardAvoidingView>
  );
}
