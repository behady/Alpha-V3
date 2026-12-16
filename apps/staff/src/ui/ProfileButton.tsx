/** "Profile" on a booking — design/prototype/Main.dc.html: opens the patient's file. */
import { useRouter } from "expo-router";

import { useSession } from "~/data/SessionProvider";
import { t } from "~/logic/strings";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Txt } from "./Txt";

/** `look`: on the big card the button is see-through and takes the card's own line and ink. */
export function ProfileButton({ patientId, look }: { patientId: string; look?: { line: string; ink: string } }) {
  const { lang } = useSession();
  const router = useRouter();
  if (!patientId) return null;
  return (
    <Press
      onPress={() => router.push({ pathname: "/patient/[id]", params: { id: patientId } })}
      style={{ height: 48, borderRadius: 14, borderWidth: 1, borderColor: look ? look.line : "#E2E8F0", backgroundColor: look ? "transparent" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
      <Icon name="person" size={18} color={look ? look.ink : "#0F172A"} />
      <Txt weight="600" color={look ? look.ink : "#0F172A"}>
        {t("today.profile", lang)}
      </Txt>
    </Press>
  );
}
