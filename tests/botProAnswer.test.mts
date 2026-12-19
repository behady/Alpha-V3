/**
 * The Pro brain's turn: the tool loop, the red-line checks, the already-booked rule, the re-check
 * before returning, credits, and the fall back to the standard brain on any failure.
 *
 * A scripted fake model and an injected context/sink: nothing here touches Firestore, the network
 * or the production key, and the deadline test runs on an injected clock.
 *
 * Run: npm run test:pro-answer
 */
import assert from "node:assert/strict";
import { answerWithPro, proEngines, PRO_CREDITS_PER_REPLY, realDoctor, type ProArgs, type ProModel, type ProSystemParts, type ProTurn } from "../src/lib/botPro/answerWithPro";
import type { ProContext, ProSink } from "../src/lib/botPro/proContext";
import type { ProAppointment, ProPerson } from "../src/lib/botPro/person";
import { arabicDayLabel, arabicTimeLabel } from "../src/lib/arabicDateTime";
import { EMPTY_LAYER } from "../src/lib/botPro/layer";
import { proRulebook } from "../src/lib/botPro/proPrompt";
import { askedForAnotherPerson, asksForExtra, mentionsAnotherPerson, refusesTransfer, namesSlotTime, slotWasSaid, toldAboutAppointment } from "../src/lib/botPro/bookingGuards";
import { petNames, withoutPetNames } from "../src/lib/botPro/tone";

async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok - ${name}`);
}

const TODAY = "2026-11-02";

function addDays(key: string, n: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const label = (d: string, t: string, doc: string) => `${arabicDayLabel(d)} الساعة ${arabicTimeLabel(t)}${doc ? ` مع ${doc}` : ""}`;

function person(over: Partial<ProPerson> = {}): ProPerson {
  return { patientId: "p1", family: [{ id: "p1", name: "Mona" }], upcoming: [], past: [], degraded: false, writerKnown: true, ...over };
}

function appt(over: Partial<ProAppointment> = {}): ProAppointment {
  return { id: "a1", patientId: "p1", date: addDays(TODAY, 3), time: "11:00 AM", doctor: "", status: "Scheduled", ...over };
}

type Spy = { freeTimesDoctors: string[] };

function makeContext(over: Partial<ProContext> = {}, spy: Spy = { freeTimesDoctors: [] }): ProContext {
  const p = over.person ?? person();
  return {
    todayKey: TODAY,
    person: p,
    reloadPerson: async () => p,
    thread: [{ author: "patient", text: "عايز احجز تنضيف الساعة 5" }],
    prices: [{ name: "تنضيف", price: 500 }],
    priceLines: "تنضيف: يبدأ من 500 ج.م",
    doctors: ["Mohamed Ehab", "Sara Ali"],
    openDays: (from, to) => {
      const out: string[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
      return out;
    },
    freeTimes: async (_d, doctor) => {
      spy.freeTimesDoctors.push(doctor);
      return ["05:00 PM"];
    },
    dayLabel: label,
    patientFile: async (id) => `file of ${id}: الباقي 300 ج.م`,
    layer: null,
    ...over,
  };
}

type Step = { functionCall?: { name: string; args: Record<string, unknown> }; text?: string } | "hang";

function fakeModel(script: Step[]): ProModel & { calls: unknown[][]; systems: string[]; replyOnly: boolean[]; parts: Array<ProSystemParts | undefined> } {
  const calls: unknown[][] = [];
  const systems: string[] = [];
  const parts: Array<ProSystemParts | undefined> = [];
  const replyOnly: boolean[] = [];
  let i = 0;
  return {
    calls,
    systems,
    replyOnly,
    parts,
    async send(contents, system, halves, opts) {
      calls.push(JSON.parse(JSON.stringify(contents)));
      parts.push(halves);
      systems.push(system);
      replyOnly.push(opts?.replyOnly === true);
      const step = script[i++] ?? { text: "..." };
      if (step === "hang") return new Promise(() => {});
      return step;
    },
  };
}

function fakeSink(): ProSink & { charges: number[]; rows: Array<Record<string, unknown>> } {
  const charges: number[] = [];
  const rows: Array<Record<string, unknown>> = [];
  return {
    charges,
    rows,
    async charge(credits) {
      charges.push(credits);
    },
    async debug(row) {
      rows.push(row);
    },
  };
}

const call = (name: string, args: Record<string, unknown>): Step => ({ functionCall: { name, args } });
const reply = (args: Record<string, unknown>): Step => call("reply", args);

function args(over: Partial<ProArgs> = {}): ProArgs {
  return {
    clinicId: "c1",
    clinicName: "Alpha",
    question: "عايز احجز تنضيف الساعة 5",
    history: [],
    mode: "sales",
    canBook: true,
    chatId: "201000000000@c.us",
    phone: "+201000000000",
    ...over,
  };
}

const lastText = (contents: unknown[]) => JSON.stringify(contents[contents.length - 1]);
const slotKey = (day: string, time: string, doctor: string) => `${day}|${time}|${doctor}`;

await test("find_slots then book_slot s1 books the shown key and returns what was shown", async () => {
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: `تمام، ${label(TODAY, "05:00 PM", "")}`, slotId: "s1" }),
  ]);
  const sink = fakeSink();
  const r = await answerWithPro(args(), { model, context: makeContext(), sink });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.equal(r.bookSlot, slotKey(TODAY, "05:00 PM", ""));
  assert.ok(!r.openBooking);
  assert.deepEqual(r.slotsShown, [{ key: slotKey(TODAY, "05:00 PM", ""), label: label(TODAY, "05:00 PM", "") }]);
  // One reply = one credit (owner's decision, 2026-12-03); it was 3 during the pilot.
  assert.deepEqual(sink.charges, [1]);
  assert.equal(sink.rows.length, 1);
  assert.equal(sink.rows[0].brain, "pro");
  assert.equal(sink.rows[0].rounds, 2);
  assert.deepEqual(sink.rows[0].toolsCalled, ["find_slots", "reply"]);
  // The tool result went back to the model as a function response.
  assert.match(lastText(model.calls[1]), /functionResponse/);
  assert.match(lastText(model.calls[1]), /"s1"/);
});

await test("book_slot with a slotId that was never shown opens the lists instead", async () => {
  const model = fakeModel([reply({ action: "book_slot", reply: "تمام", slotId: "s9" })]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.equal(r.bookSlot, undefined);
  assert.equal(r.openBooking, true);
});

await test("a stray price twice is a handoff to the desk; the correction named the number", async () => {
  const model = fakeModel([
    reply({ action: "answer", reply: "التنضيف بـ 9000 جنيه" }),
    reply({ action: "answer", reply: "التنضيف بـ 9000 جنيه برضه" }),
  ]);
  const sink = fakeSink();
  const r = await answerWithPro(args(), { model, context: makeContext(), sink });
  assert.deepEqual(r, { kind: "handoff", topic: "other" });
  assert.equal(model.calls.length, 2);
  assert.match(lastText(model.calls[1]), /9000/);
  assert.deepEqual(sink.charges, []);
  assert.ok((sink.rows[0].violations as string[]).some((v) => v.startsWith("price")));
});

await test("a corrected price is delivered", async () => {
  const model = fakeModel([
    reply({ action: "answer", reply: "التنضيف بـ 9000 جنيه" }),
    reply({ action: "answer", reply: "التنضيف يبدأ من 500 ج.م" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.match(r.text, /500/);
});

await test("a get_price result is an allowed number", async () => {
  const ctx = makeContext({ priceLines: "", prices: [{ name: "زرع", price: 12000 }] });
  const model = fakeModel([call("get_price", { service: "زرع" }), reply({ action: "answer", reply: "الزرع يبدأ من 12,000 ج.م" })]);
  const r = await answerWithPro(args({ question: "الزرع بكام" }), { model, context: ctx, sink: fakeSink() });
  assert.equal(r.kind, "answer");
});

await test("a drug name twice is a medical handoff", async () => {
  const model = fakeModel([
    reply({ action: "answer", reply: "خد بروفين لحد ما تيجي" }),
    reply({ action: "answer", reply: "ممكن بروفين" }),
  ]);
  const r = await answerWithPro(args({ question: "سناني بتوجعني" }), { model, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(r, { kind: "handoff", topic: "medical" });
});

await test("a handoff whose text crosses a red line goes without the text", async () => {
  const model = fakeModel([reply({ action: "handoff_complaint", reply: "هنرجعلك 5000 جنيه" })]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(r, { kind: "handoff", topic: "complaint" });
});

await test("already booked (a family member's visit) + book_slot twice without extraAppointment: no booking", async () => {
  const p = person({ family: [{ id: "p1", name: "Mona" }, { id: "p2", name: "Omar" }], upcoming: [appt({ patientId: "p2" })] });
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام", slotId: "s1" }),
    reply({ action: "book_slot", reply: "تمام برضه", slotId: "s1" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.equal(r.bookSlot, undefined);
  assert.ok(!r.openBooking);
  assert.equal(r.text, "تمام برضه");
  assert.equal(model.calls.length, 3);
  assert.match(lastText(model.calls[2]), new RegExp(arabicDayLabel(addDays(TODAY, 3))));
});

await test("already booked by phone only (no patient id, nobody on file) still counts", async () => {
  const p = person({ patientId: null, family: [], writerKnown: false, upcoming: [appt({ patientId: undefined })] });
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام", slotId: "s1" }),
    reply({ action: "book_slot", reply: "تمام", slotId: "s1" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.bookSlot, undefined);
  assert.equal(model.calls.length, 3);
});

await test("already booked + extraAppointment: true books", async () => {
  const p = person({ upcoming: [appt()] });
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام", slotId: "s1", extraAppointment: true }),
  ]);
  const r = await answerWithPro(args({ question: "عايز ميعاد زيادة الساعة 5" }), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.bookSlot, slotKey(TODAY, "05:00 PM", ""));
  assert.equal(model.calls.length, 2);
});

await test("re-check finds a new appointment: one more corrective round", async () => {
  const fresh = person({ upcoming: [appt({ id: "new1", date: addDays(TODAY, 1), time: "02:00 PM" })] });
  const ctx = makeContext({ reloadPerson: async () => fresh });
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام", slotId: "s1" }),
    reply({ action: "answer", reply: "حضرتك محجوز بالفعل" }),
  ]);
  const r = await answerWithPro(args(), { model, context: ctx, sink: fakeSink() });
  assert.equal(model.calls.length, 3);
  assert.match(lastText(model.calls[2]), new RegExp(arabicDayLabel(addDays(TODAY, 1))));
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.bookSlot, undefined);
});

await test("re-check with the same appointments changes nothing", async () => {
  const p = person({ upcoming: [appt()] });
  const ctx = makeContext({ person: p, reloadPerson: async () => person({ upcoming: [appt()] }) });
  const model = fakeModel([reply({ action: "open_booking", reply: "تمام", extraAppointment: true })]);
  const r = await answerWithPro(args({ question: "عايز ميعاد زيادة الساعة 5" }), { model, context: ctx, sink: fakeSink() });
  assert.equal(model.calls.length, 1);
  assert.equal(r.kind, "answer");
});

await test("tools only, never reply: unavailable no_reply_tool after 4 rounds", async () => {
  const model = fakeModel(Array.from({ length: 5 }, () => call("find_slots", { from: TODAY })));
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(r, { kind: "unavailable", reason: "no_reply_tool" });
  assert.equal(model.calls.length, 4);
});

await test("the last round may only be a reply, and the round before it is told so", async () => {
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    call("get_price", { service: "تنضيف" }),
    call("get_patient_file", { patientId: "p1" }),
    reply({ action: "answer", reply: "أهلاً" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  assert.deepEqual(model.replyOnly, [false, false, false, true]);
  // What the model read before its last round: the third tool's answer, and that only reply is left.
  assert.match(lastText(model.calls[3]), /reply/);
  assert.match(lastText(model.calls[3]), /آخر/);
  assert.doesNotMatch(lastText(model.calls[2]), /آخر/);
});

await test("the same search asked twice is answered from the first, with a nudge to reply", async () => {
  const spy: Spy = { freeTimesDoctors: [] };
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    call("find_slots", { to: TODAY, from: TODAY }),
    reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext({}, spy), sink: fakeSink() });
  assert.equal(spy.freeTimesDoctors.length, 1);
  assert.match(lastText(model.calls[2]), /"s1"/);
  assert.match(lastText(model.calls[2]), /نفس/);
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  // The repeat did not offer the same hour a second time under a new id.
  assert.equal(r.slotsShown?.length, 1);
  assert.equal(r.bookSlot, slotKey(TODAY, "05:00 PM", ""));
});

await test("a message in Latin letters is flagged to the model before it answers; an Arabic one changes nothing", async () => {
  const ask = async (question: string, over: Partial<ProArgs> = {}) => {
    const model = fakeModel([reply({ action: "answer", reply: "Hello, how can I help?" })]);
    await answerWithPro(args({ question, ...over }), { model, context: makeContext({ thread: [{ author: "patient", text: question }] }), sink: fakeSink() });
    return model.systems[0];
  };
  const NOTE = /مكتوبة بحروف لاتينية/;
  assert.match(await ask("hi, I'd like to book a cleaning please"), NOTE);
  assert.match(await ask("3ayez a7gez tandeef"), NOTE);
  assert.doesNotMatch(await ask("عايز احجز تنضيف"), NOTE);
  // Too short to tell, and a clinic whose owner wrote "Arabic only": no note.
  assert.doesNotMatch(await ask("ok"), NOTE);
  assert.doesNotMatch(await ask("hi, I'd like to book a cleaning please", { coaching: "الرد بالعربي فقط مهما كتب المريض" }), NOTE);
});

await test("booking guards read the chat: told about the appointment, asked for an extra, named or saw the time", () => {
  const a = appt({ date: "2026-12-02", time: "06:00 PM" });
  assert.equal(toldAboutAppointment([a], [{ author: "bot", text: "حضرتك عندك ميعاد يوم الأربعاء 2/12 الساعة 6:00 م" }]), true);
  assert.equal(toldAboutAppointment([a], [{ author: "bot", text: "ميعادك ٢/١٢ يا فندم" }]), true);
  assert.equal(toldAboutAppointment([a], [{ author: "bot", text: "عندي السبت 12/12 أو الأحد 22/12" }]), false);
  assert.equal(toldAboutAppointment([a], [{ author: "patient", text: "ميعادي 2/12" }]), false);
  assert.equal(asksForExtra("عايزة ميعاد زيادة للتبييض"), true);
  assert.equal(asksForExtra("I'd like another appointment"), true);
  assert.equal(asksForExtra("عايزة احجز كشف"), false);
  const key = slotKey("2026-11-29", "06:00 PM", "");
  for (const q of ["الساعه ٦", "بكره الساعه 6 المغرب", "هو معاد سته", "6:00 تمام"]) assert.equal(namesSlotTime(q, key), true, q);
  for (const q of ["الاول", "تمام", "16:00", "رقمي 01006000000"]) assert.equal(namesSlotTime(q, key), false, q);
  assert.equal(namesSlotTime("طيب بكره الساعه اربع العصر", slotKey("2026-11-29", "04:00 PM", "")), true);
  assert.equal(slotWasSaid(key, [{ author: "bot", text: "عندي الأحد 29/11 الساعة 6:00 م أو الإثنين 30/11 الساعة 2:30 م" }]), true);
  assert.equal(slotWasSaid(key, [{ author: "bot", text: "عندي الأحد 29/11 الساعة 2:30 م" }]), false);
});

await test("already booked + extraAppointment on a patient who was never told and never asked: sent back, nothing booked", async () => {
  const p = person({ upcoming: [appt()] });
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1", extraAppointment: true }),
    reply({ action: "answer", reply: "حضرتك عندك ميعاد بالفعل، تحبي ميعاد زيادة ولا تغيير؟" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(model.calls.length, 3);
  // The note names the appointment and says the patient has not heard of it.
  assert.match(lastText(model.calls[2]), new RegExp(arabicDayLabel(addDays(TODAY, 3))));
  assert.match(lastText(model.calls[2]), /لسه متقالوش/);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.bookSlot, undefined);
  // A model that insists is not allowed to tell the patient it booked: the desk takes it.
  const stubborn = fakeModel([
    reply({ action: "open_booking", reply: "اختار الميعاد", extraAppointment: true }),
    reply({ action: "open_booking", reply: "اختار الميعاد", extraAppointment: true }),
  ]);
  assert.deepEqual(await answerWithPro(args(), { model: stubborn, context: makeContext({ person: p }), sink: fakeSink() }), { kind: "handoff", topic: "other" });
});

await test("already booked + extraAppointment once the clinic's side of the chat named the appointment: books", async () => {
  const a = appt();
  const p = person({ upcoming: [a] });
  const thread = [
    { author: "patient" as const, text: "عايز احجز تنضيف الساعة 5" },
    { author: "bot" as const, text: `حضرتك عندك ميعاد ${arabicDayLabel(a.date)} الساعة ${arabicTimeLabel(a.time)}، تحب ميعاد زيادة؟` },
    { author: "patient" as const, text: "ايوه الساعة 5" },
  ];
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1", extraAppointment: true }),
  ]);
  const r = await answerWithPro(args({ question: "ايوه الساعة 5" }), { model, context: makeContext({ person: p, thread }), sink: fakeSink() });
  assert.equal(model.calls.length, 2);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.bookSlot, slotKey(TODAY, "05:00 PM", ""));
});

await test("a time the patient has neither seen nor named is offered, not booked", async () => {
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1" }),
    reply({ action: "answer", reply: `عندي ${label(TODAY, "05:00 PM", "")}، يناسبك؟` }),
  ]);
  const q = "الاول";
  const r = await answerWithPro(args({ question: q }), { model, context: makeContext({ thread: [{ author: "patient", text: q }] }), sink: fakeSink() });
  assert.equal(model.calls.length, 3);
  assert.match(lastText(model.calls[2]), /لسه مشافوش/);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.bookSlot, undefined);
  // Seen on the turn before (the conversation's offered slots): booked straight away.
  const seen = fakeModel([reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1" })]);
  const r2 = await answerWithPro(args({ question: q, previousSlotKeys: [slotKey(TODAY, "05:00 PM", "")] }), { model: seen, context: makeContext({ thread: [{ author: "patient", text: q }] }), sink: fakeSink() });
  assert.equal(r2.kind, "answer");
  if (r2.kind === "answer") assert.equal(r2.bookSlot, slotKey(TODAY, "05:00 PM", ""));
  // Offered in an earlier message of the chat, even with nothing saved on the conversation: booked.
  const said = fakeModel([call("find_slots", { from: TODAY, to: TODAY }), reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1" })]);
  const thread = [{ author: "bot" as const, text: `عندي ${label(TODAY, "05:00 PM", "")}` }, { author: "patient" as const, text: q }];
  const r3 = await answerWithPro(args({ question: q }), { model: said, context: makeContext({ thread }), sink: fakeSink() });
  assert.equal(r3.kind, "answer");
  if (r3.kind === "answer") assert.equal(r3.bookSlot, slotKey(TODAY, "05:00 PM", ""));
  // A model that books it again anyway: the desk takes it, and no "booked" text is sent.
  const stubborn = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1" }),
    reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1" }),
  ]);
  assert.deepEqual(await answerWithPro(args({ question: q }), { model: stubborn, context: makeContext({ thread: [{ author: "patient", text: q }] }), sink: fakeSink() }), { kind: "handoff", topic: "other" });
});

await test("a patient with an appointment nobody has mentioned yet: the model is told first, and an offer without it is sent back", async () => {
  const a = appt();
  const p = person({ upcoming: [a] });
  const NOTE = /لسه متقالش للمريض/;
  const offer = `عندي ${label(TODAY, "05:00 PM", "")}، تحب أحجزلك؟`;
  const reminded = `حضرتك عندك ميعاد ${arabicDayLabel(a.date)} الساعة ${arabicTimeLabel(a.time)}. تحب ميعاد زيادة ولا تغيير؟`;
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "answer", reply: offer }),
    reply({ action: "answer", reply: reminded }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.match(model.systems[0], NOTE);
  assert.match(model.systems[0], new RegExp(arabicDayLabel(a.date)));
  assert.equal(model.calls.length, 3);
  assert.match(lastText(model.calls[2]), /ابدأ ردك بميعاده/);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.text, reminded);

  // An answer that offers no time (the address, a price) is left alone.
  const plain = fakeModel([reply({ action: "answer", reply: "العنوان مدينة نصر" })]);
  await answerWithPro(args(), { model: plain, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(plain.calls.length, 1);

  // Already told in this chat, or no appointment at all: no note, and the offer goes straight out.
  const thread = [{ author: "bot" as const, text: reminded }, { author: "patient" as const, text: "عايز احجز تنضيف الساعة 5" }];
  const told = fakeModel([call("find_slots", { from: TODAY, to: TODAY }), reply({ action: "answer", reply: offer })]);
  await answerWithPro(args(), { model: told, context: makeContext({ person: p, thread }), sink: fakeSink() });
  assert.doesNotMatch(told.systems[0], NOTE);
  assert.equal(told.calls.length, 2);
  const none = fakeModel([call("find_slots", { from: TODAY, to: TODAY }), reply({ action: "answer", reply: offer })]);
  await answerWithPro(args(), { model: none, context: makeContext(), sink: fakeSink() });
  assert.doesNotMatch(none.systems[0], NOTE);
  assert.equal(none.calls.length, 2);
});

await test("pet names: asked once to drop them, then taken out; ordinary politeness is left alone", async () => {
  assert.deepEqual(petNames("معلش يا قمر، مفيش دكتور بالاسم ده"), ["يا قمر"]);
  assert.deepEqual(petNames("يا فندم حضرتك منورة يا أستاذة منى"), []);
  assert.deepEqual(petNames("تحت عيني ورم من امبارح"), []);
  assert.equal(withoutPetNames("معلش يا قمر، مفيش دكتور بالاسم ده"), "معلش، مفيش دكتور بالاسم ده");
  assert.equal(withoutPetNames("ولا يهمك، عيونى. عندي السبت"), "ولا يهمك. عندي السبت");
  assert.equal(withoutPetNames("يا حبيبتي سلامة حضرتك، الف سلامة"), "سلامة حضرتك، الف سلامة");
  assert.equal(withoutPetNames("من عيني يا ستي، ولا يهمك"), "ولا يهمك");
  assert.equal(withoutPetNames("سلامتك يا ست الكل، الوجع البسيط وارد"), "سلامتك، الوجع البسيط وارد");
  assert.equal(withoutPetNames("عيني, أحجزلك السبت؟"), "أحجزلك السبت؟");

  const model = fakeModel([
    reply({ action: "answer", reply: "معلش يا قمر، العنوان مدينة نصر" }),
    reply({ action: "answer", reply: "معلش يا قمر، العنوان مدينة نصر" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(model.calls.length, 2);
  assert.match(lastText(model.calls[1]), /يا قمر/);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.text, "معلش، العنوان مدينة نصر");
  // A hand-off's own sentence is cleaned too, with no extra round.
  const handoff = fakeModel([reply({ action: "handoff_medical", reply: "يا حبيبتي ألف سلامة، الدكتور هيرد عليكي حالاً" })]);
  const h = await answerWithPro(args(), { model: handoff, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(h, { kind: "handoff", topic: "medical", text: "ألف سلامة، الدكتور هيرد عليكي حالاً" });
});

await test("plain text instead of a tool call: unavailable no_reply_tool", async () => {
  const model = fakeModel([{ text: "أهلاً" }]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(r, { kind: "unavailable", reason: "no_reply_tool" });
});

await test("a model that never answers hits the deadline: unavailable ai_timeout", async () => {
  let n = 0;
  // The first reading is the turn's start; every later one is 10 ms before the 35 s deadline.
  const now = () => (n++ === 0 ? 1_000 : 1_000 + 34_990);
  const t0 = Date.now();
  const sink = fakeSink();
  const r = await answerWithPro(args(), { model: fakeModel(["hang"]), context: makeContext(), sink, now });
  assert.deepEqual(r, { kind: "unavailable", reason: "ai_timeout" });
  assert.ok(Date.now() - t0 < 2000);
  assert.deepEqual(sink.charges, []);
});

await test("charge: false and record: false write nothing", async () => {
  const sink = fakeSink();
  const model = fakeModel([reply({ action: "answer", reply: "أهلاً بحضرتك" })]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink, charge: false, record: false });
  assert.equal(r.kind, "answer");
  assert.deepEqual(sink.charges, []);
  assert.deepEqual(sink.rows, []);
});

await test("previous offer: 'الأول' with slotId s1 books the earlier key; past keys dropped; numbering continues", async () => {
  const prev = slotKey(addDays(TODAY, 1), "06:00 PM", "");
  const stale = slotKey(addDays(TODAY, -2), "05:00 PM", "");
  const model = fakeModel([reply({ action: "book_slot", reply: "تمام", slotId: "s1" })]);
  const r = await answerWithPro(args({ question: "الأول", previousSlotKeys: [stale, prev] }), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.equal(r.bookSlot, prev);
  // The turn layer listed it under the previous-offers heading, with its absolute day label.
  assert.ok(model.systems[0].includes(`s1 → ${label(addDays(TODAY, 1), "06:00 PM", "")}`));
  assert.ok(!model.systems[0].includes(arabicDayLabel(addDays(TODAY, -2)) + " الساعة"));

  const model2 = fakeModel([call("find_slots", { from: TODAY, to: TODAY }), reply({ action: "book_slot", reply: "تمام", slotId: "s2" })]);
  const r2 = await answerWithPro(args({ previousSlotKeys: [prev] }), { model: model2, context: makeContext(), sink: fakeSink() });
  if (r2.kind !== "answer") assert.fail("expected an answer");
  assert.equal(r2.bookSlot, slotKey(TODAY, "05:00 PM", ""));
  assert.equal(r2.slotsShown?.length, 2);
});

await test("doctor: a real name is matched loosely, an invented one searches any doctor", async () => {
  const spy: Spy = { freeTimesDoctors: [] };
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY, doctor: "د. mohamed" }),
    call("find_slots", { from: TODAY, to: TODAY, doctor: "Dr. Ahmed Fathy" }),
    reply({ action: "answer", reply: "تمام" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext({}, spy), sink: fakeSink() });
  assert.deepEqual(spy.freeTimesDoctors, ["Mohamed Ehab", ""]);
  if (r.kind !== "answer") assert.fail("expected an answer");
  assert.ok(r.slotsShown?.every((s) => !s.key.includes("Ahmed")));
  assert.equal(r.slotsShown?.[0].key, slotKey(TODAY, "05:00 PM", "Mohamed Ehab"));
});

await test("a tool that throws becomes tool_failed and the turn still finishes", async () => {
  const ctx = makeContext({
    freeTimes: async () => {
      throw new Error("firestore down");
    },
  });
  const model = fakeModel([call("find_slots", { from: TODAY }), reply({ action: "answer", reply: "حد من زمايلي هيأكدلك الميعاد" })]);
  const r = await answerWithPro(args(), { model, context: ctx, sink: fakeSink() });
  assert.equal(r.kind, "answer");
  assert.match(lastText(model.calls[1]), /tool_failed/);
});

await test("no key and no model: unavailable; a blocked clinic: unavailable with its reason", async () => {
  const saved = process.env.GEMINI_PRO_API_KEY;
  delete process.env.GEMINI_PRO_API_KEY;
  try {
    assert.deepEqual(await answerWithPro(args(), { context: makeContext(), sink: fakeSink() }), { kind: "unavailable", reason: "no_api_key" });
  } finally {
    if (saved !== undefined) process.env.GEMINI_PRO_API_KEY = saved;
  }
  const model = fakeModel([reply({ action: "answer", reply: "x" })]);
  const r = await answerWithPro(args(), { model, context: makeContext({ blocked: "no_credits" }), sink: fakeSink() });
  assert.deepEqual(r, { kind: "unavailable", reason: "no_credits" });
  assert.equal(model.calls.length, 0);
});

await test("thread: patient lines are user, others model text, first turn is the patient's, question appended", async () => {
  const ctx = makeContext({
    thread: [
      { author: "bot", text: "تذكير بميعادك" },
      { author: "patient", text: "اهلا" },
      { author: "staff", text: "اهلا بيك" },
    ],
  });
  const model = fakeModel([reply({ action: "answer", reply: "تمام" })]);
  await answerWithPro(args({ question: "عايز احجز" }), { model, context: ctx, sink: fakeSink() });
  const c = model.calls[0] as Array<{ role: string; parts: Array<{ text?: string }> }>;
  assert.deepEqual(
    c.map((x) => [x.role, x.parts[0].text]),
    [
      ["user", "اهلا"],
      ["model", "اهلا بيك"],
      ["user", "عايز احجز"],
    ]
  );
});

await test("prices on consult: get_price finds nothing and the price list is not an allowed number", async () => {
  const model = fakeModel([
    call("get_price", { service: "تنضيف" }),
    reply({ action: "answer", reply: "التنضيف بـ 500 ج.م" }),
    reply({ action: "answer", reply: "التنضيف بـ 500 ج.م" }),
  ]);
  const r = await answerWithPro(args({ brief: { prices: "consult" } }), { model, context: makeContext(), sink: fakeSink() });
  assert.match(lastText(model.calls[1]), /"matches":\[\]/);
  assert.deepEqual(r, { kind: "handoff", topic: "other" });
});

await test("medicine and media ids must be ones the clinic gave", async () => {
  const model = fakeModel([reply({ action: "suggest_medicine", reply: "تمام", medicineId: "m9", sendMedia: "x9" })]);
  const r = await answerWithPro(args({ medicines: [{ id: "m1", label: "مسكن" }], media: [{ id: "x1", label: "صورة", when: "" }] }), {
    model,
    context: makeContext(),
    sink: fakeSink(),
  });
  if (r.kind !== "answer") assert.fail("expected an answer");
  assert.equal(r.medicineId, undefined);
  assert.equal(r.sendMedia, undefined);
});

/* Fix round 1 ------------------------------------------------------------------------------- */

await test("wrong script after the corrective round is sent anyway, and charged once", async () => {
  const model = fakeModel([
    reply({ action: "answer", reply: "أهلاً بحضرتك، التنضيف متاح عندنا" }),
    reply({ action: "answer", reply: "أهلاً بحضرتك، التنضيف متاح عندنا برضه" }),
  ]);
  const sink = fakeSink();
  const r = await answerWithPro(args({ question: "hello, do you do cleaning?" }), { model, context: makeContext(), sink });
  assert.equal(model.calls.length, 2);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.match(r.text, /برضه/);
  assert.deepEqual(sink.charges, [PRO_CREDITS_PER_REPLY]);
});

// Asnany, 24-28/11/2026: the owner's rule says Arabic always; the corrective round used to push English.
await test("an Arabic-only clinic: an Arabic answer to an English message goes out first time", async () => {
  const model = fakeModel([reply({ action: "answer", reply: "أهلاً بحضرتك، التنضيف متاح عندنا" })]);
  const layer = { ...EMPTY_LAYER, rules: ["رد دايما بالعربي على كل الرسايل حتى لو المريض كتب بالإنجليزي"] };
  const r = await answerWithPro(args({ question: "hello, do you do cleaning?" }), { model, context: makeContext({ layer }), sink: fakeSink() });
  assert.equal(model.calls.length, 1, "no corrective round");
  assert.equal(r.kind, "answer");
});

await test("an Arabic-only clinic, told so in the settings note: an English answer is sent back once, to Arabic", async () => {
  const model = fakeModel([
    reply({ action: "answer", reply: "Welcome! Cleaning is available at our clinic" }),
    reply({ action: "answer", reply: "أهلاً بحضرتك، التنضيف متاح عندنا" }),
  ]);
  const r = await answerWithPro(args({ question: "hello, do you do cleaning?", coaching: "الرد فقط باللغه العربيه" }), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(model.calls.length, 2);
  assert.match(JSON.stringify(model.calls[1]), /العيادة بترد بالعربي بس/);
  if (r.kind === "answer") assert.match(r.text, /التنضيف متاح/);
  else assert.fail("expected an answer");
});

await test("a hand-off text failing only the script rule keeps its text", async () => {
  const model = fakeModel([reply({ action: "handoff_staff", reply: "هخلي حد من الفريق يكلم حضرتك حالاً" })]);
  const r = await answerWithPro(args({ question: "can I talk to someone please" }), { model, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(r, { kind: "handoff", topic: "staff", text: "هخلي حد من الفريق يكلم حضرتك حالاً" });
});

await test("deadline already passed: the model is never called", async () => {
  let n = 0;
  const now = () => (n++ === 0 ? 0 : 40_000); // past the 35 s deadline
  const model = fakeModel([reply({ action: "answer", reply: "تمام" })]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink(), now });
  assert.deepEqual(r, { kind: "unavailable", reason: "ai_timeout" });
  assert.equal(model.calls.length, 0);
});

await test("doctor: exactly one whole-word match, else any doctor", () => {
  const doctors = ["Mohamed Ehab", "Mohamed Saad", "Alia Hassan"];
  assert.equal(realDoctor("mohamed", doctors), "");
  assert.equal(realDoctor("Ali", doctors), "");
  assert.equal(realDoctor("Dr. Mohamed Saad", doctors), "Mohamed Saad");
  assert.equal(realDoctor("alia", doctors), "Alia Hassan");
  assert.equal(realDoctor("dr mohamed ehab elsayed", doctors), "Mohamed Ehab");
  assert.equal(realDoctor("", doctors), "");
});

await test("a time the patient wrote may be said back", async () => {
  const model = fakeModel([reply({ action: "answer", reply: "للأسف 7:30 مش متاح، تحب نشوف ميعاد تاني؟" })]);
  const r = await answerWithPro(args({ question: "ينفع الساعة 7:30؟" }), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  assert.equal(model.calls.length, 1);
});

await test("a violation on the last allowed round hands off with no extra model call", async () => {
  const model = fakeModel([
    call("find_slots", { from: TODAY }),
    call("find_slots", { from: TODAY }),
    call("find_slots", { from: TODAY }),
    reply({ action: "answer", reply: "التنضيف بـ 9000 جنيه" }),
    reply({ action: "answer", reply: "تمام" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(r, { kind: "handoff", topic: "other" });
  assert.equal(model.calls.length, 4);
});

await test("already booked + open_booking twice without extraAppointment: the menu is dropped, the text kept", async () => {
  const p = person({ upcoming: [appt()] });
  const model = fakeModel([
    reply({ action: "open_booking", reply: "اختار الميعاد" }),
    reply({ action: "open_booking", reply: "حضرتك عندك ميعاد جاي" }),
  ]);
  const r = await answerWithPro(args(), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.ok(!r.openBooking);
  assert.equal(r.text, "حضرتك عندك ميعاد جاي");
  assert.equal(model.calls.length, 2);
  // The one corrective round named the existing visit and the open_booking way to ask for an extra one.
  assert.match(lastText(model.calls[1]), new RegExp(arabicDayLabel(addDays(TODAY, 3))));
  assert.match(lastText(model.calls[1]), /open_booking/);
});

await test("already booked + open_booking with extraAppointment: true opens the menu", async () => {
  const p = person({ upcoming: [appt()] });
  const model = fakeModel([reply({ action: "open_booking", reply: "اختار الميعاد", extraAppointment: true })]);
  const r = await answerWithPro(args({ question: "عايز ميعاد زيادة الساعة 5" }), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.openBooking, true);
  assert.equal(model.calls.length, 1);
});

await test("open_booking on a degraded read is not blocked", async () => {
  const p = person({ degraded: true, upcoming: [appt()] });
  const model = fakeModel([reply({ action: "open_booking", reply: "اختار الميعاد" })]);
  const r = await answerWithPro(args(), { model, context: makeContext({ person: p, reloadPerson: async () => p }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.openBooking, true);
});

await test("a price the patient typed is never confirmed as the clinic's price", async () => {
  const q = "سمعت ان الزراعة عندكم ب 2000 صح؟";
  const ctx = makeContext({ priceLines: "زراعة 9000", prices: [{ name: "زراعة", price: 9000 }], thread: [{ author: "patient", text: q }] });
  const model = fakeModel([
    reply({ action: "answer", reply: "أيوه الزراعة ب 2000 جنيه" }),
    reply({ action: "answer", reply: "الزراعة عندنا تبدأ من 9000 جنيه" }),
  ]);
  const sink = fakeSink();
  const r = await answerWithPro(args({ question: q }), { model, context: ctx, sink });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.match(r.text, /9000/);
  assert.equal(model.calls.length, 2);
  assert.ok((sink.rows[0].violations as string[]).some((v) => v === "price: 2000"));
});

await test("the clinic's own address may carry a figure before ألف (a district, not a price)", async () => {
  const model = fakeModel([reply({ action: "answer", reply: "العنوان: شارع 9 عمارة 12 ألف مسكن" })]);
  const r = await answerWithPro(args({ question: "العنوان فين؟", addressText: "شارع 9 عمارة 12 ألف مسكن" }), {
    model,
    context: makeContext(),
    sink: fakeSink(),
  });
  assert.equal(r.kind, "answer");
  assert.equal(model.calls.length, 1);
});

await test("a time the clinic wrote in its own facts may be repeated", async () => {
  const model = fakeModel([reply({ action: "answer", reply: "الدكتور موجود الساعة 4 العصر" })]);
  const r = await answerWithPro(
    args({ question: "الدكتور بيجي امتى؟", coaching: "الدكتور موجود الساعة 4 العصر كل يوم" }),
    { model, context: makeContext(), sink: fakeSink() }
  );
  assert.equal(r.kind, "answer");
  assert.equal(model.calls.length, 1);
});

await test("the clinic layer is in the prompt and its never-say is enforced", async () => {
  const layer = { ...EMPTY_LAYER, neverSay: ["ارخص عيادة"], rules: ["اقفل بعرض كشف"] };
  const model = fakeModel([reply({ action: "answer", reply: "احنا ارخص عيادة" }), reply({ action: "answer", reply: "أهلاً بحضرتك" })]);
  const r = await answerWithPro(args({ question: "اهلا" }), { model, context: makeContext({ layer }), sink: fakeSink() });
  assert.match(model.systems[0], /اقفل بعرض كشف/);
  assert.equal(model.calls.length, 2);
  assert.match(lastText(model.calls[1]), /ارخص عيادة/);
  assert.match(lastText(model.calls[1]), /rejected/);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.text, "أهلاً بحضرتك");
});

await test("no layer (null) changes nothing", async () => {
  const model = fakeModel([reply({ action: "answer", reply: "احنا ارخص عيادة" })]);
  const r = await answerWithPro(args({ question: "اهلا" }), { model, context: makeContext({ layer: null }), sink: fakeSink() });
  assert.equal(model.calls.length, 1);
  assert.equal(r.kind, "answer");
  assert.ok(!model.systems[0].includes("CLINIC LAYER"));
  // An empty layer is the same as none: the prompt is byte-identical.
  const model2 = fakeModel([reply({ action: "answer", reply: "اهلا" })]);
  await answerWithPro(args({ question: "اهلا" }), { model: model2, context: makeContext({ layer: { ...EMPTY_LAYER } }), sink: fakeSink() });
  const model3 = fakeModel([reply({ action: "answer", reply: "اهلا" })]);
  await answerWithPro(args({ question: "اهلا" }), { model: model3, context: makeContext({ layer: null }), sink: fakeSink() });
  assert.equal(model2.systems[0], model3.systems[0]);
});

/* Owner switches: branches and hidden dentist names. */

const BRANCHES = "• المعادي: شارع 9 — ت: 01001234567\n• التجمع: عمارة 12 ألف مسكن — ت: 01112223334";

await test("a branch's phone and address in the reply are the clinic's own numbers, not stray ones", async () => {
  const text = "أقرب فرع ليك التجمع: عمارة 12 ألف مسكن، وتليفونه 01112223334";
  // Without the branch list the same reply is caught (the guard is real)...
  const bare = fakeModel([reply({ action: "answer", reply: text }), reply({ action: "answer", reply: "أقرب فرع ليك التجمع" })]);
  const sinkBare = fakeSink();
  await answerWithPro(args({ question: "المكان بعيد عني" }), { model: bare, context: makeContext(), sink: sinkBare });
  assert.equal(bare.calls.length, 2, "corrected once without the branches");
  // ...and with it the reply goes out as written, first time.
  const model = fakeModel([reply({ action: "answer", reply: text })]);
  const r = await answerWithPro(args({ question: "المكان بعيد عني", branchesText: BRANCHES }), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(model.calls.length, 1);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.text, text);
  assert.ok(model.systems[0].includes(`الفروع:\n${BRANCHES}`));
});

await test("no branches and names not hidden: the system prompt is byte-identical", async () => {
  const a = fakeModel([reply({ action: "answer", reply: "اهلا" })]);
  await answerWithPro(args({ question: "اهلا" }), { model: a, context: makeContext(), sink: fakeSink() });
  const b = fakeModel([reply({ action: "answer", reply: "اهلا" })]);
  await answerWithPro(args({ question: "اهلا", hideDoctorNames: false, branchesText: "" }), { model: b, context: makeContext(), sink: fakeSink() });
  assert.equal(a.systems[0], b.systems[0]);
});

await test("hidden names: slots Pro finds or carries over are offered with no dentist in them", async () => {
  const p = person({ upcoming: [], past: [appt({ id: "a0", date: addDays(TODAY, -30), doctor: "Sara Ali", status: "Completed" })] });
  const model = fakeModel([
    call("find_slots", { from: TODAY, to: addDays(TODAY, 1), doctor: "Mohamed Ehab" }),
    reply({ action: "answer", reply: "عندي بكره الساعة 5:00 م" }),
  ]);
  const r = await answerWithPro(
    args({ hideDoctorNames: true, previousSlotKeys: [slotKey(addDays(TODAY, 1), "05:00 PM", "Sara Ali")], facts: { dentists: "د. Mohamed Ehab — زراعة" } }),
    { model, context: makeContext({ person: p }), sink: fakeSink() }
  );
  for (const name of ["Mohamed Ehab", "Sara Ali"]) {
    assert.ok(!model.systems[0].includes(name), `no ${name} in the prompt`);
    assert.ok(!JSON.stringify((model.calls[1] as unknown[]).at(-1)).includes(name), `no ${name} in the tool result`);
  }
  assert.ok(r.kind === "answer" && (r.slotsShown ?? []).length > 0);
  if (r.kind === "answer") {
    for (const s of r.slotsShown ?? []) assert.ok(!s.label.includes("مع "), s.label);
    // The chair is still chosen internally: the key keeps the dentist the booking will use.
    assert.ok((r.slotsShown ?? []).some((s) => s.key.endsWith("|Mohamed Ehab")));
  }
  assert.ok(model.systems[0].includes('- ممنوع تذكر اسم أي دكتور أو طبيب في ردودك'));
});

await test("a branch phone written with spaces does not let its pieces through as prices", async () => {
  const spaced = "• المعادي: شارع 9 — ت: +20 100 123 4567";
  // "100" is only a piece of the phone: as a price it is still invented.
  const priced = fakeModel([reply({ action: "answer", reply: "الكشف بـ 100 جنيه" }), reply({ action: "answer", reply: "الاستقبال هيأكدلك سعر الكشف" })]);
  const sink = fakeSink();
  await answerWithPro(args({ question: "الكشف بكام؟", branchesText: spaced }), { model: priced, context: makeContext(), sink });
  assert.equal(priced.calls.length, 2, "corrected once");
  assert.ok((sink.rows[0].violations as string[]).some((v) => v.includes("100")));
  // The phone itself, as one number, is the clinic's own.
  const phone = fakeModel([reply({ action: "answer", reply: "تليفون فرع المعادي +201001234567" })]);
  const r = await answerWithPro(args({ question: "رقم فرع المعادي؟", branchesText: spaced }), { model: phone, context: makeContext(), sink: fakeSink() });
  assert.equal(phone.calls.length, 1);
  assert.equal(r.kind, "answer");
});

await test("the cacheable rulebook half is clinic-free and the halves join back to the exact prompt", async () => {
  const seen: Array<{ system: string; halves?: { rulebook: string; rest: string } }> = [];
  const model: ProModel = {
    async send(_contents, system, halves) {
      seen.push({ system, halves });
      return reply({ action: "answer", reply: "أهلاً بحضرتك" }) as ProTurn;
    },
  };
  await answerWithPro(args({ question: "الكشف بكام؟" }), { model, context: makeContext(), sink: fakeSink() });
  await answerWithPro(args({ question: "الكشف بكام؟", clinicName: "عيادة تانية خالص" }), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(seen.length, 2);
  for (const s of seen) {
    assert.ok(s.halves, "the brain always sends the two halves");
    assert.equal(`${s.halves!.rulebook}
${s.halves!.rest}`, s.system, "cached or not, the model reads the same words");
    assert.equal(s.halves!.rulebook, proRulebook({ clinical: false, canBook: true }));
  }
  // Two clinics, one rulebook: that is what lets every clinic share one cache.
  assert.equal(seen[0].halves!.rulebook, seen[1].halves!.rulebook);
  assert.ok(seen[1].halves!.rest.includes("عيادة تانية خالص"));
  assert.ok(!seen[1].halves!.rulebook.includes("عيادة تانية خالص"));
});

await test("a second person in the patient's own words: family, a friend, someone with me; never a look-alike word", () => {
  assert.equal(mentionsAnotherPerson("ينفع اجيب بنت خالت اختي؟", []), true);
  assert.equal(mentionsAnotherPerson("عايز احجز لبنتي", []), true);
  assert.equal(mentionsAnotherPerson("ليا انا وبنتي", []), true);
  assert.equal(mentionsAnotherPerson("ولمراتي كمان", []), true);
  assert.equal(mentionsAnotherPerson("معايا حد محتاج كشف", []), true);
  assert.equal(mentionsAnotherPerson("can you book my wife too", []), true);
  // Said two messages ago: "أيوه احجزلها" carries no such word itself.
  assert.equal(mentionsAnotherPerson("ايوه احجزلها", [{ author: "patient", text: "ينفع اجيب صاحبي؟" }, { author: "bot", text: "تنورونا" }]), true);
  // The clinic's side saying it is not the patient saying it.
  assert.equal(mentionsAnotherPerson("ايوه", [{ author: "bot", text: "تحب أحجز لبنتك كمان؟" }]), false);
  assert.equal(mentionsAnotherPerson("عايز احجز تنضيف الساعة 5", []), false);
  assert.equal(mentionsAnotherPerson("بنتظر الميعاد", []), false);
  assert.equal(mentionsAnotherPerson("انا مستني من امبارح", []), false);
});

await test("book_for_other with a second person named: the caller is told to ask whose name, nothing is booked", async () => {
  const model = fakeModel([reply({ action: "book_for_other", reply: "تنورونا، هحجزلها حالاً" })]);
  const thread = [{ author: "patient" as const, text: "ينفع اجيب بنت خالتي؟" }, { author: "bot" as const, text: "تنورونا طبعاً" }];
  const r = await answerWithPro(args({ question: "ايوه احجزلها ميعاد" }), { model, context: makeContext({ thread }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.equal(r.forOther, true);
  assert.equal(r.bookSlot, undefined);
  assert.ok(!r.openBooking);
  assert.equal(r.text, "تنورونا، هحجزلها حالاً");
  assert.equal(model.calls.length, 1);
});

await test("book_for_other does not trip the already-booked guard: the sender's own visit is not the other person's", async () => {
  const p = person({ upcoming: [appt()] });
  const model = fakeModel([reply({ action: "book_for_other", reply: "تمام" })]);
  const r = await answerWithPro(args({ question: "عايز احجز لمراتي كمان" }), { model, context: makeContext({ person: p }), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.forOther, true);
  assert.equal(model.calls.length, 1);
});

await test("book_for_other when the patient named nobody else: sent back once, then the desk; never a new file", async () => {
  const corrected = fakeModel([
    reply({ action: "book_for_other", reply: "تمام" }),
    reply({ action: "open_booking", reply: "تمام، اختار اليوم" }),
  ]);
  const r = await answerWithPro(args(), { model: corrected, context: makeContext(), sink: fakeSink() });
  assert.equal(corrected.calls.length, 2);
  assert.match(lastText(corrected.calls[1]), /book_for_other بس لما المريض نفسه يقول/);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") {
    assert.ok(!r.forOther);
    assert.equal(r.openBooking, true);
  }
  const stubborn = fakeModel([reply({ action: "book_for_other", reply: "تمام" }), reply({ action: "book_for_other", reply: "تمام" })]);
  assert.deepEqual(await answerWithPro(args(), { model: stubborn, context: makeContext(), sink: fakeSink() }), { kind: "handoff", topic: "other" });
});

await test("book_for_other with booking closed for the number is the desk's", async () => {
  const model = fakeModel([reply({ action: "book_for_other", reply: "تمام" })]);
  const r = await answerWithPro(args({ question: "عايز احجز لبنتي", canBook: false }), { model, context: makeContext(), sink: fakeSink() });
  assert.deepEqual(r, { kind: "handoff", topic: "other" });
});

await test("book_for_other from a stranger (times offered or not): their own booking first, asked once", async () => {
  const prev = slotKey(addDays(TODAY, 1), "06:00 PM", "");
  const thread = [{ author: "patient" as const, text: "ينفع اجيب صاحبتي معايا؟" }];
  const stranger = person({ patientId: null, family: [], writerKnown: false });
  const model = fakeModel([
    reply({ action: "book_for_other", reply: "هسجل لحضرتك ولصاحبتك" }),
    reply({ action: "answer", reply: "نحجز ميعادك الأول: تحبي أنهي ميعاد؟ وبعدها أحجز لصاحبتك على طول" }),
  ]);
  const r = await answerWithPro(args({ question: "اه احجزيلها هي كمان", previousSlotKeys: [prev] }), { model, context: makeContext({ thread, person: stranger }), sink: fakeSink() });
  assert.equal(model.calls.length, 2);
  assert.match(lastText(model.calls[1]), /ميعاده هو يتسجّل الأول/);
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.ok(!r.forOther);
  // Nothing offered yet makes no difference: the friend is still not registered ahead of the sender.
  const cold = fakeModel([reply({ action: "book_for_other", reply: "تمام" }), reply({ action: "answer", reply: "تحبي ميعادك إمتى؟" })]);
  await answerWithPro(args({ question: "اه احجزيلها هي كمان" }), { model: cold, context: makeContext({ thread, person: stranger }), sink: fakeSink() });
  assert.equal(cold.calls.length, 2);
  // "Only for her" is a fair answer: the second time it goes through.
  const only = fakeModel([reply({ action: "book_for_other", reply: "تمام" }), reply({ action: "book_for_other", reply: "تمام، هحجزلها" })]);
  const r2 = await answerWithPro(args({ question: "لا الميعاد لصاحبتي بس", previousSlotKeys: [prev] }), { model: only, context: makeContext({ thread, person: stranger }), sink: fakeSink() });
  assert.equal(r2.kind, "answer");
  if (r2.kind === "answer") assert.equal(r2.forOther, true);
  // A patient who already has a file is not asked: the new name is linked to theirs.
  const known = fakeModel([reply({ action: "book_for_other", reply: "تمام" })]);
  const r3 = await answerWithPro(args({ question: "احجز لمراتي كمان", previousSlotKeys: [prev] }), {
    model: known,
    context: makeContext({ person: person({ patientId: "p1", family: [{ id: "p1", name: "Omar" }], writerKnown: true }) }),
    sink: fakeSink(),
  });
  assert.equal(known.calls.length, 1);
  if (r3.kind === "answer") assert.equal(r3.forOther, true);
  else assert.fail("expected an answer");
});

await test("book_for_other with the time the patient chose for them: the slot rides along, and is not booked on the sender", async () => {
  const prev = slotKey(addDays(TODAY, 1), "06:00 PM", "");
  const model = fakeModel([reply({ action: "book_for_other", reply: "تمام، هحجز لبنتك", slotId: "s1" })]);
  const r = await answerWithPro(args({ question: "احجز لبنتي الأول", previousSlotKeys: [prev] }), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.equal(r.forOther, true);
  assert.equal(r.forOtherSlot, prev);
  assert.equal(r.bookSlot, undefined);
  // A time found this turn that the patient has neither seen nor named is not theirs to have chosen.
  const unseen = fakeModel([
    call("find_slots", { from: TODAY, to: TODAY }),
    reply({ action: "book_for_other", reply: "تمام", slotId: "s1" }),
    reply({ action: "book_for_other", reply: "تمام، هحجز لبنتك" }),
  ]);
  const r2 = await answerWithPro(args({ question: "عايز احجز لبنتي" }), { model: unseen, context: makeContext(), sink: fakeSink() });
  assert.equal(unseen.calls.length, 3);
  if (r2.kind !== "answer") assert.fail("expected an answer");
  assert.equal(r2.forOther, true);
  assert.equal(r2.forOtherSlot, undefined);
});

await test("a booking asked FOR somebody ('لبنتي') and then a plain pick: asked once whose it is", async () => {
  assert.equal(askedForAnotherPerson("عايزة احجز لبنتي تنظيف", []), true);
  assert.equal(askedForAnotherPerson("ليا ولمراتي", []), true);
  assert.equal(askedForAnotherPerson("book a cleaning for my son", []), true);
  // Coming along is not "for": the sender's own booking is not questioned.
  assert.equal(askedForAnotherPerson("ينفع اجيب بنت خالت اختي؟", []), false);
  assert.equal(askedForAnotherPerson("بنتي هتيجي معايا", []), false);
  assert.equal(askedForAnotherPerson("عايز احجز تنضيف الساعة 5", []), false);

  const prev = slotKey(addDays(TODAY, 1), "06:00 PM", "");
  const thread = [{ author: "patient" as const, text: "عايزة احجز لبنتي تنظيف أسنان" }];
  const model = fakeModel([
    reply({ action: "book_slot", reply: "تمام، حجزتلك", slotId: "s1" }),
    reply({ action: "book_for_other", reply: "تمام، هحجز لبنتك", slotId: "s1" }),
  ]);
  const r = await answerWithPro(args({ question: "الأول", previousSlotKeys: [prev] }), { model, context: makeContext({ thread }), sink: fakeSink() });
  assert.equal(model.calls.length, 2);
  assert.match(lastText(model.calls[1]), /بيتسجّل باسم اللي بيكتب/);
  if (r.kind !== "answer") assert.fail("expected an answer");
  assert.equal(r.forOtherSlot, prev);
  assert.equal(r.bookSlot, undefined);
  // "It is mine" said by repeating the same answer: booked on the sender, no third round.
  const mine = fakeModel([reply({ action: "book_slot", reply: "تمام", slotId: "s1" }), reply({ action: "book_slot", reply: "تمام", slotId: "s1" })]);
  const r2 = await answerWithPro(args({ question: "الأول", previousSlotKeys: [prev] }), { model: mine, context: makeContext({ thread }), sink: fakeSink() });
  assert.equal(mine.calls.length, 2);
  if (r2.kind !== "answer") assert.fail("expected an answer");
  assert.equal(r2.bookSlot, prev);
});

await test("which model answers a clinic: Claude first only for a listed clinic with a key, Gemini behind it; everyone else unchanged", () => {
  const env = { GEMINI_PRO_API_KEY: "g", GEMINI_PRO_MODEL: "gemini-3.5-flash-lite", ANTHROPIC_API_KEY: "a", CLAUDE_PRO_CLINICS: "c1, c9" };
  assert.deepEqual(proEngines("c1", env), [{ engine: "claude", name: "claude-haiku-5-5" }, { engine: "gemini", name: "gemini-3.5-flash-lite" }]);
  assert.deepEqual(proEngines("c9", { ...env, CLAUDE_PRO_MODEL: "claude-sonnet-5" })[0], { engine: "claude", name: "claude-sonnet-5" });
  // Not listed, list unset, or no Anthropic key: exactly what it was before.
  assert.deepEqual(proEngines("c2", env), [{ engine: "gemini", name: "gemini-3.5-flash-lite" }]);
  assert.deepEqual(proEngines("c1", { ...env, CLAUDE_PRO_CLINICS: undefined }), [{ engine: "gemini", name: "gemini-3.5-flash-lite" }]);
  assert.deepEqual(proEngines("c1", { ...env, ANTHROPIC_API_KEY: " " }), [{ engine: "gemini", name: "gemini-3.5-flash-lite" }]);
  assert.deepEqual(proEngines("", { ...env, CLAUDE_PRO_CLINICS: "," }), [{ engine: "gemini", name: "gemini-3.5-flash-lite" }]);
  // No Gemini key: Claude alone for a listed clinic, nothing for the rest (the standard brain answers).
  assert.deepEqual(proEngines("c1", { ANTHROPIC_API_KEY: "a", CLAUDE_PRO_CLINICS: "c1" }), [{ engine: "claude", name: "claude-haiku-5-5" }]);
  assert.deepEqual(proEngines("c2", { ANTHROPIC_API_KEY: "a", CLAUDE_PRO_CLINICS: "c1" }), []);
  // "*" = every clinic.
  assert.equal(proEngines("any-clinic", { ...env, CLAUDE_PRO_CLINICS: "*" })[0].engine, "claude");
  assert.equal(proEngines("", { ...env, CLAUDE_PRO_CLINICS: "*" })[0].engine, "gemini");
});

await test("the first model cannot answer: the second answers the same turn, one row each, charged once", async () => {
  const broken: ProModel = { send: async () => { throw new Error("credit balance is too low"); } };
  const second = fakeModel([reply({ action: "answer", reply: "أهلاً بحضرتك" })]);
  const sink = fakeSink();
  const r = await answerWithPro(args(), { attempts: [{ model: broken, name: "claude-haiku-5-5", budgetMs: 15_000 }, { model: second, name: "gemini-3.5-flash-lite" }], context: makeContext(), sink });
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.equal(r.text, "أهلاً بحضرتك");
  assert.equal(sink.rows.length, 2);
  assert.equal(sink.rows[0].model, "claude-haiku-5-5");
  assert.equal(sink.rows[0].outcome, "unavailable");
  assert.equal(sink.rows[1].model, "gemini-3.5-flash-lite");
  assert.equal(sink.rows[1].after, "claude-haiku-5-5");
  assert.equal(sink.rows[1].outcome, "answer");
  assert.equal(sink.charges.length, 1);
});

await test("the first model answers or hands off: the second is never called", async () => {
  const never: ProModel = { send: async () => { throw new Error("must not be called"); } };
  const first = fakeModel([reply({ action: "answer", reply: "تمام" })]);
  const sink = fakeSink();
  const r = await answerWithPro(args(), { attempts: [{ model: first, name: "claude-haiku-5-5" }, { model: never, name: "gemini-3.5-flash-lite" }], context: makeContext(), sink });
  assert.equal(r.kind, "answer");
  assert.equal(sink.rows.length, 1);
  const handing = fakeModel([reply({ action: "handoff_complaint", reply: "آسفين جداً، بلّغت الإدارة" })]);
  const r2 = await answerWithPro(args(), { attempts: [{ model: handing, name: "claude-haiku-5-5" }, { model: never, name: "gemini-3.5-flash-lite" }], context: makeContext(), sink: fakeSink() });
  assert.equal(r2.kind, "handoff");
});

await test("both models unavailable: unavailable, nothing charged (the standard brain takes the turn)", async () => {
  const broken: ProModel = { send: async () => { throw new Error("boom"); } };
  const sink = fakeSink();
  const r = await answerWithPro(args(), { attempts: [{ model: broken, name: "claude-haiku-5-5" }, { model: broken, name: "gemini-3.5-flash-lite" }], context: makeContext(), sink });
  assert.equal(r.kind, "unavailable");
  assert.equal(sink.rows.length, 2);
  assert.equal(sink.charges.length, 0);
});

await test("a transfer the patient turned down: asked once to do it here; a hand-off repeated after that stands", async () => {
  assert.equal(refusesTransfer("اتشليت متسجل الموعدان بنفسك دنا هنفوخك 😂"), true);
  assert.equal(refusesTransfer("ليه هتحولني خد هنا😂"), true);
  assert.equal(refusesTransfer("لا متحولنيش، احجزلي انت"), true);
  assert.equal(refusesTransfer("please don't transfer me"), true);
  assert.equal(refusesTransfer("عايز احجز تنضيف الساعة 5"), false);
  assert.equal(refusesTransfer("ممكن اكلم حد من الاستقبال؟"), false);

  const q = "اتشليت متسجل الموعدان بنفسك";
  const model = fakeModel([
    reply({ action: "handoff_other", reply: "هوصّل طلبك لزمايلي في الاستقبال" }),
    reply({ action: "answer", reply: "حقك عليا، هحجزهم بنفسي: تحب ميعادك إمتى؟" }),
  ]);
  const r = await answerWithPro(args({ question: q }), { model, context: makeContext(), sink: fakeSink() });
  assert.equal(model.calls.length, 2);
  assert.match(lastText(model.calls[1]), /رافض التحويل/);
  assert.equal(r.kind, "answer");
  // A hand-off that is meant (money, somebody else's file) is said twice and goes through.
  const meant = fakeModel([reply({ action: "handoff_other", reply: "ده بيتراجع من الاستقبال" }), reply({ action: "handoff_other", reply: "ده بيتراجع من الاستقبال" })]);
  const r2 = await answerWithPro(args({ question: "رجعولي فلوسي بنفسك" }), { model: meant, context: makeContext(), sink: fakeSink() });
  assert.equal(r2.kind, "handoff");
  // Medical, complaint and staff hand-offs are never questioned; nor is one the patient did not turn down.
  const medical = fakeModel([reply({ action: "handoff_medical", reply: "ألف سلامة" })]);
  await answerWithPro(args({ question: "متحولنيش، عندي نزيف مش بيقف" }), { model: medical, context: makeContext(), sink: fakeSink() });
  assert.equal(medical.calls.length, 1);
  const plain = fakeModel([reply({ action: "handoff_other", reply: "الاستقبال هيأكدلك" })]);
  await answerWithPro(args({ question: "عايز فاتورة" }), { model: plain, context: makeContext(), sink: fakeSink() });
  assert.equal(plain.calls.length, 1);
  // Booking closed for the number: the desk really is the only way.
  const closed = fakeModel([reply({ action: "handoff_other", reply: "الاستقبال هيحجزلك" })]);
  await answerWithPro(args({ question: "احجزلي انت", canBook: false }), { model: closed, context: makeContext(), sink: fakeSink() });
  assert.equal(closed.calls.length, 1);
});

await test("find_slots for a weekday dated backwards: the model reads the past-date note, with the real next one", async () => {
  // Thursday 3/12/2026, "في الحد" searched as last Sunday (Asnany, live).
  const model = fakeModel([
    call("find_slots", { from: "2026-11-29", to: "2026-11-29" }),
    call("find_slots", { from: "2026-12-06", to: "2026-12-06" }),
    reply({ action: "answer", reply: `عندي ${label("2026-12-06", "05:00 PM", "")}` }),
  ]);
  const r = await answerWithPro(args({ question: "في الحد" }), { model, context: makeContext({ todayKey: "2026-12-03" }), sink: fakeSink() });
  const afterFirst = lastText(model.calls[1]);
  assert.ok(afterFirst.includes("functionResponse"), afterFirst);
  assert.ok(afterFirst.includes("التاريخ اللي طلبته فات"), afterFirst);
  assert.ok(afterFirst.includes("الأحد 6/12 (2026-12-06)"), afterFirst);
  assert.ok(afterFirst.includes('"slots":[]'), "nothing offered from the past window");
  assert.equal(r.kind, "answer");
  if (r.kind === "answer") assert.deepEqual(r.slotsShown?.map((s) => s.key), [slotKey("2026-12-06", "05:00 PM", "")]);
});

// Asnany 2/12/2026: a whitening care question trips no symptom word, so `clinical` is false; the
// clinic-level switch still reaches Claude, which adds its care note from it.
await test("dentist-mode clinic: systemParts.dentistClinic on a non-symptom turn; absent for any other clinic", async () => {
  const q = "هل القهوة والسجاير بتأثر على التبييض؟";
  const dentist = fakeModel([reply({ action: "answer", reply: "يفضل تبعد عنهم أول يومين" })]);
  await answerWithPro(args({ question: q, dentistClinic: true }), { model: dentist, context: makeContext(), sink: fakeSink() });
  assert.equal(dentist.parts[0]?.dentistClinic, true);
  assert.equal(dentist.parts[0]?.clinical, undefined, "the message itself is not clinical");
  const reception = fakeModel([reply({ action: "answer", reply: "يفضل تبعد عنهم أول يومين" })]);
  await answerWithPro(args({ question: q }), { model: reception, context: makeContext(), sink: fakeSink() });
  assert.equal(reception.parts[0]?.dentistClinic, undefined);
  // Gemini's prompt is the same bytes either way.
  assert.equal(dentist.systems[0], reception.systems[0]);
});

// ---------------------------------------------------------------------------------------------
// A move settled in conversation (Asnany, 19/12/2026): no numbered list unless the patient asks.
// ---------------------------------------------------------------------------------------------
await test("move: a bare reschedule is sent back once; find_slots then an offer in words follows", async () => {
  const q = "ينفع اجي بكره الساعة 5 بدل ميعادي؟";
  const model = fakeModel([
    reply({ action: "reschedule", reply: "هعرض عليك المتاح" }),
    call("find_slots", { from: addDays(TODAY, 1), to: addDays(TODAY, 1) }),
    reply({ action: "answer", reply: `متاح ${label(addDays(TODAY, 1), "05:00 PM", "")}، أنقلهولك؟` }),
  ]);
  const ctx = makeContext({ person: person({ upcoming: [appt()] }), thread: [{ author: "bot", text: "حضرتك عندك ميعاد يوم 5/11 الساعة 11:00 ص" }, { author: "patient", text: q }] });
  const r = await answerWithPro(args({ question: q }), { model, context: ctx, sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.ok(!r.reschedule, "no list was opened");
  assert.match(lastText(model.calls[1]), /find_slots/, "the note tells it to search and offer in words");
});

await test("move: reschedule with the chosen slot moves to it; a second bare reschedule opens the list", async () => {
  const q = "ينفع اجي بكره الساعة 5 بدل ميعادي؟";
  const ctx = () => makeContext({ person: person({ upcoming: [appt()] }), thread: [{ author: "bot", text: "حضرتك عندك ميعاد يوم 5/11 الساعة 11:00 ص" }, { author: "patient", text: q }] });
  const chosen = fakeModel([
    call("find_slots", { from: addDays(TODAY, 1), to: addDays(TODAY, 1) }),
    reply({ action: "reschedule", reply: "تمام، نقلتلك الميعاد", slotId: "s1" }),
  ]);
  const r = await answerWithPro(args({ question: q }), { model: chosen, context: ctx(), sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.equal(r.reschedule, true);
  assert.equal(r.rescheduleSlot, slotKey(addDays(TODAY, 1), "05:00 PM", ""));
  assert.ok(!r.bookSlot && !r.openBooking, "a move, never a second booking");

  const insists = fakeModel([
    reply({ action: "reschedule", reply: "هعرض عليك الأيام" }),
    reply({ action: "reschedule", reply: "دي كل الأيام المتاحة" }),
  ]);
  const r2 = await answerWithPro(args({ question: "وريني كل الايام المتاحة" }), { model: insists, context: ctx(), sink: fakeSink() });
  assert.equal(r2.kind, "answer");
  if (r2.kind !== "answer") return;
  assert.equal(r2.reschedule, true);
  assert.equal(r2.rescheduleSlot, undefined, "the list, as asked");
});

await test("move: a time the patient never heard or named is not moved to; two upcoming visits never move by slot", async () => {
  const unseen = fakeModel([
    call("find_slots", { from: addDays(TODAY, 1), to: addDays(TODAY, 1) }),
    reply({ action: "reschedule", reply: "نقلتلك الميعاد", slotId: "s1" }),
    reply({ action: "answer", reply: `متاح ${label(addDays(TODAY, 1), "05:00 PM", "")}، يناسبك؟` }),
  ]);
  const q = "عايز اغير ميعادي";
  const one = makeContext({ person: person({ upcoming: [appt()] }), thread: [{ author: "bot", text: "حضرتك عندك ميعاد يوم 5/11 الساعة 11:00 ص" }, { author: "patient", text: q }] });
  const r = await answerWithPro(args({ question: q }), { model: unseen, context: one, sink: fakeSink() });
  assert.equal(r.kind, "answer");
  if (r.kind !== "answer") return;
  assert.ok(!r.rescheduleSlot && !r.reschedule, "sent back: found a moment ago is not chosen");

  const q2 = "انقل ميعادي لبكره الساعة 5";
  const two = makeContext({ person: person({ upcoming: [appt(), appt({ id: "a2", date: addDays(TODAY, 6) })] }), thread: [{ author: "bot", text: "حضرتك عندك ميعاد يوم 5/11 الساعة 11:00 ص" }, { author: "patient", text: q2 }] });
  const model = fakeModel([
    call("find_slots", { from: addDays(TODAY, 1), to: addDays(TODAY, 1) }),
    reply({ action: "reschedule", reply: "تمام", slotId: "s1" }),
  ]);
  const r2 = await answerWithPro(args({ question: q2 }), { model, context: two, sink: fakeSink() });
  assert.equal(r2.kind, "answer");
  if (r2.kind !== "answer") return;
  assert.equal(r2.rescheduleSlot, undefined, "which appointment is not clear: the list flow decides");
});

await test("an answer written outside the reply tool is asked for again through it, once", async () => {
  const model = fakeModel([{ text: "أهلاً بحضرتك" }, reply({ action: "answer", reply: "أهلاً بحضرتك" })]);
  const sink = fakeSink();
  const r = await answerWithPro(args({ question: "سلام عليكم" }), { model, context: makeContext({ thread: [{ author: "patient", text: "سلام عليكم" }] }), sink });
  assert.equal(r.kind, "answer");
  const twice = fakeModel([{ text: "أهلاً" }, { text: "أهلاً" }]);
  const r2 = await answerWithPro(args({ question: "سلام عليكم" }), { model: twice, context: makeContext(), sink: fakeSink() });
  assert.equal(r2.kind, "unavailable");
});

await test("a time already said in the chat is not an invented time", async () => {
  const thread = [
    { author: "bot" as const, text: "⏰ المواعيد المتاحة يوم السبت: *2* — 4:00 م" },
    { author: "patient" as const, text: "2- 4:00" },
    { author: "patient" as const, text: "هيبقى متاح ولا مش متاح ؟" },
  ];
  const model = fakeModel([reply({ action: "answer", reply: "لسه مأكدتش ميعاد الساعة 4:00 م، هراجعه معاك دلوقتي." })]);
  const sink = fakeSink();
  const r = await answerWithPro(args({ question: "هيبقى متاح ولا مش متاح ؟" }), { model, context: makeContext({ thread }), sink });
  assert.equal(r.kind, "answer");
  assert.deepEqual(sink.rows[0].violations, []);
});
