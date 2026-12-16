/**
 * Me → "My notes" — design/prototype/Me.dc.html: this person's calls and reminders in five groups
 * (today, late, upcoming, done lately, and the ones I asked others to do). A row opens the note —
 * the page shows the sheet, so it slides over the whole screen and not inside this card.
 */
import type { CallReminder, NoteViewer } from "@/lib/callReminders";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useClosedNotes, useOpenNotes } from "~/data/useMyNotes";
import { useStaffRow } from "~/data/useStaffRow";
import { myNotes, type NoteGroup } from "~/logic/notes";
import { t } from "~/logic/strings";
import { shadow } from "~/theme";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Txt } from "./Txt";

export function MyNotesCard({ onOpen }: { onOpen: (note: CallReminder, me: NoteViewer) => void }) {
  const { session, lang, role } = useSession();
  const { today } = useClock();
  const staffRow = useStaffRow();
  const open = useOpenNotes();
  const closed = useClosedNotes(true);
  const [group, setGroup] = useState<NoteGroup>("today");
  if (session.phase !== "in") return null;
  const ar = lang === "ar";
  const viewer = { uid: session.uid, role: role || "Dentist", branchIds: staffRow.branchIds };
  const view = myNotes(open, closed, viewer, today, group, lang);
  const find = (id: string) => open.find((n) => n.id === id) ?? closed.find((n) => n.id === id);
  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, padding: 16, gap: 12 }, shadow.hairline]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <Txt m weight="700">
          {t("due.title", lang)}
        </Txt>
        <Txt size={13} color="#64748B">
          {ar ? "مكالمات وتذكيرات" : "calls and reminders"}
        </Txt>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {view.chips.map((c) => (
          <Press
            key={c.id}
            onPress={() => setGroup(c.id)}
            accessibilityState={{ selected: c.on }}
            style={{ height: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: c.on ? "#111318" : c.late ? "#FECACA" : "#E2E8F0", backgroundColor: c.on ? "#111318" : c.late ? "#FEE2E2" : "#FFFFFF", justifyContent: "center" }}>
            <Txt size={14} weight="600" color={c.on ? "#FFFFFF" : c.late ? "#991B1B" : "#0F172A"}>
              {c.label}
            </Txt>
          </Press>
        ))}
      </ScrollView>
      {view.rows.length ? null : (
        <Txt size={15} color="#64748B">
          {ar ? "مفيش حاجة هنا." : "Nothing here."}
        </Txt>
      )}
      {view.rows.map((row) => (
        <Press key={row.id} onPress={() => {
            const note = find(row.id);
            if (note) onOpen(note, viewer);
          }} accessibilityLabel={row.aria} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: row.iconBg, alignItems: "center", justifyContent: "center" }}>
            <Icon name={row.isCall ? "phone" : "pin"} size={18} color={row.iconInk} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt weight="600" numberOfLines={1}>
              {row.patient}
            </Txt>
            <Txt size={14} lh={1.35} color="#475569" numberOfLines={2}>
              {row.reason}
            </Txt>
            {row.forLabel ? (
              <Txt size={12} color="#64748B">
                {t("due.for", lang, { who: row.forLabel })}
              </Txt>
            ) : null}
          </View>
          <Txt size={13} weight="700" color={row.whenInk} style={{ maxWidth: 96, textAlign: ar ? "left" : "right" }}>
            {row.when}
          </Txt>
        </Press>
      ))}
      <Txt size={13} lh={1.5} color="#64748B">
        {ar ? "عشان تضيف واحدة، افتح ملف مريض واضغط متابعة." : "To add one, open a patient and tap Follow-up."}
      </Txt>
    </View>
  );
}
