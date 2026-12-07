/**
 * The browser's door to POST /api/appointments/note-lines.
 *
 * Every person-written line goes through the server, which signs it from its own records and
 * rebuilds `notes`; the browser never writes `noteLines` on an existing booking itself.
 */

import { auth } from "@/lib/firebase";
import { currentClinicId } from "@/lib/db-utils";
import type { NoteLine } from "@/lib/noteLines";

export type NoteLineAction =
  | { action: "add"; text: string }
  | { action: "edit"; lineId: string; text: string }
  | { action: "delete"; lineId: string };

export class NoteLineError extends Error {
  reason?: string;
  status: number;
  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.name = "NoteLineError";
    this.status = status;
    this.reason = reason;
  }
}

export async function postNoteLine(
  appointmentId: string,
  change: NoteLineAction,
  clinicId: string | null = currentClinicId()
): Promise<{ line?: NoteLine; lines: NoteLine[] }> {
  const user = auth.currentUser;
  if (!user) throw new NoteLineError("You are signed out. Sign in and try again.", 401);
  if (!clinicId) throw new NoteLineError("No clinic selected.", 400);
  const token = await user.getIdToken();
  const res = await fetch("/api/appointments/note-lines", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ clinicId, appointmentId, ...change }),
  });
  const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; reason?: string; line?: NoteLine; lines?: NoteLine[] };
  if (!res.ok || !payload.ok) {
    throw new NoteLineError(payload.error || "Could not save the note.", res.status, payload.reason);
  }
  return { line: payload.line, lines: payload.lines ?? [] };
}
