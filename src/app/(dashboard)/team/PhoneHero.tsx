"use client";

import type { ReactNode } from "react";
import type { HrStaffRow } from "@/lib/automation/briefing/types";
import { formatStaffRoleLabel } from "@/lib/staffRoles";
import { daysWords, hoursShort, money, type ProfileStaff, type SettlementView } from "./profileKit";

/** An amount with its currency, small, beside it. */
export function Egp({ n, isAr }: { n: number; isAr: boolean }) {
  return (
    <span className="whitespace-nowrap">
      <bdi dir="ltr" className="font-figure">{n < 0 ? "−" : ""}{money(Math.abs(n))}</bdi>{" "}
      <span className="text-[11.5px] font-semibold opacity-75">{isAr ? "ج.م" : "EGP"}</span>
    </span>
  );
}

function Tile({ label, main = false, note, children }: { label: string; main?: boolean; note?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 rounded-xl px-3 py-1.5 ${main ? "bg-accent text-ink" : "bg-white/[0.08]"}`}>
      <p className={`text-[12px] font-medium ${main ? "text-ink" : "text-white/70"}`}>{label}</p>
      <p className="text-[16px] font-bold leading-snug">{children}</p>
      {note && <p className="text-[12px] font-medium leading-tight">{note}</p>}
    </div>
  );
}

/** The top of a profile on a phone: who, and the four figures, in about a sixth of the screen. */
export default function PhoneHero({
  staff,
  dentist,
  row,
  scheduleAssumed,
  owed,
  earned,
  settlement,
  isAr,
  onSetSalary,
}: {
  staff: ProfileStaff;
  dentist: boolean;
  row: HrStaffRow | null;
  scheduleAssumed: boolean;
  owed: number;
  /** A dentist's share in the period; anyone else's pay for it. */
  earned: number;
  settlement: SettlementView | null;
  isAr: boolean;
  /** Present only when this person has no salary yet and the viewer may set one. */
  onSetSalary?: () => void;
}) {
  const days = row?.daysWorked ?? 0;
  const scheduled = row?.scheduledDays ?? 0;
  const came =
    scheduleAssumed || scheduled === 0
      ? isAr ? `الحضور ${days === 0 ? "0" : daysWords(days, true)}` : `${daysWords(days, false)} at work`
      : isAr ? `الحضور ${days} من ${scheduled} يوم` : `${days} of ${scheduled} days`;
  const owedNote = !settlement || !dentist
    ? undefined
    : settlement.owed < 0
      ? isAr ? `مدفوع مقدّم ${money(-settlement.owed)}` : `Paid ahead by ${money(-settlement.owed)}`
      : settlement.owedBefore > 0
        ? isAr ? `منها ${money(settlement.owedBefore)} من قبل` : `${money(settlement.owedBefore)} from before`
        : undefined;

  return (
    <div className="rounded-[18px] bg-ink-slab p-3 text-white">
      <div className="flex items-center gap-2.5 pb-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-[15.5px] font-semibold leading-tight">{staff.name}</h2>
          <p className="mt-0.5 truncate text-[12px] font-medium text-white/65">
            {formatStaffRoleLabel(staff, isAr)} · {came}
          </p>
        </div>
        {onSetSalary ? (
          <button type="button" onClick={onSetSalary} className="ms-auto min-h-[38px] shrink-0 whitespace-nowrap rounded-full bg-accent px-3.5 text-[13px] font-bold text-ink">
            {isAr ? "حدّد المرتب" : "Set the salary"}
          </button>
        ) : row?.activeNow ? (
          <span className="ms-auto flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap pt-0.5 text-[12px] font-medium">
            <span aria-hidden className="size-2 rounded-full bg-[#16A35F]" />
            {isAr ? "في العيادة" : "At work"}
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Tile main label={isAr ? "الإجمالي المستحق" : "Owed in total"} note={owedNote}><Egp n={owed} isAr={isAr} /></Tile>
        <Tile label={isAr ? "ساعات الشغل" : "Hours worked"}><span className="font-figure">{hoursShort(row?.minutesWorked ?? 0, isAr)}</span></Tile>
        <Tile label={dentist ? (isAr ? "المكسب في الفترة" : "Earned this period") : isAr ? "مرتب الفترة" : "Pay this period"}><Egp n={earned} isAr={isAr} /></Tile>
        <Tile label={isAr ? "إجمالي المدفوع" : "Paid out"}>
          <span className="text-[#5BE0A0]">{settlement ? <Egp n={settlement.paidInPeriod} isAr={isAr} /> : "…"}</span>
        </Tile>
      </div>
    </div>
  );
}
