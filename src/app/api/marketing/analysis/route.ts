import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { adminDb } from "@/lib/firebaseAdmin";
import type { Advice, AdvicePaused } from "@/lib/marketing/advice";
import { emptySlice } from "@/lib/marketing/analysis";
import { ANALYSIS_COLLECTION, analysisDocId, monthsEndingAt, refreshStateDocId } from "@/lib/marketing/analysisServer";
import type { Ladder, MonthAnalysis } from "@/lib/marketing/analysisTypes";
import { reportServerError } from "@/lib/server/reportError";
import { usageDay } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?clinicId=&month=YYYY-MM&branch= — one month of the marketing analysis, as the nightly job
 * stored it in `marketing_analysis/{clinicId}__{month}` (a collection no browser can read).
 *
 * `branch` empty = the whole clinic; a branch id = that branch's slice only (an empty one when the
 * branch had nobody), never another slice's patients. `history` = the whole clinic's totals for the
 * 6 months ending at `month`, oldest first, a month with no summary left out. A month not built yet
 * (the add-on was just switched on) answers with an empty slice, not an error.
 *
 * Patient names and money: only for the Owner, Admins and whoever holds `marketing.analysis`.
 */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const HISTORY_MONTHS = 6;

type MonthDoc = MonthAnalysis & { advice?: Advice; advicePaused?: AdvicePaused };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const clinicId = params.get("clinicId")?.trim() || "";
  const month = params.get("month")?.trim() || "";
  const branch = params.get("branch")?.trim() || "";
  if (!clinicId || !MONTH.test(month)) {
    return NextResponse.json({ ok: false, error: "clinicId and month (YYYY-MM) are required" }, { status: 400 });
  }

  // A read: a clinic whose subscription lapsed still sees its own numbers.
  const authz = await requireStaffPermission(request, clinicId, "marketing.analysis", { allowInactive: true });
  if (!authz.ok) return authz.response;
  if (!(await clinicHasFeature(clinicId, "marketingText"))) {
    return NextResponse.json(
      { ok: false, error: "Marketing analysis is not part of this clinic's subscription.", reason: "feature_locked" },
      { status: 403 },
    );
  }

  try {
    const db = adminDb();
    const ref = (id: string) => db.collection(ANALYSIS_COLLECTION).doc(id);
    const before = monthsEndingAt(month, HISTORY_MONTHS).slice(0, -1);
    const [snap, past, state] = await Promise.all([
      ref(analysisDocId(clinicId, month)).get(),
      db.getAll(...before.map((m) => ref(analysisDocId(clinicId, m))), { fieldMask: ["month", "all.totals"] }),
      ref(refreshStateDocId(clinicId)).get(),
    ]);
    const doc = snap.data() as MonthDoc | undefined;

    const history: Array<{ month: string; totals: Ladder }> = [];
    for (const d of past) {
      const data = d.data() as Pick<MonthDoc, "month" | "all"> | undefined;
      if (typeof data?.month === "string" && data.all?.totals) history.push({ month: data.month, totals: data.all.totals });
    }
    if (doc?.all?.totals) history.push({ month, totals: doc.all.totals });

    // Own keys only: `?branch=__proto__` must not hand back the object prototype as a slice.
    const branches = doc?.branches ?? {};
    const slice = branch ? (Object.prototype.hasOwnProperty.call(branches, branch) ? branches[branch] : undefined) : doc?.all;

    return NextResponse.json({
      ok: true,
      month,
      slice: slice ?? emptySlice(),
      advice: doc?.advice ?? null,
      advicePaused: doc?.advicePaused ?? null,
      builtAt: doc?.builtAt ?? null,
      refreshAvailable: state.data()?.refreshDay !== usageDay(),
      currency: doc?.currency ?? { account: null, rate: null },
      metaConnected: doc?.metaConnected === true,
      history,
    });
  } catch (error) {
    reportServerError("[MarketingAnalysis] read failed", error, { clinicId, month });
    return NextResponse.json({ ok: false, error: "Could not load the marketing analysis" }, { status: 500 });
  }
}
