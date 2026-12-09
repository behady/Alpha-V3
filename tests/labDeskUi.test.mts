/**
 * W9 on the website: the lab page and the case window for desk orders, change requests, the shade
 * photo and the bridge kind. Pure helpers run; the screens are read as source (no browser here).
 *
 *   npm run test:lab-ui
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canAskLabChange,
  decideChangeRequest,
  shadePhotoAllowed,
  shadePhotoUploadType,
  withChangeRequest,
  type LabChangeRequest,
} from "../src/lib/labCases";
import { labShadePhotoPath } from "../src/lib/storagePaths";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

check("a change can be asked only while the case is at the lab", () => {
  assert.equal(canAskLabChange("at_lab"), true);
  assert.equal(canAskLabChange("returned_to_lab"), true);
  for (const s of ["requested", "draft", "tryin_back", "back", "fitted", "cancelled", "weird", undefined]) {
    assert.equal(canAskLabChange(s as string), false, String(s));
  }
});

check("asking appends a pending request; answering once, never twice", () => {
  const first: LabChangeRequest = { id: "r1", text: "Shade A3", byUid: "u1", byName: "Dr Ali", at: 10, status: "pending" };
  const list = withChangeRequest(undefined, first);
  assert.deepEqual(list, [first]);
  const two = withChangeRequest(list, { ...first, id: "r2", text: "Shorter", at: 20 });
  assert.equal(two.length, 2);
  assert.equal(list.length, 1, "the old list is not changed in place");

  const done = decideChangeRequest(two, "r1", "done", "Hagar", 30);
  assert.ok(done);
  assert.deepEqual(done![0], { ...first, status: "done", decidedByName: "Hagar", decidedAt: 30 });
  assert.equal(done![1].status, "pending", "the other request is untouched");
  assert.equal(decideChangeRequest(done!, "r1", "declined", "Mona", 40), null, "an answered request cannot be answered again");
  assert.equal(decideChangeRequest(done!, "nope", "done", "Mona", 40), null, "an unknown request is refused");
  const declined = decideChangeRequest(done!, "r2", "declined", "Mona", 50);
  assert.equal(declined![1].status, "declined");
});

check("the shade photo goes under the clinic's lab folder, named by time", () => {
  assert.equal(labShadePhotoPath("K1", "c1", 1700000000000), "clinics/K1/lab/c1/shade-1700000000000.jpg");
  assert.throws(() => labShadePhotoPath("", "c1", 1));
  assert.throws(() => labShadePhotoPath("null", "c1", 1));
  assert.throws(() => labShadePhotoPath("K1", "a/b", 1));
  assert.throws(() => labShadePhotoPath("K1", "", 1));
  assert.equal(labShadePhotoPath("K1", "c1", 5, "png"), "clinics/K1/lab/c1/shade-5.png", "an uncompressed PNG keeps its own kind");
  assert.equal(labShadePhotoPath("K1", "c1", 5, "exe"), "clinics/K1/lab/c1/shade-5.jpg", "anything else is named .jpg");
});

check("what a shade photo is uploaded as: shrunk JPEG, else its own image type, else refused", () => {
  assert.deepEqual(shadePhotoUploadType(true, "image/heic"), { contentType: "image/jpeg", ext: "jpg" });
  assert.deepEqual(shadePhotoUploadType(false, "image/png"), { contentType: "image/png", ext: "png" });
  assert.deepEqual(shadePhotoUploadType(false, "image/jpeg"), { contentType: "image/jpeg", ext: "jpg" });
  assert.deepEqual(shadePhotoUploadType(false, "image/webp"), { contentType: "image/webp", ext: "webp" });
  assert.equal(shadePhotoUploadType(false, "image/heic"), null, "a phone photo the browser cannot read is refused, not mislabelled");
  assert.equal(shadePhotoUploadType(false, ""), null);
});

check("a shade photo is offered before the order leaves; an old case at the lab gets no new upload", () => {
  assert.equal(shadePhotoAllowed(null), true, "a new order");
  assert.equal(shadePhotoAllowed("requested"), true);
  assert.equal(shadePhotoAllowed("draft"), true);
  for (const s of ["at_lab", "returned_to_lab", "tryin_back", "back", "fitted", "cancelled"]) assert.equal(shadePhotoAllowed(s), false, s);
});

const modal = src("src/components/lab/LabCaseModal.tsx");

check("case window: Send to the desk saves a requested order without a lab", () => {
  assert.ok(modal.includes('"Send to the desk"') && modal.includes('"ابعت للاستقبال"'));
  assert.match(modal, /handleSave\("requested"\)/);
  assert.match(modal, /canSendToDesk = Boolean\(workType\) && !saving/, "only the work is needed for the desk");
  assert.match(modal, /status: mode === "requested" \? "requested"/);
});

check("case window: a requested case is completed and sent by the desk", () => {
  assert.ok(modal.includes('"Send to lab"') && modal.includes('"ابعت للمعمل"'));
  assert.match(modal, /isRequested = existing\?\.status === "requested"/);
  assert.match(modal, /const sending: LabCase = \{ ...existing, ...common \};\r?\n\s*await advanceLabCase\(sending, "at_lab"/, "through the existing send logic");
});

check("case window: change requests (ask, Done, Decline) and the old-case gate", () => {
  assert.ok(modal.includes('"Ask for a change"') && modal.includes('"اطلب تعديل"'));
  assert.ok(modal.includes('"Done"') && modal.includes('"اتعمل"'));
  assert.ok(modal.includes('"Decline"') && modal.includes('"مرفوض"'));
  assert.match(modal, /existing && canAskLabChange\(existing\.status\) && \(/, "ask only when the case is at the lab");
  assert.match(modal, /changeList\.length > 0 && \(/, "an old case with no requests shows no list");
  assert.match(modal, /askLabChange\(/);
  assert.match(modal, /decideLabChange\(/);
  assert.match(modal, /notifyLabCaseRequested\(/, "a desk order rings the desk");
  assert.match(modal, /notifyLabChangeRequested\(/, "a change request rings the desk");
  assert.match(modal, /notifyLabChangeAnswered\(/, "the answer rings the dentist who asked");
});

check("case window: bridge kind only on a bridge; shade photo via the helper, image only, 20 MB", () => {
  assert.match(modal, /bridgeOn && \(\n\s*<div data-w9="bridge-kind">/);
  assert.match(modal, /BRIDGE_KINDS\.map/);
  assert.ok(modal.includes('"Bridge kind"') && modal.includes('"نوع الكوبري"'));
  assert.match(modal, /\.\.\.\(bridgeOn && bridgeKind \? \{ bridgeKind \} : \{\}\)/, "no bridgeKind key unless picked on a bridge");
  assert.match(modal, /uploadLabShadePhoto\(/);
  const write = src("src/lib/labCaseWrite.ts");
  assert.match(write, /uploadLabShadePhoto\(\s*clinicId: string/, "the clinic comes from the screen, not the global pointer");
  assert.match(write, /labShadePhotoPath\(clinicId, caseId, at, kind\.ext\)/);
  assert.doesNotMatch(write, /currentClinicId/);
  assert.match(modal, /uploadLabShadePhoto\(clinicId, /);
  assert.ok(modal.includes("This photo type can't be used — take a JPG/PNG.") && modal.includes("نوع الصورة ده مينفعش — صوّرها JPG أو PNG."));
  assert.match(modal, /accept="image\/\*"/);
  assert.match(modal, /20 \* 1024 \* 1024/);
  assert.match(modal, /shadePhotoAllowed\(existing \? existing\.status : null\) && \(/);
  assert.match(modal, /shadePhoto && \(/, "the photo is shown only when there is one");
});

const page = src("src/app/(dashboard)/lab/page.tsx");

check("lab page: desk orders pinned on top with Complete and send; a pending-change badge", () => {
  assert.ok(page.includes('"Complete and send"') && page.includes('"كمّل وابعت"'));
  assert.ok(page.includes('"Change asked"') && page.includes('"طلب تعديل"'));
  assert.match(page, /Number\(b\.status === "requested"\) - Number\(a\.status === "requested"\)/);
  assert.match(page, /pendingChangeRequests\(labCase\)\.length > 0/);
  assert.match(page, /labCase\.status === "requested" \? \[\] : nextStatuses/, "no quick moves on a desk order");
});

check("patient file: a desk order shows its label and no quick moves", () => {
  const tab = src("src/components/lab/PatientLabTab.tsx");
  assert.match(tab, /c\.status === "requested"\s*\? \[\]/);
});

check("writes go through labCaseWrite, in transactions", () => {
  const write = src("src/lib/labCaseWrite.ts");
  for (const fn of ["askLabChange", "decideLabChange", "setLabShadePhoto"]) assert.match(write, new RegExp(`export async function ${fn}\\(`));
  assert.match(write, /askLabChange[\s\S]*?runTransaction/);
  assert.match(write, /decideLabChange[\s\S]*?runTransaction[\s\S]*?decideChangeRequest/);
});

console.log(`\n${passed} passed`);
