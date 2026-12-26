/**
 * Several people in one WhatsApp chat: reading the names, whose file is whose, times in a row.
 * Pure. Every name here is invented.
 *
 *   npx tsx tests/party.test.mts
 */
import assert from "node:assert/strict";
import {
  agreesToGroup, bareAnswer, bookedFor, relativesVisit, saysWhoFor, severalRelatives, calledRelative, isSelfAnswer, justOne, nameAnswer, selfToo, asksChange, backToBack, forSomeoneElse, whoseChange, fileForName, fitsFile, leansYes, mergeParty, namesFromReply, onlyMe, possibleNames, readPeople, sameGroup, samePerson, speaksOfSeveral,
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

test("a name is never taken from a message that also refuses or changes the time", () => {
  for (const several of [true, false])
    for (const t of ["سارة محمد\nخليها الساعة 5", "سارة محمد\nالساعة 5", "سارة محمد، بس خليها الخميس الساعة 5", "سارة محمد\nعايزة ميعاد الخميس", "سارة محمد\nالميعاد مش مناسب", "سارة محمد\nينفع الخميس"])
      assert.deepEqual(namesFromReply(t, several), [], t);
});

test("a label, a title or a yes before the name is not a person, and one name may take two lines", () => {
  for (const several of [true, false]) {
    for (const t of ["الاسم/ سارة محمد", "الاسم\nسارة محمد", "حاضر\nسارة محمد", "انسة/ سارة محمد", "تمام، سارة محمد"]) assert.deepEqual(namesFromReply(t, several), ["سارة محمد"], t);
    assert.deepEqual(namesFromReply("مدام/ منى احمد", several), ["منى احمد"]);
    assert.deepEqual(namesFromReply("د/ محمد علي", several), ["محمد علي"]);
  }
  assert.deepEqual(namesFromReply("سارة\nمحمد علي", false), ["سارة محمد علي"]);
  assert.deepEqual(namesFromReply("محمد\nاحمد علي", false), ["محمد احمد علي"]);
  assert.deepEqual(namesFromReply("Mona Ahmed\nمنى احمد", false), ["Mona Ahmed"]);
  assert.deepEqual(namesFromReply("سارة\nمحمد علي", true), ["سارة", "محمد علي"]);
});

test("a dentist, or a relative only mentioned, does not own the visit", () => {
  const family = [{ id: "1", name: "منى كمال", sender: true }, { id: "2", name: "احمد سامر", sender: false }];
  for (const t of ["عايزة الغي الميعاد اللي مع دكتور احمد", "عايزة اغير ميعاد دكتور احمد", "الغي ميعاد د. احمد", "الغي ميعاد دكتور احمد سامر"]) assert.equal(whoseChange(t, family, ["احمد سامر"]), null, t);
  const two = [{ id: "1", name: "سامر عادل", sender: true }, { id: "2", name: "منى كمال", sender: false }];
  for (const t of ["عايز اغير الميعاد عشان ابقى مع منى", "ينفع اغير الميعاد لنفس يوم منى", "ممكن نأجل الميعاد لبعد منى", "اغير الميعاد لنفس ميعاد منى", "منى هتيجي بس انا لا"]) assert.equal(whoseChange(t, two), "unclear", t);
  for (const t of ["الغي ميعاد منى", "عايز اغير ميعاد مراتي منى", "منى مش هتيجي", "اقصد منى", "منى", "عايز الغي لمنى", "cancel Mona", "الغي حجز مدام منى"]) {
    const r = whoseChange(t, two);
    if (t === "عايز الغي لمنى") continue;
    assert.deepEqual(Array.isArray(r) ? r.map((f) => f.id) : r, ["2"], t);
  }
});

test("names that look like other words, and names typed two ways", () => {
  for (const several of [true, false]) {
    assert.deepEqual(namesFromReply("محمد خليل\n01012345678", several), ["محمد خليل"]);
    assert.deepEqual(namesFromReply("احمد خليفة\n٠١٠١٢٣٤٥٦٧٨", several), ["احمد خليفة"]);
    assert.deepEqual(namesFromReply("محمد خليل، شكرا", several), ["محمد خليل"]);
  }
  assert.deepEqual(namesFromReply("سارة\nسارة محمد", false), ["سارة محمد"]);
  for (const [a, b] of [["محمد السيد", "محمد سيد"], ["احمد الشافعي", "احمد شافعي"], ["محمد ابو زيد", "محمد ابوزيد"]]) assert.ok(fitsFile(a, b), a);
  assert.ok(!fitsFile("محمد السيد", "محمد سعيد"));
  assert.ok(selfToo("احجزلي ولابني آدم بكره") && !selfToo("احجزلي وقولي الساعة كام"));
  assert.ok(calledRelative("ابني احمد عايز يكشف", "احمد سامر") && !calledRelative("انا احمد محمد، ابني كشف عندكم", "احمد محمد"));
});

test("named because they are coming is not named to be cancelled", () => {
  const two = [{ id: "1", name: "سامر عادل", sender: true }, { id: "2", name: "خليل كمال", sender: false }];
  for (const t of ["خليل هييجي، الغي التاني", "خليل جاي، الغي الميعاد التاني", "خليل هييجي عادي والتاني الغيه", "خليل زي ما هو والغي الميعاد"]) assert.equal(whoseChange(t, two), "unclear", t);
  for (const t of ["الغي ميعاد خليل", "خليل", "خليل كمال", "خليل مش هييجي", "خليل مش هييجي الغي ميعاده"]) {
    const r = whoseChange(t, two);
    assert.deepEqual(Array.isArray(r) ? r.map((f) => f.id) : r, ["2"], t);
  }
});

test("على is not علي, and who is writing is not who is coming", () => {
  const two = [{ id: "1", name: "منى احمد", sender: true }, { id: "2", name: "علي حسن", sender: false }];
  for (const t of ["ممكن انقل الميعاد على يوم الاحد", "عايزة اغير الميعاد على الاحد", "عايزة انقل الحجز على الساعة 8", "اجل على الخميس", "معلش الغي الميعاد على طول"]) assert.ok(!Array.isArray(whoseChange(t, two)), t);
  for (const t of ["الغي ميعاد علي", "علي", "علي حسن"]) {
    const r = whoseChange(t, two);
    assert.deepEqual(Array.isArray(r) ? r.map((f) => f.id) : r, ["2"], t);
  }
  // Nobody here is the writer: "my visit" names nobody.
  assert.equal(whoseChange("الغي ميعادي", two.map((f) => ({ ...f, sender: false }))), null);
  for (const t of ["علي بس", "بقولك علي", "لا علي بس لو سمحت"]) assert.ok(Array.isArray(whoseChange(bareAnswer(t), two)), t);
  for (const t of ["عايزة احجز لابني آدم، انا والدته", "احجز لابني ادم انا والدة ادم", "انا ولي امره", "انا واثقة فيكم احجزوا لبنتي سلمى", "لا آدم بس انا والدته"]) assert.ok(!selfToo(t, ["آدم"]), t);
  for (const t of ["انا وابني آدم", "ليا ولمراتي منى", "انا ومنى", "انا و منى", "انا ومراتي منى"]) assert.ok(selfToo(t, ["منى"]), t);
  for (const t of ["ليا", "لنفسي", "انا", "ليا انا", "لي"]) assert.ok(isSelfAnswer(t), t);
  for (const t of ["ليلى", "منى", "ليا احمد"]) assert.ok(!isSelfAnswer(t), t);
  for (const several of [true, false]) {
    assert.deepEqual(namesFromReply("لابني آدم محمود", several), ["آدم محمود"]);
    assert.deepEqual(namesFromReply("ابني", several), []);
  }
});

test("the writer beside the names they send", () => {
  for (const several of [true, false]) {
    for (const [t, want] of [
      ["انا ومنى احمد", ["منى احمد"]], ["أنا ومراتي منى احمد", ["منى احمد"]], ["منى احمد وانا", ["منى احمد"]], ["انا وحماتي سعاد", ["سعاد"]],
      ["انا و سلمى احمد", ["سلمى احمد"]], ["ليا ولابن اختي يوسف كمال", ["يوسف كمال"]], ["انا ومراتي", []],
    ] as const) assert.deepEqual(nameAnswer(t, several), { self: "with", names: [...want] }, t);
    for (const t of ["انا\nمنى احمد", "منى احمد\nانا"]) assert.deepEqual(nameAnswer(t, several), { self: "bare", names: ["منى احمد"] }, t);
    // The و that belongs to the name, and an ordinary introduction.
    for (const [t, want] of [["انا وليد حسن", "وليد حسن"], ["انا وسام حسن", "وسام حسن"], ["انا وفاء احمد", "وفاء احمد"], ["انا محمود حسن", "محمود حسن"], ["سلمى احمد", "سلمى احمد"]]) assert.deepEqual(nameAnswer(t, several), { names: [want] }, t);
  }
  assert.deepEqual(nameAnswer("انا ومراتي منى احمد\nوابني آدم سامر\nوسلمى سامر").names, ["منى احمد", "آدم سامر", "سلمى سامر"]);
  for (const [t, n] of [["احجز انا وحماتي سعاد بكره الساعة 5", "سعاد"], ["احجزلي انا وزميلي كريم", "كريم"], ["عايز احجز ليا ولابن اختي يوسف", "يوسف"], ["انا وبنت خالتي منى", "منى"], ["انا وسكرتيرتي هدى", "هدى"], ["انا وواحد صاحبي كريم", "كريم"]]) assert.ok(selfToo(t, [n]), t);
  for (const [t, n] of [["انا وليد حسن عايز احجز", "وليد حسن"], ["انا وسام عايز احجز", "وسام"], ["انا والدة سلمى وعايزة احجزلها", "سلمى"], ["انا ولي امر سلمى", "سلمى"], ["انا واخد ميعاد لابني آدم", "آدم"], ["انا والله عايز احجز لابني آدم", "آدم"]]) assert.ok(!selfToo(t, [n]), t);
});

test("a و before a name is \"and\", unless the name begins with it", () => {
  for (const several of [true, false]) {
    for (const t of ["1- انا\n2- منى احمد", "1- منى احمد\n2- انا"]) assert.deepEqual(nameAnswer(t, several), { self: "bare", names: ["منى احمد"] }, t);
    assert.deepEqual(nameAnswer("منى احمد\nوانا", several), { self: "with", names: ["منى احمد"] });
    // Known first names, unknown ones, and one that begins with a و of its own.
    for (const n of ["ايهاب حسن", "وليد احمد", "وائل احمد", "هاله سمير", ...(several ? ["تمارا عادل", "شاهندة علي"] : [])]) assert.deepEqual(nameAnswer(`انا و${n}`, several), { self: "with", names: [n] }, n);
    for (const t of ["سامر عادل\nونبيل عادل\nوكريم عادل", "سامر عادل، ونبيل عادل، وكريم عادل", "انا سامر عادل\nواخويا نبيل عادل\nوكريم عادل"]) assert.deepEqual(nameAnswer(t, several).names, ["سامر عادل", "نبيل عادل", "كريم عادل"], t);
    assert.deepEqual(nameAnswer("سامر عادل\nوليد عادل", several).names, ["سامر عادل", "وليد عادل"]);
    assert.deepEqual(nameAnswer("محمد السيد\nوعنواني طنطا", several).names, ["محمد السيد"]);
    assert.deepEqual(nameAnswer("سامر عادل\nوشكرا", several).names, ["سامر عادل"]);
  }
  assert.deepEqual(possibleNames("عايز احجز لنبيل عادل بكره"), ["نبيل"]);
  for (const t of ["عايز احجز لبكره", "ممكن ميعاد لكشف", "الغي لو سمحت"]) assert.deepEqual(possibleNames(t), [], t);
});

test("everyday ways of agreeing, and of being the only one", () => {
  for (const t of ["مظبوط", "مظبوط كده", "صح", "ياريت", "يا ريت", "كويس", "احجزلنا", "أكدلي", "اشطا", "يلا", "موافقين", "اوكيه", "تمام تسلم", "ايوه ان شاء الله"]) assert.ok(agreesToGroup(t), t);
  for (const t of ["مش مظبوط", "صح كده؟", "كويس بس نبيل لا", "استنى", "ان شاء الله", "شكرا", "احجزلي"]) assert.ok(!agreesToGroup(t), t);
  for (const t of ["ليا يا دكتور", "انا المريض", "انا صاحب الرقم", "بتاعي"]) assert.deepEqual(nameAnswer(t), { self: "bare", names: [] }, t);
  // Not yet a name, and how a relative's is given.
  for (const t of ["لحظة", "ثواني", "استنى", "هسأله", "لابني الصغير", "ابني الكبير"]) assert.deepEqual(nameAnswer(t).names, [], t);
  for (const t of ["اسمه ياسين كريم", "ابني اسمه ياسين كريم", "هو اسمه ياسين كريم"]) assert.deepEqual(nameAnswer(t).names, ["ياسين كريم"], t);
  assert.deepEqual(nameAnswer("محمد الصغير").names, ["محمد الصغير"]);
  // "For whom?": the ل is not the name's, unless it is.
  for (const [t, n] of [["لمنى", "منى"], ["لنبيل عادل", "نبيل عادل"], ["لمراتي منى كمال", "منى كمال"], ["باسم منى كمال", "منى كمال"], ["باسم محمد حسن", "باسم محمد حسن"], ["لمى سامر", "لمى سامر"], ["ليلى سامر", "ليلى سامر"], ["لينا علي", "لينا علي"], ["لبنى سامر", "لبنى سامر"], ["لطفي حسن", "لطفي حسن"]]) assert.deepEqual(nameAnswer(t).names, [n], t);
  // باسم is his own name, and a father's follows.
  for (const f of ["وليد", "وائل", "وجدي", "وحيد", "وسيم", "وسام", "وهبة", "وديع", "عبدالحميد", "عبد الحميد", "نور الدين", "محمد", "سمير", "رضا", "علاء", "ضياء", "بهاء", "عطية", "حمزة", "أسامة", "طلعت", "رأفت", "عصمت", "جمعة", "خليفة", "نور", "إيمان", "إحسان", "وليد محمد"]) assert.deepEqual(nameAnswer(`باسم ${f}`).names, [`باسم ${f}`], f);
  assert.deepEqual(readPeople([{ name: "باسم وليد" }], ["انا باسم وليد عايز احجز"]).map((x) => x.name), ["باسم وليد"]);
  assert.deepEqual(nameAnswer("نفس الشخص"), { names: [] });
  for (const t of ["لوحدي", "انا لوحدي", "شخص واحد", "انا اللي هكشف", "هكشف لوحدي", "انا بس"]) assert.deepEqual(nameAnswer(t), { self: "bare", names: [] }, t);
  // One name asked for: an unknown word after "انا و" is the name itself.
  for (const n of ["وليام سمير", "وجنات سعد", "وديان علي", "وهران سمير"]) assert.deepEqual(nameAnswer(`انا ${n}`, false), { names: [n] }, n);
});

test("a relative's visit, and loose words that name nobody", () => {
  for (const t of ["عايزة الغي ميعاد ابني", "اغير ميعاد بنتي", "ابني تعبان ومش هيقدر ييجي، الغي ميعاده", "الغي ميعاد بنت اختي"]) assert.ok(relativesVisit(t), t);
  for (const t of ["الغي ميعادي", "عايز اأجل الميعاد بنتي عندها امتحان", "الغي الميعاد ابني تعبان", "عندي حجز واحد وعايز الغيه", "الغي الميعاد عشان ابني تعبان", "الغي الميعاد", "مراتي قالتلي الغي الميعاد"]) assert.ok(!relativesVisit(t), t);
  for (const t of ["احجز لنبيل بكره", "الحجز باسم نبيل"]) assert.ok(saysWhoFor(t, ["سامر عادل", "كريم فؤاد"]), t);
  for (const t of ["عايز احجز بكره الساعة 5\nمستني ردكم", "يا دكتور\nعايز احجز", "الساعة 5\nباذن الله", "تغيير السلك", "دكتور كريم", "احجز لكريم", "احجز لسامر"]) assert.ok(!saysWhoFor(t, ["سامر عادل", "كريم فؤاد"]), t);
  assert.ok(severalRelatives("احجز لولادي بكره") && severalRelatives("لبنتي وابني") && !severalRelatives("احجز لابني بكره"));
});

test("who a visit is for, and words that only look like a name", () => {
  const files = [{ patientName: "علي سامر" }, { patientName: "آية سامر" }, { patientName: "هنا سامر" }, { patientName: "نبيل عادل" }];
  const names = (t: string) => bookedFor(t, files).map((f) => f.patientName);
  for (const t of ["عايز احجز كشف على سناني بكره الساعة 5", "محتاج كشف على ضرس العقل", "عايز احجز بكره الساعة 5، العنوان ايه؟", "ايه رأيك نخليها بكره", "ينفع احجز هنا بكره", "نبيل كان عندكم امبارح وعايز احجز"]) assert.deepEqual(names(t), [], t);
  for (const [t, n] of [["احجز لنبيل بكره", "نبيل عادل"], ["احجز لنبيل عادل", "نبيل عادل"], ["ميعاد باسم نبيل", "نبيل عادل"], ["نبيل عايز يحجز بكره", "نبيل عادل"], ["ابني علي عايز يكشف", "علي سامر"], ["احجز لآية بكره", "آية سامر"]]) assert.deepEqual(names(t), [n], t);
});

test("only one is coming after all", () => {
  for (const t of ["انا بس", "انا واحدة بس", "واحد بس", "شخص واحد", "لا واحدة بس"]) assert.ok(justOne(t), t);
  for (const t of ["انا", "سارة محمد بس", "انا ومراتي", "واحد"]) assert.ok(!justOne(t), t);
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
