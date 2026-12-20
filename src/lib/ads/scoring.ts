/**
 * Every ad scored on cost per REAL booking and judged (media buying spec, sections 3 and 4).
 * People come from the marketing analysis (`buildPeople`): each arrived person is already tied to
 * the ad that brought them, with booked / came / paid / money. Pure: no network, no Firestore.
 */
import type { Person, ReachRow, SpendRow } from "@/lib/marketing/analysisTypes";
import type { AdLabels, LabelField } from "./labels";
import { LABEL_FIELDS } from "./labels";
import type { AdsSettings } from "./settings";

export type Judgement = "too_early" | "ok" | "weak" | "winner";

export type AdScore = {
  adId: string;
  adName: string;
  campaignName: string;
  campaignId?: string;
  adsetId?: string;
  labels: AdLabels;
  firstDay: string;
  activeDays: number;
  spend: number;
  impressions: number;
  clicks: number;
  chats: number;
  people: number;
  booked: number;
  came: number;
  paid: number;
  money: number;
  costPerBooking: number | null;
  costPerArrival: number | null;
  returnOnSpend: number | null;
  frequency7: number | null;
  ctr7: number | null;
  ctrPrev7: number | null;
  fatigue: boolean;
  judgement: Judgement;
  why: string[];
};

export type LabelScore = {
  field: LabelField | "service";
  value: string;
  ads: number;
  spend: number;
  booked: number;
  came: number;
  money: number;
  costPerBooking: number | null;
};

export type ClinicScores = {
  clinicId: string;
  day: string;
  windowDays: number;
  targetCpb: number | null;
  totals: { spend: number; booked: number; came: number; money: number; costPerBooking: number | null };
  ads: AdScore[];
  labels: LabelScore[];
};

const ORDER: Record<Judgement, number> = { winner: 0, ok: 1, too_early: 2, weak: 3 };

function dayBefore(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

const per = (spend: number, n: number): number | null => (n > 0 ? spend / n : null);
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const egp = (n: number) => Math.round(n).toLocaleString("en-US");

/** The key a person is credited under: the Meta ad id, else `name:<name>` (same keys as the analysis). */
function personAdKey(p: Person): string | null {
  const id = p.ad?.id?.trim();
  if (id) return id;
  const name = p.ad?.name?.trim();
  return name ? `name:${name}` : null;
}

function blank(adId: string, labels: AdLabels): AdScore {
  return {
    adId, adName: adId.startsWith("name:") ? adId.slice(5) : "", campaignName: "", labels, firstDay: "", activeDays: 0,
    spend: 0, impressions: 0, clicks: 0, chats: 0, people: 0, booked: 0, came: 0, paid: 0, money: 0,
    costPerBooking: null, costPerArrival: null, returnOnSpend: null, frequency7: null, ctr7: null, ctrPrev7: null,
    fatigue: false, judgement: "too_early", why: [],
  };
}

function judge(a: AdScore, s: AdsSettings): { judgement: Judgement; why: string[] } {
  const t = s.tuned;
  const target = s.targetCpb;
  if (target === null) return { judgement: "too_early", why: ["لسه محددتش التكلفة المستهدفة للحجز"] };
  if (a.activeDays < t.minAgeDays) return { judgement: "too_early", why: [`شغال ${a.activeDays} يوم بس — لسه بدري`] };
  if (a.spend < t.judgeAfterX * target) return { judgement: "too_early", why: [`صرف ${egp(a.spend)} ج بس — محتاج ${egp(t.judgeAfterX * target)} ج عشان نحكم`] };
  const enoughToCall = a.spend >= t.weakAtX * target;
  if (enoughToCall && a.booked === 0) return { judgement: "weak", why: [`صرف ${egp(a.spend)} ج ومفيش حجز لسه`] };
  if (enoughToCall && a.costPerBooking !== null && a.costPerBooking > 2 * target) {
    return { judgement: "weak", why: [`الحجز بيتكلف ${egp(a.costPerBooking)} ج — أكتر من ضعف الهدف (${egp(target)} ج)`] };
  }
  if (a.costPerBooking !== null && a.costPerBooking <= target && a.booked >= t.winnerMinBookings && a.activeDays >= t.winnerMinDays) {
    return { judgement: "winner", why: [`${a.booked} حجز بـ ${egp(a.costPerBooking)} ج للحجز — تحت الهدف`] };
  }
  return {
    judgement: "ok",
    why: [a.costPerBooking === null ? "لسه مفيش حجز، بس الصرف قليل" : `الحجز بـ ${egp(a.costPerBooking)} ج — قريب من الهدف`],
  };
}

export function scoreAds(args: {
  clinicId: string;
  today: string;
  people: Person[];
  spend: SpendRow[];
  reach: ReachRow[];
  labels: Record<string, AdLabels>;
  settings: AdsSettings;
}): ClinicScores {
  const { today, settings } = args;
  const windowDays = settings.tuned.windowDays;
  const from = dayBefore(today, windowDays - 1);
  const week = dayBefore(today, 6);
  const prevWeek = dayBefore(today, 13);
  const ads = new Map<string, AdScore>();
  const get = (id: string) => {
    let a = ads.get(id);
    if (!a) ads.set(id, (a = blank(id, args.labels[id] ?? {})));
    return a;
  };
  const weekly = new Map<string, { imp: number; clk: number; impPrev: number; clkPrev: number }>();

  for (const r of args.spend) {
    if (!r.adId || r.day > today) continue;
    if (r.day >= prevWeek) {
      const w = weekly.get(r.adId) ?? { imp: 0, clk: 0, impPrev: 0, clkPrev: 0 };
      if (r.day >= week) { w.imp += r.impressions ?? 0; w.clk += r.clicks ?? 0; }
      else { w.impPrev += r.impressions ?? 0; w.clkPrev += r.clicks ?? 0; }
      weekly.set(r.adId, w);
    }
    if (r.day < from) continue;
    const a = get(r.adId);
    a.adName = r.adName || a.adName;
    a.campaignName = r.campaignName || a.campaignName;
    if (r.adsetId) a.adsetId = r.adsetId;
    if (r.campaignId) a.campaignId = r.campaignId;
    a.spend += r.spend;
    a.impressions += r.impressions ?? 0;
    a.clicks += r.clicks ?? 0;
    a.chats += r.chats ?? 0;
    if (r.spend > 0) {
      a.activeDays += 1;
      if (!a.firstDay || r.day < a.firstDay) a.firstDay = r.day;
    }
  }

  // New people only, like the analysis page: someone already a patient is not new business from the ad.
  for (const p of args.people) {
    if (p.returning || p.day < from || p.day > today) continue;
    const key = personAdKey(p);
    if (!key) continue;
    const a = get(key);
    if (!a.adName && p.ad?.name) a.adName = p.ad.name;
    if (!a.campaignName && p.ad?.campaignName) a.campaignName = p.ad.campaignName;
    a.people += 1;
    if (p.booked) a.booked += 1;
    if (p.came) a.came += 1;
    if (p.paid) a.paid += 1;
    a.money += p.money;
  }

  const reachBy = new Map(args.reach.map((r) => [r.adId, r]));
  const t = settings.tuned;
  for (const a of ads.values()) {
    a.costPerBooking = per(a.spend, a.booked);
    a.costPerArrival = per(a.spend, a.came);
    a.returnOnSpend = ratio(a.money, a.spend);
    const w = weekly.get(a.adId);
    a.ctr7 = w ? ratio(w.clk, w.imp) : null;
    a.ctrPrev7 = w ? ratio(w.clkPrev, w.impPrev) : null;
    a.frequency7 = reachBy.get(a.adId)?.frequency ?? null;
    a.fatigue =
      a.frequency7 !== null && a.frequency7 > t.fatigueFrequency &&
      a.ctr7 !== null && a.ctrPrev7 !== null && a.ctr7 <= (1 - t.fatigueCtrDrop) * a.ctrPrev7;
    Object.assign(a, judge(a, settings));
    if (a.fatigue) a.why.push("الناس زهقت منه: بيتشاف كتير والضغطات قلت");
  }

  const list = [...ads.values()].sort((x, y) => ORDER[x.judgement] - ORDER[y.judgement] || y.spend - x.spend);

  const pools = new Map<string, LabelScore>();
  for (const a of list) {
    for (const field of [...LABEL_FIELDS, "service"] as const) {
      const value = a.labels[field];
      if (!value) continue;
      const k = `${field}\u0000${value}`;
      const l = pools.get(k) ?? { field, value, ads: 0, spend: 0, booked: 0, came: 0, money: 0, costPerBooking: null };
      l.ads += 1; l.spend += a.spend; l.booked += a.booked; l.came += a.came; l.money += a.money;
      pools.set(k, l);
    }
  }
  const labels = [...pools.values()].map((l) => ({ ...l, costPerBooking: per(l.spend, l.booked) }));

  const totals = list.reduce((s, a) => ({ spend: s.spend + a.spend, booked: s.booked + a.booked, came: s.came + a.came, money: s.money + a.money }), { spend: 0, booked: 0, came: 0, money: 0 });
  return {
    clinicId: args.clinicId,
    day: today,
    windowDays,
    targetCpb: settings.targetCpb,
    totals: { ...totals, costPerBooking: per(totals.spend, totals.booked) },
    ads: list,
    labels,
  };
}
