/**
 * Marketing analysis, the server's mapping: Firestore documents as production stores them → the plain
 * rows people.ts and analysis.ts read. Pure parts only; no Firestore is touched.
 *
 *   npx tsx tests/marketingAnalysisServer.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isUnlocked } from "../src/lib/featureCatalog";
import { buildMonthAnalysis } from "../src/lib/marketing/analysis";
import type { Clinic } from "../src/types/saas";
import {
  ANALYSIS_COLLECTION,
  adClickIdsOf,
  adSightings,
  analysisDocId,
  appointmentRowFrom,
  chatPhone,
  conversationRowFrom,
  idRange,
  leadRowFrom,
  ledgerRowFrom,
  manualSpendFrom,
  metaSpendFrom,
  monthsEndingAt,
  patientRowFrom,
  spendRowsFrom,
} from "../src/lib/marketing/analysisServer";
import { buildPeople } from "../src/lib/marketing/people";
import { phoneMatchKey } from "../src/lib/patientPhone";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

/** A Firestore Timestamp as the Admin SDK hands it over. */
const ts = (iso: string) => {
  const ms = Date.parse(iso);
  return { seconds: Math.floor(ms / 1000), nanoseconds: 0, toMillis: () => ms };
};
/** Every value, however deep, is defined: Firestore rejects `undefined`. */
function undefinedPaths(v: unknown, path = "$"): string[] {
  if (v === undefined) return [path];
  if (Array.isArray(v)) return v.flatMap((x, i) => undefinedPaths(x, `${path}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => undefinedPaths(x, `${path}.${k}`));
  return [];
}

// --- 1. Leads -------------------------------------------------------------------------------------
const botLead = leadRowFrom("L1", {
  createdAt: ts("2026-11-05T10:00:00Z"),
  phone: "+201001234567",
  source: "Meta ads",
  patientId: null,
  duplicateOfLeadId: null,
  branchId: null,
  stage: "new",
  staffGrade: null,
  aiGrade: "warm",
  questionCount: 1,
  createdBy: "whatsapp_bot",
  meta: { adName: "Implant offer", sourceId: "120210000000123456", ctwaClid: "x", via: "whatsapp_click" },
});
eq(
  botLead,
  {
    id: "L1",
    source: "Meta ads",
    createdAtMs: Date.parse("2026-11-05T10:00:00Z"),
    phone: "+201001234567",
    fromForm: false,
    stage: "new",
    aiGrade: "warm",
    questionCount: 1,
    ad: { id: "120210000000123456", name: "Implant offer" },
  },
  "a bot lead: nulls are absent, the ad comes from meta, only a real grade is kept",
);
eq(undefinedPaths(botLead), [], "a lead row holds no undefined");
eq(leadRowFrom("L2", { source: "Meta ads", patientId: "", duplicateOfLeadId: "", createdBy: "meta-webhook" }).fromForm, true, "a webhook lead is a form lead");
eq(leadRowFrom("L3", { source: "Meta ads", meta: { leadgenId: "99" } }).fromForm, true, "a lead with a leadgen id is a form lead");
eq(leadRowFrom("L4", { source: "Meta ads" }).createdAtMs, null, "no createdAt: null, never a crash");
eq(leadRowFrom("L5", { createdAt: "2026-11-05T10:00:00Z" }).createdAtMs, Date.parse("2026-11-05T10:00:00Z"), "a string createdAt is read");
eq(leadRowFrom("L6", { createdAt: { _seconds: 1_800_000_000, _nanoseconds: 0 } }).createdAtMs, 1_800_000_000_000, "a serialized Timestamp is read");
eq(leadRowFrom("L7", { staffGrade: "HOT", aiGrade: "lukewarm" }).staffGrade, undefined, "a grade that is not hot/warm/cold is dropped");
eq(leadRowFrom("L8", { staffGrade: "cold" }).staffGrade, "cold", "a desk grade is kept");
eq(leadRowFrom("L9", { source: "WhatsApp", meta: { adName: "Implant offer", sourceId: "1" } }).ad, undefined, "a WhatsApp lead keeps its own source, no ad");
eq(leadRowFrom("L10", { source: "Meta ads", meta: { sourceId: "120210000000654321" } }).ad, { id: "120210000000654321", name: "Ad …654321" }, "an ad with only an id is named by its last digits");
eq(leadRowFrom("L11", { patientId: "P1", duplicateOfLeadId: "L1", branchId: "b1", isReturningPatient: true }), {
  id: "L11", source: "", createdAtMs: null, phone: "", fromForm: false, patientId: "P1", duplicateOfLeadId: "L1", branchId: "b1", isReturningPatient: true,
}, "filled links are kept");

// --- 2. Patients ----------------------------------------------------------------------------------
eq(adClickIdsOf({ sourceId: "A1", clicks: [{ sourceId: "A1" }, { sourceId: "A2", ctwaClid: "c" }, { ctwaClid: "only" }, null, { sourceId: "" }] }), ["A1", "A2"], "ad click ids: top-level and clicks, once each, no blanks");
eq(adClickIdsOf(undefined), [], "no attribution: no clicks");
const patient = patientRowFrom("P1", {
  name: "Mariam",
  phone: 201001234567,
  createdAt: ts("2026-11-06T09:00:00Z"),
  referral: "",
  source: "whatsapp_bot",
  referralAd: { id: "120210000000123456", name: "" },
  adAttribution: { sourceId: "120210000000123456", clicks: [{ sourceId: "120210000000123456" }] },
  branchId: "",
});
eq(
  patient,
  {
    id: "P1",
    name: "Mariam",
    phone: "201001234567",
    createdAtMs: Date.parse("2026-11-06T09:00:00Z"),
    adClickIds: ["120210000000123456"],
    source: "whatsapp_bot",
    referralAd: { id: "120210000000123456", name: "Ad …123456" },
  },
  "a patient: a number phone becomes text, an empty referral and branch are absent, an id-only ad gets a name",
);
eq(patientRowFrom("P2", { referralAd: { id: "", name: "  " } }).referralAd, undefined, "a blank referralAd is absent");
eq(patientRowFrom("P3", { referralAd: { name: "Braces", campaignName: "Nov" } }).referralAd, { name: "Braces", campaignName: "Nov" }, "a named ad keeps its campaign");
eq(patientRowFrom("P4", { createdAt: { weird: true } }).createdAtMs, null, "an unreadable createdAt is null");

// --- 3. Appointments and ledger: dates stay "YYYY-MM-DD" strings ----------------------------------
eq(appointmentRowFrom({ patientId: "P1", date: "2026-11-07", status: "Checked In" }), { patientId: "P1", date: "2026-11-07", status: "Checked In" }, "an appointment");
eq(appointmentRowFrom({ patientId: "P1", date: ts("2026-11-07T08:00:00Z"), status: "Confirmed" }), null, "a Timestamp date is no day: dropped, never compared as a day");
eq(appointmentRowFrom({ patientId: "", date: "2026-11-07" }), null, "no patient: dropped");
eq(appointmentRowFrom({ patientId: "P1", date: "2026-11-07T10:30", status: null }), { patientId: "P1", date: "2026-11-07", status: "" }, "a date-time is cut to its day");
eq(ledgerRowFrom({ type: "expense", date: "2026-11-07", cost: 300 }), null, "an expense with no patient is no one's money");
eq(ledgerRowFrom({ patientId: "P1", type: "payment", date: "2026-11-07", paid: 500, amount: 500, status: "" }), { patientId: "P1", type: "payment", date: "2026-11-07", paid: 500, amount: 500 }, "a payment keeps its money fields");
eq(ledgerRowFrom({ patientId: "P1", type: "payment", date: "2026-11-07", paid: 500, status: "deleted" })?.status, "deleted", "a status is kept so deleted rows are skipped");
eq(ledgerRowFrom({ patientId: "P1", type: "payment", date: ts("2026-11-07T08:00:00Z"), paid: 500 }), null, "a Timestamp date is dropped");

// --- 4. Chats, spend, months ------------------------------------------------------------------------
// A chat's doc id is phoneMatchKey(address), the last 9 digits. A 010 number's key starts with 0,
// which phoneMatchKey would strip a second time: the key must still meet the lead's phone.
eq(phoneMatchKey(chatPhone("012345678", {})), phoneMatchKey("+201012345678"), "a key starting with 0 still meets its phone");
eq(phoneMatchKey(chatPhone("123456789", {})), phoneMatchKey("01123456789"), "a key starting with 1 meets its phone");
eq(phoneMatchKey("012345678") === phoneMatchKey("+201012345678"), false, "(why: the raw key would not)");
eq(chatPhone("lid_123456789012345", { claimedPhone: "01012345678", phone: "123456789012345@lid" }), "01012345678", "a hidden-number chat is the number the patient typed");
eq(chatPhone("lid_123456789012345", { phone: "123456789012345@lid" }), "", "a hidden-number chat with no typed number joins nobody");
eq(chatPhone("uid_EG_abc", {}), "", "a Meta user id is not a phone");
eq(conversationRowFrom("123456789", { ad: { sourceId: "A1", headline: "Implant" }, adTypedAt: 1_800_000_000_000, outcome: "booked" }), { key: "123456789", adId: "A1", adTypedAt: 1_800_000_000_000, outcome: "booked" }, "a chat");
eq(conversationRowFrom("123456789", { ad: null, adTypedAt: "soon", outcome: "" }), { key: "123456789" }, "a chat with nothing readable is just its phone");
eq(
  spendRowsFrom({ day: "2026-11-05", currency: "USD", ads: [
    { adId: "A1", adName: "Implant", campaignId: "C1", campaignName: "Nov", spend: 12.5 },
    { adId: "", adName: "", spend: 3 },
    { adId: "A2", spend: "4.25", day: "2026-11-04" },
    "junk",
  ] }),
  [
    { day: "2026-11-05", adId: "A1", adName: "Implant", campaignId: "C1", campaignName: "Nov", spend: 12.5 },
    { day: "2026-11-04", adId: "A2", adName: "", campaignId: "", campaignName: "", spend: 4.25 },
  ],
  "a spend day: rows with no ad dropped, a row's own day wins",
);
eq(spendRowsFrom({ day: "2026-11-05" }), [], "a spend day with no ads");
eq(manualSpendFrom({ byChannel: { "Meta ads": 5000, Google: "300", Flyers: -1, "": 9, "Walk-in": 0 } }), { "Meta ads": 5000, "Walk-in": 0 }, "typed spend: real non-negative numbers only");
eq(manualSpendFrom({}), {}, "no byChannel");

// Ruling 56: Meta spend days count only while the clinic has an enabled ad account.
{
  const days = [
    { day: "2026-11-05", currency: "USD", ads: [{ adId: "A1", adName: "Implant", campaignId: "C1", campaignName: "Nov", spend: 10 }] },
    { day: "2026-11-06", currency: "USD", ads: [{ adId: "A1", adName: "Implant", campaignId: "C1", campaignName: "Nov", spend: 20 }] },
  ];
  const off = { spend: [], account: null, metaConnected: false };
  eq(metaSpendFrom([], days), off, "never connected: stored days are not used");
  eq(metaSpendFrom([{ clinicId: "c1", currency: "USD", enabled: false }], days), off, "disconnected: the old days never show, and no account currency");
  eq(metaSpendFrom([{ currency: "USD" }], days), off, "an account doc without enabled: true is not connected");
  const on = metaSpendFrom([{ currency: "USD", enabled: false }, { currency: "EGP", enabled: true }], days);
  eq(on.metaConnected, true, "an enabled account: connected");
  eq(on.spend.map((r) => r.spend), [10, 20], "an enabled account: its days are read");
  eq(on.account, "EGP", "the enabled account's currency");
  eq(metaSpendFrom([{ enabled: true }], days).account, "USD", "an enabled account with no currency: the newest day's");
  eq(metaSpendFrom([{ enabled: true }], []).account, null, "no currency anywhere: none");
  const serverSource = readFileSync(join(process.cwd(), "src/lib/marketing/analysisServer.ts"), "utf8");
  const loader = serverSource.slice(serverSource.indexOf("export async function loadAnalysisInput"));
  ok(
    /accountsRead\.then\(\(a\) =>\s*a\.docs\.some\(\(doc\) => accountEnabled\(doc\.data\(\)\)\)\s*\?\s*db\.collection\(META_AD_SPEND_COLLECTION\)/.test(loader),
    "the loader reads the spend days only when an account is enabled",
  );
  ok(/const meta = metaSpendFrom\(/.test(loader) && !/spendRowsFrom\(/.test(loader), "and makes the Meta side through metaSpendFrom only");

  // Typed-in spend still counts once the account is gone.
  const disconnected = metaSpendFrom([{ currency: "USD", enabled: false }], days);
  const nov = buildMonthAnalysis({
    people: [],
    month: "2026-11",
    spend: disconnected.spend,
    manualSpend: { "Meta ads": 800 },
    currency: { account: disconnected.account, rate: null },
    metaConnected: disconnected.metaConnected,
    now: 1,
  });
  eq(nov.all.totals.spend, 800, "disconnected: the typed Meta figure is the month's spend, not the stale $30");
}
eq(monthsEndingAt("2026-11", 12), ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"], "twelve months, oldest first, across the year");
eq(monthsEndingAt("2026-01", 2), ["2025-12", "2026-01"], "January looks back into December");
eq(monthsEndingAt("2026-11", 0), ["2026-11"], "at least the month itself");
eq(analysisDocId("clinicA", "2026-11"), "clinicA__2026-11", "doc id");
// The Meta spend days of one clinic, by document id: its days from `from` on, nobody else's.
const [low, high] = idRange("clinicA__", "2026-01-01");
const inRange = (id: string) => id >= low && id <= high;
eq(high, `clinicA__${String.fromCharCode(0xf8ff)}`, "the range closes on U+F8FF");
eq(["clinicA__2026-01-01", "clinicA__2026-11-30"].map(inRange), [true, true], "the clinic's days from the first one on are in");
eq(["clinicA__2025-12-31", "clinicAB__2026-11-30", "clinicB__2026-11-30", "clinic__2026-11-30"].map(inRange), [false, false, false, false], "an older day and other clinics are out");
eq(["spend-2026-01", "spend-2026-11", "spend-2025-12", "voice"].map((id) => { const [l, h] = idRange("spend-", "2026-01"); return id >= l && id <= h; }), [true, true, false, false], "typed spend months from the first one on; other settings docs are out");
eq(ANALYSIS_COLLECTION, "marketing_analysis", "collection");

// --- 5. Ads seen: the lead's Cairo day, the chat's adAt day -----------------------------------------
eq(
  adSightings(
    [
      { createdAt: ts("2026-11-30T22:30:00Z"), source: "Meta ads", meta: { adName: "Implant", sourceId: "A1" } },
      { createdAt: ts("2026-11-20T10:00:00Z"), source: "WhatsApp", meta: { adName: "Implant", sourceId: "A1" } },
      { source: "Meta ads", meta: { adName: "No date" } },
    ],
    [
      { ad: { sourceId: "A2", headline: "Braces" }, adAt: Date.parse("2026-11-10T10:00:00Z") },
      { ad: { sourceId: "", headline: "" }, adAt: Date.parse("2026-11-10T10:00:00Z") },
      { ad: { sourceId: "A3" } },
    ],
  ),
  [
    { id: "A1", name: "Implant", day: "2026-12-01" },
    { id: "A2", name: "Braces", day: "2026-11-10" },
  ],
  "a lead at 00:30 Cairo is the next day; a WhatsApp lead, a dateless lead and an empty chat ad are not sightings",
);

// --- 6. Production-shaped documents all the way to a month summary ----------------------------------
const input = {
  leads: [
    botLead,
    leadRowFrom("L20", { createdAt: ts("2026-11-08T10:00:00Z"), phone: "01009998887", source: "WhatsApp", questionCount: 2, createdBy: "whatsapp_bot", patientId: null }),
  ],
  patients: [
    patientRowFrom("P1", { name: "Mariam", phone: "01001234567", createdAt: ts("2026-11-05T12:00:00Z"), source: "whatsapp_bot", referral: "Meta ads", referralAd: { id: "120210000000123456", name: "Implant offer" } }),
    patientRowFrom("P9", { name: "Walk", phone: "01005550000", createdAt: ts("2026-11-09T12:00:00Z"), referral: "Walk-in", branchId: "b1" }),
  ],
  appointments: [
    { patientId: "P1", date: "2026-11-07", status: "Checking Out" },
    { patientId: "P1", date: ts("2026-11-08T08:00:00Z"), status: "Confirmed" },
  ].map(appointmentRowFrom).filter((r) => r !== null),
  ledger: [
    { patientId: "P1", type: "procedure", date: "2026-11-07", amount: 4000, paid: 1500 },
    { patientId: "P1", type: "payment", date: "2026-11-07", paid: 1500 },
    { patientId: "P9", type: "payment", date: "2026-11-09", amount: 200 },
    { type: "expense", date: "2026-11-09", cost: 50 },
  ].map(ledgerRowFrom).filter((r) => r !== null),
  // Doc ids as production stores them: phoneMatchKey of the address, so both start with 0.
  conversations: [
    conversationRowFrom(phoneMatchKey("+201001234567"), { ad: { sourceId: "120210000000123456" }, adTypedAt: Date.parse("2026-11-05T10:01:00Z"), outcome: "booked" }),
    conversationRowFrom(phoneMatchKey("01009998887"), { outcome: "booked" }),
  ],
};
const people = buildPeople(input);
const month = buildMonthAnalysis({ people, month: "2026-11", spend: [], manualSpend: {}, currency: { account: null, rate: null }, metaConnected: false, now: 1 });
eq(month.all.totals.people, 3, "the ad lead, the WhatsApp lead and the walk-in are three people");
eq(month.all.totals.came, 2, "the ad patient and the walk-in came");
eq(month.all.sources.find((s) => s.source === "WhatsApp")?.ladder.booked, 1, "the WhatsApp lead booked in the chat (its key starts with 0) and nowhere else");
eq(month.all.totals.money, 1700, "money is the payment rows only: the procedure's paid is not counted twice");
eq(month.branches.b1?.totals.people, 1, "the walk-in is in their branch");
const adLine = month.all.sources.find((s) => s.source === "Meta ads")?.campaigns[0]?.ads[0];
eq(adLine?.adId, "120210000000123456", "the ad line is keyed by the Meta id");
eq(adLine?.patients.map((p) => p.patientId), ["P1"], "the ad brought Mariam");
eq(undefinedPaths(month), [], "the summary that will be stored holds no undefined");
ok(JSON.stringify(month).length > 0, "the summary serialises");

// --- 7. The cron's gate is the page's gate ------------------------------------------------------------
// clinicHasFeature reads the clinic doc, so the route's call is pinned by its source; the rule it
// applies (isUnlocked: the clinic's own switch, else its plan's default) is checked on its own.
const cron = readFileSync(join(process.cwd(), "src/app/api/automation/marketing-analysis/route.ts"), "utf8");
ok(cron.includes('clinicHasFeature(clinicId, "marketingText")'), "the cron asks clinicHasFeature, like the page and the API");
ok(!/features\??\.marketingText/.test(cron), "the cron does not read the raw switch");
const clinicOf = (tier: Clinic["subscriptionTier"], features?: Partial<Clinic["features"]>): Clinic =>
  ({ id: "c", name: "c", ownerId: "o", subscriptionTier: tier, expiresAt: null, status: "Active", createdAt: null, features }) as Clinic;
eq(isUnlocked(clinicOf("Free Trial"), "marketingText"), true, "a trial clinic with no switch sees the page, so it gets the analysis");
eq(isUnlocked(clinicOf("Free Trial", { marketingText: false }), "marketingText"), false, "switched off: no analysis");
eq(isUnlocked(clinicOf("Premium", { marketingText: true }), "marketingText"), true, "switched on: analysis");

console.log(`marketingAnalysisServer: ${checks} checks passed`);
