/**
 * "Continue with Google" in a browser (the local checks). The phone build uses googleSignIn.native.ts.
 * Both resolve when signed in, resolve `false` when the person closed the sheet, and throw otherwise.
 */
import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";

import { auth } from "./firebase";

export async function signInWithGoogle(): Promise<boolean> {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    return true;
  } catch (e) {
    const code = (e as { code?: string })?.code ?? "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return false;
    throw e;
  }
}

export async function signOutGoogle(): Promise<void> {}
