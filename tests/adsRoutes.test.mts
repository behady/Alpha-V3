/**
 * Media buying part 1: the ads API. Bodies are read by pure helpers (tested here); each route is
 * pinned to the `marketing.ads` permission and the marketing add-on by its source.
 *
 *   npx tsx tests/adsRoutes.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readLabelsBody, readSettingsBody } from "../src/lib/ads/requests";
import { PERMISSIONS_CATALOG } from "../src/config/permissionsCatalog";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// Bodies
eq(readLabelsBody({ clinicId: " C1 ", adId: "6001", labels: { angle: "fear_pain", junk: 1 } }), { ok: true, clinicId: "C1", adId: "6001", labels: { angle: "fear_pain" } }, "labels cleaned");
eq(readLabelsBody({ clinicId: "C1", adId: "a/b", labels: {} }).ok, false, "an ad id with a slash is refused");
eq(readLabelsBody({ clinicId: "C1", adId: "name:Summer smile", labels: {} }).ok, true, "a name: key is allowed");
eq(readLabelsBody({ adId: "1" }).ok, false, "clinicId required");
const st = readSettingsBody({ clinicId: "C1", settings: { targetCpb: "150", mode: "boss" } });
ok(st.ok && st.settings.targetCpb === 150 && st.settings.mode === "off", "settings cleaned, an unknown mode is off");
eq(readSettingsBody({ clinicId: "C1" }).ok, false, "settings required");

// Permission in the catalogue
const ids = JSON.stringify(PERMISSIONS_CATALOG);
ok(!ids.includes('"marketing.ads"'), "marketing.ads is off the team list while the Ads tab is removed (2026-12-21)");

// Routes
for (const p of ["src/app/api/marketing/ads/route.ts", "src/app/api/marketing/ads/labels/route.ts", "src/app/api/marketing/ads/settings/route.ts", "src/app/api/marketing/ads/structure/route.ts"]) {
  const r = src(p);
  ok(/requireStaffPermission\(request, clinicId, "marketing\.ads"/.test(r), `${p}: gated on marketing.ads`);
  ok(/clinicHasFeature\(clinicId, "marketingText"\)/.test(r), `${p}: needs the marketing add-on`);
  ok(!/graph\.facebook\.com|metaSpendServer|setDailyBudget|setStatus/.test(r), `${p}: never writes to Meta`);
}
ok(/writeHistory\(/.test(src("src/app/api/marketing/ads/labels/route.ts")) && /area: "ad_labels"/.test(src("src/app/api/marketing/ads/labels/route.ts")), "label changes are in history");
ok(/writeHistory\(/.test(src("src/app/api/marketing/ads/settings/route.ts")) && /area: "ads_settings"/.test(src("src/app/api/marketing/ads/settings/route.ts")), "settings changes are in history");
ok(/loadClinicScores\(clinicId\)/.test(src("src/app/api/marketing/ads/route.ts")), "GET reads the newest scores");

// Part 2: the Advisor routes.
for (const p of ["approve", "reject", "undo", "stop-all"]) {
  const r = src(`src/app/api/marketing/ads/${p}/route.ts`);
  ok(/await adsGate\(request, clinicId\)/.test(r), `${p}: gated on marketing.ads and the add-on`);
}
const gate = src("src/lib/ads/routeGate.ts");
ok(/requireStaffPermission\(request, clinicId, "marketing\.ads"\)/.test(gate) && /clinicHasFeature\(clinicId, "marketingText"\)/.test(gate), "the gate checks both");
ok(/b\.confirm !== "STOP"/.test(src("src/app/api/marketing/ads/stop-all/route.ts")), "stop all needs an explicit confirm");
ok(/usageDay\(new Date\(now\)\)/.test(src("src/app/api/marketing/ads/approve/route.ts")), "approve only for today's suggestions");
ok(!/setDailyBudget|setStatus|runOps/.test(src("src/app/api/marketing/ads/reject/route.ts")), "reject never touches Meta");
const applySrv = src("src/lib/ads/applyServer.ts");
ok(applySrv.indexOf('set({ mode: "off"') < applySrv.indexOf("planStopAll("), "stop all switches the mode off before touching Meta");

ok(/structure = afterOp\(structure, plan\.op\)/.test(applySrv), "approve-all re-checks each move after the one before");

// Part 3: autopilot only after a week in advisor, and the clock is the server's.
const settingsRoute = src("src/app/api/marketing/ads/settings/route.ts");
ok(/modeChange\(/.test(settingsRoute) && /status: 409/.test(settingsRoute), "the settings route refuses a locked autopilot");
ok(/advisorSince: _client/.test(settingsRoute), "a client-sent advisorSince is thrown away");

console.log(`ads routes: ${checks} checks passed`);
