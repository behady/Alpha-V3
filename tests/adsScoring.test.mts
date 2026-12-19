/**
 * Media buying part 1: every ad scored on cost per real booking, judged, and pooled per label.
 *
 *   npx tsx tests/adsScoring.test.mts
 */
import assert from "node:assert/strict";
import { scoreAds, type AdScore } from "../src/lib/ads/scoring";
import { cleanSettings } from "../src/lib/ads/settings";
import type { Person, ReachRow, SpendRow } from "../src/lib/marketing/analysisTypes";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const TODAY = "2026-12-20";
const day = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const spendDays = (adId: string, perDay: number, days: number, extra: Partial<SpendRow> = {}): SpendRow[] =>
  Array.from({ length: days }, (_, i) => ({ day: day(i), adId, adName: `Ad ${adId}`, campaignId: "c1", campaignName: "Implants", spend: perDay, impressions: 1000, clicks: 20, chats: 2, ...extra }));
let pid = 0;
const person = (adId: string, steps: Partial<Person> = {}, d = 1): Person => ({
  key: `k${++pid}`, arrivedMs: 0, month: day(d).slice(0, 7), day: day(d), source: "Meta ads", ad: { id: adId, name: `Ad ${adId}` },
  returning: false, talkedBack: true, booked: true, came: false, paid: false, money: 0, ...steps,
});
const settings = (targetCpb: number | null) => cleanSettings({ targetCpb });
const run = (args: { people?: Person[]; spend?: SpendRow[]; reach?: ReachRow[]; target?: number | null; labels?: Record<string, object> }) =>
  scoreAds({ clinicId: "C", today: TODAY, people: args.people ?? [], spend: args.spend ?? [], reach: args.reach ?? [], labels: (args.labels ?? {}) as never, settings: settings(args.target === undefined ? 100 : args.target) });
const ad = (r: ReturnType<typeof run>, id: string): AdScore => { const a = r.ads.find((x) => x.adId === id); assert.ok(a, `ad ${id} scored`); return a; };

// No target: nothing is judged.
const noTarget = run({ target: null, spend: spendDays("A", 100, 10) });
eq(ad(noTarget, "A").judgement, "too_early", "no target → too early");
eq(noTarget.targetCpb, null, "target echoed");

// Spend, nobody messaged: weak at 3× target, never a division by zero.
const silent = run({ spend: spendDays("S", 50, 7) }); // 350 spent, target 100
eq(ad(silent, "S").costPerBooking, null, "no bookings → cost per booking null");
eq(ad(silent, "S").judgement, "weak", "350 spent, no booking, target 100 → weak");
ok(ad(silent, "S").why.length > 0 && /حجز/.test(ad(silent, "S").why.join(" ")), "Arabic reason given");

// Under 2× target: too early, even with no booking.
eq(ad(run({ spend: spendDays("E", 30, 5) }), "E").judgement, "too_early", "150 < 2×100 → too early");

// Too young: under minAgeDays active days.
eq(ad(run({ spend: spendDays("Y", 200, 2) }), "Y").judgement, "too_early", "two active days → too early");

// Winner: under target, ≥2 bookings, ≥5 active days.
const win = run({ spend: spendDays("W", 40, 6), people: [person("W", { came: true, paid: true, money: 2000 }), person("W"), person("W")] });
const w = ad(win, "W");
eq([w.spend, w.booked, w.came, w.paid, w.money], [240, 3, 1, 1, 2000], "ladder counted");
eq(w.costPerBooking, 80, "240 / 3");
eq(w.judgement, "winner", "80 ≤ 100, 3 bookings, 6 days → winner");
eq(w.returnOnSpend, 2000 / 240, "money over spend");

// Booked but too dear: weak when cost per booking > 2× target and spend ≥ 3× target.
eq(ad(run({ spend: spendDays("D", 100, 5), people: [person("D")] }), "D").judgement, "weak", "500 for 1 booking → weak");
// In between: ok.
eq(ad(run({ spend: spendDays("O", 50, 5), people: [person("O"), person("O")] }), "O").judgement, "ok", "125 per booking → ok");

// A name-only ad stays its own line.
const named: Person = { ...person("x"), ad: { name: "Summer smile" } };
const n = run({ people: [named], spend: spendDays("Z", 10, 3) });
ok(n.ads.some((a) => a.adId === "name:Summer smile" && a.booked === 1), "name: key kept apart");
eq(ad(n, "Z").booked, 0, "never merged into another ad");

// People outside the window and returning people are not counted.
eq(ad(run({ spend: spendDays("R", 10, 3), people: [person("R", {}, 40), person("R", { returning: true })] }), "R").booked, 0, "old and returning people left out");

// Fatigue: frequency above 3 AND clicks per view down 20%+ week on week.
const tired = [...spendDays("F", 20, 7, { impressions: 1000, clicks: 10 }), ...Array.from({ length: 7 }, (_, i) => ({ ...spendDays("F", 20, 1)[0], day: day(7 + i), impressions: 1000, clicks: 20 }))];
const f = ad(run({ spend: tired, reach: [{ adId: "F", reach: 1000, frequency: 3.5, impressions: 3500, clicks: 35 }] }), "F");
eq([f.ctr7, f.ctrPrev7, f.frequency7], [0.01, 0.02, 3.5], "ctr this week, last week, frequency");
eq(f.fatigue, true, "tired ad flagged");
eq(ad(run({ spend: tired, reach: [{ adId: "F", reach: 1000, frequency: 2, impressions: 2000, clicks: 20 }] }), "F").fatigue, false, "low frequency is not fatigue");
eq(ad(run({ spend: spendDays("G", 20, 14), reach: [{ adId: "G", reach: 1, frequency: 5, impressions: 5, clicks: 0 }] }), "G").fatigue, false, "steady clicks is not fatigue");
eq(ad(run({ spend: spendDays("H", 20, 3, { impressions: 0, clicks: 0 }) }), "H").ctr7, null, "no views → ctr null");

// Labels pooled.
const pooled = run({
  spend: [...spendDays("L1", 10, 5), ...spendDays("L2", 20, 5)],
  people: [person("L1"), person("L2"), person("L2")],
  labels: { L1: { angle: "patient_review" }, L2: { angle: "patient_review", format: "video" } },
});
const review = pooled.labels.find((l) => l.field === "angle" && l.value === "patient_review");
eq([review?.ads, review?.spend, review?.booked, review?.costPerBooking], [2, 150, 3, 50], "two ads pooled under patient review");
eq(ad(pooled, "L2").labels, { angle: "patient_review", format: "video" }, "labels on the ad");

// Totals and order: winners, ok, too early, weak; then spend.
const mix = run({ spend: [...spendDays("S", 50, 7), ...spendDays("W", 40, 6), ...spendDays("E", 5, 2)], people: [person("W"), person("W"), person("W")] });
eq(mix.ads.map((a) => a.judgement), ["winner", "too_early", "weak"], "sorted by judgement");
eq([mix.totals.spend, mix.totals.booked], [350 + 240 + 10, 3], "totals");
ok(mix.ads.every((a) => Number.isFinite(a.spend) && Number.isFinite(a.impressions)), "no NaN anywhere");

console.log(`ads scoring: ${checks} checks passed`);
