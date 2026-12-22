/**
 * Which clinics a person belongs to, in the shape their sign-in token carries.
 *
 * storage.rules cannot look a user up (this project's database is not the "(default)" one Storage
 * rules may read), so the answer has to travel inside the token: `clinics` is the list of clinic
 * ids, `sa` is present only for platform support. Pure, so it is tested without Firebase.
 */

// Firebase refuses custom claims over 1000 bytes and the whole write fails. Clinic ids are 20
// characters, 23 with quotes and comma, so 40 fit with room for `sa` and anything added later.
const MAX_CLINICS = 40;

function claimsFor(user) {
  const roles = user && user.clinicRoles && typeof user.clinicRoles === "object" ? user.clinicRoles : {};
  const clinics = Object.keys(roles).filter((id) => id && roles[id]).sort().slice(0, MAX_CLINICS);
  const isSuper = Boolean(user) && (user.isSuperAdmin === true || user.isSuperAdmin === "true");
  return isSuper ? { clinics, sa: true } : { clinics };
}

/** The full claims object to store, or null when nothing would change. Keeps claims we do not own. */
function nextClaims(existing, user) {
  const current = existing && typeof existing === "object" ? existing : {};
  const wanted = claimsFor(user);
  const same =
    Array.isArray(current.clinics) &&
    current.clinics.length === wanted.clinics.length &&
    wanted.clinics.every((id, i) => current.clinics[i] === id) &&
    (current.sa === true) === (wanted.sa === true);
  if (same) return null;
  const { clinics: _c, sa: _s, ...rest } = current;
  return { ...rest, ...wanted };
}

module.exports = { claimsFor, nextClaims, MAX_CLINICS };
