/**
 * Media buying part 1: ad labels and the per-clinic ads settings are cleaned before they are stored.
 *
 *   npx tsx tests/adsLabelsSettings.test.mts
 */
import assert from "node:assert/strict";
import { cleanLabels, labelText, LABEL_OPTIONS } from "../src/lib/ads/labels";
import { cleanSettings, DEFAULT_TUNED, modeChange, AUTOPILOT_AFTER_DAYS } from "../src/lib/ads/settings";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };

// Labels
eq(cleanLabels({ angle: "patient_review", format: "video", person: "patient", opening: "question", destination: "whatsapp", service: "  زراعة  " }),
  { angle: "patient_review", format: "video", person: "patient", opening: "question", destination: "whatsapp", service: "زراعة" }, "valid labels kept");
eq(cleanLabels({ angle: "magic", format: "hologram", junk: 1 }), {}, "unknown values dropped");
eq(cleanLabels(null), {}, "garbage is empty");
eq(cleanLabels({ service: "x".repeat(100) }).service?.length, 60, "service trimmed to 60");
eq(labelText("angle", "patient_review", true), "رأي مريض", "Arabic label");
eq(labelText("format", "offer_design", false), "Offer design", "English label");
eq(LABEL_OPTIONS.angle.length, 6, "six angles");

// Settings
const s = cleanSettings({ targetCpb: "150", monthlyCap: -5, dailyCap: "abc", mode: "autopilot", tuned: { judgeAfterX: 2, weakAtX: 1 } });
eq(s.targetCpb, 150, "money from a string");
eq(s.monthlyCap, null, "negative money is null");
eq(s.dailyCap, null, "non-numeric money is null");
eq(s.mode, "autopilot", "autopilot is a mode now (the route decides if it is allowed)");
eq(cleanSettings({ mode: "advisor" }).mode, "advisor", "advisor kept");
eq(cleanSettings({ mode: "autopilot" }).mode, "autopilot", "autopilot kept");
eq(cleanSettings({ mode: "boss" }).mode, "off", "unknown mode → off");
eq(cleanSettings({ advisorSince: 123 }).advisorSince, 123, "advisorSince read back");

// The mode change: advisor starts the clock; autopilot only after a week of it.
const D = 86_400_000, T = Date.parse("2026-12-20T09:00:00Z");
eq(AUTOPILOT_AFTER_DAYS, 7, "a week in advisor first");
eq(modeChange(null, "advisor", T), { ok: true, advisorSince: T }, "advisor starts the clock");
eq(modeChange(cleanSettings({ mode: "advisor", advisorSince: T - 3 * D }), "advisor", T), { ok: true, advisorSince: T - 3 * D }, "staying in advisor keeps the clock");
eq(modeChange(cleanSettings({ mode: "advisor", advisorSince: T - 3 * D }), "autopilot", T), { ok: false, reason: "autopilot_locked", daysLeft: 4 }, "3 days in: 4 to go");
eq(modeChange(cleanSettings({ mode: "advisor", advisorSince: T - 7 * D }), "autopilot", T), { ok: true, advisorSince: T - 7 * D }, "7 days: autopilot allowed");
eq(modeChange(cleanSettings({ mode: "off" }), "autopilot", T), { ok: false, reason: "autopilot_locked", daysLeft: 7 }, "straight from off: locked");
eq(modeChange(cleanSettings({ mode: "autopilot", advisorSince: T - 20 * D }), "advisor", T), { ok: true, advisorSince: T - 20 * D }, "back to advisor keeps the clock");
eq(modeChange(cleanSettings({ mode: "autopilot", advisorSince: T - 20 * D }), "off", T), { ok: true, advisorSince: null }, "off resets the clock");
eq(cleanSettings({ managedCampaignIds: ["123", " 456 ", "x9", 7, "123"] }).managedCampaignIds, ["123", "456"], "managed ids: digits, trimmed, no repeats");
eq(cleanSettings({}).managedCampaignIds, [], "none managed by default");
eq(cleanSettings({ managedCampaignIds: Array.from({ length: 80 }, (_, i) => String(1000 + i)) }).managedCampaignIds.length, 50, "50 at most");
eq(s.tuned.weakAtX, 2.5, "weakAtX at least judgeAfterX + 0.5");
eq(cleanSettings(undefined).tuned, DEFAULT_TUNED, "missing tuned values are the defaults");
eq(DEFAULT_TUNED, { judgeAfterX: 2, weakAtX: 3, winnerMinDays: 5, winnerMinBookings: 2, minAgeDays: 3, fatigueFrequency: 3, fatigueCtrDrop: 0.2, windowDays: 28 }, "spec starting values");
eq(cleanSettings({ tuned: { judgeAfterX: 9, windowDays: 2, fatigueCtrDrop: 0.9 } }).tuned.judgeAfterX, 5, "judgeAfterX clamped to 5");
eq(cleanSettings({ tuned: { windowDays: 2 } }).tuned.windowDays, 7, "windowDays clamped to 7");
eq(cleanSettings({ tuned: { fatigueCtrDrop: 0.9 } }).tuned.fatigueCtrDrop, 0.6, "fatigueCtrDrop clamped to 0.6");
eq(cleanSettings({ tuned: { winnerMinBookings: "x" } }).tuned.winnerMinBookings, 2, "unreadable tuned value is the default");

console.log(`ads labels + settings: ${checks} checks passed`);
