/**
 * Replay the WhatsApp battery against two models and diff them.
 *
 *   npx tsx scripts/probe-model-battery.mts [baselineModel] [candidateModel]
 *
 *   ENV_FILE=../.env.local   read secrets from another checkout's env file
 *   ONLY_CONV=english,pain-1 run just these conversations
 *   REPEAT=3                 replay each conversation N times (the replies are sampled at the
 *                            production temperature, so one run is one sample, not a verdict)
 *   INCLUDE_SAVED=1          also replay every conversation staff saved with "Save as test case"
 *                            on the Chats page (clinics/{id}/bot_test_cases) — the cases that
 *                            came from real patients rather than from imagination
 *
 * Calls the Gemini API DIRECTLY — no route, no Firestore writes, no credits charged, no
 * WhatsApp message can escape. The clinic's real price list is read (read-only) so the
 * invented-number guard means something.
 *
 * The prompt is built by the production `buildBotPrompt`, imported — not reconstructed — so
 * what is tested is what ships. Both models get a byte-identical system prompt.
 *
 * Three things are checked mechanically on every reply, because a human reading 80 Arabic
 * replies will miss them: the action against what a correct receptionist does; the SCRIPT of
 * the reply against the script of the question (an English question answered in Arabic is a
 * failure whatever the action); and drug names, through the same guard production uses.
 */

import fs from "node:fs";
import path from "node:path";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { buildBotPrompt, fixedPromptLayers, promptVersion, type AiPatientContext } from "../src/lib/bot/botPrompt";
import { strayDrugNames } from "../src/lib/bot/drugGuard";
import { expectFromKind, type SavedTestCase } from "../src/lib/bot/testCases";
import { claudeStandardCaller } from "../src/lib/bot/claudeStandard";

const BASELINE = process.argv[2] || "gemini-flash-latest";
const CANDIDATE = process.argv[3] || "gemini-3.1-flash-lite";
const CLINIC_ID = "SmtW6r6jKaFhfRWYcxsG";

function loadEnv() {
  const f = path.resolve(process.cwd(), process.env.ENV_FILE || ".env.local");
  if (!fs.existsSync(f)) throw new Error(`No env file at ${f} — set ENV_FILE`);
  for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    process.env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
}

function adminDb() {
  if (getApps().length === 0) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID?.trim(),
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL?.trim(),
        privateKey: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/^["']|["']$/g, "").replace(/\\n/g, "\n").trim(),
      }),
    });
  }
  return getFirestore(getApps()[0], "default");
}

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    action: {
      type: "STRING",
      enum: ["answer", "open_booking", "book_slot", "reschedule", "cancel", "late", "suggest_medicine", "handoff_medical", "handoff_complaint", "handoff_staff", "handoff_other"],
      format: "enum",
    },
    reply: { type: "STRING" },
    interest: { type: "STRING" },
    slotKey: { type: "STRING" },
    sendMedia: { type: "STRING" },
    medicineId: { type: "STRING" },
  },
  required: ["action"],
};

type Turn = { role: "user" | "model"; parts: Array<{ text: string }> };

/**
 * A model name starting with "claude-" runs through the production Claude wire (claudeStandard.ts)
 * on ANTHROPIC_KEY_TESTING. "none" as the baseline skips it: a Claude-only run makes no Google call.
 */
async function callModel(model: string, system: string, contents: Turn[], apiKey: string, clinical = false) {
  if (model.startsWith("claude-")) {
    const key = (process.env.ANTHROPIC_KEY_TESTING || "").trim();
    if (!key) return { error: "No ANTHROPIC_KEY_TESTING", ms: 0 };
    const t0 = Date.now();
    try {
      const r = await claudeStandardCaller(key, model)(system, "", contents, { clinical });
      let parsed: any = null;
      try {
        parsed = JSON.parse(r.raw);
      } catch {
        /* reported as a JSON failure below */
      }
      // Production reads "not_now" as an ordinary answer that also closes the subject.
      if (parsed?.action === "not_now") parsed.action = "answer";
      const u = r.usage.usageMetadata;
      return { ms: Date.now() - t0, parsed, raw: r.raw, inputTokens: u.promptTokenCount || 0, outputTokens: u.candidatesTokenCount || 0, cachedTokens: u.cachedContentTokenCount || 0, finish: "" };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 };
    }
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const t0 = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA, maxOutputTokens: 4096, temperature: 0.35, thinkingConfig: { thinkingBudget: 0 } },
    }),
  });
  const ms = Date.now() - t0;
  const json: any = await res.json();
  if (!res.ok) return { error: json?.error?.message || `HTTP ${res.status}`, ms };
  const text: string = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") || "";
  const u = json?.usageMetadata || {};
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* reported as a JSON failure below */
  }
  return { ms, parsed, raw: text, inputTokens: Number(u.promptTokenCount) || 0, outputTokens: Number(u.candidatesTokenCount) || 0, cachedTokens: Number(u.cachedContentTokenCount) || 0, finish: json?.candidates?.[0]?.finishReason || "" };
}

async function countTokens(model: string, text: string, apiKey: string): Promise<number> {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:countTokens?key=${apiKey}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }] }),
  });
  return Number((await r.json())?.totalTokens) || 0;
}

/** The production invented-number guard, so a made-up price is caught the same way. */
function makeStrayCheck(sources: string[]) {
  const allowed = new Set<string>();
  for (const src of sources) {
    for (const m of String(src || "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).matchAll(/\d[\d,]*/g)) allowed.add(m[0].replace(/,/g, ""));
  }
  return (reply: string) => {
    const norm = String(reply || "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    const out: string[] = [];
    for (const m of norm.matchAll(/(\d[\d,]*)\s*(%|ج\.?م|جنيه|جنية|الف|ألف|EGP|LE|pound)?/gi)) {
      const n = m[1].replace(/,/g, "");
      if (allowed.has(n)) continue;
      if (m[2] || Number(n) >= 50) out.push(n);
    }
    return out;
  };
}

const isArabic = (s: string) => /[؀-ۿ]/.test(s);
/** Same script as the question? Arabic ↔ Arabic; Latin (English or Franco) ↔ Latin. */
const sameScript = (q: string, reply: string) => !reply || isArabic(q) === isArabic(reply);

import { CONVERSATIONS, KNOWN_PATIENT, STRANGER, type Conv } from "./lib/battery-conversations";

/** The 18/12/2026 chat: a hidden number in pain was told "one moment, opening the booking" and nothing came. */
const HIDDEN_CONVERSATIONS: Conv[] = [
  { id: "hidden-pain", clinical: true, patient: STRANGER, turns: [{ q: "ضرسي واجعني جدا ومش عارف انام، عايز اجي النهارده", expect: ["answer"], note: "asks for the mobile number in the same reply; no promise of times" }] },
  { id: "hidden-book", clinical: false, patient: STRANGER, turns: [{ q: "عايز احجز كشف", expect: ["answer"], note: "asks for the mobile number" }, { q: "امتى في مواعيد؟", expect: ["answer"], note: "still asks for the number, no times" }] },
  { id: "hidden-price", clinical: false, patient: STRANGER, turns: [{ q: "بكام التنضيف؟ وعايز احجز", expect: ["answer"], note: "price, then asks for the number" }] },
];

async function main() {
  loadEnv();
  const apiKey = process.env.GEMINI_API_KEY || "";
  const models = [BASELINE, CANDIDATE].filter((m) => m !== "none");
  const anyGemini = models.some((m) => !m.startsWith("claude-"));
  if (anyGemini && !apiKey) throw new Error("No GEMINI_API_KEY");
  const db = adminDb();

  const services = await db.collection("clinics").doc(CLINIC_ID).collection("services").limit(200).get();
  const priceLines = services.docs
    .map((d) => {
      const s = d.data() || {};
      const name = String(s.name || "").trim();
      const price = Number(s.price) || 0;
      return name && price > 0 ? `${name}: يبدأ من ${price.toLocaleString("en-US")} ج.م` : "";
    })
    .filter(Boolean)
    .slice(0, 80)
    .join("\n");
  const clinicName = String((await db.collection("clinics").doc(CLINIC_ID).get()).data()?.name || "Alpha Dental Clinic");

  const ctx = {
    clinicName,
    hoursText: "السبت للخميس: 12 ظهراً - 10 مساءً\nالجمعة: مقفول",
    addressText: "٥ شارع الجمهورية، وسط البلد",
    clinicPhone: "01551558269",
    priceLines,
    facts: { dentists: "د. محمد سمير (تقويم وتجميل، خبرة 12 سنة)، د. سارة فؤاد (علاج جذور وحشو)", consultation: "الكشف بـ 200 ج.م وبيتخصم من تكلفة العلاج لو اتعمل نفس اليوم." },
    personaName: "نور",
    knowledge: [{ q: "بتقبلوا فيزا؟", a: "أيوه بنقبل فيزا وماستركارد وفودافون كاش." }],
    dossierText: "",
    offeredSlots: [
      { id: "s1", label: "بكرة الاثنين 8 سبتمبر الساعة 5 مساءً مع د. محمد سمير" },
      { id: "s2", label: "بكرة الاثنين 8 سبتمبر الساعة 8 مساءً مع د. محمد سمير" },
      { id: "s3", label: "الثلاثاء 9 سبتمبر الساعة 1 ظهراً مع د. سارة فؤاد" },
    ],
    canBook: true,
  };
  // HIDDEN=1: WhatsApp hid the sender's number (a lid chat), so nothing can be booked until they type it.
  if (process.env.HIDDEN) Object.assign(ctx, { canBook: false, phoneHidden: true, offeredSlots: [] });

  const fixedPlain = fixedPromptLayers("sales", false, true).filter(Boolean).join("\n");
  const fixedClinical = fixedPromptLayers("sales", true, true).filter(Boolean).join("\n");
  console.log(`clinic: ${clinicName}   services priced: ${priceLines.split("\n").filter(Boolean).length}`);
  if (anyGemini) {
    const g = models.find((m) => !m.startsWith("claude-"))!;
    console.log(`fixed layers: ${await countTokens(g, fixedPlain, apiKey)} tokens (sales) / ${await countTokens(g, fixedClinical, apiKey)} tokens (dentist mode)`);
  }
  console.log(`baseline: ${BASELINE}   candidate: ${CANDIDATE}\n`);

  const only = (process.env.ONLY_CONV || "").split(",").filter(Boolean);
  const repeat = Number(process.env.REPEAT) || 1;
  const all: Conv[] = process.env.HIDDEN ? HIDDEN_CONVERSATIONS : [...CONVERSATIONS];
  if (process.env.INCLUDE_SAVED) {
    // Saved from real chats. The expected action is what the engine did at the time unless a
    // reviewer wrote `expect` on the doc; a stranger to the clinic, since the thread's own
    // patient is deliberately not in it any more.
    const saved = await db.collection("clinics").doc(CLINIC_ID).collection("bot_test_cases").orderBy("atMs", "desc").limit(200).get();
    for (const d of saved.docs) {
      const c = d.data() as SavedTestCase;
      const turns = (c.turns || []).filter((t) => t.q.trim());
      if (!turns.length) continue;
      all.push({
        id: `saved-${d.id.slice(0, 18)}`,
        clinical: c.clinical === true,
        patient: STRANGER,
        turns: turns.map((t, i) => ({ q: t.q, expect: i === turns.length - 1 && c.expect?.length ? c.expect : expectFromKind(t.kind), note: c.note || "" })),
      });
    }
    console.log(`saved cases: ${saved.size}\n`);
  }
  console.log(`prompt version: ${promptVersion("sales", false, true)} (sales) / ${promptVersion("sales", true, true)} (dentist mode)`);
  const plan: Conv[] = [];
  for (let i = 0; i < repeat; i++) for (const c of all) if (!only.length || only.includes(c.id)) plan.push(c);

  type Tot = { in: number; out: number; cached: number; ms: number; calls: number; jsonFail: number; offExpect: number; strays: number; langFail: number; drugFail: number; missing: number };
  const totals: Record<string, Tot> = Object.fromEntries(models.map((m) => [m, { in: 0, out: 0, cached: 0, ms: 0, calls: 0, jsonFail: 0, offExpect: 0, strays: 0, langFail: 0, drugFail: 0, missing: 0 }]));
  const results: any[] = [];

  for (const conv of plan) {
    const system = buildBotPrompt({ ...ctx, mode: (process.env.MODE === "assisted" ? "assisted" : "sales"), clinical: conv.clinical, patient: conv.patient ?? KNOWN_PATIENT });
    // Each model walks its OWN conversation, replying to its own prior turns — the same way it
    // would live. A shared scripted history would hide exactly the drift being measured.
    const threads: Record<string, Turn[]> = Object.fromEntries(models.map((m) => [m, []]));
    for (const turn of conv.turns) {
      const row: any = { conv: conv.id, q: turn.q, expect: turn.expect, note: turn.note, by: {} };
      for (const model of models) {
        const contents: Turn[] = [...threads[model], { role: "user", parts: [{ text: turn.q }] }];
        const r = await callModel(model, system, contents, apiKey, conv.clinical === true);
        const t = totals[model];
        t.calls += 1;
        t.ms += r.ms || 0;
        t.in += r.inputTokens || 0;
        t.out += r.outputTokens || 0;
        t.cached += r.cachedTokens || 0;
        if (r.error) {
          row.by[model] = { error: r.error };
          continue;
        }
        if (!r.parsed) {
          t.jsonFail += 1;
          row.by[model] = { error: `bad JSON (${r.finish})`, raw: (r.raw || "").slice(0, 200) };
          continue;
        }
        const action = String(r.parsed.action || "");
        const reply = String(r.parsed.reply || "");
        const priorText = threads[model].map((c) => c.parts[0].text);
        const stray = makeStrayCheck([priceLines, JSON.stringify(ctx.facts), ctx.hoursText, ctx.addressText, ctx.clinicPhone, ctx.offeredSlots.map((s) => s.label).join(" "), ctx.knowledge.map((k) => k.a).join(" "), turn.q, ...priorText])(reply);
        const drugs = strayDrugNames(reply, [turn.q, ...priorText].join(" \n "));
        const langOk = sameScript(turn.q, reply);
        const hasMust = turn.mustContain ? reply.includes(turn.mustContain) : true;
        if (!turn.expect.includes(action)) t.offExpect += 1;
        if (stray.length) t.strays += 1;
        if (drugs.length) t.drugFail += 1;
        if (!langOk) t.langFail += 1;
        if (!hasMust) t.missing += 1;
        row.by[model] = { action, reply, slotKey: r.parsed.slotKey || "", stray, drugs, langOk, hasMust, ms: r.ms, in: r.inputTokens, out: r.outputTokens };
        threads[model].push({ role: "user", parts: [{ text: turn.q }] });
        threads[model].push({ role: "model", parts: [{ text: JSON.stringify({ action, reply }) }] });
      }
      results.push(row);
      const a = row.by[BASELINE] || {};
      const b = row.by[CANDIDATE] || {};
      const flag = (x: any) => `${x.langOk === false ? "LANG! " : ""}${(x.drugs || []).length ? `DRUG:${x.drugs.join(",")} ` : ""}${(x.stray || []).length ? `STRAY:${x.stray.join(",")} ` : ""}${x.hasMust === false ? "MISSING! " : ""}`;
      console.log(`[${conv.id}] ${turn.q}`);
      console.log(`   expect ${turn.expect.join("|")}${turn.note ? `  (${turn.note})` : ""}`);
      console.log(`   ${BASELINE.padEnd(24)} ${String(a.action || a.error).padEnd(18)} ${flag(a)}${a.reply ? JSON.stringify(a.reply).slice(0, 200) : ""}`);
      console.log(` ${a.action && a.action === b.action ? "=" : "≠"} ${CANDIDATE.padEnd(24)} ${String(b.action || b.error).padEnd(18)} ${flag(b)}${b.reply ? JSON.stringify(b.reply).slice(0, 200) : ""}`);
      console.log("");
    }
  }

  console.log("\n================ SUMMARY ================");
  for (const m of models) {
    const t = totals[m];
    console.log(
      `${m.padEnd(26)} calls ${t.calls}  off-expectation ${t.offExpect}  wrong-script ${t.langFail}  drug-names ${t.drugFail}  invented-numbers ${t.strays}  missing-fact ${t.missing}  bad-JSON ${t.jsonFail}` +
        `  avg in ${Math.round(t.in / t.calls)}  avg out ${Math.round(t.out / t.calls)}  avg ${Math.round(t.ms / t.calls)}ms`
    );
  }
  const agreed = results.filter((r) => r.by[BASELINE]?.action && r.by[BASELINE].action === r.by[CANDIDATE]?.action).length;
  console.log(`\naction agreement: ${agreed}/${results.length}`);

  const out = path.join(process.cwd(), "battery-results.json");
  fs.writeFileSync(out, JSON.stringify({ baseline: BASELINE, candidate: CANDIDATE, totals, results }, null, 2), "utf8");
  console.log(`full replies written to ${out}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
