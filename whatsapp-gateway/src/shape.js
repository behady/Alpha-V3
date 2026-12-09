/**
 * The translation layer between WhatsApp's own ids and shapes and the ones the web app speaks.
 *
 * Pure functions, no Baileys import: everything here is unit-tested without a socket, and the
 * shapes it produces are the contract the web app's inbound route already parses
 * (src/app/api/webhooks/whatsapp-inbound/route.ts reads the WAHA/Wapilot layout — `event` at
 * the root, the message under `payload`). Keeping that layout means the web app does not learn
 * a new gateway; it just points at a different host.
 */

const WA_USER_SUFFIX = "@s.whatsapp.net";

/**
 * What the web app sends as `chat_id` → the jid WhatsApp wants.
 *
 *   201012345678        → 201012345678@s.whatsapp.net
 *   201012345678@c.us   → 201012345678@s.whatsapp.net
 *   1234567@lid         → unchanged (an anonymised sender is a valid destination as-is)
 *   1234-5678@g.us      → unchanged (a group)
 */
export function toWaJid(chatId) {
  const s = String(chatId || "").trim();
  if (!s) return "";
  if (/@(lid|g\.us|s\.whatsapp\.net|broadcast)$/i.test(s)) return s;
  const digits = s.replace(/@c\.us$/i, "").replace(/\D/g, "");
  return digits ? `${digits}${WA_USER_SUFFIX}` : "";
}

/** WhatsApp's jid → the `@c.us` form the web app stores and matches on. */
export function toChatId(jid) {
  const s = String(jid || "").trim();
  if (!s) return "";
  // A device-qualified id (`2010…:12@s.whatsapp.net`) names one phone; the chat is the person.
  return s.replace(/:\d+@/, "@").replace(/@s\.whatsapp\.net$/i, "@c.us");
}

export function digitsOf(jid) {
  return String(jid || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

/**
 * Unwrap the envelopes WhatsApp puts around a message's actual content.
 *
 * Disappearing messages, view-once, edits and documents-with-caption each nest the real message
 * one level down. Baileys has `normalizeMessageContent` for this; it is re-implemented here so
 * the shaping stays testable without the library.
 */
export function unwrapContent(message) {
  let m = message || null;
  for (let i = 0; i < 5 && m; i++) {
    const inner =
      m.ephemeralMessage?.message ||
      m.viewOnceMessage?.message ||
      m.viewOnceMessageV2?.message ||
      m.viewOnceMessageV2Extension?.message ||
      m.documentWithCaptionMessage?.message ||
      m.editedMessage?.message ||
      null;
    if (!inner) break;
    m = inner;
  }
  return m;
}

/**
 * A shared location as words: its name and address when WhatsApp sent them, and a maps link.
 *
 * Receptionists answer "where are you?" from the phone with a pin. A pin has no text and no
 * file, so until this it was dropped on the floor and the chat screen showed the question with
 * no answer under it. A patient's pin ("I am here, how far?") reaches the bot the same way.
 */
function locationText(loc, caption) {
  const lat = Number(loc?.degreesLatitude);
  const lng = Number(loc?.degreesLongitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  const label = [loc.name, loc.address, caption].map((x) => String(x || "").trim()).filter(Boolean).join(" — ");
  return `📍 ${label ? `${label}\n` : ""}https://maps.google.com/?q=${lat},${lng}`;
}

/** A shared contact card as words: the name and the numbers on it. */
function contactText(c) {
  const name = String(c?.displayName || "").trim();
  const tels = [...String(c?.vcard || "").matchAll(/^TEL[^:\r\n]*:([^\r\n]+)/gim)].map((t) => t[1].trim()).filter(Boolean);
  const parts = [name, ...tels.filter((t) => t !== name)];
  return parts.length ? `👤 ${parts.join(" · ")}` : "";
}

/** A poll as words: the question and its options. */
function pollText(p) {
  const name = String(p?.name || "").trim();
  const options = (p?.options || []).map((o) => String(o?.optionName || "").trim()).filter(Boolean);
  if (!name && !options.length) return "";
  return `📊 ${[name, ...options.map((o) => `▫️ ${o}`)].filter(Boolean).join("\n")}`;
}

/**
 * The words in a message, from whichever field WhatsApp put them in. Empty for a bare voice note.
 *
 * A location, a contact card and a poll carry no text field, so they are spelled out here:
 * anything with neither words nor a file is dropped by the caller, and those three were.
 */
export function messageText(message) {
  const m = unwrapContent(message);
  if (!m) return "";
  const plain = String(
    m.conversation ||
      m.extendedTextMessage?.text ||
      m.imageMessage?.caption ||
      m.videoMessage?.caption ||
      m.documentMessage?.caption ||
      m.buttonsResponseMessage?.selectedDisplayText ||
      m.listResponseMessage?.title ||
      m.templateButtonReplyMessage?.selectedDisplayText ||
      m.interactiveResponseMessage?.body?.text ||
      ""
  ).trim();
  if (plain) return plain;
  if (m.locationMessage) return locationText(m.locationMessage);
  if (m.liveLocationMessage) return locationText(m.liveLocationMessage, m.liveLocationMessage.caption);
  if (m.contactMessage) return contactText(m.contactMessage);
  if (m.contactsArrayMessage) return (m.contactsArrayMessage.contacts || []).map(contactText).filter(Boolean).join("\n");
  const poll = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3;
  if (poll) return pollText(poll);
  return "";
}

/**
 * The attachment, if any, in the vocabulary the web app's media reader classifies on:
 * `ptt` is a push-to-talk voice note (what patients actually send), `audio` a forwarded file.
 */
export function messageMedia(message) {
  const m = unwrapContent(message);
  if (!m) return null;
  if (m.audioMessage) return { type: m.audioMessage.ptt ? "ptt" : "audio", mimetype: m.audioMessage.mimetype || "audio/ogg", field: "audioMessage" };
  if (m.imageMessage) return { type: "image", mimetype: m.imageMessage.mimetype || "image/jpeg", field: "imageMessage" };
  if (m.stickerMessage) return { type: "sticker", mimetype: m.stickerMessage.mimetype || "image/webp", field: "stickerMessage" };
  if (m.videoMessage) return { type: "video", mimetype: m.videoMessage.mimetype || "video/mp4", field: "videoMessage" };
  if (m.documentMessage) return { type: "document", mimetype: m.documentMessage.mimetype || "application/octet-stream", field: "documentMessage" };
  return null;
}

/** Messages that are not a person saying something: reactions, deletions, key exchanges. */
export function isSilentMessage(message) {
  const m = unwrapContent(message);
  if (!m) return true;
  const keys = Object.keys(m).filter((k) => k !== "messageContextInfo" && k !== "senderKeyDistributionMessage");
  if (keys.length === 0) return true;
  return keys.every((k) => /^(protocolMessage|reactionMessage|pollUpdateMessage|keepInChatMessage|encReactionMessage)$/.test(k));
}

/**
 * WhatsApp's own status ladder → the ack numbers the web app's parser reads
 * (lib/bot/wapilotAck.ts): -1 ERROR · 1 SERVER · 2 DEVICE · 3 READ · 4 PLAYED.
 *
 * Baileys' `WAMessageStatus`: 0 ERROR, 1 PENDING, 2 SERVER_ACK, 3 DELIVERY_ACK, 4 READ, 5 PLAYED.
 * PENDING is returned as null: it means "not yet sent", which is not a report.
 */
export function ackFromStatus(status) {
  const n = Number(status);
  if (!Number.isFinite(n)) return null;
  switch (n) {
    case 0:
      return { ack: -1, ackName: "ERROR" };
    case 2:
      return { ack: 1, ackName: "SERVER" };
    case 3:
      return { ack: 2, ackName: "DEVICE" };
    case 4:
      return { ack: 3, ackName: "READ" };
    case 5:
      return { ack: 4, ackName: "PLAYED" };
    default:
      return null;
  }
}

/**
 * The webhook body for a message, in the layout the web app already reads.
 *
 * `from` is the PHONE whenever WhatsApp let us know it. Since the lid privacy rollout a sender
 * can arrive as `1234@lid` with no phone in the message itself — but WhatsApp also hands the
 * paired phone number alongside (`remoteJidAlt`), which a third-party gateway never surfaced.
 * Passing it as `from` means the web app sees a patient it can look up instead of a stranger
 * behind a lid, and its whole lid-learning path becomes a fallback rather than the norm.
 */
export function buildMessageEvent({ instanceId, key, timestamp, text, media, mediaUrl, pushName, phoneJid, ad }) {
  const chat = toChatId(key.remoteJid);
  const from = phoneJid ? toChatId(phoneJid) : chat;
  const payload = {
    id: key.id,
    from,
    to: key.fromMe ? chat : undefined,
    fromMe: Boolean(key.fromMe),
    body: text || "",
    type: media ? media.type : "chat",
    timestamp: Number(timestamp) || Math.floor(Date.now() / 1000),
    _data: {
      notifyName: pushName || undefined,
      // Kept alongside the phone, so the web app can learn the pairing without an echo.
      lid: /@lid$/i.test(chat) ? chat : undefined,
      chatId: chat,
    },
  };
  if (media) {
    payload.mimetype = media.mimetype;
    payload.hasMedia = true;
    if (mediaUrl) payload.media = { url: mediaUrl, mimetype: media.mimetype };
  }
  // The ad this chat started from, when WhatsApp said so. Same key names the web app stores.
  if (ad) payload._data.ad = ad;
  return { event: "message", session: instanceId, instanceId, payload };
}

/**
 * The ad or post a conversation started from, when this message carries it.
 *
 * WhatsApp attaches `contextInfo.externalAdReply` to the FIRST message of a Click-to-WhatsApp
 * conversation — the ad's title and text, its id and link, and the click id Meta's Conversions
 * API credits a booking back with. The web app reads the same fields off the Cloud API's
 * `referral`, so the names here match its stored shape, not Baileys'. Only the first message
 * has it; nothing here remembers, the web app does.
 */
export function messageAd(message) {
  const m = unwrapContent(message);
  if (!m) return null;
  const ctx =
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    m.buttonsResponseMessage?.contextInfo ||
    m.listResponseMessage?.contextInfo ||
    null;
  if (!ctx) return null;
  const ad = ctx.externalAdReply || null;
  const source = String(ctx.conversionSource || "");
  const fromAds = /ads?$/i.test(source) || /ads?[_ ]/i.test(source);
  if (!ad && !fromAds) return null;
  const s = (v, max) => {
    if (v == null) return undefined;
    const t = String(v).replace(/\s+/g, " ").trim();
    return t ? t.slice(0, max) : undefined;
  };
  const mt = ad?.mediaType;
  const mediaType = mt === 2 || mt === "VIDEO" || mt === "video" ? "video" : mt === 1 || mt === "IMAGE" || mt === "image" ? "image" : undefined;
  const out = {
    headline: s(ad?.title, 160),
    body: s(ad?.body, 400),
    sourceId: s(ad?.sourceId, 64),
    sourceType: s(ad?.sourceType, 20) || (fromAds ? "ad" : undefined),
    sourceUrl: s(ad?.sourceUrl, 500),
    mediaType,
    ctwaClid: s(ad?.ctwaClid, 300),
    thumbnailUrl: s(ad?.thumbnailUrl, 500),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out.headline || out.body || out.sourceId || out.sourceUrl || out.ctwaClid ? out : null;
}

/**
 * WhatsApp's timestamp, in seconds, whatever wrapper it came in.
 *
 * Live messages carry a plain number; history arrives decoded from protobuf, where a 64-bit field
 * is a Long object (`{ low, high }`) that `Number()` turns into NaN.
 */
export function tsSeconds(v) {
  if (v == null) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "object") {
    if (typeof v.toNumber === "function") return Number(v.toNumber()) || 0;
    if (typeof v.low === "number") return (v.high || 0) * 4294967296 + (v.low >>> 0);
  }
  return Number(v) || 0;
}

/** One-to-one chats only: groups, broadcasts, channels and statuses are not patients. */
export function isPersonChat(jid) {
  const s = String(jid || "");
  return /@(s\.whatsapp\.net|lid)$/i.test(s.replace(/:\d+@/, "@"));
}

/**
 * The old messages worth handing the web app, out of a history batch WhatsApp sent.
 *
 * When a phone is linked, WhatsApp copies the recent chats onto the new device — the same thing
 * WhatsApp Web shows after a scan. Without this the gateway threw that copy away, and the chat
 * screen started empty however many years the clinic had been talking to its patients.
 *
 * Only words and media from one-to-one chats, only the last `sinceDays`, and at most `perChat`
 * of the newest per chat — a busy clinic's phone can hold tens of thousands of messages, and
 * every one kept is a database write. Oldest first, so a thread fills in the order it was said.
 */
export function pickHistoryMessages(messages, { nowSec = Math.floor(Date.now() / 1000), sinceDays = 180, perChat = 200 } = {}) {
  const since = nowSec - sinceDays * 86400;
  const byChat = new Map();
  for (const msg of messages || []) {
    const key = msg?.key || {};
    const jid = String(key.remoteJid || "");
    if (!key.id || !isPersonChat(jid)) continue;
    if (!msg.message || isSilentMessage(msg.message)) continue;
    const ts = tsSeconds(msg.messageTimestamp);
    if (!ts || ts < since) continue;
    const text = messageText(msg.message);
    const media = messageMedia(msg.message);
    if (!text && !media) continue;
    const chat = toChatId(jid);
    if (!byChat.has(chat)) byChat.set(chat, []);
    byChat.get(chat).push({ msg, ts, text, media });
  }
  const out = [];
  for (const list of byChat.values()) {
    list.sort((a, b) => a.ts - b.ts);
    out.push(...list.slice(-perChat));
  }
  return out.sort((a, b) => a.ts - b.ts);
}

/** Both ids WhatsApp may file one person's chat under: the lid and, when it says, the phone. */
function chatsOf(key) {
  return [key.remoteJid, key.remoteJidAlt, key.senderPn].filter(Boolean).map((j) => toChatId(String(j)));
}

/**
 * Out of a batch that arrived late, the patient messages that still deserve a live answer.
 *
 * WhatsApp marks everything it held back while the line was down (or while it was waiting on
 * us — see the 50-minute status-ack drops of Dec 2026) as "offline". Filing all of it as
 * history meant a patient who wrote during a hiccup got no unread mark, no alert and no bot
 * reply: the desk never saw the chat. A message counts as still waiting for an answer when it
 * is from the patient, is at most `maxAgeSec` old, and nobody on the clinic's side (the phone
 * or the system) wrote in that chat at or after it. Everything else stays history.
 *
 * Returns `{ live, history }`, both oldest first; every message lands in exactly one of them.
 */
export function splitLateMessages(messages, { nowSec = Math.floor(Date.now() / 1000), maxAgeSec = 6 * 3600 } = {}) {
  const list = (messages || []).filter(Boolean);
  const lastOurs = new Map();
  for (const msg of list) {
    const key = msg.key || {};
    if (!key.fromMe) continue;
    const ts = tsSeconds(msg.messageTimestamp);
    for (const chat of chatsOf(key)) if (ts > (lastOurs.get(chat) || 0)) lastOurs.set(chat, ts);
  }
  const live = [];
  const history = [];
  for (const msg of list) {
    const key = msg.key || {};
    const jid = String(key.remoteJid || "");
    const ts = tsSeconds(msg.messageTimestamp);
    const waiting =
      !key.fromMe &&
      Boolean(key.id) &&
      isPersonChat(jid) &&
      Boolean(ts) &&
      nowSec - ts <= maxAgeSec &&
      !chatsOf(key).some((chat) => lastOurs.get(chat) >= ts);
    (waiting ? live : history).push(msg);
  }
  const byTs = (a, b) => tsSeconds(a.messageTimestamp) - tsSeconds(b.messageTimestamp);
  return { live: live.sort(byTs), history: history.sort(byTs) };
}

/**
 * One old (or offline-queued) message, in the same field names a live message event uses.
 *
 * `from` is the other person — the phone when we know it, else the chat id — in BOTH directions,
 * because what the web app needs is which thread the line belongs to, not who pressed send.
 */
export function historyItem({ msg, ts, text, media }, phoneJid) {
  const key = msg.key || {};
  const chat = toChatId(key.remoteJid);
  const item = {
    id: key.id,
    from: phoneJid ? toChatId(phoneJid) : chat,
    chatId: chat,
    fromMe: Boolean(key.fromMe),
    body: text || "",
    type: media ? (media.type === "ptt" ? "audio" : media.type) : "chat",
    timestamp: ts,
  };
  if (!key.fromMe && msg.pushName) item.notifyName = String(msg.pushName).slice(0, 80);
  return item;
}

/** A batch of old messages for the web app to file into its threads — never to answer. */
export function buildHistoryEvent({ instanceId, items, source }) {
  return { event: "messages.history", session: instanceId, instanceId, payload: { source, messages: items } };
}

export function buildAckEvent({ instanceId, key, status }) {
  const mapped = ackFromStatus(status);
  if (!mapped) return null;
  return {
    event: "message.ack",
    session: instanceId,
    instanceId,
    payload: {
      id: key.id,
      from: toChatId(key.remoteJid),
      fromMe: true,
      ack: mapped.ack,
      ackName: mapped.ackName,
    },
  };
}

/** A random pause between two sends, in milliseconds. */
export function randomGap(minMs, maxMs) {
  const lo = Math.max(0, Number(minMs) || 0);
  const hi = Math.max(lo, Number(maxMs) || lo);
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}
