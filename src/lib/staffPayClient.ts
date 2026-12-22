/**
 * Browser-side readers and the one writer of staff pay (see src/lib/staffPay.ts).
 *
 * A listener that is refused answers with nothing instead of throwing: somebody who may not read
 * pay simply gets Team rows without it.
 */
import { onSnapshot, serverTimestamp, setDoc, type Unsubscribe } from "firebase/firestore";

import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { pickPay, STAFF_PAY_COLLECTION, type PayField } from "@/lib/staffPay";

type Data = Record<string, unknown>;

/** Every pay record of the clinic, for the people who run the team. */
export function watchClinicStaffPay(onChange: (pay: Map<string, Data>) => void): Unsubscribe {
  return onSnapshot(
    getClinicCollection(STAFF_PAY_COLLECTION),
    (snap) => onChange(new Map(snap.docs.map((d) => [d.id, d.data() as Data]))),
    () => onChange(new Map()),
  );
}

/** One person's pay record: their own, or anybody's for who runs the team. */
export function watchStaffPay(staffId: string, onChange: (pay: Data | null) => void): Unsubscribe {
  return onSnapshot(
    getClinicDoc(STAFF_PAY_COLLECTION, staffId),
    (snap) => onChange(snap.exists() ? (snap.data() as Data) : null),
    () => onChange(null),
  );
}

/**
 * The whole pay record after a change.
 *
 * Written whole, never merged: `current` is the Team row with pay already laid over it, so a first
 * save carries across every figure still sitting on an unmoved Team row, and a rate that was
 * cleared really leaves the record instead of surviving a merge.
 */
export function staffPayAfter(current: Data | null | undefined, change: Partial<Record<PayField, unknown>>): Data {
  const next: Data = { ...pickPay(current) };
  for (const [k, v] of Object.entries(change)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return { ...next, updatedAt: serverTimestamp() };
}

export async function saveStaffPay(staffId: string, current: Data | null | undefined, change: Partial<Record<PayField, unknown>>): Promise<void> {
  await setDoc(getClinicDoc(STAFF_PAY_COLLECTION, staffId), staffPayAfter(current, change));
}

/** A map of rates with one entry set, or removed when `value` is null. */
export function rateMapWith(current: unknown, id: string, value: number | null): Record<string, unknown> {
  const next: Record<string, unknown> = current && typeof current === "object" ? { ...(current as Record<string, unknown>) } : {};
  if (value === null) delete next[id];
  else next[id] = value;
  return next;
}
