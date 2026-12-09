// Lab case tracking. Run with tsx so the TS modules load directly. No network, no emulator.
//
// The rules worth pinning down here are the ones whose failure is invisible until a bag comes
// back and nobody can say whose it is: a code that reads the same as another code, a search that
// cannot find the number somebody wrote in marker, a due date that never turns red, and a printed
// order carrying a field the work type does not have — or, worse, a patient's full name.
import assert from "node:assert/strict";
import { suggestionsFor } from "../src/lib/suggestInput.ts";
import {
  BLEACH_SHADES,
  CLASSICAL_SHADES,
  DEFAULT_LAB_PAPER,
  TOOTH_SHADES,
  FDI_UPPER,
  FDI_LOWER,
  FDI_PRIMARY_UPPER,
  FDI_PRIMARY_LOWER,
  hasPrimaryTeeth,
  addDays,
  branchCodeFor,
  daysUntil,
  deriveBranchCode,
  dueStateFor,
  formatLabCode,
  isLabOrderPaper,
  matchesLabCode,
  nextStatuses,
  parseTeeth,
  statusFor,
  summarise,
  workTypeFor,
  workTypeLabel,
  resolveWorkType,
  formatPalmer,
  wantsLabReadyAlert,
  parseToothInput,
  toPalmer,
  optionLabel,
  RETENTION_OPTIONS,
} from "../src/lib/labCases.ts";
import {
  findLabByName,
  labPriceFor,
  labPricedCount,
  labsWithCaseLabs,
  parseDentalLabs,
  parseLabPaper,
  serializeDentalLabs,
  setLabPrice,
} from "../src/lib/dentalLabs.ts";
import { buildLabOrderSrcDoc } from "../src/lib/labOrderHtml.ts";

// --- clearing a lab price actually clears it ----------------------------------------------------
// The settings screen renders each box as `prices[id] ?? ""`, so a cleared price must be an absent
// key and not a zero. Writing zero made the box refill itself with "0" the moment it was emptied,
// which read as a display quirk and behaved like a field you could not take a price back out of.
{
  const priced = { crown: 450, veneer: 800 };

  assert.deepEqual(setLabPrice(priced, "crown", ""), { veneer: 800 }, "clearing removes the key");
  assert.equal("crown" in setLabPrice(priced, "crown", ""), false, "not present with a zero in it");
  assert.equal(
    setLabPrice(priced, "crown", "")["crown"] ?? "",
    "",
    "so the box the screen renders comes back empty"
  );
  assert.deepEqual(setLabPrice(priced, "crown", "  "), { veneer: 800 }, "whitespace counts as cleared");
  assert.deepEqual(setLabPrice(priced, "crown", "500"), { crown: 500, veneer: 800 }, "a number is stored");
  assert.deepEqual(setLabPrice(undefined, "crown", "500"), { crown: 500 }, "a lab with no prices yet");
  assert.notDeepEqual(setLabPrice(priced, "crown", ""), { crown: 0, veneer: 800 }, "the bug this replaces");

  // A deliberate zero is still a real answer — a remake the lab does not charge for — and it must
  // survive the round trip as far as serialisation, which is where it is dropped on purpose.
  assert.deepEqual(setLabPrice(priced, "crown", "0"), { crown: 0, veneer: 800 }, "typed zero is kept in the draft");
  assert.deepEqual(
    serializeDentalLabs([{ id: "l1", name: "Lab", prices: { crown: 0, veneer: 800 } }])[0].prices,
    { veneer: 800 },
    "and dropped on the way to the database, where an absent price means the same thing"
  );
}

import { buildLabStatementSrcDoc } from "../src/lib/labStatementHtml.ts";
import {
  buildStatement,
  isBillable,
  labAccountFor,
  labAccountsTotal,
  labPaymentExpenseAmount,
  paidCaseIds,
  parseLabPaymentCases,
} from "../src/lib/labAccounts.ts";
import { parseClinicBranches } from "../src/lib/clinicLocations.ts";
import { buildLabOrderMessage } from "../src/lib/labMessages.ts";


// --- branch codes --------------------------------------------------------------------------------

assert.equal(deriveBranchCode("Maadi Branch"), "MAA");
assert.equal(deriveBranchCode("Nasr City"), "NAS");
// An explicit code always beats the derived one, normalised to letters and digits.
assert.equal(branchCodeFor({ name: "Maadi", code: "mad" }), "MAD");
assert.equal(branchCodeFor({ name: "Maadi", code: "M-A D!" }), "MAD");

// Egyptian clinics name branches in Arabic as often as not, and there is no Latin letter to take
// three of. Transliterating would invent a spelling the clinic never chose, so position wins.
assert.equal(deriveBranchCode("فرع مدينة نصر", 0), "B1");
assert.equal(deriveBranchCode("فرع المعادي", 1), "B2");
assert.equal(branchCodeFor({ name: "فرع المعادي" }, 1), "B2");

// A branch saved before lab tracking existed has no code at all and must still produce one.
assert.equal(branchCodeFor(null, 0), "B1");
assert.equal(branchCodeFor(undefined, 2), "B3");

// The code field survives a round trip through the branch sanitiser. If it did not, saving an
// unrelated branch edit would silently erase every clinic's prefixes — LocationsSettings writes
// back exactly what parseClinicBranches handed it.
const branches = parseClinicBranches({
  branches: [{ id: "b1", name: "Maadi", code: "mad", rooms: [] }],
});
assert.equal(branches[0].code, "MAD");

// --- code format ---------------------------------------------------------------------------------

assert.equal(formatLabCode("MAD", 1), "MAD-0001");
assert.equal(formatLabCode("MAD", 142), "MAD-0142");
assert.equal(formatLabCode("MAD", 12345), "MAD-12345");
// A remake keeps its own number and announces the round it is on.
assert.equal(formatLabCode("MAD", 142, 2), "MAD-0142-R2");
assert.equal(formatLabCode("MAD", 142, 1), "MAD-0142");
// A clinic with no branches configured still gets a usable prefix rather than a bare dash.
assert.equal(formatLabCode("", 7), "LAB-0007");

// --- searching by the number written on the bag --------------------------------------------------

// Nobody says "MAD-0142" out loud. They read "142" off a bag in marker.
assert.equal(matchesLabCode("MAD-0142", "142"), true);
assert.equal(matchesLabCode("MAD-0142", "0142"), true);
assert.equal(matchesLabCode("MAD-0142", "MAD-0142"), true);
assert.equal(matchesLabCode("MAD-0142", "mad"), true);
// Punctuation and spacing are noise on both sides.
assert.equal(matchesLabCode("MAD-0142", "mad 142"), true);
assert.equal(matchesLabCode("MAD-0142", "mad142"), true);
// A number typed without its padding still finds the case: "1" is not a substring of "MAD0001",
// but it is the same number.
assert.equal(matchesLabCode("MAD-0001", "1"), true);
// Deliberately a filter and not a scanner: a partial number narrows rather than empties the list,
// and a near miss costs a glance because every row prints its full code.
assert.equal(matchesLabCode("MAD-1420", "142"), true);
assert.equal(matchesLabCode("MAD-0142", "14"), true);
// But a number that is neither contained nor equal is not a match.
assert.equal(matchesLabCode("MAD-0142", "143"), false);
assert.equal(matchesLabCode("MAD-0142", "999"), false);
assert.equal(matchesLabCode("MAD-0142", "NSR"), false);
assert.equal(matchesLabCode("MAD-0142", ""), false);

// --- teeth ---------------------------------------------------------------------------------------

assert.deepEqual(parseTeeth("15, 14"), [15, 14]);
assert.deepEqual(parseTeeth("15 14"), [15, 14]);
// "Gen" is the magic string a clinical note carries when no tooth was picked. It is not empty,
// and printing it puts the word "Gen" on a lab order that goes to a technician.
assert.deepEqual(parseTeeth("Gen"), []);
assert.deepEqual(parseTeeth(""), []);
assert.deepEqual(parseTeeth(null), []);
// Primary teeth are real lab cases. The permanent-only filter used elsewhere drops them silently.
assert.deepEqual(parseTeeth("55, 54"), [55, 54]);
// Order is as entered, and duplicates collapse.
assert.deepEqual(parseTeeth("14, 15, 14"), [14, 15]);

// --- work types ----------------------------------------------------------------------------------

// A surgical guide has no shade of any kind. An order form that prints one is printing a blank.
const guide = workTypeFor("surgical_guide");
assert.equal(guide.bodyShade, false);
assert.equal(guide.cervicalShade, false);
assert.equal(guide.gumShade, false);
assert.equal(guide.implant, true);
// Nothing physical leaves the clinic for a guide — a scan and a CBCT go out as files.
assert.equal(guide.digitalByDefault, true);

// An implant crown without the system named is scrap metal to a technician.
assert.equal(workTypeFor("implant_crown").implant, true);
assert.equal(workTypeFor("implant_crown").bodyShade, true);

// Dentures try in by default; a crown does not.
assert.equal(workTypeFor("full_denture").tryInByDefault, true);
assert.equal(workTypeFor("partial_denture").tryInByDefault, true);
assert.equal(workTypeFor("full_denture").gumShade, true);
assert.equal(workTypeFor("zirconia").tryInByDefault, false);
assert.equal(workTypeFor("zirconia").gumShade, false);

// Work the clinic typed itself is stored as its own name and gets the plain shape: units and a
// shade, nothing that belongs to one kind of work. Blank still reads as zirconia.
assert.equal(workTypeFor("Veneer").implant, false);
assert.equal(workTypeFor("Veneer").guide, false);
assert.equal(workTypeFor("Veneer").units, true);
assert.equal(workTypeFor("Veneer").cervicalShade, false);
assert.equal(workTypeFor(undefined).id, "zirconia");
assert.equal(workTypeLabel("Veneer", "ar"), "Veneer");

// A catalogue name typed in either language stores the catalogue id, so its fields, the lab's
// price for it and the printout still recognise it. Anything else is kept as typed.
assert.equal(resolveWorkType("Zirconia"), "zirconia");
assert.equal(resolveWorkType("  e.max "), "emax");
assert.equal(resolveWorkType("زيركون"), "zirconia");
assert.equal(resolveWorkType("Full denture"), "full_denture");
assert.equal(resolveWorkType("Veneer"), "Veneer");
assert.equal(resolveWorkType("   "), "");

// A typed lab name finds a known lab whatever its case and spacing; labs that live only on cases
// join the list once each, and never shadow the lab list's own entry.
assert.equal(findLabByName([{ id: "a", name: "Cairo  Lab" }], " cairo lab")?.id, "a");
assert.equal(findLabByName([{ id: "a", name: "Cairo Lab" }], "Giza Lab"), null);
assert.deepEqual(
  labsWithCaseLabs(
    [{ id: "a", name: "Cairo Lab" }],
    [
      { labId: "a", labName: "Old name" },
      { labId: "b", labName: "Giza Lab" },
      { labId: "b", labName: "Giza Lab" },
      { labId: "", labName: "No id" },
    ]
  ).map((l) => `${l.id}:${l.name}`),
  ["a:Cairo Lab", "b:Giza Lab"]
);

// --- Palmer notation ------------------------------------------------------------------------------
//
// Teeth are STORED as FDI and READ as Palmer. Egyptian dental schools teach Palmer and this clinic
// works in it, and a lab order is read by a technician rather than a database — so getting the
// quadrant bracket wrong here does not produce a cosmetic bug, it produces the wrong tooth.
//
// The bracket is the corner of the chart's cross, drawn as seen FACING the patient: their upper
// right sits on the left of the page and takes the corner made by the midline on its right and the
// occlusal line below it.
assert.equal(toPalmer(16).label, "6┘", "upper right takes the down-left corner, number first");
assert.equal(toPalmer(26).label, "└6", "upper left takes the up-right corner, number after");
assert.equal(toPalmer(36).label, "┌6", "lower left");
assert.equal(toPalmer(46).label, "6┐", "lower right");

assert.equal(toPalmer(16).quadrant, "UR");
assert.equal(toPalmer(26).quadrant, "UL");
assert.equal(toPalmer(36).quadrant, "LL");
assert.equal(toPalmer(46).quadrant, "LR");

// Position counts outward from the midline, so FDI's second digit IS the Palmer number.
assert.equal(toPalmer(11).position, "1");
assert.equal(toPalmer(18).position, "8");
assert.equal(toPalmer(28).position, "8");

// Primary teeth are letters, not numbers. A paediatric crown is a real lab case.
assert.equal(toPalmer(51).position, "A");
assert.equal(toPalmer(55).position, "E");
assert.equal(toPalmer(51).label, "A┘");
assert.equal(toPalmer(61).label, "└A");
assert.equal(toPalmer(75).label, "┌E");
assert.equal(toPalmer(85).label, "E┐");

// Nonsense stays nonsense rather than rendering a confident wrong tooth.
assert.equal(toPalmer(19), null, "there is no ninth tooth in a quadrant");
assert.equal(toPalmer(56), null, "there is no sixth primary tooth");
assert.equal(toPalmer(99), null);
assert.equal(toPalmer(0), null);
assert.equal(toPalmer(NaN), null);

assert.equal(formatPalmer([15, 14]), "5┘ 4┘");
assert.equal(formatPalmer([]), "Not specified");
assert.equal(formatPalmer(undefined), "Not specified");

// The input box takes either notation. A case raised from a treatment arrives prefilled in FDI
// from the chart; one typed by hand arrives in the Palmer shorthand people actually write.
assert.deepEqual(parseToothInput("15, 14"), [15, 14], "FDI still works");
assert.deepEqual(parseToothInput("UR5, UR4"), [15, 14], "written Palmer");
assert.deepEqual(parseToothInput("ur5 ur4"), [15, 14], "case and separators do not matter");
assert.deepEqual(parseToothInput("UL6"), [26]);
assert.deepEqual(parseToothInput("LL7"), [37]);
assert.deepEqual(parseToothInput("LR8"), [48]);
assert.deepEqual(parseToothInput("URA"), [51], "primary shorthand");
assert.deepEqual(parseToothInput("LLE"), [75]);
// And the bracket itself, if somebody pastes it back in.
assert.deepEqual(parseToothInput("5┘ 4┘"), [15, 14]);
assert.deepEqual(parseToothInput("└6"), [26]);
// Mixed notations in one box resolve to the same list.
assert.deepEqual(parseToothInput("UR5, 14"), [15, 14]);
// Duplicates collapse, order is as entered, and junk is dropped rather than guessed at.
assert.deepEqual(parseToothInput("UR5, UR5, 15"), [15]);
assert.deepEqual(parseToothInput("hello"), []);
assert.deepEqual(parseToothInput(""), []);
assert.deepEqual(parseToothInput("UR9"), [], "no ninth tooth, so nothing rather than a wrong one");
assert.deepEqual(parseToothInput("XX5"), []);

// Every FDI tooth the app can chart round-trips through Palmer and back unchanged. This is the
// assertion that would catch a quadrant being mapped to the wrong bracket.
for (const fdi of [...FDI_UPPER, ...FDI_LOWER, 51, 52, 53, 54, 55, 61, 65, 71, 75, 81, 85]) {
  const palmer = toPalmer(fdi);
  assert.ok(palmer, `no Palmer for FDI ${fdi}`);
  assert.deepEqual(parseToothInput(palmer.label), [fdi], `FDI ${fdi} did not survive ${palmer.label}`);
  assert.deepEqual(parseToothInput(`${palmer.quadrant}${palmer.position}`), [fdi]);
}

// A child's crown is as much a lab case as an adult's. The picker and the printed chart both have
// to be able to SHOW one, or the tooth appears in the written line and nowhere on the diagram —
// the single disagreement a technician cannot resolve.
assert.equal(hasPrimaryTeeth([15, 14]), false);
assert.equal(hasPrimaryTeeth([55]), true);
assert.equal(hasPrimaryTeeth([15, 55]), true, "mixed dentition counts");
assert.equal(hasPrimaryTeeth([]), false);
assert.equal(hasPrimaryTeeth(undefined), false);

// Both grids are laid out facing the patient, so each row splits evenly at the midline and every
// cell maps to a real tooth. A grid holding a null would print a blank box the eye reads as a gap.
for (const [upper, lower, size] of [[FDI_UPPER, FDI_LOWER, 16], [FDI_PRIMARY_UPPER, FDI_PRIMARY_LOWER, 10]]) {
  assert.equal(upper.length, size);
  assert.equal(lower.length, size);
  for (const id of [...upper, ...lower]) assert.ok(toPalmer(id), `no Palmer for ${id}`);
}
// The row starts at the patient's own right, counting IN toward the midline.
assert.equal(toPalmer(FDI_UPPER[0]).quadrant, "UR");
assert.equal(toPalmer(FDI_UPPER[0]).position, "8");
assert.equal(toPalmer(FDI_UPPER[7]).position, "1", "the eighth cell is the midline");
assert.equal(toPalmer(FDI_UPPER[8]).quadrant, "UL");
assert.equal(toPalmer(FDI_PRIMARY_UPPER[0]).position, "E");
assert.equal(toPalmer(FDI_PRIMARY_UPPER[4]).position, "A", "the fifth cell is the midline");

// --- shades --------------------------------------------------------------------------------------

// VITA classical is what Egyptian labs work to, and the bleach range leads because whitening
// cases ask for it first — a list that opens at A1 buries the shades those cases need.
assert.equal(TOOTH_SHADES[0], "BL1");
assert.equal(TOOTH_SHADES[BLEACH_SHADES.length], "A1");
assert.equal(CLASSICAL_SHADES.length, 16);
assert.equal(TOOTH_SHADES.length, 20);
assert.ok(TOOTH_SHADES.includes("A3.5"));
assert.ok(TOOTH_SHADES.includes("D4"));

// --- stages --------------------------------------------------------------------------------------

// A crown skips try-in entirely: one click from the lab to the clinic.
assert.ok(nextStatuses("at_lab", false).includes("back"));
assert.ok(!nextStatuses("at_lab", false).includes("tryin_back"));
// A denture can loop try-in as many times as it needs, so returning to the lab is never one-shot.
assert.ok(nextStatuses("at_lab", true).includes("tryin_back"));
assert.ok(nextStatuses("tryin_back", true).includes("returned_to_lab"));
assert.ok(nextStatuses("returned_to_lab", true).includes("tryin_back"));
// Fitted is not a dead end: a case can still come back for a remake.
assert.ok(nextStatuses("fitted", false).includes("returned_to_lab"));

// Only stages that mean "physically at the lab" can run late.
assert.equal(statusFor("at_lab").atLab, true);
assert.equal(statusFor("returned_to_lab").atLab, true);
assert.equal(statusFor("back").atLab, false);
assert.equal(statusFor("fitted").closed, true);
assert.equal(statusFor("cancelled").closed, true);

// --- due dates -----------------------------------------------------------------------------------

assert.equal(daysUntil("2026-09-01", "2026-08-27"), 5);
assert.equal(daysUntil("2026-08-25", "2026-08-27"), -2);

// addDays and daysUntil must be pure calendar arithmetic, identical in every timezone.
//
// This is not hypothetical. The first version parsed `${d}T00:00:00` — which, having no offset
// suffix, means LOCAL midnight — and then formatted with toISOString(), which is UTC. Everywhere
// east of Greenwich, including the Egypt this system is built for, that lost exactly one day:
// addDays("2026-08-27", 1) returned "2026-08-27". Every lab with a recorded turnaround got a due
// date a day early, so the board went amber and then red while the case was still inside the time
// the lab had actually been given. clinicDate.ts carries a comment about the same mistake being
// made once before, with attendance.
assert.equal(addDays("2026-08-27", 1), "2026-08-28");
assert.equal(addDays("2026-08-27", 7), "2026-09-03");
assert.equal(addDays("2026-08-27", 0), "2026-08-27");
assert.equal(addDays("2026-02-25", 4), "2026-03-01");
assert.equal(addDays("2026-12-30", 5), "2027-01-04");
assert.equal(addDays("2028-02-28", 1), "2028-02-29", "2028 is a leap year");
assert.equal(addDays("2026-09-03", -7), "2026-08-27");
// A malformed date is handed back untouched rather than printed as "Invalid Date" on an order.
assert.equal(addDays("not-a-date", 3), "not-a-date");
assert.equal(addDays("", 3), "");
assert.equal(daysUntil("bad", "2026-08-27"), null);

// The real proof: the same answers in timezones on both sides of UTC. Under the old implementation
// Tokyo and Cairo were wrong and New York was right, which is exactly why it survived being written
// on a machine west of Greenwich.
{
  const originalTz = process.env.TZ;
  const ZONES = ["Asia/Tokyo", "Africa/Cairo", "UTC", "America/New_York", "Pacific/Kiritimati"];

  // First prove the harness has teeth: local-time parsing MUST disagree across these zones. If it
  // does not, the runtime is ignoring TZ and the loop below would pass no matter what addDays did.
  const localMidnights = new Set(
    ZONES.map((tz) => {
      process.env.TZ = tz;
      return new Date("2026-08-27T00:00:00").toISOString();
    })
  );
  assert.ok(localMidnights.size > 1, "TZ switching had no effect — the checks below prove nothing");

  for (const tz of ZONES) {
    process.env.TZ = tz;
    assert.equal(addDays("2026-08-27", 1), "2026-08-28", `addDays differs in ${tz}`);
    assert.equal(addDays("2026-08-27", 7), "2026-09-03", `addDays differs in ${tz}`);
    assert.equal(addDays("2026-12-30", 5), "2027-01-04", `addDays differs in ${tz}`);
    assert.equal(daysUntil("2026-09-01", "2026-08-27"), 5, `daysUntil differs in ${tz}`);
    assert.equal(dueStateFor({ status: "at_lab", dueDate: "2026-08-28" }, "2026-08-27"), "due_soon", `dueStateFor differs in ${tz}`);
  }

  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
}

const today = "2026-08-27";
assert.equal(dueStateFor({ status: "at_lab", dueDate: "2026-08-25" }, today), "overdue");
assert.equal(dueStateFor({ status: "at_lab", dueDate: "2026-08-27" }, today), "due_today");
assert.equal(dueStateFor({ status: "at_lab", dueDate: "2026-08-29" }, today), "due_soon");
assert.equal(dueStateFor({ status: "at_lab", dueDate: "2026-09-30" }, today), "on_time");

// A case sitting on the reception desk waiting for the patient is a different problem with a
// different colour. Painting it red beside genuinely overdue work is how a board stops being read.
assert.equal(dueStateFor({ status: "back", dueDate: "2026-08-01" }, today), "none");
assert.equal(dueStateFor({ status: "fitted", dueDate: "2026-08-01" }, today), "none");
// No due date means nothing to be late for, not "late".
assert.equal(dueStateFor({ status: "at_lab" }, today), "none");

// --- the three counts ----------------------------------------------------------------------------

const board = [
  { status: "at_lab", dueDate: "2026-08-20" },   // overdue
  { status: "at_lab", dueDate: "2026-08-28" },   // due soon
  { status: "at_lab", dueDate: "2026-12-01" },   // far off
  { status: "back", dueDate: "2026-08-10" },     // waiting for the patient
  { status: "back" },                            // waiting for the patient
  { status: "fitted", dueDate: "2026-08-01" },   // done
];
const counts = summarise(board, today);
assert.equal(counts.overdue, 1);
assert.equal(counts.dueThisWeek, 1);
// The count worth having: finished work in a drawer nobody has called the patient about.
assert.equal(counts.waitingForPatient, 2);
assert.equal(counts.atLab, 3);
assert.equal(counts.total, 6);

// --- the labs directory --------------------------------------------------------------------------

assert.deepEqual(parseDentalLabs(null), []);
assert.deepEqual(parseDentalLabs({ labs: "not a list" }), []);
// A lab with no name is not a lab; it would render as a blank row in the picker.
assert.equal(parseDentalLabs({ labs: [{ id: "l1" }] }).length, 0);
assert.equal(parseDentalLabs({ labs: [{ name: "No id" }] }).length, 0);

const labs = parseDentalLabs({
  labs: [
    { id: "l1", name: "Cairo Lab", turnaroundDays: "5" },
    { id: "l2", name: "Zero Lab", turnaroundDays: 0 },
    { id: "l3", name: "Junk Lab", turnaroundDays: "abc" },
  ],
});
assert.equal(labs[0].turnaroundDays, 5);
// Zero would read as "same day" and make every case due the moment it was raised. An empty field
// means "we never recorded one", which is not the same claim.
assert.equal(labs[1].turnaroundDays, undefined);
assert.equal(labs[2].turnaroundDays, undefined);

// Nothing that reaches Firestore may carry `undefined`. The browser SDK rejects such a write
// outright, and because DentalLabsSettings round-trips this list straight back through setDoc, a
// single lab with no turnaround would have made the whole screen permanently unsavable — with an
// error that reads exactly like a permissions problem.
for (const lab of labs) {
  assert.ok(!("turnaroundDays" in lab) || typeof lab.turnaroundDays === "number",
    `sanitised lab must omit turnaroundDays rather than set it undefined: ${JSON.stringify(lab)}`);
}
for (const row of serializeDentalLabs([
  { id: "l1", name: "Cairo Lab", turnaroundDays: undefined, phone: undefined, notes: "x" },
  { id: "l2", name: "Second", turnaroundDays: 5 },
])) {
  for (const [k, v] of Object.entries(row)) {
    assert.notEqual(v, undefined, `serializeDentalLabs left ${k} undefined`);
  }
}
assert.equal(serializeDentalLabs([{ id: "l2", name: "Second", turnaroundDays: 5 }])[0].turnaroundDays, 5);

// --- per-lab price lists -------------------------------------------------------------------------

// The point of a price PER LAB: the clinic's own estimatedLabFee is one number for every lab, so
// it cannot know that one charges 600 for a crown and another 750. This can.
const priced = parseDentalLabs({
  labs: [
    {
      id: "l1",
      name: "Cairo Lab",
      prices: {
        zirconia: 600,
        emax: "750",          // a string from an old document still counts
        full_denture: 0,      // cleared: not priced, NOT free
        pfm: -50,             // nonsense
        unicorn_crown: 900,   // a work type that does not exist
      },
    },
    { id: "l2", name: "Nile Lab", prices: { zirconia: 750 } },
    { id: "l3", name: "Unpriced Lab" },
  ],
});

assert.equal(labPriceFor(priced[0], "zirconia"), 600);
assert.equal(labPriceFor(priced[0], "emax"), 750);
assert.equal(labPriceFor(priced[1], "zirconia"), 750, "the same work costs different money at different labs");
// An empty box means "we have never agreed a price", which is a different claim from "free". If
// this returned 0 the order would fill in as costing nothing.
assert.equal(labPriceFor(priced[0], "full_denture"), null);
assert.equal(labPriceFor(priced[0], "pfm"), null);
assert.equal(labPriceFor(priced[0], "night_guard"), null);
assert.equal(labPriceFor(priced[2], "zirconia"), null, "a lab with no price list at all");
assert.equal(labPriceFor(null, "zirconia"), null);
assert.equal(labPriceFor(priced[0], ""), null);
// A work type that no longer exists is dropped rather than carried forever, invisible in the
// settings screen and impossible to remove.
assert.ok(!("unicorn_crown" in (priced[0].prices || {})));
assert.equal(labPricedCount(priced[0]), 2);
assert.equal(labPricedCount(priced[2]), 0);

// A lab priced for nothing carries no empty object around.
assert.ok(!("prices" in priced[2]), "an unpriced lab should omit the key entirely");

// And nothing nested reaches Firestore as undefined — clearing a price box is the obvious way to
// produce one, and a nested undefined rejects the write exactly as a top-level one does.
const serializedPrices = serializeDentalLabs([
  { id: "l1", name: "Cairo Lab", prices: { zirconia: 600, emax: undefined, pfm: 0 } },
  { id: "l2", name: "Bare", prices: {} },
]);
assert.deepEqual(serializedPrices[0].prices, { zirconia: 600 });
assert.ok(!("prices" in serializedPrices[1]), "an emptied price table is dropped, not written as {}");
for (const row of serializedPrices) {
  for (const v of Object.values(row.prices || {})) assert.equal(typeof v, "number");
}

// --- option ids, not translated labels -----------------------------------------------------------

// These selects store the id. Storing the visible label meant a case raised in Arabic showed an
// empty box when reopened in English — and an empty controlled select displays its first option
// while holding nothing, so the form looked complete and saved blank.
assert.equal(optionLabel(RETENTION_OPTIONS, "screw", "en"), "Screw-retained");
assert.equal(optionLabel(RETENTION_OPTIONS, "screw", "ar"), "بمسمار");
assert.equal(optionLabel(RETENTION_OPTIONS, "", "en"), "");
// A value written before ids were stored is printed as it stands rather than blanked.
assert.equal(optionLabel(RETENTION_OPTIONS, "Screw-retained", "en"), "Screw-retained");

// Paper falls back rather than throwing: an old settings document must not stop an order printing.
assert.equal(parseLabPaper(null), DEFAULT_LAB_PAPER);
assert.equal(parseLabPaper({ paper: "a5" }), "a5");
assert.equal(parseLabPaper({ paper: "foolscap" }), DEFAULT_LAB_PAPER);
assert.equal(isLabOrderPaper("a4_two_up"), true);
assert.equal(isLabOrderPaper("legal"), false);

// --- the printed order ---------------------------------------------------------------------------

const clinic = { name: "Alpha Dental", phone: "0100", address: "Maadi", branchName: "Maadi Branch" };
// The layout takes rendered logo markup, not a Firebase-backed asset — which is what keeps this
// module importable without a browser or a clinic.
const noLogo = "";

const crown = {
  id: "c1",
  code: "MAD-0142",
  codeNumber: 142,
  branchCode: "MAD",
  branchId: "b1",
  branchName: "Maadi Branch",
  patientName: "Ahmed Fathy Mahmoud",
  patientFirstName: "Ahmed",
  doctorName: "Dr. Sara",
  labId: "l1",
  labName: "Cairo Lab",
  workType: "zirconia",
  workDescription: "2 x full crown",
  units: 2,
  teeth: [15, 14],
  bodyShade: "A2",
  cervicalShade: "A3",
  agreedPrice: 1400,
  sentVia: "driver",
  status: "at_lab",
  needsTryIn: false,
  dueDate: "2026-09-01",
  notes: "Light contact distal on 15.",
};

const crownHtml = buildLabOrderSrcDoc(crown, clinic, "data:image/png;base64,AAA", noLogo, "en", "a4_two_up");

// The code is on the paper, and so is the QR of it.
assert.ok(crownHtml.includes("MAD-0142"));
assert.ok(crownHtml.includes("data:image/png;base64,AAA"));
// The whole point of this feature: the first name goes, the full name stays in the building.
assert.ok(crownHtml.includes("Ahmed"));
assert.ok(!crownHtml.includes("Ahmed Fathy Mahmoud"));
// The fields a crown has. Two shades off the same VITA guide, not one flat colour: the cervical
// third is darker on a natural tooth, and a crown built to a single shade reads as a crown.
assert.ok(crownHtml.includes("Body shade"));
assert.ok(crownHtml.includes("A2"));
assert.ok(crownHtml.includes("Cervical shade"));
assert.ok(crownHtml.includes("A3"));
assert.ok(crownHtml.includes("1,400 EGP"));
// A driver signs for it.
assert.ok(crownHtml.includes("Driver signature"));
// Two-up is one sheet cut in half, not two @page rules, so the body appears twice on one A4.
assert.equal((crownHtml.match(/MAD-0142/g) || []).length >= 4, true);
assert.ok(crownHtml.includes("size: A4 portrait"));
assert.ok(crownHtml.includes("cut here"));
// The chart is the Palmer grid: positions counting outward from the midline with the quadrant
// cross drawn through it, NOT FDI codes. The ordered teeth are marked, the rest shown for context.
// The bracket is DRAWN around the number, not set beside it as a box-drawing glyph. An upper-right
// tooth takes the midline on its right and the occlusal line below it, so its mark carries exactly
// those two borders — get the pair wrong and the paper names a different quadrant.
assert.ok(
  /border-bottom:[^;]+;border-right:[^;]+;">5</.test(crownHtml),
  "upper-right 5 is drawn with its bottom and right lines"
);
assert.ok(/border-bottom:[^;]+;border-right:[^;]+;">4</.test(crownHtml));
assert.ok(!crownHtml.includes("5┘"), "no box-drawing glyphs on the page");
assert.ok(crownHtml.includes("FDI 15, 14"), "FDI kept small underneath, for a lab that works in it");
// The technician is told which half is which, because a chart faces the patient.
assert.ok(crownHtml.includes("Patient&#039;s right") || crownHtml.includes("Patient's right"));
assert.ok(!crownHtml.includes(">15<"), "no FDI codes in the chart cells");
assert.ok(!crownHtml.includes(">28<"));

// A guide is a different piece of paper entirely.
const guideCase = {
  ...crown,
  code: "MAD-0143",
  workType: "surgical_guide",
  bodyShade: "A2",
  cervicalShade: "A3",
  guideType: "Fully guided",
  implantSystem: "Dentium",
  sentVia: "digital",
  agreedPrice: 0,
};
const guideHtml = buildLabOrderSrcDoc(guideCase, clinic, "", noLogo, "en", "a4_full");

// Even though BOTH shades are stored on the record, a guide prints neither — the work type decides.
assert.ok(!guideHtml.includes("Body shade"));
assert.ok(!guideHtml.includes("Cervical shade"));
assert.ok(guideHtml.includes("Dentium"));
assert.ok(guideHtml.includes("Fully guided"));
// Nothing was handed to anybody, so there is no line for anybody to sign. A signature box nobody
// can fill in trains people to ignore the ones that matter.
assert.ok(!guideHtml.includes("Driver signature"));
assert.ok(guideHtml.includes("Sent as digital files"));
// A price of zero is not printed as "0 EGP".
assert.ok(!guideHtml.includes("EGP"));
assert.ok(guideHtml.includes("size: A4 portrait"));

// The primary grid is printed ONLY when the case involves one, and as a SECOND grid rather than a
// replacement — mixed dentition is ordinary.
const childCase = { ...crown, code: "MAD-0150", teeth: [55, 54] };
const childHtml = buildLabOrderSrcDoc(childCase, clinic, "", noLogo, "en", "a4_full");
assert.ok(
  /border-bottom:[^;]+;border-right:[^;]+;">E</.test(childHtml),
  "a primary upper-right tooth is drawn the same way, its letter inside the bracket"
);
assert.equal((childHtml.match(/border-collapse:collapse;/g) || []).length, 2, "both grids print");
assert.equal(
  (buildLabOrderSrcDoc(crown, clinic, "", noLogo, "en", "a4_full").match(/border-collapse:collapse;/g) || []).length,
  1,
  "an adult case prints one grid, not an empty child's chart"
);
// Mixed dentition prints both and names both.
const mixedHtml = buildLabOrderSrcDoc({ ...crown, teeth: [16, 55] }, clinic, "", noLogo, "en", "a4_full");
// An upper-right permanent 6 and a primary E, each drawn inside its own bracket.
assert.ok(/border-bottom:[^;]+;border-right:[^;]+;">6</.test(mixedHtml), "upper right 6");
assert.ok(/border-bottom:[^;]+;border-right:[^;]+;">E</.test(mixedHtml), "primary E");
assert.equal((mixedHtml.match(/border-collapse:collapse;/g) || []).length, 2);

// An upper-LEFT tooth mirrors it: the same two lines, but the midline on the other side. This is
// the pair that decides which half of the mouth the paper is talking about.
const upperLeftHtml = buildLabOrderSrcDoc({ ...crown, teeth: [26] }, clinic, "", noLogo, "en", "a4_full");
assert.ok(/border-bottom:[^;]+;border-left:[^;]+;">6</.test(upperLeftHtml), "upper LEFT 6 brackets left");
assert.ok(!/border-bottom:[^;]+;border-right:[^;]+;">6</.test(upperLeftHtml), "and not right");
// A lower tooth takes the occlusal line ABOVE it instead of below.
const lowerHtml = buildLabOrderSrcDoc({ ...crown, teeth: [46] }, clinic, "", noLogo, "en", "a4_full");
assert.ok(/border-top:[^;]+;border-right:[^;]+;">6</.test(lowerHtml), "lower right 6 brackets above");

// A5 is its own sheet size.
assert.ok(buildLabOrderSrcDoc(crown, clinic, "", noLogo, "en", "a5").includes("size: A5 portrait"));

// A remake says so on the paper, and names what it replaces.
const remake = { ...crown, code: "MAD-0144-R2", remakeOfId: "c1", remakeOfCode: "MAD-0142", remakeReason: "Shade too dark", remakeRound: 2 };
const remakeHtml = buildLabOrderSrcDoc(remake, clinic, "", noLogo, "en", "a4_full");
assert.ok(remakeHtml.includes("REMAKE"));
assert.ok(remakeHtml.includes("MAD-0142"));
assert.ok(remakeHtml.includes("Shade too dark"));

// Anything a human typed is escaped before it reaches the page.
const nasty = { ...crown, notes: '<script>alert("x")</script>', patientFirstName: "A&B" };
const nastyHtml = buildLabOrderSrcDoc(nasty, clinic, "", noLogo, "en", "a4_full");
assert.ok(!nastyHtml.includes("<script>"));
assert.ok(nastyHtml.includes("&lt;script&gt;"));
assert.ok(nastyHtml.includes("A&amp;B"));

// A case with no teeth says so rather than printing an empty chart.
const general = { ...crown, teeth: [] };
assert.ok(buildLabOrderSrcDoc(general, clinic, "", noLogo, "en", "a4_full").includes("No specific teeth"));

console.log(
  "✓ lab cases: codes, bag-number search, teeth, 12 work types, 20 VITA shades, stages, due dates, board counts, labs directory, per-lab price lists, and the printed order in 3 paper sizes"
);

// --- lab accounts: what the clinic owes ----------------------------------------------------------
//
// The single rule this section exists to protect: a lab payment is NOT a new expense. The lab fee
// was booked against profit the moment the treatment was saved, so paying the lab settles a debt
// already recorded. Nothing here touches the ledger, and if that ever changes these totals will be
// the only place the double-count is visible.

const acctCases = [
  // Delivered: you have the work, so you owe for it.
  { id: "1", labId: "L1", status: "back", agreedPrice: 600 },
  { id: "2", labId: "L1", status: "fitted", agreedPrice: 750 },
  // Still out: committed, not yet a debt.
  { id: "3", labId: "L1", status: "at_lab", agreedPrice: 400 },
  { id: "4", labId: "L1", status: "returned_to_lab", agreedPrice: 300 },
  { id: "5", labId: "L1", status: "tryin_back", agreedPrice: 200 },
  // Never left, or called off. Owed nothing either way.
  { id: "6", labId: "L1", status: "draft", agreedPrice: 900 },
  { id: "7", labId: "L1", status: "cancelled", agreedPrice: 900 },
  // Another lab entirely.
  { id: "8", labId: "L2", status: "fitted", agreedPrice: 1000 },
  // Delivered with no price agreed — deliberately NOT counted, and surfaced separately.
  { id: "9", labId: "L1", status: "back", agreedPrice: 0 },
  // A remake the lab owned: real work, no charge.
  { id: "10", labId: "L1", status: "fitted", agreedPrice: 0, remakeOfId: "1", remakeFault: "lab" },
];
const acctPayments = [
  { id: "p1", labId: "L1", amount: 500, date: "2026-08-10", method: "cash" },
  { id: "p2", labId: "L1", amount: 200, date: "2026-08-20", method: "transfer" },
  { id: "p3", labId: "L2", amount: 1000, date: "2026-08-21", method: "cash" },
];

const l1 = labAccountFor("L1", "Cairo Lab", acctCases, acctPayments);
assert.equal(l1.delivered, 1350, "only back + fitted count as owed");
assert.equal(l1.deliveredCount, 4, "two priced, one unpriced, one free remake");
assert.equal(l1.committed, 900, "at_lab + returned_to_lab + tryin_back");
assert.equal(l1.committedCount, 3);
assert.equal(l1.paid, 700);
assert.equal(l1.outstanding, 650);
assert.equal(l1.remakesTotal, 1);
assert.equal(l1.remakesAtLabCost, 1);

// One lab's cases never total against another lab's payments.
const l2 = labAccountFor("L2", "Nile Lab", acctCases, acctPayments);
assert.equal(l2.delivered, 1000);
assert.equal(l2.paid, 1000);
assert.equal(l2.outstanding, 0);

// Paying ahead reads as a negative balance rather than being clamped to zero — the clinic is owed.
assert.equal(
  labAccountFor("L2", "Nile Lab", acctCases, [...acctPayments, { id: "p4", labId: "L2", amount: 250, date: "2026-08-22", method: "cash" }]).outstanding,
  -250
);

assert.equal(isBillable({ status: "back" }), true);
assert.equal(isBillable({ status: "fitted" }), true);
assert.equal(isBillable({ status: "at_lab" }), false);
assert.equal(isBillable({ status: "cancelled" }), false);
assert.equal(isBillable({ status: "draft" }), false);

// The count that explains why a total and a lab's invoice disagree, before anyone assumes a bug.
const totals = labAccountsTotal([l1, l2], acctCases);
assert.equal(totals.delivered, 2350);
assert.equal(totals.outstanding, 650);
assert.equal(totals.unpriced, 2, "the unpriced delivery and the free remake both lack a price");

// --- the statement -------------------------------------------------------------------------------

// Deliveries and payments interleave by date with a running balance, because that is how a lab
// reads its own book — not two columns neither side can reconcile.
const stmt = buildStatement(
  "L1",
  [
    { id: "1", labId: "L1", status: "back", agreedPrice: 600, code: "MAD-0001", receivedAt: "2026-08-05", patientFirstName: "Ahmed", workType: "zirconia", teeth: [] },
    { id: "2", labId: "L1", status: "fitted", agreedPrice: 750, code: "MAD-0002", receivedAt: "2026-08-15", patientFirstName: "Mona", workType: "emax", teeth: [] },
  ],
  [{ id: "p1", labId: "L1", amount: 500, date: "2026-08-10", method: "cash" }],
  () => "work"
);
assert.equal(stmt.lines.length, 3);
assert.deepEqual(stmt.lines.map((l) => l.balance), [600, 100, 850]);
assert.equal(stmt.closing, 850);
assert.equal(stmt.closing, 1350 - 500, "closing balance is delivered minus paid");

// Paid on the day of delivery: the work prints before the money, so the balance never dips
// below zero, and the payment names the case and patient it was for (first name only).
const sameDay = buildStatement(
  "L1",
  [{ id: "1", labId: "L1", status: "back", agreedPrice: 600, code: "MAD-0009", receivedAt: "2026-08-05", patientFirstName: "Ahmed", workType: "zirconia", teeth: [] }],
  [{ id: "p1", labId: "L1", amount: 600, date: "2026-08-05", method: "cash", cases: [{ id: "1", code: "MAD-0009", patient: "Ahmed Samir", patientFirst: "Ahmed" }] }],
  () => "work",
  (p) => `Payment · ${p.method}`
);
assert.deepEqual(sameDay.lines.map((l) => l.balance), [600, 0]);
assert.equal(sameDay.lines[1].code, "MAD-0009");
assert.equal(sameDay.lines[1].patient, "Ahmed");
assert.equal(sameDay.lines[1].work, "Payment · cash");

assert.deepEqual(paidCaseIds([{ id: "p", labId: "L1", amount: 1, date: "", method: "", cases: [{ id: "c1", code: "", patient: "" }] }]), new Set(["c1"]));
// A lab payment's Finance expense: the whole amount, less what linked treatments already booked.
assert.equal(labPaymentExpenseAmount(2000, []), 2000, "a standalone order is a new cost");
assert.equal(labPaymentExpenseAmount(2000, [600]), 1400, "the booked lab fee is not counted twice");
assert.equal(labPaymentExpenseAmount(500, [600]), 0, "never a negative expense");
assert.equal(labPaymentExpenseAmount(2000, [0, NaN]), 2000, "an empty booked fee subtracts nothing");

assert.deepEqual(parseLabPaymentCases([{ id: "c1", code: "A", patient: "B" }, { code: "no id" }, null]), [{ id: "c1", code: "A", patient: "B" }]);

// The printed sheet carries the figures and says out loud what is missing from them.
const sheet = buildLabStatementSrcDoc({
  clinicName: "Alpha Dental",
  clinicPhone: "0100",
  account: l1,
  lines: stmt.lines,
  closing: stmt.closing,
  unpricedCount: 2,
  generatedOn: "2026-08-27",
  language: "en",
});
assert.ok(sheet.includes("Cairo Lab"));
assert.ok(sheet.includes("850"));
assert.ok(sheet.includes("MAD-0001"));
assert.ok(sheet.includes("size: A4 portrait"));
assert.ok(sheet.includes("2 delivered case(s) carry no agreed price"), "the disagreement is explained on the page");
// Nothing a human typed reaches the page unescaped.
assert.ok(
  !buildLabStatementSrcDoc({
    clinicName: '<script>x</script>', clinicPhone: "", account: l1, lines: [], closing: 0,
    unpricedCount: 0, generatedOn: "2026-08-27", language: "en",
  }).includes("<script>")
);

console.log("✓ lab accounts: what is owed vs merely committed, per-lab isolation, and a statement that reconciles");

// --- the message the lab receives ----------------------------------------------------------------
//
// The same facts as the printed order, sent ahead so the lab has them legibly when the paper
// arrives smudged — or when the case goes out as files and there is no paper at all. Both privacy
// rules from the sheet carry over, because a message travels further than a bag does.

const msgCase = {
  ...crown,
  code: "MAD-0200",
  patientName: "Ahmed Fathy Mahmoud",
  patientFirstName: "Ahmed",
  labName: "Cairo Lab",
  notes: "Light contact distal.",
};
const msg = buildLabOrderMessage(msgCase, "Alpha Dental", "en");

assert.ok(msg.includes("MAD-0200"));
assert.ok(msg.includes("Alpha Dental"));
assert.ok(msg.includes("Ahmed"));
// The rule that matters most: the full name does not leave the clinic, on paper OR in a message.
assert.ok(!msg.includes("Ahmed Fathy Mahmoud"), "a lab message carries the first name and the code");
assert.ok(msg.includes("Body shade: A2"));
assert.ok(msg.includes("Cervical shade: A3"));
assert.ok(msg.includes("1,400 EGP"));
assert.ok(msg.includes("Light contact distal."));
// Teeth read in Palmer here too — one notation everywhere the lab looks.
assert.ok(/Teeth: .*5.*4/.test(msg));

// Only the fields this work type wants. A guide sent a shade line invites somebody to go looking
// for an answer that was never given.
const guideMsg = buildLabOrderMessage(
  { ...msgCase, workType: "surgical_guide", implantSystem: "Dentium", guideType: "full", sentVia: "digital", agreedPrice: 0 },
  "Alpha Dental",
  "en"
);
assert.ok(!guideMsg.includes("Body shade"), "a guide has no shade");
assert.ok(!guideMsg.includes("Cervical shade"));
assert.ok(guideMsg.includes("Dentium"));
assert.ok(guideMsg.includes("Fully guided"), "the stored id is resolved to words");
assert.ok(guideMsg.includes("Files are being sent digitally"));
// A price of zero is not announced as "0 EGP" — an agreed nothing is said in the remake line.
assert.ok(!guideMsg.includes("EGP"));

// A remake says so, and names what it replaces.
const remakeMsg = buildLabOrderMessage({ ...msgCase, remakeOfCode: "MAD-0142" }, "Alpha Dental", "en");
assert.ok(remakeMsg.includes("REMAKE"));
assert.ok(remakeMsg.includes("MAD-0142"));

// Arabic is a translation, not a transliteration — and still carries the code and the first name.
const arMsg = buildLabOrderMessage(msgCase, "ألفا", "ar");
assert.ok(arMsg.includes("أمر معمل"));
assert.ok(arMsg.includes("MAD-0200"));
assert.ok(!arMsg.includes("Ahmed Fathy Mahmoud"));

// Never a blank line pile-up, whatever is missing: an order stripped to nothing must still read.
const bare = buildLabOrderMessage(
  { ...crown, code: "X-1", patientFirstName: "", patientName: "", notes: "", material: "", bodyShade: "", cervicalShade: "", agreedPrice: 0, dueDate: "", units: 0, teeth: [] },
  "",
  "en"
);
assert.ok(!/\n\n\n/.test(bare), "no run of blank lines");
assert.ok(bare.includes("X-1"));

// --- the bell -------------------------------------------------------------------------------------
//
// Absent preferences read as OFF. A clinic that has never opened the Alerts screen has not asked
// to be interrupted, and an alert nobody chose is the kind that teaches people to ignore the bell.
assert.equal(wantsLabReadyAlert(undefined), false);
assert.equal(wantsLabReadyAlert(null), false);
assert.equal(wantsLabReadyAlert({}), false);
assert.equal(wantsLabReadyAlert({ inApp: {} }), false);
assert.equal(wantsLabReadyAlert({ inApp: { labReady: false } }), false);
assert.equal(wantsLabReadyAlert({ inApp: { labReady: true } }), true);
// Another alert being on does not turn this one on.
assert.equal(wantsLabReadyAlert({ inApp: { patientArrival: true } }), false);
// The Alerts page's own answer is read, not only the old switch — and when both exist it wins.
assert.equal(wantsLabReadyAlert({ events: { labCaseBack: { push: true } } }), true);
assert.equal(wantsLabReadyAlert({ events: { labCaseBack: { bell: false, push: false } }, inApp: { labReady: true } }), false);

console.log("✓ lab phase 3: the lab's message keeps the patient's full name out of it, and the bell stays off until asked");

// --- the patient file's Lab tab --------------------------------------------------------------------
//
// One patient's cases: the ones still moving come first (they are why somebody opened the tab),
// newest first inside each group, and the counts above the list answer "is anything waiting for
// this patient" without reading the rows.
import { patientLabView } from "../src/lib/labCases.ts";
{
  const mk = (codeNumber, status, extra = {}) => ({ id: `c${codeNumber}`, code: `MAD-${codeNumber}`, codeNumber, status, teeth: [], needsTryIn: false, agreedPrice: 0, ...extra });
  const view = patientLabView(
    [
      mk(10, "fitted"),
      mk(11, "at_lab", { dueDate: "2026-11-01" }),
      mk(12, "cancelled"),
      mk(13, "back"),
      mk(14, "at_lab", { dueDate: "2026-11-20" }),
    ],
    "2026-11-11"
  );
  assert.deepEqual(view.rows.map((c) => c.codeNumber), [14, 13, 11, 12, 10], "open first, newest first in each group");
  assert.equal(view.open, 3);
  assert.equal(view.waiting, 1, "back at the clinic and not fitted");
  assert.equal(view.overdue, 1, "only a case still at the lab can be late");
  const empty = patientLabView([], "2026-11-11");
  assert.deepEqual(empty, { rows: [], open: 0, waiting: 0, overdue: 0 });
}
console.log("✓ patient file lab tab: open cases first, and the counts above them");

// --- a case raised from a treatment remembers the treatment ----------------------------------------
//
// The link is what stops a lab payment being counted twice: the treatment already booked its lab
// fee, and paying the lab for that case only costs Finance whatever is above it. A case that
// forgets where it came from is paid for in full a second time.
import { treatmentLinkFromSeed } from "../src/lib/labCases.ts";
assert.deepEqual(treatmentLinkFromSeed({ patientId: "p1", clinicalNoteId: "n1", ledgerId: "l1" }), { clinicalNoteId: "n1", ledgerId: "l1" });
assert.deepEqual(treatmentLinkFromSeed({ patientId: "p1", clinicalNoteId: "n1" }), { clinicalNoteId: "n1" }, "a treatment that was not charged has no ledger row");
assert.deepEqual(treatmentLinkFromSeed({ patientId: "p1" }), {}, "an order raised from the patient file has nothing to link");
assert.deepEqual(treatmentLinkFromSeed(null), {});
assert.deepEqual(treatmentLinkFromSeed(undefined), {});
console.log("✓ lab order from a treatment: the case keeps the treatment's note and ledger ids");

// --- the treatment card's one-tap button ----------------------------------------------------------
//
// One button, so it must be the step that normally comes next — never cancel, never "back to the
// lab" from a case that has already come home, and nothing at all once it is fitted.
import { quickLabStep, labCasesByNote } from "../src/lib/labCases.ts";
assert.equal(quickLabStep("draft", false), "at_lab");
assert.equal(quickLabStep("at_lab", false), "back");
assert.equal(quickLabStep("at_lab", true), "tryin_back", "a try-in case stops for the try-in first");
assert.equal(quickLabStep("tryin_back", true), "returned_to_lab", "after a try-in it usually goes back to the lab");
assert.equal(quickLabStep("returned_to_lab", true), "tryin_back");
assert.equal(quickLabStep("back", false), "fitted");
assert.equal(quickLabStep("fitted", false), null, "fitted is the end");
assert.equal(quickLabStep("cancelled", false), null, "a cancelled case is reopened on the Lab page, not from a card");
{
  const byNote = labCasesByNote([
    { id: "a", clinicalNoteId: "n1", status: "cancelled", codeNumber: 9 },
    { id: "b", clinicalNoteId: "n1", status: "at_lab", codeNumber: 3 },
    { id: "c", clinicalNoteId: "n2", status: "fitted", codeNumber: 4 },
    { id: "d", clinicalNoteId: "n2", status: "back", codeNumber: 7 },
    { id: "e", status: "at_lab", codeNumber: 8 },
    { id: "f", clinicalNoteId: "n3", status: "cancelled", codeNumber: 1 },
  ]);
  assert.equal(byNote.get("n1")?.id, "b", "a cancelled case never hides the live one");
  assert.equal(byNote.get("n2")?.id, "d", "an open remake wins over the fitted original");
  assert.equal(byNote.has("n3"), false, "a treatment whose only case was cancelled shows nothing");
  assert.equal(byNote.size, 2, "unlinked cases are skipped");
}
console.log("✓ treatment card: the one-tap lab step and which case a treatment shows");

// ── Type-or-pick fields (lab, work type, gum shade, implant system) ─────────────────────────
// The list under the field is the app's own, not the browser's: a phone drew the browser's
// version as a strip above the keyboard that nobody recognised as a drop-down.
{
  const labs = ["Madina Dental Lab", "Nile Prosthetics", "Al Madar"];
  assert.deepEqual(suggestionsFor(labs, ""), labs, "an empty field offers every choice");
  assert.deepEqual(suggestionsFor(labs, "  "), labs, "spaces count as empty");
  assert.deepEqual(suggestionsFor(labs, "nile prosthetics"), labs, "a field already holding a choice opens on the whole list");
  assert.deepEqual(suggestionsFor(labs, "mad"), ["Madina Dental Lab", "Al Madar"], "typing narrows; names starting with the text come first");
  assert.deepEqual(suggestionsFor(labs, "LAB"), ["Madina Dental Lab"], "matching ignores capitals");
  assert.deepEqual(suggestionsFor(labs, "zzz"), [], "a new name matches nothing, and is still allowed");
  assert.deepEqual(suggestionsFor(["زيركون", "فينير", "", "زيركون"], "زير"), ["زيركون"], "blanks and repeats are dropped");
}
console.log("✓ type-or-pick: which choices show under the field");

// ── Bridges ─────────────────────────────────────────────────────────────────────────────────
// "Zirconia on 16, 15, 14" is three crowns or one bridge, and only one of those can be made from
// the paper. The order says which, and which tooth is the one being replaced.
import { bridgeRuns, suggestBridge, bridgeGaps, cleanPontics, bridgeLines, bridgeGroups, bridgeWorkApplies } from "../src/lib/labBridge.ts";
import { toLabCase } from "../src/lib/labCases.ts";
{
  assert.deepEqual(bridgeRuns([14, 16, 15]), [[16, 15, 14]], "neighbours form one run, read in chart order");
  assert.deepEqual(bridgeRuns([11, 21]), [[11, 21]], "the two front teeth are neighbours across the midline");
  assert.deepEqual(bridgeRuns([14, 16]), [], "teeth with one between them are not neighbours");
  assert.deepEqual(bridgeRuns([16, 15, 14, 26]), [[16, 15, 14]], "a lone tooth elsewhere is not a run");
  assert.deepEqual(bridgeRuns([16, 15, 25, 26]), [[16, 15], [25, 26]], "two separate runs stay separate");
  assert.deepEqual(bridgeRuns([18, 48]), [], "upper and lower never join");
  assert.deepEqual(bridgeRuns([48, 38]), [], "the two ends of an arch are not neighbours");
  assert.deepEqual(bridgeRuns([41, 31]), [[41, 31]], "lower front teeth join across the midline");
  assert.deepEqual(bridgeRuns([55, 54]), [], "nobody bridges a child's teeth");
  assert.deepEqual(bridgeRuns([15, 15, 14]), [[15, 14]], "a tooth listed twice counts once");

  assert.deepEqual(suggestBridge([14, 15, 16], [15]), { bridge: true, pontics: [15] }, "a run over a missing tooth is a bridge");
  assert.deepEqual(suggestBridge([14, 15, 16], []), { bridge: false, pontics: [] }, "three teeth all present are three crowns");
  assert.deepEqual(suggestBridge([14, 16], [15]), { bridge: false, pontics: [] }, "the gap was not picked, so nothing is joined yet");
  assert.deepEqual(suggestBridge([15], [15]), { bridge: false, pontics: [] }, "one tooth is never a bridge");
  assert.deepEqual(suggestBridge([15, 14], [15, 14]), { bridge: false, pontics: [] }, "a run with nothing to hold it is not a bridge");
  assert.deepEqual(suggestBridge([14, 15, 16, 26], [15, 26]), { bridge: true, pontics: [15] }, "a missing tooth standing alone is not a pontic");
  assert.deepEqual(suggestBridge([16, 15], [15]), { bridge: true, pontics: [15] }, "one support and one replaced tooth is still a bridge");

  assert.deepEqual(bridgeGaps([14, 16], [15]), [15], "a missing tooth between two picked teeth is offered");
  assert.deepEqual(bridgeGaps([13, 16], [14, 15]), [15, 14], "a two-tooth gap is offered whole, in chart order");
  assert.deepEqual(bridgeGaps([13, 16], [15]), [], "a tooth still in the mouth between them means no bridge");
  assert.deepEqual(bridgeGaps([14, 15, 16], [15]), [], "a gap already picked is not offered again");
  assert.deepEqual(bridgeGaps([11, 22], [21]), [21], "a gap is found across the midline too");
  assert.deepEqual(bridgeGaps([16], [15]), [], "one picked tooth has no gap");

  assert.deepEqual(cleanPontics([14, 15, 16], [15, 26]), [15], "a pontic must be one of the joined teeth");
  assert.deepEqual(cleanPontics([14, 16], [15]), [], "no run, no pontic");
  assert.deepEqual(cleanPontics([16, 15, 14], [14, 15]), [15, 14], "pontics read in chart order");

  assert.equal(bridgeWorkApplies("zirconia"), true);
  assert.equal(bridgeWorkApplies("implant_crown"), true);
  assert.equal(bridgeWorkApplies("Veneer"), true, "work the clinic named itself can be joined too");
  assert.equal(bridgeWorkApplies("full_denture"), false, "a denture is not a bridge");
  assert.equal(bridgeWorkApplies("night_guard"), false);
  assert.equal(bridgeWorkApplies("surgical_guide"), false);

  const p = (n) => toPalmer(n).label;
  const ar = bridgeLines({ teeth: [14, 15, 16], bridge: true, pontics: [15] }, "ar");
  assert.equal(ar.length, 1);
  assert.ok(ar[0].includes("كوبري 3 وحدات"), ar[0]);
  // In an Arabic line the tooth marks sit inside a left-to-right island. Without it the bracket
  // lands on the other side of its number, which names the opposite side of the mouth.
  assert.ok(ar[0].includes(`دعامات: ⁦${p(16)} ${p(14)}⁩`), ar[0]);
  assert.ok(ar[0].includes(`بونتيك: ⁦${p(15)}⁩`), ar[0]);
  const en = bridgeLines({ teeth: [14, 15, 16], bridge: true, pontics: [15] }, "en");
  assert.ok(en[0].includes("Bridge, 3 units") && en[0].includes(`pontic: ${p(15)}`), en[0]);

  assert.deepEqual(bridgeLines({ teeth: [14, 15, 16], bridge: false, pontics: [] }, "ar"), [], "separate crowns need no line");
  assert.deepEqual(bridgeLines({ teeth: [14, 15, 16] }, "ar"), [], "an old order says nothing about bridges");
  assert.deepEqual(bridgeLines({ teeth: [14, 16], bridge: true, pontics: [] }, "en"), [], "joined with no neighbours is nothing");

  const joined = bridgeLines({ teeth: [11, 21], bridge: true, pontics: [] }, "en");
  assert.ok(joined[0].includes("Joined crowns, 2 units"), joined[0]);
  assert.ok(!joined[0].includes("pontic"), "no pontic named when none is marked");

  const mixed = bridgeLines({ teeth: [14, 15, 16, 26], bridge: true, pontics: [15] }, "en");
  assert.equal(mixed.length, 2, "the lone crown gets its own line so nobody joins it to the bridge");
  assert.ok(mixed[1].includes(`Single: ${p(26)}`), mixed[1]);
  assert.deepEqual(
    bridgeGroups({ teeth: [14, 15, 16, 26], bridge: true, pontics: [15] }),
    { groups: [{ teeth: [16, 15, 14], supports: [16, 14], pontics: [15] }], singles: [26] },
    "the same answer as data, for the paper to draw"
  );
  assert.equal(bridgeGroups({ teeth: [14, 15, 16] }), null);

  // What is stored is what comes back, and an order from before bridges reads as separate crowns.
  const read = toLabCase("x", { teeth: [14, 15, 16], bridge: true, pontics: [15, "16", "nope"] });
  assert.equal(read.bridge, true);
  assert.deepEqual(read.pontics, [15, 16]);
  const old = toLabCase("x", { teeth: [14, 15, 16] });
  assert.equal(old.bridge, false);
  assert.deepEqual(old.pontics, []);

  // The lab is told on both things it reads: the message and the paper.
  const bridgeCase = { ...crown, teeth: [16, 15, 14], units: 3, bridge: true, pontics: [15] };
  const bridgeMsg = buildLabOrderMessage(bridgeCase, "Alpha Dental", "ar");
  assert.ok(bridgeMsg.includes("كوبري 3 وحدات"), bridgeMsg);
  assert.ok(!buildLabOrderMessage(crown, "Alpha Dental", "ar").includes("كوبري"), "separate crowns are not called a bridge");
  const bridgeHtml = buildLabOrderSrcDoc(bridgeCase, clinic, "", noLogo, "en", "a4_full");
  assert.ok(bridgeHtml.includes("Bridge, 3 units"), "the printed order names the bridge");
  assert.ok(bridgeHtml.includes("كوبري 3 وحدات"), "in both languages, like the rest of the sheet");
  assert.ok(!bridgeHtml.includes("┘"), "teeth on paper are drawn in their bracket, never typed as a glyph");
  assert.ok(bridgeHtml.includes("data-pontic=\"15\""), "the replaced tooth is marked on the printed chart");
  assert.ok(!crownHtml.includes("data-pontic"), "no tooth is marked on an order that is not a bridge");
  assert.ok(!crownHtml.includes("Bridge,"));
}
console.log("✓ bridges: runs, the chart's missing teeth, and what the lab is told");

// ── The order fills itself ──────────────────────────────────────────────────────────────────
// The treatment already says what the work is, and the clinic's last order for it says which lab.
import { workTypeFromTreatment, prefillFromPast } from "../src/lib/labPrefill.ts";
{
  assert.equal(workTypeFromTreatment("Zirconia Crown"), "zirconia");
  assert.equal(workTypeFromTreatment("تاج زيركون"), "zirconia");
  assert.equal(workTypeFromTreatment("E-max veneer"), "emax");
  assert.equal(workTypeFromTreatment("Emax Crown"), "emax");
  assert.equal(workTypeFromTreatment("PFM Crown"), "pfm");
  assert.equal(workTypeFromTreatment("تاج بورسلين"), "pfm");
  assert.equal(workTypeFromTreatment("Porcelain veneer"), "", "a veneer is not porcelain on metal");
  assert.equal(workTypeFromTreatment("Zirconia crown on implant"), "implant_crown", "the implant decides the fields the lab needs");
  assert.equal(workTypeFromTreatment("تاج على زرعة"), "implant_crown");
  assert.equal(workTypeFromTreatment("Surgical guide"), "surgical_guide");
  assert.equal(workTypeFromTreatment("Complete denture"), "full_denture");
  assert.equal(workTypeFromTreatment("طقم كامل"), "full_denture");
  assert.equal(workTypeFromTreatment("طقم جزئي"), "partial_denture");
  assert.equal(workTypeFromTreatment("Night guard"), "night_guard");
  assert.equal(workTypeFromTreatment("Temporary crown"), "pmma");
  assert.equal(workTypeFromTreatment("Scaling and polishing"), "", "work nobody sends to a lab is left alone");
  assert.equal(workTypeFromTreatment(""), "");

  // Newest first, the way the form loads them.
  const past = [
    { labName: "Nile Lab", workType: "emax", workDescription: "Emax Crown" },
    { labName: "Cairo Lab", workType: "zirconia", workDescription: "Zirconia Crown" },
    { labName: "Old Lab", workType: "zirconia", workDescription: "Zirconia Crown" },
    { labName: "Delta Lab", workType: "Veneer", workDescription: "Smile design" },
    { labName: "", workType: "pfm", workDescription: "PFM Crown" },
  ];
  assert.deepEqual(prefillFromPast(past, "zirconia crown "), { workType: "zirconia", labName: "Cairo Lab" }, "the newest order for the same treatment wins");
  assert.deepEqual(prefillFromPast(past, "Smile design"), { workType: "Veneer", labName: "Delta Lab" }, "the clinic's own work name is remembered too");
  assert.deepEqual(prefillFromPast(past, "Zirconia Bridge"), { workType: "zirconia", labName: "Cairo Lab" }, "a new treatment goes where that kind of work last went");
  assert.deepEqual(prefillFromPast(past, "Night guard"), { workType: "night_guard", labName: "" }, "work never sent before names no lab");
  assert.deepEqual(prefillFromPast(past, "Scaling"), { workType: "", labName: "" });
  assert.deepEqual(prefillFromPast([], "Zirconia Crown"), { workType: "zirconia", labName: "" }, "a clinic's first order still gets its work type");
  assert.deepEqual(prefillFromPast(past, ""), { workType: "", labName: "" }, "an order with no treatment is not guessed");
  assert.deepEqual(prefillFromPast(past, "PFM Crown"), { workType: "pfm", labName: "" }, "an order that named no lab offers none");
}
console.log("✓ the order fills itself: work type from the treatment, lab from the last order");

// --- one visit, one bag --------------------------------------------------------------------------
//
// A dentist who does a crown and a veneer in one sitting sends one impression bag to one lab. The
// second offer used to overwrite the first, so one of the two orders was simply never raised. Each
// treatment still gets its own order (the lab's money is counted through that link); what is shared
// is everything a person does with their hands: one pass through the forms, one sheet, one message.
import { bagByLab, carryFromOrder, dropLabOffer, queueLabOffer } from "../src/lib/labBag.ts";
import { buildLabBagMessage } from "../src/lib/labMessages.ts";
import { buildLabBagSrcDoc } from "../src/lib/labOrderHtml.ts";
{
  const a = { clinicalNoteId: "n1", workDescription: "Zirconia Crown", teeth: [16] };
  const b = { clinicalNoteId: "n2", workDescription: "Veneer", teeth: [11] };
  assert.deepEqual(queueLabOffer(queueLabOffer([], a), b), [a, b], "a second offer waits behind the first");
  const again = queueLabOffer([a, b], { ...a, units: 2 });
  assert.equal(again.length, 2, "the same treatment offered again is not listed twice");
  assert.equal(again[0].units, 2, "and its newer facts take the older one's place");
  assert.deepEqual(dropLabOffer([a, b], a), [b]);
  assert.deepEqual(dropLabOffer(dropLabOffer([a, b], a), a), [b], "answering one offer twice never drops the next one");
  assert.deepEqual(dropLabOffer([a, b], null), [a, b]);
  const loose = { workDescription: "typed by hand" };
  assert.deepEqual(dropLabOffer([loose, b], loose), [b], "an offer with no treatment behind it is still its own");

  // What the next form in the same bag starts from.
  assert.deepEqual(carryFromOrder(crown), {
    labName: "Cairo Lab",
    dueDate: "2026-09-01",
    bodyShade: "A2",
    cervicalShade: "A3",
    sendNow: true,
  });
  assert.equal(carryFromOrder({ ...crown, status: "draft" }).sendNow, false, "a bag being kept back keeps the next order back too");
  assert.deepEqual(
    carryFromOrder({ ...crown, dueDate: undefined, bodyShade: undefined, cervicalShade: undefined }),
    { labName: "Cairo Lab", dueDate: "", bodyShade: "", cervicalShade: "", sendNow: true }
  );

  // A bag is the orders going to one lab. Two labs are two bags, each in the order it was raised.
  const veneer = { ...crown, id: "c2", code: "MAD-0143", codeNumber: 143, workType: "emax", workDescription: "Veneer", teeth: [11], units: 1, notes: "" };
  const guard = { ...crown, id: "c3", code: "MAD-0144", codeNumber: 144, labId: "l2", labName: "Delta Lab", workType: "night_guard", teeth: [], notes: "" };
  assert.deepEqual(
    bagByLab([crown, guard, veneer]).map((g) => [g.labName, g.cases.map((c) => c.code)]),
    [["Cairo Lab", ["MAD-0142", "MAD-0143"]], ["Delta Lab", ["MAD-0144"]]]
  );
  assert.equal(
    bagByLab([{ ...crown, labId: "" }, { ...veneer, labId: "", labName: " cairo lab " }]).length,
    1,
    "a lab typed by hand is the same lab however it was spelled"
  );
  assert.deepEqual(bagByLab([]), []);

  // One message for the bag.
  assert.equal(
    buildLabBagMessage([crown], "Alpha Dental", "en"),
    buildLabOrderMessage(crown, "Alpha Dental", "en"),
    "a bag of one is the ordinary order message"
  );
  const bagMsg = buildLabBagMessage([crown, veneer], "Alpha Dental", "en");
  assert.ok(bagMsg.includes("MAD-0142") && bagMsg.includes("MAD-0143"), "every code is in the message");
  assert.ok(/2 orders/.test(bagMsg), "the lab is told how many jobs to look for");
  assert.equal(bagMsg.split("Alpha Dental").length - 1, 1, "who it is from is said once");
  assert.equal(bagMsg.split("Patient: Ahmed").length - 1, 1, "and so is the patient");
  assert.ok(!bagMsg.includes("Ahmed Fathy Mahmoud"), "still the first name only");
  assert.ok(bagMsg.includes("Zirconia") && /E\.?max/i.test(bagMsg), "each job says what it is");
  assert.ok(bagMsg.indexOf("MAD-0142") < bagMsg.indexOf("MAD-0143"), "in the order they were raised");
  assert.ok(buildLabBagMessage([crown, veneer], "ألفا", "ar").includes("كيس واحد · أمرين معمل"), "said in Arabic too, two the way Arabic says two");
  assert.ok(buildLabBagMessage([crown, veneer, guard], "ألفا", "ar").includes("كيس واحد · 3 أوامر معمل"));

  // One sheet for the bag: two orders share an A4, each on its own half with its own code and QR.
  const qr = (labCase, tag) => ({ labCase, qrDataUrl: `data:image/png;base64,${tag}` });
  const sheets = (html) => (html.match(/class="sheet[ "]/g) || []).length;
  const bagHtml = buildLabBagSrcDoc([qr(crown, "AAA"), qr(veneer, "BBB")], clinic, noLogo, "en", "a4_full");
  assert.equal(sheets(bagHtml), 1, "two jobs print on one sheet");
  assert.ok(bagHtml.includes("MAD-0142") && bagHtml.includes("MAD-0143"));
  assert.ok(bagHtml.includes("base64,AAA") && bagHtml.includes("base64,BBB"), "each job keeps its own QR");
  assert.equal((bagHtml.match(/class="half"/g) || []).length, 2);
  assert.ok(!bagHtml.includes("Ahmed Fathy Mahmoud"));
  assert.equal(
    sheets(buildLabBagSrcDoc([qr(crown, "A"), qr(veneer, "B"), qr({ ...veneer, code: "MAD-0145" }, "C")], clinic, noLogo, "en", "a4_two_up")),
    2,
    "a third job takes a second sheet"
  );
  assert.equal(
    sheets(buildLabBagSrcDoc([qr(crown, "A"), qr(guard, "B")], clinic, noLogo, "en", "a4_two_up")),
    2,
    "two labs never share a sheet: the paper goes in the bag"
  );
  const a5Bag = buildLabBagSrcDoc([qr(crown, "A"), qr(veneer, "B")], clinic, noLogo, "en", "a5");
  assert.ok(a5Bag.includes("size: A5 portrait"));
  assert.equal(sheets(a5Bag), 2, "A5 paper holds one job a page");

  // A sheet of two halves is held to one page. The cut line is a 1px border on top of two halves
  // that already fill the paper, and it used to push a blank second page out after every order.
  assert.ok(bagHtml.includes('class="sheet cut"'), "a pair is held to its page");
  assert.ok(crownHtml.includes('class="sheet cut"'), "and so is a single order printed two-up");
  assert.ok(
    !buildLabOrderSrcDoc(crown, clinic, "", noLogo, "en", "a4_full").includes('class="sheet'),
    "a full-page order may still run on to a second page"
  );
}
console.log("✓ one visit, one bag: no offer lost, the next form starts filled, one sheet and one message per lab");

// --- the Arabic printed order ---------------------------------------------------------------------
//
// The sheet is laid out right-to-left for an Arabic clinic, and three things on it must not simply
// mirror. A tooth chart is read facing the patient in every language, so the patient's right stays
// on the LEFT of the page: mirrored, the chart disagreed with the Palmer marks printed under it and
// with the picker on screen. The written teeth belong under that chart, not against the next
// column's labels. And the code sits beside its QR, with the gap between the two.
{
  const arHtml = buildLabOrderSrcDoc(crown, clinic, "data:image/png;base64,AAA", noLogo, "ar", "a4_full");
  const enHtml = buildLabOrderSrcDoc(crown, clinic, "data:image/png;base64,AAA", noLogo, "en", "a4_full");
  assert.ok(arHtml.includes('dir="rtl"'), "the sheet itself is right-to-left");
  const chartTables = (html) => (html.match(/<table dir="ltr" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">/g) || []).length;
  assert.equal(chartTables(arHtml), 1, "the tooth chart keeps the patient's right on the left of the page");
  assert.equal(chartTables(enHtml), 1);
  assert.ok(arHtml.indexOf("Patient&#39;s right") < arHtml.indexOf("Patient&#39;s left") || arHtml.indexOf("Patient's right") < arHtml.indexOf("Patient's left"));
  assert.ok(/text-align:right;" dir="ltr"><span[^>]*>5<\/span>/.test(arHtml), "the written teeth sit under the chart");
  assert.ok(/text-align:right;" dir="ltr">FDI 15, 14/.test(arHtml), "and so does the FDI line");
  assert.ok(!/text-align:right;" dir="ltr">FDI/.test(enHtml), "an English sheet is laid out as before");
  assert.ok(arHtml.includes('style="float:left;"') && !arHtml.includes('style="float:right;"'), "the code block goes to the far side from the clinic name");
  assert.ok(enHtml.includes('style="float:right;"'));
  assert.ok(arHtml.includes("padding-left:8px;vertical-align:middle;"), "the gap is between the QR and the code, not outside them");
  assert.ok(enHtml.includes("padding-right:8px;vertical-align:middle;"));
}
console.log("✓ the Arabic printed order: chart not mirrored, teeth under the chart, code beside its QR");

// --- a treatment is deleted, and it had a lab order ----------------------------------------------
//
// The order used to stay behind, "at the lab", pointing at a treatment that no longer existed. An
// order that has not come back is cancelled with its treatment: nothing was delivered, so nothing
// is owed, and a cancelled order can be reopened. One that IS back stays exactly as it is, because
// the work is in the building and the lab is owed for it whatever happened to the treatment.
import { labCaseFateOnTreatmentDelete, labDeleteNotice, labDeleteWarning } from "../src/lib/labCases.ts";
{
  const fate = (status, needsTryIn = false) => labCaseFateOnTreatmentDelete({ status, needsTryIn });
  assert.equal(fate("draft"), "cancel");
  assert.equal(fate("at_lab"), "cancel");
  assert.equal(fate("tryin_back", true), "cancel");
  assert.equal(fate("returned_to_lab"), "cancel");
  assert.equal(fate("back"), "keep", "delivered work is owed for");
  assert.equal(fate("fitted"), "keep");
  assert.equal(fate("cancelled"), "none", "an order already cancelled is left alone");

  assert.equal(labDeleteNotice({ cancelled: [], kept: [] }, "ar"), "", "no lab order, nothing to say");
  const arCancelled = labDeleteNotice({ cancelled: ["B1-0003"], kept: [] }, "ar");
  assert.ok(arCancelled.includes("B1-0003") && arCancelled.includes("اتلغى"));
  const arKept = labDeleteNotice({ cancelled: [], kept: ["B1-0004"] }, "ar");
  assert.ok(arKept.includes("B1-0004") && arKept.includes("حساب المعمل"));
  const both = labDeleteNotice({ cancelled: ["B1-0003"], kept: ["B1-0004"] }, "en");
  assert.ok(both.includes("B1-0003") && both.includes("B1-0004") && /cancelled/i.test(both) && /stays/i.test(both));

  // Said before the delete too, when the screen already knows about the order.
  const note = { clinicalNoteId: "n1", needsTryIn: false };
  assert.equal(labDeleteWarning([], "n1", "ar"), "");
  assert.equal(labDeleteWarning([{ ...note, code: "B1-0003", status: "cancelled" }], "n1", "ar"), "");
  assert.equal(labDeleteWarning([{ ...note, code: "B1-0003", status: "at_lab", clinicalNoteId: "other" }], "n1", "ar"), "");
  const warn = labDeleteWarning(
    [{ ...note, code: "B1-0003", status: "at_lab" }, { ...note, code: "B1-0004", status: "back" }],
    "n1",
    "ar"
  );
  assert.ok(warn.includes("B1-0003") && warn.includes("هيتلغي"), "says which order will be cancelled");
  assert.ok(warn.includes("B1-0004") && warn.includes("هيفضل"), "and which one stays");
}
console.log("✓ deleting a treatment: its lab order is cancelled if still out, kept if already back");

// --- the driver's round, and the visit the work has to be back for -------------------------------
//
// Two moments the board did not serve. The lab's driver arrives: he takes today's bags and brings
// back finished work, usually several at once, and each used to be found and ticked one by one.
// And the day before a fitting, somebody should already know the crown is still at the lab.
import {
  buildChaseMessage,
  buildPickupMessage,
  draftsWaiting,
  leavingToday,
  outAtLab,
  receiveStep,
  roundLabs,
  visitsAtRisk,
} from "../src/lib/labRounds.ts";
import { buildPickupSheetSrcDoc } from "../src/lib/labPickupHtml.ts";
import { SHADE_ROWS } from "../src/lib/labCases.ts";
{
  const TODAY = "2026-11-14";
  const noon = (day) => `${day}T12:00:00`;
  const sent = (over) => ({ ...crown, status: "at_lab", sentAt: TODAY, events: [{ status: "at_lab", at: noon(TODAY) }], ...over });
  const a = sent({ id: "a", code: "MAD-0301", dueDate: "2026-11-20" });
  const old = sent({ id: "o", code: "MAD-0290", sentAt: "2026-11-05", events: [{ status: "at_lab", at: noon("2026-11-05") }], dueDate: "2026-11-10" });
  const again = sent({
    id: "r", code: "MAD-0280", sentAt: "2026-11-01", dueDate: "2026-11-18",
    status: "returned_to_lab",
    events: [{ status: "at_lab", at: noon("2026-11-01") }, { status: "tryin_back", at: noon("2026-11-10") }, { status: "returned_to_lab", at: noon(TODAY) }],
  });
  const draft = sent({ id: "d", code: "MAD-0302", status: "draft", sentAt: undefined, events: [{ status: "draft", at: noon(TODAY) }] });
  const home = sent({ id: "h", code: "MAD-0270", status: "back", events: [{ status: "at_lab", at: noon("2026-11-01") }, { status: "back", at: noon(TODAY) }] });
  const other = sent({ id: "x", code: "MAD-0303", labId: "l2", labName: "Delta Lab", needsTryIn: true, dueDate: "2026-11-16" });
  const all = [a, old, again, draft, home, other];

  // What the driver takes: sent today for the first time, or going back to the lab today.
  assert.deepEqual(leavingToday(all, TODAY).map((c) => c.code), ["MAD-0301", "MAD-0280", "MAD-0303"]);
  assert.deepEqual(leavingToday([{ ...a, events: [] }], TODAY).map((c) => c.code), ["MAD-0301"], "a record with no history still has its sent date");
  assert.deepEqual(draftsWaiting(all).map((c) => c.code), ["MAD-0302"], "a draft has not left: it is offered, not assumed");

  // What he might be bringing back: everything out at that lab, the late ones first.
  assert.deepEqual(outAtLab(all, TODAY).map((c) => c.code), ["MAD-0290", "MAD-0303", "MAD-0280", "MAD-0301"]);
  assert.equal(receiveStep(a), "back");
  assert.equal(receiveStep(other), "tryin_back", "work that needs a try-in comes back as a try-in");
  assert.equal(receiveStep(again), "back");
  assert.equal(receiveStep(home), null, "only work that is out can be received");
  assert.equal(receiveStep(draft), null);

  // One line per lab, so the screen can ask "which driver is here?".
  assert.deepEqual(roundLabs(all, TODAY), [
    { key: "id:l1", labId: "l1", labName: "Cairo Lab", leaving: 2, drafts: 1, out: 3 },
    { key: "id:l2", labId: "l2", labName: "Delta Lab", leaving: 1, drafts: 0, out: 1 },
  ]);
  assert.deepEqual(roundLabs([home], TODAY), [], "a lab with nothing out and nothing leaving is not listed");

  // The handover, as a message and as paper.
  const pickup = buildPickupMessage([a, again], "Alpha Dental", "en", TODAY);
  assert.ok(pickup.includes("MAD-0301") && pickup.includes("MAD-0280") && /2 cases/.test(pickup));
  assert.ok(pickup.includes("Alpha Dental") && !pickup.includes("Ahmed Fathy Mahmoud"), "first names only, as on every lab paper");
  assert.ok(buildPickupMessage([a, again], "ألفا", "ar", TODAY).includes("حالتين"), "two the way Arabic says two");
  assert.ok(buildPickupMessage([a], "ألفا", "ar", TODAY).includes("حالة واحدة"));
  const sheet = buildPickupSheetSrcDoc({ labName: "Cairo <Lab>", cases: [a, again], clinic, language: "en", date: TODAY });
  assert.ok(sheet.includes("MAD-0301") && sheet.includes("MAD-0280"));
  assert.ok(sheet.includes("Cairo &lt;Lab&gt;") && !sheet.includes("<Lab>"), "nothing typed reaches the page unescaped");
  assert.ok(!sheet.includes("Ahmed Fathy Mahmoud"));
  assert.ok(/Driver signature/i.test(sheet), "the driver signs for what he took");
  assert.ok(sheet.includes("size: A4 portrait"));

  // Tomorrow's fitting, and the crown that is not back for it.
  const appt = (over) => ({ id: "ap1", patientId: "p1", patientName: "Ahmed Fathy", date: "2026-11-15", time: "15:00", status: "Confirmed", ...over });
  const mine = [{ ...a, patientId: "p1" }, { ...home, patientId: "p1" }, { ...draft, patientId: "p2" }, { ...other, patientId: "p3", status: "tryin_back" }];
  const risk = visitsAtRisk(
    mine,
    [appt({}), appt({ id: "ap2", patientId: "p2", date: TODAY, time: "10:00" }), appt({ id: "ap3", patientId: "p3" }), appt({ id: "ap4", patientId: "p9" })],
    TODAY
  );
  assert.deepEqual(
    risk.map((r) => [r.when, r.appointment.id, r.labCase.code]),
    [["today", "ap2", "MAD-0302"], ["tomorrow", "ap1", "MAD-0301"]],
    "today before tomorrow; work that is back, or back for its try-in, is not a risk"
  );
  assert.deepEqual(visitsAtRisk(mine, [appt({ status: "Cancelled" }), appt({ status: "No Show" })], TODAY), [], "a visit that is not happening needs nothing");
  assert.deepEqual(visitsAtRisk(mine, [appt({ date: "2026-11-16" })], TODAY), [], "the day after tomorrow is not yet urgent");
  const chase = buildChaseMessage(risk[1], "Alpha Dental", "en");
  assert.ok(chase.includes("MAD-0301") && chase.includes("15:00") && /tomorrow/i.test(chase) && !chase.includes("Fathy"));
  assert.ok(buildChaseMessage(risk[0], "ألفا", "ar").includes("النهارده"));

  // Shade buttons: every shade the list offers is on a row, once.
  assert.deepEqual(SHADE_ROWS.flat().slice().sort(), [...TOOTH_SHADES].sort(), "the buttons and the list are the same shades");
  assert.ok(SHADE_ROWS.every((row) => row.length <= 5), "a row fits a phone");
}
console.log("✓ the driver's round: what leaves, what comes back together, the paper, and the visit at risk");

// ── W9: Waiting for the desk, bridge kind, change requests, shade photo ────────────────────
// The owner's top rule: an old case reads, shows and saves exactly as before. The new status is
// first in the list, so the fallback for a missing or unknown status must still be Draft.
import {
  LAB_CASE_STATUSES as W9_STATUSES,
  BRIDGE_KINDS,
  bridgeKindLabel,
  pendingChangeRequests,
  remakeLabel,
  statusLabel as w9StatusLabel,
  quickLabStep as w9QuickStep,
  dueStateFor as w9DueState,
} from "../src/lib/labCases.ts";
{
  // The new status, first, in both languages.
  assert.equal(W9_STATUSES[0].id, "requested");
  assert.equal(W9_STATUSES[0].en, "Waiting for the desk");
  assert.equal(W9_STATUSES[0].ar, "مستنية الاستقبال");
  assert.equal(W9_STATUSES[0].atLab, false, "not at the lab yet: never overdue");
  assert.equal(W9_STATUSES[0].closed, false);
  assert.deepEqual(
    W9_STATUSES.map((s) => s.id),
    ["requested", "draft", "at_lab", "tryin_back", "returned_to_lab", "back", "fitted", "cancelled"],
    "the old order is kept after the new first status"
  );

  // An old case with no status, an empty one or a status nobody knows is still a Draft.
  for (const odd of [undefined, null, "", "weird", "REQUESTED "]) {
    assert.equal(statusFor(odd).id, "draft", `statusFor(${JSON.stringify(odd)}) falls back to draft`);
  }
  assert.equal(w9StatusLabel(undefined, "en"), "Draft");
  assert.equal(w9StatusLabel("weird", "ar"), "مسودة");
  assert.equal(statusFor("requested").id, "requested");

  // Moves.
  assert.deepEqual(nextStatuses("requested", false), ["at_lab", "draft", "cancelled"]);
  assert.deepEqual(nextStatuses("requested", true), ["at_lab", "draft", "cancelled"]);
  assert.deepEqual(nextStatuses("draft", false), ["at_lab", "cancelled"], "draft moves unchanged");
  assert.equal(w9QuickStep("requested", false), null, "a desk order is completed in the case window, not by a quick button");
  assert.equal(w9DueState({ status: "requested", dueDate: "2026-01-01" }, "2026-12-09"), "none");

  // An old document parses exactly as it did before W9 (this literal is today's parse).
  const oldDoc = {
    code: "MAD-0142", codeNumber: 142, branchCode: "MAD", branchId: "b1", branchName: "Maadi",
    patientId: "p1", patientName: "Mona Adel", patientFirstName: "Mona",
    labId: "L1", labName: "Cairo Lab", workType: "zirconia", teeth: [16, "15"],
    agreedPrice: 450, sentVia: "driver", status: "at_lab", needsTryIn: false,
    sentAt: "2026-11-01", dueDate: "2026-11-08",
    events: [{ status: "at_lab", at: "2026-11-01T10:00:00.000Z", by: "Hagar" }],
    createdAt: "2026-11-01T10:00:00.000Z", updatedAt: "2026-11-01T10:00:00.000Z",
    createdAtServer: { seconds: 1, nanoseconds: 0 },
  };
  const todaysParse = {
    id: "c1", code: "MAD-0142", codeNumber: 142, branchCode: "MAD", branchId: "b1", branchName: "Maadi",
    patientId: "p1", patientName: "Mona Adel", patientFirstName: "Mona", patientPhone: undefined,
    doctorId: undefined, doctorName: undefined, clinicalNoteId: undefined, ledgerId: undefined,
    labId: "L1", labName: "Cairo Lab", workType: "zirconia", workDescription: undefined, units: undefined,
    teeth: [16, 15], bridge: false, pontics: [],
    bodyShade: undefined, cervicalShade: undefined, gumShade: undefined, material: undefined,
    implantSystem: undefined, implantPlatform: undefined, abutmentType: undefined, retention: undefined,
    guideType: undefined, sleeveSystem: undefined, notes: undefined,
    agreedPrice: 450, sentVia: "driver", status: "at_lab", needsTryIn: false,
    sentAt: "2026-11-01", dueDate: "2026-11-08", receivedAt: undefined, fittedAt: undefined,
    events: [{ status: "at_lab", at: "2026-11-01T10:00:00.000Z", by: "Hagar" }],
    remakeOfId: undefined, remakeOfCode: undefined, remakeReason: undefined, remakeFault: undefined, remakeRound: undefined,
    createdAt: "2026-11-01T10:00:00.000Z", createdBy: undefined, updatedAt: "2026-11-01T10:00:00.000Z",
  };
  assert.deepStrictEqual(toLabCase("c1", oldDoc), todaysParse, "an old case parses exactly as before");
  const bareOld = toLabCase("c2", {});
  assert.equal(bareOld.status, "draft", "a case with no status at all is a Draft");
  assert.ok(!("bridgeKind" in bareOld) && !("shadePhoto" in bareOld) && !("changeRequests" in bareOld), "no new keys on an old case");
  assert.equal(toLabCase("c3", { status: "weird" }).status, "weird", "an unknown stored status is kept as stored");

  // Bridge kind: four kinds, labels in both languages, junk dropped.
  assert.deepEqual(BRIDGE_KINDS.map((k) => k.id), ["normal", "cantilever", "implant", "maryland"]);
  assert.deepEqual(BRIDGE_KINDS.map((k) => k.en), ["Normal", "Cantilever", "On implants", "Maryland"]);
  assert.deepEqual(BRIDGE_KINDS.map((k) => k.ar), ["عادي", "كانتيليفر", "على زرعات", "ماريلاند"]);
  assert.equal(bridgeKindLabel("implant", "en"), "On implants");
  assert.equal(bridgeKindLabel("maryland", "ar"), "ماريلاند");
  assert.equal(bridgeKindLabel(undefined, "en"), "");
  assert.equal(bridgeKindLabel("junk", "en"), "");
  assert.equal(toLabCase("b", { bridge: true, bridgeKind: "cantilever" }).bridgeKind, "cantilever");
  assert.ok(!("bridgeKind" in toLabCase("b", { bridge: true, bridgeKind: "spaceship" })), "an unknown kind is dropped");
  assert.ok(!("bridgeKind" in toLabCase("b", { bridge: true, bridgeKind: 4 })));

  // Shade photo: kept whole, or not at all.
  const photo = { path: "clinics/K/lab/c1/shade-1.jpg", url: "https://x/y.jpg", at: "2026-12-09T10:00:00.000Z", byName: "Dr Ali" };
  assert.deepEqual(toLabCase("s", { shadePhoto: photo }).shadePhoto, photo);
  assert.deepEqual(
    toLabCase("s", { shadePhoto: { path: "p", url: "u", at: 5 } }).shadePhoto,
    { path: "p", url: "u", at: "", byName: "" },
    "a missing name or odd time reads as empty, the photo still shows"
  );
  assert.ok(!("shadePhoto" in toLabCase("s", { shadePhoto: { url: "u" } })), "no path: dropped");
  assert.ok(!("shadePhoto" in toLabCase("s", { shadePhoto: "u" })));

  // Change requests: good rows kept, junk dropped; pending ones listed oldest first.
  const reqs = [
    { id: "r1", text: "Shade A3 not A2", byUid: "u1", byName: "Dr Ali", at: 100, status: "pending" },
    { id: "r2", text: "Shorter margin", byUid: "u1", byName: "Dr Ali", at: 50, status: "done", decidedByName: "Hagar", decidedAt: 60 },
    { id: "r3", text: "Add a stain", byUid: "u1", byName: "Dr Ali", at: 70, status: "pending" },
    { id: "r4", text: "x", byUid: "u1", byName: "Dr Ali", at: 80, status: "maybe" },
    { text: "no id", byUid: "u1", at: 1, status: "pending" },
    { id: "r5", text: "  ", byUid: "u1", at: 1, status: "pending" },
    null,
    "junk",
  ];
  const parsed = toLabCase("r", { changeRequests: reqs }).changeRequests;
  assert.deepEqual(parsed.map((r) => r.id), ["r1", "r2", "r3"]);
  assert.deepEqual(parsed[1], reqs[1]);
  assert.deepEqual(parsed[0], reqs[0], "no undefined keys on a pending request");
  assert.deepEqual(pendingChangeRequests({ changeRequests: parsed }).map((r) => r.id), ["r3", "r1"]);
  assert.deepEqual(pendingChangeRequests({}), []);
  assert.ok(!("changeRequests" in toLabCase("r", { changeRequests: "junk" })));
  assert.ok(!("changeRequests" in toLabCase("r", { changeRequests: [] })), "an empty list adds no key");

  // Remake numbering stays as it is on the website; the app's wording is a helper.
  assert.equal(formatLabCode("MAD", 144, 2), "MAD-0144-R2");
  assert.equal(formatLabCode("MAD", 142), "MAD-0142");
  assert.equal(formatLabCode("MAD", 142, 1), "MAD-0142");
  assert.equal(remakeLabel(undefined, "en"), "");
  assert.equal(remakeLabel(1, "en"), "");
  assert.equal(remakeLabel(2, "en"), "Remake 2");
  assert.equal(remakeLabel(3, "ar"), "إعادة 3");
}
console.log("✓ W9 model: Waiting for the desk, an old case is still a Draft, bridge kind, change requests, shade photo, remake wording");

// ── W9 review: which case a fitting fits by itself ─────────────────────────────────────────
import { autoFitPicks, receivedDayOf } from "../src/lib/labCases.ts";
{
  const c = (id, teeth, receivedAt, extra = {}) => ({ id, status: "back", teeth, receivedAt, codeNumber: 1, events: [], ...extra });
  assert.equal(receivedDayOf({ receivedAt: "2026-12-01" }), "2026-12-01");
  assert.equal(receivedDayOf({ events: [{ status: "back", at: "2026-11-02T10:00:00Z" }, { status: "back", at: "2026-12-03T10:00:00Z" }, { status: "fitted", at: "2026-12-05T10:00:00Z" }] }), "2026-12-03");
  assert.equal(receivedDayOf({}), "", "no day known");
  const ids = (xs) => xs.map((x) => x.id).sort();
  const day = "2026-12-09";
  assert.deepEqual(ids(autoFitPicks([c("O", [46], "2026-11-25"), c("R", [46], "2026-12-05")], new Set(["O"]), [46], day)), ["R"], "a remade original is skipped");
  assert.deepEqual(ids(autoFitPicks([c("S", [47], "2026-08-11")], new Set(), [47], day)), [], "120 days old: left for a person");
  assert.deepEqual(ids(autoFitPicks([c("S", [47], "2026-09-10")], new Set(), [47], day)), ["S"], "90 days old: still fitted");
  assert.deepEqual(ids(autoFitPicks([c("a", [37], "2026-12-01"), c("b", [37], "2026-12-06")], new Set(), [37], day)), ["b"], "newest on the tooth");
  assert.deepEqual(ids(autoFitPicks([c("a", [36, 37], "2026-12-01"), c("b", [37], "2026-12-06")], new Set(), [36, 37], day)), ["a", "b"], "per tooth");
  assert.deepEqual(ids(autoFitPicks([c("x", [16], "")], new Set(), [16], day)), [], "no return day: left for a person");
  assert.deepEqual(ids(autoFitPicks([c("x", [16], "2026-12-01", { status: "at_lab" })], new Set(), [16], day)), [], "not back");
  assert.deepEqual(ids(autoFitPicks([c("x", [16], "2026-12-20")], new Set(), [16], day)), [], "came back after the treatment's day");
}
console.log("✓ W9 review: a fitting fits only the newest case back on that tooth, never a remade original, within 90 days");

// ── W9 review: an automatic Fitted event is stored without words, and said in the reader's language ──
import { labEventNote } from "../src/lib/labCases.ts";
{
  const auto = toLabCase("e", { events: [{ status: "fitted", at: "2026-12-09T10:00:00.000Z", by: "Hagar", auto: true, service: "Crown cementation" }] }).events[0];
  assert.deepEqual(auto, { status: "fitted", at: "2026-12-09T10:00:00.000Z", by: "Hagar", auto: true, service: "Crown cementation" });
  assert.equal(labEventNote(auto, "en"), "Fitted automatically — Crown cementation");
  assert.equal(labEventNote(auto, "ar"), "اتركّبت تلقائياً — Crown cementation");
  // Old events read and render exactly as before.
  const old = toLabCase("e", { events: [{ status: "cancelled", at: "x", by: "Hagar", note: "Treatment deleted" }, { status: "back", at: "y" }] }).events;
  assert.deepEqual(old, [{ status: "cancelled", at: "x", by: "Hagar", note: "Treatment deleted" }, { status: "back", at: "y" }]);
  assert.equal(labEventNote(old[0], "ar"), "Treatment deleted");
  assert.equal(labEventNote(old[1], "en"), "");
  assert.ok(!("auto" in toLabCase("e", { events: [{ status: "fitted", at: "z", auto: "yes" }] }).events[0]), "only a real true");
}
console.log("✓ W9 review: automatic Fitted events, old events unchanged");

// ── W9 review: the lab report leaves desk orders out ────────────────────────────────────────
// A dentist's order waiting for the desk has no lab yet and has gone nowhere: no "—" lab row, no
// status line, not in the total. (Kept here: tests/reportSuite.test.mts is not in CI.)
import { labStats } from "../src/lib/reports/opsStats.ts";
{
  const LC = [
    { id: "l1", status: "fitted", labId: "L1", labName: "Smile Lab", agreedPrice: 500, sentAt: "2026-09-01", receivedAt: "2026-09-06", workType: "zirconia" },
    { id: "l4", status: "draft", labId: "L2", labName: "Other", agreedPrice: 900, workType: "pmma" },
  ];
  const before = labStats(LC, [], "2026-09-27");
  const withDesk = labStats([...LC, { id: "l5", status: "requested", agreedPrice: 0, workType: "zirconia", teeth: [16] }], [], "2026-09-27");
  assert.deepEqual(withDesk, before, "a desk order changes nothing in the lab report");
  assert.ok(!withDesk.byLab.some((l) => l.labName === "—"), "no nameless lab row");
  assert.ok(!withDesk.byStatus.some((b) => b.status === "requested"));
  assert.ok(before.byLab.some((l) => l.labName === "Other"), "a draft still counts, as before");
}
console.log("✓ W9 review: the lab report leaves desk orders out");
