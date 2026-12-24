import { FREE_LIMITS, FREE_SAMPLES, sampleLeft, type FreeSample, type FreeUsage } from "./freePlan";

/**
 * The plans as Sara explains them to a clinic on Free, and how much she may sell (owner, 2026-12-24:
 * "learn the difference between plans and help sell the upgrade a little").
 *
 * One list, so a price is changed in one place in the app. The website keeps its own copy
 * (alpha-website, content/site.mjs): change both together.
 */
export const PAID_PLANS = [
  {
    en: "Starter", ar: "البداية", month: 399, year: 3990,
    has: "1 branch, 2 chairs, 4 staff accounts, unlimited patients, 50 AI credits every month",
  },
  {
    en: "Growth", ar: "النمو", month: 799, year: 7990,
    has: "everything in Starter, plus 5 chairs, unlimited staff, 100 AI credits every month, lab tracking, stock, staff clock-in, insurance approvals with AI reading, AI x-ray reading, voice notes, expense receipt scan and all the reports",
  },
  {
    en: "Center", ar: "المركز", month: 1499, year: 14990,
    has: "everything in Growth, plus up to 3 branches, unlimited chairs, 200 AI credits every month, and profit and a separate cash drawer per branch",
  },
] as const;

export const WHATSAPP_ADDON = [
  { month: 249, replies: 300 },
  { month: 499, replies: 800 },
  { month: 899, replies: 1500 },
] as const;

const n = (v: number) => v.toLocaleString("en-US");

export function planGuide({ usage, seesPrices }: { usage: FreeUsage | null | undefined; seesPrices: boolean }): string {
  const left = (sample: FreeSample) => `${sampleLeft(usage, sample)} of ${FREE_SAMPLES[sample]}`;
  const plans = PAID_PLANS.map((p) => `        - ${p.en} (${p.ar})${seesPrices ? `, ${n(p.month)} EGP a month or ${n(p.year)} EGP a year` : ""}: ${p.has}.`).join("\n");
  const addon = seesPrices
    ? `added to any paid plan, paid monthly: ${WHATSAPP_ADDON.map((s) => `${n(s.month)} EGP with ${n(s.replies)} AI replies`).join(", ")}`
    : "added to any paid plan, in three sizes";

  return `THE CLINIC'S PLAN: this clinic is on the FREE plan. It has no end date.
        - Free has: patient files, teeth chart, booking, money and receipts, 10 reports, 1 branch, ${FREE_LIMITS.rooms} chair, ${FREE_LIMITS.accounts} accounts, up to ${FREE_LIMITS.patients} patients.
        - One-time gifts that never renew, what is left: ${left("saraCredits")} Sara credits, ${left("reminders")} WhatsApp reminders, ${left("botReplies")} WhatsApp AI replies, ${left("insuranceReads")} insurance approval readings. The WhatsApp number is unlinked 30 days after linking, or sooner when both WhatsApp gifts are used; the chats stay saved.
      THE PAID PLANS:
${plans}
        - WhatsApp (reminders, the AI bot, the chats inbox): ${addon}.
      TALKING ABOUT UPGRADING:
        - Always answer the question or do the work first. Mention a plan only when the person asks about plans, asks for something Free does not have, or reaches a limit. Never in the middle of patient work.
        - Then one short sentence: which plan has it and what it would do for them. Suggest the smallest plan that covers the need. If they say no or ignore it, do not bring it up again in this conversation.
        - Use only the facts above. Never invent a feature, an offer, a discount or a deadline.${seesPrices ? "" : " Never state a price: say the clinic's owner can see the prices with us."}
        - To upgrade they press the "Contact us" button on the home page or on any locked page. You cannot change the plan yourself.`;
}
