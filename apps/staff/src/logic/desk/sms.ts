/**
 * Text messages (SMS) from the clinic's own phone — the desk app's part, the same deal as the old
 * clinic app (android/…/sms): the website writes each message to `clinics/{c}/sms_outbox`, a phone
 * that is switched on as "the sender" claims it, sends it from its SIM and writes back what happened.
 * The website only queues messages while a sender phone has checked in within the last hour
 * (src/lib/sms/devices.ts), so the phone checks in every time it looks at the queue.
 *
 * Pure rules here; the Firestore and phone parts are src/data/smsSender.ts.
 */
import type { Lang } from "../format";

/** Stop retrying a number the network keeps refusing (website + old app: 3). */
export const MAX_ATTEMPTS = 3;
/** A claim older than this was abandoned by a phone that went quiet; another may take it. */
export const CLAIM_TIMEOUT_MS = 15 * 60 * 1000;
/** Messages one round takes, like the old app. */
export const BATCH = 25;
/** The website counts a sender alive for an hour after its last check-in. */
export const ALIVE_MS = 60 * 60 * 1000;

export interface OutboxRow {
  status?: unknown;
  attempts?: unknown;
  sendAfter?: unknown;
  claimedAt?: unknown;
}

const ms = (v: unknown): number => (typeof v === "string" && v ? Date.parse(v) : NaN);

/** Held messages (a reminder waiting for the clinic's hour) are not due yet. No time = now. */
export function isDue(sendAfter: unknown, now: number): boolean {
  const due = ms(sendAfter);
  return Number.isNaN(due) || due <= now;
}

/** May this phone take the message now? Waiting, due, attempts left, and not held by a live claim. */
export function claimable(row: OutboxRow, now: number): boolean {
  const attempts = Number(row.attempts) || 0;
  if (attempts >= MAX_ATTEMPTS) return false;
  if (!isDue(row.sendAfter, now)) return false;
  if (row.status === "queued") return true;
  if (row.status !== "sending") return false;
  const at = ms(row.claimedAt);
  return Number.isNaN(at) || now - at >= CLAIM_TIMEOUT_MS;
}

/** What a claim writes. Only fields the rules let a clinic phone change. */
export function claimPatch(attempts: unknown, deviceId: string, now: number) {
  return { status: "sending", claimedAt: new Date(now).toISOString(), claimedByDeviceId: deviceId, attempts: (Number(attempts) || 0) + 1 };
}

/** What the phone writes back after trying. A failure goes back in the queue until attempts run out. */
export function resultPatch(sent: boolean, attempts: unknown, error: string, now: number) {
  if (sent) return { status: "sent", sentAt: new Date(now).toISOString(), error: null };
  const out = (Number(attempts) || 0) >= MAX_ATTEMPTS;
  return { status: out ? "failed" : "queued", error: error || "The phone could not send this message.", claimedAt: null, claimedByDeviceId: null };
}

/** The phone's short reason → words for the clinic (the website shows this `error` on its SMS page). */
export function errorWords(code: string | null | undefined): string {
  switch (code) {
    case "no_number":
      return "No phone number";
    case "empty":
      return "Empty message";
    case "permission":
      return "Permission to send text messages was refused";
    case "no_sms_service":
      return "This phone has no SMS service";
    case "no_service":
      return "No mobile signal when the message was sent";
    case "radio_off":
      return "The phone's mobile radio was off (flight mode?)";
    case "null_pdu":
      return "The phone rejected the message format";
    case "limit":
      return "The phone hit its limit on messages sent — the carrier may be throttling this SIM";
    case "generic":
      return "The network refused the message (out of credit, or the number is blocked)";
    case "timeout":
      return "The phone did not confirm the message was sent";
    default:
      return code ? `The phone could not send this message (${code})` : "The phone could not send this message.";
  }
}

/** Me page: the line under the switch. */
export function lastRunWords(lang: Lang, at: number, sent: number, tried: number, problem: string, now: number): string {
  const ar = lang === "ar";
  if (problem === "permission") return ar ? "الموبايل مش سامح للتطبيق يبعت رسايل." : "The phone does not let the app send texts.";
  if (problem === "signin") return ar ? "مفيش حد داخل على التطبيق." : "Nobody is signed in on the app.";
  if (problem === "network") return ar ? "مفيش نت، هيحاول تاني." : "No internet, it will try again.";
  if (!at) return ar ? "لسه ما بدأش." : "Not started yet.";
  const mins = Math.max(0, Math.round((now - at) / 60000));
  const when = mins < 1 ? (ar ? "دلوقتي" : "just now") : mins < 60 ? (ar ? `من ${mins} دقيقة` : `${mins} min ago`) : ar ? `من ${Math.round(mins / 60)} ساعة` : `${Math.round(mins / 60)} h ago`;
  if (!tried) return ar ? `آخر مرة بص ${when}: مفيش رسايل مستنية.` : `Last looked ${when}: nothing waiting.`;
  return ar ? `آخر مرة ${when}: اتبعت ${sent} من ${tried}.` : `Last round ${when}: sent ${sent} of ${tried}.`;
}

/** A phone name for the website's list, like the old app's ("samsung SM-A065F"). */
export function phoneName(manufacturer: string | null | undefined, model: string | null | undefined): string {
  const maker = (manufacturer ?? "").trim();
  const m = (model ?? "").trim();
  if (!m) return "Clinic phone";
  if (!maker || m.toLowerCase().startsWith(maker.toLowerCase())) return m;
  return `${maker} ${m}`;
}
