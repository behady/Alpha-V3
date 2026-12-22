/**
 * The patient file — design/prototype/Profile.dc.html: who the patient is, what to be careful
 * about, and everything done so far. The yellow button at the foot writes a procedure note; the
 * Photos tab takes pictures; the Plan tab holds the agreed work and the options to choose between.
 * A lab order and a follow-up arrive with their own part.
 */
import { holdsPermission, seesPatientMoney } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { filePatientMedia, takeShot } from "~/data/media";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { usePatientFile } from "~/data/usePatientFile";
import { usePatientMoney } from "~/data/usePatientMoney";
import { printHtml } from "~/data/pdf";
import { sendRxSheet, usePrescriptions } from "~/data/usePrescriptions";
import { useLabCases } from "~/data/useLab";
import { askAiPlan, clinicCard, sendPlanSheet } from "~/data/planExtras";
import { useCatalog } from "~/data/useCatalog";
import { createPlan, savePlan, usePlans } from "~/data/usePlans";
import { saveErrorText } from "~/logic/api";
import { chartView, clinicalView, marksOf, selView, type ClinChip } from "~/logic/chart";
import { chipsOf, factsOf, historyView, isBirthday, mediaFromDocs, nextVisit, noteFromDoc, tabsOf, type FileMedia, type FileTab, type HistChip, type NoteTap } from "~/logic/file";
import { moneyView } from "~/logic/money";
import { orthoView } from "~/logic/ortho";
import { orthoStartOffer } from "~/logic/orthoStart";
import { rxListView, type RxCard } from "~/logic/rx";
import { ageSexLabel, rxSendText, rxSheetHtml } from "~/logic/rxSheet";
import { notebookView } from "~/logic/notebook";
import { dayHeader } from "~/logic/format";
import {
  addOptionsFields,
  aiLines,
  chooseFields,
  copyOptionFields,
  jobRequest,
  lastOptionId,
  newPlanWith,
  nothingPricedText,
  optionSheet,
  optionTarget,
  planTabView,
  removeOptionFields,
  renameFields,
  sentFields,
  sheetOf,
  showCards,
  startJob,
  type AiOptionIn,
  type JobTap,
  type PlanInput,
  type PlanWrite,
} from "~/logic/plan";
import { planSheetHtml, sendResult } from "~/logic/planSheet";
import { alertsOf } from "~/logic/patients";
import { t } from "~/logic/strings";
import { AlertBeat, Cake, Wave } from "~/ui/file/FileMotion";
import { HistoryTab } from "~/ui/file/HistoryTab";
import { MedicalSheet } from "~/ui/file/MedicalSheet";
import { MoneyTab } from "~/ui/file/MoneyTab";
import { OrthoTab } from "~/ui/file/OrthoTab";
import { RxTab } from "~/ui/file/RxTab";
import { NotebookCard, NotebookPage } from "~/ui/file/Notebook";
import { PhotosTab } from "~/ui/file/PhotosTab";
import { OptionSheet, ShowOptions, StartSheet } from "~/ui/file/PlanSheets";
import { NewNoteSheet, type NoteTarget } from "~/ui/NewNoteSheet";
import { chipsByNote } from "~/logic/lab";
import { PlanTab } from "~/ui/file/PlanTab";
import { TeethTab } from "~/ui/file/TeethTab";
import { Viewer } from "~/ui/file/Viewer";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

export function PatientFile({ patientId }: { patientId: string }) {
  const { session, lang, uid, role, permissions, switches, orthoOn } = useSession();
  const [medical, setMedical] = useState(false);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { today } = useClock();
  const file = usePatientFile(patientId);
  const canMoney = seesPatientMoney(role, permissions);
  const [tab, setTab] = useState<FileTab>("history");
  /** The chart fills in tooth by tooth the first time the Teeth tab is opened, not every time. */
  const [teethSeen, setTeethSeen] = useState(false);
  const [hq, setHq] = useState("");
  const [hk, setHk] = useState<HistChip>("all");
  const [sel, setSel] = useState<string | null>(null);
  const [tq, setTq] = useState("");
  const [tk, setTk] = useState<ClinChip>("all");
  const [insurer, setInsurer] = useState<string | null>(null);
  const [nb, setNb] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // The ortho case comes with the money answer (the website keeps both behind the same permission).
  const money = usePatientMoney(patientId, canMoney && (tab === "money" || tab === "ortho"));
  const rxDocs = usePrescriptions(patientId);
  const plans = usePlans(patientId);
  const catalog = useCatalog();
  const [aiBusy, setAiBusy] = useState(false);
  const mayLab = holdsPermission(role, permissions, "access.lab");
  const labCases = useLabCases(patientId, mayLab);
  const [follow, setFollow] = useState<NoteTarget | null>(null);
  /** The Plan tab's overlays: an option opened, a treatment about to start, the options shown to the patient. */
  const [opt, setOpt] = useState<{ planId: string; optionId: string } | null>(null);
  const [job, setJob] = useState<{ planId: string; lineId: string } | null>(null);
  const [show, setShow] = useState(false);
  const [picked, setPicked] = useState<{ letter: string; title: string } | null>(null);
  const [planBusy, setPlanBusy] = useState("");
  const [rxBusy, setRxBusy] = useState("");
  const [rxError, setRxError] = useState<{ id: string; text: string } | null>(null);
  const [planError, setPlanError] = useState("");

  const back = () => (router.canGoBack() ? router.back() : router.replace("/patients"));
  const top = insets.top + 24;
  const backButton = (
    <Press onPress={back} accessibilityLabel={t("file.back", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }}>
      <Icon name={lang === "ar" ? "chevronRight" : "chevronLeft"} size={20} width={2.4} />
    </Press>
  );

  if (session.phase !== "in") return null;
  if (file.phase !== "ready" || !file.patient) {
    return (
      <View style={{ flex: 1, backgroundColor: "#F5F6F8", paddingTop: top, paddingHorizontal: 16, gap: 16 }}>
        {backButton}
        <Txt color="#475569" lh={1.5}>
          {t(file.phase === "missing" ? "file.missing" : file.phase === "failed" ? "file.failed" : "file.loading", lang)}
        </Txt>
      </View>
    );
  }

  const patient = file.patient;
  const name = typeof patient.name === "string" && patient.name.trim() ? patient.name.trim() : lang === "ar" ? "بدون اسم" : "No name";
  const notes = file.notes.map((n) => noteFromDoc(String(n.id), n));
  const media = mediaFromDocs(file.media, notes, lang);
  const alerts = alertsOf(patient, lang);
  const isNew = !notes.some((n) => n.stage !== "planned");
  const birthday = isBirthday(patient, today);
  const next = nextVisit(file.appts, today, lang);
  const chips = chipsOf({ birthday, next: next ? next.label : "", isNew, insurers: notes.map((n) => n.payer) }, lang);
  const facts = factsOf(patient, today, lang);
  const canWrite = holdsPermission(role, permissions, "clinical.edit");
  const canEditPatient = holdsPermission(role, permissions, "patients.edit");
  // The card folded away (the person's own switch): a small chip still opens it. No alert yet:
  // someone who may edit the patient gets a quiet chip to write one.
  const medChip = alerts.length ? (switches.hideAlert ? t("file.alert", lang) : "") : canEditPatient ? (lang === "ar" ? "تنبيه طبي" : "Medical alert") : "";
  const planInput: PlanInput = { plans: plans ?? [], notes: file.notes.map((n) => ({ id: String(n.id), data: n })), appts: file.appts, showMoney: canMoney, numbering: file.numbering, lang, today };
  const plan = planTabView(planInput);
  const tabs = tabsOf({ photos: media.length, plan: plan.count, rx: rxDocs ? rxDocs.length : 0 }, canMoney, lang, role === "Dentist" || holdsPermission(role, permissions, "access.ortho"));
  const shownTab = tabs.some((x) => x.id === tab) ? tab : "history";
  const notebook = notebookView(file.notebook, { uid, role }, { name, gender: typeof patient.gender === "string" ? patient.gender : "" }, session.me.name, today, lang);
  const marks = marksOf(notes, patient.teethData, today, lang);
  const openMedia = (m: FileMedia) => setViewing(m.id);
  // A picture is filed in the patient's gallery the moment it is taken, as on the website.
  const take = async (kind: "photo" | "xray") => {
    const shot = await takeShot(kind).catch(() => null);
    if (!shot) return;
    setSending(true);
    const ok = await filePatientMedia(session.clinicId, { id: patientId, name }, shot, session.me.name).then(
      () => true,
      () => false,
    );
    setSending(false);
    say(t(ok ? "file.photoSaved" : "file.photoFailed", lang));
  };
  const viewAt = viewing ? media.findIndex((m) => m.id === viewing) : -1;

  const ar = lang === "ar";
  const openNote = (noteId: string) => router.push({ pathname: "/procedure", params: { patientId, name, jobId: noteId } });
  /** A treatment tapped in History or Teeth: a planned one opens to be done, any other to be read and changed. */
  const openRow = (id: string, tap: NoteTap) => {
    if (tap) router.push({ pathname: "/procedure", params: { patientId, name, ...(tap === "do" ? { jobId: id } : { noteId: id }) } });
  };
  const onJob = (tap: JobTap) => {
    setPlanError("");
    if (tap.kind === "note") openNote(tap.noteId);
    else setJob({ planId: tap.planId, lineId: tap.lineId });
  };
  /** A plan record saved as the website saves it; answers whether it went through. */
  const writePlan = async (busyKey: string, planId: string, write: PlanWrite): Promise<boolean> => {
    if (!write.fields) {
      setPlanError(write.why);
      return false;
    }
    setPlanBusy(busyKey);
    setPlanError("");
    const how = await savePlan(session.clinicId, planId, write.fields).catch(() => null);
    setPlanBusy("");
    if (!how) setPlanError(ar ? "لم يُحفظ. حاول مرة أخرى." : "Not saved. Try again.");
    else if (how === "queued") say(ar ? "لا توجد إشارة — سيُحفظ عند عودتها" : "No signal — it will be saved when the signal is back");
    return !!how;
  };
  const choose = async (planId: string, optionId: string, then: (c: { letter: string; title: string }) => void) => {
    const card = plan.cards.find((c) => c.planId === planId && c.optionId === optionId);
    if (await writePlan(optionId, planId, chooseFields(planInput, planId, optionId))) then({ letter: card ? card.letter : "", title: card ? card.title : "" });
  };
  const starting = job ? startJob(planInput, job.planId, job.lineId) : null;
  /** Start: the website's own request (charged once, there), then the new note opens to be written. */
  const start = async () => {
    const body = starting ? jobRequest(starting, { clinicId: session.clinicId, patientId, today }) : null;
    if (!body) return;
    setPlanBusy("job");
    setPlanError("");
    let res = await callApi("/api/clinical/procedures", body);
    // Two treatments of one plan started at the same moment: the website asks to press again.
    for (let tries = 0; !res.ok && res.data.reason === "planShareMoved" && tries < 2; tries++) res = await callApi("/api/clinical/procedures", body);
    setPlanBusy("");
    const noteId = typeof res.data.noteId === "string" ? res.data.noteId : "";
    // Already started from another screen: its note is the one to write.
    if (!res.ok && !(res.data.reason === "alreadyCharged" && noteId)) {
      const said = typeof res.data.error === "string" ? res.data.error : "";
      return setPlanError(res.kind === "offline" ? t("save.offline", lang) : said || saveErrorText(res, lang));
    }
    setJob(null);
    if (noteId) openNote(noteId);
  };
  const opened = opt ? optionSheet(planInput, opt.planId, opt.optionId) : null;
  const letterOf = (fields: Record<string, unknown> | null, optionId: string) => {
    const all = fields && Array.isArray(fields.options) ? (fields.options as Array<{ id?: unknown; letter?: unknown }>) : [];
    const hit = all.find((o) => o.id === optionId);
    return hit && typeof hit.letter === "string" ? hit.letter : "";
  };
  /** "Copy as new option": the copy opens at once, to change what is different. */
  const copyOption = async (planId: string, optionId: string) => {
    const write = copyOptionFields(planInput, planId, optionId);
    if (!(await writePlan("copy", planId, write)) || !write.fields) return;
    const id = lastOptionId(write.fields);
    setOpt({ planId, optionId: id });
    const letter = letterOf(write.fields, id);
    say(ar ? `اتنسخ كاختيار ${letter} — غيّر المختلف` : `Copied as option ${letter} — change what is different`);
  };
  const removeOption = async (planId: string, optionId: string) => {
    if (!(await writePlan("remove", planId, removeOptionFields(planInput, planId, optionId)))) return;
    setOpt(null);
    say(ar ? "اتشال الاختيار" : "Option removed");
  };
  /** "Send on WhatsApp": the option as a PDF through the website's own route; a Draft plan then reads "shown". */
  const sendOption = async (planId: string, optionId: string) => {
    const data = sheetOf(planInput, planId, optionId, catalog ? catalog.services : []);
    if (!data || !data.visits.length) return setPlanError(ar ? "ضيف علاج واحد على الأقل الأول." : "Add at least one treatment first.");
    setPlanBusy("send");
    setPlanError("");
    const clinic = await clinicCard(session.clinicId, session.clinicName);
    const html = planSheetHtml({ lang, clinic, dateLabel: dayHeader(today, lang), patientName: name, doctor: session.me.name, currency: clinic.currency, sheet: data });
    const res = await sendPlanSheet({ clinicId: session.clinicId, patientId, html }).catch(() => null);
    setPlanBusy("");
    if (!res) return setPlanError(ar ? "الموبايل ما قدرش يعمل ملف الـ PDF." : "This phone could not make the PDF.");
    if (!res.ok && (res.kind !== "refused" || res.reason)) return setPlanError(saveErrorText(res, lang));
    const out = sendResult(res.data, lang);
    if (out.kind === "failed") return setPlanError(out.text);
    say(out.kind === "sent" ? (ar ? `اختيار ${data.letter} اتبعت للمريض على واتساب PDF` : `Option ${data.letter} sent to the patient on WhatsApp as a PDF`) : out.text);
    if (out.kind === "open") void Linking.openURL(out.url).catch(() => say(ar ? "واتساب مش موجود على الموبايل ده." : "WhatsApp is not on this phone."));
    const shown = sentFields(planInput, planId);
    if (shown) void savePlan(session.clinicId, planId, shown).catch(() => {});
  };
  /** A saved prescription as the sheet of paper: the clinic's heading read fresh, the dentist named on it. */
  const rxHtml = async (card: RxCard) => {
    const clinic = await clinicCard(session.clinicId, session.clinicName);
    return rxSheetHtml({ clinic, patientName: name, ageSex: ageSexLabel(patient, today), rx: { ...card.sheet, doctor: card.sheet.doctor || session.me.name } });
  };
  /** "PDF / Print": Android's own print window — "Save as PDF" keeps the file, a printer prints it. */
  const rxPdf = async (card: RxCard) => {
    setRxBusy(`pdf:${card.id}`);
    setRxError(null);
    const ok = await rxHtml(card)
      .then(printHtml)
      .then(() => true)
      .catch(() => false);
    setRxBusy("");
    if (!ok) setRxError({ id: card.id, text: ar ? "الموبايل ما قدرش يفتح ملف الـ PDF." : "This phone could not open the PDF." });
  };
  /** "WhatsApp": the same sheet as a PDF through the website's own route, from the clinic's number. */
  const rxSend = async (card: RxCard) => {
    setRxBusy(`send:${card.id}`);
    setRxError(null);
    const res = await rxHtml(card)
      .then((html) => sendRxSheet({ clinicId: session.clinicId, patientId, html }))
      .catch(() => null);
    setRxBusy("");
    if (!res) return setRxError({ id: card.id, text: ar ? "الموبايل ما قدرش يعمل ملف الـ PDF." : "This phone could not make the PDF." });
    if (!res.ok && (res.kind !== "refused" || res.reason)) return setRxError({ id: card.id, text: saveErrorText(res, lang) });
    const out = sendResult(res.data, lang);
    const text = rxSendText(out.kind, out.text, lang);
    if (out.kind === "failed") return setRxError({ id: card.id, text });
    say(text);
    if (out.kind === "open") void Linking.openURL(out.url).catch(() => say(ar ? "واتساب مش موجود على الموبايل ده." : "WhatsApp is not on this phone."));
  };
  /** "✦ Suggest with AI": the website's plan assistant reads the chart; its options join the plan being compared. */
  const suggest = async () => {
    if (aiBusy || !catalog) return;
    setAiBusy(true);
    const res = await askAiPlan({ clinicId: session.clinicId, patientId, lang });
    if (!res.ok) {
      setAiBusy(false);
      const why = res.kind === "refused" && !res.reason && typeof res.data.error === "string" ? res.data.error : saveErrorText(res, lang);
      return say(why);
    }
    let skipped = 0;
    const options = (Array.isArray(res.data.options) ? (res.data.options as AiOptionIn[]) : []).map((o) => {
      const made = aiLines(o, catalog.services);
      skipped += made.skipped;
      return { name: typeof o.title === "string" ? o.title : "", lines: made.lines };
    });
    const count = options.filter((o) => o.lines.length).length;
    const target = optionTarget(planInput);
    let saved = false;
    let why = "";
    if (target) {
      const write = addOptionsFields(planInput, target.planId, options);
      why = write.why;
      saved = !!write.fields && !!(await savePlan(session.clinicId, target.planId, write.fields).catch(() => null));
    } else {
      const fields = newPlanWith({ dentistId: session.me.staffId, dentistName: session.me.name, options, lang });
      if (!fields) why = nothingPricedText(lang);
      else saved = !!(await createPlan({ clinicId: session.clinicId, fields, patient: { id: patientId, name }, dentistName: session.me.name, uid: uid ?? "", catalog }).done.catch(() => null));
    }
    setAiBusy(false);
    if (!saved) return say(why || (ar ? "لم يُحفظ. حاول مرة أخرى." : "Not saved. Try again."));
    const left = skipped ? (ar ? ` · ${skipped} خطوة مش في قايمة الأسعار اتسابت` : ` · ${skipped} step${skipped > 1 ? "s" : ""} not on the price list left out`) : "";
    say((ar ? `الذكاء الاصطناعي ضاف ${count} اختيار — راجعهم قبل ما تعرضهم` : `The AI added ${count} option${count > 1 ? "s" : ""} — check them before you show them`) + left);
  };
  // A dentist who may not write treatments reads an option; he cannot change or start it.
  const sheet = opened ? { ...opened, canEdit: opened.canEdit && canWrite } : null;

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
        {/* The header sits ABOVE the scrolling list, not pinned inside it: on Android a button in a pinned
            (sticky) header stops answering taps once the list has scrolled (react-native issue 51290). */}
        <View style={[{ backgroundColor: "rgba(245,246,248,0.9)", paddingTop: top, paddingHorizontal: 16, paddingBottom: 12, gap: 12 }, Platform.OS === "web" ? ({ backdropFilter: "blur(16px)" } as object) : null]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            {backButton}
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <Txt m size={20} weight="700" lh={1.2} style={{ flexShrink: 1 }}>
                  {name}
                </Txt>
                {isNew ? <Wave label={t("file.new", lang)} /> : null}
                {birthday ? <Cake label={t("file.birthday", lang)} /> : null}
              </View>
              {facts ? (
                <Txt size={13} color="#64748B">
                  {facts}
                </Txt>
              ) : null}
            </View>
          </View>
          {/* Six or seven tabs do not fit a phone: the strip slides sideways, each tab as wide as its word. */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ borderRadius: 16, backgroundColor: "#FFFFFF", boxShadow: "0px 1px 2px rgba(15,23,42,0.04)" }} contentContainerStyle={{ flexDirection: "row", gap: 4, padding: 4, minWidth: "100%" }}>
            {tabs.map((x) => (
              <Press
                key={x.id}
                onPress={() => {
                  if (shownTab === "teeth" && x.id !== "teeth") setTeethSeen(true);
                  setTab(x.id);
                }}
                accessibilityState={{ selected: shownTab === x.id }} style={{ flexGrow: 1, height: 44, paddingHorizontal: 14, borderRadius: 12, backgroundColor: shownTab === x.id ? "#111318" : "transparent", alignItems: "center", justifyContent: "center" }}>
                <Txt size={13} weight="600" color={shownTab === x.id ? "#FFFFFF" : "#475569"} numberOfLines={1}>
                  {x.label}
                </Txt>
              </Press>
            ))}
          </ScrollView>
        </View>

      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 24 + insets.bottom, gap: 12 }}>
          {alerts.length && !switches.hideAlert ? (
            <Press onPress={() => setMedical(true)} accessibilityLabel={`${t("file.alert", lang)} · ${alerts.join(" · ")}`}>
              <AlertBeat icon={<Icon name="alert" size={22} color="#991B1B" width={2.2} />} style={{ flexDirection: "row", gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA" }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt size={13} weight="600" color="#991B1B">
                    {t("file.alert", lang)}
                  </Txt>
                  {alerts.map((a) => (
                    <Txt key={a} weight="600" lh={1.35} color="#991B1B">
                      {a}
                    </Txt>
                  ))}
                </View>
                {canEditPatient ? <Icon name="pencil" size={18} color="#991B1B" width={2} /> : null}
              </AlertBeat>
            </Press>
          ) : null}

          {chips.length || medChip ? (
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              {medChip ? (
                <Press onPress={() => setMedical(true)} style={{ height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: alerts.length ? "#FEF2F2" : "#FFFFFF", borderWidth: 1, borderColor: alerts.length ? "#FECACA" : "#E2E8F0", flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon name={alerts.length ? "alert" : "plus"} size={14} color={alerts.length ? "#991B1B" : "#475569"} width={2.4} />
                  <Txt size={13} weight="600" color={alerts.length ? "#991B1B" : "#475569"}>
                    {medChip}
                  </Txt>
                </Press>
              ) : null}
              {chips.map((c) => (
                <View key={c.label} style={{ height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: c.bg, justifyContent: "center" }}>
                  <Txt size={13} weight="600" color={c.ink}>
                    {c.label}
                  </Txt>
                </View>
              ))}
            </View>
          ) : null}

          <NotebookCard view={notebook} onOpen={() => setNb(true)} />

          {shownTab === "history" ? (
            <HistoryTab view={historyView({ notes, appts: file.appts, media, today, q: hq, chip: hk, numbering: file.numbering, lang, showMoney: canMoney, canWrite })} q={hq} onQ={setHq} onChip={setHk} onOpenMedia={openMedia} onOpenRow={openRow} known={notes.map((n) => n.id)} />
          ) : shownTab === "teeth" ? (
            <TeethTab
              fillIn={!teethSeen}
              chart={chartView(marks, sel, file.numbering, lang)}
              sel={selView(sel, marks, file.numbering, lang)}
              view={clinicalView({ notes, appts: file.appts, marks, sel, q: tq, chip: tk, insurer, numbering: file.numbering, lang, showMoney: canMoney, today, canWrite })}
              q={tq}
              onQ={setTq}
              onChip={setTk}
              onInsurer={setInsurer}
              onOpenRow={openRow}
              onTooth={(fdi) => setSel((old) => (fdi && old !== fdi ? fdi : null))}
              labChips={chipsByNote(labCases ?? [], { numbering: file.numbering, lang, today })}
            />
          ) : shownTab === "photos" ? (
            <PhotosTab media={media} today={today} onOpen={openMedia} onTake={holdsPermission(role, permissions, "patients.edit") ? take : undefined} busy={sending} />
          ) : shownTab === "plan" ? (
            <PlanTab
              view={{ ...plan, canShow: plan.canShow && canWrite }}
              next={next ? { label: next.label, what: next.what } : null}
              canWrite={canWrite}
              onJob={onJob}
              onAdd={() => router.push({ pathname: "/procedure", params: { patientId, name, status: "planned" } })}
              onOption={(c) => {
                setPlanError("");
                setOpt({ planId: c.planId, optionId: c.optionId });
              }}
              onNewOption={() => router.push({ pathname: "/plan-step", params: { patientId, name } })}
              onSuggest={() => void suggest()}
              aiBusy={aiBusy}
              onShow={() => {
                setPlanError("");
                setPicked(null);
                setShow(true);
              }}
            />
          ) : shownTab === "rx" ? (
            <RxTab cards={rxDocs ? rxListView(rxDocs, today, lang) : null} canWrite={canWrite} busy={rxBusy} error={rxError} onNew={() => router.push({ pathname: "/prescription", params: { patientId, name } })} onSend={(c) => void rxSend(c)} onPdf={(c) => void rxPdf(c)} />
          ) : shownTab === "ortho" ? (
            <OrthoTab
              money={money}
              cards={orthoView(money.answer?.ortho, today, lang)}
              canMoney={canMoney}
              offer={orthoStartOffer({ moduleOn: orthoOn, hasActive: (money.answer?.ortho ?? []).some((c) => c.status === "active"), canAdd: holdsPermission(role, permissions, "finance.add") }, lang)}
              onStart={() => router.push({ pathname: "/ortho-start", params: { patientId, name } })}
            />
          ) : (
            <MoneyTab money={money} view={money.answer ? moneyView(money.answer, notes, file.numbering, today, lang) : null} />
          )}
        </View>
      </ScrollView>

      <View style={{ backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(28, 12 + insets.bottom), flexDirection: "row", gap: 8 }}>
        {canWrite && mayLab ? (
          <Press onPress={() => router.push({ pathname: "/lab-order", params: { patientId, name } })} style={{ flex: 1, minWidth: 0, height: 56, borderRadius: 16, borderWidth: 1.5, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", gap: 2 }}>
            <Icon name="flask" size={20} />
            <Txt size={14} weight="600" numberOfLines={1}>
              {ar ? "طلب معمل" : "Lab order"}
            </Txt>
          </Press>
        ) : null}
        <Press onPress={() => setFollow({ patientId, name, phone: typeof patient.phone === "string" ? patient.phone : "", source: "patient" })} style={{ flex: 1, minWidth: 0, height: 56, borderRadius: 16, borderWidth: 1.5, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", gap: 2 }}>
          <Icon name="bell" size={20} />
          <Txt size={14} weight="600" numberOfLines={1}>
            {ar ? "متابعة" : "Follow-up"}
          </Txt>
        </Press>
        {canWrite ? (
          <Press onPress={() => router.push({ pathname: "/procedure", params: { patientId, name } })} style={{ flex: 1.25, minWidth: 0, height: 56, borderRadius: 16, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center", gap: 2 }}>
            <Icon name="plus" size={20} color="#1A1206" />
            <Txt size={14} weight="600" color="#1A1206" numberOfLines={1}>
              {t("file.procNote", lang)}
            </Txt>
          </Press>
        ) : null}
      </View>

      {sheet ? (
        <OptionSheet
          view={sheet}
          busy={planBusy}
          error={planError}
          onClose={() => setOpt(null)}
          onCopy={() => void copyOption(sheet.planId, sheet.optionId)}
          onSend={() => void sendOption(sheet.planId, sheet.optionId)}
          onRemove={() => void removeOption(sheet.planId, sheet.optionId)}
          onRename={(text) => void writePlan("name", sheet.planId, renameFields(planInput, sheet.planId, sheet.optionId, text))}
          onAddStep={() => router.push({ pathname: "/plan-step", params: { patientId, name, planId: sheet.planId, optionId: sheet.optionId } })}
          onStart={() =>
            void choose(sheet.planId, sheet.optionId, (c) => {
              setOpt(null);
              say(ar ? `تم اختيار ${c.letter} · خطواته في «لم يُنفذ بعد»` : `Option ${c.letter} chosen · its steps are in "Still to do"`);
            })
          }
        />
      ) : null}
      {starting ? <StartSheet job={starting} busy={planBusy === "job"} error={planError} onClose={() => setJob(null)} onGo={start} /> : null}
      {show ? <ShowOptions name={name} cards={showCards(planInput)} chosen={picked} busy={planBusy} error={planError} onChoose={(c) => void choose(c.planId, c.optionId, setPicked)} onClose={() => setShow(false)} /> : null}
      <NewNoteSheet key={follow ? "open" : "closed"} target={follow} onClose={() => setFollow(null)} />
      {medical ? <MedicalSheet patientId={patientId} patient={patient} name={name} canEdit={canEditPatient} onClose={() => setMedical(false)} /> : null}
      {nb ? <NotebookPage view={notebook} patientId={patientId} onClose={() => setNb(false)} /> : null}
      {viewAt >= 0 ? <Viewer media={media} at={viewAt} today={today} onAt={(i) => setViewing(media[i]?.id ?? null)} onClose={() => setViewing(null)} /> : null}
    </View>
  );
}
