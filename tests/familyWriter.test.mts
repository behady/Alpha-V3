/**
 * Several people on one chat, second half: whose file a visit goes on, and who the writer is.
 * "ليا", "انا ومنى احمد", a parent with no file who books a child first. Same bench as familyChange.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/familyWriter.test.mts
 */
import assert from "node:assert/strict";
import { PHONE, chat, clinic, conversationKey, prompts, recordThreadMessage, respondToPatientMessage, setScript, shiftDateKey, tomorrow, type Step } from "./familyChatKit.mjs";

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

const offered = async (id: string) => {
  const ref = await clinic(id, { mode: "ai_first", known: "سامر عادل" });
  await ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({
    state: "booking_group", lastReason: "group_offer", pendingParty: ["سامر عادل", "نبيل عادل"], updatedAtMs: Date.now(), lastMessageAt: Date.now(),
    pendingGroup: [{ name: "سامر عادل", key: slot("02:00 PM") }, { name: "نبيل عادل", key: slot("03:00 PM") }],
  }, { merge: true });
  return chat(id);
};

const cases: Array<() => Promise<void>> = [];
const cancel: Step = { action: "cancel", reply: "تمام لغيته" };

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

// === the last review ===================================================================================
// "انا وحماتي سعاد" from a new number: the writer is asked for, and the number is the writer's.
for (const [i, [words, name]] of ([["انا وحماتي سعاد", "سعاد"], ["انا وزميلي كريم", "كريم"], ["ليا ولابن اختي يوسف", "يوسف"]] as const).entries()) cases.push(async () => {
  await clinic(`me-and-kin-${i}`, { mode: "ai_first" });
  const c = chat(`me-and-kin-${i}`);
  const q = await c.say(`عايزة احجز ${words} بكره الساعة 3`, [book("03:00 PM", { people: [{ name }] })]);
  assert.equal(q.reason, "ask_relative_name", JSON.stringify(q));
  assert.equal((await c.patients()).length, 0);
  const o = await c.say("هدى سالم");
  assert.ok(o.reason === "group_offer" && o.text.includes(name) && o.text.includes("هدى سالم"), JSON.stringify(o));
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.deepEqual((await c.patients()).filter((x) => !x.bookedBy).map((x) => x.name), ["هدى سالم"]);
  assert.equal((await c.visits()).length, 2);
});
// "Send me the names" — "انا ومنى احمد": منى, not "ومنى", and the writer beside her. Known and new.
for (const known of [true, false]) cases.push(async () => {
  const id = `me-and-answer-${known ? "known" : "new"}`;
  await clinic(id, { mode: "ai_first", ...(known ? { known: "سامر عادل" } : {}) });
  const c = chat(id);
  assert.equal((await c.say("عايز احجز لشخصين بكره الساعة 3", [book("03:00 PM")])).reason, "ask_relative_name");
  let r = await c.say("انا ومنى احمد");
  if (!known) {
    assert.equal(r.reason, "ask_relative_name", JSON.stringify(r));
    r = await c.say("سامر عادل");
  }
  assert.ok(r.reason === "group_offer" && r.text.includes("👤 منى احمد") && r.text.includes("سامر عادل"), JSON.stringify(r));
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.deepEqual((await c.patients()).map((x) => x.name).sort(), ["سامر عادل", "منى احمد"].sort());
  assert.deepEqual((await c.patients()).filter((x) => !x.bookedBy).map((x) => x.name), ["سامر عادل"]);
  assert.equal(new Set((await c.visits()).map((v) => v.patientId)).size, 2);
});
// "منى احمد", then "انا", a moment apart: one offer with both, whichever turn wins.
for (const [i, pair] of [["منى احمد", "انا"], ["انا", "منى احمد"]].entries()) cases.push(async () => {
  const id = `me-second-${i}`;
  await clinic(id, { mode: "ai_first", known: "سامر عادل" });
  const c = chat(id);
  assert.equal((await c.say("عايز احجز لشخصين بكره الساعة 3", [book("03:00 PM")])).reason, "ask_relative_name");
  // The rest of the chat is on the bench's own clock, hours ago; the question is still open now.
  await c.ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({ updatedAtMs: Date.now(), lastMessageAt: Date.now() }, { merge: true });
  const at = Date.now();
  await recordThreadMessage(id, PHONE, { direction: "in", author: "patient", text: pair[0], channel: "meta" }, at);
  const first = respondToPatientMessage({ clinicId: id, chatId: PHONE, phone: PHONE, text: pair[0], now: at, receivedAt: at });
  await new Promise((r) => setTimeout(r, 1200));
  const later = Date.now();
  await recordThreadMessage(id, PHONE, { direction: "in", author: "patient", text: pair[1], channel: "meta" }, later);
  const [a, b] = (await Promise.all([first, respondToPatientMessage({ clinicId: id, chatId: PHONE, phone: PHONE, text: pair[1], now: later, receivedAt: later })])) as Array<{ reason: string; text?: string }>;
  assert.equal(a.reason, "superseded_waiting", JSON.stringify([a, b]));
  assert.ok(b.reason === "group_offer" && String(b.text).includes("منى احمد") && String(b.text).includes("سامر عادل"), JSON.stringify(b));
  assert.equal((await c.visits()).length, 0);
});

// === the replayed chats ================================================================================
const PAIR = "عايز احجز لشخصين بكره الساعة 3";
// Every way of saying "me and one more": the two of them, under their own names, read back first.
for (const [i, [answer, name]] of ([["1- انا\n2- منى احمد", "منى احمد"], ["منى احمد\nوانا", "منى احمد"], ["انا وايهاب حسن", "ايهاب حسن"], ["انا ووليد احمد", "وليد احمد"]] as const).entries()) for (const known of [true, false]) cases.push(async () => {
  const id = `pair-${i}-${known ? "known" : "new"}`;
  await clinic(id, { mode: "ai_first", ...(known ? { known: "سامر عادل" } : {}) });
  const c = chat(id);
  assert.equal((await c.say(PAIR, [book("03:00 PM")])).reason, "ask_relative_name");
  let r = await c.say(answer);
  assert.equal((await c.visits()).length, 0, "nothing is written before the names are read back");
  if (!known) {
    // "1- انا / 2- منى احمد" from a new number: the writer's own name is still missing.
    assert.equal(r.reason, "ask_relative_name", JSON.stringify(r));
    r = await c.say("سامر عادل");
  }
  assert.ok(r.reason === "group_offer" && r.text.includes(`👤 ${name}`) && r.text.includes("👤 سامر عادل"), JSON.stringify(r));
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.deepEqual((await c.patients()).map((x) => x.name).sort(), ["سامر عادل", name].sort());
  assert.deepEqual((await c.patients()).filter((x) => !x.bookedBy).map((x) => x.name), ["سامر عادل"]);
  assert.equal((await c.visits()).length, 2);
});
// Three brothers with "و" before the second and third, one cancelled by name, booked again next day
// while the model forgets to say who for: always his own file.
cases.push(async () => {
  await clinic("brothers", { mode: "ai_first", known: "سامر عادل" });
  const c = chat("brothers");
  await c.say("عايز احجز ل3 اشخاص بكره الساعة 2", [book("02:00 PM")]);
  assert.equal((await c.say("سامر عادل\nونبيل عادل\nوكريم عادل")).reason, "group_offer");
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.deepEqual((await c.patients()).map((x) => x.name).sort(), ["سامر عادل", "نبيل عادل", "كريم عادل"].sort());
  await c.say("الغي ميعاد نبيل", [cancel]);
  assert.deepEqual((await c.visits()).filter((v) => v.status === "Cancelled").map((v) => v.patientName), ["نبيل عادل"]);
  const again = book("06:00 PM", { reply: "تمام، حجزت لنبيل" });
  const o = await c.say("عايز احجز لنبيل عادل بكره الساعة 6", [again, again]);
  assert.ok(o.reason === "group_offer" && o.text.includes("👤 نبيل عادل"), JSON.stringify(o));
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.equal((await c.visits()).find((v) => v.time === "06:00 PM")?.patientName, "نبيل عادل");
  assert.equal((await c.patients()).length, 3);
});
// "احجزلي انا ونبيل وكريم": the writer makes three.
cases.push(async () => {
  await clinic("me-and-two", { mode: "ai_first", known: "سامر عادل" });
  const c = chat("me-and-two");
  const o = await c.say("احجزلي انا ونبيل عادل وكريم عادل بكره الساعة 2", [book("02:00 PM", { people: [{ name: "نبيل عادل" }, { name: "كريم عادل" }] })]);
  assert.ok(o.reason === "group_offer" && ["سامر", "نبيل", "كريم"].every((n) => o.text.includes(`👤 ${n} عادل`)), JSON.stringify(o));
});

// === the release check =================================================================================
// "مظبوط" is a yes. A new order is not, even when the model repeats both names.
cases.push(async () => {
  const c = await offered("other-yes");
  await c.say("مظبوط");
  assert.equal((await c.visits()).length, 2);
});
cases.push(async () => {
  const c = await offered("swap");
  const r = await c.say("خلي نبيل الاول", [book("02:00 PM", { people: [{ name: "نبيل عادل" }, { name: "سامر عادل" }] })]);
  assert.equal(r.reason, "group_offer", JSON.stringify(r));
  assert.equal((await c.visits()).length, 0);
});
// A new number books two children: the number is not a child's, and "me too" asks who is writing.
for (const [i, [ask, names]] of ([["عايزة احجز لبنتي وابني بكره الساعة 3", "ليلى محمود\nسامر محمود"], ["عايز احجز لشخصين بكره الساعة 3", "ابني سامر محمود\nوبنتي ليلى محمود"]] as const).entries()) cases.push(async () => {
  await clinic(`two-children-${i}`, { mode: "ai_first" });
  const c = chat(`two-children-${i}`);
  assert.equal((await c.say(ask, [book("03:00 PM")])).reason, "ask_relative_name");
  assert.equal((await c.say(names)).reason, "group_offer");
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.ok((await c.patients()).every((x) => x.bookedBy), "neither child is the one this number answers as");
  assert.equal((await c.say("واحجزلي انا كمان بكره الساعة 6", [book("06:00 PM")])).reason, "ask_relative_name");
  let r = await c.say("هدى سالم");
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.equal((await c.visits()).find((v) => v.time === "06:00 PM")?.patientName, "هدى سالم");
});
// "احجز لنبيل" with no file and a model that forgets to say so: asked, not written on the writer's.
cases.push(async () => {
  await clinic("no-file-yet", { mode: "ai_first", known: "سامر عادل" });
  const c = chat("no-file-yet");
  const again = book("05:00 PM");
  assert.equal((await c.say("احجز لنبيل بكره الساعة 5", [again, again])).reason, "ask_relative_name");
  assert.equal((await c.visits()).length, 0);
  let r = await c.say("نبيل عادل");
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => [v.patientName, v.time]), [["نبيل عادل", "05:00 PM"]]);
});
// "كشف على سناني" with a child called علي on the number: the writer's own visit, at once.
cases.push(async () => {
  const ref = await clinic("on-my-teeth", { mode: "ai_first", known: "سامر عادل" });
  await ref.collection("patients").doc("p2").set({ name: "علي سامر", phone: PHONE, phoneKeys: ["1000000001"], bookedBy: "p1" });
  const c = chat("on-my-teeth");
  assert.equal((await c.say("عايز احجز كشف على سناني بكره الساعة 5", [book("05:00 PM")])).reason, "booked");
  assert.deepEqual((await c.visits()).map((v) => v.patientId), ["p1"]);
});
// "انا وجوزي هنيجي" ... "انا لوحدي": her own file, and nobody called لوحدي.
cases.push(async () => {
  await clinic("alone", { mode: "ai_first", known: "هدى سالم" });
  const c = chat("alone");
  let r = await c.say("انا وجوزي هنيجي بكره الساعة 5 عايزة احجز كشف", [book("05:00 PM")]);
  if (r.reason !== "booked") r = await c.say("انا لوحدي");
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.deepEqual((await c.patients()).map((x) => x.name), ["هدى سالم"]);
  assert.deepEqual((await c.visits()).map((v) => v.patientId), ["p1"]);
});
// A new patient whose own name begins with و: one person, one visit.
cases.push(async () => {
  await clinic("william", { mode: "ai_first" });
  const c = chat("william");
  await c.say("عايز احجز بكره الساعة 5", [book("05:00 PM")]);
  assert.equal((await c.say("انا وهران سمير")).reason, "booked");
  assert.deepEqual((await c.patients()).map((x) => x.name), ["وهران سمير"]);
});
/** منى writes; the desk opened ياسين's file on her number, and the chat has never booked him. */
const deskFamily = async (id: string) => {
  const ref = await clinic(id, { mode: "ai_first", known: "منى احمد" });
  await ref.collection("patients").doc("p2").set({ name: "ياسين كريم", phone: PHONE, phoneKeys: ["1000000001"] });
  const visit = (doc: string, patientId: string, patientName: string, time: string) =>
    ref.collection("appointments").doc(doc).set({ patientId, patientName, date: later, time, status: "Confirmed", doctor: "", duration: 60 });
  await visit("a1", "p1", "منى احمد", "03:00 PM");
  await visit("a2", "p2", "ياسين كريم", "04:00 PM");
  return chat(id);
};
cases.push(async () => {
  const c = await deskFamily("desk-cancel");
  const r = await c.say("عايزة الغي ميعاد ياسين", [cancel]);
  assert.ok(r.text.includes("ياسين كريم"), r.text);
  assert.deepEqual((await c.visits()).filter((v) => v.status === "Cancelled").map((v) => v.patientId), ["p2"]);
});
cases.push(async () => {
  const c = await deskFamily("desk-move");
  await c.say("عايزة اغير ميعاد ياسين", [{ action: "reschedule", reply: "تمام، يناسبه يوم إيه؟" }]);
  const r = await c.say("بكره الساعة 6", [book("06:00 PM")]);
  assert.equal(r.reason, "rescheduled", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => [v.patientId, v.date === tomorrow]).sort(), [["p1", false], ["p2", true]]);
});
// Nobody named: the writer's own visit, as it always was.
cases.push(async () => {
  const c = await deskFamily("desk-own");
  await c.say("عايزة الغي الميعاد", [cancel]);
  assert.deepEqual((await c.visits()).filter((v) => v.status === "Cancelled").map((v) => v.patientId), ["p1"]);
});
// نبيل's visit is cancelled, "shall I book another?", "yes, tomorrow at 6": asked who for.
cases.push(async () => {
  const c = await family("again-for-him");
  assert.equal((await c.say("الغي ميعاد نبيل", [cancel])).reason, "ai_cancelled");
  const r = await c.say("اه بكره الساعة 6", [book("06:00 PM")]);
  assert.equal(r.reason, "ask_relative_name", JSON.stringify(r));
  const o = await c.say("نبيل");
  assert.equal(o.reason, "group_offer", JSON.stringify(o));
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.equal((await c.visits()).find((v) => v.time === "06:00 PM")?.patientId, "p2");
});
// The writer's own name, shorter than on file, answers the bot's doubt: the writer's file.
cases.push(async () => {
  const c = await family("again-own-name");
  await c.say("الغي ميعاد نبيل", [cancel]);
  assert.equal((await c.say("اه بكره الساعة 6", [book("06:00 PM")])).reason, "ask_relative_name");
  let r = await c.say("سامر");
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal((await c.visits()).find((v) => v.time === "06:00 PM")?.patientId, "p1", JSON.stringify(r));
  assert.equal((await c.patients()).length, 2);
});
// A cancelled relative does not come back in the next booking or the next change.
cases.push(async () => {
  const c = await family("not-back");
  await c.say("الغي ميعاد نبيل", [cancel]);
  await c.say("لا شكرا");
  const o = await c.say("عايز احجز لمنى كمال بكره الساعة 5", [book("05:00 PM", { people: [{ name: "منى كمال" }] })]);
  assert.ok(!o.text.includes("نبيل"), o.text);
  const d = await family("then-mine");
  await d.say("الغي ميعاد نبيل", [cancel]);
  await d.say("لا شكرا");
  await d.say("طيب عايز الغي الميعاد", [cancel]);
  assert.deepEqual(await d.live(), []);
});
// An ordinary extra line beside a booking: the writer's own file, and no question.
for (const [i, t] of ["عايز احجز بكره الساعة 5\nمستني ردكم", "يا دكتور عايز احجز بكره الساعة 5", "عايز احجز بكره الساعة 5\nباذن الله"].entries()) cases.push(async () => {
  await clinic(`extra-line-${i}`, { mode: "ai_first", known: "محمد حسن علي" });
  const c = chat(`extra-line-${i}`);
  assert.equal((await c.say(t, i < 2 ? [book("05:00 PM")] : [book("05:00 PM"), book("05:00 PM")])).reason, "booked");
  assert.deepEqual((await c.visits()).map((v) => v.patientId), ["p1"]);
});
// "الغي ميعاد ابني", the desk's file and no name: asked, never the writer's own.
cases.push(async () => {
  const c = await deskFamily("my-son");
  assert.equal((await c.say("عايزة الغي ميعاد ابني", [cancel])).reason, "appointment_whose_cancel");
  assert.ok((await c.visits()).every((v) => v.status !== "Cancelled"));
  await c.say("ياسين", [cancel]);
  assert.deepEqual((await c.visits()).filter((v) => v.status === "Cancelled").map((v) => v.patientId), ["p2"]);
});
// ...and "احجزلي انا" is the writer's.
cases.push(async () => {
  const c = await family("again-for-me");
  await c.say("الغي ميعاد نبيل", [cancel]);
  let r = await c.say("احجزلي انا بكره الساعة 6", [book("06:00 PM")]);
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.equal((await c.visits()).find((v) => v.time === "06:00 PM")?.patientId, "p1");
});

// === the release gate ==================================================================================
// "for whom?" after a relative's cancellation, also a message later: "نفس الشخص", "لنبيل", the full name.
for (const [i, how] of ["same", "for", "later", "full"].entries()) cases.push(async () => {
  const c = await family(`gate-again-${i}`);
  await c.say("الغي ميعاد نبيل", [cancel]);
  if (i > 1) await c.say("اه ياريت", [{ action: "answer", reply: "تمام، يناسبك يوم ايه؟" }]);
  let r = await c.say(i > 1 ? "بكره الساعة 6" : "اه بكره الساعة 6", [book("06:00 PM", how === "full" ? { people: [{ name: "نبيل عادل" }] } : {})]);
  if (r.reason === "ask_relative_name") r = await c.say(how === "same" ? "نفس الشخص" : "لنبيل عادل", how === "same" ? [book("06:00 PM")] : []);
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  assert.equal((await c.visits()).find((v) => v.time === "06:00 PM")?.patientId, "p2", how);
  assert.equal((await c.patients()).length, 2);
});
// "ميعاد ابني" when only منى has a visit: her name is read back, and "ابني يوسف" is not a yes to it.
for (const answer of ["ابني يوسف", "ايوه"]) cases.push(async () => {
  const id = answer === "ايوه" ? "only-hers-yes" : "only-hers";
  const ref = await clinic(id, { mode: "ai_first", known: "سامر عادل" });
  await ref.collection("patients").doc("p2").set({ name: "منى كمال", phone: PHONE, phoneKeys: ["1000000001"] });
  await ref.collection("appointments").doc("a2").set({ patientId: "p2", patientName: "منى كمال", date: later, time: "04:00 PM", status: "Confirmed", doctor: "", duration: 60 });
  const c = chat(id);
  assert.equal((await c.say("الغي ميعاد ابني", [cancel])).reason, "appointment_whose_cancel");
  await c.say(answer, [cancel]);
  assert.equal((await c.visits())[0].status, answer === "ايوه" ? "Cancelled" : "Confirmed", answer);
});
// The number's only file is the child's, opened by the desk: read back, and one yes does it.
cases.push(async () => {
  const ref = await clinic("childs-number", { mode: "ai_first", known: "ياسين كريم" });
  await ref.collection("appointments").doc("a1").set({ patientId: "p1", patientName: "ياسين كريم", date: later, time: "04:00 PM", status: "Confirmed", doctor: "", duration: 60 });
  const c = chat("childs-number");
  const r = await c.say("عايزة الغي ميعاد ابني", [cancel]);
  assert.ok(r.reason === "appointment_whose_cancel" && r.text.includes("ياسين كريم"), JSON.stringify(r));
  await c.say("ايوه", [cancel]);
  assert.equal((await c.visits())[0].status, "Cancelled");
});
// ...and opened from this chat: he is who "ابني" means, with one yes at most.
cases.push(async () => {
  await clinic("booked-child", { mode: "ai_first" });
  const c = chat("booked-child");
  await c.say("عايزة احجز لابني بكره الساعة 5", [book("05:00 PM")]);
  let r = await c.say("ياسين كريم");
  if (r.reason === "group_offer") r = await c.say("تمام");
  assert.equal(r.reason, "booked", JSON.stringify(r));
  const asked = await c.say("الغي ميعاد ابني", [cancel]);
  if (asked.reason === "appointment_whose_cancel") {
    assert.ok(asked.text.includes("ياسين كريم"), asked.text);
    await c.say("ايوه", [cancel]);
  }
  assert.deepEqual((await c.visits()).map((v) => v.status), ["Cancelled"]);
});
// The menu bot, and the visit is tomorrow: "ايوه" cancels it, and does not confirm it.
cases.push(async () => {
  const ref = await clinic("menu-yes", { mode: "menu", known: "ياسين كريم" });
  await ref.collection("appointments").doc("a1").set({ patientId: "p1", patientName: "ياسين كريم", date: tomorrow, time: "04:00 PM", status: "Scheduled", doctor: "", duration: 60 });
  const c = chat("menu-yes");
  const r = await c.say("عايزة الغي ميعاد ابني");
  if (r.reason !== "appointment_whose_cancel") return void assert.notEqual((await c.visits())[0].status, "Confirmed");
  await c.say("ايوه");
  assert.notEqual((await c.visits())[0].status, "Confirmed");
});
// The writer's own visit, and the reason right behind the word.
cases.push(async () => {
  const c = await deskFamily("own-reason");
  await c.say("عايزة اأجل الميعاد بنتي عندها امتحان", [{ action: "reschedule", reply: "تمام، يناسبك امتى؟" }]);
  const r = await c.say("بكره الساعة 7", [book("07:00 PM")]);
  assert.equal(r.reason, "rescheduled", JSON.stringify(r));
  assert.deepEqual((await c.visits()).map((v) => [v.patientId, v.date === tomorrow]).sort(), [["p1", true], ["p2", false]]);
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
console.log(process.exitCode ? "familyWriter: FAILED" : "familyWriter: ok");
process.exit(process.exitCode ?? 0);
