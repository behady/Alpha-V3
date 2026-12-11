/**
 * Client calls to /api/patients/notebook (W10). The browser reads `patient_notebook` live but
 * never writes it (firestore.rules), so adding and hiding go through here. The clinic on screen
 * rides along on every request, and the branch on screen when one is picked, as they do for the
 * other server-written records (see lib/callRemindersApi.ts).
 */

import { auth } from "@/lib/firebase";
import { currentClinicId } from "@/lib/db-utils";
import { currentBranchId } from "@/lib/branchScope";
import { ALL_BRANCHES } from "@/lib/branchAccess";

export class NotebookApiError extends Error {
  status: number;
  reason?: string;
  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.name = "NotebookApiError";
    this.status = status;
    this.reason = reason;
  }
}

async function send<T = Record<string, unknown>>(method: "POST" | "DELETE", body: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new NotebookApiError("signed-out", 401, "signed-out");
  const token = await user.getIdToken();
  const clinicId = currentClinicId();
  const res = await fetch("/api/patients/notebook", {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...body, ...(clinicId ? { clinicId } : {}) }),
  });
  let payload: Record<string, unknown> = {};
  try {
    payload = await res.json();
  } catch {
    /* A route that died before writing JSON: the status is all there is. */
  }
  if (!res.ok || payload.ok === false) {
    const reason = typeof payload.reason === "string" ? payload.reason : undefined;
    const message = typeof payload.error === "string" ? payload.error : "failed";
    throw new NotebookApiError(message, res.status, reason);
  }
  return payload as T;
}

export async function addNotebookNote(patientId: string, text: string): Promise<string> {
  const scope = currentBranchId();
  const branchId = scope && scope !== ALL_BRANCHES ? scope : "";
  return (await send<{ id: string }>("POST", { patientId, text, ...(branchId ? { branchId } : {}) })).id;
}

export async function hideNotebookNote(entryId: string): Promise<void> {
  await send("DELETE", { entryId });
}
