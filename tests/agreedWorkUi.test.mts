/**
 * Dentist web part 9, Task 2: "Agreed work" in the booking pop-up.
 *
 *   npm run test:agreed-work-ui
 *
 * 1. The form rules, on the pure helpers the pop-up uses (lib/agreedWorkForm): box hidden with no
 *    plan, the next plan visit pre-ticked on a NEW booking only, the length from the ticked jobs'
 *    minutes until the desk picks one, `planItems` in the payload only when there is something to
 *    say, and the write the booking service makes from it.
 * 2. Source pins: an appointment without planItems saves exactly as before (no key in the payload,
 *    no key in the write); the agreed-work path never reaches money (no moneyApi, no ledger, no
 *    procedures route); hand-typed treatments still go through writeSessionProcedures unchanged.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AGREED_WORK_WORDS,
  autoDuration,
  durationChoices,
  initialTicks,
  planItemsFields,
  planItemsForPayload,
  planItemsKeyOf,
  showAgreedWork,
  storedAfterSave,
  tickedItems,
  toggleGroup,
  toggleTick,
} from "../src/lib/agreedWorkForm";
import type { OfferGroup, PlanItem } from "../src/lib/planBooking";
import { autosaveVerdict } from "../src/lib/appointmentAutosave";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const item = (lineId: string, visit = 1, minutes = 30): PlanItem => ({
  planId: "P", optionId: "A", lineId, visit, serviceName: `Svc ${lineId}`, teeth: [16], minutes,
});
const offer: OfferGroup[] = [
  { planId: "P", title: "Upper", visit: 1, items: [item("a"), item("b", 1, 45)], preTicked: true },
  { planId: "P", title: "Upper", visit: 2, items: [item("c")], preTicked: false },
];

// ---------------------------------------------------------------------------------------- rules

check("box hidden with no plan work and nothing stored; shown with either", () => {
  assert.equal(showAgreedWork([], []), false);
  assert.equal(showAgreedWork(offer, []), true);
  assert.equal(showAgreedWork([], [item("gone")]), true);
  assert.deepEqual(AGREED_WORK_WORDS.title, { en: "Agreed work", ar: "الشغل المتفق عليه" });
});

check("pre-tick: a NEW booking ticks the next plan visit; an existing one ticks only what it stored", () => {
  assert.deepEqual([...initialTicks(offer, [], false)], ["a:1", "b:1"]);
  assert.deepEqual([...initialTicks(offer, [], true)], [], "opening an old appointment ticks nothing");
  assert.deepEqual([...initialTicks(offer, [item("c")], true)], ["c:1"]);
});

check("ticks: one job, or a whole visit; ticked items read from the offer, else from what was stored", () => {
  let t = initialTicks(offer, [], false);
  t = toggleTick(t, "a:1");
  assert.deepEqual([...t], ["b:1"]);
  t = toggleGroup(t, offer[1]);
  assert.deepEqual([...t].sort(), ["b:1", "c:1"]);
  t = toggleGroup(t, offer[1]);
  assert.deepEqual([...t], ["b:1"]);
  // Review Focus 4: a stored job whose plan line is gone still reads with its stored name.
  const stored = [item("gone")];
  const items = tickedItems(offer, stored, new Set(["b:1", "gone:1"]));
  assert.deepEqual(items.map((i) => `${i.lineId}:${i.serviceName}`), ["b:Svc b", "gone:Svc gone"]);
});

check("length: the ticked jobs' minutes (min 15) until the desk picks one; nothing ticked keeps the default", () => {
  assert.equal(autoDuration({ touched: false, items: [item("a"), item("b", 1, 45)], fallback: 30 }), 75);
  assert.equal(autoDuration({ touched: false, items: [item("a", 1, 5)], fallback: 30 }), 15);
  assert.equal(autoDuration({ touched: false, items: [], fallback: 30 }), 30);
  assert.equal(autoDuration({ touched: true, items: [item("a")], fallback: 60 }), null, "the desk chose: leave it");
  // A length that is not one of the buttons gets its own, so the picker shows what will be saved.
  const opts = [{ label: "15 min", value: 15 }, { label: "30 min", value: 30 }];
  assert.deepEqual(durationChoices(opts, 75, "en").map((o) => o.value), [15, 30, 75]);
  assert.equal(durationChoices(opts, 75, "ar").find((o) => o.value === 75)?.label, "75 دقيقة");
  assert.equal(durationChoices(opts, 30, "en"), opts);
});

check("payload: planItems only when ticked; [] only to clear what an edit had stored; never undefined inside", () => {
  assert.equal(planItemsForPayload([], []), undefined, "old record: no key at all");
  assert.deepEqual(planItemsForPayload([item("a")], []), [item("a")]);
  assert.deepEqual(planItemsForPayload([], [item("a")]), [], "unticked everything on an edit: clear it");
  assert.equal(planItemsKeyOf([item("b"), item("a", 2)]), "a:2|b:1");
  assert.equal(planItemsKeyOf([]), "");
});

check("the write: nothing → no field; items → the seven fields; an edit's [] → delete; a create's [] → nothing", () => {
  assert.deepEqual(planItemsFields(undefined, "create"), {});
  assert.deepEqual(planItemsFields(undefined, "update"), {});
  assert.deepEqual(planItemsFields([], "create"), {});
  assert.deepEqual(planItemsFields([], "update"), { clear: true });
  assert.deepEqual(planItemsFields([{ ...item("a"), cost: 500 } as unknown as PlanItem], "create"), { planItems: [item("a")] });
  assert.deepEqual(planItemsFields("junk" as unknown as PlanItem[], "update"), {});
});

// ---------------------------------------------------------------------------------------- source pins

const modal = src("src/components/BookingModal.tsx");
const service = src("src/lib/bookingService.ts");
const form = src("src/lib/agreedWorkForm.ts");
const box = src("src/components/appointments/booking/AgreedWorkBox.tsx");
const lib = src("src/lib/planBooking.ts");

check("old payload unchanged: planItems is spread in only when the helper says so", () => {
  assert.match(modal, /\.\.\.\(planItemsOut !== undefined \? \{ planItems: planItemsOut \} : \{\}\)/);
  const payload = modal.slice(modal.indexOf("function buildPayload()"), modal.indexOf("const autosaveOn"));
  assert.ok(payload.length > 200);
  assert.equal((payload.match(/\bplanItems\b/g) || []).length, 1, "one place puts planItems in the payload");
  // Nothing loaded (or unreadable): no key.
  assert.match(modal, /const planItemsOut = agreedReady \? planItemsForPayload\(agreedItems, storedPlanItems\) : undefined;/);
  // The service writes it only through planItemsFields, on both paths.
  assert.equal((service.match(/planItemsFields\(data\.planItems, "update"\)/g) || []).length, 1);
  assert.equal((service.match(/planItemsFields\(data\.planItems, "create"\)/g) || []).length, 1);
  assert.match(service, /planItems\?: PlanItem\[\]/);
  assert.match(service, /deleteField\(\)/);
});

check("no money from the agreed-work path: no moneyApi, ledger, procedures route or staged treatments", () => {
  for (const [name, text] of [["agreedWorkForm", form], ["AgreedWorkBox", box], ["planBooking", lib]] as const) {
    assert.doesNotMatch(text, /moneyApi|ledger|\/api\/clinical|createProcedure|chargePlanJob|sessionProcedures/, name);
  }
  // writeSessionProcedures reads only the staged treatments, never planItems.
  const wsp = service.slice(service.indexOf("async function writeSessionProcedures"), service.indexOf("export async function saveBooking"));
  assert.ok(wsp.length > 100);
  assert.doesNotMatch(wsp, /planItems/);
  // The staged treatments are still sent and written exactly as before.
  assert.match(modal, /sessionProcedures,\n/);
  assert.equal((service.match(/await writeSessionProcedures\(data, /g) || []).length, 2);
});

check("autosave: a tick on an existing visit saves (quiet field), compared as a key, never the staged treatments", () => {
  assert.match(modal, /const AUTOSAVE_FIELDS = \[[^\]]*"planItems"[^\]]*\] as const;/);
  assert.match(modal, /planItems: planItemsKeyOf\(/);
  assert.match(modal, /await onAutosave\(\{ \.\.\.buildPayload\(\), sessionProcedures: \[\] \}\)/);
});

check("the box: in the wide pop-up and the one-column form; length picked by hand stops the auto length", () => {
  assert.equal((modal.match(/<AgreedWorkBox\b/g) || []).length, 1);
  assert.equal((modal.match(/\{agreedWorkBox\}/g) || []).length, 2);
  assert.match(modal, /durationTouched\.current = true/);
  assert.match(box, /AGREED_WORK_WORDS\.title/);
  // Restraint: the yellow accent is a fill, never text.
  assert.doesNotMatch(box, /text-accent\b(?!-)/);
});

check("autosave: tick, it saves, then untick: the untick saves too and deletes the field", () => {
  // The real verdict, with the same text keys the pop-up compares.
  const FIELDS = ["date", "time", "planItems"] as const;
  const base = { date: "2026-12-14", time: "10:00 AM" };
  let stored: PlanItem[] = []; // the visit held no jobs when it opened
  const saved = () => ({ ...base, planItems: planItemsKeyOf(stored) });
  const onForm = (items: PlanItem[]) => ({ ...base, planItems: planItemsKeyOf(items) });
  const save = (items: PlanItem[]) => {
    const sent = planItemsForPayload(items, stored);
    stored = storedAfterSave(stored, sent); // what the pop-up does after onAutosave succeeds
    return sent;
  };

  // 1. tick a job: a save that writes it
  const ticked = [item("a")];
  assert.equal(autosaveVerdict(saved(), onForm(ticked), { fields: FIELDS }).save, true);
  assert.deepEqual(planItemsFields(save(ticked), "update"), { planItems: ticked });

  // 2. nothing changed since: no second save
  assert.equal(autosaveVerdict(saved(), onForm(ticked), { fields: FIELDS }).save, false);

  // 3. untick it: saves again, and the field is deleted (not left holding the job)
  assert.equal(autosaveVerdict(saved(), onForm([]), { fields: FIELDS }).save, true, "compared with what was saved, not with what opened");
  assert.deepEqual(planItemsFields(save([]), "update"), { clear: true });
  assert.deepEqual(stored, []);
  assert.equal(autosaveVerdict(saved(), onForm([]), { fields: FIELDS }).save, false);

  // A save that carried no plan field leaves the baseline alone.
  assert.deepEqual(storedAfterSave([item("b")], undefined), [item("b")]);
  // The pop-up refreshes the baseline right after a save that went through, with what it sent.
  const at = modal.indexOf("autosaveRef.current = async");
  const body = modal.slice(at, at + 1600);
  assert.match(body, /const sentPlanItems = planItemsOut;/);
  assert.match(body, /await onAutosave\([^\n]*\);\n\s*setStoredPlanItems\(\(s\) => storedAfterSave\(s, sentPlanItems\)\);\n\s*setSentFields\(sending\);\n\s*setAutosaveState\("saved"\)/);
});

check("autosave: one edit is one save, not one per re-render (the 2026-12-11 owner-alert flood)", () => {
  // The visit opened with "Checkup"; the desk changed the reason, and it saved.
  const FIELDS = ["date", "time", "treatment"] as const;
  const opened = { date: "2026-12-13", time: "04:00 PM", treatment: "Checkup" };
  const form = { ...opened, treatment: "Filling" };
  assert.equal(autosaveVerdict(opened, form, { fields: FIELDS }).save, true);
  // Compared with the copy it opened with, the same edit still reads as unsaved forever: the loop.
  // Compared with what was sent, nothing is left to save until the desk edits again.
  const sent = { ...form };
  assert.equal(autosaveVerdict(sent, form, { fields: FIELDS }).save, false);
  assert.equal(autosaveVerdict(sent, { ...form, treatment: "Filling + polish" }, { fields: FIELDS }).save, true);
  // The pop-up does exactly that: what it sent becomes the baseline, and a newly opened visit clears it.
  assert.match(modal, /autosaveVerdict\(sentFields \?\? savedFields, autosaveFields,/);
  assert.match(modal, /const sending = autosaveFields;/);
  assert.match(modal, /useEffect\(\(\) => setSentFields\(null\), \[editAppointment\]\);/);
  assert.match(modal, /\[autosaveOn, savedFields, sentFields, autosaveFields, holdSave(, orthoDayBad)?\]/);
});

console.log(`\nagreed work ui: ${passed} passed`);
