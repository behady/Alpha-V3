import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { PRIVATE_PAYER_ID } from "@/lib/payers";
import { seesPatientMoney } from "@/lib/permissions";
import { patientMoneyTotals, type LedgerRowLike } from "@/lib/patientMoneyTotals";
import { withoutOrthoRows } from "@/lib/ortho/isOrthoRow";
import { orthoAnswer, patientOrthoSummaries } from "@/lib/ortho/patientSummary";
import { patientOrthoCases } from "@/lib/ortho/patientOrthoServer";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";

/**
 * One patient's money for the dentist phone app (W8, "See patient money"): the Money tab's three
 * totals and its rows, read only. The totals come from `patientMoneyTotals`, the function the
 * website's Money tab uses, so the app never repeats the money math.
 *
 *   GET /api/patients/money?clinicId=<id>&patientId=<id>
 *   → { ok: true, totals: { cost, paid, awaitingInsurer, balance },
 *       rows: [{ id, type: "procedure" | "payment", date, description, cost?, paid?, doctorName?, payerName? }],
 *       ortho?: [{ status, doctorName?, startDate, total, paid, remaining, nextDue?, late?, lastPayment? }] }
 *
 * `ortho` is there only when the clinic has the ortho add-on on and the patient has a case (active
 * first). It is a separate block: never inside `totals`, and its `remaining` is a monthly plan, not
 * a debt; only `late` is owed now. With the add-on off, `ortho_plans` is not read at all.
 *
 * Rows newest first, as the Money tab sorts them (date, then the time the row was written).
 *
 * Who: someone holding "See patient money" (finance.see) at THIS clinic, or an Owner/Admin. Anyone
 * else gets 403 `noMoneyPermission` and no data — the receptionist included: this route is for the
 * app, and the desk keeps reading the Money tab as it does today. A patient not in this clinic: 404.
 * Writes nothing.
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

type Row = LedgerRowLike & Record<string, unknown> & { id: string };

function millis(v: unknown): number {
  if (v && typeof v === "object" && typeof (v as { toMillis?: unknown }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const clinicId = str(url.searchParams.get("clinicId"));
    const patientId = str(url.searchParams.get("patientId"));
    if (!clinicId || clinicId.includes("/") || !patientId || patientId.includes("/")) {
      return NextResponse.json({ ok: false, error: "clinicId and patientId are required" }, { status: 400 });
    }

    // A read: a lapsed clinic keeps reading its own records (permissions.test ALLOWED_INACTIVE).
    const staff = await requireStaffUser(request, clinicId, { allowInactive: true });
    if (!staff.ok) return staff.response;
    if (!seesPatientMoney(staff.role, staff.permissions)) {
      return NextResponse.json({ ok: false, reason: "noMoneyPermission" }, { status: 403 });
    }

    const patient = await adminClinicDoc(clinicId, "patients", patientId).get();
    if (!patient.exists) {
      return NextResponse.json({ ok: false, reason: "notFound" }, { status: 404 });
    }

    const [snap, orthoCases] = await Promise.all([
      adminClinicCollection(clinicId, "ledger").where("patientId", "==", patientId).get(),
      patientOrthoCases(clinicId, patientId),
    ]);
    const allRows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Row);
    // Ortho case payments are not part of the patient's normal account: the Money tab leaves them
    // out (they live on the Ortho tab), so the app's rows and totals leave them out too.
    const data: Row[] = withoutOrthoRows(allRows);
    const ortho = orthoCases.length > 0 ? patientOrthoSummaries(orthoCases, allRows, ymdInTimeZone(clinicTimeZone())).map(orthoAnswer) : [];
    data.sort((a, b) => {
      const dA = str(a.date);
      const dB = str(b.date);
      if (dA !== dB) return dB.localeCompare(dA);
      return millis(b.createdAt) - millis(a.createdAt);
    });

    const totals = patientMoneyTotals(data);
    const rows = data
      .filter((r) => r.type === "procedure" || r.type === "payment")
      .map((r) => {
        const procedure = r.type === "procedure";
        const doctorName = str(r.doctorName);
        const payerId = str(r.payerId);
        const payerName = payerId && payerId !== PRIVATE_PAYER_ID ? str(r.payerName) : "";
        return {
          id: r.id,
          type: procedure ? ("procedure" as const) : ("payment" as const),
          date: str(r.date),
          description: str(r.description),
          ...(procedure ? { cost: Number(r.cost) || 0 } : { paid: Number(r.paid) || 0 }),
          ...(doctorName ? { doctorName } : {}),
          ...(payerName ? { payerName } : {}),
        };
      });

    return NextResponse.json({ ok: true, totals, rows, ...(ortho.length > 0 ? { ortho } : {}) });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
