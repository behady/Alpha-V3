import assert from "node:assert/strict";
import {
  ALERTS_LINE_ID,
  alertsLineUsable,
  EMPTY_STATE,
  findProblems,
  formatDuration,
  nextFirstSeenDown,
  planAlerts,
  stateFromDoc,
  type OpenAlert,
} from "../src/lib/gatewayWatch";
import type { GatewayInstanceStatus } from "../src/lib/waGateway";

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log("ok -", name); };

const MIN = 60_000;
const H = 60 * MIN;
const NOW = Date.UTC(2026, 11, 6, 12, 0); // 14:00 Cairo
const WORKDAY = NOW - 4 * H; // 10:00 Cairo

const line = (p: Partial<GatewayInstanceStatus>): GatewayInstanceStatus => ({
  instanceId: "clinic_A", label: "Asnany", state: "open", phone: "201000000000", connectedAt: NOW - 10 * H,
  downSince: null, lastInboundAt: NOW - 5 * MIN, inboundChats7d: 120, firstConnectedAt: NOW - 30 * 24 * H,
  qrAt: null, lastError: null, webhookUrl: "", qr: null, ...p,
});

const find = (instances: GatewayInstanceStatus[], extra: Partial<Parameters<typeof findProblems>[0]> = {}) =>
  findProblems({ now: NOW, reachable: true, unreachableSince: null, instances, firstSeenDown: {}, workdayStart: WORKDAY, ...extra });

test("an open, busy line with recent messages is fine", () => {
  assert.deepEqual(find([line({})]), []);
});

test("a linked line down 9 minutes is not yet a problem; 10 minutes is", () => {
  assert.deepEqual(find([line({ state: "closed", downSince: NOW - 9 * MIN })]), []);
  const p = find([line({ state: "closed", downSince: NOW - 10 * MIN })]);
  assert.equal(p.length, 1);
  assert.equal(p[0].kind, "line_down");
  assert.equal(p[0].label, "Asnany (+201000000000)");
});

test("a line that was never linked (waiting for its first scan) is nobody's problem", () => {
  assert.deepEqual(find([line({ state: "qr", phone: null, firstConnectedAt: null, downSince: NOW - 5 * H })]), []);
});

test("a line off for more than three days was left off on purpose", () => {
  assert.deepEqual(find([line({ state: "qr_expired", phone: null, downSince: NOW - 4 * 24 * H })]), []);
  const open: Record<string, OpenAlert> = { clinic_A: { kind: "line_down", label: "Asnany", since: NOW - 3 * 24 * H, alertedAt: NOW - H } };
  const off = line({ state: "qr_expired", phone: null, downSince: NOW - 3 * 24 * H - MIN });
  const plan = planAlerts({ now: NOW, reachable: true, problems: find([off]), open, instances: [off] });
  assert.deepEqual(plan.messages, [], "dropped quietly, no false 'connected again'");
  assert.deepEqual(plan.open, {});
  const gone = planAlerts({ now: NOW, reachable: true, problems: [], open, instances: [] });
  assert.deepEqual(gone.messages, [], "a deleted line gets no all-clear either");
});

test("a linked line logged out by the phone is a problem", () => {
  const p = find([line({ state: "logged_out", phone: null, downSince: NOW - H })]);
  assert.equal(p[0]?.kind, "line_down");
});

test("an old gateway without downSince falls back to when the watchdog first saw it down", () => {
  const l = line({ state: "closed", downSince: undefined, connectedAt: null });
  assert.deepEqual(find([line({ state: "qr_expired", phone: null, downSince: undefined, connectedAt: NOW - 30 * 24 * H })]), [], "left off for weeks");
  assert.deepEqual(find([l], { firstSeenDown: { clinic_A: NOW - 5 * MIN } }), []);
  assert.equal(find([l], { firstSeenDown: { clinic_A: NOW - 11 * MIN } })[0]?.kind, "line_down");
  assert.deepEqual(nextFirstSeenDown({ clinic_A: NOW - 11 * MIN, gone: 1 }, [l, line({ instanceId: "clinic_B" })], NOW), { clinic_A: NOW - 11 * MIN });
});

test("the gateway not answering for 10 minutes is one problem, not one per line", () => {
  assert.deepEqual(find([], { reachable: false, unreachableSince: NOW - 5 * MIN }), []);
  const p = find([], { reachable: false, unreachableSince: NOW - 10 * MIN });
  assert.deepEqual(p.map((x) => x.kind), ["gateway_down"]);
});

test("a busy line silent for 4 working hours is quiet; a night of silence does not count", () => {
  // Last message last night, now 14:00: silence counted from 10:00 = 4 h → quiet.
  assert.equal(find([line({ lastInboundAt: NOW - 15 * H })])[0]?.kind, "line_quiet");
  // Same at 13:00 (3 h into the day): not yet.
  assert.deepEqual(find([line({ lastInboundAt: NOW - 15 * H })], { now: NOW - H }), []);
  // Outside working hours: never.
  assert.deepEqual(find([line({ lastInboundAt: NOW - 15 * H })], { workdayStart: null }), []);
});

test("a small clinic's quiet afternoon is normal", () => {
  assert.deepEqual(find([line({ lastInboundAt: NOW - 15 * H, inboundChats7d: 12 })]), []);
});

test("the alerts line is never 'quiet'", () => {
  assert.deepEqual(find([line({ instanceId: ALERTS_LINE_ID, lastInboundAt: NOW - 15 * H })]), []);
});

test("a new problem is told once, then reminded after six hours, then cleared once", () => {
  const down = line({ state: "closed", downSince: NOW - 12 * MIN });
  const first = planAlerts({ now: NOW, reachable: true, problems: find([down]), open: {}, instances: [down] });
  assert.equal(first.messages.length, 1);
  assert.equal(first.messages[0].kind, "new");
  assert.match(first.messages[0].text, /Asnany \(\+201000000000\): WhatsApp not connected for 12 min/);

  const later = NOW + 5 * MIN;
  const second = planAlerts({ now: later, reachable: true, problems: find([down], { now: later }), open: first.open, instances: [down] });
  assert.equal(second.messages.length, 0, "no repeat five minutes later");

  const sixH = NOW + 6 * H;
  const third = planAlerts({ now: sixH, reachable: true, problems: find([down], { now: sixH }), open: second.open, instances: [down] });
  assert.equal(third.messages[0]?.kind, "reminder");
  assert.match(third.messages[0].text, /^Still: /);

  const back = line({ lastInboundAt: sixH });
  const fourth = planAlerts({ now: sixH + MIN, reachable: true, problems: find([back], { now: sixH + MIN }), open: third.open, instances: [back] });
  assert.equal(fourth.messages[0]?.kind, "recovered");
  assert.match(fourth.messages[0].text, /connected again \(was down 6 h 13 min\)/);
  assert.deepEqual(fourth.open, {});
});

test("while the gateway is silent, line alerts are kept rather than read as recovered", () => {
  const open: Record<string, OpenAlert> = { clinic_A: { kind: "line_down", label: "Asnany", since: NOW - H, alertedAt: NOW - 50 * MIN } };
  const problems = find([], { reachable: false, unreachableSince: NOW - 10 * MIN });
  const plan = planAlerts({ now: NOW, reachable: false, problems, open, instances: [] });
  assert.deepEqual(plan.messages.map((m) => [m.key, m.kind]), [["gateway", "new"]]);
  assert.ok(plan.open.clinic_A, "line alert kept");
});

test("a quiet alert clears only when a patient writes, not when working hours end", () => {
  const quietSince = NOW - 15 * H;
  const open: Record<string, OpenAlert> = { clinic_A: { kind: "line_quiet", label: "Asnany", since: quietSince, alertedAt: NOW } };
  const stillSilent = line({ lastInboundAt: quietSince });
  const night = planAlerts({ now: NOW + 9 * H, reachable: true, problems: [], open, instances: [stillSilent] });
  assert.equal(night.messages.length, 0);
  assert.ok(night.open.clinic_A);

  const wrote = line({ lastInboundAt: NOW + 9 * H });
  const plan = planAlerts({ now: NOW + 9 * H, reachable: true, problems: [], open, instances: [wrote] });
  assert.equal(plan.messages[0]?.kind, "recovered");
});

test("quiet turning into down is a new alert, not 'recovered'", () => {
  const open: Record<string, OpenAlert> = { clinic_A: { kind: "line_quiet", label: "Asnany", since: NOW - 5 * H, alertedAt: NOW - H } };
  const justDropped = line({ state: "closed", downSince: NOW - 2 * MIN });
  const p1 = planAlerts({ now: NOW, reachable: true, problems: find([justDropped]), open, instances: [justDropped] });
  assert.equal(p1.messages.length, 0, "nothing until it has been down 10 minutes");
  const tenLater = NOW + 10 * MIN;
  const p2 = planAlerts({ now: tenLater, reachable: true, problems: find([justDropped], { now: tenLater }), open: p1.open, instances: [justDropped] });
  assert.deepEqual(p2.messages.map((m) => [m.kind, m.problem]), [["new", "line_down"]]);
});

test("the alerts line is used only when it is up", () => {
  assert.equal(alertsLineUsable(true, [line({ instanceId: ALERTS_LINE_ID })]), true);
  assert.equal(alertsLineUsable(true, [line({ instanceId: ALERTS_LINE_ID, state: "closed" })]), false);
  assert.equal(alertsLineUsable(false, []), false);
});

test("state survives a round trip and junk is dropped", () => {
  assert.deepEqual(stateFromDoc(undefined), EMPTY_STATE);
  const s = stateFromDoc({
    unreachableSince: 5,
    open: { a: { kind: "line_down", label: "A", since: 1, alertedAt: 2 }, b: { kind: "nope", since: 1, alertedAt: 2 } },
    firstSeenDown: { a: 3, b: "x" },
  });
  assert.deepEqual(s, { unreachableSince: 5, open: { a: { kind: "line_down", label: "A", since: 1, alertedAt: 2 } }, firstSeenDown: { a: 3 }, roomTold: false });
});

test("durations read like a person wrote them", () => {
  assert.equal(formatDuration(30_000), "1 min");
  assert.equal(formatDuration(25 * MIN), "25 min");
  assert.equal(formatDuration(3 * H + 10 * MIN), "3 h 10 min");
  assert.equal(formatDuration(5 * H), "5 h");
  assert.equal(formatDuration(72 * H), "3 days");
});

console.log(`\n${passed} passed`);
