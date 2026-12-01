/**
 * Marketing analysis, the month summary: people grouped source → campaign → ad, with ad spend and a
 * slice per branch. Pure, no Firestore.
 *
 *   npx tsx tests/marketingAnalysis.test.mts
 */
import assert from "node:assert/strict";
import type { Ladder, MonthAnalysis, Person, Slice, SpendRow } from "../src/lib/marketing/analysisTypes";
import { UNKNOWN_AD_KEY, UNKNOWN_AD_NAME, buildMonthAnalysis, costPer, emptySlice, returnOn } from "../src/lib/marketing/analysis";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

type Args = Parameters<typeof buildMonthAnalysis>[0];
const base: Args = {
  people: [],
  month: "2026-11",
  spend: [],
  manualSpend: {},
  currency: { account: "EGP", rate: null },
  metaConnected: false,
  now: 1_764_000_000_000,
};
const build = (over: Partial<Args>): MonthAnalysis => buildMonthAnalysis({ ...base, ...over });

let n = 0;
/** A new walk-in on 5 Nov who talked back and did nothing else, unless told otherwise. */
function person(over: Partial<Person> = {}): Person {
  n += 1;
  const day = over.day ?? "2026-11-05";
  return {
    key: `p${n}`,
    arrivedMs: Date.parse(`${day}T10:00:00Z`) + n,
    month: day.slice(0, 7),
    day,
    source: "Walk-in",
    returning: false,
    talkedBack: true,
    booked: false,
    came: false,
    paid: false,
    money: 0,
    ...over,
  };
}
const paying = (money: number, over: Partial<Person> = {}): Person =>
  person({ booked: true, came: true, paid: money > 0, money, ...over });
const row = (over: Partial<SpendRow>): SpendRow => ({
  day: "2026-11-03", adId: "A1", adName: "Ad one", campaignId: "C1", campaignName: "Summer", spend: 0, ...over,
});
const zero = (spend: number | null = null): Ladder => ({
  people: 0, talkedBack: 0, hot: 0, warm: 0, cold: 0, booked: 0, came: 0, paid: 0, money: 0, spend,
});
const source = (s: Slice, name: string) => s.sources.find((x) => x.source === name);
const adLine = (s: Slice, key: string) =>
  s.sources.flatMap((x) => x.campaigns).flatMap((c) => c.ads).find((a) => a.key === key);
/** Every ladder in a slice: totals, returning, each source, campaign and ad. */
const ladders = (s: Slice): Ladder[] => [
  s.totals,
  s.returning,
  ...s.sources.map((x) => x.ladder),
  ...s.sources.flatMap((x) => x.campaigns).map((c) => c.ladder),
  ...s.sources.flatMap((x) => x.campaigns).flatMap((c) => c.ads).map((a) => a.ladder),
];
const goesDown = (l: Ladder): boolean =>
  l.people >= l.talkedBack && l.talkedBack >= l.booked && l.booked >= l.came && l.came >= l.paid;
/** Every value in the tree, so a test can prove none is undefined (Firestore rejects undefined). */
function hasUndefined(v: unknown): boolean {
  if (v === undefined) return true;
  if (Array.isArray(v)) return v.some(hasUndefined);
  if (v && typeof v === "object") return Object.values(v).some(hasUndefined);
  return false;
}

// --- 1. A clinic or month with no data is a zero summary, never an error (Review Focus 5) --------
{
  const a = build({});
  eq(a.month, "2026-11", "the month is kept");
  eq(a.builtAt, base.now, "built at the time given");
  eq(a.all.totals, zero(), "no people: every step zero, spend unknown");
  eq(a.all.returning, zero(), "no returning people either");
  eq(a.all.sources, [], "no sources");
  eq(a.all.newPatients, 0, "no new patients");
  eq(a.all.unknownSource, 0, "nobody without a source");
  eq(a.branches, {}, "no branches");
  eq(a.currency, { account: "EGP", rate: null }, "currency is kept");
  eq(a.metaConnected, false, "Meta not connected is kept");
  ok(!hasUndefined(a), "an empty summary has no undefined value");
  eq(a.all, emptySlice(), "an empty month is the empty slice");
  eq(
    emptySlice(),
    { totals: zero(), returning: zero(), sources: [], newPatients: 0, unknownSource: 0 },
    "the empty slice: every count zero, spend unknown, no sources",
  );
  const mutated = emptySlice();
  mutated.totals.people = 9;
  mutated.sources.push({ source: "x", ladder: zero(), campaigns: [] });
  eq(emptySlice().totals.people, 0, "each empty slice is a fresh object (a caller changing one changes no other)");
  eq(emptySlice().sources, [], "with its own sources list");
  const connected = build({ metaConnected: true, currency: { account: null, rate: null } });
  eq(connected.all.totals.spend, null, "Meta connected with no rows this month: spend unknown, not zero");
  eq(connected.currency, { account: null, rate: null }, "no account currency yet");
}

// --- 2. Cost per head and return -------------------------------------------------------------------
eq(costPer(1000, 0), null, "nobody to divide by: no cost per head");
eq(costPer(1000, 4), 250, "1000 over 4 people");
eq(costPer(null, 4), null, "unknown spend: no cost per head");
eq(costPer(1000, 3), 333.33, "rounded to 2 decimals");
eq(returnOn(5000, 1000), 5, "5000 back on 1000 spent is 5");
eq(returnOn(5000, 0), null, "nothing spent: no return figure");
eq(returnOn(5000, null), null, "unknown spend: no return figure");
eq(returnOn(1000, 3000), 0.33, "a return under 1, rounded");

// --- 3. The ladder is cumulative and adds the money -------------------------------------------------
{
  const a = build({
    people: [
      person({ talkedBack: false }),
      person({ grade: "hot", booked: true }),
      person({ grade: "warm", booked: true, came: true }),
      paying(1500, { grade: "hot" }),
      paying(250.5, { grade: "cold" }),
    ],
  });
  const t = a.all.totals;
  eq(
    { ...t },
    { people: 5, talkedBack: 4, hot: 2, warm: 1, cold: 1, booked: 4, came: 3, paid: 2, money: 1750.5, spend: null },
    "five walk-ins counted step by step",
  );
  eq(a.all.sources.length, 1, "one source");
  eq(source(a.all, "Walk-in")?.ladder, t, "the source's ladder is the whole month's");
  eq(source(a.all, "Walk-in")?.campaigns, [], "a source with no ads has no campaigns");
}
{
  // A walk-in who paid with no appointment and no chat reached every step before paying.
  const a = build({ people: [person({ talkedBack: false, booked: false, came: true, paid: true, money: 300 })] });
  eq(
    [a.all.totals.talkedBack, a.all.totals.booked, a.all.totals.came, a.all.totals.paid],
    [1, 1, 1, 1],
    "paid counts as came, booked and talked back",
  );
  const onlyCame = build({ people: [person({ talkedBack: false, came: true })] });
  eq([onlyCame.all.totals.talkedBack, onlyCame.all.totals.booked, onlyCame.all.totals.came, onlyCame.all.totals.paid], [1, 1, 1, 0], "came counts as booked and talked back, not paid");
  const onlyBooked = build({ people: [person({ talkedBack: false, booked: true, grade: "cold" })] });
  eq([onlyBooked.all.totals.talkedBack, onlyBooked.all.totals.booked, onlyBooked.all.totals.cold], [1, 1, 1], "booked counts as talked back; the grade is unchanged");
}
{
  // Any mix of flags, at every level and in every branch: the ladder only goes down.
  const flags = [false, true];
  const people: Person[] = [];
  for (const talkedBack of flags) for (const booked of flags) for (const came of flags) for (const paid of flags) {
    people.push(person({
      talkedBack, booked, came, paid, money: paid ? 100 : 0,
      source: came ? "Meta ads" : "Walk-in",
      ...(came ? { ad: { id: booked ? "A1" : "A2", name: "x" } } : {}),
      branchId: paid ? "b1" : "b2",
      returning: talkedBack && !booked && paid,
    }));
  }
  const a = build({ people, spend: [row({ spend: 10 })] });
  const all = [a.all, ...Object.values(a.branches)].flatMap(ladders);
  ok(all.length > 12 && all.every(goesDown), "people ≥ talked back ≥ booked ≥ came ≥ paid on every ladder");
}

// --- 4. Only this month's people and spend rows count -----------------------------------------------
{
  const a = build({
    people: [paying(100), paying(900, { day: "2026-10-31" }), paying(700, { day: "2026-12-01" })],
    spend: [row({ day: "2026-10-30", spend: 50 }), row({ day: "2026-12-01", spend: 60 })],
    metaConnected: true,
  });
  eq(a.all.totals.people, 1, "people of other months are not counted");
  eq(a.all.totals.money, 100, "nor their money");
  eq(a.all.totals.spend, null, "spend rows of other months are not counted");
  eq(source(a.all, "Meta ads"), undefined, "an ad that spent only in other months has no line");
}

// --- 5. Two ads in one campaign roll up ------------------------------------------------------------
{
  const ad1 = { id: "A1", name: "Headline one" };
  const ad2 = { id: "A2", name: "Headline two" };
  const a = build({
    people: [
      paying(1000, { source: "Meta ads", ad: ad1, day: "2026-11-04", patientId: "P1", patientName: "Mariam" }),
      person({ source: "Meta ads", ad: ad1, day: "2026-11-06" }),
      paying(3000, { source: "Meta ads", ad: ad2, day: "2026-11-08", patientId: "P2", patientName: "Omar" }),
    ],
    spend: [
      row({ day: "2026-11-03", adId: "A1", adName: "Ad one", spend: 100 }),
      row({ day: "2026-11-05", adId: "A1", adName: "Ad one", spend: 200 }),
      row({ day: "2026-11-07", adId: "A2", adName: "Ad two", spend: 200 }),
    ],
    metaConnected: true,
  });
  const meta = source(a.all, "Meta ads");
  ok(meta, "Meta ads is a source");
  eq(meta?.campaigns.length, 1, "both ads sit in one campaign");
  const c = meta!.campaigns[0];
  eq({ key: c.key, name: c.name }, { key: "C1", name: "Summer" }, "the campaign comes from the spend rows");
  eq([c.ladder.people, c.ladder.paid, c.ladder.money, c.ladder.spend], [3, 2, 4000, 500], "the campaign adds up its ads");
  eq(c.ads.map((x) => x.key), ["A2", "A1"], "the ad with more money first");
  const a1 = c.ads[1];
  eq(a1.adId, "A1", "the ad id is kept");
  eq(a1.name, "Ad one", "the ad's name in Ads Manager beats the chat headline");
  eq(a1.firstSeen, "2026-11-03", "first seen = its first spend day, before its first person");
  eq([a1.ladder.people, a1.ladder.money, a1.ladder.spend], [2, 1000, 300], "the ad's own ladder and spend");
  eq(a1.patients, [{ patientId: "P1", name: "Mariam", arrived: "2026-11-04", money: 1000, step: "paid" }], "only the one who booked is listed");
  eq(c.ads[0].firstSeen, "2026-11-07", "A2 first spent on the 7th");
  eq(meta!.ladder.spend, 500, "the source's spend is every Meta row");
  eq(a.all.totals.spend, 500, "and so is the month's");
  eq(costPer(c.ladder.spend, c.ladder.paid), 250, "cost per paying patient for the campaign");
  ok(!hasUndefined(a), "a full summary has no undefined value");
}

// --- 6. Campaign without Meta: the lead's campaign name, else the ad's own name -------------------
{
  const a = build({
    people: [
      person({ source: "Meta ads", ad: { id: "A7", name: "Eid offer", campaignName: "Eid" } }),
      person({ source: "Meta ads", ad: { id: "A8", name: "Whitening" } }),
      person({ source: "Meta ads", ad: { name: "Braces" } }),
      person({ source: "Meta ads", ad: { id: "120211234567", name: "" } }),
    ],
  });
  const meta = source(a.all, "Meta ads")!;
  const names = Object.fromEntries(meta.campaigns.map((c) => [c.name, c.ads.map((x) => x.key)]));
  eq(names["Eid"], ["A7"], "the lead's own campaign name");
  eq(names["Whitening"], ["A8"], "no campaign known: the ad's name is the campaign");
  eq(names["Braces"], ["name:Braces"], "an ad known only by name is keyed by its name");
  eq(adLine(a.all, "name:Braces")?.adId, undefined, "and has no ad id");
  ok(!("adId" in adLine(a.all, "name:Braces")!), "the ad id is left out, not set to undefined");
  eq(adLine(a.all, "120211234567")?.name, "Ad …234567", "an ad with no headline is never a blank row (Review Focus 4)");
  eq(meta.campaigns.find((c) => c.ads[0].key === "A7")?.key, "name:Eid", "a campaign known only by name is keyed by it");
  eq(meta.ladder.spend, null, "no Meta and nothing typed: spend unknown");
}
{
  // "Meta ads" people whose ad is not known sit under an "unknown" campaign and ad.
  const a = build({
    people: [
      paying(600, { source: "Meta ads", patientId: "P1", patientName: "Hand-picked", day: "2026-11-07" }),
      person({ source: "Meta ads", day: "2026-11-10" }),
      person({ source: "Meta ads", ad: { id: "A1", name: "Ad one" } }),
      person({ source: "Walk-in" }),
    ],
    spend: [row({ spend: 100 })],
    metaConnected: true,
  });
  const meta = source(a.all, "Meta ads")!;
  eq(meta.ladder.people, 3, "the source counts everyone who came from Meta ads");
  eq(meta.campaigns.reduce((sum, c) => sum + c.ladder.people, 0), meta.ladder.people, "its campaigns add up to the source");
  eq(meta.campaigns.reduce((sum, c) => sum + c.ladder.money, 0), meta.ladder.money, "money too");
  const unknownCampaign = meta.campaigns.find((c) => c.key === UNKNOWN_AD_KEY);
  eq([UNKNOWN_AD_KEY, UNKNOWN_AD_NAME], ["unknown", "Ad not known"], "the stored key and English name");
  eq([unknownCampaign?.name, unknownCampaign?.ads.map((x) => x.key)], ["Ad not known", ["unknown"]], "one 'Ad not known' campaign holding one 'unknown' ad");
  const unknownAd = adLine(a.all, UNKNOWN_AD_KEY)!;
  eq(unknownAd.name, "Ad not known", "the ad line has the same name");
  ok(!("adId" in unknownAd), "and no ad id");
  eq([unknownAd.ladder.people, unknownAd.ladder.money, unknownAd.ladder.spend], [2, 600, null], "its people and money; its spend is not known");
  eq(unknownAd.firstSeen, "2026-11-07", "first seen on its first person's day");
  eq(unknownAd.patients.map((p) => p.patientId), ["P1"], "its patients are listed like any ad's");
  eq(unknownCampaign?.ladder.spend, null, "the unknown campaign has no spend");
  eq(meta.ladder.spend, 100, "the source keeps every Meta row");
  eq(source(a.all, "Walk-in")?.campaigns, [], "other sources still have no campaigns");
  ok(!hasUndefined(a), "no undefined value with an unknown ad");
  const branch = build({ people: [person({ source: "Meta ads", branchId: "b1" })] });
  eq(adLine(branch.branches.b1, UNKNOWN_AD_KEY)?.ladder.people, 1, "the unknown ad is in a branch too");
}

{
  // A lead's ad that spent nothing this month joins its campaign by the campaign's name.
  const a = build({
    people: [person({ source: "Meta ads", ad: { id: "A5", name: "Late lead", campaignName: "Summer" } })],
    spend: [row({ adId: "A1", spend: 100 })],
    metaConnected: true,
  });
  const meta = source(a.all, "Meta ads")!;
  eq(meta.campaigns.map((c) => [c.key, c.ads.map((x) => x.key).sort()]), [["C1", ["A1", "A5"]]], "one campaign line, not two named Summer");
  eq(adLine(a.all, "A5")?.ladder.spend, null, "the ad with no rows has no known spend");
  eq(meta.campaigns[0].ladder.spend, 100, "the campaign has the spend that is known");
}

// --- 7. An ad that spent but brought nobody still has a line ---------------------------------------
{
  const a = build({
    people: [person({ source: "Meta ads", ad: { id: "A1", name: "Ad one" } })],
    spend: [row({ adId: "A1", spend: 100 }), row({ day: "2026-11-09", adId: "A9", adName: "Quiet ad", campaignId: "C2", campaignName: "Autumn", spend: 400 })],
    metaConnected: true,
  });
  const quiet = adLine(a.all, "A9");
  ok(quiet, "the spend-only ad has a line");
  eq(quiet?.ladder.people, 0, "nobody came from it");
  eq(quiet?.ladder.spend, 400, "but its money was spent");
  eq(quiet?.patients, [], "no patients under it");
  eq(quiet?.firstSeen, "2026-11-09", "first seen on its spend day");
  eq(source(a.all, "Meta ads")?.campaigns.map((c) => c.name), ["Summer", "Autumn"], "its campaign is listed too, after the one with people");
  eq(source(a.all, "Meta ads")?.ladder.spend, 500, "the source spend counts it");
  const noId = build({ spend: [row({ adId: "", adName: "Mystery", spend: 30 })], metaConnected: true });
  ok(adLine(noId.all, "name:Mystery") && !("adId" in adLine(noId.all, "name:Mystery")!), "a row with no ad id is keyed by its name, with no ad id");
  const onlySpend = build({ spend: [row({ spend: 75 })], metaConnected: true });
  eq(onlySpend.all.sources.map((s) => s.source), ["Meta ads"], "a month with spend and no people still shows the ads");
  eq(onlySpend.all.totals.people, 0, "with nobody counted");
  eq(onlySpend.all.totals.spend, 75, "and the money spent");
}

// --- 8. Currency: the ad account's currency becomes EGP at the rate ---------------------------------
{
  const ad = { id: "A1", name: "Ad one" };
  const usd = build({
    people: [person({ source: "Meta ads", ad })],
    spend: [row({ spend: 60 }), row({ day: "2026-11-04", spend: 40 })],
    currency: { account: "USD", rate: 50 },
    metaConnected: true,
  });
  eq(adLine(usd.all, "A1")?.ladder.spend, 5000, "USD 100 at 50 is EGP 5000 on the ad");
  eq(source(usd.all, "Meta ads")?.ladder.spend, 5000, "on the source");
  eq(usd.all.totals.spend, 5000, "and on the month");
  eq(usd.currency, { account: "USD", rate: 50 }, "the rate is kept");

  const noRate = build({
    people: [person({ source: "Meta ads", ad })],
    spend: [row({ spend: 60 }), row({ day: "2026-11-04", spend: 40 })],
    currency: { account: "USD", rate: null },
    metaConnected: true,
  });
  eq(noRate.all.totals.spend, 100, "no rate yet: the USD amount stays as it is (the page warns)");
  eq(noRate.currency.rate, null, "and the rate stays unknown");
  eq(build({ currency: { account: "USD", rate: Number.NaN } }).currency.rate, null, "an unreadable rate is no rate");

  const manual = build({ manualSpend: { Google: 300 }, currency: { account: "USD", rate: 50 } });
  eq(source(manual.all, "Google")?.ladder.spend, 300, "hand-typed spend is already EGP: never converted");

  const egp = build({ spend: [row({ spend: 100 })], currency: { account: "EGP", rate: 50 }, metaConnected: true });
  eq(egp.all.totals.spend, 100, "an EGP account is never converted");
}

// --- 9. Hand-typed spend: per source; Meta's own figures win -------------------------------------
{
  const people = [
    person({ source: "Meta ads", ad: { id: "A1", name: "Ad one" } }),
    paying(2000, { source: "Google" }),
  ];
  const connected = build({
    people,
    spend: [row({ spend: 100 })],
    manualSpend: { "Meta ads": 9999, Google: 500 },
    metaConnected: true,
  });
  eq(source(connected.all, "Meta ads")?.ladder.spend, 100, "Meta connected: the typed Meta figure is ignored");
  eq(source(connected.all, "Google")?.ladder.spend, 500, "but the typed Google figure is kept");
  eq(connected.all.totals.spend, 600, "the month's spend adds both");
  eq(returnOn(source(connected.all, "Google")!.ladder.money, source(connected.all, "Google")!.ladder.spend), 4, "Google returned 4×");

  const connectedNoRows = build({ people, manualSpend: { "Meta ads": 9999 }, metaConnected: true });
  eq(source(connectedNoRows.all, "Meta ads")?.ladder.spend, 9999, "Meta connected, no rows this month (before the connection): the typed figure");
  eq(connectedNoRows.all.totals.spend, 9999, "and the month counts it");
  eq(adLine(connectedNoRows.all, "A1")?.ladder.spend, null, "it is the source's figure, not one ad's");
  const otherMonthRows = build({ people, spend: [row({ day: "2026-12-02", spend: 50 })], manualSpend: { "Meta ads": 9999 }, metaConnected: true });
  eq(source(otherMonthRows.all, "Meta ads")?.ladder.spend, 9999, "rows of another month do not hide this month's typed figure");

  const notConnected = build({ people, manualSpend: { "Meta ads": 800, Google: 500 } });
  eq(source(notConnected.all, "Meta ads")?.ladder.spend, 800, "Meta not connected: the typed Meta figure is the spend");
  eq(adLine(notConnected.all, "A1")?.ladder.spend, null, "the typed figure is for the source, not for one ad");
  eq(notConnected.all.totals.spend, 1300, "the month adds them");

  const tiktok = build({ people, manualSpend: { TikTok: 250, Instagram: 0, Snap: Number.NaN } });
  eq(source(tiktok.all, "TikTok")?.ladder.people, 0, "a source with spend and nobody still shows");
  eq(source(tiktok.all, "TikTok")?.ladder.spend, 250, "with its spend");
  eq(source(tiktok.all, "Instagram"), undefined, "a source with zero spend and nobody has no line");
  eq(source(tiktok.all, "Snap"), undefined, "an unreadable figure is ignored");
  eq(tiktok.all.totals.spend, 250, "the month counts the readable figures (0 + 250)");
  eq(source(tiktok.all, "Walk-in"), undefined, "nothing invented for sources nobody used");

  const legacy = build({ people: [person({ source: "Meta ads", ad: { id: "A1", name: "x" } })], manualSpend: { "Meta / Facebook": 700 } });
  eq(source(legacy.all, "Meta ads")?.ladder.spend, 700, "an old 'Meta / Facebook' figure is the Meta ads spend");
}

// --- 10. Returning people stay on their own line --------------------------------------------------
{
  const ad = { id: "A1", name: "Ad one" };
  const a = build({
    people: [
      paying(1000, { source: "Meta ads", ad, patientId: "P1", patientName: "New one" }),
      paying(5000, { source: "Meta ads", ad, patientId: "P2", patientName: "Old one", returning: true, grade: "hot" }),
      person({ source: "WhatsApp", returning: true }),
    ],
    spend: [row({ spend: 100 })],
    metaConnected: true,
  });
  eq(a.all.totals.people, 1, "returning people are not new people");
  eq(a.all.totals.money, 1000, "nor is their money in the month's total");
  eq(
    { ...a.all.returning },
    { people: 2, talkedBack: 2, hot: 1, warm: 0, cold: 0, booked: 1, came: 1, paid: 1, money: 5000, spend: null },
    "they have their own line, with no spend",
  );
  eq(source(a.all, "WhatsApp"), undefined, "a source with only returning people has no line");
  eq(adLine(a.all, "A1")?.ladder.people, 1, "the ad counts only its new person");
  eq(adLine(a.all, "A1")?.patients.map((p) => p.patientId), ["P1"], "and lists only them");
  eq(a.all.newPatients, 1, "a returning patient is not a new patient");
}

// --- 11. Patients under an ad: who booked, came or paid; money first ------------------------------
{
  const ad = { id: "A1", name: "Ad one" };
  const a = build({
    people: [
      person({ source: "Meta ads", ad, patientId: "P0", patientName: "Only talked" }),
      person({ source: "Meta ads", ad, booked: true, patientId: "P1", patientName: "Booked", day: "2026-11-02" }),
      person({ source: "Meta ads", ad, booked: true, came: true, patientId: "P2", day: "2026-11-03" }),
      paying(400, { source: "Meta ads", ad, patientId: "P3", patientName: "Small", day: "2026-11-04" }),
      paying(2500, { source: "Meta ads", ad, patientId: "P4", patientName: "Big", day: "2026-11-09" }),
      person({ source: "Meta ads", ad, booked: true }),
    ],
  });
  eq(
    adLine(a.all, "A1")?.patients,
    [
      { patientId: "P4", name: "Big", arrived: "2026-11-09", money: 2500, step: "paid" },
      { patientId: "P3", name: "Small", arrived: "2026-11-04", money: 400, step: "paid" },
      { patientId: "P1", name: "Booked", arrived: "2026-11-02", money: 0, step: "booked" },
      { patientId: "P2", name: "—", arrived: "2026-11-03", money: 0, step: "came" },
    ],
    "patients who booked at least, money first, then arrival; a missing name shows a dash",
  );
  eq(adLine(a.all, "A1")?.firstSeen, "2026-11-02", "first seen = its first person when it has no spend rows");
}

// --- 12. Branches: each branch its own slice, never with spend -------------------------------------
{
  const ad = { id: "A1", name: "Ad one" };
  const a = build({
    people: [
      paying(1000, { source: "Meta ads", ad, branchId: "b1", patientId: "P1" }),
      paying(2000, { source: "Meta ads", ad, branchId: "b2", patientId: "P2" }),
      paying(300, { source: "Google", branchId: "b2", patientId: "P3", day: "2026-11-20" }),
      paying(700, { source: "Walk-in", branchId: "b1", returning: true }),
      paying(50, { source: "Walk-in" }),
    ],
    spend: [row({ spend: 100 }), row({ adId: "A9", adName: "Quiet", spend: 40 })],
    manualSpend: { Google: 500 },
    metaConnected: true,
  });
  eq(Object.keys(a.branches).sort(), ["b1", "b2"], "one slice per branch that had people");
  eq([a.all.totals.people, a.all.totals.money], [4, 3350], "the clinic counts everyone, branch or not");
  const b1 = a.branches.b1;
  const b2 = a.branches.b2;
  eq([b1.totals.people, b1.totals.money], [1, 1000], "branch 1 has only its own people");
  eq([b2.totals.people, b2.totals.money], [2, 2300], "branch 2 too");
  eq(b1.returning.people, 1, "a branch's returning people are on its own returning line");
  const spends = [b1, b2].flatMap((s) => [
    s.totals.spend,
    s.returning.spend,
    ...s.sources.map((x) => x.ladder.spend),
    ...s.sources.flatMap((x) => x.campaigns).map((c) => c.ladder.spend),
    ...s.sources.flatMap((x) => x.campaigns).flatMap((c) => c.ads).map((ad_) => ad_.ladder.spend),
  ]);
  ok(spends.length > 6 && spends.every((x) => x === null), "spend is null at every level of a branch slice");
  eq(adLine(b1, "A9"), undefined, "a spend-only ad is not shown inside a branch");
  eq(source(b1, "Google"), undefined, "nor a source only typed-in spend brought");
  eq(source(b2, "Meta ads")?.campaigns[0].name, "Summer", "the campaign name still comes from Meta inside a branch");
  eq(adLine(b2, "A1")?.patients.map((p) => p.patientId), ["P2"], "an ad's patients in a branch are that branch's");
  eq(a.all.totals.spend, 640, "the whole clinic keeps all spend (140 Meta + 500 Google)");
}

// --- 13. New patients and the ones with no source ----------------------------------------------------
{
  const a = build({
    people: [
      person({ source: "Unknown", patientId: "P1" }),
      person({ source: "Unknown", patientId: "P2" }),
      person({ source: "Unknown" }),
      person({ source: "Walk-in", patientId: "P3" }),
      person({ source: "Unknown", patientId: "P4", returning: true }),
    ],
  });
  eq(a.all.newPatients, 3, "three new people are patients");
  eq(a.all.unknownSource, 2, "two of them have no source (a lead with no patient is not one)");
}

// --- 14. Order: money, then people, then name ----------------------------------------------------
{
  const a = build({
    people: [
      person({ source: "Walk-in" }),
      person({ source: "Walk-in" }),
      paying(100, { source: "Google" }),
      person({ source: "Friend referral" }),
      person({ source: "Facebook page" }),
    ],
  });
  eq(
    a.all.sources.map((s) => s.source),
    ["Google", "Walk-in", "Facebook page", "Friend referral"],
    "most money first, then most people, then by name",
  );
}

// --- 15. Money and spend round once, at the end --------------------------------------------------
{
  const ad = { id: "A1", name: "Ad one" };
  const a = build({
    people: [paying(0.1, { source: "Meta ads", ad }), paying(0.2, { source: "Meta ads", ad })],
    spend: [row({ spend: 1.004 }), row({ day: "2026-11-04", spend: 1.004 }), row({ day: "2026-11-05", spend: 1.004 })],
    metaConnected: true,
  });
  eq(a.all.totals.money, 0.3, "0.1 + 0.2 is 0.3, not 0.30000000000000004");
  eq(adLine(a.all, "A1")?.ladder.spend, 3.01, "3 × 1.004 rounds once to 3.01 (rounding each row would give 3.00)");
  eq(a.all.totals.spend, 3.01, "the month too");
}

// --- 16. A busy month stays quick -------------------------------------------------------------------
{
  const people: Person[] = [];
  const spend: SpendRow[] = [];
  for (let i = 0; i < 5000; i += 1) {
    const adId = `A${i % 50}`;
    people.push(paying(i % 3 === 0 ? 100 : 0, { source: "Meta ads", ad: { id: adId, name: adId }, branchId: `b${i % 3}`, patientId: `P${i}` }));
  }
  for (let d = 1; d <= 30; d += 1) {
    for (let i = 0; i < 50; i += 1) spend.push(row({ day: `2026-11-${String(d).padStart(2, "0")}`, adId: `A${i}`, campaignId: `C${i % 5}`, campaignName: `Camp ${i % 5}`, spend: 10 }));
  }
  const t0 = Date.now();
  const a = build({ people, spend, metaConnected: true });
  const ms = Date.now() - t0;
  eq(a.all.totals.people, 5000, "every person counted");
  eq(a.all.totals.spend, 15000, "every row counted");
  eq(source(a.all, "Meta ads")?.campaigns.length, 5, "five campaigns");
  ok(ms < 2000, `5,000 people × 1,500 spend rows in ${ms} ms`);
}

console.log(`marketing analysis: ${checks} checks passed`);
