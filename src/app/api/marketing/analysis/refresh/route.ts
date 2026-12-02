import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adminDb } from "@/lib/firebaseAdmin";
import { reserveAdviceCredits } from "@/lib/marketing/adviceCredits";
import { MARKETING_REFRESH_CREDITS } from "@/lib/marketing/advicePrices";
import { REFRESH_ADVICE_CLIENT, writeAdvice } from "@/lib/marketing/adviceServer";
import { ANALYSIS_COLLECTION, rebuildClinic, refreshStateDocId } from "@/lib/marketing/analysisServer";
import { reportServerError } from "@/lib/server/reportError";
import { usageDay } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The 12-month rebuild plus one AI call (up to ~60 s; the client gives up at 120 s, one retry). */
export const maxDuration = 300;

/**
 * POST { clinicId, month } — "Refresh now": rebuild the last 12 months the way the nightly job does,
 * then rewrite the AI advice for the month on screen even if its numbers did not change.
 *
 * It costs the clinic 100 AI credits (MARKETING_REFRESH_CREDITS — priced high on purpose: the weekly
 * report is the normal road). A clinic without that many left this month is refused with 402
 * `no_credits` BEFORE anything runs, and its day is not used. The credits are taken only when new
 * advice was really written; the reply's `credits` says how many (100 or 0).
 *
 * Once per clinic per Cairo day. The day is claimed FIRST, in a transaction on
 * `marketing_analysis/{clinicId}__state.refreshDay`, so two taps (or two people) cannot both run it;
 * the second gets 429 `once_a_day`. If the rebuild fails, the day is given back so it can be tried
 * again. Not open to a lapsed clinic: it writes, and the AI call costs money.
 *
 * Advice is written only for a month the rebuild covered; an older month keeps the advice it has.
 */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS = 12;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { clinicId?: unknown; month?: unknown } | null;
  const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";
  const month = typeof body?.month === "string" ? body.month.trim() : "";
  if (!clinicId || !MONTH.test(month)) {
    return NextResponse.json({ ok: false, error: "clinicId and month (YYYY-MM) are required" }, { status: 400 });
  }

  const authz = await requireStaffPermission(request, clinicId, "marketing.analysis");
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json(
      { ok: false, error: "Marketing analysis is not part of this clinic's subscription.", reason: "feature_locked" },
      { status: 403 },
    );
  }

  const now = Date.now();
  const today = usageDay(new Date(now));
  const db = adminDb();

  try {
    if (!(await reserveAdviceCredits(clinicId, MARKETING_REFRESH_CREDITS, now)).ok) {
      return NextResponse.json({ ok: false, error: "no_credits", credits: MARKETING_REFRESH_CREDITS }, { status: 402 });
    }
  } catch (error) {
    reportServerError("[MarketingAnalysis] refresh credit check failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not refresh the marketing analysis" }, { status: 500 });
  }
  const stateRef = db.collection(ANALYSIS_COLLECTION).doc(refreshStateDocId(clinicId));

  let claim: { used: true } | { used: false; previousDay: string | null };
  try {
    claim = await db.runTransaction(async (tx) => {
      const previous = (await tx.get(stateRef)).data()?.refreshDay;
      if (previous === today) return { used: true as const };
      tx.set(stateRef, { clinicId, refreshDay: today, refreshedAt: now, refreshedBy: authz.uid }, { merge: true });
      return { used: false as const, previousDay: typeof previous === "string" ? previous : null };
    });
  } catch (error) {
    reportServerError("[MarketingAnalysis] refresh claim failed", error, { clinicId });
    return NextResponse.json({ ok: false, error: "Could not refresh the marketing analysis" }, { status: 500 });
  }
  if (claim.used) return NextResponse.json({ ok: false, error: "once_a_day" }, { status: 429 });

  try {
    const built = await rebuildClinic(clinicId, { months: MONTHS, now, write: true });
    // writeAdvice never throws: a failure keeps the last advice and is reported on its own.
    const advice = built.some((m) => m.month === month)
      ? await writeAdvice(clinicId, month, { force: true, now, client: REFRESH_ADVICE_CLIENT, credits: MARKETING_REFRESH_CREDITS })
      : null;
    return NextResponse.json({ ok: true, months: built.length, advice, credits: advice === "written" ? MARKETING_REFRESH_CREDITS : 0 });
  } catch (error) {
    reportServerError("[MarketingAnalysis] refresh failed", error, { clinicId, month });
    // Give the day back: nothing was rebuilt, so the button should work again.
    await stateRef.set({ refreshDay: claim.previousDay ?? FieldValue.delete() }, { merge: true }).catch(() => undefined);
    return NextResponse.json({ ok: false, error: "Could not refresh the marketing analysis" }, { status: 500 });
  }
}
