/**
 * The insurers' approvals for the desk's Insurance page (desk part 9b), live, read-only:
 * the open ones (`status == approved`) and those finished or treated since the month began — each
 * a one-field question, so no new index is needed. Plus the clinic's insurers (`settings/payers`).
 * Only the server writes `insurance_claims`; clinic members may read it.
 */
import { CLAIMS_COLLECTION, type InsuranceClaim } from "@/lib/insurance/claims";
import { parsePayers, type Payer } from "@/lib/payers";
import { collection, doc, limit, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";

import { readClaims } from "~/logic/desk/insurance";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

type Docs = Array<{ id: string; data: unknown }>;

export function useDeskClaims(monthStart: string): { ready: boolean; claims: InsuranceClaim[]; payers: Payer[] } {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = clinicId && monthStart ? `${clinicId}:${monthStart}` : "";
  const [parts, setParts] = useState<{ key: string; open?: Docs; done?: Docs; treated?: Docs; payers?: Payer[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    const put = (more: object) => setParts((old) => ({ ...(old && old.key === key ? old : { key }), ...more }));
    const col = collection(db, "clinics", clinicId, CLAIMS_COLLECTION);
    const listen = (field: "open" | "done" | "treated", q: ReturnType<typeof query>) =>
      onSnapshot(
        q,
        (snap) => put({ [field]: snap.docs.map((d) => ({ id: d.id, data: d.data() })) }),
        () => put({ [field]: [] }),
      );
    const offs = [
      listen("open", query(col, where("status", "==", "approved"), limit(300))),
      listen("done", query(col, where("finishedDate", ">=", monthStart), limit(300))),
      listen("treated", query(col, where("treatedDate", ">=", monthStart), limit(300))),
      onSnapshot(
        doc(db, "clinics", clinicId, "settings", "payers"),
        (snap) => put({ payers: parsePayers(snap.exists() ? snap.data() : null) }),
        () => put({ payers: parsePayers(null) }),
      ),
    ];
    return () => offs.forEach((off) => off());
  }, [key, clinicId, monthStart]);
  const mine = parts && parts.key === key ? parts : null;
  const claims = useMemo(() => readClaims([...(mine?.open ?? []), ...(mine?.done ?? []), ...(mine?.treated ?? [])]), [mine?.open, mine?.done, mine?.treated]);
  return { ready: !!mine?.open && !!mine?.done && !!mine?.treated, claims, payers: mine?.payers ?? [] };
}
