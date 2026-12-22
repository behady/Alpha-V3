"use client";

import { setBridgeLanguage } from "@/lib/confirmBridge";
import React, { createContext, useContext, useState, useEffect } from 'react';
import { pickStartupLanguage } from "@/lib/startupLanguage";

type Language = 'en' | 'ar';

const translations = {
  en: {
    // --- NAVIGATION ---
    dashboard: "Dashboard",
    leads: "Leads",
    marketing: "Marketing",
    messages: "Messages",
    patients: "Patients",
    appointments: "Appointments",
    lab: "Lab Tracking",
    insurance: "Insurance",
    ortho: "Orthodontics",
    inventory: "Inventory",
    // Sits beside Inventory on purpose: one screen says what you have left, the next says where
    // to get more. Only appears when a partner shop is actually connected.
    store: "Supply Store",
    finance: "Finance",
    paymentRecovery: "Collect Dues",
    // The rail item for /ai. `briefing`, `messages` and `attendanceAi` below it are still used —
    // they name the three tabs of that page, which is all they label now.
    intelligence: "Intelligence",
    chats: "WhatsApp",
    calls: "Notes",
    briefing: "Briefing",
    revenueRecovery: "Recovery",
    reactivation: "Reactivation",
    operations: "Recalls",
    // Two different screens used to read "Attendance" in the rail, because `attendance` had no
    // label here at all and fell back to its own key. They mean opposite things: this one is the
    // patient side (who turned up for their appointment), `attendance` is the staff time clock.
    // The keys themselves are load-bearing — permissions and Firestore rules are written against
    // them — so only the words a human reads changed.
    attendanceAi: "Patient No-Shows",
    attendance: "Time Clock",
    team: "Team",
    reports: "Reports",
    settings: "Settings",
    admin: "Admin Account",
    logout: "Logout",
    changeLang: "Change Language",
    
    // --- COMMON ---
    From: "From",
    To: "To",
    save: "Save",
    cancel: "Cancel",
    delete: "Delete",
    edit: "Edit",
    search: "Search",
    syncing: "Syncing...",
    loading: "Loading...",
    noData: "No data found",
    all: "All",
    
    // --- DASHBOARD ---
    goodMorning: "Good Morning",
    dailyBriefing: "Here is what’s happening in your clinic today.",
    patientsScheduled: "Appointments Scheduled",
    revenueCollected: "EGP Revenue Collected",
    lowStockItems: "Low Stock Items",
    today: "Today",
    thisMonth: "This Month",
    actionNeeded: "Action Needed",
    todaysSchedule: "Today's Schedule",
    viewCalendar: "View Calendar",
    noApptsToday: "No appointments today",
    enjoyTime: "Enjoy your free time!",
    timeLabel: "Time",
    consultation: "Consultation",
    inventoryWarnings: "Inventory Warnings",
    stockHealthy: "Stock levels are healthy!",
    onlyLeft: "Only",
    left: "left",
    order: "Order",
    viewMore: "View more items...",
    quickActions: "Quick Actions",
    addPatient: "Add Patient",
    bookVisit: "Book Visit",
    checkStock: "Check Stock",
    recordPay: "Record Pay",

    // --- APPOINTMENTS ---
    apptTitle: "Appointments",
    newAppt: "New Appt",
    noAppts: "No appointments",
    deleteApptConfirm: "Delete this appointment?",
    updateError: "Failed to update details.",
    moveError: "Failed to move appointment",
    statusScheduled: "Scheduled",
    statusConfirmed: "Confirmed",
    statusCheckedIn: "Checked In",
    statusInChair: "In Chair",
    statusCompleted: "Completed",
    statusCancelled: "Cancelled",

    // --- FINANCE ---
    newTransaction: "New Transaction",
    totalIncome: "Total Income",
    expenses: "Expenses",
    netProfit: "Net Profit",
    totalPay: "Total Pay",
    transactions: "Transactions",
    description: "Description",
    category: "Category",
    method: "Method",
    commValue: "Comm Value",
    saveFailed: "Save Failed: ",
    deleteConfirm: "Delete this record?",
    deleteSuccess: "Moved to Recently Deleted",

    // --- SETTINGS ---
    settingsTitle: "Clinic Settings",
    settingsSubtitle: "Manage your team, pricing, and app appearance.",
    tabTeam: "Team",
    tabPrices: "Prices",
    tabTheme: "Theme",
    addMember: "Add Member",
    fullName: "Full Name",
    role: "Role",
    dentist: "Dentist",
    assistant: "Assistant",
    receptionist: "Receptionist",
    commission: "Commission %",
    salary: "Base Salary",
    saveMember: "Save Member",
    addTreatment: "Add Treatment",
    treatmentName: "Treatment Name",
    priceClient: "Price (Client)",
    labCost: "Lab Cost (Deduct)",
    addToList: "Add to List",
    appTheme: "App Theme",
    chooseTheme: "Choose a dominant color for your dashboard.",
    labFeeDeducted: "Lab Fee Deducted",

    // --- INVENTORY ---
    invTitle: "Inventory Manager",
    invSubtitle: "Track stock levels, set alerts, and export reports.",
    btnReports: "Reports",
    btnCategories: "Categories",
    exportHistory: "Export History (CSV)",
    printStock: "Print Stock List",
    downloadCsv: "Download CSV",
    print: "Print",
    manageCats: "Manage Categories",
    newCatPlace: "New Category Name...",
    addItem: "Add Material",
    editItem: "Edit Material",
    productName: "Product Name",
    stockCount: "Stock Count",
    lowAlert: "Low Alert",
    priceUnit: "Price (Unit)",
    unit: "Unit",
    updateMaterial: "Update Material",
    addMaterial: "Add to Inventory",
    totalValue: "Total Value",
    searchInv: "Search inventory...",
    invReportTitle: "INVENTORY REPORT",
    noItems: "Inventory is empty. Add categories and materials to get started.",
    status: "Status",

    // --- REPORTS ---
    reportsTitle: "Reports Center",
    reportsSubtitle: "Advanced analytics and printable tables.",
    reportType: "Report Type",
    repRevenue: "💰 Revenue Analysis",
    repPayroll: "💸 Staff Payroll",
    repReferrals: "📣 Referral Sources",
    repDoctors: "👨‍⚕️ Doctor Production",
    repTreatments: "🦷 Top Procedures",
    repStock: "📦 Inventory Value",
    repLab: "🧪 Lab Expenses",
    totalSalaries: "Total Salaries Due",
    newPatients: "New Patients",
    totalProduction: "Total Production",
    proceduresDone: "Procedures Done",
    estLabExp: "Est. Lab Expenses",
    printTable: "Print Table",
    staffMember: "Staff Member",
    grandTotal: "Grand Total",
    percentage: "Percentage",

    // --- PATIENT PROFILE ---
    tabInfo: "Patient Info",
    tabFinance: "Finance",
    clinicalChart: "Clinical Chart", // Added
    medicalAlert: "Medical Alert",
    writeRx: "Write Rx",
    patientProfile: "Patient Profile",
    teethChart: "Teeth Chart",
    saveChart: "Save Chart",
    chartSaved: "Chart saved successfully",
    noneReported: "None reported",
    none: "None",
    systemicDiseases: "Systemic Diseases",
    medicalHistory: "Medical History",
    allergies: "Allergies",
    editProfile: "Edit Profile",
    updateProfile: "Update Profile",
    updateSuccess: "Profile updated!",
    referralSource: "Referral Source",
    walkIn: "Walk-in",
    friendFamily: "Friend / Family",
    otherDoctor: "Other Doctor",
    male: "Male",
    female: "Female",
    age: "Age",
    yearSymbol: "Years",
    gender: "Gender",
    referral: "Referral",
    // Edit-details dialog on the patient file.
    firstName: "First name",
    lastName: "Last name",
    statusActive: "Active",
    statusArchived: "Archived",
    selectPlaceholder: "Select…",
    editProfileSubtitle: "Update the patient's details and history.",
    phone: "Phone",
    address: "Address",
    saveError: "Error saving chart",
    patientNotFound: "Patient record not found",

    // --- NEW PATIENT MODAL ---
    newPatientAutoFile: "Auto-generating File ID",
    patientName: "Name",
    patientBirthDate: "Birth date",
    patientNamePlaceholder: "Patient name",
    patientPhonePlaceholder: "e.g. 1001234567",
    patientAddressPlaceholder: "City, area",
    selectReferralSource: "Select source…",
    socialMedia: "Social Media",
    createPatientFile: "Create profile",

    // --- CLINICAL ---
    statusPlanned: "Planned",
    statusStarted: "Started",
    statusFinished: "Finished",
    selectedTooth: "Selected Tooth",
    generalNote: "General Note",
    saving: "Saving...",
    allSaved: "All Saved",

    // --- PATIENT MESSAGING (patient profile: opt-out card + communication log) ---
    // These were referenced by the patient page with English fallbacks written after `||`, but
    // `t()` returns the key itself when it finds nothing, so the fallback was unreachable and the
    // screen printed "whatsappOptOutLabel" at staff all day.
    whatsappOptOutHint: "Turn off automated appointment messages from the clinic (reminders and booking alerts).",
    // The switch is ON (green) while messages are being sent, so the label names the thing that
    // is on — "Opt-out of…" beside a green switch read as "opted out".
    whatsappOptOutLabel: "Automated WhatsApp messages",
    whatsappOptOutStatusOn: "Status: eligible for automation",
    whatsappOptOutStatusOff: "Status: opted out",
    whatsappOptOutOn: "Patient will not receive automated WhatsApp messages.",
    whatsappOptOutOff: "Patient can receive automated WhatsApp messages again.",
    whatsappCommLog: "WhatsApp communication log",
    whatsappNoLogs: "No automated WhatsApp messages logged for this patient yet.",
    entries: "entries",
    date: "Date",
    type: "Type",
    message: "Snippet",
    sent: "Sent",
    failed: "Failed",
    // A queued or ready message has not failed — it is waiting for someone to press send. The log
    // used to paint both red and call them "Failed", which reads as "the clinic never reached this
    // patient" when in fact the message is sitting in the send list, intact.
    queued: "In send list",
    readyToSend: "Ready to send",
    received: "Received",
    generalConsultation: "General consultation",
    reasonForVisit: "Reason for visit",
  
    // --- Attendance & payroll -------------------------------------------
    attDeviceBlocked: "Device Blocked",
    attDeviceBlockedHint: "This phone is not your registered clock-in device. Ask an admin to unlink your device in Team → Settings, then clock in again here.",
    attShiftInProgress: "Shift in progress",
    attReadyToWork: "Ready to work?",
    attClockOutHint: "Clock out when you leave — you have to be at the clinic (GPS).",
    attClockInHint: "You have to be inside the clinic to clock in.",
    attDeviceChanged: "The device link changed on this browser — you can still clock out. Ask an admin to unlink your device before your next clock-in on this phone.",
    attCurrentSession: "Current session",
    attClockOut: "Clock out",
    attClockIn: "Clock in",
    attDeviceWillRegister: "This device becomes your clock-in device when you punch in.",
    attMonthEarnings: "This month's earnings",
    attAutoCalculated: "Worked out for you.",
    attBasePay: "Base pay",
    attCommissions: "Commissions",
    attMyTimeLogs: "My time logs",
    attMyLogsHint: "Every time you clocked in and out.",
    attDate: "Date",
    attTotalTime: "Total time",
    attStatus: "Status",
    attNoRecords: "No records yet.",
    attInProgress: "In progress",
    attActive: "Active",
    attLogged: "Logged",
    attPayrollEngine: "Payroll",
    attAllRoles: "All roles",
    attDentists: "Dentists",
    attAssistants: "Assistants",
    attReceptionists: "Receptionists",
    attAllStaff: "All staff",
    attFinalPayroll: "Final payroll report",
    attPayrollHint: "Base salary from hours worked, plus commissions from the ledger.",
    attGeneratePayrollPdf: "Payroll PDF",
    attStaffMember: "Staff member",
    attSettingsLogs: "Settings & logs",
    attRegMissed: "Logged / missed",
    attApprPendOt: "Overtime appr. / pending",
    attNetPayout: "Net payout",
    attNoPayrollData: "Nothing matches these filters.",
    attCommissionEngine: "Where each commission came from",
    attPatient: "Patient",
    attServiceSource: "Treatment",
    attPayment: "Paid",
    attLabFee: "Lab fee",
    attClinicProfit: "Clinic keeps",
    attDoctorComm: "Doctor's cut",
    attNet: "Net",
    attDoctor: "Doctor",
    attLedger: "Ledger",
    attShiftPaySettings: "Shift & pay",
    attMonthlyBase: "Monthly base salary",
    attCommissionPct: "Commission (%)",
    attOvertimeMultiplier: "Overtime multiplier",
    attWeeklyRoster: "Weekly shift roster",
    attResetLink: "Unlink device",
    attNoPhoneLinked: "No phone linked to this person yet.",
    attPhoneLocked: "This person is locked to one phone.",
    attCancel: "Cancel",
    attEditLogsHint: "Fix a forgotten clock-out, or correct a time.",
    attCheckIn: "Clocked in",
    attCheckOutBlank: "Clocked out (leave empty if still working)",
    attNoLogsPeriod: "No logs in this period.",
    attApprove: "Approve",
    attReject: "Reject",
    attOvertime: "Overtime:",
    attSunday: "Sunday",
    attMonday: "Monday",
    attTuesday: "Tuesday",
    attWednesday: "Wednesday",
    attThursday: "Thursday",
    attFriday: "Friday",
    attSaturday: "Saturday",
    attLogsOf: "Time logs for",
    attRulesFor: "Shift and pay rules for",

    // --- Prescription studio --------------------------------------------
    rxPatientName: "Patient Name",
    rxAgeSex: "Age / Sex",
    rxDate: "Date",
    rxDiagnosisLabel: "Diagnosis",
    // Not "on the left": on a phone the panel is above the sheet, and in Arabic it is on the right.
    rxEmptySheet: "Add medications from the drug list.",
    rxClinicFallback: "Dental Clinic",
    rxAddressFallback: "Clinic address",
    rxPhoneFallback: "Clinic phone",
    rxDetails: "Prescription details",
    rxAttendingDoctor: "Attending doctor",
    rxNoDoctors: "No doctors found",
    rxSelectFromDb: "Pick from the drug list",
    rxSearchPlaceholder: "Augmentin, swelling, mouthwash, فطريات…",
    rxNoDrugMatches: "Nothing matches that. You can still type the drug by hand below.",
    rxMyShortcut: "Clinic shortcut",
    rxQuickAdd: "Add straight to the prescription",
    rxDoseFrequencyAr: "الجرعة (بالعربي)",
    rxDoseArPlaceholder: "قرص كل 12 ساعة بعد الأكل",
    rxSpecialInstructionsAr: "تعليمات للمريض (بالعربي)",
    rxNoteArPlaceholder: "كمّل الكورس كامل",
    rxDiagnosisOptional: "Diagnosis / complaint (optional)",
    rxDiagnosisPlaceholder: "e.g. Acute pulpitis…",
    rxDoseFrequency: "Dose / frequency",
    rxDosePlaceholder: "e.g. 1 tablet every 12 hours",
    rxSpecialInstructions: "Special instructions (optional)",
    rxGeneratingFor: "Prescription for",
    rxStudio: "Prescription Studio",
    rxSaveButton: "Save",
    rxPrintButton: "Print",
    rxAddMedication: "Add Medication",
    rxInRx: "in Rx",
    rxDrugsInList: "drugs",
    rxDrugName: "Drug Name",
    rxAddToPrescription: "Add to Prescription",
    rxNeedDrugPrint: "Add at least one drug before printing.",
    rxNeedDrugSave: "Add at least one drug before saving.",
    rxNeedDrugShare: "Add at least one drug before sending.",
    rxSaved: "Prescription saved. You can print it again later from the patient's Prescriptions tab.",
    rxRemoveDrug: "Remove this drug",
    rxLoadError: "Could not load the patient's data",
    rxSaveError: "Could not save the prescription",
    rxPatientNotFound: "Patient not found.",
    rxWhatsappSent: "Prescription sent on WhatsApp.",
    rxWhatsappFailed: "Could not send it on WhatsApp.",
    rxWhatsappSignIn: "Sign in first to send on WhatsApp.",
    rxPdfFailed: "Could not read the PDF",
    rxDrugPlaceholder: "e.g. Amoxicillin 500mg",
    rxNotePlaceholder: "e.g. Take after meals",
    rxSignature: "Doctor's signature",
},
  ar: {
    // --- NAVIGATION ---
    dashboard: "لوحة التحكم",
    leads: "العملاء المحتملين",
    marketing: "التسويق",
    messages: "الرسايل",
    patients: "سجل المرضى",
    appointments: "المواعيد",
    lab: "متابعة المعمل",
    insurance: "التأمين",
    ortho: "التقويم",
    inventory: "المخزون",
    store: "متجر المستلزمات",
    finance: "الحسابات",
    paymentRecovery: "تحصيل المستحقات",
    intelligence: "ذكاء ألفا",
    chats: "واتساب",
    calls: "الملاحظات",
    briefing: "ملخص اليوم",
    revenueRecovery: "استرداد",
    reactivation: "إعادة تفعيل",
    operations: "المتابعات",
    attendanceAi: "غياب المرضى",
    attendance: "الحضور والانصراف",
    team: "الفريق",
    reports: "التقارير",
    settings: "الإعدادات",
    admin: "حساب المدير",
    logout: "تسجيل الخروج",
    changeLang: "تغيير اللغة",
    
    // --- COMMON ---
    From: "من",
    To: "إلى",
    save: "حفظ",
    cancel: "إلغاء",
    delete: "حذف",
    edit: "تعديل",
    search: "بحث",
    syncing: "جاري المزامنة...",
    loading: "جاري التحميل...",
    noData: "لا توجد بيانات",
    all: "الكل",

    // --- DASHBOARD ---
    goodMorning: "صباح الخير",
    dailyBriefing: "إليك ملخص ما يحدث في عيادتك اليوم.",
    patientsScheduled: "مواعيد محجوزة",
    revenueCollected: "إجمالي الدخل (ج.م)",
    lowStockItems: "نواقص المخزون",
    today: "اليوم",
    thisMonth: "هذا الشهر",
    actionNeeded: "تنبيه",
    todaysSchedule: "جدول اليوم",
    viewCalendar: "عرض التقويم",
    noApptsToday: "لا توجد مواعيد اليوم",
    enjoyTime: "استمتع بوقتك!",
    timeLabel: "الوقت",
    consultation: "كشف / استشارة",
    inventoryWarnings: "تنبيهات المخزون",
    stockHealthy: "مستويات المخزون ممتازة!",
    onlyLeft: "متبقي",
    left: "فقط",
    order: "طلب",
    viewMore: "عرض المزيد...",
    quickActions: "روابط سريعة",
    addPatient: "إضافة مريض",
    bookVisit: "حجز موعد",
    checkStock: "فحص المخزون",
    recordPay: "تسجيل دفع",

    // --- APPOINTMENTS ---
    apptTitle: "المواعيد",
    newAppt: "ميعاد جديد",
    noAppts: "لا توجد مواعيد",
    deleteApptConfirm: "هل أنت متأكد من حذف هذا الموعد؟",
    updateError: "فشل تحديث البيانات",
    moveError: "فشل نقل الموعد",
    statusScheduled: "مجدول",
    statusConfirmed: "مؤكد",
    statusCheckedIn: "بالعيادة",
    statusInChair: "بالكرسي",
    statusCompleted: "مكتمل",
    statusCancelled: "ملغي",

    // --- FINANCE ---
    newTransaction: "معاملة جديدة",
    totalIncome: "الدخل",
    expenses: "المصروفات",
    netProfit: "صافي الربح",
    totalPay: "الصافي",
    transactions: "المعاملات",
    description: "الوصف",
    category: "التصنيف",
    method: "الطريقة",
    commValue: "العمولة",
    saveFailed: "فشل الحفظ: ",
    deleteConfirm: "حذف هذا السجل؟",
    deleteSuccess: "اتنقل للمحذوفات",

    // --- SETTINGS ---
    settingsTitle: "إعدادات العيادة",
    settingsSubtitle: "إدارة الفريق، الأسعار، والمظهر العام للبرنامج.",
    tabTeam: "الفريق",
    tabPrices: "الأسعار",
    tabTheme: "المظهر",
    addMember: "إضافة عضو",
    fullName: "الاسم بالكامل",
    role: "الوظيفة",
    dentist: "طبيب أسنان",
    assistant: "مساعد",
    receptionist: "استقبال",
    commission: "نسبة العمولة %",
    salary: "الراتب الأساسي",
    saveMember: "حفظ البيانات",
    addTreatment: "إضافة خدمة علاجية",
    treatmentName: "اسم الخدمة",
    priceClient: "السعر (للمريض)",
    labCost: "تكلفة المعمل (تخصم)",
    addToList: "إضافة للقائمة",
    appTheme: "لون البرنامج",
    chooseTheme: "اختر اللون المفضل لواجهة الاستخدام.",
    labFeeDeducted: "يخصم منه المعمل",

    // --- INVENTORY ---
    invTitle: "إدارة المخزون",
    invSubtitle: "تتبع الكميات، التنبيهات، والتقارير.",
    btnReports: "تقارير",
    btnCategories: "فئات",
    exportHistory: "تصدير سجل (CSV)",
    printStock: "طباعة الجرد",
    downloadCsv: "تحميل CSV",
    print: "طباعة",
    manageCats: "إدارة الفئات",
    newCatPlace: "اسم الفئة...",
    addItem: "إضافة صنف",
    editItem: "تعديل صنف",
    productName: "اسم المنتج",
    stockCount: "الكمية الحالية",
    lowAlert: "تنبيه عند وصول",
    priceUnit: "سعر الوحدة",
    unit: "الوحدة (علبة/قطعة)",
    updateMaterial: "تحديث البيانات",
    addMaterial: "إضافة للمخزون",
    totalValue: "إجمالي القيمة",
    searchInv: "بحث في المخزون...",
    invReportTitle: "تقرير المخزون",
    noItems: "المخزون فارغ. ابدأ بإضافة الفئات والمنتجات.",
    status: "الحالة",

    // --- REPORTS ---
    reportsTitle: "مركز التقارير",
    reportsSubtitle: "تحليلات متقدمة وجداول للطباعة.",
    reportType: "نوع التقرير",
    repRevenue: "💰 تحليل الدخل",
    repPayroll: "💸 رواتب الفريق",
    repReferrals: "📣 مصادر المرضى",
    repDoctors: "👨‍⚕️ إنتاجية الأطباء",
    repTreatments: "🦷 أكثر العلاجات",
    repStock: "📦 قيمة المخزون",
    repLab: "🧪 تكاليف المعمل",
    totalSalaries: "إجمالي الرواتب المستحقة",
    newPatients: "مرضى جدد",
    totalProduction: "إجمالي الشغل",
    proceduresDone: "إجراء تم",
    estLabExp: "تكلفة المعمل التقديرية",
    printTable: "طباعة الجدول",
    staffMember: "عضو الفريق",
    grandTotal: "الإجمالي الكلي",
    percentage: "النسبة",

    // --- PATIENT PROFILE ---
    tabInfo: "بيانات المريض",
    tabFinance: "الحسابات",
    clinicalChart: "السجل الطبي", // Added
    medicalAlert: "تنبيه طبي",
    writeRx: "كتابة روشتة",
    patientProfile: "ملف المريض",
    teethChart: "مخطط الأسنان",
    saveChart: "حفظ المخطط",
    chartSaved: "تم حفظ المخطط",
    noneReported: "لا يوجد",
    none: "لا يوجد",
    systemicDiseases: "أمراض مزمنة",
    medicalHistory: "التاريخ المرضي",
    allergies: "حساسية",
    editProfile: "تعديل البيانات",
    updateProfile: "حفظ التعديلات",
    updateSuccess: "تم التحديث بنجاح!",
    referralSource: "مصدر المعرفة",
    walkIn: "مرور عابر",
    friendFamily: "صديق / عائلة",
    otherDoctor: "طبيب آخر",
    male: "ذكر",
    female: "أنثى",
    age: "السن",
    yearSymbol: "سنة",
    gender: "النوع",
    referral: "مصدر المعرفة",
    firstName: "الاسم الأول",
    lastName: "اسم العائلة",
    statusActive: "نشط",
    statusArchived: "مؤرشف",
    selectPlaceholder: "اختر…",
    editProfileSubtitle: "تحديث بيانات المريض وتاريخه.",
    phone: "الهاتف",
    address: "العنوان",
    saveError: "فشل حفظ المخطط",
    patientNotFound: "لم يتم العثور على المريض",

    // --- NEW PATIENT MODAL ---
    newPatientAutoFile: "توليد تلقائي لرقم الملف",
    patientName: "الاسم",
    patientBirthDate: "تاريخ الميلاد",
    patientNamePlaceholder: "اسم المريض",
    patientPhonePlaceholder: "مثال: 1001234567",
    patientAddressPlaceholder: "المدينة، المنطقة",
    selectReferralSource: "اختر المصدر…",
    socialMedia: "وسائل التواصل",
    createPatientFile: "إنشاء ملف المريض",

    // --- CLINICAL ---
    statusPlanned: "مخطط",
    statusStarted: "بدأ",
    statusFinished: "انتهى",
    selectedTooth: "السن المحدد",
    generalNote: "ملاحظة عامة",
    saving: "جاري الحفظ...",
    allSaved: "تم الحفظ",

    // --- PATIENT MESSAGING (patient profile: opt-out card + communication log) ---
    whatsappOptOutHint: "إيقاف الرسائل التلقائية الخاصة بالمواعيد (التذكيرات وتأكيد الحجز).",
    whatsappOptOutLabel: "رسائل الواتساب التلقائية",
    whatsappOptOutStatusOn: "الحالة: يستقبل الرسائل",
    whatsappOptOutStatusOff: "الحالة: موقوف",
    whatsappOptOutOn: "لن يستقبل هذا المريض رسائل واتساب تلقائية.",
    whatsappOptOutOff: "أصبح المريض يستقبل رسائل واتساب تلقائية مرة أخرى.",
    whatsappCommLog: "سجل رسائل واتساب",
    whatsappNoLogs: "لا توجد رسائل واتساب تلقائية مسجلة لهذا المريض حتى الآن.",
    entries: "رسالة",
    date: "التاريخ",
    type: "النوع",
    message: "الرسالة",
    sent: "تم الإرسال",
    failed: "فشل",
    queued: "في قائمة الإرسال",
    readyToSend: "جاهزة للإرسال",
    received: "واردة",
    generalConsultation: "كشف عام",
    reasonForVisit: "سبب الزيارة",
  
    // --- Attendance & payroll -------------------------------------------
    attDeviceBlocked: "الجهاز محظور",
    attDeviceBlockedHint: "التليفون ده مش جهازك المسجل للحضور. اطلب من المدير يفك ربط جهازك من فريق العمل ← الإعدادات، وبعدين سجّل حضورك من هنا.",
    attShiftInProgress: "الشيفت شغّال",
    attReadyToWork: "جاهز تبدأ؟",
    attClockOutHint: "سجّل انصراف وإنت ماشي — لازم تكون في العيادة (GPS).",
    attClockInHint: "لازم تكون جوه العيادة عشان تسجل حضورك.",
    attDeviceChanged: "ربط الجهاز اتغير على المتصفح ده — لسه تقدر تسجل انصراف. اطلب من المدير يفك ربط جهازك قبل حضورك الجاي من التليفون ده.",
    attCurrentSession: "الجلسة الحالية",
    attClockOut: "تسجيل انصراف",
    attClockIn: "تسجيل حضور",
    attDeviceWillRegister: "الجهاز ده هيبقى جهاز الحضور بتاعك أول ما تسجل.",
    attMonthEarnings: "أرباح الشهر ده",
    attAutoCalculated: "بتتحسب لوحدها.",
    attBasePay: "الأساسي",
    attCommissions: "العمولات",
    attMyTimeLogs: "سجل حضوري",
    attMyLogsHint: "كل مرة سجلت فيها حضور وانصراف.",
    attDate: "التاريخ",
    attTotalTime: "إجمالي الوقت",
    attStatus: "الحالة",
    attNoRecords: "مفيش سجلات لسه.",
    attInProgress: "شغّال",
    attActive: "نشط",
    attLogged: "متسجل",
    attPayrollEngine: "المرتبات",
    attAllRoles: "كل الأدوار",
    attDentists: "الأطباء",
    attAssistants: "المساعدين",
    attReceptionists: "الاستقبال",
    attAllStaff: "كل الموظفين",
    attFinalPayroll: "تقرير المرتبات النهائي",
    attPayrollHint: "الأساسي محسوب من ساعات الشغل، وزيادة العمولات من السجل.",
    attGeneratePayrollPdf: "PDF المرتبات",
    attStaffMember: "الموظف",
    attSettingsLogs: "الإعدادات والسجل",
    attRegMissed: "مسجل / ناقص",
    attApprPendOt: "إضافي معتمد / منتظر",
    attNetPayout: "الصافي",
    attNoPayrollData: "مفيش حاجة مطابقة للفلاتر دي.",
    attCommissionEngine: "كل عمولة جت منين",
    attPatient: "المريض",
    attServiceSource: "العلاج",
    attPayment: "المدفوع",
    attLabFee: "رسوم المعمل",
    attClinicProfit: "نصيب العيادة",
    attDoctorComm: "نصيب الطبيب",
    attNet: "الصافي",
    attDoctor: "الطبيب",
    attLedger: "السجل",
    attShiftPaySettings: "الشيفت والأجر",
    attMonthlyBase: "الأساسي الشهري",
    attCommissionPct: "العمولة (%)",
    attOvertimeMultiplier: "معامل الوقت الإضافي",
    attWeeklyRoster: "جدول الشيفتات الأسبوعي",
    attResetLink: "فك ربط الجهاز",
    attNoPhoneLinked: "الموظف ده لسه مربطش تليفون.",
    attPhoneLocked: "الموظف ده مربوط بتليفون واحد.",
    attCancel: "إلغاء",
    attEditLogsHint: "صحّح انصراف اتنسي، أو عدّل وقت.",
    attCheckIn: "الحضور",
    attCheckOutBlank: "الانصراف (سيبها فاضية لو لسه شغّال)",
    attNoLogsPeriod: "مفيش سجلات في الفترة دي.",
    attApprove: "اعتماد",
    attReject: "رفض",
    attOvertime: "إضافي:",
    attSunday: "الأحد",
    attMonday: "الإثنين",
    attTuesday: "الثلاثاء",
    attWednesday: "الأربعاء",
    attThursday: "الخميس",
    attFriday: "الجمعة",
    attSaturday: "السبت",
    attLogsOf: "سجل حضور",
    attRulesFor: "قواعد الشيفت والأجر لـ",

    // --- Prescription studio --------------------------------------------
    rxPatientName: "اسم المريض",
    rxAgeSex: "السن / النوع",
    rxDate: "التاريخ",
    rxDiagnosisLabel: "التشخيص",
    rxEmptySheet: "ضيف الأدوية من قائمة الأدوية.",
    rxClinicFallback: "عيادة أسنان",
    rxAddressFallback: "عنوان العيادة",
    rxPhoneFallback: "تليفون العيادة",
    rxDetails: "بيانات الروشتة",
    rxAttendingDoctor: "الطبيب المعالج",
    rxNoDoctors: "مفيش أطباء",
    rxSelectFromDb: "اختر من قائمة الأدوية",
    rxSearchPlaceholder: "أوجمنتين، تورم، غسول، فطريات…",
    rxNoDrugMatches: "مفيش دوا مطابق. تقدر تكتبه بإيدك تحت.",
    rxMyShortcut: "اختصار العيادة",
    rxQuickAdd: "ضيفه على الروشتة على طول",
    rxDoseFrequencyAr: "الجرعة (بالعربي)",
    rxDoseArPlaceholder: "قرص كل 12 ساعة بعد الأكل",
    rxSpecialInstructionsAr: "تعليمات للمريض (بالعربي)",
    rxNoteArPlaceholder: "كمّل الكورس كامل",
    rxDiagnosisOptional: "التشخيص / الشكوى (اختياري)",
    rxDiagnosisPlaceholder: "مثال: التهاب لب حاد…",
    rxDoseFrequency: "الجرعة / التكرار",
    rxDosePlaceholder: "مثال: قرص كل 12 ساعة",
    rxSpecialInstructions: "تعليمات خاصة (اختياري)",
    rxGeneratingFor: "روشتة لـ",
    rxStudio: "الروشتة",
    rxSaveButton: "حفظ",
    rxPrintButton: "طباعة",
    rxAddMedication: "إضافة دواء",
    rxInRx: "في الروشتة",
    rxDrugsInList: "دواء",
    rxDrugName: "اسم الدواء",
    rxAddToPrescription: "أضف للروشتة",
    rxNeedDrugPrint: "ضيف دوا واحد على الأقل قبل الطباعة.",
    rxNeedDrugSave: "ضيف دوا واحد على الأقل قبل الحفظ.",
    rxNeedDrugShare: "ضيف دوا واحد على الأقل قبل الإرسال.",
    rxSaved: "اتحفظت الروشتة. تقدر تطبعها تاني بعدين من تبويب «الروشتات والوصفات» في ملف المريض.",
    rxRemoveDrug: "شيل الدوا ده",
    rxLoadError: "تعذر تحميل بيانات المريض",
    rxSaveError: "تعذر حفظ الروشتة",
    rxPatientNotFound: "المريض مش موجود.",
    rxWhatsappSent: "اتبعتت الروشتة على واتساب.",
    rxWhatsappFailed: "تعذر الإرسال على واتساب.",
    rxWhatsappSignIn: "سجّل الدخول الأول عشان تبعت على واتساب.",
    rxPdfFailed: "تعذر قراءة ملف الـ PDF",
    rxDrugPlaceholder: "مثال: أموكسيسيللين 500 مجم",
    rxNotePlaceholder: "مثال: بعد الأكل",
    rxSignature: "توقيع الطبيب",
}
};

type TranslationKeys = keyof typeof translations.en;

interface LanguageContextType {
  language: Language;
  toggleLanguage: () => void;
  t: (key: TranslationKeys | string) => string; 
  isRTL: boolean;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

/**
 * The choice is also kept on `users/{uid}.language`, so the dentist phone app opens in the same
 * language. Best-effort: signed out, offline or refused, the switch still works from localStorage.
 * Firebase is loaded only when the switch is used, so pages without a sign-in do not pull it in.
 */
async function saveLanguageOnUser(lang: Language) {
  try {
    const [{ auth, db }, { doc, updateDoc }] = await Promise.all([import("@/lib/firebase"), import("firebase/firestore")]);
    const uid = auth.currentUser?.uid;
    if (uid) await updateDoc(doc(db, "users", uid), { language: lang });
  } catch {
    /* the local choice already stands */
  }
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>('en');

  // Questions asked from outside React (lib/confirmBridge) follow the same language.
  useEffect(() => {
    setBridgeLanguage(language);
  }, [language]);

  useEffect(() => {
    // A saved choice wins; otherwise the browser's language decides (Arabic for any Arabic
    // locale). The browser's language is never saved — see lib/startupLanguage.
    let saved: string | null = null;
    try {
      saved = localStorage.getItem('alpha-lang');
    } catch {
      /* private mode */
    }
    // A link that names the language (?lang=ar, from the website's trial button) holds for the
    // rest of this visit, so the screens after the sign-up form don't drop back to the phone's
    // language once the address loses its ?lang=. Someone with no saved choice yet keeps it for
    // later visits too; a choice already made with the switch is left as it is.
    let fromLink: string | null = null;
    try {
      const fromUrl = new URLSearchParams(window.location.search).get('lang')?.trim().toLowerCase();
      if (fromUrl === 'ar' || fromUrl === 'en') {
        fromLink = fromUrl;
        sessionStorage.setItem('alpha-lang-link', fromUrl);
        if (saved !== 'ar' && saved !== 'en') localStorage.setItem('alpha-lang', fromUrl);
      } else {
        fromLink = sessionStorage.getItem('alpha-lang-link');
      }
    } catch {
      /* no URL or storage to read */
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLanguage(pickStartupLanguage(saved, navigator.languages?.length ? navigator.languages : [navigator.language], fromLink));
  }, []);

  const toggleLanguage = () => {
    setLanguage(prev => {
      const newLang = prev === 'en' ? 'ar' : 'en';
      localStorage.setItem('alpha-lang', newLang);
      try {
        sessionStorage.removeItem('alpha-lang-link');
      } catch {
        /* private mode */
      }
      return newLang;
    });
    void saveLanguageOnUser(language === 'en' ? 'ar' : 'en');
  };

  const t = (key: TranslationKeys | string) => {
    // @ts-expect-error dynamic access of translation keys
    return translations[language][key] || key;
  };

  const isRTL = language === 'ar';

  return (
    <LanguageContext.Provider value={{ language, toggleLanguage, t, isRTL }}>
      <div dir={isRTL ? 'rtl' : 'ltr'} className={isRTL ? 'font-arabic' : 'font-sans'}>
        {children}
      </div>
    </LanguageContext.Provider>
  );
}

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used within a LanguageProvider");
  return context;
};