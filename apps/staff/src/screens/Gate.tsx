/**
 * "This app is for dentists" — design/prototype/SignIn.dc.html, step "not". The same layout carries
 * the one state the prototype has no drawing for: a dentist whose login is not linked on Team yet.
 */
import { Linking, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { useSession } from "~/data/SessionProvider";
import type { Gate as GateKind } from "~/logic/access";
import { roleLabel, t } from "~/logic/strings";
import { AuthShell } from "~/ui/AuthShell";
import { Button } from "~/ui/Button";
import { Txt } from "~/ui/Txt";
import { colors } from "~/theme";
import { APP } from "~/variant";

/** A sentence with the person's name in bold, as the prototype writes it. */
function WithBoldName({ text, name }: { text: string; name: string }) {
  const [before, after = ""] = text.split("\u0000");
  return (
    <Txt color={colors.body} lh={1.55}>
      {before}
      <Txt weight="700" color={colors.body} lh={1.55}>
        {name}
      </Txt>
      {after}
    </Txt>
  );
}

export function Gate({ gate }: { gate: Exclude<GateKind, { kind: "enter" } | { kind: "pick" }> }) {
  const { lang, personName, signOut } = useSession();
  const unlinked = gate.kind === "unlinked";
  const desk = APP === "desk";
  const body = unlinked
    ? t("gate.unlinked.body", lang, { clinic: gate.clinicName })
    : gate.clinicName
      ? t(desk ? "gate.desk.body" : "gate.none.body", lang, { name: "\u0000", role: roleLabel(gate.role, lang), clinic: gate.clinicName })
      : t(desk ? "gate.desk.bodyNoClinic" : "gate.none.bodyNoClinic", lang, { name: "\u0000" });
  return (
    <AuthShell>
      <View style={{ gap: 14 }}>
        <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: colors.accentChip, alignItems: "center", justifyContent: "center" }}>
          <Svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke={colors.accentInk} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Circle cx={12} cy={8} r={4} />
            <Path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
          </Svg>
        </View>
        <Txt m size={24} weight="700" lh={1.25}>
          {t(unlinked ? "gate.unlinked.title" : desk ? "gate.desk.title" : "gate.none.title", lang)}
        </Txt>
        <WithBoldName text={body} name={personName} />
        <Button variant="dark" label={t("gate.none.open", lang)} onPress={() => Linking.openURL("https://alphadental.app")} />
        <Button label={t("gate.other", lang)} onPress={signOut} />
      </View>
    </AuthShell>
  );
}
