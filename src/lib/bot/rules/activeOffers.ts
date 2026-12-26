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

const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/** "31 ديسمبر" — day and month only: a year would read as a price to the checks that hunt figures. */
export function offerEndLabel(endsOn: string): string {
  const [, month, day] = endsOn.split("-").map(Number);
  return month >= 1 && month <= 12 && day ? `${day} ${MONTHS_AR[month - 1]}` : "";
}

/**
 * One line per active offer, as the "offers" fact the prompts already read — with the day it
 * ends. Asnany, 19-24/12/2026: "العرض ساري لحد امتى؟" was asked in four chats and each got
 * "هتأكد من الإدارة", because the end date sat on the offer and never reached the model.
 */
export function activeOffersText(rules: BotRules, todayKey: string): string {
  return activeOffers(rules, todayKey)
    .map((o) => {
      const line = o.price ? `${o.text} — ${o.price}` : o.text;
      const until = offerEndLabel(o.endsOn);
      return until ? `${line} (العرض ساري لحد ${until})` : line;
    })
    .join("\n");
}
