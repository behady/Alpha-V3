/**
 * Marketing analysis, the AI advice: what Claude is shown (never a patient), when the same numbers
 * need no new call, which replies are kept, and which API errors pause the advice. Pure parts
 * only: no Firestore, no API call.
 *
 *   npx tsx tests/marketingAdvice.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import {
  ADVICE_SCHEMA,
  ADVICE_SYSTEM_PROMPT,
  adviceHash,
  adviceInput,
  adviceRequest,
  nothingToAdvise,
  parseAdvice,
  replyText,
  type AdviceInput,
} from "../src/lib/marketing/advice";
import { buildMonthAnalysis } from "../src/lib/marketing/analysis";
import type { MonthAnalysis, Person } from "../src/lib/marketing/analysisTypes";
import { settleWithLimit } from "../src/lib/automation/settleWithLimit";
import { creditsFit } from "../src/lib/marketing/adviceCredits";
import {
  MARKETING_ADVICE_CREDITS,
  MARKETING_REFRESH_CREDITS,
  NIGHTLY_ADVICE_CLIENT,
  REFRESH_ADVICE_CLIENT,
  adviceMonths,
  adviceRunFromQuery,
  nextAdviceStep,
  pauseReasonOf,
  reportWeekStart,
  withoutSecret,
} from "../src/lib/marketing/adviceServer";
import type { ReferralAd } from "../src/lib/marketing/patientSource";
import { usageDay } from "../src/lib/usage";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

// --- Fixtures: a real month summary, with patients under its ads ----------------------------------
let n = 0;
function person(over: Partial<Person> = {}): Person {
  n += 1;
  const day = over.day ?? "2026-11-01";
  return {
    key: `2010${String(n).padStart(8, "0")}`,
    arrivedMs: Date.parse(`${day}T10:00:00Z`) + n,
    month: day.slice(0, 7),
    day,
    source: "Meta ads",
    returning: false,
    talkedBack: true,
    booked: false,
    came: false,
    paid: false,
    money: 0,
    ...over,
  };
}
/** `count` people from one ad on `day`; the first is a paying patient called `patient`. */
function crowd(count: number, ad: ReferralAd, day: string, patient: { id: string; name: string }): Person[] {
  return Array.from({ length: count }, (_, i) =>
    i === 0
      ? person({ ad, day, patientId: patient.id, patientName: patient.name, booked: true, came: true, paid: true, money: 4000 })
      : person({ ad, day }),
  );
}

const IMPLANT = { id: "120200000000000019", name: "Implant offer" };
const BRACES = { id: "120200000000000020", name: "Braces offer" };
const WHITENING = { id: "120200000000000025", name: "Whitening offer" };
const VENEERS = { id: "120200000000000030", name: "Veneers offer" };
const PATIENTS = [
  { id: "PAT-mona-0001", name: "Mona Hassan" },
  { id: "PAT-karim-0002", name: "Karim Adel" },
  { id: "PAT-salma-0003", name: "Salma Fathy" },
  { id: "PAT-omar-0004", name: "Omar Nabil" },
  { id: "PAT-hoda-0005", name: "Hoda Samir" },
  { id: "PAT-old-0006", name: "Old October Patient" },
];

const novemberPeople: Person[] = [
  ...crowd(19, IMPLANT, "2026-11-01", PATIENTS[0]),
  ...crowd(20, BRACES, "2026-11-01", PATIENTS[1]),
  ...crowd(25, WHITENING, "2026-11-15", PATIENTS[2]),
  ...crowd(25, VENEERS, "2026-11-20", PATIENTS[3]),
  person({ source: "Walk-in", day: "2026-11-03", patientId: PATIENTS[4].id, patientName: PATIENTS[4].name, booked: true }),
  person({ source: "Walk-in", day: "2026-11-04", returning: true, patientId: "PAT-back", patientName: "Returning Rania", paid: true, came: true, booked: true, money: 900 }),
];
const octoberPeople = [person({ ad: IMPLANT, day: "2026-10-10", patientId: PATIENTS[5].id, patientName: PATIENTS[5].name, booked: true, came: true, paid: true, money: 700 })];

type Args = Parameters<typeof buildMonthAnalysis>[0];
const build = (month: string, over: Partial<Args> = {}): MonthAnalysis =>
  buildMonthAnalysis({
    people: [...novemberPeople, ...octoberPeople],
    month,
    spend: [],
    manualSpend: {},
    currency: { account: "EGP", rate: null },
    metaConnected: false,
    now: 1_764_000_000_000,
    ...over,
  });

const november = build("2026-11");
const history = ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-12"].map((m) => build(m));
const october = history.find((m) => m.month === "2026-10")!;

const adsOf = (input: AdviceInput) => input.sources.flatMap((s) => s.campaigns).flatMap((c) => c.ads);
/** An ad in the input, found by the name Claude is shown (the input carries no ad id). */
const adOf = (input: AdviceInput, name: string) => adsOf(input).find((a) => a.name === name);
/** Every object key anywhere in a value. */
function keysDeep(v: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, into));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { into.add(k); keysDeep(x, into); }
  return into;
}
/** The same value with every object's keys in reverse order. */
function reorder(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reorder);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorder(x)]));
  return v;
}

// --- 1. The fixture really has patients under its ads (else the privacy checks prove nothing) ----
ok(november.all.sources.flatMap((s) => s.campaigns).flatMap((c) => c.ads).some((a) => a.patients.some((p) => p.name === "Mona Hassan")), "the month summary lists Mona under the implant ad");
ok(JSON.stringify(history).includes("Old October Patient"), "the history months carry patients too");

// --- 2. What Claude is shown: never a patient ------------------------------------------------------
const midMonth = adviceInput(november, history, "2026-11-21");
const shown = JSON.stringify(midMonth);
ok(!keysDeep(midMonth).has("patients"), "no `patients` list anywhere in the input");
for (const p of [...PATIENTS, { id: "PAT-back", name: "Returning Rania" }]) {
  ok(!shown.includes(p.name), `no patient name in the input: ${p.name}`);
  ok(!shown.includes(p.id), `no patient id in the input: ${p.id}`);
}
ok(!shown.includes("2010000000"), "no phone key in the input");
ok(!keysDeep(midMonth).has("branches"), "only the whole-clinic slice is shown, not the branches");
ok(!keysDeep(midMonth).has("builtAt"), "the build time is not shown (it would change the hash every night)");
eq(midMonth.month, "2026-11", "the month is named");
eq(midMonth.totals, november.all.totals, "the month's totals are the summary's");
eq(midMonth.returning, november.all.returning, "the returning line is shown");
eq(midMonth.newPatients, november.all.newPatients, "new patients are shown");
eq(midMonth.unknownSource, november.all.unknownSource, "patients with no source are shown");
eq(midMonth.sources.map((s) => s.source), november.all.sources.map((s) => s.source), "every source, in the summary's order");
eq(adOf(midMonth, BRACES.name)?.ladder, november.all.sources.flatMap((s) => s.campaigns).flatMap((c) => c.ads).find((a) => a.adId === BRACES.id)?.ladder, "an ad keeps its ladder");
eq(adsOf(midMonth).map((a) => a.name).sort(), [BRACES, IMPLANT, VENEERS, WHITENING].map((a) => a.name).sort(), "every ad keeps its own name when no two share one");
eq(adOf(midMonth, BRACES.name)?.firstSeen, "2026-11-01", "an ad keeps the day it was first seen");
eq(midMonth.spendCurrency, "EGP", "spend in EGP");
eq(midMonth.metaConnected, false, "Meta not connected is shown");
ok(!keysDeep(midMonth).has("adId"), "no ad id is sent");
ok(!/\d{18}/.test(shown), "no 18-digit Meta id anywhere in the input");

// --- 2b. Ads that share a name are told apart by the end of their id (Ruling 52) ------------------
{
  const WHITE_A = { id: "120200000000111111", name: "Whitening" };
  const WHITE_B = { id: "120200000000222222", name: "Whitening" };
  const WHITE_NO_ID = { name: "Whitening" }; // a lead that named the ad but carried no id
  const twins = adviceInput(
    build("2026-11", {
      people: [
        person({ ad: WHITE_A, day: "2026-11-02" }),
        person({ ad: WHITE_B, day: "2026-11-03" }),
        person({ ad: WHITE_NO_ID, day: "2026-11-04" }),
        person({ ad: BRACES, day: "2026-11-05" }),
      ],
    }),
    [],
    "2026-11-21",
  );
  eq(
    adsOf(twins).map((a) => a.name).sort(),
    ["Braces offer", "Whitening", "Whitening (…111111)", "Whitening (…222222)"],
    "two Whitening ads by id: each named with its id's last 6 digits; the one with no id keeps the plain name",
  );
  eq(adOf(twins, "Whitening (…111111)")?.firstSeen, "2026-11-02", "the renamed ad is still that ad");
  eq(adOf(twins, "Braces offer")?.ladder.people, 1, "a unique name stays unchanged");
  ok(!keysDeep(twins).has("adId"), "no ad id is sent for twins either");
  ok(!/\d{18}/.test(JSON.stringify(twins)), "no 18-digit Meta id anywhere in the JSON");
}

// --- 3. Too early to judge: fewer than 20 people, or fewer than 14 days running ------------------
eq(adOf(midMonth, IMPLANT.name)?.ladder.people, 19, "the implant ad has 19 people");
eq(adOf(midMonth, IMPLANT.name)?.tooEarly, true, "19 people: too early");
eq(adOf(midMonth, BRACES.name)?.ladder.people, 20, "the braces ad has 20 people");
eq(adOf(midMonth, BRACES.name)?.tooEarly, false, "20 people running 20 days (1 → 21 Nov): not too early");
eq(adOf(midMonth, WHITENING.name)?.tooEarly, true, "25 people but 6 days running: too early");
eq(adOf(adviceInput(november, history, "2026-11-28"), WHITENING.name)?.tooEarly, true, "13 days running: too early");
eq(adOf(adviceInput(november, history, "2026-11-29"), WHITENING.name)?.tooEarly, false, "14 days running: not too early");
eq(adOf(adviceInput(november, history, "2026-12-30"), WHITENING.name)?.tooEarly, false, "a finished month: 15 Nov → month end is 16 days");
eq(adOf(adviceInput(november, history, "2026-12-30"), VENEERS.name)?.tooEarly, true, "a finished month stops counting at its end: 20 Nov → month end is 11 days");
eq(adOf(adviceInput(november, history, "2026-12-30"), IMPLANT.name)?.tooEarly, true, "19 people stay too early, however long the ad ran");
eq(midMonth.monthFinished, false, "on 21 Nov, November is not finished");
eq(adviceInput(november, history, "2026-12-01").monthFinished, true, "on 1 Dec, November is finished");

// An ad that already ran last month counts its days from the first day it was ever seen (same ad key).
const ORTHO = { id: "120200000000000040", name: "Ortho offer" };
const orthoPeople = [person({ ad: ORTHO, day: "2026-10-20" }), ...Array.from({ length: 25 }, () => person({ ad: ORTHO, day: "2026-11-01" }))];
const ortho = (month: string) => build(month, { people: orthoPeople });
const orthoNov = adviceInput(ortho("2026-11"), [ortho("2026-10")], "2026-11-03");
eq(adOf(orthoNov, ORTHO.name)?.ladder.people, 25, "the ortho ad has 25 people in November");
eq(adOf(orthoNov, ORTHO.name)?.tooEarly, false, "first seen 20 Oct in October's summary: 14 days by 3 Nov, not too early");
eq(adOf(orthoNov, ORTHO.name)?.firstSeen, "2026-10-20", "Claude is told the day the ad was first seen, not only this month's");
eq(adOf(adviceInput(ortho("2026-11"), [ortho("2026-10")], "2026-11-02"), ORTHO.name)?.tooEarly, true, "13 days since 20 Oct: still too early");
eq(adOf(adviceInput(ortho("2026-11"), [], "2026-11-03"), ORTHO.name)?.tooEarly, true, "without October it looks 2 days old: too early");
eq(
  adOf(adviceInput(ortho("2026-11"), [{ month: "2026-10", all: { totals: ortho("2026-10").all.totals } }], "2026-11-03"), ORTHO.name)?.tooEarly,
  true,
  "a history month without its ad lines is read safely (only this month's first day is known)",
);
eq(adOf(adviceInput(ortho("2026-10"), [ortho("2026-11")], "2026-10-25"), ORTHO.name)?.firstSeen, "2026-10-20", "a later month never moves an ad's first day");

// --- 3b. Nothing to advise: no people at all and no spend --------------------------------------------
const emptyMonth = (over: Partial<Args> = {}) => adviceInput(build("2026-11", { people: [], ...over }), [], "2026-11-21");
const zeroSpend = { day: "2026-11-03", adId: "A1", adName: "Ad one", campaignId: "C1", campaignName: "Summer" };
eq(nothingToAdvise(emptyMonth()), true, "no people and no spend: nothing to advise");
eq(nothingToAdvise(emptyMonth({ spend: [{ ...zeroSpend, spend: 0 }] })), true, "a spend of 0 is no spend");
eq(nothingToAdvise(emptyMonth({ spend: [{ ...zeroSpend, spend: 500 }] })), false, "money spent with nobody to show for it is worth advice");
eq(nothingToAdvise(emptyMonth({ people: [person({ source: "Walk-in", day: "2026-11-05", returning: true })] })), false, "returning people alone are worth advice");
eq(nothingToAdvise(emptyMonth({ people: [person({ source: "Walk-in", day: "2026-11-05" })] })), false, "one new person is worth advice");
eq(nothingToAdvise(midMonth), false, "a busy month is worth advice");

// --- 4. History: the 6 months before, oldest first, totals only -----------------------------------
eq(midMonth.history.map((h) => h.month), ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"], "6 months before November, oldest first; later months are left out");
eq(midMonth.history[5], { month: "2026-10", totals: october.all.totals }, "a history month is its month and totals");
eq(adviceInput(november, [], "2026-11-21").history, [], "no history: an empty list");

// --- 5. Spend currency: a foreign account with no rate is not in EGP -------------------------------
eq(adviceInput(build("2026-11", { currency: { account: "USD", rate: null } }), [], "2026-11-21").spendCurrency, "USD", "USD account, no rate: spend is in USD");
eq(adviceInput(build("2026-11", { currency: { account: "USD", rate: 50 } }), [], "2026-11-21").spendCurrency, "EGP", "USD account with a rate: spend was turned into EGP");
eq(adviceInput(build("2026-11", { currency: { account: null, rate: null } }), [], "2026-11-21").spendCurrency, "EGP", "no account: typed spend is EGP");

// --- 6. The hash: same numbers → same hash, whatever the key order or the build time -----------------
const hash = adviceHash(midMonth);
ok(/^[0-9a-f]{64}$/.test(hash), "a sha256 hex digest");
eq(adviceHash(reorder(midMonth) as object), hash, "the same input with its keys in another order: same hash");
eq(adviceHash({ a: 1, b: { c: 2, d: [1, { x: 1, y: 2 }] } }), adviceHash({ b: { d: [1, { y: 2, x: 1 }], c: 2 }, a: 1 }), "nested keys are sorted too");
ok(adviceHash({ list: [1, 2] }) !== adviceHash({ list: [2, 1] }), "a list's order still matters");
const moreMoney = structuredClone(midMonth);
moreMoney.totals.money += 1;
ok(adviceHash(moreMoney) !== hash, "one number changed: a different hash");
eq(adviceHash(adviceInput(build("2026-11", { now: 1_765_000_000_000 }), history, "2026-11-21")), hash, "a rebuild with the same numbers: same hash, no new call");
eq(adviceHash(adviceInput(november, history, "2026-11-22")), adviceHash(adviceInput(november, history, "2026-11-23")), "a new day with the same numbers and the same too-early flags: same hash");

// --- 7. Reading Claude's reply ---------------------------------------------------------------------
const item = (ar: string, en: string) => ({ ar, en });
const good = {
  happened: [item("جالنا 90 واحد من الإعلانات", "90 people came from the ads")],
  actions: [item("كمّل إعلان التقويم: 20 شخص و 1 دفع", "Keep the braces ad: 20 people, 1 paid")],
  warnings: [],
};
eq(parseAdvice(JSON.stringify(good)), good, "a valid reply is read as is");
eq(parseAdvice("{"), null, "invalid JSON: null");
eq(parseAdvice(""), null, "an empty reply: null");
eq(parseAdvice("[]"), null, "not an object: null");
eq(parseAdvice(JSON.stringify({ ...good, happened: [{ en: "no Arabic" }] })), null, "an item missing `ar`: null");
eq(parseAdvice(JSON.stringify({ ...good, actions: [item("", "empty Arabic")] })), null, "an empty string item: null");
eq(parseAdvice(JSON.stringify({ ...good, actions: [item("كلام", "   ")] })), null, "a blank string item: null");
eq(parseAdvice(JSON.stringify({ ...good, warnings: [{ ar: 1, en: "x" }] })), null, "a non-string item: null");
eq(parseAdvice(JSON.stringify({ happened: good.happened, actions: good.actions })), null, "a missing list: null");
eq(parseAdvice(JSON.stringify({ ...good, warnings: "none" })), null, "a list that is not a list: null");
eq(
  parseAdvice(JSON.stringify({ ...good, happened: [{ ar: "  نص  ", en: " text ", note: "extra" }] }))?.happened,
  [item("نص", "text")],
  "items are trimmed and keep only ar/en",
);
const many = (k: number) => Array.from({ length: k }, (_, i) => item(`بند ${i}`, `item ${i}`));
const capped = parseAdvice(JSON.stringify({ happened: many(6), actions: many(7), warnings: many(9) }));
eq([capped?.happened.length, capped?.actions.length, capped?.warnings.length], [4, 5, 5], "lists are cut to 4 / 5 / 5");
eq(capped?.happened[3], item("بند 3", "item 3"), "the first items are kept");

eq(
  replyText({
    content: [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "text", text: '{"happened":' },
      { type: "text", text: "[]}" },
    ],
  } as unknown as Anthropic.Beta.BetaMessage),
  '{"happened":[]}',
  "the reply is its text blocks, thinking left out",
);

// --- 8. The schema, the prompt and the request --------------------------------------------------------
const schema = ADVICE_SCHEMA as {
  type: string;
  additionalProperties: boolean;
  required: string[];
  properties: Record<string, { type: string; items: { type: string; required: string[]; additionalProperties: boolean; properties: Record<string, { type: string }> } }>;
};
eq(schema.type, "object", "the schema is an object");
eq(schema.additionalProperties, false, "no extra lists");
eq([...schema.required].sort(), ["actions", "happened", "warnings"], "all three lists are required");
for (const list of ["happened", "actions", "warnings"]) {
  const p = schema.properties[list];
  eq(p.type, "array", `${list} is a list`);
  eq([...p.items.required].sort(), ["ar", "en"], `${list} items need ar and en`);
  eq(p.items.additionalProperties, false, `${list} items hold nothing else`);
  eq([p.items.properties.ar.type, p.items.properties.en.type], ["string", "string"], `${list} items are text`);
}
ok(!keysDeep(ADVICE_SCHEMA).has("maxItems"), "no maxItems: the API answers 400 to it (the caps live in parseAdvice)");

for (const rule of [
  /marketing analyst/i,
  /Egyptian Arabic/,
  /plain English/,
  /only numbers/i,
  /tooEarly/,
  /too early to judge/i,
  /spend.*null/i,
  /paid so far/i,
  /older months have had longer to pay/i,
  /do not call a newer month's lower money a drop/i,
  /one idea/i,
]) {
  ok(rule.test(ADVICE_SYSTEM_PROMPT), `the prompt says: ${rule}`);
}

const request = adviceRequest("claude-opus-5", midMonth);
eq(request.model, "claude-opus-5", "the model asked for");
eq(request.max_tokens, 16000, "max_tokens");
eq(request.thinking, { type: "adaptive" }, "adaptive thinking");
eq(request.output_config, { effort: "high", format: { type: "json_schema", schema: ADVICE_SCHEMA } }, "high effort, the advice schema");
eq(request.betas, ["server-side-fallback-2026-07-01"], "the fallback beta that goes with `default`");
eq(request.fallbacks, "default", "server-side refusal fallbacks on");
eq(request.system, ADVICE_SYSTEM_PROMPT, "the system prompt");
eq(request.messages, [{ role: "user", content: JSON.stringify(midMonth) }], "the input is the one user message");

// --- 9. Which API errors pause the advice (and nothing else does) ------------------------------------
const headers = new Headers();
const body = (message: string) => ({ type: "error", error: { type: "invalid_request_error", message } });
eq(pauseReasonOf(new Anthropic.AuthenticationError(401, body("invalid x-api-key"), undefined, headers)), "no_credit", "a bad key: paused");
eq(pauseReasonOf(new Anthropic.PermissionDeniedError(403, body("not allowed"), undefined, headers)), "no_credit", "no permission: paused");
eq(pauseReasonOf(new Anthropic.PaymentRequiredError(402, body("payment required"), undefined, headers)), "no_credit", "payment required: paused");
eq(
  pauseReasonOf(new Anthropic.BadRequestError(400, body("Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."), undefined, headers)),
  "no_credit",
  "a 400 about credit: paused",
);
eq(pauseReasonOf(new Anthropic.BadRequestError(400, body("Check your billing details"), undefined, headers)), "no_credit", "a 400 about billing: paused");
eq(pauseReasonOf(new Anthropic.BadRequestError(400, body("output_config.format: invalid schema"), undefined, headers)), null, "any other 400: failed, not paused");
eq(pauseReasonOf(new Anthropic.RateLimitError(429, body("rate limited"), undefined, headers)), null, "rate limited: failed");
eq(pauseReasonOf(new Anthropic.InternalServerError(500, body("boom"), undefined, headers)), null, "a server error: failed");
eq(pauseReasonOf(new Error("socket hang up")), null, "a network error: failed");

// --- 10. The key never reaches a log line --------------------------------------------------------------
const secret = "sk-ant-api03-SECRET-KEY-for-the-test";
const leaky = new Error(`request with ${secret} failed`);
const safe = withoutSecret(leaky, secret);
ok(!safe.message.includes(secret) && !(safe.stack ?? "").includes(secret), "the key is cut from the message and the stack");
ok(safe.message.includes("failed"), "the rest of the message is kept");
ok(!withoutSecret("plain text " + secret, secret).message.includes(secret), "a thrown string is cleaned too");
const serverSource = readFileSync(join(process.cwd(), "src/lib/marketing/adviceServer.ts"), "utf8");
ok(!/console\.\w+\([^)]*apiKey/.test(serverSource), "no console line prints the key");
eq(NIGHTLY_ADVICE_CLIENT, { timeout: 180_000, maxRetries: 2 }, "the nightly client waits 180 s per try and retries twice");
eq(REFRESH_ADVICE_CLIENT, { timeout: 120_000, maxRetries: 1 }, "Refresh now's client waits 120 s and retries once (Ruling 55: it runs inside a 300 s request)");
ok(/new Anthropic\(\{ apiKey, \.\.\.\(opts\.client \?\? NIGHTLY_ADVICE_CLIENT\) \}\)/.test(serverSource), "the client takes the caller's limits, else the nightly ones");
const refreshRouteSource = readFileSync(join(process.cwd(), "src/app/api/marketing/analysis/refresh/route.ts"), "utf8");
ok(
  /writeAdvice\(clinicId, month, \{ force: true, now, client: REFRESH_ADVICE_CLIENT, credits: MARKETING_REFRESH_CREDITS \}\)/.test(refreshRouteSource),
  "Refresh now passes the shorter client and its own price",
);
// Owner's decision, 2 Dec 2026: one report a week for 50 credits; Refresh now for 100, priced high on purpose.
eq(MARKETING_ADVICE_CREDITS, 50, "the weekly report costs 50 credits");
eq(MARKETING_REFRESH_CREDITS, 100, "Refresh now costs 100 credits");
ok(/const credits = opts\.credits \?\? MARKETING_ADVICE_CREDITS;/.test(serverSource), "an advice costs the weekly price unless the caller names another");
ok(/feature: "marketing_analysis",\s*credits,\s*detail: month,\s*usage: tokenUsage\(message\),/.test(serverSource), "the advice is logged with its credits and its token usage");
// Reserve before the paid call, charge only after the advice is stored.
const reserveAt = serverSource.indexOf("await reserveAdviceCredits(clinicId, credits, opts.now)");
const callAt = serverSource.indexOf(".beta.messages.create(");
const storedAt = serverSource.indexOf("await snap.ref.update({ advice, advicePaused: FieldValue.delete() });");
const chargeAt = serverSource.indexOf("await reserved.charge();");
ok(reserveAt > 0 && reserveAt < callAt, "the clinic's credits are checked before Claude is asked");
ok(storedAt > callAt && chargeAt > storedAt, "the credits are taken only after the advice is stored");
ok(/if \(!reserved\.ok\) \{\s*await pause\(snap, doc, "no_clinic_credits"\);\s*return "paused";/.test(serverSource), "too few credits: paused, no call");
// A monthly limit of 0 is no limit (the x-ray route's rule); otherwise the charge must fit under it.
eq(creditsFit(300, 250, 50), true, "50 more fits exactly under 300");
eq(creditsFit(300, 251, 50), false, "50 more would pass 300");
eq(creditsFit(300, 201, 100), false, "Refresh now's 100 would pass 300");
eq(creditsFit(0, 9999, 100), true, "a clinic with no limit is never refused");

// --- 11. The advice cron: ONE report a week, written for Saturday morning -----------------------------
const weekOf = (month: string, since: string) => ({ month, force: false, verdict: false, since });
const verdictOf = (month: string) => ({ month, force: false, verdict: true });
// 2 Dec 2026 is a Wednesday; the report week starts on Saturday.
eq(reportWeekStart("2026-12-05"), "2026-12-05", "a Saturday starts its own week");
eq(reportWeekStart("2026-12-06"), "2026-12-05", "Sunday belongs to the Saturday before");
eq(reportWeekStart("2026-12-02"), "2026-11-28", "Wednesday 2 Dec belongs to Saturday 28 Nov");
eq(reportWeekStart("2026-12-04"), "2026-11-28", "Friday is the week's last day");
eq(reportWeekStart("2027-01-01"), "2026-12-26", "a week can start in the year before");
eq(adviceMonths("2026-11-21"), [weekOf("2026-11", "2026-11-21")], "Saturday 21 Nov: November's report for that week");
eq(adviceMonths("2026-11-25"), [weekOf("2026-11", "2026-11-21")], "the Wednesday after: the same week, the same month — a retry, never a second report");
eq(adviceMonths("2026-12-02"), [weekOf("2026-11", "2026-11-28")], "a week that began in November still belongs to November on 2 Dec");
eq(adviceMonths("2026-12-05"), [verdictOf("2026-11")], "the first Saturday of December: November's final verdict instead of a report on 5 days");
eq(adviceMonths("2026-12-11"), [verdictOf("2026-11")], "the rest of that week: still the verdict (a retry)");
eq(adviceMonths("2026-12-12"), [weekOf("2026-12", "2026-12-12")], "the second Saturday: December's first report");
eq(adviceMonths("2026-11-07"), [verdictOf("2026-10")], "a Saturday on the 7th is still a first-week Saturday");
eq(adviceMonths("2026-11-14"), [weekOf("2026-11", "2026-11-14")], "a Saturday on the 14th is not");
eq(adviceMonths("2027-01-02"), [verdictOf("2026-12")], "the first Saturday of January: last December's verdict");
for (const day of ["2026-11-21", "2026-12-02", "2026-12-05", "2026-12-12", "2027-01-02"]) eq(adviceMonths(day).length, 1, `${day}: never more than one report`);
// The cron fires at 00:40 UTC; the day is Cairo's (UTC+2 in winter, +3 in summer).
eq(adviceMonths(usageDay(new Date("2026-12-04T22:40:00Z"))), [verdictOf("2026-11")], "00:40 Cairo on Saturday 5 Dec (still Friday in UTC) is already the new week");
eq(adviceMonths(usageDay(new Date("2026-12-04T21:30:00Z"))), [weekOf("2026-11", "2026-11-28")], "23:30 Cairo on Friday 4 Dec is still the old week");

// --- 11b. What writeAdvice does with a month: skip, pause, or ask Claude -------------------------------
// November ends at 00:00 Cairo on 1 Dec = 22:00 UTC on 30 Nov.
const novemberEnd = Date.parse("2026-11-30T22:00:00Z");
const step = (over: Partial<Parameters<typeof nextAdviceStep>[0]> = {}) =>
  nextAdviceStep({ month: "2026-11", stored: undefined, input: midMonth, inputHash: hash, hasKey: true, force: false, verdict: false, ...over });
for (const day of ["2026-12-05", "2026-12-08", "2026-12-11"]) {
  const [verdict] = adviceMonths(day);
  eq(verdict, verdictOf("2026-11"), `${day}: November's verdict is the week's one report`);
  eq(step({ ...verdict, since: undefined, stored: { inputHash: hash, writtenAt: novemberEnd - 1 } }), "ask", `${day}: advice written before November ended is redone, even with the same numbers`);
  eq(step({ ...verdict, since: undefined, stored: undefined }), "ask", `${day}: no advice at all is written`);
  eq(step({ ...verdict, since: undefined, stored: { inputHash: "older", writtenAt: novemberEnd } }), "verdict_done", `${day}: advice written after November ended is the verdict, skipped`);
}
eq(step({ verdict: true, stored: { inputHash: "x", writtenAt: novemberEnd }, hasKey: false }), "verdict_done", "a finished verdict is not marked paused when the key is gone");
// One report a week: Saturday 21 Nov begins at 00:00 Cairo = 22:00 UTC on Friday 20 Nov.
const weekBegan = Date.parse("2026-11-20T22:00:00Z");
eq(step({ since: weekBegan, stored: { inputHash: "older", writtenAt: weekBegan } }), "week_done", "this week's report is written: new numbers do not buy a second one");
eq(step({ since: weekBegan, stored: { inputHash: "older", writtenAt: weekBegan + 3 * 86_400_000 } }), "week_done", "a Refresh now during the week counts as the week's report");
eq(step({ since: weekBegan, stored: { inputHash: "older", writtenAt: weekBegan - 1 } }), "ask", "last week's advice and new numbers: this week's report is due");
eq(step({ since: weekBegan, stored: { inputHash: hash, writtenAt: weekBegan - 1 } }), "same_numbers", "last week's advice and the same numbers: nothing to write, nothing charged");
eq(step({ since: weekBegan, stored: undefined }), "ask", "no advice yet: the first report");
eq(step({ since: weekBegan, stored: { inputHash: "older", writtenAt: weekBegan }, hasKey: false }), "week_done", "a week already written is not marked paused when the key is gone");
eq(step({ since: weekBegan, stored: { inputHash: hash, writtenAt: weekBegan }, force: true }), "week_done", "the weekly marker is the job's own; forced runs pass none");
eq(step({ stored: { inputHash: hash, writtenAt: 1 } }), "same_numbers", "same numbers, not forced: no call");
eq(step({ stored: { inputHash: "older", writtenAt: 1 } }), "ask", "new numbers: ask");
eq(step({ stored: { inputHash: hash, writtenAt: 1 }, force: true }), "ask", "forced: ask even with the same numbers");
eq(step({ hasKey: false }), "no_key", "no key: paused");
eq(step({ hasKey: false, stored: { inputHash: hash, writtenAt: 1 } }), "no_key", "no key wins over same numbers (as before)");
eq(step({ input: emptyMonth(), force: true }), "nothing_to_advise", "an empty month is never sent, even forced");
eq(step({ input: emptyMonth(), hasKey: false }), "nothing_to_advise", "an empty month is not marked paused either");

// --- 11c. The route's query: ?clinicId=, and ?month=&force=1 to redo one month -------------------------
const query = (q: string) => adviceRunFromQuery(new URLSearchParams(q), "2026-12-02");
eq(query(""), { clinicId: null, months: adviceMonths("2026-12-02") }, "no query: every clinic, the Cairo day's months");
eq(query("clinicId=abc"), { clinicId: "abc", months: adviceMonths("2026-12-02") }, "one clinic, the Cairo day's months");
eq(query("clinicId=abc&month=2026-10&force=1"), { clinicId: "abc", months: [{ month: "2026-10", force: true, verdict: false }] }, "one clinic, one month, redone");
eq(query("clinicId=abc&month=2026-10"), { clinicId: "abc", months: [{ month: "2026-10", force: false, verdict: false }] }, "one month without force: only if its numbers changed");
ok("error" in query("month=2026-10&force=1"), "a month needs a clinic");
ok("error" in query("clinicId=abc&month=2026-13"), "month 13 is refused");
ok("error" in query("clinicId=abc&month=October"), "a month that is not YYYY-MM is refused");

// --- 12. The clinic pool: at most 3 at once, and one clinic's error stops nobody ----------------------
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let running = 0;
let peak = 0;
const pool = await settleWithLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
  running += 1;
  peak = Math.max(peak, running);
  await sleep(4 * ((x % 3) + 1));
  running -= 1;
  if (x === 4) throw new Error("clinic 4 broke");
  return x * 10;
});
eq(peak, 3, "never more than 3 clinics at once, and 3 when there are enough");
eq(pool.map((s) => s.status), ["fulfilled", "fulfilled", "fulfilled", "rejected", "fulfilled", "fulfilled", "fulfilled"], "a throwing clinic is settled as failed; every other clinic still runs");
eq(pool.flatMap((s) => (s.status === "fulfilled" ? [s.value] : [])), [10, 20, 30, 50, 60, 70], "results keep the clinics' order");
eq(pool[3].status === "rejected" ? (pool[3].reason as Error).message : "", "clinic 4 broke", "the failure keeps its error");
const syncThrow = await settleWithLimit(["a", "b"], 3, (x) => {
  if (x === "a") throw new Error("thrown before any await");
  return Promise.resolve(x);
});
eq(syncThrow.map((s) => s.status), ["rejected", "fulfilled"], "a job that throws straight away is caught too");
running = 0;
peak = 0;
await settleWithLimit([1, 2], 3, async () => { running += 1; peak = Math.max(peak, running); await sleep(2); running -= 1; });
eq(peak, 2, "two clinics: both at once");
eq(await settleWithLimit([], 3, async () => 1), [], "no clinics: nothing to do");

// --- 13. Wiring: the advice is its own cron, the rebuild cron no longer calls it -----------------------
const adviceRoute = readFileSync(join(process.cwd(), "src/app/api/automation/marketing-advice/route.ts"), "utf8");
const rebuildRoute = readFileSync(join(process.cwd(), "src/app/api/automation/marketing-analysis/route.ts"), "utf8");
ok(/const CLINICS_AT_ONCE = 3;/.test(adviceRoute) && /settleWithLimit\(clinicIds, CLINICS_AT_ONCE,/.test(adviceRoute), "the advice cron runs at most 3 clinics at once");
ok(/clinicHasFeature\(clinicId, "marketingText"\)/.test(adviceRoute), "only clinics with the add-on unlocked get advice");
ok(
  /adviceRunFromQuery\(new URL\(request\.url\)\.searchParams, usageDay\(new Date\(now\)\)\)/.test(adviceRoute) &&
    /writeAdvice\(clinicId, month, \{ force, verdict, since, now \}\)/.test(adviceRoute),
  "each clinic gets the Cairo day's one report (or the month asked for), with the week it belongs to",
);
ok(/status: 400/.test(adviceRoute), "a bad ?month= is a 400");
ok(/isCronAuthorized\(request\)/.test(adviceRoute) && /requireSuperAdmin\(request\)/.test(adviceRoute), "cron secret, else a superadmin");
ok(/export const maxDuration = 300;/.test(adviceRoute) && /export const maxDuration = 300;/.test(rebuildRoute), "both marketing crons may run 300 s (Ruling 54)");
ok(!/writeAdvice/.test(rebuildRoute), "the rebuild cron no longer writes advice");
const crons = (JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: Array<{ path: string; schedule: string }> }).crons;
eq(crons.find((c) => c.path === "/api/automation/marketing-analysis")?.schedule, "10 0 * * *", "the rebuild at 00:10 UTC");
eq(crons.find((c) => c.path === "/api/automation/marketing-advice")?.schedule, "40 0 * * *", "the advice job 30 minutes after it, every night: the retries need the other six");

console.log(`marketingAdvice: ${checks} checks passed`);
