/**
 * Single source of truth for assignable permission keys.
 * IDs must match exactly what PermissionGuard / Protect / layout checks expect.
 */

export type PermissionCatalogItem = {
  id: string;
  labelEn: string;
  labelAr: string;
  /** Short tooltip for admins */
  hintEn?: string;
  hintAr?: string;
  /**
   * Held by everyone until an admin switches it off for a person.
   *
   * A permission added after clinics went live cannot simply be "off until ticked": every stored
   * list predates it, so the day it shipped it would take away something each person could do the
   * day before. A default-on permission is the opposite record — nothing is stored while it is on,
   * and switching it off stores a marker (`denyMarker`). No existing account is rewritten.
   */
  defaultOn?: boolean;
};

export type PermissionCatalogGroup = {
  id: string;
  titleEn: string;
  titleAr: string;
  descriptionEn?: string;
  descriptionAr?: string;
  items: PermissionCatalogItem[];
};

export const PERMISSIONS_CATALOG: PermissionCatalogGroup[] = [
  {
    id: "nav_pages",
    titleEn: "Module access (pages)",
    titleAr: "الوصول للصفحات",
    descriptionEn: "Opens the main module. Usually pair with action permissions below.",
    descriptionAr: "يفتح الوحدة الرئيسية. غالباً مع صلاحيات الإجراءات أدناه.",
    items: [
      {
        id: "dashboard.view",
        labelEn: "Dashboard & AI insights",
        labelAr: "الرئيسية ولوحات الذكاء",
        hintEn: "Seeded at signup and required by the AI briefing, operations, and attendance screens.",
        hintAr: "تُمنح عند إنشاء الحساب، ومطلوبة لشاشات الذكاء الاصطناعي (الملخص، التشغيل، الحضور).",
      },
      { id: "access.patients", labelEn: "Patients", labelAr: "المرضى" },
      { id: "access.appointments", labelEn: "Appointments / calendar", labelAr: "المواعيد / التقويم" },
      { id: "access.lab", labelEn: "Lab tracking", labelAr: "متابعة المعامل" },
      { id: "access.finance", labelEn: "Finance / ledger", labelAr: "المالية / السجل" },
      { id: "access.inventory", labelEn: "Inventory", labelAr: "المخزون" },
      {
        id: "access.store",
        labelEn: "Supply store",
        labelAr: "متجر المستلزمات",
        hintEn: "Browse the partner supplier's catalogue. Seeing prices is not the same as spending money — placing an order is the separate permission below.",
        hintAr: "تصفّح كتالوج المورّد. الاطّلاع على الأسعار غير الشراء — إرسال الطلب صلاحية منفصلة بالأسفل.",
      },
      { id: "access.reports", labelEn: "Reports", labelAr: "التقارير" },
      {
        id: "access.marketing",
        labelEn: "Marketing",
        labelAr: "التسويق",
        hintEn: "Only matters for clinics with the Marketing add-on. Admins always see it.",
        hintAr: "تعمل فقط للعيادات المشتركة في إضافة التسويق. المديرون يرونها دائماً.",
      },
      {
        id: "marketing.analysis",
        labelEn: "See marketing analysis",
        labelAr: "عرض تحليل التسويق",
        hintEn: "Money and patient names per ad. Owners and Admins always see it.",
        hintAr: "الفلوس وأسماء المرضى لكل إعلان. المالك والمديرين بيشوفوه دايماً.",
      },
      {
        id: "marketing.ads",
        labelEn: "Ads (media buying)",
        labelAr: "الإعلانات (الميديا باينج)",
        hintEn: "See every ad's cost per booking and set the ads target and caps. Owners and Admins always can.",
        hintAr: "يشوف تكلفة الحجز لكل إعلان ويحدد هدف وحدود الإعلانات. المالك والمديرين دايماً.",
      },
      { id: "access.settings", labelEn: "Settings (full page)", labelAr: "الإعدادات (الصفحة)" },
      {
        id: "access.clinical",
        labelEn: "Clinical chart (inside patient)",
        labelAr: "السجل السريري (داخل المريض)",
        hintEn: "Dentists always see chart by role; this extends access to other roles.",
        hintAr: "أطباء الأسنان يرون السجل حسب الدور؛ هذه الصلاحية تمتد للأدوار الأخرى.",
      },
      {
        id: "access.ortho",
        labelEn: "Orthodontic module",
        labelAr: "وحدة التقويم",
        hintEn: "Dentists always see ortho by role; this extends access to other roles.",
        hintAr: "أطباء الأسنان يرون التقويم حسب الدور؛ هذه الصلاحية تمتد للأدوار الأخرى.",
      },
    ],
  },
  {
    id: "sidebar_misc",
    titleEn: "Navigation extras",
    titleAr: "إضافات القائمة",
    descriptionEn: "Keys used by the sidebar layout (not the same as access.settings).",
    descriptionAr: "مفاتيح تستخدم في شريط الجانب (ليست نفس access.settings).",
    items: [
      {
        id: "settings",
        labelEn: "Settings link (sidebar)",
        labelAr: "رابط الإعدادات (القائمة)",
        hintEn: "Shows the Settings item in the left menu. access.settings still gates the page.",
        hintAr: "يظهر عنصر الإعدادات في القائمة. access.settings ما زالت تتحكم بالصفحة.",
      },
    ],
  },
  {
    id: "patients",
    titleEn: "Patients — actions",
    titleAr: "المرضى — إجراءات",
    items: [
      { id: "patients.add", labelEn: "Add patients", labelAr: "إضافة مرضى" },
      { 
        id: "patients.edit", 
        labelEn: "Edit patients", 
        labelAr: "تعديل المرضى",
        hintEn: "Allows editing of existing patient profile details.",
        hintAr: "يسمح بتعديل بيانات المريض الحالية."
      },
      {
        id: "patients.delete",
        labelEn: "Delete patients",
        labelAr: "حذف مرضى",
        hintEn: "Reserved for delete flows; combine with care.",
        hintAr: "محجوزة لمسارات الحذف؛ استخدم بحذر.",
      },
    ],
  },
  {
    id: "appointments",
    titleEn: "Appointments — actions",
    titleAr: "المواعيد — إجراءات",
    items: [
      { id: "appointments.add", labelEn: "Book / create appointments", labelAr: "حجز / إنشاء مواعيد" },
      {
        id: "appointments.edit",
        labelEn: "Edit / reschedule appointments",
        labelAr: "تعديل / إعادة جدولة المواعيد",
        hintEn: "Allows modifying or rescheduling existing appointments.",
        hintAr: "يسمح بتعديل أو إعادة جدولة المواعيد الحالية."
      },
      {
        id: "appointments.delete",
        labelEn: "Delete appointments",
        labelAr: "حذف مواعيد",
        hintEn: "Reserved for delete flows where enforced.",
        hintAr: "محجوزة حيث يُطبَّق الحذف.",
      },
    ],
  },
  {
    id: "finance",
    titleEn: "Finance — actions",
    titleAr: "المالية — إجراءات",
    items: [
      { id: "finance.add", labelEn: "Add transactions / charges", labelAr: "إضافة معاملات / رسوم" },
      { id: "finance.edit", labelEn: "Edit transactions", labelAr: "تعديل المعاملات" },
      { id: "finance.delete", labelEn: "Delete transactions", labelAr: "حذف المعاملات" },
      {
        // Guards the price-list picker on the booking, visit-money, treatment and treatment-plan
        // screens. With it off the person works from the list the screen picked for them (the
        // patient's usual list, else the branch's own, else the clinic's). Choosing who pays still
        // moves to that company's list: a company patient must be charged the company's prices.
        id: "finance.pricelist",
        labelEn: "Choose a different price list",
        labelAr: "اختيار قائمة أسعار مختلفة",
        hintEn: "On for everyone unless you switch it off. Off: the person uses the price list picked for the branch and cannot change it.",
        hintAr: "شغّالة للكل إلا لو قفلتها. لو مقفولة: الشخص بيشتغل بقائمة أسعار الفرع ومايقدرش يغيّرها.",
        defaultOn: true,
      },
      {
        // "See patient money" for a dentist (W8). Adds only: the patient Money tab read-only in chair
        // mode, lab prices, and the person's own earnings in the phone app's "My month". On for
        // everyone unless switched off (owner, 2026-12-09); it never takes away what a role already sees.
        id: "finance.see",
        labelEn: "See patient money",
        labelAr: "يشوف حسابات المرضى",
        hintEn: "On for everyone unless you switch it off. Patient Money tab (read only), lab prices and own earnings on the phone app.",
        hintAr: "شغّالة للكل إلا لو قفلتها. تبويب الحسابات للمريض (قراءة فقط)، أسعار المعمل، ومستحقاته على تطبيق الموبايل.",
        defaultOn: true,
      },
      {
        // Guards the ortho instalment case actions that move money (Ortho module, part 1).
        // Not default-on: owner/admin already hold everything; others only when ticked.
        id: "ortho.manage",
        labelEn: "Manage ortho cases",
        labelAr: "إدارة حالات التقويم",
        hintEn: "Change plan, move orthodontist, stop, refund, set ortho pay.",
        hintAr: "تغيير الخطة، نقل أخصائي التقويم، الإيقاف، الاسترداد، وتحديد أجر التقويم.",
      },
    ],
  },
  {
    id: "inventory",
    titleEn: "Inventory — actions",
    titleAr: "المخزون — إجراءات",
    items: [
      { id: "inventory.add", labelEn: "Add inventory items", labelAr: "إضافة أصناف" },
      { id: "inventory.edit", labelEn: "Edit inventory", labelAr: "تعديل المخزون" },
      { id: "inventory.delete", labelEn: "Delete inventory", labelAr: "حذف من المخزون" },
    ],
  },
  {
    id: "store",
    titleEn: "Supply store — actions",
    titleAr: "متجر المستلزمات — إجراءات",
    items: [
      {
        id: "store.order",
        labelEn: "Place supply orders",
        labelAr: "إرسال طلبات الشراء",
        // Split from access.store because this one commits the clinic to paying a delivery driver
        // in cash. Plenty of clinics will want the whole team to see what a burr costs and exactly
        // one person able to order a box of them.
        hintEn: "Sends a real order to the supplier, paid cash on delivery. Give this only to whoever is allowed to spend.",
        hintAr: "يرسل طلباً حقيقياً للمورّد بالدفع عند الاستلام. امنحها فقط لمن له حق الصرف.",
      },
    ],
  },
  {
    id: "attendance",
    titleEn: "Attendance",
    titleAr: "الحضور والانصراف",
    items: [
      {
        id: "attendance.admin",
        labelEn: "Attendance admin (team view)",
        labelAr: "إدارة الحضور (عرض الفريق)",
        hintEn: "Same as access.settings in code path for admin tools on attendance page.",
        hintAr: "مسار الكود يسمح أيضاً بـ access.settings لأدوات الإدارة.",
      },
    ],
  },
  {
    id: "clinical",
    titleEn: "Clinical Chart — actions",
    titleAr: "السجل السريري — إجراءات",
    items: [
      {
        id: "clinical.edit",
        labelEn: "Edit clinical notes",
        labelAr: "تعديل السجلات السريرية",
        hintEn: "Allows editing existing clinical notes and procedures.",
        hintAr: "يسمح بتعديل السجلات والإجراءات السريرية الموجودة."
      },
      {
        id: "clinical.delete",
        labelEn: "Delete clinical notes",
        labelAr: "حذف السجلات السريرية",
        hintEn: "Allows deleting existing clinical notes and procedures.",
        hintAr: "يسمح بحذف السجلات والإجراءات السريرية الموجودة."
      }
    ],
  },

  {
    id: "reports_actions",
    titleEn: "Reports — actions",
    titleAr: "التقارير — إجراءات",
    items: [
      {
        id: "reports.export",
        labelEn: "Export / download reports",
        labelAr: "تصدير / تحميل التقارير",
        hintEn: "Allows exporting data to PDF or Excel files.",
        hintAr: "يسمح بتصدير البيانات إلى ملفات PDF أو Excel."
      }
    ],
  },

  {
    id: "insurance_actions",
    titleEn: "Insurance — monthly sheet",
    titleAr: "التأمين — تقفيلة الشهر",
    descriptionEn: "On for everyone unless you switch it off. The person still needs to open the Insurance page.",
    descriptionAr: "شغّالة للكل إلا لو قفلتها. الشخص لازم يكون بيفتح صفحة التأمين أصلاً.",
    items: [
      {
        id: "insurance.edit",
        labelEn: "Change a procedure on the sheet",
        labelAr: "تعديل إجراء في التقفيلة",
        hintEn: "Start and end dates, status, and the month a procedure goes on.",
        hintAr: "تاريخ البداية والنهاية، الحالة، والشهر اللي الإجراء بيطلع فيه.",
        defaultOn: true,
      },
      {
        id: "insurance.send",
        labelEn: "Mark a month sent / not sent",
        labelAr: "تعليم الشهر اتبعت / ماتبعتش",
        hintEn: "Sending a month locks its procedures.",
        hintAr: "لما الشهر يتبعت، إجراءاته بتتقفل.",
        defaultOn: true,
      },
    ],
  }
];

export function getAllPermissionIds(): string[] {
  return PERMISSIONS_CATALOG.flatMap((g) => g.items.map((i) => i.id));
}

/** The permissions everyone holds until one is switched off for them. */
export function getDefaultOnPermissionIds(): string[] {
  return PERMISSIONS_CATALOG.flatMap((g) => g.items.filter((i) => i.defaultOn === true).map((i) => i.id));
}

const DEFAULT_ON = new Set(getDefaultOnPermissionIds());
const DENY_PREFIX = "no:";

/** What a stored list holds when a default-on permission was switched OFF for someone. */
export function denyMarker(id: string): string {
  return `${DENY_PREFIX}${id}`;
}

/** Whether `value` is the off-marker of a default-on permission. */
export function isDenyMarker(value: string): boolean {
  return value.startsWith(DENY_PREFIX) && DEFAULT_ON.has(value.slice(DENY_PREFIX.length));
}

/**
 * Does a stored permission list hold `id`?
 *
 * The one test every door uses for a non-admin (`Protect`, `requireStaffPermission`,
 * `holdsPermission`). An ordinary permission is held when it is in the list. A default-on one is
 * held unless its off-marker is.
 */
export function listHoldsPermission(list: readonly string[] | null | undefined, id: string): boolean {
  const held = Array.isArray(list) ? list : [];
  if (held.includes(id)) return true;
  return DEFAULT_ON.has(id) && !held.includes(denyMarker(id));
}

/** Every catalogue permission a stored list holds, default-on ones included. */
export function effectivePermissions(list: readonly string[] | null | undefined): string[] {
  return getAllPermissionIds().filter((id) => listHoldsPermission(list, id));
}

/** The stored list after switching `id` on or off: default-on permissions trade places with their marker. */
export function withPermission(list: readonly string[] | null | undefined, id: string, on: boolean): string[] {
  const marker = denyMarker(id);
  const rest = (Array.isArray(list) ? list : []).filter((p) => p !== id && p !== marker);
  if (on) return [...rest, id];
  return DEFAULT_ON.has(id) ? [...rest, marker] : rest;
}
