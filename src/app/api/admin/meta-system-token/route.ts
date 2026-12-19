import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { requireSuperAdmin } from "@/lib/apiStaffAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The platform's Meta key (the "Ahmed Tarek" system-user token), pasted by the owner in the
 * superadmin Meta tab instead of a terminal command.
 *
 * GET  → is a key stored, and which of the needed permissions it carries.
 * POST → { token } — checks it with Meta, refuses one without leads_retrieval (lead forms would
 *        stop), then stores it in meta_integrations/config.systemUserToken.
 *
 * The token itself is never sent back to the browser and never logged.
 */

const GRAPH = "https://graph.facebook.com/v23.0";
const CONFIG_DOC = "meta_integrations/config";

/** What each feature needs. leads_retrieval is the one a new key must never drop. */
const NEEDED = [
  "leads_retrieval",
  "pages_show_list",
  "pages_manage_metadata",
  "pages_messaging",
  "instagram_basic",
  "instagram_manage_messages",
] as const;

type Check = { valid: boolean; error?: string; scopes: string[]; expiresAt: number | null };

async function checkToken(token: string): Promise<Check> {
  try {
    const res = await fetch(
      `${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(token)}`,
      { cache: "no-store" }
    );
    const body = await res.json().catch(() => ({}));
    const data = body?.data;
    if (!res.ok || !data?.is_valid) {
      return { valid: false, error: body?.error?.message || data?.error?.message || `Meta said ${res.status}`, scopes: [], expiresAt: null };
    }
    const expires = Number(data.expires_at || 0);
    return { valid: true, scopes: Array.isArray(data.scopes) ? data.scopes : [], expiresAt: expires > 0 ? expires * 1000 : null };
  } catch (error) {
    return { valid: false, error: error instanceof Error ? error.message : "Could not reach Meta", scopes: [], expiresAt: null };
  }
}

function summary(check: Check) {
  return {
    valid: check.valid,
    keyError: check.error || null,
    expiresAt: check.expiresAt,
    permissions: NEEDED.map((name) => ({ name, ok: check.scopes.includes(name) })),
  };
}

export async function GET(request: Request) {
  const authz = await requireSuperAdmin(request);
  if (!authz.ok) return authz.response;

  const snap = await adminDb().doc(CONFIG_DOC).get();
  const data = snap.data() || {};
  const token = typeof data.systemUserToken === "string" ? data.systemUserToken : "";
  const updatedAt = data.systemUserTokenUpdatedAt?.toMillis?.() ?? null;
  if (!token) return NextResponse.json({ ok: true, stored: false, updatedAt });
  return NextResponse.json({ ok: true, stored: true, updatedAt, ...summary(await checkToken(token)) });
}

export async function POST(request: Request) {
  const authz = await requireSuperAdmin(request);
  if (!authz.ok) return authz.response;

  const body = (await request.json().catch(() => ({}))) as { token?: unknown };
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token || token.length < 50 || /\s/.test(token)) {
    return NextResponse.json({ ok: false, error: "That does not look like a Meta key — copy it again from Business settings." }, { status: 400 });
  }

  const check = await checkToken(token);
  if (!check.valid) {
    return NextResponse.json({ ok: false, error: `Meta says this key does not work: ${check.error}`, ...summary(check) }, { status: 400 });
  }
  if (!check.scopes.includes("leads_retrieval")) {
    return NextResponse.json(
      {
        ok: false,
        error: "Not saved: this key has no leads_retrieval, so lead forms would stop. Tick it too and generate again.",
        ...summary(check),
      },
      { status: 400 }
    );
  }

  await adminDb()
    .doc(CONFIG_DOC)
    .set({ systemUserToken: token, systemUserTokenUpdatedAt: FieldValue.serverTimestamp(), systemUserTokenUpdatedBy: authz.uid }, { merge: true });
  console.info("meta-system-token: new key stored", { by: authz.uid, scopes: check.scopes.length });

  return NextResponse.json({ ok: true, stored: true, updatedAt: Date.now(), ...summary(check) });
}
