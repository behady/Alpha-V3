import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/apiStaffAuth";
import { forEachActiveClinic } from "@/lib/automation/forEachActiveClinic";
import { settleWithLimit } from "@/lib/automation/settleWithLimit";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adviceRunFromQuery, writeAdvice, type AdviceMonth, type AdviceOutcome } from "@/lib/marketing/adviceServer";
import { reportServerError } from "@/lib/server/reportError";
import { usageDay } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Nightly (~02:40 Cairo, 30 minutes after the marketing analysis rebuild): Claude's advice on the
 * month summaries that rebuild wrote.
 *
 * ONE REPORT A WEEK, 50 AI credits (owner's decision, 2 Dec 2026). The job still runs every night,
 * but for every active clinic with the marketing add-on unlocked (`clinicHasFeature(…,
 * "marketingText")`, the page's own rule) it writes at most one report per week — on the week's
 * first night, so it is there on Saturday morning. The other nights only retry a clinic whose night
 * failed, was paused, had no new numbers, or did not fit in the 300 s. A week that begins in a
 * month's first 7 days writes last month's final verdict instead (`adviceMonths`). One advice takes
 * Claude 30–60 s, so clinics run 3 at a time.
 *
 * `?clinicId=` runs one clinic only; `?clinicId=…&month=YYYY-MM&force=1` redoes that one month.
 * One clinic's failure is reported and the rest still run.
 */

/** Clinics advised at once: enough to finish in time, few enough for the API's rate limits. */
const CLINICS_AT_ONCE = 3;

type ClinicResult = {
  clinicId: string;
  unlocked: boolean;
  /** month (YYYY-MM) → what happened to its advice. */
  advice: Record<string, AdviceOutcome>;
  error?: string;
};

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") || "") === `Bearer ${secret}`;
}

async function adviseClinic(clinicId: string, months: AdviceMonth[], now: number): Promise<ClinicResult> {
  const result: ClinicResult = { clinicId, unlocked: false, advice: {} };
  try {
    // The same rule as the page, the API and the rebuild (plan default, then the clinic's own switch).
    result.unlocked = await clinicHasFeature(clinicId, "marketingText");
    if (!result.unlocked) return result;
    // One after another: last month's verdict goes first. writeAdvice reports its own errors.
    for (const { month, force, verdict, since } of months) result.advice[month] = await writeAdvice(clinicId, month, { force, verdict, since, now });
  } catch (error) {
    reportServerError("Marketing advice failed:", error, { clinicId });
    result.error = error instanceof Error ? error.message : "Unknown error";
  }
  return result;
}

export async function GET(request: Request) {
  try {
    if (!isCronAuthorized(request)) {
      const authz = await requireSuperAdmin(request);
      if (!authz.ok) return authz.response;
    }
    const now = Date.now();
    const run = adviceRunFromQuery(new URL(request.url).searchParams, usageDay(new Date(now)));
    if ("error" in run) return NextResponse.json({ ok: false, error: run.error }, { status: 400 });
    // forEachActiveClinic is the one place that decides which clinics are active; here it only lists them.
    const clinicIds = run.clinicId ? [run.clinicId] : (await forEachActiveClinic(async (clinicId) => clinicId)).map((c) => c.clinicId);
    const settled = await settleWithLimit(clinicIds, CLINICS_AT_ONCE, (clinicId) => adviseClinic(clinicId, run.months, now));
    const clinics: ClinicResult[] = settled.map((s, i) =>
      s.status === "fulfilled"
        ? s.value
        : { clinicId: clinicIds[i], unlocked: false, advice: {}, error: s.reason instanceof Error ? s.reason.message : "Unknown error" },
    );
    return NextResponse.json({ ok: true, clinics });
  } catch (error) {
    reportServerError("Marketing advice cron failed:", error);
    return NextResponse.json({ ok: false, error: "Marketing advice failed" }, { status: 500 });
  }
}
