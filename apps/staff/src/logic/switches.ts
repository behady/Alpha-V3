/**
 * The person's own switches, kept on their own record (`users/{uid}.appSwitches`) so they follow
 * them to every phone they sign in to.
 *
 * - `hideAlert`: the red medical-alert card in the patient file is folded into a small chip.
 * - `allBookings`: the day list also shows the other dentists' bookings. On for the owner and an
 *   admin until they switch it off; off for everyone else until they switch it on.
 */
import { isFullAccessRole } from "@/lib/permissions";

export type Switches = { hideAlert: boolean; allBookings: boolean };

export function readSwitches(raw: unknown, role: string | null | undefined): Switches {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    hideAlert: r.hideAlert === true,
    allBookings: typeof r.allBookings === "boolean" ? r.allBookings : isFullAccessRole(role),
  };
}
