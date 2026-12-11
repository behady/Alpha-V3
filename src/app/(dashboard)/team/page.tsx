"use client";

/**
 * The team, one person at a time.
 *
 * Team Overview used to be a second mode of the attendance screen: a wide table with a row per
 * person, and two modals hanging off each row — one for their shift and pay, one for their punches.
 * Three surfaces, and none of them agreed about the period. Answering "is Hana being paid right"
 * meant reading a row, opening a cog, opening a clock, and holding the arithmetic in your head.
 *
 * So the team becomes its own page, and a person becomes the unit: tap a face, get that person's
 * hours, every clock-in and clock-out with how far from the clinic it was taken, what they earned
 * payment by payment, and the roster and rate that produced all of it — in one column, with nothing
 * opening over anything else.
 *
 * Two deliberate calls worth knowing about:
 *
 *  - The pay figures come from `buildHrSection`, the same function the nightly brief and
 *    /api/payroll use, run here in the browser. It is a pure function, and running it rather than
 *    keeping a fourth copy of the same sums is how this page and the brief stop disagreeing about
 *    somebody's wages. It is run in the browser rather than fetched because the route refuses
 *    anyone without HR access, and a dentist should be able to read their own figures.
 *  - Commission is the STORED `doctorCommissionAmount` on each payment, which is what the reports
 *    add up. The old screen recalculated it, so for older rows it quietly disagreed with Reports →
 *    Dentist Performance. A person's own profile is the worst place for that.
 */

import { signalLater } from "@/lib/historySignalLater";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Users } from "lucide-react";
import { Timestamp, deleteField, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { logActivity } from "@/lib/logger";
import { deleteRecord, RecycleBinError } from "@/lib/recycleBinApi";
import { createStaffSettlement, deleteStaffSettlement, MoneyApiError, setPaymentCommission, setStaffPaidDaily, updateStaffSettlement, type StaffSettlementDraft } from "@/lib/moneyApi";
import { parseSettlement, SETTLEMENTS_COLLECTION, type StaffSettlement } from "@/lib/staffSettlement";
import { buildSettlement } from "@/lib/staffSettlementView";
import FeatureGate from "@/components/FeatureGate";
import PageHeader from "@/components/dashboard/PageHeader";
import AddUserModal from "@/components/settings/AddUserModal";
import { buildHrSection } from "@/lib/automation/briefing/hr";
import type { HrStaffRow } from "@/lib/automation/briefing/types";
import type { PunchRecord, StaffRecord } from "@/lib/automation/briefing/data";
import { expectedScheduleFor, punchRecordFrom, staffRecordFrom, type Schedule } from "@/lib/hrClient";
import { commissionByStaff, NO_COMMISSION, type StaffCommission } from "@/lib/staffCommission";
import { buildAttendanceSheet, type AttendanceSheet } from "@/lib/attendanceSheet";
import { insuranceWorkByStaff, NO_INSURANCE_WORK, type StaffInsuranceWork } from "@/lib/staffInsurance";
import { monthsBetween } from "@/lib/insurance/billingMonth";
import { CLAIMS_COLLECTION, parseClaim, type InsuranceClaim } from "@/lib/insurance/claims";
import { useWording } from "@/components/insurance/useWording";
import { presetOf, rangeFor, rangeText, getFirstDay, getToday, type DateRange, type RangePreset } from "@/lib/reportHelpers";
import { isDentistStaff, type StaffRoleFields } from "@/lib/staffRoles";
import { useActiveBranch } from "@/lib/useActiveBranch";
import { rowInScope } from "@/lib/branchAccess";
import { useBranchForMoney } from "@/lib/useBranchForMoney";
import BranchSelector from "@/components/shared/BranchSelector";
import { settingsText } from "@/config/settingsText";
import TeamList, { type RailPerson } from "./TeamList";
import StaffProfile, { type PayDraft, type ProfileStaff, type RateRow, type SettlementView } from "./StaffProfile";
import { DAYS_EN, parseTab, type ProfileTab } from "./profileKit";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { PRIVATE_PAYER_ID } from "@/lib/payers";
import { STANDARD_LIST_ID } from "@/lib/priceLists";
import { hasFeature } from "@/lib/subscriptions";
import { listHoldsPermission } from "@/config/permissionsCatalog";
import { readOrthoPay, type OrthoPay } from "@/lib/ortho/share";
import type { OrthoPaySetting } from "./SettingsTab";
import type { OrthoDaysSetting } from "./OrthoPaySection";
import { normalizeOrthoDays } from "@/lib/ortho/orthoDays";

type StaffDoc = { id: string } & Record<string, unknown>;

/** Local calendar day, matching how a punch is filed. A UTC slice moves an evening shift a day. */
function localYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function TeamPage() {
  const { user } = useAuth();
  const { isAdmin, clinicId, clinic } = useClinic();
  const { language } = useLanguage();
  const { showToast, confirm } = useUI();
  const router = useRouter();
  const params = useSearchParams();
  const isAr = language === "ar";
  const { branches, allowedBranches, activeBranchId, setActiveBranchId, canChooseAll, scopeBranchId } = useActiveBranch();
  const { requireBranchForMoney, picker: branchPicker } = useBranchForMoney();

  /**
   * Who may look at the team, character for character the same test the attendance screen makes.
   * Deliberately NOT the same as who may change a rate — reading the roster is a rota question,
   * changing somebody's wage is not.
   */
  const canAdmin =
    isAdmin ||
    user?.permissions?.includes("attendance.admin") ||
    user?.permissions?.includes("access.settings");
  const canEdit = Boolean(isAdmin);
  /** The "add a team member" form, opened from under the list. Admin-only, as the route is. */
  const [addingPerson, setAddingPerson] = useState(false);

  const [range, setRange] = useState<DateRange>({ start: getFirstDay(), end: getToday() });
  const preset = presetOf(range);
  const [staffDocs, setStaffDocs] = useState<StaffDoc[]>([]);
  const [punches, setPunches] = useState<PunchRecord[]>([]);
  const [loadedLedger, setLedger] = useState<Record<string, unknown>[]>([]);
  // Commission and payroll are read per branch: only the branch on screen's rows count, and rows
  // from before branches show only under All branches.
  const ledger = useMemo(() => loadedLedger.filter((r) => rowInScope(r, scopeBranchId)), [loadedLedger, scopeBranchId]);
  const [loadedClaims, setClaims] = useState<InsuranceClaim[]>([]);
  // Insurance shares are read per branch too: a claim carries the branch its rows were written for,
  // and claims from before branches show only under All branches.
  const claims = useMemo(() => loadedClaims.filter((c) => rowInScope(c, scopeBranchId)), [loadedClaims, scopeBranchId]);
  /**
   * The open dentist's WHOLE history, not just the period: every payment on their work, every
   * counted approval, every payout. Settlements are poured over earnings oldest-first, so a
   * period cannot be settled on its own — what October owes depends on what September left.
   */
  const [history, setHistory] = useState<{ staffId: string; ledger: Record<string, unknown>[]; claims: InsuranceClaim[]; settlements: StaffSettlement[]; loaded: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const selectedId = params.get("staff");
  // The open tab sits in the URL next to the person, so a refresh or a shared link lands on it.
  const tab = parseTab(params.get("tab"));
  const hrefFor = useCallback((staffId: string, t: ProfileTab) => `/team?staff=${staffId}${t === "summary" ? "" : `&tab=${t}`}`, []);

  /**
   * The team, the punches and the money, each in one listener.
   *
   * The old screen re-created all three every time the logs modal opened or closed, because the
   * modal's state was in the effect's dependencies — so opening somebody's punch list re-read the
   * whole month's ledger. Here, selecting a person is the main interaction on the page, so it must
   * cost nothing: the selection lives in the URL and touches no listener.
   */
  useEffect(() => {
    if (!canAdmin || !clinicId) return;
    const unsubStaff = onSnapshot(getClinicCollection("staff"), (snap) => {
      setStaffDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setLoading(false);
    });
    const unsubPunches = onSnapshot(
      query(
        getClinicCollection("attendance"),
        where("checkIn", ">=", Timestamp.fromDate(new Date(`${range.start}T00:00:00`))),
        where("checkIn", "<=", Timestamp.fromDate(new Date(`${range.end}T23:59:59.999`))),
      ),
      (snap) => {
        // The `attendance` collection also holds waiting-room check-ins for PATIENTS; only a staff
        // punch carries `userId`, so that is the filter rather than a guess at the shape.
        setPunches(
          snap.docs
            .map((d) => punchRecordFrom(d.id, d.data() as Record<string, unknown>))
            .filter((p) => p.userId)
            .sort((a, b) => (b.checkIn?.getTime() ?? 0) - (a.checkIn?.getTime() ?? 0)),
        );
      },
    );
    const unsubLedger = onSnapshot(
      query(
        getClinicCollection("ledger"),
        where("date", ">=", range.start),
        where("date", "<=", range.end),
      ),
      (snap) => setLedger(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    );
    // Insurance work is paid apart from private work: the claims register, not the ledger. A
    // clinic without the add-on simply has no claims, so the listeners cost it nothing.
    // Each service is paid in the period IT was done, which can be a month after its approval was
    // issued or first treated. `workMonths` on the claim names every month it has work in, so one
    // listener finds them all; claims saved before that field existed are still found by either
    // date, as before. All three are merged, and `insuranceWorkByStaff` keeps the services whose
    // own day falls in the period.
    const byApproval = new Map<string, InsuranceClaim>();
    const byTreatment = new Map<string, InsuranceClaim>();
    const byWorkMonth = new Map<string, InsuranceClaim>();
    const publishClaims = () => setClaims([...new Map([...byApproval, ...byTreatment, ...byWorkMonth]).values()]);
    const months = monthsBetween(range.start, range.end);
    const claimsListener = (field: "approvalDate" | "treatedDate" | "workMonths", into: Map<string, InsuranceClaim>) =>
      onSnapshot(
        field === "workMonths"
          ? query(getClinicCollection(CLAIMS_COLLECTION), where("workMonths", "array-contains-any", months))
          : query(getClinicCollection(CLAIMS_COLLECTION), where(field, ">=", range.start), where(field, "<=", range.end)),
        (snap) => {
          into.clear();
          for (const d of snap.docs) {
            const claim = parseClaim(d.id, d.data());
            if (claim) into.set(claim.id, claim);
          }
          publishClaims();
        },
        () => {
          into.clear();
          publishClaims();
        },
      );
    const unsubClaimsByApproval = claimsListener("approvalDate", byApproval);
    const unsubClaimsByTreatment = claimsListener("treatedDate", byTreatment);
    // `array-contains-any` takes at most 30 values: a longer period falls back on the two above.
    const unsubClaimsByWorkMonth = months.length >= 1 && months.length <= 30 ? claimsListener("workMonths", byWorkMonth) : () => {};
    return () => {
      unsubStaff();
      unsubPunches();
      unsubLedger();
      unsubClaimsByApproval();
      unsubClaimsByTreatment();
      unsubClaimsByWorkMonth();
    };
  }, [canAdmin, clinicId, range.start, range.end]);
  const wording = useWording(clinicId);
  const insuranceWork: Map<string, StaffInsuranceWork> = useMemo(
    () => insuranceWorkByStaff(claims, wording, { start: range.start, end: range.end }),
    [claims, wording, range.start, range.end],
  );

  const staffRecords: StaffRecord[] = useMemo(
    () => staffDocs.map((d) => staffRecordFrom(d.id, d as Record<string, unknown>)),
    [staffDocs],
  );

  const hrRows: Map<string, HrStaffRow> = useMemo(() => {
    if (staffRecords.length === 0) return new Map();
    const now = new Date();
    const { section } = buildHrSection({
      staff: staffRecords,
      punches: punches as PunchRecord[],
      startDate: range.start,
      endDate: range.end,
      today: localYmd(now),
      nowMinutes: now.getHours() * 60 + now.getMinutes(),
      timeZone: "Africa/Cairo",
      geofenceRadiusM: Number((clinic as { geofenceRadiusM?: number } | null)?.geofenceRadiusM) || 200,
      monthStart: getFirstDay(),
    });
    return new Map(section.staff.map((r) => [r.staffId, r]));
  }, [staffRecords, punches, range.start, range.end, clinic]);

  // Payments on insurance work earn nothing here (the share is on the approved amount, above), so
  // they are left out of the private list. The claims name their treatment rows, which may be dated
  // outside the period a payment falls in.
  const commissions: Map<string, StaffCommission> = useMemo(() => {
    const insuranceRowIds = new Set(loadedClaims.flatMap((c) => Object.values(c.ledgerIds).map((l) => l.ledgerId)));
    return commissionByStaff(ledger, staffDocs.map((d) => ({ id: d.id, name: String(d.name ?? "") })), insuranceRowIds);
  }, [ledger, staffDocs, loadedClaims]);

  /**
   * The rail, from the STAFF list rather than from the payroll result.
   *
   * `buildHrSection` drops a person with no punches and no schedule, which is exactly the new hire
   * somebody is looking for. A team page that hid the people who have not clocked in yet would be
   * missing the ones worth checking.
   */
  const people: RailPerson[] = useMemo(
    () =>
      staffDocs
        .map((d) => {
          const row = hrRows.get(d.id);
          return {
            id: d.id,
            name: String(d.name ?? "") || (isAr ? "بدون اسم" : "Unnamed"),
            role: String(d.role ?? "Staff"),
            isDentist: d.isDentist === true,
            photoURL: typeof d.photoURL === "string" ? d.photoURL : null,
            onFloor: Boolean(row?.activeNow),
            needsAttention: Boolean(
              row && (row.absentDays > 0 || row.openShifts > 0 || row.overtimePendingMinutes > 0),
            ),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, isAr ? "ar" : "en")),
    [staffDocs, hrRows, isAr],
  );

  // Seed the selection once the team arrives, without adding a history entry for it.
  useEffect(() => {
    if (selectedId || people.length === 0) return;
    router.replace(hrefFor(people[0].id, tab), { scroll: false });
  }, [selectedId, people, router, tab, hrefFor]);

  const selectedDoc = staffDocs.find((d) => d.id === selectedId) || null;

  // The history listeners follow the selected dentist. Three queries, none needing an index:
  // ledger rows stamped with their id, treated/sent claims (the dentist map cannot be queried),
  // and their settlements. `loaded` counts the listeners that have answered, so the profile can
  // tell "nothing paid yet" from "still loading".
  // Everyone can be paid, not only dentists: a receptionist's payouts are the same record, with
  // no earnings to pour them over.
  const historyStaffId = selectedDoc?.id ?? "";
  useEffect(() => {
    if (!canAdmin || !clinicId || !historyStaffId) {
      setHistory(null);
      return;
    }
    const staffId = historyStaffId;
    setHistory({ staffId, ledger: [], claims: [], settlements: [], loaded: 0 });
    const bump = (patch: Partial<{ ledger: Record<string, unknown>[]; claims: InsuranceClaim[]; settlements: StaffSettlement[] }>) =>
      setHistory((h) => (h && h.staffId === staffId ? { ...h, ...patch, loaded: Math.min(3, h.loaded + 1) } : h));
    const unsubLedger = onSnapshot(
      query(getClinicCollection("ledger"), where("doctorId", "==", staffId)),
      (snap) => bump({ ledger: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }),
      () => bump({ ledger: [] }),
    );
    const unsubClaims = onSnapshot(
      query(getClinicCollection(CLAIMS_COLLECTION), where("status", "in", ["treated", "sent"])),
      (snap) => bump({ claims: snap.docs.map((d) => parseClaim(d.id, d.data())).filter((c): c is InsuranceClaim => c !== null) }),
      () => bump({ claims: [] }),
    );
    const unsubSettlements = onSnapshot(
      query(getClinicCollection(SETTLEMENTS_COLLECTION), where("staffId", "==", staffId)),
      (snap) => bump({ settlements: snap.docs.map((d) => parseSettlement(d.id, d.data())).filter((s): s is StaffSettlement => s !== null) }),
      () => bump({ settlements: [] }),
    );
    return () => {
      unsubLedger();
      unsubClaims();
      unsubSettlements();
    };
  }, [canAdmin, clinicId, historyStaffId]);

  const settlementView: SettlementView | null = useMemo(() => {
    if (!history || history.loaded < 3 || !selectedDoc || history.staffId !== selectedDoc.id) return null;
    return buildSettlement({
      staff: { id: selectedDoc.id, name: String(selectedDoc.name ?? "") },
      ledger: history.ledger,
      claims: history.claims,
      settlements: history.settlements,
      wording,
      scopeBranchId,
      period: { start: range.start, end: range.end },
    }).view;
  }, [history, selectedDoc, wording, range.start, range.end, scopeBranchId]);

  const profileStaff: ProfileStaff | null = useMemo(() => {
    if (!selectedDoc) return null;
    const d = selectedDoc as Record<string, unknown>;
    return {
      id: selectedDoc.id,
      uid: typeof d.uid === "string" ? d.uid : undefined,
      name: String(d.name ?? "") || (isAr ? "بدون اسم" : "Unnamed"),
      role: String(d.role ?? "Staff"),
      isDentist: d.isDentist === true,
      phone: typeof d.phone === "string" ? d.phone : undefined,
      email: typeof d.email === "string" ? d.email : undefined,
      speciality: typeof d.speciality === "string" ? d.speciality : undefined,
      baseSalary: Number(d.baseSalary) || 0,
      commissionPercentage: Number(d.commissionPercentage) || 0,
      overtimeMultiplier: Number(d.overtimeMultiplier) || 1.5,
      registeredDeviceId: typeof d.registeredDeviceId === "string" ? d.registeredDeviceId : null,
      permissions: Array.isArray(d.permissions) ? (d.permissions as string[]) : [],
      branchIds: Array.isArray(d.branchIds) ? (d.branchIds as string[]) : undefined,
      paidDaily: d.paidDaily === true,
      paidDailyFrom: typeof d.paidDailyFrom === "string" ? d.paidDailyFrom : null,
      discountLimitPercent: typeof d.discountLimitPercent === "number" ? d.discountLimitPercent : null,
    };
  }, [selectedDoc, isAr]);

  // --- what this dentist earns on each insurance company and each price list -----------------
  const { payers, priceLists } = usePricingPolicy();
  const rateRows: RateRow[] = useMemo(() => {
    if (!selectedDoc) return [];
    const d = selectedDoc as Record<string, unknown>;
    const usual = Number(d.commissionPercentage) || 0;
    const byPayer = (d.commissionByPayer && typeof d.commissionByPayer === "object" ? d.commissionByPayer : {}) as Record<string, unknown>;
    const byList = (d.commissionByList && typeof d.commissionByList === "object" ? d.commissionByList : {}) as Record<string, unknown>;
    const ownOf = (v: unknown): number | null => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
    const companies = payers.filter((p) => p.id !== PRIVATE_PAYER_ID && p.active);
    const companyLists = new Set(companies.map((p) => p.priceListId).filter(Boolean));
    return [
      // Private patients earn the dentist's usual rate, so the owner can set it in this list
      // beside the companies rather than in the pay form above.
      {
        kind: "usual" as const,
        id: PRIVATE_PAYER_ID,
        name: isAr ? "خاص" : "Private",
        own: usual,
        fallback: usual,
        fallbackIsCompany: false,
      },
      ...companies.map((p) => ({
        kind: "payer" as const,
        id: p.id,
        name: isAr ? p.nameAr || p.name : p.name,
        own: ownOf(byPayer[p.id]),
        fallback: typeof p.dentistRate === "number" ? p.dentistRate : usual,
        fallbackIsCompany: typeof p.dentistRate === "number",
      })),
      // Price lists that are not a company's (a company's list is the company's row above).
      ...priceLists
        .filter((l) => l.active && l.id !== STANDARD_LIST_ID && !companyLists.has(l.id))
        .map((l) => ({
          kind: "list" as const,
          id: l.id,
          name: isAr ? l.nameAr || l.name : l.name,
          own: ownOf(byList[l.id]),
          fallback: usual,
          fallbackIsCompany: false,
        })),
    ];
  }, [selectedDoc, payers, priceLists, isAr]);

  const setRate = useCallback(
    async (row: RateRow, value: number | null) => {
      if (!selectedDoc || !canEdit) return;
      // The usual rate cannot be cleared: it is what every blank line falls back to.
      if (row.kind === "usual" && value === null) return;
      const field =
        row.kind === "usual" ? "commissionPercentage" : `${row.kind === "payer" ? "commissionByPayer" : "commissionByList"}.${row.id}`;
      try {
        // Cleared = removed, never 0: a blank means "the rate beside it", 0 means "earns nothing".
        await updateDoc(getClinicDoc("staff", selectedDoc.id), { [field]: value === null ? deleteField() : value });
        await logActivity(
          { uid: user?.uid, name: user?.name, role: user?.role },
          "Staff Updated",
          `${String(selectedDoc.name ?? "")}: rate on ${row.name} ${value === null ? "cleared" : `set to ${value}%`}`,
        );
        showToast(isAr ? "النسبة اتحفظت" : "Rate saved", "success");
      } catch {
        showToast(isAr ? "مقدرناش نحفظ النسبة" : "Could not save that rate", "error");
      }
    },
    [selectedDoc, canEdit, user, showToast, isAr],
  );

  // --- what this dentist earns from ortho payments (staff.orthoPay) ---------------------------
  // Saved the same way as the rates above (updateDoc on the staff row, Activity log), and only the
  // `orthoPay` field: the commission fields are never part of this write. Staff rows are Admin-only
  // in the Firestore rules, so `canEdit` (Admin) is required on top of ortho.manage.
  const orthoOn = hasFeature(clinic, "orthoPlans");
  const canSetOrthoPay = canEdit && (isAdmin || listHoldsPermission(user?.permissions, "ortho.manage"));
  const saveOrthoPay = useCallback(
    async (pay: OrthoPay): Promise<boolean> => {
      if (!selectedDoc || !canSetOrthoPay) return false;
      try {
        await updateDoc(getClinicDoc("staff", selectedDoc.id), { orthoPay: pay });
        await logActivity(
          { uid: user?.uid, name: user?.name, role: user?.role },
          "Staff Updated",
          `${String(selectedDoc.name ?? "")}: ortho pay set to ${
            pay.mode === "percent" ? `${pay.pct}% of each payment` : `${pay.fromDown} from the down payment, ${pay.perInstalment} from each instalment`
          }`,
        );
        showToast(isAr ? "أجر التقويم اتحفظ" : "Ortho pay saved", "success");
        return true;
      } catch {
        showToast(isAr ? "مقدرناش نحفظ أجر التقويم" : "Could not save ortho pay", "error");
        return false;
      }
    },
    [selectedDoc, canSetOrthoPay, user, showToast, isAr],
  );
  // --- "Does ortho" and his ortho days (staff.doesOrtho, staff.orthoDays) ---------------------
  // Its own write of exactly these two fields, under the same gate as Ortho pay. Turning "Does
  // ortho" off keeps the stored days, so turning it back on brings them back.
  const saveOrthoDays = useCallback(
    async (doesOrtho: boolean, days: number[]): Promise<boolean> => {
      if (!selectedDoc || !canSetOrthoPay) return false;
      const orthoDays = normalizeOrthoDays(days);
      try {
        await updateDoc(getClinicDoc("staff", selectedDoc.id), { doesOrtho: doesOrtho === true, orthoDays });
        await logActivity(
          { uid: user?.uid, name: user?.name, role: user?.role },
          "Staff Updated",
          `${String(selectedDoc.name ?? "")}: ${
            doesOrtho ? `does ortho, on ${orthoDays.length ? orthoDays.map((d) => DAYS_EN[d]).join(", ") : "every working day"}` : "does not do ortho"
          }`,
        );
        showToast(isAr ? "أيام التقويم اتحفظت" : "Ortho days saved", "success");
        return true;
      } catch {
        showToast(isAr ? "مقدرناش نحفظ أيام التقويم" : "Could not save ortho days", "error");
        return false;
      }
    },
    [selectedDoc, canSetOrthoPay, user, showToast, isAr],
  );
  const orthoPaySetting: (OrthoPaySetting & { days: OrthoDaysSetting | null }) | null = useMemo(
    () =>
      orthoOn && selectedDoc
        ? {
            current: readOrthoPay(selectedDoc as Record<string, unknown>),
            canEdit: canSetOrthoPay,
            onSave: saveOrthoPay,
            days: isDentistStaff(selectedDoc as StaffRoleFields)
              ? { doesOrtho: selectedDoc.doesOrtho === true, orthoDays: normalizeOrthoDays(selectedDoc.orthoDays), onSave: saveOrthoDays }
              : null,
          }
        : null,
    [orthoOn, selectedDoc, canSetOrthoPay, saveOrthoPay, saveOrthoDays],
  );

  const saveBranchIds = useCallback(
    async (ids: string[] | null) => {
      if (!selectedDoc || !canEdit) return;
      const bt = settingsText("teamBranches", isAr ? "ar" : "en");
      try {
        // All ticked = the field goes away (absent means every branch); never undefined.
        await updateDoc(getClinicDoc("staff", selectedDoc.id), { branchIds: ids ?? deleteField() });
        await logActivity(
          { uid: user?.uid, name: user?.name, role: user?.role },
          "Staff Updated",
          `${String(selectedDoc.name ?? "")}: branches ${ids === null ? "set to all" : ids.join(", ")}`,
        );
        showToast(bt.branchesSaved, "success");
      } catch {
        showToast(bt.branchesFailed, "error");
      }
    },
    [selectedDoc, canEdit, user, showToast, isAr],
  );

  /** "Paid daily": the dentist takes their share from each payment (lib/dailyPay.ts). */
  const savePaidDaily = useCallback(
    async (on: boolean): Promise<void> => {
      if (!selectedDoc || !canEdit) return;
      try {
        await setStaffPaidDaily(selectedDoc.id, on, clinicId);
        showToast(
          on
            ? isAr ? "اتسجل: بياخد نصيبه من كل دفعة" : "Saved: takes their share from each payment"
            : isAr ? "اتسجل: نصيبه بيتجمع لحد ما تدفعله" : "Saved: their share adds up until you pay it",
          "success",
        );
      } catch (err) {
        showToast(err instanceof MoneyApiError ? err.message : isAr ? "مقدرناش نحفظ" : "Could not save that", "error");
      }
    },
    [selectedDoc, canEdit, clinicId, showToast, isAr],
  );

  const selectedSchedule: { schedule: Schedule; assumed: boolean } = useMemo(
    () => expectedScheduleFor((selectedDoc as Record<string, unknown> | null)?.attendanceSchedule),
    [selectedDoc],
  );

  const selectedPunches = useMemo(
    () =>
      selectedDoc
        ? punches.filter((p) => p.userId === (selectedDoc.uid || selectedDoc.id) || p.staffId === selectedDoc.id)
        : [],
    [punches, selectedDoc],
  );

  /**
   * The clock-in sheet for one person: a line per shift and per missed day, each shift's pay. Built
   * on the same clock (today, now) as `hrRows` above, so its total is the engine's estimated pay.
   */
  const sheetFor = useCallback(
    (doc: StaffDoc): { sheet: AttendanceSheet; assumed: boolean; baseSalary: number; overtimeMultiplier: number } => {
      const d = doc as Record<string, unknown>;
      const { schedule, assumed } = expectedScheduleFor(d.attendanceSchedule);
      const own = punches.filter((p) => p.userId === (String(d.uid ?? "") || doc.id) || p.staffId === doc.id);
      const baseSalary = Number(d.baseSalary) || 0;
      const overtimeMultiplier = Number(d.overtimeMultiplier) || 1.5;
      const now = new Date();
      return {
        sheet: buildAttendanceSheet({
          punches: own,
          schedule,
          assumed,
          baseSalary,
          overtimeMultiplier,
          startDate: range.start,
          endDate: range.end,
          today: localYmd(now),
          nowMinutes: now.getHours() * 60 + now.getMinutes(),
          timeZone: "Africa/Cairo",
        }),
        assumed,
        baseSalary,
        overtimeMultiplier,
      };
    },
    [punches, range.start, range.end],
  );
  const selectedSheet = useMemo(() => (selectedDoc ? sheetFor(selectedDoc).sheet : null), [selectedDoc, sheetFor]);

  /** The clock-in sheet as Excel: the person on screen, or everyone with a line in the period. */
  const exportAttendance = useCallback(
    async (team: boolean) => {
      const docs = team ? [...staffDocs].sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), isAr ? "ar" : "en")) : selectedDoc ? [selectedDoc] : [];
      const people = docs
        .map((doc) => ({ name: String(doc.name ?? "") || (isAr ? "بدون اسم" : "Unnamed"), ...sheetFor(doc) }))
        .filter((p) => !team || p.sheet.rows.length > 0);
      if (people.length === 0) {
        showToast(isAr ? "مفيش حضور في الفترة دي." : "No clock-ins in this period.", "info");
        return;
      }
      try {
        const [{ default: XLSX }, { attendanceWorkbook, attendanceFileName }] = await Promise.all([
          import("xlsx-js-style"),
          import("@/lib/attendanceSheetXlsx"),
        ]);
        const wb = attendanceWorkbook({ people, start: range.start, end: range.end, isAr, team, timeZone: "Africa/Cairo" });
        signalLater({ kind: "export", action: "attendance_xlsx", label: attendanceFileName(team ? "team" : people[0].name, range.start, range.end) });
        XLSX.writeFile(wb, attendanceFileName(team ? "team" : people[0].name, range.start, range.end), { compression: true });
      } catch (err) {
        console.error("Attendance export failed:", err);
        showToast(isAr ? "مقدرناش نجهّز ملف الإكسل" : "Could not make the Excel file", "error");
      }
    },
    [staffDocs, selectedDoc, sheetFor, range.start, range.end, isAr, showToast],
  );

  /* --- writes ------------------------------------------------------------------------------- */

  const savePay = useCallback(
    async (draft: PayDraft) => {
      if (!selectedDoc) return;
      setSaving(true);
      try {
        await updateDoc(getClinicDoc("staff", selectedDoc.id), {
          attendanceSchedule: draft.schedule,
          overtimeMultiplier: draft.overtimeMultiplier,
          baseSalary: draft.baseSalary,
          commissionPercentage: draft.commissionPercentage,
          // Firestore refuses `undefined` outright, so an empty box is stored as an empty string.
          speciality: draft.speciality.trim(),
          // W7: written only when it changed, so saving the shifts never touches a limit nobody set.
          // Blank = back to the clinic's rule: the field is removed rather than stored as 0.
          ...(draft.discountLimitPercent !== (typeof selectedDoc.discountLimitPercent === "number" ? selectedDoc.discountLimitPercent : null)
            ? { discountLimitPercent: draft.discountLimitPercent === null ? deleteField() : draft.discountLimitPercent }
            : {}),
        });
        await logActivity(
          { uid: user?.uid, name: user?.name, role: user?.role },
          "Staff Attendance Settings Updated",
          `Updated shift, pay and speciality for ${String(selectedDoc.name ?? selectedDoc.id)}`,
        );
        showToast(isAr ? "اتحفظ" : "Saved", "success");
      } catch (err) {
        // The code names which of the three it was: a rules refusal (wrong role, or a suspended
        // clinic, whose writes the rules freeze on purpose), a missing row, or something else.
        const e = err as { code?: string; message?: string };
        showToast(`${isAr ? "مقدرناش نحفظ" : "Could not save"}: ${e?.code || e?.message || "unknown"}`, "error");
      } finally {
        setSaving(false);
      }
    },
    [selectedDoc, user, showToast, isAr],
  );

  const editLog = useCallback(
    async (logId: string, checkInStr: string, checkOutStr: string) => {
      if (!checkInStr) return;
      try {
        const inDate = new Date(checkInStr);
        const updates: Record<string, unknown> = {
          checkIn: Timestamp.fromDate(inDate),
          // Filed by LOCAL day, or correcting a late-evening shift moves it to another date.
          date: localYmd(inDate),
        };
        if (checkOutStr) {
          const outDate = new Date(checkOutStr);
          updates.checkOut = Timestamp.fromDate(outDate);
          updates.durationMinutes = Math.max(0, Math.round((outDate.getTime() - inDate.getTime()) / 60000));
          updates.status = "completed";
        } else {
          updates.checkOut = null;
          updates.durationMinutes = 0;
          updates.status = "active";
        }
        await updateDoc(getClinicDoc("attendance", logId), updates);
        await logActivity(
          { uid: user?.uid, name: user?.name, role: user?.role },
          "Attendance Log Updated",
          `Updated attendance log ${logId}`,
        );
        showToast(isAr ? "اتعدّل" : "Updated", "success");
      } catch {
        showToast(isAr ? "مقدرناش نعدّل" : "Could not update that log", "error");
      }
    },
    [user, showToast, isAr],
  );

  const removeLog = useCallback(
    async (logId: string) => {
      const ok = await confirm(
        isAr ? "تحذف الوقت ده؟ هيأثر على الحسابات." : "Delete this time log? It affects payroll.",
      );
      if (!ok) return;
      try {
        await deleteRecord(clinicId || "", "attendance", logId);
      } catch (err) {
        showToast(err instanceof RecycleBinError ? err.message : isAr ? "مقدرناش نحذف" : "Could not delete the log.", "error");
        return;
      }
      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Attendance Log Deleted",
        `Deleted attendance log ${logId}`,
        "system_logs",
        { severity: "HIGH", module: "attendance" },
      );
      showToast(isAr ? "اتنقل للمحذوفات" : "Moved to Recently Deleted.", "info");
    },
    [clinicId, confirm, user, showToast, isAr],
  );

  const decideOvertime = useCallback(
    async (logId: string, decision: "approved" | "rejected") => {
      try {
        await updateDoc(getClinicDoc("attendance", logId), { overtimeStatus: decision });
        await logActivity(
          { uid: user?.uid, name: user?.name, role: user?.role },
          "Overtime Decision",
          `Overtime for log ${logId} was ${decision}`,
        );
        showToast(isAr ? (decision === "approved" ? "تمت الموافقة" : "اترفض") : `Overtime ${decision}`, "success");
      } catch {
        showToast(isAr ? "مقدرناش نحدّث" : "Failed to update overtime status", "error");
      }
    },
    [user, showToast, isAr],
  );

  /**
   * One payment's rate, set by hand.
   *
   * Restored from the old team table, where the % was typed straight into the row. It is a real
   * need rather than a convenience: a one-off arrangement on a single case has to be recordable
   * without moving the dentist's standing rate, which would recalculate every other payment on
   * that treatment.
   *
   * The route does the arithmetic and the audit — the share and the clinic's profit are recomputed
   * from the new rate server-side, and the row is stamped as set by hand so a repair pass cannot
   * quietly put it back to the standing rate.
   */
  const setPct = useCallback(
    async (paymentId: string, pct: number) => {
      try {
        await setPaymentCommission(paymentId, pct, clinicId);
        showToast(isAr ? "النسبة اتغيّرت" : "Rate updated", "success");
      } catch (err) {
        showToast(
          err instanceof MoneyApiError ? err.message : isAr ? "مقدرناش نغيّر النسبة" : "Could not change that rate",
          "error",
        );
      }
    },
    [clinicId, showToast, isAr],
  );

  /**
   * The open dentist's commission for the period as an Excel file: the same two tables the profile
   * shows, built from the same values. The spreadsheet library loads only on the click.
   */
  const saveSettlement = useCallback(
    async (draft: StaffSettlementDraft, id: string | null): Promise<boolean> => {
      if (!selectedDoc) return false;
      // A payout is cash out through the ledger, so a NEW one is told which branch it belongs to
      // (asked only under "All branches"). Editing keeps the branch the entry already has.
      let branchId = "";
      if (!id) {
        const picked = await requireBranchForMoney();
        if (picked === null) return false;
        branchId = picked;
      }
      try {
        if (id) await updateStaffSettlement(id, { amount: draft.amount, date: draft.date, note: draft.note, ...(draft.method ? { method: draft.method } : {}) }, clinicId);
        else await createStaffSettlement(selectedDoc.id, { ...draft, ...(branchId ? { branchId } : {}) }, clinicId);
        showToast(
          draft.kind === "payout" ? (isAr ? "الدفعة اتسجلت" : "Payout recorded") : isAr ? "الخصم اتسجل" : "Deduction recorded",
          "success",
        );
        return true;
      } catch (err) {
        showToast(err instanceof MoneyApiError ? err.message : isAr ? "مقدرناش نحفظ" : "Could not save that", "error");
        return false;
      }
    },
    [selectedDoc, clinicId, showToast, isAr, requireBranchForMoney],
  );

  const removeSettlement = useCallback(
    async (id: string) => {
      const ok = await confirm(
        isAr ? "تحذف السطر ده؟ لو دفعة، هتتشال من المالية كمان." : "Delete this entry? A payout is removed from Finance as well.",
      );
      if (!ok) return;
      try {
        await deleteStaffSettlement(id, clinicId);
        showToast(isAr ? "اتحذف" : "Deleted", "success");
      } catch (err) {
        showToast(err instanceof MoneyApiError ? err.message : isAr ? "مقدرناش نحذف" : "Could not delete that", "error");
      }
    },
    [clinicId, confirm, showToast, isAr],
  );

  const exportCommission = useCallback(async () => {
    if (!profileStaff) return;
    try {
      const [{ default: XLSX }, { commissionWorkbook, commissionFileName }] = await Promise.all([
        import("xlsx-js-style"),
        import("@/lib/staffCommissionXlsx"),
      ]);
      const wb = commissionWorkbook({
        dentistName: profileStaff.name,
        start: range.start,
        end: range.end,
        commission: commissions.get(profileStaff.id) ?? NO_COMMISSION,
        insurance: insuranceWork.get(profileStaff.id) ?? NO_INSURANCE_WORK,
        isAr,
      });
      signalLater({ kind: "export", action: "team_xlsx", label: commissionFileName(profileStaff.name, range.start, range.end) });
      XLSX.writeFile(wb, commissionFileName(profileStaff.name, range.start, range.end), { compression: true });
    } catch (err) {
      console.error("Commission export failed:", err);
      showToast(isAr ? "مقدرناش نجهّز ملف الإكسل" : "Could not make the Excel file", "error");
    }
  }, [profileStaff, range.start, range.end, commissions, insuranceWork, isAr, showToast]);

  const unlinkDevice = useCallback(async () => {
    if (!selectedDoc) return;
    const ok = await confirm(
      isAr
        ? `تفك ربط موبايل ${String(selectedDoc.name ?? "")}؟`
        : `Unlink ${String(selectedDoc.name ?? "")}'s phone?`,
    );
    if (!ok) return;
    try {
      await updateDoc(getClinicDoc("staff", selectedDoc.id), { registeredDeviceId: null });
      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Staff Device Unlinked",
        `Unlinked attendance device for ${String(selectedDoc.name ?? selectedDoc.id)}`,
        "system_logs",
        { severity: "CRITICAL", module: "attendance" },
      );
      showToast(isAr ? "اتفك" : "Device unlinked.", "success");
    } catch {
      showToast(isAr ? "مقدرناش نفك الربط" : "Failed to unlink device.", "error");
    }
  }, [selectedDoc, confirm, user, showToast, isAr]);

  /* --- render ------------------------------------------------------------------------------- */

  const presets: { id: Exclude<RangePreset, "custom">; en: string; ar: string }[] = [
    { id: "today", en: "Today", ar: "النهارده" },
    { id: "week", en: "This week", ar: "الأسبوع ده" },
    { id: "month", en: "This month", ar: "الشهر ده" },
    { id: "lastMonth", en: "Last month", ar: "الشهر اللي فات" },
  ];

  if (!canAdmin) {
    return (
      <div className="min-h-full pb-24 lg:pb-10">
        <PageHeader
          title={isAr ? "الفريق" : "Team"}
          subtitle={isAr ? "للمالك والمديرين" : "Owner and admins"}
        />
        <div className="mx-auto max-w-[1600px] px-4 pt-6 md:px-6 xl:px-10">
          <p className="rounded-3xl border border-line bg-surface px-6 py-14 text-center text-[16px] font-bold text-ink-muted">
            {isAr ? "الصفحة دي مش متاحة لدورك." : "This page is not available for your role."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full pb-24 lg:pb-10" dir={isAr ? "rtl" : "ltr"}>
      {branchPicker}
      <PageHeader
        title={isAr ? "الفريق" : "Team"}
        subtitle={rangeText(range, isAr)}
      >
        {/* Which branch's figures these are; the same remembered choice as the dashboard. Nothing for a single-site clinic. */}
        <BranchSelector branches={branches} allowed={allowedBranches} value={activeBranchId} onChange={setActiveBranchId} allowAll={canChooseAll} compact />
        {/* On a phone the four periods do not fit beside the branch picker: they get their own
            row that swipes sideways, each pill on one line. From lg up the row is plain again. */}
        <div className="no-scrollbar flex min-w-0 max-w-full items-center gap-2 overflow-x-auto lg:overflow-visible">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setRange(rangeFor(p.id))}
              className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2.5 text-[15px] font-bold transition-colors ${
                preset === p.id
                  ? "bg-[#FACC15] text-ink"
                  : "border border-white/15 bg-white/5 text-white/70 hover:bg-white/15"
              }`}
            >
              {isAr ? p.ar : p.en}
            </button>
          ))}
        </div>
      </PageHeader>

      <div className="mx-auto max-w-[1440px] px-4 pt-5 md:px-6 xl:px-10 xl:pt-7">
        {loading ? (
          <div className="flex items-center justify-center gap-2.5 rounded-3xl border border-line bg-surface px-6 py-16 text-ink-muted">
            <Loader2 size={18} className="animate-spin" />
            <span className="text-[16px] font-bold">{isAr ? "بنحضّر الفريق…" : "Loading the team…"}</span>
          </div>
        ) : people.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-line bg-surface-subtle px-6 py-14 text-center">
            <Users size={22} className="text-ink-muted" />
            <p className="text-[17px] font-bold text-ink">{isAr ? "مفيش حد في الفريق لسه." : "Nobody on the team yet."}</p>
            {canEdit ? (
              <button type="button" onClick={() => setAddingPerson(true)} className="text-[15px] font-bold text-ink-body underline">
                {isAr ? "ضيف الفريق" : "Add your team"}
              </button>
            ) : (
              <Link href="/settings/users" className="text-[15px] font-bold text-ink-body underline">
                {isAr ? "ضيف الفريق" : "Add your team"}
              </Link>
            )}
          </div>
        ) : (
          /* The list beside the profile on a wide screen, above it on a phone. */
          <div className="grid gap-5 lg:grid-cols-[248px_minmax(0,1fr)] lg:gap-8">
            <TeamList
              people={people}
              selectedId={selectedId}
              onSelect={(id) => router.replace(hrefFor(id, tab), { scroll: false })}
              isAr={isAr}
              onAddPerson={canEdit ? () => setAddingPerson(true) : undefined}
            />
            {profileStaff && (
              <div data-tour="team-profile" className="min-w-0">
                <StaffProfile
                  staff={profileStaff}
                  row={hrRows.get(profileStaff.id) ?? null}
                  schedule={selectedSchedule.schedule}
                  scheduleAssumed={selectedSchedule.assumed}
                  punches={selectedPunches}
                  commission={
                    isDentistStaff(profileStaff)
                      ? commissions.get(profileStaff.id) ?? NO_COMMISSION
                      : NO_COMMISSION
                  }
                  insurance={isDentistStaff(profileStaff) ? insuranceWork.get(profileStaff.id) ?? NO_INSURANCE_WORK : NO_INSURANCE_WORK}
                  canEdit={canEdit}
                  isAr={isAr}
                  saving={saving}
                  tab={tab}
                  onTab={(t) => router.replace(hrefFor(profileStaff.id, t), { scroll: false })}
                  onSavePay={savePay}
                  onEditLog={editLog}
                  onDeleteLog={removeLog}
                  onOvertime={decideOvertime}
                  onUnlinkDevice={unlinkDevice}
                  onSetPct={setPct}
                  onExportCommission={exportCommission}
                  settlement={settlementView}
                  onSaveSettlement={saveSettlement}
                  onDeleteSettlement={removeSettlement}
                  rateRows={rateRows}
                  onSetRate={setRate}
                  branches={branches}
                  onSaveBranchIds={saveBranchIds}
                  onSetPaidDaily={savePaidDaily}
                  attendanceSheet={selectedSheet ?? sheetFor(selectedDoc as StaffDoc).sheet}
                  onExportAttendance={exportAttendance}
                  orthoPay={orthoPaySetting}
                />
              </div>
            )}
          </div>
        )}
      </div>
      {/* The staff listener above picks the new person up on its own; nothing to refresh. */}
      {addingPerson && <AddUserModal clinicId={clinicId} onClose={() => setAddingPerson(false)} />}
    </div>
  );
}

/** Sold as part of the attendance add-on: the page renders only once the subscription says so. */
export default function TeamPageGated() {
  return (
    <FeatureGate feature="attendance">
      {/*
        No PermissionGuard, deliberately, and matching /attendance: every member of staff may open
        the attendance area because that is where they clock in, and the sensitive half is gated on
        the page itself by `canAdmin`. A guard here would need a permission key that does not exist
        (`access.attendance`), which would lock the page for everyone including the owner.

        `useSearchParams` needs a Suspense boundary above it to prerender.
      */}
      <Suspense fallback={null}>
        <TeamPage />
      </Suspense>
    </FeatureGate>
  );
}
