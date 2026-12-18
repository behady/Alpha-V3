/**
 * "New approval from its paper" on the desk phone (owner, 2026-12-18): photo → the website's AI
 * reading (`/api/insurance/read`) → a short review → saved through `/api/insurance/claims`, exactly
 * the body the website's confirm card sends. What the phone cannot do is say so: a paper that fails
 * a hard check (an unreadable number, totals that do not add up) is retaken or fixed on the website.
 */
import { normalizeLinesFor } from "@/lib/insurance/claims";
import type { Check, MetlifeExtraction } from "@/lib/insurance/metlife";
import { isInsurerFormat, type InsurerFormat, type Payer } from "@/lib/payers";

type Lang = "en" | "ar";

export type PatientMatch =
  | { kind: "exact"; patientId: string }
  | { kind: "candidates"; candidates: { patientId: string; name: string; score: number }[] }
  | { kind: "none" };

export type Reading = {
  docId: string;
  format: InsurerFormat;
  extraction: MetlifeExtraction;
  checks: Check[];
  match: PatientMatch;
  duplicate: { claimId: string; savedAt: string | null } | null;
  inBin: unknown;
};

/** The insurers whose paper the reader knows, as the website's drop zone offers them. */
export function scanPayers(payers: readonly Payer[]): Payer[] {
  return payers.filter((p) => p.active !== false && isInsurerFormat(p.format));
}

/** The read route's answer, or null when it is not one. */
export function readingOf(data: unknown, fallbackFormat: InsurerFormat): Reading | null {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const x = d.extraction as MetlifeExtraction | undefined;
  if (!x || typeof x !== "object" || !x.header || !Array.isArray(x.lines)) return null;
  return {
    docId: String(d.docId || ""),
    format: isInsurerFormat(d.format) ? d.format : fallbackFormat,
    extraction: x,
    checks: Array.isArray(d.checks) ? (d.checks as Check[]) : [],
    match: (d.match as PatientMatch) || { kind: "none" },
    duplicate: (d.duplicate as Reading["duplicate"]) ?? null,
    inBin: d.inBin ?? null,
  };
}

export const hardChecks = (r: Reading) => r.checks.filter((c) => c.severity === "hard");
export const softChecks = (r: Reading) => r.checks.filter((c) => c.severity === "soft");
export const checkText = (c: Check, lang: Lang) => (lang === "ar" ? c.ar : c.en);

/** The review card's lines: what the paper approved, and what the patient pays. */
export function reviewLines(r: Reading): Array<{ text: string; approved: number; share: number }> {
  return normalizeLinesFor(r.format, r.extraction.lines).map((l) => ({ text: l.description || l.code, approved: l.approvedAmount, share: l.patientShare }));
}

export function reviewTotals(r: Reading): { approved: number; share: number } {
  const lines = reviewLines(r);
  return { approved: lines.reduce((s, l) => s + l.approved, 0), share: lines.reduce((s, l) => s + l.share, 0) };
}

export type WhoChoice = { kind: "existing"; patientId: string } | { kind: "new"; name: string; phone: string };

/** The patient the reading points to first: the exact match, else the best candidate, else a new file in the paper's name. */
export function firstChoice(r: Reading): WhoChoice {
  if (r.match.kind === "exact") return { kind: "existing", patientId: r.match.patientId };
  if (r.match.kind === "candidates" && r.match.candidates.length && r.match.candidates[0].score >= 0.9) return { kind: "existing", patientId: r.match.candidates[0].patientId };
  return { kind: "new", name: r.extraction.header.paperPatientName || "", phone: "" };
}

/**
 * POST /api/insurance/claims, as ApprovalConfirmCard builds it: every service the server keeps gets
 * a number in order, "Planned" (nothing done yet), with the dentist when the desk chose one.
 */
export function scanSaveBody(args: { clinicId: string; payerId: string; docPath: string; r: Reading; who: WhoChoice; dentistId: string; allowSameCard?: boolean }): Record<string, unknown> {
  const { clinicId, payerId, docPath, r, who, dentistId } = args;
  const lines: Record<number, { dentistId: string | null; status: "Planned" }> = {};
  let k = 0;
  for (const l of r.extraction.lines) {
    if (normalizeLinesFor(r.format, [l]).length === 0) continue;
    lines[k++] = { dentistId: dentistId || null, status: "Planned" };
  }
  return {
    clinicId,
    docId: r.docId,
    payerId,
    extraction: r.extraction,
    patient:
      who.kind === "existing"
        ? { id: who.patientId }
        : { create: { name: who.name.trim(), ...(who.phone.trim() ? { phone: who.phone.trim() } : {}), ...(args.allowSameCard ? { allowSameCard: true } : {}) } },
    ...(k > 0 ? { lines } : {}),
    docPath,
  };
}

/** The save route's refusals in the desk's words. */
export function saveRefusal(status: number, data: Record<string, unknown>, lang: Lang): { text: string; owners?: Array<{ id: string; name: string; fileId: string }> } {
  const a = lang === "ar";
  if (status === 409 && data.duplicate) return { text: a ? "الموافقة دي متسجلة قبل كده." : "This approval is already saved." };
  if (status === 409 && data.inBin) return { text: a ? "الموافقة دي في المحذوفات. رجّعها من الموقع." : "This approval is in Recently Deleted. Restore it on the website." };
  if (status === 409 && data.reason === "card_taken" && Array.isArray(data.owners)) {
    const owners = (data.owners as Array<Record<string, unknown>>).map((o) => ({ id: String(o?.id ?? ""), name: String(o?.name ?? ""), fileId: String(o?.fileId ?? "") })).filter((o) => o.id);
    return { text: a ? "الكارت ده على ملف مريض تاني. هو نفس الشخص؟" : "This card is already on a patient's file. Is it the same person?", owners };
  }
  if (status === 400 && Array.isArray(data.checks)) {
    const hard = (data.checks as Check[]).filter((c) => c.severity === "hard").map((c) => checkText(c, lang));
    return { text: hard.join(" · ") || String(data.error || "") };
  }
  return { text: String(data.error || (a ? "ما اتحفظتش. جرّب تاني." : "Not saved. Try again.")) };
}
