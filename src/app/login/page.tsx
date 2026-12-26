"use client";

import { SIGNED_IN_MARK } from "@/lib/historySignal";
import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Mail, Lock, ArrowRight, Loader2, KeyRound, AlertCircle, CheckCircle2, Building2, User, Eye, EyeOff, Phone, type LucideIcon } from "lucide-react";
import {
  signInWithPopup,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  signOut,
  initializeAuth,
  inMemoryPersistence,
  updatePassword,
} from "firebase/auth";
import { deleteApp, initializeApp } from "firebase/app";
import { doc, getDoc, setDoc } from "firebase/firestore";
import firebaseApp, { auth, db } from "@/lib/firebase";
import { isPhoneLogin, toLoginEmail } from "@/lib/loginId";
import { useLanguage } from "@/context/LanguageContext";
import { currentSignupKey, finishSignupAttempt, ownerPhoneFrom } from "@/lib/onboardingSignup";
import { SETUP_ROUTE } from "@/lib/setupWizard";
import { inviteLinkPath, isValidInviteCode, normalizeInviteCode } from "@/lib/inviteLinks";
import LanguageToggle from "@/components/common/LanguageToggle";
import DentalArch from "@/components/login/DentalArch";
import { cairo } from "@/lib/fonts/arabic";
import { isNativeApp } from "@/lib/native";

// Where the login page hands the chosen workspace to ClinicContext. Mirrors the existing
// superAdminClinicId pattern; ClinicContext clears both on logout.
const PREFERRED_CLINIC_KEY = "preferredClinicId";

export default function LoginPage() {
  const router = useRouter();
  // Read after mount: the server renders the page for a browser, and the shell is only known
  // once Capacitor is on the window. Flipping it in the initial state would mismatch hydration.
  const [nativeApp, setNativeApp] = useState(false);
  useEffect(() => { setNativeApp(isNativeApp()); }, []);
  const { language, isRTL } = useLanguage();

  /**
   * Three screens, not two. There used to be no way to create an account at all — a new clinic
   * owner arriving here could only sign in, reset a password they had never set, or use Google.
   * Typing their email and a password they had just invented returned "Incorrect email or
   * password", which reads as "you got your details wrong" when the truth is "you have no
   * account yet", so the only thing to do was try again. That is the loop this mode ends.
   */
  const [mode, setMode] = useState<"signin" | "signup" | "reset" | "change">("signin");
  const isResetMode = mode === "reset";
  const isSignUpMode = mode === "signup";
  /**
   * Change a password knowing the old one. Staff accounts are often made with an address nobody
   * reads (dr.sara@clinic.com), so "Forgot password?" sends its link nowhere; this needs no email.
   */
  const isChangeMode = mode === "change";
  const [newPassword, setNewPassword] = useState("");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [clinicId, setClinicId] = useState("");
  const [loading, setLoading] = useState(false);

  /**
   * Who is signing up. An owner names the clinic here and the account and the clinic are created
   * together — one form, no second screen, straight into the setup wizard. Staff joining an
   * existing clinic have no clinic to name; they create the account and are taken to the join
   * screen as before.
   */
  const [signupKind, setSignupKind] = useState<"owner" | "staff">("owner");
  const [clinicName, setClinicName] = useState("");
  // Does the owner treat patients? Yes by default: without a dentist on the team the booking
  // pop-up has no doctor to pick.
  const [ownerTreats, setOwnerTreats] = useState(true);
  /** The owner's mobile, so a trial can be followed up on WhatsApp. */
  const [ownerPhone, setOwnerPhone] = useState("");
  // The wait between "account created" and "clinic created", so the button can say so.
  const [creatingClinic, setCreatingClinic] = useState(false);

  /**
   * Arrived from an invite link (`/join/<code>` sends people here with `?invite=<code>`). The
   * form opens on "create account, joining a team", the banner names the clinic, and every
   * successful sign-in or sign-up goes back to the join page instead of the dashboard, where
   * the invite is accepted.
   */
  const [invite, setInvite] = useState<{ code: string; clinicName: string; role: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("invite");
    const code = normalizeInviteCode(raw);
    if (!raw || !isValidInviteCode(code)) {
      // From the website's "Start your free trial" button (/join sends people here with ?signup=1):
      // open straight on "create account, opening a new clinic" instead of the sign-in form.
      if (params.get("signup") === "1") setMode("signup");
      return;
    }
    setMode("signup");
    setSignupKind("staff");
    setInvite({ code, clinicName: "", role: "" });
    fetch(`/api/invites/accept?code=${encodeURIComponent(code)}`)
      .then((r) => r.json())
      .then((data) => {
        if (data?.ok && data.found) setInvite({ code, clinicName: data.clinicName || "", role: data.role || "" });
      })
      .catch(() => {});
  }, []);

  /** Where a signed-in person goes: the invite they came with, or the dashboard. */
  const afterAuth = () => router.push(invite ? inviteLinkPath(invite.code) : "/");

  // Status states
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const switchMode = (next: "signin" | "signup" | "reset" | "change") => {
    setMode(next);
    setErrorMsg("");
    setSuccessMsg("");
  };

  // --- TRANSLATION DICTIONARY ---
  const txt = {
    brand: language === 'ar' ? "ألفا دنتال" : "Alpha Dental",
    panelLine: language === 'ar' ? "نظام واحد يشغّل عيادة الأسنان كلها" : "One system that runs the whole dental clinic",
    panelFree: language === 'ar' ? "باقة مجانية من غير تاريخ نهاية، وبدون بطاقة بنكية." : "Free plan, no end date, no card needed.",
    or: language === 'ar' ? "أو" : "or",
    google: language === 'ar' ? "المتابعة باستخدام حساب جوجل" : "Continue with Google",
    welcome: language === 'ar' ? "مرحباً بك في ألفا" : "Welcome to Alpha",
    subWelcome: language === 'ar' ? "قم بتسجيل الدخول للوصول إلى نظام العيادة" : "Sign in to access your clinic system",
    signUpTitle: language === 'ar' ? "إنشاء حساب جديد" : "Create your account",
    signUpSub: language === 'ar'
      ? "دقيقة واحدة وتكون جوه النظام."
      : "One minute and you're in.",
    kindOwner: language === 'ar' ? "بفتح عيادة جديدة" : "I'm opening a new clinic",
    kindStaff: language === 'ar' ? "بنضم لفريق عيادة" : "I'm joining a clinic's team",
    kindStaffHint: language === 'ar'
      ? "هتعمل الحساب، وبعدها هتدخل معرّف العيادة اللي هيدهولك مديرك."
      : "You'll create your account, then enter the Clinic ID your admin gives you.",
    clinicName: language === 'ar' ? "اسم العيادة" : "Clinic name",
    treatsLabel: language === 'ar' ? "بتكشف على المرضى بنفسك؟" : "Do you treat patients yourself?",
    treatsYes: language === 'ar' ? "أيوه، أنا الدكتور" : "Yes, I'm a dentist",
    treatsNo: language === 'ar' ? "لأ، بدير العيادة بس" : "No, I only run it",
    ownerPhone: language === 'ar' ? "رقم موبايلك (واتساب)" : "Your mobile (WhatsApp)",
    ownerPhoneBad: language === 'ar' ? "اكتب رقم موبايل صح، زي 01001234567." : "Type a real mobile number, like 01001234567.",
    ownerPhoneHint: language === 'ar' ? "عشان نقدر نساعدك لو احتجت حاجة." : "So we can help if you need anything.",
    clinicNameHint: language === 'ar' ? "زي ما هيظهر على الروشتة والفاتورة. تقدر تغيّره بعدين." : "As it should appear on prescriptions and invoices. You can change it later.",
    creatingClinic: language === 'ar' ? "بنجهّز عيادتك…" : "Setting up your clinic…",
    clinicCreateFailed: language === 'ar'
      ? "الحساب اتعمل، بس تعذّر إنشاء العيادة. هنوديك لشاشة إنشاء العيادة تجرّب تاني."
      : "Your account was created, but the clinic could not be. Taking you to the clinic screen to try again.",
    resetTitle: language === 'ar' ? "استعادة كلمة المرور" : "Reset Password",
    resetSub: language === 'ar' ? "سنرسل لك رابطاً لإنشاء كلمة مرور جديدة" : "We'll send you a link to create a new password",
    name: language === 'ar' ? "اسمك" : "Your name",
    email: language === 'ar' ? "البريد الإلكتروني" : "Email Address",
    // Sign in, change and reset take a mobile number too: staff with no email log in by number (lib/loginId).
    loginId: language === 'ar' ? "الإيميل أو رقم الموبايل" : "Email or mobile number",
    phoneReset: language === 'ar'
      ? "الحسابات اللي برقم الموبايل مالهاش إيميل نبعت عليه. اطلب من مدير العيادة يغيّر الباسورد من الإعدادات ← الموظفون."
      : "Mobile-number logins have no inbox to send to. Ask your clinic admin to reset the password in Settings → Staff & logins.",
    password: language === 'ar' ? "كلمة المرور" : "Password",
    passwordHint: language === 'ar' ? "٦ أحرف على الأقل." : "At least 6 characters.",
    loginBtn: language === 'ar' ? "تسجيل الدخول" : "Sign In",
    signUpBtn: language === 'ar' ? "إنشاء الحساب" : "Create account",
    resetBtn: language === 'ar' ? "إرسال رابط الاستعادة" : "Send Reset Link",
    forgotPass: language === 'ar' ? "نسيت كلمة المرور؟" : "Forgot Password?",
    changePass: language === 'ar' ? "تغيير كلمة المرور" : "Change password",
    changeTitle: language === 'ar' ? "تغيير كلمة المرور" : "Change password",
    changeSub: language === 'ar' ? "اكتب إيميلك وكلمة المرور الحالية والجديدة." : "Type your email, your current password and the new one.",
    oldPassword: language === 'ar' ? "كلمة المرور الحالية" : "Current password",
    newPassword: language === 'ar' ? "كلمة المرور الجديدة" : "New password",
    changeBtn: language === 'ar' ? "غيّر كلمة المرور" : "Change password",
    changeDone: language === 'ar' ? "اتغيرت كلمة المرور. سجّل دخول بالجديدة." : "Password changed. Sign in with the new one.",
    changeWrong: language === 'ar' ? "الإيميل أو كلمة المرور الحالية غلط." : "The email or the current password is wrong.",
    changeSame: language === 'ar' ? "كلمة المرور الجديدة هي نفس القديمة." : "The new password is the same as the current one.",
    showPassword: language === 'ar' ? "إظهار كلمة المرور" : "Show password",
    hidePassword: language === 'ar' ? "إخفاء كلمة المرور" : "Hide password",
    backToLogin: language === 'ar' ? "العودة لتسجيل الدخول" : "Back to Sign In",
    newHere: language === 'ar' ? "عيادة جديدة؟" : "New clinic?",
    aboutAlpha: language === 'ar' ? "أول مرة هنا؟ شوف المميزات والأسعار" : "New here? See features and prices",
    createOne: language === 'ar' ? "أنشئ حساباً" : "Create an account",
    haveAccount: language === 'ar' ? "عندك حساب بالفعل؟" : "Already have an account?",
    successReset: language === 'ar' ? "تم إرسال رابط الاستعادة! تفقد بريدك الإلكتروني." : "Reset link sent! Please check your inbox.",
    clinicId: language === 'ar' ? "رقم العيادة (اختياري)" : "Clinic ID (optional)",
    clinicHint: language === 'ar'
      ? "اتركه فارغاً للدخول إلى عيادتك الافتراضية."
      : "Leave blank to open your default clinic.",
  };

  // --- SMART ERROR TRANSLATOR ---
  const getFriendlyError = (errorCode: string) => {
    switch (errorCode) {
      case 'auth/invalid-email':
        return language === 'ar' ? "صيغة البريد الإلكتروني غير صحيحة." : "Invalid email address format.";
      case 'auth/user-disabled':
        return language === 'ar' ? "تم إيقاف هذا الحساب. يرجى مراجعة الإدارة." : "This account has been disabled. Contact admin.";
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        // Firebase deliberately will not say which of the two was wrong, so neither can we — but
        // "no account yet" is the single most likely reason someone lands here, and the old
        // wording sent those people back to retype the same details forever.
        return language === 'ar'
          ? "البريد الإلكتروني أو كلمة المرور غير صحيحة. لو لسه معندكش حساب، اضغط «أنشئ حساباً» تحت."
          : "Incorrect email or password. If you don't have an account yet, use \"Create an account\" below.";
      case 'auth/email-already-in-use':
        return language === 'ar'
          ? "فيه حساب بالبريد ده بالفعل. سجّل الدخول، أو استخدم «نسيت كلمة المرور؟»."
          : "An account with this email already exists. Sign in instead, or use \"Forgot Password?\".";
      case 'auth/weak-password':
        return language === 'ar' ? "كلمة المرور قصيرة. لازم ٦ أحرف على الأقل." : "Password is too short — use at least 6 characters.";
      case 'auth/operation-not-allowed':
        return language === 'ar'
          ? "تسجيل الحسابات بالبريد غير مفعّل على النظام. استخدم «المتابعة باستخدام حساب جوجل»."
          : "Email sign-up is not enabled on this system. Please use \"Continue with Google\".";
      case 'auth/too-many-requests':
        return language === 'ar' ? "محاولات كثيرة خاطئة. يرجى المحاولة لاحقاً." : "Too many failed attempts. Please try again later.";
      default:
        return language === 'ar' ? "حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى." : "An unexpected error occurred. Please try again.";
    }
  };

  /**
   * Google sign-in fails for reasons email sign-in never does, and they need different answers —
   * a blocked pop-up is the user's browser, an unauthorised domain is the Firebase console, and a
   * closed pop-up is not an error at all. This path used to render one sentence for all of them,
   * which told nobody anything and made the failures impossible to report.
   */
  const getGoogleError = (errorCode: string) => {
    const host = typeof window !== "undefined" ? window.location.hostname : "";
    switch (errorCode) {
      case 'auth/unauthorized-domain':
        return language === 'ar'
          ? `العنوان ده (${host}) مش مسموح بيه في Firebase. ضيفه من: Firebase Console ← Authentication ← Settings ← Authorized domains.`
          : `This address (${host}) is not on Firebase's allowed list. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
      case 'auth/popup-blocked':
        return language === 'ar'
          ? "المتصفح منع النافذة المنبثقة. اسمح بالنوافذ المنبثقة للموقع ده وجرّب تاني."
          : "Your browser blocked the sign-in pop-up. Allow pop-ups for this site and try again.";
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return language === 'ar'
          ? "تم إغلاق نافذة جوجل قبل ما تكمل. جرّب تاني."
          : "The Google window closed before sign-in finished. Try again.";
      case 'auth/operation-not-allowed':
        return language === 'ar'
          ? "الدخول بحساب جوجل غير مفعّل على النظام. فعّله من: Firebase Console ← Authentication ← Sign-in method ← Google."
          : "Google sign-in is not enabled for this project. Turn it on in Firebase Console → Authentication → Sign-in method → Google.";
      case 'auth/account-exists-with-different-credential':
        return language === 'ar'
          ? "فيه حساب بنفس البريد ده مسجّل بطريقة تانية. سجّل الدخول بالبريد وكلمة المرور."
          : "An account with this email already exists using a different sign-in method. Sign in with email and password instead.";
      case 'auth/network-request-failed':
        return language === 'ar' ? "مفيش اتصال بالإنترنت. اتأكد من الشبكة وجرّب تاني." : "No network connection. Check your internet and try again.";
      default:
        return language === 'ar'
          ? `فشل تسجيل الدخول بواسطة جوجل (${errorCode || "unknown"}).`
          : `Google sign-in failed (${errorCode || "unknown"}).`;
    }
  };

  // Confirms the signed-in account actually holds a role in the requested clinic, and records the
  // choice for ClinicContext to pick up. Note this is a routing guard, not an auth factor: Firebase
  // authenticates on the credential alone, and Firestore rules are what actually keep one clinic's
  // data out of another's. This exists so a multi-clinic user lands in the workspace they asked for
  // and gets a clear message when they typo the ID — instead of silently opening the wrong clinic.
  const applyClinicSelection = async (uid: string): Promise<boolean> => {
    const requested = clinicId.trim();
    if (!requested) {
      sessionStorage.removeItem(PREFERRED_CLINIC_KEY);
      return true;
    }

    const snap = await getDoc(doc(db, "users", uid));
    const data = snap.exists() ? snap.data() : null;
    const hasRole = Boolean(data?.clinicRoles?.[requested]);

    if (!hasRole && data?.isSuperAdmin !== true) {
      await signOut(auth);
      sessionStorage.removeItem(PREFERRED_CLINIC_KEY);
      setErrorMsg(
        language === "ar"
          ? "هذا الحساب لا يملك صلاحية على هذه العيادة. تأكد من رقم العيادة."
          : "This account has no access to that clinic. Check the Clinic ID."
      );
      setLoading(false);
      return false;
    }

    sessionStorage.setItem(PREFERRED_CLINIC_KEY, requested);
    return true;
  };

  /** The clinic's history records the sign-in once the dashboard knows the clinic. */
  const markSignedIn = () => {
    try {
      sessionStorage.setItem(SIGNED_IN_MARK, "1");
    } catch {
      /* private mode: nothing recorded, nothing broken */
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg("");
    setLoading(true);

    try {
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      if (!(await applyClinicSelection(cred.user.uid))) return;
      markSignedIn();
      afterAuth(); // the invite they came with, or the dashboard
    } catch (error: any) {
      console.error("Google sign-in failed:", error?.code, error);
      setErrorMsg(getGoogleError(error?.code || ""));
      setLoading(false);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    setErrorMsg("");
    setLoading(true);

    try {
      const cred = await signInWithEmailAndPassword(auth, toLoginEmail(email), password);
      if (!(await applyClinicSelection(cred.user.uid))) return;
      markSignedIn();
      afterAuth();
    } catch (error: any) {
      console.error(error);
      setErrorMsg(getFriendlyError(error.code));
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    if (signupKind === "owner" && !ownerPhoneFrom(ownerPhone)) {
      setErrorMsg(txt.ownerPhoneBad);
      return;
    }
    setErrorMsg("");
    setLoading(true);

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      const chosenName = name.trim();
      if (chosenName) {
        await updateProfile(cred.user, { displayName: chosenName });
        /**
         * AuthContext creates the user document the moment the account exists, which is before
         * updateProfile above has run — so the profile it writes says "Unknown User" and, being
         * driven by a snapshot listener, it never revisits that. Writing the name here is what
         * makes the onboarding screen greet the owner by name instead. Merge, and only this
         * field: firestore.rules forbid a user touching their own clinicRoles.
         */
        await setDoc(doc(db, "users", cred.user.uid), { name: chosenName }, { merge: true });
      }

      if (signupKind === "owner" && clinicName.trim()) {
        /**
         * The clinic, in the same breath as the account.
         *
         * Same route the onboarding screen uses, same signup key, so a retry after a flaky
         * network lands on the same clinic instead of a second one. Then a FULL page load into
         * the setup wizard rather than router.push: the role was just written server-side, and a
         * fresh load is the one way to be sure AuthContext reads it before ClinicContext decides
         * where to send us. If the clinic call fails, the account still exists — the onboarding
         * screen picks up from there with its own repair logic.
         */
        setCreatingClinic(true);
        try {
          const idToken = await cred.user.getIdToken();
          const res = await fetch("/api/onboarding/create-clinic", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ clinicName: clinicName.trim(), signupKey: currentSignupKey(), ownerTreats, ownerPhone: ownerPhone.trim() }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.ok) throw new Error(data?.error || "create-clinic failed");
          finishSignupAttempt();
          window.location.assign(SETUP_ROUTE);
          return;
        } catch (clinicError) {
          console.error("Clinic creation after signup failed:", clinicError);
          setErrorMsg(txt.clinicCreateFailed);
          setCreatingClinic(false);
          setTimeout(() => router.push("/onboarding"), 2500);
          return;
        }
      }

      // Staff joining a clinic: no clinic to make. ClinicContext routes to /onboarding, whose
      // join form takes it from here — or the invite link they came with.
      afterAuth();
    } catch (error: any) {
      console.error(error);
      setErrorMsg(getFriendlyError(error.code));
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    setErrorMsg("");
    setSuccessMsg("");
    setLoading(true);

    if (isPhoneLogin(toLoginEmail(email))) {
      setErrorMsg(txt.phoneReset);
      setLoading(false);
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      setSuccessMsg(txt.successReset);
    } catch (error: any) {
      console.error(error);
      setErrorMsg(getFriendlyError(error.code));
    } finally {
      setLoading(false);
    }
  };

  /**
   * Checked and changed on a throwaway copy of the Firebase app that keeps its sign-in in memory
   * only: the real session on this page is never touched, so nothing redirects mid-change and
   * nobody is left signed in on a shared desk computer.
   */
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password || !newPassword) return;
    setErrorMsg("");
    setSuccessMsg("");
    if (newPassword === password) {
      setErrorMsg(txt.changeSame);
      return;
    }
    setLoading(true);
    const scratch = initializeApp(firebaseApp.options, `password-change-${Date.now()}`);
    try {
      const scratchAuth = initializeAuth(scratch, { persistence: inMemoryPersistence });
      const { user } = await signInWithEmailAndPassword(scratchAuth, toLoginEmail(email), password);
      await updatePassword(user, newPassword);
      setPassword("");
      setNewPassword("");
      setMode("signin");
      setSuccessMsg(txt.changeDone);
    } catch (error: any) {
      console.error(error);
      const code = String(error?.code || "");
      setErrorMsg(code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found" ? txt.changeWrong : getFriendlyError(code));
    } finally {
      setLoading(false);
      void deleteApp(scratch).catch(() => {});
    }
  };

  const heading = isChangeMode ? txt.changeTitle : isResetMode ? txt.resetTitle : isSignUpMode ? txt.signUpTitle : txt.welcome;
  const subheading = isChangeMode ? txt.changeSub : isResetMode ? txt.resetSub : isSignUpMode ? txt.signUpSub : txt.subWelcome;
  // Not in the phone app, and not for someone who came to join a clinic.
  const showWebsiteLink = !nativeApp && !invite && (mode === "signin" || isSignUpMode);
  const websiteHref = language === 'ar' ? "https://home.alphadental.app" : "https://home.alphadental.app/en";
  const passwordLabels = { showLabel: txt.showPassword, hideLabel: txt.hidePassword };

  return (
    /*
     * Phone: the form on its own. Tablet: the same form in a wider card, its boxes in pairs.
     * Laptop and up: the form on one side, the brand panel on the other.
     */
    <div
      className={`${cairo.variable} min-h-dvh bg-surface-subtle font-sans text-ink selection:bg-accent-soft lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(340px,38%)] lg:bg-surface`}
      dir={isRTL ? 'rtl' : 'ltr'}
    >
      <main className="flex min-h-dvh flex-col items-center justify-center p-4 md:p-8 lg:px-12 lg:py-4">
        <div
          className={`w-full rounded-3xl border border-line bg-surface p-6 shadow-xl shadow-slate-200/50 md:p-10 lg:rounded-none lg:border-0 lg:p-0 lg:shadow-none ${
            isSignUpMode ? "max-w-md md:max-w-2xl lg:max-w-[600px]" : "max-w-md lg:max-w-[420px]"
          }`}
        >
          {/* One thin line: whose page this is, and the language switch. */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/icon-192.png" alt="" width={36} height={36} className="h-9 w-9 rounded-lg" />
              <span className="font-display text-base font-bold">{txt.brand}</span>
            </div>
            <LanguageToggle />
          </div>

          <div className="mb-4 mt-4">
            <h1 className="font-display text-2xl font-bold leading-snug text-ink">{heading}</h1>
            <p className="mt-0.5 text-sm font-medium text-ink-muted">{subheading}</p>
            {/* The way to the public site. People find this address on Google before the website, so
                it sits at the top. On a laptop the side panel carries it instead. */}
            {showWebsiteLink && (
              <a
                href={websiteHref}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-line-strong bg-surface px-3.5 py-2 text-xs font-bold text-ink sm:text-sm transition-colors hover:bg-surface-subtle lg:hidden"
              >
                {txt.aboutAlpha}
                <ArrowRight size={16} className="shrink-0 rtl:rotate-180" />
              </a>
            )}
          </div>

          {/* Came from an invite link: say where sign-in leads. */}
          {invite && (
            <div className="mb-4 flex items-start gap-3 rounded-xl border border-accent-soft bg-accent-tint p-3.5 text-sm font-bold text-ink">
              <Building2 size={18} className="mt-0.5 shrink-0 text-accent" />
              <p>
                {invite.clinicName
                  ? language === 'ar'
                    ? `معزوم تنضم لفريق ${invite.clinicName}. سجّل دخول أو اعمل حساب وهتدخل على طول.`
                    : `You're invited to join ${invite.clinicName}. Sign in or create an account and you're in.`
                  : language === 'ar'
                    ? "معزوم تنضم لعيادة. سجّل دخول أو اعمل حساب وهتدخل على طول."
                    : "You've been invited to a clinic. Sign in or create an account and you're in."}
              </p>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-danger/20 bg-danger-tint p-3.5 text-sm font-bold text-danger">
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              <p>{errorMsg}</p>
            </div>
          )}

          {successMsg && (
            <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-ok/20 bg-ok-tint p-3.5 text-sm font-bold text-ok">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
              <p>{successMsg}</p>
            </div>
          )}

          {isChangeMode ? (
            <form key="change" onSubmit={handleChangePassword} className="space-y-3.5">
              <Field icon={Mail} label={txt.loginId} type="text" inputMode="email" autoComplete="username" value={email} onChange={setEmail} required />
              <PasswordField label={txt.oldPassword} autoComplete="current-password" value={password} onChange={setPassword} {...passwordLabels} />
              <PasswordField label={txt.newPassword} hint={txt.passwordHint} autoComplete="new-password" minLength={6} value={newPassword} onChange={setNewPassword} {...passwordLabels} />
              <button type="submit" disabled={loading} className={SUBMIT}>
                {loading ? <Loader2 size={20} className="animate-spin" /> : <KeyRound size={18} />}
                {txt.changeBtn}
              </button>
            </form>
          ) : isResetMode ? (
            <form key="reset" onSubmit={handleResetPassword} className="space-y-3.5">
              <Field icon={Mail} label={txt.loginId} type="text" inputMode="email" autoComplete="username" value={email} onChange={setEmail} required />
              <button type="submit" disabled={loading} className={SUBMIT}>
                {loading ? <Loader2 size={20} className="animate-spin" /> : <KeyRound size={18} />}
                {txt.resetBtn}
              </button>
            </form>
          ) : isSignUpMode ? (
            <form key="signup" onSubmit={handleSignUp}>
              {/* Owner or staff. Decides whether a clinic is created with the account. */}
              <Choice
                label={txt.signUpTitle}
                value={signupKind}
                onChange={(kind) => { setSignupKind(kind); setErrorMsg(""); }}
                options={[{ value: "owner", label: txt.kindOwner }, { value: "staff", label: txt.kindStaff }]}
              />
              {signupKind === "staff" && !invite && <p className="mt-2 text-xs font-medium text-ink-muted">{txt.kindStaffHint}</p>}

              <div className="mt-3.5 grid gap-x-4 gap-y-3.5 md:grid-cols-2">
                {signupKind === "owner" && (
                  <>
                    <Field icon={Building2} label={txt.clinicName} hint={txt.clinicNameHint} type="text" autoComplete="organization" value={clinicName} onChange={setClinicName} required />
                    <Field icon={Phone} label={txt.ownerPhone} hint={txt.ownerPhoneHint} type="tel" inputMode="tel" ltr autoComplete="tel" value={ownerPhone} onChange={setOwnerPhone} required />
                    <div>
                      <p className="mb-1.5 text-sm font-bold text-ink-strong">{txt.treatsLabel}</p>
                      <Choice
                        label={txt.treatsLabel}
                        value={ownerTreats ? "yes" : "no"}
                        onChange={(v) => setOwnerTreats(v === "yes")}
                        options={[{ value: "yes", label: txt.treatsYes }, { value: "no", label: txt.treatsNo }]}
                      />
                    </div>
                  </>
                )}
                <Field icon={User} label={txt.name} type="text" autoComplete="name" value={name} onChange={setName} required />
                <Field icon={Mail} label={txt.email} type="email" autoComplete="email" value={email} onChange={setEmail} required />
                {/* With the eye, like sign-in: a new password typed blind is the one most often mistyped. */}
                <PasswordField label={txt.password} hint={txt.passwordHint} autoComplete="new-password" minLength={6} value={password} onChange={setPassword} {...passwordLabels} />
              </div>

              <div className={nativeApp ? "mt-5" : "mt-5 md:grid md:grid-cols-2 md:gap-4"}>
                <button type="submit" disabled={loading} className={SUBMIT}>
                  {loading ? (
                    <>
                      <Loader2 size={20} className="animate-spin" />
                      {creatingClinic ? txt.creatingClinic : null}
                    </>
                  ) : (
                    <>{txt.signUpBtn} <ArrowRight size={18} className="rtl:rotate-180" /></>
                  )}
                </button>
                {!nativeApp && (
                  <>
                    <OrLine label={txt.or} className="md:hidden" />
                    <GoogleButton label={txt.google} loading={loading} onClick={handleGoogleLogin} />
                  </>
                )}
              </div>
            </form>
          ) : (
            <form key="signin" onSubmit={handleEmailLogin} className="space-y-3">
              <Field icon={Mail} label={txt.loginId} type="text" inputMode="email" autoComplete="username" value={email} onChange={setEmail} required />
              <PasswordField label={txt.password} autoComplete="current-password" value={password} onChange={setPassword} {...passwordLabels} />
              <Field icon={Building2} label={txt.clinicId} hint={txt.clinicHint} type="text" autoComplete="off" spellCheck={false} value={clinicId} onChange={setClinicId} />

              <div className="flex items-center justify-between gap-3">
                <button type="button" onClick={() => switchMode("change")} className={TEXT_LINK}>{txt.changePass}</button>
                <button type="button" onClick={() => switchMode("reset")} className={TEXT_LINK}>{txt.forgotPass}</button>
              </div>

              <button type="submit" disabled={loading} className={SUBMIT}>
                {loading ? <Loader2 size={20} className="animate-spin" /> : <>{txt.loginBtn} <ArrowRight size={18} className="rtl:rotate-180" /></>}
              </button>

              {/* Not inside the iOS app: a WKWebView cannot open Firebase's sign-in popup, and the
                  Android app hides the button for the same reason. Email and password only there. */}
              {!nativeApp && (
                <div>
                  <OrLine label={txt.or} className="!pt-0" />
                  <GoogleButton label={txt.google} loading={loading} onClick={handleGoogleLogin} />
                </div>
              )}
            </form>
          )}

          {/* The way in and the way back. Without this a first-time owner has no signposted route
              to an account at all — which was the whole problem. */}
          <div className="mt-3 text-center text-sm font-medium text-ink-muted">
            {mode === "signin" ? (
              <p>
                {txt.newHere}{" "}
                <button type="button" onClick={() => switchMode("signup")} className="py-1.5 font-bold text-accent underline-offset-4 hover:underline">
                  {txt.createOne}
                </button>
              </p>
            ) : mode === "signup" ? (
              <p>
                {txt.haveAccount}{" "}
                <button type="button" onClick={() => switchMode("signin")} className="py-1.5 font-bold text-ink underline-offset-4 hover:underline">
                  {txt.loginBtn}
                </button>
              </p>
            ) : (
              <button type="button" onClick={() => switchMode("signin")} className="py-1.5 font-bold transition-colors hover:text-ink">
                {txt.backToLogin}
              </button>
            )}
          </div>
        </div>
      </main>

      {/* Laptop and up only. */}
      <aside className="hidden p-4 lg:block">
        <div className="sticky top-4 flex h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-3xl bg-accent text-ink-on-accent">
          <div className="relative z-10 p-8 xl:p-10">
            <p className="font-display max-w-[15ch] text-3xl font-bold leading-[1.35] xl:text-4xl xl:leading-[1.35]">{txt.panelLine}</p>
            {showWebsiteLink && (
              <>
                {isSignUpMode && <p className="mt-3 text-base font-semibold">{txt.panelFree}</p>}
                <a
                  href={websiteHref}
                  className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-ink-slab px-3.5 py-2 text-[13px] font-bold text-white xl:px-5 xl:text-sm transition-opacity hover:opacity-90"
                >
                  {txt.aboutAlpha}
                  <ArrowRight size={16} className="shrink-0 rtl:rotate-180" />
                </a>
              </>
            )}
          </div>
          {/* Runs off the bottom edge on purpose: the upper arch is always whole. */}
          <div className="relative min-h-0 flex-1">
            <DentalArch className="absolute inset-x-0 top-0 mx-auto w-[86%] max-w-[460px]" />
          </div>
        </div>
      </aside>
    </div>
  );
}

const SUBMIT =
  "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-bold text-ink-on-accent transition-colors hover:bg-accent-strong disabled:opacity-60";
const TEXT_LINK = "py-1 text-sm font-semibold text-ink-muted transition-colors hover:text-ink";
const INPUT =
  "h-12 w-full rounded-xl border border-line-strong bg-surface ps-11 text-base font-medium text-ink outline-none transition-colors placeholder:text-ink-muted focus:border-ink focus:ring-2 focus:ring-accent md:text-sm md:placeholder:text-transparent";

/**
 * One box. On a phone the name sits inside it, to save height; from a tablet up it sits above,
 * where it stays readable while typing and keeps boxes standing side by side in line.
 */
function FieldShell({ icon: Icon, label, hint, id, children }: { icon: LucideIcon; label: string; hint?: string; id: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="sr-only md:not-sr-only md:mb-1.5 md:block md:text-sm md:font-bold md:text-ink-strong">{label}</label>
      <div className="relative">
        <Icon size={18} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-ink-faint" />
        {children}
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs font-medium text-ink-muted">{hint}</p>}
    </div>
  );
}

function Field({
  icon,
  label,
  hint,
  value,
  onChange,
  ltr = false,
  ...input
}: { icon: LucideIcon; label: string; hint?: string; value: string; onChange: (value: string) => void; ltr?: boolean } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "className"
>) {
  const id = useId();
  // A phone number reads left to right on an Arabic page too, but starts beside its icon.
  const direction = ltr ? "rtl:[direction:ltr] rtl:text-right rtl:pe-11 rtl:ps-4" : "";
  return (
    <FieldShell icon={icon} label={label} hint={hint} id={id}>
      <input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} pe-4 ${direction}`}
        {...input}
      />
    </FieldShell>
  );
}

/** A password box with an eye that shows or hides what was typed. */
function PasswordField({
  label,
  hint,
  value,
  onChange,
  autoComplete,
  minLength,
  showLabel,
  hideLabel,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  minLength?: number;
  showLabel: string;
  hideLabel: string;
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return (
    <FieldShell icon={Lock} label={label} hint={hint} id={id}>
      <input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        minLength={minLength}
        className={`${INPUT} pe-12`}
        required
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? hideLabel : showLabel}
        aria-pressed={visible}
        className="absolute end-1.5 top-1/2 -translate-y-1/2 p-2 text-ink-faint transition-colors hover:text-ink"
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </FieldShell>
  );
}

/** Two answers side by side, one always chosen. */
function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid h-12 grid-cols-2 gap-1 rounded-xl border border-line-strong bg-surface-subtle p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`rounded-lg px-1.5 text-[13px] font-bold leading-tight transition-colors ${
            value === option.value ? "bg-ink-slab text-white" : "text-ink-muted hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function OrLine({ label, className = "" }: { label: string; className?: string }) {
  return (
    <div className={`flex items-center py-2.5 ${className}`}>
      <div className="flex-grow border-t border-line" />
      <span className="mx-4 shrink-0 text-xs font-bold text-ink-muted">{label}</span>
      <div className="flex-grow border-t border-line" />
    </div>
  );
}

function GoogleButton({ label, loading, onClick }: { label: string; loading: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-line-strong bg-surface px-4 text-sm font-bold text-ink-strong transition-colors hover:bg-surface-subtle disabled:opacity-60"
    >
      {loading ? (
        <Loader2 size={20} className="animate-spin text-ink-faint" />
      ) : (
        <>
          <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
          </svg>
          {label}
        </>
      )}
    </button>
  );
}
