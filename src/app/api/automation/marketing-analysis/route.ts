import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { requireSuperAdmin } from "@/lib/apiStaffAuth";
import { forEachActiveClinic } from "@/lib/automation/forEachActiveClinic";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { writeAdvice, type AdviceOutcome } from "@/lib/marketing/adviceServer";
import { monthsEndingAt, rebuildClinic, refreshAdSources } from "@/lib/marketing/analysisServer";
import { reportServerError } from "@/lib/server/reportError";
import { usageDay } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Nightly (~02:10 Cairo): the marketing analysis.
 *
 * For every active clinic, the list of ads the desk picks a new patient's source from
 * (`settings/ad_sources`). For clinics with the marketing add-on unlocked
 * (`clinicHasFeature(…, "marketingText")`, the page's own rule), the last 12 months are rebuilt into
 * `marketing_analysis/{clinicId}__{YYYY-MM}` — money keeps growing as patients keep paying — and
 * Claude writes the month's advice when its numbers changed; on the 1st (Cairo) it also writes last
 * month's final verdict.
 *
 * `?clinicId=` runs one clinic only. One clinic's failure is reported and the rest still run.
 */

const MONTHS = 12;

type ClinicResult = {
  clinicId: string;
  months: number;
  adSources: number;
  /** month (YYYY-MM) → what happened to its advice. */
  advice?: Record<string, AdviceOutcome>;
  error?: string;
};

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") || "") === `Bearer ${secret}`;
}

async function runClinic(clinicId: string, now: number): Promise<ClinicResult> {
  const result: ClinicResult = { clinicId, months: 0, adSources: 0 };
  try {
    // Existence only (no fields): a mistyped ?clinicId= must not create settings under a clinic that is not there.
    const [clinic] = await adminDb().getAll(adminDb().collection("clinics").doc(clinicId), { fieldMask: [] });
    if (!clinic.exists) return { ...result, error: "Clinic not found" };
    const today = usageDay(new Date(now));
    result.adSources = await refreshAdSources(clinicId, today);
    // The same rule as the page and the API (plan default, then the clinic's own switch).
    if (await clinicHasFeature(clinicId, "marketingText")) {
      // Task 11: the Meta spend pull (pullAdSpend) runs here, before the rebuild.
      result.months = (await rebuildClinic(clinicId, { months: MONTHS, now, write: true })).length;
      result.advice = await adviseClinic(clinicId, today, now);
    }
  } catch (error) {
    reportServerError("Marketing analysis failed:", error, { clinicId });
    result.error = error instanceof Error ? error.message : "Unknown error";
  }
  return result;
}

/**
 * The AI advice on the months just rebuilt: this month (only when its numbers changed), and on the
 * 1st last month's final verdict, written fresh. The verdict goes first: it is the one that matters
 * if the run is cut short. `writeAdvice` reports its own errors and never throws.
 */
async function adviseClinic(clinicId: string, today: string, now: number): Promise<Record<string, AdviceOutcome>> {
  const month = today.slice(0, 7);
  const advice: Record<string, AdviceOutcome> = {};
  if (today.endsWith("-01")) {
    const [previousMonth] = monthsEndingAt(month, 2);
    advice[previousMonth] = await writeAdvice(clinicId, previousMonth, { force: true, now });
  }
  advice[month] = await writeAdvice(clinicId, month, { now });
  return advice;
}

export async function GET(request: Request) {
  try {
    if (!isCronAuthorized(request)) {
      const authz = await requireSuperAdmin(request);
      if (!authz.ok) return authz.response;
    }
    const now = Date.now();
    const only = new URL(request.url).searchParams.get("clinicId")?.trim();
    const clinics = only
      ? [await runClinic(only, now)]
      : (await forEachActiveClinic((clinicId) => runClinic(clinicId, now))).map(
          (c) => c.result ?? { clinicId: c.clinicId, months: 0, adSources: 0, error: c.error ?? "Unknown error" },
        );
    return NextResponse.json({ ok: true, clinics });
  } catch (error) {
    reportServerError("Marketing analysis cron failed:", error);
    return NextResponse.json({ ok: false, error: "Marketing analysis failed" }, { status: 500 });
  }
}
