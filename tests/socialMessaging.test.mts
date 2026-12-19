/**
 * Facebook Messenger and Instagram Direct, answered by the same bot as WhatsApp.
 *
 * Pure checks on the address, the chat key and the webhook reader, plus source checks for the
 * wiring that must never go wrong: a Messenger reply going to the patient's WhatsApp, a typed
 * number unlocking someone else's file, or lead forms losing their webhook.
 * Run: npm run test:social
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isSocialAddress, parseSocialAddress, socialAddress, socialKey, splitForSocial } from "../src/lib/socialAddress";
import { extractSocialMessages } from "../src/lib/socialInbound";
import { parseMessengerReferral } from "../src/lib/bot/adReferral";
import { isHiddenSender } from "../src/lib/waUserId";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

function test(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

const PSID = "24675123456789012";
const IGSID = "17841400123456789";

test("addresses and keys carry the channel, and are never phones", () => {
  assert.equal(socialAddress("facebook", PSID), `fb:${PSID}`);
  assert.equal(socialAddress("instagram", IGSID), `ig:${IGSID}`);
  assert.deepEqual(parseSocialAddress(`fb:${PSID}`), { channel: "facebook", id: PSID });
  assert.deepEqual(parseSocialAddress(`ig_${IGSID}`), { channel: "instagram", id: IGSID });
  assert.equal(socialKey(`fb:${PSID}`), `fb_${PSID}`);
  assert.equal(socialKey(`fb_${PSID}`), `fb_${PSID}`);
  assert.equal(isSocialAddress("+201551552440"), false);
  assert.equal(isSocialAddress("201551552440"), false);
  assert.equal(isSocialAddress("fb:"), false);
  assert.equal(isHiddenSender(`fb:${PSID}`), true);
  assert.equal(isHiddenSender(`ig:${IGSID}`), true);
  assert.equal(isHiddenSender("+201551552440"), false);
});

test("the chat key keeps social ids apart from phone numbers", () => {
  const conv = src("src/lib/bot/conversation.ts");
  assert.match(conv, /const social = socialKey\(raw\);\n\s+if \(social\) return social;/);
  // Before the phone reduction, or the digits would land on a real patient's thread.
  assert.ok(conv.indexOf("socialKey(raw)") < conv.indexOf("return phoneMatchKey(raw)"));
});

test("a long reply is split for Instagram's 1000-character limit", () => {
  const long = Array.from({ length: 40 }, (_, i) => `سطر رقم ${i} فيه كلام عن الأسعار والمواعيد`).join("\n");
  const parts = splitForSocial(long, 1000);
  assert.ok(parts.length >= 2);
  assert.ok(parts.every((p) => p.length <= 1000));
  assert.equal(parts.join("\n").replace(/\s+/g, ""), long.replace(/\s+/g, ""));
  assert.deepEqual(splitForSocial("أهلاً", 1000), ["أهلاً"]);
});

test("Messenger: text, a tapped quick reply, a photo, a postback; echoes and reads ignored", () => {
  const body = {
    object: "page",
    entry: [
      {
        id: "1001",
        messaging: [
          { sender: { id: PSID }, recipient: { id: "1001" }, message: { mid: "m1", text: "عايز أحجز" } },
          { sender: { id: PSID }, recipient: { id: "1001" }, message: { mid: "m2", text: "الثلاثاء", quick_reply: { payload: "d2026-12-22|" } } },
          { sender: { id: PSID }, recipient: { id: "1001" }, message: { mid: "m3", attachments: [{ type: "image", payload: { url: "https://x/y.jpg" } }] } },
          { sender: { id: PSID }, recipient: { id: "1001" }, postback: { mid: "m4", title: "احجز", payload: "m1" } },
          { sender: { id: "1001" }, recipient: { id: PSID }, message: { mid: "m5", text: "رد البوت", is_echo: true } },
          { sender: { id: PSID }, recipient: { id: "1001" }, read: { watermark: 1 } },
        ],
      },
    ],
  };
  const got = extractSocialMessages(body);
  assert.equal(got.length, 4);
  assert.deepEqual(got.map((m) => m.channel), ["facebook", "facebook", "facebook", "facebook"]);
  assert.equal(got[0].text, "عايز أحجز");
  assert.equal(got[1].text, "d2026-12-22|");
  assert.equal(got[1].label, "الثلاثاء");
  assert.equal(got[2].media, "image");
  assert.equal(got[2].mediaUrl, "https://x/y.jpg");
  assert.equal(got[3].text, "m1");
  assert.ok(got.every((m) => m.accountId === "1001" && m.senderId === PSID));
});

test("Instagram: voice note, story mention kept but not answered, deleted dropped", () => {
  const body = {
    object: "instagram",
    entry: [
      {
        id: "17841400000000001",
        messaging: [
          { sender: { id: IGSID }, recipient: { id: "17841400000000001" }, message: { mid: "i1", attachments: [{ type: "audio", payload: { url: "https://x/a.mp4" } }] } },
          { sender: { id: IGSID }, recipient: { id: "17841400000000001" }, message: { mid: "i2", attachments: [{ type: "story_mention", payload: { url: "https://x/s" } }] } },
          { sender: { id: IGSID }, recipient: { id: "17841400000000001" }, message: { mid: "i3", is_deleted: true } },
        ],
      },
    ],
  };
  const got = extractSocialMessages(body);
  assert.equal(got.length, 2);
  assert.equal(got[0].channel, "instagram");
  assert.equal(got[0].media, "audio");
  assert.equal(got[1].unsupported, "story_mention");
  assert.equal(got[1].media, undefined);
});

test("anything that is not Messenger or Instagram yields nothing", () => {
  assert.deepEqual(extractSocialMessages({ object: "whatsapp_business_account", entry: [] }), []);
  assert.deepEqual(extractSocialMessages(null), []);
  assert.deepEqual(extractSocialMessages({ object: "page", entry: [{ id: "1", changes: [{ field: "leadgen" }] }] }), []);
});

test("the bot answers on the chat they wrote in, never on their WhatsApp number", () => {
  const r = src("src/lib/bot/respond.ts");
  assert.match(r, /const replyTo = socialChat \? chatId : phone \|\| chatId;/);
  // Never written onto the patient's WhatsApp identity.
  assert.match(r, /\.\.\.\(isLidChat && !socialChat \? \{ whatsappLid: chatId,/);
  assert.match(r, /if \(claimedPatient && !socialChat\) \{/);
  assert.match(r, /if \(!phone && isLidChat && !socialChat\) \{/);
});

test("a typed number of a patient on file goes to the desk, not into their file", () => {
  const r = src("src/lib/bot/respond.ts");
  const at = r.indexOf("if (claimedPatient && socialChat) {");
  assert.ok(at > 0);
  const block = r.slice(at, at + 900);
  assert.match(block, /markHandoff\(/);
  assert.match(block, /return skip\("social_existing_patient"\)/);
  // The check comes before any binding of the number to this chat.
  assert.ok(at < r.indexOf("if (claimedPatient && !socialChat) {"));
});

test("senders route fb:/ig: addresses to the Page, not to WhatsApp", () => {
  const d = src("src/lib/whatsappDelivery.ts");
  assert.match(d, /if \(parseSocialAddress\(to\)\) return sendSocialOrThrow\(clinicId, to, text\);/);
  assert.match(d, /if \(parseSocialAddress\(to\)\) return sendSocialOrThrow\(clinicId, to, textFallback, structure\);/);
  const reply = src("src/app/api/whatsapp/reply/route.ts");
  assert.match(reply, /const socialTo = parseSocialAddress\(rawTo\);/);
  assert.ok(reply.indexOf("parseSocialAddress(rawTo)") < reply.indexOf("normalizeToE164AssumingCountry(rawTo)"));
});

test("lead forms keep their webhook: messages are passed on, leads untouched", () => {
  const f = src("functions/metaLeads.js");
  assert.match(f, /if \(hasMessaging\(body\)\) \{\n\s+await forwardMessaging\(req\.rawBody, req\.headers\["x-hub-signature-256"\]\);/);
  // Forwarding happens after the signature check, and the leadgen loop is still there.
  assert.ok(f.indexOf("verifyMetaSignature(req.rawBody") < f.indexOf("if (hasMessaging(body))"));
  assert.match(f, /if \(change\.field !== "leadgen"\) continue;/);
  // Every subscription call keeps leadgen.
  assert.match(src("src/app/api/admin/meta-social-config/route.ts"), /const PAGE_FIELDS = "leadgen,messages,messaging_postbacks";/);
  assert.match(src("src/app/api/admin/meta-connections/route.ts"), /"leadgen,messages,messaging_postbacks" : "leadgen"/);
});

test("functions: hasMessaging tells chat deliveries from lead deliveries", () => {
  const req = createRequire(import.meta.url);
  const { hasMessaging } = req("../functions/metaLeads.js");
  assert.equal(hasMessaging({ entry: [{ messaging: [{ sender: { id: "1" } }] }] }), true);
  assert.equal(hasMessaging({ entry: [{ changes: [{ field: "leadgen" }] }] }), false);
  assert.equal(hasMessaging({}), false);
});

test("Messenger ad referrals: read from the message, the postback and a bare referral event", () => {
  const ref = { source: "ADS", type: "OPEN_THREAD", ad_id: "6001", ads_context_data: { ad_title: "Implant offer", photo_url: "https://x/p.jpg", post_id: "77" } };
  assert.deepEqual(parseMessengerReferral(ref), { sourceId: "6001", sourceType: "ad", headline: "Implant offer", thumbnailUrl: "https://x/p.jpg", mediaType: "image" });
  assert.equal(parseMessengerReferral({ ...ref, ads_context_data: { video_url: "https://x/v.mp4" } })?.mediaType, "video");
  assert.equal(parseMessengerReferral({ source: "SHORTLINK", ref: "x" }), null);
  assert.equal(parseMessengerReferral({ source: "ADS" }), null);
  const page = (ev: object) => ({ object: "page", entry: [{ id: "P1", messaging: [{ sender: { id: "U1" }, timestamp: 5, ...ev }] }] });
  const inMsg = extractSocialMessages(page({ message: { mid: "m1", text: "سعر الزرعة؟", referral: ref } }));
  assert.equal(inMsg[0].ad?.sourceId, "6001");
  const inPostback = extractSocialMessages(page({ postback: { mid: "m2", title: "Get started", payload: "GET_STARTED", referral: ref } }));
  assert.equal(inPostback[0].ad?.sourceId, "6001");
  const bare = extractSocialMessages(page({ referral: ref }));
  assert.equal(bare.length, 1);
  assert.equal(bare[0].text, "");
  assert.equal(bare[0].referralOnly, true);
  assert.equal(bare[0].ad?.headline, "Implant offer");
  assert.equal(extractSocialMessages(page({ referral: { source: "SHORTLINK" } })).length, 0, "a non-ad referral alone is nothing");
  assert.equal(extractSocialMessages(page({ message: { mid: "m3", text: "hi" } }))[0].ad, undefined);
});

test("meta-social route: a bare ad referral is recorded and never answered; a message carries its ad to the bot", () => {
  const r = src("src/app/api/webhooks/meta-social/route.ts");
  assert.match(r, /if \(msg\.referralOnly\) \{[\s\S]{0,400}recordAdReferral\(/);
  assert.match(r, /respondToPatientMessage\(\{[\s\S]{0,400}ad: msg\.ad,/);
});

console.log("all social messaging checks passed");
