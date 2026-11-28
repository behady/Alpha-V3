/**
 * Sends the reminders on the assistant's "remind who has not confirmed" card.
 *
 * Runs in the browser, after the person taps the card. Each appointment goes through the clinic's
 * own reminder sender (`/api/automation/reminders`, single mode), one at a time, so every rule
 * that sender already has still applies: patients who opted out, the clinic's chosen channel, the
 * approved template on the official line, and no second reminder for the same visit.
 */

export type ReminderOffer = { date: string; count: number; appointmentIds: string[]; names: string[] };

export type ReminderTally = { sent: number; queued: number; failed: number; skipped: Record<string, number> };

type OneResult = { status?: string; reason?: string };

/** Adds one appointment's outcome to the tally. Pure, so the wording below can be tested. */
export function tallyReminder(tally: ReminderTally, result: OneResult | null): ReminderTally {
  const status = String(result?.status || "failed");
  if (status === "sent") return { ...tally, sent: tally.sent + 1 };
  if (status === "queued") return { ...tally, queued: tally.queued + 1 };
  const reason = String(result?.reason || (status === "failed" ? "failed" : "other"));
  if (status === "failed" && reason !== "missing_phone") return { ...tally, failed: tally.failed + 1 };
  return { ...tally, skipped: { ...tally.skipped, [reason]: (tally.skipped[reason] || 0) + 1 } };
}

const REASONS: Record<string, [string, string]> = {
  already_sent: ["already reminded for this visit", "اتبعت لهم تذكير قبل كده"],
  patient_opted_out: ["asked not to be messaged", "طلبوا ماحدش يبعت لهم"],
  whatsapp_opt_out: ["asked not to be messaged on WhatsApp", "طلبوا ماحدش يبعت لهم واتساب"],
  missing_phone: ["no phone number on file", "مفيش رقم تليفون في الملف"],
  cancelled: ["appointment cancelled", "الميعاد ملغي"],
  patient_automation_disabled: ["patient messages are switched off in Settings → WhatsApp", "رسائل المرضى مقفولة من الإعدادات ← واتساب"],
  reminder_template_disabled: ["the reminder message is switched off in Settings → WhatsApp", "رسالة التذكير مقفولة من الإعدادات ← واتساب"],
  no_whatsapp_connection: ["no WhatsApp number is connected", "مفيش رقم واتساب متوصل"],
  whatsapp_not_selected: ["WhatsApp is not the reminder channel", "واتساب مش قناة التذكير"],
  sms_not_selected: ["SMS is not the reminder channel", "الرسائل النصية مش قناة التذكير"],
};

/** What happened, in the words a front desk would use. Never says "sent" for a message that was not. */
export function reminderSummary(tally: ReminderTally, isAr: boolean): string {
  const lines: string[] = [];
  const total = tally.sent + tally.queued + tally.failed + Object.values(tally.skipped).reduce((s, n) => s + n, 0);
  if (tally.sent > 0) lines.push(isAr ? `✅ اتبعت التذكير لـ ${tally.sent} من ${total}.` : `✅ Reminder sent to ${tally.sent} of ${total}.`);
  else lines.push(isAr ? `ماتبعتش أي تذكير (${total} ميعاد).` : `No reminder was sent (${total} appointments).`);
  if (tally.queued > 0) lines.push(isAr ? `${tally.queued} مستنيين موبايل العيادة يبعتهم.` : `${tally.queued} are waiting for the clinic phone to send them.`);
  for (const [reason, count] of Object.entries(tally.skipped)) {
    const [en, ar] = REASONS[reason] || [reason.replace(/_/g, " "), reason.replace(/_/g, " ")];
    lines.push(isAr ? `${count} ماتبعتش: ${ar}.` : `${count} not sent: ${en}.`);
  }
  if (tally.failed > 0) lines.push(isAr ? `⚠️ ${tally.failed} فشل إرسالهم. جرّب تاني بعد شوية.` : `⚠️ ${tally.failed} failed to send. Try again in a moment.`);
  // A blank line between them: the chat renders a single line break as a space.
  return lines.join("\n\n");
}

/** Sends them one by one. A failed request counts as failed and the rest still go. */
export async function sendReminders(args: { clinicId: string; appointmentIds: readonly string[]; idToken: string }): Promise<ReminderTally> {
  let tally: ReminderTally = { sent: 0, queued: 0, failed: 0, skipped: {} };
  for (const appointmentId of args.appointmentIds) {
    let result: OneResult | null = null;
    try {
      const response = await fetch("/api/automation/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${args.idToken}` },
        body: JSON.stringify({ mode: "single", appointmentId, clinicId: args.clinicId }),
      });
      const data = await response.json().catch(() => null);
      result = response.ok && data?.ok ? (data.result as OneResult) : { status: "failed" };
    } catch {
      result = { status: "failed" };
    }
    tally = tallyReminder(tally, result);
  }
  return tally;
}
