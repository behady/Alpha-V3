/**
 * The booking pop-up's other tabs (part 4) — design/desk-prototype/Booking.dc.html `tSvc`, `tPay`,
 * `tHist`: what this visit charged, what the patient owes and is paying for, the receipt, and the
 * patient's story so far. Pure: the pop-up hands in the patient's ledger rows and bookings.
 *
 * The money follows the website's own rules, from the same shared files:
 *   - Owed · Paid · Total are the patient file header's (`patientHeaderTotals`): an insurer's
 *     unpaid part is not the patient's debt, ortho rows belong to the ortho case.
 *   - What a treatment still wants from the patient: the patient's part (`patientPortion`) less the
 *     patient's own payments linked to it (the insurer's collections are the insurer's).
 *   - One payment over several ticked treatments fills the OLDEST first, anything beyond is on
 *     account, all under one receipt number (`splitPaymentOldestFirst`, as the website's pay pop-up).
 */
import { checkAllocation } from "@/lib/paymentAllocation";
import { allocationsOf, money2, splitPaymentOldestFirst, type Allocation } from "@/lib/paymentSplit";
import { isDeletedLedger, patientHeaderTotals } from "@/lib/patientLedgerBalance";
import { INSURER_PAYMENT_METHOD, isCompanyRow, patientPortion } from "@/lib/ledgerInsurer";
import { isOrthoRow } from "@/lib/ortho/isOrthoRow";
import { parseLedgerProcedureDescription } from "@/lib/ledgerProcedureParse";
import { normalizeAppointmentStatus } from "@/lib/appointmentStages";

import type { Row } from "../access";
import { grouped } from "../file";

type Lang = "en" | "ar";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** "1,200 EGP" / "1,200 ج.م"; zero as a real zero, never "Included": these are sums. */
export function egp(n: number, lang: Lang): string {
  const v = Math.round(money2(n));
  return `${v < 0 ? "-" : ""}${grouped(Math.abs(v))} ${lang === "ar" ? "ج.م" : "EGP"}`;
}

/** A ledger row's treatment name and its teeth, as the receipt prints them. */
export function serviceAndTeeth(description: unknown): { service: string; teeth: string } {
  const parsed = parseLedgerProcedureDescription(String(description || ""));
  const service = parsed.procedureLine === "—" ? "" : parsed.procedureLine.trim();
  const teeth = (parsed.teeth || "").trim();
  return { service, teeth: teeth && !/^gen$/i.test(teeth) ? teeth : "" };
}

export type LedgerRow = Record<string, unknown> & { id: string; type?: unknown };

/** The patient's live rows: deleted and cancelled rows and the ortho case's own money left out. */
export function liveRows(rows: readonly LedgerRow[]): LedgerRow[] {
  return rows.filter((r) => !isDeletedLedger(r) && !isOrthoRow(r));
}

export type Owing = {
  id: string;
  date: string;
  service: string;
  teeth: string;
  /** What the patient still owes on it. */
  due: number;
  /** Its patient part (the figure "of …" is shown against). */
  part: number;
  /** The whole charge and what is already linked to it: the server's own allocation check. */
  cost: number;
  linked: number;
  doctorName: string;
  appointmentId: string;
};

/** Treatments the patient still owes on, oldest first (the order the money fills them). */
export function owingOf(rows: readonly LedgerRow[]): Owing[] {
  const live = liveRows(rows);
  const pays = live.filter((r) => r.type === "payment");
  const out: Owing[] = [];
  for (const r of live) {
    if (r.type !== "procedure") continue;
    // A company row (no paper, e.g. GASCO) is the company's: the route refuses the patient's cash on it.
    if (isCompanyRow(r as { claimId?: unknown; payerId?: unknown })) continue;
    const linked = pays.filter((p) => str(p.procedureId) === r.id);
    const mine = linked.filter((p) => str(p.method) !== INSURER_PAYMENT_METHOD).reduce((t, p) => t + num(p.paid), 0);
    const part = money2(patientPortion(r));
    const due = money2(part - mine);
    if (due < 0.01) continue;
    const named = serviceAndTeeth(r.description);
    out.push({
      id: r.id,
      date: str(r.date),
      service: named.service || str(r.description),
      teeth: named.teeth,
      due,
      part,
      cost: money2(num(r.cost) || num(r.amount)),
      linked: money2(linked.reduce((t, p) => t + num(p.paid), 0)),
      doctorName: str(r.doctorName),
      appointmentId: str(r.appointmentId),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type Totals = { owed: number; paid: number; total: number };

/** Owed · Paid · Total, as the website's patient file header shows them. */
export function totalsOf(rows: readonly LedgerRow[]): Totals {
  const h = patientHeaderTotals(rows.filter((r) => !isDeletedLedger(r)));
  return { owed: money2(h.balance), paid: money2(h.paid), total: money2(h.billed) };
}

export type VisitService = { id: string; tooth: string; tx: string; meta: string; price: string; amount: number };

/** The treatments charged on this visit (the Service tab): rows linked to the booking, or, for a
 *  booking of today, the patient's charges dated today by the same dentist with no booking. */
export function visitServices(
  rows: readonly LedgerRow[],
  appt: { id: string; date: string; doctorName: string },
  lang: Lang,
): VisitService[] {
  return liveRows(rows)
    .filter((r) => r.type === "procedure")
    .filter((r) => {
      const linked = str(r.appointmentId);
      if (linked) return linked === appt.id;
      return str(r.date) === appt.date && (!appt.doctorName || str(r.doctorName) === appt.doctorName);
    })
    .map((r) => {
      const named = serviceAndTeeth(r.description);
      const payer = str(r.payerName);
      const meta = [str(r.doctorName), payer && str(r.payerId) !== "private" ? payer : ""].filter(Boolean).join(" · ");
      const amount = money2(num(r.cost) || num(r.amount));
      return { id: r.id, tooth: named.teeth, tx: named.service || str(r.description), meta, price: egp(amount, lang), amount };
    });
}

// ------------------------------------------------------------------------------------------------
// Taking a payment
// ------------------------------------------------------------------------------------------------

export type Method = "Cash" | "Card" | "InstaPay";
export const METHODS: Method[] = ["Cash", "Card", "InstaPay"];

export function methodWord(m: Method, lang: Lang): string {
  if (lang !== "ar") return m;
  return m === "Cash" ? "كاش" : m === "Card" ? "فيزا" : "إنستاباي";
}

/** What "Take payment" sends to /api/finance/ledger, or why it cannot yet. */
export type PayCall =
  | { ok: true; body: Record<string, unknown>; parts: Array<{ owingId: string | null; amount: number }> }
  | { ok: false; warn: string };

/**
 * The website's pay pop-up, rule for rule (QuickPaymentModal): one ticked treatment the money fits
 * is one row linked to it; several ticked, or more than the one owes, is ONE payment split oldest
 * first with the rest on account; nothing ticked is money on account.
 */
export function payCall(args: {
  clinicId: string;
  patient: { id: string; name: string };
  owing: readonly Owing[];
  ticked: readonly string[];
  amount: string;
  method: Method;
  branchId?: string;
  lang: Lang;
}): PayCall {
  const ar = args.lang === "ar";
  const amount = money2(Number(String(args.amount).replace(/[^\d.]/g, "")));
  if (!(amount >= 0.01)) return { ok: false, warn: ar ? "اكتب المبلغ" : "Type the amount" };
  const chosen = args.owing.filter((o) => args.ticked.includes(o.id));
  const base = {
    action: "create-payment",
    clinicId: args.clinicId,
    patientId: args.patient.id,
    patientName: args.patient.name,
    amount,
    method: args.method,
    ...(args.branchId ? { branchId: args.branchId } : {}),
  };
  const onAccountWords = ar ? "دفعة تحت الحساب" : "Payment on account";
  if (chosen.length === 0) {
    return {
      ok: true,
      body: { ...base, description: onAccountWords, procedureId: null, category: "Advance Payment" },
      parts: [{ owingId: null, amount }],
    };
  }
  const one = chosen.length === 1 ? chosen[0] : null;
  if (one && checkAllocation({ cost: one.cost, otherPaymentsTotal: one.linked, amount }).ok && amount <= one.due + 0.005) {
    return {
      ok: true,
      body: {
        ...base,
        description: `${ar ? "تسديد دفعة لـ" : "Payment for"}: ${one.service}${one.teeth ? ` (T: ${one.teeth})` : ""}`,
        procedureId: one.id,
        category: "Treatment Payment",
      },
      parts: [{ owingId: one.id, amount }],
    };
  }
  const allocations: Allocation[] = allocationsOf(
    splitPaymentOldestFirst(
      chosen.map((o) => ({ id: o.id, date: o.date, remaining: o.due })),
      amount,
    ),
  );
  if (allocations.length === 1 && allocations[0].procedureId === null) {
    return { ok: true, body: { ...base, description: onAccountWords, procedureId: null, category: "Advance Payment" }, parts: [{ owingId: null, amount }] };
  }
  if (allocations.length === 1) {
    const only = chosen.find((o) => o.id === allocations[0].procedureId)!;
    return {
      ok: true,
      body: { ...base, description: `${ar ? "تسديد دفعة لـ" : "Payment for"}: ${only.service}`, procedureId: only.id, category: "Treatment Payment" },
      parts: [{ owingId: only.id, amount }],
    };
  }
  return {
    ok: true,
    body: { ...base, description: onAccountWords, procedureId: null, allocations },
    parts: allocations.map((p) => ({ owingId: p.procedureId, amount: p.amount })),
  };
}

/** What the ticked treatments still owe, each on its own. */
export function tickedTotal(owing: readonly Owing[], ticked: readonly string[]): number {
  return money2(owing.filter((o) => ticked.includes(o.id)).reduce((t, o) => t + o.due, 0));
}

/**
 * What the amount box starts at: what the ticks owe, but never more than the patient owes in all.
 * Money already paid on account (not linked to a treatment) leaves the treatments' own figures
 * standing; the account as a whole is what the patient is asked for.
 */
export function startAmount(owing: readonly Owing[], ticked: readonly string[], owed: number): number {
  return money2(Math.max(0, Math.min(tickedTotal(owing, ticked), owed)));
}

/** The line shown when the patient has money on account that the treatment figures do not show. */
export function creditLine(owing: readonly Owing[], owed: number, firstName: string, lang: Lang): string {
  const all = money2(owing.reduce((t, o) => t + o.due, 0));
  const credit = money2(all - Math.max(0, owed));
  if (credit < 1) return "";
  return lang === "ar" ? `${firstName} دافع ${egp(credit, lang)} تحت الحساب قبل كده` : `${firstName} already has ${egp(credit, lang)} paid on account`;
}

/** The line under the amount when it is more than the ticked treatments owe. */
export function overLine(owing: readonly Owing[], ticked: readonly string[], amountText: string, lang: Lang): string {
  const amount = money2(Number(String(amountText).replace(/[^\d.]/g, "")));
  const total = tickedTotal(owing, ticked);
  if (!ticked.length || !(amount > total + 0.005)) return "";
  const extra = egp(amount - total, lang);
  return lang === "ar" ? `${extra} زيادة هتتسجّل تحت الحساب` : `${extra} more goes on account`;
}

// ------------------------------------------------------------------------------------------------
// The receipt
// ------------------------------------------------------------------------------------------------

export type ReceiptLine = { service: string; teeth: string; amount: number };
export type Receipt = { number: string; date: string; amount: number; method: Method; lines: ReceiptLine[]; paymentId: string };

/** The receipt of the payment just taken, from what was sent and what the website answered. */
export function receiptOf(
  call: Extract<PayCall, { ok: true }>,
  owing: readonly Owing[],
  answer: { id?: unknown; receiptNumber?: unknown; date?: unknown },
  today: string,
): Receipt {
  const byId = new Map(owing.map((o) => [o.id, o]));
  const lines = call.parts.map((p) => {
    const o = p.owingId ? byId.get(p.owingId) : undefined;
    return { service: o ? o.service : "", teeth: o ? o.teeth : "", amount: p.amount };
  });
  const id = str(answer.id);
  return {
    paymentId: id,
    number: str(answer.receiptNumber) || (id ? `R-${id.slice(-6).toUpperCase()}` : ""),
    date: /^\d{4}-\d{2}-\d{2}$/.test(str(answer.date)) ? str(answer.date) : today,
    amount: num(call.body.amount),
    method: call.body.method as Method,
    lines,
  };
}

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const arDigits = (v: string) => v.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);
const slipDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v || "";
};

/**
 * The receipt text sent on WhatsApp — word for word the website's (src/lib/receiptShare.ts
 * `receiptWhatsAppText`), so a patient gets the same receipt from either.
 */
export function receiptText(r: Receipt, opts: { clinicName: string; patientName: string; lang: Lang }): string {
  const ar = opts.lang === "ar";
  const currency = ar ? "ج.م" : "EGP";
  const LRM = "‎";
  const fmt = (n: number) => (ar ? arDigits(n.toLocaleString("en-US", { maximumFractionDigits: 2 })) : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
  const money = (n: number) => `${LRM}${fmt(n)} ${currency}`;
  const lines = r.lines.map((l) => {
    const what = l.service ? `${l.service}${l.teeth ? (ar ? ` (سن ${l.teeth})` : ` (tooth ${l.teeth})`) : ""}` : ar ? "دفعة تحت الحساب" : "Payment on account";
    return `• ${what}: ${money(l.amount)}`;
  });
  const date = ar ? arDigits(slipDate(r.date)) : slipDate(r.date);
  return ar
    ? [`🧾 *إيصال استلام نقدية*`, `🏥 ${opts.clinicName}`, `👤 ${opts.patientName}`, `رقم الإيصال: ${LRM}${r.number}`, `التاريخ: ${date}`, `المبلغ: *${money(r.amount)}*`, ...(lines.length ? ["", "وذلك عن:", ...lines] : []), "", `شكراً لثقتك 💙`].join("\n")
    : [`🧾 *Payment receipt*`, `🏥 ${opts.clinicName}`, `👤 ${opts.patientName}`, `Receipt no: ${r.number}`, `Date: ${date}`, `Amount: *${money(r.amount)}*`, ...(lines.length ? ["", "For:", ...lines] : []), "", `Thank you 💙`].join("\n");
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** A small paper receipt for the desk printer (AirPrint / Android print). */
export function receiptHtml(r: Receipt, opts: { clinicName: string; patientName: string; takenBy: string; lang: Lang }): string {
  const ar = opts.lang === "ar";
  const rows = r.lines
    .map((l) => {
      const what = l.service ? `${l.service}${l.teeth ? ` · ${l.teeth}` : ""}` : ar ? "تحت الحساب" : "On account";
      return `<tr><td>${esc(what)}</td><td class="n">${esc(egp(l.amount, opts.lang))}</td></tr>`;
    })
    .join("");
  return `<!DOCTYPE html><html dir="${ar ? "rtl" : "ltr"}"><head><meta charset="utf-8"><style>
body{font-family:${ar ? "Cairo," : ""}Arial,sans-serif;margin:24px;color:#111318;font-size:14px}
h1{font-size:18px;margin:0 0 4px}.sub{color:#64748B;font-size:12px;margin-bottom:12px}
table{width:100%;border-collapse:collapse}td{padding:6px 0;border-bottom:1px dashed #CBD5E1}.n{text-align:${ar ? "left" : "right"};white-space:nowrap}
.tot td{border:none;font-weight:700;padding-top:10px}.foot{margin-top:16px;color:#64748B;font-size:12px}
</style></head><body>
<h1>${esc(opts.clinicName)}</h1>
<div class="sub">${ar ? "إيصال" : "Receipt"} ${esc(r.number)} · ${esc(slipDate(r.date))}</div>
<table><tr><td>${ar ? "المريض" : "Patient"}</td><td class="n">${esc(opts.patientName)}</td></tr>${rows}
<tr class="tot"><td>${ar ? "المدفوع" : "Paid"} · ${esc(methodWord(r.method, opts.lang))}</td><td class="n">${esc(egp(r.amount, opts.lang))}</td></tr></table>
<div class="foot">${ar ? `استلمها ${esc(opts.takenBy)} · شكراً` : `Taken by ${esc(opts.takenBy)} · thank you`}</div>
</body></html>`;
}

// ------------------------------------------------------------------------------------------------
// History
// ------------------------------------------------------------------------------------------------

export type HistoryItem = { key: string; when: string; what: string; who: string; dot: string; sort: string };

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

export function shortDate(ymd: string, today: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  if (ymd === today) return lang === "ar" ? "النهارده" : "Today";
  const month = (lang === "ar" ? MONTHS_AR : MONTHS_EN)[Number(m[2]) - 1];
  const sameYear = m[1] === today.slice(0, 4);
  return `${Number(m[3])} ${month}${sameYear ? "" : ` ${m[1]}`}`;
}

function statusWord(status: string, lang: Lang): string {
  const ar = lang === "ar";
  switch (status) {
    case "Completed":
      return ar ? "خلص" : "Done";
    case "Cancelled":
      return ar ? "اتلغى" : "Cancelled";
    case "No Show":
      return ar ? "ماجاش" : "No-show";
    case "Rescheduled":
      return ar ? "اتنقل" : "Moved";
    case "In Chair":
    case "Checking Out":
      return ar ? "في الكرسي" : "In the chair";
    case "Checked In":
    case "Waiting":
      return ar ? "وصل" : "Arrived";
    default:
      return ar ? "محجوز" : "Booked";
  }
}

/**
 * The History tab: every booking and every payment of the patient, newest first. A booking shows
 * its reason and what came of it; a payment its amount and method.
 */
export function historyOf(
  bookings: ReadonlyArray<Row & { id: string }>,
  rows: readonly LedgerRow[],
  today: string,
  lang: Lang,
): HistoryItem[] {
  const ar = lang === "ar";
  const out: HistoryItem[] = [];
  for (const b of bookings) {
    const date = str(b.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const status = normalizeAppointmentStatus(str(b.status));
    const reason = str(b.treatment) || (ar ? "زيارة" : "Visit");
    const upcoming = date >= today && !["Completed", "Cancelled", "No Show", "Rescheduled"].includes(status);
    const dot = status === "Completed" ? "#16A34A" : status === "Cancelled" || status === "Rescheduled" ? "#CBD5E1" : status === "No Show" ? "#EA580C" : upcoming ? "#FACC15" : "#93C5FD";
    out.push({
      key: `b:${b.id}`,
      when: `${shortDate(date, today, lang)}${str(b.time) ? ` · ${str(b.time)}` : ""}`,
      what: `${reason} · ${statusWord(status, lang)}`,
      who: str(b.doctorName),
      dot,
      sort: `${date} ${str(b.time)}`,
    });
  }
  // One payment over several treatments is several rows under one receipt: one line here.
  const groups = new Map<string, LedgerRow[]>();
  for (const r of liveRows(rows)) {
    if (r.type !== "payment" || !str(r.date)) continue;
    const k = str(r.receiptGroupId) || r.id;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [k, parts] of groups) {
    const r = parts[0];
    const date = str(r.date);
    const method = str(r.method);
    const paid = parts.reduce((t, p) => t + num(p.paid), 0);
    out.push({
      key: `p:${k}`,
      when: shortDate(date, today, lang),
      what: `${ar ? "دفع" : "Paid"} ${egp(paid, lang)}${method ? ` · ${method === INSURER_PAYMENT_METHOD ? (ar ? "التأمين" : "Insurance") : methodWord(method as Method, lang)}` : ""}`,
      who: str(r.addedBy) || "",
      dot: "#111318",
      sort: `${date} ~`,
    });
  }
  return out.sort((a, b) => b.sort.localeCompare(a.sort));
}
