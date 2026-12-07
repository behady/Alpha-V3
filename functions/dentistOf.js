/**
 * Mirror of src/lib/alerts/dentistOf.ts — whose booking (or lab case) is this?
 *
 * The Cloud Functions package cannot import the app's TypeScript, so the rule lives twice. Change
 * both together; tests/dentistOf.test.mts runs the same table against each copy.
 *
 * `doctorId` (a staff row id) first, then the name ("Dr Ali"). "General", no dentist, a name two
 * people share, or a staff row with no login all answer null — never a broadcast, never a guess.
 */

/** Names that mean "no particular dentist". */
const NOBODY = new Set(["general", "any", "any dentist", "anyone", "none", "عام", "أي دكتور", "اي دكتور"]);

/** Lower-case, trimmed, without a leading "Dr" / "Dr." / "د." / "د/". */
function plainName(v) {
  if (typeof v !== "string") return "";
  return v
    .trim()
    .toLowerCase()
    .replace(/^(?:dr\.\s*|dr\s+|د\s*[./]\s*|د\s+)/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @param {{ doctorId?: unknown, doctor?: unknown, doctorName?: unknown }} rec
 * @param {{ id: string, uid?: string, name?: string, role?: string, isDentist?: boolean }[]} staff
 * @returns {string | null}
 */
function dentistUidFor(rec, staff) {
  const uidOf = (row) => (row && typeof row.uid === "string" && row.uid.trim() ? row.uid.trim() : null);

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

module.exports = { dentistUidFor };
