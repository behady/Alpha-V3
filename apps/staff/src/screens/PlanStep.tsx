/**
 * One treatment added to a plan option — the prototype's "+ New option" and "+ Add a step": the
 * procedure note's own teeth and treatment cards, saved into the plan instead of the history.
 *
 * Nothing is charged here: an option is only a proposal until the patient chooses it. The price is
 * the clinic's own (private) list, with the dentist's discount up to his own limit; the dentist
 * also says how many visits it takes and may write a note that opens with the treatment when it is
 * started. Insurers are given on the website.
 */
import { PRIVATE_PAYER_ID } from "@/lib/payers";
import { holdsPermission, seesPatientMoney } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { useCatalog } from "~/data/useCatalog";
import { useClock } from "~/data/useClock";
import { usePatientDoc } from "~/data/usePatientDoc";
import { usePatientNotesRaw, useToothNumbering } from "~/data/usePatientNotes";
import { createPlan, savePlan, usePlans, type PlanSaved } from "~/data/usePlans";
import { noteFromDoc } from "~/logic/file";
import { addLineFields, lastOptionId, lineFromForm, newOptionFields, newPlanFields, optionTarget, stepVisits, visitsFor, type PlanInput } from "~/logic/plan";
import { newState, pricing, procView, type ProcCtx, type ProcState } from "~/logic/procedure";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { procCard, TeethCard } from "~/ui/proc/TeethCard";
import { TreatmentCard } from "~/ui/proc/TreatmentCard";
import { SpeakButton } from "~/ui/SpeakButton";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

type Target = { planId: string; optionId: string };
const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;
const NOTE_MAX = 500;

export function PlanStep({ patientId, name, planId, optionId }: { patientId: string; name: string; planId: string; optionId: string }) {
  const { session, lang, uid, role, permissions } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  const catalog = useCatalog();
  const raw = usePatientNotesRaw(patientId, true);
  const plans = usePlans(patientId);
  const patient = usePatientDoc(patientId);
  const numbering = useToothNumbering();
  const [edited, setEdited] = useState<ProcState | null>(null);
  /** The dentist's own number of visits; null = the price list's. */
  const [visits, setVisits] = useState<number | null>(null);
  const [note, setNote] = useState("");
  /** The option this form adds to; a new option has none until its first treatment is saved. */
  const [target, setTarget] = useState<Target | null>(planId && optionId ? { planId, optionId } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const ar = lang === "ar";
  const back = () => (router.canGoBack() ? router.back() : router.replace("/patients"));
  if (session.phase !== "in") return null;
  const clinicId = session.clinicId;
  const me = { staffId: session.me.staffId, name: session.me.name };
  const patientName = (typeof patient?.name === "string" && patient.name.trim()) || name;
  const mayWrite = holdsPermission(role, permissions, "clinical.edit");
  const title = planId ? (ar ? "أضف خطوة" : "Add a step") : ar ? "اختيار جديد" : "New option";

  const header = (
    <View style={{ paddingTop: insets.top + 24, paddingHorizontal: 16, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Press onPress={back} accessibilityLabel={t("file.back", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }}>
        <Icon name={ar ? "chevronRight" : "chevronLeft"} size={20} width={2.4} />
      </Press>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt m size={20} weight="700" numberOfLines={1}>
          {title}
        </Txt>
        <Txt size={13} color="#64748B" numberOfLines={1}>
          {patientName}
        </Txt>
      </View>
    </View>
  );

  if (!mayWrite || !catalog || !raw || !plans) {
    return (
      <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
        {header}
        <View style={{ padding: 24, alignItems: "center", gap: 12 }}>
          {mayWrite ? <Spinner /> : null}
          <Txt size={mayWrite ? 13 : 16} color={mayWrite ? "#64748B" : "#475569"} center lh={1.5}>
            {t(mayWrite ? "proc.loading" : "save.noPermission", lang)}
          </Txt>
        </View>
      </View>
    );
  }

  const fresh: ProcState = { ...newState(catalog.payers, "planned"), payerId: PRIVATE_PAYER_ID };
  const state = edited ?? fresh;
  const set = (next: ProcState) => {
    setEdited(next);
    if (error) setError("");
  };
  const showMoney = seesPatientMoney(role, permissions);
  const ctx: ProcCtx = {
    option: true,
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
    showMoney,
    numbering,
    lang,
    today,
    requestKey: "",
    mode: "new",
    startStatus: "planned",
    error: "",
    saved,
    busy,
  };
  const view = procView(state, ctx);
  const input: PlanInput = { plans, notes: raw, appts: [], showMoney, numbering, lang, today };

  const service = catalog.services.find((s) => s.name === state.service) ?? catalog.services.find((s) => !!s.nameAr && s.nameAr === state.service);
  const span = service ? visitsFor(service, state.teeth.length, visits) : null;
  const usual = service ? visitsFor(service, state.teeth.length, null) : null;

  const save = async (again: boolean) => {
    if (!view.canSave || !service) return;
    const line = lineFromForm({ service, teeth: state.teeth, price: pricing(state, catalog).unit, discount: showMoney ? Number(state.discount) || 0 : 0, dmode: state.dmode, payerId: PRIVATE_PAYER_ID, visits, note });
    setBusy(true);
    setError("");
    let how: PlanSaved;
    let next: Target;
    try {
      if (target) {
        const w = addLineFields(input, target.planId, target.optionId, line);
        if (!w.fields) throw new Error(w.why);
        how = await savePlan(clinicId, target.planId, w.fields);
        next = target;
      } else {
        const draft = optionTarget(input);
        if (draft) {
          const w = newOptionFields(input, draft.planId, line);
          if (!w.fields) throw new Error(w.why);
          how = await savePlan(clinicId, draft.planId, w.fields);
          next = { planId: draft.planId, optionId: lastOptionId(w.fields) };
        } else {
          const fields = newPlanFields({ dentistId: me.staffId, dentistName: me.name, line, lang });
          const made = createPlan({ clinicId, fields, patient: { id: patientId, name: patientName }, dentistName: me.name, uid: uid ?? "", catalog });
          how = await made.done;
          next = { planId: made.id, optionId: lastOptionId(fields) };
        }
      }
    } catch (e) {
      setBusy(false);
      const why = e instanceof Error && e.message && !/permission|firebase/i.test(e.message) ? e.message : "";
      setError(why || (ar ? "لم يُحفظ. حاول مرة أخرى." : "Not saved. Try again."));
      return;
    }
    setBusy(false);
    setTarget(next);
    say(how === "saved" ? (ar ? "أُضيف إلى الاختيار" : "Added to the option") : ar ? "لا توجد إشارة — سيُحفظ عند عودتها" : "No signal — it will be saved when the signal is back");
    if (again) {
      setVisits(null);
      setNote("");
      return setEdited({ ...fresh, child: state.child });
    }
    setSaved(true);
    setTimeout(back, 600);
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "web" ? undefined : "padding"} style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      {header}
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}>
        <TeethCard view={view} state={state} set={set} />
        <TreatmentCard
          view={view}
          state={state}
          set={(next) => {
            // Another treatment has its own number of visits.
            if (next.service !== state.service) setVisits(null);
            set(next);
          }}
          catalog={catalog}
          planOnly
          option
        />
        {service && span && usual ? (
          <View style={[procCard, { paddingVertical: 20, paddingHorizontal: 16, gap: 16 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Txt m size={20} weight="700">
                  {ar ? "الزيارات" : "Visits"}
                </Txt>
                <Txt size={13} color="#64748B" lh={1.4}>
                  {span.perVisit > 1 ? (ar ? `${span.perVisit} أسنان في الزيارة` : `${span.perVisit} teeth a visit`) : span.visits === usual.visits ? (ar ? "زي قايمة الأسعار" : "As the price list says") : ar ? `قايمة الأسعار بتقول ${usual.visits}` : `The price list says ${usual.visits}`}
                </Txt>
              </View>
              {([-1, 1] as const).map((dir) => {
                const next = stepVisits(service, state.teeth.length, visits, dir);
                const can = next !== span.visits;
                const button = (
                  <Press key={dir} onPress={() => setVisits(next)} disabled={!can} accessibilityLabel={dir < 0 ? (ar ? "زيارات أقل" : "Fewer visits") : ar ? "زيارات أكتر" : "More visits"} style={{ width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", opacity: can ? 1 : 0.35 }}>
                    {dir < 0 ? <View style={{ width: 14, height: 2, borderRadius: 1, backgroundColor: "#0F172A" }} /> : <Icon name="plus" size={18} width={2.4} />}
                  </Press>
                );
                return dir < 0 ? (
                  button
                ) : (
                  <View key="n" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Txt m size={20} weight="700" center style={{ minWidth: 28 }}>
                      {span.visits}
                    </Txt>
                    {button}
                  </View>
                );
              })}
            </View>
            <View style={{ gap: 8 }}>
              <Txt size={13} weight="600" color="#64748B">
                {ar ? "ملاحظة على العلاج ده · اختياري" : "Note on this treatment · optional"}
              </Txt>
              <View>
                <TextInput
                  value={note}
                  onChangeText={setNote}
                  multiline
                  numberOfLines={3}
                  maxLength={NOTE_MAX}
                  placeholder={ar ? "هتفتح مع العلاج لما تبدأه" : "It opens with the treatment when you start it"}
                  placeholderTextColor="#94A3B8"
                  accessibilityLabel={ar ? "ملاحظة على العلاج" : "Note on this treatment"}
                  textAlignVertical="top"
                  style={[{ minHeight: 92, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 14, paddingVertical: 12, paddingStart: 16, paddingEnd: 64, fontSize: 16, lineHeight: 23, color: "#0F172A", fontFamily: ar ? fonts.ar : fonts.body, textAlign: ar ? "right" : "left" }, noOutline]}
                />
                <View style={{ position: "absolute", end: 8, bottom: 12 }}>
                  <SpeakButton shape="round" value={note} onChange={setNote} max={NOTE_MAX} label={ar ? "قول الملاحظة" : "Speak the note"} />
                </View>
              </View>
            </View>
          </View>
        ) : null}
      </ScrollView>
      <View style={{ minHeight: 112 + insets.bottom, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16 + insets.bottom, gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Press onPress={() => save(true)} disabled={!view.canSave} style={{ flex: 1, height: 56, borderRadius: 16, borderWidth: 1.5, borderColor: "#0F172A", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", opacity: view.canSave ? 1 : 0.4 }}>
            <Txt weight="600">{t("proc.again", lang)}</Txt>
          </Press>
          <Press onPress={() => save(false)} disabled={!view.canSave} accessibilityState={{ disabled: !view.canSave, busy }} style={{ flex: 1, height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: view.canSave || busy || saved ? 1 : 0.4 }}>
            {busy ? <Spinner size={20} color="#1A1206" /> : null}
            <Txt weight="600" color="#1A1206">
              {saved ? (ar ? "تم ✓" : "Added ✓") : ar ? "أضف للاختيار" : "Add to option"}
            </Txt>
          </Press>
        </View>
        {error ? (
          <Txt size={14} weight="600" color="#B91C1C" center lh={1.4} accessibilityRole="alert">
            {error}
          </Txt>
        ) : null}
        <Txt size={13} color="#64748B" center>
          {view.over ? view.discLine : ar ? "لا يُحسب شيء الآن — المريض يختار أولًا." : "Nothing is charged now — the patient chooses first."}
        </Txt>
      </View>
    </KeyboardAvoidingView>
  );
}
