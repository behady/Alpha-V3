/**
 * The add-on catalogue and the tier presets must describe the same set of switches.
 *
 * A key in TIER_LIMITS that the catalogue does not list cannot be switched on for any clinic from
 * the superadmin panel and has no name on the locked screen; a catalogue entry that TIER_LIMITS
 * does not know is a switch that does nothing. Both are silent in the browser, so they are
 * caught here.
 *
 * Run: npm run test:features
 */
import assert from "node:assert/strict";
import { FEATURE_CATALOG, isUnlocked, isAnyUnlocked, SUPPORT_WHATSAPP } from "../src/lib/featureCatalog";
import { TIER_LIMITS, hasFeature } from "../src/lib/subscriptions";
import type { Clinic } from "../src/types/saas";

const tierKeys = Object.keys(TIER_LIMITS.Basic.features).sort();
const catalogKeys = FEATURE_CATALOG.map((f) => f.key).sort();
// Retired add-ons: still in TIER_LIMITS so a clinic document that carries the switch parses as
// before, but no longer sold, so not in the catalogue. `marketingDesign` went with the content
// studio on 2026-12-01. `ortho` and `aiOrtho` went with the old Ortho page on 2026-12-22
// (braces instalments are `orthoPlans`, still sold).
const RETIRED = ["marketingDesign", "ortho", "aiOrtho"];
assert.deepEqual(
  catalogKeys,
  tierKeys.filter((k) => !RETIRED.includes(k)),
  "catalogue and TIER_LIMITS list different add-ons"
);
for (const k of RETIRED) {
  assert.ok(tierKeys.includes(k), `${k} must stay in TIER_LIMITS so stored clinic switches still parse`);
}

for (const tier of Object.keys(TIER_LIMITS) as (keyof typeof TIER_LIMITS)[]) {
  assert.deepEqual(Object.keys(TIER_LIMITS[tier].features).sort(), tierKeys, `${tier} preset is missing keys`);
}

for (const f of FEATURE_CATALOG) {
  assert.ok(f.labelEn && f.labelAr && f.descEn && f.descAr, `${f.key} needs both languages`);
  if (f.requires) assert.ok(tierKeys.includes(f.requires), `${f.key} requires unknown ${f.requires}`);
}

assert.match(SUPPORT_WHATSAPP, /^\+20\d{10}$/, "support number must be an Egyptian E.164 mobile");

const clinic = (tier: Clinic["subscriptionTier"], features?: Clinic["features"]): Clinic =>
  ({ id: "c", name: "c", ownerId: "o", subscriptionTier: tier, expiresAt: null, status: "Active", createdAt: null, features }) as Clinic;

// The two WhatsApp add-ons are independent: either one alone opens the inbox, neither implies the other.
assert.equal(isUnlocked(clinic("Basic", { whatsappBot: true }), "whatsappBot"), true);
assert.equal(isUnlocked(clinic("Basic", { whatsappBot: true }), "whatsappIntegration"), false);
assert.equal(isAnyUnlocked(clinic("Basic", { whatsappBot: true }), ["whatsappIntegration", "whatsappBot"]), true);
assert.equal(isAnyUnlocked(clinic("Basic"), ["whatsappIntegration", "whatsappBot"]), false);

// A dependent add-on is off while its parent is off, however its own switch is set.
assert.equal(isUnlocked(clinic("Basic", { aiProactive: true }), "aiProactive"), false);
assert.equal(isUnlocked(clinic("Basic", { aiChat: true, aiProactive: true }), "aiProactive"), true);

// An override wins over the tier in both directions.
assert.equal(isUnlocked(clinic("Premium", { lab: false }), "lab"), false);
assert.equal(isUnlocked(clinic("Basic", { lab: true }), "lab"), true);
assert.equal(isUnlocked(null, "lab"), false);

// Insurance approvals is sold alongside lab tracking: on exactly the plans that include the lab board.
assert.ok(FEATURE_CATALOG.some((f) => f.key === "insurance" && f.group === "modules"), "insurance is a listed module");
for (const tier of Object.keys(TIER_LIMITS) as (keyof typeof TIER_LIMITS)[]) {
  // Free is the exception: ten insurance readings come with it as a one-time sample, the lab does not.
  if (tier === "Free") continue;
  assert.equal(TIER_LIMITS[tier].features.insurance, TIER_LIMITS[tier].features.lab, `${tier}: insurance follows lab`);
}
assert.equal(isUnlocked(clinic("Basic", { insurance: true }), "insurance"), true);

// Ortho instalments is its own switch, separate from `ortho` (case tracking), and off on every
// plan: it changes how a clinic's monthly money reads, so it is only ever switched on per clinic.
assert.ok(FEATURE_CATALOG.some((f) => f.key === "orthoPlans" && f.group === "modules"), "orthoPlans is a listed module");
for (const tier of Object.keys(TIER_LIMITS) as (keyof typeof TIER_LIMITS)[]) {
  assert.equal(TIER_LIMITS[tier].features.orthoPlans, false, `${tier}: orthoPlans must be off`);
  assert.equal(hasFeature(clinic(tier), "orthoPlans"), false, `${tier}: hasFeature(orthoPlans) must be false`);
}
assert.equal(hasFeature(clinic("Premium", { orthoPlans: true }), "orthoPlans"), true);

console.log("featureCatalog: ok");
