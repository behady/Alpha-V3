import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { botSwitchWrite } from "@/lib/bot/botSwitch";
import { logActivityServer } from "@/lib/server/systemLog";

export const runtime = "nodejs";

/**
 * The WhatsApp bot on/off switch for one chat.
 *
 * Off is a hand-switched pause: it stays off until somebody switches it back on (owner's ruling,
 * 2026-12-10), unlike the pauses stored before this route existed, which keep their 12-hour lapse.
 * On is today's "Hand back": every reason the bot is quiet cleared at once. See lib/bot/botSwitch.
 *
 * Who may flip it: the same people who may answer the patient — any staff role in the clinic, as
 * /api/whatsapp/reply asks (requireStaffUser, with its expiry gate). The clinic on screen is named
 * in the body and required: a fallback clinic would let a person who works at two clinics switch
 * the bot off in the wrong one.
 *
 * Used by the website's chat screen and, later, the Desk app.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    clinicId?: unknown;
    conversationId?: unknown;
    on?: unknown;
  } | null;
  const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";

  const authz = await requireStaffUser(request, clinicId || undefined);
  if (!authz.ok) return authz.response;

  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  if (!clinicId || clinicId.includes("/")) {
    return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
  }
  const conversationId = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  // A document id, never a path: a slash would address some other document under the clinic.
  if (!conversationId || conversationId.includes("/") || conversationId === "." || conversationId === ".." || conversationId.length > 200) {
    return NextResponse.json({ ok: false, error: "conversationId is required" }, { status: 400 });
  }
  if (typeof body.on !== "boolean") {
    return NextResponse.json({ ok: false, error: "on must be true or false" }, { status: 400 });
  }
  const on = body.on;

  const ref = adminClinicDoc(clinicId, "whatsapp_conversations", conversationId);
  const snap = await ref.get();
  // Never creates a chat: a switch on a number that never wrote in has nothing to switch.
  if (!snap.exists) {
    return NextResponse.json({ ok: false, error: "Conversation not found" }, { status: 404 });
  }

  try {
    // update, not set: it refuses a missing document, so a chat deleted between the read above
    // and this write is never brought back as a half-empty row.
    await ref.update(botSwitchWrite(on, authz.uid, Date.now()));
  } catch (e) {
    // Deleted in that gap: the same answer as an unknown chat, not a 500. gRPC NOT_FOUND is 5.
    if ((e as { code?: unknown } | null)?.code === 5) {
      return NextResponse.json({ ok: false, error: "Conversation not found" }, { status: 404 });
    }
    throw e;
  }

  const chat = snap.data() || {};
  const who = String(chat.patientName || chat.phone || conversationId);
  await logActivityServer({
    clinicId,
    user: { uid: authz.uid, name: authz.name, role: authz.role },
    action: on ? "WhatsApp bot switched on for a chat" : "WhatsApp bot switched off for a chat",
    details: who,
    severity: "LOW",
    module: "settings",
  });

  return NextResponse.json({ ok: true, on });
}
