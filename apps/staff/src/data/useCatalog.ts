/**
 * What the procedure note chooses from: the clinic's price list, its price lists per payer, who can
 * pay, the discount rule, this dentist's own limit, and the treatments this dentist records most.
 * `null` until the price list and the payers have arrived.
 */
import { parsePayers } from "@/lib/payers";
import { DISCOUNTS_DOC, PRICE_LISTS_DOC, parseDiscountSettings, parsePriceLists } from "@/lib/priceLists";
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import { serviceFromDoc, type Catalog, type Svc } from "~/logic/procedure";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

type Parts = { key: string; services?: Svc[]; lists?: Record<string, unknown> | null; payers?: Record<string, unknown> | null; discounts?: Record<string, unknown> | null; staffLimit?: number | null; mostUsed?: string[] };

export function useCatalog(): Catalog | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const staffId = session.phase === "in" ? session.me.staffId : "";
  const key = clinicId ? `${clinicId}:${staffId}` : "";
  const [parts, setParts] = useState<Parts | null>(null);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const put = (more: Partial<Parts>) => setParts((old) => ({ ...(old && old.key === key ? old : { key }), ...more }));
    const base = ["clinics", clinicId] as const;
    const setting = (id: string, field: "lists" | "payers" | "discounts") =>
      onSnapshot(
        doc(db, ...base, "settings", id),
        (snap) => put({ [field]: snap.exists() ? snap.data() : null }),
        // A settings page this login may not read: the clinic's defaults (one list, Private, 20%).
        () => put({ [field]: null }),
      );
    const stops = [
      onSnapshot(
        collection(db, ...base, "services"),
        (snap) => put({ services: snap.docs.map((d) => serviceFromDoc(d.id, d.data())).filter((s): s is Svc => !!s).sort((a, b) => a.name.localeCompare(b.name)) }),
        () => put({ services: [] }),
      ),
      setting(PRICE_LISTS_DOC, "lists"),
      setting("payers", "payers"),
      setting(DISCOUNTS_DOC, "discounts"),
    ];
    if (staffId) {
      getDoc(doc(db, ...base, "staff", staffId))
        .then((snap) => {
          const own = snap.data()?.discountLimitPercent;
          if (alive) put({ staffLimit: typeof own === "number" && Number.isFinite(own) && own >= 0 && own <= 100 ? own : null });
        })
        .catch(() => undefined);
      // "Your most used": counted over this dentist's own notes, read once.
      getDocs(query(collection(db, ...base, "clinical_notes"), where("doctorId", "==", staffId), limit(200)))
        .then((snap) => {
          const count = new Map<string, number>();
          snap.docs.forEach((d) => {
            const data = d.data();
            const name = Array.isArray(data.procedures) && typeof data.procedures[0] === "string" ? data.procedures[0] : typeof data.procedure === "string" ? data.procedure : "";
            if (name) count.set(name, (count.get(name) ?? 0) + 1);
          });
          if (alive) put({ mostUsed: [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name) });
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
      stops.forEach((stop) => stop());
    };
  }, [key, clinicId, staffId]);

  const mine = parts && parts.key === key ? parts : null;
  if (!mine || !mine.services || mine.lists === undefined || mine.payers === undefined || mine.discounts === undefined) return null;
  return { services: mine.services, lists: parsePriceLists(mine.lists), payers: parsePayers(mine.payers), discounts: parseDiscountSettings(mine.discounts), staffLimit: mine.staffLimit ?? null, mostUsed: mine.mostUsed ?? [] };
}
