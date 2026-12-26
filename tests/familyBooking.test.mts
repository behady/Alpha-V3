/**
 * Several people booked from one WhatsApp chat, through the real bot code against the Firestore
 * emulator, on both brains. LIVE turns (not dryRun): the patients and appointments written are the
 * point. Nothing leaves the machine: the WhatsApp send and the model are stubbed here, and the
 * model's answers are scripted. Every name is invented.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx tests/familyBooking.test.mts
 */
import assert from "node:assert/strict";
import {
  ADDRESS, PHONE, chat, clinic, conversationKey, firestorePatientStore, idOf, patientWithMainPhone, prompts, recordThreadMessage, respondToPatientMessage, sent, shiftDateKey, tomorrow, type Step,
} from "./familyChatKit.mjs";

for (const brain of ["standard", "pro"] as const) {
  const pro = brain === "pro";
  const field = pro ? "slotId" : "slotKey";
  /** The model books this time, with whatever else it says. */
  const book = (time: string, extra: Record<string, unknown> = {}): Step[] => {
    const clock = time.replace(/^0/, "").replace(/ .*/, "");
    const part = Number(clock.split(":")[0]) < 5 ? "afternoon" : "evening";
    return pro
      ? [{ action: "find_slots", reply: "", from: tomorrow, to: tomorrow, partOfDay: part }, (p) => ({ action: "book_slot", reply: "تمام", slotId: idOf(p, clock), ...extra })]
      : [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|${time}|`, ...extra }];
  };

  // === a stranger books two people, then a third, then cancels one ===================================
  {
    const id = `family-${brain}`;
    await clinic(id, { mode: "ai_first", pro });
    const c = chat(id);

    const ask = await c.say("عايز احجز كشف لشخصين بكره الساعة 2", book("02:00 PM"));
    assert.equal(ask.reason, "ask_relative_name");
    assert.ok(ask.text.includes("كل اسم في سطر لوحده"), ask.text);
    assert.equal((await c.patients()).length, 0);

    // The names, on two lines: no model call, both read back with a time each, nothing written.
    const offer = await c.say("سامر عادل\nنبيل عادل");
    assert.equal(offer.reason, "group_offer", JSON.stringify(offer));
    assert.match(offer.text, /سامر عادل — ⏰ 2:00[\s\S]*نبيل عادل — ⏰ 3:00/);
    assert.ok(!offer.text.includes("✅"));
    assert.equal((await c.visits()).length, 0);
    assert.equal((await c.saved()).state, "booking_group");

    const done = await c.say("تمام");
    assert.equal(done.reason, "booked");
    assert.match(done.text, /سامر عادل — ⏰ 2:00[\s\S]*نبيل عادل — ⏰ 3:00/);
    assert.equal(done.text.split(ADDRESS).length - 1, 1, "the address once");
    assert.equal(sent.length >= 1, true, "and it was sent");
    let people = await c.patients();
    let visits = await c.visits();
    assert.deepEqual(people.map((p) => p.name).sort(), ["سامر عادل", "نبيل عادل"].sort());
    assert.deepEqual(visits.map((a) => [a.patientName, a.time, a.date]), [["سامر عادل", "02:00 PM", tomorrow], ["نبيل عادل", "03:00 PM", tomorrow]]);
    const samer = people.find((p) => p.name === "سامر عادل")!;
    const nabil = people.find((p) => p.name === "نبيل عادل")!;
    assert.deepEqual(visits.map((a) => a.patientId), [samer.id, nabil.id], "each on their own file");
    assert.equal(samer.bookedBy, undefined);
    assert.equal(nabil.bookedBy, samer.id);
    assert.equal((await c.saved()).patientId, samer.id, "the chat stays the sender's");
    assert.equal((await patientWithMainPhone(firestorePatientStore(id), PHONE))?.id, samer.id, "and so does the number");
    assert.equal((await c.saved()).pendingParty, null);

    // A third name beside a time: their own file, and the address is not said again. The model
    // forgets the name at first, as it did with the real family, and is asked for it.
    const third = book("05:00 PM", { people: [{ name: "هدى كمال" }] });
    const h = await c.say("الساعة 5\nهدى كمال", pro ? [third[0], (p) => ({ action: "book_slot", reply: "تمام", slotId: idOf(p, "5:00") }), third[1]] : [book("05:00 PM")[0], third[0]]);
    // A new name from a patient we know is read back once: it could be their own, spelled another way.
    assert.equal(h.reason, "group_offer", JSON.stringify(h));
    assert.ok(prompts[prompts.length - 1].includes("هدى كمال") && prompts[prompts.length - 1].includes("people"));
    assert.equal((await c.patients()).length, 2);
    const hb = await c.say("تمام");
    assert.equal(hb.reason, "booked", JSON.stringify(hb));
    assert.ok(hb.text.includes("هدى كمال") && !hb.text.includes(ADDRESS), hb.text);
    people = await c.patients();
    visits = await c.visits();
    assert.equal(people.length, 3);
    assert.equal(visits.find((a) => a.time === "05:00 PM")?.patientId, people.find((p) => p.name === "هدى كمال")?.id);
    assert.equal((await c.saved()).patientId, samer.id);
    assert.equal((await c.saved()).bookedPatientIds.length, 3);

    // "الغي الميعاد" with three on the chat is a question, and the name cancels that one alone.
    const whose = await c.say("عايز الغي الميعاد", [{ action: "cancel", reply: "تمام لغيته" }]);
    assert.equal(whose.reason, "appointment_whose_cancel", JSON.stringify(whose));
    assert.ok(["سامر عادل", "نبيل عادل", "هدى كمال"].every((x) => whose.text.includes(x)) && !whose.text.includes("لغيته"));
    const gone = await c.say("ميعاد نبيل", [{ action: "cancel", reply: "تمام لغيته" }]);
    assert.ok(gone.text.includes("نبيل عادل"), JSON.stringify(gone));
    assert.deepEqual((await c.visits()).map((a) => [a.patientName, a.status === "Cancelled"]), [["سامر عادل", false], ["نبيل عادل", true], ["هدى كمال", false]]);
  }

  // === a known patient and his wife; one hour changed before the yes ==================================
  {
    const id = `wife-${brain}`;
    await clinic(id, { mode: "ai_first", pro, known: "أحمد علي" });
    const c = chat(id);
    const o = await c.say("احجزلي انا ومراتي منى كمال بكره الساعة 2", book("02:00 PM", { people: [{ name: "منى كمال" }] }));
    assert.equal(o.reason, "group_offer", JSON.stringify(o));
    assert.match(o.text, /أحمد علي — ⏰ 2:00[\s\S]*منى كمال — ⏰ 3:00/);

    const o2 = await c.say("خلي منى الساعة 5", pro
      ? [{ action: "find_slots", reply: "", from: tomorrow, to: tomorrow, partOfDay: "evening" }, (p) => {
          assert.ok(p.includes("مستني موافقته"), "the model is told what is waiting");
          return { action: "book_slot", reply: "تمام", slotId: "s1", people: [{ name: "أحمد علي" }, { name: "منى كمال", slotId: idOf(p, "5:00") }] };
        }]
      : [(p) => {
          assert.ok(p.includes("مستني موافقته"), "the model is told what is waiting");
          return { action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|`, people: [{ name: "أحمد علي" }, { name: "منى كمال", slotKey: `${tomorrow}|05:00 PM|` }] };
        }]);
    assert.equal(o2.reason, "group_offer", JSON.stringify(o2));
    assert.match(o2.text, /أحمد علي — ⏰ 2:00[\s\S]*منى كمال — ⏰ 5:00/);
    assert.equal((await c.visits()).length, 0);

    // A yes in more words than "تمام" goes through the model and books what was read out.
    const done = await c.say("ايوه كده زي ما قلتلك احجزهم", [{ action: "book_slot", reply: "تمام", [field]: pro ? "s1" : `${tomorrow}|02:00 PM|`, people: [{ name: "أحمد علي" }, { name: "منى كمال" }] }]);
    assert.equal(done.reason, "booked", JSON.stringify(done));
    const visits = await c.visits();
    assert.deepEqual(visits.map((a) => [a.patientName, a.time]), [["أحمد علي", "02:00 PM"], ["منى كمال", "05:00 PM"]]);
    assert.equal(visits[0].patientId, "p1", "his own file, not a new one");
    assert.equal((await c.patients()).length, 2);
  }

  // === one person: nothing changes ====================================================================
  {
    const id = `single-${brain}`;
    await clinic(id, { mode: "ai_first", pro, known: "أحمد علي" });
    const c = chat(id);
    const b = await c.say("احجزلي بكره الساعة 2", book("02:00 PM", { people: [{ name: "أحمد علي" }] }));
    assert.equal(b.reason, "booked");
    assert.ok(b.text.includes("✅ تم تأكيد حجزك:") && !b.text.includes("👤") && b.text.includes(ADDRESS), b.text);
    assert.equal((await c.saved()).bookedPatientIds, undefined);
    assert.equal((await c.patients()).length, 1);
  }

  // === "الغي" at an offer never touches the visit he already has ======================================
  {
    const id = `drop-${brain}`;
    const ref = await clinic(id, { mode: "ai_first", pro, known: "أحمد علي" });
    await ref.collection("appointments").add({ patientId: "p1", patientName: "أحمد علي", date: shiftDateKey(tomorrow, 3), time: "06:00 PM", status: "Confirmed", doctor: "" });
    const c = chat(id);
    const o = await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", book("02:00 PM", { people: [{ name: "سامر عادل" }, { name: "نبيل عادل" }] }));
    assert.equal(o.reason, "group_offer", JSON.stringify(o));
    const x = await c.say("لا خلاص الغيهم", [{ action: "cancel", reply: "تمام لغيته" }]);
    assert.equal(x.reason, "group_dropped", JSON.stringify(x));
    assert.deepEqual((await c.visits()).map((a) => a.status), ["Confirmed"]);
    assert.equal((await c.saved()).pendingParty, null);
  }
}

// === two names two seconds apart are one answer; two quick yeses are one booking ======================
{
  const id = "race";
  await clinic(id, { mode: "ai_first" });
  const c = chat(id);
  await c.say("عايز احجز لشخصين بكره الساعة 2", [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|` }]);
  const live = async (text: string) => {
    const at = Date.now();
    await recordThreadMessage(id, PHONE, { direction: "in", author: "patient", text, channel: "meta" }, at);
    return (await respondToPatientMessage({ clinicId: id, chatId: PHONE, phone: PHONE, text, now: at, receivedAt: at })) as { status: string; reason: string; text?: string };
  };
  // The question was asked "now", as far as the running clock is concerned.
  await c.ref.collection("whatsapp_conversations").doc(conversationKey(PHONE)).set({ lastMessageAt: Date.now() }, { merge: true });
  const first = live("سامر");
  await new Promise((r) => setTimeout(r, 2000));
  const second = live("نبيل");
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual([a.status, b.status], ["skipped", "replied"], JSON.stringify([a, b]));
  assert.equal(b.reason, "group_offer", JSON.stringify(b));
  assert.ok(b.text!.includes("سامر") && b.text!.includes("نبيل"));
  const yes = await Promise.all([live("تمام"), live("ايوه")]);
  assert.equal(yes.filter((x) => x.reason === "booked").length, 1, JSON.stringify(yes));
  assert.equal((await c.visits()).length, 2);
  assert.equal((await c.patients()).length, 2);
}

// === a time taken while they were deciding: offered again, no empty files ============================
{
  const id = "taken";
  const ref = await clinic(id, { mode: "ai_first" });
  const c = chat(id);
  await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|`, people: ["سامر عادل", "نبيل عادل"] }]);
  await ref.collection("appointments").add({ patientId: "x", patientName: "x", date: tomorrow, time: "03:00 PM", status: "Confirmed", doctor: "", duration: 60 });
  const again = await c.say("تمام");
  assert.equal(again.reason, "group_offer", JSON.stringify(again));
  assert.match(again.text, /سامر عادل — ⏰ 2:00[\s\S]*نبيل عادل — ⏰ 4:00/);
  assert.equal((await c.patients()).length, 0);
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.equal((await c.visits()).length, 3);
}

// === the menu bot, no model anywhere ==================================================================
{
  const id = "menu";
  await clinic(id);
  const c = chat(id);
  await c.say("السلام عليكم");
  assert.equal((await c.say("1")).reason, "ask_name");
  const days = await c.say("سامر عادل\nنبيل عادل");
  assert.ok(days.text.includes("اختار اليوم"), JSON.stringify(days));
  await c.say("2");
  const offer = await c.say("1");
  assert.equal(offer.reason, "group_offer", JSON.stringify(offer));
  assert.equal((await c.say("مش فاهم")).reason, "group_offer");
  assert.equal((await c.say("تمام")).reason, "booked");
  assert.deepEqual((await c.visits()).map((a) => a.patientName).sort(), ["سامر عادل", "نبيل عادل"].sort());
}

// === the test chat shows it and writes nothing ========================================================
{
  const id = "dry";
  await clinic(id, { mode: "ai_first" });
  const c = chat(id, { dryRun: true });
  await c.say("احجز لسامر عادل ونبيل عادل بكره الساعة 2", [{ action: "book_slot", reply: "تمام", slotKey: `${tomorrow}|02:00 PM|`, people: [{ name: "سامر عادل" }, { name: "نبيل عادل" }] }]);
  const t = await c.say("تمام");
  assert.ok(t.text.includes("(تجربة)") && t.text.includes("نبيل عادل"), t.text);
  assert.equal((await c.patients()).length + (await c.visits()).length, 0);
}

console.log("familyBooking: ok");
process.exit(0);
