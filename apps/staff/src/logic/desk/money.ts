/**
 * The desk app's Money page (desk part 6), pure: today's moves, the drawer figures, who owes,
 * the expense form, and Close the day's count.
 *
 * The figures come from the live routes (`/api/finance/day-close` status: the website's own
 * cashSummary; `/api/finance/dues-followup`: the Follow-up dues page's sums). This file only words
 * and shapes them. Prototype: apps/staff/design/desk-prototype/Money.dc.html.
 */
import { RECEIPT_CATEGORY_IDS } from "@/lib/receiptScan";
import { categoryLabel, INCOME_CATEGORY_LIST } from "@/lib/expenseCategories";
import { isDeletedLedger } from "@/lib/patientLedgerBalance";

import { egp } from "./visit";

type Lang = "en" | "ar";
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const money = (n: number) => Math.round(n * 100) / 100;

/** A way of paying as the desk says it; one the desk does not know, as stored. */
function methodWord(m: string, lang: Lang): string {
  if (lang !== "ar") return m;
  return ({ Cash: "كاش", Card: "فيزا", InstaPay: "إنستاباي" } as Record<string, string>)[m] ?? m;
}

export type Summary = { cashIn: number; cashOut: number; cardIn: number; instapayIn: number; expectedCash: number };
export const EMPTY_SUMMARY: Summary = { cashIn: 0, cashOut: 0, cardIn: 0, instapayIn: 0, expectedCash: 0 };

export function readSummary(v: unknown): Summary {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return { cashIn: num(o.cashIn), cashOut: num(o.cashOut), cardIn: num(o.cardIn), instapayIn: num(o.instapayIn), expectedCash: num(o.expectedCash) };
}

/** A ledger row as read, with the time it was written in ms (0 when not yet stamped). */
export type MoneyRow = Record<string, unknown> & { id: string; atMs: number };

export type Move = {
  key: string;
  kind: "pay" | "exp" | "inc";
  title: string;
  sub: string;
  amount: number;
  atMs: number;
  patientId: string;
  date: string;
  method: string;
  /** A payment that is one ledger row: what "Fix this payment" needs. A receipt over several treatments has none. */
  fix?: { id: string; amount: number; method: string; date: string; who: string };
  /** An expense: what "Fix this expense" needs. */
  fixExp?: ExpenseFix;
  /** Other income: what "Fix this income" needs. */
  fixInc?: IncomeFix;
};

/** Other income as it stands, for its edit sheet. */
export type IncomeForm = { category: string; note: string; method: string; amount: string };
export type IncomeFix = { id: string; date: string; form: IncomeForm };

/** The income reasons, as the website's list (lib/expenseCategories). */
export const INCOME_LIST: readonly string[] = INCOME_CATEGORY_LIST.map((c) => c.id);
/** The ways other income comes in; one saved another way keeps it (shown as an extra choice). */
export const INCOME_METHODS = ["Cash", "Card", "InstaPay"] as const;

/** An expense as it stands, for the edit sheet: the form it fills, and the stored method kept apart. */
export type ExpenseFix = { id: string; date: string; method: string; form: ExpenseForm; /** The receipt photo's link, "" when none. */ photo: string };

const clockOf = (ms: number, lang: Lang) => {
  if (!ms) return "";
  const d = new Date(ms);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const ap = lang === "ar" ? (h >= 12 ? "م" : "ص") : h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${m} ${ap}`;
};

/**
 * Today's list, newest first: payments (one line per receipt, as the History tab groups them),
 * expenses and other income. Deleted rows, procedures and the insurer's own money are left out.
 */
export function movesOf(rows: readonly MoneyRow[], lang: Lang): Move[] {
  const a = lang === "ar";
  const out: Move[] = [];
  const groups = new Map<string, Move>();
  for (const r of rows) {
    if (r.deleted === true || isDeletedLedger(r)) continue;
    const type = str(r.type);
    const method = str(r.method);
    const by = str(r.addedBy);
    const at = clockOf(r.atMs, lang);
    if (type === "payment") {
      if (method === "Insurance") continue;
      const value = num(r.paid ?? r.amount);
      const gid = str(r.receiptGroupId);
      const was = gid ? groups.get(gid) : undefined;
      if (was) {
        was.amount = money(was.amount + value);
        was.atMs = Math.max(was.atMs, r.atMs);
        delete was.fix;
        continue;
      }
      const m: Move = {
        key: `p:${gid || r.id}`,
        kind: "pay",
        title: str(r.patientName) || (a ? "دفعة" : "Payment"),
        sub: [methodWord(method || "Cash", lang), at, by].filter(Boolean).join(" · "),
        amount: value,
        atMs: r.atMs,
        patientId: str(r.patientId),
        date: str(r.date),
        method: method || "Cash",
        fix: { id: r.id, amount: value, method: method || "Cash", date: str(r.date), who: str(r.patientName) },
      };
      if (gid) groups.set(gid, m);
      out.push(m);
    } else if (type === "expense" || type === "income") {
      const exp = type === "expense";
      const cat = categoryLabel(str(r.category), a);
      const note = str(r.description);
      out.push({
        key: `e:${r.id}`,
        kind: exp ? "exp" : "inc",
        title: [cat, note && note !== "No Description" ? note : ""].filter(Boolean).join(" · "),
        sub: [exp ? (a ? "مصروف" : "Expense") : a ? "إيراد" : "Income", exp ? (method === "Cash" ? (a ? "من الدرج" : "from drawer") : methodWord(method, lang)) : methodWord(method || "Cash", lang), at, by]
          .filter(Boolean)
          .join(" · "),
        amount: num(exp ? (r.cost ?? r.amount) : (r.paid ?? r.amount)),
        atMs: r.atMs,
        patientId: "",
        date: str(r.date),
        method: method || "Cash",
        ...(exp
          ? {
              fixExp: {
                id: r.id,
                date: str(r.date),
                method: method || "Cash",
                photo: str(r.receiptImageUrl),
                form: {
                  category: str(r.category),
                  note: note && note !== "No Description" ? note : "",
                  from: (method || "Cash") === "Cash" ? "Drawer" : "Card",
                  // The money of an expense is `cost` (a placeholder 0 may sit in `amount`).
                  amount: String(num(r.cost) || num(r.amount)),
                },
              } satisfies ExpenseFix,
            }
          : {
              fixInc: {
                id: r.id,
                date: str(r.date),
                form: {
                  category: str(r.category),
                  note: note && note !== "No Description" ? note : "",
                  method: method || "Cash",
                  // Income's money is `paid` (a placeholder 0 may sit in `amount`, or the other way).
                  amount: String(num(r.paid) || num(r.amount)),
                },
              } satisfies IncomeFix,
            }),
      });
    }
  }
  return out.sort((x, y) => y.atMs - x.atMs);
}

/**
 * Whether a ledger row is that branch's money, as the day-close route counts it (lib/dayClose
 * drawerBranchOf): a row with no branch belongs to the first branch. No branch chosen → every row.
 */
export function inBranch(row: Record<string, unknown>, branchId: string, firstBranchId: string): boolean {
  if (!branchId) return true;
  const own = typeof row.branchId === "string" && row.branchId ? row.branchId : firstBranchId;
  return own === branchId;
}

// --- The month -----------------------------------------------------------------------------------

/** "2026-12" → first and last day keys. */
export function monthRange(ym: string): { first: string; last: string } {
  const [y, m] = ym.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${ym}-01`, last: `${ym}-${String(days).padStart(2, "0")}` };
}

export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthName(ym: string, lang: Lang): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

export type KindFilter = "all" | "pay" | "exp" | "inc";
export type MethodFilter = "all" | "Cash" | "Card" | "InstaPay" | "other";

const methodGroup = (m: string): MethodFilter => (m === "Cash" || m === "Card" || m === "InstaPay" ? m : "other");

export type MonthDay = { date: string; moves: Move[]; inn: number; out: number };

/**
 * The month as days, newest first, after the two filters. The totals are of what is shown:
 * money in (payments and other income) and money out (expenses).
 */
export function monthView(moves: readonly Move[], kind: KindFilter, method: MethodFilter): { days: MonthDay[]; inn: number; out: number; count: number } {
  const byDay = new Map<string, MonthDay>();
  let inn = 0;
  let out = 0;
  let count = 0;
  for (const m of moves) {
    if (kind !== "all" && m.kind !== kind) continue;
    if (method !== "all" && methodGroup(m.method) !== method) continue;
    const day = byDay.get(m.date) ?? { date: m.date, moves: [], inn: 0, out: 0 };
    byDay.set(m.date, day);
    day.moves.push(m);
    count++;
    if (m.kind === "exp") {
      day.out = money(day.out + m.amount);
      out = money(out + m.amount);
    } else {
      day.inn = money(day.inn + m.amount);
      inn = money(inn + m.amount);
    }
  }
  const days = [...byDay.values()].sort((x, y) => (x.date < y.date ? 1 : -1));
  for (const d of days) d.moves.sort((x, y) => y.atMs - x.atMs);
  return { days, inn, out, count };
}

/** The four boxes on Today. */
export function boxes(s: Summary, lang: Lang): Array<{ key: string; label: string; value: string }> {
  const a = lang === "ar";
  return [
    { key: "card", label: a ? "فيزا" : "Card", value: egp(s.cardIn, lang) },
    { key: "insta", label: a ? "إنستاباي" : "InstaPay", value: egp(s.instapayIn, lang) },
    { key: "in", label: a ? "كاش دخل" : "Cash in", value: egp(s.cashIn, lang) },
    { key: "out", label: a ? "اتصرف" : "Spent", value: egp(s.cashOut, lang) },
  ];
}

// --- Who owes -----------------------------------------------------------------------------------

export type Debtor = { patientId: string; name: string; phone: string; amount: number; since: string; count: number };

/** The dues list (Follow-up dues page) as one line a patient, biggest first. */
export function debtorsOf(patients: unknown): Debtor[] {
  if (!Array.isArray(patients)) return [];
  const out: Debtor[] = [];
  for (const p of patients) {
    if (!p || typeof p !== "object") continue;
    const row = p as { patientId?: unknown; name?: unknown; phone?: unknown; items?: unknown };
    const items = Array.isArray(row.items) ? (row.items as Array<{ left?: unknown; date?: unknown }>) : [];
    const amount = money(items.reduce((s, it) => s + num(it?.left), 0));
    if (!str(row.patientId) || amount <= 0) continue;
    const since = items.map((it) => str(it?.date)).filter(Boolean).sort()[0] ?? "";
    out.push({ patientId: str(row.patientId), name: str(row.name), phone: str(row.phone), amount, since, count: items.length });
  }
  return out.sort((x, y) => y.amount - x.amount || x.name.localeCompare(y.name));
}

/** The reminder the desk sends from its own WhatsApp; the desk can change the words first. */
export function remindText(d: { name: string; amount: number }, clinicName: string, lang: Lang): string {
  const first = d.name.split(/\s+/)[0] || d.name;
  if (lang === "ar") return `أهلاً ${first}، معاك ${clinicName}. بنفكّرك إن لسه فيه ${egp(d.amount, lang)} مفتوحين على ملفك. تقدر تدفعهم في زيارتك الجاية أو بإنستاباي. شكراً!`;
  return `Hello ${first}, this is ${clinicName}. A friendly reminder that ${egp(d.amount, lang)} is still open on your file. You can pay at your next visit, or by InstaPay. Thank you!`;
}

// --- Expenses -----------------------------------------------------------------------------------


/**
 * The expense reasons, as the website's list (lib/expenseCategories) — every one the website's
 * receipt form offers (Salary is paid on the Team page; General is "Other" here).
 */
export const EXPENSE_LIST: readonly string[] = RECEIPT_CATEGORY_IDS;

export type ExpenseForm = { category: string; note: string; from: "Drawer" | "Card"; amount: string };
export const EMPTY_EXPENSE: ExpenseForm = { category: "", note: "", from: "Drawer", amount: "" };

/** "1,250" / "١٢٥٠" → 1250; anything else → NaN. */
export function amountOf(text: string): number {
  const t = text.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  return Number(t);
}

export function expenseProblem(f: ExpenseForm, lang: Lang): string {
  const a = lang === "ar";
  if (!f.category) return a ? "اختار المصروف ده لإيه." : "Choose what it was for.";
  const n = amountOf(f.amount);
  if (!(n > 0)) return a ? "اكتب المبلغ." : "Type the amount.";
  if (n > 1_000_000) return a ? "المبلغ كبير قوي." : "That amount is too big.";
  return "";
}

/** POST /api/finance/ledger create-entry. "From the drawer" is Cash; "by card" is Card. */
export function expenseBody(clinicId: string, f: ExpenseForm, branchId = ""): Record<string, unknown> {
  return {
    action: "create-entry",
    clinicId,
    ...(branchId ? { branchId } : {}),
    type: "expense",
    amount: amountOf(f.amount),
    description: f.note.trim(),
    category: f.category,
    method: f.from === "Drawer" ? "Cash" : "Card",
  };
}

/**
 * What an edited expense sends (/api/finance/ledger "update", finance.edit): only what changed.
 * The way it was paid changes only when the Drawer/Card choice changed, so an expense once paid
 * by InstaPay keeps that.
 */
export function expenseFixPatch(before: ExpenseFix, f: ExpenseForm, lang: Lang, photo: "same" | "new" | "removed" = "same"): { patch: Record<string, unknown> } | { problem: string } {
  const problem = expenseProblem(f, lang);
  if (problem) return { problem };
  const patch: Record<string, unknown> = {};
  const amount = amountOf(f.amount);
  if (Math.abs(amount - amountOf(before.form.amount)) >= 0.005) patch.amount = amount;
  if (f.category !== before.form.category) patch.category = f.category;
  if (f.note.trim() !== before.form.note.trim()) patch.description = f.note.trim();
  if (f.from !== before.form.from) patch.method = f.from === "Drawer" ? "Cash" : "Card";
  // A photo taken off is sent here; a new one is added by the screen once it has uploaded.
  if (photo === "removed") patch.receipt = null;
  if (!Object.keys(patch).length && photo === "same") return { problem: lang === "ar" ? "مفيش حاجة اتغيرت" : "Nothing changed" };
  return { patch };
}

/** What an edited income sends (/api/finance/ledger "update", finance.edit): only what changed. */
export function incomeFixPatch(before: IncomeFix, f: IncomeForm, lang: Lang): { patch: Record<string, unknown> } | { problem: string } {
  const a = lang === "ar";
  if (!f.category) return { problem: a ? "اختار الإيراد ده من إيه." : "Choose what it was from." };
  const amount = amountOf(f.amount);
  if (!(amount > 0)) return { problem: a ? "اكتب المبلغ." : "Type the amount." };
  if (amount > 1_000_000) return { problem: a ? "المبلغ كبير قوي." : "That amount is too big." };
  const patch: Record<string, unknown> = {};
  if (Math.abs(amount - amountOf(before.form.amount)) >= 0.005) patch.amount = amount;
  if (f.category !== before.form.category) patch.category = f.category;
  if (f.note.trim() !== before.form.note.trim()) patch.description = f.note.trim();
  if (f.method !== before.form.method) patch.method = f.method;
  if (!Object.keys(patch).length) return { problem: a ? "مفيش حاجة اتغيرت" : "Nothing changed" };
  return { patch };
}

// --- Close the day --------------------------------------------------------------------------------

export const NOTE_VALUES = [200, 100, 50, 20, 10, 5] as const;
export type Notes = Record<string, number>;
export const EMPTY_NOTES: Notes = { "200": 0, "100": 0, "50": 0, "20": 0, "10": 0, "5": 0 };

export function notesSum(n: Notes): number {
  return NOTE_VALUES.reduce((s, v) => s + v * (n[String(v)] || 0), 0);
}

/** What the desk counted: the typed total, else the notes; null when neither. */
export function countedOf(typed: string, notes: Notes): number | null {
  if (typed.trim()) {
    const n = amountOf(typed);
    return Number.isFinite(n) ? n : null;
  }
  const s = notesSum(notes);
  return s > 0 ? s : null;
}

export const DIFF_REASONS: Array<{ en: string; ar: string }> = [
  { en: "Gave wrong change", ar: "الباقي اتدّى غلط" },
  { en: "Paid something, no receipt", ar: "اتدفع حاجة من غير إيصال" },
  { en: "Counting mistake", ar: "غلط في العد" },
];

/** "50 EGP short", "20 EGP over", "Matches". */
export function diffWord(counted: number, expected: number, lang: Lang): { text: string; ok: boolean } {
  const d = money(counted - expected);
  if (d === 0) return { text: lang === "ar" ? "مظبوط" : "Matches", ok: true };
  const n = egp(Math.abs(d), lang);
  if (lang === "ar") return { text: d < 0 ? `ناقص ${n}` : `زيادة ${n}`, ok: false };
  return { text: d < 0 ? `${n} short` : `${n} over`, ok: false };
}

/** The close call's body; notes only when the desk counted them. */
export function closeBody(clinicId: string, date: string, counted: number, expected: number, reason: string, notes: Notes | null, branchId = ""): Record<string, unknown> {
  return {
    action: "close",
    clinicId,
    ...(branchId ? { branchId } : {}),
    date,
    countedCash: counted,
    expectedCash: expected,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
    ...(notes && notesSum(notes) > 0 ? { notes } : {}),
  };
}

/** The route's refusals in the desk's words. */
export function closeRefusal(error: string, lang: Lang): string {
  const a = lang === "ar";
  switch (error) {
    case "already-closed":
      return a ? "اليوم ده اتقفل خلاص." : "This day is already closed.";
    case "numbers-changed":
      return a ? "فيه فلوس جديدة اتسجلت. اعدّ تاني." : "New money came in meanwhile. Count again.";
    case "reason-needed":
      return a ? "اكتب سبب الفرق." : "Say why it is different.";
    case "not-enabled":
      return a ? "قفل اليوم مش متشغّل في العيادة دي." : "Close the day is off for this clinic.";
    case "bad-count":
      return a ? "العد مش مظبوط." : "That count does not look right.";
    default:
      return a ? "مقدرناش نقفل اليوم. جرّب تاني." : "Could not close the day. Try again.";
  }
}

/**
 * POST /api/finance/ledger create-receipt-entries: the same expense with its receipt photo, which the
 * phone has already put in the clinic's receipts folder (lib/receiptScan receiptFolder).
 */
/** The new receipt photo of an edited expense, as the update route takes it. */
export const receiptPatch = (photo: { receiptId: string; path: string; url: string }) => ({ receipt: { receiptId: photo.receiptId, path: photo.path, url: photo.url } });

export function expenseWithPhotoBody(clinicId: string, f: ExpenseForm, photo: { receiptId: string; path: string; url: string }, branchId = ""): Record<string, unknown> {
  return {
    action: "create-receipt-entries",
    clinicId,
    ...(branchId ? { branchId } : {}),
    receiptId: photo.receiptId,
    receiptPath: photo.path,
    receiptImageUrl: photo.url,
    method: f.from === "Drawer" ? "Cash" : "Card",
    lines: [{ category: f.category, amount: amountOf(f.amount), description: f.note.trim() }],
  };
}
