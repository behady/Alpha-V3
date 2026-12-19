import assert from "node:assert/strict";
import { ASK_PHONE_REPLY, hiddenNumberReply } from "../src/lib/bot/engine";

// The replies Haiku wrote on 19/12/2026 for a hidden number, with the rule in the prompt.
const cases: Array<[string, string]> = [
  [
    "أهلاً بحضرتك، معاك نور من Alpha Dental Clinic. ربنا يقوّي عليك، الوجع ده مش سهل. أحسن حاجة الدكتور يشوفك، وهختارلك أقرب ميعاد متاح 👇",
    `أهلاً بحضرتك، معاك نور من Alpha Dental Clinic. ربنا يقوّي عليك، الوجع ده مش سهل. أحسن حاجة الدكتور يشوفك.\n\n${ASK_PHONE_REPLY}`,
  ],
  [
    "أهلاً بحضرتك، معاك نور من Alpha Dental Clinic. أنا آسف إن الوجع مضايقك كده، وأحسن حاجة إن الدكتور يشوفك في أقرب وقت.\n\nتمام، هختارلك أقرب ميعاد متاح عشان الدكتور يشوفك 👇",
    `أهلاً بحضرتك، معاك نور من Alpha Dental Clinic. أنا آسف إن الوجع مضايقك كده، وأحسن حاجة إن الدكتور يشوفك في أقرب وقت. تمام.\n\n${ASK_PHONE_REPLY}`,
  ],
  // Already asks for the number: sent as it is, no second ask.
  [
    "أهلاً بحضرتك، معاك نور من Alpha Dental Clinic. تمام، أقدر أحجزلك كشف. ممكن تبعتلي رقم موبايلك عشان أكمل الحجز؟",
    "أهلاً بحضرتك، معاك نور من Alpha Dental Clinic. تمام، أقدر أحجزلك كشف. ممكن تبعتلي رقم موبايلك عشان أكمل الحجز؟",
  ],
  ["ثواني بدورلك على ميعاد 👇", ASK_PHONE_REPLY],
  ["", ASK_PHONE_REPLY],
];
for (const [intro, want] of cases) assert.equal(hiddenNumberReply(intro), want);
for (const [intro] of cases) assert.ok(!/👇|هختار|ثواني/.test(hiddenNumberReply(intro)), "no promise of times is ever sent");
console.log("✓ hidden number: the promise of times goes, the kind words stay, the number is asked once");
