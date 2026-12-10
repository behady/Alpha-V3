import { NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { reportServerError } from "@/lib/server/reportError";
import { appOpenRowId, cairoDay, deviceLabel, openRowId, validateHistoryEvent } from "@/lib/history";
import { buildHistoryRow, historyRows } from "@/lib/server/history";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A signal from the browser for the clinic's history: a sign-in, the first app open of the day,
 * an export, a print, or a patient file being opened. Modelled on /api/usage/beat.
 *
 * WHO comes from the token, and the name and role from the person's own profile on the server —
 * never from the body, which carries only kind, action, an optional patient and an optional label
 * (lib/history `validateHistoryEvent`). A browser can never send a `change`.
 *
 * The person must belong to the clinic named (any role but Patient), or be a platform
 * superadmin: support opening a patient's file is exactly what an owner would want to see.
 *
 * Opens and app opens use a deterministic id with `.create()`, so a re-render, a refresh or two
 * tabs write one row: one open per person per patient per ten minutes, one app open per person
 * per clinic per Cairo day.
 *
 * Never an error the app could notice beyond a status code; the browser sends and forgets.
 */
export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) return NextResponse.json({ ok: false }, { status: 401 });

    const body = await request.json().catch(() => null);
    const parsed = validateHistoryEvent(body);
    if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
    const event = parsed.value;

    let uid: string;
    let tokenName = "";
    try {
      const decoded = await adminAuth().verifyIdToken(token);
      uid = decoded.uid;
      tokenName = String(decoded.name || decoded.email || "");
    } catch {
      return NextResponse.json({ ok: false }, { status: 401 });
    }

    const db = adminDb();
    const profile = (await db.collection("users").doc(uid).get()).data() || {};
    const isSuperAdmin = profile.isSuperAdmin === true || profile.isSuperAdmin === "true";
    const clinicRole = (profile.clinicRoles || {})[event.clinicId];
    const member = typeof clinicRole === "string" && clinicRole && clinicRole !== "Patient";
    if (!member && !isSuperAdmin) return NextResponse.json({ ok: false }, { status: 403 });

    let patientName: string | null = null;
    if (event.patientId) {
      const patient = await db.collection("clinics").doc(event.clinicId).collection("patients").doc(event.patientId).get();
      // A patient who is not in this clinic is not recorded: the id came from a browser.
      if (!patient.exists) return NextResponse.json({ ok: true, written: 0 });
      const name = patient.data()?.name;
      patientName = typeof name === "string" ? name : null;
    }

    const now = new Date();
    const row = buildHistoryRow({
      clinicId: event.clinicId,
      kind: event.kind,
      action: event.action,
      area: event.kind === "login" ? "session" : event.patientId ? "patient" : "report",
      patientId: event.patientId,
      patientName,
      label: event.label,
      by: {
        uid,
        name: String(profile.name || profile.displayName || tokenName || "").trim() || null,
        role: isSuperAdmin ? "superadmin" : (clinicRole as string),
      },
      via: "browser",
      source: "beacon",
      device: event.kind === "login" || event.kind === "open" ? deviceLabel(request.headers.get("user-agent")) : null,
      now,
    });

    const rowId =
      event.kind === "open" && event.patientId
        ? openRowId(uid, event.patientId, now)
        : event.kind === "login" && event.action === "app_open"
          ? appOpenRowId(uid, cairoDay(now))
          : null;
    const data = { ...row, at: FieldValue.serverTimestamp() };
    const rows = historyRows(event.clinicId);
    if (!rowId) {
      await rows.add(data);
      return NextResponse.json({ ok: true, written: 1 });
    }
    try {
      await rows.doc(rowId).create(data);
      return NextResponse.json({ ok: true, written: 1 });
    } catch (error) {
      // 6 = ALREADY_EXISTS: the same open in the same ten minutes, or today's app open.
      if ((error as { code?: number }).code === 6) return NextResponse.json({ ok: true, written: 0, duplicate: true });
      throw error;
    }
  } catch (error) {
    reportServerError("history/event", error);
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
