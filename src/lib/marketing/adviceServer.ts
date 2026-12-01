/**
 * The marketing analysis's AI advice on the server: read one month doc and the 6 before it, ask
 * Claude when the numbers changed (or when forced), and store the reply on that month doc.
 *
 * WHAT IS WRITTEN
 *   Only the fields `advice` and `advicePaused` of `marketing_analysis/{clinicId}__{YYYY-MM}`, with
 *   `update()` — the summary the nightly rebuild wrote is never touched, and a month with no doc gets
 *   none. Plus one `logAiCreditUsage` row per advice written (0 credits, its tokens recorded).
 *
 * OUTCOMES (which one is decided by `nextAdviceStep`, before any call)
 *   written    new advice stored, `advicePaused` removed, the usage logged.
 *   unchanged  no call: the advice on the doc was written for these same numbers, or the month has
 *              nobody and no spend, or (`verdict`) last month's final verdict is already written.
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
import { cairoInstant } from "../callReminders";
import { adminDb } from "../firebaseAdmin";
import { reportServerError } from "../server/reportError";
import { usageDay } from "../usage";
import {
  ADVICE_HISTORY_MONTHS,
  adviceHash,
  adviceInput,
  adviceRequest,
  nextMonthStart,
  nothingToAdvise,
  parseAdvice,
  replyText,
  type Advice,
  type AdviceInput,
  type AdvicePaused,
  type HistoryMonth,
} from "./advice";
import { ANALYSIS_COLLECTION, analysisDocId, monthsEndingAt } from "./analysisServer";
import type { MonthAnalysis } from "./analysisTypes";

/**
 * Credits per advice: priced from one real report (Asnany, November 2026) so it never costs more
 * than it charges. Not charged yet — each advice is logged at 0 credits (Ruling 53). This is the
 * price if the owner switches charging on.
 */
export const MARKETING_ADVICE_CREDITS = 12;
export const DEFAULT_MARKETING_AI_MODEL = "claude-opus-5";

export type AdviceOutcome = "written" | "unchanged" | "paused" | "failed";

type MonthDoc = MonthAnalysis & { advice?: Advice; advicePaused?: AdvicePaused };

/**
 * One month for the advice job. `verdict`: last month's final verdict — asked even with the same
 * numbers, until advice written after the month ended exists. `force`: asked even with the same numbers.
 */
export type AdviceMonth = { month: string; force: boolean; verdict: boolean };

/** On days 1 to 3 of a month (Cairo) the job also writes last month's verdict, so a failed night is retried. */
export const VERDICT_DAYS = 3;

/**
 * The months the nightly advice job writes on Cairo day `today` (YYYY-MM-DD): this month, only when
 * its numbers changed; and on days 1–3, first, last month's final verdict.
 */
export function adviceMonths(today: string): AdviceMonth[] {
  const month = today.slice(0, 7);
  const day = Number(today.slice(8, 10));
  const months: AdviceMonth[] = [];
  if (day >= 1 && day <= VERDICT_DAYS) months.push({ month: monthsEndingAt(month, 2)[0], force: false, verdict: true });
  months.push({ month, force: false, verdict: false });
  return months;
}

/**
 * The advice route's query → the clinic (null = every clinic) and the months to write. Without
 * `month`: the Cairo day's months. `?clinicId=…&month=YYYY-MM` writes that one month of that one
 * clinic, and `&force=1` redoes it even with the same numbers.
 */
export function adviceRunFromQuery(
  params: URLSearchParams,
  today: string,
): { clinicId: string | null; months: AdviceMonth[] } | { error: string } {
  const clinicId = params.get("clinicId")?.trim() || null;
  const month = params.get("month")?.trim();
  if (!month) return { clinicId, months: adviceMonths(today) };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: "month must be YYYY-MM" };
  if (!clinicId) return { error: "month needs clinicId" };
  return { clinicId, months: [{ month, force: params.get("force") === "1", verdict: false }] };
}

/** The instant `month` (YYYY-MM) ends in Cairo: 00:00 on the 1st of the next month. */
export function monthEndMs(month: string): number {
  return cairoInstant(nextMonthStart(month), "00:00").getTime();
}

export type AdviceStep = "nothing_to_advise" | "verdict_done" | "no_key" | "same_numbers" | "ask";

/** What writeAdvice does with a month, decided before any paid call. */
export function nextAdviceStep(a: {
  month: string;
  stored: Pick<Advice, "inputHash" | "writtenAt"> | undefined;
  input: AdviceInput;
  inputHash: string;
  hasKey: boolean;
  force: boolean;
  verdict: boolean;
}): AdviceStep {
  if (nothingToAdvise(a.input)) return "nothing_to_advise";
  if (a.verdict && a.stored && a.stored.writtenAt >= monthEndMs(a.month)) return "verdict_done";
  if (!a.hasKey) return "no_key";
  if (!a.force && !a.verdict && a.stored?.inputHash === a.inputHash) return "same_numbers";
  return "ask";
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

/** How long one Anthropic call may wait, and how many times it is retried. */
export type AdviceClient = { timeout: number; maxRetries: number };
/** The nightly job can wait. */
export const NIGHTLY_ADVICE_CLIENT: AdviceClient = { timeout: 180_000, maxRetries: 2 };
/** "Refresh now" runs inside a 300 s request, after a 12-month rebuild (Ruling 55). */
export const REFRESH_ADVICE_CLIENT: AdviceClient = { timeout: 120_000, maxRetries: 1 };

/** `client`: the call's wait and retries — the nightly ones when not given. */
type WriteOptions = { force?: boolean; verdict?: boolean; now: number; client?: AdviceClient };

/**
 * Writes the AI advice for `month` (YYYY-MM) of one clinic. Asks Claude only when the numbers
 * changed since the advice on the doc was written, with `force`, or (`verdict`) while no advice
 * written after the month ended exists. `now` decides today (Cairo) and is the advice's `writtenAt`.
 */
export async function writeAdvice(clinicId: string, month: string, opts: WriteOptions): Promise<AdviceOutcome> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() || "";
  try {
    return await advise(clinicId, month, opts, apiKey);
  } catch (error) {
    reportServerError("Marketing advice failed:", withoutSecret(error, apiKey), { clinicId, month });
    return "failed";
  }
}

async function advise(clinicId: string, month: string, opts: WriteOptions, apiKey: string): Promise<AdviceOutcome> {
  const db = adminDb();
  const ref = (m: string) => db.collection(ANALYSIS_COLLECTION).doc(analysisDocId(clinicId, m));
  const before = monthsEndingAt(month, ADVICE_HISTORY_MONTHS + 1).slice(0, -1);
  const [snap, past] = await Promise.all([
    ref(month).get(),
    // `all.sources` for the day each ad was first seen (adviceInput); its patient lists never reach Claude.
    db.getAll(...before.map(ref), { fieldMask: ["month", "all.totals", "all.sources"] }),
  ]);
  const doc = snap.data() as MonthDoc | undefined;
  if (!doc?.all) throw new Error("No month summary to advise on");

  const history = past.map((d) => d.data()).filter((d): d is HistoryMonth => typeof d?.month === "string" && Boolean(d.all?.totals));
  const input = adviceInput(doc, history, usageDay(new Date(opts.now)));
  const inputHash = adviceHash(input);
  const step = nextAdviceStep({
    month,
    stored: doc.advice,
    input,
    inputHash,
    hasKey: Boolean(apiKey),
    force: opts.force === true,
    verdict: opts.verdict === true,
  });
  if (step === "nothing_to_advise" || step === "verdict_done") return "unchanged";
  if (step === "no_key") {
    await pause(snap, doc, "no_key");
    return "paused";
  }
  if (step === "same_numbers") {
    // The advice on the doc is for these very numbers, so a pause noted on an earlier night no longer applies.
    if (doc.advicePaused !== undefined) await snap.ref.update({ advicePaused: FieldValue.delete() });
    return "unchanged";
  }

  const model = process.env.MARKETING_AI_MODEL?.trim() || DEFAULT_MARKETING_AI_MODEL;
  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await new Anthropic({ apiKey, ...(opts.client ?? NIGHTLY_ADVICE_CLIENT) }).beta.messages.create(adviceRequest(model, input));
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
    credits: 0,
    detail: month,
    usage: tokenUsage(message),
  });
  return "written";
}

async function pause(snap: DocumentSnapshot, doc: MonthDoc, reason: AdvicePaused): Promise<void> {
  if (doc.advicePaused !== reason) await snap.ref.update({ advicePaused: reason });
}
