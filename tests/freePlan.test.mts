/**
 * The Free plan (owner, 2026-12-24): no end date, reports open, four one-time samples that never
 * renew, small limits, and a WhatsApp link that ends after 30 days or when its samples are used up.
 *
 * Run: npm run test:free-plan
 */
import assert from "node:assert/strict";
import {
  FREE_LIMITS,
  FREE_SAMPLES,
  FREE_USAGE_DOC,
  FREE_WHATSAPP_DAYS,
  canAddPatient,
  canAddRoom,
  creditPeriodKey,
  insuranceEnded,
  isFreePlan,
  isReportInPlan,
  FREE_REPORT_IDS,
  FREE_REFUSALS,
  sampleLeft,
  whatsappSample,
} from "../src/lib/freePlan";
import { TIER_LIMITS, canAddStaff, getAiCreditLimit, hasFeature } from "../src/lib/subscriptions";
import { isUnlocked } from "../src/lib/featureCatalog";
import { REPORT_CATALOG } from "../src/lib/reports/catalog";
import type { Clinic } from "../src/types/saas";

const clinic = (tier: string, features?: Clinic["features"]): Clinic =>
  ({ id: "c", name: "c", ownerId: "o", subscriptionTier: tier, expiresAt: null, status: "Active", createdAt: null, features }) as Clinic;
const free = clinic("Free");
const DAY = 86_400_000;
const now = Date.parse("2027-01-15T10:00:00Z");

// --- which clinics are on it ---
assert.equal(isFreePlan(free), true);
for (const t of ["Free Trial", "Basic", "Pro", "Premium"]) assert.equal(isFreePlan(clinic(t)), false, `${t} is not Free`);
assert.equal(isFreePlan(null), false);

// --- the samples he named ---
assert.deepEqual(FREE_SAMPLES, { saraCredits: 50, reminders: 50, insuranceReads: 10, botReplies: 100 });
assert.equal(getAiCreditLimit(free), 50, "Sara's 50 credits are the plan's credit limit");

// --- open and locked pages ---
for (const k of ["reports", "aiChat", "whatsappIntegration", "whatsappBot", "insurance"] as const) assert.equal(isUnlocked(free, k), true, `${k} is open on Free`);
for (const k of ["lab", "inventory", "attendance", "multiBranch", "aiXray", "aiVoice", "aiReceipts", "whatsappPro", "clinicalPdfs"] as const) assert.equal(isUnlocked(free, k), false, `${k} is locked on Free`);
assert.equal(hasFeature(clinic("Free", { lab: true }), "lab"), true, "a switch from the panel still wins");
assert.deepEqual(Object.keys(TIER_LIMITS["Free"].features).sort(), Object.keys(TIER_LIMITS.Basic.features).sort());

// --- Sara's credits never renew; everybody else's do ---
assert.equal(creditPeriodKey(free, new Date("2027-01-15T00:00:00Z")), FREE_USAGE_DOC);
assert.equal(creditPeriodKey(free, new Date("2029-06-15T00:00:00Z")), FREE_USAGE_DOC, "the same counter years later");
assert.equal(creditPeriodKey(clinic("Pro"), new Date("2027-01-15T00:00:00Z")), "2027-01");
assert.equal(creditPeriodKey(null, new Date("2027-01-15T00:00:00Z")), "2027-01");
assert.doesNotMatch(FREE_USAGE_DOC, /^\d{4}-\d{2}$/, "must never look like a month in the usage screens");

// --- what is left ---
assert.equal(sampleLeft(undefined, "reminders"), 50);
assert.equal(sampleLeft({ reminders: 41 }, "reminders"), 9);
assert.equal(sampleLeft({ reminders: 90 }, "reminders"), 0, "never negative");
assert.equal(sampleLeft({ creditsUsed: 20 }, "saraCredits"), 30, "Sara's count is the credits counter itself");
assert.equal(sampleLeft({ creditsUsed: 60 }, "saraCredits", 100), 40, "a top-up from the panel raises her limit");

// --- insurance closes when its ten readings are used (owner, 2026-12-26) ---
assert.equal(insuranceEnded(free, { insuranceReads: 9 }), false, "one reading left keeps it open");
assert.equal(insuranceEnded(free, { insuranceReads: 10 }), true);
assert.equal(insuranceEnded(free, {}), false, "a new clinic is open");
for (const t of ["Free Trial", "Basic", "Pro", "Premium", "Starter", "Growth", "Center"]) assert.equal(insuranceEnded(clinic(t), { insuranceReads: 99 }), false, `${t} is never closed`);
assert.equal(insuranceEnded(clinic("Free", { insurance: true }), { insuranceReads: 10 }), false, "switched on from the panel, it stays open");
assert.doesNotMatch(FREE_REFUSALS["plan-insurance-used"].en, /type/i, "typing it in is closed too");

// --- limits ---
assert.deepEqual(FREE_LIMITS, { patients: 100, rooms: 1, accounts: 2 });
assert.equal(canAddPatient(free, 99), true);
assert.equal(canAddPatient(free, 100), false, "patient 101 is refused");
assert.equal(canAddPatient(clinic("Basic"), 100_000), true, "no other plan has a patient limit");
assert.equal(canAddRoom(free, 0), true);
assert.equal(canAddRoom(free, 1), false);
assert.equal(canAddRoom(clinic("Free Trial"), 40), true);
assert.equal(canAddStaff(free, 1), true);
assert.equal(canAddStaff(free, 2), false);

// --- the WhatsApp link: 30 days or both gifts gone, the sooner (owner) ---
assert.equal(FREE_WHATSAPP_DAYS, 30);
assert.deepEqual(whatsappSample({}, now), { state: "not_linked" });
assert.deepEqual(whatsappSample({ whatsappLinkedAt: now - 2 * DAY }, now), { state: "on", daysLeft: 28 });
assert.deepEqual(whatsappSample({ whatsappLinkedAt: now - 30 * DAY }, now), { state: "ended", why: "time" });
assert.deepEqual(whatsappSample({ whatsappLinkedAt: now - DAY, reminders: 50 }, now), { state: "on", daysLeft: 29 }, "AI replies are still left");
assert.deepEqual(whatsappSample({ whatsappLinkedAt: now - DAY, botReplies: 100 }, now), { state: "on", daysLeft: 29 }, "reminders are still left");
assert.deepEqual(whatsappSample({ whatsappLinkedAt: now - DAY, reminders: 50, botReplies: 100 }, now), { state: "ended", why: "used" });
assert.deepEqual(whatsappSample({ whatsappLinkedAt: now - DAY, whatsappEndedAt: now - 1 }, now).state, "ended", "once ended it stays ended");

// --- the ten reports of the smallest paid plan ---
assert.equal(new Set(FREE_REPORT_IDS).size, 10);
for (const id of FREE_REPORT_IDS) assert.ok(REPORT_CATALOG.some((r) => r.id === id), `${id} is a real report`);
assert.equal(REPORT_CATALOG.filter((r) => isReportInPlan(free, r.id)).length, 10);
assert.ok(REPORT_CATALOG.every((r) => isReportInPlan(clinic("Basic", { reports: true }), r.id)), "no other plan loses a report");

// --- every refusal says so in both languages, and how to go on ---
for (const reason of Object.keys(FREE_REFUSALS) as (keyof typeof FREE_REFUSALS)[]) {
  assert.ok(FREE_REFUSALS[reason].en.length > 20 && /[\u0600-\u06FF]/.test(FREE_REFUSALS[reason].ar), reason);
}

console.log("freePlan: ok");
