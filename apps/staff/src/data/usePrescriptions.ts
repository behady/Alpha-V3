/**
 * A patient's prescriptions, live (the website's own query: one `patientId ==`), the clinic's drug
 * list for the picker, and the save of a new one — the website's own record, written the way the
 * website's prescription page writes it.
 */
import { mergeDrugList, type ClinicDrugDoc, type DrugListEntry } from "@/lib/drugList";
import { addDoc, collection, limit, onSnapshot, query, serverTimestamp, where } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";

import type { Row } from "~/logic/access";
import type { ApiResult } from "~/logic/api";

import { callApi } from "./api";
import { db } from "./firebase";
import { htmlToPdfBase64 } from "./pdf";
import { useSession } from "./SessionProvider";

/** `null` until the first answer. */
export function usePrescriptions(patientId: string): Row[] | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [state, setState] = useState<{ key: string; rows: Row[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "prescriptions"), where("patientId", "==", patientId), limit(200)),
      (snap) => setState({ key, rows: snap.docs.map((d) => ({ ...d.data(), id: d.id })) }),
      () => setState({ key, rows: [] }),
    );
  }, [key, clinicId, patientId]);
  return state && state.key === key ? state.rows : null;
}

/** The clinic's own drugs first, then the built-in list (the website's own merge). */
export function useDrugList(): DrugListEntry[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ clinicId: string; docs: ClinicDrugDoc[] } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      collection(db, "clinics", clinicId, "drugs"),
      (snap) => setState({ clinicId, docs: snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ClinicDrugDoc) }),
      // The built-in list still works without the clinic's own.
      () => setState({ clinicId, docs: [] }),
    );
  }, [clinicId]);
  const docs = state && state.clinicId === clinicId ? state.docs : null;
  return useMemo(() => mergeDrugList(docs ?? []), [docs]);
}

/** `queued`: no signal — the phone keeps it and sends it when the signal is back. A refusal throws. */
export function savePrescription(clinicId: string, fields: Record<string, unknown>): Promise<"saved" | "queued"> {
  const write = addDoc(collection(db, "clinics", clinicId, "prescriptions"), { ...fields, createdAt: serverTimestamp() }).then(() => "saved" as const);
  return Promise.race([write, new Promise<"queued">((done) => setTimeout(() => done("queued"), 8000))]);
}

/**
 * The sheet as a PDF, handed to the website's own route: it sends the file from the clinic's
 * WhatsApp number, or — when the clinic has no connected number — hands back a ready message with a
 * link to the file. Throws only when the phone could not make the PDF.
 */
export async function sendRxSheet(args: { clinicId: string; patientId: string; html: string }): Promise<ApiResult<Record<string, unknown>>> {
  const pdfBase64 = await htmlToPdfBase64(args.html);
  return callApi("/api/whatsapp/send-prescription-pdf", { clinicId: args.clinicId, patientId: args.patientId, pdfBase64 });
}
