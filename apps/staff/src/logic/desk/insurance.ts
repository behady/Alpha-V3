/**
 * The desk's Insurance page (desk part 9b), pure and read-only: the insurers' approvals the
 * website saved (`insurance_claims`, read through the website's own `parseClaim`) —
 *   - Open: approved, the work not done yet (newest first);
 *   - This month: finished or treated this month, waiting for the company's sheet.
 * Reading a new approval from its paper (AI), the patient's-share button and the month's sheet stay
 * on the website; this page says so.
 */
import { parseClaim, shareMayBeOpen, type InsuranceClaim } from "@/lib/insurance/claims";
import { findPayer, type Payer } from "@/lib/payers";

import { dayShort, type Lang } from "../format";

export type InsTab = "open" | "month";

export const INS_TABS: Array<{ id: InsTab; en: string; ar: string; emptyEn: string; emptyAr: string }> = [
  { id: "open", en: "Open approvals", ar: "موافقات مفتوحة", emptyEn: "No open approvals.", emptyAr: "مفيش موافقات مفتوحة." },
  { id: "month", en: "This month", ar: "الشهر ده", emptyEn: "Nothing finished this month yet.", emptyAr: "لسه مفيش حاجة خلصت الشهر ده." },
];

export function readClaims(docs: ReadonlyArray<{ id: string; data: unknown }>): InsuranceClaim[] {
  const out: InsuranceClaim[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const c = parseClaim(d.id, d.data);
    if (c) out.push(c);
  }
  return out;
}

const monthOf = (ymd: string | null | undefined) => (ymd ? ymd.slice(0, 7) : "");

const inTab = (c: InsuranceClaim, tab: InsTab, today: string) => {
  if (c.status === "cancelled") return false;
  if (tab === "open") return c.status === "approved";
  const m = monthOf(today);
  return (c.status === "treated" || c.status === "sent") && (monthOf(c.finishedDate) === m || monthOf(c.treatedDate) === m || c.sheetMonth === m);
};

export type InsRow = {
  id: string;
  patientId: string;
  name: string;
  company: string;
  line: string;
  when: string;
  amount: string;
  share: string;
  sent: boolean;
};

const money = (n: number, lang: Lang) => `${Math.round(n).toLocaleString("en-US")} ${lang === "ar" ? "ج" : "EGP"}`;

export function insRows(claims: readonly InsuranceClaim[], payers: readonly Payer[], tab: InsTab, today: string, lang: Lang): InsRow[] {
  const a = lang === "ar";
  return claims
    .filter((c) => inTab(c, tab, today))
    .sort((x, y) => (tab === "open" ? y.approvalDate.localeCompare(x.approvalDate) : (y.finishedDate || y.treatedDate || "").localeCompare(x.finishedDate || x.treatedDate || "")))
    .map((c) => {
      const live = c.lines.filter((_, i) => !c.removedLines[i]);
      const first = live[0]?.description?.trim() || "";
      const more = live.length > 1 ? (a ? ` + ${live.length - 1} كمان` : ` + ${live.length - 1} more`) : "";
      const day = tab === "open" ? c.approvalDate : c.finishedDate || c.treatedDate || c.approvalDate;
      return {
        id: c.id,
        patientId: c.patientId,
        name: c.patientName || c.paperPatientName || (a ? "مريض" : "Patient"),
        company: findPayer(payers, c.payerId)?.name || c.payerId,
        line: `${first || (a ? "خدمات" : "Services")}${more}`,
        when: tab === "open" ? (a ? `موافقة ${c.approvalNumber} · ${dayShort(day, lang)}` : `Approval ${c.approvalNumber} · ${dayShort(day, lang)}`) : a ? `خلصت ${dayShort(day, lang)}` : `Finished ${dayShort(day, lang)}`,
        amount: money(c.totals.approved, lang),
        share: shareMayBeOpen(c) ? (a ? `نصيب المريض ${money(c.totals.patientShare, lang)}` : `Patient's share ${money(c.totals.patientShare, lang)}`) : "",
        sent: c.status === "sent",
      };
    });
}

export function insCounts(claims: readonly InsuranceClaim[], today: string): Record<InsTab, number> {
  return { open: claims.filter((c) => inTab(c, "open", today)).length, month: claims.filter((c) => inTab(c, "month", today)).length };
}

/** "This month: 12,400 EGP approved, not sent yet". */
export function monthLine(claims: readonly InsuranceClaim[], today: string, lang: Lang): string {
  const rows = claims.filter((c) => inTab(c, "month", today) && c.status !== "sent");
  if (!rows.length) return "";
  const sum = rows.reduce((t, c) => t + c.totals.approved, 0);
  return lang === "ar" ? `الشهر ده: ${money(sum, lang)} موافق عليها، لسه ما اتبعتتش` : `This month: ${money(sum, lang)} approved, not sent yet`;
}

// --- Mark the month as sent -----------------------------------------------------------------------

export type SendGroup = { payerId: string; company: string; ids: string[]; total: number; totalText: string };

/**
 * This month's finished approvals not sent yet, one group per insurer, biggest first — what the
 * website's "Mark all as sent" marks for that insurer's month.
 */
export function sendGroups(claims: readonly InsuranceClaim[], payers: readonly Payer[], today: string, lang: Lang): SendGroup[] {
  const by = new Map<string, SendGroup>();
  for (const c of claims) {
    if (c.status !== "treated" || !inTab(c, "month", today)) continue;
    const g = by.get(c.payerId) ?? { payerId: c.payerId, company: findPayer(payers, c.payerId)?.name || c.payerId, ids: [], total: 0, totalText: "" };
    by.set(c.payerId, g);
    g.ids.push(c.id);
    g.total += c.totals.approved;
  }
  return [...by.values()].sort((x, y) => y.total - x.total).map((g) => ({ ...g, totalText: money(g.total, lang) }));
}

/** PATCH /api/insurance/claims: one approval marked as sent (as the website's ClaimsExportBar). */
export function sentPatchBody(clinicId: string, claimId: string): Record<string, unknown> {
  return { clinicId, claimId, patch: { status: "sent" } };
}
