/**
 * "My notes · 2 due · 1 late" on Today — design/prototype/Main.dc.html (dueShow … dueRows): one
 * line that opens into the follow-up notes that are mine to do today, and "See all notes" (on Me).
 */
import type { CallReminder, NoteViewer } from "@/lib/callReminders";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { dueHeader, dueRowView } from "~/logic/notes";
import { t } from "~/logic/strings";
import { shadow } from "~/theme";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Txt } from "./Txt";

export function DueCard({ due, me, today, onOpen }: { due: CallReminder[]; me: NoteViewer; today: string; onOpen: (note: CallReminder) => void }) {
  const { lang } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (due.length === 0) return null;
  const head = dueHeader(due, today, open, lang);
  const dot = (
    <Txt size={15} weight="600" color="#94A3B8">
      ·
    </Txt>
  );
  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 16, paddingHorizontal: 16 }, shadow.card]}>
      <Press onPress={() => setOpen((v) => !v)} accessibilityLabel={head.aria} accessibilityState={{ expanded: open }} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52 }}>
        <Icon name="bell" size={18} color="#111318" />
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt size={15} weight="600" color="#111318">
            {t("due.title", lang)}
          </Txt>
          {dot}
          <Txt size={15} weight="600" color="#111318">
            {head.count}
          </Txt>
          {head.late ? dot : null}
          {head.late ? (
            <Txt size={15} weight="600" color="#B42318">
              {head.late}
            </Txt>
          ) : null}
        </View>
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Icon name="chevronDown" size={18} color="#64748B" width={2.2} />
        </View>
      </Press>
      {open
        ? due.map((note) => {
            const row = dueRowView(note, me, today, lang);
            return (
              <Press
                key={note.id}
                onPress={() => onOpen(note)}
                accessibilityLabel={row.aria}
                style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: row.iconBg, alignItems: "center", justifyContent: "center" }}>
                  <Icon name={row.isCall ? "phone" : "pin"} size={18} color={row.iconInk} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Txt weight="600">{row.patient}</Txt>
                  <Txt size={14} lh={1.35} color="#475569" numberOfLines={2}>
                    {row.reason}
                  </Txt>
                  {row.forLabel ? (
                    <Txt size={12} color="#64748B">
                      {t("due.for", lang, { who: row.forLabel })}
                    </Txt>
                  ) : null}
                </View>
                <Txt size={13} weight="700" color={row.whenInk} style={{ maxWidth: 96, textAlign: lang === "ar" ? "left" : "right" }}>
                  {row.when}
                </Txt>
              </Press>
            );
          })
        : null}
      {open ? (
        <Press onPress={() => router.push("/me")} style={{ height: 44, justifyContent: "center", borderTopWidth: 1, borderTopColor: "#EEF2F6" }}>
          <Txt size={14} weight="600" color="#475569">
            {lang === "ar" ? "شوف كل الملاحظات ‹" : "See all notes ›"}
          </Txt>
        </Press>
      ) : null}
    </View>
  );
}
