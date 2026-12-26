/**
 * The exact half of the WhatsApp weekly report: how many people wrote, booked, were answered, and
 * were left without an answer — and the same per ad. No AI here; these numbers must be true.
 *
 * Pure. No React, no database.
 */

import type { ReportWeek } from "@/lib/whatsappReport/week";

export type ReportLine = { by: "patient" | "staff" | "bot"; text: string; atMs: number };
export type ReportChat = {
  chatId: string;
  patientId?: string;
  /** Everyone the bot booked from this chat: a parent may book only the children. */
  bookedPatientIds?: string[];
  ad?: { key: string; label: string };
  lines: ReportLine[];
};

/** One patient who booked from WhatsApp this week, with the chat and ad they came through. */
export type Booking = { patientId: string; chatId: string; adKey: string };

export type CampaignRow = { key: string; label: string; chats: number; booked: number; ratePct: number | null };
export type WeekCounts = {
  chats: number;
  booked: number;
  answered: number;
  notAnswered: number;
  notAnsweredIds: string[];
  campaigns: CampaignRow[];
  bookings: Booking[];
};

/** A patient's last message waits this long before it counts as "not answered". */
export const UNANSWERED_AFTER_MS = 2 * 60 * 60_000;
export const NOT_ANSWERED_LIST_MAX = 50;
export const NO_AD_KEY = "__none__";
export const NO_AD_LABEL = "من غير إعلان";

const rate = (booked: number, chats: number) => (chats ? Math.round((booked / chats) * 100) : null);

export function countWeek(chats: readonly ReportChat[], bookedPatientIds: ReadonlySet<string>, week: ReportWeek, buildMs: number): WeekCounts {
  let total = 0;
  let booked = 0;
  let answered = 0;
  const notAnsweredIds: string[] = [];
  const byAd = new Map<string, CampaignRow>();
  const bookings: Booking[] = [];

  for (const c of chats) {
    const lines = [...c.lines].sort((a, b) => a.atMs - b.atMs);
    const wroteInWeek = lines.some((l) => l.by === "patient" && l.atMs >= week.startMs && l.atMs < week.endMs);
    if (!wroteInWeek) continue;
    total += 1;

    // One booking per chat, however many of the family came out of it.
    const bookedId = [c.patientId, ...(c.bookedPatientIds ?? [])].find((id) => Boolean(id && bookedPatientIds.has(id)));
    const isBooked = Boolean(bookedId);
    if (isBooked) booked += 1;

    let lastPatient = -1;
    lines.forEach((l, i) => { if (l.by === "patient") lastPatient = i; });
    const replied = lines.slice(lastPatient + 1).some((l) => l.by !== "patient");
    if (replied) answered += 1;
    else if (buildMs - lines[lastPatient].atMs >= UNANSWERED_AFTER_MS) notAnsweredIds.push(c.chatId);

    const key = c.ad?.key || NO_AD_KEY;
    if (bookedId && !bookings.some((b) => b.patientId === bookedId)) bookings.push({ patientId: bookedId, chatId: c.chatId, adKey: key });
    const row = byAd.get(key) || { key, label: c.ad?.label || NO_AD_LABEL, chats: 0, booked: 0, ratePct: null };
    row.chats += 1;
    if (isBooked) row.booked += 1;
    byAd.set(key, row);
  }

  const rows = [...byAd.values()].map((r) => ({ ...r, ratePct: rate(r.booked, r.chats) }));
  const ads = rows.filter((r) => r.key !== NO_AD_KEY).sort((a, b) => b.chats - a.chats);
  const none = rows.filter((r) => r.key === NO_AD_KEY);

  return {
    chats: total,
    booked,
    answered,
    notAnswered: notAnsweredIds.length,
    notAnsweredIds: notAnsweredIds.slice(0, NOT_ANSWERED_LIST_MAX),
    campaigns: [...ads, ...none],
    bookings,
  };
}
