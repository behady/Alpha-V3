// Lab case rules shared by the browser writer (labCaseWrite.ts) and the server writer
// (server/labCaseServer.ts): desk-website Part 4.
//
// The failures that matter: a move the Lab page would never offer (fitted straight from the lab
// when a try-in is needed, anything but "reopen" from cancelled); a second "Back at clinic"
// rewriting the day the work first came in; a Dentist's order carrying the lab fee or the lab;
// an `undefined` in a write, which Firestore rejects; `agreedPrice: 0` (a free remake) dropped;
// a photo path from another clinic or another case accepted; and, above all, the refactor
// changing what the website writes. The "same as before" checks below keep a copy of the code
// that used to be inline in labCaseWrite.ts and compare.
//
// Every name and number here is made up.
//
// Run with tsx: npm run test:lab-rules
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DESK_ONLY_FIELDS,
  FIRST_CASE_NUMBER,
  LAB_CREATE_STATUSES,
  buildLabAdvanceBody,
  buildLabChangeRequest,
  buildLabUpdateBody,
  buildNewLabCasePayload,
  buildRemakeInput,
  canAdvance,
  canCreateWithStatus,
  canRemakeFrom,
  cleanLabChangeText,
  cleanLabNote,
  compactLabFields,
  dentistMayAdvance,
  isLabDocId,
  isLabPhotoPathFor,
  labCaseBranchCode,
  labCounterKey,
  labCreateSentAt,
  labDayOr,
  labMissingForStage,
  labPhotoField,
  labPriceOrNull,
  needsLabToAdvance,
  nextLabCaseNumber,
  pickLabClearable,
  pickLabEditableFields,
  stripDeskOnlyCleared,
  stripDeskOnlyFields,
  type NewLabCaseInput,
} from "../src/lib/labCaseRules";
import {
  DEFAULT_BRANCH_CODE,
  LAB_CASE_STATUSES,
  formatLabCode,
  nextStatuses,
  statusFor,
  toLabCase,
  type LabCase,
  type LabCaseEvent,
  type LabCaseStatus,
} from "../src/lib/labCases";
import { labShadePhotoPath, labSlipPhotoPath } from "../src/lib/storagePaths";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`  ok  ${name}`);
}

const STAMP = "2026-12-11T09:30:00.000Z";
const DAY = "2026-12-11";

/** Fails on any `undefined` anywhere in a value that is about to be written. */
function assertNoUndefined(value: unknown, where = "payload") {
  if (value === undefined) assert.fail(`${where} is undefined`);
  if (Array.isArray(value)) value.forEach((v, i) => assertNoUndefined(v, `${where}[${i}]`));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) assertNoUndefined(v, `${where}.${k}`);
  }
}

// ---------------------------------------------------------------------------
// The code that used to be inline in labCaseWrite.ts, copied as it was (minus the server
// timestamp), so the shared rules can be compared against it.
// ---------------------------------------------------------------------------

function legacyCompact<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    out[k] = typeof v === "string" ? v.trim() : v;
  }
  return out;
}

function legacyCreatePayload(input: NewLabCaseInput, codeNumber: number, stamp: string): Record<string, unknown> {
  const branchCode = (input.branchCode || DEFAULT_BRANCH_CODE).toUpperCase();
  const code = formatLabCode(branchCode, codeNumber, input.remakeRound);
  const firstEvent: LabCaseEvent = {
    status: input.status,
    at: stamp,
    ...(input.createdBy ? { by: input.createdBy } : {}),
  };
  return {
    ...legacyCompact({
      code,
      codeNumber,
      branchCode,
      branchId: input.branchId,
      branchName: input.branchName,
      patientId: input.patientId,
      patientName: input.patientName,
      patientFirstName: input.patientFirstName,
      patientPhone: input.patientPhone,
      doctorId: input.doctorId,
      doctorName: input.doctorName,
      clinicalNoteId: input.clinicalNoteId,
      ledgerId: input.ledgerId,
      labId: input.labId,
      labName: input.labName,
      workType: input.workType,
      workDescription: input.workDescription,
      units: input.units,
      bodyShade: input.bodyShade,
      cervicalShade: input.cervicalShade,
      gumShade: input.gumShade,
      material: input.material,
      implantSystem: input.implantSystem,
      implantPlatform: input.implantPlatform,
      abutmentType: input.abutmentType,
      retention: input.retention,
      guideType: input.guideType,
      sleeveSystem: input.sleeveSystem,
      notes: input.notes,
      sentAt: input.sentAt,
      dueDate: input.dueDate,
      remakeOfId: input.remakeOfId,
      remakeOfCode: input.remakeOfCode,
      remakeReason: input.remakeReason,
      remakeFault: input.remakeFault,
      remakeRound: input.remakeRound,
      createdBy: input.createdBy,
      bridgeKind: input.bridge === true ? input.bridgeKind : undefined,
    }),
    teeth: Array.isArray(input.teeth) ? input.teeth : [],
    ...(input.bridge === true ? { bridge: true, pontics: Array.isArray(input.pontics) ? input.pontics : [] } : {}),
    agreedPrice: Number(input.agreedPrice) || 0,
    sentVia: input.sentVia === "digital" ? "digital" : "driver",
    status: input.status,
    needsTryIn: input.needsTryIn === true,
    events: [firstEvent],
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function legacyUpdateBody(patch: Partial<LabCase>, cleared: string[], stamp: string) {
  const body: Record<string, unknown> = { ...legacyCompact(patch as Record<string, unknown>), updatedAt: stamp };
  for (const key of cleared) body[key] = "";
  if (Array.isArray(patch.teeth)) body.teeth = patch.teeth;
  if (patch.bridge !== undefined) {
    body.bridge = patch.bridge === true;
    body.pontics = patch.bridge === true && Array.isArray(patch.pontics) ? patch.pontics : [];
  }
  if (patch.agreedPrice !== undefined) body.agreedPrice = Number(patch.agreedPrice) || 0;
  if (patch.needsTryIn !== undefined) body.needsTryIn = patch.needsTryIn === true;
  return body;
}

function legacyAdvanceBody(labCase: LabCase, next: LabCaseStatus, options: { by?: string; note?: string }, stamp: string, day: string) {
  const event: LabCaseEvent = {
    status: next,
    at: stamp,
    ...(options?.by ? { by: options.by } : {}),
    ...(options?.note ? { note: options.note } : {}),
  };
  const body: Record<string, unknown> = { status: next, events: [...(labCase.events || []), event], updatedAt: stamp };
  if (statusFor(next).atLab && !labCase.sentAt) body.sentAt = day;
  if (next === "back" && !labCase.receivedAt) body.receivedAt = day;
  if (next === "fitted" && !labCase.fittedAt) body.fittedAt = day;
  return body;
}

function legacyRemakeInput(original: LabCase, options: { reason: string; fault: LabCase["remakeFault"]; dueDate?: string; agreedPrice?: number; by?: string }, day: string): NewLabCaseInput {
  const round = Math.max(2, (original.remakeRound || 1) + 1);
  return {
    branchCode: original.branchCode, branchId: original.branchId, branchName: original.branchName,
    patientId: original.patientId, patientName: original.patientName, patientFirstName: original.patientFirstName,
    patientPhone: original.patientPhone, doctorId: original.doctorId, doctorName: original.doctorName,
    clinicalNoteId: original.clinicalNoteId, ledgerId: original.ledgerId, labId: original.labId, labName: original.labName,
    workType: original.workType, workDescription: original.workDescription, units: original.units, teeth: original.teeth,
    bridge: original.bridge, pontics: original.pontics, bridgeKind: original.bridgeKind,
    bodyShade: original.bodyShade, cervicalShade: original.cervicalShade, gumShade: original.gumShade, material: original.material,
    implantSystem: original.implantSystem, implantPlatform: original.implantPlatform, abutmentType: original.abutmentType,
    retention: original.retention, guideType: original.guideType, sleeveSystem: original.sleeveSystem, notes: original.notes,
    agreedPrice: options.agreedPrice ?? 0, sentVia: original.sentVia, status: "at_lab", needsTryIn: original.needsTryIn,
    sentAt: day, dueDate: options.dueDate, remakeOfId: original.id, remakeOfCode: original.code,
    remakeReason: options.reason, remakeFault: options.fault, remakeRound: round, createdBy: options.by,
  };
}

/** What the shared builder writes, minted the way createLabCase mints. */
function sharedCreatePayload(input: NewLabCaseInput, codeNumber: number, stamp: string) {
  const branchCode = labCaseBranchCode(input.branchCode);
  const code = formatLabCode(branchCode, codeNumber, input.remakeRound);
  return buildNewLabCasePayload(input, { code, codeNumber, branchCode, stamp });
}

// ---------------------------------------------------------------------------
// Sample orders (made up)
// ---------------------------------------------------------------------------

const crownOrder: NewLabCaseInput = {
  branchCode: "mad",
  branchId: "branch-a",
  branchName: "Test Branch A",
  patientId: "pt-001",
  patientName: "Karim Testname",
  patientFirstName: "Karim",
  patientPhone: " 01000000001 ",
  doctorId: "dr-01",
  doctorName: "Dr Example",
  labId: "lab-1",
  labName: "Sample Lab",
  workType: "zirconia",
  workDescription: "2 x crown",
  units: 2,
  teeth: [15, 14],
  bodyShade: "A2",
  cervicalShade: "",
  gumShade: undefined,
  material: "Zirconia",
  notes: "   ",
  agreedPrice: 900,
  sentVia: "driver",
  status: "at_lab",
  needsTryIn: false,
  sentAt: DAY,
  dueDate: "2026-12-18",
  createdBy: "Desk User",
};

const bridgeOrder: NewLabCaseInput = {
  branchCode: "",
  branchId: "",
  branchName: "",
  labId: "",
  labName: "",
  workType: "pfm",
  teeth: [24, 25, 26],
  bridge: true,
  pontics: [25],
  bridgeKind: "normal",
  agreedPrice: 0,
  sentVia: "digital",
  status: "requested",
  needsTryIn: true,
  sentAt: undefined,
  units: Number.NaN,
};

const separateCrownsWithKind: NewLabCaseInput = {
  branchCode: "Br2",
  branchId: "b2",
  branchName: "Test Branch B",
  labId: "lab-2",
  labName: "Another Lab",
  workType: "emax",
  teeth: [11],
  bridge: false,
  bridgeKind: "maryland",
  agreedPrice: "350" as unknown as number,
  sentVia: "driver",
  status: "draft",
  needsTryIn: false,
};

const sparseOrder = {
  branchCode: "X",
  status: "draft",
  workType: "zirconia",
} as unknown as NewLabCaseInput;

const storedCase: LabCase = toLabCase("case-1", {
  code: "MAD-0007",
  codeNumber: 7,
  branchCode: "MAD",
  branchId: "branch-a",
  branchName: "Test Branch A",
  patientId: "pt-001",
  patientName: "Karim Testname",
  patientFirstName: "Karim",
  labId: "lab-1",
  labName: "Sample Lab",
  workType: "zirconia",
  teeth: [36],
  agreedPrice: 700,
  sentVia: "driver",
  status: "back",
  needsTryIn: false,
  sentAt: "2026-12-01",
  receivedAt: "2026-12-05",
  events: [
    { status: "at_lab", at: "2026-12-01T08:00:00.000Z", by: "Desk User" },
    { status: "back", at: "2026-12-05T08:00:00.000Z" },
  ],
});

console.log("labCaseRules");

// ---------------------------------------------------------------------------
// Same as before: the refactor changes nothing the website writes
// ---------------------------------------------------------------------------

check("create payload = the old inline createLabCase payload, for every sample", () => {
  for (const [i, input] of [crownOrder, bridgeOrder, separateCrownsWithKind, sparseOrder].entries()) {
    assert.deepEqual(sharedCreatePayload(input, 42 + i, STAMP), legacyCreatePayload(input, 42 + i, STAMP), `sample ${i}`);
  }
});

check("create payload = the old one for a remake input too (code -R2 and the pointer back)", () => {
  const input = buildRemakeInput(storedCase, { reason: "Open margin", fault: "lab", agreedPrice: 0, by: "Desk User" }, DAY);
  const shared = sharedCreatePayload(input, 12, STAMP);
  assert.deepEqual(shared, legacyCreatePayload(input, 12, STAMP));
  assert.equal(shared.code, "MAD-0012-R2");
  assert.equal(shared.remakeOfId, "case-1");
  assert.equal(shared.remakeOfCode, "MAD-0007");
  assert.equal(shared.status, "at_lab");
  assert.equal(shared.sentAt, DAY);
});

check("remake input = the old inline createRemake input (rounds 2 and 3, price given or not)", () => {
  const opts = [
    { reason: "Shade off", fault: "lab" as const },
    { reason: "Broke", fault: "patient" as const, dueDate: "2026-12-20", agreedPrice: 250, by: "Desk User" },
  ];
  for (const o of opts) {
    assert.deepEqual(buildRemakeInput(storedCase, o, DAY), legacyRemakeInput(storedCase, o, DAY));
    const second = { ...storedCase, remakeRound: 2 };
    assert.deepEqual(buildRemakeInput(second, o, DAY), legacyRemakeInput(second, o, DAY));
    assert.equal(buildRemakeInput(second, o, DAY).remakeRound, 3);
  }
});

check("update body = the old inline updateLabCase body (clears, bridge off, price, try-in)", () => {
  const samples: Array<[Partial<LabCase>, string[]]> = [
    [{ bodyShade: "A3", notes: " rush " }, []],
    [{ bodyShade: "", gumShade: "" }, ["bodyShade", "gumShade"]],
    [{ bridge: false, pontics: [25] }, []],
    [{ bridge: true, pontics: [25], teeth: [24, 25, 26] }, []],
    [{ agreedPrice: 0, needsTryIn: false }, []],
    [{ agreedPrice: "120" as unknown as number, needsTryIn: true, units: 0 }, ["dueDate"]],
  ];
  for (const [patch, cleared] of samples) {
    assert.deepEqual(buildLabUpdateBody(patch, cleared, STAMP), legacyUpdateBody(patch, cleared, STAMP));
  }
});

check("advance body = the old inline advanceLabCase body, for every move the Lab page offers", () => {
  const variants: LabCase[] = [
    storedCase,
    { ...storedCase, sentAt: undefined, receivedAt: undefined, fittedAt: undefined, events: [] },
    { ...storedCase, fittedAt: "2026-12-06" },
  ];
  for (const c of variants) {
    for (const s of LAB_CASE_STATUSES) {
      for (const opts of [{}, { by: "Desk User" }, { by: "Desk User", note: "Driver late" }]) {
        assert.deepEqual(
          buildLabAdvanceBody(c, s.id, { stamp: STAMP, day: DAY, ...opts }),
          legacyAdvanceBody(c, s.id, opts, STAMP, DAY)
        );
      }
    }
  }
});

check("compactLabFields = the old compact()", () => {
  const sample = { a: " x ", b: "", c: "  ", d: undefined, e: null, f: 0, g: Number.NaN, h: Infinity, i: false, j: [], k: { z: 1 } };
  assert.deepEqual(compactLabFields(sample), legacyCompact(sample));
  assert.deepEqual(compactLabFields(sample), { a: "x", f: 0, i: false, j: [], k: { z: 1 } });
});

check("labCaseWrite.ts keeps every export and uses the shared rules", () => {
  const write = readFileSync(new URL("../src/lib/labCaseWrite.ts", import.meta.url), "utf8");
  for (const fn of [
    "mintLabCaseNumber", "createLabCase", "updateLabCase", "advanceLabCase", "askLabChange",
    "decideLabChange", "setLabShadePhoto", "uploadLabShadePhoto", "createRemake",
  ]) {
    assert.match(write, new RegExp(`export async function ${fn}\\(`), fn);
  }
  assert.match(write, /export type \{ CreatedLabCase, NewLabCaseInput \} from "@\/lib\/labCaseRules"/);
  for (const fn of ["buildNewLabCasePayload", "buildLabUpdateBody", "buildLabAdvanceBody", "buildRemakeInput", "nextLabCaseNumber", "labCounterKey"]) {
    assert.match(write, new RegExp(`${fn}\\(`), `labCaseWrite calls ${fn}`);
  }
});

check("labCaseRules.ts stays pure: no Firebase import", () => {
  const rules = readFileSync(new URL("../src/lib/labCaseRules.ts", import.meta.url), "utf8");
  assert.doesNotMatch(rules, /from "firebase/);
  assert.doesNotMatch(rules, /firebase-admin/);
});

// ---------------------------------------------------------------------------
// The code on the bag
// ---------------------------------------------------------------------------

check("counter key and next number match mintLabCaseNumber's rules", () => {
  assert.equal(labCounterKey("mad"), "MAD");
  assert.equal(labCounterKey("m-a d"), "MAD");
  assert.equal(labCounterKey(""), DEFAULT_BRANCH_CODE);
  assert.equal(labCounterKey("--"), DEFAULT_BRANCH_CODE);
  assert.equal(labCaseBranchCode("mad"), "MAD");
  assert.equal(labCaseBranchCode(undefined), DEFAULT_BRANCH_CODE);
  assert.equal(nextLabCaseNumber(undefined), FIRST_CASE_NUMBER);
  assert.equal(nextLabCaseNumber(null), FIRST_CASE_NUMBER);
  assert.equal(nextLabCaseNumber("junk"), FIRST_CASE_NUMBER);
  assert.equal(nextLabCaseNumber(0), FIRST_CASE_NUMBER);
  assert.equal(nextLabCaseNumber(41), 42);
  assert.equal(nextLabCaseNumber("41"), 42);
});

check("a case is created only in a starting stage", () => {
  assert.deepEqual([...LAB_CREATE_STATUSES], ["requested", "draft", "at_lab"]);
  for (const s of ["requested", "draft", "at_lab"]) assert.equal(canCreateWithStatus(s), true, s);
  for (const s of ["back", "fitted", "cancelled", "tryin_back", "returned_to_lab", "", undefined, "nonsense"]) {
    assert.equal(canCreateWithStatus(s), false, String(s));
  }
});

// ---------------------------------------------------------------------------
// Review Focus 1: moves the case can't make
// ---------------------------------------------------------------------------

check("canAdvance is exactly nextStatuses, for every pair and both try-in settings", () => {
  for (const from of LAB_CASE_STATUSES) {
    for (const to of LAB_CASE_STATUSES) {
      for (const tryIn of [true, false]) {
        assert.equal(canAdvance(from.id, to.id, tryIn), nextStatuses(from.id, tryIn).includes(to.id), `${from.id} -> ${to.id} (${tryIn})`);
      }
    }
  }
});

check("refused: fitted straight from the lab, try-in without one, the same stage again, junk", () => {
  assert.equal(canAdvance("at_lab", "fitted", true), false);
  assert.equal(canAdvance("at_lab", "fitted", false), false);
  assert.equal(canAdvance("at_lab", "tryin_back", false), false, "no try-in on a case that needs none");
  assert.equal(canAdvance("at_lab", "tryin_back", true), true);
  assert.equal(canAdvance("back", "back", false), false);
  assert.equal(canAdvance("at_lab", "nonsense", false), false);
  assert.equal(canAdvance("nonsense", "at_lab", false), false);
  assert.equal(canAdvance("", "at_lab", false), false);
  assert.equal(canAdvance("at_lab", "", false), false);
  assert.equal(canAdvance("back", "fitted", false), true);
});

check("from cancelled: only Reopen (back to draft), like the Lab page; nothing else", () => {
  for (const s of LAB_CASE_STATUSES) {
    for (const tryIn of [true, false]) assert.equal(canAdvance("cancelled", s.id, tryIn), s.id === "draft", s.id);
  }
});

check("sending needs a lab named", () => {
  assert.equal(needsLabToAdvance("at_lab", ""), true);
  assert.equal(needsLabToAdvance("at_lab", "   "), true);
  assert.equal(needsLabToAdvance("returned_to_lab", undefined), true);
  assert.equal(needsLabToAdvance("at_lab", "Sample Lab"), false);
  assert.equal(needsLabToAdvance("back", ""), false);
  assert.equal(needsLabToAdvance("requested", ""), false);
  assert.equal(needsLabToAdvance("draft", ""), false);
});

check("the server path: a lab stage needs the lab id as well as the name (I1)", () => {
  for (const s of LAB_CASE_STATUSES) {
    assert.equal(labMissingForStage(s.id, "lab-1", "Sample Lab"), false, s.id);
    assert.equal(labMissingForStage(s.id, "", "Sample Lab"), s.atLab, `${s.id} name only`);
    assert.equal(labMissingForStage(s.id, "lab-1", " "), s.atLab, `${s.id} id only`);
    assert.equal(labMissingForStage(s.id, undefined, undefined), s.atLab, `${s.id} none`);
  }
});

check("a Dentist's only move is back → fitted (I2)", () => {
  for (const a of LAB_CASE_STATUSES) {
    for (const b of LAB_CASE_STATUSES) assert.equal(dentistMayAdvance(a.id, b.id), a.id === "back" && b.id === "fitted", `${a.id}→${b.id}`);
  }
  assert.equal(dentistMayAdvance(null, "fitted"), false);
});

// ---------------------------------------------------------------------------
// Review Focus 2: first dates are kept
// ---------------------------------------------------------------------------

check("each stage's date is set on its first arrival only", () => {
  const fresh = { events: [], sentAt: undefined, receivedAt: undefined, fittedAt: undefined };
  assert.equal(buildLabAdvanceBody(fresh, "at_lab", { stamp: STAMP, day: DAY }).sentAt, DAY);
  assert.equal(buildLabAdvanceBody(fresh, "returned_to_lab", { stamp: STAMP, day: DAY }).sentAt, DAY);
  assert.equal(buildLabAdvanceBody(fresh, "back", { stamp: STAMP, day: DAY }).receivedAt, DAY);
  assert.equal(buildLabAdvanceBody(fresh, "fitted", { stamp: STAMP, day: DAY }).fittedAt, DAY);
  const tryIn = buildLabAdvanceBody(fresh, "tryin_back", { stamp: STAMP, day: DAY });
  assert.equal("sentAt" in tryIn || "receivedAt" in tryIn || "fittedAt" in tryIn, false);

  const again = buildLabAdvanceBody(storedCase, "returned_to_lab", { stamp: STAMP, day: DAY });
  assert.equal("sentAt" in again, false, "a second trip keeps the first sent day");
  const backAgain = buildLabAdvanceBody(storedCase, "back", { stamp: STAMP, day: DAY });
  assert.equal("receivedAt" in backAgain, false, "a second Back keeps the first received day");
});

check("two Back taps in a row: two events, the first day kept", () => {
  const atLab = { ...storedCase, status: "at_lab" as const, receivedAt: undefined };
  const first = buildLabAdvanceBody(atLab, "back", { stamp: "2026-12-11T09:00:00.000Z", day: "2026-12-11", by: "Desk User" });
  const afterFirst = { ...atLab, ...(first as Partial<LabCase>) };
  const second = buildLabAdvanceBody(afterFirst, "back", { stamp: "2026-12-12T09:00:00.000Z", day: "2026-12-12", by: "Desk User" });
  assert.equal(first.receivedAt, "2026-12-11");
  assert.equal("receivedAt" in second, false);
  const events = second.events as LabCaseEvent[];
  assert.equal(events.length, atLab.events!.length + 2);
  assert.deepEqual(events.slice(-2).map((e) => e.status), ["back", "back"]);
});

check("the event log is appended, never replaced; the stored list is not changed", () => {
  const before = JSON.stringify(storedCase.events);
  const body = buildLabAdvanceBody(storedCase, "fitted", { stamp: STAMP, day: DAY, by: "Desk User", note: "Fine" });
  const events = body.events as LabCaseEvent[];
  assert.equal(events.length, 3);
  assert.deepEqual(events[2], { status: "fitted", at: STAMP, by: "Desk User", note: "Fine" });
  assert.equal(JSON.stringify(storedCase.events), before);
  assertNoUndefined(body, "advance body");
});

check("the caller's day is used only when it is a real yyyy-mm-dd", () => {
  assert.equal(labDayOr("2026-12-09", DAY), "2026-12-09");
  assert.equal(labDayOr(" 2026-12-09 ", DAY), "2026-12-09");
  for (const bad of ["", undefined, null, "9/12/2026", "2026-12-9", 20261209, "2026-12-09T10:00"]) {
    assert.equal(labDayOr(bad, DAY), DAY, String(bad));
  }
});

// ---------------------------------------------------------------------------
// Review Focus 3: a Dentist cannot set the desk's fields
// ---------------------------------------------------------------------------

check("Dentist create: the four desk fields, sentVia and sentAt dropped; always requested", () => {
  const sent = { ...crownOrder } as unknown as Record<string, unknown>;
  const out = stripDeskOnlyFields(sent, "create");
  for (const k of [...DESK_ONLY_FIELDS, "sentVia", "sentAt"]) assert.equal(k in out, false, k);
  assert.equal(out.status, "requested");
  assert.equal(out.bodyShade, "A2", "clinical fields stay");
  assert.deepEqual(out.teeth, [15, 14]);
  assert.equal(sent.agreedPrice, 900, "the object it was given is not changed");
  assert.equal(sent.status, "at_lab");

  // What is then written: no lab, the price at 0 like any order the desk has not priced.
  const payload = sharedCreatePayload(out as unknown as NewLabCaseInput, 3, STAMP);
  assert.equal("labId" in payload || "labName" in payload || "dueDate" in payload || "sentAt" in payload, false);
  assert.equal(payload.agreedPrice, 0);
  assert.equal(payload.sentVia, "driver");
  assert.equal(payload.status, "requested");
});

check("Dentist update: the four desk fields dropped, from the patch and from the cleared list", () => {
  const out = stripDeskOnlyFields({ agreedPrice: 5000, labId: "lab-9", labName: "Other Lab", dueDate: "2026-12-30", bodyShade: "B1", sentVia: "digital" }, "update");
  assert.deepEqual(out, { bodyShade: "B1", sentVia: "digital" });
  assert.deepEqual(stripDeskOnlyCleared(["dueDate", "notes", "labName", "agreedPrice", "labId", "gumShade"]), ["notes", "gumShade"]);
});

// ---------------------------------------------------------------------------
// No undefined, and 0 is a real price
// ---------------------------------------------------------------------------

check("no undefined anywhere in a create payload, an update body or a remake", () => {
  for (const input of [crownOrder, bridgeOrder, separateCrownsWithKind, sparseOrder]) assertNoUndefined(sharedCreatePayload(input, 1, STAMP));
  assertNoUndefined(buildLabUpdateBody({ bodyShade: undefined, notes: "x", bridge: undefined, agreedPrice: undefined }, [], STAMP));
  assertNoUndefined(sharedCreatePayload(buildRemakeInput(storedCase, { reason: "x", fault: undefined }, DAY), 2, STAMP));
  assertNoUndefined(buildLabChangeRequest("Shorten the margin", { uid: "", name: "" }, Date.UTC(2026, 11, 11)));
});

check("agreedPrice: 0 survives the create, the edit and the remake", () => {
  assert.equal(sharedCreatePayload(bridgeOrder, 1, STAMP).agreedPrice, 0);
  assert.equal(buildLabUpdateBody({ agreedPrice: 0 }, [], STAMP).agreedPrice, 0);
  assert.equal(buildRemakeInput(storedCase, { reason: "x", fault: "lab", agreedPrice: 0 }, DAY).agreedPrice, 0);
  assert.equal(pickLabEditableFields({ agreedPrice: 0 }).agreedPrice, 0);
  assert.equal(sharedCreatePayload(separateCrownsWithKind, 1, STAMP).agreedPrice, 350);
});

check("the bridge kind is written only on a bridge", () => {
  assert.equal(sharedCreatePayload(bridgeOrder, 1, STAMP).bridgeKind, "normal");
  assert.equal("bridgeKind" in sharedCreatePayload(separateCrownsWithKind, 1, STAMP), false);
  assert.equal("bridge" in sharedCreatePayload(separateCrownsWithKind, 1, STAMP), false, "separate crowns keep their old shape");
});

// ---------------------------------------------------------------------------
// What an edit from outside may write
// ---------------------------------------------------------------------------

check("an edit from outside never moves the case or rewrites its history", () => {
  const out = pickLabEditableFields({
    status: "fitted", events: [], code: "X-1", codeNumber: 1, changeRequests: [], shadePhoto: {}, slipPhoto: {},
    remakeOfId: "z", createdAt: "x", receivedAt: "2020-01-01", fittedAt: "2020-01-01",
    bodyShade: "A1", notes: 42, units: "3", teeth: [11, "x", 12], bridge: true, pontics: [11], bridgeKind: "nope",
    needsTryIn: "yes", sentVia: "fax", labName: "Sample Lab", agreedPrice: "75",
  });
  assert.deepEqual(out, { bodyShade: "A1", labName: "Sample Lab", agreedPrice: 75, teeth: [11, 12], bridge: true, pontics: [11] });
  assert.deepEqual(pickLabEditableFields({ bridgeKind: "cantilever", needsTryIn: false, sentVia: "digital", units: 2 }), {
    bridgeKind: "cantilever", units: 2, needsTryIn: false, sentVia: "digital",
  });
  assert.deepEqual(pickLabEditableFields(null), {});
});

check("only the case window's fields may be cleared", () => {
  assert.deepEqual(pickLabClearable(["notes", "status", "labName", "workType", "notes", 7, "bridgeKind", "dueDate"]), ["notes", "bridgeKind", "dueDate"]);
  assert.deepEqual(pickLabClearable("notes"), []);
});

// ---------------------------------------------------------------------------
// Change requests
// ---------------------------------------------------------------------------

check("change request text is trimmed and capped; a new request is pending", () => {
  assert.equal(cleanLabChangeText("  Shorten the margin  "), "Shorten the margin");
  assert.equal(cleanLabChangeText(undefined), "");
  assert.equal(cleanLabChangeText("x".repeat(1200)).length, 1000);
  const at = Date.UTC(2026, 11, 11, 10);
  const r = buildLabChangeRequest("Shorten the margin", { uid: "u-1", name: "Dr Example" }, at);
  assert.equal(r.status, "pending");
  assert.equal(r.at, at);
  assert.match(r.id, new RegExp(`^cr${at.toString(36)}[a-z0-9]{1,4}$`));
  assert.deepEqual({ ...r, id: "" }, { id: "", text: "Shorten the margin", byUid: "u-1", byName: "Dr Example", at, status: "pending" });
});

// ---------------------------------------------------------------------------
// Review Focus 4: photo paths
// ---------------------------------------------------------------------------

check("a photo path from storagePaths is accepted for its own clinic, case and kind", () => {
  const at = Date.UTC(2026, 11, 11);
  assert.equal(labSlipPhotoPath("clinicA", "case-1", at, "jpg"), `clinics/clinicA/lab/case-1/slip-${at}.jpg`);
  for (const ext of ["jpg", "png", "webp"]) {
    assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", labSlipPhotoPath("clinicA", "case-1", at, ext)), true, ext);
    assert.equal(isLabPhotoPathFor("clinicA", "case-1", "shade", labShadePhotoPath("clinicA", "case-1", at, ext)), true, ext);
  }
});

check("refused: another clinic, another case, the other kind, a sub-folder, .., a near-miss id", () => {
  const at = 1765411200000;
  const good = labSlipPhotoPath("clinicA", "case-1", at);
  assert.equal(isLabPhotoPathFor("clinicB", "case-1", "slip", good), false, "another clinic");
  assert.equal(isLabPhotoPathFor("clinicA", "case-2", "slip", good), false, "another case");
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "shade", good), false, "the other kind");
  assert.equal(isLabPhotoPathFor("clinic", "case-1", "slip", good), false, "a clinic id that is a prefix of the real one");
  assert.equal(isLabPhotoPathFor("clinicA", "case", "slip", good), false, "a case id that is a prefix of the real one");
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", `clinics/clinicA/lab/case-1/x/slip-${at}.jpg`), false);
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", `clinics/clinicA/lab/case-1/../case-2/slip-${at}.jpg`), false);
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", `clinics/clinicA/lab/case-1/slip-${at}.exe`), false);
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", `clinics/clinicA/lab/case-1/slip-.jpg`), false);
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", `/clinics/clinicA/lab/case-1/slip-${at}.jpg`), false);
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", `${good}?x=1`), false);
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "photo", good), false, "an unknown kind");
  assert.equal(isLabPhotoPathFor("", "case-1", "slip", good), false);
  assert.equal(isLabPhotoPathFor("clinicA", "", "slip", good), false);
  assert.equal(isLabPhotoPathFor("clinicA", "..", "slip", good), false);
  assert.equal(isLabPhotoPathFor("clinic.", "case-1", "slip", "clinics/clinicX/lab/case-1/slip-1.jpg"), false, "a dot in an id is not a wildcard");
  assert.equal(isLabPhotoPathFor("clinicA", "case-1", "slip", 42), false);
  assert.equal(labPhotoField("slip"), "slipPhoto");
  assert.equal(labPhotoField("shade"), "shadePhoto");
});

check("labSlipPhotoPath refuses a missing clinic or case like the shade photo path", () => {
  assert.throws(() => labSlipPhotoPath(null, "case-1"));
  assert.throws(() => labSlipPhotoPath("null", "case-1"));
  assert.throws(() => labSlipPhotoPath("clinicA", ""));
  assert.throws(() => labSlipPhotoPath("clinicA", "a/b"));
});

// ---------------------------------------------------------------------------
// Reading the slip photo back
// ---------------------------------------------------------------------------

check("toLabCase reads slipPhoto like shadePhoto; an old case gains no key", () => {
  const photo = { path: "clinics/clinicA/lab/case-1/slip-1.jpg", url: "https://example.test/slip.jpg", at: STAMP, byName: "Desk User" };
  const read = toLabCase("case-1", { status: "back", slipPhoto: photo, shadePhoto: { ...photo, path: "clinics/clinicA/lab/case-1/shade-1.jpg" } });
  assert.deepEqual(read.slipPhoto, photo);
  assert.equal(read.shadePhoto?.path, "clinics/clinicA/lab/case-1/shade-1.jpg");
  assert.equal("slipPhoto" in toLabCase("case-2", { status: "back" }), false);
  assert.equal("slipPhoto" in toLabCase("case-3", { slipPhoto: { path: "", url: "x" } }), false);
  assert.deepEqual(toLabCase("case-4", { slipPhoto: { path: "p", url: "u" } }).slipPhoto, { path: "p", url: "u", at: "", byName: "" });
});

// ---------------------------------------------------------------------------
// Fix round 1 (review of Task 1)
// ---------------------------------------------------------------------------

const serverSrc = readFileSync(new URL("../src/lib/server/labCaseServer.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");

check("server create: a case sent to the lab gets the caller's day or the clinic's today; others carry none", () => {
  assert.equal(labCreateSentAt("at_lab", "2026-12-09", DAY), "2026-12-09");
  assert.equal(labCreateSentAt("at_lab", undefined, DAY), DAY, "the website stamps today; so does the server");
  assert.equal(labCreateSentAt("at_lab", "", DAY), DAY);
  assert.equal(labCreateSentAt("at_lab", "yesterday", DAY), DAY, "a junk day is never written");
  assert.equal(labCreateSentAt("at_lab", "2026-12-09T10:00:00Z", DAY), DAY);
  for (const status of ["draft", "requested", "back", undefined]) {
    assert.equal(labCreateSentAt(status, "2026-12-09", DAY), undefined, String(status));
  }
  assert.match(serverSrc, /const sentAt = labCreateSentAt\(input\.status, input\.sentAt, clinicDay\(\)\);\n\s*if \(sentAt\) clean\.sentAt = sentAt;\n\s*else delete clean\.sentAt;/);
  // And what is then written: the day is on a case sent now, absent on a draft.
  const sentNow = sharedCreatePayload({ ...crownOrder, sentAt: labCreateSentAt("at_lab", undefined, DAY) }, 1, STAMP);
  assert.equal(sentNow.sentAt, DAY);
  const draft = sharedCreatePayload({ ...separateCrownsWithKind, sentAt: labCreateSentAt("draft", "2026-12-09", DAY) }, 1, STAMP);
  assert.equal("sentAt" in draft, false);
});

check("server edit: a bad price is dropped, never turned into 0; a real price (or 0) is kept", () => {
  for (const bad of ["", "   ", "abc", "1,200", "-5", -5, Number.NaN, Infinity, null, undefined, true, {}, [], "12abc", "1e3"]) {
    assert.equal(labPriceOrNull(bad), null, String(bad));
    assert.equal("agreedPrice" in pickLabEditableFields({ agreedPrice: bad, notes: "x" }), false, String(bad));
  }
  assert.equal(labPriceOrNull(0), 0);
  assert.equal(labPriceOrNull("0"), 0);
  assert.equal(labPriceOrNull(1200), 1200);
  assert.equal(labPriceOrNull("1200"), 1200);
  assert.equal(labPriceOrNull(" 99.5 "), 99.5);
  assert.equal(pickLabEditableFields({ agreedPrice: "1200" }).agreedPrice, 1200);
  // An edit with only a blank price writes nothing about the price.
  const body = buildLabUpdateBody(pickLabEditableFields({ agreedPrice: "", bodyShade: "A1" }), [], STAMP);
  assert.equal("agreedPrice" in body, false);
});

check("the website's writer is untouched by the stricter price: it never uses the server picker", () => {
  const write = readFileSync(new URL("../src/lib/labCaseWrite.ts", import.meta.url), "utf8");
  assert.doesNotMatch(write, /pickLabEditableFields|labPriceOrNull/);
  // Its own coercion is still the old `Number(x) || 0` (pinned against the legacy copy above too).
  assert.equal(buildLabUpdateBody({ agreedPrice: "" as unknown as number }, [], STAMP).agreedPrice, 0);
  assert.deepEqual(
    buildLabUpdateBody({ agreedPrice: "abc" as unknown as number }, [], STAMP),
    legacyUpdateBody({ agreedPrice: "abc" as unknown as number }, [], STAMP)
  );
});

check("the advance note is trimmed and capped at 500", () => {
  assert.equal(cleanLabNote("  Driver late  "), "Driver late");
  assert.equal(cleanLabNote("x".repeat(800))?.length, 500);
  assert.equal(cleanLabNote("   "), undefined);
  assert.equal(cleanLabNote(undefined), undefined);
  assert.equal(cleanLabNote(42), undefined);
  assert.match(serverSrc, /note: cleanLabNote\(options\?\.note\)/);
});

check("remake: only from the stages the Lab page offers it on, and only with a lab", () => {
  for (const s of LAB_CASE_STATUSES) {
    const page = !statusFor(s.id).closed && s.id !== "draft" && s.id !== "requested";
    assert.equal(canRemakeFrom(s.id), page, s.id);
  }
  assert.deepEqual(LAB_CASE_STATUSES.filter((s) => canRemakeFrom(s.id)).map((s) => s.id), ["at_lab", "tryin_back", "returned_to_lab", "back"]);
  assert.equal(canRemakeFrom("nonsense"), false);
  assert.equal(canRemakeFrom(undefined), false);
  assert.equal(labMissingForStage("at_lab", "", "Sample Lab"), true, "a remake is sent at_lab, so an original with no lab id is refused");
  assert.match(serverSrc, /if \(!canRemakeFrom\(original\.status\)\) refuse\("BAD_MOVE"\);\r?\n\s*if \(labMissingForStage\("at_lab", original\.labId, original\.labName\)\) refuse\("NO_LAB"\);/);
});

check("an empty or slashed case id is NOT_FOUND, never a raw SDK error", () => {
  for (const bad of ["", " case-1", "case-1 ", "a/b", ".", "..", undefined, null, 7, "x".repeat(701)]) {
    assert.equal(isLabDocId(bad), false, String(bad));
  }
  assert.equal(isLabDocId("case-1"), true);
  assert.equal(isLabDocId("AbC123xyz"), true);
  assert.match(serverSrc, /function caseRef\(clinicId: string, caseId: unknown\) \{\n\s*if \(!isLabDocId\(caseId\)\) refuse\("NOT_FOUND"\);/);
  // Every lab_cases document goes through caseRef: one raw adminClinicDoc on the collection, inside it.
  assert.equal(serverSrc.match(/adminClinicDoc\(clinicId, LAB_CASES_COLLECTION/g)?.length, 1);
  for (const fn of ["serverAdvanceLabCase", "serverUpdateLabCase", "serverAskLabChange", "serverDecideLabChange", "serverSetLabPhoto"]) {
    const rest = serverSrc.slice(serverSrc.indexOf(`export async function ${fn}(`));
    const body = rest.slice(rest.indexOf("> {\n") + 2);
    assert.match(body, /^\{\n\s*const ref = caseRef\(clinicId, caseId\);/, `${fn} checks the id first`);
  }
  assert.match(serverSrc, /const snap = await caseRef\(clinicId, originalId\)\.get\(\);/);
});

console.log(`\n${checks} checks passed`);
