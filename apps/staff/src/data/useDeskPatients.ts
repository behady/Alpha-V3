/**
 * What the desk's Patients page reads besides the patient book (desk part 5):
 *   - who owes money, from the live Follow-up dues route (the website's own sums), when this login
 *     may see the money pages (access.finance);
 *   - the New patient form's lists: how patients hear about the clinic, the insurers, and the next
 *     file number (shown before saving; the server gives the real one).
 */
import { parsePayers, PRIVATE_PAYER_ID, type Payer } from "@/lib/payers";
import { doc, getDoc } from "firebase/firestore";
import { useCallback, useEffect, useState } from "react";

import { holdsPermission } from "@/lib/permissions";
import { nextFileId, owesMap } from "~/logic/desk/patients";

import { callApi } from "./api";
import { db } from "./firebase";
import { useSession } from "./SessionProvider";

/** The website's start list (lib/marketing/usePatientSourceOptions) when the clinic set none. */
const DEFAULT_SOURCES = ["Walk-in", "Social Media", "Friend / Family", "Other Doctor", "Google"];

export type Owes = { map: Map<string, number>; can: boolean; ready: boolean; reload: () => void };

export function useOwes(): Owes {
  const { session, role, permissions } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const can = holdsPermission(role, permissions, "access.finance");
  const [state, setState] = useState<{ key: string; map: Map<string, number> } | null>(null);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (!clinicId || !can) return;
    let alive = true;
    callApi<{ patients?: unknown }>("/api/finance/dues-followup", { clinicId }, "GET").then((res) => {
      if (!alive) return;
      setState({ key: clinicId, map: res.ok ? owesMap(res.data.patients) : new Map() });
    });
    return () => {
      alive = false;
    };
  }, [clinicId, can, turn]);

  const reload = useCallback(() => setTurn((t) => t + 1), []);
  const mine = state && state.key === clinicId ? state : null;
  return { map: mine?.map ?? new Map(), can, ready: !can || !!mine, reload };
}

export type NewPatientLists = { sources: string[]; requireSource: boolean; payers: Payer[]; nextFile: string };

export function useNewPatientLists(open: boolean): NewPatientLists {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [lists, setLists] = useState<NewPatientLists>({ sources: DEFAULT_SOURCES, requireSource: false, payers: [], nextFile: "" });

  useEffect(() => {
    if (!clinicId || !open) return;
    let alive = true;
    // null: the page does not exist yet; undefined: this login could not read it.
    const read = (id: string) => getDoc(doc(db, "clinics", clinicId, "settings", id)).then((s) => (s.exists() ? s.data() : null)).catch(() => undefined);
    Promise.all([read("patient_sources"), read("payers"), read("counters")]).then(([src, pay, counters]) => {
      if (!alive) return;
      const sources = Array.isArray(src?.sources) && src.sources.length ? (src.sources as unknown[]).map(String).filter(Boolean) : DEFAULT_SOURCES;
      setLists({
        sources,
        requireSource: src?.requireOnNew === true,
        payers: parsePayers(pay).filter((p) => p.id !== PRIVATE_PAYER_ID),
        nextFile: counters === undefined ? "" : nextFileId(counters?.patientId),
      });
    });
    return () => {
      alive = false;
    };
  }, [clinicId, open]);

  return lists;
}
