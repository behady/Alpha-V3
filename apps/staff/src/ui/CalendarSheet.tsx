/**
 * "Pick a day" — design/prototype/Main.dc.html, the calendar card (calOpen): the picked day in dark
 * yellow, four quick chips, one month at a time, Cancel and a yellow Done.
 */
import { useEffect, useState } from "react";
import { BackHandler, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { canStepMonth, dayRange, monthGrid, monthOf, monthTitle, quickDays, stepMonth, weekdayLabels } from "~/logic/calendar";
import { dayShort } from "~/logic/format";
import { t } from "~/logic/strings";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { sheetShown } from "./Toast";
import { Txt } from "./Txt";

function Card({ today, value, onPick, onClose }: { today: string; value: string; onPick: (ymd: string) => void; onClose: () => void }) {
  const { lang } = useSession();
  const [picked, setPicked] = useState(value);
  const [month, setMonth] = useState(() => monthOf(value));
  const range = dayRange(today);
  const weeks = monthGrid(month.year, month.month0, today, picked, range);
  const rtl = lang === "ar";

  const arrow = (by: 1 | -1) => {
    const can = canStepMonth(month.year, month.month0, by, range);
    // In Arabic "previous" points right.
    const icon = (by === -1) !== rtl ? "chevronLeft" : "chevronRight";
    return (
      <Press
        onPress={() => setMonth(stepMonth(month.year, month.month0, by))}
        disabled={!can}
        accessibilityLabel={t(by === -1 ? "cal.prev" : "cal.next", lang)}
        style={{ width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", opacity: can ? 1 : 0.3, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={18} width={2.2} />
      </Press>
    );
  };

  return (
    <View style={{ backgroundColor: "#FFFFFF", borderRadius: 24, paddingTop: 20, paddingHorizontal: 16, paddingBottom: 16, gap: 12, boxShadow: "0px 24px 48px rgba(17,19,24,0.28)" }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <Txt m size={18} weight="700">
          {t("cal.title", lang)}
        </Txt>
        <Txt m size={18} weight="700" color="#7A5C00">
          {dayShort(picked, lang)}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", gap: 6 }}>
        {quickDays(today).map((q) => {
          const on = q.ymd === picked;
          return (
            <Press
              key={q.key}
              onPress={() => {
                setPicked(q.ymd);
                setMonth(monthOf(q.ymd));
              }}
              accessibilityState={{ selected: on }}
              style={{ flex: 1, minWidth: 0, height: 40, paddingHorizontal: 4, borderRadius: 999, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
              <Txt size={13} weight="600" color={on ? "#FFFFFF" : "#0F172A"} numberOfLines={1} center>
                {t(`cal.${q.key}`, lang)}
              </Txt>
            </Press>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        {arrow(-1)}
        <Txt m weight="700">
          {monthTitle(month.year, month.month0, lang)}
        </Txt>
        {arrow(1)}
      </View>
      <View style={{ flexDirection: "row", gap: 2 }}>
        {weekdayLabels(lang).map((w) => (
          <View key={w} style={{ flex: 1 }}>
            <Txt size={12} weight="600" color="#64748B" center>
              {w}
            </Txt>
          </View>
        ))}
      </View>
      <View style={{ gap: 2 }}>
        {weeks.map((week, i) => (
          <View key={i} style={{ flexDirection: "row", gap: 2 }}>
            {week.map((cell, j) =>
              cell ? (
                <Press
                  key={cell.ymd}
                  onPress={() => setPicked(cell.ymd)}
                  disabled={cell.off}
                  accessibilityLabel={dayShort(cell.ymd, lang)}
                  accessibilityState={{ selected: cell.picked, disabled: cell.off }}
                  style={{ flex: 1, height: 42, borderRadius: 12, borderWidth: 1.5, borderColor: cell.today && !cell.picked ? "#111318" : "transparent", backgroundColor: cell.picked ? "#FACC15" : "transparent", alignItems: "center", justifyContent: "center" }}>
                  <Txt m size={15} weight={cell.picked || cell.today ? "700" : "600"} color={cell.off ? "#CBD5E1" : cell.picked ? "#1A1206" : "#0F172A"} center>
                    {cell.label}
                  </Txt>
                </Press>
              ) : (
                <View key={`blank-${j}`} style={{ flex: 1, height: 42 }} />
              ),
            )}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Press onPress={onClose} style={{ flex: 1, height: 56, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
          <Txt weight="600">{t("note.cancel", lang)}</Txt>
        </Press>
        <Press onPress={() => onPick(picked)} style={{ flex: 1.4, height: 56, borderRadius: 16, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center" }}>
          <Txt weight="700" color="#1A1206">
            {t("cal.done", lang)}
          </Txt>
        </Press>
      </View>
    </View>
  );
}

export function CalendarSheet({ open, today, value, onPick, onClose }: { open: boolean; today: string; value: string; onPick: (ymd: string) => void; onClose: () => void }) {
  const { lang } = useSession();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!open) return;
    sheetShown(true);
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => {
      sheetShown(false);
      back.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's onClose is new on every render; opening must not restart for that
  }, [open]);
  if (!open) return null;
  return (
    <View accessibilityViewIsModal style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 36, justifyContent: "flex-end", padding: 12, paddingBottom: 12 + insets.bottom }}>
      <Pressable accessibilityLabel={t("me.close", lang)} onPress={onClose} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "rgba(17,19,24,0.32)" }} />
      <Card today={today} value={value} onPick={onPick} onClose={onClose} />
    </View>
  );
}
