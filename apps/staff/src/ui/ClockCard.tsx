/**
 * Clock in / out on Me — design/prototype/Me.dc.html, the clock card. The tap sends this phone's id
 * and, when the clinic checks it, where the phone is; the website's route decides.
 */
import { View } from "react-native";

import { useMyClock } from "~/data/MyClockProvider";
import { useSession } from "~/data/SessionProvider";
import { clockCard } from "~/logic/clock";
import { t } from "~/logic/strings";
import { shadow } from "~/theme";

import { Icon } from "./Icon";
import { Ring } from "./Motion";
import { Press } from "./Press";
import { Spinner } from "./Spinner";
import { Txt } from "./Txt";

export function ClockCard() {
  const { lang } = useSession();
  const clock = useMyClock();
  if (!clock.ready) return null;
  const card = clockCard({ ...clock.mine, shift: clock.shift, busy: clock.busy, now: clock.now, radiusM: clock.radiusM, locationChecked: clock.checks.location }, lang);
  const isIn = card.state === "in";
  return (
    <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 20, paddingHorizontal: 16, gap: 16, borderWidth: card.warn ? 2 : 1, borderColor: card.warn ? "#FDE68A" : "transparent" }, shadow.hairline]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {/* mePulse: clocked in, the green dot breathes a soft ring. */}
        {isIn ? (
          <Ring color="#16A34A" reach={8} ms={1800}>
            <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: card.dot }} />
          </Ring>
        ) : (
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: card.dot }} />
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt m size={18} weight="700">
            {card.title}
          </Txt>
          <Txt size={13} color="#64748B">
            {card.sub}
          </Txt>
        </View>
        {isIn && !clock.busy ? (
          <Txt m size={20} weight="700">
            {card.worked}
          </Txt>
        ) : null}
      </View>
      {clock.busy ? (
        <View accessibilityState={{ busy: true }} style={{ height: 60, borderRadius: 18, backgroundColor: "#F1F5F9", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
          <Spinner size={20} color="#334155" />
          <Txt weight="600" color="#334155">
            {t(clock.checks.location ? "clock.busy" : "clock.busyPlain", lang)}
          </Txt>
        </View>
      ) : (
        <Press
          onPress={clock.punch}
          style={{ height: 60, borderRadius: 18, borderWidth: isIn ? 1.5 : 0, borderColor: "#0F172A", backgroundColor: isIn ? "#FFFFFF" : "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
          <Icon name="clock" size={22} color={isIn ? "#0F172A" : "#FFFFFF"} width={2.2} />
          <Txt size={18} weight="700" color={isIn ? "#0F172A" : "#FFFFFF"}>
            {card.button}
          </Txt>
        </Press>
      )}
      {clock.error && !clock.busy ? (
        <Txt size={14} lh={1.45} color="#B42318" accessibilityRole="alert">
          {clock.error}
        </Txt>
      ) : null}
      {card.where ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name="mapPin" size={16} color="#64748B" />
          <Txt size={13} color="#64748B" style={{ flex: 1 }}>
            {card.where}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
