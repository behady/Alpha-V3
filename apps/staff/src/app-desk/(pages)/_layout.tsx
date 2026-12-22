import { Tabs } from "expo-router";
import { useWindowDimensions } from "react-native";

import { PatientBookProvider } from "~/data/PatientBook";
import { DeskBar } from "~/desk/DeskBar";
import { DESK_PAGES } from "~/logic/desk/pages";
import { colors } from "~/theme";

/** Past this width (a tablet) a page keeps a phone-like column in the middle; the Calendar uses it all. */
const COLUMN = 760;

/** Every desk page is a tab; the bar shows the ones this person may open. The patient book serves the booking pop-up's search. */
export default function DeskPagesLayout() {
  const { width } = useWindowDimensions();
  const side = width > COLUMN + 80 ? Math.floor((width - COLUMN) / 2) : 0;
  return (
    <PatientBookProvider>
      <Tabs
        tabBar={(props) => (
          <DeskBar state={props.state} navigateToTab={props.navigateToTab} />
        )}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: colors.page },
        }}
      >
        {DESK_PAGES.map((p) => (
          <Tabs.Screen key={p.id} name={p.id} options={p.id === "calendar" || !side ? undefined : { sceneStyle: { backgroundColor: colors.page, paddingHorizontal: side } }} />
        ))}
      </Tabs>
    </PatientBookProvider>
  );
}
