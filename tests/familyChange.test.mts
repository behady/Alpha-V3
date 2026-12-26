/**
 * Several people on one chat: whose visit is cancelled or moved, and what must never happen.
 * Each case is one an independent review of the family booking broke before it went live
 * (26/12/2026). Live turns against the Firestore emulator; the model is scripted.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/familyChange.test.mts
 */
import assert from "node:assert/strict";
import { PHONE, chat, clinic, conversationKey, line, prompts, recordThreadMessage, respondToPatientMessage, setScript, shiftDateKey, tomorrow, type Step } from "./familyChatKit.mjs";

const later = shiftDateKey(tomorrow, 3);
const slot = (time: string, date = tomorrow) => `${date}|${time}|`;
const book = (time: string, extra: Record<string, unknown> = {}): Step => ({ action: "book_slot", reply: "تمام", slotKey: slot(time), ...extra });

/** سامر is the sender and has a visit; نبيل was booked from this chat and has one too. */
async function family(id: string, o: { mode?: string; without?: "samer" | "nabil" } = {}) {
  const ref = await clinic(id, { mode: o.mode ?? "ai_first", known: "سامر عادل" });
  await ref.collection("patients").doc("p2").set({ name: "نبيل عادل", phone: PHONE, phoneKeys: ["1000000001"], bookedBy: "p1" });
  const visit = (doc: string, patientId: string, patientName: string, time: string) =>
    ref.collection("appointments").doc(doc).set({ patientId, patientName, date: later, time, status: "Confirmed", doctor: "", duration: 60 });
  if (o.without !== "samer") await visit("a1", "p1", "سامر عادل", "03:00 PM");
  if (o.without !== "nabil") await visit("a2", "p2", "نبيل عادل", "04:00 PM");
  await ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({ bookedPatientIds: ["p1", "p2"] }, { merge: true });
  const c = chat(id);
  const live = async () => (await c.visits()).filter((a) => a.status !== "Cancelled").map((a) => a.patientName);
  return { ...c, live };
}

const cases: Array<() => Promise<void>> = [];
const cancel: Step = { action: "cancel", reply: "تمام لغيته" };

// Somebody named only to say they ARE coming is not cancelled; "ميعادي" is the sender's.
cases.push(async () => {
  const c = await family("keep");
  assert.equal((await c.say("الغي ميعادي بس وخلي ميعاد نبيل زي ما هو", [cancel])).reason, "appointment_whose_cancel");
  assert.equal((await c.live()).length, 2);
  await c.say("ميعادي", [cancel]);
  assert.deepEqual(await c.live(), ["نبيل عادل"]);
});
// A name in an older question is not this request.
cases.push(async () => {
  const c = await family("older");
  await c.say("هو ميعاد نبيل الساعة كام؟", [{ action: "answer", reply: "ميعاد نبيل يوم الاربع الساعة 4:00 م" }]);
  await c.say("طيب عايز الغي ميعادي", [cancel]);
  assert.deepEqual(await c.live(), ["نبيل عادل"]);
});
// One visit left, and it is not the one they mean: told so, nothing touched.
cases.push(async () => {
  const c = await family("gone", { without: "nabil" });
  const r = await c.say("الغي ميعاد نبيل", [cancel]);
  assert.ok(r.text.includes("مفيش ميعاد جاي باسم نبيل عادل"), r.text);
  assert.deepEqual(await c.live(), ["سامر عادل"]);
  const d = await family("gone2", { without: "samer" });
  await d.say("الغي ميعادي", [cancel]);
  assert.deepEqual(await d.live(), ["نبيل عادل"]);
});
// Two named: the desk does it, and the reply does not claim it is done.
cases.push(async () => {
  const c = await family("both");
  const r = await c.say("الغي ميعاد سامر ونبيل", [cancel]);
  assert.ok(!r.text.includes("لغيته") && r.text.includes("الاستقبال"), r.text);
  assert.equal((await c.live()).length, 2);
});
// The menu bot asks and can hear the answer.
cases.push(async () => {
  const c = await family("menu-whose", { mode: "menu" });
  assert.equal((await c.say("عايز الغي الميعاد")).reason, "appointment_whose_cancel");
  const r = await c.say("نبيل");
  assert.ok(r.text.includes("ألغيت"), JSON.stringify(r));
  assert.deepEqual(await c.live(), ["سامر عادل"]);
});
// "نغير الميعاد" at an offer keeps the names and leaves the sender's own visit alone.
cases.push(async () => {
  const ref = await clinic("offer-move", { mode: "ai_first", known: "أحمد علي" });
  await ref.collection("appointments").doc("own").set({ patientId: "p1", patientName: "أحمد علي", date: later, time: "06:00 PM", status: "Confirmed", doctor: "", duration: 60 });
  const c = chat("offer-move");
  const two = { people: [{ name: "سامر عادل" }, { name: "نبيل عادل" }] };
  assert.equal((await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", [book("02:00 PM", two)])).reason, "group_offer");
  assert.equal((await c.say("ممكن نغير الميعاد لوقت تاني", [{ action: "reschedule", reply: "تمام، يناسبكم امتى؟" }])).reason, "group_change");
  const o = await c.say("بكره الساعة 5", [book("05:00 PM")]);
  assert.match(o.text, /سامر عادل — ⏰ 5:00[\s\S]*نبيل عادل — ⏰ 6:00/);
  assert.equal((await c.visits()).length, 1);
  assert.equal((await c.visits())[0].time, "06:00 PM");
});
// Mid-move, a booking for his wife is hers: his visit stays.
cases.push(async () => {
  const ref = await clinic("mid-move", { mode: "ai_first", known: "أحمد علي" });
  await ref.collection("appointments").doc("own").set({ patientId: "p1", patientName: "أحمد علي", date: later, time: "06:00 PM", status: "Confirmed", doctor: "", duration: 60 });
  const c = chat("mid-move");
  assert.equal((await c.say("عايز اعدل ميعادي", [{ action: "reschedule", reply: "يناسبك امتى؟" }])).reason, "reschedule_ask");
  const r = await c.say("خلاص سيبه زي ما هو، واحجز لمراتي منى كمال بكره الساعة 5", [book("05:00 PM", { people: [{ name: "منى كمال" }] })]);
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((a) => [a.patientName, a.date, a.time]).sort(), [["أحمد علي", later, "06:00 PM"], ["منى كمال", tomorrow, "05:00 PM"]].sort());
});
// Moving a relative's visit does not make the next booking theirs.
cases.push(async () => {
  const c = await family("after-move");
  assert.equal((await c.say("عايز اغير ميعاد نبيل", [{ action: "reschedule", reply: "يناسبه امتى؟" }])).reason, "reschedule_ask");
  assert.equal((await c.say("خلي نبيل عادل بكره الساعة 2", [book("02:00 PM", { people: [{ name: "نبيل عادل" }] })])).reason, "rescheduled");
  assert.equal((await c.saved()).pendingParty, null);
  assert.equal((await c.say("واحجزلي بكره الساعة 7", [book("07:00 PM")])).reason, "booked");
  const seven = (await c.visits()).find((a) => a.time === "07:00 PM");
  assert.equal(seven?.patientId, "p1");
});
// Words that point at nobody else book the sender at once; a friend is asked for by name.
cases.push(async () => {
  await clinic("mine", { mode: "ai_first", known: "أحمد علي" });
  const c = chat("mine");
  assert.equal((await c.say("book me tomorrow at 5 for my teeth", [{ action: "book_slot", reply: "Great", slotKey: slot("05:00 PM") }])).reason, "booked");
  const r = await c.say("واحجز لصاحبي بكره الساعة 7", [book("07:00 PM")]);
  assert.equal(r.reason, "ask_relative_name", JSON.stringify(r));
  assert.equal((await c.say("كريم فوزي")).reason, "booked");
  assert.deepEqual((await c.visits()).map((a) => [a.patientName, a.time]), [["أحمد علي", "05:00 PM"], ["كريم فوزي", "07:00 PM"]]);
});
// The sender's own name spelled another way: their own file with a title, else asked first.
cases.push(async () => {
  await clinic("title", { mode: "ai_first", known: "مدام منى احمد" });
  const c = chat("title");
  assert.equal((await c.say("احجزيلي بكره الساعة 5 باسم منى احمد", [book("05:00 PM", { people: [{ name: "منى احمد" }] })])).reason, "booked");
  assert.equal((await c.patients()).length, 1);
  await clinic("brother", { mode: "ai_first", known: "Mohamed Ali" });
  const d = chat("brother");
  const o = await d.say("احجز بكره الساعة 5 باسم محمود علي", [book("05:00 PM", { people: [{ name: "محمود علي" }] })]);
  assert.equal(o.reason, "group_offer", "never silently on a brother's file");
  assert.equal((await d.say("تمام")).reason, "booked");
  assert.equal((await d.visits())[0].patientName, "محمود علي");
  assert.notEqual((await d.visits())[0].patientId, "p1");
});
// One more relative, not named: asked for, never booked under the name already held.
cases.push(async () => {
  await clinic("newcomer", { mode: "ai_first", known: "أحمد علي" });
  const c = chat("newcomer");
  await c.say("عايز احجز لمنى احمد", [{ action: "answer", reply: "تمام، يناسبها بكره 2:00 ولا 5:00؟", people: [{ name: "منى احمد" }] }]);
  const r = await c.say("وعايز احجز لابني كمان الساعة 5", [book("05:00 PM", { people: [{ name: "منى احمد" }] })]);
  assert.equal(r.reason, "ask_relative_name", JSON.stringify(r));
  assert.equal((await c.visits()).length, 0);
  const o = await c.say("كريم احمد");
  assert.equal(o.reason, "group_offer", JSON.stringify(o));
  assert.ok(o.text.includes("منى احمد") && o.text.includes("كريم احمد"));
});
// A new hour for one of the group: the other is kept, and it is read back.
cases.push(async () => {
  await clinic("one-hour", { mode: "ai_first" });
  const c = chat("one-hour");
  await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", [book("02:00 PM", { people: [{ name: "سامر عادل" }, { name: "نبيل عادل" }] })]);
  const o = await c.say("نبيل عادل الساعة 5 بدل 3", [book("02:00 PM", { people: [{ name: "نبيل عادل", slotKey: slot("05:00 PM") }] })]);
  assert.equal(o.reason, "group_offer", JSON.stringify(o));
  assert.match(o.text, /سامر عادل — ⏰ 2:00[\s\S]*نبيل عادل — ⏰ 5:00/);
  assert.equal((await c.visits()).length, 0);
});

// === the running clock: what lands beside the message ================================================
const say = async (id: string, text: string) => {
  const at = Date.now();
  await recordThreadMessage(id, PHONE, { direction: "in", author: "patient", text, channel: "meta" }, at);
  return (await respondToPatientMessage({ clinicId: id, chatId: PHONE, phone: PHONE, text, now: at, receivedAt: at })) as { status: string; reason: string; text?: string };
};
const atName = async (id: string) => {
  const ref = await clinic(id, { mode: "ai_first" });
  await ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({
    state: "booking_name", lastReason: "ai_ask_name_slot", pendingDate: tomorrow, pendingTimes: ["02:00 PM"], pendingDoctor: "", updatedAtMs: Date.now(), lastMessageAt: Date.now(),
  }, { merge: true });
  return chat(id);
};
// The town two seconds after the name is not a second patient.
cases.push(async () => {
  const c = await atName("town");
  const a = say("town", "محمد احمد");
  await new Promise((r) => setTimeout(r, 1500));
  const b = say("town", "طنطا");
  assert.deepEqual([(await a).status, (await b).reason], ["skipped", "booked"], JSON.stringify([await a, await b]));
  assert.deepEqual((await c.visits()).map((v) => v.patientName), ["محمد احمد"]);
  assert.equal((await c.patients()).length, 1);
});
// A thank-you and a question beside the name: the name is still booked, and the question's turn
// knows who is asking.
cases.push(async () => {
  const c = await atName("thanks");
  setScript([(p) => {
    assert.ok(p.includes("محمد احمد"), "the model knows the patient by now");
    assert.ok(!p.includes("ولسه مبعتوش"), "and is not told to ask for the name");
    return { action: "answer", reply: "العفو يا فندم" };
  }]);
  const a = say("thanks", "محمد احمد");
  await new Promise((r) => setTimeout(r, 1500));
  const b = say("thanks", "متشكر");
  assert.equal((await a).reason, "booked", JSON.stringify(await a));
  assert.equal((await b).status, "replied", JSON.stringify(await b));
  assert.equal((await c.visits()).length, 1);
});
const offered = async (id: string) => {
  const ref = await clinic(id, { mode: "ai_first", known: "سامر عادل" });
  await ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({
    state: "booking_group", lastReason: "group_offer", pendingParty: ["سامر عادل", "نبيل عادل"], updatedAtMs: Date.now(), lastMessageAt: Date.now(),
    pendingGroup: [{ name: "سامر عادل", key: slot("02:00 PM") }, { name: "نبيل عادل", key: slot("03:00 PM") }],
  }, { merge: true });
  return chat(id);
};
// "الغي" while the "تمام" is being booked is about real visits, and is never told "nothing booked".
cases.push(async () => {
  const c = await offered("wait-cancel");
  setScript([cancel]);
  const a = say("wait-cancel", "تمام");
  await new Promise((r) => setTimeout(r, 60));
  const b = say("wait-cancel", "لا استني الغي الحجز");
  assert.equal((await a).reason, "booked", JSON.stringify(await a));
  assert.equal((await b).reason, "appointment_whose_cancel", JSON.stringify(await b));
  assert.equal((await c.visits()).length, 2);
  assert.ok(!(await c.saved()).pendingGroup);
});
// The line went down after the booking: a second "تمام" does not book everyone again.
cases.push(async () => {
  const c = await offered("send-fails");
  line.down = true;
  const a = await say("send-fails", "تمام").finally(() => { line.down = false; });
  assert.equal(a.reason, "send_failed", JSON.stringify(a));
  assert.equal((await c.visits()).length, 2);
  assert.ok(!(await c.saved()).pendingGroup);
});

// === the second review =================================================================================
// The name with another hour: nothing is written at the hour just refused.
cases.push(async () => {
  const c = await atName("name-hour");
  const r = await c.say("سارة محمد\nخليها الساعة 5", [{ action: "answer", reply: "بكره الساعة 5:00 يناسبك؟" }]);
  assert.equal((await c.visits()).length, 0, JSON.stringify(r));
});
// "الاسم/ سارة محمد" is one patient.
cases.push(async () => {
  const c = await atName("label");
  assert.equal((await c.say("الاسم/ سارة محمد")).reason, "booked");
  assert.deepEqual((await c.patients()).map((x) => x.name), ["سارة محمد"]);
  assert.equal((await c.visits()).length, 1);
});
// A refusal, a "we will think", a change only talked about: the next "تمام" books nobody.
cases.push(async () => {
  for (const [i, t] of ["لا خلاص مش عايزين نحجز دلوقتي", "هنفكر ونرد عليك", "عايزين يوم تاني"].entries()) {
    const c = await offered(`declined-${i}`);
    await c.say(t, [{ action: "answer", reply: "تمام، ولا يهم حضرتك" }]);
    await c.say("تمام شكرا", [{ action: "answer", reply: "العفو" }]);
    assert.equal((await c.visits()).length, 0, t);
  }
  // A plain question leaves the offer where it was.
  const c = await offered("asked");
  await c.say("هو الكشف بكام؟", [{ action: "answer", reply: "الاستقبال هيقول لحضرتك. أأكد الحجز؟" }]);
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.equal((await c.visits()).length, 2);
});
// A correction and, before it is answered, the yes: only the one still coming is booked.
cases.push(async () => {
  const c = await offered("unread");
  setScript([book("02:00 PM", { people: [{ name: "سامر عادل" }] }), book("02:00 PM", { people: [{ name: "سامر عادل" }] })]);
  const a = say("unread", "من غير نبيل، هو مش جاي");
  await new Promise((r) => setTimeout(r, 2500));
  const b = say("unread", "تمام");
  assert.equal((await a).status, "skipped", JSON.stringify(await a));
  assert.equal((await b).reason, "booked", JSON.stringify(await b));
  assert.deepEqual((await c.visits()).map((v) => v.patientName), ["سامر عادل"]);
});
// The new hour written only beside the name is still the new hour.
cases.push(async () => {
  const c = await offered("beside");
  const o = await c.say("خلي نبيل الساعة 5 بدل 3", [{ action: "book_slot", reply: "تمام، خليت نبيل الساعة 5:00", people: [{ name: "سامر عادل", slotKey: slot("02:00 PM") }, { name: "نبيل عادل", slotKey: slot("05:00 PM") }] }]);
  assert.equal(o.reason, "group_offer", JSON.stringify(o));
  assert.match(o.text, /نبيل عادل — ⏰ 5:00/);
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.deepEqual((await c.visits()).map((v) => [v.patientName, v.time]).sort(), [["سامر عادل", "02:00 PM"], ["نبيل عادل", "05:00 PM"]].sort());
});
// One relative and one hour: the hour she was asked for, or the truth about it.
cases.push(async () => {
  await clinic("asked-hour", { mode: "ai_first", known: "أحمد علي" });
  const c = chat("asked-hour");
  await c.say("احجز لمراتي منى كمال بكره الساعة 6", [book("07:00 PM", { people: [{ name: "منى كمال", slotKey: slot("07:00 PM") }] })]);
  assert.ok((await c.visits()).every((v) => v.time === "06:00 PM"), JSON.stringify(await c.visits()));
});
// A family from a number we do not know adds one more: her name is asked, and all three are read out.
cases.push(async () => {
  await clinic("newcomer-stranger", { mode: "ai_first" });
  const c = chat("newcomer-stranger");
  const two = [{ name: "سامر عادل" }, { name: "نبيل عادل" }];
  assert.equal((await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", [book("02:00 PM", { people: two })])).reason, "group_offer");
  assert.equal((await c.say("وعايز احجز لاختي كمان", [book("02:00 PM", { people: two })])).reason, "ask_relative_name");
  const o = await c.say("هدى عادل");
  assert.ok(["سامر عادل", "نبيل عادل", "هدى عادل"].every((n) => o.text.includes(n)), JSON.stringify(o));
  assert.equal((await c.patients()).length, 0);
});
// محمد books for his friend محمد سمير: a file of his own.
cases.push(async () => {
  await clinic("same-first", { mode: "ai_first", known: "محمد" });
  const c = chat("same-first");
  assert.equal((await c.say("احجز لصاحبي بكره الساعة 7", [book("07:00 PM")])).reason, "ask_relative_name");
  assert.equal((await c.say("محمد سمير")).reason, "group_offer");
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.notEqual((await c.visits())[0].patientId, "p1");
  assert.equal((await c.visits())[0].patientName, "محمد سمير");
});
// "منى هتيجي" said earlier does not cancel hers.
cases.push(async () => {
  const c = await family("coming");
  await c.say("نبيل هييجي", [{ action: "answer", reply: "ينور" }]);
  await c.say("انا مش هقدر", [{ action: "answer", reply: "ولا يهمك" }]);
  await c.say("الغي الميعاد", [cancel]);
  assert.ok((await c.live()).includes("نبيل عادل"));
});
// The menu bot: one name in answer to an offer for two.
cases.push(async () => {
  for (const [i, [t, want]] of ([["نبيل عادل بس", ["نبيل عادل"]], ["سامر فوزي", ["سامر فوزي", "نبيل عادل"]], ["انا بس", ["سامر عادل"]]] as Array<[string, string[]]>).entries()) {
    const ref = await clinic(`menu-one-${i}`, { mode: "menu", known: "سامر عادل" });
    await ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({
      state: "booking_group", lastReason: "group_offer", pendingParty: ["سامر عادل", "نبيل عادل"], updatedAtMs: Date.now(), lastMessageAt: Date.now(),
      pendingGroup: [{ name: "سامر عادل", key: slot("02:00 PM") }, { name: "نبيل عادل", key: slot("03:00 PM") }],
    }, { merge: true });
    const c = chat(`menu-one-${i}`);
    assert.equal((await c.say(t)).reason, "group_offer", t);
    assert.deepEqual((await c.saved()).pendingParty, want, t);
  }
});

// === the third review ==================================================================================
// "منى هتيجي، الغي التاني" cancels neither before asking.
cases.push(async () => {
  const c = await family("other-one");
  assert.equal((await c.say("نبيل هييجي، الغي التاني", [cancel])).reason, "appointment_whose_cancel");
  assert.equal((await c.live()).length, 2);
});
// The sender by first name only, left alone in the group: his own file.
cases.push(async () => {
  await clinic("short-name", { mode: "ai_first", known: "سامر عادل" });
  const c = chat("short-name");
  await c.say("احجز لسامر ونبيل بكره الساعة 2", [book("02:00 PM", { people: [{ name: "سامر" }, { name: "نبيل" }] })]);
  let r = await c.say("لا من غير نبيل", [book("02:00 PM", { people: [{ name: "سامر" }] })]);
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => v.patientId), ["p1"]);
  assert.equal((await c.patients()).length, 1);
});
// He mentions his son and books for himself: his own file. "ابني احمد" from أحمد is the son.
cases.push(async () => {
  await clinic("mentions", { mode: "ai_first", known: "احمد محمد علي" });
  const c = chat("mentions");
  let r = await c.say("انا احمد محمد، ابني كشف عندكم الشهر اللي فات، وعايز احجز لنفسي بكره الساعة 5", [book("05:00 PM", { people: [{ name: "احمد محمد" }] })]);
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => v.patientId), ["p1"]);
  await clinic("namesake", { mode: "ai_first", known: "احمد" });
  const d = chat("namesake");
  r = await d.say("ابني احمد سامر عايز يكشف بكره الساعة 5", [book("05:00 PM", { people: [{ name: "احمد سامر" }] })]);
  if (r.reason === "group_offer") r = await d.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.notEqual((await d.visits())[0].patientId, "p1");
});
// After "ابعت تاني", the yes is not a yes to an offer whose correction nobody read.
cases.push(async () => {
  const c = await offered("failed-turn");
  await c.ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({ lastReason: "ai_unavailable" }, { merge: true });
  await c.say("تمام", [{ action: "answer", reply: "أأكد الحجز لسامر ونبيل؟" }]);
  assert.equal((await c.visits()).length, 0);
});
// A parent on a new number: the child first, then the parent, each on their own file.
cases.push(async () => {
  await clinic("parent", { mode: "ai_first" });
  const c = chat("parent");
  assert.equal((await c.say("عايز احجز لابني آدم محمود بكره الساعة 5", [book("05:00 PM", { people: [{ name: "آدم محمود" }] })])).reason, "booked");
  const q = await c.say("واحجزلي انا كمان بعده الساعة 6", [book("06:00 PM")]);
  assert.equal(q.reason, "ask_relative_name", JSON.stringify(q));
  let r = await c.say("محمود حسن");
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => [v.patientName, v.time]), [["آدم محمود", "05:00 PM"], ["محمود حسن", "06:00 PM"]]);
  // From now on the number is the parent's, and nothing more is asked.
  assert.equal((await c.say("احجزلي بكره الساعة 8", [book("08:00 PM")])).reason, "booked");
  assert.equal((await c.visits()).find((v) => v.time === "08:00 PM")?.patientName, "محمود حسن");
});
// ...and naming the child again books the child, without a loop.
cases.push(async () => {
  await clinic("child-again", { mode: "ai_first" });
  const c = chat("child-again");
  await c.say("عايز احجز لابني آدم محمود بكره الساعة 5", [book("05:00 PM", { people: [{ name: "آدم محمود" }] })]);
  assert.equal((await c.say("ميعاد تاني بكره الساعة 7", [book("07:00 PM")])).reason, "ask_relative_name");
  let r = await c.say("آدم محمود");
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.equal((await c.patients()).length, 1);
});
// "انا ومنى" from a new number: the writer is asked for, and is the one the number answers as.
cases.push(async () => {
  await clinic("me-and-mona", { mode: "ai_first" });
  const c = chat("me-and-mona");
  const q = await c.say("احجزلي انا ومنى كمال بكره الساعة 3", [book("03:00 PM", { people: [{ name: "منى كمال" }] })]);
  assert.equal(q.reason, "ask_relative_name", JSON.stringify(q));
  const o = await c.say("احمد علي");
  assert.ok(o.reason === "group_offer" && o.text.includes("منى كمال") && o.text.includes("احمد علي"), JSON.stringify(o));
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.equal((await c.patients()).find((x) => !x.bookedBy)?.name, "احمد علي");
  assert.equal((await c.visits()).length, 2);
});

// === the fourth review =================================================================================
/** A new number whose child آدم is booked at 5; the writer has no file. */
const childBooked = async (id: string) => {
  await clinic(id, { mode: "ai_first" });
  const c = chat(id);
  assert.equal((await c.say("عايز احجز لابني آدم محمود بكره الساعة 5", [book("05:00 PM", { people: [{ name: "آدم محمود" }] })])).reason, "booked");
  return c;
};
// "الحجز لمين؟" — "ليا": no patient called ليا; the writer is asked for by name.
cases.push(async () => {
  const c = await childBooked("for-me");
  assert.equal((await c.say("ممكن ميعاد تاني بكره الساعة 7", [book("07:00 PM")])).reason, "ask_relative_name");
  assert.equal((await c.say("ليا")).reason, "ask_relative_name");
  assert.equal((await c.patients()).length, 1);
  const r = await c.say("محمود حسن");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => [v.patientName, v.time]), [["آدم محمود", "05:00 PM"], ["محمود حسن", "07:00 PM"]]);
  assert.equal((await c.patients()).find((x) => !x.bookedBy)?.name, "محمود حسن");
});
// The child again, by first name or as "لابني آدم": the child's own file.
for (const [i, answer] of ["آدم", "لابني آدم"].entries()) cases.push(async () => {
  const c = await childBooked(`child-short-${i}`);
  await c.say("ممكن ميعاد تاني بكره الساعة 7", [book("07:00 PM")]);
  let r = await c.say(answer);
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.equal((await c.patients()).length, 1);
  assert.equal(new Set((await c.visits()).map((v) => v.patientId)).size, 1);
});
// Nobody on the number is the writer: "الغي ميعادي" asks, it does not cancel a child's visit.
cases.push(async () => {
  const c = await childBooked("no-writer");
  await c.say("ممكن ميعاد تاني بكره الساعة 7", [book("07:00 PM")]);
  await c.say("سلمى محمود");
  const live = async () => (await c.visits()).filter((a) => a.status !== "Cancelled").length;
  assert.equal(await live(), 2);
  assert.equal((await c.say("الغي ميعادي", [cancel])).reason, "appointment_whose_cancel");
  assert.equal(await live(), 2);
});
// "نبيل بس" answers "تقصد ميعاد مين؟".
cases.push(async () => {
  const c = await family("only-him");
  assert.equal((await c.say("الغي الميعاد", [cancel])).reason, "appointment_whose_cancel");
  const r = await c.say("نبيل بس", [cancel]);
  assert.notEqual(r.reason, "appointment_whose_cancel", JSON.stringify(r));
  assert.deepEqual(await c.live(), ["سامر عادل"]);
});
// "انا والدته" says who is writing: the child alone is booked, at the hour asked for.
cases.push(async () => {
  await clinic("his-mother", { mode: "ai_first", known: "منى احمد" });
  const c = chat("his-mother");
  let r = await c.say("عايزة احجز لابني آدم بكره الساعة 5، انا والدته", [book("05:00 PM", { people: [{ name: "آدم" }] })]);
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => [v.patientName, v.time]), [["آدم", "05:00 PM"]]);
});

const only = process.argv[2];
for (const [i, run] of cases.entries()) {
  if (only && Number(only) !== i + 1) continue;
  try {
    await run();
    console.log(`ok ${i + 1}`);
  } catch (e) {
    console.error(`FAILED case ${i + 1}:`, (e as Error).stack?.split("\n").slice(0, 9).join("\n"));
    process.exitCode = 1;
  }
}
console.log(process.exitCode ? "familyChange: FAILED" : "familyChange: ok");
process.exit(process.exitCode ?? 0);
