// Which branch the patient named, and the booking steps that ask for it. Run with tsx.
import assert from "node:assert/strict";
import { branchFromText, branchPromptLine, branchesSaid } from "../src/lib/bot/branchChoice";
import { decideBotReply, parseTapId, type BotContext } from "../src/lib/bot/engine";
import { clinicAndPatientLayer, type BotPromptInput } from "../src/lib/bot/botPrompt";
import { runTool, type ToolEnv } from "../src/lib/botPro/tools";

const B = [
  { id: "m", name: "فرع المعادي", address: "15 شارع النصر، المعادي" },
  { id: "n", name: "فرع مدينة نصر", address: "3 شارع عباس العقاد" },
];
const asked = ["m", "n"];

// --- named out of the blue: the full name only ---------------------------------------------------
assert.equal(branchFromText("عايز احجز في فرع المعادي بكره", B), "m");
assert.equal(branchFromText("عايز احجز بالمعادى", B), "m", "a glued preposition and a dotless ya");
assert.equal(branchFromText("ممكن ميعاد في مدينه نصر", B), "n");
assert.equal(branchFromText("انا ساكن في مدينة تانية", B), null, "half a name is not a name");
assert.equal(branchFromText("عباس العقاد", B), null, "an address counts only as an answer");
assert.equal(branchFromText("عايز احجز", B), null);
assert.equal(branchFromText("التاني", B), null, "an ordinal answers a question or nothing");

// --- answering the question ----------------------------------------------------------------------
assert.equal(branchFromText("المعادي", B, asked), "m");
assert.equal(branchFromText("نصر", B, asked), "n");
assert.equal(branchFromText("اللي في عباس العقاد", B, asked), "n");
assert.equal(branchFromText("التاني", B, asked), "n");
assert.equal(branchFromText("الأول", B, ["n", "m"]), "n", "counted in the order the patient read");
assert.equal(branchFromText("مش المعادي", B, asked), null, "a refused branch is not chosen");
assert.equal(branchFromText("المعادي ولا مدينة نصر", B, asked), null, "two branches is a question");
assert.equal(branchFromText("بكره الساعة 5", B, asked), null);

// --- branches typed in English, patients writing Arabic, and the reverse --------------------------
const E = [{ id: "m", name: "Maadi" }, { id: "n", name: "Nasr City" }, { id: "z", name: "Sheikh Zayed" }];
assert.equal(branchFromText("المعادي", E, ["m", "n", "z"]), "m");
assert.equal(branchFromText("مدينة نصر", E, ["m", "n", "z"]), "n");
assert.equal(branchFromText("زايد", E, ["m", "n", "z"]), "z");
assert.equal(branchFromText("عايز ميعاد", E, ["m", "n", "z"]), null, "an appointment is not Maadi");
assert.equal(branchFromText("maadi please", B, asked), "m");

// --- names that say little -----------------------------------------------------------------------
const N = [{ id: "1", name: "فرع 1" }, { id: "2", name: "فرع 2" }];
assert.equal(branchFromText("فرع 2", N), "2");
assert.equal(branchFromText("الساعة 2", N), null, "an hour is not a branch");
assert.equal(branchFromText("المعادي", [B[0]]), null, "one branch is never a choice");
assert.equal(branchFromText("", B, asked), null);

assert.deepEqual(branchesSaid("تحب تحجز في فرع مدينة نصر ولا المعادي؟", B), ["n", "m"]);
assert.deepEqual(branchesSaid("تمام، فرع المعادي", B), ["m"]);
assert.deepEqual(branchesSaid("تحت أمرك", B), []);

// --- the engine's step ----------------------------------------------------------------------------
const ctx: BotContext = { clinicName: "Alpha", patientName: "ahmed", canOfferBooking: true, optionCount: 2 };
const say = (text: string, extra: Partial<BotContext> = {}) => decideBotReply({ state: "booking_branch", text, ctx: { ...ctx, ...extra } });
assert.deepEqual(parseTapId("br|m"), { kind: "branch", branchId: "m" });
assert.deepEqual(say("2").action, { type: "pick_branch", index: 2 });
assert.deepEqual(say("br|m").action, { type: "pick_branch", branchId: "m" });
assert.deepEqual(say("المعادي؟", { branchNamed: "m" }).action, { type: "pick_branch", branchId: "m" });
assert.deepEqual(say("7").action, { type: "relist" }, "a number that is not on the list shows it again");
assert.equal(say("0").reason, "back_to_menu");
assert.equal(say("cancel").next, "handed_off");

// --- both prompts: nothing at all for a clinic without a choice -------------------------------------
const input = { clinicName: "Alpha", mode: "sales", clinical: false, priceLines: "", knowledge: [], offeredSlots: [], canBook: true } as unknown as BotPromptInput;
const plain = clinicAndPatientLayer(input);
assert.deepEqual(clinicAndPatientLayer({ ...input, branchPrompt: undefined }), plain);
assert.equal(branchPromptLine(undefined), "");
const ask = clinicAndPatientLayer({ ...input, branchPrompt: { ask: ["المعادي", "مدينة نصر"] } }).join("\n");
assert.ok(ask.includes("المعادي، مدينة نصر") && ask.includes("لسه مختارش"));
assert.ok(clinicAndPatientLayer({ ...input, branchPrompt: { chosen: "المعادي" } }).join("\n").includes("«المعادي»"));

// --- Pro's calendar search waits for the branch, and never says "nothing free" -----------------------
const env = {
  todayKey: "2026-12-22",
  openDays: () => ["2026-12-23"],
  freeTimes: async () => ["05:00 PM"],
  dayLabel: (d: string, t: string) => `${d} ${t}`,
  person: { family: [] },
  prices: [],
  shown: new Map(),
} as unknown as ToolEnv;
const open = await runTool("find_slots", { from: "2026-12-23" }, env);
assert.equal((open.slots as unknown[]).length, 1);
const wait = await runTool("find_slots", { from: "2026-12-23" }, { ...env, shown: new Map(), branchFirst: true });
assert.deepEqual(wait.slots, []);
assert.ok(String(wait.note).includes("أنهي فرع"));

console.log("botBranchChoice: all good");
