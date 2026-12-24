import { expiryDate } from "@/lib/clinicStatus";
import { FREE_WHATSAPP_DAYS, isFreePlan, whatsappSample, type FreeUsage } from "@/lib/freePlan";
import { planName, whatsappEnd, type PlanOf } from "@/lib/plans";
import type { GatewayInstanceStatus } from "@/lib/waGateway";

/**
 * Who is on Alpha's own WhatsApp server, and until when (owner, 2026-12-24): shown to him under
 * Platform settings, enforced hourly by `sweepWhatsappLines`. One rule for both, so the date he reads is
 * the date it happens.
 */

/** The owner is told when this many numbers are linked: the server is small and about full there. */
export const ROOM_ALERT_AT = 10;

type ClinicPlan = { name?: string; subscriptionTier?: string; status?: string; expiresAt?: unknown; whatsappEndsAt?: unknown };

/**
 * Does this line take room on the server? A linked phone does, also while it reconnects, so a
 * restart does not look like every number leaving and coming back.
 */
export function takesRoom(line: GatewayInstanceStatus): boolean {
  if (["logged_out", "qr", "qr_expired"].includes(line.state)) return false;
  return Boolean(line.firstConnectedAt || line.phone);
}

export type LineEnd = { at: number | null; why: "free" | "plan" | "addon" | "none" };

/**
 * When the number is unlinked: the plan's end date, the add-on's when that is sooner, or on Free the
 * end of the WhatsApp gift. A suspended clinic keeps its line.
 */
export function lineEnd(clinic: ClinicPlan, usage: FreeUsage | null | undefined, now: number): LineEnd {
  if (isFreePlan(clinic as Parameters<typeof isFreePlan>[0])) {
    if (whatsappSample(usage, now).state === "ended") return { at: now, why: "free" };
    const linkedAt = Number(usage?.whatsappLinkedAt) || 0;
    if (linkedAt) return { at: linkedAt + FREE_WHATSAPP_DAYS * 86_400_000, why: "free" };
  }
  if (clinic.status === "Expired") return { at: now, why: "plan" };
  const end = expiryDate(clinic.expiresAt);
  const addonEnd = whatsappEnd(clinic as PlanOf);
  if (addonEnd && (!end || addonEnd < end)) return { at: addonEnd.getTime(), why: "addon" };
  return end ? { at: end.getTime(), why: "plan" } : { at: null, why: "none" };
}

export type GatewayRow = {
  id: string;
  name: string;
  phone: string | null;
  plan: string;
  connected: boolean;
  /** When this phone was first linked. */
  since: number | null;
  endsAt: number | null;
  why: LineEnd["why"];
};

const CLINIC_PREFIX = "clinic_";

/** The clinic behind an instance id, or null for Alpha's own alerts line. */
export function clinicIdOfLine(instanceId: string): string | null {
  return instanceId.startsWith(CLINIC_PREFIX) ? instanceId.slice(CLINIC_PREFIX.length) : null;
}

/** The numbers taking room now, the next one to be disconnected first. */
export function gatewayRows(
  lines: GatewayInstanceStatus[],
  clinics: Map<string, { clinic: ClinicPlan; usage: FreeUsage | null }>,
  now: number,
): GatewayRow[] {
  return lines
    .filter(takesRoom)
    .map((line) => {
      const clinicId = clinicIdOfLine(line.instanceId);
      const found = clinicId ? clinics.get(clinicId) : undefined;
      const end: LineEnd = found ? lineEnd(found.clinic, found.usage, now) : { at: null, why: "none" };
      return {
        id: line.instanceId,
        name: clinicId ? found?.clinic.name || line.label || clinicId : "Alpha alerts line",
        phone: line.phone,
        plan: planName(found?.clinic.subscriptionTier),
        connected: line.state === "open",
        since: line.firstConnectedAt ?? line.connectedAt,
        endsAt: end.at,
        why: end.why,
      };
    })
    .sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity) || a.name.localeCompare(b.name));
}
