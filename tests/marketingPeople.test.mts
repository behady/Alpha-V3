/**
 * Marketing analysis, people: who counts as one person, and how far each got
 * (talked back → booked → came → paid → money). Pure, no Firestore.
 *
 *   npx tsx tests/marketingPeople.test.mts
 */
import assert from "node:assert/strict";
import type { AnalysisInput, LeadRow, PatientRow, Person } from "../src/lib/marketing/analysisTypes";
import { buildPeople, normalizeSource, toMs } from "../src/lib/marketing/people";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); checks += 1; };
const ok = (v: unknown, msg: string) => { assert.ok(v, msg); checks += 1; };

const at = (iso: string) => Date.parse(iso);
const empty: AnalysisInput = { leads: [], patients: [], appointments: [], ledger: [], conversations: [] };
const lead: LeadRow = { id: "L1", source: "Meta ads", createdAtMs: at("2026-11-05T10:00:00Z"), phone: "+201001234567", fromForm: false };
const patient: PatientRow = { id: "P1", name: "Mariam", phone: "01001234567", createdAtMs: at("2026-11-05T12:00:00Z"), adClickIds: [] };
const only = (people: Person[], msg: string): Person => { eq(people.length, 1, msg); return people[0]; };
const byKey = (people: Person[], key: string): Person | undefined => people.find((p) => p.key === key);

// --- 1. Dates in every shape they are stored in (Review Focus 3) ---------------------------------
eq(toMs({ toMillis: () => 5 }), 5, "Timestamp");
eq(toMs(7), 7, "number");
eq(toMs("2026-11-02T10:00:00Z"), Date.parse("2026-11-02T10:00:00Z"), "string");
eq(toMs(undefined), null, "missing");
eq(toMs(null), null, "null");
eq(toMs(""), null, "an empty string is no date");
eq(toMs("not a date"), null, "an unreadable string is no date, not NaN");
eq(toMs(Number.NaN), null, "NaN is no date");
eq(toMs(new Date(9000)), 9000, "a Date");
eq(toMs({ seconds: 2, nanoseconds: 5_000_000 }), 2005, "a Timestamp read as plain JSON");
eq(toMs({ _seconds: 3, _nanoseconds: 0 }), 3000, "an admin Timestamp serialised with underscores");
eq(toMs({ toMillis: () => { throw new Error("broken"); } }), null, "a Timestamp that throws is no date, not a crash");
eq(toMs({}), null, "an object with no date in it");
{
  // toMillis must be called on its own object (a real Timestamp reads `this.seconds`).
  const ts = { seconds: 4, toMillis() { return this.seconds * 1000; } };
  eq(toMs(ts), 4000, "toMillis keeps its `this`");
}
eq(buildPeople({ ...empty, leads: [{ ...lead, createdAtMs: null }] }).length, 0, "lead without a date is skipped, not a crash");
eq(buildPeople({ ...empty, leads: [{ ...lead, createdAtMs: Number.NaN }] }).length, 0, "lead with a NaN date is skipped, not a crash");

// --- 2. Source names ------------------------------------------------------------------------------
eq(normalizeSource(""), "Unknown", "an empty source is Unknown");
eq(normalizeSource(undefined), "Unknown", "a missing source is Unknown");
eq(normalizeSource("   "), "Unknown", "a blank source is Unknown");
eq(normalizeSource("whatsapp_bot"), "WhatsApp", "the bot's patients are WhatsApp");
eq(normalizeSource("Meta / Facebook"), "Meta ads", "the old Meta label is Meta ads");
eq(normalizeSource("Walk-in"), "Walk-in", "anything else is unchanged");
eq(normalizeSource("constructor"), "constructor", "a source named like an object key is still just a name");

// --- 3. Phones in three shapes are one person (Review Focus 1) ------------------------------------
{
  const people = buildPeople({
    ...empty,
    leads: [lead],
    patients: [patient],
    conversations: [{ key: "201001234567", adTypedAt: at("2026-11-05T10:05:00Z") }],
  });
  const p = only(people, "three phone shapes are one person");
  eq(p.patientId, "P1", "the lead (+2010…) found the patient (010…)");
  eq(p.patientName, "Mariam", "the patient's name rides along");
  eq(p.talkedBack, true, "the chat (2010…) is found from the lead's phone");
}
{
  const people = buildPeople({
    ...empty,
    leads: [lead, { ...lead, id: "L2", phone: "01001234567", createdAtMs: at("2026-11-07T10:00:00Z") }, { ...lead, id: "L3", phone: "١٠٠١٢٣٤٥٦٧", createdAtMs: at("2026-11-08T10:00:00Z") }],
  });
  const p = only(people, "two leads with the same phone and no patient are one person");
  eq(p.key, "lead:L1", "the earliest lead is the person");
}
eq(buildPeople({ ...empty, leads: [{ ...lead, phone: "" }, { ...lead, id: "L2", phone: "" }] }).length, 2, "two leads with no phone are two people, not one");
eq(buildPeople({ ...empty, leads: [{ ...lead, phone: "1234" }, { ...lead, id: "L2", phone: "1234" }] }).length, 2, "a phone fragment is too short to join two leads");

// --- 4. Lead → patient: patientId, then phone, then the ad click ---------------------------------
{
  const p = only(buildPeople({ ...empty, leads: [{ ...lead, patientId: "P1" }], patients: [{ ...patient, phone: "01112223334" }] }), "matched by patientId");
  eq(p.patientId, "P1", "patientId wins even when the phones differ");
}
{
  const p = only(buildPeople({ ...empty, leads: [{ ...lead, patientId: "GONE" }], patients: [patient] }), "a patientId of a deleted patient");
  eq(p.patientId, "P1", "a patientId that points nowhere falls back to the phone");
}
{
  const people = buildPeople({
    ...empty,
    leads: [{ ...lead, phone: "01112223334", ad: { id: "AD9", name: "Whitening" } }],
    patients: [{ ...patient, adClickIds: ["AD9"] }],
  });
  eq(only(people, "matched by ad click").patientId, "P1", "the patient who clicked the same ad");
}
{
  // An ad id is shared by everybody who tapped that ad: it must never fold strangers into one person.
  const adLead = (id: string, day: string, phone: string): LeadRow => ({ ...lead, id, phone, createdAtMs: at(`${day}T10:00:00Z`), ad: { id: "AD9", name: "Whitening" } });
  const people = buildPeople({
    ...empty,
    leads: [adLead("A1", "2026-11-01", "01110000001"), adLead("A2", "2026-11-02", "01110000002"), adLead("A3", "2026-11-03", "01110000003")],
    patients: [{ ...patient, phone: "01229999999", adClickIds: ["AD9"] }],
  });
  eq(people.length, 3, "three leads of one ad with three phones stay three people");
  eq(people.filter((p) => p.patientId === "P1").map((p) => p.key), ["lead:A1"], "the ad click gives the patient to one lead only, the earliest");
}
{
  // The patient's own lead (same phone) keeps the patient; an earlier stranger from the same ad does not take it.
  const people = buildPeople({
    ...empty,
    leads: [
      { ...lead, id: "STRANGER", phone: "01110000001", createdAtMs: at("2026-11-01T10:00:00Z"), ad: { id: "AD9", name: "Whitening" } },
      { ...lead, id: "OWN", createdAtMs: at("2026-11-04T10:00:00Z"), ad: { id: "AD9", name: "Whitening" } },
    ],
    patients: [{ ...patient, adClickIds: ["AD9"] }],
  });
  eq(byKey(people, "lead:OWN")?.patientId, "P1", "the phone match beats an earlier ad-click match");
  eq(byKey(people, "lead:STRANGER")?.patientId, undefined, "the stranger stays a lead with no patient");
}
{
  const people = buildPeople({
    ...empty,
    leads: [{ ...lead, phone: "01110000001", ad: { id: "AD9", name: "Whitening" } }],
    patients: [{ ...patient, phone: "01220000001", adClickIds: ["AD9"] }, { ...patient, id: "P2", phone: "01220000002", adClickIds: ["AD9"] }],
  });
  eq(byKey(people, "lead:L1")?.patientId, undefined, "two patients clicked the ad: the click cannot say which, so no match");
  eq(people.length, 3, "the lead and both patients are each a person");
}

// --- 5. One person per patient; the first ad wins ------------------------------------------------
{
  const people = buildPeople({
    ...empty,
    leads: [
      { ...lead, id: "B", createdAtMs: at("2026-11-09T10:00:00Z"), ad: { id: "ADB", name: "Implants" } },
      { ...lead, id: "A", createdAtMs: at("2026-11-01T10:00:00Z"), ad: { id: "ADA", name: "Whitening" } },
    ],
    patients: [{ ...patient, createdAtMs: at("2026-11-09T12:00:00Z") }],
  });
  const p = only(people, "two leads reaching one patient are one person");
  eq(p.key, "lead:A", "the earliest lead is the person");
  eq(p.ad, { id: "ADA", name: "Whitening" }, "first ad wins");
  eq(p.day, "2026-11-01", "arrival is the first lead's day");
  eq(p.patientId, "P1", "and the patient is theirs");
}
{
  // An earlier lead with no patient is joined by a later lead that names the patient explicitly.
  const people = buildPeople({
    ...empty,
    leads: [lead, { ...lead, id: "L2", createdAtMs: at("2026-11-08T10:00:00Z"), patientId: "PX" }],
    patients: [{ ...patient, id: "PX", phone: "01112223334", createdAtMs: at("2026-11-08T11:00:00Z") }],
  });
  const p = only(people, "a later lead's patient joins the earlier lead with the same phone");
  eq([p.key, p.patientId, p.returning], ["lead:L1", "PX", false], "the person is the first lead, with the patient the desk linked later");
}
{
  // A family sharing one phone: the lead goes to the patient who is new since the lead, the parent stays their own.
  const people = buildPeople({
    ...empty,
    leads: [lead],
    patients: [
      { ...patient, id: "MOTHER", name: "Mother", createdAtMs: at("2026-01-10T09:00:00Z") },
      { ...patient, id: "CHILD", name: "Child", createdAtMs: at("2026-11-06T09:00:00Z") },
    ],
  });
  eq(byKey(people, "lead:L1")?.patientId, "CHILD", "the lead matches the patient created since the lead");
  eq(byKey(people, "lead:L1")?.returning, false, "so the ad gets a new patient");
  eq(byKey(people, "patient:MOTHER")?.day, "2026-01-10", "the parent is their own 'came directly' person");
}

// --- 6. Skipped leads ----------------------------------------------------------------------------
eq(buildPeople({ ...empty, leads: [lead, { ...lead, id: "DUP", duplicateOfLeadId: "L1", phone: "01229999999" }] }).map((p) => p.key), ["lead:L1"], "a duplicate lead is skipped");

// --- 7. Came directly (Ruling 2: every unmatched patient with a date, no cutoff) -----------------
{
  const people = buildPeople({
    ...empty,
    leads: [lead],
    patients: [
      { ...patient, id: "WALK", phone: "01223334445", referral: "Walk-in", createdAtMs: at("2025-03-01T08:00:00Z") },
      { ...patient, id: "BOT", phone: "01223334446", referral: "", source: "whatsapp_bot", createdAtMs: at("2026-11-02T08:00:00Z") },
      { ...patient, id: "ADP", phone: "01223334447", referral: "Walk-in", referralAd: { id: "AD7", name: "Braces" }, createdAtMs: at("2026-11-03T08:00:00Z") },
      { ...patient, id: "NONE", phone: "01223334448", createdAtMs: at("2026-11-04T08:00:00Z") },
      { ...patient, id: "NODATE", phone: "01223334449", referral: "Walk-in", createdAtMs: null },
    ],
    ledger: [{ patientId: "WALK", type: "payment", date: "2025-02-20", paid: 100 }, { patientId: "WALK", type: "payment", date: "2026-11-01", paid: 250 }],
  });
  const walk = byKey(people, "patient:WALK");
  ok(walk, "a walk-in from long before the first lead is still a person (no cutoff)");
  eq(walk?.money, 350, "a came-directly person keeps all their money, even a row dated before their file");
  eq([walk?.source, walk?.talkedBack, walk?.returning, walk?.day, walk?.month], ["Walk-in", true, false, "2025-03-01", "2025-03"], "walk-in: source, talked back, new, arrival = createdAt");
  eq(walk?.arrivedMs, at("2025-03-01T08:00:00Z"), "arrival is the patient's createdAt");
  eq(byKey(people, "patient:BOT")?.source, "WhatsApp", "no referral: falls back to the patient's source");
  eq([byKey(people, "patient:ADP")?.source, byKey(people, "patient:ADP")?.ad], ["Meta ads", { id: "AD7", name: "Braces" }], "a patient's own ad makes them Meta ads");
  eq(byKey(people, "patient:NONE")?.source, "Unknown", "no source at all is Unknown");
  eq(byKey(people, "patient:NODATE"), undefined, "a patient with no createdAt is skipped");
  eq(people.length, 5, "the lead and four dated patients");
}

// --- 8. Returning patients ------------------------------------------------------------------------
{
  const people = buildPeople({
    ...empty,
    leads: [lead],
    patients: [{ ...patient, createdAtMs: at("2026-01-01T09:00:00Z") }],
    ledger: [
      { patientId: "P1", type: "payment", date: "2026-03-01", paid: 900 },
      { patientId: "P1", type: "payment", date: "2026-11-04", paid: 40 },
      { patientId: "P1", type: "payment", date: "2026-11-05", paid: 300 },
      { patientId: "P1", type: "payment", date: "2026-11-20", paid: 200 },
    ],
  });
  eq(people.length, 2, "an old patient's lead is a second, returning person");
  const p = byKey(people, "lead:L1");
  eq(p?.returning, true, "patient created long before the lead → returning");
  eq(p?.money, 500, "money only from the lead's day on");
  eq(p?.patientId, "P1", "the returning lead still knows its patient");
}
{
  // Ruling 8 (controller's example): a patient who came directly stays in their own month when a later lead finds them.
  const people = buildPeople({
    ...empty,
    leads: [lead],
    patients: [{ ...patient, createdAtMs: at("2026-01-10T09:00:00Z") }],
    ledger: [
      { patientId: "P1", type: "payment", date: "2026-01-10", paid: 1000 },
      { patientId: "P1", type: "payment", date: "2026-11-20", paid: 5000 },
    ],
  });
  eq(people.length, 2, "came directly in January, and a returning lead in November: two people");
  const direct = byKey(people, "patient:P1");
  const again = byKey(people, "lead:L1");
  eq([direct?.month, direct?.returning, direct?.money, direct?.patientId], ["2026-01", false, 6000, "P1"], "(a) came directly: own month, new, every payment");
  eq([again?.month, again?.returning, again?.money, again?.patientId], ["2026-11", true, 5000, "P1"], "(b) the lead: its month, returning, money from its day");
  eq(people.filter((x) => !x.returning).reduce((sum, x) => sum + x.money, 0), 6000, "totals without returning people count each payment once");
}
{
  // A patient made FROM a lead (lead first, patient after) stays one person: the lead.
  const people = buildPeople({ ...empty, leads: [lead], patients: [{ ...patient, createdAtMs: at("2026-11-06T09:00:00Z") }] });
  eq(people.map((x) => [x.key, x.returning]), [["lead:L1", false]], "made from the lead: one person, not returning");
  const early = buildPeople({ ...empty, leads: [{ ...lead, isReturningPatient: true }], patients: [{ ...patient, createdAtMs: at("2026-11-05T08:00:00Z") }] });
  eq(early.map((x) => [x.key, x.returning]), [["lead:L1", false]], "flagged, but the patient was made 2 h before the lead: the createdAt decides, one new person");
  const old = buildPeople({ ...empty, leads: [{ ...lead, isReturningPatient: true }], patients: [{ ...patient, createdAtMs: at("2026-11-01T08:00:00Z") }] });
  eq(old.map((x) => [x.key, x.returning]), [["patient:P1", false], ["lead:L1", true]], "flagged and the patient made days before the lead: two people");
}
{
  // Ruling 10: the desk's Convert flags the lead returning because the bot already made the patient from it.
  const people = buildPeople({
    ...empty,
    leads: [{ ...lead, isReturningPatient: true }],
    patients: [{ ...patient, createdAtMs: at("2026-11-06T09:00:00Z") }],
    ledger: [{ patientId: "P1", type: "payment", date: "2026-11-10", paid: 1000 }],
  });
  const p = only(people, "a flagged lead whose patient was made after it is one person");
  eq([p.key, p.month, p.returning, p.paid, p.money], ["lead:L1", "2026-11", false, true, 1000], "the patient's createdAt beats the flag: a new patient, paid 1,000");
}
eq(only(buildPeople({ ...empty, leads: [{ ...lead, isReturningPatient: true }] }), "flagged").returning, true, "isReturningPatient → returning");
eq(only(buildPeople({ ...empty, leads: [lead], patients: [{ ...patient, createdAtMs: at("2026-11-04T11:00:00Z") }] }), "23 h").returning, false, "patient created 23 h before the lead is not returning (and is one person)");
eq(byKey(buildPeople({ ...empty, leads: [lead], patients: [{ ...patient, createdAtMs: at("2026-11-04T09:00:00Z") }] }), "lead:L1")?.returning, true, "patient created 25 h before the lead is returning");
{
  const people = buildPeople({ ...empty, leads: [lead, { ...lead, id: "L2", createdAtMs: at("2026-11-12T10:00:00Z"), isReturningPatient: true }], patients: [patient] });
  eq(only(people, "second lead after the patient was made").returning, false, "a later lead's 'returning' flag does not make the first arrival returning");
}

// --- 9. Money (Review Focus 2) --------------------------------------------------------------------
{
  const p = only(buildPeople({
    ...empty,
    leads: [lead],
    patients: [patient],
    ledger: [
      { patientId: "P1", type: "procedure", date: "2026-11-06", amount: 2000, paid: 500 },
      { patientId: "P1", type: "payment", date: "2026-11-06", paid: 500 },
    ],
  }), "money");
  eq(p.money, 500, "procedure rows never count as money");
  eq(p.paid, true, "money > 0 is paid");
}
{
  const p = only(buildPeople({
    ...empty,
    leads: [lead],
    patients: [patient],
    ledger: [
      { patientId: "P1", type: "payment", date: "2026-11-06", amount: 0, paid: 400 },
      { patientId: "P1", type: "income", date: "2026-11-07", amount: 100 },
      { patientId: "P1", type: "payment", date: "2026-11-08", paid: 999, status: "deleted" },
      { patientId: "P1", type: "payment", date: "2026-11-08", paid: 999, status: "cancelled" },
      { patientId: "P1", type: "expense", date: "2026-11-08", cost: 50 },
      { patientId: "P1", type: "payment", date: "2026-11-04", paid: 50 },
      { patientId: "P1", type: "payment", date: "2026-11-03", paid: 70 },
      { patientId: "OTHER", type: "payment", date: "2026-11-08", paid: 777 },
    ],
  }), "money rows");
  eq(p.money, 550, "payment (placeholder amount 0) + income + a payment the day before the lead; never two days before, deleted, cancelled, expense or another patient's");
}
{
  // Ruling 11: a lead person's money starts the day before the lead, even when the patient has no createdAt.
  const p = only(buildPeople({
    ...empty,
    leads: [lead],
    patients: [{ ...patient, createdAtMs: null }],
    ledger: [{ patientId: "P1", type: "payment", date: "2024-03-01", paid: 2000 }, { patientId: "P1", type: "payment", date: "2026-11-07", paid: 500 }],
  }), "patient with no createdAt");
  eq([p.patientId, p.returning, p.money], ["P1", false, 500], "a 2024 payment is not this lead's money");
}
eq(only(buildPeople({ ...empty, leads: [lead], patients: [patient] }), "no money").paid, false, "no rows → not paid");
eq(only(buildPeople({ ...empty, leads: [lead] }), "no patient").money, 0, "a lead with no patient has no money");
{
  const p = only(buildPeople({
    ...empty,
    leads: [lead],
    patients: [patient],
    ledger: [{ patientId: "P1", type: "payment", date: "2026-11-06", paid: 100.1 }, { patientId: "P1", type: "payment", date: "2026-11-07", paid: 200.2 }],
  }), "cents");
  eq(p.money, 300.3, "money is summed to the cent, without float dust");
}

// --- 10. Booked ------------------------------------------------------------------------------------
{
  const base = { ...empty, leads: [lead], patients: [patient] };
  eq(only(buildPeople({ ...base, appointments: [{ patientId: "P1", date: "2026-11-10", status: "Scheduled" }] }), "b1").booked, true, "an appointment on/after arrival → booked");
  eq(only(buildPeople({ ...base, appointments: [{ patientId: "P1", date: "2026-11-05", status: "Scheduled" }] }), "b2").booked, true, "an appointment on the arrival day → booked");
  eq(only(buildPeople({ ...base, appointments: [{ patientId: "P1", date: "2026-10-01", status: "Completed" }] }), "b3").booked, false, "an appointment before arrival is not this booking");
  eq(only(buildPeople({ ...empty, leads: [{ ...lead, stage: "booked" }] }), "b4").booked, true, "lead stage booked → booked");
  eq(only(buildPeople({ ...empty, leads: [{ ...lead, stage: "won" }] }), "b5").booked, true, "lead stage won → booked");
  eq(only(buildPeople({ ...empty, leads: [{ ...lead, stage: "contacted" }] }), "b6").booked, false, "lead stage contacted is not booked");
  eq(only(buildPeople({ ...empty, leads: [lead], conversations: [{ key: "1001234567", outcome: "booked" }] }), "b7").booked, true, "booked via chat outcome (the desk deleted the bot's appointment)");
  eq(only(buildPeople({ ...empty, leads: [lead, { ...lead, id: "L2", createdAtMs: at("2026-11-09T10:00:00Z"), stage: "booked" }] }), "b8").booked, true, "a later lead of the same person that booked counts");
}

// --- 11. Came --------------------------------------------------------------------------------------
{
  const base = { ...empty, leads: [lead], patients: [patient] };
  eq(only(buildPeople({ ...base, appointments: [{ patientId: "P1", date: "2026-11-10", status: "Checking Out" }] }), "c1").came, true, "an attended appointment → came");
  eq(only(buildPeople({ ...base, appointments: [{ patientId: "P1", date: "2026-11-10", status: "No Show" }] }), "c2").came, false, "a no-show did not come");
  eq(only(buildPeople({ ...base, appointments: [{ patientId: "P1", date: "2026-11-10", status: "Scheduled" }] }), "c3").came, false, "a future booking is not a visit");
  const p = only(buildPeople({ ...base, ledger: [{ patientId: "P1", type: "payment", date: "2026-11-12", paid: 300 }] }), "c4");
  eq([p.came, p.booked, p.paid], [true, false, true], "came via a payment with no appointment");
  eq(only(buildPeople({ ...base, ledger: [{ patientId: "P1", type: "procedure", date: "2026-11-12", amount: 300 }] }), "c5").came, true, "any ledger row of the patient after arrival → came");
  eq(only(buildPeople({ ...base, ledger: [{ patientId: "P1", type: "payment", date: "2026-11-12", paid: 300, status: "deleted" }] }), "c6").came, false, "a deleted row is no proof of a visit");
  eq(byKey(buildPeople({ ...base, patients: [{ ...patient, createdAtMs: at("2026-01-01T09:00:00Z") }], ledger: [{ patientId: "P1", type: "payment", date: "2026-03-01", paid: 300 }] }), "lead:L1")?.came, false, "an old visit of a returning patient is not this one");
}

// --- 12. Talked back -------------------------------------------------------------------------------
eq(only(buildPeople({ ...empty, leads: [{ ...lead, fromForm: true }] }), "t1").talkedBack, true, "a lead form is talking back");
eq(only(buildPeople({ ...empty, leads: [{ ...lead, questionCount: 2 }] }), "t2").talkedBack, true, "questions asked → talked back");
eq(only(buildPeople({ ...empty, leads: [{ ...lead, questionCount: 0 }] }), "t3").talkedBack, false, "an ad tap alone is not talking back");
eq(only(buildPeople({ ...empty, leads: [lead], conversations: [{ key: "1001234567", adId: "AD9" }] }), "t4").talkedBack, false, "a chat with no typed message is not talking back");

// --- 13. Grade ------------------------------------------------------------------------------------
eq(only(buildPeople({ ...empty, leads: [{ ...lead, staffGrade: "cold", aiGrade: "hot" }] }), "g1").grade, "cold", "grade: staff cold beats ai hot");
eq(only(buildPeople({ ...empty, leads: [{ ...lead, aiGrade: "warm" }] }), "g2").grade, "warm", "ai grade when the desk gave none");
eq("grade" in only(buildPeople({ ...empty, leads: [lead] }), "g3"), false, "no grade → the field is left out");

// --- 14. Source and the Cairo day ----------------------------------------------------------------
eq(only(buildPeople({ ...empty, leads: [{ ...lead, source: "WhatsApp", ad: { name: "Ad …123456" } }] }), "s1").source, "Meta ads", "a person with an ad is always Meta ads");
eq(only(buildPeople({ ...empty, leads: [{ ...lead, source: "whatsapp_bot" }] }), "s2").source, "WhatsApp", "a lead's source is normalised");
eq(only(buildPeople({ ...empty, leads: [{ ...lead, source: "" }] }), "s3").source, "Unknown", "a lead with no source is Unknown");
{
  const p = only(buildPeople({ ...empty, leads: [{ ...lead, createdAtMs: at("2026-10-31T22:30:00Z") }] }), "cairo");
  eq([p.day, p.month], ["2026-11-01", "2026-11"], "22:30 UTC on 31 Oct is 1 Nov in Cairo");
}
{
  // The Cairo day is cached per UTC hour: both sides of Cairo midnight, winter (UTC+2) and summer (UTC+3).
  const moments = ["2026-11-30T21:59:59Z", "2026-11-30T22:00:00Z", "2026-07-15T20:59:59Z", "2026-07-15T21:00:00Z", "2026-11-30T21:00:00Z"];
  const people = buildPeople({ ...empty, leads: moments.map((iso, i) => ({ ...lead, id: `M${i}`, phone: `0155000000${i}`, createdAtMs: at(iso) })) });
  eq(moments.map((_, i) => byKey(people, `lead:M${i}`)?.day), ["2026-11-30", "2026-12-01", "2026-07-15", "2026-07-16", "2026-11-30"], "Cairo midnight in winter and in summer, one second apart");
}

// --- 15. Branch, and nothing undefined ------------------------------------------------------------
eq(only(buildPeople({ ...empty, leads: [{ ...lead, branchId: "LEADB" }], patients: [{ ...patient, branchId: "PATB" }] }), "br1").branchId, "PATB", "the patient's branch, where they are treated");
eq(only(buildPeople({ ...empty, leads: [{ ...lead, branchId: "LEADB" }] }), "br2").branchId, "LEADB", "else the lead's branch");
{
  const people = buildPeople({
    ...empty,
    leads: [lead, { ...lead, id: "X", phone: "01550000000" }],
    patients: [patient, { ...patient, id: "W", phone: "01223334445", referral: "Walk-in" }],
  });
  ok(people.every((p) => Object.values(p).every((v) => v !== undefined)), "no person carries an undefined field (Firestore rejects it)");
  eq(people.map((p) => p.key), ["lead:L1", "lead:X", "patient:W"], "people come out oldest first (same moment: by key)");
}

// --- 16. Empty input, and a clinic-sized input without nested scans ------------------------------
eq(buildPeople(empty), [], "no data → no people");
{
  const N = 6000;
  const phone = (i: number) => `010${String(i).padStart(8, "0")}`;
  const big: AnalysisInput = {
    leads: Array.from({ length: N }, (_, i) => ({ ...lead, id: `L${i}`, phone: `+2${phone(i)}`, createdAtMs: at("2026-06-01T10:00:00Z") + i * 60_000 })),
    patients: Array.from({ length: N }, (_, i) => ({ ...patient, id: `P${i}`, phone: phone(i), createdAtMs: at("2026-06-01T11:00:00Z") + i * 60_000 })),
    appointments: Array.from({ length: N }, (_, i) => ({ patientId: `P${i}`, date: "2026-12-01", status: "Completed" })),
    ledger: Array.from({ length: N * 2 }, (_, i) => ({ patientId: `P${i % N}`, type: "payment", date: "2026-12-01", paid: 10 })),
    conversations: Array.from({ length: N }, (_, i) => ({ key: `2${phone(i).slice(1)}`, adTypedAt: 1 })),
  };
  const t0 = Date.now();
  const people = buildPeople(big);
  const ms = Date.now() - t0;
  eq(people.length, N, "6,000 leads each matched to their patient");
  ok(people.every((p) => p.patientId && p.came && p.talkedBack && p.money === 20), "every one matched, came, typed and paid");
  ok(ms < 4000, `6,000 leads × 6,000 patients in ${ms} ms (a nested scan would take far longer)`);
}

console.log(`marketing people: ${checks} checks passed`);
