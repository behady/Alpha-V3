/**
 * Several people in one WhatsApp chat: reading the names, whose file is whose, times in a row.
 * Pure. Every name here is invented.
 *
 *   npx tsx tests/party.test.mts
 */
import assert from "node:assert/strict";
import {
  agreesToGroup, asksChange, backToBack, forSomeoneElse, whoseChange, fileForName, fitsFile, leansYes, mergeParty, namesFromReply, onlyMe, possibleNames, readPeople, sameGroup, samePerson, speaksOfSeveral,
} from "../src/lib/bot/party";
import { nameFromReply } from "../src/lib/bot/nameGuard";

let n = 0;
const test = (name: string, fn: () => void) => { fn(); n += 1; console.log("  ok", name); };

test("names on lines, with commas, with list marks, joined by و", () => {
  assert.deepEqual(namesFromReply("سامر عادل\nنبيل عادل"), ["سامر عادل", "نبيل عادل"]);
  assert.deepEqual(namesFromReply("سامر عادل\r\n\r\nنبيل عادل\r\nهدى كمال"), ["سامر عادل", "نبيل عادل", "هدى كمال"]);
  assert.deepEqual(namesFromReply("سامر عادل، نبيل عادل"), ["سامر عادل", "نبيل عادل"]);
  assert.deepEqual(namesFromReply("1- سامر عادل\n2- نبيل عادل"), ["سامر عادل", "نبيل عادل"]);
  assert.deepEqual(namesFromReply("١. سامر عادل\n٢. نبيل عادل"), ["سامر عادل", "نبيل عادل"]);
  assert.deepEqual(namesFromReply("سامر عادل و نبيل عادل"), ["سامر عادل", "نبيل عادل"]);
  assert.deepEqual(namesFromReply("سامر عادل ونبيل عادل"), ["سامر عادل", "نبيل عادل"]);
  assert.deepEqual(namesFromReply("Samer Adel and Huda Kamal"), ["Samer Adel", "Huda Kamal"]);
});

test("a name that begins with و, or holds it, stays one name", () => {
  for (const one of ["وليد حسن", "محمد وهدان", "محمد وليد", "منى وفاء", "احمد وجدي", "كريم وائل"]) assert.deepEqual(namesFromReply(one), [one], one);
});

test("one person answers exactly as before", () => {
  for (const t of ["محمد صلاح", "منى عبد الرحمن، شكرا", "اسمي خالد منصور", "3", "x", "ازي حضرتك أنا من طنطا", "سعيد منصور الحداد.. موبايل رقم.. 01000000000.. ولكم الشكر"]) {
    const one = nameFromReply(t.replace(/\s+/g, " "));
    assert.deepEqual(namesFromReply(t), one ? [one] : [], t);
  }
  assert.deepEqual(namesFromReply("سامر عادل\n01000000000"), ["سامر عادل"]);
});

test("the treatment, the town or the relation is not a person", () => {
  assert.deepEqual(namesFromReply("سامر عادل\nتنظيف اسنان"), ["سامر عادل"]);
  assert.deepEqual(namesFromReply("سامر عادل\nمدينة نصر"), ["سامر عادل"]);
  assert.deepEqual(namesFromReply("سامر عادل ومراتي هدى كمال"), ["سامر عادل", "هدى كمال"]);
  assert.deepEqual(namesFromReply("سامر عادل ومراتي"), [], "half a list is asked about, not booked");
  assert.equal(namesFromReply("سامر عادل\nالقاهرة").length, 1);
});

test("the same person twice is one, brothers are two", () => {
  assert.deepEqual(namesFromReply("سامر\nسامر عادل"), ["سامر عادل"]);
  assert.ok(samePerson("أحمد", "احمد على"));
  assert.ok(!samePerson("احمد محمد", "احمد حسن"));
  assert.ok(samePerson("عبد الله حسن", "عبدالله حسن"));
  assert.ok(fitsFile("سامر نبيل", "سامر عادل نبيل") && !fitsFile("سامر نبيل", "كريم سامر نبيل"));
});

test("more than five are all kept, so the caller can hand them over and lose nobody", () => {
  assert.equal(namesFromReply(["سامر", "نبيل", "هدى", "كريم", "ياسر", "خالد", "طارق"].map((x) => `${x} عادل`).join("\n")).length, 7);
});

test("possible names in a booking message, for asking the model again", () => {
  assert.deepEqual(possibleNames("الساعة 8\nهدى كمال"), ["هدى كمال"]);
  assert.deepEqual(possibleNames("عايز احجز باسم سامر عادل"), ["سامر عادل"]);
  assert.deepEqual(possibleNames("عايز احجز بكره الساعة 8"), []);
  assert.deepEqual(possibleNames("عايز احجز\nتنظيف اسنان"), []);
  assert.deepEqual(possibleNames("عايز احجز تنضيف الساعة 5\nالأول"), []);
  assert.deepEqual(possibleNames("عايز احجز\nسامر عادل", ["سامر عادل"]), [], "the sender is not news");
});

test("the model is believed only about names the patient wrote", () => {
  const said = ["عايز احجز لشخصين", "سامر عادل\nنبيل عادل", "عند دكتور كريم"];
  assert.deepEqual(readPeople([{ name: "سامر عادل" }, { name: "نبيل عادل", slotKey: "slotB" }], said), [{ name: "سامر عادل" }, { name: "نبيل عادل", slot: "slotB" }]);
  assert.deepEqual(readPeople([{ name: "حسام منير" }], said), [], "made up");
  assert.deepEqual(readPeople([{ name: "كريم" }], said, ["كريم فوزي"]), [], "the dentist");
  assert.deepEqual(readPeople(["سامر عادل"], said), [{ name: "سامر عادل" }], "plain strings");
  assert.deepEqual(readPeople([{ name: "هدى كمال" }], ["ليا ولمراتي"], [], ["هدى كمال"]), [{ name: "هدى كمال" }], "on file");
  assert.deepEqual(readPeople(undefined, said), []);
  assert.deepEqual(readPeople([{ name: 5 }, null, { slot: "x" }], said), []);
});

test("whose file", () => {
  const family = [{ id: "1", name: "سامر عادل" }, { id: "2", name: "هدى كمال فوزي" }];
  assert.equal(fileForName("سامر عادل", family)?.id, "1");
  assert.equal(fileForName("هدى فوزي", family)?.id, "2");
  assert.equal(fileForName("نبيل عادل", family), null);
  assert.equal(fileForName("محمد", [{ name: "محمد علي" }, { name: "محمد حسن" }]), null, "could be either");
});

test("one person's answer on two lines is one person", () => {
  for (const [said, want] of [
    ["محمد احمد\nطنطا", ["محمد احمد"]], ["محمد احمد\nمصر الجديدة", ["محمد احمد"]], ["محمد احمد\nمهندس", ["محمد احمد"]], ["محمد\nاحمد", ["محمد احمد"]],
    ["محمد احمد، عايز اعرف الاسعار", []], ["حشو عصب", []], ["سامر عادل\nنبيل عادل", ["سامر عادل", "نبيل عادل"]], ["سامر فكري\nيوساب فكري", ["سامر فكري", "يوساب فكري"]],
  ] as Array<[string, string[]]>) assert.deepEqual(namesFromReply(said, false), want, said);
  assert.deepEqual(namesFromReply("سامر عادل وعبد الله عادل"), ["سامر عادل", "عبد الله عادل"]);
});

test("a name in two scripts, and brothers who differ by one vowel", () => {
  for (const [a, b] of [["Samer Adel", "سامر عادل"], ["Mohamed Ali", "محمد علي"], ["Mona Kamal", "منى كمال"], ["Mostafa", "مصطفى"], ["Omar", "عمر"], ["Amr", "عمرو"], ["Hussein", "حسين"], ["مدام منى احمد", "منى احمد"], ["د/ محمد احمد", "محمد احمد"], ["ساره احمد", "سارا احمد"]])
    assert.ok(fitsFile(a, b), `${a} = ${b}`);
  for (const [a, b] of [["Mohamed Ali", "محمود علي"], ["Samer Adel", "سمير عادل"], ["Ahmed Hassan", "احمد حسين"], ["Mona Adel", "مينا عادل"], ["Karim Adel", "كرم عادل"], ["Sara Ahmed", "ياسر احمد"], ["Omar", "عمرو"]])
    assert.ok(!fitsFile(a, b), `${a} is not ${b}`);
});

test("whose appointment a message means, or that it must be asked", () => {
  const family = [{ id: "1", name: "سامر عادل", sender: true }, { id: "2", name: "نبيل عادل", sender: false }, { id: "3", name: "منى كمال", sender: false }];
  const who = (t: string) => { const r = whoseChange(t, family); return Array.isArray(r) ? r.map((f) => f.id).join("") : r; };
  for (const t of ["الغي ميعادي بس وخلي ميعاد نبيل زي ما هو", "انا مش هقدر اجي، نبيل بس اللي هييجي", "الغي الكل غير نبيل", "انا مش جاي نبيل جاي", "انا ونبيل مش جايين"]) assert.equal(who(t), "unclear", t);
  for (const t of ["الغي ميعاد نبيل", "انا عايز الغي ميعاد نبيل", "غير ميعاد نبيل", "نبيل"]) assert.equal(who(t), "2", t);
  assert.equal(who("منى كمال مش هتقدر تيجي"), "3");
  assert.equal(who("الغي ميعادي"), "1");
  assert.equal(who("الغي سامر ونبيل"), "12");
  assert.equal(who("الغي الميعاد"), null);
  assert.ok(asksChange("الغي ميعاد نبيل") && !asksChange("هو ميعاد نبيل الساعة كام؟"));
  assert.ok(!forSomeoneElse("book me at 5 for my teeth") && forSomeoneElse("for my wife") && forSomeoneElse("احجز لصاحبي"));
});

test("a dentist's first name hides nobody, and عبد الله is one name after و or ل", () => {
  assert.deepEqual(readPeople(["محمد سامي", "نبيل سامي"], ["عايز احجز مع دكتور محمد\nمحمد سامي\nنبيل سامي"]).length, 2);
  assert.deepEqual(readPeople(["محمد سامي"], ["عند دكتور محمد سامي"]), []);
  assert.equal(readPeople(["سامر عادل", "عبد الله عادل"], ["باسم سامر عادل وعبد الله عادل"]).length, 2);
  assert.equal(readPeople(["عبد الرحمن محمد"], ["احجز لعبد الرحمن محمد"]).length, 1);
});

test("the one held is let go when the writer means themselves", () => {
  for (const t of ["هي مش هتقدر تيجي، احجزلي بكره 5", "خلاص مراتي مش جايه، عايز ميعاد ليا", "انا اللي هكشف", "ليا"]) assert.deepEqual(mergeParty(["منى احمد"], [], t), [], t);
  for (const t of ["تمام، يناسبني جدا", "احجزلي بكره، ان شاء الله", "عايز احجز\nضروري جدا"]) assert.deepEqual(possibleNames(t), [], t);
});

test("times one after the other", () => {
  assert.deepEqual(backToBack([840, 900, 960, 1020], 900, 2, 60), [900, 960]);
  assert.deepEqual(backToBack([840, 900, 960], 960, 3, 60), [840, 900, 960], "the day runs out: the ones before");
  assert.deepEqual(backToBack([840, 870, 900, 930], 840, 2, 60), [840, 900], "a visit is longer than the step");
  assert.deepEqual(backToBack([900, 1020], 900, 2, 60), [900, 1020], "the next free one");
  assert.equal(backToBack([900], 900, 2, 60), null);
  assert.equal(backToBack([900, 960], 840, 2, 60), null, "the chosen time is gone");
});

test("a yes is a yes, anything else is read by the model", () => {
  for (const t of ["تمام", "ايوه اكد الحجز", "👍", "تمام يا فندم", "ok", "اه تمام شكرا", "ماشي 👍"]) assert.ok(agreesToGroup(t), t);
  for (const t of ["لا", "تمام بس غير الساعة", "ينفع الساعة 8؟", "تمام الساعة 8", "شكرا", "هدى كمال", "", "تمام؟"]) assert.ok(!agreesToGroup(t), t);
  assert.ok(leansYes("ايوه الساعة 7 كويس") && !leansYes("ايوه بس غير الساعة") && !leansYes("ايوه؟"));
});

test("who the booking is for after each message", () => {
  assert.deepEqual(mergeParty(["سامر عادل", "نبيل عادل"], ["سامر عادل"], "الساعة 7"), ["سامر عادل", "نبيل عادل"], "a forgotten name is not a removal");
  assert.deepEqual(mergeParty(["سامر عادل", "نبيل عادل"], ["سامر عادل"], "لا سامر بس"), ["سامر عادل"]);
  assert.deepEqual(mergeParty(["سامر عادل"], ["هدى كمال"], "وكمان هدى كمال"), ["سامر عادل", "هدى كمال"]);
  assert.deepEqual(mergeParty(["هدى كمال"], [], "احجزلي انا"), []);
  assert.deepEqual(mergeParty(["هدى كمال"], [], "الساعة 7"), ["هدى كمال"]);
  assert.ok(onlyMe("احجزلي انا") && !onlyMe("انا ومراتي"));
  assert.ok(speaksOfSeveral("عايز احجز لشخصين") && speaksOfSeveral("انا ومراتي") && speaksOfSeveral("احنا 3 افراد") && !speaksOfSeveral("عايز احجز"));
  assert.ok(sameGroup([{ name: "سامر", key: "d|t|" }], [{ name: "سامر عادل", key: "d|t|Mona" }]));
});

console.log(`party: ${n} passed`);
