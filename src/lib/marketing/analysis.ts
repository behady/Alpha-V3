/**
 * One month's marketing summary: the month's people grouped source → campaign → ad, what was spent,
 * and the same split per branch. Pure: no Firestore, no I/O.
 *
 *   - Only new people enter `totals` and `sources`. People who were already patients are only on the
 *     `returning` line: a patient who came directly stays in their own month (people.ts), so adding
 *     a later lead for them to the totals would count the same money twice.
 *   - An ad is keyed by its Meta id, else `name:<name>`; Meta spend rows join ads by id. An ad's
 *     campaign is the one its spend rows this month name, else the lead's campaign name, else the
 *     ad's own name. An ad that spent this month but brought nobody still has a line.
 *   - Spend is in EGP: Meta rows × `rate` when the account is in another currency (left raw while no
 *     rate is set — the page warns); typed-in spend is EGP already. Meta's rows are the "Meta ads"
 *     spend; a typed "Meta ads" figure counts only when Meta is not connected and there are no rows.
 *   - Ad spend is for the whole clinic: in a branch every `spend` is null, and lines that only spend
 *     made (nobody came) are left out.
 *   - Money and spend are added unrounded and rounded to 2 decimals once, at the end.
 */
import type { AdLine, AdPatient, CampaignLine, Ladder, MonthAnalysis, Person, Slice, SourceLine, SpendRow } from "./analysisTypes";
import { META_ADS_SOURCE, adDisplayName } from "./patientSource";
import { UNKNOWN_SOURCE, normalizeSource } from "./people";

type Currency = { account: string | null; rate: number | null };

/** One ad's spend rows this month, added up. Names are the latest row's. */
type AdSpend = { adId: string; spend: number; firstDay: string; adName: string; campaignId: string; campaignName: string };

type MonthSpend = {
  byAd: Map<string, AdSpend>;
  /** campaign id → its latest name, and name → id, from this month's rows. */
  campaignNames: Map<string, string>;
  campaignIds: Map<string, string>;
  /** source → what was spent on it this month, in EGP; a source with no known figure is absent. */
  bySource: Map<string, number>;
};

type AdGroup = { key: string; id: string; people: Person[] };

const round2 = (n: number): number => Math.round(n * 100) / 100;
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byArrival = (a: Person, b: Person): number => a.arrivedMs - b.arrivedMs || byText(a.key, b.key);

/** Spend per head (per person, per paying patient…); null when the spend is unknown or there is nobody. */
export function costPer(spend: number | null, n: number): number | null {
  if (spend === null || !Number.isFinite(spend) || !(n > 0)) return null;
  return round2(spend / n);
}

/** Money back per pound spent; null when nothing, or an unknown amount, was spent. */
export function returnOn(money: number, spend: number | null): number | null {
  if (spend === null || !Number.isFinite(spend) || !(spend > 0) || !Number.isFinite(money)) return null;
  return round2(money / spend);
}

export function buildMonthAnalysis(args: {
  people: Person[];
  month: string;
  spend: SpendRow[];
  manualSpend: Record<string, number>;
  currency: Currency;
  metaConnected: boolean;
  now: number;
}): MonthAnalysis {
  const { currency, factor } = readCurrency(args.currency);
  const spend = monthSpend(args, factor);
  const people = args.people.filter((p) => p.month === args.month).sort(byArrival);
  const byBranch = new Map<string, Person[]>();
  for (const p of people) {
    if (!p.branchId) continue;
    const list = byBranch.get(p.branchId);
    if (list) list.push(p);
    else byBranch.set(p.branchId, [p]);
  }
  return {
    month: args.month,
    builtAt: args.now,
    all: buildSlice(people, spend, true),
    // fromEntries: a branch id is only ever an own key, whatever it is called.
    branches: Object.fromEntries([...byBranch].map(([id, list]) => [id, buildSlice(list, spend, false)])),
    currency,
    metaConnected: args.metaConnected === true,
  };
}

/** The account currency and rate as given (an unreadable rate is none), and what turns a row into EGP. */
function readCurrency(c: Currency): { currency: Currency; factor: number } {
  const account = text(c.account) || null;
  const rate = typeof c.rate === "number" && Number.isFinite(c.rate) && c.rate > 0 ? c.rate : null;
  const factor = account !== null && account.toUpperCase() !== "EGP" && rate !== null ? rate : 1;
  return { currency: { account, rate }, factor };
}

function monthSpend(
  args: { month: string; spend: SpendRow[]; manualSpend: Record<string, number>; metaConnected: boolean },
  factor: number,
): MonthSpend {
  const byAd = new Map<string, AdSpend>();
  const campaignNames = new Map<string, string>();
  const campaignIds = new Map<string, string>();
  // Oldest first, so a renamed ad or campaign ends up with its latest name.
  const rows = args.spend
    .map((r) => ({ ...r, day: text(r.day) }))
    .filter((r) => r.day.slice(0, 7) === args.month)
    .sort((a, b) => byText(a.day, b.day));
  let meta = 0;
  for (const r of rows) {
    const adId = text(r.adId);
    const adName = text(r.adName);
    const key = adId || `name:${adName}`;
    const amount = num(r.spend) * factor;
    meta += amount;
    const e = byAd.get(key) ?? { adId, spend: 0, firstDay: r.day, adName: "", campaignId: "", campaignName: "" };
    e.spend += amount;
    if (adName) e.adName = adName;
    const campaignId = text(r.campaignId);
    const campaignName = text(r.campaignName);
    if (campaignId || campaignName) {
      e.campaignId = campaignId;
      e.campaignName = campaignName;
    }
    if (campaignId && campaignName) {
      campaignNames.set(campaignId, campaignName);
      campaignIds.set(campaignName, campaignId);
    }
    byAd.set(key, e);
  }

  const bySource = new Map<string, number>();
  for (const [raw, value] of Object.entries(args.manualSpend)) {
    if (!text(raw) || typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    const source = normalizeSource(raw);
    bySource.set(source, (bySource.get(source) ?? 0) + value);
  }
  if (rows.length > 0) bySource.set(META_ADS_SOURCE, meta);
  else if (args.metaConnected) bySource.delete(META_ADS_SOURCE);
  return { byAd, campaignNames, campaignIds, bySource };
}

/** People of one month (all of them, or one branch's) → a slice. `withSpend` is false for a branch. */
function buildSlice(people: Person[], spend: MonthSpend, withSpend: boolean): Slice {
  const fresh: Person[] = [];
  const returning: Person[] = [];
  const sources = new Map<string, { people: Person[]; ads: Map<string, AdGroup> }>();
  const sourceOf = (name: string) => {
    let s = sources.get(name);
    if (!s) {
      s = { people: [], ads: new Map() };
      sources.set(name, s);
    }
    return s;
  };
  const adsWithPeople = new Set<string>();
  let newPatients = 0;
  let unknownSource = 0;

  for (const p of people) {
    if (p.returning) {
      returning.push(p);
      continue;
    }
    fresh.push(p);
    if (p.patientId) {
      newPatients += 1;
      if (p.source === UNKNOWN_SOURCE) unknownSource += 1;
    }
    const s = sourceOf(p.source);
    s.people.push(p);
    if (!p.ad) continue;
    const id = text(p.ad.id);
    const key = id || `name:${text(p.ad.name)}`;
    const group = s.ads.get(key) ?? { key, id, people: [] };
    group.people.push(p);
    s.ads.set(key, group);
    adsWithPeople.add(key);
  }

  if (withSpend) {
    // Money spent with nobody to show for it is still a line.
    for (const [key, e] of spend.byAd) {
      if (!adsWithPeople.has(key) && e.spend > 0) sourceOf(META_ADS_SOURCE).ads.set(key, { key, id: e.adId, people: [] });
    }
    for (const [name, amount] of spend.bySource) if (amount > 0) sourceOf(name);
  }

  const lines: SourceLine[] = [...sources].map(([name, s]) => ({
    source: name,
    ladder: ladderOf(s.people, withSpend ? (spend.bySource.get(name) ?? null) : null),
    campaigns: campaignsOf(s.ads, spend, withSpend),
  }));
  let total: number | null = null;
  if (withSpend) for (const amount of spend.bySource.values()) total = (total ?? 0) + amount;

  return {
    totals: ladderOf(fresh, total),
    returning: ladderOf(returning, null),
    sources: lines.sort(heaviest((l) => l.source)),
    newPatients,
    unknownSource,
  };
}

function campaignsOf(ads: Map<string, AdGroup>, spend: MonthSpend, withSpend: boolean): CampaignLine[] {
  const campaigns = new Map<string, { key: string; name: string; people: Person[]; spend: number | null; ads: AdLine[] }>();
  for (const g of ads.values()) {
    const rows = spend.byAd.get(g.key);
    const adName = adDisplayName(rows?.adName || g.people.map((p) => text(p.ad?.name)).find(Boolean), g.id);
    let firstSeen = rows?.firstDay ?? "";
    for (const p of g.people) if (!firstSeen || p.day < firstSeen) firstSeen = p.day;
    const adSpend = withSpend && rows ? rows.spend : null;
    const line: AdLine = {
      key: g.key,
      ...(g.id ? { adId: g.id } : {}),
      name: adName,
      firstSeen,
      ladder: ladderOf(g.people, adSpend),
      patients: patientsOf(g.people),
    };

    const { key, name } = campaignOf(rows, g.people, adName, spend);
    let c = campaigns.get(key);
    if (!c) {
      c = { key, name, people: [], spend: null, ads: [] };
      campaigns.set(key, c);
    }
    for (const p of g.people) c.people.push(p);
    if (adSpend !== null) c.spend = (c.spend ?? 0) + adSpend;
    c.ads.push(line);
  }
  return [...campaigns.values()]
    .map((c) => ({ key: c.key, name: c.name, ladder: ladderOf(c.people, c.spend), ads: c.ads.sort(heaviest((a) => a.name, (a) => a.key)) }))
    .sort(heaviest((c) => c.name, (c) => c.key));
}

/** The spend rows' campaign, else the lead's campaign name (joined to a row's id by name), else the ad's name. */
function campaignOf(rows: AdSpend | undefined, people: Person[], adName: string, spend: MonthSpend): { key: string; name: string } {
  const named = rows?.campaignName || people.map((p) => text(p.ad?.campaignName)).find(Boolean) || "";
  const id = rows?.campaignId || (named ? spend.campaignIds.get(named) : undefined) || "";
  if (id) return { key: id, name: spend.campaignNames.get(id) || named || adName };
  const name = named || adName;
  return { key: `name:${name}`, name };
}

/** Patients an ad brought who at least booked: most money first, then by arrival. */
function patientsOf(people: Person[]): AdPatient[] {
  const out: AdPatient[] = [];
  for (const p of people) {
    const step = p.paid ? "paid" : p.came ? "came" : p.booked ? "booked" : null;
    if (!p.patientId || !step) continue;
    out.push({ patientId: p.patientId, name: text(p.patientName) || "—", arrived: p.day, money: round2(num(p.money)), step });
  }
  return out.sort((a, b) => b.money - a.money || byText(a.arrived, b.arrived) || byText(a.patientId, b.patientId));
}

/** These people's ladder, money rounded once, with this spend. */
function ladderOf(people: Person[], spend: number | null): Ladder {
  const l: Ladder = { people: 0, talkedBack: 0, hot: 0, warm: 0, cold: 0, booked: 0, came: 0, paid: 0, money: 0, spend: null };
  for (const p of people) {
    l.people += 1;
    if (p.talkedBack) l.talkedBack += 1;
    if (p.grade === "hot") l.hot += 1;
    else if (p.grade === "warm") l.warm += 1;
    else if (p.grade === "cold") l.cold += 1;
    if (p.booked) l.booked += 1;
    if (p.came) l.came += 1;
    if (p.paid) l.paid += 1;
    l.money += num(p.money);
  }
  l.money = round2(l.money);
  l.spend = spend === null ? null : round2(spend);
  return l;
}

/** Most money first, then most people, then by name (then key, so equal names keep one order). */
function heaviest<T extends { ladder: Ladder }>(name: (t: T) => string, key: (t: T) => string = name) {
  return (a: T, b: T): number =>
    b.ladder.money - a.ladder.money || b.ladder.people - a.ladder.people || byText(name(a), name(b)) || byText(key(a), key(b));
}
