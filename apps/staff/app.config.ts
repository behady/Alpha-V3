import type { ExpoConfig } from "expo/config";

/**
 * One Expo project, two store apps later (owner decision): `APP_VARIANT=dentist` now, `desk` when the
 * reception app is built. Only the dentist variant exists today.
 */
const variant = process.env.APP_VARIANT ?? "dentist";

/**
 * `google-services.json` (Google sign-in needs it for the Android build) is NOT in the repo, which is
 * public: it sits beside this file on the machine that builds the app. Only `expo prebuild` reads it,
 * so the JavaScript still bundles without it (CI).
 */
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
    googleServicesFile: "./google-services.json",
    adaptiveIcon: {
      backgroundColor: "#FFFFFF",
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
    // The speak button: Android's own speech service listens; nothing is recorded or kept.
    ["expo-speech-recognition", { microphonePermission: "Alpha Dental listens only after you tap a note's speak button, and stops when you tap it again or stop talking.", speechRecognitionPermission: "Alpha Dental turns what you say into a note's text.", androidSpeechServicePackages: ["com.google.android.googlequicksearchbox", "com.google.android.tts"] }],
    // Phone alerts: the small white icon in the status bar, and the channel for alerts the website sends without one.
    ["expo-notifications", { icon: "./assets/images/notification-icon.png", color: "#111318", defaultChannel: "alpha_general" }],
    "@react-native-google-signin/google-signin",
    // Clock-in: the clinic checks the phone is at the clinic at the moment of the tap, never in the background.
    ["expo-location", { locationWhenInUsePermission: "Alpha Dental checks you are at the clinic when you clock in or out.", isAndroidBackgroundLocationEnabled: false, isIosBackgroundLocationEnabled: false }],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: { variant },
};

export default config;
