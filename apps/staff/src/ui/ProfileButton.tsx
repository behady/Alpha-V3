/** "Profile" and "Procedure notes" on a booking — design/prototype/Main.dc.html: the patient's file, and a new procedure note for this visit. */
import { holdsPermission } from "@/lib/permissions";
import { useRouter } from "expo-router";
import { View } from "react-native";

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

type Look = { line: string; ink: string };

/** The two buttons side by side; a login that may not write treatments keeps the Profile button alone. */
export function CardButtons({ patientId, patientName, apptId, time, look }: { patientId: string; patientName: string; apptId: string; time: string; look?: Look }) {
  const { lang, role, permissions } = useSession();
  const router = useRouter();
  if (!patientId) return null;
  if (!holdsPermission(role, permissions, "clinical.edit")) return <ProfileButton patientId={patientId} look={look} />;
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <ProfileButton patientId={patientId} look={look} />
      </View>
      <Press
        onPress={() => router.push({ pathname: "/procedure", params: { patientId, name: patientName, apptId, time: time === "—" ? "" : time } })}
        style={{ flex: 1, minWidth: 0, height: 48, borderRadius: 14, borderWidth: 1, borderColor: look ? look.line : "#E2E8F0", backgroundColor: look ? "transparent" : "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
        <Icon name="plus" size={18} width={2.4} color={look ? look.ink : "#0F172A"} />
        <Txt weight="600" color={look ? look.ink : "#0F172A"} numberOfLines={1}>
          {t("today.procNotes", lang)}
        </Txt>
      </Press>
    </View>
  );
}
