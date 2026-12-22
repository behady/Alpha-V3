import assert from "node:assert/strict";
import * as BP from "../src/lib/bot/botPrompt";
import { buildBotPrompt, EXACT_PRICE_RULE, fixedPromptLayers, LANGUAGE_RULE, PHONE_HIDDEN_LINE, promptVersion, type BotPromptInput } from "../src/lib/bot/botPrompt";
import { CHECKUP_IN_OFFER_FACT, CHECKUP_IN_OFFER_RULE } from "../src/lib/bot/offerCheckup";

/**
 * The WhatsApp prompt's SHAPE, pinned.
 *
 * Wording is judged by sending the prompt to a model (scripts/probe-model-battery.mts); this
 * file pins what a model cannot tell you it noticed: that the order is the one designed, that
 * the language rule is near the top, that dentist mode puts the script above the medicine
 * prohibitions instead of below them, that nothing is said twice, and that the fixed layers
 * carry no clinic-specific text. Each of these was a measured failure before it was a rule.
 */

function run(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
}

const base: BotPromptInput = {
  clinicName: "Alpha Dental Clinic",
  mode: "sales",
  clinical: false,
  canBook: true,
  hoursText: "السبت للخميس 12-10",
  addressText: "٥ شارع الجمهورية",
  clinicPhone: "01551558269",
  priceLines: "تنظيف: يبدأ من 700 ج.م",
  facts: { dentists: "د. محمد سمير" },
  patient: { known: true, name: "منى", gender: "female", upcomingAppointment: "الأحد 6 مساءً" },
  personaName: "نور",
  knowledge: [],
  dossierText: "",
  offeredSlots: [{ id: "s1", label: "بكرة 5 مساءً" }],
};

const lines = (s: string) => s.split("\n");

run("the first line says the order matters, and the language rule is within the first six", () => {
  const p = lines(buildBotPrompt(base));
  assert.equal(p[0], "<priority>", "the priority block first");
  assert.ok(p[1].includes("تلغي قسم <hard_rules>") && p[1].includes("قواعد صاحب العيادة بتكسب"), "hard rules, then the owner");
  const at = p.findIndex((l) => l.includes(LANGUAGE_RULE));
  assert.ok(at > 0 && at < 6, `language rule at line ${at}`);
  assert.equal(p.filter((l) => l.includes("اللغة: حددها")).length, 1, "said once, not twice");
});

run("layers come in the designed order", () => {
  const p = buildBotPrompt(base);
  const order = ["<priority>", "<hard_rules>", "</hard_rules>", "<booking>", "</booking>", "<sales_and_info>", "</sales_and_info>", "<handoffs>", "</handoffs>", "<style>", "</style>", "معلومات العيادة:"];
  let last = -1;
  for (const marker of order) {
    const i = p.indexOf(marker);
    assert.ok(i > last, `${marker} should come after the previous marker (found at ${i}, previous ${last})`);
    last = i;
  }
});

run("the medical red line is a hard rule in every mode; dentist mode adds the script and the red flags", () => {
  const plain = buildBotPrompt(base);
  const RED_LINE = "- خطوط حمرا طبية: ممنوع تدي دوا أو جرعة لطفل، حامل، مرضعة";
  assert.ok(plain.includes(RED_LINE));
  assert.ok(plain.indexOf(RED_LINE) < plain.indexOf("</hard_rules>"), "inside hard_rules");
  assert.ok(!plain.includes("<dentist_mode>") && !plain.includes("وضع الدكتور شغال"));
  assert.ok(plain.includes("- handoff_medical: الحالات الطبية والخطوط الحمرا."), "medical cases still reach the dentist");

  const dentist = buildBotPrompt({ ...base, clinical: true });
  assert.ok(dentist.includes(RED_LINE), "the red line stays");
  assert.ok(dentist.includes("علامات الخطر ← handoff_medical فوراً"), "the red flags are listed");
  const script = dentist.indexOf("<dentist_mode>");
  assert.ok(script > dentist.indexOf("</hard_rules>"), "the script sits under the hard rules");
  assert.ok(script < dentist.indexOf("<handoffs>"), "and above the hand-off list it outranks");
  assert.ok(dentist.includes("إلا الخطوط الحمرا الطبية وعلامات الخطر"), "and it says what it cannot outrank");
});

run("nothing is said twice", () => {
  for (const variant of [base, { ...base, clinical: true }, { ...base, mode: "assisted" as const }, { ...base, canBook: false }]) {
    const seen = new Map<string, number>();
    for (const l of lines(buildBotPrompt(variant))) {
      const t = l.trim();
      if (!t) continue;
      seen.set(t, (seen.get(t) || 0) + 1);
    }
    const dupes = [...seen.entries()].filter(([, n]) => n > 1).map(([l]) => l.slice(0, 60));
    assert.deepEqual(dupes, [], `duplicate lines: ${dupes.join(" | ")}`);
  }
});

run("layers 1–4 are identical for every clinic, and the clinic's name is the first fact in layer 5", () => {
  const a = buildBotPrompt(base);
  const b = buildBotPrompt({ ...base, clinicName: "عيادة النور" });
  const fixed = fixedPromptLayers("sales", false, true).filter(Boolean).join("\n");
  assert.ok(a.startsWith(fixed), "the prompt opens with the fixed layers");
  assert.ok(b.startsWith(fixed), "for any clinic");
  assert.ok(!fixed.includes("Alpha") && !fixed.includes("النور"), "no clinic name in the fixed layers");
  assert.ok(a.includes("معلومات العيادة:\nاسم العيادة: Alpha Dental Clinic"));
  assert.ok(b.includes("اسم العيادة: عيادة النور"));
});

run("the opening it is shown is the Egyptian one, once, with no emoji to copy", () => {
  const fixed = fixedPromptLayers("sales", false, true).filter(Boolean).join("\n");
  const greetLine = lines(fixed).find((l) => l.startsWith("- رحّب مرة واحدة بس في أول رسالة"));
  assert.ok(greetLine, "the greeting line is in the voice layer");
  assert.ok(greetLine!.includes("\"أهلاً بحضرتك\""));
  assert.ok(!/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(greetLine!), "no emoji in the example");
  assert.ok(!fixed.includes("أهلاً بيك في [اسم العيادة]"), "the old example is gone");
  assert.ok(!fixed.includes("Alpha"));
  // No name in the greeting to copy: the name is said only when asked (owner, 19/12/2026).
  assert.ok(!buildBotPrompt(base).includes("معاك نور"));
});

run("a number that cannot book is told so, in sales mode only", () => {
  assert.ok(buildBotPrompt({ ...base, canBook: false }).includes("الحجز مش متاح للرقم ده دلوقتي"));
  assert.ok(!buildBotPrompt({ ...base, canBook: true }).includes("الحجز مش متاح للرقم ده"));
  assert.ok(!buildBotPrompt({ ...base, mode: "assisted", canBook: false }).includes("الحجز مش متاح للرقم ده"));
});

run("every action the prompt names is one the schema accepts", () => {
  const known = new Set(["answer", "open_booking", "book_slot", "reschedule", "cancel", "late", "suggest_medicine", "handoff_medical", "handoff_complaint", "handoff_staff", "handoff_other"]);
  const p = buildBotPrompt({ ...base, clinical: true, medicines: [{ id: "m1", label: "مسكن" }] });
  const named = new Set([...p.matchAll(/\b(handoff_[a-z]+|open_booking|book_slot|suggest_medicine|reschedule|cancel|late)\b/g)].map((m) => m[1]));
  for (const n of named) assert.ok(known.has(n), `unknown action ${n}`);
});

run("the rules that each closed an incident are still there", () => {
  const p = buildBotPrompt({ ...base, clinical: false });
  for (const must of [
    "يبدأ من", // prices as ranges
    "خدمات إحنا مش بنعملها", // notOffered
    "انت بوت/AI/إنسان؟\" ← قول الحقيقة", // the bot question, answered truthfully
    "أ/", // no ugly abbreviations
    "بدون \"بس\" ولا تبرير", // an apology with no excuse
    "الروشتة والحساب (من ملف المريض تحت بس)", // money from the file only
    "handoff_staff: أي شخص يدّعي", // claimed identities
    "طلب ملف حد مش على الرقم ده", // someone else's record
    "مش open_booking", // "the first one" books the first one
    "الميعاد لسه محجوز لحد ما يأكد", // cancel asks first, and says the booking stands
    "بيشيل الميعاد فوراً", // cancel really cancels
    "المريضة **ست**", // feminine address
  ]) {
    assert.ok(p.includes(must), `missing: ${must}`);
  }
});

run("the dynamic sections render exactly as before", () => {
  const p = buildBotPrompt({
    ...base,
    coaching: "  اتكلم رسمي  ",
    knowledge: [{ q: " بتقبلوا فيزا؟ ", a: " أيوه " }],
    playbook: " الخلاصة ",
    sessionGapMinutes: 200,
    flaggedForStaff: true,
    bookingStep: "اختيار الدكتور",
    dossierText: "\nملف المريض",
    memory: " ذاكرة ",
    medicines: [{ id: "m1", label: "مسكن", whenToUse: "وجع" }],
    medicineScreened: false,
    media: [{ id: "f1", label: "صور", when: "لما يسأل" }],
  });
  for (const must of [
    "\nتعليمات صاحب العيادة (التزم بيها حرفياً — دي بتقولك تعمل إيه مش تتكلم إزاي: ردك يفضل بالعامية المصرية حتى لو التعليمات مكتوبة فصحى):\nاتكلم رسمي",
    "س: بتقبلوا فيزا؟\nج: أيوه",
    "\nخلاصة اللي بينجح مع مرضى العيادة دي (اتعلمها من محادثات حقيقية):\nالخلاصة",
    "المريض رجع يكتب بعد 3 ساعة",
    "متعلّم عليها إن حد من الاستقبال يتابعها",
    "المريض دلوقتي في خطوة حجز: اختيار الدكتور",
    "\nملف المريض",
    "ذاكرة من محادثات سابقة مع المريض ده (ابدأ من مكان ما وقفتوا، ومتعيدش اللي هو عارفه):\nذاكرة",
    "- s1 → بكرة 5 مساءً",
    "- [m1] مسكن — بتتقال لما: وجع",
    "المريض لسه مردش على أسئلة الأمان",
    "- [f1] صور — لما يسأل",
    "اسمك نور. متقولش اسمك من نفسك",
  ]) {
    assert.ok(p.includes(must), `missing: ${must}`);
  }
});

run("a default brief leaves the prompt unchanged", () => {
  const plain = buildBotPrompt(base);
  assert.equal(buildBotPrompt({ ...base, brief: {} }), plain);
  assert.equal(buildBotPrompt({ ...base, brief: { tone: "friendly", prices: "ranges" } as never }), plain);
});

run("the brief lands in layer 5 only", () => {
  const fixed = fixedPromptLayers(base.mode, base.clinical, base.canBook);
  const withBrief = fixedPromptLayers(base.mode, base.clinical, base.canBook);
  assert.deepEqual(withBrief, fixed, "layers 1-4 do not take a brief");
  const p = buildBotPrompt({ ...base, brief: { focus: "زراعة" } });
  const line = "ركّز في كلامك على: زراعة";
  assert.ok(p.includes(line), "focus line present");
  assert.ok(p.indexOf(line) > p.indexOf("معلومات العيادة:"), "after the clinic-information header");
  assert.ok(p.startsWith(buildBotPrompt(base).split("معلومات العيادة:")[0]), "everything above layer 5 is byte-identical");
});

run("consult drops price lines and the handoff fallback", () => {
  const p = buildBotPrompt({ ...base, priceLines: "تقويم: يبدأ من 15,000", brief: { prices: "consult" } });
  assert.ok(!p.includes("15,000"), "no price in the prompt");
  assert.ok(!p.includes("قائمة الأسعار: غير متوفرة"), "no 'list unavailable' fallback either");
  assert.ok(p.includes("مش بتقول أسعار"), "the consult rule is there");
});

run("consult keeps the service names, without prices", () => {
  const p = buildBotPrompt({ ...base, priceLines: "تقويم: يبدأ من 15,000 ج.م\nتبييض: يبدأ من 3,500 ج.م", brief: { prices: "consult" } });
  assert.ok(p.includes("تقويم") && p.includes("تبييض"), "service names are listed");
  assert.ok(p.includes("قائمة الخدمات اللي بنقدمها"), "under the consult heading");
  assert.ok(!p.includes("15,000") && !p.includes("3,500"), "no price figures");
  assert.ok(!p.includes("قائمة الخدمات والأسعار"), "not the priced heading");
});

/* Owner switches (bot-owner-rules): dentist names hidden, branches shown. Off = today's prompt. */

const HIDE_RULE = '- ممنوع تذكر اسم أي دكتور أو طبيب في ردودك: قول "الدكتور" أو "الدكتور المختص" وخلاص، حتى لو المريض سأل.';
const BRANCH_RULE = "- لو المريض سأل عن الفروع (حتى بكلمة «فروع» لوحدها) أو قال إن المكان بعيد أو سأل عن فرع تاني: اعرض عليه الفروع من القائمة (الاسم والعنوان) واسأله أنهي أقرب له — متحوّلش للاستقبال عشان سؤال عن فرع.";
const USUAL_DENTIST = "- الدكتور المعتاد: لو المريض بيتعالج عادةً عند دكتور معيّن (مكتوب في ملفه)، اعرض عليه مواعيده الأول واذكر اسمه.";
const FROM_DENTISTS = 'جاوب من خانة "الأطباء"';

run("the prompt is unchanged when neither new input is set", () => {
  for (const v of [base, { ...base, clinical: true }, { ...base, mode: "assisted" as const }, { ...base, canBook: false }]) {
    const plain = buildBotPrompt(v);
    assert.equal(buildBotPrompt({ ...v, hideDoctorNames: false, branchesText: "" }), plain);
    assert.equal(buildBotPrompt({ ...v, hideDoctorNames: undefined, branchesText: "   " }), plain);
    assert.deepEqual(fixedPromptLayers(v.mode, v.clinical, v.canBook, false), fixedPromptLayers(v.mode, v.clinical, v.canBook));
    assert.equal(promptVersion(v.mode, v.clinical, v.canBook, false), promptVersion(v.mode, v.clinical, v.canBook));
    assert.ok(!plain.includes(HIDE_RULE) && !plain.includes("الفروع:") && !plain.includes(BRANCH_RULE));
    assert.ok(plain.includes("- الأطباء: د. محمد سمير"), "the dentists section is still there");
    assert.ok(plain.includes(FROM_DENTISTS));
    // The usual-dentist line is about offering slots: only where the bot offers them.
    assert.equal(plain.includes(USUAL_DENTIST), v.canBook !== false || v.mode === "assisted");
  }
});

run("hidden names: the rule is there, the dentists section and the usual-dentist rule are gone", () => {
  const p = buildBotPrompt({ ...base, hideDoctorNames: true });
  assert.equal(p.split("\n").filter((l) => l === HIDE_RULE).length, 1, "said once");
  assert.ok(!p.includes("- الأطباء:"), "no الأطباء section");
  assert.ok(!p.includes("د. محمد سمير"), "no dentist name from the facts");
  assert.ok(!p.includes(USUAL_DENTIST), "no usual-dentist rule");
  assert.ok(!p.includes(FROM_DENTISTS), "no answer-from-the-dentists rule");
  // The rule sits in the fixed layers with the other people rules, so it outranks layer 5.
  assert.ok(fixedPromptLayers("sales", false, true, true).includes(HIDE_RULE));
  assert.ok(p.indexOf(HIDE_RULE) < p.indexOf("معلومات العيادة:"));
  assert.notEqual(promptVersion("sales", false, true, true), promptVersion("sales", false, true));
  // The other facts are untouched.
  assert.ok(buildBotPrompt({ ...base, facts: { parking: "قدام العيادة" }, hideDoctorNames: true }).includes("- الباركن: قدام العيادة"));
});

run("branches: a الفروع block right after the address, and the far-away rule", () => {
  const branchesText = "• المعادي: شارع 9 — ت: 01001234567\n• مدينة نصر: 12 عباس العقاد";
  const p = buildBotPrompt({ ...base, branchesText });
  assert.ok(p.includes(`العنوان: ${base.addressText}\nالفروع:\n${branchesText}\n`), "right after the address line");
  assert.ok(p.includes(BRANCH_RULE));
  assert.ok(p.indexOf(BRANCH_RULE) > p.indexOf("الفروع:"));
  // A clinic with branches but no single address still gets the block.
  assert.ok(buildBotPrompt({ ...base, addressText: undefined, branchesText }).includes(`الفروع:\n${branchesText}`));
  // Layers 1-4 do not change for a branch list.
  assert.ok(p.startsWith(fixedPromptLayers("sales", false, true).filter(Boolean).join("\n")));
});

// ---- hidden number (a lid sender) ---------------------------------------------------------------

run("hidden number: the ask-for-the-number line replaces the no-booking line, and only then", () => {
  const closed = { ...base, canBook: false };
  const p = buildBotPrompt({ ...closed, phoneHidden: true });
  assert.ok(p.includes(PHONE_HIDDEN_LINE), "asks for the number");
  assert.ok(!p.includes("الحجز مش متاح للرقم ده دلوقتي"), "the plain no-booking line is gone");
  assert.equal(p.split("\n").filter((l) => l === PHONE_HIDDEN_LINE).length, 1, "said once");
  assert.notEqual(promptVersion("sales", false, false, false, true), promptVersion("sales", false, false));
  // Not when booking is open (a lid sender who typed their number).
  assert.ok(!buildBotPrompt({ ...base, canBook: true, phoneHidden: true }).includes(PHONE_HIDDEN_LINE));
  // Assisted mode asks too (19/12/2026: a hidden-number patient was promised times that never came).
  const assisted = buildBotPrompt({ ...closed, mode: "assisted", phoneHidden: true });
  assert.ok(assisted.includes(PHONE_HIDDEN_LINE));
  assert.ok(!assisted.includes("← book_slot"), "no slot-picking lines beside it");
  // The promise that was never kept is named.
  assert.ok(PHONE_HIDDEN_LINE.includes("في نفس الرد") && PHONE_HIDDEN_LINE.includes("متوعدش بمواعيد"));
  // Absent or false: byte-identical to today.
  for (const v of [base, closed, { ...closed, clinical: true }]) {
    assert.equal(buildBotPrompt({ ...v, phoneHidden: false }), buildBotPrompt(v));
    assert.deepEqual(fixedPromptLayers(v.mode, v.clinical, v.canBook, undefined, false), fixedPromptLayers(v.mode, v.clinical, v.canBook));
    assert.equal(promptVersion(v.mode, v.clinical, v.canBook, undefined, false), promptVersion(v.mode, v.clinical, v.canBook));
  }
});

// ---- today, and the day words (a Saturday slot was offered as "بكره السبت") ---------------------

const SAY_AS_LISTED = '"النهارده" و"بكره" بس لو مكتوبة قدامه';

run("no example teaches a day word, and the say-it-as-listed rule is there", () => {
  for (const clinical of [false, true]) {
    for (const mode of ["sales", "assisted"] as const) {
      const fixed = fixedPromptLayers(mode, clinical, true).join("\n");
      assert.ok(!/بكره|بكرة/.test(fixed.replace(SAY_AS_LISTED, "")), `no بكره example in the fixed layers (${mode}, clinical ${clinical})`);
      assert.ok(fixed.includes(SAY_AS_LISTED), "the rule");
    }
  }
});

run("a today key: the day is said once, and each near slot carries the right day word", () => {
  const p = buildBotPrompt({
    ...base,
    todayKey: "2026-11-14",
    offeredSlots: [
      { id: "s1", key: "2026-11-14|03:00 PM|", label: "السبت 14/11 الساعة 3:00 م" },
      { id: "s2", key: "2026-11-15|06:30 PM|", label: "الأحد 15/11 الساعة 6:30 م" },
      { id: "s3", key: "2026-11-16|03:00 PM|", label: "الإثنين 16/11 الساعة 3:00 م" },
      { id: "s4", key: "2026-11-17|03:00 PM|", label: "الثلاثاء 17/11 الساعة 3:00 م" },
      { id: "s5", label: "الأربعاء 18/11 الساعة 3:00 م" },
    ],
  });
  assert.equal(p.split("\n").filter((l) => l === "النهارده السبت 14/11، وبكره الأحد 15/11.").length, 1, "today said once");
  assert.ok(p.indexOf("النهارده السبت 14/11، وبكره") > p.indexOf("مواعيد العمل:"), "with the clinic's hours, in layer 5");
  assert.ok(p.includes("- s1 → النهارده السبت 14/11 الساعة 3:00 م"));
  assert.ok(p.includes("- s2 → بكره الأحد 15/11 الساعة 6:30 م"));
  assert.ok(p.includes("- s3 → بعد بكره الإثنين 16/11 الساعة 3:00 م"));
  assert.ok(p.includes("- s4 → الثلاثاء 17/11 الساعة 3:00 م"), "further out: the label alone");
  assert.ok(p.includes("- s5 → الأربعاء 18/11 الساعة 3:00 م"), "no key: the label alone");
  assert.ok(p.startsWith(fixedPromptLayers("sales", false, true).filter(Boolean).join("\n")), "layers 1-4 do not take today");
  // Across the turn of the year: the word follows the calendar.
  const dec = buildBotPrompt({ ...base, todayKey: "2026-12-31", offeredSlots: [{ id: "s1", key: "2027-01-01|03:00 PM|", label: "الجمعة 1/1 الساعة 3:00 م" }] });
  assert.ok(dec.includes("النهارده الخميس 31/12، وبكره الجمعة 1/1."));
  assert.ok(dec.includes("- s1 → بكره الجمعة 1/1 الساعة 3:00 م"));
});

run("no today key (Pro's layer, the battery, old callers): the prompt is exactly as before", () => {
  for (const v of [base, { ...base, mode: "assisted" as const }, { ...base, clinical: true }]) {
    const plain = buildBotPrompt(v);
    assert.equal(buildBotPrompt({ ...v, todayKey: undefined }), plain);
    assert.equal(buildBotPrompt({ ...v, todayKey: "" }), plain);
    assert.equal(buildBotPrompt({ ...v, todayKey: "not-a-date" }), plain);
    assert.ok(!plain.includes("النهارده السبت"));
  }
  assert.ok(buildBotPrompt(base).includes("- s1 → بكرة 5 مساءً"), "a slot with no key is rendered as given");
});

// ---- the check-up in an ad patient's offer (lib/bot/offerCheckup) -------------------------------

run("ad patient whose offer includes the check-up: no standalone fee in the prompt; everyone else unchanged", () => {
  const ad = { headline: "رجّع لضحكتك لمعتها الطبيعية بـ 299 ج", body: "العرض يشمل: كشف شامل وتفصيلي. تنظيف جير وتصبغات. تلميع. السعر: 299 جنيه بس" };
  const input: BotPromptInput = {
    ...base,
    priceLines: "كشف: يبدأ من 200 ج.م\nكشف تقويم: يبدأ من 300 ج.م\nكمبوزيت فينير: يبدأ من 1,500 ج.م",
    facts: { consultation: "الكشف 200 ج.م وبيتخصم من العلاج لو كمّلت معانا", offers: "كشف شامل + تنظيف وتلميع بـ 299 ج.م بدل 550 ج.م" },
    ad,
  };
  const plain = buildBotPrompt(input);
  assert.ok(plain.includes("- الكشف: الكشف 200 ج.م"), "today's behaviour pinned without the flag");
  assert.ok(plain.includes("كشف: يبدأ من 200 ج.م"));
  const on = buildBotPrompt({ ...input, checkupInOffer: true });
  assert.ok(!/(^|\D)200(\D|$)/.test(on), "no 200 anywhere in the prompt");
  assert.ok(on.includes("كشف: داخل في العرض للمريض ده") && on.includes("كشف تقويم: يبدأ من 300 ج.م") && on.includes("كمبوزيت فينير: يبدأ من 1,500 ج.م"));
  assert.ok(on.includes(`- الكشف: ${CHECKUP_IN_OFFER_FACT}`), "the الكشف fact points at the offer");
  assert.equal(on.split("\n").filter((l) => l === CHECKUP_IN_OFFER_RULE).length, 1, "the rule, once");
  assert.ok(on.indexOf(CHECKUP_IN_OFFER_RULE) > on.indexOf("المريض جاي من إعلان"), "right after the ad lines");
  assert.ok(on.includes("- العروض والخصومات: كشف شامل + تنظيف وتلميع بـ 299"), "the offer itself stays");
  // Layers 1-4 and the stamp do not move.
  assert.ok(on.startsWith(fixedPromptLayers("sales", false, true).filter(Boolean).join("\n")));
  assert.equal(on.split("معلومات العيادة:")[0], plain.split("معلومات العيادة:")[0]);
  // Off, absent, or without an ad: byte-identical to today.
  assert.equal(buildBotPrompt({ ...input, checkupInOffer: false }), plain);
  assert.equal(buildBotPrompt({ ...base, checkupInOffer: false }), buildBotPrompt(base));
  assert.equal(buildBotPrompt({ ...input, ad: undefined, checkupInOffer: true }), buildBotPrompt({ ...input, ad: undefined }));
  // Dentist names hidden and the flag together: both apply.
  const hidden = buildBotPrompt({ ...input, facts: { ...input.facts, dentists: "د. محمد سمير" }, hideDoctorNames: true, checkupInOffer: true });
  assert.ok(!hidden.includes("د. محمد سمير") && hidden.includes(CHECKUP_IN_OFFER_FACT));
  // A clinic that wrote no "الكشف" fact still gets the pointer, and nothing is said twice.
  const noFact = buildBotPrompt({ ...input, facts: { offers: input.facts!.offers }, checkupInOffer: true });
  assert.ok(noFact.includes(CHECKUP_IN_OFFER_FACT));
  const seen = new Set<string>();
  for (const l of on.split("\n").map((x) => x.trim()).filter(Boolean)) {
    assert.ok(!seen.has(l), `said twice: ${l.slice(0, 60)}`);
    seen.add(l);
  }
  // "No prices on WhatsApp" clinics: names-only list untouched, and still no fee.
  const consult = buildBotPrompt({ ...input, brief: { prices: "consult" }, checkupInOffer: true });
  assert.ok(!/(^|\D)200(\D|$)/.test(consult) && !consult.includes("كشف: يبدأ"));
});

run("exact prices: the rule swaps one line, and nothing says يبدأ من", () => {
  const off = fixedPromptLayers("sales", false, true);
  assert.deepEqual(fixedPromptLayers("sales", false, true, false, false, false), off, "false = absent");
  const on = fixedPromptLayers("sales", false, true, false, false, true);
  assert.equal(on.length, off.length);
  assert.ok(on.includes(EXACT_PRICE_RULE));
  assert.notEqual(promptVersion("sales", false, true, false, false, true), promptVersion("sales", false, true));
  const p = buildBotPrompt({ ...base, priceLines: ["تبييض: 999 ج.م", "كشف: 25 ج.م"].join("\n"), brief: { prices: "exact" } });
  assert.ok(p.includes(EXACT_PRICE_RULE));
  assert.ok(!p.includes('بصيغة "يبدأ من"'));
  assert.ok(p.includes("تبييض: 999 ج.م"));
});

/* "فروع" alone (Asnany replay, 19/12/2026): the new rules asked the patient what the word meant.
   Owner: "he said branches, it is a question". */
run("a one-word message is a question about that thing, in both modes", () => {
  const ONE_WORD_RULE = (BP as Record<string, unknown>).ONE_WORD_RULE as string;
  assert.ok(typeof ONE_WORD_RULE === "string" && ONE_WORD_RULE.includes("فروع"));
  assert.ok(ONE_WORD_RULE.includes("«فروغ»"), "a typo still counts");
  for (const mode of ["sales", "assisted"] as const) {
    assert.ok(buildBotPrompt({ ...base, mode }).includes(ONE_WORD_RULE), mode);
  }
});

run("the branch lines name a bare «فروع» as a branch question", () => {
  const { ONE_BRANCH_RULE, BRANCHES_RULE } = BP;
  assert.ok(ONE_BRANCH_RULE.includes("«فروع»"));
  assert.ok(BRANCHES_RULE.includes("«فروع»"));
});

/* Asnany 19/12/2026: its rules say "don't say your name unless asked", the name box said "ايمان",
   and the name line (with its example) won — every first reply was «معاك ايمان». */
run("the name is said only when asked: no self-introduction, no example greeting to copy", () => {
  const p = buildBotPrompt({ ...base, personaName: "ايمان" });
  assert.ok(p.includes("اسمك ايمان"));
  assert.ok(p.includes("بس لو المريض سأل"));
  assert.ok(!p.includes("معاك ايمان"), "the example greeting was copied word for word");
  assert.ok(!p.includes("عرّف بنفسك"), "no instruction to introduce itself");
});

/* Asnany 19/12/2026: asked «العيادة في حدائق الأهرام أكتوبر؟» the bot said «لا يا فندم، العيادة مش في
   حدائق الأهرام» — the address simply did not name the area. A missing name is not a "no". */
run("an area the address does not name gets the address, never a no", () => {
  const { ONE_BRANCH_RULE } = BP;
  assert.ok(ONE_BRANCH_RULE.includes("متقولش «لأ»"));
  assert.ok(ONE_BRANCH_RULE.includes("منطقة مش مكتوبة"));
});

/* Owner 19/12/2026: "why did he show him a list". A move is asked about in words — which day and
   time suit — and the next turns offer times, not a numbered list stuck under the model's question. */
run("a move asks which day and time suit; mid-move, the pick moves the old appointment", () => {
  const { RESCHEDULE_ASK_RULE, movingLine } = BP;
  assert.ok(RESCHEDULE_ASK_RULE.includes("يناسبه يوم إيه ووقت إيه"));
  assert.ok(buildBotPrompt({ ...base, canBook: true }).includes(RESCHEDULE_ASK_RULE));
  assert.ok(!buildBotPrompt({ ...base, canBook: true }).includes("والنظام هيعرض له أيام بديلة"));
  const p = buildBotPrompt({ ...base, movingAppointment: "السبت 19/12 الساعة 9:00 م" });
  assert.ok(p.includes(movingLine("السبت 19/12 الساعة 9:00 م")));
  assert.ok(movingLine("x").includes("نفس يوم الميعاد القديم") && movingLine("x").includes("مش هيتزاد"));
});

/* Asnany 19/12/2026: tone "formal" plus rules written in فصحى gave «ما هو أنسب يوم… حتى أحجز لك
   الموعد». Owner: "he sounds not Egyptian". Formal means respectful, never فصحى. */
run("formal tone stays Egyptian; the clinic's own lines are what to do, not how to talk", async () => {
  const { briefLines } = await import("../src/lib/bot/brief");
  const formal = briefLines({ tone: "formal" });
  assert.ok(formal.includes("رسمي"), "still respectful");
  assert.ok(formal.includes("بالعامية المصرية") && formal.includes("مش فصحى"), "but Egyptian, never فصحى");
  const p = buildBotPrompt({ ...base, coaching: "ابدأ دائماً بالترحيب بالمرضى." });
  assert.ok(p.includes("بالعامية المصرية"), "the coaching header says to answer in Egyptian");
  const { proClinicLayer } = await import("../src/lib/botPro/proPrompt");
  const layer = proClinicLayer({ rules: ["ابدأ دائماً بالترحيب."], handoffWhen: [], neverSay: [], promptSection: "" });
  assert.ok(layer.includes("عامية مصرية"), "Pro's clinic layer says it too");
});

/* Asnany 19/12/2026: «مكان فين لو سمحت» got «ومفيش للعيادة فروع تانية» unasked, and a question
   the bot couldn't answer got «مش مكتوب عندي». */
run("one place: 'no other branches' only when asked; no 'it isn't written' wording", () => {
  const { ONE_BRANCH_RULE } = BP;
  assert.ok(!ONE_BRANCH_RULE.includes("ومفيش فروع تانية."), "the opener no longer states it as a fact to share");
  assert.ok(ONE_BRANCH_RULE.includes("متقولش من نفسك إن مفيش فروع"));
  const NO_INFO = (BP as Record<string, unknown>).NO_INFO_WORDING as string;
  assert.ok(typeof NO_INFO === "string" && NO_INFO.includes("«مش مكتوب عندي»"));
  assert.ok(NO_INFO.includes("«هتأكد من الإدارة وأرجع لحضرتك»"), "the owner's own words (19/12/2026: «من زميلي… حالاً» is a bad answer)");
  assert.ok(buildBotPrompt({ ...base, mode: "sales" }).includes(NO_INFO));
});
