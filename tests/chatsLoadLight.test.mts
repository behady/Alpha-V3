/**
 * The dashboard must not download every WhatsApp chat a clinic ever had.
 *
 * The unread badge and the new-message chime are mounted on every page. Both listened to the whole
 * `whatsapp_conversations` collection: 4,058 chats / 8 MB at Asnany (Dec 2026) on each opening,
 * with the chat the person was waiting for queued behind it.
 *
 * Run: npx tsx tests/chatsLoadLight.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createChatAlertTracker } from "../src/lib/chatAlertTracker";
import { chatWaitsForReading, waitingUnreadTotal } from "../src/lib/chatUnread";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

type Row = { id: string; data: Record<string, unknown> };
const chat = (id: string, lastAt: number, more: Record<string, unknown> = {}): Row => ({
  id,
  data: { lastAt, lastDirection: "in", ...more },
});
const ids = (rows: Row[]) => rows.map((r) => r.id);

// ---- the chime ----
{
  const t = createChatAlertTracker();
  assert.deepEqual(ids(t.next([chat("a", 90)], true)), [], "a partial list from memory is silent");
  assert.deepEqual(ids(t.next([chat("a", 90), chat("b", 100)], true)), [], "still not confirmed");
  assert.deepEqual(ids(t.next([chat("a", 90), chat("b", 100)], false)), [], "the backlog is silent");
  assert.deepEqual(ids(t.next([chat("a", 110), chat("b", 100)], false)), ["a"], "a new message rings");
  assert.deepEqual(ids(t.next([chat("a", 110), chat("b", 100)], false)), [], "and only once");
  assert.deepEqual(ids(t.next([chat("z", 120), chat("a", 110)], false)), ["z"], "an old chat outside the window rings when they write");
  assert.deepEqual(ids(t.next([chat("z", 120), chat("a", 110), chat("old", 40)], false)), [], "a chat sliding up into the window does not");
  assert.deepEqual(ids(t.next([chat("a", 130, { lastDirection: "out" })], false)), [], "our own reply is silent");
  assert.deepEqual(ids(t.next([chat("a", 140, { muted: true })], false)), [], "a muted chat is silent");
  assert.deepEqual(ids(t.next([chat("play_1", 150)], false)), [], "a rehearsal is silent");
}
{
  const t = createChatAlertTracker();
  assert.deepEqual(ids(t.next([], false)), []);
  assert.deepEqual(ids(t.next([chat("first", 5)], false)), ["first"], "a clinic's very first chat rings");
}

// ---- the badge: two small reads must give the same number as reading everything ----
{
  const all: Row[] = [];
  let n = 0;
  for (const unreadCount of [undefined, 0, 1, 3])
    for (const lastDirection of ["in", "out"])
      for (const needsHuman of [undefined, false, true]) all.push({ id: `c${n++}`, data: { unreadCount, lastDirection, needsHuman } });
  all.push({ id: "play_x", data: { unreadCount: 9, lastDirection: "in", needsHuman: true } });
  const real = all.filter((r) => !r.id.startsWith("play_") && chatWaitsForReading(r.data));
  const expected = real.reduce((s, r) => s + Number(r.data.unreadCount), 0);
  const patientLast = all.filter((r) => r.data.lastDirection === "in");
  const handedOver = all.filter((r) => r.data.needsHuman === true);
  assert.ok(expected > 0);
  assert.equal(waitingUnreadTotal(patientLast, handedOver), expected, "a chat in both reads counts once");
}

// ---- nothing mounted on every page reads the whole collection ----
for (const file of ["src/lib/useUnreadChatCount.ts", "src/lib/useChatAlerts.ts"]) {
  const src = read(file);
  assert.doesNotMatch(src, /onSnapshot\(\s*(ref|col|getClinicCollection)\b/, `${file} listens to every chat`);
  assert.match(src, /query\(/, `${file} asks for only what it needs`);
}
assert.doesNotMatch(
  read("src/components/ai/ChatsPanel.tsx"),
  /where\("unreadCount", ">", 0\)/,
  "the Chats page must not read every chat the bot already answered",
);
console.log("chats load light: ok");
