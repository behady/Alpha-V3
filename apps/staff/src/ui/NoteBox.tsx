/**
 * "Visit note" on a card — design/prototype/Main.dc.html (hero and list item). Folded, it shows the
 * newest line cut at two rows; "+1 more" opens every line. Writing a note arrives in a later part, so
 * the pencil is not drawn yet.
 */
import { useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { Row } from "~/logic/access";
import { noteView } from "~/logic/card";
import { t } from "~/logic/strings";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Txt } from "./Txt";

export function NoteBox({ row, now, look }: { row: Row; now: number; look: { bg: string; label: string; ink: string; sub: string } }) {
  const { lang } = useSession();
  const [open, setOpen] = useState(false);
  const note = noteView(row, open, now, lang);
  return (
    <View style={{ backgroundColor: look.bg, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, gap: 8 }}>
      {/* 44 tall, as in the prototype, where the row also holds the note buttons. */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 }}>
        <Txt size={13} weight="600" color={look.label}>
          {t("today.visitNote", lang)}
        </Txt>
        {note.canExpand ? (
          <Press onPress={() => setOpen((v) => !v)} style={{ height: 44, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Txt size={13} weight="600" color={look.label}>
              {note.moreLabel}
            </Txt>
            <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
              <Icon name="chevronDown" size={16} color={look.label} width={2.5} />
            </View>
          </Press>
        ) : null}
      </View>
      {note.empty ? <Txt color={look.label}>{t("today.noNote", lang)}</Txt> : null}
      {note.shown.map((line) => (
        <View key={line.id} style={{ gap: 2 }}>
          <Txt lh={1.45} color={look.ink} numberOfLines={note.clamp ? 2 : undefined}>
            {line.text}
          </Txt>
          {line.sub ? (
            <Txt size={13} color={look.sub}>
              {line.sub}
            </Txt>
          ) : null}
        </View>
      ))}
    </View>
  );
}
