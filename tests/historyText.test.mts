/**
 * The History screen's sentences, in English and Arabic. Pure: no database, no network.
 *
 *   npx tsx tests/historyText.test.mts
 *
 * One sentence per row, built from kind / action / area / label, so the owner reads
 * "Faten marked Approval C0099000111/1 not treated" rather than a field name.
 */

import { buildHistoryRow } from "../src/lib/history";
import { changeLines, historySentence, HISTORY_KIND_OPTIONS } from "../src/lib/historyText";

let count = 0;
function eq<T>(actual: T, expected: T, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message}\n  got:  ${JSON.stringify(actual)}\n  want: ${JSON.stringify(expected)}`);
  }
  count += 1;
}
function ok(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
  count += 1;
}

const by = { uid: "u1", name: "Faten", role: "Receptionist" };
const row = (extra: Partial<Parameters<typeof buildHistoryRow>[0]>) =>
  buildHistoryRow({ clinicId: "C1", kind: "change", action: "update", area: "patient", by, via: "t", source: "server", ...extra });

// The press that deleted an approval's treatments: treated -> approved. The label is the number
// alone; the noun and the button's own words come from the sentence, in the reader's language.
{
  const r = row({ area: "insurance_approval", label: "C0099000111/1", patientName: "Mona", changes: [{ field: "status", from: "treated", to: "approved" }] });
  eq(historySentence(r, "en"), "Faten marked approval C0099000111/1 not treated for Mona", "not-treated in English");
  eq(historySentence(r, "ar"), "Faten علّم الموافقة C0099000111/1 «ما اتعالجش» للمريض Mona", "not-treated in Arabic, the button's words");
}

// The other status moves, with the same words as markTreated / markSent.
{
  const r = row({ area: "insurance_approval", label: "55821", changes: [{ field: "status", from: "approved", to: "treated" }] });
  eq(historySentence(r, "en"), "Faten marked approval 55821 treated", "treated");
  eq(historySentence(r, "ar"), "Faten علّم الموافقة 55821 «اتعالج»", "treated ar");
  const sent = row({ area: "insurance_approval", label: "55821", changes: [{ field: "status", from: "treated", to: "sent" }] });
  eq(historySentence(sent, "en"), "Faten marked approval 55821 sent", "sent");
  eq(historySentence(sent, "ar"), "Faten علّم الموافقة 55821 «اتبعت»", "sent ar");
  const edit = row({ area: "insurance_approval", label: "55821", patientName: "Mona", changes: [{ field: "approvalDate", from: "2026-12-01", to: "2026-12-02" }] });
  eq(historySentence(edit, "en"), "Faten changed insurance approval 55821 for Mona", "approval edit");
  eq(historySentence(edit, "ar"), "Faten عدّل موافقة التأمين 55821 للمريض Mona", "approval edit ar");
}

// Money: the amount and the patient say what it is; no "Payment" label repeated.
{
  const pay = row({ action: "update", area: "payment", amount: 500, patientName: "Mariam Hassan" });
  eq(historySentence(pay, "en"), "Faten changed a payment of 500 EGP for Mariam Hassan", "payment edit");
  eq(historySentence(pay, "ar"), "Faten عدّل دفعة بقيمة ٥٠٠ جنيه للمريض Mariam Hassan", "payment edit ar");
  const del = row({ action: "delete", area: "payment", amount: 1200, patientName: "Mariam Hassan" });
  eq(historySentence(del, "en"), "Faten deleted a payment of 1,200 EGP for Mariam Hassan", "payment delete");
  const tr = row({ action: "create", area: "treatment", label: "Zirconia crown", amount: 3500, patientName: "Omar" });
  eq(historySentence(tr, "en"), "Faten added the treatment “Zirconia crown” (3,500 EGP) for Omar", "treatment names itself and the patient");
  eq(historySentence(tr, "ar"), "Faten أضاف العلاج «Zirconia crown» (٣٬٥٠٠ جنيه) للمريض Omar", "treatment ar");
  const exp = row({ action: "create", area: "expense", label: "Rent", amount: 8000 });
  eq(historySentence(exp, "en"), "Faten added an expense “Rent” of 8,000 EGP", "expense");
}

// Records named by whose they are.
{
  eq(historySentence(row({ action: "update", area: "permissions", label: "Hagar" }), "en"), "Faten changed the permissions of Hagar", "permissions");
  eq(historySentence(row({ action: "update", area: "permissions", label: "Hagar" }), "ar"), "Faten عدّل صلاحيات Hagar", "permissions ar");
  eq(historySentence(row({ action: "delete", area: "patient", patientName: "Mona" }), "en"), "Faten deleted the file of Mona", "patient file");
  eq(historySentence(row({ action: "restore", area: "patient", patientName: "Mona" }), "ar"), "Faten استرجع ملف Mona", "restore ar");
  eq(historySentence(row({ action: "delete", area: "appointment", label: "2026-12-12 10:00", patientName: "Mona" }), "en"), "Faten deleted an appointment 2026-12-12 10:00 for Mona", "appointment");
  eq(historySentence(row({ action: "update", area: "whatsapp_line" }), "ar"), "Faten عدّل خط الواتساب", "settings in Arabic words");
  eq(historySentence(row({ action: "create", area: "ai_key", label: "Laptop" }), "en"), "Faten added an AI assistant key “Laptop”", "ai key");
}

// Company sheet sent / not sent, stock counted.
{
  const s1 = row({ area: "company_sheet", label: "GASCO 2026-11", changes: [{ field: "sent", from: false, to: true }] });
  eq(historySentence(s1, "en"), "Faten marked the company sheet “GASCO 2026-11” as sent", "sheet sent");
  eq(historySentence(s1, "ar"), "Faten علّم شيت الشركة «GASCO 2026-11» «اتبعت»", "sheet sent ar");
  const s2 = row({ area: "company_sheet", label: "GASCO 2026-11", changes: [{ field: "sent", from: true, to: false }] });
  eq(historySentence(s2, "ar"), "Faten علّم شيت الشركة «GASCO 2026-11» «ما اتبعتش»", "sheet unsent ar");
  const st = row({ area: "stock", changes: [{ field: "Gloves · A1", from: 4, to: 2 }, { field: "Masks · A2", from: 9, to: 8 }] });
  eq(historySentence(st, "en"), "Faten changed stock (2 lines)", "stock many");
  eq(historySentence(st, "ar"), "Faten عدّل المخزون (٢ أصناف)", "stock many ar");
}

// Signals: the patient once, no file names.
{
  eq(historySentence(row({ kind: "login", action: "sign_in", area: "session" }), "en"), "Faten signed in", "sign in");
  eq(historySentence(row({ kind: "login", action: "app_open", area: "session" }), "ar"), "Faten فتح البرنامج", "app open ar");
  const rc = row({ kind: "print", action: "receipt", area: "patient", patientName: "Mariam Hassan", label: "Mariam Hassan" });
  eq(historySentence(rc, "en"), "Faten printed a receipt for Mariam Hassan", "print receipt, name once");
  eq(historySentence(rc, "ar"), "Faten طبع إيصال للمريض Mariam Hassan", "print receipt ar");
  eq(historySentence(row({ kind: "export", action: "finance_sheet_xlsx", area: "report" }), "en"), "Faten exported the finance sheet (Excel)", "export");
  eq(historySentence(row({ kind: "export", action: "report_xlsx", area: "report", label: "revenue-2026-12.xlsx" }), "ar"), "Faten صدّر تقرير (إكسل)", "export: no file name in the sentence");
  eq(historySentence(row({ kind: "export", action: "something_new", area: "report" }), "en"), "Faten exported a file", "unknown export id");
  eq(historySentence(row({ kind: "open", action: "patient_file", area: "patient", patientName: "Mona Adel" }), "en"), "Faten opened the file of Mona Adel", "open");
  eq(historySentence(row({ kind: "open", action: "patient_file", area: "patient", patientName: "Mona Adel" }), "ar"), "Faten فتح ملف Mona Adel", "open ar");
  eq(historySentence(row({ kind: "open", action: "prescription", area: "patient", patientName: "Mona" }), "en"), "Faten opened the prescriptions of Mona", "open screen");
}

// The system and unknown people.
{
  const sys = buildHistoryRow({ clinicId: "C1", kind: "change", action: "update", area: "appointment", by: { uid: "system", name: "No-show check" }, via: "automation/noshow", source: "server" });
  eq(historySentence(sys, "en"), "No-show check changed an appointment", "a job by name");
  const job = buildHistoryRow({ clinicId: "C1", kind: "change", action: "update", area: "appointment", patientName: "Mona", by: { uid: "system:noshow", name: "noshow", role: "system" }, via: "automation/noshow", source: "server" });
  eq(historySentence(job, "en"), "The no-show check changed an appointment for Mona", "a job in English");
  eq(historySentence(job, "ar"), "متابعة الغياب عدّل موعد للمريض Mona", "a job in Arabic words");
}

// Old -> new lines for the opened row.
{
  const r = row({ changes: [{ field: "status", from: "treated", to: "approved" }, { field: "paid", from: true, to: false }, { field: "notes", from: null, to: "hi" }] });
  eq(changeLines(r, "en"), [
    { field: "Status", from: "treated", to: "approved" },
    { field: "Paid", from: "Yes", to: "No" },
    { field: "Notes", from: "—", to: "hi" },
  ], "lines in English");
  eq(changeLines(r, "ar")[1], { field: "مدفوع", from: "نعم", to: "لا" }, "lines in Arabic");
  eq(changeLines(r, "ar")[0], { field: "الحالة", from: "اتعالج", to: "موافق عليها" }, "stored statuses read in Arabic");
  const perm = row({ changes: [{ field: "permissionsAdded", from: null, to: "access.finance" }] });
  eq(changeLines(perm, "en")[0].to, "Finance / ledger", "permission named as on the Team page");
  eq(changeLines(perm, "ar")[0].to, "المالية / السجل", "permission named in Arabic");
  const big = row({ before: { teeth: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(i), "x".repeat(20)])) }, after: { teeth: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(i), i === 16 ? "y" : "x".repeat(20)])) } });
  eq(changeLines(big, "en"), [{ field: "Teeth", from: "", to: "changed: 16" }], "big map lists keys");
  const cut = row({ changes: [{ field: "notes", from: "", to: "z".repeat(700) }] });
  ok(changeLines(cut, "en")[0].to.endsWith("…"), "a cut value says so");
}

// Rows added in the review round: clock-in, booking notes, broadcasts, close the day, jobs and the bot.
{
  eq(historySentence(row({ action: "create", area: "punch", label: "Maadi" }), "en"), "Faten clocked in at Maadi", "clock in");
  eq(historySentence(row({ action: "update", area: "punch" }), "ar"), "Faten سجّل انصراف", "clock out ar");
  eq(historySentence(row({ action: "refused", area: "punch", changes: [{ field: "reason", from: null, to: "outside" }] }), "ar"), "Faten حاول يسجّل حضور واترفض", "refused ar");
  eq(changeLines(row({ action: "refused", area: "punch", changes: [{ field: "reason", from: null, to: "outside" }] }), "ar")[0], { field: "السبب", from: "—", to: "برا العيادة" }, "refusal reason ar");
  eq(historySentence(row({ action: "create", area: "broadcast", label: "Eid offer", changes: [{ field: "recipients", from: null, to: 120 }] }), "en"), "Faten added a WhatsApp message to all “Eid offer”", "broadcast");
  eq(historySentence(row({ action: "close", area: "day_close", label: "2026-12-10" }), "en"), "Faten closed the day 2026-12-10", "close the day");
  eq(historySentence(row({ action: "reopen", area: "day_close", label: "2026-12-10" }), "ar"), "Faten فتح تاني اليوم 2026-12-10", "reopen ar");
  eq(historySentence(row({ action: "approve", area: "join_request", label: "Hagar" }), "en"), "Faten approved the join request of Hagar", "join approve");
  eq(historySentence(row({ action: "create", area: "appointment_note", patientName: "Mona" }), "ar"), "Faten أضاف ملاحظة على الحجز للمريض Mona", "booking note ar");
  const bot = buildHistoryRow({ clinicId: "C1", kind: "change", action: "create", area: "appointment", label: "2026-12-12 05:00 PM", patientName: "Mona", by: { uid: "system:bot", name: "bot", role: "system" }, via: "booking:whatsapp_bot", source: "server" });
  eq(historySentence(bot, "en"), "The WhatsApp assistant added an appointment 2026-12-12 05:00 PM for Mona", "bot booking");
  eq(historySentence(bot, "ar"), "مساعد الواتساب أضاف موعد 2026-12-12 05:00 م للمريض Mona", "bot booking ar");
  const close = buildHistoryRow({ clinicId: "C1", kind: "change", action: "close", area: "attendance", label: "Hagar", by: { uid: "system:attendance-autoclose", name: "x", role: "system" }, via: "automation/attendance-autoclose", source: "server" });
  eq(historySentence(close, "ar"), "القفل التلقائي للحضور قفل حضور Hagar", "auto-close ar");
}

// History part 2: rows the watcher writes for what people save straight from the app.
{
  const watched = (extra: Partial<Parameters<typeof buildHistoryRow>[0]>) => row({ source: "watcher", via: "client", ...extra });
  eq(historySentence(watched({ area: "settings", label: "whatsapp", changes: [{ field: "botEnabled", from: false, to: true }] }), "en"), "Faten changed the WhatsApp settings", "a settings page by its name");
  eq(historySentence(watched({ area: "settings", label: "clinic_info" }), "ar"), "Faten عدّل إعدادات بيانات العيادة", "settings page ar");
  eq(historySentence(watched({ area: "marketing_settings", label: "automations" }), "ar"), "Faten عدّل إعدادات الرسايل التلقائية", "marketing settings ar");
  eq(historySentence(watched({ area: "settings", label: "some_new_page" }), "en"), "Faten changed the settings “some_new_page”", "an unlisted settings page as it is");
  eq(historySentence(watched({ action: "create", area: "drug", label: "Augmentin" }), "en"), "Faten added a medicine in the list “Augmentin”", "drug");
  eq(historySentence(watched({ action: "create", area: "drug", label: "Augmentin" }), "ar"), "Faten أضاف دوا في القائمة «Augmentin»", "drug ar");
  eq(historySentence(watched({ action: "create", area: "lab_payment", label: "Smile Lab", amount: 1500 }), "en"), "Faten added a payment to the lab “Smile Lab” (1,500 EGP)", "lab payment");
  eq(historySentence(watched({ action: "update", area: "debt_followup", patientName: "Mona" }), "ar"), "Faten عدّل متابعة مديونية Mona", "debt follow-up ar");
  eq(historySentence(watched({ action: "update", area: "bot_answer", label: "Do you work Fridays?" }), "ar"), "Faten عدّل رد جاهز لمساعد الواتساب «Do you work Fridays?»", "bot answer ar");
  eq(historySentence(watched({ action: "delete", area: "quick_reply", label: "Address" }), "en"), "Faten deleted a quick reply “Address”", "quick reply");
  eq(historySentence(watched({ action: "create", area: "bot_media", label: "Price list" }), "ar"), "Faten أضاف ملف بيبعته مساعد الواتساب «Price list»", "bot media ar");
  eq(historySentence(watched({ area: "profile", label: "Faten Ali" }), "en"), "Faten changed the profile of Faten Ali", "profile");
  eq(historySentence(watched({ area: "profile", label: "Faten Ali" }), "ar"), "Faten عدّل البروفايل بتاع Faten Ali", "profile ar");
  const teeth = { ...watched({ area: "patient", label: "Mona Adel" }), changes: [{ field: "teeth", from: null, to: null, keys: ["16", "26"] }] };
  eq(historySentence(teeth, "en"), "Faten changed the file of Mona Adel", "teeth chart edit");
  eq(changeLines(teeth, "en")[0], { field: "Teeth", from: "", to: "changed: 16, 26" }, "the teeth that changed");
  eq(changeLines(teeth, "ar")[0], { field: "الأسنان", from: "", to: "اتغير: 16, 26" }, "the teeth that changed ar");
  eq(historySentence(watched({ action: "create", area: "punch" }), "en"), "Faten clocked in", "a clock-in from the page");
  eq(historySentence(watched({ action: "update", area: "attendance", label: "Hagar" }), "ar"), "Faten عدّل حضور Hagar", "an admin fixing a shift ar");
  const nobody = buildHistoryRow({ clinicId: "C1", kind: "change", action: "update", area: "price", label: "Scaling", by: { uid: "x-1", name: null, role: null }, via: "client", source: "watcher" });
  eq(historySentence(nobody, "en"), "An unknown person changed the price of Scaling", "an unknown person");
  eq(historySentence(nobody, "ar"), "شخص مش معروف عدّل سعر Scaling", "an unknown person ar");
  const serverNobody = buildHistoryRow({ clinicId: "C1", kind: "change", action: "update", area: "price", label: "Scaling", by: {}, via: "x", source: "server" });
  eq(historySentence(serverNobody, "en"), "Someone changed the price of Scaling", "part 1's wording unchanged");
}

// The type filter has both languages for every kind.
{
  for (const o of HISTORY_KIND_OPTIONS) ok(o.en && o.ar, `kind option ${o.id} labelled`);
}

console.log(`history text: ${count} checks passed`);
