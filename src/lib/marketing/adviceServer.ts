/**
 * The marketing analysis's AI advice on the server: read one month doc and the 6 before it, ask
 * Claude when the numbers changed (or when forced), and store the reply on that month doc.
 *
 * WHAT IS WRITTEN
 *   Only the fields `advice` and `advicePaused` of `marketing_analysis/{clinicId}__{YYYY-MM}`, with
 *   `update()` — the summary the nightly rebuild wrote is never touched, and a month with no doc gets
 *   none. Plus one `logAiCreditUsage` row per advice written.
 *
 * OUTCOMES
 *   written    new advice stored, `advicePaused` removed, the credits logged.
 *   unchanged  the advice on the doc was written for these same numbers: no call.
 *   paused     no key (`no_key`), or the key was refused / the account is out of credit
 *              (`no_credit`): `advicePaused` set, the last advice kept.
 *   failed     anything else — a refusal, an unreadable reply, a network or server error, no month
 *              doc: nothing written, the last advice kept, the error reported. Never throws.
 *
 * The key is read from the environment and handed to the client, nowhere else; every error is
 * reported with the key cut out of its text.
 */
import Anthropic from "@anthropic-ai/sdk";
import { FieldValue, type DocumentSnapshot } from "firebase-admin/firestore";
import { logAiCreditUsage, type AiTokenUsage } from "../aiCreditLog";
import { adminDb } from "../firebaseAdmin";
import { reportServerError } from "../server/reportError";
import { usageDay } from "../usage";
import {
  ADVICE_HISTORY_MONTHS,
  adviceHash,
  adviceInput,
  adviceRequest,
  parseAdvice,
  replyText,
  type Advice,
  type AdvicePaused,
  type HistoryMonth,
} from "./advice";
import { ANALYSIS_COLLECTION, analysisDocId, monthsEndingAt } from "./analysisServer";
import type { MonthAnalysis } from "./analysisTypes";

/** Credits charged per advice written (final value set in Task 14, after measuring the real cost). */
export const MARKETING_ADVICE_CREDITS = 2;
export const DEFAULT_MARKETING_AI_MODEL = "claude-opus-5";

export type AdviceOutcome = "written" | "unchanged" | "paused" | "failed";

type MonthDoc = MonthAnalysis & { advice?: Advice; advicePaused?: AdvicePaused };

/**
 * The months the nightly advice job writes on Cairo day `today` (YYYY-MM-DD): this month, only when
 * its numbers changed; and on the 1st, first, last month's final verdict, written fresh (`force`).
 */
export function adviceMonths(today: string): Array<{ month: string; force: boolean }> {
  const month = today.slice(0, 7);
  const months: Array<{ month: string; force: boolean }> = [];
  if (today.slice(8, 10) === "01") months.push({ month: monthsEndingAt(month, 2)[0], force: true });
  months.push({ month, force: false });
  return months;
}

/**
 * The API errors that pause the advice instead of failing it: a refused key, or no credit left —
 * `AuthenticationError` (401), `PaymentRequiredError` (402), `PermissionDeniedError` (403), or a
 * `BadRequestError` (400) about credit or billing. Read by the SDK error's `status`, not `instanceof`:
 * the SDK ships a CommonJS and an ES-module copy, and an error thrown by one is not an instance of
 * the other's class (tsx loads both side by side).
 */
export function pauseReasonOf(error: unknown): "no_credit" | null {
  if (!(error instanceof Error)) return null;
  const status = (error as { status?: unknown }).status;
  if (status === 401 || status === 402 || status === 403) return "no_credit";
  if (status === 400 && /credit|billing/i.test(error.message)) return "no_credit";
  return null;
}

/** The error as a plain Error with `secret` cut out of its message and stack: safe for any log line. */
export function withoutSecret(error: unknown, secret: string): Error {
  const clean = (s: string) => (secret ? s.split(secret).join("[redacted]") : s);
  const safe = new Error(clean(error instanceof Error ? error.message : String(error)));
  if (error instanceof Error) {
    safe.name = error.name;
    if (error.stack) safe.stack = clean(error.stack);
  }
  return safe;
}

/** Anthropic's usage → the shape the credit log keeps (its `inputTokens` include the cached ones). */
function tokenUsage(message: Anthropic.Beta.BetaMessage): AiTokenUsage {
  const u = message.usage;
  const cached = u.cache_read_input_tokens ?? 0;
  return {
    model: message.model,
    apiCalls: 1,
    inputTokens: u.input_tokens + cached + (u.cache_creation_input_tokens ?? 0),
    // Thinking is billed inside output_tokens; it is not reported apart.
    outputTokens: u.output_tokens,
    thoughtTokens: 0,
    cachedTokens: cached,
  };
}

/**
 * Writes the AI advice for `month` (YYYY-MM) of one clinic. Asks Claude only when the numbers
 * changed since the advice on the doc was written, or with `force`. `now` decides today (Cairo).
 */
export async function writeAdvice(
  clinicId: string,
  month: string,
  opts: { force?: boolean; now: number },
): Promise<AdviceOutcome> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() || "";
  try {
    return await advise(clinicId, month, opts, apiKey);
  } catch (error) {
    reportServerError("Marketing advice failed:", withoutSecret(error, apiKey), { clinicId, month });
    return "failed";
  }
}

async function advise(clinicId: string, month: string, opts: { force?: boolean; now: number }, apiKey: string): Promise<AdviceOutcome> {
  const db = adminDb();
  const ref = (m: string) => db.collection(ANALYSIS_COLLECTION).doc(analysisDocId(clinicId, m));
  const before = monthsEndingAt(month, ADVICE_HISTORY_MONTHS + 1).slice(0, -1);
  const [snap, past] = await Promise.all([
    ref(month).get(),
    db.getAll(...before.map(ref), { fieldMask: ["month", "all.totals"] }),
  ]);
  const doc = snap.data() as MonthDoc | undefined;
  if (!doc?.all) throw new Error("No month summary to advise on");

  if (!apiKey) {
    await pause(snap, doc, "no_key");
    return "paused";
  }

  const history = past.map((d) => d.data()).filter((d): d is HistoryMonth => typeof d?.month === "string" && Boolean(d.all?.totals));
  const input = adviceInput(doc, history, usageDay(new Date(opts.now)));
  const inputHash = adviceHash(input);
  if (!opts.force && doc.advice?.inputHash === inputHash) {
    // The advice on the doc is for these very numbers, so a pause noted on an earlier night no longer applies.
    if (doc.advicePaused !== undefined) await snap.ref.update({ advicePaused: FieldValue.delete() });
    return "unchanged";
  }

  const model = process.env.MARKETING_AI_MODEL?.trim() || DEFAULT_MARKETING_AI_MODEL;
  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await new Anthropic({ apiKey }).beta.messages.create(adviceRequest(model, input));
  } catch (error) {
    const paused = pauseReasonOf(error);
    if (!paused) throw error;
    reportServerError("Marketing advice paused:", withoutSecret(error, apiKey), { clinicId, month, paused });
    await pause(snap, doc, paused);
    return "paused";
  }

  if (message.stop_reason === "refusal") {
    throw new Error(`Claude declined to write the advice (${message.stop_details?.category ?? "no category"})`);
  }
  const items = parseAdvice(replyText(message));
  if (!items) throw new Error(`Unreadable advice reply (stop_reason ${message.stop_reason})`);

  const advice: Advice = { ...items, model: message.model, writtenAt: opts.now, inputHash };
  await snap.ref.update({ advice, advicePaused: FieldValue.delete() });
  await logAiCreditUsage({
    clinicId,
    feature: "marketing_analysis",
    credits: MARKETING_ADVICE_CREDITS,
    detail: month,
    usage: tokenUsage(message),
  });
  return "written";
}

async function pause(snap: DocumentSnapshot, doc: MonthDoc, reason: AdvicePaused): Promise<void> {
  if (doc.advicePaused !== reason) await snap.ref.update({ advicePaused: reason });
}
