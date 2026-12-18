import { Tabs } from "expo-router";

import { DeskBar } from "~/desk/DeskBar";
import { DESK_PAGES } from "~/logic/desk/pages";
import { colors } from "~/theme";

/** Every desk page is a tab; the bar shows the ones this person may open. */
export default function DeskPagesLayout() {
  return (
    <Tabs tabBar={(props) => <DeskBar state={props.state} navigateToTab={props.navigateToTab} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.page } }}>
      {DESK_PAGES.map((p) => (
        <Tabs.Screen key={p.id} name={p.id} />
      ))}
    </Tabs>
  );
}
