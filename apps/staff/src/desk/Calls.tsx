/**
 * The desk's Calls & reminders page (desk part 8): the follow-up notes for this person and their
 * role — Today, Late, Upcoming, Done, I asked others — the same five groups and the same sheets as
 * the dentist app's "My notes" (logic/notes, ui/DueNoteSheet, ui/NewNoteSheet), on a page of their own.
 *
 * A new reminder starts from a patient (the website's notes always belong to one): search the
 * patient book, pick, then the usual new-note sheet. Every write goes through `/api/call-reminders`.
 * Prototype: apps/staff/design/desk-prototype/Calls.dc.html.
 */
import type { CallReminder } from "@/lib/callReminders";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePatientBook } from "~/data/PatientBook";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useClosedNotes, useOpenNotes } from "~/data/useMyNotes";
import { useStaffRow } from "~/data/useStaffRow";
import { matches, type ListPatient } from "~/logic/desk/patients";
import { myNotes, type NoteGroup } from "~/logic/notes";
import { avatarOf, phoneShown } from "~/logic/patients";
import { fonts, shadow } from "~/theme";
import { DueNoteSheet } from "~/ui/DueNoteSheet";
import { Icon } from "~/ui/Icon";
import { NewNoteSheet, type NoteTarget } from "~/ui/NewNoteSheet";
import { Press } from "~/ui/Press";
import { Txt } from "~/ui/Txt";

import { Sheet, SheetHead } from "./Patients";

export function Calls() {
  const { session, lang, role } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { today } = useClock();
  const staffRow = useStaffRow();
  const open = useOpenNotes();
  const closed = useClosedNotes(true);
  const [group, setGroup] = useState<NoteGroup>("today");
  const [note, setNote] = useState<CallReminder | null>(null);
  const [picking, setPicking] = useState(false);
  const [target, setTarget] = useState<NoteTarget | null>(null);
  if (session.phase !== "in") return null;

  const viewer = { uid: session.uid, role: role || "Receptionist", branchIds: staffRow.branchIds };
  const view = myNotes(open, closed, viewer, today, group, lang);
  const find = (id: string) => open.find((n) => n.id === id) ?? closed.find((n) => n.id === id) ?? null;
  const lateCount = view.chips.find((c) => c.id === "late")?.label.replace(/\D/g, "") ?? "";

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <ScrollView contentContainerStyle={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, paddingBottom: 120 + insets.bottom, gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt m size={22} weight="700">
              {a ? "المكالمات والتذكيرات" : "Calls & reminders"}
            </Txt>
            <Txt size={13} color={lateCount && lateCount !== "0" ? "#B91C1C" : "#64748B"}>
              {lateCount && lateCount !== "0" ? (a ? `${lateCount} متأخرة` : `${lateCount} late`) : a ? "ليك ولدورك" : "Yours and your role's"}
            </Txt>
          </View>
          <Press
            accessibilityLabel={a ? "تذكير جديد" : "New reminder"}
            onPress={() => setPicking(true)}
            style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <Icon name="plus" size={16} color="#FFFFFF" />
            <Txt size={14} weight="600" color="#FFFFFF">
              {a ? "تذكير جديد" : "New reminder"}
            </Txt>
          </Press>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -16, paddingHorizontal: 16, flexGrow: 0 }}>
          {view.chips.map((c) => (
            <Press
              key={c.id}
              onPress={() => setGroup(c.id)}
              accessibilityState={{ selected: c.on }}
              style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: c.on ? "#111318" : c.late ? "#FECACA" : "#E2E8F0", backgroundColor: c.on ? "#111318" : c.late ? "#FEE2E2" : "#FFFFFF", justifyContent: "center" }}
            >
              <Txt size={14} weight="600" color={c.on ? "#FFFFFF" : c.late ? "#991B1B" : "#0F172A"}>
                {c.label}
              </Txt>
            </Press>
          ))}
          <View style={{ width: 16 }} />
        </ScrollView>

        {view.rows.length ? (
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, paddingHorizontal: 14 }, shadow.card]}>
            {view.rows.map((row, i) => (
              <Press
                key={row.id}
                accessibilityLabel={row.aria}
                onPress={() => setNote(find(row.id))}
                style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 68, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: "#EEF2F6" }}
              >
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: row.iconBg, alignItems: "center", justifyContent: "center" }}>
                  <Icon name={row.isCall ? "phone" : "pin"} size={18} color={row.iconInk} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Txt weight="600" numberOfLines={1}>
                    {row.patient}
                  </Txt>
                  <Txt size={14} color="#475569" numberOfLines={2}>
                    {row.reason}
                  </Txt>
                  {row.forLabel ? (
                    <Txt size={12} color="#64748B">
                      {a ? `لـ ${row.forLabel}` : `For ${row.forLabel}`}
                    </Txt>
                  ) : null}
                </View>
                <Txt size={13} weight="700" color={row.whenInk} style={{ maxWidth: 96 }}>
                  {row.when}
                </Txt>
              </Press>
            ))}
          </View>
        ) : (
          <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 24, alignItems: "center", gap: 6 }, shadow.card]}>
            <Txt size={17} weight="700">
              {a ? "خلصت كله" : "All caught up"}
            </Txt>
            <Txt size={14} color="#64748B">
              {a ? "مفيش حاجة مستنية هنا." : "Nothing waiting here."}
            </Txt>
          </View>
        )}
      </ScrollView>

      {picking ? (
        <PickPatient
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPicking(false);
            setTarget({ patientId: p.id, name: p.name, phone: p.phone, source: "patient" });
          }}
        />
      ) : null}
      <NewNoteSheet target={target} onClose={() => setTarget(null)} />
      <DueNoteSheet note={note} me={viewer} today={today} onClose={() => setNote(null)} />
    </View>
  );
}

/** Pick the patient a new reminder is about: the patient book, searched by name, phone or file number. */
export function PickPatient({ onClose, onPick }: { onClose: () => void; onPick: (p: ListPatient) => void }) {
  const { lang } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const book = usePatientBook();
  const [q, setQ] = useState("");
  useEffect(() => {
    book.open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const all: ListPatient[] = useMemo(
    () => book.patients.map((p) => ({ id: p.id, name: p.name, phone: p.phone, alerts: p.alerts, fileId: book.extras.get(p.id)?.fileId ?? "", createdMs: 0, insured: false })),
    [book.patients, book.extras],
  );
  const rows = useMemo(() => (q.trim() ? all.filter((p) => p.name && matches(p, q)).slice(0, 40) : []), [all, q]);
  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? "التذكير عن مين؟" : "Who is it about?"} sub={a ? "دوّر على المريض" : "Search for the patient"} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <View style={{ padding: 16, paddingBottom: 8 }}>
        <View style={{ height: 52, borderRadius: 16, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E2E8F0", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 }}>
          <Icon name="search" size={18} color="#64748B" />
          <TextInput
            autoFocus
            value={q}
            onChangeText={setQ}
            placeholder={a ? "الاسم أو الموبايل" : "Search name or phone"}
            placeholderTextColor="#94A3B8"
            accessibilityLabel={a ? "دوّر على مريض" : "Search patient"}
            style={[{ flex: 1, minWidth: 0, fontSize: 16, color: "#0F172A", fontFamily: a ? fonts.ar : fonts.body, textAlign: a ? "right" : "left" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
          />
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 + insets.bottom, gap: 8 }}
        ListEmptyComponent={
          <Txt size={14} color="#64748B" center style={{ paddingTop: 20 }}>
            {q.trim() ? (a ? "مفيش مريض بالشكل ده." : "No patient matches.") : a ? "اكتب اسم أو رقم." : "Type a name or a number."}
          </Txt>
        }
        renderItem={({ item: p }) => {
          const av = avatarOf(p.name);
          return (
            <Press accessibilityLabel={a ? `اختار ${p.name}` : `Choose ${p.name}`} onPress={() => onPick(p)} style={[{ minHeight: 64, borderRadius: 18, backgroundColor: "#FFFFFF", padding: 12, flexDirection: "row", alignItems: "center", gap: 12 }, shadow.card]}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: av.bg, alignItems: "center", justifyContent: "center" }}>
                <Txt m size={14} weight="700" color={av.ink}>
                  {av.initials}
                </Txt>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt size={16} weight="600" numberOfLines={1}>
                  {p.name}
                </Txt>
                <Txt size={13} color="#64748B" numberOfLines={1}>
                  {[phoneShown(p.phone, lang), p.fileId].filter(Boolean).join(" · ")}
                </Txt>
              </View>
            </Press>
          );
        }}
      />
    </Sheet>
  );
}
