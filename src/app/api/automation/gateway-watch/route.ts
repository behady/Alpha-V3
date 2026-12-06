import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { reportServerError } from "@/lib/server/reportError";
import { runGatewayWatch } from "@/lib/server/gatewayWatch";

/**
 * Every five minutes (vercel.json): is every WhatsApp QR line that should be connected actually
 * connected? Tells the platform owner when one is not. See lib/gatewayWatch.ts.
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
    const staff = await requireStaffUser(request);
    if (!staff.ok) return staff.response;
    if (!staff.isSuperAdmin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await runGatewayWatch()) });
  } catch (error) {
    reportServerError("gateway watch error:", error);
    return NextResponse.json({ ok: false, error: "Gateway watch failed" }, { status: 500 });
  }
}
