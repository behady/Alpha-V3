/**
 * "How much do we still owe Dr X after payouts?" — the Team page's own figures, worded by Sara.
 *
 * The numbers come from `buildSettlement` (`lib/staffSettlementView.ts`), the same builder the Team
 * page uses, so the answer is the page's "still owed" and never a sum the model works out. This
 * file only decides WHO the question is about and whether the asker may hear it, then shapes the
 * result into a small digest.
 *
 * Who may ask: an Owner or Admin about anyone on the team (the Team page is theirs); a Dentist about
 * himself only; nobody else.
 *
 * Pure.
 */

import { isFullAccessRole } from "@/lib/permissions";
import type { SettlementTotals } from "@/lib/staffSettlementView";
import { foldName } from "./patientFile";

export type OwedStaff = {
  id: string;
  name: string;
  uid?: string;
  role: string;
  isDentist?: boolean;
  paidDaily?: boolean;
  paidDailyFrom?: string;
};

/** Titles people put before a dentist's name, in either language, after folding. */
const TITLES = new Set(["dr", "dr.", "doctor", "د", "د.", "دكتور", "دكتوره", "الدكتور", "الدكتوره", "دكتورة"].map(foldName));

function nameWords(value: string): string[] {
  return foldName(value)
    .replace(/[.,،]/g, " ")
    .split(" ")
    .filter((w) => w && !TITLES.has(w));
}

/**
 * The team members a name points at. Every word asked must appear in the name ("Dr Omar" finds
 * "Omar Khaled"); an exact name wins outright. Alternate spellings may be separated by "|" — the
 * first that finds anyone wins, the way patient names work.
 */
export function matchStaff<T extends { name: string }>(staff: readonly T[], query: string): T[] {
  for (const spelling of query.split("|").slice(0, 4)) {
    const words = nameWords(spelling);
    if (words.length === 0) continue;
    const named = staff.filter((s) => {
      const have = nameWords(s.name);
      return words.every((w) => have.some((h) => h.includes(w)));
    });
    const exact = named.filter((s) => nameWords(s.name).join(" ") === words.join(" "));
    const found = exact.length > 0 ? exact : named;
    if (found.length > 0) return found;
  }
  return [];
}

export type OwedWho =
  | { ok: true; who: OwedStaff; self: boolean }
  | { ok: false; error: string; candidates?: string[] };

/**
 * Who the question is about, or why it cannot be answered.
 *
 * A Dentist who names nobody, or names himself, gets his own line. Naming anyone else is refused
 * — even when no one by that name exists, so the refusal never confirms who is on the team.
 */
export function owedWho(args: { role: string | null | undefined; uid: string; staff: readonly OwedStaff[]; query: string }): OwedWho {
  const query = args.query.trim();
  if (isFullAccessRole(args.role)) {
    if (!query) return { ok: false, error: "Ask which dentist or team member they mean, then call again with the name." };
    const found = matchStaff(args.staff, query);
    if (found.length === 1) return { ok: true, who: found[0], self: found[0].uid === args.uid };
    if (found.length === 0) {
      return {
        ok: false,
        error: "No one on the team has that name. Say so and list these names so they can pick one.",
        candidates: args.staff.filter((s) => s.role === "Dentist" || s.isDentist === true).map((s) => s.name).slice(0, 12),
      };
    }
    return { ok: false, error: "More than one team member matches. List these and ask which one.", candidates: found.map((s) => s.name).slice(0, 8) };
  }
  if (args.role !== "Dentist") {
    return { ok: false, error: "What the clinic owes a team member is on the Team page, which only the Owner and Admins open. Tell them so politely and give no figure." };
  }
  const own = args.staff.find((s) => s.uid === args.uid);
  if (!own) return { ok: false, error: "This dentist has no profile on the Team page yet, so there is nothing to show. Tell them so and suggest asking the clinic's Owner." };
  if (query && !/^(me|my|myself|انا|أنا|ليا|ليه|لي)$/i.test(query)) {
    const found = matchStaff(args.staff, query);
    if (!found.some((s) => s.id === own.id)) {
      return { ok: false, error: "A dentist may ask only about his own money. Tell them politely you can only tell them their own figures, and offer that. Give no figure about anyone else." };
    }
  }
  return { ok: true, who: own, self: true };
}

export type StaffOwedAnswer = {
  name: string;
  /** The first day anything was earned; "" when nothing ever was. */
  since: string;
  earned: number;
  paid: number;
  deducted: number;
  /** Earned − paid − deducted. Negative: paid ahead of the work. */
  owed: number;
  oldestUnpaid: { date: string; patient: string; service: string; approvalNumber: string | null; amount: number } | null;
  unpaidLines: number;
  /** A paid-daily dentist takes the day's share from each payment, from this day on. */
  paidDailyFrom: string | null;
};

/** `owed` is the settlement's own figure (`SettlementView.owed`), the number the Team page shows. */
export function buildStaffOwedAnswer(who: OwedStaff, totals: SettlementTotals, owed: number): StaffOwedAnswer {
  const oldest = totals.unpaid[0];
  return {
    name: who.name,
    since: totals.firstEarned,
    earned: totals.earned,
    paid: totals.paid,
    deducted: totals.deducted,
    owed,
    oldestUnpaid: oldest
      ? { date: oldest.date, patient: oldest.patientName, service: oldest.service, approvalNumber: oldest.approvalNumber, amount: oldest.remaining }
      : null,
    unpaidLines: totals.unpaid.length,
    paidDailyFrom: who.paidDaily ? who.paidDailyFrom || "" : null,
  };
}

/** What the model is handed: the figures, already worked out, and how to say them. */
export function staffOwedDigest(a: StaffOwedAnswer, self: boolean) {
  const notes: string[] = [];
  if (a.earned === 0 && a.paid === 0 && a.deducted === 0) {
    notes.push("Nothing earned, paid or deducted is recorded for this person. Say that plainly.");
  } else if (a.owed < 0) {
    notes.push(`Paid ${Math.abs(a.owed)} ahead of the work: nothing is owed. Say it that way, never as a negative number.`);
  } else if (a.owed === 0) {
    notes.push("Nothing is owed: everything earned has been paid or deducted.");
  }
  if (a.paidDailyFrom !== null) {
    notes.push(`Paid daily${a.paidDailyFrom ? ` since ${a.paidDailyFrom}` : ""}: the day's share is paid from each payment, so those days are counted as paid.`);
  }
  if (a.unpaidLines > 1) notes.push(`${a.unpaidLines} items are still (partly) unpaid; the full list is on the Team page under this person's Money tab.`);
  return {
    currency: "EGP",
    person: a.name,
    aboutThemselves: self,
    since: a.since || null,
    earned: a.earned,
    paid: a.paid,
    deducted: a.deducted,
    stillOwed: Math.max(0, a.owed),
    oldestUnpaid: a.owed > 0 ? a.oldestUnpaid : null,
    notes,
    sayAs: "One short message: '<name>: earned <earned> since <since>, paid <paid>, deducted <deducted> → still owed <stillOwed>.' Then, if there is one, a second line with the oldest unpaid item (patient, service, date, amount). Use these figures exactly; never add, subtract or round them yourself.",
  };
}
