import { auth } from "@/lib/firebase";
import { handleWhatsAppApiResult } from "@/lib/whatsappManual";
import { getGlobalClinicId } from "@/lib/db-utils";

type PaymentMessageArgs = {
  patientId: string;
  ledgerId: string;
  /** Only used to name the patient in the click-to-send prompt. */
  patientName?: string;
};
type PaymentMessageResult = { sent: boolean; skipped?: string; error?: string; manual?: boolean };

/** Patient receipt after a payment is posted (`invoice` template). */
export function sendPatientPaymentWhatsApp(args: PaymentMessageArgs): Promise<PaymentMessageResult> {
  return postPaymentMessage("invoice", args);
}

/**
 * The patient's message after an ortho (braces instalment) payment (`ortho_payment` template).
 * Sent instead of the receipt above, never as well; the server skips it unless ortho is on.
 */
export function sendPatientOrthoPaymentWhatsApp(args: PaymentMessageArgs): Promise<PaymentMessageResult> {
  return postPaymentMessage("ortho_payment", args);
}

async function postPaymentMessage(kind: "invoice" | "ortho_payment", args: PaymentMessageArgs): Promise<PaymentMessageResult> {
  const u = auth.currentUser;
  if (!u) return { sent: false, skipped: "not_signed_in" };
  try {
    const idToken = await u.getIdToken();
    const res = await fetch("/api/whatsapp/send-patient-message", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        // See the appointment client: the clinic on screen, never the caller's default.
        clinicId: getGlobalClinicId(),
        kind,
        patientId: args.patientId,
        ledgerId: args.ledgerId,
        automation: true,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      skipped?: boolean;
      reason?: string;
      error?: string;
      manual?: boolean;
    };
    // No gateway configured, or the clinic sends by hand: offer to open WhatsApp with the
    // message already written rather than reporting a failure nobody can act on.
    if (res.ok && data.manual) {
      handleWhatsAppApiResult(data, args.patientName);
      return { sent: false, manual: true };
    }
    if (res.ok && data.ok && !data.skipped) return { sent: true };
    if (data.skipped) return { sent: false, skipped: data.reason || "skipped" };
    const err = typeof data.error === "string" ? data.error : res.statusText;
    console.warn("Patient payment WhatsApp:", err);
    return { sent: false, error: err };
  } catch (e) {
    const err = e instanceof Error ? e.message : "Send failed";
    console.warn("Patient payment WhatsApp:", err);
    return { sent: false, error: err };
  }
}

/**
 * One receipt sent on WhatsApp by hand, from the receipt card («إرسال واتساب»): the same `receipt`
 * message the Finance tab's statement button sends, carrying the receipt's own short text. Without
 * a connected line the server hands the text back and WhatsApp opens with it written.
 */
export async function sendPatientReceiptText(args: { patientId: string; patientName?: string; text: string }): Promise<PaymentMessageResult> {
  const u = auth.currentUser;
  if (!u) return { sent: false, error: "not_signed_in" };
  try {
    const idToken = await u.getIdToken();
    const res = await fetch("/api/whatsapp/send-patient-message", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ clinicId: getGlobalClinicId(), kind: "receipt", patientId: args.patientId, message: args.text }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; manual?: boolean };
    if (!res.ok || !data.ok) return { sent: false, error: typeof data.error === "string" ? data.error : res.statusText || "Request failed" };
    if (data.manual) {
      handleWhatsAppApiResult(data, args.patientName);
      return { sent: false, manual: true };
    }
    return { sent: true };
  } catch (e) {
    return { sent: false, error: e instanceof Error ? e.message : "Send failed" };
  }
}
