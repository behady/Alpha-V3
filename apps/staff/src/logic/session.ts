/**
 * Which screen the app is on, as one decision.
 *
 * Everything it reads is live (the sign-in, the user document, the Team rows), so a role taken away
 * while the app is open moves the dentist out of the clinic on the next snapshot — the clinic they
 * once chose is honoured only while they may still enter it.
 */
import { gateFor, type ClinicAccess, type Gate, type Row, type StaffMe } from "./access";

export type Session =
  | { phase: "loading" }
  | { phase: "signedOut" }
  | { phase: "gate"; gate: Exclude<Gate, { kind: "enter" }> }
  | { phase: "in"; uid: string; clinicId: string; clinicName: string; me: StaffMe; canSwitch: boolean };

export type SessionInput = {
  authReady: boolean;
  uid: string | null;
  /** undefined = not read yet; null = no profile document. */
  userDoc: Row | null | undefined;
  /** null = the clinics have not all answered yet. */
  access: ClinicAccess[] | null;
  lastClinicId: string | null;
  chosenClinicId: string | null;
  /**
   * The last session this login entered, kept on the phone. Used ONLY while live data has not
   * answered (no signal on a cold start), so the saved day list can be shown; live data replaces it.
   */
  saved?: SavedSession | null;
};

export type SavedSession = { clinicId: string; clinicName: string; me: StaffMe; canSwitch: boolean };

export function sessionFor(input: SessionInput): Session {
  if (!input.authReady) return { phase: "loading" };
  if (!input.uid) return { phase: "signedOut" };
  if (input.userDoc === undefined || input.access === null) {
    const s = input.saved;
    if (s) return { phase: "in", uid: input.uid, clinicId: s.clinicId, clinicName: s.clinicName, me: s.me, canSwitch: s.canSwitch };
    return { phase: "loading" };
  }

  const gate = gateFor(input.access, input.lastClinicId);
  const enter = (clinicId: string, canSwitch: boolean): Session | null => {
    const a = input.access!.find((x) => x.clinicId === clinicId);
    if (!a || !a.staff) return null;
    return { phase: "in", uid: input.uid!, clinicId, clinicName: a.clinicName, me: a.staff, canSwitch };
  };

  if (gate.kind === "enter") return enter(gate.clinicId, false) ?? { phase: "loading" };
  if (gate.kind === "pick") {
    const chosen = input.chosenClinicId;
    if (chosen && gate.clinics.some((c) => c.clinicId === chosen)) return enter(chosen, true) ?? { phase: "gate", gate };
    return { phase: "gate", gate };
  }
  return { phase: "gate", gate };
}
