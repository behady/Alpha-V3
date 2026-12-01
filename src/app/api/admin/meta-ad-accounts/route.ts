import { NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { FieldValue } from "firebase-admin/firestore";
import { actPath } from "@/lib/marketing/metaInsights";
import {
  bareActId,
  isGraphPermissionError,
  parseAdAccounts,
  plainGraphMessage,
  type AdAccountOption,
} from "@/lib/marketing/metaAdAccounts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Meta ad account ↔ clinic connections, the superadmin screen's back end (read-only ads access).
 *
 * GET lists the ad accounts the platform's system user can see, plus the ones already connected;
 * POST wires one to a clinic (`meta_ad_accounts/{actId}`, the doc the nightly spend pull reads);
 * DELETE switches one off. The doc id is the numeric account id WITHOUT `act_`.
 */

const GRAPH = "https://graph.facebook.com/v23.0";
const MAX_LIST_PAGES = 5;

async function requireSuperAdmin(request: Request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }) };
  }
  try {
    const decoded = await adminAuth().verifyIdToken(token);
    const snap = await adminDb().collection("users").doc(decoded.uid).get();
    const data = snap.data();
    if (!data || (data.isSuperAdmin !== true && data.isSuperAdmin !== "true")) {
      return {
        ok: false as const,
        response: NextResponse.json({ ok: false, error: "Super admins only" }, { status: 403 }),
      };
    }
    return { ok: true as const, uid: decoded.uid };
  } catch {
    return { ok: false as const, response: NextResponse.json({ ok: false, error: "Invalid token" }, { status: 401 }) };
  }
}

async function getConfig() {
  const snap = await adminDb().doc("meta_integrations/config").get();
  const data = snap.exists ? snap.data()! : {};
  if (!data.systemUserToken) throw new Error("Meta integration is not configured (missing system user token)");
  return data as { systemUserToken: string };
}

async function listClinics() {
  const refs = await adminDb().collection("clinics").listDocuments();
  return Promise.all(
    refs.map(async (ref) => {
      const doc = await ref.get();
      let name = doc.exists ? String(doc.data()?.name || "") : "";
      if (!name) {
        const info = await adminDb().doc(`clinics/${ref.id}/settings/clinic_info`).get();
        name = info.exists ? String(info.data()?.name || info.data()?.clinicName || "") : "";
      }
      return { id: ref.id, name: name || ref.id };
    })
  );
}

async function listConnected() {
  const snap = await adminDb().collection("meta_ad_accounts").get();
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      actId: d.id,
      clinicId: String(data.clinicId || ""),
      name: String(data.name || ""),
      currency: String(data.currency || ""),
      enabled: data.enabled === true,
    };
  });
}

type GraphError = { code?: unknown; message?: unknown };

/** The system user's ad accounts, following `paging.next` up to a few pages. A Graph error is returned, never thrown. */
async function fetchAdAccounts(token: string): Promise<{ accounts: AdAccountOption[]; error: GraphError | null }> {
  const accounts: AdAccountOption[] = [];
  let url: string | null =
    `${GRAPH}/me/adaccounts?fields=account_id,id,name,currency,account_status&limit=100&access_token=${encodeURIComponent(token)}`;
  for (let page = 0; page < MAX_LIST_PAGES && url; page++) {
    const res: Response = await fetch(url, { cache: "no-store" });
    const body = await res.json().catch(() => null);
    const err = body && typeof body === "object" ? (body as { error?: GraphError }).error : undefined;
    if (!res.ok || err) return { accounts, error: err || { message: `Facebook returned HTTP ${res.status}` } };
    const parsed = parseAdAccounts(body);
    accounts.push(...parsed.accounts);
    url = parsed.next;
  }
  return { accounts, error: null };
}

export async function GET(request: Request) {
  const authz = await requireSuperAdmin(request);
  if (!authz.ok) return authz.response;

  try {
    const config = await getConfig();
    const [listing, connected, clinics] = await Promise.all([
      fetchAdAccounts(config.systemUserToken),
      listConnected(),
      listClinics(),
    ]);

    if (listing.error) {
      if (!isGraphPermissionError(listing.error)) {
        throw new Error(`Facebook: ${plainGraphMessage(listing.error, "could not list ad accounts")}`);
      }
      // The token cannot read ads yet: the screen explains it, the connected list still shows.
      return NextResponse.json({
        ok: true,
        accounts: [],
        connected,
        clinics,
        graphError: plainGraphMessage(listing.error, "The token needs the ads_read permission"),
      });
    }
    return NextResponse.json({ ok: true, accounts: listing.accounts, connected, clinics });
  } catch (e) {
    return NextResponse.json({ ok: false, error: plainGraphMessage(e as Error, "Failed") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const authz = await requireSuperAdmin(request);
  if (!authz.ok) return authz.response;

  try {
    const body = (await request.json().catch(() => ({}))) as { actId?: string; clinicId?: string };
    const actId = bareActId(body.actId);
    const clinicId = String(body.clinicId || "").trim();
    if (!actId || !/^\d+$/.test(actId)) return NextResponse.json({ ok: false, error: "actId is required" }, { status: 400 });
    if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });

    const clinic = await adminDb().doc(`clinics/${clinicId}`).get();
    if (!clinic.exists) return NextResponse.json({ ok: false, error: "Clinic not found" }, { status: 404 });

    const config = await getConfig();
    // Name and currency come from Meta itself — never guessed (spend is stored in this currency).
    const res = await fetch(
      `${GRAPH}/${actPath(actId)}?fields=name,currency&access_token=${encodeURIComponent(config.systemUserToken)}`,
      { cache: "no-store" }
    );
    const info = await res.json().catch(() => null);
    const currency = info && typeof info === "object" ? String((info as { currency?: unknown }).currency || "").trim() : "";
    if (!res.ok || !currency) {
      const err = info && typeof info === "object" ? (info as { error?: GraphError }).error : undefined;
      return NextResponse.json(
        { ok: false, error: `Facebook: ${plainGraphMessage(err, "cannot read this ad account — is it shared with the system user?")}` },
        { status: 400 }
      );
    }
    const name = String((info as { name?: unknown }).name || "").trim() || actId;

    await adminDb().doc(`meta_ad_accounts/${actId}`).set(
      {
        clinicId,
        name,
        currency,
        enabled: true,
        connectedAt: FieldValue.serverTimestamp(),
        connectedBy: authz.uid,
      },
      { merge: true }
    );
    return NextResponse.json({ ok: true, status: "connected", name, currency });
  } catch (e) {
    return NextResponse.json({ ok: false, error: plainGraphMessage(e as Error, "Failed") }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const authz = await requireSuperAdmin(request);
  if (!authz.ok) return authz.response;

  try {
    const body = (await request.json().catch(() => ({}))) as { actId?: string };
    const actId = bareActId(body.actId);
    if (!actId) return NextResponse.json({ ok: false, error: "actId is required" }, { status: 400 });
    await adminDb()
      .doc(`meta_ad_accounts/${actId}`)
      .set({ enabled: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return NextResponse.json({ ok: true, status: "disconnected" });
  } catch (e) {
    return NextResponse.json({ ok: false, error: plainGraphMessage(e as Error, "Failed") }, { status: 500 });
  }
}
