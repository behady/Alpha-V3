/**
 * The Treatment Plan tab's new plan builder (dentist web part 7, tasks 3-4), and the diagnosis
 * chart showing done and planned work (task 4).
 *
 * 1. OLD PLANS ARE NOT AFFECTED: the functions that read, save, change the status of, print, make
 *    a PDF of, send and delete an old plan are pinned, byte for byte, to what they were on main
 *    before this part (sha256 of each function). Any edit fails here. Remove after part 8 ships.
 * 2. The tap/pick/close flow of the owner-approved prototype (rounds 3-5), run on the pure state
 *    functions the screen uses.
 * 3. Source pins: v2 docs go to the builder, old docs to the old list; the save writes planVersion 2
 *    plus the legacy copy; money only through lib/moneyApi (part 8 added the job buttons, tested in
 *    planActionsUi.test.mts); the chart shows planned work dashed.
 *
 *   npm run test:plan-builder-ui
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import {
  addRow,
  addTreatment,
  chooseOption,
  closeDropdown,
  currentOption,
  deleteTicked,
  dragTo,
  initState,
  markTooth,
  moveTickedToVisit,
  moveUpDown,
  pickService,
  myDentistFrom,
  parseNumberInput,
  printCopy,
  refreshDirty,
  serviceNeedsTeeth,
  setStatus,
  showAll,
  tapTooth,
  toggleTick,
  visibleLines,
  type BuilderCtx,
  type BuilderState,
  type ServiceLike,
} from "../src/components/patients/plan-v2/builderState";
import { blankLine, buildSchedule, filterChipText, legacyCopy, lineVisitIndexes, plannedLinesForChart, planWritePayload, splitPlanDocs, toPlanLine, type PlanLine, type PlanV2 } from "../src/lib/plansV2";
import { mergeTreatments, plannedFromPlanLines, pendingTreatments, resolveTreatments, type TreatmentStateId } from "../src/lib/toothTreatments";
import { MOTIONS, toothLayers, type Layer } from "../src/components/patients/plan-v2/toothLayers";
import { toothLabel } from "../src/lib/toothNumbering";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

/* ------------------------------------------------------------------ 1. old plans pinned */

const TAB = "src/components/patients/PatientTreatmentPlanTab.tsx";
const tab = src(TAB);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/*
 * The OLD-RECORDS PINS. Each function an old plan goes through when it is read, saved, has its
 * status changed, is printed, made into a PDF, sent on WhatsApp or deleted is hashed against what
 * it was on main before part 7. Only those functions — the AI flow, the editor's look and the rest
 * of the tab are free to change.
 *
 * These pins are meant to be REMOVED after part 8 ships (once old plans have been read through the
 * new builder's own tests for a while); until then, an edit to one of them needs the owner's yes.
 */
const OLD_PLAN_RULE = "Old-plan code changed — this needs the owner's sign-off (old records rule).";
const fn = (start: string, end = "\n  };\n") => {
  assert.equal(tab.split(start).length, 2, `${OLD_PLAN_RULE} (marker missing or doubled: ${start.trim()})`);
  const i = tab.indexOf(start);
  return tab.slice(i, tab.indexOf(end, i));
};
const OLD_PLAN_PINS: Array<[string, string, string, string?]> = [
  ["reading: normalizeVisits", "function normalizeVisits(", "16b7831ac1546cd59bff899d84ccb6d056eabaf0313ae0fa7c889b0541df541f", "\n}\n"],
  ["reading: the snapshot mapping", "        const visits = normalizeVisits(data);", "7c86522ffa7e81fc69aeab7aefbb8e2d01c785ff6a3e50557be8fce38e60b3e0", "      rows.sort((a, b) =>"],
  ["save", "  const handleSavePlan = ", "c9f86aeb33cc21c8de079334f4943055b0cba8868ce75aea4370ea1f1c740018"],
  ["delete", "  const handleDeletePlan = ", "4f01e5e0d6e917afa1126ed10a9cfdb9234b33e60e7580ccb42ecca80e05bdaf"],
  ["status", "  const handleSetStatus = ", "e3d401d1a22537653e7bed978c30597426228bd6bc6b2f3555312bf6993e1757"],
  ["print / PDF content", "  const buildPdfPayload = ", "df2f7e5ee02b84829eaed6613154f9d6e91e740b17b00caf1ae1340658a71b94"],
  ["print", "  const handlePrint = ", "ca92645852a95f6d7e7f003ef8d96479cec014d6aff2fa05142361b3ca126c34"],
  ["PDF", "  const handleDownloadPdf = ", "6f1e7180f65c56bf8b284d4fbb543ff13ec1ae2cb792bfc8ee0288bd6da906e5"],
  ["WhatsApp", "  const handleSendWhatsApp = ", "202c674d8e7df7de2f6f3abc6f6f4634ac616b04b221890c0a32e494f409121b"],
];
for (const [what, start, hash, end] of OLD_PLAN_PINS) {
  check(`old plans: ${what} is byte-identical to main`, () => {
    assert.equal(sha(fn(start, end)), hash, `${OLD_PLAN_RULE} [${what}]`);
  });
}

check("routing: an old doc (no planVersion) goes to the old list, a v2 doc to the builder", () => {
  const docs = [
    { id: "old1", data: { title: "Old", status: "accepted", steps: [], visits: [] } },
    { id: "new1", data: { planVersion: 2, title: "New", options: [] } },
    { id: "old2", data: { planVersion: "2", title: "Odd" } },
  ];
  const { v2, oldIds } = splitPlanDocs(docs);
  assert.deepEqual(v2.map((d) => d.id), ["new1"]);
  assert.deepEqual([...oldIds], ["old1", "old2"]);
  assert.ok(tab.includes("splitPlanDocs("), "the tab splits the snapshot");
  assert.ok(tab.includes("oldPlans.map((plan) => {"), "the old list shows old plans only");
  assert.ok(tab.includes("<PlanBuilder"), "v2 plans open in the builder");
  assert.ok(/onClick=\{\(\) => setNewPlanSignal\(/.test(tab), "'New plan' starts a v2 plan");
});

/* ------------------------------------------------------------------ 2. the tap flow */

const services: ServiceLike[] = [
  { id: "scale", name: "Scaling and polishing", price: 600, pricingMode: "flat", category: "prevention" },
  { id: "comp", name: "Composite filling", price: 900, pricingMode: "per_tooth", category: "restorative" },
  { id: "rct", name: "Root canal", price: 2400, pricingMode: "per_tooth", visits: 3, waitDays: 7, durationMinutes: 45, category: "endo" },
  { id: "crown", name: "Zirconia crown", price: 4500, pricingMode: "per_tooth", visits: 2, category: "crowns" },
  { id: "imp", name: "Implant placement", price: 12000, pricingMode: "per_tooth", waitDays: 90, category: "implants" },
  { id: "icr", name: "Implant crown", price: 6000, pricingMode: "per_tooth", visits: 2, category: "crowns" },
];
const ctx = (lang: "en" | "ar" = "en"): BuilderCtx => ({
  lang,
  services,
  listForPayer: () => "",
  toothLabel: (n) => toothLabel(n, "palmer"),
});
const L = (id: string, svc: string, teeth: number[], o: Partial<PlanLine> = {}): PlanLine => {
  const s = services.find((x) => x.id === svc)!;
  return blankLine({ id, serviceId: s.id, serviceName: s.name, teeth, pricingMode: (s.pricingMode as PlanLine["pricingMode"]) || "per_tooth", unitPrice: s.price || 0, ...o });
};
const demoPlan = (): PlanV2 => ({
  planVersion: 2,
  title: "Implant for the missing tooth",
  planStatus: "draft",
  options: [
    {
      id: "A",
      letter: "A",
      name: "Implant",
      lines: [
        L("scaling", "scale", []),
        L("rct", "rct", [16], { visits: 3, waitDays: 7 }),
        L("crown", "crown", [16], { visits: 2 }),
        L("implant", "imp", [46], { waitDays: 90 }),
        L("icrown", "icr", [46], { visits: 2 }),
        L("fill", "comp", [36, 37], { perVisit: 2 }),
      ],
    },
  ],
  chosenOptionId: "",
  dentistId: "ali",
  dentistName: "Ali",
  planDiscount: { value: 0, mode: "pct" },
});
const names = (s: BuilderState) => {
  const v = visibleLines(s);
  return [...(v.draft ? [v.draft] : []), ...v.lines].map((l) => `${l.serviceName || "(new)"} ${l.teeth.join(" ")}`.trim());
};
const svc = (id: string) => services.find((x) => x.id === id)!;

check("tap UR6: only UR6 lines, nothing opens; Add makes a line on UR6 with its list SHUT; chip 'Only UR6 · 2 lines' (t5, owner 2026-12-12)", () => {
  let s = initState(demoPlan());
  s = tapTooth(s, 16, ctx());
  assert.equal(s.draftId, null, "a tap makes no line");
  assert.equal(s.dd, null, "a tap opens no list");
  s = addRow(s);
  const v = visibleLines(s);
  assert.ok(v.draft && v.draft.teeth.join() === "16");
  assert.deepEqual(v.lines.map((l) => l.id), ["rct", "crown"]);
  assert.equal(s.dd, null, "the new line's list opens only when clicked");
  assert.equal(filterChipText(s.ft.map((t) => toothLabel(t, "palmer")), v.lines.length, "en"), "Only UR6 · 2 lines");
  assert.equal(filterChipText(s.ft.map((t) => toothLabel(t, "palmer")), v.lines.length, "ar"), "UR6 بس · سطرين");
});

check("add UR7, pick a filling: the line drops to the END with 'treatment 7 of 7' (t5)", () => {
  let s = addRow(tapTooth(initState(demoPlan()), 16, ctx()));
  s = tapTooth(s, 17, ctx());
  assert.deepEqual(visibleLines(s).draft!.teeth, [17, 16], "chart order");
  const draftId = s.draftId!;
  s = pickService(s, draftId, svc("comp"), ctx());
  assert.equal(s.draftId, null);
  const lines = currentOption(s).lines;
  assert.equal(lines[lines.length - 1].id, draftId, "at the end of the plan");
  assert.equal(lines[lines.length - 1].visits, 2, "two teeth, one a visit");
  assert.equal(lines[lines.length - 1].unitPrice, 900, "price from the list");
  assert.equal(s.toast, "Composite filling UR7 UR6 added as treatment 7 of 7");
  assert.deepEqual(s.ft, [17, 16], "the filter stays");
  s = showAll(s);
  assert.deepEqual(s.ft, []);
  assert.equal(names(s)[names(s).length - 1], "Composite filling 17 16");
});

check("tap a tooth and close without picking: a view only; tap again clears (t5)", () => {
  let s = addRow(tapTooth(initState(demoPlan()), 46, ctx()));
  s = closeDropdown(s, ctx());
  assert.equal(s.draftId, null);
  assert.deepEqual(visibleLines(s).lines.map((l) => l.id), ["implant", "icrown"]);
  assert.equal(currentOption(s).lines.length, 6, "the empty line is gone");
  s = tapTooth(s, 46, ctx());
  assert.deepEqual(s.ft, []);
  assert.equal(visibleLines(s).lines.length, 6);
});

check("a whole-mouth treatment picked from a tooth clears the filter so the line stays in sight (t5)", () => {
  let s = addRow(tapTooth(initState(demoPlan()), 21, ctx()));
  s = pickService(s, s.draftId!, svc("scale"), ctx());
  assert.deepEqual(s.ft, []);
  const last = currentOption(s).lines[currentOption(s).lines.length - 1];
  assert.equal(last.serviceName, "Scaling and polishing");
  assert.deepEqual(last.teeth, []);
});

check("a line that needs teeth waits on top until a tooth is tapped, then goes down (t5)", () => {
  let s = addRow(initState(demoPlan()));
  const id = s.draftId!;
  s = pickService(s, id, svc("rct"), ctx());
  assert.equal(s.draftId, id, "still waiting");
  assert.deepEqual(s.dd, { lineId: id, col: "th" });
  assert.equal(visibleLines(s).draft!.visits, 3, "visits from the price list");
  assert.equal(visibleLines(s).draft!.waitDays, 7);
  assert.equal(visibleLines(s).draft!.minutes, 45);
  s = tapTooth(s, 25, ctx());
  assert.deepEqual(visibleLines(s).draft!.teeth, [25]);
  s = closeDropdown(s, ctx());
  const lines = currentOption(s).lines;
  assert.equal(lines[lines.length - 1].id, id);
  assert.match(String(s.toast), /Root canal UL5 added as treatment 7 of 7/);
});

check("with the teeth list open on a plan line, a tap edits that line (t2)", () => {
  let s = initState(demoPlan());
  s = { ...s, dd: { lineId: "fill", col: "th" } };
  s = tapTooth(s, 35, ctx());
  const fill = currentOption(s).lines.find((l) => l.id === "fill")!;
  assert.deepEqual(fill.teeth, [35, 36, 37].sort((a, b) => a - b));
  assert.equal(fill.visits, 2, "three fillings two a visit = 2 visits");
  assert.deepEqual(s.ft, [], "no filter");
});

check("ticks: delete, move to visit; arrows move over what is on screen; choose → Active", () => {
  let s = initState(demoPlan());
  s = toggleTick(s, "fill");
  s = moveTickedToVisit(s, 0);
  assert.deepEqual(lineVisitIndexes(buildSchedule(currentOption(s))).get("fill"), [0]);
  s = toggleTick(s, "scaling");
  s = deleteTicked(s);
  assert.equal(currentOption(s).lines.some((l) => l.id === "scaling"), false);
  s = tapTooth(s, 16, ctx());
  s = closeDropdown(s, ctx());
  s = moveUpDown(s, "crown", -1);
  assert.deepEqual(visibleLines(s).lines.map((l) => l.id), ["crown", "rct"]);
  s = chooseOption(s, "A", "en");
  assert.equal(s.plan.planStatus, "active");
  assert.equal(s.plan.chosenOptionId, "A");
  assert.equal(s.dirty, true);
});

/* ------------------------------------------------------------------ 3. chart + source pins */

check("chart: the open plan's lines are planned (dashed) work and never repaint a tooth", () => {
  const lines = demoPlan().options[0].lines;
  const planned = plannedFromPlanLines(lines, (id) => services.find((x) => x.id === id)?.category, () => undefined);
  assert.equal(planned["16"].length, 2);
  assert.ok(planned["16"].every((t) => t.status === "Planned" && t.source === "plan"));
  assert.equal(planned["36"][0].state, "filled");
  assert.equal(resolveTreatments(planned["16"]).form, null, "planned work never repaints");
  const done = { "16": [{ state: "root_canal" as const, noteId: "n1", procedure: "RCT", status: "Completed" as const, date: "2026-01-01" }] };
  const both = mergeTreatments(done, planned);
  assert.equal(both["16"].length, 3);
  assert.equal(resolveTreatments(both["16"]).mark?.noteId, "n1");
  assert.equal(pendingTreatments(both["16"]).length, 2);
  assert.equal(done["16"].length, 1, "inputs are not changed");
  const chart = src("src/components/TeethChart.tsx");
  assert.ok(chart.includes("hasPlannedWork={pending.some((t) => t.source === \"plan\")}"));
  assert.ok(chart.includes("hasPendingTreatment={pending.some((t) => t.source !== \"plan\")}"), "other charts are unchanged");
  assert.ok(src("src/components/teeth/ToothSVG.tsx").includes("border-dashed"));
});

/*
 * The animated teeth move the way the Dentist app's chart language draws ongoing work (owner-approved
 * board, 2026-12), with CSS keyframes, not the old SMIL opacity loops.
 */
const tt = (state: TreatmentStateId, status: "Planned" | "Ongoing" | "Completed") => ({ state, noteId: `n-${state}`, procedure: state, status, date: "2026-01-01" });
const motionsOf = (layers: Layer[]) => layers.flatMap((l) => l.motion ?? []);

check("animated teeth: each ongoing procedure gets its own motion; done and planned never move", () => {
  for (const fdi of [16, 11, 23, 45, 37]) {
    // Root canal: the file works the canal (with its flutes and handle) while the canal fills from the tip.
    const rct = toothLayers([tt("root_canal", "Ongoing")], false, fdi);
    assert.equal(rct.filter((l) => l.motion?.includes("file")).length, 3, `file, flutes, handle on ${fdi}`);
    assert.ok(rct.filter((l) => l.motion?.includes("file")).every((l) => l.when === "moving"), "the tool hides when motion is off");
    assert.equal(rct.filter((l) => l.motion?.includes("fillup")).length, 1);
    // Filling: the curing light blinks over a white cavity.
    const fill = toothLayers([tt("filled", "Ongoing")], false, fdi);
    assert.deepEqual(motionsOf(fill), ["cure"]);
    // Crown: the cap settles onto the prepared stump.
    const crown = toothLayers([tt("crowned", "Ongoing")], false, fdi);
    assert.deepEqual(motionsOf(crown), ["settle"]);
    assert.equal(crown.find((l) => l.motion?.includes("settle"))!.fo, 0.85);
    // Extraction: the tooth lifts out with everything on it; the gum line stays.
    const ext = toothLayers([tt("extracted", "Ongoing"), tt("filled", "Completed")], true, fdi);
    const lifting = ext.filter((l) => l.motion?.[0] === "lift");
    assert.equal(lifting.length, 2, "the tooth and its filling lift");
    assert.equal(ext[0].motion, undefined, "the pick frame never lifts");
    assert.ok(!ext.some((l) => l.dash === "6 6"), "no planned cross while it is coming out");
    // Gum treatment flows; a veneer breathes; other work under way breathes.
    assert.deepEqual(motionsOf(toothLayers([tt("perio", "Ongoing")], false, fdi)), ["gumflow"]);
    assert.deepEqual(motionsOf(toothLayers([tt("veneered", "Ongoing")], false, fdi)), ["breathe", "breathe"]);
    assert.deepEqual(motionsOf(toothLayers([tt("treated", "Ongoing")], false, fdi)), ["breathe"]);
    // Every ongoing drawing carries the still "in progress" dot for when motion is off.
    for (const s of ["root_canal", "filled", "crowned", "extracted", "perio", "veneered", "treated", "implant"] as const) {
      const ls = toothLayers([tt(s, "Ongoing")], false, fdi);
      assert.equal(ls.filter((l) => l.when === "still").length, 1, `${s} dot on ${fdi}`);
    }
    // Done and planned stand still, and planned work is dashed.
    for (const s of ["root_canal", "filled", "crowned", "extracted", "perio", "veneered", "treated", "implant"] as const) {
      assert.deepEqual(motionsOf(toothLayers([tt(s, "Completed")], false, fdi)), [], `${s} done`);
      const p = toothLayers([tt(s, "Planned")], false, fdi);
      assert.deepEqual(motionsOf(p), [], `${s} planned`);
      assert.ok(!p.some((l) => l.when), `${s} planned has no dot`);
      if (s !== "extracted") assert.ok(p.some((l) => l.dash), `${s} planned is dashed`);
    }
  }
  // Implant in a gap: the threads turn while the ring fills where the crown will go…
  const gap = toothLayers([tt("extracted", "Completed"), tt("implant", "Ongoing")], false, 36);
  assert.deepEqual(motionsOf(gap), ["threads", "heal"]);
  // …and once its crown is under way, the crown settles instead of the ring.
  const gapCrown = toothLayers([tt("extracted", "Completed"), tt("implant", "Ongoing"), tt("crowned", "Ongoing")], false, 36);
  assert.deepEqual(motionsOf(gapCrown), ["threads", "settle"]);
  // A done root canal is sealed; a done crown has its gloss; a done implant its abutment.
  assert.equal(toothLayers([tt("root_canal", "Completed")], false, 16).filter((l) => l.fill === "var(--tc-seal)").length, 1);
  assert.equal(toothLayers([tt("implant", "Completed")], false, 16).filter((l) => l.fill === "var(--tc-metal)").length, 1);
});

check("animated teeth: CSS keyframes for every motion, none under reduced motion, no SMIL left", () => {
  const sheet = src("src/components/patients/plan-v2/AnimatedTeeth.module.css");
  const view = src("src/components/patients/plan-v2/AnimatedTeeth.tsx");
  for (const m of MOTIONS) assert.ok(new RegExp(`\\.${m}\\s*[,{]`).test(sheet), `.${m} class`);
  for (const k of ["file", "fillup", "cure", "settle", "lift", "flow", "heal", "breathe"]) assert.ok(sheet.includes(`@keyframes ${k} {`), `@keyframes ${k}`);
  assert.ok(sheet.includes("transform-box: fill-box;"));
  assert.ok(/@media \(prefers-reduced-motion: reduce\) \{\s*\.chart \* \{\s*animation: none !important;/.test(sheet), "no motion at all when the reader asks");
  assert.ok(/\.still \{\s*display: none;/.test(sheet) && /\.moving \{\s*display: none;/.test(sheet), "tools hide and the dot shows when motion is off");
  assert.ok(!view.includes("<animate") && !view.includes("MOTION["), "no SMIL loops");
  assert.ok(view.includes("toothLayers(x.list, on, fdi).map(drawLayer)"));
});

const dir = "src/components/patients/plan-v2";
const files = readdirSync(new URL(`../${dir}`, import.meta.url)).filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
const all = files.map((f) => src(`${dir}/${f}`)).join("\n");

check("the builder's files exist", () => {
  for (const f of ["PlanBuilder.tsx", "PlansRow.tsx", "OptionsRow.tsx", "PlanSheet.tsx", "PlanChart.tsx", "PlanSummary.tsx", "LinePicker.tsx", "builderState.ts"]) {
    assert.ok(files.includes(f), f);
  }
});

check("save: v2 payload with the legacy copy, on the plans collection, never undefined", () => {
  const b = src(`${dir}/PlanBuilder.tsx`);
  assert.ok(b.includes("planWritePayload("), "uses the payload builder (planVersion 2 + legacy copy)");
  assert.ok(b.includes('getClinicCollection("treatment_plans")') && b.includes('getClinicDoc("treatment_plans"'));
  assert.ok(b.includes("hasUndefined("), "refuses to send undefined");
  assert.ok(!/:\s*undefined[,\s}]/.test(b), "no undefined literal in a write");
  assert.ok(b.includes("onDelete("), "delete goes through the tab's recycle-bin delete");
});

/*
 * Part 7 moved no money at all and this check refused every money word. Part 8 (deliberately, owner
 * 2026-12-09) adds Start / Charge / Complete / Bill / Cancel — so the check is now: money moves ONLY
 * through lib/moneyApi (the clinical procedures route, which charges a job once, and the ledger
 * route), never by a direct write or a hand-built request from the builder.
 */
check("money only through lib/moneyApi: no note or ledger written directly, no route called by URL", () => {
  for (const word of ["/api/clinical/procedures", "/api/finance/ledger"]) {
    assert.ok(!all.includes(word), `plan-v2 must not call ${word} itself`);
  }
  assert.ok(!/(addDoc|setDoc|updateDoc|deleteDoc|writeBatch)\(\s*getClinic(Collection|Doc)\("(clinical_notes|ledger)"/.test(all), "no clinical note or ledger row written from the browser");
  assert.ok(!/addDoc\(getClinicCollection\("clinical_notes"\)/.test(all), "no clinical note is created");
  const b = src(`${dir}/PlanBuilder.tsx`);
  for (const fn of ["chargePlanJob(", "continuePlanJob(", "setPlanJobStatus(", "cancelPlanJob(", "createPayment("]) assert.ok(b.includes(fn), fn);
});

check("look: yellow is a fill only; the filter chip is the yellow pill", () => {
  assert.ok(!/text-accent(?![-\w])/.test(all), "never yellow text");
  const sheet = src(`${dir}/PlanSheet.tsx`);
  assert.ok(sheet.includes("filterChipText("));
  assert.ok(/bg-accent[^"]*text-ink-on-accent|text-ink-on-accent[^"]*bg-accent/.test(sheet), "yellow pill with dark ink");
});

check("print / PDF / WhatsApp use the option on screen; the saved copy stays the chosen option", () => {
  const p = demoPlan();
  const b = { id: "B", letter: "B", name: "Bridge", lines: [L("br", "crown", [45, 46, 47], { visits: 2 })] };
  const two: PlanV2 = { ...p, options: [p.options[0], b], chosenOptionId: "A", planStatus: "active" };
  const svcs: ServiceLike[] = services.map((x) => (x.id === "crown" ? { ...x, nameAr: "تاج زركون" } : x));
  // Viewing the saved option: nothing to override, the stored plan prints as it is.
  assert.equal(printCopy(two, "A", svcs, "accepted"), null);
  const c = printCopy(two, "B", svcs, "accepted")!;
  assert.deepEqual(c.steps.map((x) => x.id), ["br"]);
  assert.equal(c.total, 13500);
  assert.equal(c.visits.length, 1);
  // Its own translations (from the price list), so a cached AI translation of option A never lands on B.
  assert.equal(c.translations.ar.visits[0].steps[0].serviceName, "تاج زركون");
  assert.equal(c.translations.en.visits[0].steps[0].serviceName, "Zirconia crown");
  assert.equal(c.translations.ar.title, two.title);
  // The saved legacy copy is still option A.
  assert.equal(planWritePayload(two).total, legacyCopy(two).total);
  assert.deepEqual((planWritePayload(two).steps as { id: string }[]).map((x) => x.id), p.options[0].lines.map((l) => l.id));
  const builder = src(`${dir}/PlanBuilder.tsx`);
  assert.ok(builder.includes("printCopy(st.plan, option.id, services,"), "built from the viewed option when pressed");
  assert.ok(tab.includes("const withViewed = (p: TreatmentPlan, over?: PrintCopy | null): TreatmentPlan =>"), "the tab prints the viewed option");
});

check("a plan cannot turn Active while the option to be used has no treatments", () => {
  const empty: PlanV2 = { ...demoPlan(), options: [{ id: "A", letter: "A", name: "", lines: [] }] };
  let s = initState(empty);
  s = setStatus(s, "active", "en");
  assert.equal(s.plan.planStatus, "draft");
  assert.equal(s.toast, "Add at least one treatment first.");
  assert.equal(s.toastTone, "error");
  assert.equal(setStatus(initState(empty), "active", "ar").toast, "ضيف علاج واحد على الأقل الأول.");
  s = chooseOption(s, "A", "en");
  assert.equal(s.plan.planStatus, "draft", "choosing an empty option is refused too");
  assert.equal(s.plan.chosenOptionId, "");
  // With treatments it works; Finished and Draft are always allowed.
  const ok = setStatus(initState(demoPlan()), "active", "en");
  assert.equal(ok.plan.planStatus, "active");
  assert.equal(setStatus(initState(empty), "finished", "en").plan.planStatus, "finished");
  // An empty chosen option with another option full: the full one is used, so Active is fine.
  const mixed: PlanV2 = { ...demoPlan(), options: [{ id: "E", letter: "A", name: "", lines: [] }, demoPlan().options[0]], chosenOptionId: "E" };
  assert.equal(setStatus(initState(mixed), "active", "en").plan.planStatus, "active");
  assert.ok(src(`${dir}/PlanBuilder.tsx`).includes("setStatus(s, e.target.value as PlanStatusV2, lang)"));
});

check("nit a: a new plan takes the signed-in dentist once the staff list loads; else 'Pick a dentist'", () => {
  const staff = [
    { id: "st1", uid: "u1", name: "Dr Ali", role: "Dentist" },
    { id: "st2", uid: "u2", name: "Mona", role: "Receptionist" },
  ];
  assert.deepEqual(myDentistFrom(staff, "u1"), { id: "st1", name: "Dr Ali" });
  assert.deepEqual(myDentistFrom(staff, "u2"), { id: "", name: "" }, "reception is not the plan's dentist");
  assert.deepEqual(myDentistFrom([], "u1"), { id: "", name: "" });
  const b = src(`${dir}/PlanBuilder.tsx`);
  assert.ok(b.includes('"Pick a dentist"') && b.includes('"اختار دكتور"'));
  assert.ok(b.includes("myDentistFrom(staff, user?.uid)"));
});

check("nit b: minutes 0 stays 0 after a reload; blank or broken is 30", () => {
  const back = (m: unknown) => toPlanLine({ id: "x", serviceName: "X", minutes: m }).minutes;
  assert.equal(back(0), 0);
  assert.equal(back(45), 45);
  assert.equal(back(undefined), 30);
  assert.equal(back(null), 30);
  assert.equal(back(""), 30);
  assert.equal(back("abc"), 30);
  assert.equal(back(-5), 30);
  assert.equal(back("20"), 20);
});

check("nit c: price and discount accept Arabic digits and a decimal point; parsed when the box is left", () => {
  assert.equal(parseNumberInput("١٢٣٤٫٥"), 1234.5);
  assert.equal(parseNumberInput("۲۵۰"), 250);
  assert.equal(parseNumberInput("12.5"), 12.5);
  assert.equal(parseNumberInput("12,5"), 12.5);
  assert.equal(parseNumberInput("12."), 12);
  assert.equal(parseNumberInput(" 1 000 "), 1000);
  assert.equal(parseNumberInput(""), null);
  assert.equal(parseNumberInput("abc"), null);
  assert.equal(parseNumberInput("1.2.3"), 1.2);
  const sheet = src(`${dir}/PlanSheet.tsx`);
  assert.ok(sheet.includes("function NumberCell(") && sheet.includes("onBlur={") && sheet.includes("parseNumberInput("));
  assert.ok(!sheet.includes("digits(e.target.value)"), "no box drops a typed point any more");
});

check("nit d: closing an empty tooth draft does not leave the plan 'unsaved'", () => {
  let s = initState(demoPlan());
  s = refreshDirty(closeDropdown(tapTooth(s, 16, ctx()), ctx()));
  assert.equal(s.dirty, false);
  s = refreshDirty(showAll(refreshDirty(tapTooth(s, 26, ctx()))));
  assert.equal(s.dirty, false);
  s = refreshDirty(moveUpDown(s, "crown", -1));
  assert.equal(s.dirty, true, "a real change is still unsaved");
  s = refreshDirty(moveUpDown(s, "crown", 1));
  assert.equal(s.dirty, false, "and undoing it is clean again");
  assert.ok(src(`${dir}/PlanBuilder.tsx`).includes("refreshDirty(fn(s))"));
});

check("nit e: after a delete or a move, a 'same visit' link that lost its line above is dropped", () => {
  const plan3 = (): PlanV2 => ({
    ...demoPlan(),
    options: [{ id: "A", letter: "A", name: "", lines: [L("a", "comp", [11]), L("b", "comp", [21]), L("c", "comp", [31], { joinPrev: true }), L("d", "comp", [41], { joinPrev: true, joinStep: 0 })] }],
  });
  const joins = (s: BuilderState) => currentOption(s).lines.map((l) => `${l.id}${l.joinPrev ? "+" : ""}`).join(" ");
  // Delete b: c's line above is now a — the link is dropped, not re-attached to a.
  let s = deleteTicked(toggleTick(initState(plan3()), "b"));
  assert.equal(joins(s), "a c d+");
  // Move c up above b: c now sits under a, so its link goes; d is now under b, so its link goes too.
  s = moveUpDown(initState(plan3()), "c", -1);
  assert.equal(joins(s), "a c b d");
  // Drag a to the end: b, c, d keep their neighbours except b (now first) — c and d keep theirs.
  s = dragTo(initState(plan3()), "a", "d");
  assert.equal(joins(s), "b c+ d+ a");
  // Delete d: nothing else lost its line above.
  s = deleteTicked(toggleTick(initState(plan3()), "d"));
  assert.equal(joins(s), "a b c+");
});

check("nit f + g: discarding an unsaved new plan brings the empty message back; 'Other plans' heading", () => {
  assert.ok(tab.includes("onDiscardNew={() => setNewPlanSignal(0)}"));
  assert.ok(src(`${dir}/PlanBuilder.tsx`).includes("onDiscardNew();"));
  assert.ok(tab.includes('{ar ? "خطط تانية" : "Other plans"}'));
  assert.ok(!tab.includes("Earlier plans"));
});

/* ------------------------------------------------------------------ 4. diagnosis chart */

check("diagnosis chart: planned work comes only from Active new plans (old plans, drafts, finished stay off)", () => {
  const line = (id: string, teeth: number[]) => blankLine({ id, serviceId: "rct", serviceName: "Root canal", teeth, visits: 1 });
  const v2 = (status: string, teeth: number[]) => ({
    planVersion: 2,
    title: "P",
    planStatus: status,
    chosenOptionId: "",
    options: [{ id: "o1", letter: "A", name: "A", lines: [line(`l${teeth[0]}`, teeth)] }],
  });
  const lines = plannedLinesForChart([
    { id: "a", data: v2("active", [16]) },
    { id: "b", data: v2("draft", [26]) },
    { id: "c", data: v2("finished", [36]) },
    { id: "d", data: { title: "old plan", steps: [{ tooth: "46", procedure: "Crown" }] } },
  ]);
  assert.deepEqual(lines.map((l) => l.teeth[0]), [16]);
  assert.deepEqual(plannedLinesForChart([]), []);
});

check("diagnosis chart: shows done and planned work, a 'Diagnosis only' switch hides it, writes untouched", () => {
  const page = src("src/app/(dashboard)/patients/[id]/diagnosis/page.tsx");
  // The diagnosis writes (teethData on the patient) are byte-identical to main.
  const i = page.indexOf("  const teethData: Record<string, ToothData> = useMemo(() => {");
  const j = page.indexOf("  const handleExportPdf = async () => {", i);
  assert.ok(i >= 0 && j > i, "write-path markers");
  assert.equal(sha(page.slice(i, j)), "740fff97930d1b645d858063ef302d754e073b72e59cce1f8a2ad2fcd475dd1a");
  assert.ok(page.includes("treatmentsByTooth("), "done work from the clinical notes");
  assert.ok(page.includes("plannedLinesForChart("), "planned work from Active new plans");
  assert.ok(page.includes('getClinicCollection("treatment_plans")'));
  assert.ok(page.includes("treatments={diagnosisOnly ? NO_TREATMENTS : chartTreatments}"));
  assert.ok(page.includes('"Diagnosis only"') && page.includes('"التشخيص بس"'));
  assert.ok(page.includes("useState(false)"), "the switch starts off: everything is shown");
  // Read only: the page adds no writes of its own.
  assert.equal((page.match(/updateDoc\(/g) || []).length, 1);
  assert.ok(!/addDoc|setDoc|deleteDoc/.test(page));
});

/* ------------------------------------------------------------------ 5. phone / tablet sheet (owner, 2026-12-11) */

check("narrow: a tooth tap only MARKS it — no waiting line, no list open; tapping again unmarks", () => {
  let s = initState(demoPlan());
  const before = currentOption(s).lines.length;
  s = refreshDirty(markTooth(s, 16, ctx()));
  assert.deepEqual(s.ft, [16]);
  assert.equal(s.draftId, null, "no line waits");
  assert.equal(s.dd, null, "no list opens");
  assert.equal(currentOption(s).lines.length, before, "no line is made");
  assert.equal(s.dirty, false, "marking is not a change to the plan");
  // It filters the sheet as a laptop tap does.
  assert.deepEqual(visibleLines(s).lines.map((l) => l.id), ["rct", "crown"]);
  s = markTooth(s, 14, ctx());
  assert.deepEqual(s.ft, [16, 14], "chart order");
  s = markTooth(markTooth(s, 16, ctx()), 14, ctx());
  assert.deepEqual(s.ft, []);
  assert.equal(currentOption(s).lines.length, before);
  // A laptop tap only marks too (owner, 2026-12-12): no line, no list.
  const wide = tapTooth(initState(demoPlan()), 16, ctx());
  assert.ok(!wide.draftId && wide.dd === null);
  assert.deepEqual(wide.ft, [16]);
});

check("narrow: a waiting empty line left by a wider sheet goes on the next tap; an open teeth list still edits its line", () => {
  let s = addRow(tapTooth(initState(demoPlan()), 26, ctx()));
  assert.ok(s.draftId);
  s = refreshDirty(markTooth(s, 26, ctx()));
  assert.equal(s.draftId, null);
  assert.equal(currentOption(s).lines.length, demoPlan().options[0].lines.length);
  assert.equal(s.dirty, false);
  s = { ...initState(demoPlan()), dd: { lineId: "fill", col: "th" } };
  s = markTooth(s, 38, ctx());
  assert.deepEqual(currentOption(s).lines.find((l) => l.id === "fill")!.teeth, [36, 37, 38]);
  assert.deepEqual(s.ft, []);
});

check("narrow Add screen: one treatment on the marked teeth, at the end, with the toast; the marks clear", () => {
  const comp = services.find((x) => x.id === "comp")!;
  let s = markTooth(markTooth(initState(demoPlan()), 15, ctx()), 14, ctx());
  s = refreshDirty(addTreatment(s, comp, s.ft, ctx(), "new1"));
  const lines = currentOption(s).lines;
  const added = lines[lines.length - 1];
  assert.equal(added.id, "new1");
  assert.deepEqual(added.teeth, [15, 14]);
  assert.equal(added.serviceId, "comp");
  assert.equal(added.unitPrice, 900, "the price list's price, as the sheet's own pick");
  assert.equal(s.toast, "Composite filling UR5 UR4 added as treatment 7 of 7");
  assert.deepEqual(s.ft, [], "the next tap starts fresh");
  assert.equal(s.draftId, null);
  assert.equal(s.dd, null);
  assert.equal(s.dirty, true);
  // The same line as the laptop's tap → pick (price, visits, wait).
  let w = tapTooth(addRow(tapTooth(initState(demoPlan()), 15, ctx())), 14, ctx());
  w = pickService(w, w.draftId!, comp, ctx());
  const wl = currentOption(w).lines[currentOption(w).lines.length - 1];
  const { id: _a, ...a } = added;
  const { id: _b, ...b } = wl;
  void _a;
  void _b;
  assert.deepEqual(a, b);
  // A whole-mouth treatment picked with teeth marked keeps no teeth (as on a laptop).
  const scale = services.find((x) => x.id === "scale")!;
  const m = addTreatment(markTooth(initState(demoPlan()), 16, ctx()), scale, [16], ctx());
  assert.deepEqual(currentOption(m).lines.at(-1)!.teeth, []);
  // A per-tooth treatment with no teeth is never added half-made (the screen asks for teeth first).
  const none = addTreatment(initState(demoPlan()), comp, [], ctx());
  assert.equal(currentOption(none).lines.length, demoPlan().options[0].lines.length);
  assert.equal(serviceNeedsTeeth(comp), true);
  assert.equal(serviceNeedsTeeth(scale), false);
  assert.equal(serviceNeedsTeeth({ id: "x", name: "X" }), true, "no pricing mode = per tooth");
});

check("narrow screen wiring: the chart tap marks only on a narrow sheet; Add opens the Add screen; desktop keeps its tap", () => {
  const b = src(`${dir}/PlanBuilder.tsx`);
  const sheet = src(`${dir}/PlanSheet.tsx`);
  const css = src(`${dir}/PlanSheet.module.css`);
  const picker = src(`${dir}/AddPicker.tsx`);
  assert.ok(b.includes("onTap={(t) => act((s) => (narrow ? markTooth(s, t, ctx) : tapTooth(s, t, ctx)))}"));
  assert.ok(b.includes('onFit={(f) => setNarrow(f === "narrow")}'));
  assert.ok(b.includes("act((s) => addTreatment(s, svc, teeth, ctx, id));"));
  assert.ok(sheet.includes("const add = () => (narrow && onNarrowAdd ? onNarrowAdd() : act(addRow));"), "a laptop's Add makes the waiting row");
  assert.ok(sheet.includes("const shut = narrow && !isDraft && openCard !== line.id;"), "cards closed on a narrow sheet only");
  assert.ok(css.includes(".narrow .shut .fields") && css.includes(".sum,\n.fold {\n  display: none;"), "summary and fold never show on wide / mid");
  assert.ok(picker.includes("serviceNeedsTeeth(s) && marked.length === 0"), "Which teeth? only when needed and none marked");
  assert.ok(picker.includes("treatmentOptions(services, ctx, \"\", currencyLabel)") && sheet.includes("treatmentOptions(services, ctx, line.payerId, currencyLabel, line.serviceId)"), "the same rows as the sheet");
  assert.ok(/z-\[2\d\d\]/.test(picker), "above the tap-outside layer (z-40) and the cell lists (z-60)");
});


check("chart: a service with no type on the price list is read by its name, so started work shows as ongoing", () => {
  const b = readFileSync(new URL("../src/components/patients/plan-v2/PlanBuilder.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(b.includes("const guess = suggestCategory(String(s.name || \"\"));"));
  assert.ok(b.includes("return guess && guess !== \"other\" ? guess : undefined;"), "a name that names nothing stays off the chart");
  assert.ok(b.includes("const categoryById = new Map(allServices.map((s) => [String(s.id), typeOf(s)]));"), "every service, not only the open list");
});
console.log(`plan builder ui: ${passed} passed`);
