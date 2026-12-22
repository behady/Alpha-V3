"use client";

import type { ReactNode } from "react";
import { AlertTriangle, CalendarCheck, ChevronRight, Clock, LogOut, MapPin, Smartphone, Timer, UserX } from "lucide-react";
import type { HrStaffRow } from "@/lib/automation/briefing/types";
import type { AttendanceSheet, ShiftRow } from "@/lib/attendanceSheet";
import { daysWords, hoursWords, Section, type ProfileTab } from "./profileKit";
import type { PhoneFilter } from "./PhoneAttendance";
import PhoneEmpty from "./PhoneEmpty";

type Tone = "wait" | "bad" | "good" | "plain";
const TONE: Record<Tone, string> = {
  wait: "bg-[#FFF3D6] text-[#8A4B00]",
  bad: "bg-danger-tint text-danger",
  good: "bg-ok-tint text-ok",
  plain: "bg-surface-muted text-ink-body",
};

type Fact = { key: string; tone: Tone; icon: ReactNode; title: string; sub: string; tab: ProfileTab; filter?: PhoneFilter };

/**
 * The period as a list of doors: each line says one thing and opens the days (or the setting)
 * behind it. First what waits for an answer, then what went wrong, then what went right.
 * Lateness and absence never appear on an assumed roster: the sheet does not judge one.
 */
export default function PhoneSummary({
  sheet,
  row,
  scheduleAssumed,
  phoneLinked,
  isAr,
  onOpen,
}: {
  sheet: AttendanceSheet;
  row: HrStaffRow | null;
  scheduleAssumed: boolean;
  phoneLinked: boolean;
  isAr: boolean;
  onOpen: (tab: ProfileTab, filter?: PhoneFilter) => void;
}) {
  const shifts = sheet.rows.filter((r): r is ShiftRow => r.kind === "shift");
  const pending = shifts.filter((r) => r.extraDecision === "pending");
  const approved = shifts.filter((r) => r.extraDecision === "approved");
  const forgot = shifts.filter((r) => r.forgot).length;
  const auto = shifts.filter((r) => r.autoClosed).length;
  const far = shifts.filter((r) => r.far).length;
  const extra = (rows: ShiftRow[]) => hoursWords(rows.reduce((s, r) => s + r.extra, 0), isAr);
  const days = (n: number) => daysWords(n, isAr);
  const { totals } = sheet;

  const facts: Fact[] = [];
  if (pending.length > 0)
    facts.push({
      key: "pending",
      tone: "wait",
      icon: <Timer size={17} />,
      title: isAr ? "وقت زيادة مستني موافقتك" : "Extra time waiting for your OK",
      sub: isAr ? `${extra(pending)} في ${days(pending.length)}` : `${extra(pending)} over ${days(pending.length)}`,
      tab: "attendance",
      filter: "extra",
    });
  if (forgot > 0)
    facts.push({
      key: "forgot",
      tone: "wait",
      icon: <LogOut size={17} />,
      title: isAr ? "انصراف متسجلش" : "No clock-out",
      sub: isAr ? `${days(forgot)} · مش محسوب لحد ما تحط الوقت` : `${days(forgot)} · not paid until you enter the time`,
      tab: "attendance",
      filter: "forgot",
    });
  if (auto > 0)
    facts.push({
      key: "auto",
      tone: "wait",
      icon: <LogOut size={17} />,
      title: isAr ? "انصراف تلقائي" : "Automatic clock-out",
      sub: isAr ? `${days(auto)} · راجع الوقت لو مش مظبوط` : `${days(auto)} · check the time is right`,
      tab: "attendance",
      filter: "auto",
    });
  if (scheduleAssumed)
    facts.push({
      key: "roster",
      tone: "wait",
      icon: <AlertTriangle size={17} />,
      title: isAr ? "مفيش ورديات متسجلة" : "No shifts are set",
      sub: isAr ? "الأرقام تقريبية لحد ما تحددها" : "The figures are an estimate until you set them",
      tab: "settings",
    });
  if (totals.absentDays > 0)
    facts.push({
      key: "absent",
      tone: "bad",
      icon: <UserX size={17} />,
      title: isAr ? `غياب ${days(totals.absentDays)}` : `Missed ${days(totals.absentDays)}`,
      sub: isAr ? "من غير تسجيل حضور" : "without clocking in",
      tab: "attendance",
      filter: "absent",
    });
  if (totals.lateDays > 0)
    facts.push({
      key: "late",
      tone: "bad",
      icon: <Clock size={17} />,
      title: isAr ? `تأخير ${days(totals.lateDays)}` : `Late on ${days(totals.lateDays)}`,
      sub: `${isAr ? "إجمالي" : "In total"} ${hoursWords(totals.lateMinutes, isAr)}`,
      tab: "attendance",
      filter: "late",
    });
  if (far > 0)
    facts.push({
      key: "far",
      tone: "bad",
      icon: <MapPin size={17} />,
      title: isAr ? "تسجيل بعيد عن العيادة" : "Clocked in away from the clinic",
      sub: days(far),
      tab: "attendance",
      filter: "far",
    });
  if (approved.length > 0)
    facts.push({
      key: "approved",
      tone: "good",
      icon: <Timer size={17} />,
      title: isAr ? "وقت زيادة متوافق عليه" : "Extra time approved",
      sub: extra(approved),
      tab: "attendance",
      filter: "extra",
    });
  if (totals.days > 0)
    facts.push({
      key: "came",
      tone: "good",
      icon: <CalendarCheck size={17} />,
      title:
        scheduleAssumed || !row?.scheduledDays
          ? isAr ? `الحضور ${days(totals.days)}` : `Came in on ${days(totals.days)}`
          : isAr ? `الحضور ${row.daysWorked} من ${row.scheduledDays} يوم` : `Came in on ${row.daysWorked} of ${row.scheduledDays} days`,
      sub: isAr ? `${hoursWords(totals.worked, true)} شغل` : `${hoursWords(totals.worked, false)} worked`,
      tab: "attendance",
    });
  if (!phoneLinked)
    facts.push({
      key: "phone",
      tone: "plain",
      icon: <Smartphone size={17} />,
      title: isAr ? "مفيش موبايل مربوط" : "No phone linked",
      sub: isAr ? "بيتربط مع أول تسجيل حضور" : "It links on the first clock-in",
      tab: "settings",
    });

  return (
    <Section title={isAr ? "الفترة دي باختصار" : "This period at a glance"}>
      {totals.days === 0 && totals.absentDays === 0 && (
        <PhoneEmpty icon="calendar" text={isAr ? "مفيش حضور متسجل في الفترة دي" : "No clock-ins in this period"} />
      )}
      <ul className="-my-1.5 divide-y divide-line/70">
        {facts.map((f) => (
          <li key={f.key}>
            <button type="button" onClick={() => onOpen(f.tab, f.filter)} className="flex min-h-[52px] w-full items-center gap-2.5 py-1.5 text-start">
              <span className={`grid size-[34px] shrink-0 place-items-center rounded-[10px] ${TONE[f.tone]}`}>{f.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold leading-snug text-ink">{f.title}</span>
                <span className="block text-[12px] font-medium leading-snug text-ink-muted">{f.sub}</span>
              </span>
              <ChevronRight size={18} className="shrink-0 text-ink-muted rtl:rotate-180" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}
