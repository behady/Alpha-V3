/**
 * Alpha Dental Desk — the reception app's root (APP_VARIANT=desk; the dentist app's is src/app).
 * The same sign-in, clinic choice and gate screens as the dentist app; inside, the desk's own pages.
 */
import { Cairo_400Regular, Cairo_600SemiBold, Cairo_700Bold } from "@expo-google-fonts/cairo";
import { IBMPlexSans_400Regular, IBMPlexSans_600SemiBold, IBMPlexSans_700Bold } from "@expo-google-fonts/ibm-plex-sans";
import { Montserrat_600SemiBold, Montserrat_700Bold } from "@expo-google-fonts/montserrat";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { View } from "react-native";

import { SessionProvider, useSession } from "~/data/SessionProvider";
import { DeskPushHost, SummonCard } from "~/desk/DeskAlerts";
import { DeskSmsHost } from "~/desk/DeskSms";
import { Gate } from "~/screens/Gate";
import { PickClinic } from "~/screens/PickClinic";
import { SignIn } from "~/screens/SignIn";
import { colors } from "~/theme";
import { MotionGate } from "~/ui/Motion";
import { ToastHost } from "~/ui/Toast";

SplashScreen.preventAutoHideAsync();

/** One decision picks the screen, exactly as in the dentist app (src/app/_layout.tsx). */
function Door() {
  const { session, uid, lang } = useSession();
  let screen;
  if (session.phase === "in") {
    screen = <Stack key={`${session.uid}:${session.clinicId}`} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.page } }} />;
  } else if (session.phase === "gate") {
    screen = session.gate.kind === "pick" ? <PickClinic clinics={session.gate.clinics} /> : <Gate gate={session.gate} />;
  } else if (session.phase === "loading" && !uid) {
    screen = null;
  } else {
    screen = <SignIn checking={session.phase === "loading"} />;
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.page, direction: lang === "ar" ? "rtl" : "ltr" }}>
      {screen}
      {session.phase === "in" ? <SummonCard /> : null}
      <ToastHost />
    </View>
  );
}

export default function DeskRootLayout() {
  const [loaded, error] = useFonts({
    Montserrat_600SemiBold,
    Montserrat_700Bold,
    IBMPlexSans_400Regular,
    IBMPlexSans_600SemiBold,
    IBMPlexSans_700Bold,
    Cairo_400Regular,
    Cairo_600SemiBold,
    Cairo_700Bold,
  });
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
        <DeskPushHost />
        <DeskSmsHost />
      </MotionGate>
    </SessionProvider>
  );
}
