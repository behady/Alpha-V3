/** The clock-in reminder on Today — design/prototype/Main.dc.html (remindShow): one tap goes to Me. */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { remindView, type Remind } from "~/logic/clock";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Txt } from "./Txt";

export function RemindBar({ remind, onPress }: { remind: Remind; onPress: () => void }) {
  const { lang } = useSession();
  const view = remindView(remind, lang);
  return (
    <Press onPress={onPress} style={{ minHeight: 52, borderRadius: 16, backgroundColor: view.bg, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 16 }}>
      <Icon name="clock" size={20} color={view.ink} width={2.2} />
      <Txt size={15} weight="600" lh={1.35} color={view.ink} style={{ flex: 1 }}>
        {view.text}
      </Txt>
      <View style={{ height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: view.ctaBg, justifyContent: "center" }}>
        <Txt size={14} weight="600" color={view.ctaInk}>
          {view.cta}
        </Txt>
      </View>
    </Press>
  );
}
