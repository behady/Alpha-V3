import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { resolveUserClinicId } from "@/lib/adminClinicDb";
import { writeHistory, actorOf } from "@/lib/server/history";
import { clearMetaSocialCache, loadMetaSocialPage } from "@/lib/metaSocial";

/**
 * The clinic's "answer Facebook and Instagram messages" switch.
 *
 * The clinic's Facebook Page is linked once, on the platform's Meta connections screen (the same
 * link lead forms use). This route only turns answering on or off for that Page:
 *
 *  - ON: a fresh Page token is taken from the platform's system-user token (so it carries the
 *    messaging permissions granted since the Page was first linked), the Instagram account on the
 *    Page is looked up, and the Page is subscribed to message events — together with `leadgen`,
 *    because a subscription call replaces the whole list and lead forms must keep arriving.
 *  - OFF: messages are still received and kept on the Chats page; nobody answers them
 *    automatically. The subscription stays, so turning it back on is instant.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GRAPH = "https://graph.facebook.com/v23.0";
/** Lead forms first: they were here before messages, and must survive every call below. */
const PAGE_FIELDS = "leadgen,messages,messaging_postbacks";

export async function GET(request: Request) {
  const requested = new URL(request.url).searchParams.get("clinicId") || "";
  const authz = await requireAdminUser(request, requested || undefined, { allowInactive: true });
  if (!authz.ok) return authz.response;
  try {
    const clinicId = await resolveUserClinicId(authz.uid, requested);
    if (!clinicId) return NextResponse.json({ ok: false, error: "No clinic for this user" }, { status: 400 });
    const page = await loadMetaSocialPage(clinicId, { includeOff: true, fresh: true });
    if (!page) return NextResponse.json({ ok: true, linked: false });
    return NextResponse.json({
      ok: true,
      linked: true,
      pageName: page.pageName,
      igUsername: page.igUsername,
      instagram: Boolean(page.igUserId),
      enabled: page.messaging,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { clinicId?: string; enabled?: boolean };
  const authz = await requireAdminUser(request, typeof body.clinicId === "string" && body.clinicId ? body.clinicId : undefined);
  if (!authz.ok) return authz.response;
  try {
    const clinicId = await resolveUserClinicId(authz.uid, body.clinicId || "");
    if (!clinicId) return NextResponse.json({ ok: false, error: "No clinic for this user" }, { status: 400 });
    const page = await loadMetaSocialPage(clinicId, { includeOff: true, fresh: true });
    if (!page) {
      return NextResponse.json({ ok: false, error: "No Facebook page is linked to this clinic yet" }, { status: 400 });
    }
    const ref = adminDb().collection("meta_pages").doc(page.pageId);

    if (body.enabled !== true) {
      await ref.set({ messaging: false, messagingUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
      clearMetaSocialCache();
      await writeHistory({ clinicId, kind: "change", action: "update", area: "social_messaging", label: null, by: actorOf(authz), via: "admin/meta-social-config", source: "server", changes: [{ field: "enabled", from: page.messaging, to: false }] });
      return NextResponse.json({ ok: true, enabled: false });
    }

    // A fresh Page token, from the token that already reads the Page for lead forms.
    const cfgSnap = await adminDb().doc("meta_integrations/config").get();
    const systemUserToken = String(cfgSnap.data()?.systemUserToken || "");
    let pageToken = page.pageAccessToken;
    if (systemUserToken) {
      const r = await fetch(`${GRAPH}/${page.pageId}?fields=access_token&access_token=${encodeURIComponent(systemUserToken)}`);
      const d = (await r.json().catch(() => ({}))) as { access_token?: string };
      if (r.ok && d.access_token) pageToken = d.access_token;
    }

    // The Instagram account on this Page, when there is one.
    const igRes = await fetch(`${GRAPH}/${page.pageId}?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(pageToken)}`);
    const igBody = (await igRes.json().catch(() => ({}))) as { instagram_business_account?: { id?: string; username?: string } };
    const igUserId = String(igBody.instagram_business_account?.id || "");
    const igUsername = String(igBody.instagram_business_account?.username || "");

    const sub = await fetch(`${GRAPH}/${page.pageId}/subscribed_apps`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `subscribed_fields=${PAGE_FIELDS}&access_token=${encodeURIComponent(pageToken)}`,
    });
    const subBody = (await sub.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
    if (!sub.ok || !subBody.success) {
      return NextResponse.json(
        { ok: false, error: `Facebook: ${subBody.error?.message || "could not switch on messages for this page"}` },
        { status: 400 }
      );
    }

    await ref.set(
      {
        messaging: true,
        pageAccessToken: pageToken,
        igUserId,
        igUsername,
        messagingUpdatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    clearMetaSocialCache();
    await writeHistory({ clinicId, kind: "change", action: "update", area: "social_messaging", label: null, by: actorOf(authz), via: "admin/meta-social-config", source: "server", changes: [{ field: "enabled", from: page.messaging, to: true }] });
    return NextResponse.json({ ok: true, enabled: true, pageName: page.pageName, igUsername, instagram: Boolean(igUserId) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
