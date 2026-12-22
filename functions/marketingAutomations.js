/**
 * Marketing automations: ALL RETIRED. Every job here keeps its deployed slot and does nothing.
 *
 *  - occasionRadarPush      retired 2026-12-01, with the content studio
 *  - birthdayCampaigns      retired 2026-12-22 (owner): it queued drafts on the Marketing page,
 *  - reviewRequestsNightly  which was removed that day, and never made one for a real clinic.
 *                           The Google review message itself is /api/automation/reviews, untouched.
 *  - leadSpeedAlerts        retired 2026-12-22 (owner): "a lead is waiting" sent staff to the Leads
 *                           page, also removed, and nobody could mark a lead answered any more.
 *
 * The exports and their schedules stay on purpose: the CI functions deploy runs without --force,
 * and firebase-tools refuses (non-interactive) to delete a deployed function that has vanished from
 * the code, which would abort every functions deploy. Deleting them for good is an owner step (a
 * manual run of deploy-functions.yml with `allow_deletions`), after which this file can go.
 */

const { onSchedule } = require("firebase-functions/v2/scheduler");

const TIMEZONE = process.env.CLINIC_TIMEZONE || "Africa/Cairo";

exports.reviewRequestsNightly = onSchedule(
  { schedule: "30 20 * * *", timeZone: TIMEZONE, timeoutSeconds: 540, memory: "256MiB" },
  async () => {
    console.log("reviewRequestsNightly retired — the Marketing page was removed");
  }
);

exports.birthdayCampaigns = onSchedule(
  { schedule: "30 9 * * *", timeZone: TIMEZONE, timeoutSeconds: 540, memory: "256MiB" },
  async () => {
    console.log("birthdayCampaigns retired — the Marketing page was removed");
  }
);

exports.leadSpeedAlerts = onSchedule(
  { schedule: "*/10 9-22 * * *", timeZone: TIMEZONE, timeoutSeconds: 300, memory: "256MiB" },
  async () => {
    console.log("leadSpeedAlerts retired — the Leads page was removed");
  }
);

exports.occasionRadarPush = onSchedule(
  { schedule: "15 10 * * *", timeZone: TIMEZONE, timeoutSeconds: 300, memory: "256MiB" },
  async () => {
    console.log("occasionRadarPush retired — marketing analysis replaced the content studio");
  }
);
