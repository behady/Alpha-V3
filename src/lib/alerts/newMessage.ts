import { adminClinicDoc } from "@/lib/adminClinicDb";
import { adminDb } from "@/lib/firebaseAdmin";
import { deliverClinicNotification } from "@/lib/notificationDelivery";

/**
 * "A patient wrote" on the phone of everyone at this clinic who asked for it in the desk app.
 *
 * Opt-in, per person: `users/{uid}.newMessageAlertClinics` lists the clinics where they want it
 * (the desk app's Me → Phone alerts writes it). Nobody else is asked, so a clinic that never
 * opens the desk app sees no change at all. A burst of messages from one patient buzzes once:
 * the chat remembers when it last buzzed (`newMessageAlertAtMs`).
 */
export const NEW_MESSAGE_OPT_IN_FIELD = "newMessageAlertClinics";
export const NEW_MESSAGE_QUIET_MS = 3 * 60 * 1000;

/** The words on the alert: who, then the message (or what kind of file it was). */
export function newMessageText(who: string, text: string, media?: string): { title: string; body: string } {
  const words = String(text || "").replace(/\s+/g, " ").trim();
  const file =
    media === "image" ? "📷 صورة" : media === "audio" ? "🎤 رسالة صوتية" : media === "video" ? "🎬 فيديو" : media ? "📎 ملف" : "";
  return { title: `💬 ${who.trim() || "رسالة جديدة"}`, body: (words || file || "رسالة جديدة").slice(0, 160) };
}

/** True when this chat buzzed less than the quiet minutes ago. */
export function buzzedRecently(lastMs: unknown, nowMs: number): boolean {
  const last = Number(lastMs);
  return Number.isFinite(last) && last > 0 && nowMs - last < NEW_MESSAGE_QUIET_MS;
}

/** Raise it for one inbound patient line. Never throws; never slows the reply. */
export async function raiseNewMessageAlert(args: { clinicId: string; who: string; text: string; media?: string; chatId: string }): Promise<void> {
  try {
    const { clinicId, chatId } = args;
    if (!clinicId || !chatId || chatId.startsWith("play_")) return;
    const db = adminDb();
    const wanted = await db.collection("users").where(NEW_MESSAGE_OPT_IN_FIELD, "array-contains", clinicId).get();
    if (wanted.empty) return;

    const now = Date.now();
    const chat = adminClinicDoc(clinicId, "whatsapp_conversations", chatId);
    // The name the chat list shows, when the chat knows one; else what the message came with.
    const name = await db.runTransaction(async (tx) => {
      const data = (await tx.get(chat)).data();
      if (data?.staffLine === true) return null;
      if (buzzedRecently(data?.newMessageAlertAtMs, now)) return null;
      tx.set(chat, { newMessageAlertAtMs: now }, { merge: true });
      const known = [data?.patientName, data?.waName].find((v) => typeof v === "string" && v.trim());
      return typeof known === "string" ? known.trim() : args.who;
    });
    if (name === null) return;

    await deliverClinicNotification(clinicId, newMessageText(name, args.text, args.media), {
      event: "whatsappNewMessage",
      uids: wanted.docs.map((d) => d.id),
      channel: "alpha_bookings",
      data: { screen: "chats", chatId },
    });
  } catch (error) {
    console.warn("new message alert failed:", error);
  }
}
