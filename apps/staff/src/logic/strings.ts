/**
 * Every sentence the app shows, in English and Arabic.
 *
 * English is the approved prototype's wording, word for word, wherever the prototype has the
 * screen. Arabic follows the prototype's Arabic board (TodayAR) and its register; digits are always
 * Western. `{name}` blanks are filled by `t`.
 */
import type { Lang } from "./format";

export const STRINGS = {
  "brand.name": { en: "Alpha Dental", ar: "Alpha Dental" },
  "brand.dentist": { en: "Dentist", ar: "طبيب" },

  "signIn.title": { en: "Sign in", ar: "تسجيل الدخول" },
  "signIn.sub": { en: "Use the same account you use on alphadental.app.", ar: "استخدم نفس حسابك على alphadental.app." },
  "signIn.google": { en: "Continue with Google", ar: "المتابعة بحساب Google" },
  "signIn.or": { en: "or with email", ar: "أو بالبريد الإلكتروني" },
  "signIn.email": { en: "Email", ar: "البريد الإلكتروني" },
  "signIn.password": { en: "Password", ar: "كلمة المرور" },
  "signIn.passwordHint": { en: "Your password", ar: "كلمة المرور" },
  "signIn.go": { en: "Sign in", ar: "دخول" },
  "signIn.forgot": { en: "Forgot password?", ar: "نسيت كلمة المرور؟" },
  "signIn.wrong": {
    en: "Email or password is wrong. Try again, or tap “Forgot password?”.",
    ar: "البريد الإلكتروني أو كلمة المرور غير صحيحة. حاول مرة أخرى، أو اضغط «نسيت كلمة المرور؟».",
  },
  "signIn.noNet": { en: "No internet. Try again.", ar: "لا يوجد إنترنت. حاول مرة أخرى." },
  "signIn.googleFailed": {
    en: "Google sign-in didn't work. Try again, or use your email.",
    ar: "لم ينجح الدخول بحساب Google. حاول مرة أخرى، أو استخدم بريدك الإلكتروني.",
  },
  "signIn.resetSent": {
    en: "We sent a reset link to {email}. It is the same password as the website.",
    ar: "أرسلنا رابط تغيير كلمة المرور إلى {email}. هي نفس كلمة مرور الموقع.",
  },
  "signIn.resetNeedEmail": { en: "Type your email first.", ar: "اكتب بريدك الإلكتروني أولًا." },
  "signIn.busy": { en: "Checking your account…", ar: "جارٍ التحقق من حسابك…" },

  "pick.title": { en: "Where are you working today?", ar: "أين تعمل اليوم؟" },
  "pick.sub": {
    en: "You work at {count} clinics. You can switch any time in Me → Clinic.",
    ar: "أنت تعمل في {count} عيادات. يمكنك التبديل في أي وقت من أنا ← العيادة.",
  },
  "pick.subTwo": {
    en: "You work at two clinics. You can switch any time in Me → Clinic.",
    ar: "أنت تعمل في عيادتين. يمكنك التبديل في أي وقت من أنا ← العيادة.",
  },
  "pick.last": { en: "Last time", ar: "آخر مرة" },

  "gate.none.title": { en: "This app is for dentists", ar: "هذا التطبيق للأطباء" },
  "gate.none.body": {
    en: "You signed in as {name}, {role} at {clinic}. The front-desk app comes later. For now, please use the website.",
    ar: "سجّلت الدخول باسم {name}، {role} في {clinic}. تطبيق الاستقبال قادم لاحقًا. استخدم الموقع حاليًا.",
  },
  "gate.none.bodyNoClinic": {
    en: "You signed in as {name}. This account is not on any clinic's team as a dentist. For now, please use the website.",
    ar: "سجّلت الدخول باسم {name}. هذا الحساب ليس ضمن فريق أي عيادة كطبيب. استخدم الموقع حاليًا.",
  },
  "gate.none.open": { en: "Open alphadental.app", ar: "افتح alphadental.app" },
  "gate.other": { en: "Use another account", ar: "استخدم حسابًا آخر" },
  "gate.unlinked.title": { en: "Your login isn't linked yet", ar: "حسابك غير مربوط بعد" },
  "gate.unlinked.body": {
    en: "Ask the clinic owner to open Team in {clinic} and link your name to this login.",
    ar: "اطلب من صاحب العيادة فتح صفحة الفريق في {clinic} وربط اسمك بهذا الحساب.",
  },

  "tab.today": { en: "Today", ar: "اليوم" },
  "tab.patients": { en: "Patients", ar: "المرضى" },
  "tab.me": { en: "Me", ar: "أنا" },

  "today.today": { en: "Today", ar: "اليوم" },
  "today.tomorrow": { en: "Tomorrow", ar: "غدًا" },
  "today.later": { en: "Later today", ar: "لاحقًا اليوم" },
  "today.visitNote": { en: "Visit note", ar: "ملاحظة الزيارة" },
  "today.noNote": { en: "No note yet. Tap the pencil to write one.", ar: "لا توجد ملاحظة بعد. اضغط على القلم لكتابة واحدة." },
  "today.noNoteYet": { en: "No note yet.", ar: "لا توجد ملاحظة بعد." },
  "today.more": { en: "{count} more", ar: "{count} أخرى" },
  "today.less": { en: "Show less", ar: "عرض أقل" },
  "today.finished.title": { en: "Day finished", ar: "انتهى اليوم" },
  "today.finished.body": { en: "Every patient today has gone to the desk.", ar: "كل مرضى اليوم ذهبوا إلى الاستقبال." },
  "today.empty": { en: "No bookings for you today.", ar: "لا توجد حجوزات لك اليوم." },
  "today.emptyTomorrow": { en: "No bookings for you tomorrow.", ar: "لا توجد حجوزات لك غدًا." },
  "today.loading": { en: "Loading today’s patients · {clinic}", ar: "جارٍ تحميل مرضى اليوم · {clinic}" },
  "today.details": { en: "Show or hide details", ar: "إظهار أو إخفاء التفاصيل" },

  "offline.bar": {
    en: "No internet · you can still read today’s list. Saving waits for the signal.",
    ar: "لا يوجد إنترنت · يمكنك قراءة قائمة اليوم. الحفظ ينتظر عودة الإشارة.",
  },
  "offline.nothing": { en: "No internet, and nothing saved for this day yet.", ar: "لا يوجد إنترنت، ولا توجد قائمة محفوظة لهذا اليوم." },

  "me.clinic": { en: "Clinic", ar: "العيادة" },
  "me.signOut": { en: "Sign out", ar: "تسجيل الخروج" },
  "me.signOutAsk": { en: "Sign out?", ar: "تسجيل الخروج؟" },
  "me.signOutSub": {
    en: "You sign back in with the same email or Google account. Notes you saved stay in the clinic.",
    ar: "يمكنك الدخول مرة أخرى بنفس البريد الإلكتروني أو حساب Google. الملاحظات التي حفظتها تبقى في العيادة.",
  },
  "me.clinicSub": {
    en: "You work at {count} clinics. Today, patients and notes change to the clinic you pick.",
    ar: "أنت تعمل في {count} عيادات. اليوم والمرضى والملاحظات تتغير إلى العيادة التي تختارها.",
  },
  "me.clinicSubTwo": {
    en: "You work at two clinics. Today, patients and notes change to the clinic you pick.",
    ar: "أنت تعمل في عيادتين. اليوم والمرضى والملاحظات تتغير إلى العيادة التي تختارها.",
  },
  "note.write": { en: "Write a note", ar: "اكتب ملاحظة" },
  "note.change": { en: "Change your note", ar: "عدّل ملاحظتك" },
  "note.title": { en: "Note for {name}", ar: "ملاحظة لـ {name}" },
  "note.editTitle": { en: "Edit your note", ar: "تعديل ملاحظتك" },
  "note.signed": { en: "Signed automatically: {name} · now", ar: "توقيع تلقائي: {name} · الآن" },
  "note.placeholder": { en: "What should the next person know?", ar: "ما الذي يجب أن يعرفه من بعدك؟" },
  "note.save": { en: "Save note", ar: "حفظ الملاحظة" },
  "note.cancel": { en: "Cancel", ar: "إلغاء" },
  "note.saved": { en: "Note saved · signed {name}", ar: "تم حفظ الملاحظة · بتوقيع {name}" },
  "note.changed": { en: "Note changed", ar: "تم تعديل الملاحظة" },
  "note.deleted": { en: "Note deleted", ar: "تم حذف الملاحظة" },
  "note.delete": { en: "Delete this note", ar: "حذف هذه الملاحظة" },
  "note.deleteSure": { en: "Yes, delete it", ar: "نعم، احذفها" },
  "note.empty": { en: "Write the note first.", ar: "اكتب الملاحظة أولًا." },

  "today.start": { en: "Start", ar: "ابدأ" },
  "today.done": { en: "Done — to the desk", ar: "تم — إلى الاستقبال" },
  "today.sent": { en: "{name} sent to the desk — visit saved", ar: "{name} إلى الاستقبال — تم حفظ الزيارة" },
  "today.tryAgain": { en: "Try again", ar: "حاول مرة أخرى" },

  "save.offline": { en: "Not saved · no internet", ar: "لم يُحفظ · لا يوجد إنترنت" },
  "save.failed": { en: "Not saved · try again", ar: "لم يُحفظ · حاول مرة أخرى" },
  "save.wrongStage": { en: "Not saved · the desk already changed this visit", ar: "لم يُحفظ · الاستقبال غيّر هذه الزيارة بالفعل" },
  "save.branch": { en: "Not saved · this booking belongs to another branch", ar: "لم يُحفظ · هذا الحجز تابع لفرع آخر" },
  "save.noPermission": { en: "Not saved · your account is not allowed to do this", ar: "لم يُحفظ · حسابك غير مسموح له بهذا" },
  "save.notYours": { en: "Not saved · only the person who wrote a note can change it", ar: "لم يُحفظ · من كتب الملاحظة فقط يمكنه تغييرها" },
  "save.locked": { en: "Not saved · this note cannot be changed", ar: "لم يُحفظ · هذه الملاحظة لا يمكن تغييرها" },
  "save.notFound": { en: "Not saved · this is no longer there", ar: "لم يُحفظ · لم يعد موجودًا" },
  "save.signedOut": { en: "Not saved · sign in again", ar: "لم يُحفظ · سجّل الدخول من جديد" },

  "me.close": { en: "Close", ar: "إغلاق" },
  "me.role": { en: "{role} · {clinic}", ar: "{role} · {clinic}" },
  "patients.soon": { en: "Patient search arrives in the next update.", ar: "البحث عن المرضى قادم في التحديث القادم." },

  "role.Owner": { en: "Owner", ar: "المالك" },
  "role.Admin": { en: "Admin", ar: "مدير" },
  "role.Dentist": { en: "Dentist", ar: "طبيب" },
  "role.Receptionist": { en: "Reception", ar: "الاستقبال" },
  "role.Assistant": { en: "Assistant", ar: "مساعد" },
} as const satisfies Record<string, { en: string; ar: string }>;

export type StringKey = keyof typeof STRINGS;

export function t(key: StringKey, lang: Lang, vars?: Record<string, string | number>): string {
  const s: string = STRINGS[key][lang];
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** A role as a word on screen; an unknown role is shown as stored. */
export function roleLabel(role: string, lang: Lang): string {
  const key = `role.${role}` as StringKey;
  return key in STRINGS ? t(key, lang) : role;
}
