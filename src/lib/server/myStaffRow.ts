/**
 * "Which staff row is mine?" on the server, the same three steps the website's clock-in page takes
 * (attendance/page.tsx): the row whose `uid` is me, else the row whose id is my uid, else the row
 * with my email (old invites made rows before the person had an account).
 *
 * A row found the second or third way is linked (`uid` written on it), so the next lookup is the
 * first, cheap one. Linking is best-effort: failing to write it must not refuse the person.
 */

import type { DocumentSnapshot } from "firebase-admin/firestore";
import { adminClinicCollection } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";

export async function myStaffRow(clinicId: string, uid: string): Promise<DocumentSnapshot | null> {
  const staff = adminClinicCollection(clinicId, "staff");

  const byUid = await staff.where("uid", "==", uid).limit(1).get();
  if (!byUid.empty) return byUid.docs[0];

  let found: DocumentSnapshot | null = null;
  const byId = await staff.doc(uid).get();
  if (byId.exists) {
    found = byId;
  } else {
    const email = (await adminDb().collection("users").doc(uid).get()).data()?.email;
    if (typeof email === "string" && email.trim()) {
      const byEmail = await staff.where("email", "==", email.trim()).limit(1).get();
      if (!byEmail.empty) found = byEmail.docs[0];
    }
  }
  if (!found) return null;
  // A row already linked to somebody else is theirs, whatever email it carries.
  const linked = found.data()?.uid;
  if (typeof linked === "string" && linked.trim() && linked !== uid) return null;

  await found.ref.update({ uid }).catch(() => {});
  return found;
}
