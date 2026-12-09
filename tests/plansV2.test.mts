/**
 * Plans v2 (dentist web part 7, task 2): the model, the visit schedule, the totals, the sheet filter
 * and the LEGACY COPY every old reader keeps using. Ported from the owner-approved prototype's own
 * tests (scratchpad/plan-proto t2-t6: schedule, summary, totals, filter, "treatment 7 of 7") plus
 * the plan's Review Focus 3-4.
 *
 *   npm run test:plans-v2
 */
import assert from "node:assert/strict";
import {
  addedToast,
  autoVisits,
  blankLine,
  buildSchedule,
  filterChipText,
  hasUndefined,
  isPlanV2,
  legacyCopy,
  lineDefaults,
  lineNet,
  lineVisitIndexes,
  linesOnTeeth,
  moveLine,
  moveLineTo,
  moveLinesToVisit,
  optionTotals,
  planSummary,
  planWritePayload,
  spanWords,
  toPlanV2,
  type PlanLine,
  type PlanOption,
  type PlanV2,
} from "../src/lib/plansV2";
import { planStats } from "../src/lib/reports/plansStats";
import { buildTreatmentPlanSrcDoc } from "../src/lib/treatmentPlanPdfHtml";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const L = (id: string, o: Partial<PlanLine>): PlanLine => blankLine({ id, serviceId: `svc_${id}`, serviceName: id, ...o });

// The prototype's demo plan (option A), in FDI: UR6 = 16, LR6 = 46, LL6/LL7 = 36/37.
const demo = (): PlanOption => ({
  id: "A",
  letter: "A",
  name: "Implant for the missing tooth",
  lines: [
    L("scaling", { serviceName: "Scaling and polishing", pricingMode: "flat", unitPrice: 600 }),
    L("rct", { serviceName: "Root canal", teeth: [16], visits: 3, waitDays: 7, minutes: 45, unitPrice: 2400, stepNames: ["Opening and cleaning", "Shaping", "Final filling"] }),
    L("crown", { serviceName: "Zirconia crown", teeth: [16], visits: 2, minutes: 45, unitPrice: 4500, discount: { value: 10, mode: "pct" } }),
    L("implant", { serviceName: "Implant placement", teeth: [46], minutes: 90, waitDays: 90, unitPrice: 12000, dentistId: "ehab" }),
    L("icrown", { serviceName: "Implant crown", teeth: [46], visits: 2, minutes: 40, unitPrice: 6000, dentistId: "ehab" }),
    L("fill", { serviceName: "Composite filling", teeth: [36, 37], perVisit: 2, minutes: 30, unitPrice: 900, dentistId: "sara" }),
  ],
});

const plan = (o: PlanOption, over: Partial<PlanV2> = {}): PlanV2 => ({
  planVersion: 2,
  title: "Implant plan",
  planStatus: "draft",
  options: [o],
  chosenOptionId: "",
  dentistId: "ali",
  dentistName: "Ali",
  planDiscount: { value: 0, mode: "pct" },
  ...over,
});

/* ------------------------------------------------------------------ model */

check("only planVersion 2 is a v2 plan; old docs are not", () => {
  assert.equal(isPlanV2({ planVersion: 2 }), true);
  for (const d of [{}, { planVersion: 1 }, { planVersion: "2" }, null, undefined, { status: "draft", steps: [] }]) assert.equal(isPlanV2(d), false);
});

check("a broken document still parses to one empty option", () => {
  const p = toPlanV2({ planVersion: 2, options: "junk", planStatus: "weird" });
  assert.equal(p.options.length, 1);
  assert.equal(p.options[0].letter, "A");
  assert.equal(p.planStatus, "draft");
  assert.equal(p.chosenOptionId, "");
  const q = toPlanV2({ options: [{ id: "x", lines: [{ teeth: [16, "17", 99, "UR6", 16], visits: 0, waitDays: -4, unitPrice: "abc", joinStep: "x" }] }], chosenOptionId: "nope" });
  const line = q.options[0].lines[0];
  assert.deepEqual(line.teeth, [16, 17], "real teeth only, once each");
  assert.equal(line.visits, 1, "0 visits reads as 1");
  assert.equal(line.waitDays, 0);
  assert.equal(line.unitPrice, 0);
  assert.equal(line.joinStep, -1);
  assert.equal(q.chosenOptionId, "", "a chosen id that names no option is dropped");
});

check("line defaults come from the price list; blank = 1 visit, no wait, 30 min (Review Focus 3)", () => {
  assert.deepEqual(lineDefaults({}), { visits: 1, waitDays: 0, minutes: 30 });
  assert.deepEqual(lineDefaults({ visits: null, waitDays: null, durationMinutes: null }), { visits: 1, waitDays: 0, minutes: 30 });
  assert.deepEqual(lineDefaults({ visits: 3, waitDays: 7, durationMinutes: 45 }), { visits: 3, waitDays: 7, minutes: 45 });
});

check("N per visit: three fillings two a visit = 2 visits, three a visit = 1 (prototype t2)", () => {
  assert.equal(autoVisits(1, "per_tooth", 3, 1), 3);
  assert.equal(autoVisits(1, "per_tooth", 3, 2), 2);
  assert.equal(autoVisits(1, "per_tooth", 3, 3), 1);
  assert.equal(autoVisits(2, "per_tooth", 3, 1), 2, "a two-visit crown stays two visits");
  assert.equal(autoVisits(1, "flat", 3, 1), 1);
});

/* ------------------------------------------------------------------ totals */

check("totals: line discount %, line discount in money, whole-plan discount (prototype t2)", () => {
  const crown = L("c", { teeth: [16], unitPrice: 4500, discount: { value: 10, mode: "pct" } });
  assert.equal(lineNet(crown), 4050);
  assert.equal(lineNet({ ...crown, discount: { value: 15, mode: "amount" } }), 4485, "15 EGP off");
  assert.equal(lineNet({ ...crown, discount: { value: 500, mode: "pct" } }), 0, "never below zero");
  const fill = L("f", { teeth: [36, 37, 35], unitPrice: 900 });
  assert.equal(lineNet(fill), 2700, "per tooth × 3");
  const t = optionTotals({ id: "o", letter: "A", name: "", lines: [crown, fill, L("blank", { serviceId: "", serviceName: "" })] }, { value: 5, mode: "pct" });
  assert.equal(t.sub, 6750);
  assert.equal(t.planOff, 337.5);
  assert.equal(t.total, 6412.5);
  assert.equal(t.lines, 2, "a blank draft line is not counted");
  assert.equal(t.charge(crown) + t.charge(fill), 6412.5);
});

/* ------------------------------------------------------------------ schedule */

check("schedule: waits hold back the same tooth only; other teeth fill the gap", () => {
  const s = buildSchedule(demo(), "ali");
  const at = lineVisitIndexes(s);
  assert.deepEqual(at.get("scaling"), [0]);
  assert.deepEqual(at.get("rct"), [1, 2, 3]);
  assert.deepEqual(at.get("implant"), [4], "the implant fills week 4 while the root canal waits");
  assert.deepEqual(at.get("crown"), [5, 6], "the crown waits a week after the root canal");
  assert.deepEqual(at.get("fill"), [7]);
  assert.deepEqual(at.get("icrown"), [8, 9], "the implant crown waits three months");
  assert.equal(s.length, 10);
  assert.equal(s[8].gapWeeks, 11);
  assert.equal(s[8].heldByLineId, "implant");
  assert.equal(s[7].waitAfterDays, 70);
  assert.equal(s[1].lines[0].stepName, "Opening and cleaning");
  assert.equal(s[1].minutes, 45);
  assert.deepEqual(s[4].dentistIds, ["ehab"]);
  assert.deepEqual(s[0].dentistIds, ["ali"], "a line with no dentist is the plan's dentist");
  assert.ok(!("stepName" in s[0].lines[0]), "no stepName key when the line has none");
});

check("summary: 'about 10 visits · 4½ months' / Arabic, then 'same visit' joins one", () => {
  const o = demo();
  assert.equal(planSummary(o, "en"), "about 10 visits · 4½ months");
  assert.equal(planSummary(o, "ar"), "حوالي 10 زيارات · 4 شهور ونص");
  const joined = { ...o, lines: o.lines.map((l) => (l.id === "fill" ? { ...l, joinPrev: true } : l)) };
  assert.equal(planSummary(joined, "en"), "about 9 visits · 4½ months");
  assert.equal(planSummary(joined, "ar"), "حوالي 9 زيارات · 4 شهور ونص");
  const s = buildSchedule(joined);
  assert.deepEqual(s[s.length - 1].lines.map((l) => l.lineId), ["icrown", "fill"]);
  assert.equal(planSummary({ ...o, lines: [] }, "en"), "No visits yet");
});

check("span words", () => {
  assert.equal(spanWords(1, "en"), "1 week");
  assert.equal(spanWords(3, "en"), "3 weeks");
  assert.equal(spanWords(17, "en"), "4 months");
  assert.equal(spanWords(17, "ar"), "4 شهور");
  assert.equal(spanWords(2, "ar"), "أسبوعين");
  assert.equal(spanWords(9, "ar"), "شهرين");
  assert.equal(spanWords(52, "ar"), "12 شهر");
});

check("'same visit as above' on the first line is ignored, never a crash (Review Focus 4)", () => {
  const o: PlanOption = { id: "o", letter: "A", name: "", lines: [L("a", { joinPrev: true, teeth: [11] }), L("b", { teeth: [12] })] };
  const s = buildSchedule(o);
  assert.equal(s.length, 2);
  assert.deepEqual(s.map((v) => v.week), [0, 1]);
});

check("a wait longer than every later line; a wait on a tooth never holds other teeth", () => {
  const o: PlanOption = {
    id: "o",
    letter: "A",
    name: "",
    lines: [L("ext", { teeth: [46], waitDays: 365 }), L("f1", { teeth: [11] }), L("f2", { teeth: [21] }), L("imp", { teeth: [46] })],
  };
  const s = buildSchedule(o);
  assert.deepEqual(s.map((v) => v.week), [0, 1, 2, 54]);
  assert.equal(planSummary(o, "en"), "about 4 visits · 12½ months");
  assert.equal(s[3].heldByLineId, "ext");
});

check("a line with 0 visits counts as one; 25 lines schedule without trouble (Review Focus 4)", () => {
  const zero: PlanOption = { id: "o", letter: "A", name: "", lines: [L("z", { visits: 0, teeth: [11] })] };
  assert.equal(buildSchedule(zero).length, 1);
  assert.equal(planSummary(zero, "en"), "about 1 visit · 1 week");
  assert.equal(planSummary(zero, "ar"), "حوالي زيارة واحدة · أسبوع");
  const teeth = [11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 31, 32, 33, 34, 35, 36, 37, 41, 42, 43, 44];
  const many: PlanOption = { id: "o", letter: "A", name: "", lines: teeth.map((t, i) => L(`l${i}`, { teeth: [t], joinPrev: i % 5 === 4 })) };
  const s = buildSchedule(many);
  assert.equal(s.length, 20, "every fifth line joins the one above");
  assert.equal(s.reduce((a, v) => a + v.lines.length, 0), 25);
});

check("move to visit: joins the chosen visit, even the middle of a root canal", () => {
  const o = demo();
  const first = moveLinesToVisit(o, ["fill"], 0);
  assert.deepEqual(first.lines.map((l) => l.id), ["scaling", "fill", "rct", "crown", "implant", "icrown"]);
  assert.deepEqual(buildSchedule(first)[0].lines.map((l) => l.lineId), ["scaling", "fill"]);
  const mid = moveLinesToVisit(o, ["fill"], 2);
  const at = lineVisitIndexes(buildSchedule(mid));
  assert.deepEqual(at.get("fill"), [2], "fill sits in visit 3 = root canal visit 2");
  assert.deepEqual(at.get("rct"), [1, 2, 3]);
  assert.equal(moveLinesToVisit(o, ["fill"], 99), o, "a visit that does not exist changes nothing");
});

check("up/down and drag keep every line", () => {
  const o = demo();
  assert.deepEqual(moveLine(o, "crown", -1).lines.map((l) => l.id).slice(0, 3), ["scaling", "crown", "rct"]);
  assert.equal(moveLine(o, "scaling", -1), o, "the first line cannot go up");
  assert.deepEqual(moveLineTo(o, "scaling", "implant").lines.map((l) => l.id), ["rct", "crown", "implant", "scaling", "icrown", "fill"]);
});

/* ------------------------------------------------------------------ filter + words */

check("tapping teeth filters the sheet: 'Only UR6 · 2 lines' (prototype t5)", () => {
  const o = demo();
  assert.deepEqual(linesOnTeeth(o, [16]).map((l) => l.id), ["rct", "crown"]);
  assert.deepEqual(linesOnTeeth(o, [16, 17]).map((l) => l.id), ["rct", "crown"]);
  assert.equal(linesOnTeeth(o, [16, 36]).length, 3);
  assert.equal(linesOnTeeth(o, []).length, 6, "no teeth = everything");
  assert.equal(filterChipText(["UR6"], 2, "en"), "Only UR6 · 2 lines");
  assert.equal(filterChipText(["UR7", "UR6"], 1, "en"), "Only UR7 UR6 · 1 line");
  assert.equal(filterChipText(["UR6"], 2, "ar"), "UR6 بس · سطرين");
  assert.equal(addedToast("Composite filling UR7 UR6", 7, 7, "en"), "Composite filling UR7 UR6 added as treatment 7 of 7");
  assert.ok(addedToast("حشو", 7, 7, "ar").includes("علاج 7 من 7"));
});

/* ------------------------------------------------------------------ legacy copy */

check("legacy copy: flat steps once each, visits per plan visit, total = what the builder shows", () => {
  const p = plan(demo(), { planDiscount: { value: 5, mode: "pct" } });
  const t = optionTotals(p.options[0], p.planDiscount);
  const leg = legacyCopy(p);
  assert.equal(leg.steps.length, 6);
  assert.deepEqual(leg.steps.map((s) => s.serviceId), ["svc_scaling", "svc_rct", "svc_crown", "svc_implant", "svc_icrown", "svc_fill"]);
  assert.equal(leg.visits.length, 10);
  assert.ok(Math.abs(leg.total - t.total) < 0.05, `${leg.total} vs ${t.total}`);
  const visitsTotal = leg.visits.reduce((a, v) => a + v.steps.reduce((b, s) => b + s.unitPrice * s.quantity, 0), 0);
  assert.ok(Math.abs(visitsTotal - leg.total) < 0.05, "the old PDF adds the same total");
  const rct2 = leg.visits[2].steps[0];
  assert.equal(rct2.unitPrice, 0, "a root canal is priced once, on its first visit");
  assert.equal(rct2.note, "Visit 2 of 3 · Shaping");
  assert.equal(leg.steps[1].teeth, "16", "teeth stay International (FDI)");
  assert.equal(leg.status, "draft");
  assert.equal(legacyCopy(p, "presented").status, "presented", "a sent draft stays presented");
  assert.equal(legacyCopy({ ...p, planStatus: "active" }).status, "accepted");
  assert.equal(legacyCopy({ ...p, planStatus: "finished" }, "presented").status, "accepted");
});

check("legacy copy uses the chosen option, else the first", () => {
  const a = demo();
  const b: PlanOption = { id: "B", letter: "B", name: "Bridge", lines: [L("bridge", { teeth: [45, 46, 47], unitPrice: 4500, visits: 2 })] };
  assert.equal(legacyCopy(plan(a, { options: [a, b] })).steps.length, 6);
  assert.equal(legacyCopy(plan(a, { options: [a, b], chosenOptionId: "B" })).steps.length, 1);
  assert.equal(legacyCopy(plan(a, { options: [a, b], chosenOptionId: "B" })).total, 13500);
});

check("a v2 plan reads in the Reports tab (planStats) with sensible figures", () => {
  const p = plan(demo(), { planStatus: "active" });
  const doc = { id: "p1", patientId: "pt1", patientName: "Mona", doctorName: "Ali", createdAt: "2026-12-02", ...planWritePayload(p) };
  const stats = planStats([doc], [], []);
  const line = stats.lines[0];
  assert.equal(line.status, "accepted");
  assert.equal(line.steps, 6);
  assert.equal(line.total, legacyCopy(p).total);
});

check("a v2 plan prints through the old PDF builder", () => {
  const leg = legacyCopy(plan(demo()));
  const html = buildTreatmentPlanSrcDoc({
    clinicName: "Clinic",
    rxHeader: "",
    address: "",
    phone: "",
    dateLabel: "9/12/2026",
    patientName: "Mona",
    ageSex: "30 Y / F",
    doctor: "Ali",
    planTitle: "Implant plan",
    planDescription: "",
    visits: leg.visits.map((v) => ({ label: v.label, dateLabel: "", steps: v.steps })),
    total: leg.total,
    currency: "EGP",
    language: "en",
  });
  assert.ok(html.includes("Root canal") && html.includes("Visit 10"));
});

check("the write payload: planVersion 2, legacy fields, no blank lines, never undefined", () => {
  const o = demo();
  o.lines.push(L("draft", { serviceId: "", serviceName: "" }));
  const payload = planWritePayload(plan(o));
  assert.equal(payload.planVersion, 2);
  for (const k of ["title", "description", "planStatus", "options", "chosenOptionId", "dentistId", "dentistName", "planDiscount", "steps", "visits", "total", "status", "translations"]) {
    assert.ok(k in payload, k);
  }
  assert.equal((payload.options as { lines: unknown[] }[])[0].lines.length, 6, "the blank draft line is not saved");
  assert.equal(hasUndefined(payload), false);
  // Round trip: what is written reads back the same.
  const back = toPlanV2(payload);
  assert.deepEqual(back.options[0].lines.map((l) => l.id), demo().lines.map((l) => l.id));
  assert.deepEqual(back.options[0].lines[1].stepNames, ["Opening and cleaning", "Shaping", "Final filling"]);
  assert.equal(hasUndefined({ a: [1, { b: undefined }] }), true);
});

console.log(`plans v2: ${passed} passed`);
