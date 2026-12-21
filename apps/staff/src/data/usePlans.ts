/**
 * A patient's treatment plans, live, and the two ways the phone writes one.
 *
 * A plan record is written straight to the clinic's data, exactly as the website's own Plan tab
 * does (the clinic's rules ask for "write clinical notes"); no money moves on a plan record. The
 * fields come from `~/logic/plan`, built with the website's own `planWritePayload`. Charging a
 * treatment is NOT done here: that goes through the website's route (see `PlanTab`).
 */
import { payerForPriceList, payerStamp } from "@/lib/payers";
import { resolveActiveListId } from "@/lib/priceLists";
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { PlanDoc } from "~/logic/plan";
import type { Catalog } from "~/logic/procedure";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

/** `null` until the first answer (or when this login may not read plans). */
export function usePlans(patientId: string, on = true): PlanDoc[] | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = on && clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [state, setState] = useState<{ key: string; plans: PlanDoc[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "treatment_plans"), where("patientId", "==", patientId)),
      (snap) => setState({ key, plans: snap.docs.map((d) => ({ id: d.id, data: d.data() })) }),
      () => setState({ key, plans: [] }),
    );
  }, [key, clinicId, patientId]);
  return state && state.key === key ? state.plans : null;
}

/**
 * `saved`: the clinic has it. `queued`: no signal — the phone keeps it and sends it by itself when
 * the signal is back (the screen already shows it). A refusal (no permission) throws.
 */
export type PlanSaved = "saved" | "queued";
const WAIT_MS = 8000;
function settle(write: Promise<void>): Promise<PlanSaved> {
  return Promise.race([write.then(() => "saved" as const), new Promise<PlanSaved>((done) => setTimeout(() => done("queued"), WAIT_MS))]);
}

/** Saves a change to a plan the patient already has. */
export function savePlan(clinicId: string, planId: string, fields: Record<string, unknown>): Promise<PlanSaved> {
  return settle(updateDoc(doc(db, "clinics", clinicId, "treatment_plans", planId), { ...fields, updatedAt: serverTimestamp() }));
}

/** A new plan, stamped as the website stamps one made by hand. Its id is known at once, signal or not. */
export function createPlan(args: {
  clinicId: string;
  fields: Record<string, unknown>;
  patient: { id: string; name: string };
  dentistName: string;
  uid: string;
  catalog: Catalog;
}): { id: string; done: Promise<PlanSaved> } {
  const listId = resolveActiveListId(args.catalog.lists, null, null);
  const ref = doc(collection(db, "clinics", args.clinicId, "treatment_plans"));
  const done = settle(
    setDoc(ref, {
      ...args.fields,
      priceListId: listId,
      ...payerStamp(args.catalog.payers, payerForPriceList(args.catalog.payers, listId).id),
      patientId: args.patient.id,
      patientName: args.patient.name,
      source: "manual",
      doctorName: args.dentistName,
      createdBy: args.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  return { id: ref.id, done };
}
