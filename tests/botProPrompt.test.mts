/**
 * The Pro brain's system prompt: the fixed rulebook and the per-turn clinic/patient layer.
 *
 * Pinned: the persona and voice lines are the standard assistant's, byte for byte (read from the
 * source of botPrompt.ts, so a drift on either side fails here); the rulebook is a pure function
 * of its two switches and carries no clinic data (Gemini's implicit prefix cache needs it
 * byte-identical); the turn layer shows every appointment on the number in the patient's Arabic
 * (phone-only reception bookings included), lists the whole family, marks the writer only when it
 * is known, carries the slots offered on earlier turns, never shows the old pre-picked slot list,
 * and never says "no appointment" or "new number" when the reads could not be completed.
 *
 * Run: npm run test:pro-prompt
 */
import assert from "node:assert/strict";
import * as BP from "../src/lib/bot/botPrompt";
import { CANCEL_RULE, fixedPromptLayers, HANDOFF_BLOCK, IDENTITY_RULE, MEDICAL_RED_LINE, PHONE_HIDDEN_LINE, PRIORITY_BLOCK, RESCHEDULE_ASK_RULE, STYLE_BLOCK } from "../src/lib/bot/botPrompt";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { EXACT_PRICE_RULE, PREVIOUS_SLOTS_HEADING, proRulebook, proTurnLayer } from "../src/lib/botPro/proPrompt";
import type { BotPromptInput } from "../src/lib/bot/botPrompt";
import type { ProAppointment, ProPerson } from "../src/lib/botPro/person";
import { arabicDayLabel, arabicTimeLabel } from "../src/lib/arabicDateTime";

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

const here = dirname(fileURLToPath(import.meta.url));

const VARIANTS = [
  { clinical: false, canBook: true },
  { clinical: true, canBook: true },
  { clinical: false, canBook: false },
  { clinical: true, canBook: false },
];

const TODAY = { todayKey: "2026-10-31" };

function baseInput(over: Partial<BotPromptInput> = {}): BotPromptInput {
  return {
    clinicName: "عيادة النور",
    mode: "sales",
    clinical: false,
    canBook: true,
    hoursText: "السبت للخميس 2 م - 10 م",
    priceLines: "تنضيف: يبدأ من 500 ج.م",
    knowledge: [],
    dossierText: "",
    offeredSlots: [],
    patient: { known: true, name: "منى", gender: "female" },
    ...over,
  };
}

function person(over: Partial<ProPerson> = {}): ProPerson {
  return { patientId: "p1", family: [{ id: "p1", name: "منى" }], upcoming: [], past: [], degraded: false, writerKnown: true, ...over };
}

function appt(over: Partial<ProAppointment> = {}): ProAppointment {
  return { id: "a1", patientId: "p1", date: "2026-11-05", time: "05:00 PM", doctor: "", status: "Scheduled", ...over };
}

function lineWith(text: string, needle: string): string {
  const line = text.split("\n").find((l) => l.includes(needle));
  assert.ok(line, `a line with ${needle}`);
  return line!;
}

/** The text between <tag> and </tag>. */
function section(text: string, tag: string): string {
  // The tag on a line of its own: <priority> names <hard_rules> in its text.
  const s = `\n${text}`.indexOf(`\n<${tag}>\n`);
  const e = text.indexOf(`\n</${tag}>`);
  assert.ok(s >= 0 && e > s, `section ${tag}`);
  return text.slice(s, e);
}

/* ------------------------------------------------------------------------------------------- */
/* Rulebook (the owner's rewrite of 19/12/2026)                                                 */
/* ------------------------------------------------------------------------------------------- */

test("sections come in the owner's order, in every variant", () => {
  for (const v of VARIANTS) {
    const r = proRulebook(v);
    const order = ["<priority>", "<hard_rules>", "<tools>", "<booking>", "<sales_and_info>", ...(v.clinical ? ["<dentist_mode>"] : []), "<handoffs>", "<style>"];
    let last = -1;
    for (const tag of order) {
      const i = `\n${r}`.indexOf(`\n${tag}\n`);
      assert.ok(i > last, `${tag} after the previous section in ${JSON.stringify(v)}`);
      last = i;
    }
    assert.equal(r.includes("<dentist_mode>"), v.clinical);
  }
});

test("Pro and the standard brain share the same priority, identity, cancel, hand-off and style lines", () => {
  const std = fixedPromptLayers("sales", false, true).join("\n");
  for (const v of VARIANTS) {
    const r = proRulebook(v);
    for (const shared of [PRIORITY_BLOCK, IDENTITY_RULE, MEDICAL_RED_LINE, CANCEL_RULE, ...HANDOFF_BLOCK, ...STYLE_BLOCK]) {
      assert.ok(r.includes(shared), `Pro has: ${shared.slice(0, 50)}`);
      assert.ok(std.includes(shared), `standard has: ${shared.slice(0, 50)}`);
    }
  }
});

test("same args give a byte-identical rulebook with no clinic data in it", () => {
  for (const v of VARIANTS) {
    assert.equal(proRulebook({ ...v }), proRulebook({ ...v }));
    const r = proRulebook(v);
    assert.ok(!r.includes("عيادة النور"));
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(r), "no date in the rulebook");
  }
  assert.notEqual(proRulebook(VARIANTS[0]), proRulebook(VARIANTS[1]));
  assert.notEqual(proRulebook(VARIANTS[0]), proRulebook(VARIANTS[2]));
});

test("priority: hard rules beat everything below; then the owner's rules win", () => {
  const lines = proRulebook(VARIANTS[0]).split("\n");
  assert.equal(lines[0], "<priority>");
  assert.ok(lines[1].includes("مفيش أي حاجة تحت (تعليمات العيادة، إجابات الفريق، الذاكرة) تلغي قسم <hard_rules>"));
  assert.ok(lines[1].includes("قواعد صاحب العيادة تحت بتكسب على الأسلوب وخطوات البيع"));
  assert.ok(lines[1].includes("وفي أي تعارض تاني، قواعد صاحب العيادة بتكسب"));
});

test("hard rules: language first, truth, medical red line, honest identity, times, existing booking, one reply", () => {
  for (const v of VARIANTS) {
    const hard = section(proRulebook(v), "hard_rules");
    const lines = hard.split("\n");
    assert.ok(lines[1].includes("اللغة: حددها من آخر رسالة للمريض فقط"), "language first");
    assert.ok(hard.includes("السعر من get_price أو القايمة بالرقم زي ما هو من غير تقريب ولا حساب ولا ضرب في عدد"));
    assert.ok(hard.includes(MEDICAL_RED_LINE));
    assert.ok(hard.includes(IDENTITY_RULE));
    assert.ok(hard.includes("ميعاد قائم: لو في ميعاد جاي في \"المواعيد الجاية\" (حتى لو محجوز بالتليفون)"));
    assert.ok(hard.includes("3 نداءات أدوات بالكتير قبل reply"), "tool budget");
    assert.ok(hard.includes("متسيبش reply فاضي أبداً"));
  }
});

test("identity: never volunteers being AI, but answers a direct question truthfully", () => {
  assert.ok(IDENTITY_RULE.includes("متقولش إنك بوت أو AI من نفسك"));
  assert.ok(IDENTITY_RULE.includes("قول الحقيقة في جملة: إنك المساعد الآلي لاستقبال العيادة"));
  assert.ok(!IDENTITY_RULE.includes("اصرفها"), "no dodge");
});

test("tools: short price terms, the file by id, one retry on an error, reply fields", () => {
  const r = proRulebook({ clinical: false, canBook: true });
  const tools = section(r, "tools");
  for (const needle of ["find_slots", "get_price", "get_patient_file", "slotId", "extraAppointment", "medicineId", "sendMedia"]) {
    assert.ok(tools.includes(needle), needle);
  }
  assert.ok(tools.includes("(\"تقويم\"، \"زرع\"، \"تنضيف\")"), "search prices by a short term");
  assert.ok(tools.includes("جرّب مرة تانية بس من غير تخمين"), "one retry");
  assert.ok(!r.includes("أقرب مواعيد متاحة"), "the old pre-picked slot list is gone");
  assert.ok(!r.includes("slotKey"), "Pro books by slotId, not the old slotKey");
});

test("booking: upcoming first, reschedule without a search, cancel in two steps, a pick books", () => {
  const r = proRulebook({ clinical: false, canBook: true });
  const booking = section(r, "booking");
  assert.ok(booking.includes("ميعاد جاي على الرقم: اذكره في أول رد"));
  assert.ok(booking.includes("ومش واضح لمين، اسأله"), "ask whose it is on a shared number");
  // Same move rule as the standard brain (owner: the two differ only in the model).
  assert.ok(booking.includes(RESCHEDULE_ASK_RULE));
  assert.ok(!booking.includes("ممنوع find_slots و book_slot"));
  assert.ok(booking.includes(CANCEL_RULE));
  assert.ok(CANCEL_RULE.includes("الميعاد لسه محجوز لحد ما يأكد"), "the owner's wording at step one");
  assert.ok(CANCEL_RULE.indexOf("لسه محجوز") < CANCEL_RULE.indexOf("لو أصرّ"), "said before the second step");
  const pick = lineWith(booking, "اختيار ميعاد جديد");
  assert.ok(pick.includes(PREVIOUS_SLOTS_HEADING) && pick.includes("مش open_booking"));
  assert.ok(pick.includes("لو اختار وقت غيرهم ← find_slots"));
  assert.ok(booking.includes("مريض جديد/غير معروف: open_booking و book_slot شغالين"));
  assert.ok(booking.includes("اسأله الحجز لمين، ثم handoff_other"));
});

test("booking off: no book_slot instructions, previous slots, extraAppointment or book_for_other", () => {
  for (const clinical of [false, true]) {
    const r = proRulebook({ clinical, canBook: false });
    assert.ok(r.includes("الحجز مش متاح للرقم ده دلوقتي"));
    assert.ok(!r.includes("اختيار ميعاد جديد"));
    assert.ok(!r.includes("extraAppointment"));
    assert.ok(!r.includes(PREVIOUS_SLOTS_HEADING));
    assert.ok(!r.includes("book_for_other"));
    assert.ok(r.includes(CANCEL_RULE), "cancel still asks first");
  }
});

test("dentist mode: script under the hard rules, red flags listed, the medical red line never outranked", () => {
  const c = proRulebook({ clinical: true, canBook: true });
  const dentist = section(c, "dentist_mode");
  assert.ok(dentist.includes("وضع الدكتور شغال"));
  assert.ok(dentist.includes("نزيف مش بيقف"), "red flags listed");
  assert.ok(dentist.includes("إلا الخطوط الحمرا الطبية وعلامات الخطر"));
  assert.ok(c.indexOf(MEDICAL_RED_LINE) < c.indexOf("<dentist_mode>"));
  assert.ok(!proRulebook({ clinical: false, canBook: true }).includes("وضع الدكتور شغال"));
});

test("offered times are said as their label, and no example time lacks its minutes", () => {
  const r = proRulebook({ clinical: false, canBook: true });
  assert.ok(lineWith(r, "اعرض أي ميعاد بالـ label بتاعه بالظبط").includes("الساعة بالدقايق"));
  for (const v of VARIANTS) assert.ok(!/الساعة \d+(?![\d:/])/.test(proRulebook(v)), `no bare-hour example in ${JSON.stringify(v)}`);
});

// The owner's rewrite is shorter than the old one (2,600-word cap before 19/12/2026).
test("rulebook stays under 2,000 words", () => {
  for (const v of VARIANTS) {
    const words = proRulebook(v).split(/\s+/).filter(Boolean).length;
    assert.ok(words < 2000, `${words} words in ${JSON.stringify(v)}`);
  }
});

/* ------------------------------------------------------------------------------------------- */
/* Turn layer                                                                                   */
/* ------------------------------------------------------------------------------------------- */

test("turn layer shows an upcoming appointment in Arabic and never the old slot list", () => {
  const p = person({ upcoming: [appt({ patientName: "منى", doctor: "د. أحمد", service: "تنضيف" })] });
  // Even if the caller passes the old fields, the Pro layer must not show them.
  const t = proTurnLayer(
    baseInput({ offeredSlots: [{ id: "s1", label: "بكره 5 م" }], bookingStep: "اختيار اليوم", patient: { known: true, name: "منى", upcomingAppointment: "قديم" } }),
    p,
    TODAY,
  );
  const line = lineWith(t, arabicDayLabel("2026-11-05"));
  assert.ok(line.includes(arabicTimeLabel("05:00 PM")), "time label");
  assert.ok(line.includes("د. أحمد") && line.includes("تنضيف") && line.includes("منى (اللي بيكتب)"), line);
  assert.ok(!t.includes("أقرب مواعيد متاحة"));
  assert.ok(!t.includes("slotKey"));
  assert.ok(!t.includes("معندوش ميعاد جاي"), "no contradiction with the appointment list");
  assert.ok(!t.includes("عنده ميعاد جاي: قديم"), "the one-line legacy appointment is replaced by the full list");
});

test("new number + phone-only reception booking: shown as the writer's appointment", () => {
  const p = person({ patientId: null, family: [], writerKnown: false, upcoming: [appt({ patientId: undefined })] });
  const t = proTurnLayer(baseInput({ patient: { known: false } }), p, TODAY);
  const line = lineWith(t, arabicDayLabel("2026-11-05"));
  assert.ok(line.includes("اللي بيكتب"), line);
  assert.ok(!t.includes("مفيش أي ميعاد جاي"));
  // A booking on the number contradicts "new number" and "not linked to any file".
  assert.ok(!t.includes("رقم جديد، مش مسجل عندنا"));
  assert.ok(!t.includes("الرقم ده مش مربوط بأي ملف عندنا"));
  assert.ok(t.includes("بس في حجز على الرقم ده"));
});

test("phone-only booking with one person on the number is that person's", () => {
  const p = person({ upcoming: [appt({ patientId: undefined })] });
  assert.ok(lineWith(proTurnLayer(baseInput(), p, TODAY), arabicDayLabel("2026-11-05")).includes("منى (اللي بيكتب)"));
});

test("phone-only booking on a shared number with an unknown writer is not pinned on anyone", () => {
  const p = person({
    family: [{ id: "p1", name: "منى" }, { id: "p2", name: "عمر" }],
    writerKnown: false,
    upcoming: [appt({ patientId: undefined })],
  });
  const line = lineWith(proTurnLayer(baseInput(), p, TODAY), arabicDayLabel("2026-11-05"));
  assert.ok(line.includes("حد على الرقم ده") && !line.includes("اللي بيكتب"), line);
});

test("turn layer lists every family member and marks who is writing when known", () => {
  const p = person({
    patientId: "p2",
    family: [
      { id: "p1", name: "منى" },
      { id: "p2", name: "عمر" },
      { id: "p3", name: "ليلى" },
    ],
    upcoming: [appt({ patientId: "p3", date: "2026-11-06", time: "06:30 PM" })],
  });
  const t = proTurnLayer(baseInput(), p, TODAY);
  for (const name of ["منى", "عمر", "ليلى"]) assert.ok(t.includes(name), name);
  assert.ok(t.includes("- عمر [p2] ← ده اللي بيكتب"), "writer marked");
  assert.ok(!t.includes("مش معروف مين فيهم"));
  // The family member's appointment names who it is for, without the writer mark.
  const line = lineWith(t, arabicDayLabel("2026-11-06"));
  assert.ok(line.includes("ليلى") && !line.includes("اللي بيكتب"), line);
});

test("shared number, writer not known: nobody is marked, the model is told to ask", () => {
  const p = person({ patientId: "p1", family: [{ id: "p1", name: "منى" }, { id: "p2", name: "عمر" }], writerKnown: false, upcoming: [appt()] });
  const t = proTurnLayer(baseInput(), p, TODAY);
  assert.ok(!t.includes("ده اللي بيكتب"));
  assert.ok(!lineWith(t, arabicDayLabel("2026-11-05")).includes("اللي بيكتب"));
  assert.ok(t.includes("مش معروف مين فيهم اللي بيكتب"));
});

test("patientId null with family: ask who is writing", () => {
  const p = person({ patientId: null, family: [{ id: "p1", name: "منى" }, { id: "p2", name: "عمر" }], writerKnown: false });
  const t = proTurnLayer(baseInput(), p, TODAY);
  assert.ok(t.includes("منى [p1]") && t.includes("عمر [p2]"));
  assert.ok(!t.includes("ده اللي بيكتب"));
  assert.ok(t.includes("مش معروف مين فيهم اللي بيكتب"));
});

test("degraded read: never 'no appointment', the model is told to ask instead", () => {
  const t = proTurnLayer(baseInput(), person({ degraded: true }), TODAY);
  assert.ok(!t.includes("معندوش ميعاد جاي"));
  assert.ok(!t.includes("مفيش أي ميعاد جاي"));
  assert.ok(t.includes("النظام مقدرش يراجع كل الحجوزات"));
  const clean = proTurnLayer(baseInput(), person(), TODAY);
  assert.ok(clean.includes("مفيش أي ميعاد جاي"));
});

test("degraded read with nobody found: never stated as 'not on file' or 'new number'", () => {
  const p = person({ patientId: null, family: [], writerKnown: false, degraded: true });
  const t = proTurnLayer(baseInput({ patient: { known: false } }), p, TODAY);
  assert.ok(!t.includes("الرقم ده مش مربوط بأي ملف عندنا"));
  assert.ok(!t.includes("رقم جديد، مش مسجل عندنا"));
  assert.ok(t.includes("البحث ممكن يكون ناقص"));
  // Not degraded, the same empty result is a fact and may be said.
  const sure = proTurnLayer(baseInput({ patient: { known: false } }), person({ patientId: null, family: [], writerKnown: false }), TODAY);
  assert.ok(sure.includes("الرقم ده مش مربوط بأي ملف عندنا"));
});

test("slots offered on earlier turns are listed by id; not when booking is off", () => {
  const previousSlots = [
    { id: "s1", label: "بكره الساعة 5 م" },
    { id: "s2", label: "الإثنين الساعة 7 م" },
  ];
  const t = proTurnLayer(baseInput(), person(), { ...TODAY, previousSlots });
  assert.ok(t.includes(PREVIOUS_SLOTS_HEADING));
  assert.ok(t.includes("- s1 → بكره الساعة 5 م") && t.includes("- s2 → الإثنين الساعة 7 م"));
  assert.ok(!proTurnLayer(baseInput(), person(), TODAY).includes(PREVIOUS_SLOTS_HEADING), "absent when none");
  assert.ok(!proTurnLayer(baseInput({ canBook: false }), person(), { ...TODAY, previousSlots }).includes(PREVIOUS_SLOTS_HEADING));
});

test("only the last 5 past visits are shown, each with its status", () => {
  const past = Array.from({ length: 8 }, (_, i) => appt({
    id: `v${i}`,
    date: `2026-10-${String(20 - i).padStart(2, "0")}`,
    doctor: "د. أحمد",
    status: i === 0 ? "Completed" : "Scheduled",
  }));
  const t = proTurnLayer(baseInput(), person({ past }), TODAY);
  for (let i = 0; i < 5; i++) assert.ok(t.includes(arabicDayLabel(past[i].date)), `visit ${i}`);
  for (let i = 5; i < 8; i++) assert.ok(!t.includes(arabicDayLabel(past[i].date)), `visit ${i} dropped`);
  assert.ok(lineWith(t, arabicDayLabel(past[0].date)).includes("الحالة: Completed"));
  assert.ok(lineWith(t, arabicDayLabel(past[1].date)).includes("الحالة: Scheduled"));
  assert.ok(!t.includes("اتعملت فعلاً"), "heading does not claim every row happened");
});

test("order: clinic layer, today, people, appointments, memory last and once", () => {
  const p = person({ upcoming: [appt()] });
  const t = proTurnLayer(baseInput({ memory: "سألت عن التقويم الشفاف" }), p, TODAY);
  const at = (s: string) => {
    const i = t.indexOf(s);
    assert.ok(i >= 0, s);
    return i;
  };
  const clinic = at("اسم العيادة: عيادة النور");
  const today = at(`النهارده ${arabicDayLabel("2026-10-31")} (2026-10-31)`);
  const people = at("الناس على الرقم ده");
  const upcoming = at(arabicDayLabel("2026-11-05"));
  const memory = at("سألت عن التقويم الشفاف");
  assert.ok(clinic < today && today < people && people < upcoming && upcoming < memory);
  assert.equal(t.split("سألت عن التقويم الشفاف").length - 1, 1);
});

test("turn layer is deterministic", () => {
  const p = person({ upcoming: [appt()] });
  assert.equal(proTurnLayer(baseInput(), p, TODAY), proTurnLayer(baseInput(), p, TODAY));
});

/* ------------------------------------------------------------------------------------------- */
/* Owner switches: dentist names hidden, branches shown. Off = Plan-1 bytes.                    */
/* ------------------------------------------------------------------------------------------- */

const HIDE_RULE = '- ممنوع تذكر اسم أي دكتور أو طبيب في ردودك: قول "الدكتور" أو "الدكتور المختص" وخلاص، حتى لو المريض سأل.';
const BRANCH_RULE = "- لو المريض سأل عن الفروع (حتى بكلمة «فروع» لوحدها) أو قال إن المكان بعيد أو سأل عن فرع تاني: اعرض عليه الفروع من القائمة (الاسم والعنوان) واسأله أنهي أقرب له — متحوّلش للاستقبال عشان سؤال عن فرع.";

const named = person({
  upcoming: [appt({ doctor: "Mahmoud amgad", service: "تنضيف" })],
  past: [appt({ id: "a0", date: "2026-10-01", doctor: "Sara Ali", status: "Completed" })],
});
const withDentists = () => baseInput({ addressText: "5 شارع 9", facts: { dentists: "د. محمد سمير — زراعة" } });

test("turn layer and rulebook are unchanged when neither new input is set", () => {
  const plain = proTurnLayer(withDentists(), named, TODAY);
  assert.equal(proTurnLayer({ ...withDentists(), hideDoctorNames: false, branchesText: "" }, named, TODAY), plain);
  assert.ok(!plain.includes(HIDE_RULE) && !plain.includes("الفروع:"));
  assert.ok(plain.includes(" مع Mahmoud amgad") && plain.includes(" مع Sara Ali") && plain.includes("د. محمد سمير"));
  for (const v of VARIANTS) assert.equal(proRulebook({ ...v, hideDoctorNames: false }), proRulebook(v));
});

test("hidden names: the rule line, and no dentist named anywhere in the turn layer", () => {
  const t = proTurnLayer({ ...withDentists(), hideDoctorNames: true }, named, { ...TODAY, previousSlots: [{ id: "s1", label: "الخميس 5/11 الساعة 5:00 م" }] });
  assert.equal(t.split("\n").filter((l) => l === HIDE_RULE).length, 1);
  for (const name of ["Mahmoud amgad", "Sara Ali", "محمد سمير"]) assert.ok(!t.includes(name), `no ${name}`);
  assert.ok(!t.includes("- الأطباء:"));
  // The appointment itself is still there: day, time and service, just no dentist.
  assert.ok(t.includes(`${arabicDayLabel("2026-11-05")} الساعة ${arabicTimeLabel("05:00 PM")} — تنضيف`));
});

test("hidden names: the rulebook drops the two lines that tell Pro to name a dentist", () => {
  for (const v of VARIANTS) {
    const r = proRulebook({ ...v, hideDoctorNames: true });
    assert.ok(!r.includes("دوّر على مواعيد الدكتور ده الأول واذكر اسمه"));
    assert.ok(!r.includes('جاوب من خانة "الأطباء"'));
    assert.equal(proRulebook({ ...v, hideDoctorNames: true }), r, "still a pure function");
  }
  assert.ok(proRulebook({ clinical: false, canBook: true }).includes('جاوب من خانة "الأطباء"'));
});

test("branches: the الفروع block next to the address, with the far-away rule", () => {
  const branchesText = "• المعادي: شارع 9 — ت: 01001234567\n• مدينة نصر: 12 عباس العقاد";
  const t = proTurnLayer({ ...withDentists(), branchesText }, named, TODAY);
  assert.ok(t.includes(`العنوان: 5 شارع 9\nالفروع:\n${branchesText}\n${BRANCH_RULE}`));
});

test("the hide rule's line break is written as \\n, not a raw line ending inside the template", () => {
  const proSource = readFileSync(join(here, "../src/lib/botPro/proPrompt.ts"), "utf8");
  assert.ok(proSource.includes("hide ? `\\n${HIDE_DOCTOR_NAMES_RULE}` : \"\""));
  const t = proTurnLayer({ ...withDentists(), hideDoctorNames: true }, named, TODAY);
  assert.ok(t.includes(`\n\n${HIDE_RULE}\n`) || t.includes(`\n${HIDE_RULE}\n`));
  assert.ok(!t.includes("\r"));
});

// ---- hidden number (a lid sender) ---------------------------------------------------------------

test("hidden number: the rulebook asks for the number only while booking is closed", () => {
  const closed = proRulebook({ clinical: false, canBook: false, phoneHidden: true });
  assert.ok(closed.includes(PHONE_HIDDEN_LINE));
  assert.equal(closed.split("\n").filter((l) => l === PHONE_HIDDEN_LINE).length, 1);
  assert.ok(!proRulebook({ clinical: false, canBook: true, phoneHidden: true }).includes(PHONE_HIDDEN_LINE), "open booking: no ask");
  for (const canBook of [true, false]) {
    assert.equal(proRulebook({ clinical: true, canBook, phoneHidden: false }), proRulebook({ clinical: true, canBook }), "false = today's bytes");
  }
});

test("bringing someone along: a plain question, their appointment is book_for_other, a refused transfer is done here", () => {
  for (const clinical of [false, true]) {
    const r = proRulebook({ clinical, canBook: true });
    assert.ok(r.includes("\"ينفع أجيب حد معايا؟\" سؤال عادي"));
    assert.ok(r.includes("book_for_other بجملة ترحيب (+ slotId لو اختار)"));
    // Somebody already on file under this number goes by the name we hold: the code finds their file.
    assert.ok(r.includes("لو الشخص موجود في \"الناس على الرقم ده\" ← people باسمه اللي عندنا"));
    // Names written in the chat are booked together, by the code, after a yes.
    assert.ok(r.includes("حطهم كلهم في people") && r.includes("فمتقولش اتحجز"));
    // With booking closed the action is never taught.
    assert.ok(!proRulebook({ clinical, canBook: false }).includes("book_for_other"));
  }
  for (const v of VARIANTS) assert.ok(proRulebook(v).includes("نفذه في نفس الرد من غير تحويل"));
});

test("exact prices swap only the price line; off, the rulebook is unchanged", () => {
  for (const v of VARIANTS) {
    const off = proRulebook(v);
    const on = proRulebook({ ...v, exactPrices: true });
    assert.equal(proRulebook({ ...v, exactPrices: false }), off, "false = absent, byte for byte");
    assert.ok(off.includes('بصيغة "يبدأ من"'));
    assert.ok(!on.includes('بصيغة "يبدأ من"'));
    assert.ok(on.includes(EXACT_PRICE_RULE));
    assert.equal(on.split("\n").length, off.split("\n").length, "one line swapped, none added");
  }
});

test("Pro carries the one-word line too (فروع alone is a question)", () => {
  const ONE_WORD_RULE = (BP as Record<string, unknown>).ONE_WORD_RULE as string;
  assert.ok(typeof ONE_WORD_RULE === "string");
  for (const v of VARIANTS) assert.ok(proRulebook(v).includes(ONE_WORD_RULE), JSON.stringify(v));
});

test("Pro: the no-info wording line is in the rulebook", () => {
  const NO_INFO = (BP as Record<string, unknown>).NO_INFO_WORDING as string;
  assert.ok(typeof NO_INFO === "string" && proRulebook({ clinical: false, canBook: true }).includes(NO_INFO));
});
