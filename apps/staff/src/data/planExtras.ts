/**
 * The Plan tab's two calls that leave the phone: the AI's suggestions and the sheet sent to the
 * patient. Both go through the website's own routes; nothing here writes to the clinic's data.
 */
import { doc, getDoc } from "firebase/firestore";

import type { ApiResult } from "~/logic/api";

import { callApi } from "./api";
import { db } from "./firebase";
import { htmlToPdfBase64 } from "./pdf";

export type ClinicCard = { name: string; address: string; phone: string; currency: string; rxHeader: string; logoUrl: string };
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The clinic's name, address and phone for the sheet's heading (the website prints the same ones). */
export async function clinicCard(clinicId: string, fallbackName: string): Promise<ClinicCard> {
  const info = await getDoc(doc(db, "clinics", clinicId, "settings", "clinic_info"))
    .then((s) => (s.data() ?? {}) as Record<string, unknown>)
    .catch(() => ({}) as Record<string, unknown>);
  return { name: text(info.name) || text(info.clinicName) || fallbackName, address: text(info.address), phone: text(info.phone), currency: text(info.currency) || "EGP", rxHeader: text(info.rxHeader), logoUrl: text(info.logoUrl) };
}

/** The website's plan assistant: reads the chart and answers up to three options, priced on the clinic's list. Uses the clinic's AI credits. */
export function askAiPlan(args: { clinicId: string; patientId: string; lang: string }): Promise<ApiResult<{ options?: unknown }>> {
  return callApi("/api/ai/treatment-plan", { clinicId: args.clinicId, patientId: args.patientId, instructions: "", language: args.lang, priceListId: "" });
}

/** The sheet as a PDF, handed to the website's route, which sends it or hands back a ready WhatsApp message. Throws only when the PDF could not be made. */
export async function sendPlanSheet(args: { clinicId: string; patientId: string; html: string }): Promise<ApiResult<Record<string, unknown>>> {
  const pdfBase64 = await htmlToPdfBase64(args.html);
  return callApi("/api/whatsapp/send-treatment-plan-pdf", { clinicId: args.clinicId, patientId: args.patientId, pdfBase64 });
}
