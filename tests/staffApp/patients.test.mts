// The Patients tab's rules: what a patient row says, who is found, and whose patients are "mine".
import assert from "node:assert/strict";
import { alertsOf, avatarOf, medicalForm, medicalPatch, foundTitle, myGroups, patientFromDoc, patientRowView, phoneShown, searchBook, shownHits } from "../../apps/staff/src/logic/patients";
import { readSwitches } from "../../apps/staff/src/logic/switches";

// A patient document, as the website saves it.
const mona = patientFromDoc("p1", { name: "Mona Adel", phone: "+201002457781", allergies: "Penicillin", medicalHistory: "Diabetes, Blood thinner — Warfarin" }, "en");
assert.deepEqual(mona, { id: "p1", name: "Mona Adel", phone: "+201002457781", alerts: ["Allergy: Penicillin", "Diabetes", "Blood thinner — Warfarin"] });
assert.deepEqual(alertsOf({ medicalHistory: "None (Healthy)" }, "en"), [], "healthy is not an alert");
assert.deepEqual(alertsOf({ allergies: "  " }, "en"), []);
assert.deepEqual(alertsOf({ allergies: "بنسلين" }, "ar"), ["حساسية: بنسلين"]);

// ── Editing the medical alert (the website's own two boxes, and its byline) ──
assert.deepEqual(medicalForm({ allergies: " Penicillin ", medicalHistory: "None (Healthy)" }), { allergies: "Penicillin", history: "" });
assert.deepEqual(medicalForm({ medicalHistory: "Diabetes, Asthma" }), { allergies: "", history: "Diabetes, Asthma" });
assert.deepEqual(medicalForm(null), { allergies: "", history: "" });
const at = "2026-12-17T09:00:00.000Z";
assert.deepEqual(medicalPatch({ allergies: "Penicillin", medicalHistory: "Diabetes" }, { allergies: " Penicillin, latex ", history: "Diabetes" }, "Dr Ali", at), {
  allergies: "Penicillin, latex", medicalHistory: "Diabetes", medicalNotesBy: "Dr Ali", medicalNotesAt: at,
});
// Nothing changed: nothing is written, so nobody is named as the author of words they did not write.
assert.equal(medicalPatch({ allergies: "Penicillin", medicalHistory: "Diabetes" }, { allergies: "Penicillin ", history: " Diabetes" }, "Dr Ali", at), null);
// Clearing both boxes is a real change; "healthy" is never written by the phone (nobody said so).
assert.deepEqual(medicalPatch({ allergies: "Penicillin" }, { allergies: "", history: "" }, "Dr Ali", at), { allergies: "", medicalHistory: "", medicalNotesBy: "Dr Ali", medicalNotesAt: at });
assert.equal(medicalPatch({ medicalHistory: "None (Healthy)" }, { allergies: "", history: "" }, "Dr Ali", at), null);
assert.equal(medicalPatch({}, { allergies: "x".repeat(900), history: "" }, "Dr Ali", at)!.allergies.length, 500);

// ── The person's own switches (users/{uid}.appSwitches) ──────────────────────
assert.deepEqual(readSwitches(undefined, "Dentist"), { hideAlert: false, allBookings: false });
assert.deepEqual(readSwitches(undefined, "Owner"), { hideAlert: false, allBookings: true });
assert.deepEqual(readSwitches({}, "Admin"), { hideAlert: false, allBookings: true });
assert.deepEqual(readSwitches({ hideAlert: true, allBookings: true }, "Dentist"), { hideAlert: true, allBookings: true });
assert.deepEqual(readSwitches({ allBookings: false }, "Owner"), { hideAlert: false, allBookings: false });
assert.deepEqual(readSwitches({ hideAlert: "yes", allBookings: 1 }, "Dentist"), { hideAlert: false, allBookings: false }, "only a real yes or no counts");
assert.equal(patientFromDoc("p9", { mobile: "01095550000" }, "en").name, "", "a file with no name keeps an empty name, never 'undefined'");
assert.equal(patientFromDoc("p9", { mobile: "01095550000" }, "en").phone, "01095550000", "any of the website's phone fields");

// The phone as a person reads it; kept left-to-right inside an Arabic line.
assert.equal(phoneShown("+201002457781", "en"), "0100 245 7781");
assert.equal(phoneShown("01002457781", "en"), "0100 245 7781");
assert.equal(phoneShown("+966501234567", "en"), "+966501234567", "another country is shown as saved");
assert.equal(phoneShown("", "en"), "");
assert.equal(phoneShown("+201002457781", "ar"), "\u20660100 245 7781\u2069");

// The round badge: two letters and one of five colours.
assert.deepEqual(avatarOf("Mona Adel"), { initials: "MA", bg: "#E0F2FE", ink: "#075985" });
assert.equal(avatarOf("").initials, "?");

// Search: the website's own matcher (Arabic letter forms, 0155 finds +20155), in the book's order.
const book = [
  mona,
  patientFromDoc("p2", { name: "ندي فوزي", phone: "+201551234567" }, "en"),
  patientFromDoc("p3", { name: "Youssef Fathy", phone: "+201065542098", medicalHistory: "Hypertension" }, "en"),
];
assert.deepEqual(searchBook(book, "mona").map((p) => p.id), ["p1"]);
assert.deepEqual(searchBook(book, "ندى فوزى").map((p) => p.id), ["p2"]);
assert.deepEqual(searchBook(book, "0155").map((p) => p.id), ["p2"]);
assert.deepEqual(searchBook(book, "  ").map((p) => p.id), ["p1", "p2", "p3"], "nothing typed: everyone");
assert.deepEqual(searchBook(book, "zzz"), []);
assert.equal(foundTitle(1, "en"), "1 patient found");
assert.equal(foundTitle(3, "en"), "3 patients found");
assert.equal(foundTitle(3, "ar"), "3 مرضى");
// A long answer is shown in part, and says how many are left.
const many = Array.from({ length: 130 }, (_, i) => patientFromDoc(`m${i}`, { name: `Ahmed ${i}` }, "en"));
assert.deepEqual([shownHits(many).rows.length, shownHits(many).more], [60, 70]);
assert.deepEqual([shownHits(book).rows.length, shownHits(book).more], [3, 0]);

// My patients: today and tomorrow from my bookings (in time order, once each), then who I saw lately.
const me = { staffId: "s-ali", name: "Dr Ali Samir", commissionPct: 40 };
const appt = (id: string, patientId: string, patientName: string, date: string, time: string, status = "Scheduled", doctorId = "s-ali") => ({ id, patientId, patientName, date, time, status, doctorId, doctor: doctorId === "s-ali" ? "Dr Ali Samir" : "Dr Other" });
const groups = myGroups(
  {
    today: [appt("a2", "p3", "Youssef Fathy", "2026-12-16", "01:30 PM"), appt("a1", "p1", "Mona Adel", "2026-12-16", "10:30 AM"), appt("a3", "p1", "Mona Adel", "2026-12-16", "03:00 PM"), appt("x", "p7", "Not Mine", "2026-12-16", "09:00 AM", "Scheduled", "s-other"), appt("c", "p8", "Cancelled One", "2026-12-16", "09:30 AM", "Cancelled")],
    tomorrow: [appt("t1", "p4", "Nour Khaled", "2026-12-17", "10:00 AM"), appt("t2", "p1", "Mona Adel", "2026-12-17", "11:00 AM")],
    recent: [appt("r1", "p5", "Hana Mostafa", "2026-12-01", "10:00 AM", "Completed"), appt("r2", "p5", "Hana Mostafa", "2026-12-10", "10:00 AM", "Completed"), appt("r3", "p6", "No Show Guy", "2026-12-12", "10:00 AM", "No Show"), appt("r4", "p3", "Youssef Fathy", "2026-12-14", "10:00 AM", "Completed"), appt("r5", "p9", "Sara Old", "2026-12-13", "12:00 PM", "Checking Out")],
  },
  me,
  "en",
);
assert.deepEqual(groups.today.map((g) => [g.patientId, g.next]), [["p1", "Today 10:30 AM"], ["p3", "Today 1:30 PM"]]);
assert.deepEqual(groups.tomorrow.map((g) => [g.patientId, g.next]), [["p4", "Tomorrow 10:00 AM"]], "someone already listed today is not repeated");
assert.deepEqual(groups.recent.map((g) => [g.patientId, g.last]), [["p9", "13 Dec"], ["p5", "10 Dec"]], "seen = reached the chair; newest first; not those above");
assert.equal(myGroups({ today: [appt("a1", "p1", "Mona Adel", "2026-12-16", "10:30 AM")], tomorrow: [], recent: [] }, me, "ar").today[0].next, "اليوم 10:30 ص");
assert.equal(myGroups({ today: [appt("a1", "", "Walk In", "2026-12-16", "10:30 AM")], tomorrow: [], recent: [] }, me, "en").today.length, 0, "a booking with no patient file opens nothing");

// A row: name, the line under it, the first alert.
assert.deepEqual(patientRowView(mona, { next: "Today 10:30 AM" }, false, "en"), {
  id: "p1", name: "Mona Adel", initials: "MA", avBg: "#E0F2FE", avInk: "#075985", sub: "Next · Today 10:30 AM", alert: "Allergy: Penicillin · +2", aria: "Open Mona Adel",
});
assert.equal(patientRowView(mona, { last: "25 Nov" }, true, "en").sub, "0100 245 7781 · Last visit · 25 Nov", "while digits are typed the phone leads");
assert.equal(patientRowView(mona, {}, false, "en").sub, "0100 245 7781", "nothing known about visits: the phone");
assert.equal(patientRowView(book[1], {}, false, "en").alert, "");
assert.equal(patientRowView({ id: "g", name: "Hana Mostafa", phone: "", alerts: [] }, { last: "1 Dec" }, false, "ar").sub, "آخر زيارة · 1 ديسمبر".replace("1 ديسمبر", "1 Dec"), "the caller words the day");
assert.equal(patientRowView({ id: "g", name: "", phone: "", alerts: [] }, {}, false, "en").name, "No name");

console.log("staff app patients: ok");
