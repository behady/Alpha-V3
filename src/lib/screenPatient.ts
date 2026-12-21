/**
 * Which patient is open on screen right now, for Sara.
 *
 * A patient's own page says it in the address (/patients/<id>); a pop-up over another page (the
 * dentist's chair pop-up) says it here while it is open. The chat widget sends the result with
 * each question, so "I did a filling and a crown" needs no name when the file is already open.
 */

let popupPatientId = "";

/** A pop-up showing one patient calls this on open and with "" on close. */
export function setScreenPatient(id: string | null | undefined): void {
  popupPatientId = typeof id === "string" ? id.trim() : "";
}

/** The patient on screen: an open pop-up first, then the page address. "" when none. */
export function screenPatientId(pathname: string | null | undefined): string {
  if (popupPatientId) return popupPatientId;
  const m = String(pathname || "").match(/^\/patients\/([A-Za-z0-9_-]{1,128})(?:\/|$)/);
  return m ? m[1] : "";
}
