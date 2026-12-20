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
const st = readSettingsBody({ clinicId: "C1", settings: { targetCpb: "150", mode: "autopilot" } });
ok(st.ok && st.settings.targetCpb === 150 && st.settings.mode === "off", "settings cleaned, mode stays off");
eq(readSettingsBody({ clinicId: "C1" }).ok, false, "settings required");

// Permission in the catalogue
const ids = JSON.stringify(PERMISSIONS_CATALOG);
ok(ids.includes('"marketing.ads"'), "marketing.ads is in the catalogue");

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

console.log(`ads routes: ${checks} checks passed`);
