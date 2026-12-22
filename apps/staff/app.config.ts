import type { ExpoConfig } from "expo/config";

/**
 * One Expo project, two store apps (owner decision): `APP_VARIANT=dentist` (the default) builds
 * Alpha Dental Dentist, `APP_VARIANT=desk` builds Alpha Dental Desk, the reception app. Each has
 * its own name, app id and set of screens: the dentist's routes live in `src/app`, the desk's in
 * `src/app-desk`. Switching variant on one machine needs `expo start --clear` (the bundler caches).
 */
const variant = process.env.APP_VARIANT === "desk" ? "desk" : "dentist";
const desk = variant === "desk";

/**
 * `google-services.json` (Google sign-in needs it for the Android build) is NOT in the repo, which is
 * public: it sits beside this file on the machine that builds the app. Only `expo prebuild` reads it,
 * so the JavaScript still bundles without it (CI).
 */
const config: ExpoConfig = {
  name: desk ? "Alpha Dental Desk" : "Alpha Dental Dentist",
  slug: desk ? "alpha-dental-desk" : "alpha-dental-dentist",
  version: "0.1.0",
  // A desk tablet may stand either way; the dentist app is held upright.
  orientation: desk ? "default" : "portrait",
  // Two apps on one phone must not look alike: the Desk wears the mark on the dark tile.
  icon: desk ? "./assets/images/desk-icon.png" : "./assets/images/icon.png",
  scheme: desk ? "alphadesk" : "alphadentist",
  // Light only in version 1 (spec section 9).
  userInterfaceStyle: "light",
  // The desk app is for phones and tablets (spec 2026-12-09 section 2).
  ios: { bundleIdentifier: desk ? "com.alphadental.desk" : "com.alphadental.dentist", supportsTablet: desk },
  android: {
    package: desk ? "com.alphadental.desk" : "com.alphadental.dentist",
    // The build job passes its run number, so each Google Play upload is newer than the last.
    versionCode: Number(process.env.ANDROID_VERSION_CODE) || 1,
    googleServicesFile: "./google-services.json",
    adaptiveIcon: {
      backgroundColor: desk ? "#111318" : "#FFFFFF",
      foregroundImage: desk ? "./assets/images/desk-android-icon-foreground.png" : "./assets/images/android-icon-foreground.png",
      backgroundImage: desk ? "./assets/images/desk-android-icon-background.png" : "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
  },
  web: { output: "single", favicon: "./assets/images/favicon.png" },
  plugins: [
    desk ? ["expo-router", { root: "./src/app-desk" }] : "expo-router",
    ["expo-splash-screen", { backgroundColor: "#F5F6F8", image: "./assets/images/splash-icon.png", imageWidth: 76 }],
    "expo-localization",
    // The speak button: Android's own speech service listens; nothing is recorded or kept.
    // The desk app has no speak button, so it does not ask for the microphone.
    ...(desk ? [] : [["expo-speech-recognition", { microphonePermission: "Alpha Dental listens only after you tap a note's speak button, and stops when you tap it again or stop talking.", speechRecognitionPermission: "Alpha Dental turns what you say into a note's text.", androidSpeechServicePackages: ["com.google.android.googlequicksearchbox", "com.google.android.tts"] }] as [string, unknown]]),
    // Phone alerts: the small white icon in the status bar, and the channel for alerts the website sends without one.
    ["expo-notifications", { icon: "./assets/images/notification-icon.png", color: "#111318", defaultChannel: "alpha_general" }],
    "@react-native-google-signin/google-signin",
    // Clock-in: the clinic checks the phone is at the clinic at the moment of the tap, never in the background.
    ["expo-location", { locationWhenInUsePermission: "Alpha Dental checks you are at the clinic when you clock in or out.", isAndroidBackgroundLocationEnabled: false, isIosBackgroundLocationEnabled: false }],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  // A Google Play build must not offer updates from our website (src/data/useUpdate.ts).
  extra: { variant, play: process.env.PLAY_BUILD === "true" },
};

export default config;
