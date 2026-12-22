/**
 * "Insurance approval" on the booking (owner, 2026-12-19): tick which approved services this visit
 * is for, as the website's booking pop-up does. The link is stored on the visit (claimLinks); when
 * the visit is marked done, the website marks those services done on the approval (status route).
 */
import { findPayer, type Payer } from "@/lib/payers";
import { openLines, parseClaimLinks, type ClaimLink } from "@/lib/insurance/appointments";
import { isLineRemoved, parseClaim } from "@/lib/insurance/claims";

type Lang = "en" | "ar";

export type LinkLine = { line: number; label: string; amount: string };
export type LinkOffer = { claimId: string; title: string; lines: LinkLine[] };

const money = (n: number, lang: Lang) => `${Math.round(Number(n) || 0).toLocaleString("en-US")} ${lang === "ar" ? "ج.م" : "EGP"}`;

/**
 * The patient's approvals with the services this visit can be for: the ones not done yet, plus any
 * the visit is already linked to (so a tick can be taken off). Cancelled approvals are left out.
 */
export function linkOffers(docs: ReadonlyArray<{ id: string; data: unknown }>, payers: readonly Payer[], linked: readonly ClaimLink[], lang: Lang): LinkOffer[] {
  const out: LinkOffer[] = [];
  for (const d of docs) {
    const c = parseClaim(d.id, d.data);
    if (!c || c.status === "cancelled") continue;
    const mine = linked.filter((l) => l.claimId === c.id).map((l) => l.claimLine);
    const lines = [...new Set([...openLines(c), ...mine])]
      .filter((i) => i < c.lines.length && !isLineRemoved(c, i))
      .sort((x, y) => x - y)
      .map((i) => {
        const l = c.lines[i];
        return { line: i, label: l.description.trim() || l.code, amount: money(l.approvedAmount, lang) };
      });
    if (!lines.length) continue;
    const p = findPayer(payers, c.payerId);
    const company = p ? (lang === "ar" && p.nameAr ? p.nameAr : p.name) : c.payerId;
    out.push({ claimId: c.id, title: `${company} · ${c.approvalNumber}`, lines });
  }
  return out;
}

export const isLinked = (links: readonly ClaimLink[], claimId: string, line: number) => links.some((l) => l.claimId === claimId && l.claimLine === line);

export function toggleLink(links: readonly ClaimLink[], claimId: string, line: number): ClaimLink[] {
  return isLinked(links, claimId, line) ? links.filter((l) => !(l.claimId === claimId && l.claimLine === line)) : [...links, { claimId, claimLine: line }];
}

const keyOf = (links: readonly ClaimLink[]) => links.map((l) => `${l.claimId}|${l.claimLine}`).sort().join(",");
export const sameLinks = (a: readonly ClaimLink[], b: readonly ClaimLink[]) => keyOf(a) === keyOf(b);

/** The links a saved booking already has. */
export const linksOf = (row: Record<string, unknown> | null): ClaimLink[] => (row ? parseClaimLinks(row) : []);
