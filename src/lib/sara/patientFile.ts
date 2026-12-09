import { normalizeTimeKey, parseApptTimeToMinutes } from "@/lib/appointmentTime";
import { insurerOutstanding } from "@/lib/ledgerInsurer";
import { ledgerCashValue } from "@/lib/reportHelpers";
import { normalizeMethod } from "@/lib/reports/ledgerStats";
import { buildDebts } from "./debts";
import { isOrthoRow } from "@/lib/ortho/isOrthoRow";
import { orthoAnswer, orthoAnswerBlock, patientOrthoSummaries, type OrthoAnswer } from "@/lib/ortho/patientSummary";
import type { OrthoCase } from "@/lib/ortho/types";
import type { PdfSection } from "./reportDigest";

/**
 * One patient's file, as the answers people ask of it.
 *
 * Last visit, next appointment, what treatment is left, what was done on a tooth, what they paid
 * and owe, allergies, who treats them, their insurance, how they found the clinic, what is missing
 * from the file. One read of that patient's own records, worked out on the server; the model gets
 * the short summary and the PDF gets every line.
 *
 * `sees` is the person asking: a part of the file their own screens do not show is left out and
 * named in `leftOut`, so the model can say so instead of guessing.
 */

type Row = Record<string, unknown>;

export type FileAccess = { appointments: boolean; clinical: boolean };

export type VisitLine = { date: string; time: string; dentist: string; service: string; status: string };
export type TreatmentLine = { date: string; procedure: string; tooth: string; dentist: string; status: string; cost: number };
export type PaymentLine = { date: string; amount: number; method: string; by: string; what: string };
export type Lookalike = { id: string; name: string; phone: string; fileId: string; why: string };

export type PatientFile = {
  id: string;
  name: string;
  fileId: string;
  phone: string;
  gender: string;
  age: number | null;
  branch: string;
  allergies: string;
  medicalHistory: string;
  source: string;
  insurance: { payer: string; memberNumber: string }[];
  /** Who treats them: the dentist on most of their treatments and visits, and the latest one. */
  dentist: { usual: string; latest: string };
  lastVisit: (VisitLine & { done: string[] }) | null;
  nextAppointment: VisitLine | null;
  visits: VisitLine[];
  treatmentLeft: TreatmentLine[];
  treatmentDone: TreatmentLine[];
  /** Set when a tooth was asked about. */
  tooth: { number: string; chart: string; treatments: TreatmentLine[] } | null;
  money: { charged: number; paid: number; owes: number; credit: number; payments: PaymentLine[] };
  /**
   * The patient's ortho (braces) cases, active first; set only when the clinic has the ortho add-on
   * on and the patient has a case. Never part of `money`: the rest of an ortho plan is not a debt.
   */
  ortho?: OrthoAnswer[];
  missing: string[];
  /** Set only when the caller looked for them. */
  lookalikes: Lookalike[] | null;
  leftOut: string[];
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (n: number) => Number(n.toFixed(2));
const lower = (v: unknown) => text(v).toLowerCase();
const ymd = (v: unknown) => text(v).slice(0, 10);
const digits = (v: unknown) => text(v).replace(/\D/g, "");

/** Local Egyptian numbers are stored with and without the country code; compare the last ten digits. */
const phoneKey = (v: unknown) => digits(v).slice(-10);

const DONE = new Set(["completed", "done"]);
const GONE = new Set(["cancelled", "deleted"]);
const SEEN = new Set(["completed", "checked in", "in chair", "checking out"]);

function teethOf(note: Row): string[] {
  const raw = Array.isArray(note.teeth) ? (note.teeth as unknown[]).map(text) : text(note.tooth).split(/[\s,;،]+/);
  return raw.map((t) => t.trim()).filter(Boolean);
}

function toTreatment(note: Row): TreatmentLine {
  const procedures = Array.isArray(note.procedures) ? (note.procedures as unknown[]).map(text).filter(Boolean) : [];
  return {
    date: ymd(note.completedDate) || ymd(note.date),
    procedure: procedures.length > 0 ? procedures.join(", ") : text(note.procedure) || text(note.serviceName) || "Treatment",
    tooth: teethOf(note).join(", "),
    dentist: text(note.doctor),
    status: text(note.status) || "Planned",
    cost: round(num(note.cost)),
  };
}

function toVisit(a: Row): VisitLine {
  const services = Array.isArray(a.services) ? (a.services as Row[]).map((s) => text(s?.serviceName)).filter(Boolean) : [];
  return {
    date: ymd(a.date),
    time: normalizeTimeKey(text(a.time)),
    dentist: text(a.doctor),
    service: services.length > 0 ? services.join(", ") : text(a.serviceName) || text(a.treatment),
    status: text(a.status) || "Scheduled",
  };
}

function ageOn(dateOfBirth: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  const years = Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4)) - (today.slice(5) < dateOfBirth.slice(5) ? 1 : 0);
  return years >= 0 && years < 130 ? years : null;
}

function mostCommon(names: string[]): string {
  const count = new Map<string, number>();
  for (const n of names) if (n) count.set(n, (count.get(n) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

function chartNote(teethData: unknown, tooth: string): string {
  const entry = teethData && typeof teethData === "object" ? (teethData as Record<string, unknown>)[tooth] : null;
  if (!entry || typeof entry !== "object") return "";
  const e = entry as Row;
  const statuses = Array.isArray(e.statuses) ? (e.statuses as unknown[]).map(text).filter(Boolean) : [];
  return [statuses.join(", "), text(e.notes)].filter(Boolean).join(" — ");
}

/** Arabic letters people type interchangeably are folded together, and marks are dropped. */
export function foldName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىئ]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/\s+/g, " ")
    .trim();
}

function matchOne<T extends { name: string; phone: string; fileId: string }>(patients: readonly T[], query: string): T[] {
  const q = foldName(query);
  if (!q) return [];
  const qDigits = q.replace(/\D/g, "");
  const words = q.split(" ").filter(Boolean);
  const numberOnly = /^[\d\s+()-]+$/.test(q);

  const byFile = patients.filter((p) => p.fileId && p.fileId.toLowerCase() === q);
  if (byFile.length > 0) return byFile;

  if (numberOnly) {
    if (qDigits.length < 3) return [];
    const has = (d: string) => patients.filter((p) => p.phone.replace(/\D/g, "").includes(d));
    const asTyped = has(qDigits);
    // "0155…" is stored as "+20155…": only when nothing matches as typed is the leading zero dropped.
    return asTyped.length > 0 || !qDigits.startsWith("0") ? asTyped : has(qDigits.replace(/^0+/, ""));
  }

  const named = patients.filter((p) => {
    const n = foldName(p.name);
    return words.every((w) => n.includes(w));
  });
  const exact = named.filter((p) => foldName(p.name) === q);
  return exact.length > 0 ? exact : named;
}

/**
 * The patients a name, a phone number or a file number points at.
 *
 * Digits match anywhere in the phone ("ends in 4471", "0155…" against "+20155…"); words must all
 * appear in the name. An exact name wins outright, so "Mona Ali" is not left ambiguous by
 * "Mona Ali Hassan".
 */
export function matchPatients<T extends { name: string; phone: string; fileId: string }>(patients: readonly T[], query: string): T[] {
  // The person may write a name in Arabic that the file holds in Latin letters, or the reverse,
  // so the caller may pass a few spellings separated by "|". The first that finds anyone wins.
  for (const spelling of query.split("|").slice(0, 4)) {
    const found = matchOne(patients, spelling);
    if (found.length > 0) return found;
  }
  return [];
}

/** Other files that look like the same person: the same phone, or exactly the same name. */
export function findLookalikes(patient: Row & { id: string }, others: readonly (Row & { id: string })[]): Lookalike[] {
  const phone = phoneKey(patient.phone);
  const name = lower(patient.name).replace(/\s+/g, " ");
  const out: Lookalike[] = [];
  for (const other of others) {
    if (other.id === patient.id) continue;
    const samePhone = phone.length >= 8 && phoneKey(other.phone) === phone;
    const sameName = name.length > 0 && lower(other.name).replace(/\s+/g, " ") === name;
    if (!samePhone && !sameName) continue;
    out.push({ id: other.id, name: text(other.name), phone: text(other.phone), fileId: text(other.fileId), why: samePhone && sameName ? "same name and phone" : samePhone ? "same phone" : "same name" });
  }
  return out;
}

export function buildPatientFile(args: {
  patient: Row & { id: string };
  appointments: readonly Row[];
  notes: readonly Row[];
  ledger: readonly Row[];
  today: string;
  sees: FileAccess;
  /** A tooth number the question is about, e.g. "36". */
  tooth?: string;
  /** Other patients' name, phone and file number, when the question is "registered twice?". */
  otherPatients?: readonly (Row & { id: string })[];
  /** The patient's ortho cases; passed only when the clinic has the ortho add-on on. */
  orthoCases?: readonly OrthoCase[];
}): PatientFile {
  const { patient, today, sees } = args;
  const leftOut: string[] = [];

  // --- Visits -----------------------------------------------------------------------------------
  const visits = sees.appointments
    ? args.appointments.filter((a) => lower(a.status) !== "deleted").map(toVisit).filter((v) => v.date).sort((a, b) => b.date.localeCompare(a.date) || parseApptTimeToMinutes(b.time) - parseApptTimeToMinutes(a.time))
    : [];
  if (!sees.appointments) leftOut.push("appointments (this person does not have the Appointments screen)");

  // --- Treatments -------------------------------------------------------------------------------
  const treatments = sees.clinical
    ? args.notes.filter((n) => !GONE.has(lower(n.status))).map(toTreatment).sort((a, b) => b.date.localeCompare(a.date))
    : [];
  if (!sees.clinical) leftOut.push("treatments and the tooth chart (this person does not have the Clinical screen)");
  const treatmentDone = treatments.filter((t) => DONE.has(t.status.toLowerCase()));
  const treatmentLeft = treatments.filter((t) => !DONE.has(t.status.toLowerCase()));

  // Last visit: the latest day they were actually seen. A completed treatment counts as a visit
  // even when the appointment was never moved to "Completed".
  const seenVisit = visits.find((v) => v.date <= today && SEEN.has(v.status.toLowerCase()));
  const lastDoneDate = treatmentDone[0]?.date || "";
  const lastDate = [seenVisit?.date || "", lastDoneDate].sort().pop() || "";
  const lastVisit = lastDate
    ? {
        ...(seenVisit && seenVisit.date === lastDate ? seenVisit : { date: lastDate, time: "", dentist: treatmentDone[0]?.dentist || "", service: "", status: "Completed" }),
        done: treatmentDone.filter((t) => t.date === lastDate).map((t) => (t.tooth ? `${t.procedure} (tooth ${t.tooth})` : t.procedure)),
      }
    : null;

  const upcoming = visits
    .filter((v) => v.date >= today && !["cancelled", "no show", "completed"].includes(v.status.toLowerCase()))
    .sort((a, b) => a.date.localeCompare(b.date) || parseApptTimeToMinutes(a.time) - parseApptTimeToMinutes(b.time));

  // --- One tooth --------------------------------------------------------------------------------
  const asked = text(args.tooth).replace(/\D/g, "");
  const tooth =
    asked && sees.clinical
      ? {
          number: asked,
          chart: chartNote(patient.teethData, asked),
          treatments: treatments.filter((t) => t.tooth.split(", ").includes(asked)),
        }
      : null;

  // --- Money ------------------------------------------------------------------------------------
  const debts = buildDebts({ ledger: args.ledger, patients: [{ id: patient.id, name: text(patient.name), phone: text(patient.phone) }], today, filter: "patient", patientId: patient.id });
  const credit = buildDebts({ ledger: args.ledger, patients: [{ id: patient.id, name: text(patient.name) }], today, filter: "credit" }).lines.find((l) => l.patientId === patient.id);
  let charged = 0;
  let paid = 0;
  const payments: PaymentLine[] = [];
  for (const row of args.ledger) {
    if (GONE.has(lower(row.status))) continue;
    // Ortho money belongs to the ortho case, so charged, paid and owes stay one sum.
    if (isOrthoRow(row)) continue;
    const type = text(row.type);
    if (type === "procedure") charged += (num(row.cost) || num(row.amount)) - insurerOutstanding(row);
    if (type !== "payment") continue;
    const amount = ledgerCashValue(row);
    if (amount <= 0) continue;
    paid += amount;
    payments.push({ date: ymd(row.date), amount: round(amount), method: normalizeMethod(row.method), by: text(row.addedBy) || text(row.receivedBy), what: text(row.serviceName) || text(row.description) });
  }
  payments.sort((a, b) => b.date.localeCompare(a.date));
  // Ortho: its own block beside the account, from the same ledger rows the account left out.
  const ortho = args.orthoCases && args.orthoCases.length > 0 ? patientOrthoSummaries(args.orthoCases, args.ledger, today).map(orthoAnswer) : [];

  // --- Insurance --------------------------------------------------------------------------------
  const payerNames = new Map<string, string>();
  for (const n of args.notes) if (text(n.payerId) && text(n.payerName)) payerNames.set(text(n.payerId), text(n.payerName));
  const insurance: { payer: string; memberNumber: string }[] = [];
  const cards = patient.insurance && typeof patient.insurance === "object" ? (patient.insurance as Record<string, unknown>) : {};
  for (const [payerId, card] of Object.entries(cards)) {
    insurance.push({ payer: payerNames.get(payerId) || payerId, memberNumber: text((card as Row | null)?.memberNumber) });
  }
  const defaultPayer = text(patient.defaultPayerId);
  if (defaultPayer && !Object.prototype.hasOwnProperty.call(cards, defaultPayer)) insurance.push({ payer: payerNames.get(defaultPayer) || defaultPayer, memberNumber: "" });

  // --- What the file is missing -------------------------------------------------------------------
  const missing: string[] = [];
  if (!digits(patient.phone)) missing.push("phone number");
  if (!ymd(patient.dateOfBirth) && !num(patient.age)) missing.push("date of birth");
  if (!text(patient.gender)) missing.push("gender");
  if (!text(patient.medicalHistory) && !text(patient.allergies)) missing.push("medical history and allergies (nothing recorded, not even 'none')");
  if (!text(patient.source) && !text(patient.referral)) missing.push("how they heard about the clinic");

  const dentistNames = [...treatments.map((t) => t.dentist), ...visits.map((v) => v.dentist)];

  return {
    id: patient.id,
    name: text(patient.name) || "Unnamed patient",
    fileId: text(patient.fileId),
    phone: text(patient.phone),
    gender: text(patient.gender),
    age: ageOn(ymd(patient.dateOfBirth), today) ?? (num(patient.age) > 0 ? num(patient.age) : null),
    branch: text(patient.branchName),
    allergies: text(patient.allergies),
    medicalHistory: text(patient.medicalHistory),
    source: text(patient.source) || text(patient.referral),
    insurance,
    dentist: { usual: mostCommon(dentistNames), latest: treatments[0]?.dentist || visits.find((v) => v.date <= today)?.dentist || "" },
    lastVisit,
    nextAppointment: upcoming[0] || null,
    visits,
    treatmentLeft,
    treatmentDone,
    tooth,
    money: { charged: round(charged), paid: round(paid), owes: debts.total, credit: credit ? credit.amount : 0, payments },
    ...(ortho.length > 0 ? { ortho } : {}),
    missing,
    lookalikes: args.otherPatients ? findLookalikes(patient, args.otherPatients) : null,
    leftOut,
  };
}

/** What the model sees: every answer in short, and the first lines of each list. */
export function patientFileDigest(f: PatientFile, maxLines = 8) {
  const list = <T,>(all: T[]) => ({ count: all.length, shown: Math.min(maxLines, all.length), lines: all.slice(0, maxLines) });
  return {
    patientId: f.id,
    name: f.name,
    ...(f.fileId ? { fileNumber: f.fileId } : {}),
    phone: f.phone || "Not recorded",
    ...(f.gender ? { gender: f.gender } : {}),
    ...(f.age !== null ? { age: f.age } : {}),
    ...(f.branch ? { branch: f.branch } : {}),
    allergies: f.allergies || "Nothing recorded",
    medicalHistory: f.medicalHistory || "Nothing recorded",
    heardAboutUs: f.source || "Not recorded",
    insurance: f.insurance.length > 0 ? f.insurance : "No insurance on file",
    dentist: f.dentist.usual ? f.dentist : "No dentist on file yet",
    lastVisit: f.lastVisit || "No visit on file",
    nextAppointment: f.nextAppointment || "No upcoming appointment",
    treatmentLeft: list(f.treatmentLeft),
    treatmentDone: list(f.treatmentDone),
    ...(f.tooth ? { tooth: { number: f.tooth.number, chart: f.tooth.chart || "Nothing marked on the chart", treatments: f.tooth.treatments.length > 0 ? f.tooth.treatments : "No treatment recorded on this tooth" } } : {}),
    money: {
      currency: "EGP",
      chargedToPatient: f.money.charged,
      paid: f.money.paid,
      owes: f.money.owes,
      ...(f.money.credit > 0 ? { paidInAdvance: f.money.credit } : {}),
      payments: list(f.money.payments),
      note: "chargedToPatient leaves out the part an insurer still has to pay. owes = chargedToPatient minus paid.",
    },
    ...(f.ortho ? { ortho: orthoAnswerBlock(f.ortho) } : {}),
    missingFromFile: f.missing.length > 0 ? f.missing : "Nothing missing",
    ...(f.lookalikes ? { possibleDuplicates: f.lookalikes.length > 0 ? f.lookalikes : "No other file has this name or phone" } : {}),
    ...(f.leftOut.length > 0 ? { notShownToThisPerson: f.leftOut, notShownRule: "Say plainly that this part is not on their screens. Do not try to read it another way." } : {}),
    moreInPdf: f.treatmentLeft.length > maxLines || f.treatmentDone.length > maxLines || f.money.payments.length > maxLines || f.visits.length > maxLines,
  };
}

const money = (n: number) => Math.round(n).toLocaleString("en-US");

/** The whole file as a statement: details, treatments, payments, visits. */
export function patientFilePdfSections(f: PatientFile, isAr: boolean, maxRows = 300): PdfSection[] {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const sections: PdfSection[] = [
    {
      heading: t("Patient", "المريض"),
      columns: ["", ""],
      rows: [
        [t("Name", "الاسم"), f.name],
        [t("File number", "رقم الملف"), f.fileId || "—"],
        [t("Phone", "الهاتف"), f.phone || "—"],
        [t("Dentist", "الطبيب"), f.dentist.usual || "—"],
        [t("Allergies", "الحساسية"), f.allergies || "—"],
        [t("Medical history", "التاريخ المرضي"), f.medicalHistory || "—"],
        [t("Insurance", "التأمين"), f.insurance.map((i) => [i.payer, i.memberNumber].filter(Boolean).join(" ")).join(", ") || "—"],
      ],
    },
    {
      heading: t("Account", "الحساب"),
      columns: ["", t("EGP", "ج.م")],
      rows: [
        [t("Charged", "إجمالي العلاج"), money(f.money.charged)],
        [t("Paid", "المدفوع"), money(f.money.paid)],
        [t("Still owes", "المتبقي"), money(f.money.owes)],
        ...(f.money.credit > 0 ? [[t("Paid in advance", "رصيد مقدم"), money(f.money.credit)]] : []),
      ],
    },
  ];
  for (const o of f.ortho || []) {
    const status = o.status === "active" ? t("Active", "شغالة") : o.status === "finished" ? t("Finished", "خلصت") : t("Stopped", "اتوقفت");
    sections.push({
      heading: t("Ortho plan (monthly instalments, apart from the account)", "خطة التقويم (أقساط شهرية، منفصلة عن الحساب)"),
      columns: ["", t("EGP", "ج.م")],
      rows: [
        [t("Orthodontist", "دكتور التقويم"), o.doctorName || "—"],
        [t("Status", "الحالة"), status],
        [t("Case total", "إجمالي الحالة"), money(o.total)],
        [t("Paid so far", "اتدفع لحد دلوقتي"), money(o.paid)],
        [t("Left on the plan", "الباقي على الخطة"), money(o.remaining)],
        ...(o.nextDue ? [[t("Next instalment", "القسط الجاي"), `${money(o.nextDue.amount)} — ${o.nextDue.date}`]] : []),
        ...(o.late ? [[t(`Late (${o.late.count} instalments)`, `متأخر (${o.late.count} قسط)`), money(o.late.amount)]] : []),
        ...(o.lastPayment ? [[t("Last ortho payment", "آخر دفعة تقويم"), `${money(o.lastPayment.amount)} — ${o.lastPayment.date}`]] : []),
      ],
    });
  }
  const treatmentRows = (lines: TreatmentLine[]) => lines.slice(0, maxRows).map((l) => [l.date, l.procedure, l.tooth, l.dentist, l.status, money(l.cost)]);
  const treatmentColumns = [t("Date", "التاريخ"), t("Treatment", "العلاج"), t("Tooth", "السن"), t("Dentist", "الطبيب"), t("Status", "الحالة"), t("EGP", "ج.م")];
  if (f.treatmentLeft.length > 0) sections.push({ heading: t("Treatment still left", "العلاج المتبقي"), columns: treatmentColumns, rows: treatmentRows(f.treatmentLeft) });
  if (f.treatmentDone.length > 0) sections.push({ heading: t("Treatment done", "العلاج اللي اتعمل"), columns: treatmentColumns, rows: treatmentRows(f.treatmentDone) });
  if (f.money.payments.length > 0) {
    sections.push({
      heading: t("Payments", "المدفوعات"),
      columns: [t("Date", "التاريخ"), t("For", "البيان"), t("Method", "الطريقة"), t("By", "المحصّل"), t("EGP", "ج.م")],
      rows: f.money.payments.slice(0, maxRows).map((p) => [p.date, p.what, p.method, p.by, money(p.amount)]),
    });
  }
  if (f.visits.length > 0) {
    sections.push({
      heading: t("Appointments", "المواعيد"),
      columns: [t("Date", "التاريخ"), t("Time", "الوقت"), t("Dentist", "الطبيب"), t("For", "البيان"), t("Status", "الحالة")],
      rows: f.visits.slice(0, maxRows).map((v) => [v.date, v.time, v.dentist, v.service, v.status]),
    });
  }
  return sections;
}
