/**
 * The Money tab of the patient file — design/prototype/Profile.dc.html, read only. The totals are
 * the website's (`GET /api/patients/money`); nothing about money is worked out on the phone except
 * who paid what share, which is a sum of the route's own payment rows.
 */
import type { ToothNumbering } from "@/lib/toothNumbering";

import { dayTitle, money, shownTooth, type FileNote } from "./file";
import type { Lang } from "./format";

import type { OrthoCaseAnswer } from "./ortho";

export type MoneyAnswer = {
  totals: { cost: number; paid: number; awaitingInsurer: number; balance: number };
  rows: Array<{ id: string; type: "procedure" | "payment"; date: string; description: string; cost?: number; paid?: number; doctorName?: string; payerName?: string }>;
  /** The patient's braces case(s): only when the clinic has the ortho add-on and the patient has one. */
  ortho?: OrthoCaseAnswer[];
};

export type MoneyRow = { id: string; tag: string; tagBg: string; tagInk: string; name: string; meta: string; amount: string; ink: string };
export type MoneyView = {
  boxes: Array<{ label: string; value: string; warn: boolean }>;
  /** Real data the prototype did not have: what an insurer still owes is not the patient's debt. */
  awaiting: string;
  split: { patient: string; insurer: string; insurerName: string; patientPct: number; insurerPct: number } | null;
  charged: { rows: MoneyRow[]; count: string; total: string };
  pays: { rows: MoneyRow[]; count: string; total: string };
  owed: { label: string; value: string; bg: string; ink: string };
  agreed: { rows: MoneyRow[]; count: string; total: string };
};

export function moneyView(answer: MoneyAnswer, notes: FileNote[], numbering: ToothNumbering, today: string, lang: Lang): MoneyView {
  const ar = lang === "ar";
  // A figure, never "Included": these are sums.
  const egp = (n: number) => (n ? money(n, true, lang) : `0 ${ar ? "ج.م" : "EGP"}`);
  const { cost, paid, awaitingInsurer, balance } = answer.totals;
  const charged = answer.rows.filter((r) => r.type === "procedure" && (r.cost || 0) > 0);
  const pays = answer.rows.filter((r) => r.type === "payment");
  const insurerPaid = pays.filter((r) => r.payerName).reduce((sum, r) => sum + (r.paid || 0), 0);
  const insurers = Array.from(new Set(pays.map((r) => r.payerName).filter((x): x is string => !!x)));
  const planned = notes.filter((n) => n.stage === "planned" && (n.cost || 0) > 0);
  return {
    boxes: [
      { label: ar ? "العلاجات" : "Treatments", value: egp(cost), warn: false },
      { label: ar ? "المدفوع" : "Paid", value: egp(paid), warn: false },
      { label: ar ? "المتبقي" : "Still owed", value: egp(Math.max(0, balance)), warn: balance > 0 },
    ],
    awaiting: awaitingInsurer > 0 ? (ar ? `التأمين ما زال مدينًا للعيادة بـ ${egp(awaitingInsurer)}. لا يُحسب دينًا على المريض.` : `Insurance still owes the clinic ${egp(awaitingInsurer)}. It is not counted as the patient's debt.`) : "",
    split:
      insurerPaid > 0 && paid > 0
        ? { patient: egp(paid - insurerPaid), insurer: egp(insurerPaid), insurerName: insurers.join(" + ") || (ar ? "التأمين" : "Insurance"), patientPct: Math.round(((paid - insurerPaid) / paid) * 100), insurerPct: Math.round((insurerPaid / paid) * 100) }
        : null,
    charged: {
      rows: charged.map((r) => ({ id: r.id, tag: dayTitle(r.date, today, lang), tagBg: "#FEF3C7", tagInk: "#7A5C00", name: r.description || (ar ? "علاج" : "Treatment"), meta: [r.doctorName, r.payerName].filter(Boolean).join(" · "), amount: egp(r.cost || 0), ink: "#0F172A" })),
      count: ar ? `${charged.length} بند` : `${charged.length} ${charged.length === 1 ? "item" : "items"}`,
      total: egp(cost),
    },
    pays: {
      rows: pays.map((r) => ({ id: r.id, tag: r.payerName ? "INS" : "PAID", tagBg: r.payerName ? "#DBEAFE" : "#DCFCE7", tagInk: r.payerName ? "#1E40AF" : "#166534", name: r.description || (ar ? "دفعة" : "Payment"), meta: [dayTitle(r.date, today, lang), r.payerName].filter(Boolean).join(" · "), amount: egp(r.paid || 0), ink: "#166534" })),
      count: ar ? `${pays.length} دفعة` : `${pays.length} ${pays.length === 1 ? "payment" : "payments"}`,
      total: egp(paid),
    },
    owed:
      balance > 0
        ? { label: ar ? "المتبقي على المريض" : "Still owed by the patient", value: egp(balance), bg: "#FEF3C7", ink: "#7A5C00" }
        : balance < 0
          ? { label: ar ? "مدفوع مقدمًا (رصيد)" : "Paid in advance (credit)", value: egp(-balance), bg: "#DCFCE7", ink: "#166534" }
          : { label: ar ? "تم السداد بالكامل" : "All paid", value: egp(0), bg: "#DCFCE7", ink: "#166534" },
    agreed: {
      rows: planned.map((n) => ({ id: n.id, tag: shownTooth(n, numbering, lang), tagBg: "#F1F5F9", tagInk: "#334155", name: n.name, meta: ar ? "متفق عليه" : "agreed", amount: egp(n.cost || 0), ink: "#64748B" })),
      count: ar ? `${planned.length} بند` : `${planned.length} ${planned.length === 1 ? "item" : "items"}`,
      total: egp(planned.reduce((sum, n) => sum + (n.cost || 0), 0)),
    },
  };
}
