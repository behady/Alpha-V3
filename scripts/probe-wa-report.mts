/**
 * One real model call for the weekly WhatsApp report, on MADE-UP chats only.
 * Reads only ANTHROPIC_KEY_TESTING from the env file. No database, nothing is sent to anyone.
 *
 *   ENV_FILE=../alpha-dental-system-v3/.env.local npx tsx scripts/probe-wa-report.mts
 *   PROBE_CHATS=200 … (same, at the size of a busy week)
 *   PROBE_MONTH=1 PROBE_CHATS=400 … (a month: read in parts of PROBE_PART chats, then one merge call)
 */
import fs from "node:fs";
import path from "node:path";
import { claudeJson } from "../src/lib/bot/learn/claudeJson";
import { INSIGHT_MAX_TOKENS, INSIGHT_SCHEMA, MERGE_SCHEMA, insightPrompt, mergeInsights, mergePrompt, vetInsights, type Insights } from "../src/lib/whatsappReport/insights";
import type { ReportChat, ReportLine } from "../src/lib/whatsappReport/counts";

const MODEL = "claude-haiku-5-5";

function testKey(): string {
  const f = path.resolve(process.cwd(), process.env.ENV_FILE || ".env.local");
  for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = /^\s*ANTHROPIC_KEY_TESTING\s*=\s*(.*)$/.exec(line);
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  throw new Error("No ANTHROPIC_KEY_TESTING in the env file");
}

let t = Date.UTC(2026, 11, 13, 8);
const chat = (chatId: string, pairs: [ReportLine["by"], string][]): ReportChat => ({
  chatId,
  lines: pairs.map(([by, text]) => ({ by, text, atMs: (t += 60_000) })),
});

const CHATS: ReportChat[] = [
  chat("c1", [["patient", "السلام عليكم، بكام الزرعة الواحدة؟"], ["bot", "أهلاً بحضرتك، الزرعة بتبدأ من ١٢ ألف. تحب أحجزلك كشف؟"], ["patient", "غالية أوي، هفكر"]]),
  chat("c2", [["patient", "عايز أعمل تقويم لبنتي عندها ١٤ سنة"], ["bot", "تمام، الكشف ٣٠٠ جنيه. تحب ميعاد إمتى؟"], ["patient", "الخميس الساعة ٦"], ["bot", "اتحجز الخميس ٦ مساءً"]]),
  chat("c3", [["patient", "انتو فين بالظبط؟ أنا ساكن في ٦ أكتوبر"], ["bot", "إحنا في مدينة نصر، شارع عباس العقاد"], ["patient", "بعيد عليا أوي للأسف"]]),
  chat("c4", [["patient", "هو خلع ضرس العقل بيوجع؟"], ["staff", "بنعمل بنج كويس، مش هتحس بحاجة إن شاء الله"], ["patient", "طب ينفع بكرة؟"]]),
  chat("c5", [["patient", "فيه مواعيد بعد الساعة ٩ بالليل؟ أنا بخلص شغل متأخر"], ["bot", "آخر ميعاد عندنا ٨ ونص"], ["patient", "خلاص مش هينفع"]]),
  chat("c6", [["patient", "عندكم تقسيط للزراعة؟"], ["bot", "أيوه فيه تقسيط على ٦ شهور"], ["patient", "تمام احجزلي كشف السبت"]]),
  chat("c7", [["patient", "عايز أبيض سناني قبل الفرح، بكام؟"], ["bot", "التبييض بالليزر ٣٥٠٠"], ["patient", "طيب هبعتلكم"]]),
  chat("c8", [["patient", "الزرعة بتاخد كام زيارة لحد ما تخلص؟"], ["bot", "غالباً ٣ زيارات على ٣ شهور"]]),
  chat("c9", [["patient", "عندي سنة بتوجعني جامد من امبارح"], ["staff", "تعالى النهارده الساعة ٤ نشوفها"], ["patient", "تمام جاي"]]),
  chat("c10", [["patient", "أنا من المنيا، فيه فرع هناك؟"], ["bot", "للأسف لأ، عندنا فرع في القاهرة بس"]]),
  chat("c11", [["patient", "بكام تنضيف الجير؟"]]),
  chat("c12", [["patient", "الزرعة عندكم ألماني ولا كوري؟ وبكام؟"], ["bot", "عندنا الاتنين، الكوري من ١٢ ألف والألماني من ٢٠ ألف"], ["patient", "الكوري كويس؟ أخاف تقع"]]),
];

// PROBE_CHATS=200 repeats the 12 made-up chats (renumbered) to the size of a busy clinic week.
const WANT = Math.max(CHATS.length, Number(process.env.PROBE_CHATS || CHATS.length));
const BASE = CHATS.slice();
for (let i = CHATS.length; i < WANT; i++) {
  const b = BASE[i % BASE.length];
  CHATS.push({ ...b, chatId: `c${i + 1}`, lines: b.lines.map((l) => ({ ...l, atMs: (t += 60_000) })) });
}

const model = claudeJson(testKey(), MODEL, { maxTokens: INSIGHT_MAX_TOKENS });
const started = Date.now();
const res = { usage: { inTok: 0, outTok: 0 } };
let out: Insights;
if (process.env.PROBE_MONTH) {
  const size = Number(process.env.PROBE_PART || 200);
  const parts: ReportChat[][] = [];
  for (let i = 0; i < CHATS.length; i += size) parts.push(CHATS.slice(i, i + size));
  const read: Insights[] = [];
  for (const [i, p] of parts.entries()) {
    const r = await model.generate(insightPrompt(p, "عيادة تجربة", `part ${i + 1} of ${parts.length} of one month`), INSIGHT_SCHEMA);
    res.usage.inTok += r.usage.inTok;
    res.usage.outTok += r.usage.outTok;
    read.push(vetInsights(r.json, p));
    console.log(`part ${i + 1}/${parts.length}: ${read[i].services.length}/${read[i].worries.length}/${read[i].turnOffs.length} items, ${read[i].tips.length} tips`);
  }
  const m = await model.generate(mergePrompt(read), MERGE_SCHEMA);
  res.usage.inTok += m.usage.inTok;
  res.usage.outTok += m.usage.outTok;
  console.log(`merge: ${m.usage.inTok} in / ${m.usage.outTok} out`);
  out = mergeInsights(m.json, read);
} else {
  const r = await model.generate(insightPrompt(CHATS, "عيادة تجربة"), INSIGHT_SCHEMA);
  res.usage = r.usage;
  out = vetInsights(r.json, CHATS);
}

const show = (title: string, items: { label: string; count: number; quotes: { chatId: string; quote: string }[] }[]) => {
  console.log(`\n${title}`);
  for (const i of items) console.log(`  - ${i.label} (${i.count})  ${i.quotes.map((q) => `«${q.quote}» [${q.chatId}]`).join("  ")}`);
};
show("Services:", out.services);
show("Worries:", out.worries);
show("Turn-offs:", out.turnOffs);
console.log("\nTips:");
for (const tip of out.tips) console.log(`  - ${tip.text}  [${tip.chatIds.join(", ")}]`);

// Every quote that survived must be a real line from the made-up chats.
const allLines = new Set(CHATS.flatMap((c) => c.lines.map((l) => l.text)));
const fake = [...out.services, ...out.worries, ...out.turnOffs].flatMap((i) => i.quotes).filter((q) => ![...allLines].some((l) => l.includes(q.quote)));
console.log(`\nmodel ${MODEL}, ${((Date.now() - started) / 1000).toFixed(1)}s, tokens in ${res.usage.inTok} / out ${res.usage.outTok}`);
console.log(fake.length ? `QUOTES NOT IN CHATS: ${fake.length}` : "all quotes are real lines");
