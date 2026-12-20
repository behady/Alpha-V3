/** The website's "Unread" filter and counts: a chat the bot already answered is not unread. */
import assert from "node:assert/strict";
import { chatWaitsForReading, waitingUnreadCount } from "../src/lib/chatUnread";

assert.equal(chatWaitsForReading({ unreadCount: 2, lastDirection: "in" }), true);
assert.equal(chatWaitsForReading({ unreadCount: 1, lastDirection: "out" }), false, "the bot answered last");
assert.equal(chatWaitsForReading({ unreadCount: 1, lastDirection: "out", needsHuman: true }), true, "handed to a person");
assert.equal(chatWaitsForReading({ unreadCount: 0, lastDirection: "in" }), false);
assert.equal(chatWaitsForReading({ unreadCount: 3 }), true, "old chats with no direction stay as before");
assert.equal(waitingUnreadCount({ unreadCount: 3, lastDirection: "out" }), 0);
assert.equal(waitingUnreadCount({ unreadCount: 3, lastDirection: "in" }), 3);
console.log("chat unread: ok");
