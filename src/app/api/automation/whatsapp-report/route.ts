import { NextResponse } from "next/server";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { forEachActiveClinic } from "@/lib/automation/forEachActiveClinic";
import { learningModel, learningModelName } from "@/lib/bot/learn/model";
import { buildWeeklyReport } from "@/lib/whatsappReport/build.server";
import { INSIGHT_MAX_TOKENS } from "@/lib/whatsappReport/insights";
import { lastFinishedWeek } from "@/lib/whatsappReport/week";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The WhatsApp weekly report (every day, hourly 04:00–09:00 UTC). Builds the last finished week for
 * every active clinic with WhatsApp. Saturday's first run is the normal one; every later run only
 * picks up a week that failed, was cut off, or never got built — a finished week is skipped after
 * one read, so never charged twice.
 *
 * One clinic can take a minute (200 chats, one model call). A run stops starting new clinics after
 * BUDGET_MS so it is never killed mid-build; the next hourly run carries on from there.
 */

const BUDGET_MS = 200_000;

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") || "") === `Bearer ${secret}`;
}

export async function POST(request: Request) {
  if (!isCronAuthorized(request)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const now = Date.now();
  const week = lastFinishedWeek(now);
  const model = learningModel(process.env, { maxTokens: INSIGHT_MAX_TOKENS });
  const modelName = learningModelName();
  const clinics = await forEachActiveClinic(async (clinicId) => {
    if (Date.now() - now > BUDGET_MS) return { status: "deferred" };
    if (!(await clinicHasFeature(clinicId, "whatsappIntegration"))) return { status: "no_addon" };
    const r = await buildWeeklyReport(clinicId, week, model, modelName, { nowMs: Date.now(), partial: false, scheduled: true });
    return { status: r.status };
  });
  return NextResponse.json({
    ok: true,
    weekId: week.weekId,
    clinics: clinics.map((c) => ({ clinicId: c.clinicId, ran: c.ok, status: c.result?.status ?? "error", ...(c.error ? { error: c.error } : {}) })),
  });
}

/** Vercel cron calls GET. */
export const GET = POST;
