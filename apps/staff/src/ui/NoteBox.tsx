/**
 * "Visit note" on a card — design/prototype/Main.dc.html (hero and list item). Folded, it shows the
 * newest line cut at two rows; "+1 more" opens every line. The pencil writes a new line. With the
 * lines open, a line the signed-in person wrote carries a small pencil to change or delete it
 * (spec §5.1; the prototype has no screen for it, see design/differences.md). The bell beside the
 * pencil (a follow-up note) arrives with follow-up notes.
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

export type NoteLook = { bg: string; label: string; ink: string; sub: string; pen: string };

export function NoteBox({
  row,
  now,
  look,
  onWrite,
  onEditLine,
}: {
  row: Row;
  now: number;
  look: NoteLook;
  /** Missing on a day that is only looked at: no pencil is drawn. */
  onWrite?: () => void;
  onEditLine?: (line: { id: string; text: string }) => void;
}) {
  const { lang, uid } = useSession();
  const [open, setOpen] = useState(false);
  const note = noteView(row, open, now, lang, uid);
  return (
    <View style={{ backgroundColor: look.bg, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 }}>
        <Txt size={13} weight="600" color={look.label}>
          {t("today.visitNote", lang)}
        </Txt>
        <View style={{ flexDirection: "row", gap: 4 }}>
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
          {onWrite ? (
            <Press onPress={onWrite} accessibilityLabel={t("note.write", lang)} style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: look.pen, alignItems: "center", justifyContent: "center" }}>
              <Icon name="pencil" size={18} color={look.ink} />
            </Press>
          ) : null}
        </View>
      </View>
      {note.empty ? <Txt color={look.label}>{t(onWrite ? "today.noNote" : "today.noNoteYet", lang)}</Txt> : null}
      {note.shown.map((line) => (
        <View key={line.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt lh={1.45} color={look.ink} numberOfLines={note.clamp ? 2 : undefined}>
              {line.text}
            </Txt>
            {line.sub ? (
              <Txt size={13} color={look.sub}>
                {line.sub}
              </Txt>
            ) : null}
          </View>
          {open && line.mine && onEditLine ? (
            <Press
              onPress={() => onEditLine({ id: line.id, text: line.text })}
              accessibilityLabel={t("note.change", lang)}
              style={{ width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" }}>
              <Icon name="pencil" size={16} color={look.sub} />
            </Press>
          ) : null}
        </View>
      ))}
    </View>
  );
}
