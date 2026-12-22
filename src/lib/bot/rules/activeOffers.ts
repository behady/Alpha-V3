import type { BotOffer, BotRules } from "./types";

/**
 * Offers end by themselves. An offer is active through its `endsOn` day, counted in Cairo — past
 * 10pm Cairo the UTC date is still yesterday, and a server-dated check would keep a finished offer
 * alive for two more hours (or end it two hours early in summer).
 */

const CAIRO_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });

export function cairoTodayKey(now: Date = new Date()): string {
  return CAIRO_DAY.format(now);
}

export function activeOffers(rules: BotRules, todayKey: string): BotOffer[] {
  return rules.offers.filter((o) => o.endsOn >= todayKey);
}

export function endedOffers(rules: BotRules, todayKey: string): BotOffer[] {
  return rules.offers.filter((o) => o.endsOn < todayKey);
}

/** One line per active offer, as the "offers" fact the prompts already read. */
export function activeOffersText(rules: BotRules, todayKey: string): string {
  return activeOffers(rules, todayKey)
    .map((o) => (o.price ? `${o.text} — ${o.price}` : o.text))
    .join("\n");
}
