// The NextCare approval reader: the model's JSON for a scanned approval becomes the same approval record
// MetLife's reader produces (so saving, the patient file, dentists, collecting the share and the booking
// popup all work unchanged), with NextCare's own checks, its teeth notation and its monthly sheet.
import assert from "node:assert/strict";
import { NEXTCARE_RAW } from "./fixtures/insuranceNextcare.fixture";
import {
  assignConditionTeeth,
  checkNextcare,
  fromNextcareModel,
  NEXTCARE_RESPONSE_SCHEMA,
  buildNextcarePrompt,
  normalizeNextcare,
  parseNextcareDate,
  quadrantTeeth,
  memberCodeFromCard,
} from "../src/lib/insurance/nextcare";
import { hasHardFailure } from "../src/lib/insurance/metlife";
import { buildNextcareStatement, DEFAULT_NEXTCARE_WORDING } from "../src/lib/insuranceStatementNextcare";
import { claimFromExtraction, normalizeConfirmed, parseClaim, insuranceTreatmentRows, insuranceEntryToWrite } from "../src/lib/insurance/claims";

const ctx = { today: "2026-07-10" };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const read = (raw: unknown = NEXTCARE_RAW) => normalizeNextcare(fromNextcareModel(raw));
const ids = (checks: { id: string; severity: string }[], severity: string) => checks.filter((c) => c.severity === severity).map((c) => c.id);

// --- 1. dates -------------------------------------------------------------------------------------
assert.equal(parseNextcareDate("04-Jul-2026"), "2026-07-04");
assert.equal(parseNextcareDate("4-jul-2026"), "2026-07-04", "case and a single-digit day");
assert.equal(parseNextcareDate("04/07/2026"), "2026-07-04", "dd/mm/yyyy too");
assert.equal(parseNextcareDate("2026-07-04"), "2026-07-04");
assert.equal(parseNextcareDate("31-Feb-2026"), null, "not a real day");
assert.equal(parseNextcareDate("04-Jux-2026"), null);
assert.equal(parseNextcareDate(""), null);

// --- 2. teeth in the insurer's quadrant shorthand ----------------------------------------------------
assert.deepEqual(quadrantTeeth("L.R 4-6"), [["44", "46"]], "lower right 4 and 6 (a list, not a range)");
assert.deepEqual(quadrantTeeth("L.R 4-5-6\nU.L 7"), [["44", "45", "46"], ["27"]]);
assert.deepEqual(quadrantTeeth("UR3 , LL 8"), [["13"], ["38"]], "no dots, no spaces");
assert.deepEqual(quadrantTeeth("L.L E-D"), [["75", "74"]], "milk teeth as letters");
assert.deepEqual(quadrantTeeth("refer back if exceeds 1673.25 le"), [], "money is not a tooth");
assert.deepEqual(
  assignConditionTeeth([{ unitsApproved: 0 }, { unitsApproved: 2 }, { unitsApproved: 1 }], [["44", "46"], ["44", "45", "46"]]),
  [[], ["44", "46"], []],
  "a group goes to the line approved for exactly that many units; nothing is guessed for the rest",
);
assert.deepEqual(
  assignConditionTeeth(
    [{ unitsApproved: 1, code: "DE-1", description: "Consultation - كشف" }, { unitsApproved: 1, code: "DEN-1" }, { unitsApproved: 2, code: "DEN-5" }, { unitsApproved: 2, code: "DEN-14" }],
    [["46"], ["24", "25"]],
  ),
  [[], ["46"], ["24", "25"], ["24", "25"]],
  "the exam never takes a tooth; the lining shares the filling's only pair",
);
assert.deepEqual(
  assignConditionTeeth([{ unitsApproved: 2 }, { unitsApproved: 2 }, { unitsApproved: 2 }], [["24", "25"], ["36", "37"]]),
  [["24", "25"], ["36", "37"], []],
  "with two pairs on the paper, a third line is left blank rather than guessed",
);
assert.deepEqual(quadrantTeeth("UR6 UR7"), [["16"], ["17"]], "two teeth written one by one are two groups");
assert.deepEqual(quadrantTeeth("U.R 6,7 & L.L 4+5"), [["16", "17"], ["34", "35"]], "commas and plus signs separate teeth like dashes");
assert.deepEqual(
  assignConditionTeeth(
    [
      { unitsApproved: 2, code: "DEN-5", description: "Calcium lining - بطانة كالسيوم" },
      { unitsApproved: 1, code: "DE-1", description: "Consultation - كشف" },
      { unitsApproved: 1, code: "DEN-1", description: "X-ray - اشعه عاديه" },
      { unitsApproved: 2, code: "DEN-14", description: "Composite - حشو كمبوزيت" },
    ],
    quadrantTeeth("UR6 UR7"),
  ),
  [["16", "17"], [], [], ["16", "17"]],
  "DENT INN's paper: 'UR6 UR7' is the pair for the two-unit filling and its lining, never the exam's or the x-ray's",
);

// --- 3. reading the paper -----------------------------------------------------------------------------
const x = read();
assert.equal(x.header.approvalNumber, "C0099887766/1");
assert.equal(x.header.approvalDate, "2026-07-04");
assert.equal(x.header.validUntil, "2026-08-04");
assert.equal(x.header.insurerName, "Misr Insurance");
assert.equal(x.header.certificateNumber, "AB12-CD34-EF56-7890", "the card number, upper-case, in the certificate's place");
assert.equal(x.header.dependentCode, "EXAMPLE-12345678", "the beneficiary code in the dependent's place");
assert.equal(x.header.memberCode, "AB12", "the sheet's bracket code defaults to the card's first group");
assert.equal(x.header.policyNumber, "4100");
assert.equal(x.header.employer, "EXAMPLE");
assert.equal(x.header.productName, "EXAMPLE Spouses B");
assert.equal(x.header.terminationDate, "2027-01-01");
assert.equal(x.header.physician, "Dr Example Dentist Cairo - HO");
assert.equal(x.header.diagnosisCode, "K02.9 Dental caries, unspecified");
assert.equal(x.header.approvedTotal, 1673.25, "what the insurer pays");
assert.equal(x.header.patientShareTotal, 0);
assert.equal(x.lines.length, 4, "the total row is not a service");
const [consult, crown, composite, xray] = x.lines;
assert.equal(crown.code, "DEN-27");
assert.equal(crown.grossPerUnit, 3450);
assert.equal(crown.grossTotal, 10350, "requested = price each x units asked");
assert.equal(crown.approvedAmount, 0, "a blank insurer share on a refused row is 0");
assert.equal(crown.comment, "Not authorized");
assert.equal(composite.approvedAmount, 1610);
assert.deepEqual(composite.teeth, ["44", "46"], "the conditions' teeth reach the composite approved for two");
assert.deepEqual(xray.teeth, []);
assert.deepEqual(consult.teeth, []);
assert.equal(normalizeNextcare(clone(x)).lines.length, 4, "idempotent: the card and the server read it again");
assert.deepEqual(normalizeNextcare(clone(x)), x, "idempotent, field for field");
assert.equal(normalizeNextcare(null).lines.length, 0, "junk in, empty out");

// insurer share missing but the approved price and patient share are printed: worked out
const derived = clone(NEXTCARE_RAW);
(derived.lines[2] as Record<string, unknown>).insuranceShare = null;
(derived.lines[2] as Record<string, unknown>).patientShare = 322;
(derived.lines[2] as Record<string, unknown>).approvedPrice = 1610;
assert.equal(read(derived).lines[2].approvedAmount, 1288, "1610 approved, 322 from the patient");

// --- 4. checks -------------------------------------------------------------------------------------------
assert.deepEqual(ids(checkNextcare(x, ctx), "hard"), [], "the clean paper passes every hard check");
assert.ok(ids(checkNextcare(x, ctx), "soft").includes("reduced"), "refused services are worth a look");
assert.ok(!hasHardFailure(checkNextcare(x, ctx)));

const bad = (mut: (y: ReturnType<typeof read>) => void) => {
  const y = clone(x);
  mut(y);
  return ids(checkNextcare(y, ctx), "hard");
};
assert.deepEqual(bad((y) => (y.header.approvalNumber = "")), ["approval_number"]);
assert.deepEqual(bad((y) => (y.header.approvalNumber = "C00/1")), ["approval_number"], "too short to be an approval number");
assert.deepEqual(bad((y) => (y.header.approvalDate = null)), ["approval_date"]);
assert.deepEqual(bad((y) => (y.header.approvalDate = "2026-08-01")), ["approval_date_future"]);
assert.deepEqual(bad((y) => (y.header.certificateNumber = "")), ["card"]);
assert.deepEqual(bad((y) => (y.lines = [])), ["no_lines"]);
assert.deepEqual(bad((y) => (y.header.approvedTotal = null)), ["approved_total_missing"]);
assert.deepEqual(bad((y) => (y.lines[2].approvedAmount = 1600)), ["approved_total"], "the lines must add up to the printed total");
assert.deepEqual(bad((y) => (y.lines[3].patientShare = 10)), ["patient_share_total"]);

const expired = ids(checkNextcare(x, { today: "2026-08-05" }), "soft");
assert.ok(expired.includes("expired"), "past the valid-until date: warned, not blocked");
assert.ok(!ids(checkNextcare(x, ctx), "soft").includes("expired"));
const oldYear = clone(x);
oldYear.header.approvalDate = "2020-07-04";
assert.ok(ids(checkNextcare(oldYear, ctx), "soft").includes("approval_date_old"), "a year misread as 2020 is questioned, not blocked");
assert.ok(!ids(checkNextcare(x, ctx), "soft").includes("approval_date_old"));
const oddTooth = clone(x);
oddTooth.lines[2].teeth = ["44", "99"];
assert.ok(ids(checkNextcare(oddTooth, ctx), "soft").includes("teeth"), "a tooth that does not exist is flagged");

// --- 5. the schema never asks for the national id --------------------------------------------------------
assert.ok(!JSON.stringify(NEXTCARE_RESPONSE_SCHEMA).toLowerCase().includes("national"));
assert.ok(buildNextcarePrompt().includes("national ID"), "the prompt says not to copy it");

// --- 6. the approval record ---------------------------------------------------------------------------------
const confirmed = normalizeConfirmed(clone(x), "nextcare");
assert.deepEqual(confirmed, x, "the server reads the card's posting back unchanged");
const stored = claimFromExtraction({
  payerId: "nextcare",
  format: "nextcare",
  extraction: confirmed,
  patientId: "p1",
  patientName: "مثال اسم مريض",
  status: "treated",
  treatedDate: "2026-07-06",
  doc: { path: "", contentType: "", bytes: 0, pages: null },
});
assert.equal(stored.insurer, "nextcare");
assert.equal(stored.metlife.validUntil, "2026-08-04", "NextCare's own fields are kept on the record");
assert.equal(stored.metlife.memberCode, "AB12");
assert.ok(!Object.values(stored.metlife).includes(undefined as never), "nothing undefined (Firestore refuses it)");
const parsed = parseClaim("nextcare_c00998877661", JSON.parse(JSON.stringify(stored)));
assert.ok(parsed, "a stored NextCare record reads back");
assert.equal(parsed!.insurer, "nextcare");
assert.deepEqual(parsed!.lines[2].teeth, ["44", "46"], "teeth survive the round trip");
assert.equal(parsed!.metlife.memberCode, "AB12");

// the patient's membership: the card for matching, the bracket code for the sheet
const entry = insuranceEntryToWrite("nextcare", confirmed.header, {}, "nextcare");
assert.deepEqual(entry, { memberNumber: "AB12", certificateNumber: "AB12-CD34-EF56-7890", policyNumber: "4100" });

// treatment rows carry the teeth
const rows = insuranceTreatmentRows({
  claimId: "nextcare_c00998877661",
  claim: { ...parsed!, dentists: {}, lineStatus: {} },
  payerName: "NextCare",
  wording: {},
  actor: { uid: "u", name: "Desk", role: "admin" },
});
assert.equal(rows.length, 2, "refused services write nothing");
assert.equal(rows[0].note.tooth, "44,46");
assert.match(String(rows[0].charge.description), /\(T: 44,46\)/);
assert.equal(rows[1].note.tooth, "Gen", "the X-ray names no tooth");

// --- 7. the monthly sheet, from approvals ---------------------------------------------------------------------
const claim = parsed!;
const other = { ...claim, id: "nextcare_c2", approvalNumber: "C0099887767/1", patientId: "p2", patientName: "مريض تاني", treatedDate: "2026-07-20", metlife: { ...claim.metlife, memberCode: "", certificateNumber: "" } };
const held = { ...claim, id: "nextcare_c3", status: "approved" as const, treatedDate: null };
const elsewhere = { ...claim, id: "nextcare_c4", treatedDate: "2026-08-02" };
const st = buildNextcareStatement({ claims: [other, held, claim, elsewhere], payerId: "nextcare", payerName: "NextCare", from: "2026-07-01", to: "2026-07-31", wording: {} });
assert.equal(st.cases.length, 2, "treated in July only; an approval not treated yet is not billed");
assert.equal(st.cases[0].patientName, "مثال اسم مريض", "by treatment date");
{
  // the Arabic name corrected on the approval after saving is what the sheet prints, not the patient file's
  const fixed = { ...claim, patientName: "اسم قديم غلط", metlife: { ...claim.metlife, paperPatientNameAr: "اسم مصحح" } };
  const st3 = buildNextcareStatement({ claims: [fixed], payerId: "nextcare", payerName: "NextCare", from: "2026-07-01", to: "2026-07-31", wording: {} });
  assert.equal(st3.cases[0].patientName, "اسم مصحح");
  const noAr = { ...claim, patientName: "اسم الملف", metlife: { ...claim.metlife, paperPatientNameAr: "" } };
  const st4 = buildNextcareStatement({ claims: [noAr], payerId: "nextcare", payerName: "NextCare", from: "2026-07-01", to: "2026-07-31", wording: {} });
  assert.equal(st4.cases[0].patientName, "اسم الملف", "no Arabic name on the approval: the patient file's");
}
assert.equal(st.cases[0].memberNumber, "AB12");
assert.deepEqual(
  st.cases[0].lines.map((l) => [l.text, l.amount]),
  [
    ["2حشو كمبوزيت رقم 4-6", 1610],
    ["اشعه عاديه", 63.25],
  ],
  "refused services are left out; count, the clinic's wording and the teeth, as the sheet writes them",
);
assert.equal(st.cases[0].subtotal, 1673.25, "each visit totals exactly what NextCare approved");
assert.equal(st.total, 3346.5);
assert.deepEqual(st.missingMemberNumber.map((m) => m.patientId), ["p2"]);
{
  // Saved before "UR6 UR7" was understood: the lines carry no teeth, the paper's conditions still do.
  const bare = { ...claim, lines: claim.lines.map(({ teeth: _t, ...l }) => l), metlife: { ...claim.metlife, comment: "UR6 UR7\nrefer back if exceeds 1673.25" } };
  const st5 = buildNextcareStatement({ claims: [bare], payerId: "nextcare", payerName: "NextCare", from: "2026-07-01", to: "2026-07-31", wording: {} });
  assert.equal(st5.cases[0].lines[0].text, "2حشو كمبوزيت رقم 6-7", "an older approval's sheet reads the teeth from its saved conditions");
  const typed = { ...bare, lines: bare.lines.map((l) => (l.code === "DEN-14" ? { ...l, teeth: ["24", "25"] } : l)) };
  const st6 = buildNextcareStatement({ claims: [typed], payerId: "nextcare", payerName: "NextCare", from: "2026-07-01", to: "2026-07-31", wording: {} });
  assert.equal(st6.cases[0].lines[0].text, "2حشو كمبوزيت رقم 4-5", "teeth picked by the desk win over the paper's");
}
// No code saved but the card is on the approval: the sheet takes the card's first four characters.
const noCode = { ...claim, id: "nextcare_c5", metlife: { ...claim.metlife, memberCode: "", certificateNumber: "7A21-3C9E-0B44-91D2" } };
const stCard = buildNextcareStatement({ claims: [noCode], payerId: "nextcare", payerName: "NextCare", from: "2026-07-01", to: "2026-07-31", wording: {} });
assert.equal(stCard.cases[0].memberNumber, "7A21");
assert.deepEqual(stCard.missingMemberNumber, []);
assert.equal(memberCodeFromCard("3c40 fd1b 02e6 412c"), "3C40", "spaces between the groups");
assert.equal(memberCodeFromCard("3C40FD1B02E6412C"), "3C40", "no separators at all");
assert.equal(memberCodeFromCard("3C4"), "", "too short to be a card");
assert.equal(st.month, "2026-07");
assert.equal(DEFAULT_NEXTCARE_WORDING["DEN-14"], "حشو كمبوزيت");

// the clinic's own wording wins, and a co-pay patient is billed the insurer's part only
const copay = { ...claim, lines: claim.lines.map((l, i) => (i === 2 ? { ...l, approvedAmount: 1288, patientShare: 322 } : l)) };
const st2 = buildNextcareStatement({ claims: [copay], payerId: "nextcare", payerName: "NextCare", from: "2026-07-01", to: "2026-07-31", wording: { "DEN-14": "حشو ضوئي" } });
assert.deepEqual(st2.cases[0].lines[0], { text: "2حشو ضوئي رقم 4-6", amount: 1288, rowId: "nextcare_c00998877661#2" });

// --- capped approval: the insurer stops at its limit and the rest is on the patient --------------
// DENT INN 2026-12-07: the insurer paid 6,000 of 8,596.25; the composite line was 0 from the insurer and
// 2,415 from the patient. The reader put 2,415 under the insurer and swapped the insurer's total with the
// approved-price total, so the lines "added up to more than approved" and Save stayed grey.
{
  const row = (code: string, units: number, price: number, share: number, ins: number) => ({
    code, description: code, unitsRequested: units, unitsApproved: units, unitPrice: price,
    approvedPrice: Math.round(units * price * 100) / 100, patientShare: share, insuranceShare: ins, reason: "", confidence: 0.8,
  });
  const capped = clone(NEXTCARE_RAW) as Record<string, any>;
  capped.header = { ...capped.header, approvedPriceTotal: 6000, patientShareTotal: 2596.25, insuranceShareTotal: 8596.25 };
  capped.lines = [
    { ...row("DE-1", 1, 34.5, 34.5, 0) },
    row("Den-1", 7, 63.25, 0, 442.75),
    row("Den-18", 1, 1552.5, 0, 1552.5),
    row("Den-20", 2, 1265, 0, 2530),
    row("Den-25", 3, 540.5, 146.75, 1474.75),
    row("Den-14", 3, 805, 0, 2415), // misread: the paper says insurer 0, patient 2,415
  ];
  const x = read(capped);
  assert.equal(x.header.approvedTotal, 6000, "the insurer's total and the approved-price total were swapped");
  assert.equal(x.header.patientShareTotal, 2596.25);
  const comp = x.lines[5];
  assert.equal(comp.approvedAmount, 0, "the composite line moves to the patient");
  assert.equal(comp.patientShare, 2415);
  assert.ok(comp.confidence < 0.7, "the moved line is flagged for a look");
  assert.deepEqual(ids(checkNextcare(x, { today: "2026-12-07" }), "hard"), [], "Save is no longer blocked");

  // A clean read is never touched.
  const clean = clone(capped);
  clean.header = { ...clean.header, approvedPriceTotal: 8596.25, insuranceShareTotal: 6000 };
  clean.lines[5] = row("Den-14", 3, 805, 2415, 0);
  const y = read(clean);
  assert.equal(y.header.approvedTotal, 6000);
  assert.deepEqual(y.lines.map((l) => [l.approvedAmount, l.patientShare, l.confidence]), read(clean).lines.map((l) => [l.approvedAmount, l.patientShare, l.confidence]));
  assert.equal(y.lines[5].confidence, 0.8, "no flag on a clean read");

  // Two lines could explain the gap: nothing is guessed, the hard check stays.
  const twin = clone(capped);
  twin.lines[3] = row("Den-20", 1, 2415, 0, 2415);
  twin.lines[1] = row("Den-1", 1, 557.75, 0, 557.75); // same sums, but now two lines of 2,415
  assert.ok(hasHardFailure(checkNextcare(read(twin), { today: "2026-12-07" })), "an ambiguous gap is left to the desk");
}

// --- wherever the model put the lines (Claude, 2026-12) ------------------------------------------------
// The whole answer under `header`, the rows inside it, no confidence map, and keys nobody asked for.
{
  const cl = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const { confidence: conf, ...bareHeader } = cl(NEXTCARE_RAW.header) as Record<string, unknown>;
  const three = cl(NEXTCARE_RAW.lines).slice(0, 3);
  const atRoot = read({ header: { ...bareHeader }, lines: cl(three) });
  const nested = read({ header: { ...bareHeader, lines: cl(three), overLimit_placeholder: "", tags: "dental", header_confidence_note: "all clear" } });
  assert.equal(nested.lines.length, 3, "rows inside header are read");
  assert.deepEqual(nested, atRoot, "rows inside header read exactly as rows at the root");
  assert.ok(!checkNextcare(nested, { today: "2026-07-10" }).some((c) => c.id === "no_lines"), "no 'no lines' block");

  const withConf = read({ header: cl(NEXTCARE_RAW.header), lines: cl(three) }).header.confidence;
  assert.deepEqual(read({ header: { ...bareHeader, lines: cl(three) }, confidence: cl(conf) }).header.confidence, withConf, "a confidence map at the root is read");
  assert.deepEqual(read({ header: cl(NEXTCARE_RAW.header), lines: cl(three), confidence: { approvalNumber: 0.1 } }).header.confidence, withConf, "the header's own map wins");

  assert.equal(read({ header: { ...cl(NEXTCARE_RAW.header), lines: cl(three).slice(0, 1) }, lines: cl(NEXTCARE_RAW.lines) }).lines.length, read().lines.length, "rows in both places: the root's win");
  assert.equal(read({ header: { ...cl(NEXTCARE_RAW.header), lines: cl(three) }, lines: [] }).lines.length, 3, "an empty root list does not hide the header's rows");
  assert.deepEqual(read({ ...cl(NEXTCARE_RAW), tags: "x", header: { ...cl(NEXTCARE_RAW.header), overLimit_placeholder: "" } }), read(), "junk keys change nothing");
  assert.equal(read({ input: cl(NEXTCARE_RAW) }).lines.length, 0, "a wrapped answer is not guessed at");
}

console.log("insurance nextcare: all checks passed");
