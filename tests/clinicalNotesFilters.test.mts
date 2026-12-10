/**
 * Dentist web part 9, Task 4: the clinical-notes tab (W6) — "Coming up" plan visits on top, a search
 * box, status and insurer chips, and a plan chip on cards that came from a plan.
 *
 *   npm run test:notes-filters
 *
 * Filters are view-only (nothing saved). With no filter the list is the very same list, so old notes
 * (no plan fields) show in the same order with today's sort / group settings. Pure functions from
 * clinical-notes/ordering.ts, plus source pins on the screen.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  NO_NOTE_FILTER,
  comingUpWords,
  filterNotes,
  foldSearch,
  groupNotesByVisit,
  insurerChips,
  isFiltering,
  notePlanChip,
  palmerToothText,
  planChipMaker,
  sortNotes,
} from "../src/components/clinical-notes/ordering";
import type { Note } from "../src/components/clinical-notes/types";
import { blankLine, type PlanLine, type PlanV2 } from "../src/lib/plansV2";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const n = (id: string, o: Partial<Note> = {}): Note => ({ id, procedure: "Filling", tooth: "16", status: "Completed", date: "2026-11-01", ...o });

// ---------------------------------------------------------------------------------------- search

check("foldSearch: Arabic letter forms, diacritics, tatweel and Arabic digits fold together", () => {
  assert.equal(foldSearch("أحمد"), foldSearch("احمد"));
  assert.equal(foldSearch("إبراهيم"), foldSearch("ابراهيم"));
  assert.equal(foldSearch("حشوة"), foldSearch("حشوه"));
  assert.equal(foldSearch("مستشفى"), foldSearch("مستشفي"));
  assert.equal(foldSearch("حَشْوَة"), foldSearch("حشوه"));
  assert.equal(foldSearch("حـــشوة"), foldSearch("حشوه"));
  assert.equal(foldSearch("١٦"), "16");
  assert.equal(foldSearch("  Root   CANAL "), "root canal");
});

check("foldSearch: Persian ye and kaf (a Persian keyboard) fold to the Arabic letters", () => {
  assert.equal(foldSearch("ی"), "ي");
  assert.equal(foldSearch("ک"), "ك");
  assert.equal(foldSearch("علی"), foldSearch("علي"));
  assert.equal(foldSearch("کریم"), foldSearch("كريم"));
});

const notes: Note[] = [
  n("a", { procedure: "حشوة عصب", tooth: "36", doctor: "د. أحمد", status: "Ongoing", payerId: "gasco", payerName: "GASCO" }),
  n("b", { procedure: "Crown", tooth: "16, 17", doctor: "Sara", note: "zirconia, shade A2", status: "Planned" }),
  n("c", { procedure: "Scaling", tooth: "Gen", doctor: "Sara", status: "Completed", payerId: "private", payerName: "Private" }),
  n("d", { procedure: "Extraction", tooth: "48", doctor: "Ali", status: undefined, payerId: "axa", payerName: "AXA" }),
];

check("search: service, tooth, dentist, note text; Arabic folded; every word must match", () => {
  const ids = (q: string) => filterNotes(notes, { ...NO_NOTE_FILTER, q }).map((x) => x.id);
  assert.deepEqual(ids("crown"), ["b"]);
  assert.deepEqual(ids("17"), ["b"]);
  assert.deepEqual(ids("١٧"), ["b"]);
  assert.deepEqual(ids("sara"), ["b", "c"]);
  assert.deepEqual(ids("zirconia"), ["b"]);
  assert.deepEqual(ids("حشوه"), ["a"]);
  assert.deepEqual(ids("احمد"), ["a"]);
  assert.deepEqual(ids("sara crown"), ["b"]);
  assert.deepEqual(ids("nothing-like-this"), []);
});

check("search: a Palmer clinic finds a tooth by the label it sees (UR6); an FDI clinic adds nothing", () => {
  assert.equal(palmerToothText("fdi"), undefined, "International: the search is exactly as before");
  const palmer = palmerToothText("palmer")!;
  const ids = (q: string, extra?: (x: Note) => string) => filterNotes(notes, { ...NO_NOTE_FILTER, q }, extra).map((x) => x.id);
  assert.deepEqual(ids("UR6", palmer), ["b"]);
  assert.deepEqual(ids("ur7", palmer), ["b"]);
  assert.deepEqual(ids("LL6", palmer), ["a"]);
  assert.deepEqual(ids("17", palmer), ["b"], "the stored number still finds it");
  assert.deepEqual(ids("UR6"), []);
  assert.equal(palmer(n("z", { tooth: "Gen" })), "Gen");
});

check("status chips: Planned / Ongoing / Completed (no status reads as Planned); several = any of them", () => {
  const ids = (statuses: string[]) => filterNotes(notes, { ...NO_NOTE_FILTER, statuses }).map((x) => x.id);
  assert.deepEqual(ids(["Planned"]), ["b", "d"]);
  assert.deepEqual(ids(["Ongoing"]), ["a"]);
  assert.deepEqual(ids(["Completed", "Ongoing"]), ["a", "c"]);
});

check("insurer chips: from the notes' payers (private left out), most used first; filtering by them", () => {
  const more = [...notes, n("e", { payerId: "gasco", payerName: "GASCO" })];
  assert.deepEqual(insurerChips(more), [
    { id: "gasco", name: "GASCO", count: 2 },
    { id: "axa", name: "AXA", count: 1 },
  ]);
  assert.deepEqual(insurerChips([n("x")]), []);
  assert.deepEqual(filterNotes(more, { ...NO_NOTE_FILTER, insurers: ["gasco"] }).map((x) => x.id), ["a", "e"]);
  assert.deepEqual(filterNotes(more, { ...NO_NOTE_FILTER, insurers: ["gasco"], statuses: ["Completed"] }).map((x) => x.id), ["e"]);
});

check("Review Focus 5: no filter → the very same list; old notes keep today's order and groups", () => {
  assert.equal(isFiltering(NO_NOTE_FILTER), false);
  assert.equal(isFiltering({ ...NO_NOTE_FILTER, q: "   " }), false);
  assert.equal(filterNotes(notes, NO_NOTE_FILTER), notes);
  const many: Note[] = Array.from({ length: 240 }, (_, i) =>
    n(`m${i}`, { date: `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`, procedure: i % 3 ? "Filling" : "حشوة", appointmentId: i % 4 ? `ap${i % 9}` : null }),
  );
  for (const mode of ["newest", "oldest", "manual"] as const) {
    assert.deepEqual(sortNotes(filterNotes(many, NO_NOTE_FILTER), mode).map((x) => x.id), sortNotes(many, mode).map((x) => x.id));
    assert.deepEqual(
      groupNotesByVisit(filterNotes(many, NO_NOTE_FILTER), [], mode).map((g) => g.notes.map((x) => x.id)),
      groupNotesByVisit(many, [], mode).map((g) => g.notes.map((x) => x.id)),
    );
  }
  // 240 notes, Arabic search: the matches, in the order they came.
  const hits = filterNotes(many, { ...NO_NOTE_FILTER, q: "حشوه" });
  assert.equal(hits.length, 80);
  assert.deepEqual(hits.map((x) => x.id), many.filter((x) => x.procedure === "حشوة").map((x) => x.id));
});

// ---------------------------------------------------------------------------------------- plan chips

const L = (id: string, o: Partial<PlanLine> = {}): PlanLine => blankLine({ id, serviceId: `s-${id}`, serviceName: id, teeth: [16], unitPrice: 100, ...o });
const plan: PlanV2 = {
  planVersion: 2,
  title: "Upper",
  planStatus: "active",
  options: [{ id: "A", letter: "A", name: "", lines: [L("x"), L("rct", { teeth: [36], visits: 2 })] }],
  chosenOptionId: "A",
  dentistId: "dr",
  dentistName: "Ali",
  planDiscount: { value: 0, mode: "pct" },
};

check("plan chip: 'Plan \"title\" · Visit N' (the plan visit); a deleted plan still reads; old notes get none", () => {
  const plans = [{ id: "P", plan }];
  assert.equal(notePlanChip(n("1", { planId: "P", planOptionId: "A", planLineId: "rct", planVisit: 2 }), plans, "en"), 'Plan "Upper" · Visit 3');
  assert.equal(notePlanChip(n("1", { planId: "P", planOptionId: "A", planLineId: "x", planVisit: 1 }), plans, "ar"), 'خطة "Upper" · زيارة 1');
  assert.equal(notePlanChip(n("1", { planId: "gone", planLineId: "rct", planVisit: 2 }), plans, "en"), "Plan · Visit 2");
  assert.equal(notePlanChip(n("1", { planId: "P", planLineId: "removed", planVisit: 1 }), plans, "en"), 'Plan "Upper" · Visit 1');
  assert.equal(notePlanChip(n("1"), plans, "en"), null);
});

check("plan chip maker: one schedule per plan and option, the same words as notePlanChip", () => {
  const plans = [{ id: "P", plan }];
  const chip = planChipMaker(plans, "en");
  const cases = [
    n("1", { planId: "P", planOptionId: "A", planLineId: "rct", planVisit: 2 }),
    n("2", { planId: "P", planOptionId: "A", planLineId: "rct", planVisit: 1 }),
    n("3", { planId: "gone", planLineId: "rct", planVisit: 2 }),
    n("4", { planId: "P", planLineId: "removed", planVisit: 1 }),
    n("5"),
  ];
  for (const c of cases) assert.equal(chip(c), notePlanChip(c, plans, "en"), c.id);
  assert.equal(chip(cases[0]), 'Plan "Upper" · Visit 3');
});

check("coming up: plan visit, its jobs, and the booking or 'not booked yet'", () => {
  const v = { planId: "P", title: "Upper", visit: 2, items: [{ planId: "P", optionId: "A", lineId: "rct", visit: 2, serviceName: "Root canal", teeth: [36], minutes: 60 }], booked: null };
  assert.equal(comingUpWords(v, "en"), 'Plan "Upper" · Visit 2 · not booked yet');
  assert.equal(comingUpWords({ ...v, booked: { appointmentId: "a", date: "2026-12-14" } }, "ar"), 'خطة "Upper" · زيارة 2 · محجوز · الاثنين 14 ديسمبر');
});

// ---------------------------------------------------------------------------------------- source pins

check("screen: filters are view-only; manual drag is off while filtering; Coming up on top; plans read live", () => {
  const card = src("src/components/clinical-notes/TimelineCard.tsx");
  const box = src("src/components/clinical-notes/NotesFilters.tsx");
  const index = src("src/components/clinical-notes/index.tsx");
  const item = src("src/components/clinical-notes/ServiceItem.tsx");
  assert.ok(card.includes("<NotesFilters"));
  assert.ok(card.includes("const toothText = useMemo(() => palmerToothText(numbering), [numbering]);"));
  assert.ok(card.includes("const shown = useMemo(() => filterNotes(services, filter, toothText), [services, filter, toothText]);"));
  assert.ok(card.includes("const planChipOf = useMemo(() => (plans ? planChipMaker(plans, lang) : null), [plans, lang]);"));
  assert.ok(card.includes("planChip={planChipOf?.(note) ?? undefined}"));
  assert.ok(card.includes("const manual = clinicalNoteSort === \"manual\" && !filtering;"), "a filtered list never rewrites sortIndex");
  assert.ok(card.includes('isAr ? "اللي جاي" : "Coming up"'));
  assert.ok(item.includes("planChip"));
  assert.ok(index.includes('query(getClinicCollection("treatment_plans"), where("patientId", "==", patientId))'));
  assert.ok(index.includes("upcomingPlanVisits("));
  // View-only: the filter box writes nothing.
  for (const t of [box]) assert.ok(!/updateDoc|setDoc|addDoc|deleteDoc|fetch\(/.test(t));
  assert.ok(!/text-accent(?![-\w])/.test(box) && !/text-accent(?![-\w])/.test(card), "yellow is a fill only");
});

console.log(`\nnotes filters: ${passed} passed`);
