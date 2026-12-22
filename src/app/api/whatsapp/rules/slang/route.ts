import { NextResponse } from "next/server";
import { requireAdminUser, requireStaffUser } from "@/lib/apiStaffAuth";
import { loadSlang, removeSlang } from "@/lib/bot/slang/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The words the bot has learned.
 *   GET    ?clinicId              shared words, this clinic's own, and the ones the owner took out
 *   DELETE { clinicId, phrase }   take one out (a shared one is hidden for this clinic only)
 */
const clinicOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function GET(request: Request) {
  const clinicId = clinicOf(new URL(request.url).searchParams.get("clinicId"));
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required." }, { status: 400 });
  const authz = await requireStaffUser(request, clinicId);
  if (!authz.ok) return authz.response;
  return NextResponse.json({ ok: true, ...(await loadSlang(clinicId)) });
}

export async function DELETE(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { clinicId?: unknown; phrase?: unknown };
  const clinicId = clinicOf(body.clinicId);
  const phrase = clinicOf(body.phrase);
  if (!clinicId || !phrase) return NextResponse.json({ ok: false, error: "clinicId and phrase are required." }, { status: 400 });
  const authz = await requireAdminUser(request, clinicId);
  if (!authz.ok) return authz.response;
  await removeSlang(clinicId, phrase);
  return NextResponse.json({ ok: true });
}
