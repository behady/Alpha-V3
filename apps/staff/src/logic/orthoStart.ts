/**
 * Starting a braces case from the phone: the website's own form (total, down payment, months, the
 * instalment day, the start date, the orthodontist, money paid before), checked with the website's
 * own rules and words, and saved through the website's own route (`POST /api/ortho`, start-case).
 * The instalment table shown before saving is drawn by the website's own engine.
 */
import { orthoState } from "@/lib/ortho/schedule";
import type { OrthoCase } from "@/lib/ortho/types";

import { grouped } from "./file";
import { dayMonth, type Lang } from "./format";

export type OrthoDoctor = { id: string; name: string; uid: string };
export type OrthoStart = { total: string; down: string; months: string; dueDay: number; startDate: string; doctorId: string; paidBefore: boolean; opening: string };

/** Western digits whatever keyboard typed them, and nothing but a number. */
export function cleanMoney(text: string): string {
  const western = text.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d.]/g, "");
  const [whole, ...rest] = western.split(".");
  return (rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole).slice(0, 9);
}
const num = (v: string): number => (v.trim() === "" ? NaN : Number(v.trim()));

/** The website's defaults: twelve months, the instalment day is today's day (28 at most), starting today. */
export function newOrthoStart(today: string, doctors: OrthoDoctor[], myUid: string): OrthoStart {
  const me = doctors.find((d) => d.uid && d.uid === myUid);
  return { total: "", down: "", months: "12", dueDay: Math.min(28, Number(today.slice(8, 10)) || 1), startDate: today, doctorId: me ? me.id : doctors.length === 1 ? doctors[0].id : "", paidBefore: false, opening: "" };
}

export function orthoPlan(f: OrthoStart): { total: number; down: number; months: number; dueDay: number; opening: number } {
  return { total: num(f.total), down: f.down.trim() === "" ? 0 : num(f.down), months: num(f.months), dueDay: f.dueDay, opening: f.paidBefore && f.opening.trim() !== "" ? num(f.opening) : 0 };
}

/** The same checks the website makes, in the same words, so a mistake shows before Save. `null` = ready. */
export function orthoStartProblem(f: OrthoStart, lang: Lang): string | null {
  const ar = lang === "ar";
  const p = orthoPlan(f);
  if (!Number.isFinite(p.total) || p.total <= 0) return ar ? "اكتب إجمالي أكبر من صفر." : "Enter a total greater than zero.";
  if (!Number.isFinite(p.down) || p.down < 0 || p.down > p.total) return ar ? "المقدم لازم يكون بين صفر والإجمالي." : "The down payment must be between 0 and the total.";
  if (!Number.isInteger(p.months) || p.months < 1 || p.months > 60) return ar ? "عدد الشهور لازم يكون رقم صحيح من 1 لـ 60." : "Months must be a whole number from 1 to 60.";
  if (!Number.isInteger(p.dueDay) || p.dueDay < 1 || p.dueDay > 28) return ar ? "يوم القسط لازم يكون من 1 لـ 28." : "The instalment day must be a day from 1 to 28.";
  if (!Number.isFinite(p.opening) || p.opening < 0 || p.opening > p.total) return ar ? "المدفوع قبل كده لازم يكون بين صفر والإجمالي." : "Already paid must be between 0 and the total.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.startDate)) return ar ? "اكتب تاريخ البداية." : "Enter the start date.";
  if (!f.doctorId) return ar ? "اختار أخصائي التقويم." : "Choose the orthodontist.";
  return null;
}

export type OrthoPreview = { remaining: string; rows: Array<{ label: string; day: string; amount: string; paid: boolean }>; more: string };

/** The table before saving: the down payment, the first instalments, and how many follow. */
export function orthoStartPreview(f: OrthoStart, today: string, lang: Lang): OrthoPreview | null {
  if (orthoStartProblem({ ...f, doctorId: f.doctorId || "-" }, lang)) return null;
  const ar = lang === "ar";
  const p = orthoPlan(f);
  const draft: OrthoCase = { id: "draft", patientId: "", patientName: "", doctorId: "", doctorName: "", doctorHistory: [], total: p.total, downPayment: p.down, months: p.months, dueDay: p.dueDay, startDate: f.startDate, openingPaid: p.opening, labBills: [], status: "active" };
  const state = orthoState(draft, [], [], today);
  const egp = (n: number) => `${grouped(n)} ${ar ? "ج.م" : "EGP"}`;
  const day = (ymd: string) => `${dayMonth(ymd, lang)} ${ymd.slice(0, 4)}`;
  const all = state.instalments.filter((r) => r.amount > 0);
  const SHOW = 4;
  const rows = all.slice(0, SHOW).map((r) => ({ label: r.n === 0 ? (ar ? "المقدم" : "Down payment") : ar ? `قسط ${r.n}` : `Instalment ${r.n}`, day: day(r.due), amount: egp(r.amount), paid: r.status === "paid" }));
  const left = all.length - rows.length;
  const last = all[all.length - 1];
  const more = left > 0 && last ? (ar ? `و${left} قسط كمان · آخر قسط ${egp(last.amount)} يوم ${day(last.due)}` : `and ${left} more · the last one ${egp(last.amount)} on ${day(last.due)}`) : "";
  return { remaining: egp(state.remaining), rows, more };
}

/** What the route is sent. `openingPaid` only when there is some, as the website sends it. */
export function orthoStartBody(f: OrthoStart, ids: { clinicId: string; patientId: string }): Record<string, unknown> {
  const p = orthoPlan(f);
  return { action: "start-case", clinicId: ids.clinicId, patientId: ids.patientId, doctorId: f.doctorId, total: p.total, downPayment: p.down, months: p.months, dueDay: p.dueDay, startDate: f.startDate, ...(p.opening > 0 ? { openingPaid: p.opening } : {}) };
}

/** The ortho route answers in both languages at once ("English. / عربي."): the half this phone reads. */
export function orthoRefusalText(error: unknown, lang: Lang): string {
  const text = typeof error === "string" ? error.trim() : "";
  if (!text) return "";
  const parts = text.split(" / ");
  if (parts.length < 2) return text;
  return (lang === "ar" ? parts[parts.length - 1] : parts[0]).trim();
}

/**
 * What the Ortho tab offers above its cards. `moduleOn`: the clinic has the ortho-plans add-on (read
 * from the clinic record; the money answer cannot tell — it leaves ortho out whenever there is no case).
 */
export function orthoStartOffer(input: { moduleOn: boolean; hasActive: boolean; canAdd: boolean }, lang: Lang): { button: boolean; note: string } {
  const ar = lang === "ar";
  if (!input.moduleOn) return { button: false, note: ar ? "خطط التقويم مش متفعّلة للعيادة دي." : "Ortho plans are not switched on for this clinic." };
  if (input.hasActive) return { button: false, note: "" };
  if (!input.canAdd) return { button: false, note: ar ? "بداية حالة تقويم محتاجة صلاحية إضافة مدفوعات." : "Starting an ortho case needs permission to add payments." };
  return { button: true, note: "" };
}
