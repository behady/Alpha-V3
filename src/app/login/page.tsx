"use client";

import { SIGNED_IN_MARK } from "@/lib/historySignal";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, Lock, ArrowRight, Loader2, ShieldCheck, KeyRound, AlertCircle, CheckCircle2, Building2, User, Eye, EyeOff, Phone } from "lucide-react";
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

  const fieldClass = `w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all pl-12 pr-12`;

  return (
    <div className="min-h-screen bg-surface-subtle flex flex-col items-center justify-center p-4 font-sans selection:bg-primary-100 selection:text-primary-900" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="max-w-md w-full bg-white rounded-[2.5rem] p-8 md:p-10 shadow-2xl shadow-slate-200/50 border border-slate-100 animate-in fade-in zoom-in-95 duration-500 relative">
        {/* The language switch, before anything else on the page has to be read. */}
        <LanguageToggle className={`absolute top-5 ${isRTL ? "left-5" : "right-5"}`} />

        {/* LOGO & HEADER */}
        <div className="flex flex-col items-center text-center mb-10">
          <div className="w-16 h-16 bg-slate-900 text-white rounded-2xl flex items-center justify-center mb-6 shadow-lg shadow-slate-900/20">
            <ShieldCheck size={32} />
          </div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">
            {isChangeMode ? txt.changeTitle : isResetMode ? txt.resetTitle : isSignUpMode ? txt.signUpTitle : txt.welcome}
          </h1>
          <p className="text-ink-muted font-medium mt-2">
            {isChangeMode ? txt.changeSub : isResetMode ? txt.resetSub : isSignUpMode ? txt.signUpSub : txt.subWelcome}
          </p>
          {/* The way from the sign-in screen to the public site. People find this address on Google
              before the website, so it sits at the top where a laptop shows it without scrolling.
              Not in the phone app, and not for someone who came to join a clinic. */}
          {!nativeApp && !invite && (mode === "signin" || isSignUpMode) && (
            <a
              href={language === 'ar' ? "https://home.alphadental.app" : "https://home.alphadental.app/en"}
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-line-strong bg-surface px-5 py-2 text-sm font-bold text-ink hover:bg-surface-subtle transition-colors"
            >
              {txt.aboutAlpha}
              <ArrowRight size={16} className={`shrink-0 ${isRTL ? "rotate-180" : ""}`} />
            </a>
          )}
        </div>

        {/* Came from an invite link: say where sign-in leads. */}
        {invite && (
          <div className="mb-6 p-4 bg-accent-tint text-ink rounded-2xl text-sm font-bold flex items-start gap-3 border border-emerald-200">
            <Building2 size={18} className="shrink-0 mt-0.5 text-accent" />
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

        {/* ALERTS */}
        {errorMsg && (
          <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-2xl text-sm font-bold flex items-start gap-3 border border-red-100 animate-in fade-in slide-in-from-top-2">
            <AlertCircle size={18} className="shrink-0 mt-0.5" />
            <p>{errorMsg}</p>
          </div>
        )}
        
        {successMsg && (
          <div className="mb-6 p-4 bg-green-50 text-green-700 rounded-2xl text-sm font-bold flex items-start gap-3 border border-green-100 animate-in fade-in slide-in-from-top-2">
            <CheckCircle2 size={18} className="shrink-0 mt-0.5" />
            <p>{successMsg}</p>
          </div>
        )}

        {isChangeMode ? (
          <form key="change" onSubmit={handleChangePassword} className="space-y-4 animate-in fade-in slide-in-from-right-4">
            <div className="relative">
              <Mail size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
              <input
                type="text"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={txt.loginId}
                autoComplete="username"
                className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4' : 'pl-12 pr-4'}`}
                required
              />
            </div>
            <PasswordInput
              value={password}
              onChange={setPassword}
              placeholder={txt.oldPassword}
              autoComplete="current-password"
              isRTL={isRTL}
              className={fieldClass}
              showLabel={txt.showPassword}
              hideLabel={txt.hidePassword}
            />
            <div>
              <PasswordInput
                value={newPassword}
                onChange={setNewPassword}
                placeholder={txt.newPassword}
                autoComplete="new-password"
                minLength={6}
                isRTL={isRTL}
                className={fieldClass}
                showLabel={txt.showPassword}
                hideLabel={txt.hidePassword}
              />
              <p className={`text-xs font-medium text-slate-400 mt-2 ${isRTL ? 'pr-2' : 'pl-2'}`}>{txt.passwordHint}</p>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-accent text-ink-on-accent py-4 rounded-2xl font-black text-sm shadow-xl shadow-accent/20 hover:bg-accent-strong hover:-translate-y-0.5 active:translate-y-0 transition-all flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loading ? <Loader2 size={20} className="animate-spin" /> : <KeyRound size={18} />}
              {txt.changeBtn}
            </button>
          </form>
        ) : isResetMode ? (
          <form key="reset" onSubmit={handleResetPassword} className="space-y-4 animate-in fade-in slide-in-from-right-4">
            <div>
              <div className="relative">
                <Mail size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
                <input
                  type="text"
                  inputMode="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={txt.loginId}
                  className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4' : 'pl-12 pr-4'}`}
                  required
                />
              </div>
            </div>
            <button 
              type="submit"
              disabled={loading}
              className="w-full bg-accent text-ink-on-accent py-4 rounded-2xl font-black text-sm shadow-xl shadow-accent/20 hover:bg-accent-strong hover:-translate-y-0.5 active:translate-y-0 transition-all flex items-center justify-center gap-2"
            >
              {loading ? <Loader2 size={20} className="animate-spin" /> : <KeyRound size={18} />}
              {txt.resetBtn}
            </button>
          </form>
        ) : isSignUpMode ? (
          <form key="signup" onSubmit={handleSignUp} className="space-y-4 animate-in fade-in slide-in-from-right-4">
            {/* Owner or staff. Decides whether a clinic is created with the account. */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-surface-subtle rounded-2xl border-2 border-slate-100" role="radiogroup">
              {(["owner", "staff"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={signupKind === kind}
                  onClick={() => setSignupKind(kind)}
                  className={`py-3 px-3 rounded-xl text-sm font-black transition-colors ${
                    signupKind === kind ? "bg-slate-900 text-white shadow" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {kind === "owner" ? txt.kindOwner : txt.kindStaff}
                </button>
              ))}
            </div>
            {signupKind === "staff" && !invite && (
              <p className={`text-xs font-medium text-slate-400 ${isRTL ? 'pr-2' : 'pl-2'}`}>{txt.kindStaffHint}</p>
            )}

            {signupKind === "owner" && (
              <div>
                <div className="relative">
                  <Building2 size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
                  <input
                    type="text"
                    value={clinicName}
                    onChange={(e) => setClinicName(e.target.value)}
                    placeholder={txt.clinicName}
                    autoComplete="organization"
                    className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4' : 'pl-12 pr-4'}`}
                    required
                  />
                </div>
                <p className={`text-xs font-medium text-slate-400 mt-2 ${isRTL ? 'pr-2' : 'pl-2'}`}>{txt.clinicNameHint}</p>
                <div className="relative mt-4">
                  <Phone size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
                  <input
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    value={ownerPhone}
                    onChange={(e) => setOwnerPhone(e.target.value)}
                    placeholder={txt.ownerPhone}
                    autoComplete="tel"
                    className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4 text-right' : 'pl-12 pr-4'}`}
                    required
                  />
                </div>
                <p className={`text-xs font-medium text-slate-400 mt-2 ${isRTL ? 'pr-2' : 'pl-2'}`}>{txt.ownerPhoneHint}</p>
                <p className={`text-sm font-bold text-slate-700 mt-4 mb-2 ${isRTL ? 'pr-2' : 'pl-2'}`}>{txt.treatsLabel}</p>
                <div className="grid grid-cols-2 gap-2 p-1 bg-surface-subtle rounded-2xl border-2 border-slate-100" role="radiogroup" aria-label={txt.treatsLabel}>
                  {([true, false] as const).map((yes) => (
                    <button
                      key={String(yes)}
                      type="button"
                      role="radio"
                      aria-checked={ownerTreats === yes}
                      onClick={() => setOwnerTreats(yes)}
                      className={`py-3 px-3 rounded-xl text-sm font-black transition-colors ${
                        ownerTreats === yes ? "bg-slate-900 text-white shadow" : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {yes ? txt.treatsYes : txt.treatsNo}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="relative">
              <User size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={txt.name}
                autoComplete="name"
                className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4' : 'pl-12 pr-4'}`}
                required
              />
            </div>
            <div className="relative">
              <Mail size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={txt.email}
                autoComplete="email"
                className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4' : 'pl-12 pr-4'}`}
                required
              />
            </div>
            <div>
              {/* With the eye, like sign-in: a new password typed blind is the one most often mistyped. */}
              <PasswordInput
                value={password}
                onChange={setPassword}
                placeholder={txt.password}
                autoComplete="new-password"
                minLength={6}
                isRTL={isRTL}
                className={fieldClass}
                showLabel={txt.showPassword}
                hideLabel={txt.hidePassword}
              />
              <p className={`text-xs font-medium text-slate-400 mt-2 ${isRTL ? 'pr-2' : 'pl-2'}`}>
                {txt.passwordHint}
              </p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-accent text-ink py-4 rounded-2xl font-black text-sm shadow-xl shadow-black/10 hover:bg-accent-strong hover:-translate-y-0.5 active:translate-y-0 transition-all flex items-center justify-center gap-2 mt-2 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  {creatingClinic ? txt.creatingClinic : null}
                </>
              ) : (
                <>{txt.signUpBtn} {isRTL ? <ArrowRight size={18} className="rotate-180" /> : <ArrowRight size={18} />}</>
              )}
            </button>

            {!nativeApp && (<>
            <div className="relative flex py-5 items-center">
              <div className="flex-grow border-t border-line"></div>
              <span className="shrink-0 mx-4 text-slate-400 text-xs font-bold uppercase tracking-wider">{language === 'ar' ? 'أو' : 'OR'}</span>
              <div className="flex-grow border-t border-line"></div>
            </div>

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              className="w-full bg-surface border-2 border-line text-slate-700 py-4 rounded-2xl font-black text-sm shadow-sm hover:bg-surface-subtle hover:border-line-strong active:scale-[0.98] transition-all flex items-center justify-center gap-3"
            >
              {loading ? (
                <Loader2 size={20} className="animate-spin text-slate-400" />
              ) : (
                <>
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                  </svg>
                  {language === 'ar' ? 'المتابعة باستخدام حساب جوجل' : 'Continue with Google'}
                </>
              )}
            </button>
            </>)}
          </form>
        ) : (
          <form key="signin" onSubmit={handleEmailLogin} className="space-y-4 animate-in fade-in slide-in-from-left-4">
            <div>
              <div className="relative">
                <Mail size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
                <input
                  type="text"
                  inputMode="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={txt.loginId}
                  className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4' : 'pl-12 pr-4'}`}
                  required
                />
              </div>
            </div>
            <PasswordInput
              value={password}
              onChange={setPassword}
              placeholder={txt.password}
              autoComplete="current-password"
              isRTL={isRTL}
              className={fieldClass}
              showLabel={txt.showPassword}
              hideLabel={txt.hidePassword}
            />
            
            <div>
              <div className="relative">
                <Building2 size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
                <input
                  type="text"
                  value={clinicId}
                  onChange={(e) => setClinicId(e.target.value)}
                  placeholder={txt.clinicId}
                  autoComplete="off"
                  spellCheck={false}
                  className={`w-full py-4 bg-surface-subtle border-2 border-slate-100 rounded-2xl text-slate-800 font-semibold focus:border-line-strong focus:bg-surface outline-none transition-all ${isRTL ? 'pr-12 pl-4' : 'pl-12 pr-4'}`}
                />
              </div>
              <p className={`text-xs font-medium text-slate-400 mt-2 ${isRTL ? 'pr-2' : 'pl-2'}`}>
                {txt.clinicHint}
              </p>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => switchMode("change")}
                className="text-xs font-bold text-ink-muted hover:text-ink transition-colors"
              >
                {txt.changePass}
              </button>
              <button
                type="button"
                onClick={() => switchMode("reset")}
                className="text-xs font-bold text-ink-muted hover:text-ink transition-colors"
              >
                {txt.forgotPass}
              </button>
            </div>

            <button 
              type="submit"
              disabled={loading}
              className="w-full bg-accent text-ink-on-accent py-4 rounded-2xl font-black text-sm shadow-xl shadow-accent/20 hover:bg-accent-strong hover:-translate-y-0.5 active:translate-y-0 transition-all flex items-center justify-center gap-2 mt-2"
            >
              {loading ? <Loader2 size={20} className="animate-spin" /> : <>{txt.loginBtn} {isRTL ? <ArrowRight size={18} className="rotate-180" /> : <ArrowRight size={18} />}</>}
            </button>
            
            {/* Not inside the iOS app: a WKWebView cannot open Firebase's sign-in popup, and the
                Android app hides the button for the same reason. Email and password only there. */}
            {!nativeApp && (<>
            <div className="relative flex py-5 items-center">
                <div className="flex-grow border-t border-line"></div>
                <span className="shrink-0 mx-4 text-slate-400 text-xs font-bold uppercase tracking-wider">{language === 'ar' ? 'أو' : 'OR'}</span>
                <div className="flex-grow border-t border-line"></div>
            </div>

            {/* GOOGLE LOGIN BUTTON */}
            <button 
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              className="w-full bg-surface border-2 border-line text-slate-700 py-4 rounded-2xl font-black text-sm shadow-sm hover:bg-surface-subtle hover:border-line-strong active:scale-[0.98] transition-all flex items-center justify-center gap-3"
            >
              {loading ? (
                <Loader2 size={20} className="animate-spin text-slate-400" />
              ) : (
                <>
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                  {language === 'ar' ? 'المتابعة باستخدام حساب جوجل' : 'Continue with Google'}
                </>
              )}
            </button>
            </>)}
          </form>
        )}

        {/* The way in and the way back. Without this a first-time owner has no signposted route
            to an account at all — which was the whole problem. */}
        <div className="mt-8 pt-6 border-t border-slate-100 text-center animate-in fade-in">
          {mode === "signin" ? (
            <p className="text-sm font-medium text-ink-muted">
              {txt.newHere}{" "}
              <button
                type="button"
                onClick={() => switchMode("signup")}
                className="font-black text-accent hover:underline"
              >
                {txt.createOne}
              </button>
            </p>
          ) : mode === "signup" ? (
            <p className="text-sm font-medium text-ink-muted">
              {txt.haveAccount}{" "}
              <button
                type="button"
                onClick={() => switchMode("signin")}
                className="font-black text-ink hover:underline"
              >
                {txt.loginBtn}
              </button>
            </p>
          ) : (
            <button
              onClick={() => switchMode("signin")}
              className="text-sm font-bold text-ink-muted hover:text-ink transition-colors"
            >
              {txt.backToLogin}
            </button>
          )}
        </div>

      </div>
    </div>
  );
}

/** A password box with an eye that shows or hides what was typed. */
function PasswordInput({
  value,
  onChange,
  placeholder,
  autoComplete,
  minLength,
  isRTL,
  className,
  showLabel,
  hideLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoComplete: string;
  minLength?: number;
  isRTL: boolean;
  className: string;
  showLabel: string;
  hideLabel: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Lock size={20} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? 'right-4' : 'left-4'}`} />
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        minLength={minLength}
        className={className}
        required
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? hideLabel : showLabel}
        aria-pressed={visible}
        className={`absolute top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 transition-colors ${isRTL ? 'left-3' : 'right-3'}`}
      >
        {visible ? <EyeOff size={20} /> : <Eye size={20} />}
      </button>
    </div>
  );
}
