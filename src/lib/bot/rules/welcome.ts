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
 *
 * And only when that first message asks nothing of its own (owner's choice, 2026-12-26). Asnany,
 * 19-24/12: "بكام زرع السنة", "بكام الكشف", a name and a phone number sent to book — each got the
 * whitening offer's bubbles and no answer, and nobody wrote again. The welcome answers "hello",
 * "details", "where are you" and "how much" (it holds the offer, its price and the address); a
 * first message that says anything else is a question, and the model answers it.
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
  /** What the patient wrote on that message. Left out: the welcome goes whatever they wrote. */
  messageText?: string;
}

/** WhatsApp's own ready-made first line under an ad, in the two languages Meta fills in here. */
const META_PRESETS = ["مرحبا هل يمكنني الحصول علي مزيد من المعلومات حول هذا", "hello can i get more info on this"];

/**
 * The words of a first message that asks nothing the welcome does not already answer: a greeting,
 * a please, "details", "where", "how much". One word outside this list — a treatment, a day, a
 * name, any figure — and the message is a question of its own.
 */
const OPENER_WORDS = new Set(
  [
    // greetings
    "السلام سلام عليكم وعليكم ورحمه الله وبركاته مساء صباح الخير النور هاي هلا اهلا مرحبا الو hello hi hey",
    // manners
    "لو سمحت سمحتي لوسمحت من فضلك ممكن معلش معليش طيب يا دكتور دكتوره حضرتك شكرا وشكرا فندم يافندم بعد اذنك please",
    // "tell me more"
    "تفاصيل التفاصيل اكثر اكتر اعرف عايز عاوز عايزه عاوزه ايه معلومات المعلومات استفسار استفسر info details",
    // "where are you"
    "العنوان عنوان عنوانك عنوانكم المكان مكان مكانكم العياده عياده فين بالظبط بالضبط بظبت بالظبت دي اللوكيشن لوكيشن الموقع address location",
    // "how much" — the offer's own price is the first bubble
    "بكام بكم كام كم السعر الاسعار اسعار سعر التكلفه تكلفه تكلف العرض عرض ده دا price",
  ]
    .join(" ")
    .split(" ")
);

function plain(text: string): string {
  return String(text || "")
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase()
    .replace(/[^a-z0-9٠-٩۰-۹ء-ي]+/g, " ")
    .trim();
}

/** True when the ad's first message asks nothing of its own (see the note at the top). */
export function isPlainAdOpener(text: string): boolean {
  let t = plain(text);
  for (const preset of META_PRESETS) t = t.split(preset).join(" ");
  // A stray letter ("م", ".") is a slip of the thumb, not a question.
  const words = t.split(" ").filter((w) => w.length > 1);
  if (words.length > 8) return false;
  return words.every((w) => OPENER_WORDS.has(w));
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
  if (ad.messageText !== undefined && !isPlainAdOpener(ad.messageText)) return null;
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
