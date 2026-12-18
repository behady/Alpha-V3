/**
 * A page of the desk app that is built in a later part. It says so plainly, so the bar can already
 * show every page in its place.
 */
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import { DESK_PAGES, pageLabel, type DeskPageId } from "~/logic/desk/pages";
import { Txt } from "~/ui/Txt";
import { shadow } from "~/theme";

import { PathIcon } from "./PathIcon";

export function Soon({ id }: { id: DeskPageId }) {
  const { lang } = useSession();
  const insets = useSafeAreaInsets();
  const page = DESK_PAGES.find((p) => p.id === id);
  if (!page) return null;
  const ar = lang === "ar";
  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8", paddingTop: Math.max(24, insets.top + 8), paddingHorizontal: 16, gap: 16 }}>
      <Txt m size={20} weight="700">
        {pageLabel(page, lang)}
      </Txt>
      <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 24, padding: 20, alignItems: "center", gap: 12 }, shadow.card]}>
        <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
          <PathIcon d={page.icon} size={26} color="#7A5C00" />
        </View>
        <Txt m size={17} weight="700" center>
          {ar ? "قريبًا في التطبيق" : "Coming to the app soon"}
        </Txt>
        <Txt size={15} lh={1.45} color="#475569" center>
          {ar ? "هذه الصفحة تأتي في جزء قادم. حتى ذلك الوقت استخدمها على الموقع alphadental.app." : "This page comes in a later part. Until then, use it on the website, alphadental.app."}
        </Txt>
      </View>
    </View>
  );
}
