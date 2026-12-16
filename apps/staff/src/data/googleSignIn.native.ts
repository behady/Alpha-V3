/**
 * "Continue with Google" on the phone: Google's own account sheet gives an ID token, and Firebase
 * signs in with it — the same Google login the website accepts.
 */
import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from "@react-native-google-signin/google-signin";
import { GoogleAuthProvider, signInWithCredential } from "firebase/auth";

import { auth } from "./firebase";

let configured = false;
function configure() {
  if (configured) return;
  GoogleSignin.configure({ webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "" });
  configured = true;
}

export async function signInWithGoogle(): Promise<boolean> {
  configure();
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const res = await GoogleSignin.signIn();
    if (!isSuccessResponse(res)) return false; // the sheet was closed
    const idToken = res.data.idToken;
    if (!idToken) throw new Error("Google gave no ID token");
    await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
    return true;
  } catch (e) {
    if (isErrorWithCode(e) && (e.code === statusCodes.SIGN_IN_CANCELLED || e.code === statusCodes.IN_PROGRESS)) return false;
    throw e;
  }
}

/** So the next "Continue with Google" asks which account, instead of silently reusing this one. */
export async function signOutGoogle(): Promise<void> {
  configure();
  try {
    await GoogleSignin.signOut();
  } catch {
    // not signed in with Google: nothing to do
  }
}
