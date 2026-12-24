/**
 * The WhatsApp line watchdog's decisions, kept free of Firestore and fetch so they can be tested.
 *
 * Every five minutes (api/automation/gateway-watch) the web app asks Alpha's own WhatsApp gateway
 * how each QR line is doing and tells the platform owner when one has been down for a while.
 * Born from the 2026-12-05 outage: every QR line was down for ten hours overnight and the first
 * anyone knew was Asnany's desk noticing that no messages had come in.
 *
 * Three problems, one per line at a time:
 *   gateway_down — the gateway itself does not answer (every QR line is down with it)
 *   line_down    — a line that was linked to a phone has not been connected for 10+ minutes
 *   line_quiet   — a busy line says "connected" but no patient has written for 4+ working hours
 *
 * Each problem is told once when it starts, again every six hours while it lasts, and once more
 * when it clears. A line still off after three days is taken as switched off and dropped quietly.
 */

import { ROOM_ALERT_AT, takesRoom } from "@/lib/gatewayLines";
import type { GatewayInstanceStatus } from "@/lib/waGateway";

export const DOWN_AFTER_MS = 10 * 60_000;
export const QUIET_AFTER_MS = 4 * 3600_000;
/** Below this many chats a week a few silent hours are normal, so the quiet check stays off. */
export const BUSY_CHATS_7D = 40;
export const REMIND_EVERY_MS = 6 * 3600_000;
/** A line off for longer than this was left off on purpose (clinic stopped using it): no alerts. */
export const ABANDONED_AFTER_MS = 3 * 24 * 3600_000;
/** Cairo working hours the quiet check counts silence in: 10:00–22:00. */
export const WORK_START_HOUR = 10;
export const WORK_END_HOUR = 22;

export const GATEWAY_KEY = "gateway";
export const ALERTS_LINE_ID = "platform_alerts";

export type ProblemKind = "gateway_down" | "line_down" | "line_quiet";

export type Problem = {
  /** The instance id, or "gateway". */
  key: string;
  kind: ProblemKind;
  /** The line's name for a person: label, then phone. */
  label: string;
  /** When it started: the line's downSince, the last patient message, or the first failed call. */
  since: number;
  /** The gateway's state for a down line, for the hint. */
  state?: string;
};

export type OpenAlert = { kind: ProblemKind; label: string; since: number; alertedAt: number };

export type WatchState = {
  /** When the gateway first failed to answer in the current run of failures; null when it answers. */
  unreachableSince: number | null;
  /** Problems already told to the owner, by key. */
  open: Record<string, OpenAlert>;
  /** First time a line was seen down, for gateways too old to report downSince. */
  firstSeenDown: Record<string, number>;
  /** The owner has been told the server is about full; false again once it is not. */
  roomTold: boolean;
};

export const EMPTY_STATE: WatchState = { unreachableSince: null, open: {}, firstSeenDown: {}, roomTold: false };

export type Message = { key: string; kind: "new" | "reminder" | "recovered"; problem: ProblemKind | "room"; text: string };

export function stateFromDoc(raw: unknown): WatchState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const open: Record<string, OpenAlert> = {};
  for (const [k, v] of Object.entries((r.open as Record<string, any>) || {})) {
    if (v && typeof v === "object" && ["gateway_down", "line_down", "line_quiet"].includes(v.kind) && num(v.since) !== null && num(v.alertedAt) !== null) {
      open[k] = { kind: v.kind, label: String(v.label || k), since: v.since, alertedAt: v.alertedAt };
    }
  }
  const firstSeenDown: Record<string, number> = {};
  for (const [k, v] of Object.entries((r.firstSeenDown as Record<string, unknown>) || {})) {
    if (num(v) !== null) firstSeenDown[k] = v as number;
  }
  return { unreachableSince: num(r.unreachableSince), open, firstSeenDown, roomTold: r.roomTold === true };
}

export function lineLabel(inst: Pick<GatewayInstanceStatus, "instanceId" | "label" | "phone">): string {
  if (inst.instanceId === ALERTS_LINE_ID) return "Alpha alerts line";
  const name = String(inst.label || "").trim() || inst.instanceId;
  return inst.phone ? `${name} (+${inst.phone})` : name;
}

/** A line someone actually linked to a phone. Lines that never got past the QR are nobody's problem. */
function wasLinked(inst: GatewayInstanceStatus): boolean {
  return Boolean(inst.firstConnectedAt || inst.phone);
}

/**
 * What is wrong right now.
 *
 * `workdayStart` is today's 10:00 in Cairo as a timestamp, or null outside working hours. Silence
 * is only counted from then, so a quiet night does not make 11:00 look like a dead line.
 */
export function findProblems(args: {
  now: number;
  reachable: boolean;
  unreachableSince: number | null;
  instances: GatewayInstanceStatus[];
  firstSeenDown: Record<string, number>;
  workdayStart: number | null;
}): Problem[] {
  const { now } = args;
  if (!args.reachable) {
    const since = args.unreachableSince ?? now;
    return now - since >= DOWN_AFTER_MS ? [{ key: GATEWAY_KEY, kind: "gateway_down", label: "WhatsApp server", since }] : [];
  }
  const out: Problem[] = [];
  for (const inst of args.instances) {
    if (!wasLinked(inst)) continue;
    const label = lineLabel(inst);
    if (inst.state !== "open") {
      // A gateway too old to report downSince: the first time the watchdog saw it down, or the
      // last time it was connected if that is earlier (so a line left off for weeks stays quiet).
      const since = inst.downSince ?? Math.min(args.firstSeenDown[inst.instanceId] ?? now, inst.connectedAt ?? now);
      if (now - since > ABANDONED_AFTER_MS) continue;
      if (now - since >= DOWN_AFTER_MS) out.push({ key: inst.instanceId, kind: "line_down", label, since, state: inst.state });
      continue;
    }
    if (inst.instanceId === ALERTS_LINE_ID) continue; // the alerts line has no patients to go quiet
    if (args.workdayStart === null || (inst.inboundChats7d ?? 0) < BUSY_CHATS_7D || !inst.lastInboundAt) continue;
    const since = Math.max(inst.lastInboundAt, args.workdayStart);
    if (now - since >= QUIET_AFTER_MS) out.push({ key: inst.instanceId, kind: "line_quiet", label, since: inst.lastInboundAt });
  }
  return out;
}

/** The new `firstSeenDown`: lines down now keep their first sighting, everything else is dropped. */
export function nextFirstSeenDown(prev: Record<string, number>, instances: GatewayInstanceStatus[], now: number): Record<string, number> {
  const next: Record<string, number> = {};
  for (const inst of instances) if (inst.state !== "open") next[inst.instanceId] = prev[inst.instanceId] ?? now;
  return next;
}

export function formatDuration(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  return `${Math.round(h / 24)} days`;
}

function stateHint(state?: string): string {
  if (state === "logged_out" || state === "qr" || state === "qr_expired") return "It needs a new QR scan from the clinic's phone.";
  if (state === "restricted") return "WhatsApp refused it. Check the phone, then press Resume in the line's settings.";
  return "It keeps trying to reconnect on its own but is not getting through.";
}

function problemText(p: Problem | OpenAlert, now: number, state?: string): string {
  const dur = formatDuration(now - p.since);
  if (p.kind === "gateway_down") {
    return `⚠️ The WhatsApp server (wa.alphadental.app) has not answered for ${dur}. Every QR line is down: patient messages are not arriving.`;
  }
  if (p.kind === "line_down") {
    return `⚠️ ${p.label}: WhatsApp not connected for ${dur}. Patient messages are not arriving. ${stateHint(state)}`;
  }
  return `🔕 ${p.label}: no patient message for ${dur}, though the line shows connected. Check the phone (Linked devices).`;
}

function recoveredText(a: OpenAlert, now: number): string {
  const dur = formatDuration(now - a.since);
  if (a.kind === "gateway_down") return `✅ The WhatsApp server is answering again (was down ${dur}).`;
  if (a.kind === "line_down") return `✅ ${a.label}: WhatsApp connected again (was down ${dur}).`;
  return `✅ ${a.label}: patient messages are arriving again.`;
}

/**
 * Turn what is wrong now into messages, against what the owner has already been told.
 *
 * While the gateway does not answer nothing is known about the lines, so their open alerts are
 * kept as they are rather than read as recovered. A quiet alert only clears when a patient
 * actually writes, not when working hours end.
 */
export function planAlerts(args: {
  now: number;
  reachable: boolean;
  problems: Problem[];
  open: Record<string, OpenAlert>;
  instances: GatewayInstanceStatus[];
}): { messages: Message[]; open: Record<string, OpenAlert> } {
  const { now } = args;
  const messages: Message[] = [];
  const open: Record<string, OpenAlert> = {};
  const byKey = new Map(args.problems.map((p) => [p.key, p]));
  const instById = new Map(args.instances.map((i) => [i.instanceId, i]));

  for (const p of args.problems) {
    const had = args.open[p.key];
    if (had && had.kind === p.kind) {
      const remind = now - had.alertedAt >= REMIND_EVERY_MS;
      if (remind) messages.push({ key: p.key, kind: "reminder", problem: p.kind, text: `Still: ${problemText(p, now, p.state)}` });
      open[p.key] = { ...had, label: p.label, alertedAt: remind ? now : had.alertedAt };
      continue;
    }
    messages.push({ key: p.key, kind: "new", problem: p.kind, text: problemText(p, now, p.state) });
    open[p.key] = { kind: p.kind, label: p.label, since: p.since, alertedAt: now };
  }

  for (const [key, had] of Object.entries(args.open)) {
    if (byKey.has(key)) continue;
    if (!args.reachable && key !== GATEWAY_KEY) {
      open[key] = had; // nothing known while the gateway is silent
      continue;
    }
    if (had.kind === "line_quiet") {
      const inst = instById.get(key);
      const wroteSince = (inst?.lastInboundAt ?? 0) > had.since;
      if (inst && inst.state === "open" && !wroteSince) {
        open[key] = had; // still silent, just outside working hours
        continue;
      }
      if (inst && inst.state !== "open") continue; // went down instead: the down alert takes over once it is old enough
    }
    if (had.kind === "line_down") {
      const inst = instById.get(key);
      // Removed from the gateway, or still off after three days: dropped without an all-clear.
      if (!inst || inst.state !== "open") continue;
    }
    messages.push({ key, kind: "recovered", problem: had.kind, text: recoveredText(had, now) });
  }

  return { messages, open };
}

/** One message when the tenth number is linked; armed again only once the count is back under ten. */
export function planRoom(instances: GatewayInstanceStatus[], told: boolean): { message: Message | null; told: boolean } {
  const count = instances.filter(takesRoom).length;
  if (count < ROOM_ALERT_AT) return { message: null, told: false };
  if (told) return { message: null, told: true };
  const text = `📱 ${count} numbers are connected to the WhatsApp server. It is close to full: make it bigger before adding more. The list, with each disconnect date, is in the owner panel, under Platform settings.`;
  return { message: { key: GATEWAY_KEY, kind: "new", problem: "room", text }, told: true };
}

/** Whether the QR alerts line can carry a message right now. */
export function alertsLineUsable(reachable: boolean, instances: GatewayInstanceStatus[]): boolean {
  return reachable && instances.some((i) => i.instanceId === ALERTS_LINE_ID && i.state === "open");
}
