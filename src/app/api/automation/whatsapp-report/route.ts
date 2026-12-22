import { NextResponse } from "next/server";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { forEachActiveClinic } from "@/lib/automation/forEachActiveClinic";
import { learningModel, learningModelName } from "@/lib/bot/learn/model";
import { buildWeeklyReport, weekBookings } from "@/lib/whatsappReport/build.server";
import { INSIGHT_MAX_TOKENS } from "@/lib/whatsappReport/insights";
import { lastFinishedMonth, lastFinishedWeek } from "@/lib/whatsappReport/week";
import { refreshRecentFollowUps } from "@/lib/whatsappReport/followUp.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The WhatsApp weekly and monthly reports (every day, hourly 04:00–09:00 UTC). Builds the last
 * finished week, and the last finished month, for every active clinic with WhatsApp. Saturday's first run is the normal one; every later run only
 * picks up a week that failed, was cut off, or never got built — a finished week is skipped after
 * one read, so never charged twice. Each run also refreshes who came and what they paid for the last
 * 4 weeks (no AI).
 *
 * One clinic can take a minute (200 chats, one model call). A run stops starting new clinics after
 * BUDGET_MS so it is never killed mid-build; the next hourly run carries on from there.
 */

const BUDGET_MS = 200_000;
const MONTH_START_BY_MS = 60_000;

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") || "") === `Bearer ${secret}`;
}

export async function POST(request: Request) {
  if (!isCronAuthorized(request)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const now = Date.now();
  const week = lastFinishedWeek(now);
  const month = lastFinishedMonth(now);
  const model = learningModel(process.env, { maxTokens: INSIGHT_MAX_TOKENS });
  const modelName = learningModelName();
  const clinics = await forEachActiveClinic(async (clinicId) => {
    if (Date.now() - now > BUDGET_MS) return { status: "deferred" };
    if (!(await clinicHasFeature(clinicId, "whatsappIntegration"))) return { status: "no_addon" };
    const r = await buildWeeklyReport(clinicId, week, model, modelName, { nowMs: Date.now(), partial: false, scheduled: true });
    // The month just ended: built on the 1st (a finished month is skipped after one read). It is
    // read in parts and can take two minutes, so it only starts early in a run; else the next hour.
    const m =
      Date.now() - now > MONTH_START_BY_MS
        ? { status: "later" }
        : await buildWeeklyReport(clinicId, month, model, modelName, { nowMs: Date.now(), partial: false, scheduled: true });
    // Every morning: who of the last 4 weeks' WhatsApp bookings came, and what they paid. No AI.
    const followUps = await refreshRecentFollowUps(clinicId, Date.now(), (w) => weekBookings(clinicId, w)).catch((e) => {
      console.warn("[whatsappReport] follow-up refresh failed", clinicId, e instanceof Error ? e.message : e);
      return -1;
    });
    return { status: r.status, month: m.status, followUps };
  });
  return NextResponse.json({
    ok: true,
    weekId: week.weekId,
    monthId: month.weekId,
    clinics: clinics.map((c) => ({ clinicId: c.clinicId, ran: c.ok, status: c.result?.status ?? "error", ...(c.result && "followUps" in c.result ? { month: c.result.month, followUps: c.result.followUps } : {}), ...(c.error ? { error: c.error } : {}) })),
  });
}

/** Vercel cron calls GET. */
export const GET = POST;
