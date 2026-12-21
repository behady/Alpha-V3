/**
 * "Remind the dentist" (owner, 2026-12-18): the desk taps a long wait in the To-do "Now" strip, the
 * dentist's phone rings (/api/push/nudge) and a card asks them to answer. Words only, here.
 */
type Lang = "en" | "ar";

export type NudgeReply = "now" | "five";

export const NUDGE_REPLIES: Array<{ id: NudgeReply; en: string; ar: string }> = [
  { id: "now", en: "Coming now", ar: "جاي دلوقتي" },
  { id: "five", en: "5 more minutes", ar: "كمان 5 دقايق" },
];

export function replyWord(reply: string, lang: Lang): string {
  const r = NUDGE_REPLIES.find((x) => x.id === reply);
  return r ? (lang === "ar" ? r.ar : r.en) : "";
}

/** The dentist's card: "Mona Adel has waited 25 min". */
export function nudgeTitle(patient: string, minutes: number, lang: Lang): string {
  const who = patient || (lang === "ar" ? "مريض" : "A patient");
  return lang === "ar" ? `${who} منتظر من ${minutes} دقيقة` : `${who} has waited ${minutes} min`;
}

/** What the desk's button says, before and after. */
export function nudgeButton(dentist: string, state: "" | "pending" | "seen", reply: string, lang: Lang): string {
  const a = lang === "ar";
  const dr = dentist || (a ? "الدكتور" : "the dentist");
  if (state === "seen") return reply ? `${dr}: ${replyWord(reply, lang)} ✓` : a ? `${dr} شاف ✓` : `${dr} saw it ✓`;
  if (state === "pending") return a ? `اتبعت لـ ${dr} · مستني رده` : `Sent to ${dr} · waiting`;
  return a ? `فكّر ${dr}` : `Remind ${dr}`;
}

/** The dentist's account: the staff row's own uid, else the users row that names that staff row. */
export function dentistUid(staff: Record<string, unknown> | null | undefined, usersByStaff: ReadonlyMap<string, string>, staffId: string): string {
  const own = staff && typeof staff.uid === "string" ? staff.uid.trim() : "";
  return own || usersByStaff.get(staffId) || "";
}
