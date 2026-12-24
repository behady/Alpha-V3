import { adminDb } from "@/lib/firebaseAdmin";
import { gatewayConfigured, gatewayListInstances, PLATFORM_GATEWAY_INSTANCE_ID, type GatewayInstanceStatus } from "@/lib/waGateway";
import {
  alertsLineUsable,
  findProblems,
  nextFirstSeenDown,
  planAlerts,
  planRoom,
  stateFromDoc,
  WORK_END_HOUR,
  WORK_START_HOUR,
  type Message,
} from "@/lib/gatewayWatch";
import { DIGEST_DOC } from "@/lib/server/tasksDigest";
import { loadPlatformWapilotConfig } from "@/lib/wapilotConfig";
import { sendWapilotText } from "@/lib/whatsapp";
import { loadMetaWhatsappConfig, sendMetaWhatsappText } from "@/lib/metaWhatsapp";
import { normalizeToE164AssumingCountry } from "@/lib/phoneNumber";
import { sendClinicPush } from "@/lib/push";

/**
 * The watchdog run: ask the gateway, decide (lib/gatewayWatch.ts), tell the owner.
 *
 * Who is told, and how — never only through the thing that may be broken:
 *   - A phone notification (and a bell row) to the Owner of Alpha Dental's own clinic.
 *   - WhatsApp to the phone saved on the superadmin Tasks tab (the same one the morning plan goes
 *     to): from the QR alerts line while it is up, otherwise from Alpha Dental's official Meta
 *     number. Meta only delivers free text to someone who wrote to that number in the last 24
 *     hours; outside that the phone notification is what arrives.
 */

const STATE_DOC = () => adminDb().collection("platform_task_settings").doc("gateway_watch");

/** Alpha Dental's own clinic: holds the official Meta line and the owner's account. */
const HOME_CLINIC_ID = process.env.GATEWAY_WATCH_CLINIC_ID?.trim() || "SmtW6r6jKaFhfRWYcxsG";

function cairoClock(at: Date): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
  return { hour: get("hour") % 24, minute: get("minute") };
}

/** Today's 10:00 in Cairo as a timestamp, or null outside 10:00–22:00. */
function workdayStart(now: number): number | null {
  const { hour, minute } = cairoClock(new Date(now));
  if (hour < WORK_START_HOUR || hour >= WORK_END_HOUR) return null;
  return now - ((hour - WORK_START_HOUR) * 60 + minute) * 60_000;
}

async function listWithRetry(): Promise<GatewayInstanceStatus[] | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await gatewayListInstances();
    } catch (e) {
      if (attempt === 1) console.warn("gateway watch: gateway did not answer", e instanceof Error ? e.message : e);
    }
  }
  return null;
}

type DeliveryReport = { push: string; whatsapp: string };

async function deliver(messages: Message[], useAlertsLine: boolean): Promise<DeliveryReport> {
  const text = messages.map((m) => m.text).join("\n\n");
  const allClear = messages.every((m) => m.kind === "recovered");
  const onlyRoom = messages.every((m) => m.problem === "room");
  const report: DeliveryReport = { push: "skipped", whatsapp: "skipped" };

  try {
    const r = await sendClinicPush(
      HOME_CLINIC_ID,
      { title: onlyRoom ? "WhatsApp server almost full" : allClear ? "WhatsApp back to normal" : "WhatsApp line problem", body: text.slice(0, 900) },
      { roles: ["Owner"], actionUrl: "/superadmin" },
    );
    report.push = JSON.stringify(r).slice(0, 200);
  } catch (e) {
    report.push = `failed: ${e instanceof Error ? e.message : String(e)}`;
  }

  const digest = await DIGEST_DOC().get().catch(() => null);
  const to = normalizeToE164AssumingCountry(String(digest?.data()?.phone || ""));
  if (!to || to.replace(/\D/g, "").length < 8) {
    report.whatsapp = "no phone on the Tasks tab";
    return report;
  }
  try {
    if (useAlertsLine) {
      const config = await loadPlatformWapilotConfig();
      await sendWapilotText(config, to, text, { priority: "staff" });
      report.whatsapp = "sent via alerts line";
    } else {
      const config = await loadMetaWhatsappConfig(HOME_CLINIC_ID);
      if (!config) {
        report.whatsapp = "no official line";
      } else {
        const r = await sendMetaWhatsappText({ config, to, text });
        report.whatsapp = r.ok ? "sent via official line" : `official line refused: ${r.error || "?"}`;
      }
    }
  } catch (e) {
    report.whatsapp = `failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  return report;
}

export async function runGatewayWatch(now = Date.now()) {
  if (!gatewayConfigured()) return { skipped: "gateway not configured" as const };

  const instances = await listWithRetry();
  const reachable = instances !== null;
  const list = instances || [];

  const ref = STATE_DOC();
  const prev = stateFromDoc((await ref.get()).data());
  const unreachableSince = reachable ? null : prev.unreachableSince ?? now;
  const firstSeenDown = reachable ? nextFirstSeenDown(prev.firstSeenDown, list, now) : prev.firstSeenDown;

  const problems = findProblems({ now, reachable, unreachableSince, instances: list, firstSeenDown, workdayStart: workdayStart(now) });
  const plan = planAlerts({ now, reachable, problems, open: prev.open, instances: list });

  // A silent server tells nothing about its numbers: keep what was told.
  const room = reachable ? planRoom(list, prev.roomTold) : { message: null, told: prev.roomTold };
  if (room.message) plan.messages.push(room.message);

  // A message about the alerts line itself cannot go out on the alerts line.
  const aboutAlertsLine = plan.messages.some((m) => m.key === PLATFORM_GATEWAY_INSTANCE_ID && m.kind !== "recovered");
  const delivery = plan.messages.length ? await deliver(plan.messages, alertsLineUsable(reachable, list) && !aboutAlertsLine) : null;

  const next = { unreachableSince, open: plan.open, firstSeenDown, roomTold: room.told };
  if (JSON.stringify(next) !== JSON.stringify(prev)) await ref.set({ ...next, updatedAt: now });

  return {
    reachable,
    lines: list.length,
    open: list.filter((i) => i.state === "open").length,
    problems: problems.map((p) => ({ key: p.key, kind: p.kind })),
    sent: plan.messages.map((m) => ({ key: m.key, kind: m.kind, problem: m.problem })),
    delivery,
  };
}
