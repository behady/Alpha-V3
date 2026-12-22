/**
 * The desk's Money page data (desk part 6):
 *   - the day's figures and whether it is closed, from `/api/finance/day-close` (status), asked again
 *     whenever the day's ledger rows change;
 *   - the day's ledger rows, live (date == the money day the route names);
 *   - who owes, from `/api/finance/dues-followup`.
 */
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { useCallback, useEffect, useRef, useState } from "react";

import { readSummary, EMPTY_SUMMARY, type MoneyRow, type Summary } from "~/logic/desk/money";

import { callApi } from "./api";
import { db } from "./firebase";
import { useSession } from "./SessionProvider";

export type Closure = { status: "closed" | "reopened"; countedCash: number; expectedCash: number; difference: number; closedByName: string; closedAtMs: number };

export type DayMoney = {
  ready: boolean;
  failed: boolean;
  date: string;
  enabled: boolean;
  closure: Closure | null;
  summary: Summary;
  rows: MoneyRow[];
  debtors: unknown[];
  debtorsReady: boolean;
  refresh: () => void;
};

const millis = (v: unknown): number => {
  if (v && typeof v === "object" && typeof (v as { toMillis?: unknown }).toMillis === "function") return (v as { toMillis: () => number }).toMillis();
  return 0;
};

export function useDeskMoney(today: string, branchId = "", on = true): DayMoney {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [status, setStatus] = useState<{ key: string; date: string; enabled: boolean; closure: Closure | null; summary: Summary } | null>(null);
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState<{ key: string; rows: MoneyRow[] } | null>(null);
  const [dues, setDues] = useState<{ key: string; list: unknown[] } | null>(null);
  const [turn, setTurn] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The figures: once now, then again a moment after the day's rows change.
  useEffect(() => {
    if (!clinicId || !on) return;
    let alive = true;
    callApi<{ date: string; enabled: boolean; closure: Closure | null; summary: unknown }>("/api/finance/day-close", { action: "status", clinicId, ...(branchId ? { branchId } : {}) }).then((res) => {
      if (!alive) return;
      if (!res.ok) return setFailed(true);
      setFailed(false);
      setStatus({ key: `${clinicId}:${branchId}`, date: res.data.date, enabled: res.data.enabled === true, closure: res.data.closure ?? null, summary: readSummary(res.data.summary) });
    });
    return () => {
      alive = false;
    };
  }, [clinicId, branchId, on, turn]);

  const date = status && status.key === `${clinicId}:${branchId}` ? status.date : today;

  useEffect(() => {
    if (!clinicId || !date) return;
    const key = `${clinicId}:${date}`;
    let first = true;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "ledger"), where("date", "==", date)),
      (snap) => {
        setRows({ key, rows: snap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id, atMs: millis(d.data().createdAt) })) });
        if (first) {
          first = false;
          return;
        }
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setTurn((t) => t + 1), 800);
      },
      () => setRows({ key, rows: [] }),
    );
  }, [clinicId, date]);

  useEffect(() => {
    if (!clinicId) return;
    let alive = true;
    callApi<{ patients?: unknown[] }>("/api/finance/dues-followup", { clinicId }, "GET").then((res) => {
      if (alive) setDues({ key: clinicId, list: res.ok && Array.isArray(res.data.patients) ? res.data.patients : [] });
    });
    return () => {
      alive = false;
    };
  }, [clinicId, turn]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const refresh = useCallback(() => setTurn((t) => t + 1), []);
  const mine = status && status.key === `${clinicId}:${branchId}` ? status : null;
  const myRows = rows && rows.key === `${clinicId}:${date}` ? rows.rows : [];
  return {
    ready: !!mine,
    failed,
    date,
    enabled: mine?.enabled ?? false,
    closure: mine?.closure ?? null,
    summary: mine?.summary ?? EMPTY_SUMMARY,
    rows: myRows,
    debtors: dues && dues.key === clinicId ? dues.list : [],
    debtorsReady: !!dues && dues.key === clinicId,
    refresh,
  };
}

/** Every ledger row of one month (first..last day keys), live; null while loading. */
export function useMonthRows(first: string, last: string, on: boolean): MoneyRow[] | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = `${clinicId}:${first}:${last}`;
  const [rows, setRows] = useState<{ key: string; rows: MoneyRow[] } | null>(null);
  useEffect(() => {
    if (!clinicId || !on) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "ledger"), where("date", ">=", first), where("date", "<=", last), orderBy("date", "desc")),
      (snap) => setRows({ key, rows: snap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id, atMs: millis(d.data().createdAt) })) }),
      () => setRows({ key, rows: [] }),
    );
  }, [clinicId, first, last, on, key]);
  return rows && rows.key === key ? rows.rows : null;
}
