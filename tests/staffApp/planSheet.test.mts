/**
 * The plan sheet the phone sends to the patient on WhatsApp (as a PDF, through the website's own
 * route). Run: npx tsx tests/staffApp/planSheet.test.mts
 */
import assert from "node:assert/strict";

import { planSheetHtml, sendResult, type SheetPage } from "../../apps/staff/src/logic/planSheet";

const page: SheetPage = {
  lang: "en",
  clinic: { name: "Alpha <Dental> Clinic", address: "12 Nile St & Co", phone: "0100 000 0000" },
  dateLabel: "16 Dec 2026",
  patientName: "Mona Adel",
  doctor: "Dr Ali Samir",
  currency: "EGP",
  sheet: {
    letter: "B",
    title: "Zirconia crown",
    total: 5400,
    visits: [
      { rows: [{ name: "Crown preparation", teeth: "UR6", qty: 1, unit: 0, note: "" }, { name: "Filling", teeth: "UR7, UR8", qty: 2, unit: 450, note: "deep" }] },
      { rows: [{ name: "Zirconia crown", teeth: "UR6", qty: 1, unit: 4500, note: "" }] },
    ],
  },
};
const html = planSheetHtml(page);
assert.ok(html.startsWith("<!DOCTYPE html>"));
assert.ok(html.includes('dir="ltr"') && html.includes('lang="en"'));
assert.ok(html.includes("Alpha &lt;Dental&gt; Clinic") && !html.includes("<Dental>"), "whatever the clinic typed is escaped");
assert.ok(html.includes("12 Nile St &amp; Co"));
for (const word of ["Treatment Plan", "Option B · Zirconia crown", "Mona Adel", "Dr Ali Samir", "16 Dec 2026", "Visit 1", "Visit 2", "Crown preparation", "UR7, UR8", "deep", "Grand Total", "5,400 EGP", "900", "4,500"]) {
  assert.ok(html.includes(word), `the sheet shows "${word}"`);
}
assert.ok(html.includes("This is a proposed treatment plan."), "the website sheet's own closing line");
assert.ok(!/<script/i.test(html), "nothing runs inside the sheet");
assert.ok(!/https?:\/\//.test(html), "nothing is fetched from the internet to draw it");

// One visit: no "Visit 1" heading. No prices (a login that may not see money): no price columns, no total.
const plain = planSheetHtml({ ...page, sheet: { ...page.sheet, total: 0, visits: [{ rows: [{ name: "Scaling", teeth: "", qty: 1, unit: 0, note: "" }] }] } });
assert.ok(!plain.includes("Visit 1") && !plain.includes("Grand Total") && !plain.includes("Unit Price"));
assert.ok(plain.includes("Scaling"));

const ar = planSheetHtml({ ...page, lang: "ar" });
assert.ok(ar.includes('dir="rtl"') && ar.includes("خطة العلاج") && ar.includes("الزيارة 2") && ar.includes("الإجمالي الكلي") && ar.includes("اختيار B"));

// What the website's route answered, as what the phone does next.
assert.deepEqual(sendResult({ ok: true }, "en"), { kind: "sent", text: "Sent to the patient on WhatsApp as a PDF" });
assert.deepEqual(sendResult({ ok: true, manual: true, phone: "+20 100 123 4567", text: "خطة العلاج\n\nhttps://x.test/a b" }, "en"), {
  kind: "open",
  url: "https://wa.me/201001234567?text=" + encodeURIComponent("خطة العلاج\n\nhttps://x.test/a b"),
  text: "Opening WhatsApp — press send there",
});
assert.equal(sendResult({ ok: true, manual: true, phone: "", text: "x" }, "en").kind, "failed", "a hand-over with no number is not a send");
assert.deepEqual(sendResult({ ok: false, error: "Patient has no phone number" }, "en"), { kind: "failed", text: "This patient has no phone number." });
assert.deepEqual(sendResult({ ok: false, error: "Patient opted out of WhatsApp messages" }, "ar"), { kind: "failed", text: "المريض طلب ما يستقبلش رسائل واتساب." });
assert.equal(sendResult({ error: "Clinical PDFs on WhatsApp are not included in this clinic's subscription." }, "en").text, "Sending plans on WhatsApp is not part of this clinic's subscription.");
assert.equal(sendResult({ ok: false, error: "Something odd" }, "en").text, "Something odd");
assert.equal(sendResult(null, "en").text, "Not sent. Try again.");
assert.equal(sendResult(null, "ar").text, "ما اتبعتش. جرّب تاني.");

console.log("staff app plan sheet: ok");
