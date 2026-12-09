/**
 * Whose booking (or lab case) is this? One rule for every alert addressed to "the patient's own
 * dentist".
 *
 * Bookings made by the website carry `doctorId` (a staff row id); older and hand-typed ones only
 * carry a name ("Dr Ali"). So the id is tried first, then the name. A booking for "General" or no
 * dentist, a name two people share, or a staff row with no login all answer null: an alert meant
 * for one dentist is never broadcast and never guessed.
 *
 * Mirrored in functions/dentistOf.js (CommonJS, for the Cloud Functions). Change both together;
 * tests/dentistOf.test.mts runs the same table against each.
 */

export type StaffLite = { id: string; uid?: string; name?: string; role?: string; isDentist?: boolean };

/** Names that mean "no particular dentist". */
const NOBODY = new Set(["general", "any", "any dentist", "anyone", "none", "عام", "أي دكتور", "اي دكتور"]);

/** Lower-case, trimmed, without a leading "Dr" / "Dr." / "د." / "د/". */
function plainName(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .trim()
    .toLowerCase()
    .replace(/^(?:dr\.\s*|dr\s+|د\s*[./]\s*|د\s+)/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function dentistUidFor(
  rec: { doctorId?: unknown; doctor?: unknown; doctorName?: unknown },
  staff: StaffLite[],
): string | null {
  const uidOf = (row: StaffLite | undefined) => (typeof row?.uid === "string" && row.uid.trim() ? row.uid.trim() : null);

  const id = typeof rec.doctorId === "string" ? rec.doctorId.trim() : "";
  if (id) {
    const byId = staff.find((s) => s.id === id);
    if (byId) return uidOf(byId);
  }

  const wanted = plainName(rec.doctor) || plainName(rec.doctorName);
  if (!wanted || NOBODY.has(wanted)) return null;

  const named = staff.map((s) => ({ row: s, name: plainName(s.name) })).filter((s) => s.name);
  // An exact name is not a guess; only when there is none do partial names count.
  const exact = named.filter((s) => s.name === wanted);
  const matches = exact.length > 0 ? exact : named.filter((s) => s.name.includes(wanted) || wanted.includes(s.name));
  // The same person on two staff rows (one per branch) is still one person.
  const people = new Set(matches.map((m) => uidOf(m.row) ?? `row:${m.row.id}`));
  if (people.size !== 1) return null;
  return uidOf(matches[0].row);
}
