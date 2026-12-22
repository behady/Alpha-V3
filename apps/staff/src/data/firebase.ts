/**
 * The app's connection to the clinic's Firebase project — the same project the website uses.
 *
 * Reads are live Firestore listeners; every WRITE goes through the website's own server routes
 * (later parts), never straight to Firestore from the phone.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getApp, getApps, initializeApp } from "firebase/app";
import * as firebaseAuth from "firebase/auth";
import { connectAuthEmulator, getAuth, initializeAuth, type Auth, type Persistence } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, initializeFirestore, type Firestore } from "firebase/firestore";
import { connectStorageEmulator, getStorage } from "firebase/storage";
import { Platform } from "react-native";

// Expo replaces each `process.env.EXPO_PUBLIC_*` at build time, so every name is written out in full.
const config = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? "",
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "",
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? "",
};

if (!config.apiKey) throw new Error("EXPO_PUBLIC_FIREBASE_API_KEY is empty: copy the names in apps/staff/README.md into apps/staff/.env");
if (!config.projectId) throw new Error("EXPO_PUBLIC_FIREBASE_PROJECT_ID is empty: copy the names in apps/staff/README.md into apps/staff/.env");

// The phone build of Firebase Auth exports this; its published types (shared with the browser build)
// do not list it, hence the cast.
const getReactNativePersistence = (firebaseAuth as unknown as { getReactNativePersistence?: (storage: unknown) => Persistence })
  .getReactNativePersistence;

const fresh = getApps().length === 0;
export const app = fresh ? initializeApp(config) : getApp();

function makeAuth(): Auth {
  if (Platform.OS === "web" || !getReactNativePersistence) return getAuth(app);
  try {
    // Keeps the dentist signed in between launches (the phone has no browser storage).
    return initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
  } catch {
    return getAuth(app); // already made (a code reload during development)
  }
}

function makeDb(): Firestore {
  try {
    // The database is literally named "default", not "(default)" — the website binds to it the same way.
    return initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, "default");
  } catch {
    return getFirestore(app, "default");
  }
}

export const auth = makeAuth();
export const db = makeDb();
/** Pictures: the phone uploads the file itself, under the clinic's folder; the website then files it. */
export const storage = getStorage(app);

/** Local checks only: `EXPO_PUBLIC_EMULATORS=1` points sign-in and data at the emulators, never at the clinics. */
export const usingEmulators = process.env.EXPO_PUBLIC_EMULATORS === "1";
if (usingEmulators && fresh) {
  const host = process.env.EXPO_PUBLIC_EMULATOR_HOST || "127.0.0.1";
  connectAuthEmulator(auth, `http://${host}:9096`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8096);
  connectStorageEmulator(storage, host, 9196);
}
