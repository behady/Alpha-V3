/**
 * The patient file — design/prototype/Profile.dc.html: who the patient is, what to be careful
 * about, and everything done so far. The yellow button at the foot writes a procedure note; the
 * Photos tab takes pictures. A lab order, a follow-up and a plan arrive with their own parts.
 */
import { holdsPermission, seesPatientMoney } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { filePatientMedia, takeShot } from "~/data/media";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { usePatientFile } from "~/data/usePatientFile";
import { usePatientMoney } from "~/data/usePatientMoney";
import { chartView, clinicalView, marksOf, selView, type ClinChip } from "~/logic/chart";
import { chipsOf, factsOf, historyView, isBirthday, mediaFromDocs, nextVisit, noteFromDoc, tabsOf, type FileMedia, type FileTab, type HistChip } from "~/logic/file";
import { moneyView } from "~/logic/money";
import { notebookView } from "~/logic/notebook";
import { alertsOf } from "~/logic/patients";
import { t } from "~/logic/strings";
import { HistoryTab } from "~/ui/file/HistoryTab";
import { MoneyTab } from "~/ui/file/MoneyTab";
import { NotebookCard, NotebookPage } from "~/ui/file/Notebook";
import { PhotosTab } from "~/ui/file/PhotosTab";
import { TeethTab } from "~/ui/file/TeethTab";
import { Viewer } from "~/ui/file/Viewer";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

export function PatientFile({ patientId }: { patientId: string }) {
  const { session, lang, uid, role, permissions } = useSession();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { today } = useClock();
  const file = usePatientFile(patientId);
  const canMoney = seesPatientMoney(role, permissions);
  const [tab, setTab] = useState<FileTab>("history");
  const [hq, setHq] = useState("");
  const [hk, setHk] = useState<HistChip>("all");
  const [sel, setSel] = useState<string | null>(null);
  const [tq, setTq] = useState("");
  const [tk, setTk] = useState<ClinChip>("all");
  const [insurer, setInsurer] = useState<string | null>(null);
  const [nb, setNb] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const money = usePatientMoney(patientId, canMoney && tab === "money");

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
  const tabs = tabsOf({ photos: media.length }, canMoney, lang);
  const shownTab = tabs.some((x) => x.id === tab) ? tab : "history";
  const notebook = notebookView(file.notebook, { uid, role }, { name, gender: typeof patient.gender === "string" ? patient.gender : "" }, session.me.name, today, lang);
  const marks = marksOf(notes, patient.teethData, today, lang);
  const openMedia = (m: FileMedia) => setViewing(m.id);
  const canWrite = holdsPermission(role, permissions, "clinical.edit");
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

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView style={{ flex: 1 }} stickyHeaderIndices={[0]} keyboardShouldPersistTaps="handled">
        <View style={[{ backgroundColor: "rgba(245,246,248,0.9)", paddingTop: top, paddingHorizontal: 16, paddingBottom: 12, gap: 12 }, Platform.OS === "web" ? ({ backdropFilter: "blur(16px)" } as object) : null]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            {backButton}
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <Txt m size={20} weight="700" lh={1.2} style={{ flexShrink: 1 }}>
                  {name}
                </Txt>
                {isNew ? (
                  <Txt size={20} accessibilityLabel={t("file.new", lang)}>
                    👋
                  </Txt>
                ) : null}
                {birthday ? (
                  <Txt size={20} accessibilityLabel={t("file.birthday", lang)}>
                    🎂
                  </Txt>
                ) : null}
              </View>
              {facts ? (
                <Txt size={13} color="#64748B">
                  {facts}
                </Txt>
              ) : null}
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: 4, padding: 4, borderRadius: 16, backgroundColor: "#FFFFFF", boxShadow: "0px 1px 2px rgba(15,23,42,0.04)" }}>
            {tabs.map((x) => (
              <Press key={x.id} onPress={() => setTab(x.id)} accessibilityState={{ selected: shownTab === x.id }} style={{ flex: 1, height: 44, borderRadius: 12, backgroundColor: shownTab === x.id ? "#111318" : "transparent", alignItems: "center", justifyContent: "center" }}>
                <Txt size={13} weight="600" color={shownTab === x.id ? "#FFFFFF" : "#475569"} numberOfLines={1}>
                  {x.label}
                </Txt>
              </Press>
            ))}
          </View>
        </View>

        <View style={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 24 + insets.bottom, gap: 12 }}>
          {alerts.length ? (
            <View accessibilityRole="alert" style={{ flexDirection: "row", gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA" }}>
              <View style={{ marginTop: 1 }}>
                <Icon name="alert" size={22} color="#991B1B" width={2.2} />
              </View>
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
            </View>
          ) : null}

          {chips.length ? (
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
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
            <HistoryTab view={historyView({ notes, appts: file.appts, media, today, q: hq, chip: hk, numbering: file.numbering, lang, showMoney: canMoney })} q={hq} onQ={setHq} onChip={setHk} onOpenMedia={openMedia} />
          ) : shownTab === "teeth" ? (
            <TeethTab
              chart={chartView(marks, sel, file.numbering, lang)}
              sel={selView(sel, marks, file.numbering, lang)}
              view={clinicalView({ notes, appts: file.appts, marks, sel, q: tq, chip: tk, insurer, numbering: file.numbering, lang, showMoney: canMoney, today })}
              q={tq}
              onQ={setTq}
              onChip={setTk}
              onInsurer={setInsurer}
              onTooth={(fdi) => setSel((old) => (fdi && old !== fdi ? fdi : null))}
            />
          ) : shownTab === "photos" ? (
            <PhotosTab media={media} today={today} onOpen={openMedia} onTake={holdsPermission(role, permissions, "patients.edit") ? take : undefined} busy={sending} />
          ) : (
            <MoneyTab money={money} view={money.answer ? moneyView(money.answer, notes, file.numbering, today, lang) : null} />
          )}
        </View>
      </ScrollView>

      {canWrite ? (
        <View style={{ backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(28, 12 + insets.bottom) }}>
          <Press onPress={() => router.push({ pathname: "/procedure", params: { patientId, name } })} style={{ height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <Icon name="plus" size={20} color="#1A1206" />
            <Txt size={14} weight="600" color="#1A1206">
              {t("file.procNote", lang)}
            </Txt>
          </Press>
        </View>
      ) : null}

      {nb ? <NotebookPage view={notebook} patientId={patientId} onClose={() => setNb(false)} /> : null}
      {viewAt >= 0 ? <Viewer media={media} at={viewAt} today={today} onAt={(i) => setViewing(media[i]?.id ?? null)} onClose={() => setViewing(null)} /> : null}
    </View>
  );
}
