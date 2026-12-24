/**
 * The paid plans in the system (owner, 2026-12-24): Starter, Growth and Center with their limits,
 * the WhatsApp add-on, and the promise that no clinic from before them changes: they are on VIP,
 * which is the stored "Premium" under a new name.
 */
import assert from "node:assert/strict";
import { PAID_PLANS, WHATSAPP_ADDON, paidPlan, planName, planSize, whatsappAddon } from "../src/lib/plans";
import { TIER_LIMITS, canAddBranch, canAddStaff, getAiCreditLimit } from "../src/lib/subscriptions";
import { botReplyMeter, canAddRoom, isReportInPlan } from "../src/lib/freePlan";
import { FEATURE_CATALOG, isUnlocked } from "../src/lib/featureCatalog";
import { REPORT_CATALOG } from "../src/lib/reports/catalog";
import { TIERS, addonUpdate, losesWhatsapp, monthlyValue, onlyChanges, switchUpdate, tierChangeUpdate } from "../src/components/superadmin/clinicMath";
import { lineEnd } from "../src/lib/gatewayLines";
import type { Clinic } from "../src/types/saas";

const clinic = (tier: string, more: Partial<Clinic> = {}): Clinic =>
  ({ id: "c", name: "c", ownerId: "o", subscriptionTier: tier, expiresAt: null, status: "Active", createdAt: null, ...more }) as Clinic;
const after = (c: Clinic, update: Partial<Clinic>): Clinic => ({ ...c, ...update });
const DAY = 86_400_000;

// --- the old clinics: every switch they had on 2026-12-24, written down so a later edit cannot move it ---
const VIP_OPEN = [
  "whatsappIntegration", "inventory", "attendance", "aiChat", "aiProactive", "aiEmbedded", "aiVoice", "aiXray", "aiOrtho",
  "whatsappBot", "onlineBooking", "leads", "lab", "insurance", "ortho", "reports", "multiBranch", "clinicalPdfs",
];
assert.deepEqual(Object.entries(TIER_LIMITS.Premium.features).filter(([, on]) => on).map(([k]) => k).sort(), [...VIP_OPEN].sort());
assert.equal(TIER_LIMITS.Premium.maxStaff, 0);
assert.equal(TIER_LIMITS.Premium.aiMonthlyCredits, 300);
const vip = clinic("Premium", { features: { extraAiCredits: 1500 } });
assert.equal(planName("Premium"), "VIP");
assert.equal(planSize(vip), null, "no size limit of any kind");
assert.equal(getAiCreditLimit(vip), 1800);
assert.equal(canAddStaff(vip, 500), true);
assert.equal(canAddRoom(vip, 500), true);
assert.equal(canAddBranch(vip, 50), true);
assert.ok(REPORT_CATALOG.every((r) => isReportInPlan(vip, r.id)));
assert.deepEqual(botReplyMeter(vip, 1, 1800), { field: "creditsUsed", amount: 1, limit: 1800 }, "the bot still runs on the clinic's credits");
assert.equal(whatsappAddon({ ...vip, whatsappAddon: "small" }), null, "an add-on cannot cap a VIP clinic");
for (const old of ["Premium", "Pro", "Basic", "Free Trial"]) assert.equal(planSize(clinic(old)), null, old);

// --- sizes, as sold on the website ---
assert.deepEqual(PAID_PLANS.map((p) => [p.id, p.accounts, p.rooms, p.branches, p.credits]), [["Starter", 4, 2, 1, 50], ["Growth", 0, 5, 1, 100], ["Center", 0, 0, 3, 200]]);
for (const p of PAID_PLANS) {
  assert.equal(TIER_LIMITS[p.id].aiMonthlyCredits, p.credits);
  assert.equal(TIER_LIMITS[p.id].maxStaff, p.accounts);
  assert.equal(TIER_LIMITS[p.id].features.multiBranch, p.branches !== 1, `${p.id}: the branch switch follows the size`);
}
const starter = clinic("Starter"), growth = clinic("Growth"), center = clinic("Center");
assert.equal(canAddStaff(starter, 3), true);
assert.equal(canAddStaff(starter, 4), false);
assert.equal(canAddStaff(growth, 400), true);
assert.deepEqual([canAddRoom(starter, 1), canAddRoom(starter, 2), canAddRoom(growth, 4), canAddRoom(growth, 5), canAddRoom(center, 90)], [true, false, true, false, true]);
assert.deepEqual([canAddBranch(starter, 0), canAddBranch(starter, 1), canAddBranch(growth, 1), canAddBranch(center, 2), canAddBranch(center, 3)], [true, false, false, true, false]);

// --- agreed for one clinic alone, in the owner panel ---
assert.equal(canAddStaff(clinic("Starter", { features: { maxStaff: 6 } }), 5), true);
assert.equal(canAddRoom(clinic("Starter", { features: { maxRooms: 3 } }), 2), true);
assert.equal(canAddBranch(clinic("Center", { features: { maxBranches: 4 } }), 3), true);
assert.equal(canAddBranch(clinic("Growth", { features: { multiBranch: true } }), 1), true, "the branches switch opens them");
assert.equal(canAddBranch(clinic("Growth", { features: { multiBranch: false } }), 1), false);

// --- pages ---
const open = (c: Clinic) => FEATURE_CATALOG.filter((f) => isUnlocked(c, f.key)).map((f) => f.key).sort();
assert.deepEqual(open(starter), ["aiChat", "onlineBooking", "reports"]);
for (const k of ["lab", "inventory", "attendance", "insurance", "aiXray", "aiVoice", "aiReceipts", "orthoPlans"] as const) {
  assert.equal(isUnlocked(starter, k), false, `${k} is not in Starter`);
  assert.equal(isUnlocked(growth, k), true, `${k} is in Growth`);
  assert.equal(isUnlocked(center, k), true, `${k} is in Center`);
}
for (const c of [starter, growth, center]) for (const k of ["whatsappIntegration", "whatsappBot", "whatsappPro"] as const) assert.equal(isUnlocked(c, k), false, "WhatsApp is in no plan");
assert.equal(REPORT_CATALOG.filter((r) => isReportInPlan(starter, r.id)).length, 10);
assert.ok(REPORT_CATALOG.every((r) => isReportInPlan(growth, r.id)));

// --- the WhatsApp add-on ---
const withAddon = after(starter, addonUpdate(starter, "small"));
assert.equal(isUnlocked(withAddon, "whatsappIntegration") && isUnlocked(withAddon, "whatsappBot"), true);
assert.equal(withAddon.whatsappEndsAt, null);
for (const a of WHATSAPP_ADDON) assert.deepEqual(botReplyMeter(after(growth, addonUpdate(growth, a.id)), 3, 100), { field: "botReplies", amount: 1, limit: a.replies }, "replies are counted apart from Sara's credits");
const bigger = after(withAddon, tierChangeUpdate(withAddon, "Growth"));
assert.equal(bigger.whatsappAddon, "small");
assert.equal(isUnlocked(bigger, "whatsappBot"), true, "a move between paid plans keeps the add-on");
assert.equal(isUnlocked(bigger, "lab"), true);
const down = after(withAddon, tierChangeUpdate(withAddon, "Free"));
assert.equal(down.whatsappAddon, null);
assert.equal(down.whatsappEndsAt, null, "Free has its own thirty days");
assert.deepEqual(botReplyMeter(down, 1, 50), { field: "botReplies", amount: 1, limit: 100 });

// Without WhatsApp the number leaves our server three days later, not at once and not never.
const NOW = Date.now();
const taken = after(withAddon, addonUpdate(withAddon, null));
assert.equal(isUnlocked(taken, "whatsappIntegration") || isUnlocked(taken, "whatsappBot"), false);
const end = lineEnd(taken, null, NOW);
assert.equal(end.why, "addon");
assert.ok(Math.abs((end.at ?? 0) - (NOW + 3 * DAY)) < 60_000);
assert.equal(lineEnd(after(clinic("Free"), tierChangeUpdate(clinic("Free"), "Starter")), null, NOW).why, "addon", "Free moved to a plan without WhatsApp");
assert.deepEqual(lineEnd(withAddon, null, NOW), { at: null, why: "none" });
assert.deepEqual(lineEnd({ ...withAddon, expiresAt: new Date(NOW + 40 * DAY), whatsappEndsAt: new Date(NOW + 9 * DAY) }, null, NOW), { at: NOW + 9 * DAY, why: "addon" }, "the monthly add-on can end before the yearly plan");
assert.deepEqual(lineEnd({ ...withAddon, expiresAt: new Date(NOW + 5 * DAY), whatsappEndsAt: new Date(NOW + 9 * DAY) }, null, NOW), { at: NOW + 5 * DAY, why: "plan" });

// --- moving plan ---
const roomy = clinic("Starter", { features: { maxStaff: 6, maxRooms: 3, extraAiCredits: 100 } });
const moved = tierChangeUpdate(roomy, "Growth");
assert.equal(moved.features?.maxStaff, undefined, "six agreed accounts must not cap a plan with no limit");
assert.equal(moved.features?.maxRooms, undefined, "nor three chairs one with five");
assert.equal(moved.features?.extraAiCredits, 100, "bought credits stay");
assert.equal(tierChangeUpdate(clinic("Growth", { features: { maxRooms: 9 } }), "Starter").features?.maxRooms, 9, "more than the plan gives was agreed: it stays");
const promoted = after(withAddon, tierChangeUpdate(withAddon, "Premium"));
assert.equal(promoted.whatsappAddon, null);
assert.equal(isUnlocked(promoted, "whatsappBot"), true);

assert.deepEqual([losesWhatsapp(vip, "Growth"), losesWhatsapp(withAddon, "Growth"), losesWhatsapp(vip, "Free"), losesWhatsapp(starter, "Growth")], [true, false, false, false], "the owner is warned before a clinic loses WhatsApp");

// WhatsApp switched on by hand, without the add-on: it must still end when the clinic loses it.
const byHand = after(starter, switchUpdate(starter, "whatsappIntegration"));
assert.equal(byHand.whatsappEndsAt, null);
assert.equal(isUnlocked(byHand, "whatsappIntegration"), true);
assert.equal(lineEnd(after(byHand, tierChangeUpdate(byHand, "Growth")), null, NOW).why, "addon", "moved to another paid plan: the number does not stay linked for good");
assert.equal(lineEnd(after(byHand, switchUpdate(byHand, "whatsappIntegration")), null, NOW).why, "addon", "switched off by hand: the same");
assert.equal(tierChangeUpdate(starter, "Growth").whatsappEndsAt, null, "a clinic that never had WhatsApp gets no end date");
assert.deepEqual(switchUpdate(vip, "whatsappBot"), { features: { ...vip.features, whatsappBot: false } }, "on VIP a switch is only a switch");

// An add-on that ended and is paid for again opens, whichever control the owner uses.
const lapsed = { ...withAddon, whatsappEndsAt: new Date(NOW - 20 * DAY) } as Clinic;
assert.equal(isUnlocked(lapsed, "whatsappBot"), false);
for (const update of [addonUpdate(lapsed, "large"), addonUpdate(lapsed, "small"), switchUpdate(lapsed, "whatsappBot")]) assert.equal(isUnlocked(after(lapsed, update), "whatsappBot"), true);
const ahead = new Date(NOW + 9 * DAY);
assert.equal(addonUpdate({ ...withAddon, whatsappEndsAt: ahead } as Clinic, "large").whatsappEndsAt, ahead, "a running add-on keeps its date when its size changes");

// The branches switch and the agreed number of branches say the same thing.
const oneBranch = clinic("Center", { features: { maxBranches: 1, multiBranch: false } });
assert.equal(canAddBranch(after(oneBranch, switchUpdate(oneBranch, "multiBranch")), 1), true);
const threeAgreed = clinic("Starter", { features: { maxBranches: 3, multiBranch: true } });
assert.equal(tierChangeUpdate(threeAgreed, "Growth").features?.multiBranch, true);

// Two quick edits: each saves only what it changed, so neither erases the other.
assert.deepEqual(onlyChanges(roomy, { features: { ...roomy.features, maxRooms: 4 } }), { "features.maxRooms": 4 });
assert.deepEqual(onlyChanges(roomy, { customPrice: 5 }), { customPrice: 5 });

// --- the owner's figures, in EGP ---
assert.equal(monthlyValue(clinic("Starter")), 399);
assert.equal(monthlyValue(clinic("Growth", { billingCycle: "Yearly" })), 7990 / 12);
assert.equal(monthlyValue(after(growth, addonUpdate(growth, "medium"))), 799 + 499);
assert.equal(monthlyValue({ ...after(growth, addonUpdate(growth, "medium")), whatsappEndsAt: new Date(NOW - DAY) }), 799, "an ended add-on brings nothing");
assert.equal(monthlyValue(clinic("Growth", { customPrice: 6000, billingCycle: "Yearly" })), 500);
assert.equal(monthlyValue(clinic("Premium", { customPrice: 4000, billingCycle: "Yearly" })), 4000 / 12, "VIP: what was agreed");
assert.equal(monthlyValue(clinic("Premium")), 0, "VIP has no list price, so nothing is invented");
assert.equal(monthlyValue(clinic("Free")), 0);

// --- what the panel offers ---
assert.deepEqual(TIERS, ["Free", "Starter", "Growth", "Center", "Premium", "Free Trial"]);
assert.equal(paidPlan(null), null);
assert.equal(planName("something else"), "something else");
for (const t of Object.keys(TIER_LIMITS)) assert.ok(planName(t) && planName(t, true));
console.log("plans: ok");
