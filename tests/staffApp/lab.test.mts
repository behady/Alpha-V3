/**
 * The phone's lab work: the card on the procedure note, the lab order, an opened case, the bridge
 * card, and the chips and tags that say where a case is. The requests are the website's own
 * (`POST /api/lab/cases`), so this also holds the phone to what that route accepts from a dentist.
 * Run: npx tsx tests/staffApp/lab.test.mts
 */
import assert from "node:assert/strict";

import { pickLabEditableFields, stripDeskOnlyFields } from "../../src/lib/labCaseRules";
import { toLabCase, type LabCase } from "../../src/lib/labCases";
import {
  bridgeView,
  caseBanner,
  changeBody,
  chipsByNote,
  fileCases,
  isLabService,
  labCardView,
  labErrorText,
  labFromCase,
  myCases,
  myCasesHint,
  newLab,
  orderBody,
  orderReady,
  setKind,
  stageOf,
  tapBridgeTooth,
  flipPontic,
  todayLabTag,
  updateBody,
  type LabCtx,
} from "../../apps/staff/src/logic/lab";

const ctx: LabCtx = { numbering: "fdi", lang: "en", today: "2026-12-16" };
const ar: LabCtx = { ...ctx, lang: "ar" };
const mk = (id: string, over: Record<string, unknown>): LabCase =>
  toLabCase(id, { code: `MAD-00${id.slice(-2)}`, codeNumber: Number(id.slice(-2)), workType: "zirconia", teeth: [26], status: "requested", patientId: "pt-1", doctorId: "st-ali", ...over });

// --- which treatments go to a lab ----------------------------------------------------------------
assert.equal(isLabService("Zirconia crown"), true);
assert.equal(isLabService("Crown impression"), true);
assert.equal(isLabService("Crown cementation"), false, "fitting is not a new lab order");
assert.equal(isLabService("Composite filling"), false);
assert.equal(isLabService("طبعة تاج زيركون"), true);

// --- the stages the phone speaks of --------------------------------------------------------------
assert.equal(stageOf(mk("c01", {})), "requested");
assert.equal(stageOf(mk("c02", { status: "draft" })), "requested");
assert.equal(stageOf(mk("c03", { status: "at_lab" })), "at");
assert.equal(stageOf(mk("c04", { status: "returned_to_lab" })), "at");
assert.equal(stageOf(mk("c05", { status: "tryin_back" })), "back");
assert.equal(stageOf(mk("c06", { status: "back" })), "back");
assert.equal(stageOf(mk("c07", { status: "fitted" })), "fitted");
assert.equal(stageOf(mk("c08", { status: "cancelled" })), "cancelled");

// --- the banner of an opened case ----------------------------------------------------------------
const waiting = caseBanner(mk("c01", {}), ctx);
assert.equal(waiting.code, "MAD-0001");
assert.equal(waiting.state, "Waiting for the desk");
assert.match(waiting.text, /Not sent yet/);
const late = caseBanner(mk("c03", { status: "at_lab", labName: "Smile Lab", dueDate: "2026-12-10" }), ctx);
assert.equal(late.state, "Late at the lab");
assert.match(late.text, /Smile Lab has it · due Thu 10 Dec/);
const onTime = caseBanner(mk("c03", { status: "at_lab", dueDate: "2026-12-20" }), ctx);
assert.equal(onTime.state, "At the lab");
assert.match(onTime.text, /^The lab has it/);
const asked = caseBanner(mk("c03", { status: "at_lab", changeRequests: [{ id: "r1", text: "Shade A3 not A2", byUid: "u", byName: "Ali", at: 5, status: "pending" }] }), ctx);
assert.equal(asked.change, "Shade A3 not A2");
assert.equal(caseBanner(mk("c06", { status: "back" }), ctx).state, "Back from the lab ✓");
assert.equal(caseBanner(mk("c01", {}), ar).state, "مستنية الاستقبال");

// --- chips on the history rows, by the note the case hangs on -----------------------------------
const cases = [mk("c01", { clinicalNoteId: "n1" }), mk("c03", { status: "at_lab", dueDate: "2026-12-01", clinicalNoteId: "n2" }), mk("c08", { status: "cancelled", clinicalNoteId: "n3" })];
const chips = chipsByNote(cases, ctx);
assert.equal(chips.get("n1")?.label, "Lab · waiting for desk · MAD-0001");
assert.equal(chips.get("n2")?.label, "Lab · late · MAD-0003");
assert.equal(chips.get("n3"), undefined, "a cancelled case leaves no chip");

// --- "this patient's lab cases" on the order screen ----------------------------------------------
const listed = fileCases(cases, ctx);
assert.deepEqual(listed.map((c) => c.id), ["c03", "c01"], "open cases, the newest first; cancelled left out");
assert.equal(listed[0].label, "MAD-0003 · Zirconia · 26 · late");

// --- today's tag for a booked patient ------------------------------------------------------------
assert.equal(todayLabTag([mk("c06", { status: "back" })], ctx), "Zirconia back from lab");
assert.equal(todayLabTag([mk("c03", { status: "at_lab" })], ctx), "Still at the lab");
assert.equal(todayLabTag([mk("c01", {})], ctx), null);
assert.equal(todayLabTag([mk("c03", { status: "at_lab" }), mk("c06", { status: "back" })], ctx), "Zirconia back from lab", "back wins");

// --- my lab cases (Me) ---------------------------------------------------------------------------
const mine = myCases(
  [
    mk("c03", { status: "at_lab", patientName: "Mona Adel", dueDate: "2026-12-20" }),
    mk("c04", { status: "at_lab", doctorId: "st-sara" }),
    mk("c06", { status: "back", patientName: "Omar" }),
    mk("c07", { status: "at_lab", patientName: "Laila", dueDate: "2026-12-10" }),
    mk("c09", { status: "at_lab", patientName: "Sami", changeRequests: [{ id: "r1", text: "x", byUid: "u", byName: "Ali", at: 5, status: "pending" }] }),
    mk("c10", { patientName: "Nada" }),
  ],
  "st-ali",
  ctx,
);
assert.deepEqual(mine.map((r) => r.id), ["c06", "c07", "c03", "c09", "c10"], "mine only: back, then late, then at the lab (oldest first), then waiting");
assert.equal(mine[2].title, "Mona Adel · 26");
assert.equal(mine[2].sub, "Zirconia · MAD-0003");
assert.equal(mine[2].status, "Due Sun 20 Dec");
assert.equal(mine[2].stage, "at");
assert.equal(mine[1].status, "Late · was due Thu 10 Dec");
assert.equal(mine[1].ink, "#B91C1C");
assert.equal(mine[3].status, "Change asked");
assert.equal(mine[0].status, "Back ✓");
assert.equal(mine[4].status, "Waiting for the desk");
assert.deepEqual(myCasesHint(mine, "en"), { text: "1 late at the lab", ink: "#B91C1C" });
assert.deepEqual(myCasesHint(mine.filter((r) => !r.late), "en"), { text: "1 back, ready to fit", ink: "#166534" });
assert.equal(myCasesHint([], "en").text, "");

// --- the lab card --------------------------------------------------------------------------------
const off = labCardView(newLab(), ["26"], "note", ctx);
assert.equal(off.sub, "Does this go to the lab?");
assert.equal(off.toggle, "Send to the lab");
const on = labCardView({ ...newLab(true), work: "zirconia" }, ["26", "27"], "note", ctx);
assert.equal(on.sub, "Goes to the desk when you save");
assert.equal(on.toggle, "Send to the lab · on");
assert.equal(on.unitsText, "2 units · 26, 27");
assert.equal(on.works.find((w) => w.on)?.label, "Zirconia");
assert.equal(on.shades.find((s) => s.on)?.label, "A2");
assert.equal(on.showShade, true);
assert.equal(labCardView({ ...newLab(true), work: "night_guard" }, [], "order", ctx).showShade, false, "a night guard has no shade");
assert.equal(labCardView(newLab(true), [], "order", ctx).unitsText, "1 unit · pick the teeth");
assert.equal(labCardView(newLab(true), [], "order", ctx).sub, "Pick the tooth above, then what the lab makes");

// --- ready to send -------------------------------------------------------------------------------
assert.equal(orderReady(newLab(true), ["26"], ctx).ok, false);
assert.equal(orderReady(newLab(true), ["26"], ctx).hint, "Pick what the lab should make");
assert.equal(orderReady({ ...newLab(true), work: "zirconia" }, [], ctx).ok, false);
assert.equal(orderReady({ ...newLab(true), work: "zirconia" }, ["26"], ctx).ok, true);
assert.equal(orderReady({ ...newLab(true), work: "night_guard" }, [], ctx).ok, true, "a guard needs no tooth");

// --- the bridge ----------------------------------------------------------------------------------
assert.deepEqual(tapBridgeTooth([], "24"), ["24"]);
assert.deepEqual(tapBridgeTooth(["24"], "26"), ["24", "25", "26"], "the teeth between fill in");
assert.deepEqual(tapBridgeTooth(["13"], "22"), ["13", "12", "11", "21", "22"], "across the midline");
assert.deepEqual(tapBridgeTooth(["24"], "36"), ["36"], "another jaw starts again");
assert.deepEqual(tapBridgeTooth(["24", "25", "26"], "15"), ["15"], "a third tap starts again");
const bridge = { ...newLab(true), work: "zirconia", bridge: true };
const b0 = bridgeView(["24"], bridge, ctx);
assert.equal(b0.ok, false);
assert.equal(b0.msg, "Now tap the last tooth of the bridge on the chart.");
const b1 = bridgeView(["24", "25", "26"], bridge, ctx);
assert.equal(b1.ok, false);
assert.match(b1.msg, /at least one false tooth/);
const withPontic = flipPontic(bridge, "25");
const b2 = bridgeView(["24", "25", "26"], withPontic, ctx);
assert.equal(b2.ok, true);
assert.equal(b2.sub, "3 units · 24–26 · 2 holding · 1 false tooth");
assert.deepEqual(b2.teeth.map((t) => t.role), ["Holds", "False tooth", "Holds"]);
assert.match(b2.msg, /^Looks right: 24, 26 crowned · false tooth 25/);
assert.equal(bridgeView(["24", "25", "26"], flipPontic(bridge, "26"), ctx).ok, false, "a normal bridge holds at both ends");
const canti = setKind(bridge, "cantilever", ["24", "25"]);
assert.deepEqual(canti.pontics, ["25"], "a cantilever starts with its last tooth false");
assert.equal(bridgeView(["24", "25"], canti, ctx).ok, true);
assert.equal(bridgeView(["24", "25", "26"], setKind(withPontic, "implant", ["24", "25", "26"]), ctx).teeth[0].role, "Implant");

// --- the order the desk receives -----------------------------------------------------------------
const who = { clinicId: "c1", patient: { id: "pt-1", name: "Mona Adel", phone: "01001234567" }, me: { staffId: "st-ali", name: "Dr Ali" } };
const body = orderBody({ ...who, teeth: ["24", "25", "26"], lab: { ...withPontic, shade: "A3", notes: " deep margin " }, noteId: "n9" });
assert.equal(body.action, "create");
assert.equal(body.clinicId, "c1");
const sent = body.case as Record<string, unknown>;
assert.deepEqual(sent, {
  status: "requested",
  workType: "zirconia",
  patientId: "pt-1",
  patientName: "Mona Adel",
  patientFirstName: "Mona",
  patientPhone: "01001234567",
  doctorId: "st-ali",
  doctorName: "Dr Ali",
  teeth: [24, 25, 26],
  units: 3,
  bridge: true,
  pontics: [25],
  bridgeKind: "normal",
  bodyShade: "A3",
  notes: "deep margin",
  clinicalNoteId: "n9",
});
// What the route keeps of it for a dentist: everything the phone sent.
const kept = pickLabEditableFields(stripDeskOnlyFields(sent, "create"));
for (const k of ["workType", "patientId", "patientName", "doctorId", "teeth", "units", "bridge", "pontics", "bridgeKind", "bodyShade", "notes"]) assert.deepEqual((kept as Record<string, unknown>)[k], (sent as Record<string, unknown>)[k], k);
const guard = orderBody({ ...who, teeth: [], lab: { ...newLab(true), work: "night_guard" }, noteId: "" }).case as Record<string, unknown>;
assert.equal("units" in guard, false);
assert.equal("bodyShade" in guard, false);
assert.equal("clinicalNoteId" in guard, false);
assert.equal(guard.bridge, false);

// --- an edit before it is sent -------------------------------------------------------------------
const stored = mk("c01", { bodyShade: "A2", notes: "old", units: 1 });
const same = labFromCase(stored);
assert.deepEqual(same, { on: true, work: "zirconia", shade: "A2", notes: "old", bridge: false, kind: "normal", pontics: [] });
assert.equal(updateBody("c1", stored, same, ["26"]), null, "nothing changed, nothing sent");
const edit = updateBody("c1", stored, { ...same, shade: "A3", notes: "" }, ["26", "27"]);
assert.deepEqual(edit, { clinicId: "c1", action: "update", caseId: "c01", patch: { bodyShade: "A3", teeth: [26, 27], units: 2 }, cleared: ["notes"] });

// --- a change asked while it is at the lab -------------------------------------------------------
assert.deepEqual(changeBody("c1", "c03", "  Shade A3 please "), { clinicId: "c1", action: "ask_change", caseId: "c03", text: "Shade A3 please" });

// --- refusals in plain words ---------------------------------------------------------------------
assert.match(labErrorText("AT_LAB_ASK_CHANGE", "en"), /already at the lab/);
assert.match(labErrorText("DESK_ONLY", "en"), /desk/);
assert.equal(labErrorText("", "en"), "");
assert.match(labErrorText("PHOTO_LOCKED", "ar"), /المعمل/);

console.log("staff app lab: ok");
