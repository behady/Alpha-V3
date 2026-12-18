/**
 * The desk patient file's extra tabs (owner, 2026-12-18: "as the web app"): Finance, Insurance and
 * Notes. Pure and read-only; the patient's money is still taken on the Payment tab (through the
 * website's route), approvals and notes are still written on the website.
 *
 * - Finance: one line per treatment, newest first — what it cost the patient, what they paid
 *   against it, what is left — and a tap drops down the payments linked to it. Payments not linked
 *   to any treatment ("on account") are listed after. Filter: all / unpaid / paid.
 * - Insurance: the patient's approvals, each with its services, the approved amount and the
 *   patient's share.
 * - Notes: every note typed about the patient, in one timeline (as the website's Notes tab): the
 *   dentist's treatment notes, the visit notes on bookings, notes on the tooth chart, allergies and
 *   medical history.
 */
import { INSURER_PAYMENT_METHOD, isCompanyRow, patientPortion } from "@/lib/ledgerInsurer";
import { parseClaim, shareStillOpen, type InsuranceClaim } from "@/lib/insurance/claims";
import { linesOf } from "@/lib/noteLines";
import { findPayer, type Payer } from "@/lib/payers";

import type { Row } from "../access";
import { egp, liveRows, serviceAndTeeth, type LedgerRow } from "./visit";

type Lang = "en" | "ar";
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

// --- Finance -----------------------------------------------------------------------------------------

export type FinPay = { id: string; date: string; amount: number; method: string; insurer: boolean };
export type FinLine = {
  id: string;
  date: string;
  service: string;
  teeth: string;
  doctor: string;
  /** The patient's part of the charge, what they paid against it, what is left. */
  part: number;
  paid: number;
  left: number;
  /** An insurer or company pays the rest. */
  payer: string;
  pays: FinPay[];
};
export type FinFilter = "all" | "open" | "paid";

const payOf = (p: LedgerRow): FinPay => ({
  id: p.id,
  date: str(p.date),
  amount: r2(num(p.paid) || num(p.amount)),
  method: str(p.method) || "Cash",
  insurer: str(p.method) === INSURER_PAYMENT_METHOD,
});

export function financeOf(rows: readonly LedgerRow[]): { lines: FinLine[]; loose: FinPay[] } {
  const live = liveRows(rows);
  const pays = live.filter((r) => r.type === "payment");
  const procs = live.filter((r) => r.type === "procedure");
  const ids = new Set(procs.map((r) => r.id));
  const lines = procs.map((r) => {
    const linked = pays.filter((p) => str(p.procedureId) === r.id).map(payOf);
    const company = isCompanyRow(r as { claimId?: unknown; payerId?: unknown });
    const part = company ? 0 : r2(patientPortion(r));
    const paid = r2(linked.filter((p) => !p.insurer).reduce((t, p) => t + p.amount, 0));
    const named = serviceAndTeeth(r.description);
    return {
      id: r.id,
      date: str(r.date),
      service: named.service || str(r.description) || "—",
      teeth: named.teeth,
      doctor: str(r.doctorName),
      part,
      paid,
      left: r2(Math.max(0, part - paid)),
      payer: str(r.payerName) || (str(r.payerId) && str(r.payerId) !== "private" ? str(r.payerId) : ""),
      pays: linked.sort((a, b) => b.date.localeCompare(a.date)),
    };
  });
  const loose = pays.filter((p) => !ids.has(str(p.procedureId))).map(payOf);
  return {
    lines: lines.sort((a, b) => b.date.localeCompare(a.date)),
    loose: loose.sort((a, b) => b.date.localeCompare(a.date)),
  };
}

export function finFilter(lines: readonly FinLine[], f: FinFilter): FinLine[] {
  if (f === "open") return lines.filter((l) => l.left >= 0.01);
  if (f === "paid") return lines.filter((l) => l.left < 0.01);
  return [...lines];
}

export function methodName(m: string, lang: Lang): string {
  const a = lang === "ar";
  if (m === INSURER_PAYMENT_METHOD) return a ? "شركة التأمين" : "Insurer";
  if (m === "Cash") return a ? "كاش" : "Cash";
  if (m === "Card") return a ? "فيزا" : "Card";
  if (m === "InstaPay") return a ? "إنستاباي" : "InstaPay";
  return m;
}

export const money = egp;

// --- Insurance ---------------------------------------------------------------------------------------

export type ClaimCard = {
  id: string;
  company: string;
  number: string;
  date: string;
  status: string;
  statusInk: string;
  lines: Array<{ text: string; approved: number; share: number }>;
  approved: number;
  share: number;
  /** What the patient still owes of the share: null while the rows load, 0 when nothing. */
  openShare: number | null;
  /** The share can be taken now (a treated or sent approval with share still open). */
  canCollect: boolean;
  /** "Collected on 2026-12-03" when the Collect button was used. */
  collectedOn: string;
  /** The services still on the approval with no dentist chosen: the share cannot be taken until one is. */
  noDentist: number[];
};

const CLAIM_WORD: Record<InsuranceClaim["status"], [string, string, string]> = {
  approved: ["Approved · not done yet", "موافقة · لسه ما اتعملتش", "#1D4ED8"],
  treated: ["Treated", "اتعملت", "#166534"],
  sent: ["Sent to the company", "اتبعتت للشركة", "#166534"],
  cancelled: ["Cancelled", "اتلغت", "#94A3B8"],
};

export function claimCards(docs: ReadonlyArray<{ id: string; data: unknown }>, payers: readonly Payer[], lang: Lang, ledger: readonly LedgerRow[] | null = null): ClaimCard[] {
  const a = lang === "ar";
  // The patient's own rows decide what is still open (lib/insurance/claims shareStillOpen):
  // a row that is gone reads as null, as the claims route skips it.
  const byId = new Map<string, Record<string, unknown> | null>();
  if (ledger) for (const r of ledger) byId.set(r.id, r);
  return docs
    .map((d) => parseClaim(d.id, d.data))
    .filter((c): c is InsuranceClaim => !!c)
    .sort((x, y) => y.approvalDate.localeCompare(x.approvalDate))
    .map((c) => {
      const w = CLAIM_WORD[c.status];
      return {
        id: c.id,
        company: findPayer(payers, c.payerId)?.name || c.payerId,
        number: c.approvalNumber,
        date: c.approvalDate,
        status: a ? w[1] : w[0],
        statusInk: w[2],
        lines: c.lines
          .map((l, i) => ({ l, i }))
          .filter(({ i }) => !c.removedLines[i])
          .map(({ l }) => ({ text: l.description || l.code, approved: l.approvedAmount, share: l.patientShare })),
        approved: c.totals.approved,
        share: c.totals.patientShare,
        ...(() => {
          if (!ledger) return { openShare: null, canCollect: false };
          const rows = new Map(Object.values(c.ledgerIds).map((l) => [l.ledgerId, byId.get(l.ledgerId) ?? null] as const));
          const open = shareStillOpen(c, rows);
          return { openShare: open, canCollect: (c.status === "treated" || c.status === "sent") && (open ?? 0) > 0.009 };
        })(),
        collectedOn: c.shareCollected?.date ?? "",
        noDentist: c.lines.map((_, i) => i).filter((i) => !c.removedLines[i] && !c.dentists[i]),
      };
    });
}

// --- Notes -------------------------------------------------------------------------------------------

export type NoteItem = { key: string; ms: number | null; title: string; body: string; who: string; chips: string[]; kind: "clinical" | "visit" | "tooth" | "file" };

const msOf = (v: unknown): number | null => {
  if (v && typeof v === "object") {
    const o = v as { toMillis?: () => number; seconds?: number };
    if (typeof o.toMillis === "function") return o.toMillis();
    if (typeof o.seconds === "number") return o.seconds * 1000;
  }
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const t = Date.parse(v.trim().length <= 10 ? `${v.trim()}T12:00:00` : v.trim());
    return Number.isNaN(t) ? null : t;
  }
  return null;
};

export function notesOf(
  src: { clinical: ReadonlyArray<{ id: string; data: unknown }>; bookings: readonly Row[]; patient: Record<string, unknown> | null },
  lang: Lang,
): NoteItem[] {
  const a = lang === "ar";
  const out: NoteItem[] = [];
  for (const { id, data } of src.clinical) {
    const n = (data ?? {}) as Record<string, unknown>;
    const body = str(n.note);
    if (!body) continue;
    const chips: string[] = [];
    const tooth = str(n.tooth);
    if (tooth && tooth !== "Gen") chips.push(a ? `سن ${tooth}` : `Tooth ${tooth}`);
    out.push({
      key: `c_${id}`,
      ms: msOf(n.date) ?? msOf(n.createdAt),
      title: str(n.procedure) || str(n.title) || (a ? "ملاحظة الدكتور" : "Dentist's note"),
      body,
      who: str(n.createdByName) || str(n.doctor),
      chips,
      kind: "clinical",
    });
  }
  for (const b of src.bookings) {
    const lines = linesOf(b).filter((l) => l.kind !== "system" && str(l.text));
    for (const l of lines) {
      out.push({
        key: `v_${String(b.id ?? "")}_${l.id}`,
        ms: l.at || msOf(b.date),
        title: str(b.treatment) || (a ? "ملاحظة على الحجز" : "Visit note"),
        body: l.text,
        who: l.name,
        chips: [str(b.date), str(b.time)].filter(Boolean),
        kind: "visit",
      });
    }
  }
  const p = src.patient ?? {};
  const teeth = p.teethData && typeof p.teethData === "object" ? (p.teethData as Record<string, Record<string, unknown>>) : {};
  for (const [tooth, d] of Object.entries(teeth)) {
    const body = str(d?.notes);
    if (!body) continue;
    out.push({ key: `t_${tooth}`, ms: msOf(d?.notesAt), title: a ? `السن ${tooth}` : `Tooth ${tooth}`, body, who: str(d?.notesBy), chips: [], kind: "tooth" });
  }
  const allergies = str(p.allergies);
  if (allergies) out.push({ key: "f_allergies", ms: msOf(p.medicalNotesAt), title: a ? "الحساسية" : "Allergies", body: allergies, who: str(p.medicalNotesBy), chips: [], kind: "file" });
  const history = str(p.medicalHistory);
  if (history && history !== "None (Healthy)") out.push({ key: "f_history", ms: msOf(p.medicalNotesAt), title: a ? "التاريخ المرضي" : "Medical history", body: history, who: str(p.medicalNotesBy), chips: [], kind: "file" });
  // Newest first; undated (the file's standing facts) last.
  return out.sort((x, y) => (y.ms ?? -1) - (x.ms ?? -1));
}

/** "Thu 17 Dec 2026" for a note's date; "" when it has none. */
export function noteDate(ms: number | null, lang: Lang): string {
  if (ms === null) return "";
  return new Date(ms).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
}
