"use client";

/**
 * Insurance — the approval papers, the claims they become, and the monthly sheet to the insurer.
 *
 * The receptionist drops the insurer's approval (a scan or a photo), the server reads it, and a card
 * shows what was read beside the paper. She corrects anything the checks flag, picks the patient,
 * saves; the claim appears in the list below. At the end of the month the Excel button builds the
 * insurer's own statement from those claims, and "Mark all as sent" records that it went.
 *
 * Payers with a document format (MetLife, NextCare, AXA) get the approval workflow. A company with no
 * approval paper (GASCO) gets a tab too, for whoever can see Finance: it is Finance's own company tab
 * (`InsurerTab`, the same component, reads and writes), so both pages always show the same account.
 * Apart from that tab, nothing on this page writes
 * to Firestore: reads are live listeners, every change goes through /api/insurance/* or the recycle
 * bin route. Unsaved readings live in this page's state; a refresh loses the card but not the file,
 * which comes back under "Uploaded, not saved" and is read again on a click.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, where, type DocumentData, type QuerySnapshot } from "firebase/firestore";
import { getDownloadURL, ref } from "firebase/storage";
import { ArrowUpRight, FileClock, Loader2, ShieldCheck } from "lucide-react";
import FeatureGate from "@/components/FeatureGate";
import { InsuranceEndedScreen, useInsuranceEnded } from "@/components/insurance/InsuranceEnded";
import { freeRefusalText } from "@/lib/freePlan";
import PermissionGuard from "@/components/PermissionGuard";
import PageHeader from "@/components/dashboard/PageHeader";
import InsurerTab from "@/components/finance/InsurerTab";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { useClinic } from "@/context/ClinicContext";
import { collectFromInsurer } from "@/lib/moneyApi";
import type { LedgerLite } from "@/lib/insurerLedger";
import { useUI } from "@/context/UIContext";
import { db, storage } from "@/lib/firebase";
import { isInsurerFormat, parsePayers, PRIVATE_PAYER_ID, type InsurerFormat, type Payer } from "@/lib/payers";
import { readInsurance } from "@/lib/patientInsurance";
import { CLAIMS_COLLECTION, claimExtraction, DOCS_COLLECTION, parseClaim, WORDING_DOC, type InsuranceClaim } from "@/lib/insurance/claims";
import { DEFAULT_METLIFE_WORDING } from "@/lib/insuranceStatementMetlife";
import { DEFAULT_NEXTCARE_WORDING } from "@/lib/insuranceStatementNextcare";
import { useStatementHeader } from "@/lib/insuranceStatementHeader";
import { deleteRecord, RecycleBinError } from "@/lib/recycleBinApi";
import ApprovalDropZone from "@/components/insurance/ApprovalDropZone";
import ApprovalConfirmCard, { type PatientOption } from "@/components/insurance/ApprovalConfirmCard";
import ClaimsTable from "@/components/insurance/ClaimsTable";
import ClaimsExportBar from "@/components/insurance/ClaimsExportBar";
import { useClaims } from "@/components/insurance/useClaims";
import { useSheetDateMode } from "@/components/insurance/useSheetDateMode";
import { claimFinishedDate } from "@/lib/insurance/billingMonth";
import type { LinkedAppointmentLite } from "@/lib/insurance/appointments";
import { cairoToday, InsuranceCallError, monthRange, patchClaim, readDocument, recordInsurerPayment, type ClaimPatch, type OpenDoc } from "@/components/insurance/api";
import { tr } from "@/components/insurance/text";

const MAX_PATIENTS = 5000;

/** A company tab reads its own account; this page has no period rows to lend it (one stable empty list). */
const NO_ROWS: readonly LedgerLite[] = [];

type UnsavedDoc = { id: string; path: string; contentType: string; uploadedAt: number };

function fileNameOf(path: string): string {
  return path.split("/").pop() || path;
}

function InsurancePage() {
  const { language, isRTL } = useLanguage();
  const isAr = language === "ar";
  const t = useMemo(() => tr(isAr), [isAr]);
  const { clinicId, isAdmin } = useClinic();
  const { user } = useAuth();
  const { showToast } = useUI();
  /** The company tabs are Finance's own; someone who cannot open Finance does not get them here either. */
  const canSeeFinance = isAdmin || !!user?.permissions?.includes("access.finance");

  // --- the insurers this page can read for ------------------------------------------------------
  const [payers, setPayers] = useState<{ clinicId: string; list: Payer[] } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "settings", "payers"),
      (snap) => setPayers({ clinicId, list: parsePayers(snap.data()) }),
      (err) => {
        console.error("Payers subscription failed", err);
        setPayers({ clinicId, list: [] });
      },
    );
  }, [clinicId]);
  const payersReady = !!payers && payers.clinicId === clinicId;
  const insurers = useMemo(
    () => (payersReady ? payers!.list.filter((p) => p.active && p.id !== PRIVATE_PAYER_ID && isInsurerFormat(p.format)) : []),
    [payers, payersReady],
  );
  /** Companies with no approval paper (GASCO): billed straight from the treatments, as on Finance. */
  const contractPayers = useMemo(
    () => (payersReady && canSeeFinance ? payers!.list.filter((p) => p.active && p.id !== PRIVATE_PAYER_ID && !p.format) : []),
    [payers, payersReady, canSeeFinance],
  );
  const [range, setRange] = useState(() => monthRange(cairoToday()));
  // Which date places an approval in the range: its approval date, or the day it was finished.
  // The list, the counts beside each insurer and the monthly sheet all follow it.
  const [dateMode, setDateMode] = useSheetDateMode();
  const dateField = dateMode === "finish" ? "finishedDate" : "approvalDate";
  /**
   * How many approvals each insurer has in the range, from one query over every insurer.
   *
   * The list and the Excel show one insurer at a time, and the page used to open on whichever came
   * first in Settings. An approval saved for another insurer — from the booking popup or the
   * dashboard's Read approval, which never switch this page — was simply not there, with nothing
   * on screen to say the other insurer had any. The counts say it, and the page opens on an
   * insurer that has approvals.
   */
  const [rangeCounts, setRangeCounts] = useState<{ key: string; byPayer: Record<string, number> }>({ key: "", byPayer: {} });
  const countsKey = clinicId && range.from && range.to && range.from <= range.to ? `${clinicId}|${dateField}|${range.from}|${range.to}` : "";
  useEffect(() => {
    if (!countsKey || !clinicId) return;
    const claimsRef = collection(db, "clinics", clinicId, CLAIMS_COLLECTION);
    const fromMonth = range.from.slice(0, 7);
    const toMonth = range.to.slice(0, 7);
    // By finish date an approval follows the sheet month picked for it, exactly as the list does.
    const byMonth = dateField === "finishedDate";
    type Row = { payerId: unknown; sheetMonth: unknown };
    let dated: Map<string, Row> | null = null;
    let picked: Map<string, Row> | null = byMonth ? null : new Map();
    const rows = (snap: QuerySnapshot<DocumentData>) => new Map(snap.docs.map((d) => [d.id, { payerId: d.get("payerId"), sheetMonth: d.get("sheetMonth") }]));
    const publish = () => {
      if (dated === null || picked === null) return;
      const byPayer: Record<string, number> = {};
      new Map([...dated, ...picked]).forEach(({ payerId: id, sheetMonth }) => {
        if (typeof id !== "string") return;
        if (byMonth && typeof sheetMonth === "string" && sheetMonth && (sheetMonth < fromMonth || sheetMonth > toMonth)) return;
        byPayer[id] = (byPayer[id] ?? 0) + 1;
      });
      setRangeCounts({ key: countsKey, byPayer });
    };
    const failed = () => setRangeCounts({ key: countsKey, byPayer: {} });
    const stops = [
      onSnapshot(
        query(claimsRef, where(dateField, ">=", range.from), where(dateField, "<=", range.to)),
        (snap) => {
          dated = rows(snap);
          publish();
        },
        failed,
      ),
    ];
    if (byMonth) {
      stops.push(
        onSnapshot(
          query(claimsRef, where("sheetMonth", ">=", fromMonth), where("sheetMonth", "<=", toMonth)),
          (snap) => {
            picked = rows(snap);
            publish();
          },
          failed,
        ),
      );
    }
    return () => stops.forEach((stop) => stop());
  }, [countsKey, clinicId, range.from, range.to, dateField]);
  const counts = rangeCounts.key === countsKey ? rangeCounts.byPayer : {};
  const [pickedPayer, setPickedPayer] = useState("");
  const busiest = insurers.reduce<Payer | null>((best, p) => ((counts[p.id] ?? 0) > (best ? (counts[best.id] ?? 0) : 0) ? p : best), null);
  const payerId = insurers.some((p) => p.id === pickedPayer) ? pickedPayer : (busiest?.id ?? insurers[0]?.id ?? "");
  const payer = insurers.find((p) => p.id === payerId) ?? null;
  const payerFormat: InsurerFormat = isInsurerFormat(payer?.format) ? payer.format : "metlife";
  /** A company tab picked (or the only kind there is); the approval workflow steps aside for it. */
  const contractPayer = contractPayers.find((p) => p.id === pickedPayer) ?? (insurers.length === 0 ? (contractPayers[0] ?? null) : null);
  const payerLabel = (p: Payer) => (isAr ? p.nameAr || p.name : p.name);

  // --- the clinic's sheet wording, over the defaults ---------------------------------------------
  const [storedWording, setStoredWording] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, "settings", WORDING_DOC),
      (snap) => {
        // Each format keeps its own code table: NextCare's DEN-14 is not MetLife's D2391.
        const table = snap.get(payerFormat);
        const out: Record<string, string> = {};
        if (table && typeof table === "object") {
          for (const [code, entry] of Object.entries(table as Record<string, unknown>)) {
            const ar = entry && typeof entry === "object" ? (entry as { ar?: unknown }).ar : undefined;
            if (typeof ar === "string" && ar.trim()) out[code] = ar.trim();
          }
        }
        setStoredWording(out);
      },
      () => setStoredWording({}),
    );
  }, [clinicId, payerFormat]);
  const wording = useMemo(
    () => ({ ...(payerFormat === "nextcare" ? DEFAULT_NEXTCARE_WORDING : DEFAULT_METLIFE_WORDING), ...storedWording }),
    [storedWording, payerFormat],
  );

  // --- range, header, claims ---------------------------------------------------------------------
  const [header, setHeaderLine] = useStatementHeader(clinicId);
  // One list for the screen and the sheet: every insurer's sheet is built from exactly the approvals
  // listed, picked by the date mode above (NextCare's used to pick by treated date on its own).
  const { claims, loading: claimsLoading, failed: claimsFailed } = useClaims(clinicId, payerId, range.from, range.to, dateField);

  // --- the visits booked for approved services, for the progress line under each status ----------
  // One listener for the clinic: `claimId > ""` is every appointment that carries a link, and the
  // table matches them to its rows. Cancelled and no-show visits are filtered when counted.
  const [claimAppointments, setClaimAppointments] = useState<LinkedAppointmentLite[]>([]);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "appointments"), where("claimId", ">", "")),
      (snap) => setClaimAppointments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as LinkedAppointmentLite)),
      (err) => {
        console.error("Insurance appointments subscription failed", err);
        setClaimAppointments([]);
      },
    );
  }, [clinicId]);

  // --- the clinic's patients, for the picker -----------------------------------------------------
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [patientsVersion, setPatientsVersion] = useState(0);
  useEffect(() => {
    if (!clinicId) return;
    let cancelled = false;
    getDocs(query(collection(db, "clinics", clinicId, "patients"), limit(MAX_PATIENTS)))
      .then((snap) => {
        if (cancelled) return;
        setPatients(
          snap.docs
            .map((d) => {
              const p = d.data() as { name?: unknown; phone?: unknown };
              return {
                id: d.id,
                name: typeof p.name === "string" ? p.name : "",
                phone: typeof p.phone === "string" ? p.phone : "",
                // The stored membership, so the card can warn before a save overwrites it.
                insurance: readInsurance(d.data()),
              };
            })
            .filter((p) => p.name)
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      })
      .catch((err) => console.error("Patients load failed", err));
    return () => {
      cancelled = true;
    };
  }, [clinicId, patientsVersion]);

  // --- cards waiting to be confirmed -------------------------------------------------------------
  const [open, setOpen] = useState<OpenDoc[]>([]);
  const onRead = useCallback((d: OpenDoc) => {
    setOpen((prev) => (prev.some((o) => o.docId === d.docId) ? prev : [...prev, d]));
  }, []);
  const closeCard = (docId: string) => setOpen((prev) => prev.filter((o) => o.docId !== docId));

  // --- uploaded, read, never saved ---------------------------------------------------------------
  const [unsaved, setUnsaved] = useState<{ key: string; rows: UnsavedDoc[] }>({ key: "", rows: [] });
  const unsavedKey = clinicId && payerId ? `${clinicId}|${payerId}` : "";
  useEffect(() => {
    if (!unsavedKey || !clinicId) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, DOCS_COLLECTION), where("payerId", "==", payerId), where("claimId", "==", null)),
      (snap) => {
        const rows = snap.docs
          .map((d) => {
            const r = d.data() as { path?: unknown; contentType?: unknown; uploadedAt?: { toMillis?: () => number } };
            return {
              id: d.id,
              path: typeof r.path === "string" ? r.path : "",
              contentType: typeof r.contentType === "string" ? r.contentType : "",
              uploadedAt: r.uploadedAt?.toMillis?.() ?? 0,
            };
          })
          .filter((r) => r.path)
          .sort((a, b) => b.uploadedAt - a.uploadedAt);
        setUnsaved({ key: unsavedKey, rows });
      },
      (err) => {
        console.error("Unsaved insurance documents subscription failed", err);
        setUnsaved({ key: unsavedKey, rows: [] });
      },
    );
  }, [unsavedKey, clinicId, payerId]);
  const waiting = (unsaved.key === unsavedKey ? unsaved.rows : []).filter((u) => !open.some((o) => o.docId === u.id));

  const [rereading, setRereading] = useState("");
  /** Phones list the three newest uploads until asked for the rest. */
  const [showAllWaiting, setShowAllWaiting] = useState(false);
  const reread = async (row: UnsavedDoc) => {
    if (!clinicId || !payer || rereading) return;
    setRereading(row.id);
    try {
      const outcome = await readDocument({ clinicId, payerId: payer.id, docId: row.id, docPath: row.path });
      if (!outcome.ok) {
        showToast(outcome.unclear ? t("unclearPhoto") : freeRefusalText(outcome.reason, isAr) || outcome.error || t("rereadFailed"), "error");
        return;
      }
      const docUrl = await getDownloadURL(ref(storage, row.path)).catch(() => "");
      onRead({ payerId: payer.id, docId: row.id, docPath: row.path, docUrl, contentType: row.contentType, result: outcome.result, typed: false });
    } catch (err) {
      showToast(err instanceof InsuranceCallError && err.kind === "signed_out" ? t("signedOut") : t("rereadFailed"), "error");
    } finally {
      setRereading("");
    }
  };

  // --- showing one claim (after a save, or "already saved — open") ------------------------------
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const showClaim = async (claimId: string) => {
    if (!clinicId || !claimId) return;
    let claim: InsuranceClaim | null = null;
    try {
      const snap = await getDoc(doc(db, "clinics", clinicId, CLAIMS_COLLECTION, claimId));
      claim = snap.exists() ? parseClaim(snap.id, snap.data()) : null;
    } catch (err) {
      console.error("Claim lookup failed", err);
    }
    if (!claim) {
      showToast(t("claimNotFound"), "error");
      return;
    }
    // Also leaves a company tab, where the claim would not be on screen.
    if ((claim.payerId !== payerId || contractPayer) && insurers.some((p) => p.id === claim.payerId)) setPickedPayer(claim.payerId);
    // Shown by finish date, an approval that is not finished is on no list: go back to approval dates for it.
    const finished = dateMode === "finish" ? claimFinishedDate(claim) : null;
    if (dateMode === "finish" && !finished) setDateMode("approval");
    const placedBy = finished ?? claim.approvalDate;
    if (placedBy && (placedBy < range.from || placedBy > range.to)) setRange(monthRange(placedBy));
    setHighlightId(claim.id);
    // The table row on wide screens, the card on phones — whichever one is shown.
    const ids = [`claim-${claim.id}`, `claim-m-${claim.id}`];
    // The row may only exist after the range moves and the listener answers.
    window.setTimeout(
      () =>
        ids
          .map((id) => document.getElementById(id))
          .find((el) => el && el.offsetParent !== null)
          ?.scrollIntoView({ behavior: "smooth", block: "center" }),
      600,
    );
  };

  // --- editing a saved approval ------------------------------------------------------------------
  const [editing, setEditing] = useState<{ claim: InsuranceClaim; docUrl: string } | null>(null);
  const openEdit = async (claim: InsuranceClaim) => {
    let docUrl = "";
    if (claim.doc.path) {
      try {
        docUrl = await getDownloadURL(ref(storage, claim.doc.path));
      } catch (err) {
        console.error("Approval document link failed", err);
      }
    }
    setEditing({ claim, docUrl });
    window.setTimeout(() => document.getElementById("insurance-edit-card")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const onSaved = (docId: string, claimId: string) => {
    closeCard(docId);
    showToast(t("savedToast"), "success");
    // A new patient may have been created with the claim.
    setPatientsVersion((v) => v + 1);
    void showClaim(claimId);
  };

  // --- row changes -------------------------------------------------------------------------------
  const onPatch = useCallback(
    async (claim: InsuranceClaim, patch: ClaimPatch, branchId?: string): Promise<boolean> => {
      if (!clinicId) return false;
      try {
        const error = await patchClaim(clinicId, claim.id, patch, branchId);
        if (error) {
          showToast(`${t("updateFailed")}: ${error}`, "error");
          return false;
        }
        return true;
      } catch (err) {
        showToast(err instanceof InsuranceCallError && err.kind === "signed_out" ? t("signedOut") : t("updateFailed"), "error");
        return false;
      }
    },
    [clinicId, showToast, t],
  );

  const onDelete = async (claim: InsuranceClaim) => {
    if (!clinicId) return;
    try {
      const result = await deleteRecord(clinicId, CLAIMS_COLLECTION, claim.id);
      // The route answers per item: an approval whose share or insurer payment is already in the
      // books comes back "blocked" with the reason, not deleted.
      const item = result.results?.[0];
      if (item && item.status !== "deleted") {
        showToast(item.error || t("deleteFailed"), "error");
        return;
      }
      showToast(t("deleted"), "success");
    } catch (err) {
      showToast(err instanceof RecycleBinError ? err.message : t("deleteFailed"), "error");
    }
  };

  return (
    <div className={`min-h-full pb-24 lg:pb-8 ${isRTL ? "text-right" : "text-left"}`} dir={isRTL ? "rtl" : "ltr"}>
      <div className="mx-auto w-full max-w-[1920px] space-y-6 px-4 pt-5 pb-8 md:px-6 xl:space-y-8 xl:px-10 xl:pt-7 2xl:px-12">
        <PageHeader title={t("title")} subtitle={t("subtitle")} />

        {!payersReady ? (
          <div className="flex justify-center py-16">
            <Loader2 className="animate-spin text-ink-muted" size={22} />
          </div>
        ) : insurers.length === 0 && contractPayers.length === 0 ? (
          <div className="flex flex-col items-start gap-4 rounded-3xl border border-line bg-surface p-6 sm:flex-row sm:items-center">
            <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-ink-slab text-white">
              <ShieldCheck size={22} />
            </div>
            <p className="flex-1 text-[14px] font-semibold leading-relaxed text-ink-body">{t("noFormatPayers")}</p>
            <Link
              href="/settings/payers"
              className="inline-flex items-center gap-1.5 rounded-xl border border-line px-4 py-2 text-[13px] font-black text-ink transition-colors hover:bg-surface-subtle"
            >
              {t("openPayers")} <ArrowUpRight size={14} />
            </Link>
          </div>
        ) : (
          <>
            {/* --- which insurer ------------------------------------------------------------- */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("insurer")}</span>
              <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("insurer")}>
                {insurers.map((p) => {
                  const on = !contractPayer && p.id === payerId;
                  const n = counts[p.id] ?? 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setPickedPayer(p.id)}
                      className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors ${
                        on ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink hover:border-ink"
                      }`}
                    >
                      {payerLabel(p)}
                      <span className={`rounded-full px-2 py-0.5 font-figure text-xs ${on ? "bg-white/15 text-white" : n > 0 ? "bg-accent text-ink" : "bg-surface-muted text-ink-muted"}`}>
                        {n}
                      </span>
                    </button>
                  );
                })}
                {/* Companies with no approval paper: Finance's company tab, here as well. No count —
                    they have no approvals to count. */}
                {contractPayers.map((p) => {
                  const on = contractPayer?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setPickedPayer(p.id)}
                      className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors ${
                        on ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink hover:border-ink"
                      }`}
                    >
                      {payerLabel(p)}
                    </button>
                  );
                })}
              </div>
            </div>

            {contractPayer ? (
              <>
                {/* The period the Excel report covers; the list itself is the company's whole account, as on Finance. */}
                <section className="grid gap-4 rounded-3xl border border-line bg-surface p-5 sm:grid-cols-[11rem_11rem]">
                  <label className="block">
                    <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("from")}</span>
                    <input
                      type="date"
                      value={range.from}
                      onChange={(e) => e.target.value && setRange({ from: e.target.value, to: range.to })}
                      className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-sm font-bold text-ink outline-none transition-colors focus:border-ink focus:bg-surface"
                      dir="ltr"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10.5px] font-black uppercase tracking-wider text-ink-muted">{t("to")}</span>
                    <input
                      type="date"
                      value={range.to}
                      onChange={(e) => e.target.value && setRange({ from: range.from, to: e.target.value })}
                      className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-sm font-bold text-ink outline-none transition-colors focus:border-ink focus:bg-surface"
                      dir="ltr"
                    />
                  </label>
                </section>
                <InsurerTab
                  key={contractPayer.id}
                  payerId={contractPayer.id}
                  payerName={payerLabel(contractPayer)}
                  rows={NO_ROWS}
                  // Every branch, always: this page has no branch picker, and a company's month is
                  // ONE sheet for the whole clinic. Following the branch picked on another screen
                  // hid a second branch's patients from the list AND the Excel (owner, 2026-12-21).
                  scopeBranchId=""
                  isLoading={false}
                  collect={(id, chargeIds) => collectFromInsurer({ payerId: id, chargeIds, clinicId })}
                  collectClaim={(claimId, branchId) => recordInsurerPayment(clinicId || "", claimId, branchId || undefined)}
                  statementPeriod={range.from && range.to && range.from <= range.to ? { start: range.from, end: range.to } : undefined}
                  sheetPanel
                />
              </>
            ) : (
            <>
            <ApprovalDropZone payer={payer} onRead={onRead} />

            {/* --- uploaded, not saved ------------------------------------------------------- */}
            {waiting.length > 0 && (
              <section className="rounded-3xl border border-line bg-surface-subtle p-4">
                <p className="flex items-center gap-2 text-[12px] font-black uppercase tracking-wider text-ink">
                  <FileClock size={14} /> {t("unsavedTitle")}
                </p>
                <p className="mt-1 text-[12px] font-semibold text-ink-muted">{t("unsavedHint")}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {waiting.slice(0, 30).map((row, i) => (
                    <button
                      key={row.id}
                      type="button"
                      disabled={!!rereading}
                      onClick={() => reread(row)}
                      className={`${!showAllWaiting && i >= 3 ? "max-md:hidden" : ""} inline-flex max-w-full items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 max-md:min-h-10 text-[12.5px] font-bold text-ink transition-colors hover:border-ink disabled:cursor-wait disabled:opacity-60`}
                    >
                      {rereading === row.id && <Loader2 size={13} className="animate-spin" />}
                      <span className="truncate" dir="ltr">
                        {fileNameOf(row.path)}
                      </span>
                      {row.uploadedAt > 0 && (
                        <span className="shrink-0 text-[11px] font-semibold text-ink-faint">
                          {new Date(row.uploadedAt).toLocaleDateString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short" })}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                {Math.min(waiting.length, 30) > 3 && (
                  <button
                    type="button"
                    onClick={() => setShowAllWaiting((v) => !v)}
                    aria-expanded={showAllWaiting}
                    className="mt-2 min-h-10 rounded-xl px-2 text-[12.5px] font-black text-ink-body underline underline-offset-2 hover:text-ink md:hidden"
                  >
                    {showAllWaiting ? t("showFewerUploads") : t("showAllUploads").replace("{n}", String(Math.min(waiting.length, 30)))}
                  </button>
                )}
              </section>
            )}

            {/* --- a saved approval being corrected ------------------------------------------- */}
            {editing && insurers.find((p) => p.id === editing.claim.payerId) && (
              <div id="insurance-edit-card">
                <ApprovalConfirmCard
                  key={`edit-${editing.claim.id}`}
                  editing={editing.claim}
                  payer={insurers.find((p) => p.id === editing.claim.payerId)!}
                  docId=""
                  docPath={editing.claim.doc.path}
                  docUrl={editing.docUrl}
                  contentType={editing.claim.doc.contentType}
                  result={{
                    docId: "",
                    extraction: claimExtraction(editing.claim),
                    checks: [],
                    match: { kind: "exact", patientId: editing.claim.patientId },
                    duplicate: null,
                    inBin: null,
                    wording: {},
                  }}
                  typed={false}
                  patients={patients}
                  storedWording={storedWording}
                  onSaved={(claimId) => {
                    setEditing(null);
                    showToast(t("editedToast"), "success");
                    void showClaim(claimId);
                  }}
                  onDismiss={() => setEditing(null)}
                  onOpenClaim={(claimId) => void showClaim(claimId)}
                />
              </div>
            )}

            {/* --- cards waiting to be confirmed --------------------------------------------- */}
            {open.map((d) => {
              const cardPayer = insurers.find((p) => p.id === d.payerId);
              if (!cardPayer) return null;
              return (
                <ApprovalConfirmCard
                  key={d.docId}
                  payer={cardPayer}
                  docId={d.docId}
                  docPath={d.docPath}
                  docUrl={d.docUrl}
                  contentType={d.contentType}
                  result={d.result}
                  typed={d.typed}
                  patients={patients}
                  storedWording={storedWording}
                  onSaved={(claimId) => onSaved(d.docId, claimId)}
                  onDismiss={() => closeCard(d.docId)}
                  onOpenClaim={(claimId) => void showClaim(claimId)}
                />
              );
            })}

            {/* --- the monthly sheet --------------------------------------------------------- */}
            <ClaimsExportBar
              claims={claims}
              format={payerFormat}
              mode={dateMode}
              setMode={setDateMode}
              payerId={payerId}
              payerName={payer?.name ?? ""}
              from={range.from}
              to={range.to}
              setRange={setRange}
              header={header}
              setHeader={setHeaderLine}
              wording={wording}
              onPatch={onPatch}
            />

            {/* --- the claims ---------------------------------------------------------------- */}
            <section className="space-y-3">
              <p className="text-[10.5px] font-black uppercase tracking-wider text-ink-muted">
                {t("claimsTitle")} · {t(dateMode === "finish" ? "dateModeFinish" : "dateModeApproval")} · {range.from} → {range.to}
              </p>
              {claimsFailed && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-bold text-rose-800">{t("claimsFailed")}</p>}
              <ClaimsTable claims={claims} loading={claimsLoading} onPatch={onPatch} onDelete={onDelete} onEdit={(c) => void openEdit(c)} highlightId={highlightId} payerName={payer?.name} appointments={claimAppointments} mode={dateMode} from={range.from} to={range.to} />
            </section>
            </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** On Free the page closes once the ten readings are used. */
function InsurancePageOrEnded() {
  const ended = useInsuranceEnded();
  if (ended === null) return null;
  return ended ? <InsuranceEndedScreen /> : <InsurancePage />;
}

export default function InsurancePageGated() {
  return (
    <FeatureGate feature="insurance">
      <PermissionGuard permission="patients.edit">
        <InsurancePageOrEnded />
      </PermissionGuard>
    </FeatureGate>
  );
}
