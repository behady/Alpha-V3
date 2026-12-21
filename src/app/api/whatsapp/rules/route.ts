import { NextResponse } from "next/server";
import { requireAdminUser, requireStaffUser } from "@/lib/apiStaffAuth";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { cleanScripts } from "@/lib/bot/scripts";
import { learningModel } from "@/lib/bot/learn/model";
import { findClashes } from "@/lib/bot/rules/clashCheck";
import { listVersions, loadRules, restoreVersion, saveRules } from "@/lib/bot/rules/store";
import { cleanRules } from "@/lib/bot/rules/types";
import type { BotFacts, BotScript } from "@/types/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The Bot rules page.
 *   GET  ?clinicId                  the rules, whether the clinic is switched to them, the versions
 *   PUT  { clinicId, rules, force } clashes first (unless force), else saved as a new version
 *   POST { clinicId, restore: n }   go back to version n (saved as a new version, so it can be undone)
 */

const clinicOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const whoOf = (a: { uid: string; name?: string | null }) => (a.name || "").trim() || a.uid;

export async function GET(request: Request) {
  const clinicId = clinicOf(new URL(request.url).searchParams.get("clinicId"));
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required." }, { status: 400 });
  const authz = await requireStaffUser(request, clinicId);
  if (!authz.ok) return authz.response;
  const [rules, versions, settings] = await Promise.all([loadRules(clinicId), listVersions(clinicId), adminClinicDoc(clinicId, "settings", "whatsapp").get()]);
  return NextResponse.json({
    ok: true,
    rules: rules ?? cleanRules({}).rules,
    live: settings.data()?.botRulesLive === true,
    switchedAtMs: typeof settings.data()?.botRulesSwitchedAtMs === "number" ? settings.data()?.botRulesSwitchedAtMs : null,
    versions,
    overflow: [],
  });
}

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { clinicId?: unknown; rules?: unknown; force?: unknown };
  const clinicId = clinicOf(body.clinicId);
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required." }, { status: 400 });
  const authz = await requireAdminUser(request, clinicId);
  if (!authz.ok) return authz.response;

  const { rules, overflow } = cleanRules(body.rules);
  if (body.force !== true) {
    const model = learningModel();
    if (model) {
      const s = (await adminClinicDoc(clinicId, "settings", "whatsapp").get()).data() || {};
      const facts = (s.botFacts && typeof s.botFacts === "object" ? s.botFacts : {}) as BotFacts;
      const scripts = cleanScripts(Array.isArray(s.botScripts) ? (s.botScripts as BotScript[]) : []);
      const clashes = await findClashes(rules, facts, scripts, model);
      if (clashes.length) return NextResponse.json({ ok: true, clashes, overflow });
    }
  }
  const saved = await saveRules(clinicId, rules, whoOf(authz));
  return NextResponse.json({ ok: true, saved: true, version: saved.version, clashes: [], overflow });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { clinicId?: unknown; restore?: unknown };
  const clinicId = clinicOf(body.clinicId);
  if (!clinicId) return NextResponse.json({ ok: false, error: "clinicId is required." }, { status: 400 });
  const authz = await requireAdminUser(request, clinicId);
  if (!authz.ok) return authz.response;
  const n = typeof body.restore === "number" && Number.isInteger(body.restore) && body.restore > 0 ? body.restore : 0;
  if (!n) return NextResponse.json({ ok: false, error: "Which version?" }, { status: 400 });
  const restored = await restoreVersion(clinicId, n, whoOf(authz));
  if (!restored) return NextResponse.json({ ok: false, error: "That version is not kept any more." }, { status: 404 });
  return NextResponse.json({ ok: true, saved: true, version: restored.version });
}
