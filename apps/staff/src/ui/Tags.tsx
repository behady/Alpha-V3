/** The pills under a name ("Old patient", "Follow-up", "Moved from 1:30 PM") — prototype: tagList. */
import { View } from "react-native";

import type { Tag } from "~/logic/card";

import { Txt } from "./Txt";

export function Tags({ tags, dark }: { tags: Tag[]; dark?: boolean }) {
  if (tags.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {tags.map((tag) => {
        const money = tag.kind === "money";
        const bg = dark ? "rgba(245,246,248,0.12)" : money ? "#FEF9E6" : "#F1F5F9";
        const ink = dark ? "#F5F6F8" : money ? "#7A5C00" : "#334155";
        return (
          <View key={tag.label} style={{ height: 28, paddingHorizontal: 12, borderRadius: 999, backgroundColor: bg, justifyContent: "center" }}>
            <Txt size={13} weight="600" color={ink}>
              {tag.label}
            </Txt>
          </View>
        );
      })}
    </View>
  );
}
