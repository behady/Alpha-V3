// src/lib/tutorials.ts
import type { FeatureKey } from "@/lib/featureCatalog";
/**
 * The lessons the assistant can teach by pointing at the real screen.
 *
 * Each tutorial is a sequence of steps; each step names a `[data-tour="…"]` anchor that exists in
 * the actual UI, and the overlay (components/TutorialOverlay.tsx) draws a pulsing ring on it. The
 * user advances by genuinely clicking the marked element — the tutorial never performs anything
 * itself, it only watches the user do it. Steps that point at a field to type into carry
 * `advanceOn: "next"`, because typing has no single click to observe.
 *
 * Kept as pure data with no client imports so the API route can read it too: the server builds
 * the `start_tutorial` tool's id list from this file, which is what keeps the model's menu and
 * the overlay's abilities from drifting apart.
 *
 * Realities of the DOM these steps point into, learned the hard way and worth keeping in mind:
 *  - The desktop rail and the mobile nav are BOTH always in the DOM (CSS hides one), so the same
 *    `nav-*` value appears on several elements. The overlay picks the visible match by rect.
 *  - Anchors inside modals/forms exist only after the opening click; the overlay polls for them.
 *  - Permission gates can remove an anchor entirely (e.g. patients.add). Navigation steps are
 *    `optional`, so a missing sidebar link skips to the next step, whose `route` navigates
 *    directly; in-page anchors that stay missing show an honest Skip instead of hanging.
 */

export interface TutorialStep {
  /** Route this step lives on. The overlay navigates there when the step begins, if needed. */
  route?: string;
  /** `[data-tour="…"]` value to ring. */
  anchor: string;
  text: { en: string; ar: string };
  /** "click" (default): advances when the anchored element is clicked. "next": shows a button. */
  advanceOn?: "click" | "next";
  /** Auto-skip (not fail) if the anchor cannot be found quickly — for permission-gated steps. */
  optional?: boolean;
  /** Skip this step outright when already on this route — for "open the page" nav steps. */
  skipIfRoute?: string;
}

export interface Tutorial {
  id: string;
  title: { en: string; ar: string };
  /** One line, shown on the widget's lesson menu and given to the model to pick by. */
  description: { en: string; ar: string };
  steps: TutorialStep[];
  /**
   * Who this lesson can actually be completed by.
   *
   * A lesson whose very first ring points at a button the user's role cannot see is worse than
   * no lesson: it starts, hunts, and dies. Both settings lessons became exactly that when the
   * Schedule, Prices and Prescriptions tabs were gated to match firestore.rules. `adminOnly`
   * and `requires` are read by BOTH the widget's menu and the server's start_tutorial tool, so
   * a lesson nobody can finish is never offered and never chosen.
   */
  adminOnly?: boolean;
  requires?: string;
  /** The add-on the screen belongs to. A clinic that has it switched off is not offered the lesson. */
  feature?: FeatureKey;
}

/**
 * The lessons this person can actually complete. Admins pass every role gate; nobody is offered a
 * lesson for an add-on the clinic has switched off (when `hasFeature` is given).
 */
export function tutorialsFor(
  isAdmin: boolean,
  permissions: readonly string[] | undefined,
  hasFeature?: (key: FeatureKey) => boolean,
): Tutorial[] {
  const moduleOn = (t: Tutorial) => !t.feature || !hasFeature || hasFeature(t.feature);
  if (isAdmin) return TUTORIALS.filter(moduleOn);
  return TUTORIALS.filter(
    (t) => moduleOn(t) && !t.adminOnly && (!t.requires || !!permissions?.includes(t.requires)),
  );
}

export const TUTORIALS: Tutorial[] = [
  {
    id: "clinic-profile",
    title: { en: "Put your clinic's name on it", ar: "حط اسم عيادتك عليه" },
    description: {
      en: "Set the clinic's name, logo and contact details — they print on every document. Admins only.",
      ar: "ظبط اسم العيادة والشعار وبيانات التواصل — بيتطبعوا على كل مستند. للمدير فقط.",
    },
    // settings/clinic_info, which firestore.rules restricts to Admins outright.
    adminOnly: true,
    steps: [
      {
        route: "/settings",
        anchor: "settings-tab-clinic",
        text: {
          en: "In Settings, click Clinic details (under Clinic). On a phone, open the sections menu at the top first.",
          ar: "في الإعدادات، اضغط بيانات العيادة (تحت العيادة). على الموبايل افتح قايمة الأقسام اللي فوق الأول.",
        },
      },
      {
        anchor: "clinic-name",
        advanceOn: "next",
        text: {
          en: "Type the clinic's name here. The black card at the top is your letterhead, drawn exactly as it will print — watch it change as you type.",
          ar: "اكتب اسم العيادة هنا. الكارت الأسود اللي فوق هو ورق العيادة زي ما هيتطبع بالظبط — بصّ عليه وانت بتكتب.",
        },
      },
      {
        anchor: "clinic-logo",
        advanceOn: "next",
        text: {
          en: "Pick your logo. It goes on every prescription, invoice and report — and on the sidebar. Skip it for now if you don't have the file to hand.",
          ar: "اختار شعارك. هيظهر على كل روشتة وفاتورة وتقرير — وعلى القايمة الجانبية. لو الملف مش معاك دلوقتي عدّيها.",
        },
      },
      {
        anchor: "clinic-save",
        text: {
          en: "The save bar appears at the bottom the moment you change anything. Press Save — the phone and address you set here are what patients see on their documents.",
          ar: "شريط الحفظ بيظهر تحت أول ما تغيّر أي حاجة. اضغط حفظ — التليفون والعنوان اللي هنا هما اللي المريض بيشوفهم على مستنداته.",
        },
      },
    ],
  },
  {
    id: "invite-team",
    title: { en: "Add a team member", ar: "إضافة عضو للفريق" },
    description: {
      en: "Create a login for a colleague and choose what they're allowed to see. Admins only.",
      ar: "إنشاء حساب لزميل واختيار الصلاحيات اللي يشوفها. للمدير فقط.",
    },
    // Staff creation goes through /api/staff/create, which requires Admin.
    adminOnly: true,
    steps: [
      {
        route: "/settings",
        anchor: "settings-tab-users",
        text: {
          en: "In Settings, click Staff & logins (under Team). On a phone, open the sections menu at the top first.",
          ar: "في الإعدادات، اضغط الموظفون وحساباتهم (تحت الفريق). على الموبايل افتح قايمة الأقسام اللي فوق الأول.",
        },
      },
      {
        anchor: "users-add",
        text: {
          en: "Click Add user to create a login for a colleague.",
          ar: "اضغط إضافة مستخدم عشان تعمل حساب لزميلك.",
        },
      },
      {
        anchor: "user-name",
        advanceOn: "next",
        text: {
          en: "Their name, their email, and a first password — they can change it later. The email is what they sign in with.",
          ar: "اسمه وإيميله وباسورد مبدئي — يقدر يغيّرها بعدين. الإيميل هو اللي بيسجّل بيه الدخول.",
        },
      },
      {
        anchor: "user-role",
        advanceOn: "next",
        text: {
          en: "The role sets what they can reach: a receptionist books and takes money, an assistant works the chair, a dentist owns the clinical record. You can fine-tune each person afterwards from their row.",
          ar: "الدور بيحدد يوصل لإيه: الاستقبال بيحجز ويستلم فلوس، المساعد بيشتغل على الكرسي، الدكتور مسؤول عن الملف الإكلينيكي. وتقدر تظبط كل واحد بالتفصيل بعدين من السطر بتاعه.",
        },
      },
      {
        anchor: "user-save",
        text: {
          en: "Press Create — they can sign in straight away with that email and password.",
          ar: "اضغط إنشاء — يقدر يسجّل دخول على طول بالإيميل والباسورد دول.",
        },
      },
    ],
  },
  {
    id: "lab-order",
    feature: "lab",
    title: { en: "Send a case to the lab", ar: "إرسال شغل للمعمل" },
    description: {
      en: "Raise a lab order for a crown or a denture and track it until it comes back.",
      ar: "عمل أمر معمل لتركيبة أو طقم ومتابعته لحد ما يرجع.",
    },
    requires: "access.lab",
    steps: [
      {
        route: "/lab",
        anchor: "lab-new-order",
        text: {
          en: "This is the Lab board — every case that's left the building. Click New lab order.",
          ar: "دي لوحة المعمل — كل شغل خرج من العيادة. اضغط أمر معمل جديد.",
        },
      },
      {
        anchor: "lab-case-lab",
        advanceOn: "next",
        text: {
          en: "Choose which lab it's going to. If the list is empty, add your labs first under Settings → Dental labs — the lab's turnaround days are what set the due date.",
          ar: "اختار المعمل اللي رايحله. لو القايمة فاضية ضيف معاملك الأول من الإعدادات ← المعامل — أيام التسليم بتاعة المعمل هي اللي بتحدد تاريخ الاستحقاق.",
        },
      },
      {
        anchor: "lab-case-save",
        text: {
          en: "Press Create order. The case gets a code you can write on the bag, and the board tracks it until you mark it arrived.",
          ar: "اضغط إنشاء الأمر. الشغل بياخد كود تكتبه على الشنطة، واللوحة بتتابعه لحد ما تسجّل إنه وصل.",
        },
      },
    ],
  },
  {
    id: "add-patient",
    title: { en: "Add a new patient", ar: "إضافة مريض جديد" },
    description: {
      en: "Create a patient file: open Patients, press New Patient, fill the form, save.",
      ar: "إنشاء ملف مريض: افتح صفحة المرضى، اضغط مريض جديد، املأ البيانات، احفظ.",
    },
    steps: [
      {
        anchor: "nav-patients",
        skipIfRoute: "/patients",
        optional: true,
        text: {
          en: "This is the Patients page — click it to see everyone registered at the clinic.",
          ar: "دي صفحة المرضى — اضغط عليها عشان تشوف كل المسجلين في العيادة.",
        },
      },
      {
        route: "/patients",
        anchor: "patients-add",
        text: {
          en: "Click the New Patient button to open the registration form.",
          ar: "اضغط زرار مريض جديد عشان تفتح استمارة التسجيل.",
        },
      },
      {
        anchor: "new-patient-name",
        advanceOn: "next",
        text: {
          en: "Type the patient's full name here, and their phone number below it. Name and phone are the two required fields.",
          ar: "اكتب اسم المريض بالكامل هنا، ورقم تليفونه تحته. الاسم والتليفون هما المطلوبان.",
        },
      },
      {
        anchor: "new-patient-save",
        text: {
          en: "Press Create Patient File — and that's it, the patient is saved.",
          ar: "اضغط إنشاء ملف المريض — وخلاص، المريض اتسجل.",
        },
      },
    ],
  },
  {
    id: "book-appointment",
    title: { en: "Book an appointment", ar: "حجز موعد" },
    description: {
      en: "Book a visit: open Appointments, press Add Appointment, pick patient, dentist and time, confirm.",
      ar: "حجز زيارة: افتح المواعيد، اضغط إضافة موعد، اختار المريض والدكتور والوقت، أكّد.",
    },
    steps: [
      {
        anchor: "nav-appointments",
        skipIfRoute: "/appointments",
        optional: true,
        text: {
          en: "This opens the calendar — the clinic's schedule lives here. Click it.",
          ar: "ده بيفتح جدول المواعيد — جدول العيادة كله هنا. اضغط عليه.",
        },
      },
      {
        route: "/appointments",
        anchor: "appointment-add",
        text: {
          en: "Press here to start a new booking. (Tip: on a computer, clicking any empty slot in the calendar books that exact time.)",
          ar: "اضغط هنا عشان تبدأ حجز جديد. (معلومة: على الكمبيوتر، لو ضغطت على أي خانة فاضية في الجدول بيتحجز الوقت ده على طول.)",
        },
      },
      {
        anchor: "booking-patient",
        advanceOn: "next",
        text: {
          en: "Search for the patient here by name or phone, then pick them from the list.",
          ar: "دوّر على المريض هنا بالاسم أو التليفون، وبعدين اختاره من القايمة.",
        },
      },
      {
        anchor: "booking-doctor",
        advanceOn: "next",
        text: {
          en: "Choose which dentist will see them, and set the date and time next to it.",
          ar: "اختار الدكتور اللي هيكشف، وظبط التاريخ والوقت اللي جنبه.",
        },
      },
      {
        anchor: "booking-confirm",
        text: {
          en: "Press Confirm booking. The button stays grey until patient, dentist, date and time are all set.",
          ar: "اضغط تأكيد الحجز. الزرار هيفضل رمادي لحد ما المريض والدكتور والتاريخ والوقت يتظبطوا كلهم.",
        },
      },
    ],
  },
  {
    id: "record-payment",
    title: { en: "Record a payment", ar: "تسجيل دفعة" },
    description: {
      en: "Take money from a patient: open their file, go to the Finance tab, press Add Payment, enter the amount, confirm.",
      ar: "استلام فلوس من مريض: افتح ملفه، ادخل على تبويب المالية، اضغط إضافة دفعة، اكتب المبلغ، أكّد.",
    },
    steps: [
      {
        anchor: "nav-patients",
        skipIfRoute: "/patients",
        optional: true,
        text: {
          en: "Payments live inside the patient's own file. Click Patients first.",
          ar: "الدفعات بتتسجل جوّه ملف المريض نفسه. اضغط المرضى الأول.",
        },
      },
      {
        route: "/patients",
        anchor: "patient-row",
        text: {
          // "In the list", not "their card": the desktop directory is a table now and the cards
          // only survive on a phone. The ring lands on whichever of the two is on screen.
          en: "Click a patient in the list to open their file. (For this lesson, any patient works.)",
          ar: "اضغط على أي مريض في القايمة عشان تفتح ملفه. (للدرس ده أي مريض ينفع.)",
        },
      },
      {
        anchor: "patient-tab-finance",
        text: {
          en: "This is the Finance tab — everything they owe and everything they've paid. Click it.",
          ar: "ده تبويب المالية — كل اللي عليه وكل اللي دفعه. اضغط عليه.",
        },
      },
      {
        anchor: "finance-add-payment",
        text: {
          en: "Click Add Payment to open the payment form.",
          ar: "اضغط إضافة دفعة عشان تفتح استمارة الدفع.",
        },
      },
      {
        anchor: "finance-pay-amount",
        advanceOn: "next",
        text: {
          en: "Type the amount received. Linking it to a procedure above fills the remaining balance for you.",
          ar: "اكتب المبلغ المستلم. لو ربطته بإجراء من فوق، المتبقي بيتكتب لوحده.",
        },
      },
      {
        anchor: "finance-pay-confirm",
        text: {
          en: "Press Confirm — the payment lands in the patient's ledger and the clinic's finance page together.",
          ar: "اضغط تأكيد — الدفعة بتتسجل في حساب المريض وفي مالية العيادة مع بعض.",
        },
      },
    ],
  },
  {
    id: "add-inventory-item",
    feature: "inventory",
    title: { en: "Add an inventory item", ar: "إضافة صنف للمخزون" },
    description: {
      en: "Put a new item in the cupboard: open its drawer, press Add an item here, pick it.",
      ar: "تسجيل صنف جديد في الدولاب: افتح الدرج بتاعه، اضغط ضيف صنف هنا، واختاره.",
    },
    // «ضيف صنف هنا» shows only to an admin or someone with inventory.add, and the stock route's add-item needs it;
    // the welcome journey's "Put your stock in" mission that opens this lesson uses the same gate.
    requires: "inventory.add",
    steps: [
      {
        route: "/inventory",
        anchor: "stock-drawer",
        text: {
          en: "Tap the drawer or shelf this item lives in.",
          ar: "اضغط على الدرج أو الرف اللي الصنف ده بيتحط فيه.",
        },
      },
      {
        anchor: "stock-add-item",
        text: {
          en: "Press Add an item here, at the bottom of the drawer's list.",
          ar: "اضغط ضيف صنف هنا، في آخر قايمة الدرج.",
        },
      },
      {
        anchor: "stock-add-form",
        advanceOn: "next",
        text: {
          en: "Search for the item and tap it. It joins this drawer. Not in the list? Choose My own item and type its name.",
          ar: "دوّر على الصنف واضغط عليه، هيتضاف للدرج ده. مش موجود؟ اختار صنف من عندي واكتب اسمه.",
        },
      },
    ],
  },
  {
    id: "find-patient",
    title: { en: "Find a patient fast", ar: "الوصول لمريض بسرعة" },
    description: {
      en: "Search the patient directory by name or phone number.",
      ar: "البحث في سجل المرضى بالاسم أو رقم التليفون.",
    },
    // The Patients page it opens is guarded by access.patients, as is the welcome journey's "Find anyone in two
    // seconds" mission that opens this lesson.
    requires: "access.patients",
    steps: [
      {
        anchor: "nav-patients",
        skipIfRoute: "/patients",
        optional: true,
        text: {
          en: "Click Patients to open the directory.",
          ar: "اضغط المرضى عشان تفتح السجل.",
        },
      },
      {
        route: "/patients",
        anchor: "patients-search",
        advanceOn: "next",
        text: {
          en: "Type a name or any part of a phone number here — the list filters as you type. Clicking a card opens that patient's full file.",
          ar: "اكتب اسم أو أي جزء من رقم تليفون هنا — القايمة بتتصفّى وأنت بتكتب. والضغط على أي كارت بيفتح ملف المريض كامل.",
        },
      },
    ],
  },
  {
    id: "record-treatment",
    title: { en: "Record a treatment", ar: "تسجيل علاج (إجراء)" },
    description: {
      en: "Log a procedure on a patient's clinical file — this also posts its charge to their balance.",
      ar: "تسجيل إجراء في الملف الإكلينيكي للمريض — وده كمان بيسجّل تكلفته على حسابه.",
    },
    // The "Add New Procedure" button it points at shows only with clinical.edit (and the Clinical tab with
    // access.clinical; every role holding one holds both by default). Reception sees neither.
    requires: "clinical.edit",
    steps: [
      {
        anchor: "nav-patients",
        skipIfRoute: "/patients",
        optional: true,
        text: {
          en: "Treatments are recorded inside the patient's file. Click Patients first.",
          ar: "العلاج بيتسجل جوّه ملف المريض. اضغط المرضى الأول.",
        },
      },
      {
        route: "/patients",
        anchor: "patient-row",
        text: {
          en: "Open the patient's file — click their row in the list.",
          ar: "افتح ملف المريض — اضغط على اسمه في القايمة.",
        },
      },
      {
        anchor: "patient-tab-clinical",
        optional: true,
        text: {
          en: "This is the Clinical tab — the patient's dental history. It's usually already open; click it if not.",
          ar: "ده التبويب الإكلينيكي — تاريخ أسنان المريض. غالباً بيكون مفتوح؛ لو مش مفتوح اضغطه.",
        },
      },
      {
        anchor: "clinical-add-procedure",
        text: {
          en: "Click Add New Procedure. On a computer this brings you to the treatment form (you can tap teeth on the chart first); on a phone it opens the editor.",
          ar: "اضغط إضافة إجراء جديد. على الكمبيوتر هيوصلك لاستمارة العلاج (وممكن تختار الأسنان من الرسمة الأول)؛ على الموبايل هيفتح المحرر.",
        },
      },
      {
        anchor: "clinical-procedure-name",
        advanceOn: "next",
        text: {
          en: "Type or pick the treatment here. Choosing one from the price list fills the cost automatically — that's what keeps the balance right and the reports countable.",
          ar: "اكتب أو اختار العلاج هنا. لو اخترته من قايمة الأسعار التكلفة بتتكتب لوحدها — وده اللي بيخلي الحساب مظبوط والتقارير تعرف تعدّ.",
        },
      },
      {
        anchor: "clinical-save",
        text: {
          en: "Press Log Procedure — the note and its charge are saved together, and the entry appears in the timeline.",
          ar: "اضغط تسجيل الإجراء — الملاحظة وتكلفتها بيتسجلوا مع بعض، والإجراء بيظهر في السجل.",
        },
      },
    ],
  },
  {
    id: "write-prescription",
    title: { en: "Write a prescription", ar: "كتابة روشتة" },
    description: {
      en: "Open the prescription studio from a patient's file, add medicines, save and print.",
      ar: "فتح استوديو الروشتة من ملف المريض، إضافة الأدوية، الحفظ والطباعة.",
    },
    // The prescription studio its "Write New Prescription" button opens is guarded by clinical.edit (so are the
    // rules for saving one and the PDF routes), as is the welcome journey's "Write a prescription" mission.
    requires: "clinical.edit",
    steps: [
      {
        anchor: "nav-patients",
        skipIfRoute: "/patients",
        optional: true,
        text: {
          en: "A prescription starts from the patient's file. Click Patients.",
          ar: "الروشتة بتبدأ من ملف المريض. اضغط المرضى.",
        },
      },
      {
        route: "/patients",
        anchor: "patient-row",
        text: {
          en: "Open the patient's file — click their row in the list.",
          ar: "افتح ملف المريض — اضغط على اسمه في القايمة.",
        },
      },
      {
        anchor: "patient-tab-prescriptions",
        text: {
          en: "Open the Prescriptions tab.",
          ar: "افتح تاب الروشتات.",
        },
      },
      {
        anchor: "rx-open",
        text: {
          en: "Click Write New Prescription — it opens the Prescription Studio.",
          ar: "اضغط كتابة روشتة جديدة — هيفتح استوديو الروشتة.",
        },
      },
      {
        anchor: "rx-drug-name",
        advanceOn: "next",
        text: {
          en: "Type the medicine's name here (and the dose next to it). Or pick a saved one from the dropdown above — it fills these fields for you.",
          ar: "اكتب اسم الدوا هنا (والجرعة اللي جنبه). أو اختار دوا محفوظ من القايمة اللي فوق — بيملى الخانات لوحده.",
        },
      },
      {
        anchor: "rx-add-drug",
        text: {
          en: "Click Add to Prescription — the medicine lands on the printable preview. Repeat for each medicine.",
          ar: "اضغط أضِف للروشتة — الدوا هيظهر في المعاينة اللي بتتطبع. كرر لكل دوا.",
        },
      },
      {
        anchor: "rx-save",
        text: {
          en: "Press Save to keep it in the patient's history. Printing alone does NOT save — save first, then print.",
          ar: "اضغط حفظ عشان تتسجل في تاريخ المريض. الطباعة لوحدها مش بتحفظ — احفظ الأول وبعدين اطبع.",
        },
      },
    ],
  },
  {
    id: "add-expense",
    title: { en: "Record a clinic expense", ar: "تسجيل مصروف للعيادة" },
    description: {
      en: "Log money the clinic spent (rent, supplies, a bill) so the finance page shows true profit.",
      ar: "تسجيل فلوس صرفتها العيادة (إيجار، خامات، فاتورة) عشان صفحة المالية تطلع الربح الحقيقي.",
    },
    // The Manual entry button it points at needs finance.add, as does the welcome journey's "Record what you
    // spend" mission that opens this lesson.
    requires: "finance.add",
    steps: [
      {
        route: "/finance",
        anchor: "finance-expense-btn",
        text: {
          en: "This is the Finance page. Click the green Manual entry button (just a + on phones) to record money in or out.",
          ar: "دي صفحة المالية. اضغط الزرار الأخضر إدخال يدوي (علامة + على الموبايل) عشان تسجل فلوس داخلة أو خارجة.",
        },
      },
      {
        anchor: "finance-type-expense",
        text: {
          en: "Make sure Expense is selected — this tab decides whether the money counts as spending or income.",
          ar: "اتأكد إن مصروف هي المختارة — التبويب ده بيحدد الفلوس دي تتحسب صرف ولا دخل.",
        },
      },
      {
        anchor: "finance-expense-desc",
        advanceOn: "next",
        text: {
          en: "Describe what the money was spent on, and type the amount next to it. The date is already today's.",
          ar: "اكتب الفلوس اتصرفت على إيه، والمبلغ في الخانة اللي جنبه. التاريخ متسجل النهارده تلقائياً.",
        },
      },
      {
        anchor: "finance-expense-save",
        text: {
          en: "Press Save — the expense joins the ledger and the profit figures update.",
          ar: "اضغط حفظ — المصروف هيتسجل في الدفتر وأرقام الربح هتتحدث.",
        },
      },
    ],
  },
  {
    id: "handle-lead",
    title: { en: "Handle a new inquiry (lead)", ar: "التعامل مع استفسار جديد (عميل محتمل)" },
    description: {
      en: "Save a person who asked about the clinic as a lead, and track them until they become a patient.",
      ar: "تسجيل حد سأل عن العيادة كعميل محتمل، ومتابعته لحد ما يبقى مريض.",
    },
    steps: [
      {
        route: "/leads",
        anchor: "leads-add",
        text: {
          en: "This is the Leads page — everyone who asked but hasn't booked yet. Click Add lead to save a new inquiry.",
          ar: "دي صفحة العملاء المحتملين — كل اللي سألوا ولسه محجزوش. اضغط إضافة عميل عشان تسجل استفسار جديد.",
        },
      },
      {
        anchor: "leads-name",
        advanceOn: "next",
        text: {
          en: "Type their name and phone number — that's all a lead needs to start.",
          ar: "اكتب الاسم ورقم التليفون — ده كل اللي العميل المحتمل محتاجه في الأول.",
        },
      },
      {
        anchor: "leads-save",
        text: {
          en: "Press Save — the lead appears as a card with a timer showing how long they've been waiting for a reply.",
          ar: "اضغط حفظ — العميل هيظهر ككارت وعليه عدّاد بيقول مستني رد بقاله قد إيه.",
        },
      },
      {
        anchor: "leads-stage",
        advanceOn: "next",
        text: {
          en: "This dropdown tracks the lead's stage — new, contacted, booked… When they decide to come, the teal person button on the card turns them into a real patient file in one tap.",
          ar: "القايمة دي بتتابع مرحلة العميل — جديد، تم التواصل، حجز… ولما يقرر ييجي، زرار الشخص التركوازي على الكارت بيحوّله لملف مريض حقيقي بضغطة واحدة.",
        },
      },
    ],
  },
  {
    id: "set-working-hours",
    title: { en: "Set the clinic's working hours", ar: "ضبط مواعيد عمل العيادة" },
    description: {
      en: "Tell the system when the clinic opens, closes and rests — the assistant's slot suggestions depend on this. Admins only.",
      ar: "عرّف النظام العيادة بتفتح وتقفل امتى وأجازتها امتى — اقتراحات المواعيد بتعتمد على ده. للمدير فقط.",
    },
    // Saved into the settings collection, which firestore.rules restricts to Admins outright.
    adminOnly: true,
    steps: [
      {
        route: "/settings",
        anchor: "settings-tab-schedule",
        text: {
          en: "In Settings, click Working hours (under Booking & patients). On a phone, open the sections menu at the top first — the ring will find it.",
          ar: "في الإعدادات، اضغط ساعات العمل (تحت الحجز والمرضى). على الموبايل افتح قايمة الأقسام اللي فوق الأول — الدايرة هتلاقيه.",
        },
      },
      {
        anchor: "schedule-open-time",
        advanceOn: "next",
        text: {
          en: "Set the opening time here, and the closing time next to it.",
          ar: "ظبط معاد الفتح هنا، ومعاد القفل في الخانة اللي جنبه.",
        },
      },
      {
        anchor: "schedule-slot-duration",
        advanceOn: "next",
        text: {
          en: "Pick the appointment slot length — this is the grid the calendar and the assistant's suggestions use.",
          ar: "اختار مدة الموعد — دي الشبكة اللي التقويم واقتراحات المساعد بيمشوا عليها.",
        },
      },
      {
        anchor: "schedule-days-off",
        advanceOn: "next",
        text: {
          en: "Tap the days the clinic is closed — they turn yellow. The assistant will never suggest times on these days.",
          ar: "اضغط على أيام الأجازة — بتتلون أصفر. المساعد عمره ما هيقترح مواعيد في الأيام دي.",
        },
      },
      {
        anchor: "schedule-save",
        text: {
          en: "Press Save Schedule. Until this is saved, availability answers are partly guessed — the assistant even says so.",
          ar: "اضغط حفظ الجدول. من غير الحفظ ده، إجابات المواعيد المتاحة بتبقى تخمين جزئي — والمساعد نفسه بيقول كده.",
        },
      },
    ],
  },
  {
    id: "update-prices",
    title: { en: "Update the price list", ar: "تحديث قائمة الأسعار" },
    description: {
      en: "Add or change a treatment's price in Settings → Treatments & prices — the catalog every charge and the assistant's answers draw from. Admins only.",
      ar: "إضافة أو تعديل سعر علاج من الإعدادات → العلاجات والأسعار — الكتالوج اللي كل الحسابات وإجابات المساعد بتعتمد عليه. للمدير فقط.",
    },
    /**
     * Admin, not `access.settings`.
     *
     * This lesson used to carry `requires: "access.settings"` because that is what the Prices tab
     * was once gated on. It is not any more: the settings registry lists `services` as ADMIN for
     * both view and edit, and the note there explains why — all three things that screen writes
     * (`services`, `settings/price_lists`, `settings/discounts`) are Admin-only in
     * firestore.rules, so a non-admin holding `access.settings` was being offered a walkthrough
     * whose very first ring points at a tab their role does not render. Exactly the failure
     * `adminOnly` was added to prevent, on the lesson that documents the gate.
     */
    adminOnly: true,
    steps: [
      {
        route: "/settings",
        anchor: "settings-tab-prices",
        text: {
          en: "In Settings, click Treatments & prices — the whole price list lives here. On a phone, open the sections menu at the top first.",
          ar: "في الإعدادات، اضغط العلاجات والأسعار — قائمة الأسعار كلها هنا. على الموبايل افتح قايمة الأقسام اللي فوق الأول.",
        },
      },
      {
        anchor: "price-add-service",
        text: {
          en: "Click Add Treatment to put a new service on the list. (To change an existing price, type it straight into its cell and press Save — this lesson adds a new one.)",
          ar: "اضغط إضافة علاج عشان تضيف خدمة جديدة للقايمة. (لتعديل سعر موجود، اكتبه في الخانة بتاعته ودوس حفظ — الدرس ده بيضيف خدمة جديدة.)",
        },
      },
      {
        anchor: "price-service-name",
        advanceOn: "next",
        text: {
          en: "Type the treatment's name here and its price below. Picking the right category helps the reports count it properly.",
          ar: "اكتب اسم العلاج هنا وسعره تحته. اختيار التصنيف الصح بيخلي التقارير تعدّه صح.",
        },
      },
      {
        anchor: "price-service-save",
        text: {
          en: "Press Save — from now on, choosing this treatment in a clinical note fills its price automatically.",
          ar: "اضغط حفظ — من دلوقتي، لما تختار العلاج ده في ملاحظة إكلينيكية سعره هيتكتب لوحده.",
        },
      },
      {
        anchor: "price-lists-tab",
        optional: true,
        text: {
          en: "One more thing: the tabs along the top. Each tab is a price list — clinic prices first, then each company. A second list is how the same treatments get charged at a different rate — insurance, or another branch.",
          ar: "حاجة كمان: التابات اللي فوق. كل تاب قائمة أسعار — أسعار العيادة الأول، وبعدها كل شركة. القائمة التانية هي اللي بتخلي نفس العلاجات تتحاسب بسعر مختلف — تأمين، أو فرع تاني.",
        },
      },
      {
        anchor: "price-new-list",
        advanceOn: "next",
        optional: true,
        text: {
          en: "+ New list, at the end of the tabs, creates one with its own price for every treatment. Start it as a copy of a list you already have and change only what differs.",
          ar: "زرار + قائمة جديدة، في آخر التابات، بيعمل قائمة بسعرها الخاص لكل علاج. ابدأها كنسخة من قائمة موجودة وعدّل اللي مختلف بس.",
        },
      },
    ],
  },
  {
    id: "explore-reports",
    title: { en: "Read the reports", ar: "قراءة التقارير" },
    description: {
      en: "Open the Reports Center, pick a report type and a date range, and export a PDF.",
      ar: "فتح مركز التقارير، اختيار نوع التقرير والفترة، وتصدير PDF.",
    },
    steps: [
      {
        anchor: "nav-reports",
        skipIfRoute: "/reports",
        optional: true,
        text: {
          en: "Click Reports to open the Reports Center.",
          ar: "اضغط التقارير عشان تفتح مركز التقارير.",
        },
      },
      {
        route: "/reports",
        anchor: "reports-tabs",
        advanceOn: "next",
        text: {
          en: "Five reports live here — services, dentist performance, patient sources, leads, and the clinic overview. Service Analysis is already open below.",
          ar: "هنا خمس تقارير — الخدمات، أداء الأطباء، مصادر المرضى، العملاء المحتملين، ونظرة عامة على العيادة. تحليل الخدمات مفتوح تحت أهو.",
        },
      },
      {
        anchor: "reports-date-start",
        advanceOn: "next",
        text: {
          en: "Set the From and To dates here — the numbers reload by themselves the moment you change either.",
          ar: "ظبط تاريخ البداية والنهاية هنا — الأرقام بتتحدث لوحدها أول ما تغيّر أي تاريخ.",
        },
      },
      {
        anchor: "reports-export-pdf",
        optional: true,
        text: {
          en: "Click PDF to export the report you're looking at — each report has its own export buttons.",
          ar: "اضغط PDF عشان تصدّر التقرير اللي قدامك — كل تقرير ليه أزرار تصدير خاصة بيه.",
        },
      },
    ],
  },
];

/** Quick lookup used by the widget menu and the server's id validation. */
export const TUTORIAL_IDS = TUTORIALS.map((t) => t.id);
