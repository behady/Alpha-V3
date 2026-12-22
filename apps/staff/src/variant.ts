/**
 * Which of the two store apps this build is: "dentist" (Alpha Dental Dentist) or "desk" (Alpha
 * Dental Desk, reception). Set once at build time by `APP_VARIANT` in app.config.ts and never
 * changes while the app runs.
 */
import Constants from "expo-constants";

import type { AppKind } from "~/logic/access";

export const APP: AppKind = Constants.expoConfig?.extra?.variant === "desk" ? "desk" : "dentist";
