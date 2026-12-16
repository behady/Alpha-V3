/**
 * The reads behind the assistant's ready-made answers.
 *
 * Each function loads what one answer needs with the Admin SDK and hands it to the pure builder
 * in this folder. The caller (the chat route) has already checked that the person may see it.
 *
 * Server only.
 */

import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { rowInScope } from "@/lib/branchAccess";
import { LOCATIONS_DOC, parseClinicBranches } from "@/lib/clinicLocations";
import { isFullAccessRole } from "@/lib/permissions";
import { isDentistStaff } from "@/lib/staffRoles";
import { allowedFor } from "@/lib/server/branchAccess";
import { LEDGER_AUDIT_COLLECTION } from "@/lib/server/ledgerAuditWrite";
import { buildMoneyDay, type MoneyDay } from "./cashAnswer";
import { buildDebts, type DebtFilter, type Debts } from "./debts";
import { paymentChanges, type PaymentChange } from "./paymentChanges";
import { buildPatientFile, matchPatients, type FileAccess, type PatientFile } from "./patientFile";
import { patientOrthoCases } from "@/lib/ortho/patientOrthoServer";
import { buildSchedule, type Schedule, type ScheduleFilter } from "./schedule";
import { parseDentalLabs, LABS_SETTINGS_DOC } from "@/lib/dentalLabs";
import { LAB_PAYMENTS_COLLECTION, type LabPayment } from "@/lib/labAccounts";
import { LAB_CASES_COLLECTION, type LabCase } from "@/lib/labCases";
import { buildLabAnswer, type LabAnswer, type LabFilter } from "./labAnswer";
import { CLAIMS_COLLECTION, parseClaim, type InsuranceClaim } from "@/lib/insurance/claims";
import { parsePayers } from "@/lib/payers";
import { buildApprovals, type ApprovalFilter, type Approvals } from "./approvalsAnswer";
import { buildLeadsAnswer, type LeadFilter, type LeadsAnswer } from "./leadsAnswer";
import type { StockDelivery, StockDrawer, StockItem, StockLine, StockUse, StockVariant } from "@/lib/stock/types";
import { buildStockAnswer, type StockAnswer, type StockFilter } from "./stockAnswer";
import { DISCOUNTS_DOC, PRICE_LISTS_DOC, parseDiscountSettings, parsePriceLists } from "@/lib/priceLists";
import { buildPriceAnswer, type PriceAnswer } from "./priceAnswer";
import { WORDING_DOC } from "@/lib/insurance/claims";
import { DEFAULT_METLIFE_WORDING } from "@/lib/insuranceStatementMetlife";
import { parseSettlement, SETTLEMENTS_COLLECTION, type StaffSettlement } from "@/lib/staffSettlement";
import { buildSettlement } from "@/lib/staffSettlementView";
import { buildStaffOwedAnswer, owedWho, type OwedStaff, type StaffOwedAnswer } from "./staffOwedAnswer";

type Row = Record<string, unknown> & { id: string };
type Snap = { docs: { id: string; data: () => Record<string, unknown> }[] };

const rows = (snap: Snap): Row[] => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const live = (list: Row[]) => list.filter((r) => !["deleted", "cancelled"].includes(String(r.status || "").toLowerCase()));

export type MoneyAnswer = { ok: true; money: MoneyDay; branchLabel: string; hasBranches: boolean } | { ok: false; error: string };

/**
 * Money for a period, for the branch on screen.
 *
 * `branchId` is what the chat sent ("" = all branches). Someone limited to certain branches gets
 * only those, whatever was sent: asking the assistant is not a way round the branch ticks.
 */
export async function answerMoney(args: { clinicId: string; uid: string; role: string | null | undefined; startDate: string; endDate: string; branchId?: unknown }): Promise<MoneyAnswer> {
  const { clinicId, startDate, endDate } = args;
  const [ledgerSnap, locations] = await Promise.all([
    adminClinicCollection(clinicId, "ledger").where("date", ">=", startDate).where("date", "<=", endDate).get(),
    adminClinicDoc(clinicId, "settings", LOCATIONS_DOC).get(),
  ]);
  const branches = parseClinicBranches(locations.exists ? locations.data() : null);
  let ledger = live(rows(ledgerSnap));
  let branchLabel = "";

  const sent = typeof args.branchId === "string" ? args.branchId : "";
  if (branches.length > 0) {
    const allowed = isFullAccessRole(args.role) ? branches : await allowedFor(clinicId, args.uid, branches);
    if (sent) {
      const branch = allowed.find((b) => b.id === sent);
      if (!branch) return { ok: false, error: "This person cannot see that branch's money. Tell them so plainly." };
      ledger = ledger.filter((r) => rowInScope(r, sent));
      branchLabel = branch.name;
    } else if (allowed.length < branches.length) {
      const ids = new Set(allowed.map((b) => b.id));
      ledger = ledger.filter((r) => typeof r.branchId === "string" && ids.has(r.branchId));
      branchLabel = allowed.map((b) => b.name).join(", ");
    }
  }

  return { ok: true, money: buildMoneyDay({ rows: ledger, startDate, endDate, branches: branches.map((b) => ({ id: b.id, name: b.name })) }), branchLabel, hasBranches: branches.length > 0 };
}

/** Who owes, always clinic-wide: one patient is one account whichever branch they visit. */
export async function answerWhoOwes(args: { clinicId: string; today: string; filter: DebtFilter; days?: number; limit?: number; patientId?: string }): Promise<Debts> {
  const { clinicId, today, filter } = args;
  const col = (name: string) => adminClinicCollection(clinicId, name);

  if (filter === "patient") {
    const patientId = String(args.patientId || "").trim();
    if (!patientId) return buildDebts({ ledger: [], patients: [], today, filter, patientId: "" });
    const [ledgerSnap, patientSnap] = await Promise.all([col("ledger").where("patientId", "==", patientId).get(), col("patients").doc(patientId).get()]);
    const file = patientSnap.exists ? [{ id: patientId, ...(patientSnap.data() as Record<string, unknown>) }] : [];
    return buildDebts({ ledger: live(rows(ledgerSnap)), patients: file, today, filter, patientId });
  }

  const [ledgerSnap, patientsSnap, extraSnap] = await Promise.all([
    col("ledger").get(),
    col("patients").select("name", "phone", "whatsappOptOut").get(),
    filter === "today"
      ? col("appointments").where("date", "==", today).select("patientId").get()
      : filter === "finished"
        ? col("clinical_notes").where("status", "in", ["Planned", "Ongoing"]).select("patientId").get()
        : Promise.resolve({ docs: [] } as Snap),
  ]);
  const ids = new Set(rows(extraSnap as Snap).map((r) => String(r.patientId || "")).filter(Boolean));

  return buildDebts({
    ledger: live(rows(ledgerSnap)),
    patients: rows(patientsSnap as Snap),
    today,
    filter,
    days: args.days,
    limit: args.limit,
    ...(filter === "today" ? { todayPatientIds: ids } : {}),
    ...(filter === "finished" ? { openTreatmentPatientIds: ids } : {}),
  });
}

/** Payments deleted or edited in a period, from the audit trail. */
export async function answerPaymentChanges(args: { clinicId: string; startDate: string; endDate: string }): Promise<PaymentChange[]> {
  const snap = await adminClinicCollection(args.clinicId, LEDGER_AUDIT_COLLECTION).where("date", ">=", args.startDate).where("date", "<=", args.endDate).get();
  return paymentChanges(rows(snap));
}

export type ScheduleAnswer = { ok: true; schedule: Schedule; branchLabel: string } | { ok: false; error: string };

/**
 * Appointments for a day or a period, for the branch on screen.
 *
 * Branch rule as for money: someone limited to certain branches sees only those. `mine` narrows
 * to the asker's own appointments ("who is my next patient"): their name is read from their staff
 * record, never taken from the chat.
 */
export async function answerSchedule(args: {
  clinicId: string;
  uid: string;
  role: string | null | undefined;
  startDate: string;
  endDate: string;
  filter: ScheduleFilter;
  dentist?: string;
  mine?: boolean;
  branchId?: unknown;
  today: string;
  nowTime: string;
}): Promise<ScheduleAnswer> {
  const { clinicId, startDate, endDate } = args;
  const [apptSnap, locations] = await Promise.all([
    adminClinicCollection(clinicId, "appointments").where("date", ">=", startDate).where("date", "<=", endDate).get(),
    adminClinicDoc(clinicId, "settings", LOCATIONS_DOC).get(),
  ]);
  const branches = parseClinicBranches(locations.exists ? locations.data() : null);
  let appointments = rows(apptSnap);
  let branchLabel = "";

  const sent = typeof args.branchId === "string" ? args.branchId : "";
  if (branches.length > 0) {
    const allowed = isFullAccessRole(args.role) ? branches : await allowedFor(clinicId, args.uid, branches);
    if (sent) {
      const branch = allowed.find((b) => b.id === sent);
      if (!branch) return { ok: false, error: "This person cannot see that branch's appointments. Tell them so plainly." };
      appointments = appointments.filter((r) => rowInScope(r, sent));
      branchLabel = branch.name;
    } else if (allowed.length < branches.length) {
      const ids = new Set(allowed.map((b) => b.id));
      appointments = appointments.filter((r) => typeof r.branchId === "string" && ids.has(r.branchId));
      branchLabel = allowed.map((b) => b.name).join(", ");
    }
  }

  let dentist = String(args.dentist || "").trim();
  if (!dentist && args.mine) {
    const me = await adminClinicCollection(clinicId, "staff").where("uid", "==", args.uid).limit(1).get();
    dentist = String(me.docs[0]?.data()?.name || "").trim();
    if (!dentist) return { ok: false, error: "This person has no staff record with a name, so their own appointments cannot be picked out. Ask which dentist they mean." };
  }

  return { ok: true, schedule: buildSchedule({ appointments, startDate, endDate, filter: args.filter, dentist, today: args.today, nowTime: args.nowTime }), branchLabel };
}

export type PatientMatch = { id: string; name: string; phone: string; fileId: string };

/**
 * Who the person means: an id, a name or a phone number. Three fields per patient are read, never
 * the whole file, so naming a patient costs the same in a clinic of fifty or five thousand.
 */
export async function findPatients(clinicId: string, query: string): Promise<PatientMatch[]> {
  const asked = String(query || "").trim();
  if (!asked) return [];
  const col = adminClinicCollection(clinicId, "patients");
  const pick = (id: string, d: Record<string, unknown>): PatientMatch => ({ id, name: String(d.name || ""), phone: String(d.phone || ""), fileId: String(d.fileId || "") });

  if (/^[A-Za-z0-9_-]{15,40}$/.test(asked)) {
    const byId = await col.doc(asked).get();
    if (byId.exists) return [pick(asked, byId.data() as Record<string, unknown>)];
  }

  const snap = await col.select("name", "phone", "fileId").get();
  return matchPatients(snap.docs.map((d) => pick(d.id, d.data())), asked);
}

/**
 * One patient's file. Reads only that patient's own records; the whole patient list is read (three
 * fields each) only for "is this patient registered twice".
 */
export async function answerPatientFile(args: {
  clinicId: string;
  patientId: string;
  today: string;
  sees: FileAccess;
  tooth?: string;
  duplicates?: boolean;
  /** The clinic's `orthoPlans` switch, already known to the caller. Off: `ortho_plans` is never read. */
  orthoOn?: boolean;
}): Promise<PatientFile | null> {
  const { clinicId, patientId, sees } = args;
  const col = (name: string) => adminClinicCollection(clinicId, name);
  const none = Promise.resolve({ docs: [] } as Snap);

  const [patientSnap, apptSnap, notesSnap, ledgerSnap, othersSnap, orthoCases] = await Promise.all([
    col("patients").doc(patientId).get(),
    sees.appointments ? col("appointments").where("patientId", "==", patientId).get() : none,
    sees.clinical ? col("clinical_notes").where("patientId", "==", patientId).get() : none,
    col("ledger").where("patientId", "==", patientId).get(),
    args.duplicates ? col("patients").select("name", "phone", "fileId").get() : none,
    patientOrthoCases(clinicId, patientId, args.orthoOn === true),
  ]);
  if (!patientSnap.exists) return null;

  return buildPatientFile({
    patient: { id: patientId, ...(patientSnap.data() as Record<string, unknown>) },
    appointments: rows(apptSnap as Snap),
    notes: rows(notesSnap as Snap),
    ledger: live(rows(ledgerSnap as Snap)),
    today: args.today,
    sees,
    tooth: args.tooth,
    ...(args.duplicates ? { otherPatients: rows(othersSnap as Snap) } : {}),
    ...(orthoCases.length > 0 ? { orthoCases } : {}),
  });
}

type BranchScope = { ok: true; rows: Row[]; label: string } | { ok: false; error: string };

/**
 * Narrows rows to the branch on screen, or to the branches this person works in. The same rule as
 * money and the schedule: asking the assistant is not a way round the branch ticks.
 */
async function scopeToBranch(list: Row[], args: { clinicId: string; uid: string; role: string | null | undefined; branchId?: unknown; what: string }): Promise<BranchScope> {
  const locations = await adminClinicDoc(args.clinicId, "settings", LOCATIONS_DOC).get();
  const branches = parseClinicBranches(locations.exists ? locations.data() : null);
  if (branches.length === 0) return { ok: true, rows: list, label: "" };
  const allowed = isFullAccessRole(args.role) ? branches : await allowedFor(args.clinicId, args.uid, branches);
  const sent = typeof args.branchId === "string" ? args.branchId : "";
  if (sent) {
    const branch = allowed.find((b) => b.id === sent);
    if (!branch) return { ok: false, error: `This person cannot see that branch's ${args.what}. Tell them so plainly.` };
    return { ok: true, rows: list.filter((r) => rowInScope(r, sent)), label: branch.name };
  }
  if (allowed.length < branches.length) {
    const ids = new Set(allowed.map((b) => b.id));
    return { ok: true, rows: list.filter((r) => typeof r.branchId === "string" && ids.has(r.branchId)), label: allowed.map((b) => b.name).join(", ") };
  }
  return { ok: true, rows: list, label: "" };
}

export type LabResult = { ok: true; lab: LabAnswer; branchLabel: string } | { ok: false; error: string };

const OPEN_LAB_STATUSES = ["at_lab", "returned_to_lab", "tryin_back", "back"];

/**
 * The lab board's questions. Only the cases a question needs are read: the open ones for "out",
 * "late", "due" and "waiting"; one patient's; or all of them for accounts and per-lab counts.
 * What the clinic owes a lab is one account for the whole clinic, so it is not cut by branch.
 */
export async function answerLab(args: {
  clinicId: string;
  uid: string;
  role: string | null | undefined;
  branchId?: unknown;
  today: string;
  filter: LabFilter;
  date?: string;
  startDate?: string;
  endDate?: string;
  patientId?: string;
  lab?: string;
}): Promise<LabResult> {
  const { clinicId, filter, today } = args;
  const col = (name: string) => adminClinicCollection(clinicId, name);
  const cases = col(LAB_CASES_COLLECTION);
  const none = Promise.resolve({ docs: [] } as Snap);

  const wholeBook = filter === "owed" || filter === "by_lab";
  const [caseSnap, paymentSnap, labsSnap, bookedSnap] = await Promise.all([
    filter === "patient" ? cases.where("patientId", "==", String(args.patientId || "")).get() : wholeBook ? cases.get() : cases.where("status", "in", OPEN_LAB_STATUSES).get(),
    filter === "owed" ? col(LAB_PAYMENTS_COLLECTION).get() : none,
    filter === "owed" ? adminClinicDoc(clinicId, "settings", LABS_SETTINGS_DOC).get() : Promise.resolve(null),
    filter === "unbooked" ? col("appointments").where("date", ">=", today).select("patientId", "status").get() : none,
  ]);

  let caseRows = rows(caseSnap as Snap);
  let branchLabel = "";
  if (filter !== "owed") {
    const scoped = await scopeToBranch(caseRows, { clinicId, uid: args.uid, role: args.role, branchId: args.branchId, what: "lab work" });
    if (!scoped.ok) return scoped;
    caseRows = scoped.rows;
    branchLabel = scoped.label;
  }

  const booked = new Set(
    rows(bookedSnap as Snap)
      .filter((a) => !["cancelled", "no show", "completed", "rescheduled"].includes(String(a.status || "").toLowerCase()))
      .map((a) => String(a.patientId || ""))
      .filter(Boolean),
  );

  return {
    ok: true,
    branchLabel,
    lab: buildLabAnswer({
      cases: caseRows as unknown as LabCase[],
      payments: rows(paymentSnap as Snap) as unknown as LabPayment[],
      labs: labsSnap && labsSnap.exists ? parseDentalLabs(labsSnap.data()).map((l) => ({ id: l.id, name: l.name })) : [],
      today,
      filter,
      date: args.date,
      startDate: args.startDate,
      endDate: args.endDate,
      patientId: args.patientId,
      lab: args.lab,
      bookedPatientIds: booked,
    }),
  };
}

/**
 * Insurance approvals. Open ones for "waiting" and "expiring"; one month's sheet by the two fields
 * the server keeps for exactly that (`workMonths`, `sheetMonth`); or one patient's.
 */
export async function answerApprovals(args: { clinicId: string; today: string; filter: ApprovalFilter; days?: number; month?: string; company?: string; patientId?: string }): Promise<Approvals> {
  const { clinicId, filter } = args;
  const claims = adminClinicCollection(clinicId, CLAIMS_COLLECTION);
  const month = String(args.month || "");

  const [snaps, payersSnap] = await Promise.all([
    filter === "patient"
      ? Promise.all([claims.where("patientId", "==", String(args.patientId || "")).get()])
      : filter === "month"
        ? Promise.all([claims.where("workMonths", "array-contains", month).get(), claims.where("sheetMonth", "==", month).get()])
        : Promise.all([claims.where("status", "in", ["approved", "treated"]).get()]),
    adminClinicDoc(clinicId, "settings", "payers").get(),
  ]);

  const byId = new Map<string, InsuranceClaim>();
  for (const snap of snaps) {
    for (const d of snap.docs) {
      const claim = parseClaim(d.id, d.data());
      if (claim) byId.set(d.id, claim);
    }
  }

  return buildApprovals({
    claims: [...byId.values()],
    payers: parsePayers(payersSnap.data() ?? null).map((p) => ({ id: p.id, name: p.name })),
    today: args.today,
    filter,
    days: args.days,
    month,
    company: args.company,
    patientId: args.patientId,
  });
}

export type LeadsResult = { ok: true; leads: LeadsAnswer; branchLabel: string } | { ok: false; error: string };

/** Open leads only (new and contacted): the ones somebody still has to act on. */
export async function answerLeads(args: { clinicId: string; uid: string; role: string | null | undefined; branchId?: unknown; today: string; filter: LeadFilter }): Promise<LeadsResult> {
  const snap = await adminClinicCollection(args.clinicId, "leads").where("stage", "in", ["new", "contacted"]).get();
  const scoped = await scopeToBranch(rows(snap), { clinicId: args.clinicId, uid: args.uid, role: args.role, branchId: args.branchId, what: "leads" });
  if (!scoped.ok) return scoped;
  return { ok: true, branchLabel: scoped.label, leads: buildLeadsAnswer({ leads: scoped.rows, filter: args.filter, today: args.today, nowMs: Date.now() }) };
}

/**
 * The stock cupboard. The cupboard itself (items, brands, drawers, rows) is small and read whole;
 * uses and deliveries are read only for the period asked. The older inventory list is read only
 * when the cupboard has no rows at all.
 */
export async function answerStock(args: { clinicId: string; filter: StockFilter; query?: string; startDate?: string; endDate?: string }): Promise<StockAnswer> {
  const { clinicId, filter } = args;
  const col = (name: string) => adminClinicCollection(clinicId, name);
  const none = Promise.resolve({ docs: [] } as Snap);
  const inPeriod = (name: string) => col(name).where("date", ">=", String(args.startDate || "")).where("date", "<=", `${String(args.endDate || "")}\uf8ff`).get();

  const [items, variants, lines, drawers, uses, deliveries] = await Promise.all([
    col("stock_items").get(),
    col("stock_variants").get(),
    col("stock_lines").get(),
    col("stock_drawers").get(),
    filter === "used" ? inPeriod("stock_uses") : none,
    filter === "spend" ? inPeriod("stock_deliveries") : none,
  ]);
  const legacy = lines.docs.length === 0 ? rows(await col("inventory").get()) : [];

  return buildStockAnswer({
    items: rows(items) as unknown as StockItem[],
    variants: rows(variants) as unknown as StockVariant[],
    lines: rows(lines) as unknown as StockLine[],
    drawers: rows(drawers) as unknown as StockDrawer[],
    uses: rows(uses as Snap) as unknown as StockUse[],
    deliveries: rows(deliveries as Snap) as unknown as StockDelivery[],
    legacy,
    filter,
    query: args.query,
    startDate: args.startDate,
    endDate: args.endDate,
  });
}

/** A treatment's price on the standard list, a company's list or a named list ("VIP"). Five fields per treatment are read. */
export async function answerPrice(args: { clinicId: string; service: string; company?: string }): Promise<PriceAnswer> {
  const { clinicId } = args;
  const [services, listsSnap, payersSnap] = await Promise.all([
    adminClinicCollection(clinicId, "services").select("name", "nameAr", "price", "prices", "listId").get(),
    adminClinicDoc(clinicId, "settings", PRICE_LISTS_DOC).get(),
    adminClinicDoc(clinicId, "settings", "payers").get(),
  ]);
  return buildPriceAnswer({
    services: rows(services as Snap),
    lists: parsePriceLists((listsSnap.data() as Record<string, unknown> | undefined) ?? null),
    payers: parsePayers(payersSnap.data() ?? null).map((p) => ({ id: p.id, name: p.name, priceListId: p.priceListId, format: p.format })),
    service: args.service,
    company: args.company,
  });
}

/**
 * What the "log my work" summary needs besides the patient: the price list (with each row's
 * pricing rule), the patient's own list, whether the asker is a dentist (then the work is theirs),
 * the team's dentists (to find one named), the patient's notes and plans (open work is finished,
 * never charged twice; a plan job is linked) and the clinic's discount reasons. Reads only; the
 * Save goes to /api/clinical/procedures like the procedure editor.
 */
export async function loadTreatmentDraftInputs(args: { clinicId: string; patientId: string; uid: string }) {
  const { clinicId } = args;
  const [services, listsSnap, patientSnap, meSnap, staffSnap, notesSnap, plansSnap, discountsSnap, chargesSnap] = await Promise.all([
    adminClinicCollection(clinicId, "services").select("name", "nameAr", "price", "prices", "listId", "pricingMode", "visits", "waitDays", "durationMinutes").get(),
    adminClinicDoc(clinicId, "settings", PRICE_LISTS_DOC).get(),
    adminClinicDoc(clinicId, "patients", args.patientId).get(),
    adminClinicCollection(clinicId, "staff").where("uid", "==", args.uid).limit(1).get(),
    adminClinicCollection(clinicId, "staff").select("name", "role", "isDentist").get(),
    adminClinicCollection(clinicId, "clinical_notes")
      .where("patientId", "==", args.patientId)
      .select(
        "status", "procedure", "procedures", "serviceId", "serviceIds", "tooth", "cost", "ledgerId", "date", "doctor", "doctorId",
        "planId", "planOptionId", "planLineId", "planVisit", "isContinued", "continuedFromNoteId",
      )
      .get(),
    adminClinicCollection(clinicId, "treatment_plans").where("patientId", "==", args.patientId).get(),
    adminClinicDoc(clinicId, "settings", DISCOUNTS_DOC).get(),
    // Charges that point back at a note: the other link direction older rows were written with.
    adminClinicCollection(clinicId, "ledger").where("patientId", "==", args.patientId).select("type", "clinicalNoteId").get(),
  ]);
  const charged = new Set(
    rows(chargesSnap as Snap)
      .filter((r) => r.type === "procedure" && typeof r.clinicalNoteId === "string" && r.clinicalNoteId)
      .map((r) => String(r.clinicalNoteId)),
  );
  const me = meSnap.docs[0];
  const meData = (me?.data() ?? {}) as Record<string, unknown>;
  const dentist = !!me && isDentistStaff({ role: String(meData.role || ""), isDentist: meData.isDentist === true });
  const patientListId = String((patientSnap.data() as Record<string, unknown> | undefined)?.defaultPriceListId || "").trim();
  return {
    services: rows(services as Snap),
    lists: parsePriceLists((listsSnap.data() as Record<string, unknown> | undefined) ?? null),
    patientListId: patientListId || null,
    doctorId: dentist ? me.id : "",
    doctorName: dentist ? String(meData.name || "").trim() : "",
    dentists: rows(staffSnap as Snap)
      .filter((s) => isDentistStaff({ role: String(s.role || ""), isDentist: s.isDentist === true }))
      .map((s) => ({ id: String(s.id), name: String(s.name || "").trim() }))
      .filter((s) => s.name),
    notes: rows(notesSnap as Snap).map((n) => (charged.has(n.id) ? { ...n, chargeLinked: true } : n)),
    plans: (plansSnap as Snap).docs.map((d) => ({ id: d.id, data: d.data() })),
    discountReasons: parseDiscountSettings((discountsSnap.data() as Record<string, unknown> | undefined) ?? null).reasons,
  };
}

export type StaffOwedResult =
  | { ok: true; answer: StaffOwedAnswer; self: boolean; branchLabel: string }
  | { ok: false; error: string; candidates?: string[] };

/**
 * What the clinic still owes one team member after payouts and deductions: the Team page's own
 * reads (their ledger rows, the treated/sent approvals, their settlements) run through the Team
 * page's own builder. Reads only.
 *
 * Branch: an Owner or Admin gets the branch on their screen, like the Team page; a dentist asking
 * about himself gets every branch, since all of it is his.
 */
export async function answerStaffOwed(args: {
  clinicId: string;
  uid: string;
  role: string | null | undefined;
  branchId?: unknown;
  today: string;
  dentist: string;
}): Promise<StaffOwedResult> {
  const { clinicId } = args;
  const staffSnap = await adminClinicCollection(clinicId, "staff").select("name", "uid", "role", "isDentist", "paidDaily", "paidDailyFrom").get();
  const staff: OwedStaff[] = (staffSnap as Snap).docs.map((d) => {
    const r = d.data();
    return {
      id: d.id,
      name: String(r.name ?? "").trim(),
      uid: typeof r.uid === "string" ? r.uid : undefined,
      role: String(r.role ?? ""),
      isDentist: r.isDentist === true,
      paidDaily: r.paidDaily === true,
      paidDailyFrom: typeof r.paidDailyFrom === "string" ? r.paidDailyFrom : undefined,
    };
  }).filter((s) => s.name);
  const who = owedWho({ role: args.role, uid: args.uid, staff, query: args.dentist });
  if (!who.ok) return who;

  let scopeBranchId = "";
  let branchLabel = "";
  const sent = typeof args.branchId === "string" ? args.branchId : "";
  if (sent && isFullAccessRole(args.role)) {
    const locations = await adminClinicDoc(clinicId, "settings", LOCATIONS_DOC).get();
    const branch = parseClinicBranches(locations.exists ? locations.data() : null).find((b) => b.id === sent);
    if (branch) {
      scopeBranchId = branch.id;
      branchLabel = branch.name;
    }
  }

  const staffId = who.who.id;
  const [ledgerSnap, claimsSnap, settleSnap, wordingSnap] = await Promise.all([
    adminClinicCollection(clinicId, "ledger").where("doctorId", "==", staffId).get(),
    adminClinicCollection(clinicId, CLAIMS_COLLECTION).where("status", "in", ["treated", "sent"]).get(),
    adminClinicCollection(clinicId, SETTLEMENTS_COLLECTION).where("staffId", "==", staffId).get(),
    adminClinicDoc(clinicId, "settings", WORDING_DOC).get(),
  ]);
  // The clinic's names for insurance service codes, the way the Team page reads them (useWording).
  const wording: Record<string, string> = { ...DEFAULT_METLIFE_WORDING };
  const table = wordingSnap.exists ? wordingSnap.get("metlife") : null;
  if (table && typeof table === "object") {
    for (const [code, entry] of Object.entries(table as Record<string, unknown>)) {
      const ar = entry && typeof entry === "object" ? (entry as { ar?: unknown }).ar : undefined;
      if (typeof ar === "string" && ar.trim()) wording[code] = ar.trim();
    }
  }
  const { view, totals } = buildSettlement({
    staff: { id: staffId, name: who.who.name },
    ledger: rows(ledgerSnap as Snap),
    claims: (claimsSnap as Snap).docs.map((d) => parseClaim(d.id, d.data())).filter((c): c is InsuranceClaim => c !== null),
    settlements: (settleSnap as Snap).docs.map((d) => parseSettlement(d.id, d.data())).filter((s): s is StaffSettlement => s !== null),
    wording,
    scopeBranchId,
    period: { start: args.today, end: args.today },
  });
  return { ok: true, answer: buildStaffOwedAnswer(who.who, totals, view.owed), self: who.self, branchLabel };
}
