/**
 * The History screen's words: one sentence per row, and the old -> new lines under it, in English
 * and Arabic. Pure; shared by the screen and its tests.
 *
 * Built from the row's stable ids (kind, action, area) plus its label, so a sentence can be
 * reworded later without touching a single stored row.
 */

import type { HistoryKind, HistoryRow } from "@/lib/history";
import { PERMISSIONS_CATALOG } from "@/config/permissionsCatalog";

type Lang = "en" | "ar";
type Words = { en: string; ar: string };

export const HISTORY_KIND_OPTIONS: Array<{ id: HistoryKind } & Words> = [
  { id: "change", en: "Changes", ar: "تعديلات" },
  { id: "login", en: "Sign-ins", ar: "الدخول" },
  { id: "open", en: "File opens", ar: "فتح الملفات" },
  { id: "print", en: "Prints", ar: "طباعة" },
  { id: "export", en: "Exports", ar: "تصدير" },
];

const VERB: Record<string, Words> = {
  create: { en: "added", ar: "أضاف" },
  update: { en: "changed", ar: "عدّل" },
  delete: { en: "deleted", ar: "حذف" },
  restore: { en: "restored", ar: "استرجع" },
  purge: { en: "permanently deleted", ar: "حذف نهائيًا" },
  approve: { en: "approved", ar: "وافق على" },
  reject: { en: "rejected", ar: "رفض" },
  pause: { en: "paused", ar: "وقّف" },
  resume: { en: "resumed", ar: "كمّل" },
  cancel: { en: "cancelled", ar: "لغى" },
  close: { en: "closed", ar: "قفل" },
  reopen: { en: "reopened", ar: "فتح تاني" },
  revoke: { en: "revoked", ar: "لغى" },
  send: { en: "sent", ar: "بعت" },
};

/**
 * The record a change is about, in each language. `of` marks a record named by whose it is
 * ("the permissions of Hagar" / "صلاحيات Hagar"); the rest take their label after them.
 */
type Area = Words & { of?: boolean };
const AREA: Record<string, Area> = {
  patient: { en: "the file of", ar: "ملف", of: true },
  appointment: { en: "an appointment", ar: "موعد" },
  payment: { en: "a payment", ar: "دفعة" },
  treatment: { en: "the treatment", ar: "العلاج" },
  expense: { en: "an expense", ar: "مصروف" },
  refund: { en: "a refund", ar: "مرتجع" },
  discount: { en: "a discount", ar: "خصم" },
  money: { en: "a money entry", ar: "قيد مالي" },
  note: { en: "a clinical note", ar: "ملاحظة علاجية" },
  insurance_approval: { en: "insurance approval", ar: "موافقة التأمين" },
  company_sheet: { en: "the company sheet", ar: "شيت الشركة" },
  staff: { en: "the account of", ar: "حساب", of: true },
  permissions: { en: "the permissions of", ar: "صلاحيات", of: true },
  ownership: { en: "the clinic's ownership to", ar: "ملكية العيادة لـ", of: true },
  password: { en: "the password of", ar: "كلمة سر", of: true },
  settings: { en: "the settings", ar: "الإعدادات" },
  whatsapp_line: { en: "the WhatsApp line", ar: "خط الواتساب" },
  official_whatsapp: { en: "the official WhatsApp line", ar: "خط الواتساب الرسمي" },
  marketing_rate: { en: "the marketing currency rate", ar: "سعر العملة في التسويق" },
  ads_settings: { en: "the ads settings", ar: "إعدادات الإعلانات" },
  ads_actions: { en: "a change to the ads on Meta", ar: "تغيير في الإعلانات على ميتا" },
  ad_labels: { en: "an ad's labels", ar: "تصنيف إعلان" },
  ai_key: { en: "an AI assistant key", ar: "مفتاح للمساعد الذكي" },
  price: { en: "the price of", ar: "سعر", of: true },
  stock: { en: "stock", ar: "المخزون" },
  lab: { en: "a lab case", ar: "حالة معمل" },
  settlement: { en: "a staff payout to", ar: "تسوية لـ", of: true },
  call_reminder: { en: "a call reminder", ar: "تذكير اتصال" },
  discount_request: { en: "a discount request", ar: "طلب خصم" },
  prescription: { en: "a prescription", ar: "روشتة" },
  treatment_plan: { en: "a treatment plan", ar: "خطة علاج" },
  xray_report: { en: "an x-ray report", ar: "تقرير أشعة" },
  photo: { en: "a photo", ar: "صورة" },
  diagnosis: { en: "a diagnosis chat", ar: "محادثة تشخيص" },
  ortho: { en: "an ortho record", ar: "سجل تقويم" },
  lead: { en: "the lead", ar: "العميل المحتمل" },
  attendance: { en: "the attendance of", ar: "حضور", of: true },
  day_close: { en: "the day", ar: "اليوم" },
  day_close_settings: { en: "the close-the-day setting", ar: "إعداد قفل اليوم" },
  punch: { en: "a clock-in", ar: "تسجيل حضور" },
  lab_note: { en: "a lab note", ar: "ملاحظة معمل" },
  appointment_note: { en: "a note on the booking", ar: "ملاحظة على الحجز" },
  whatsapp_message: { en: "a WhatsApp message", ar: "رسالة واتساب" },
  noshow_message: { en: "a missed-visit message", ar: "رسالة الميعاد اللي فات" },
  checkin_message: { en: "an after-treatment check-in message", ar: "رسالة الاطمئنان بعد العلاج" },
  join_request: { en: "the join request of", ar: "طلب انضمام", of: true },
  broadcast: { en: "a WhatsApp message to all", ar: "رسالة واتساب جماعية" },
  clinic: { en: "the clinic", ar: "العيادة" },
  // Saved straight from the web app or the phone app, recorded by the watcher (history part 2).
  drug: { en: "a medicine in the list", ar: "دوا في القائمة" },
  lab_payment: { en: "a payment to the lab", ar: "دفعة للمعمل" },
  debt_followup: { en: "the debt follow-up of", ar: "متابعة مديونية", of: true },
  marketing_settings: { en: "the marketing settings", ar: "إعدادات التسويق" },
  bot_answer: { en: "a ready answer of the WhatsApp assistant", ar: "رد جاهز لمساعد الواتساب" },
  quick_reply: { en: "a quick reply", ar: "رد سريع" },
  bot_media: { en: "a file the WhatsApp assistant sends", ar: "ملف بيبعته مساعد الواتساب" },
  profile: { en: "the profile of", ar: "البروفايل بتاع", of: true },
  record: { en: "a record", ar: "سجل" },
  other: { en: "a record", ar: "سجل" },
};

/** What was printed or exported. An id not listed reads as "a page" / "a file". */
const THING: Record<string, Words> = {
  receipt: { en: "a receipt", ar: "إيصال" },
  diagnosis_report: { en: "a diagnosis report", ar: "تقرير تشخيص" },
  assistant_document: { en: "an assistant document", ar: "مستند من المساعد" },
  briefing: { en: "a briefing", ar: "ملخص" },
  prescription: { en: "a prescription", ar: "روشتة" },
  treatment_plan: { en: "a treatment plan", ar: "خطة علاج" },
  xray_report: { en: "an x-ray report", ar: "تقرير أشعة" },
  ortho_report: { en: "an ortho report", ar: "تقرير تقويم" },
  lab_order: { en: "a lab order", ar: "طلب معمل" },
  patient_statement: { en: "a patient statement", ar: "كشف حساب مريض" },
  insurance_statement: { en: "an insurance statement", ar: "كشف تأمين" },
  claims_xlsx: { en: "insurance approvals (Excel)", ar: "موافقات التأمين (إكسل)" },
  finance_sheet_xlsx: { en: "the finance sheet (Excel)", ar: "شيت الحسابات (إكسل)" },
  finance_pdf: { en: "the finance report (PDF)", ar: "تقرير الحسابات (PDF)" },
  daily_sheet_xlsx: { en: "the day's money sheet (Excel)", ar: "شيت فلوس اليوم (إكسل)" },
  payroll: { en: "the payroll", ar: "كشف المرتبات" },
  team_xlsx: { en: "the team sheet (Excel)", ar: "شيت الفريق (إكسل)" },
  attendance_xlsx: { en: "the attendance sheet (Excel)", ar: "شيت الحضور (إكسل)" },
  price_list: { en: "the price list", ar: "قائمة الأسعار" },
  stock_xlsx: { en: "stock (Excel)", ar: "المخزون (إكسل)" },
  report_xlsx: { en: "a report (Excel)", ar: "تقرير (إكسل)" },
  report_csv: { en: "a report (CSV)", ar: "تقرير (CSV)" },
  report_pdf: { en: "a report (PDF)", ar: "تقرير (PDF)" },
  marketing_report: { en: "a marketing report", ar: "تقرير تسويق" },
};
const SOME_PAGE: Words = { en: "a page", ar: "صفحة" };
const SOME_FILE: Words = { en: "a file", ar: "ملف" };

/** Which part of a patient's record was opened. */
const OPENED: Record<string, Words> = {
  patient_file: { en: "the file of", ar: "ملف" },
  diagnosis: { en: "the diagnosis chart of", ar: "خريطة تشخيص" },
  prescription: { en: "the prescriptions of", ar: "روشتات" },
  ortho_case: { en: "the ortho case of", ar: "حالة تقويم" },
  chair: { en: "the chair view of", ar: "شاشة الكرسي لـ" },
  booking: { en: "the booking of", ar: "حجز" },
};

/**
 * An approval's status, in the SAME words as the buttons the desk presses (insurance/text.ts:
 * markTreated, markNotTreated, markSent), so the history reads like the screen.
 */
const STATUS: Record<string, Words> = {
  approved: { en: "approved", ar: "موافق عليها" },
  treated: { en: "treated", ar: "اتعالج" },
  sent: { en: "sent", ar: "اتبعت" },
  cancelled: { en: "cancelled", ar: "اتلغت" },
};
const NOT_TREATED: Words = { en: "not treated", ar: "ما اتعالجش" };
const NOT_SENT: Words = { en: "not sent", ar: "ما اتبعتش" };

const pick = (w: Words, lang: Lang) => (lang === "ar" ? w.ar : w.en);

/** The clinic's own automatic jobs, written with by.uid "system:<job>". */
const JOB: Record<string, Words> = {
  "system:noshow": { en: "The no-show check", ar: "متابعة الغياب" },
  "system:checkin": { en: "The after-treatment check-in", ar: "متابعة ما بعد العلاج" },
  "system:attendance-autoclose": { en: "The attendance auto-close", ar: "القفل التلقائي للحضور" },
  "system:bot": { en: "The WhatsApp assistant", ar: "مساعد الواتساب" },
  "system:reminders": { en: "The reminders job", ar: "مهمة التذكيرات" },
};

/**
 * A save the watcher saw but could not put a name to (the account was not found): said plainly,
 * so the owner knows it is not a job of the system's own.
 */
const UNKNOWN_PERSON: Words = { en: "An unknown person", ar: "شخص مش معروف" };

function who(row: HistoryRow, lang: Lang): string {
  if (JOB[row.byUid]) return pick(JOB[row.byUid], lang);
  if (row.byName && row.byName !== "Unknown") return row.byName;
  if (row.source === "watcher") return pick(UNKNOWN_PERSON, lang);
  return lang === "ar" ? "غير معروف" : "Someone";
}

/**
 * The settings pages, by the id of the document they save (the watcher's label for a settings
 * row). An id not listed is shown as it is.
 */
const SETTINGS_PAGE: Record<string, Words> = {
  clinic_info: { en: "clinic info", ar: "بيانات العيادة" },
  clinicProfile: { en: "clinic info", ar: "بيانات العيادة" },
  onlineBooking: { en: "online booking", ar: "الحجز أونلاين" },
  whatsapp: { en: "WhatsApp", ar: "الواتساب" },
  bot_playbook: { en: "the WhatsApp assistant's guide", ar: "دليل مساعد الواتساب" },
  ai_xray: { en: "x-ray reading", ar: "قراية الأشعة" },
  receipt: { en: "the receipt", ar: "الإيصال" },
  payers: { en: "insurance companies", ar: "شركات التأمين" },
  price_lists: { en: "price lists", ar: "قوائم الأسعار" },
  discounts: { en: "discounts", ar: "الخصومات" },
  labs: { en: "labs", ar: "المعامل" },
  locations: { en: "branches", ar: "الفروع" },
  recall: { en: "check-up reminders", ar: "تذكير الكشف الدوري" },
  reactivation: { en: "patients who stopped coming", ar: "المرضى اللي بطّلوا ييجوا" },
  sms: { en: "SMS", ar: "الرسايل القصيرة" },
  targets: { en: "targets", ar: "الأهداف" },
  patient_sources: { en: "patient sources", ar: "مصادر المرضى" },
  visit_reasons: { en: "visit reasons", ar: "أسباب الزيارة" },
  ad_sources: { en: "ad sources", ar: "مصادر الإعلانات" },
  appearance: { en: "appearance", ar: "شكل البرنامج" },
  lead_grading: { en: "lead grading", ar: "تقييم العملاء المحتملين" },
  automations: { en: "automatic messages", ar: "الرسايل التلقائية" },
};

/** A stored name in quotes; a number or code (an approval number, a date) as it is. */
function named(stored: string, lang: Lang): string {
  // A booking's "05:00 PM" reads "05:00 م" in Arabic, as the app's own times do.
  const label = lang === "ar" ? stored.replace(/(\d{1,2}:\d{2})\s*AM/gi, "$1 ص").replace(/(\d{1,2}:\d{2})\s*PM/gi, "$1 م") : stored;
  if (/^[\p{N}\p{P}\s/:-]+(AM|PM|ص|م)?$/iu.test(label) || /^[A-Z]{0,4}[0-9][0-9A-Za-z/._-]*$/.test(label)) return label;
  return lang === "ar" ? `«${label}»` : `“${label}”`;
}

const CASH_AREAS = new Set(["payment", "refund", "discount", "expense", "money", "settlement"]);

/** "of 500 EGP" for money that moved; "(1,200 EGP)" for a price beside a treatment's name. */
function money(amount: number | null, area: string, lang: Lang): string {
  if (!amount) return "";
  const n = amount.toLocaleString(lang === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  if (CASH_AREAS.has(area)) return lang === "ar" ? ` بقيمة ${n} جنيه` : ` of ${n} EGP`;
  return lang === "ar" ? ` (${n} جنيه)` : ` (${n} EGP)`;
}

function forPatient(row: HistoryRow, lang: Lang): string {
  if (!row.patientName) return "";
  return lang === "ar" ? ` للمريض ${row.patientName}` : ` for ${row.patientName}`;
}

export function historySentence(row: HistoryRow, lang: Lang): string {
  const name = who(row, lang);

  switch (row.kind) {
    case "login":
      if (row.action === "app_open") return `${name} ${lang === "ar" ? "فتح البرنامج" : "opened the app"}`;
      return `${name} ${lang === "ar" ? "سجّل الدخول" : "signed in"}`;
    case "open": {
      const what = OPENED[row.action] ?? OPENED.patient_file;
      const whose = row.patientName || (lang === "ar" ? "مريض" : "a patient");
      return `${name} ${lang === "ar" ? "فتح" : "opened"} ${pick(what, lang)} ${whose}`;
    }
    case "print":
    case "export": {
      const thing = THING[row.action] ?? (row.kind === "print" ? SOME_PAGE : SOME_FILE);
      const verb = row.kind === "print" ? (lang === "ar" ? "طبع" : "printed") : lang === "ar" ? "صدّر" : "exported";
      return `${name} ${verb} ${pick(thing, lang)}${forPatient(row, lang)}`;
    }
    default: {
      const page = (row.area === "settings" || row.area === "marketing_settings") && row.label ? SETTINGS_PAGE[row.label] : undefined;
      if (page) {
        return lang === "ar" ? `${name} عدّل إعدادات ${page.ar}` : `${name} changed the ${page.en} settings`;
      }
      const label = row.label || "";
      // An approval's status move is the one the owner asks about most, so it gets the button's
      // words. "treated -> approved" is the "not treated" press that removes its treatments.
      const status = row.area === "insurance_approval" ? row.changes.find((c) => c.field === "status") : undefined;
      if (status && typeof status.to === "string" && STATUS[status.to]) {
        const undone = status.to === "approved" && (status.from === "treated" || status.from === "sent");
        const word = undone ? NOT_TREATED : STATUS[status.to];
        const which = label ? ` ${named(label, lang)}` : "";
        return lang === "ar"
          ? `${name} علّم الموافقة${which} «${word.ar}»${forPatient(row, lang)}`
          : `${name} marked approval${which} ${word.en}${forPatient(row, lang)}`;
      }
      // A company sheet marked sent or not sent.
      const sent = row.area === "company_sheet" ? row.changes.find((c) => c.field === "sent") : undefined;
      if (sent && typeof sent.to === "boolean") {
        const word = sent.to ? STATUS.sent : NOT_SENT;
        const which = label ? ` ${named(label, lang)}` : "";
        return lang === "ar"
          ? `${name} علّم شيت الشركة${which} «${word.ar}»`
          : `${name} marked the company sheet${which} as ${word.en}`;
      }
      // Clocking in and out reads as the act itself.
      if (row.area === "punch") {
        const at = label ? (lang === "ar" ? ` في ${label}` : ` at ${label}`) : "";
        if (row.action === "create") return `${name} ${lang === "ar" ? "سجّل حضور" : "clocked in"}${at}`;
        if (row.action === "refused") return lang === "ar" ? `${name} حاول يسجّل حضور واترفض` : `${name} tried to clock in and was refused`;
        return `${name} ${lang === "ar" ? "سجّل انصراف" : "clocked out"}${at}`;
      }
      const verb = pick(VERB[row.action] ?? VERB.update, lang);
      const area = AREA[row.area] ?? AREA.other;
      // Several stock lines at once are counted, not named.
      if (row.area === "stock" && !label && row.changes.length > 1) {
        const n = row.changes.length;
        return lang === "ar" ? `${name} ${verb} المخزون (${n.toLocaleString("ar-EG")} أصناف)` : `${name} ${verb} stock (${n} lines)`;
      }
      if (area.of) {
        const whose = label || row.patientName || (lang === "ar" ? "غير معروف" : "someone");
        return `${name} ${verb} ${pick(area, lang)} ${whose}${money(row.amount, row.area, lang)}`;
      }
      const which = label ? ` ${named(label, lang)}` : "";
      return `${name} ${verb} ${pick(area, lang)}${which}${money(row.amount, row.area, lang)}${forPatient(row, lang)}`;
    }
  }
}

const FIELD: Record<string, Words> = {
  status: { en: "Status", ar: "الحالة" },
  paid: { en: "Paid", ar: "مدفوع" },
  amount: { en: "Amount", ar: "المبلغ" },
  cost: { en: "Cost", ar: "التكلفة" },
  price: { en: "Price", ar: "السعر" },
  discount: { en: "Discount", ar: "الخصم" },
  method: { en: "Payment method", ar: "طريقة الدفع" },
  notes: { en: "Notes", ar: "ملاحظات" },
  note: { en: "Note", ar: "ملاحظة" },
  name: { en: "Name", ar: "الاسم" },
  phone: { en: "Phone", ar: "التليفون" },
  date: { en: "Date", ar: "التاريخ" },
  time: { en: "Time", ar: "الوقت" },
  role: { en: "Role", ar: "الدور" },
  permissions: { en: "Permissions", ar: "الصلاحيات" },
  isDentist: { en: "Dentist", ar: "طبيب" },
  teeth: { en: "Teeth", ar: "الأسنان" },
  lines: { en: "Services", ar: "الخدمات" },
  lineStatus: { en: "Service status", ar: "حالة الخدمات" },
  lineDates: { en: "Service dates", ar: "تواريخ الخدمات" },
  lineTeeth: { en: "Service teeth", ar: "أسنان الخدمات" },
  approvalDate: { en: "Approval date", ar: "تاريخ الموافقة" },
  treatedDate: { en: "Treated date", ar: "تاريخ العلاج" },
  dentists: { en: "Dentists", ar: "الأطباء" },
  dentistId: { en: "Dentist", ar: "الطبيب" },
  doctorId: { en: "Dentist", ar: "الطبيب" },
  description: { en: "Description", ar: "الوصف" },
  type: { en: "Type", ar: "النوع" },
  quantity: { en: "Quantity", ar: "الكمية" },
  ownerId: { en: "Owner", ar: "المالك" },
  owner: { en: "Owner", ar: "المالك" },
  approved: { en: "Approved amount", ar: "المبلغ الموافق عليه" },
  payerId: { en: "Insurance company", ar: "شركة التأمين" },
  newPatientFile: { en: "New patient file", ar: "ملف مريض جديد" },
  linkedRecords: { en: "Linked records", ar: "سجلات مرتبطة" },
  reason: { en: "Reason", ar: "السبب" },
  patients: { en: "Patients", ar: "المرضى" },
  sent: { en: "Sent", ar: "اتبعت" },
  sheetMonth: { en: "Sheet month", ar: "شهر الشيت" },
  completedDate: { en: "Finished on", ar: "تاريخ الانتهاء" },
  photosAdded: { en: "Photos added", ar: "صور مضافة" },
  photoRemoved: { en: "Photo removed", ar: "صورة محذوفة" },
  currencyRate: { en: "Currency rate", ar: "سعر العملة" },
  scope: { en: "Access", ar: "الصلاحية" },
  revoked: { en: "Revoked", ar: "اتلغى" },
  keyReplaced: { en: "New key", ar: "مفتاح جديد" },
  instanceId: { en: "Line id", ar: "رقم الخط" },
  phoneNumberId: { en: "Phone number id", ar: "رقم تعريف الخط" },
  wabaId: { en: "Business account id", ar: "رقم الحساب التجاري" },
  permissionsAdded: { en: "Permissions added", ar: "صلاحيات اتضافت" },
  permissionsRemoved: { en: "Permissions removed", ar: "صلاحيات اتشالت" },
  staffId: { en: "Staff file", ar: "ملف الموظف" },
  email: { en: "Email", ar: "الإيميل" },
  recipients: { en: "Recipients", ar: "عدد المستلمين" },
  countedCash: { en: "Counted cash", ar: "النقدية المعدودة" },
  expectedCash: { en: "Expected cash", ar: "النقدية المفروضة" },
  difference: { en: "Difference", ar: "الفرق" },
  enabled: { en: "On", ar: "مفعّل" },
  closingTime: { en: "Closing time", ar: "وقت القفل" },
  kind: { en: "Kind", ar: "النوع" },
  durationMinutes: { en: "Minutes worked", ar: "دقايق الشغل" },
};

/** Stored values the system itself writes, shown in the reader's language. */
const VALUE: Record<string, Words> = {
  treated: { en: "treated", ar: "اتعالج" },
  approved: { en: "approved", ar: "موافق عليها" },
  sent: { en: "sent", ar: "اتبعت" },
  cancelled: { en: "cancelled", ar: "اتلغت" },
  pending: { en: "pending", ar: "في الانتظار" },
  declined: { en: "declined", ar: "اترفض" },
  Completed: { en: "Completed", ar: "خلص" },
  Ongoing: { en: "Ongoing", ar: "شغال" },
  Planned: { en: "Planned", ar: "مخطط" },
  Scheduled: { en: "Scheduled", ar: "محجوز" },
  Confirmed: { en: "Confirmed", ar: "متأكد" },
  Cancelled: { en: "Cancelled", ar: "اتلغى" },
  "No-show": { en: "No-show", ar: "ما جاش" },
  wrongDevice: { en: "a different phone", ar: "موبايل تاني" },
  outside: { en: "outside the clinic", ar: "برا العيادة" },
  location: { en: "no location", ar: "الموقع مش متاح" },
  noLocationSet: { en: "no clinic location set", ar: "موقع العيادة مش متسجّل" },
  noProfile: { en: "no staff file", ar: "مالوش ملف موظف" },
  Cash: { en: "Cash", ar: "كاش" },
  Card: { en: "Card", ar: "كارت" },
  read: { en: "read only", ar: "قراءة بس" },
  full: { en: "full", ar: "كامل" },
  Owner: { en: "Owner", ar: "المالك" },
  Admin: { en: "Admin", ar: "مدير" },
  Dentist: { en: "Dentist", ar: "طبيب" },
  Receptionist: { en: "Receptionist", ar: "استقبال" },
  Assistant: { en: "Assistant", ar: "مساعد" },
};

/** "approvalDate" -> "Approval date" for a field with no listed name. */
function humanField(field: string): string {
  const spaced = field.replace(/[._]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : field;
}

/** A permission id ("access.finance") as the Team page names it. */
const PERMISSION_NAMES: Map<string, Words> = new Map(
  PERMISSIONS_CATALOG.flatMap((g) => g.items.map((i) => [i.id, { en: i.labelEn, ar: i.labelAr }] as [string, Words])),
);
function permissionName(id: string, lang: Lang): string {
  const w = PERMISSION_NAMES.get(id);
  return w ? pick(w, lang) : id;
}

function humanValue(value: unknown, cut: boolean, lang: Lang, permissionField = false): string {
  if (value === null || value === undefined || value === "") return "—";
  if (value === true) return lang === "ar" ? "نعم" : "Yes";
  if (value === false) return lang === "ar" ? "لا" : "No";
  const text = String(value);
  if (VALUE[text]) return pick(VALUE[text], lang);
  if (permissionField) return text.split(", ").map((id) => permissionName(id, lang)).join(lang === "ar" ? "، " : ", ");
  return cut ? `${text}…` : text;
}

export type ChangeLine = { field: string; from: string; to: string };

export function changeLines(row: HistoryRow, lang: Lang): ChangeLine[] {
  return row.changes.map((c) => {
    const field = FIELD[c.field] ? pick(FIELD[c.field], lang) : humanField(c.field);
    if (c.keys) {
      return { field, from: "", to: `${lang === "ar" ? "اتغير" : "changed"}: ${c.keys.join(", ")}` };
    }
    const perms = c.field === "permissions" || c.field === "permissionsAdded" || c.field === "permissionsRemoved";
    return { field, from: humanValue(c.from, !!c.cut, lang, perms), to: humanValue(c.to, !!c.cut, lang, perms) };
  });
}
