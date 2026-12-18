import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { adminClinicCollection, resolveUserClinicId } from "@/lib/adminClinicDb";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { buildDuesFollowup } from "@/lib/duesFollowup";
import { orthoCaseFromDoc } from "@/lib/ortho/caseDoc";
import { ORTHO_PLANS_COLLECTION } from "@/lib/ortho/patientOrthoServer";

/**
 * The Follow-up dues page: who owes, what for, and the desk's notes on each call.
 *
 * GET  — the list (see `duesFollowup`) and every patient's notes, newest first.
 * POST — { clinicId, patientId, text }: adds a note. Notes are only ever added, never edited or
 *        overwritten, so the history of who rang whom and what they said stays whole.
 *
 * Reads the WHOLE ledger with no cap: a list that quietly stops at row 4,000 would drop real
 * debts without saying so. Writes nothing but notes, in their own collection.
 */

const NOTES_COLLECTION = "dues_followup_notes";
const PERMISSION = "access.finance";
const MAX_NOTE = 1000;

type Note = { id: string; patientId: string; text: string; at: string; byName: string };

function today(): string {
  // The clinic's day (Cairo), not the server's UTC day.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
}

function atIso(v: unknown): string {
  if (v && typeof v === "object" && "toDate" in v && typeof (v as { toDate: unknown }).toDate === "function") {
    return (v as { toDate: () => Date }).toDate().toISOString();
  }
  return typeof v === "string" ? v : "";
}

export async function GET(request: Request) {
  const requested = new URL(request.url).searchParams.get("clinicId")?.trim() || undefined;
  const staff = await requireStaffPermission(request, requested, PERMISSION, { allowInactive: true });
  if (!staff.ok) return staff.response;

  try {
    const clinicId = await resolveUserClinicId(staff.uid, requested);
    const orthoOn = await clinicHasFeature(clinicId, "orthoPlans").catch(() => false);
    const [ledgerSnap, patientSnap, notesSnap, orthoSnap] = await Promise.all([
      adminClinicCollection(clinicId, "ledger").get(),
      adminClinicCollection(clinicId, "patients").select("name", "phone", "deleted", "status").get(),
      adminClinicCollection(clinicId, NOTES_COLLECTION).get(),
      orthoOn ? adminClinicCollection(clinicId, ORTHO_PLANS_COLLECTION).get() : Promise.resolve(null),
    ]);

    const ledger = ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const patients = patientSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const orthoCases = orthoSnap ? orthoSnap.docs.map((d) => orthoCaseFromDoc(d.id, (d.data() || {}) as Record<string, unknown>)) : [];

    const list = buildDuesFollowup({ ledger, patients, orthoCases, today: today() });

    const notes: Record<string, Note[]> = {};
    for (const d of notesSnap.docs) {
      const x = d.data();
      const patientId = String(x.patientId || "");
      if (!patientId) continue;
      (notes[patientId] ||= []).push({ id: d.id, patientId, text: String(x.text || ""), at: atIso(x.at), byName: String(x.byName || "") });
    }
    for (const k of Object.keys(notes)) notes[k].sort((a, b) => b.at.localeCompare(a.at));

    return NextResponse.json({ ok: true, today: today(), patients: list, notes, orthoOn });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  const requested = typeof body.clinicId === "string" && body.clinicId.trim() ? body.clinicId.trim() : undefined;
  const staff = await requireStaffPermission(request, requested, PERMISSION);
  if (!staff.ok) return staff.response;

  const patientId = typeof body.patientId === "string" ? body.patientId.trim() : "";
  const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_NOTE) : "";
  if (!patientId || !text) return NextResponse.json({ ok: false, error: "Write a note first" }, { status: 400 });

  try {
    const clinicId = await resolveUserClinicId(staff.uid, requested);
    const ref = await adminClinicCollection(clinicId, NOTES_COLLECTION).add({
      patientId,
      text,
      at: FieldValue.serverTimestamp(),
      byUid: staff.uid,
      byName: staff.name || "",
    });
    const note: Note = { id: ref.id, patientId, text, at: new Date().toISOString(), byName: staff.name || "" };
    return NextResponse.json({ ok: true, note });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
