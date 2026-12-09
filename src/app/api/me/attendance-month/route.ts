import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicCollection } from "@/lib/adminClinicDb";
import { myStaffRow } from "@/lib/server/myStaffRow";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { buildAttendanceSheet } from "@/lib/attendanceSheet";
import { expectedScheduleFor, punchRecordFrom, staffRecordFrom } from "@/lib/hrClient";
import { buildHrSection } from "@/lib/automation/briefing/hr";
import { isDentistStaff } from "@/lib/staffRoles";
import { seesPatientMoney } from "@/lib/permissions";
import { loadMyEarnings, type MonthPay } from "@/lib/server/myEarnings";

/**
 * "My month" for the signed-in person (the dentist phone app): days worked, hours, late minutes
 * and shifts left open, from the same sheet the Team page's clock-in tab shows.
 *
 * It takes no uid: the answer is always the caller's own, read from their own staff row and their
 * own attendance rows.
 *
 * `pay` ({ earned, paid, deducted, owed }, W8) is filled only for someone holding "See patient money"
 * (finance.see) in THIS clinic, or an Owner/Admin; for everyone else it is null. Earned/paid/
 * deducted are the month's; owed is the Team page's "still owed" for the month (`staffOwedFigure`,
 * with the month's base pay worked out the way the Team page does: `buildHrSection`'s estimated
 * pay). Someone with no staff row has nobody to compute for and gets null too.
 *
 *   GET /api/me/attendance-month?clinicId=<id>&month=YYYY-MM
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function lastDayOf(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(days).padStart(2, "0")}`;
}

function minutesInZone(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (get("hour") % 24) * 60 + get("minute");
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const clinicId = str(url.searchParams.get("clinicId"));
    const month = str(url.searchParams.get("month"));
    if (!clinicId || clinicId.includes("/")) {
      return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return NextResponse.json({ ok: false, error: "month must be YYYY-MM" }, { status: 400 });
    }

    // A read: a lapsed clinic keeps reading its own records (permissions.test ALLOWED_INACTIVE).
    const staff = await requireStaffUser(request, clinicId, { allowInactive: true });
    if (!staff.ok) return staff.response;

    // Their own staff row (for the roster) and their own punches, nobody else's.
    // Found the way the website finds it: by uid, then doc id, then email (and linked).
    const row = await myStaffRow(clinicId, staff.uid);
    const profile = (row?.data() || {}) as Record<string, unknown>;
    const { schedule, assumed } = expectedScheduleFor(profile.attendanceSchedule);

    const startDate = `${month}-01`;
    const endDate = lastDayOf(month);
    // One equality filter, so no composite index is needed; the month is cut here.
    const punchSnap = await adminClinicCollection(clinicId, "attendance").where("userId", "==", staff.uid).get();
    const punches = punchSnap.docs
      .map((d) => punchRecordFrom(d.id, d.data() as Record<string, unknown>))
      .filter((p) => p.date >= startDate && p.date <= endDate);

    const timeZone = clinicTimeZone();
    const now = new Date();
    const sheet = buildAttendanceSheet({
      punches,
      schedule,
      assumed,
      // No salary in: the hours sheet carries no money; `pay` below is the money, when allowed.
      baseSalary: 0,
      overtimeMultiplier: 1.5,
      startDate,
      endDate,
      today: ymdInTimeZone(timeZone, now),
      nowMinutes: minutesInZone(timeZone, now),
      timeZone,
    });

    // Their own earnings, only with "See patient money" (checked after the clinic is resolved).
    let pay: MonthPay | null = null;
    if (row && seesPatientMoney(staff.role, staff.permissions)) {
      // Base pay for the month exactly as the Team page works it out (its row's `estimatedPay`).
      const { section } = buildHrSection({
        staff: [staffRecordFrom(row.id, profile)],
        punches,
        startDate,
        endDate,
        today: ymdInTimeZone(timeZone, now),
        nowMinutes: minutesInZone(timeZone, now),
        timeZone,
        geofenceRadiusM: 200,
        monthStart: startDate,
      });
      const basePay = section.staff.find((r) => r.staffId === row.id)?.estimatedPay ?? 0;
      const dentist = isDentistStaff({ role: String(profile.role ?? ""), isDentist: profile.isDentist === true });
      pay = await loadMyEarnings(clinicId, { id: row.id, name: String(profile.name ?? "").trim() }, month, { dentist, basePay });
    }

    return NextResponse.json({
      ok: true,
      month,
      daysWorked: sheet.totals.days,
      workedMinutes: sheet.totals.worked,
      lateMinutes: sheet.totals.lateMinutes,
      openShifts: sheet.counts.open,
      pay,
    });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
