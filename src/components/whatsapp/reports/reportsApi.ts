import { getDocs, limit, orderBy, query } from "firebase/firestore";
import { auth } from "@/lib/firebase";
import { getClinicCollection } from "@/lib/db-utils";
import type { WeekCounts } from "@/lib/whatsappReport/counts";
import type { Insights } from "@/lib/whatsappReport/insights";
import type { FollowUp } from "@/lib/whatsappReport/followUp";

/** One saved week, as `buildWeeklyReport` writes it. */
export type ReportDoc = {
  /** A week's Saturday date, or `month-YYYY-MM` for a month. */
  weekId: string;
  kind?: "week" | "month";
  startMs: number;
  endMs: number;
  partial: boolean;
  status: "done" | "numbers_only" | "building" | "failed";
  counts?: WeekCounts;
  prev: { chats: number; booked: number; answered: number; notAnswered: number } | null;
  insights: Insights | null;
  chatsRead?: number;
  builtAtMs?: number;
  /** Who of this week's WhatsApp bookings came and what they paid; refreshed every morning for 4 weeks. */
  followUp?: FollowUp | null;
};

/** The newest saved weeks and months for the current clinic (the `state` doc has no `startMs`, so it is left out). */
export async function listReports(): Promise<ReportDoc[]> {
  const snap = await getDocs(query(getClinicCollection("whatsapp_reports"), orderBy("startMs", "desc"), limit(30)));
  return snap.docs
    .map((d) => d.data() as ReportDoc)
    .filter((d) => d.counts && (d.status === "done" || d.status === "numbers_only"));
}

export const isMonthReport = (r: Pick<ReportDoc, "kind" | "weekId">) => r.kind === "month" || r.weekId.startsWith("month-");

/** "Make it now": this week (or month) so far. Once a day per clinic for each. */
export async function makeItNow(clinicId: string, period: "week" | "month" = "week"): Promise<{ ok: boolean; error?: string }> {
  const u = auth.currentUser;
  if (!u) return { ok: false, error: "auth" };
  const res = await fetch(`/api/whatsapp/reports?clinicId=${encodeURIComponent(clinicId)}${period === "month" ? "&period=month" : ""}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await u.getIdToken()}` },
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  return { ok: res.ok && body.ok === true, error: body.error };
}
