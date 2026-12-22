/** Patients — design/prototype/Patients.dc.html: find any patient of the clinic; mine come first. */
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePatientBook } from "~/data/PatientBook";
import { useSession } from "~/data/SessionProvider";
import { useStaffRow } from "~/data/useStaffRow";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useRecent } from "~/data/useRecent";
import { foundTitle, myGroups, patientRowView, searchBook, shownHits, type MyPatient, type PatientRow as RowView } from "~/logic/patients";
import { t } from "~/logic/strings";
import { Icon } from "~/ui/Icon";
import { PatientRow } from "~/ui/PatientRow";
import { Press } from "~/ui/Press";
import { Txt } from "~/ui/Txt";
import { fonts } from "~/theme";

function Section({ title, rows, onOpen }: { title: string; rows: RowView[]; onOpen: (id: string) => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Txt size={13} weight="600" color="#64748B" style={{ paddingHorizontal: 8 }}>
        {title}
      </Txt>
      <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, overflow: "hidden", boxShadow: "0px 1px 2px rgba(15,23,42,0.04)" }}>
        {rows.map((row, i) => (
          <PatientRow key={row.id} row={row} first={i === 0} onOpen={onOpen} />
        ))}
      </View>
    </View>
  );
}

function Card({ title, body, children }: { title?: string; body: string; children?: React.ReactNode }) {
  return (
    <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, paddingVertical: 24, paddingHorizontal: 16, gap: 8, boxShadow: "0px 1px 2px rgba(15,23,42,0.04)" }}>
      {title ? <Txt weight="600">{title}</Txt> : null}
      <Txt color="#475569" lh={1.5}>
        {body}
      </Txt>
      {children}
    </View>
  );
}

export default function Patients() {
  const { session, lang } = useSession();
  const staffRow = useStaffRow();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const book = usePatientBook();
  const { today, tomorrow } = useClock();
  const [seen, setSeen] = useState(false);
  const [q, setQ] = useState("");
  const todayDay = useDay(today);
  const tomorrowDay = useDay(tomorrow);
  const recent = useRecent(today, seen);
  const openBook = book.open;

  useFocusEffect(
    useCallback(() => {
      setSeen(true);
      openBook();
    }, [openBook]),
  );

  if (session.phase !== "in") return null;
  const me = { staffId: session.me.staffId, name: session.me.name, commissionPct: staffRow.commissionPct };
  const open = (id: string) => router.push({ pathname: "/patient/[id]", params: { id } });

  const typed = q.trim();
  const digits = typed.replace(/\D/g, "").length >= 3;
  const groups = myGroups({ today: todayDay.rows, tomorrow: tomorrowDay.rows, recent }, me, lang);
  const visitOf = new Map<string, MyPatient>([...groups.today, ...groups.tomorrow, ...groups.recent].map((g) => [g.patientId, g]));
  const rowFor = (g: MyPatient) => patientRowView(book.byId.get(g.patientId) ?? { id: g.patientId, name: g.name, phone: "", alerts: [] }, g, false, lang);

  const hits = typed ? searchBook(book.patients, typed) : [];
  const shown = shownHits(hits);
  const loading = book.phase === "loading" || book.phase === "idle";
  const top = insets.top + 24;

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      {/* The header sits ABOVE the scrolling list, not pinned inside it: on Android a button in a pinned
          (sticky) header stops answering taps once the list has scrolled (react-native issue 51290). */}
      <View
        style={[
          { backgroundColor: "rgba(245,246,248,0.9)", paddingTop: top, paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
          Platform.OS === "web" ? ({ backdropFilter: "blur(16px)" } as object) : null,
        ]}>
        <Txt m size={24} weight="700">
          {t("patients.title", lang)}
        </Txt>
        <View style={{ height: 52, borderRadius: 16, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E2E8F0", paddingStart: 16, paddingEnd: 8, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name="search" size={20} color="#64748B" width={2.2} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={t("patients.placeholder", lang)}
            placeholderTextColor="#94A3B8"
            accessibilityLabel={t("patients.search", lang)}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            style={[
              { flex: 1, minWidth: 0, height: 50, fontFamily: fonts.body, fontSize: 16, color: "#0F172A", textAlign: lang === "ar" ? "right" : "left" },
              Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
            ]}
          />
          {q ? (
            <Press onPress={() => setQ("")} accessibilityLabel={t("patients.clear", lang)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
              <Icon name="x" size={18} color="#64748B" width={2.4} />
            </Press>
          ) : null}
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
      <View style={{ paddingTop: 4, paddingHorizontal: 16, paddingBottom: 32, gap: 16 }}>
        {typed ? (
          loading && !hits.length ? (
            <Card body={t("patients.loading", lang)} />
          ) : book.phase === "failed" ? (
            <Card body={t("patients.failed", lang)}>
              <Press onPress={book.retry} style={{ alignSelf: "flex-start", height: 44, paddingHorizontal: 16, borderRadius: 12, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", marginTop: 4 }}>
                <Txt weight="600" color="#FFFFFF">
                  {t("patients.retry", lang)}
                </Txt>
              </Press>
            </Card>
          ) : hits.length === 0 ? (
            <Card title={t("patients.none.title", lang)} body={t("patients.none.body", lang)} />
          ) : (
            <>
              <Section title={foundTitle(hits.length, lang)} rows={shown.rows.map((p) => patientRowView(p, visitOf.get(p.id) ?? {}, digits, lang))} onOpen={open} />
              {shown.more ? (
                <Txt size={13} color="#64748B" center>
                  {t("patients.more", lang, { count: shown.more })}
                </Txt>
              ) : null}
            </>
          )
        ) : (
          <>
            {groups.today.length ? <Section title={t("patients.today", lang)} rows={groups.today.map(rowFor)} onOpen={open} /> : null}
            {groups.tomorrow.length ? <Section title={t("patients.tomorrow", lang)} rows={groups.tomorrow.map(rowFor)} onOpen={open} /> : null}
            {groups.recent.length ? <Section title={t("patients.recent", lang)} rows={groups.recent.map(rowFor)} onOpen={open} /> : null}
            {!groups.today.length && !groups.tomorrow.length && !groups.recent.length ? <Card body={t("patients.empty", lang)} /> : null}
          </>
        )}
      </View>
      </ScrollView>
    </View>
  );
}
