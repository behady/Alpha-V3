import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/apiStaffAuth";
import { reportServerError } from "@/lib/server/reportError";
import { sweepWhatsappLines } from "@/lib/server/freePlanUsage";

/**
 * Hourly (vercel.json): unlinks the WhatsApp number of every clinic whose plan has ended, and of
 * every Free clinic whose WhatsApp gift is over. The rules are in lib/gatewayLines.ts.
 */
export const maxDuration = 60;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") || "") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    const authz = await requireSuperAdmin(request);
    if (!authz.ok) return authz.response;
  }
  try {
    return NextResponse.json({ ok: true, ...(await sweepWhatsappLines()) });
  } catch (error) {
    reportServerError("WhatsApp plan end error:", error);
    return NextResponse.json({ ok: false, error: "Sweep failed" }, { status: 500 });
  }
}
