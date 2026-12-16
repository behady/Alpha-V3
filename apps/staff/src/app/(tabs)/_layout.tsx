import { Tabs } from "expo-router";

import { TabBar } from "~/ui/TabBar";
import { colors } from "~/theme";

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar state={props.state} navigateToTab={props.navigateToTab} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.page } }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="patients" />
      <Tabs.Screen name="me" />
    </Tabs>
  );
}
