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
  const page = (typeof d.screen === "string" && PAGES[d.screen]) || "/";
  // A message alert opens that chat, not just the list. The id is text from outside: only a
  // plain id (letters, digits, "_", "-", "+", ".") is passed on.
  const chat = typeof d.chatId === "string" && /^[A-Za-z0-9_+.-]{1,128}$/.test(d.chatId) ? d.chatId : "";
  if (page !== "/chats" || !chat) return page;
  // The alert's own id rides along, so tapping a second alert for the same chat opens it again.
  const tap = typeof d.__id === "string" ? d.__id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) : "";
  return `/chats?chat=${encodeURIComponent(chat)}${tap ? `&tap=${tap}` : ""}`;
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

// --- Me → Phone alerts -----------------------------------------------------------------------------

/**
 * The desk's switches. Each stands for the website's own alerts of that kind; off puts their ids in
 * this person's mute list for the clinic (users/{uid}.notificationMutes[clinicId]), the same list
 * the website's Notifications page edits. Off here is off on the website too, for this person only.
 * "Every new message" is not here: it is opt-in (newMessageAlert), not a mute.
 */
export type DeskAlertGroup = { id: string; en: string; ar: string; subEn: string; subAr: string; events: readonly string[] };

export const DESK_ALERT_GROUPS: readonly DeskAlertGroup[] = [
  {
    id: "chats",
    en: "Chats that need you",
    ar: "شاتات محتاجاك",
    subEn: "No reply yet, the bot passed it on, pain or a complaint",
    subAr: "محدش رد، البوت سلّمها، وجع أو شكوى",
    events: ["patientWaitingReply", "patientWaitingReplyEscalated", "botHandedOff", "patientRepliedAfterClaim", "optedOutPatientNeedsReply", "urgentPatientMessage", "complaintKeyword"],
  },
  {
    id: "bookings",
    en: "Bookings",
    ar: "الحجوزات",
    subEn: "Booked, moved or cancelled, by the bot, online or the team",
    subAr: "حجز اتعمل أو اتنقل أو اتلغى، من البوت أو أونلاين أو الفريق",
    events: ["onlineBooking", "botBooked", "botRescheduled", "botCancelled", "patientRequestedChange", "appointmentAdded", "appointmentEdited", "appointmentDeleted", "sameDayCancellation", "walkInBooked", "slotFreed", "noShowMarked"],
  },
  {
    id: "waiting",
    en: "Patients waiting",
    ar: "مرضى مستنيين",
    subEn: "Arrived, or waiting too long",
    subAr: "وصل، أو مستني كتير",
    events: ["patientArrived", "patientWaitingLong"],
  },
  {
    id: "leads",
    en: "New enquiries",
    ar: "استفسارات جديدة",
    subEn: "From ads, and the ones nobody answered",
    subAr: "من الإعلانات، واللي محدش رد عليها",
    events: ["newLead", "leadWaiting", "leadAbandoned", "leadFollowupsDue"],
  },
  {
    id: "calls",
    en: "Calls to make",
    ar: "مكالمات لازم تتعمل",
    subEn: "Follow-up calls when they are due",
    subAr: "مكالمات المتابعة في ميعادها",
    events: ["callReminderDue", "callRemindersMissed"],
  },
  {
    id: "lab",
    en: "Lab",
    ar: "المعمل",
    subEn: "Back, late, or a change asked",
    subAr: "رجعت، اتأخرت، أو طلب تعديل",
    events: ["labCaseBack", "labCaseOverdue", "labCaseRequested", "labChangeRequested"],
  },
];

const groupOn = (g: DeskAlertGroup, muted: readonly string[]) => !g.events.some((id) => muted.includes(id));

export function deskAlertRows(muted: readonly string[], lang: Lang): Array<{ id: string; label: string; sub: string; on: boolean }> {
  return DESK_ALERT_GROUPS.map((g) => ({ id: g.id, label: lang === "ar" ? g.ar : g.en, sub: lang === "ar" ? g.subAr : g.subEn, on: groupOn(g, muted) }));
}

/** The mute list after flipping one switch: off mutes every alert in the group, on clears them all. Sorted. */
export function toggleDeskGroup(muted: readonly string[], groupId: string): string[] {
  const g = DESK_ALERT_GROUPS.find((x) => x.id === groupId);
  const set = new Set(muted);
  if (g) {
    if (groupOn(g, muted)) g.events.forEach((id) => set.add(id));
    else g.events.forEach((id) => set.delete(id));
  }
  return [...set].sort();
}
