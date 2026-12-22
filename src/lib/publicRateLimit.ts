import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { reportServerError } from "@/lib/server/reportError";
import { nextHit, type RateState } from "@/lib/rateWindow";

/**
 * Flood protection for the pages a stranger can reach without a login (booking, referral, review).
 *
 * Counted per sender AND clinic, and generously: Egyptian mobile networks put many phones behind
 * one address, so a tight limit would turn real patients away. The address itself is never stored,
 * only a salted hash of it. The rows sit in a root collection no rule opens, so no browser reads it.
 *
 * It fails open. A patient's booking must not be refused because the counter could not be read;
 * the calendar's own caps in the booking route still hold.
 */
const COLLECTION = "public_rate";

const LIMITS = {
  book: { perSender: 10, perClinic: 40 },
  referral: { perSender: 10, perClinic: 40 },
  review: { perSender: 20, perClinic: 200 },
} as const;

const WINDOW_MS = 60 * 60 * 1000;

function senderAddress(request: Request): string {
  // Set by Vercel itself, so a caller cannot choose it. No address (local run) shares one bucket.
  return (request.headers.get("x-real-ip") || "").trim() || "unknown";
}

function keyOf(...parts: string[]): string {
  const salt = process.env.CRON_SECRET || "";
  return createHash("sha256").update([salt, ...parts].join("|")).digest("hex").slice(0, 40);
}

async function hit(id: string, max: number, now: number): Promise<boolean> {
  const db = adminDb();
  const ref = db.collection(COLLECTION).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const { allowed, state } = nextHit((snap.data() as RateState | undefined) ?? null, now, max, WINDOW_MS);
    if (allowed) tx.set(ref, { ...state, expiresAt: new Date(state.start + WINDOW_MS) });
    return allowed;
  });
}

/** A ready 429 answer when this sender or this clinic has had too many, otherwise null. */
export async function publicFloodCheck(
  request: Request,
  kind: keyof typeof LIMITS,
  clinicId: string
): Promise<NextResponse | null> {
  const now = Date.now();
  const limit = LIMITS[kind];
  try {
    // The sender first: one flooding sender is stopped before it can use up the clinic's allowance.
    const ok =
      (await hit(keyOf(kind, clinicId, senderAddress(request)), limit.perSender, now)) &&
      (await hit(keyOf(kind, clinicId), limit.perClinic, now));
    if (ok) return null;
  } catch (e) {
    reportServerError("[PublicRateLimit] counter failed", e);
    return null;
  }
  return NextResponse.json(
    { ok: false, error: "محاولات كتير في وقت قصير. جرب بعد شوية أو كلّم العيادة." },
    { status: 429, headers: { "Retry-After": "3600" } }
  );
}
