/**
 * Desk part 10, pure: where a tapped phone alert opens in the desk app, and the words of
 * "the dentist is calling you" (the website's `staff_summons`, sent by a dentist's "Call the desk").
 */
import type { Lang } from "../format";

/** The website's `screen` on an alert → the desk page it opens. Anything else opens the To-do. */
const PAGES: Record<string, string> = {
  chats: "/chats",
  day: "/calendar",
  lab: "/lab",
  calls: "/calls",
  money: "/money",
  leads: "/chats",
};

export function deskAlertPath(data: unknown): string {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  return (typeof d.screen === "string" && PAGES[d.screen]) || "/";
}

export function summonTitle(name: string, lang: Lang): string {
  const who = name.trim() || (lang === "ar" ? "الدكتور" : "The dentist");
  return lang === "ar" ? `${who} بيطلبك` : `${who} is calling you`;
}

/** How long ago the call came, in words. */
export function summonAgo(createdMs: number, nowMs: number, lang: Lang): string {
  const min = Math.max(0, Math.floor((nowMs - createdMs) / 60000));
  if (!createdMs || min < 1) return lang === "ar" ? "دلوقتي" : "Just now";
  return lang === "ar" ? `من ${min} دقيقة` : `${min} min ago`;
}

export type DeskPerson = { staffId: string; uid: string; name: string; role: string };

/** The people a dentist can call: receptionists first, then assistants; by name. */
export function deskPeople(staff: ReadonlyArray<{ id: string; data: Record<string, unknown> }>, uidByStaffId: ReadonlyMap<string, string>): DeskPerson[] {
  const out: DeskPerson[] = [];
  for (const s of staff) {
    const role = String(s.data.role || "");
    if (role !== "Receptionist" && role !== "Assistant") continue;
    if (String(s.data.status || "Active") !== "Active") continue;
    const uid = (typeof s.data.uid === "string" && s.data.uid) || uidByStaffId.get(s.id) || "";
    if (!uid) continue;
    out.push({ staffId: s.id, uid, name: String(s.data.name || (role === "Receptionist" ? "Reception" : "Assistant")), role });
  }
  return out.sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === "Receptionist" ? -1 : 1));
}
