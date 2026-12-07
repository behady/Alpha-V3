import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicCollection } from "@/lib/adminClinicDb";
import { myStaffRow } from "@/lib/server/myStaffRow";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { buildAttendanceSheet } from "@/lib/attendanceSheet";
import { expectedScheduleFor, punchRecordFrom } from "@/lib/hrClient";

/**
 * "My month" for the signed-in person (the dentist phone app): days worked, hours, late minutes
 * and shifts left open, from the same sheet the Team page's clock-in tab shows.
 *
 * It takes no uid: the answer is always the caller's own, read from their own staff row and their
 * own attendance rows. `pay` stays null until the "See patient money" permission exists (W8).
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

    const staff = await requireStaffUser(request, clinicId);
    if (!staff.ok) return staff.response;

    // Their own staff row (for the roster) and their own punches, nobody else's.
    // Found the way the website finds it: by uid, then doc id, then email (and linked).
    const profile = ((await myStaffRow(clinicId, staff.uid))?.data() || {}) as Record<string, unknown>;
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
      // No salary in: the money stays out of this answer until W8.
      baseSalary: 0,
      overtimeMultiplier: 1.5,
      startDate,
      endDate,
      today: ymdInTimeZone(timeZone, now),
      nowMinutes: minutesInZone(timeZone, now),
      timeZone,
    });

    return NextResponse.json({
      ok: true,
      month,
      daysWorked: sheet.totals.days,
      workedMinutes: sheet.totals.worked,
      lateMinutes: sheet.totals.lateMinutes,
      openShifts: sheet.counts.open,
      pay: null,
    });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
