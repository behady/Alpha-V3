import { offerForService } from "../sales";

/**
 * A campaign chat opens with ITS OWN offer's welcome messages, sent as separate bubbles, with no
 * model call — most people who tap an ad never write a second message, so the AI reply they used
 * to get was paid for and read by nobody.
 *
 * A clinic runs several offers at once, so the ad has to find its offer: the service the ad is
 * about (a whitening ad → the offer that names whitening), or failing that the offer's price
 * written in the ad. An ad that matches no offer gets no welcome, and the model answers it as
 * before (owner's choice, 2026-12-20). Only on the ad's first message.
 */

export interface WelcomeOffer {
  text: string;
  price?: string;
  welcome?: readonly string[];
}

export interface WelcomeAd {
  /** True only on the message that carried the ad referral. */
  isAdFirstMessage: boolean;
  /** The ad's headline and copy (adSubjectText). */
  adText: string;
  /** The clinic service the ad's words matched, or "". */
  adService: string;
}

const linesOf = (o: WelcomeOffer): string[] => (o.welcome ?? []).map((w) => w.trim()).filter(Boolean);

/** Western digits, thousands separators dropped: "١٬٠٠٠" and "1,000" both read "1000". */
function numbersIn(s: string): string[] {
  const western = s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/(\d)[,،٬.](?=\d{3}(?!\d))/g, "$1");
  return western.match(/\d{3,}/g) ?? [];
}

/** The offer's own price: its price box, else the first figure in its text (not the "was" price). */
function offerPrice(o: WelcomeOffer): string {
  return numbersIn(o.price || "")[0] || numbersIn(o.text)[0] || "";
}

export function welcomeBubbles(offers: readonly WelcomeOffer[], ad: WelcomeAd): string[] | null {
  if (!ad.isAdFirstMessage) return null;
  const withLines = offers.filter((o) => linesOf(o).length);
  if (!withLines.length) return null;

  const byService = ad.adService ? withLines.find((o) => offerForService(o.text, ad.adService)) : undefined;
  if (byService) return linesOf(byService);

  const adNumbers = new Set(numbersIn(ad.adText));
  const byPrice = adNumbers.size
    ? withLines.find((o) => {
        const p = offerPrice(o);
        return Boolean(p) && adNumbers.has(p);
      })
    : undefined;
  return byPrice ? linesOf(byPrice) : null;
}
