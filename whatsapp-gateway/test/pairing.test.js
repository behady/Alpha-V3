import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// config.js refuses to load without these; nothing here talks to WhatsApp.
process.env.GATEWAY_SESSION_KEY ||= "a".repeat(64);
process.env.GATEWAY_ADMIN_KEY ||= "b".repeat(64);

const { Instance } = await import("../src/instance.js");

const quietLogger = { child: () => quietLogger, info() {}, warn() {}, error() {}, debug() {} };

async function makeInstance() {
  const dataDir = await mkdtemp(join(tmpdir(), "gw-pair-"));
  const inst = new Instance({ id: "clinic_test", token: "t", createdAt: "" }, { logger: quietLogger, dataDir });
  return { inst, dataDir };
}

/** A stand-in for the waiting Baileys socket: only the call this flow makes. */
function fakeSock(code = "abcd1234") {
  const calls = [];
  return { calls, requestPairingCode: async (phone) => (calls.push(phone), code) };
}

test("a waiting line hands out a code for the number, and the status shows it", async () => {
  const { inst, dataDir } = await makeInstance();
  try {
    const sock = fakeSock();
    inst.state = "qr";
    inst.sock = sock;
    const { code } = await inst.requestPairingCode("+20 100 123 4567");
    assert.equal(code, "ABCD1234");
    assert.deepEqual(sock.calls, ["201001234567"], "digits only, country code kept");
    assert.equal(inst.status().pairingCode, "ABCD1234");
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a code dies with its socket: a new waiting socket shows no code", async () => {
  const { inst, dataDir } = await makeInstance();
  try {
    inst.state = "qr";
    inst.sock = fakeSock();
    await inst.requestPairingCode("201001234567");
    inst.sock = fakeSock(); // the old socket timed out and a fresh one is waiting
    assert.equal(inst.status().pairingCode, null);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("no code for a linked line, a paused line, or a bad number", async () => {
  const { inst, dataDir } = await makeInstance();
  try {
    inst.sock = fakeSock();
    inst.state = "open";
    await assert.rejects(inst.requestPairingCode("201001234567"), (e) => e.statusCode === 409);
    inst.state = "restricted";
    await assert.rejects(inst.requestPairingCode("201001234567"), (e) => e.statusCode === 409);
    inst.state = "qr";
    await assert.rejects(inst.requestPairingCode("123"), (e) => e.statusCode === 400);
    assert.equal(inst.sock.calls.length, 0, "WhatsApp was never asked");
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a code that arrives after its socket was replaced is not kept", async () => {
  const { inst, dataDir } = await makeInstance();
  try {
    inst.state = "qr";
    const slow = {
      requestPairingCode: async () => {
        inst.sock = fakeSock(); // replaced while WhatsApp was answering
        return "late0000";
      },
    };
    inst.sock = slow;
    await assert.rejects(inst.requestPairingCode("201001234567"), (e) => e.statusCode === 503);
    assert.equal(inst.status().pairingCode, null);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
