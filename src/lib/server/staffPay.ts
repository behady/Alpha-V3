/**
 * Server-side readers of staff pay (see src/lib/staffPay.ts for why it is a separate record).
 * Every server path that needs a salary or a commission rate reads the Team row through here.
 */
import type { DocumentData, DocumentSnapshot, Transaction } from "firebase-admin/firestore";

import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { STAFF_PAY_COLLECTION, withPay } from "@/lib/staffPay";

type Data = Record<string, unknown>;

/** Every pay record of the clinic, by staff id. */
export async function loadStaffPay(clinicId: string): Promise<Map<string, Data>> {
  const snap = await adminClinicCollection(clinicId, STAFF_PAY_COLLECTION).get();
  return new Map(snap.docs.map((d) => [d.id, d.data() as Data]));
}

/** One person's Team row with their pay laid over it. `tx` keeps the read inside a transaction. */
export async function staffDataWithPay(
  clinicId: string,
  staffSnap: DocumentSnapshot<DocumentData>,
  tx?: Transaction,
): Promise<Data> {
  const data = (staffSnap.data() ?? {}) as Data;
  if (!staffSnap.exists) return data;
  const ref = adminClinicDoc(clinicId, STAFF_PAY_COLLECTION, staffSnap.id);
  const pay = tx ? await tx.get(ref) : await ref.get();
  return withPay(data, pay.exists ? (pay.data() as Data) : null);
}
