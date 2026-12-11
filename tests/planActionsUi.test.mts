/**
 * Dentist web part 8: the Plan tab's job buttons (Start / Charge / Complete / Bill / Cancel) and the
 * link-ask on a treatment saved by hand.
 *
 *   npm run test:plan-actions-ui
 *
 * 1. The button rules, run on the pure step builder the screen uses (jobActions.ts): which lines a
 *    button applies to, the steps it runs, refusals with the owner's words, Bill oldest first.
 * 2. Source pins: the buttons and their permissions, colours, the unsaved-plan gate, money only
 *    through lib/moneyApi, a charged line locked.
 * 3. The link-ask (lib/planLinkAsk): a treatment saved by hand that waits in an Active plan is asked
 *    about once; yes links, no does nothing, no match never asks; it never charges.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PLAN_JOB_WORDS,
  actionGate,
  actionToast,
  allocateOldestFirst,
  buttonGate,
  canDo,
  isLocked,
  needsChoosing,
  optionSwitchBlocked,
  autoSaveReady,
  pendingStep,
  refusalWords,
  saveThenQueue,
  stepsFor,
  withTodaysBooking,
  type BillRow,
  type PendingJob,
} from "../src/components/patients/plan-v2/jobActions";
import { chooseOption, initState } from "../src/components/patients/plan-v2/builderState";
import { lineStates, type ClinicalNoteLite, type LedgerLite } from "../src/lib/planProgress";
import { blankLine, planWritePayload, toPlanV2, type PlanLine, type PlanV2 } from "../src/lib/plansV2";
import { LINK_ASK_WORDS, askLinkCore, resetLinkAsk, type LinkAskDeps } from "../src/lib/planLinkAsk";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};
const acheck = async (name: string, fn: () => Promise<void>) => {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const L = (id: string, o: Partial<PlanLine> = {}): PlanLine => blankLine({ id, serviceId: `s-${id}`, serviceName: id, teeth: [16], unitPrice: 1000, ...o });
const plan = (lines: PlanLine[], o: Partial<PlanV2> = {}): PlanV2 => ({
  planVersion: 2,
  title: "Plan",
  planStatus: "active",
  options: [{ id: "A", letter: "A", name: "", lines }],
  chosenOptionId: "A",
  dentistId: "dr",
  dentistName: "Ali",
  planDiscount: { value: 0, mode: "pct" },
  ...o,
});
const N = (id: string, lineId: string, visit: number, status: string, o: Partial<ClinicalNoteLite> = {}): ClinicalNoteLite => ({
  id, planId: "P", planOptionId: "A", planLineId: lineId, planVisit: visit, status, ...o,
});

const lines = [
  L("planned"),
  L("charged"),
  L("started"),
  L("multi", { visits: 3 }),
  L("done"),
  L("paid"),
  L("cancelled", { cancelled: true }),
];
const P = plan(lines);
const notes = [
  N("n-ch", "charged", 1, "Planned", { ledgerId: "g-ch" }),
  N("n-st", "started", 1, "Ongoing", { ledgerId: "g-st" }),
  N("n-m1", "multi", 1, "Completed", { ledgerId: "g-m" }),
  N("n-dn", "done", 1, "Completed", { ledgerId: "g-dn" }),
  N("n-pd", "paid", 1, "Ongoing", { ledgerId: "g-pd" }),
];
const ledger: LedgerLite[] = [
  { id: "g-ch", type: "procedure", cost: 1000 },
  { id: "g-st", type: "procedure", cost: 1000 },
  { id: "g-m", type: "procedure", cost: 3000 },
  { id: "g-dn", type: "procedure", cost: 1000 },
  { id: "g-pd", type: "procedure", cost: 1000 },
  { id: "pay", type: "payment", paid: 400, procedureId: "g-pd" },
  { id: "pay2", type: "payment", paid: 1000, procedureId: "g-dn" },
];
const prog = lineStates("P", P, notes, ledger);
const ops = (kind: Parameters<typeof stepsFor>[0]) => stepsFor(kind, lines, prog, P.dentistId).map((s) => `${s.lineId}:${s.op}${"status" in s ? `:${s.status}` : ""}${s.op === "continue" ? `:${s.visit}` : ""}`);

/* ------------------------------------------------------------------ 1. the button rules */

check("Charge: Planned jobs only, status Planned (a charged job is never charged again)", () => {
  assert.deepEqual(ops("charge"), ["planned:create:Planned"]);
});

check("Start: Planned → first visit Ongoing; Charged → its note Ongoing; a visit done with more to go → Continue", () => {
  assert.deepEqual(ops("start"), ["planned:create:Ongoing", "charged:status:Ongoing", "multi:continue:2"]);
});

check("Complete: the current visit's note → Completed (only where a visit is Ongoing)", () => {
  assert.deepEqual(ops("complete"), ["started:status:Completed", "paid:status:Completed"]);
});

check("Cancel: one server action per job (not charged / charged unpaid); paid / done → refused at once with the owner's words", () => {
  const steps = stepsFor("cancel", lines, prog);
  assert.deepEqual(steps.map((s) => `${s.lineId}:${s.op}${s.op === "cancelJob" ? `:${s.charged}` : ""}`), [
    "planned:cancelJob:false",
    "charged:cancelJob:true",
    "started:cancelJob:true",
    "multi:refuse",
    "done:refuse",
    "paid:refuse",
  ]);
  const words = (id: string) => (steps.find((s) => s.lineId === id) as { words: { en: string; ar: string } }).words;
  assert.equal(words("paid").en, "This treatment has a payment. Refund it from the Money tab first.");
  assert.equal(words("paid").ar, "العلاج ده عليه دفعة. رجّعها من تبويب الفلوس الأول.");
  assert.equal(words("done").en, "Done treatments can't be cancelled.");
  assert.equal(words("done").ar, "العلاج اللي خلص مينفعش يتلغي.");
  assert.equal(words("multi").en, "Done treatments can't be cancelled.", "a job with a visit already done keeps its charge");
  // The server answers in English; the person reads its refusals in their own language.
  assert.deepEqual(refusalWords("planJobPaid"), PLAN_JOB_WORDS.hasPayment);
  assert.deepEqual(refusalWords("planJobDone"), PLAN_JOB_WORDS.doneNoCancel);
});

check("Charge / Start need a price-list treatment (hidden otherwise) and a dentist (line's or plan's)", () => {
  const typed = L("typed", { serviceId: "" });
  const nobody = L("nobody", { dentistId: "" });
  const own = L("own", { dentistId: "dr2" });
  const p3 = plan([typed, nobody, own]);
  const pr = lineStates("P", p3, []);
  assert.equal(canDo("charge", pr.get("typed"), typed), false, "no Charge on a typed name");
  assert.equal(canDo("start", pr.get("typed"), typed), false, "no Start on a typed name");
  const steps = (d: string) => stepsFor("charge", [typed, nobody, own], pr, d).map((s) => `${s.lineId}:${s.op}${s.op === "refuse" ? `:${s.words.en}` : ""}`);
  assert.deepEqual(steps(""), ["typed:refuse:Pick a treatment from the price list first.", "nobody:refuse:Pick a dentist first.", "own:create"]);
  assert.deepEqual(steps("dr"), ["typed:refuse:Pick a treatment from the price list first.", "nobody:create", "own:create"]);
  assert.equal(PLAN_JOB_WORDS.noDentist.ar, "اختار الدكتور الأول.");
  assert.equal(PLAN_JOB_WORDS.pickFromList.ar, "اختار العلاج من قائمة الأسعار الأول.");
});

check("an insurer job: 'Insurer pays', no Bill, never 'Paid' from the patient's side; its payment still blocks Cancel", () => {
  const ins = L("ins", { payerId: "gasco" });
  const p4 = plan([ins]);
  const pr = lineStates("P", p4, [N("ni", "ins", 1, "Planned", { ledgerId: "gi" })], [
    { id: "gi", type: "procedure", cost: 900, payerId: "gasco" },
    { id: "pi", type: "payment", paid: 900, procedureId: "gi", method: "Insurance" } as LedgerLite,
  ]);
  assert.equal(pr.get("ins")!.insurerPays, true);
  assert.equal(canDo("bill", pr.get("ins"), ins), false);
  assert.equal((stepsFor("cancel", [ins], pr)[0] as { words: { en: string } }).words.en, "This treatment has a payment. Refund it from the Money tab first.");
  assert.equal(PLAN_JOB_WORDS.insurerPays.en, "Insurer pays");
  assert.equal(PLAN_JOB_WORDS.insurerPays.ar, "على الشركة");
  const sheet = src("src/components/patients/plan-v2/PlanSheet.tsx");
  assert.ok(sheet.includes("p.insurerPays ? (") && sheet.includes("say(PLAN_JOB_WORDS.insurerPays, lang)"));
  assert.ok(src("src/components/patients/plan-v2/PlanBuilder.tsx").includes("for (const chargeId of p?.patientChargeRowIds || [])"), "Bill rows: the patient's charges only");
});

check("quick-button counts (canDo) and locks", () => {
  const n = (k: Parameters<typeof canDo>[0]) => lines.filter((l) => canDo(k, prog.get(l.id), l)).map((l) => l.id);
  assert.deepEqual(n("charge"), ["planned"]);
  assert.deepEqual(n("start"), ["planned", "charged", "multi"]);
  assert.deepEqual(n("complete"), ["started", "paid"]);
  assert.deepEqual(n("bill"), ["charged", "started", "multi", "paid"], "a paid-in-full job shows Paid, not Bill");
  assert.deepEqual(n("cancel"), ["planned", "charged", "started", "multi", "paid"]);
  assert.deepEqual(lines.filter((l) => isLocked(prog.get(l.id))).map((l) => l.id), ["charged", "started", "multi", "done", "paid"]);
  assert.equal(prog.get("paid")!.balance, 600);
  assert.equal(prog.get("done")!.balance, 0);
});

check("the gate: unsaved → 'Save the plan first.'; Finished → off; a Draft or an unchosen option is chosen by Charge/Start", () => {
  assert.deepEqual(actionGate({ saved: false, plan: P, optionId: "A" }), PLAN_JOB_WORDS.saveFirst);
  assert.equal(PLAN_JOB_WORDS.saveFirst.en, "Save the plan first.");
  assert.equal(PLAN_JOB_WORDS.saveFirst.ar, "احفظ الخطة الأول.");
  assert.equal(actionGate({ saved: true, plan: P, optionId: "A" }), null);
  assert.deepEqual(actionGate({ saved: true, plan: { ...P, planStatus: "finished" }, optionId: "A" }), PLAN_JOB_WORDS.finished);
  assert.equal(actionGate({ saved: true, plan: { ...P, planStatus: "draft" }, optionId: "A" }), null);
  assert.equal(needsChoosing({ ...P, planStatus: "draft" }, "A"), true);
  assert.equal(needsChoosing({ ...P, chosenOptionId: "" }, "A"), true);
  assert.equal(needsChoosing(P, "A"), false);
  const b = src("src/components/patients/plan-v2/PlanBuilder.tsx");
  assert.ok(b.includes('const fields = fieldsFor({ ...st.plan, chosenOptionId: option.id, planStatus: "active" });'), "the same plan write as a save");
  assert.ok(b.indexOf("await chooseBeforeCharging()") < b.indexOf("r = await chargePlanJob("), "chosen first, then charged");
});

check("switching the chosen option while it has charged jobs is refused with the owner's words", () => {
  const two = plan(lines, {});
  const withB = { ...two, options: [...two.options, { id: "B", letter: "B", name: "", lines: [L("b1")] }] };
  const words = optionSwitchBlocked(withB, "B", prog);
  assert.deepEqual(words, { en: "This option has charged treatments. Cancel them first.", ar: "الاختيار ده عليه علاجات اتحسبت. الغيها الأول." });
  assert.equal(optionSwitchBlocked(withB, "A", prog), null, "the chosen one itself");
  const free = { ...withB, options: [{ ...withB.options[0], lines: [L("planned")] }, withB.options[1]] };
  assert.equal(optionSwitchBlocked(free, "B", lineStates("P", free, [])), null, "nothing charged: free to switch");
  const s = chooseOption(initState(withB), "B", "en", words);
  assert.equal(s.plan.chosenOptionId, "A", "the choice stands");
  assert.ok(src("src/components/patients/plan-v2/PlanBuilder.tsx").includes("chooseOption(s, option.id, lang, optionSwitchBlocked(s.plan, option.id, progress))"));
});

check("Bill: one amount spread oldest charge first, never more than each owes", () => {
  const rows: BillRow[] = [
    { chargeId: "late", lineId: "a", name: "A", charged: 500, paid: 0, balance: 500, date: "2026-12-09", order: 0 },
    { chargeId: "early", lineId: "b", name: "B", charged: 300, paid: 100, balance: 200, date: "2026-12-01", order: 1 },
    { chargeId: "same", lineId: "c", name: "C", charged: 100, paid: 0, balance: 100, date: "2026-12-09", order: 2 },
  ];
  assert.deepEqual(allocateOldestFirst(rows, 650), [{ chargeId: "early", amount: 200 }, { chargeId: "late", amount: 450 }]);
  assert.deepEqual(allocateOldestFirst(rows, 800), [{ chargeId: "early", amount: 200 }, { chargeId: "late", amount: 500 }, { chargeId: "same", amount: 100 }]);
  assert.deepEqual(allocateOldestFirst(rows, 5000).reduce((a, r) => a + r.amount, 0), 800, "never more than is owed");
  assert.deepEqual(allocateOldestFirst(rows, 0), []);
});

check("Cancel is the server's: the screen never writes `cancelled` on a plan itself, and a stale Start never moves a visit back", () => {
  const b = src("src/components/patients/plan-v2/PlanBuilder.tsx");
  assert.ok(b.includes("await cancelPlanJob({ patientId, plan: { planId: savedId, optionId: option.id, lineId: step.lineId } })"));
  assert.ok(!b.includes("cancelled: true") && !b.includes("deleteProcedure("), "no plan write or note delete of its own");
  assert.ok(b.includes('if (held && held.status === "Planned") await setPlanJobStatus(held.id, "Ongoing");'), "repeat / alreadyCharged: Ongoing only from Planned");
  assert.ok(!b.includes("setProcedureStatus("), "every plan status goes with fromPlan");
  assert.ok(src("src/lib/moneyApi.ts").includes('{ action: "status", noteId, status, fromPlan: true }'));
});

check("toasts (EN / AR)", () => {
  assert.equal(actionToast("charge", ["Zirconia crown UR6"], 3821.19, "en"), "Zirconia crown UR6 charged · 3,821.19 added to the balance");
  assert.equal(actionToast("start", ["A", "B"], 0, "en"), "2 treatments started");
  assert.equal(actionToast("complete", ["A"], 0, "ar"), "A خلص");
  assert.equal(actionToast("cancel", ["A"], 0, "en"), "A cancelled");
});

/* ------------------------------------------------------------------ 2. source pins */

const dir = "src/components/patients/plan-v2";
const sheet = src(`${dir}/PlanSheet.tsx`);
const builder = src(`${dir}/PlanBuilder.tsx`);
const dialog = src(`${dir}/BillDialog.tsx`);

check("row order Cancel · Start · treatment; Bill turns Paid; started blue, done green", () => {
  const cancel = sheet.indexOf('aria-label={ar ? "إلغاء العلاج ده" : "Cancel this treatment"}');
  const start = sheet.indexOf('jobs.run(next.kind === "complete" ? "complete" : "start", [line.id])');
  const treatment = sheet.indexOf('empty={ar ? "اختار علاج…" : "Choose a treatment…"}');
  assert.ok(cancel > 0 && start > cancel && treatment > start, "Cancel · Start · treatment");
  assert.ok(sheet.includes('{ar ? "اتدفع" : "Paid"}') && sheet.includes('jobs.run("bill", [line.id])'));
  assert.ok(sheet.includes('p?.state === "started" ? "bg-info-tint" : p?.state === "done" ? "bg-ok-tint"'));
  for (const q of ['en: "Charge"', 'en: "Start"', 'en: "Complete"', 'en: "Bill"', 'en: "Cancel"']) assert.ok(sheet.includes(q), q);
});

check("buttons hidden when not allowed: the routes' own permissions", () => {
  assert.ok(builder.includes('const canEdit = can("clinical.edit");'));
  assert.ok(builder.includes('const canDelete = can("clinical.delete");'));
  assert.ok(builder.includes('const canBill = can("finance.add");'));
  assert.ok(builder.includes("isAdmin || listHoldsPermission(user?.permissions, p)"));
  assert.ok(sheet.includes('kind === "bill" ? jobs.can.bill : kind === "cancel" && p && p.state !== "planned" ? jobs.can.edit && jobs.can.delete : jobs.can.edit'));
});

check("a charged line is locked for treatment, teeth, dentist, payer, price and discount, and cannot be removed", () => {
  assert.equal((sheet.match(/locked=\{locked \|\| cancelled\}/g) || []).length, 4, "four pickers");
  assert.equal((sheet.match(/disabled=\{locked \|\| cancelled\}/g) || []).length, 3, "price, discount, discount mode");
  assert.ok(sheet.includes("ticked: s.ticked.filter((id) => !isLocked(prog(id)))"), "Remove from plan skips charged lines");
  assert.ok(sheet.includes('aria-label={ar ? "شيل السطر" : "Remove this line"}\n                    disabled={locked}'));
});

check("the builder runs every step through lib/moneyApi and the gate before anything", () => {
  assert.ok(builder.includes("const gate = actionGate({ saved, plan: st.plan, optionId: option.id });"));
  assert.ok(builder.includes("allocateOldestFirst(bill, amount)"));
  assert.ok(builder.includes("await requireBranchForMoney()"));
  assert.ok(dialog.includes('{ id: "Instapay", en: "Instapay", ar: "انستاباي" }'));
  assert.ok(!/text-accent(?![-\w])/.test(sheet + builder + dialog), "yellow is a fill only");
});

/* ------------------------------------------------------------------ 3. the link-ask */

const linkPlan = (o: Partial<PlanV2> = {}) => ({
  patientId: "pt",
  ...planWritePayload(plan([L("crown", { serviceId: "svc-crown", teeth: [16] }), L("clean", { serviceId: "svc-clean", teeth: [] })], { title: "Upper work", ...o }), o.planStatus),
});
const world = (o: { plans?: Array<{ id: string; data: unknown }>; note?: ClinicalNoteLite | null; notes?: ClinicalNoteLite[]; answer?: boolean; linkFails?: boolean; loadFails?: boolean } = {}) => {
  const calls = { ask: [] as unknown[], link: [] as unknown[], failed: 0 };
  const deps: LinkAskDeps = {
    loadNote: async (id) => (o.note === undefined ? { id, serviceId: "svc-crown", tooth: "16", ledgerId: "g1", cost: 4500 } : o.note),
    loadPlans: async () => {
      if (o.loadFails) throw new Error("denied");
      return o.plans ?? [{ id: "P", data: linkPlan() }];
    },
    loadNotes: async () => o.notes ?? [],
    ask: async (m) => {
      calls.ask.push(m);
      return o.answer ?? true;
    },
    link: async (id, m) => {
      if (o.linkFails) throw new Error("refused");
      calls.link.push({ id, ...m });
    },
    failed: () => {
      calls.failed += 1;
    },
  };
  return { deps, calls };
};

await acheck("link-ask: a hand-saved crown on a planned tooth asks once; yes links it to that line", async () => {
  resetLinkAsk();
  const { deps, calls } = world();
  assert.equal(await askLinkCore("pt", "n1", deps), "linked");
  assert.deepEqual(calls.link, [{ id: "n1", planId: "P", optionId: "A", lineId: "crown", title: "Upper work" }]);
  assert.equal(await askLinkCore("pt", "n1", deps), "none", "the same note is never asked twice");
  assert.equal(calls.ask.length, 1);
  assert.equal(LINK_ASK_WORDS.question("Upper work").en, `It's in Plan "Upper work" — mark it done there?`);
  assert.equal(LINK_ASK_WORDS.question("Upper work").ar, 'ده موجود في خطة "Upper work" — نعلّمه هناك؟');
  // A full-mouth line matches a full-mouth save.
  const clean = world({ note: { id: "n2", serviceId: "svc-clean", tooth: "Gen", ledgerId: "g2", cost: 600 } });
  assert.equal(await askLinkCore("pt", "n2", clean.deps), "linked");
  assert.equal((clean.calls.link[0] as { lineId: string }).lineId, "clean");
});

await acheck("link-ask: No does nothing", async () => {
  resetLinkAsk();
  const { deps, calls } = world({ answer: false });
  assert.equal(await askLinkCore("pt", "n1", deps), "declined");
  assert.equal(calls.link.length, 0);
});

await acheck("link-ask: never asked without an Active v2 plan or without a match (old flows unchanged)", async () => {
  const none = async (o: Parameters<typeof world>[0], why: string) => {
    resetLinkAsk();
    const { deps, calls } = world(o);
    assert.equal(await askLinkCore("pt", "n1", deps), "none", why);
    assert.equal(calls.ask.length, 0, why);
    assert.equal(calls.link.length, 0, why);
  };
  await none({ plans: [] }, "no plan");
  await none({ plans: [{ id: "old", data: { patientId: "pt", status: "Active", items: [{ serviceId: "svc-crown", tooth: "16" }] } }] }, "an old (v1) plan");
  await none({ plans: [{ id: "P", data: linkPlan({ planStatus: "draft" }) }] }, "a draft plan");
  await none({ plans: [{ id: "P", data: linkPlan({ planStatus: "finished" }) }] }, "a finished plan");
  await none({ note: { id: "n1", serviceId: "svc-other", tooth: "16" } }, "another treatment");
  await none({ note: { id: "n1", serviceId: "svc-crown", tooth: "26" } }, "another tooth");
  await none({ note: { id: "n1", serviceId: "svc-crown", tooth: "16", planId: "P", ledgerId: "g1", cost: 4500 } }, "already in a plan");
  await none({ note: { id: "n1", serviceId: "svc-crown", tooth: "16" } }, "saved with no charge of its own");
  await none({ note: { id: "n1", serviceId: "svc-crown", tooth: "16", ledgerId: "g1", cost: 0 } }, "a 0 price");
  await none({ note: { id: "n1", serviceId: "svc-crown", tooth: "16", ledgerId: "g1", cost: 4500, isContinued: true, continuedFromNoteId: "n0" } }, "a continued visit");
  await none({ note: null }, "note gone");
  await none({ notes: [N("x", "crown", 1, "Planned", { ledgerId: "g" })] }, "the line is already charged");
  await none({ loadFails: true }, "plans cannot be read");
  await none({ plans: [{ id: "P", data: { ...linkPlan(), options: [{ ...((linkPlan() as unknown as { options: object[] }).options[0]), lines: [] }] } }] }, "an empty plan");
});

await acheck("link-ask: a refused link tells the person; the save stands", async () => {
  resetLinkAsk();
  const { deps, calls } = world({ linkFails: true });
  assert.equal(await askLinkCore("pt", "n1", deps), "none");
  assert.equal(calls.failed, 1);
});

check("link-ask wiring: asked only after a NEW hand save (never a repeat or an edit), never charges", () => {
  const drawer = src("src/components/clinical-notes/ServiceEditorDrawer.tsx");
  const money = src("src/components/appointments/AppointmentMoneyTab.tsx");
  const booking = src("src/lib/bookingService.ts");
  const lib = src("src/lib/planLinkAsk.ts");
  assert.ok(drawer.includes("if (!result.repeat) void askLinkToPlan(patientId, result.noteId);"));
  assert.ok(drawer.indexOf("askLinkToPlan(patientId") > drawer.indexOf("const result = await createProcedure(payload);"));
  assert.ok(drawer.indexOf("askLinkToPlan(patientId") > drawer.indexOf("} else {", drawer.indexOf("updateProcedure(initialNote.id")), "never on an edit");
  assert.ok(money.includes("if (!added.repeat) void askLinkToPlan(appointment.patientId, added.noteId);"));
  assert.ok(booking.includes("if (r && !r.repeat && r.noteId) saved.push(r.noteId);"));
  assert.ok(booking.includes("for (const noteId of saved) await askLinkToPlan(patientId, noteId)"), "one question at a time");
  assert.ok(lib.includes("linkProcedureToPlan(id,"));
  for (const word of ["createProcedure", "chargePlanJob", "createPayment", "/api/"]) assert.ok(!lib.includes(word), `planLinkAsk must not use ${word}`);
});

check("the link question has its own dialog, never the shared confirm slot, one question at a time", () => {
  const lib = src("src/lib/planLinkAsk.ts");
  const dlg = src("src/lib/planLinkAskDialog.tsx");
  assert.ok(!lib.includes("askConfirm") && lib.includes("askInOwnDialog({"));
  assert.ok(dlg.includes("const turn = queue.then(() => showOne(text))") && dlg.includes("createRoot(host)"));
  assert.ok(!dlg.includes('from "@/lib/confirmBridge"') && !dlg.includes('from "@/context/UIContext"'), "imports neither shared prompt");
  assert.ok(!/text-accent(?![-\w])/.test(dlg), "yellow is a fill only");
});

check("Close the day: Bill takes payments through the same door and says once when they went to another day", () => {
  const b = src("src/components/patients/plan-v2/PlanBuilder.tsx");
  assert.ok(b.includes("if (placed.movedFromClosedDay) moved = placed;"));
  assert.ok(b.includes("tellIfMovedToNextDay(moved);"));
  assert.ok(b.includes("const placed = await createPayment({"));
});

/* ------------------------------------------------------------------ 4. part 9: booked visits, Start on the booked day */

const TODAY = "2026-12-10";
const bookedMap = new Map([
  ["planned:1", { appointmentId: "appt-today", date: TODAY }],
  ["charged:1", { appointmentId: "appt-today", date: TODAY }],
  ["multi:2", { appointmentId: "appt-today", date: TODAY }],
]);

check("Start passes the appointment only when that job's visit is booked TODAY (create and continue)", () => {
  const steps = withTodaysBooking(stepsFor("start", lines, prog, P.dentistId), bookedMap, TODAY);
  const create = steps.find((s) => s.lineId === "planned") as { op: string; appointmentId?: string };
  const cont = steps.find((s) => s.lineId === "multi") as { op: string; appointmentId?: string; visit: number };
  assert.equal(create.op, "create");
  assert.equal(create.appointmentId, "appt-today");
  assert.equal(cont.op, "continue");
  assert.equal(cont.appointmentId, "appt-today");
  // Booked another day: Start works exactly as in part 8 (no appointment).
  const later = new Map([["planned:1", { appointmentId: "appt-later", date: "2026-12-14" }]]);
  const plain = withTodaysBooking(stepsFor("start", lines, prog, P.dentistId), later, TODAY);
  assert.deepEqual(plain, stepsFor("start", lines, prog, P.dentistId));
  assert.ok(plain.every((s) => !("appointmentId" in s)), "never an undefined appointmentId key");
  // Charge never takes one: only Start lands on today's visit.
  assert.deepEqual(withTodaysBooking(stepsFor("charge", lines, prog, P.dentistId), bookedMap, TODAY), stepsFor("charge", lines, prog, P.dentistId));
});

check("Review Focus 3: a job charged earlier, booked today, Start → its note stays on its own visit and date, no second charge", () => {
  const steps = withTodaysBooking(stepsFor("start", lines, prog, P.dentistId), bookedMap, TODAY);
  const charged = steps.filter((s) => s.lineId === "charged");
  assert.deepEqual(charged.map((s) => s.op), ["status"], "a status move, never a create");
  assert.ok(!("appointmentId" in charged[0]), "the charged note is not moved (that would re-date its charge)");
});

check("Plan tab: booked visits read from live appointments; the sheet shows 'Booked · day'; Start sends the appointment", () => {
  const b = src("src/components/patients/plan-v2/PlanBuilder.tsx");
  const sheet = src("src/components/patients/plan-v2/PlanSheet.tsx");
  const money = src("src/lib/moneyApi.ts");
  assert.ok(b.includes('query(getClinicCollection("appointments"), where("patientId", "==", patientId))'));
  assert.ok(b.includes("liveBookings(appts, { today: clinicToday() })"));
  assert.ok(b.includes("withTodaysBooking(stepsFor(kind, lines, progress, st.plan.dentistId), booked, clinicToday())"));
  assert.ok(b.includes("...(step.appointmentId ? { appointmentId: step.appointmentId } : {})"));
  assert.ok(b.includes("continuePlanJob(step.fromNoteId, jobRef(step.lineId, step.visit), step.appointmentId)"));
  assert.ok(sheet.includes("bookedWords(bk.date, lang)"));
  assert.ok(money.includes("...(args.appointmentId ? { appointmentId: args.appointmentId } : {}),"));
  assert.ok(money.includes("...(targetAppointmentId ? { targetAppointmentId } : {}),"));
  // Nothing is written to an appointment from the Plan tab.
  assert.ok(!/updateDoc\(getClinicDoc\("appointments"/.test(b) && !/addDoc\(getClinicCollection\("appointments"/.test(b));
});

/* ------------------------------------------------------------------ 5. buttons on an unsaved plan (owner, 2026-12-11) */

check("an unsaved plan shows every live line's buttons (all Planned); only a Finished plan turns them off", () => {
  const lines = [L("a"), L("b", { serviceId: "", serviceName: "Typed name" }), L("c", { cancelled: true }), blankLine({ id: "blank" })];
  const p = plan(lines, { planStatus: "draft", chosenOptionId: "" });
  // A plan never saved: no notes can belong to it, so every live line reads Planned.
  const shown = lineStates("__new__", p, [], []);
  assert.equal(shown.get("a")!.state, "planned");
  assert.equal(shown.get("c")!.state, "cancelled");
  assert.equal(shown.has("blank"), false, "an empty row has no buttons");
  assert.equal(canDo("start", shown.get("a"), lines[0]), true);
  assert.equal(canDo("cancel", shown.get("a"), lines[0]), true);
  assert.equal(canDo("start", shown.get("b"), lines[1]), false, "a typed name still shows why instead");
  assert.equal(canDo("bill", shown.get("a"), lines[0]), false, "nothing to bill yet");
  assert.equal(buttonGate(p), null, "unsaved is no reason to turn them off");
  assert.deepEqual(buttonGate({ ...p, planStatus: "finished" }), PLAN_JOB_WORDS.finished);
  // The job itself still refuses an unsaved plan: it only ever runs after the save.
  assert.deepEqual(actionGate({ saved: false, plan: p, optionId: "A" }), PLAN_JOB_WORDS.saveFirst);
});

await acheck("a job pressed on an unsaved plan runs ONCE after a successful save, never after a failed one", async () => {
  const runs: string[] = [];
  // The screen: the job waits in `pending`; each render asks pendingStep what to do with it.
  const render = (pending: PendingJob | null, at: { saved: boolean; saving: boolean }, last: { seq: number }) => {
    const step = pendingStep(pending, { ...at, lastSeq: last.seq });
    if (step === "run" && pending) {
      last.seq = pending.seq;
      runs.push(`${pending.kind}:${pending.lineIds.join(",")}`);
    }
    return step === "wait" ? pending : null;
  };
  const last = { seq: 0 };
  // Saved: queued, then run on the next render, once.
  let pending = await saveThenQueue({ seq: 1, kind: "start", lineIds: ["a"] }, async () => true);
  assert.ok(pending);
  pending = render(pending, { saved: true, saving: false }, last);
  assert.deepEqual(runs, ["start:a"]);
  assert.equal(pending, null);
  render({ seq: 1, kind: "start", lineIds: ["a"] }, { saved: true, saving: false }, last);
  assert.deepEqual(runs, ["start:a"], "the same job never runs twice");
  // The save failed or was refused ("Add at least one treatment"): nothing is queued, nothing runs.
  assert.equal(await saveThenQueue({ seq: 2, kind: "complete", lineIds: ["a"] }, async () => false), null);
  assert.equal(pendingStep(null, { saved: true, saving: false, lastSeq: last.seq }), "none");
  // Still saving: it waits; unsaved again by the time it would run: dropped, not run later.
  assert.equal(pendingStep({ seq: 3, kind: "cancel", lineIds: ["a"] }, { saved: true, saving: true, lastSeq: 1 }), "wait");
  assert.equal(pendingStep({ seq: 3, kind: "cancel", lineIds: ["a"] }, { saved: false, saving: false, lastSeq: 1 }), "drop");
  assert.deepEqual(runs, ["start:a"]);
});

check("line ids survive the save, so the waiting job finds the same lines", () => {
  const p = plan([L("ln_x1"), L("ln_x2")], { planStatus: "draft", chosenOptionId: "" });
  const back = toPlanV2(planWritePayload(p));
  assert.deepEqual(back.options[0].lines.map((l) => l.id), ["ln_x1", "ln_x2"]);
  assert.equal(back.options[0].id, "A");
});

check("wiring: a press saves first then runs the same job; Cancel on a never-saved plan only takes the line off", () => {
  const b = src("src/components/patients/plan-v2/PlanBuilder.tsx");
  assert.ok(b.includes("run: (kind, ids) => void pressJob(kind, ids),"));
  assert.ok(b.includes("gate: buttonGate(st.plan),"));
  assert.ok(b.includes("busy: jobBusy || saving || !!pending,"), "busy while saving and while the job waits");
  assert.ok(b.includes("const job = await saveThenQueue({ seq: jobSeq.current, kind, lineIds }, () => save({ quiet: true }));"));
  assert.ok(b.includes("if (saved) return runJob(kind, lineIds);"));
  assert.ok(b.includes('if (kind === "cancel" && openId === NEW_ID) {'));
  assert.ok(b.includes("lineStates(NEW_ID, st.plan, [], [])"), "a never-saved plan's lines show as Planned");
  // runJob itself is unchanged: it still refuses an unsaved plan and charges only through moneyApi.
  assert.ok(b.includes("if (jobBusy || !savedId) return;"));
  assert.ok(b.includes("const gate = actionGate({ saved, plan: st.plan, optionId: option.id });"));
  assert.ok(b.includes("return written;"), "save answers whether it wrote the plan");
});

check("auto-save: waits for a treatment, never runs over a save or a job, never loops on a failure", () => {
  const at = { dirty: true, hasLines: true, saving: false, busy: false, failedKey: null as string | null, key: "k1" };
  assert.equal(autoSaveReady(at), true, "a changed plan with a treatment saves itself");
  assert.equal(autoSaveReady({ ...at, dirty: false }), false, "nothing changed: no write");
  assert.equal(autoSaveReady({ ...at, hasLines: false }), false, "no empty plans are stored");
  assert.equal(autoSaveReady({ ...at, saving: true }), false, "one save at a time");
  assert.equal(autoSaveReady({ ...at, busy: true }), false, "never while a job button runs");
  assert.equal(autoSaveReady({ ...at, failedKey: "k1" }), false, "the plan that just failed is not retried by itself");
  assert.equal(autoSaveReady({ ...at, failedKey: "k0" }), true, "a new change after a failure tries again");
});

check("auto-save wiring: quiet save on a timer, leaving saves first, one Updated line per sitting", () => {
  const b = src("src/components/patients/plan-v2/PlanBuilder.tsx");
  assert.ok(b.includes("const t = setTimeout(() => void save({ quiet: true }), AUTO_SAVE_MS);"));
  assert.ok(b.includes("return () => clearTimeout(t);"), "the timer dies with the screen (clinic switch)");
  assert.ok(b.includes("if (await save({ quiet: true })) return true;"), "leaving a plan saves it instead of asking");
  assert.ok(b.includes("if (!quiet) showToast(ar ? \"تم حفظ الخطة\" : \"Plan saved\", \"success\");"));
  assert.ok(b.includes("setFailedKey(planKey(st.plan));"), "a failed save stops the auto-save until the next change");
  assert.ok(b.includes("if (!loggedUpdate.current.has(openDoc.id)) {"));
  assert.ok(!b.includes("onClick={save}"), "no Save button: the status line replaces it");
});

console.log(`plan actions ui: ${passed} passed`);
