/**
 * Moving drawings (part 9): what the person switched off, whether a drawing moves, the settings
 * page's lists, and how a tooth layer's movement is read. Run: npx tsx tests/staffApp/motion.test.mts
 */
import assert from "node:assert/strict";

import { layerMove, motionItems, motionView, moves, readMotion, setGroup, toggleItem, toothMotion, writeMotion, type MotionPrefs } from "../../apps/staff/src/logic/motion";
import { MOLAR, toothLayers } from "../../apps/staff/src/logic/toothArt";

// Nothing saved: everything moves and the phone's "reduce motion" is followed.
const fresh = readMotion(undefined);
assert.deepEqual(fresh, { master: true, phone: true, off: [] });
assert.deepEqual(readMotion("nonsense"), fresh);
assert.deepEqual(readMotion(["*", "!phone", "tooth:rct", "tooth:rct", "made-up", 7]), { master: false, phone: false, off: ["tooth:rct"] });
// What is saved: one list on the person's own profile (`animationsOff`), known ids only, in a fixed order.
assert.deepEqual(writeMotion(fresh), []);
assert.deepEqual(writeMotion({ master: false, phone: false, off: ["file:cake", "tooth:rct", "nope"] }), ["*", "!phone", "tooth:rct", "file:cake"]);
assert.deepEqual(readMotion(writeMotion({ master: true, phone: false, off: ["file:ring"] })), { master: true, phone: false, off: ["file:ring"] });

// Does it move? The master switch, the phone's own setting (only when followed), then the item.
const p: MotionPrefs = { master: true, phone: true, off: ["tooth:fill"] };
assert.equal(moves(p, "tooth:rct", false), true);
assert.equal(moves(p, "tooth:fill", false), false);
assert.equal(moves(p, "tooth:rct", true), false, "the phone asks for less motion and is followed");
assert.equal(moves({ ...p, phone: false }, "tooth:rct", true), true, "not followed: it moves");
assert.equal(moves({ ...p, master: false }, "tooth:rct", false), false);
assert.equal(moves(p, "", false), true, "a drawing with no switch of its own follows the main switch");
assert.equal(moves({ ...p, master: false }, "", false), false);

// The list: the treatments the phone's chart draws moving, then the patient file's own.
const items = motionItems();
assert.deepEqual(items.map((i) => i.id), [
  "tooth:rct", "tooth:fill", "tooth:temp", "tooth:crown", "tooth:veneer", "tooth:implant",
  "file:alert", "file:visits", "file:chart", "file:xray", "file:ring", "file:wave", "file:cake", "file:saved",
]);
assert.equal(toothMotion("rct"), "tooth:rct");
assert.equal(toothMotion("abut"), "", "a tooth that never moves has no switch");
assert.equal(toothMotion("ext"), "");

assert.deepEqual(toggleItem(p, "tooth:rct").off, ["tooth:fill", "tooth:rct"]);
assert.deepEqual(toggleItem(p, "tooth:fill").off, []);
assert.deepEqual(setGroup(p, "teeth", false).off.length, 6);
assert.deepEqual(setGroup({ ...p, off: ["tooth:fill", "file:cake"] }, "teeth", true).off, ["file:cake"]);
assert.deepEqual(setGroup(p, "file", false).off.length, 9);

const view = motionView(p, "en", "tooth:rct");
assert.equal(view.countLine, "13 of 14 moving");
assert.deepEqual(view.groups.map((g) => [g.id, g.title, g.locked, g.rows.length]), [["teeth", "Single teeth", false, 6], ["file", "Patient file", false, 8]]);
assert.deepEqual(view.groups[0].rows.slice(0, 2).map((r) => [r.name, r.on, r.state]), [["Root canal", true, "Moving"], ["Filling", false, "Still"]]);
assert.deepEqual([view.preview.moving, view.preview.title], [true, "Root canal: moving"]);
assert.equal(motionView(p, "en", "tooth:fill").preview.title, "Filling: still");
assert.equal(motionView(p, "en", "tooth:fill").preview.text, "Ongoing work stands still with a small yellow dot, so you still see it is in progress.");
const offView = motionView({ ...p, master: false }, "en", "tooth:rct");
assert.equal(offView.countLine, "All still");
assert.ok(offView.groups.every((g) => g.locked && g.rows.every((r) => !r.on && r.state === "Still")));
const arView = motionView(p, "ar", "tooth:rct");
assert.equal(arView.countLine, "13 من 14 بتتحرك");
assert.deepEqual(arView.groups[0].rows.slice(0, 4).map((r) => r.name), ["حشو عصب", "حشو", "حشو مؤقت", "طربوش"]);

// A tooth layer's movement, as the drawing names it (the prototype's own values).
const rct = toothLayers({ t: "rct", k: "ongoing" }, false, MOLAR);
assert.equal(rct.filter((l) => l.m).every((l) => l.m === "tooth:rct"), true);
assert.ok(rct.some((l) => l.m), "an ongoing root canal has moving layers");
const fill = rct.find((l) => l.a.startsWith("chFill"));
assert.ok(fill);
assert.deepEqual(layerMove(fill), { prop: "dash", values: [46, 18, 18], ms: 3000 });
const file = rct.find((l) => l.a.startsWith("chFile"));
assert.ok(file);
assert.deepEqual(layerMove(file), { prop: "dash", values: [0, -18, 0], ms: 1000 });
const cure = toothLayers({ t: "fill", k: "ongoing" }, false, MOLAR).find((l) => l.a.startsWith("chCure"));
assert.ok(cure);
assert.deepEqual(layerMove(cure), { prop: "opacity", values: [0.15, 0.85, 0.15], ms: 1400 });
assert.equal(layerMove(toothLayers({ t: "rct", k: "done" }, false, MOLAR)[0]), null, "finished work never moves");
assert.ok(toothLayers({ t: "rct", k: "done" }, false, MOLAR).every((l) => !l.m));
assert.ok(toothLayers({ t: "crown", k: "planned" }, false, MOLAR).every((l) => !l.m));

console.log("staff app motion: ok");
