/**
 * One patient's money, from the website (`GET /api/patients/money`): the totals are worked out
 * there, by the function the website's own Money tab uses. Asked for only when the Money tab is
 * opened, and again each time it is opened.
 */
import { useEffect, useState } from "react";

import type { MoneyAnswer } from "~/logic/money";

import { callApi } from "./api";
import { useSession } from "./SessionProvider";

export type PatientMoney = { phase: "idle" | "loading" | "ready" | "refused" | "offline" | "failed"; answer: MoneyAnswer | null; retry: () => void };

export function usePatientMoney(patientId: string, on: boolean): PatientMoney {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [round, setRound] = useState(0);
  const key = on && clinicId && patientId ? `${clinicId}:${patientId}:${round}` : "";
  const [state, setState] = useState<{ key: string; phase: PatientMoney["phase"]; answer: MoneyAnswer | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    callApi<MoneyAnswer>("/api/patients/money", { clinicId, patientId }, "GET").then((res) => {
      if (!alive) return;
      if (res.ok && res.data.totals && Array.isArray(res.data.rows)) setState({ key, phase: "ready", answer: res.data });
      else if (!res.ok && res.kind === "offline") setState({ key, phase: "offline", answer: null });
      else if (!res.ok && res.kind === "refused") setState({ key, phase: "refused", answer: null });
      else setState({ key, phase: "failed", answer: null });
    });
    return () => {
      alive = false;
    };
  }, [key, clinicId, patientId]);

  const mine = state && state.key === key ? state : null;
  return { phase: !key ? "idle" : mine ? mine.phase : "loading", answer: mine ? mine.answer : null, retry: () => setRound((n) => n + 1) };
}
