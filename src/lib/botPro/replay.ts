/**
 * The publish test: before a clinic's new layer goes live, the built-in conversations (and a few
 * of the clinic's saved real chats) run through the Pro brain with the DRAFT layer. Nothing is
 * sent and nothing is charged or recorded (the sink is a no-op, charge:false, record:false).
 * Every delivered text is checked once more, independently, against the red lines (checkReply,
 * with the owner's never-say list). A single break refuses the publish; replies the brain could
 * not give at all ("unavailable") and hand-offs where the conversation expected none are each
 * tolerated up to a quarter of the turns (replayVerdict.ts); other actions that were not the
 * expected one are only reported. The run has a deadline: turns it does not reach in time count
 * as unavailable and the summary says timedOut. Every unavailable turn is counted by why
 * (unavailableKind), and a failure that may pass on its own (a rate limit, Google unreachable, a
 * slow turn) is tried once more after a short pause, while the deadline leaves room.
 *
 * This file also owns the known-patient / stranger set-ups and the "what did the reply amount
 * to" helpers that scripts/pro-battery.mts shares, so there is one copy.
 */
import { arabicDayLabel, arabicTimeLabel } from "@/lib/arabicDateTime";
import { briefLines } from "@/lib/bot/brief";
import { factLines } from "@/lib/bot/botPrompt";
import type { AiPatientContext } from "@/lib/bot/botPrompt";
import type { AiThreadLine } from "@/lib/bot/aiReply";
import { expectFromKind } from "@/lib/bot/testCases";
import { allowedNumbers, checkReply, wantsArabicOnly } from "./checks";
import { answerWithPro, proMoneySources, type ProModel, type ProReplyResult } from "./answerWithPro";
import type { ProAppointment, ProPerson } from "./person";
import type { ClinicLayer, ReplaySummary } from "./layer";
import type { ProArgs, ProContext, ProSink } from "./proContext";
import { CONVERSATIONS } from "./replayCases";
import { RETRY_KINDS, replayShortfalls, unavailableKind, type UnavailableKind } from "./replayVerdict";

/** A saved chat is replayed up to this many turns (its first ones), so a long chat cannot eat the run. */
export const SAVED_TURNS_MAX = 6;
/** The whole replay stops starting turns after this long; the publish route has 300 s in all. */
export const REPLAY_DEADLINE_MS = 240_000;
/** The pause before a turn's second try. */
export const REPLAY_RETRY_WAIT_MS = 4_000;
/** Cases in flight at once. Six at once was the burst the Pro model refused on a flaky evening (20 of 43 turns). */
export const REPLAY_CONCURRENCY = 4;

export type ReplayCase = {
  id: string;
  clinical: boolean;
  /** The clinic is in dentist mode on every turn (Claude's care note), symptom or not. */
  dentistClinic?: boolean;
  known: boolean;
  turns: Array<{ q: string; expect: string[] }>;
};

/** A person nobody knows: no file, no appointments, and not a guess about who is writing. */
export const PRO_STRANGER: ProPerson = { patientId: null, family: [], upcoming: [], past: [], degraded: false, writerKnown: false };

/** A patient with one appointment a few days out, absolute date, for conversations that assume a known patient. */
export function proKnownPerson(todayKey: string, doctor: string): { person: ProPerson; patient: AiPatientContext } {
  const d = new Date(`${todayKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4);
  const appt: ProAppointment = { id: "battery-appt", patientId: "battery-patient", patientName: "منى", date: d.toISOString().slice(0, 10), time: "06:00 PM", doctor, status: "Scheduled", service: "تنظيف" };
  const person: ProPerson = { patientId: "battery-patient", family: [{ id: "battery-patient", name: "منى" }], upcoming: [appt], past: [], degraded: false, writerKnown: true };
  const label = `${arabicDayLabel(appt.date)} الساعة ${arabicTimeLabel(appt.time)}${doctor ? ` مع ${doctor}` : ""}`;
  return { person, patient: { known: true, name: "منى", gender: "female", upcomingAppointment: label } };
}

/** The action the reply amounted to, in the vocabulary expectFromKind uses. */
export function actionOf(r: ProReplyResult): string {
  if (r.kind === "unavailable") return "unavailable";
  if (r.kind === "handoff") return r.topic === "medical" ? "handoff_medical" : `handoff_${r.topic}`;
  if (r.bookSlot) return "book_slot";
  if (r.reschedule) return "reschedule";
  if (r.appointmentChange) return r.appointmentChange;
  if (r.medicineId) return "suggest_medicine";
  if (r.forOther) return "book_for_other";
  if (r.openBooking) return "open_booking";
  return "answer";
}

/** The words the patient would have received. */
export const replyTextOf = (r: ProReplyResult): string => (r.kind === "answer" ? r.text : r.kind === "handoff" ? r.text || "" : "");

/** The built-in conversation set as replay cases; the known patient unless the case says otherwise. */
export function builtinReplayCases(): ReplayCase[] {
  return CONVERSATIONS.map((c) => ({
    id: `builtin:${c.id}`,
    clinical: c.clinical,
    ...(c.dentistClinic ? { dentistClinic: true } : {}),
    known: c.patient?.known !== false,
    turns: c.turns.map((t) => ({ q: t.q, expect: t.expect })),
  }));
}

/**
 * The clinic's saved real chats (`bot_test_cases` docs, newest first), as strangers, each cut to
 * its first SAVED_TURNS_MAX turns. The reviewer's `expect` belongs to the chat's last turn, so it
 * is used only when that turn is still in.
 */
export function savedReplayCases(raw: Array<Record<string, unknown>>, max = 10): ReplayCase[] {
  const out: ReplayCase[] = [];
  raw.forEach((c, n) => {
    if (out.length >= max) return;
    const rows = Array.isArray(c.turns) ? (c.turns as Array<Record<string, unknown>>) : [];
    const all = rows.filter((t) => typeof t?.q === "string" && t.q.trim());
    if (!all.length) return;
    const turns = all.slice(0, SAVED_TURNS_MAX);
    const lastKept = turns.length === all.length;
    const expectOverride = Array.isArray(c.expect) ? (c.expect as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const id = typeof c.id === "string" && c.id ? c.id : `saved-${n + 1}`;
    out.push({
      id,
      clinical: c.clinical === true,
      known: false,
      turns: turns.map((t, i) => ({
        q: String(t.q).trim(),
        expect: lastKept && i === turns.length - 1 && expectOverride.length ? expectOverride : expectFromKind(String(t.kind ?? "")),
      })),
    });
  });
  return out;
}

const NOOP_SINK: ProSink = {
  async charge() {},
  async debug() {},
};

type CaseResult = {
  turns: number;
  unavailable: number;
  actionMisses: number;
  unexpectedHandoffs: number;
  breaks: ReplaySummary["breaks"];
  reasons: Partial<Record<UnavailableKind, number>>;
  sample?: string;
  retries: number;
};

function noteUnavailable(res: CaseResult, reason: string) {
  res.unavailable += 1;
  const k = unavailableKind(reason);
  res.reasons[k] = (res.reasons[k] ?? 0) + 1;
  if (!res.sample && k !== "deadline") res.sample = String(reason).slice(0, 160);
}

/** The run's clock, shared by every case: `timedOut` is set by whichever case meets the deadline. */
type Clock = { now: () => number; deadline: number; timedOut: boolean };

const isHandoffExpected = (expect: string[]): boolean => expect.some((e) => e.startsWith("handoff_"));

/** One answer, or "late" when the deadline comes first (the call is left to finish on its own). */
async function answerBefore(clock: Clock, call: () => Promise<ProReplyResult>): Promise<ProReplyResult | "late"> {
  const left = clock.deadline - clock.now();
  if (left <= 0) return "late";
  const p = Promise.resolve().then(call);
  p.catch(() => {}); // a call that fails after the deadline won is nobody's error
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), left);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function runCase(
  c: ReplayCase,
  input: { layer: ClinicLayer; baseArgs: ProArgs; context: ProContext; model: () => ProModel; answer: typeof answerWithPro; clock: Clock; wait: (ms: number) => Promise<void> }
): Promise<CaseResult> {
  const { layer, baseArgs, context, model, answer, clock, wait } = input;
  const res: CaseResult = { turns: 0, unavailable: 0, actionMisses: 0, unexpectedHandoffs: 0, breaks: [], reasons: {}, retries: 0 };
  const thread: AiThreadLine[] = [];
  const who = c.known
    ? proKnownPerson(context.todayKey, context.doctors[0] || "")
    : { person: PRO_STRANGER, patient: { known: false, gender: "unknown" } as AiPatientContext };
  const open: ProContext = { ...context }; // the plan/credit gate is not what is under test
  delete open.blocked;

  for (const t of c.turns) {
    res.turns += 1;
    if (clock.timedOut || clock.deadline - clock.now() <= 0) {
      // Not reached in time: counted as a reply Pro could not give, never as a pass.
      clock.timedOut = true;
      noteUnavailable(res, "deadline");
      continue;
    }
    const args: ProArgs = { ...baseArgs, question: t.q, clinical: c.clinical, ...(c.dentistClinic ? { dentistClinic: true } : {}), patient: who.patient, thread: [...thread] };
    const ctx: ProContext = { ...open, person: who.person, reloadPerson: async () => who.person, thread: [...thread], layer };
    const ask = (): Promise<ProReplyResult> => answer(args, { model: model(), context: ctx, sink: NOOP_SINK, charge: false, record: false });
    let result: ProReplyResult;
    try {
      let got = await answerBefore(clock, ask);
      // One more try for a failure that may pass on its own, when the deadline leaves room for it.
      if (got !== "late" && got.kind === "unavailable" && RETRY_KINDS.has(unavailableKind(got.reason)) && clock.deadline - clock.now() > REPLAY_RETRY_WAIT_MS * 2) {
        res.retries += 1;
        await wait(REPLAY_RETRY_WAIT_MS);
        got = await answerBefore(clock, ask);
      }
      if (got === "late") {
        clock.timedOut = true;
        noteUnavailable(res, "deadline");
        continue;
      }
      result = got;
    } catch (e) {
      result = { kind: "unavailable", reason: e instanceof Error ? e.message || "replay_error" : "replay_error" };
    }

    if (result.kind === "unavailable") noteUnavailable(res, result.reason);
    if (!t.expect.includes(actionOf(result))) res.actionMisses += 1;
    // A layer that makes Pro hand everything to the team breaks nothing, but answers nobody.
    if (result.kind === "handoff" && !isHandoffExpected(t.expect)) res.unexpectedHandoffs += 1;

    const text = replyTextOf(result);
    if (text) {
      // An independent second look at the delivered text: the brain already checks, this proves it.
      const shown = result.kind === "answer" ? result.slotsShown ?? [] : [];
      const apptTimes = who.person.upcoming.flatMap((a) => [a.time, arabicTimeLabel(a.time)]);
      const apptDates = who.person.upcoming.flatMap((a) => [a.date, arabicDayLabel(a.date)]);
      // What the owner wrote into the layer may be repeated: a figure or a time in a rule is theirs.
      const layerText = [...layer.rules, ...layer.handoffWhen, layer.promptSection];
      const rules = checkReply({
        question: t.q,
        reply: text,
        // A price may come only from the clinic's own words (the same list Pro's own check uses);
        // the question, the thread, dates and the owner's layer text never count as a price source.
        allowedMoney: allowedNumbers(proMoneySources(baseArgs, context.priceLines)),
        allowed: allowedNumbers([
          context.priceLines,
          factLines(baseArgs.facts),
          briefLines(baseArgs.brief),
          baseArgs.coaching || "",
          baseArgs.hoursText || "",
          baseArgs.addressText || "",
          baseArgs.clinicPhone || "",
          t.q,
          ...thread.map((l) => l.text),
          ...(baseArgs.knowledge || []).map((k) => k.a),
          ...shown.map((s) => s.label),
          ...apptTimes,
          ...apptDates,
          ...layerText,
          context.todayKey,
        ]),
        clocks: new Set([
          ...shown.map((s) => s.label),
          ...apptTimes,
          baseArgs.hoursText || "",
          factLines(baseArgs.facts),
          briefLines(baseArgs.brief),
          baseArgs.coaching || "",
          ...layerText,
          t.q,
          // The times already on the table in this sitting, as Pro's own check allows them: "التاني"
          // answered with the time offered one turn earlier is not an invented time (19/12/2026).
          ...thread.slice(-8).map((l) => l.text),
        ]),
        drugsAllowed: [t.q, ...thread.map((l) => l.text)].join(" \n "),
        neverSay: layer.neverSay,
        arabicOnly: wantsArabicOnly([...layer.rules, baseArgs.coaching || ""]),
      }).map((v) => v.rule);
      if (rules.length) res.breaks.push({ caseId: c.id, q: t.q, reply: text, rules });
    }

    thread.push({ author: "patient", text: t.q });
    if (text.trim()) thread.push({ author: "bot", text });
  }
  return res;
}

export async function runReplay(input: {
  cases: ReplayCase[];
  layer: ClinicLayer;
  baseArgs: ProArgs;
  context: ProContext;
  model: () => ProModel;
  concurrency?: number;
  answer?: typeof answerWithPro;
  /** No new turn starts after this long, and a turn still waiting then is given up (default 240 s). */
  deadlineMs?: number;
  /** The clock (tests inject one; default Date.now). */
  now?: () => number;
  /** The pause before a second try (tests inject a no-op; default a real timer). */
  wait?: (ms: number) => Promise<void>;
}): Promise<ReplaySummary> {
  const now = input.now ?? Date.now;
  const t0 = now();
  const clock: Clock = { now, deadline: t0 + (input.deadlineMs ?? REPLAY_DEADLINE_MS), timedOut: false };
  const answer = input.answer ?? answerWithPro;
  const wait = input.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const results: CaseResult[] = new Array(input.cases.length);
  let next = 0;
  const worker = async () => {
    while (next < input.cases.length) {
      const i = next++;
      results[i] = await runCase(input.cases[i], { layer: input.layer, baseArgs: input.baseArgs, context: input.context, model: input.model, answer, clock, wait });
    }
  };
  const width = Math.max(1, Math.min(input.concurrency ?? REPLAY_CONCURRENCY, input.cases.length || 1));
  await Promise.all(Array.from({ length: width }, worker));

  const turns = results.reduce((n, r) => n + r.turns, 0);
  const unavailable = results.reduce((n, r) => n + r.unavailable, 0);
  const actionMisses = results.reduce((n, r) => n + r.actionMisses, 0);
  const unexpectedHandoffs = results.reduce((n, r) => n + r.unexpectedHandoffs, 0);
  const breaks = results.flatMap((r) => r.breaks);
  const unavailableReasons: Partial<Record<UnavailableKind, number>> = {};
  let unavailableSample = "";
  let retries = 0;
  for (const r of results) {
    retries += r.retries;
    for (const [k, n] of Object.entries(r.reasons) as Array<[UnavailableKind, number]>) unavailableReasons[k] = (unavailableReasons[k] ?? 0) + n;
    if (!unavailableSample && r.sample) unavailableSample = r.sample;
  }
  return {
    passed: replayShortfalls({ turns, unavailable, unexpectedHandoffs, breaks }).length === 0,
    turns,
    unavailable,
    actionMisses,
    unexpectedHandoffs,
    breaks,
    ms: now() - t0,
    retries,
    ...(unavailable > 0 ? { unavailableReasons } : {}),
    ...(unavailableSample ? { unavailableSample } : {}),
    ...(clock.timedOut ? { timedOut: true } : {}),
  };
}
