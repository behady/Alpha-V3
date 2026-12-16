import type { ExpoConfig } from "expo/config";

/**
 * One Expo project, two store apps later (owner decision): `APP_VARIANT=dentist` now, `desk` when the
 * reception app is built. Only the dentist variant exists today.
 */
const variant = process.env.APP_VARIANT ?? "dentist";

const config: ExpoConfig = {
  name: "Alpha Dental Dentist",
  slug: "alpha-dental-dentist",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "alphadentist",
  // Light only in version 1 (spec section 9).
  userInterfaceStyle: "light",
  ios: { bundleIdentifier: "com.alphadental.dentist", supportsTablet: false },
  android: {
    package: "com.alphadental.dentist",
    adaptiveIcon: {
      backgroundColor: "#F5F6F8",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
  },
  web: { output: "single", favicon: "./assets/images/favicon.png" },
  plugins: [
    "expo-router",
    ["expo-splash-screen", { backgroundColor: "#F5F6F8", image: "./assets/images/splash-icon.png", imageWidth: 76 }],
    "expo-localization",
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: { variant },
};

export default config;
