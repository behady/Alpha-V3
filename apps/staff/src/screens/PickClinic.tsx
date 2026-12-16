/** "Where are you working today?" — design/prototype/SignIn.dc.html, step "clinic". */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { roleLabel, t } from "~/logic/strings";
import { AuthShell } from "~/ui/AuthShell";
import { Press } from "~/ui/Press";
import { Txt } from "~/ui/Txt";
import { colors } from "~/theme";

/** The prototype's two letter tiles: the first clinic dark with a yellow letter, the others pale blue. */
const TILES = [
  { bg: colors.slab, ink: colors.accent },
  { bg: "#E0F2FE", ink: "#0369A1" },
];

export function PickClinic({ clinics }: { clinics: Array<{ clinicId: string; clinicName: string; last: boolean }> }) {
  const { lang, access, chooseClinic } = useSession();
  return (
    <AuthShell>
      <View style={{ gap: 12 }}>
        <View style={{ gap: 6 }}>
          <Txt m size={24} weight="700" lh={1.25}>
            {t("pick.title", lang)}
          </Txt>
          <Txt color={colors.body} lh={1.5}>
            {clinics.length === 2 ? t("pick.subTwo", lang) : t("pick.sub", lang, { count: clinics.length })}
          </Txt>
        </View>
        {clinics.map((c, i) => {
          const tile = TILES[Math.min(i, 1)];
          const role = access?.find((a) => a.clinicId === c.clinicId)?.role ?? "";
          return (
            <Press
              key={c.clinicId}
              onPress={() => chooseClinic(c.clinicId)}
              style={{ minHeight: 72, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: tile.bg, alignItems: "center", justifyContent: "center" }}>
                <Txt m size={18} weight="700" color={tile.ink} center>
                  {c.clinicName.trim().charAt(0).toUpperCase()}
                </Txt>
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Txt weight="600">{c.clinicName}</Txt>
                {role ? (
                  <Txt size={13} color={colors.muted}>
                    {roleLabel(role, lang)}
                  </Txt>
                ) : null}
              </View>
              {c.last ? (
                <View style={{ height: 24, paddingHorizontal: 8, borderRadius: 999, backgroundColor: colors.chip, justifyContent: "center" }}>
                  <Txt size={12} weight="600" color={colors.body}>
                    {t("pick.last", lang)}
                  </Txt>
                </View>
              ) : null}
            </Press>
          );
        })}
      </View>
    </AuthShell>
  );
}
