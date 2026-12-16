/** Patients — the search itself arrives with the next part; the tab is here so the bar is complete. */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { t } from "~/logic/strings";
import { Txt } from "~/ui/Txt";

export default function Patients() {
  const { lang } = useSession();
  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Txt color="#64748B" lh={1.5} center>
        {t("patients.soon", lang)}
      </Txt>
    </View>
  );
}
