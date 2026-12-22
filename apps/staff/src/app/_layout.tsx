import { Cairo_400Regular, Cairo_600SemiBold, Cairo_700Bold } from "@expo-google-fonts/cairo";
import { Caveat_500Medium, Caveat_700Bold } from "@expo-google-fonts/caveat";
import { IBMPlexSans_400Regular, IBMPlexSans_600SemiBold, IBMPlexSans_700Bold } from "@expo-google-fonts/ibm-plex-sans";
import { Montserrat_600SemiBold, Montserrat_700Bold } from "@expo-google-fonts/montserrat";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { View } from "react-native";

import { SessionProvider, useSession } from "~/data/SessionProvider";
import { Gate } from "~/screens/Gate";
import { PickClinic } from "~/screens/PickClinic";
import { SignIn } from "~/screens/SignIn";
import { colors } from "~/theme";
import { MotionGate } from "~/ui/Motion";
import { NudgeCard } from "~/ui/NudgeCard";
import { PushHost } from "~/ui/PushHost";
import { ToastHost } from "~/ui/Toast";
import { UpdateBar } from "~/ui/UpdateBar";

SplashScreen.preventAutoHideAsync();

/**
 * One decision picks the screen. The app's own pages exist only while the session says "in", so a
 * dentist removed from the clinic — or signed out — leaves them on the very next snapshot.
 */
function Door() {
  const { session, uid, lang } = useSession();
  let screen;
  if (session.phase === "in") {
    // `key`: another clinic or another login starts the pages afresh, with nothing of the last one.
    screen = <Stack key={`${session.uid}:${session.clinicId}`} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.page } }} />;
  } else if (session.phase === "gate") {
    screen = session.gate.kind === "pick" ? <PickClinic clinics={session.gate.clinics} /> : <Gate gate={session.gate} />;
  } else if (session.phase === "loading" && !uid) {
    screen = null; // a moment, while the phone remembers who was signed in
  } else {
    screen = <SignIn checking={session.phase === "loading"} />;
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.page, direction: lang === "ar" ? "rtl" : "ltr" }}>
      {screen}
      {session.phase === "in" ? <NudgeCard /> : null}
      <UpdateBar />
      <PushHost />
      <ToastHost />
    </View>
  );
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Montserrat_600SemiBold,
    Montserrat_700Bold,
    IBMPlexSans_400Regular,
    IBMPlexSans_600SemiBold,
    IBMPlexSans_700Bold,
    Cairo_400Regular,
    Cairo_600SemiBold,
    Cairo_700Bold,
    Caveat_500Medium,
    Caveat_700Bold,
  });

  // A font that fails to load must not leave the dentist on the splash forever: the system font is
  // an uglier screen, not a broken one.
  const ready = loaded || !!error;
  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;

  return (
    <SessionProvider>
      <MotionGate>
        <StatusBar style="dark" />
        <Door />
      </MotionGate>
    </SessionProvider>
  );
}
