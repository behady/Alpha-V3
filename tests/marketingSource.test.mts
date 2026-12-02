/**
 * Marketing source helpers: where a new patient came from (a clinic source, or a Meta ad).
 *
 *   npx tsx tests/marketingSource.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  adDisplayName,
  adOptionValue,
  adSourceLabel,
  applySourceHint,
  buildAdSources,
  optionValueFor,
  phoneVariants,
  sourceFields,
  sourceForBotPatient,
  sourceForLead,
  sourceHint,
} from "../src/lib/marketing/patientSource";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

eq(adDisplayName("Whitening 1000", "120211"), "Whitening 1000", "headline wins");
eq(adDisplayName("", "120211223344556677"), "Ad …556677", "no headline: last 6 of the id");
eq(adDisplayName(null, null), "Ad", "nothing known");
eq(adSourceLabel("Whitening", true), "إعلان: Whitening", "arabic label");
eq(adSourceLabel("Whitening", false), "Ad: Whitening", "english label");
eq(adOptionValue({ name: "B" }), "ad:name:B", "name-only option value");
const ads = [{ id: "120211", name: "Whitening", lastSeen: "2026-11-30" }];
eq(sourceFields("ad:120211", ads), { referral: "Meta ads", referralAd: { id: "120211", name: "Whitening" } }, "ad option → Meta ads + ad");
eq(sourceFields("Walk-in", ads), { referral: "Walk-in" }, "plain source has no referralAd key at all");
ok(!("referralAd" in sourceFields("Google", ads)), "never an undefined key (Firestore rejects it)");
eq(optionValueFor("Meta ads", { id: "120211", name: "Whitening" }), "ad:120211", "edit screen re-selects the ad");
eq(optionValueFor("Walk-in", undefined), "Walk-in", "plain source round-trips");
// An old import stored a number as the referral: the patient edit screen must not throw on it.
eq(optionValueFor(5 as unknown as string, undefined), "5", "a numeric referral reads as its text");
eq(optionValueFor(null as unknown as string, undefined), "", "a null referral reads as no source");
const selectSource = readFileSync(join(process.cwd(), "src/components/marketing/PatientSourceSelect.tsx"), "utf8");
ok(/const value = String\(rawValue \?\? ""\);/.test(selectSource), "the picker reads its value as text before using it as one");
eq(sourceForBotPatient({ ad: { headline: "Implant offer", sourceId: "999" } }), { referral: "Meta ads", referralAd: { id: "999", name: "Implant offer" } }, "bot patient from an ad");
eq(sourceForBotPatient({ ad: null }), { referral: "WhatsApp" }, "bot patient, no ad");
eq(sourceForLead({ source: "Meta ads", meta: { adName: "Ortho", adId: "777", campaignName: "Nov ortho" } }), { referral: "Meta ads", referralAd: { id: "777", name: "Ortho", campaignName: "Nov ortho" } }, "form lead with names");
eq(sourceForLead({ source: "Meta ads", meta: { adName: "Whitening", sourceId: "555" } }), { referral: "Meta ads", referralAd: { id: "555", name: "Whitening" } }, "chat lead uses sourceId");
eq(sourceForLead({ source: "Friend referral", meta: null }), { referral: "Friend referral" }, "non-ad lead");
const built = buildAdSources([
  { id: "1", name: "A", day: "2026-11-01" }, { id: "1", name: "A", day: "2026-11-20" },
  { id: null, name: "B", day: "2026-11-10" }, { id: "2", name: "Old", day: "2026-08-01" },
], "2026-12-01");
eq(built.map((a) => [a.id, a.lastSeen]), [["1", "2026-11-20"], ["name:B", "2026-11-10"]], "dedupe, newest first, 60-day window");
eq(phoneVariants("01001234567"), ["+201001234567", "201001234567", "01001234567"], "three shapes");
eq(phoneVariants(""), [], "empty phone, no variants");
eq(sourceHint({ ad: { headline: "W", sourceId: "5" } }, []), { referral: "Meta ads", referralAd: { id: "5", name: "W" } }, "chat ad wins");
eq(sourceHint(null, [{ source: "Meta ads", meta: { adName: "X", adId: "9" }, createdAtMs: 2 }, { source: "Google", meta: null, createdAtMs: 1 }]), { referral: "Google" }, "earliest lead wins");
eq(sourceHint(null, []), null, "nothing known");

const adHint = { referral: "Meta ads", referralAd: { id: "5", name: "W" } };
eq(applySourceHint("", adHint, false), { value: "ad:5", hintText: "From ad: W" }, "empty choice + ad hint fills it (EN)");
eq(applySourceHint("", adHint, true), { value: "ad:5", hintText: "من إعلان: W" }, "empty choice + ad hint fills it (AR)");
eq(applySourceHint("", { referral: "Google" }, false)?.value, "Google", "plain lead source fills the select");
eq(applySourceHint("Walk-in", adHint, false), null, "a chosen source is never overwritten");
eq(applySourceHint("", null, false), null, "no hint, no change");

console.log(`marketingSource: ${checks} checks passed`);
