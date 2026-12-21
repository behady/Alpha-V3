// Permission catalogue integrity + drift checks. Run with tsx so the TS catalogue loads directly.
//
// Three failure modes this guards against, all of which have bitten this app:
//
//   1. A malformed or duplicated permission id in the catalogue. The id IS the storage key on the
//      user document, so a typo is not a cosmetic problem — it silently grants nothing.
//
//   2. A permission the code enforces but the catalogue does not offer. `dashboard.view` was
//      exactly this: three AI pages gate on it and two signup routes seed it, but it was absent
//      from PERMISSIONS_CATALOG, so no Clinic Admin could ever grant it to someone who did not
//      receive it at signup, or take it away from someone who did. The screen that manages access
//      simply had no checkbox for it.
//
//   3. firestore.rules losing an entry from the blanket-write exclusion chain. Rules OR together,
//      so a collection that drops out of that chain silently becomes writable by every clinic
//      member no matter what the narrower `match` block below it says. That is invisible in review
//      and catastrophic for `ledger`.
//
// No emulator needed — this reads the catalogue and the rules file as text.

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { PERMISSIONS_CATALOG, denyMarker, effectivePermissions, getAllPermissionIds, getDefaultOnPermissionIds, listHoldsPermission, withPermission } from "../src/config/permissionsCatalog";
import { BIN_COLLECTIONS } from "../src/lib/recycleBin";
import { INVITABLE_ROLES } from "../src/lib/inviteLinks";
import { staffIdentityPatch } from "../src/lib/server/clinicPermissions";
import {
  ASSIGNABLE_ROLES,
  COLLECTION_WRITE_PERMISSIONS,
  OWNER_ROLE,
  ROLES,
  ROLE_BASELINE,
  expandPermissions,
  holdsPermission,
  isFullAccessRole,
  isOwnerRole,
  presetDiff,
  rolePreset,
  sanitizePermissionList,
  permissionsInClinic,
  seesPatientMoney,
} from "../src/lib/permissions";

// fileURLToPath, not .pathname: on Windows the latter yields "/C:/Users/..." and every join()
// below then builds "C:\C:\Users\...", so the suite died on its first readdir before
// checking anything.
const REPO = fileURLToPath(new URL("..", import.meta.url));

// --- 1. Catalogue hygiene ---------------------------------------------------------------------

const ids = getAllPermissionIds();

assert.ok(ids.length > 0, "the catalogue must not be empty");

const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
assert.deepEqual(duplicates, [], `duplicate permission ids: ${duplicates.join(", ")}`);

// `settings` (the sidebar link key) is a bare word; everything else is group.action.
const ID_SHAPE = /^[a-z]+(\.[a-z]+)?$/;
for (const id of ids) {
  assert.match(id, ID_SHAPE, `permission id "${id}" is not a valid storage key`);
}

const groupIds = PERMISSIONS_CATALOG.map((g) => g.id);
assert.deepEqual(
  groupIds.filter((g, i) => groupIds.indexOf(g) !== i),
  [],
  "duplicate catalogue group ids"
);
for (const group of PERMISSIONS_CATALOG) {
  assert.ok(group.items.length > 0, `catalogue group "${group.id}" has no items`);
  assert.ok(group.titleEn.trim() && group.titleAr.trim(), `group "${group.id}" is missing a label`);
  for (const item of group.items) {
    assert.ok(item.labelEn.trim() && item.labelAr.trim(), `permission "${item.id}" is missing a label`);
  }
}

// Ortho instalment cases: changing a plan, moving the orthodontist, stopping, refunding and the
// ortho pay rate sit behind one finance permission. Not default-on: it moves money, so only the
// owner/admin hold it until someone is ticked.
{
  const finance = PERMISSIONS_CATALOG.find((g) => g.id === "finance");
  const item = finance?.items.find((i) => i.id === "ortho.manage");
  assert.ok(item, "ortho.manage must be in the finance group of the catalogue");
  assert.equal(item.defaultOn, undefined, "ortho.manage must not be default-on");
}

// --- 2. Every permission the code enforces must be grantable ----------------------------------

/** Walk src/ collecting .ts/.tsx files. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      sourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry) && !full.includes("permissionsCatalog")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * The three shapes the app uses to enforce a permission. Deliberately only matches *enforcement*
 * (a gate someone must pass), not the strings the signup routes seed — an unused seeded grant is
 * harmless clutter, whereas an unlisted enforced permission is a door with no key.
 */
const ENFORCEMENT_PATTERNS = [
  /permission=["']([a-z.]+)["']/g,                    // <PermissionGuard permission="access.finance">
  /permissions\?\.includes\(["']([a-z.]+)["']\)/g,    // user?.permissions?.includes("finance.edit")
  /perms\.includes\(["']([a-z.]+)["']\)/g,            // navAccess helpers
];

const enforced = new Map<string, string>(); // permission id → first file that enforces it
for (const file of sourceFiles(join(REPO, "src"))) {
  const text = readFileSync(file, "utf8");
  for (const pattern of ENFORCEMENT_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (!enforced.has(match[1])) enforced.set(match[1], file.replace(REPO, "").split(sep).join("/"));
    }
  }
}

assert.ok(enforced.size > 5, "found suspiciously few permission checks — did the patterns drift?");

const catalogue = new Set(ids);
const ungrantable = [...enforced.entries()].filter(([id]) => !catalogue.has(id));
assert.deepEqual(
  ungrantable.map(([id, file]) => `${id} (enforced in ${file})`),
  [],
  "these permissions are enforced in code but absent from PERMISSIONS_CATALOG, so no admin can grant them"
);

// --- 3. firestore.rules blanket-write exclusion chain ------------------------------------------

// Collections that MUST stay out of the "any clinic member may write" grant. Rules OR together,
// so dropping one here re-opens it to every member regardless of the narrower block below it.
//
// `ledger`, `ledger_audit`, `clinical_notes` and `services` joined this list when money writes
// moved behind the API routes: their own match blocks deny the client, and that deny only holds
// while they are also held out of the blanket grant.
const MUST_BE_EXCLUDED = [
  "system_logs",
  "staff",
  "settings",
  "ai_deletion_log",
  "ai_pending_actions",
  "message_drafts",
  "sms_outbox",
  "sms_devices",
  "leads",
  // Created only by /api/store/orders, against a partner's real shop, and paired with the
  // commission row that pays us. A member able to write here could invent or edit an order the
  // supplier is about to deliver in exchange for cash.
  "supply_orders",
  // Written only by /api/call-reminders, which checks who may delete one and that each is handled
  // once. The 10-minute sweep messages staff from these rows.
  "call_reminders",
  // The patient notebook (W10): written only by /api/patients/notebook, which signs each entry with
  // the caller's name and role from the server. A member able to write here could sign as anyone.
  "patient_notebook",
  // The Bot rules page and its learner: written only by /api/whatsapp/rules/* and the weekly run.
  "bot_rules",
  "bot_rules_versions",
  "bot_suggestions",
  "bot_slang",
  "bot_learning",
  "whatsapp_reports",
  "ledger",
  "ledger_audit",
  "clinical_notes",
  "services",
  // Its own block says `allow create, delete: if false`, and that line did nothing at all
  // until this exclusion existed: the blanket grant reached it, so any clinic member could
  // create a WhatsApp message — to any number, in the clinic's name. The browser only ever
  // marks a queued message sent, which the narrow update rule still permits.
  "whatsapp_outbox",
  // The AI credit meter and its spend log. A member who can write these can refill their own
  // clinic's credits and erase the record of what was spent.
  "ai_usage",
  "ai_usage_log",
  // Everything the recycle bin owns. Their own blocks say `allow delete: if false` so deletion
  // goes through /api/records/delete and the record is photographed on the way out. That deny only
  // holds while these names are also held out of the blanket grant — otherwise the bin becomes
  // advisory, and the failure is invisible: the record is gone, Recently Deleted is empty, and the
  // feature looks broken rather than bypassed.
  "patients",
  "patient_media",
  "prescriptions",
  "treatment_plans",
  "diagnosis_chats",
  "inventory",
  "drugs",
  "marketing_content",
  "attendance",
  // Written by /api/ai/xray-report after charging credits. A member who could write here could
  // forge or edit an AI report; the block below says `allow write: if false`, which only holds
  // while the name is also out of the blanket grant.
  "xray_reports",
  // Written by /api/ai/ortho/analyze and /api/ai/ortho/coach. Same reasoning as xray_reports,
  // plus: a lesson in ortho_coaching is read into every later prompt, so a member who could
  // write one could steer every orthodontic report the clinic gets from then on.
  "ortho_ai_reports",
  "ortho_coaching",
  // Ortho instalment plans: the schedule every ortho payment is split against. Written only by
  // the ortho API routes; a member who could edit one could rewrite what a patient owes.
  "ortho_plans",
  // The ortho diagnosis sheet and visit records. Written only by /api/ortho/clinical, which checks
  // the writer is a dentist (or the Owner / an Admin) and that each photo is in this clinic's folder.
  "ortho_files",
  "ortho_visits",
  // Written by /api/staff/settlements together with the payout's ledger row. Its block said
  // `allow write: if false` for weeks while this exclusion was missing, so a dentist could delete
  // the deduction against him from the browser.
  "staff_settlements",
  // Printed receipts: written only by /api/finance/receipts, which sums the money from the ledger
  // and mints a combined receipt's number. A member able to write here could forge a receipt.
  "printed_receipts",
];

const rules = readFileSync(join(REPO, "firestore.rules"), "utf8");
// The chain has lived under two parameter names: inline as `subcollection` in the
// wildcard block, and as `sub` since it moved into the memberMayWrite() helper. Match
// both — a regex pinned to the old name would quietly find nothing and pass forever,
// which is the exact failure this check exists to prevent.
const excluded = new Set(
  [...rules.matchAll(/\b(?:sub|subcollection) != '([a-z_]+)'/g)].map((m) => m[1])
);

assert.ok(excluded.size > 0, "could not find the blanket-write exclusion chain in firestore.rules");

const missing = MUST_BE_EXCLUDED.filter((name) => !excluded.has(name));
assert.deepEqual(
  missing,
  [],
  `these collections lost their exclusion from the blanket member-write grant: ${missing.join(", ")}`
);

// Every excluded collection should also have its own match block spelling out the real rule,
// otherwise it is excluded from the general grant and then matched by nothing at all.
for (const name of MUST_BE_EXCLUDED) {
  assert.ok(
    rules.includes(`match /${name}/{`),
    `"${name}" is excluded from the blanket grant but has no match block of its own`
  );
}

// The other direction, read off the rules themselves rather than a hand-kept list: any clinic
// subcollection whose own block denies something (`allow write: if false;`, `allow delete: if
// false;`, ...) is only denying it while the name is also held out of memberMayWrite. Rules OR
// together, so a deny under a name the blanket grant still reaches does nothing — which is how
// staff_settlements sat "write: if false" and writable by every member at the same time. A list
// only catches the names somebody remembered to add; this catches the next one.
{
  const clinicsAt = rules.indexOf("match /clinics/{clinicId} {");
  assert.ok(clinicsAt >= 0, "could not find the clinics/{clinicId} block in firestore.rules");
  // Walk the clinics block by brace depth and collect each direct child `match /name/...` body.
  let depth = 0;
  let end = clinicsAt;
  for (let i = clinicsAt + "match /clinics/{clinicId} {".length - 1; i < rules.length; i++) {
    if (rules[i] === "{") depth++;
    else if (rules[i] === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  // The body only, so the clinics header itself is not read as one of its children.
  const clinicsBlock = rules.slice(clinicsAt + "match /clinics/{clinicId} {".length, end);
  const deniedButReachable: string[] = [];
  let denying = 0;
  // `\S*` swallows the `{docId}` wildcard so the brace matched is the one that opens the block.
  for (const m of clinicsBlock.matchAll(/match \/([a-z_]+)\/\S*\s*\{/g)) {
    const name = m[1];
    let d = 1;
    let j = (m.index ?? 0) + m[0].length;
    for (; j < clinicsBlock.length && d > 0; j++) {
      if (clinicsBlock[j] === "{") d++;
      else if (clinicsBlock[j] === "}") d--;
    }
    const body = clinicsBlock.slice((m.index ?? 0) + m[0].length, j);
    if (!/allow [a-z, ]+: if false;/.test(body)) continue;
    denying++;
    if (!excluded.has(name)) deniedButReachable.push(name);
  }
  assert.ok(denying > 5, "found almost no `if false` blocks under clinics/ — the parser has stopped matching");
  assert.deepEqual(
    [...new Set(deniedButReachable)],
    [],
    `these clinic subcollections deny a write in their own block but are still inside the blanket ` +
      `member-write grant, so the deny does nothing — add them to memberMayWrite: ${deniedButReachable.join(", ")}`
  );
}


// --- 4. A field the rules READ must be a field the code WRITES ----------------------------------

// This is the check that was missing. firestore.rules looked up
// `users/{uid}.clinicPermissions[clinicId]`, the app wrote a flat `users/{uid}.permissions` array,
// and nothing anywhere wrote `clinicPermissions`. A missing map reads as null, `holdsPermission`
// treats null as "not backfilled yet, let them through", and so every permission check in the
// rules passed for everyone, always. It looked exactly like enforcement in review.
//
// Both spellings the rules use to read the caller's user document are matched: the direct chain,
// and the `let userData = get(...).data;` binding.

const USER_DOC_DIRECT = /documents\/users\/\$\(request\.auth\.uid\)\)\.data\s*((?:\.get\('[a-zA-Z]+',[^)]*\)\s*)+)/g;
const USER_DOC_BOUND = /\buserData\.get\('([a-zA-Z]+)'/g;

const readFromUserDoc = new Set<string>();
for (const match of rules.matchAll(USER_DOC_DIRECT)) {
  for (const field of match[1].matchAll(/\.get\('([a-zA-Z]+)'/g)) readFromUserDoc.add(field[1]);
}
for (const match of rules.matchAll(USER_DOC_BOUND)) readFromUserDoc.add(match[1]);

assert.ok(
  readFromUserDoc.has("clinicRoles") && readFromUserDoc.has("clinicPermissions"),
  "the user-document field scan found neither clinicRoles nor clinicPermissions — the pattern has drifted"
);

// Only the Admin SDK may write these: they decide what their holder is allowed to do, so a client
// that could set them would grant itself anything. Server routes and server-side libs only.
const SERVER_WRITE_DIRS = [join(REPO, "src/app/api"), join(REPO, "src/lib/server")];
const serverText = SERVER_WRITE_DIRS.flatMap((dir) => sourceFiles(dir))
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

const neverWritten = [...readFromUserDoc].filter((field) => !serverText.includes(field));
assert.deepEqual(
  neverWritten,
  [],
  `firestore.rules reads these user-document fields, but no server route or server lib ever writes ` +
    `them — so the rules that consult them decide nothing: ${neverWritten.join(", ")}`
);

// --- 4b. A field the BROWSER reads must be a field the grant routes write -----------------------

// The mirror image of the check above, and the one that let a dentist join a clinic and be told
// "Access Restricted" on every page in it. The rules read clinicPermissions[clinicId]; the browser
// reads the flat users/{uid}.permissions and users/{uid}.role -- PermissionGuard, the Add-patient
// button, the clinical tab, the settings sections. The two routes that put a person in a clinic
// wrote the first pair and not the second, so the person was let through by the server and by the
// rules, and stopped by their own screen. Only /api/admin/update-user wrote it, which is why
// re-saving someone's switches by hand "fixed" them.

const GRANT_ROUTES = ["invites/accept/route.ts", "join-requests/approve/route.ts"];
for (const route of GRANT_ROUTES) {
  const text = readFileSync(join(REPO, "src/app/api", route), "utf8");
  assert.ok(
    text.includes("staffIdentityPatch("),
    `${route} adds someone to a clinic without writing the role and permissions their browser reads`
  );
  assert.ok(
    text.includes("clinicPermissionsPatch(") || text.includes("clinicPermissionsSeed("),
    `${route} adds someone to a clinic without writing the map firestore.rules reads`
  );
}

// One spelling of the pair, so the two routes and the repair bot cannot disagree about it.
const identity = readFileSync(join(REPO, "src/lib/server/clinicPermissions.ts"), "utf8");
assert.ok(identity.includes("export function staffIdentityPatch"), "the flat pair has one writer");
for (const field of ["role:", "permissions,", "isDentist:"]) {
  assert.ok(identity.includes(field), `staffIdentityPatch stopped writing ${field}`);
}

// Everyone an invite link may create must arrive able to do their job on day one, with nobody
// waiting on an admin to tick a box. The patient list is the floor under all three: a receptionist
// who cannot add a patient cannot book one, and an assistant who cannot open a file cannot prepare
// for the visit. Clinical is where they part -- reception books and bills, it does not write notes.
const ARRIVES_WITH: Record<string, string[]> = {
  Dentist: ["access.patients", "patients.add", "patients.edit", "access.clinical", "clinical.edit"],
  Assistant: ["access.patients", "patients.add", "patients.edit", "access.clinical", "clinical.edit"],
  Receptionist: ["access.patients", "patients.add", "patients.edit", "access.appointments", "appointments.add"],
};
assert.deepEqual(
  Object.keys(ARRIVES_WITH).sort(),
  [...INVITABLE_ROLES].sort(),
  "a role an invite link can grant, with nothing said here about what it arrives able to do"
);
for (const [role, needed] of Object.entries(ARRIVES_WITH)) {
  const floor = new Set(rolePreset(role));
  for (const id of needed) {
    assert.ok(floor.has(id), `a new ${role} arrives without "${id}"`);
  }
}
// Said out loud so nobody "fixes" it by hand: reception is deliberately outside the clinical file.
assert.ok(!new Set(rolePreset("Receptionist")).has("access.clinical"), "reception reads no clinical notes");

// And what actually lands on the user document, for each role, from the one writer both routes
// call. This is the value the browser reads back a moment later, so it is the value that decides
// whether the person sees their work or "Access Restricted".
for (const role of INVITABLE_ROLES) {
  const seeded = expandPermissions(role, ["dashboard.view"]);
  const patch = staffIdentityPatch(role, seeded) as { role: string; permissions: string[]; isDentist: boolean };
  assert.equal(patch.role, role, "the flat role must say which role, not be left blank");
  assert.deepEqual(patch.permissions, seeded, `${role} is written a different list from the one it was granted`);
  assert.equal(patch.isDentist, role === "Dentist");
  for (const id of ARRIVES_WITH[role]) {
    assert.ok(patch.permissions.includes(id), `the ${role} written to the user document lacks "${id}"`);
  }
}

// --- 5. The collection→permission maps are duplicated; they must agree ---------------------------

// The maps live in firestore.rules (permCreate/permUpdate/permDelete) and in src/lib/permissions.ts
// (COLLECTION_WRITE_PERMISSIONS). Two copies of a security decision drift silently, and only one of
// them is the one actually enforced.

function rulesMap(fn: "permCreate" | "permUpdate" | "permDelete"): Record<string, string> {
  const body = rules.slice(rules.indexOf(`function ${fn}(sub)`));
  const block = body.slice(0, body.indexOf("}.get(sub, null)"));
  return Object.fromEntries([...block.matchAll(/'([a-z_]+)':\s*'([a-z.]+)'/g)].map((m) => [m[1], m[2]]));
}

for (const verb of ["create", "update", "delete"] as const) {
  const fromRules = rulesMap(`perm${verb[0].toUpperCase()}${verb.slice(1)}` as "permCreate");
  assert.deepEqual(
    fromRules,
    COLLECTION_WRITE_PERMISSIONS[verb],
    `the ${verb} map in firestore.rules disagrees with COLLECTION_WRITE_PERMISSIONS.${verb}`
  );
}

// Every permission those maps name must be one an admin can actually grant.
for (const verb of ["create", "update", "delete"] as const) {
  for (const [collection, permission] of Object.entries(COLLECTION_WRITE_PERMISSIONS[verb])) {
    assert.ok(
      catalogue.has(permission),
      `${collection} ${verb} is guarded by "${permission}", which is not in PERMISSIONS_CATALOG`
    );
  }
}

// --- 6. Role baselines ---------------------------------------------------------------------------

for (const [role, ids] of Object.entries(ROLE_BASELINE)) {
  assert.ok(ids.length > 0, `role "${role}" has an empty baseline`);
  for (const id of ids) {
    assert.ok(catalogue.has(id), `role "${role}" baseline names "${id}", which is not a real permission`);
  }
  // Deletes are irreversible; an admin hands them out per person rather than by role.
  const deletes = ids.filter((id) => id.endsWith(".delete"));
  assert.ok(
    deletes.every((id) => id === "appointments.delete"),
    `role "${role}" is granted ${deletes.join(", ")} by default — only cancelling a booking is baseline`
  );
}

// Admin holds no stored list at all: isClinicAdmin short-circuits ahead of the lookup in both the
// rules and apiStaffAuth, and a materialised list would go stale the next time the catalogue moved.
assert.equal(ROLE_BASELINE.Admin, undefined);
assert.deepEqual(expandPermissions("Admin", ["patients.delete"]), []);

// The expansion never drops what someone was explicitly granted...
assert.ok(expandPermissions("Receptionist", ["patients.delete"]).includes("patients.delete"));
// ...and always includes the role's floor, which is what stops enforcement locking staff out of
// work the browser's role-based guards let them do today.
assert.ok(expandPermissions("Dentist", []).includes("clinical.edit"));
assert.ok(expandPermissions("Dentist", ["clinical.edit"]).filter((p) => p === "clinical.edit").length === 1);
// An unknown role gets only what was explicitly handed to it — never a guess.
assert.deepEqual(expandPermissions("Bookkeeper", ["access.finance"]), ["access.finance"]);
assert.deepEqual(expandPermissions(null, null), []);

// Grants from the retired catalogue — "finance.view", "settings.edit" and friends — match no check
// anywhere and must not be copied forward forever. Real accounts in production carry them; the
// backfill preview is where they surfaced. Dropping them changes nothing enforceable.
assert.deepEqual(
  expandPermissions("Bookkeeper", ["finance.view", "settings.edit", "access.finance", ""]),
  ["access.finance"],
  "retired ids must be filtered out of the stored list"
);
// ...but "settings" (the sidebar link key) is a real catalogue id and survives.
assert.ok(expandPermissions("Bookkeeper", ["settings"]).includes("settings"));

// The save-time counterpart: an admin's ticks are stored verbatim — validated, de-duplicated,
// sorted, and with NOTHING added. This is what makes unticking a baseline permission stick.
// expandPermissions would fold the Dentist floor back under the save, so a cleared box would
// clear on screen while the grant survived in the enforced map — the checkbox lying in the
// opposite direction from the bug this layer exists to fix.
assert.deepEqual(
  sanitizePermissionList(["patients.edit", "finance.view", "patients.edit", 7, "patients.add"]),
  ["patients.add", "patients.edit"],
  "verbatim: validated and deduplicated, never expanded"
);
assert.deepEqual(sanitizePermissionList(null), []);
assert.ok(
  !sanitizePermissionList(["patients.add"]).includes("clinical.edit"),
  "sanitize must never smuggle a baseline in"
);

assert.equal(holdsPermission("Admin", [], "patients.delete"), true, "Admin passes every check");
assert.equal(holdsPermission("Receptionist", [], null), true, "a null permission is open to members");
assert.equal(holdsPermission("Receptionist", ["patients.add"], "patients.delete"), false);
assert.equal(holdsPermission("Receptionist", null, "patients.add"), false, "no list means nothing granted");


// --- 6b. Owner ------------------------------------------------------------------------------------
//
// Owner adds no powers — it and Admin answer every check identically — so nothing here asserts it
// can do more. What it adds is protection, and the assertions that matter are that it can never be
// handed out by an ordinary edit and that it never falls out of a full-access check.

assert.ok(ROLES.includes(OWNER_ROLE), "Owner must be a role the system recognises");
assert.ok(
  !(ASSIGNABLE_ROLES as readonly string[]).includes(OWNER_ROLE),
  "Owner must never appear in the role dropdown — it moves through transfer-ownership only"
);
assert.equal(ASSIGNABLE_ROLES.length, ROLES.length - 1, "every role except Owner is assignable");

assert.ok(isFullAccessRole("Owner") && isFullAccessRole("Admin"));
assert.ok(!isFullAccessRole("Dentist") && !isFullAccessRole(null));
assert.ok(isOwnerRole("Owner") && !isOwnerRole("Admin"));

// Owner stores no list, for exactly the reason Admin does not: the role short-circuits ahead of
// the lookup, and a materialised list would go stale the next time the catalogue moved.
assert.equal(ROLE_BASELINE.Owner, undefined);
assert.deepEqual(expandPermissions("Owner", ["patients.delete"]), []);
assert.equal(holdsPermission("Owner", [], "patients.delete"), true, "Owner passes every check");
assert.equal(holdsPermission("Owner", null, "clinical.delete"), true);

// The routes that accept a role must all refuse this one. Checked in the source rather than by
// calling them, in the same spirit as the drift checks above: a guard someone deletes in a
// refactor is exactly the kind of removal no unit test would otherwise notice.
for (const [file, needle] of [
  ["src/app/api/admin/update-user/route.ts", "isOwnerRole"],
  ["src/app/api/staff/create/route.ts", "isOwnerRole"],
  ["src/app/api/join-requests/approve/route.ts", "ASSIGNABLE_ROLES"],
  ["src/app/api/delete-user/route.ts", "isOwnerRole"],
  ["src/app/api/staff/reset-password/route.ts", "isOwnerRole"],
] as const) {
  assert.ok(
    readFileSync(join(REPO, file), "utf8").includes(needle),
    `${file} no longer guards the Owner role (expected a reference to ${needle})`
  );
}

// The rules must answer for Owner too. Miss this and the person who owns the clinic is locked out
// of Settings by the very role that exists to protect them.
assert.ok(
  /function isClinicAdmin\(clinicId\)[^}]*'Owner'/.test(rules),
  "isClinicAdmin() in firestore.rules must match Owner as well as Admin"
);

// --- 6c. Role presets -----------------------------------------------------------------------------
//
// The switches were always the admin's to set — sanitizePermissionList stores an edit verbatim.
// What the preset helpers add is the ability to SEE the starting point and get back to it.

// A role starts with its floor plus the permissions that are on for everyone.
const defaultOn = getDefaultOnPermissionIds();
assert.deepEqual(rolePreset("Dentist"), [...ROLE_BASELINE.Dentist, ...defaultOn].sort());
assert.deepEqual(rolePreset("Owner"), ids.slice().sort(), "a full-access role shows every switch on");
assert.deepEqual(rolePreset("Owner"), rolePreset("Admin"));
assert.deepEqual(rolePreset("Bookkeeper"), [...defaultOn].sort(), "an unknown role starts with only what is on for everyone");

// --- 6d. Default-on permissions --------------------------------------------------------------------
//
// A permission added after clinics went live must not take anything away the day it ships: every
// stored list predates it. So it is held with NOTHING stored, and switching it off stores a marker.
{
  assert.ok(defaultOn.includes("insurance.edit") && defaultOn.includes("insurance.send"));
  const old = ["patients.edit", "access.patients"]; // a list saved before the permission existed
  for (const id of defaultOn) {
    assert.ok(listHoldsPermission(old, id), `an existing account lost "${id}" the day it was added`);
    assert.ok(listHoldsPermission(null, id) && listHoldsPermission(undefined, id) && listHoldsPermission([], id));
    assert.ok(holdsPermission("Receptionist", old, id));
    const off = withPermission(old, id, false);
    assert.deepEqual(off, [...old, denyMarker(id)], "switching it off stores the marker and nothing else changes");
    assert.ok(!listHoldsPermission(off, id) && !holdsPermission("Receptionist", off, id), "switched off must mean off");
    assert.ok(holdsPermission("Admin", off, id), "Owner and Admin never consult the list");
    assert.deepEqual(sanitizePermissionList(off), [...off].sort(), "the save route must keep the off-marker");
    assert.deepEqual(expandPermissions("Bookkeeper", off), [...off].sort(), "and so must the seeding path");
    const on = withPermission(off, id, true);
    assert.ok(listHoldsPermission(on, id) && !on.includes(denyMarker(id)), "switching it back on drops the marker");
    assert.ok(!sanitizePermissionList([id, denyMarker(id)]).includes(denyMarker(id)), "an id and its own marker are never both stored");
  }
  // An ordinary permission is untouched by any of this.
  assert.ok(!listHoldsPermission(old, "finance.edit") && !listHoldsPermission(null, "patients.edit"));
  assert.deepEqual(withPermission(old, "patients.edit", false), ["access.patients"]);
  assert.deepEqual(sanitizePermissionList(["no:patients.edit", "no:made.up", "patients.add"]), ["patients.add"], "a marker for anything else is dropped");
  assert.ok(effectivePermissions(old).includes("insurance.edit") && !effectivePermissions(old).includes("finance.add"));
  // The Users screen: someone on their role's switches still "matches the preset" after the update.
  assert.equal(presetDiff("Receptionist", [...ROLE_BASELINE.Receptionist]).matchesPreset, true);
  assert.deepEqual(presetDiff("Receptionist", withPermission([...ROLE_BASELINE.Receptionist], "insurance.send", false)).removed, ["insurance.send"]);
}

// Saving a billed procedure writes the clinical note AND its ledger row, so a dentist without
// finance.add gets the note saved and a permission error for the charge.
assert.ok(
  rolePreset("Dentist").includes("finance.add"),
  "a dentist must be able to post the charge a treatment produces"
);
// ...but not the finance PAGE. Posting a treatment's charge is not reading the clinic's takings.
assert.ok(!rolePreset("Dentist").includes("access.finance"));

{
  const fresh = rolePreset("Receptionist");
  assert.deepEqual(presetDiff("Receptionist", fresh).matchesPreset, true);

  const tuned = fresh.filter((p) => p !== "finance.add").concat("patients.delete");
  const diff = presetDiff("Receptionist", tuned);
  assert.deepEqual(diff.added, ["patients.delete"]);
  assert.deepEqual(diff.removed, ["finance.add"]);
  assert.equal(diff.matchesPreset, false);

  // A legacy account with no stored list is not "matching" anything — the rules currently let it
  // write whatever it likes, and saying otherwise on screen would be the checkbox lying again.
  const none = presetDiff("Receptionist", undefined);
  assert.equal(none.hasRecord, false);
  assert.equal(none.matchesPreset, false);
}

// --- 7. The recycle bin's allow-list must agree with the rules ------------------------------------

// The delete route runs on the Admin SDK and bypasses firestore.rules entirely, so its allow-list
// is the only thing standing between a caller and any collection they care to name. Two ways that
// can rot: a collection the rules close ends up binnable, or a binnable collection quietly regains
// a client-side delete and starts bypassing the bin.

const binNames = Object.keys(BIN_COLLECTIONS);

for (const name of binNames) {
  assert.ok(
    rules.includes(`match /${name}/{`),
    `"${name}" is binnable but has no match block in firestore.rules`
  );
  assert.ok(
    excluded.has(name),
    `"${name}" is binnable but is not held out of the blanket member-write grant — ` +
      `the client can still delete it directly and bypass the bin entirely`
  );
}

// Nothing the rules deliberately close may be reachable through the bin. These are the audit
// trails, the credit meter and the outbound message queues; a permission-map lookup returns null
// for every one of them, and `holdsPermission` reads null as "open to any member".
const SERVER_ONLY = [
  "system_logs", "staff", "settings", "ai_deletion_log", "ai_pending_actions",
  "message_drafts", "sms_outbox", "sms_devices", "whatsapp_outbox", "ai_usage", "ai_usage_log",
  "ledger", "ledger_audit", "clinical_notes",
];
const wronglyBinnable = SERVER_ONLY.filter((name) => binNames.includes(name));
assert.deepEqual(
  wronglyBinnable,
  [],
  `these are server-only in firestore.rules but the recycle bin would accept them: ${wronglyBinnable.join(", ")}`
);

// Every gate must be real: a rule with no permission and no admin flag is reachable by any member.
for (const [name, rule] of Object.entries(BIN_COLLECTIONS)) {
  assert.ok(
    rule.permission !== null || rule.adminOnly,
    `bin rule for "${name}" has neither a permission nor an admin gate`
  );
  if (rule.permission) {
    assert.ok(
      catalogue.has(rule.permission),
      `bin rule for "${name}" names "${rule.permission}", which is not a grantable permission`
    );
  }
}

// --- the expiry gate ------------------------------------------------------------------------------
//
// firestore.rules has checked whether a clinic is still active since long before the money writes
// moved server-side. It checks it for writes the BROWSER makes. The Admin SDK bypasses rules
// entirely, so the moment payments and procedures moved into routes, they left that gate behind —
// not because anyone deleted it, but because the traffic changed doors. An expired clinic went on
// taking money through a route that never asked.
//
// These assertions exist so that cannot happen again quietly.

const authSource = readFileSync(join(REPO, "src/lib/apiStaffAuth.ts"), "utf8");

// The gate lives in the shared helper, not in each route: 37 routes reach Firestore through the
// Admin SDK, and a rule repeated 37 times is a rule already wrong in one of them.
assert.ok(
  authSource.includes("clinicActivity("),
  "apiStaffAuth no longer consults clinicActivity — every Admin-SDK route just lost its expiry check"
);
assert.ok(
  authSource.includes("options?.allowInactive"),
  "apiStaffAuth no longer honours allowInactive — read routes will refuse a lapsed clinic its own records"
);

// It must be opt-OUT. A gate you have to remember to add is a gate the next route will not have.
assert.ok(
  // `effectiveClinicId` since a call naming no clinic is judged against its fallback clinic too.
  /if \((?:effectiveClinicId|clinicId) && !options\?\.allowInactive/.test(authSource),
  "the clinic check must default to on and be waived explicitly, not the reverse"
);

// Every route that opts out, pinned. Adding a route to this list should take an edit here, so that
// exempting a WRITE from the expiry gate is a decision somebody made on purpose and can defend —
// the failure mode being a single `allowInactive: true` pasted onto a payment route because it was
// next to a read.
const ALLOWED_INACTIVE = [
  "ai/attendance/route.ts",        // GET: today's attendance, read
  "ai/daily-briefing/route.ts",    // GET: the day's own schedule, read
  "ai/reactivation/route.ts",      // POST by name, but computes over clinic data and writes nothing
  "ai/recalls/route.ts",           // GET: who is due, read
  "ai/revenue-recovery/route.ts",  // POST by name, writes nothing
  "appointments/delete/route.ts",  // GET: the delete PREVIEW. The POST that deletes is gated.
  "appointments/free-slots/route.ts", // POST by name, a query
  "finance/day-close/route.ts",    // status is a read; close/reopen/save-settings stay gated
  "marketing/analysis/route.ts",   // GET: the month's marketing summary, read. "Refresh now"
                                   // (marketing/analysis/refresh) writes and calls the AI: gated.
  "marketing/analysis/patient/route.ts", // GET: one patient's treatments under an ad, read
  "payroll/route.ts",              // GET: what staff are owed, read
  "me/attendance-month/route.ts",  // GET: the caller's own month (hours, and pay with See patient
                                   // money), read. The only write is myStaffRow's best-effort `uid`
                                   // link on the caller's own staff row, as on the clock-in page.
  "patients/money/route.ts",       // GET: one patient's money for the dentist app, read only
  "reports/route.ts",              // GET only: the phone's reports, computed from the clinic's own
                                   // records. Writes nothing. A lapsed clinic keeps reading its own
                                   // history, the same as the website's reports page does.
  "message-drafts/route.ts",       // GET: drafts, read
  "recalls/route.ts",              // GET: the Recalls list, read. Answers (/api/recalls/outcome)
                                   // are gated like any other write.
  "records/bin/route.ts",          // GET: what is in the bin. Seeing what you lost must never
                                   // depend on the subscription; restoring it does.
  "invites/route.ts",              // GET: the clinic's existing invite links, read. The POST that
                                   // mints a new one is gated.
  "admin/mcp-keys/route.ts",       // GET: the AI connector keys this clinic holds, read. DELETE is
                                   // exempt too, and deliberately: revoking an outside assistant's
                                   // access is a security action, and a security action that stops
                                   // working when the invoice lapses is worse than no gate at all.
                                   // The POST that mints a new key IS gated.
  "sms/devices/route.ts",          // GET: paired devices, read
  "store/status/route.ts",         // GET: is a supply shop connected, read
  "store/products/route.ts",       // GET: the partner's catalogue, read
  "store/orders/route.ts",         // GET: the clinic's own orders. The POST that spends money is
                                   // gated, and the assertion below holds it that way.
  "store/reviews/route.ts",        // GET: what other clinics said. Reading another clinic's opinion
                                   // of a burr is not a write; the POST and DELETE that publish in
                                   // this clinic's name are gated, as the assertion below holds.
  // The next six named no clinic at all until requireStaffUser started resolving one for calls
  // that omit it, so they had no expiry gate before. Their reads stay ungated; their writes
  // (each POST) are now gated for the first time.
  "admin/meta-whatsapp-config/route.ts",  // GET: the clinic's WhatsApp connection status, read
  "admin/meta-whatsapp-welcome/route.ts", // GET: whether the welcome message is on, read
  "admin/meta-conversions/route.ts",      // GET: the Meta ad-results settings and event log, read.
                                          // Its POST (save, test send, send pending) is gated.
  "admin/wapilot-config/route.ts",        // GET: the clinic's gateway settings, read
  "admin/wapilot-config/gateway/route.ts", // GET: gateway status, read
  "finance/dues-followup/route.ts",       // GET: the follow-up list, read (its POST note stays gated)
  "finance/recovery/route.ts",            // GET: the unpaid-balances list, read
  "history/route.ts",                     // GET: the clinic's history (owner/admin), read
  "push/register-token/route.ts",         // POST, but writes only the caller's own users/ doc
                                          // (their phone's push token) — no clinic record
  "tasks/request/route.ts",        // "Ask Alpha for a change" on the Help page. GET reads this
                                   // clinic's own requests. POST adds one row to the platform
                                   // owner's task list and touches no clinic record (capped per
                                   // clinic), so a lapsed clinic can still ask — to renew, say.
  "stock/route.ts",                // One POST for every stock action. Only the five that read are
                                   // exempt (the cupboard, a barcode lookup, the history, the saved
                                   // counts and their comparison): a lapsed clinic may still see
                                   // what is on its shelves. Every action that changes the cupboard
                                   // is gated, and the assertion below holds it that way.
];

const apiDir = join(REPO, "src/app/api");
function walkRoutes(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walkRoutes(full));
    else if (name === "route.ts") out.push(full);
  }
  return out;
}
const optedOut = walkRoutes(apiDir)
  .filter((file) => readFileSync(file, "utf8").includes("allowInactive"))
  // Separators normalised: join() emits backslashes on Windows, and every expectation in this
  // file is written with forward slashes, so without this the comparison fails on paths alone.
  .map((file) => file.slice(apiDir.length + 1).split(sep).join("/"))
  .sort();

assert.deepEqual(
  optedOut,
  [...ALLOWED_INACTIVE].sort(),
  "a route's expiry exemption changed. If this is a read, add it to ALLOWED_INACTIVE with the reason. If it writes, it must not be exempt."
);

// The three routes the whole migration was about must never be exempt, whatever else changes.
for (const money of ["finance/ledger", "clinical/procedures"]) {
  const text = readFileSync(join(apiDir, money, "route.ts"), "utf8");
  assert.ok(
    !text.includes("allowInactive"),
    `${money} must stay behind the expiry gate — an expired clinic taking payments is the bug this fixed`
  );
}
// appointments/delete is exempt only on its GET preview; the POST that actually deletes is not.
const deleteRoute = readFileSync(join(apiDir, "appointments/delete/route.ts"), "utf8");
assert.equal(
  (deleteRoute.match(/allowInactive/g) || []).length,
  1,
  "appointments/delete may exempt only its GET preview, never the POST that deletes"
);
// Same shape, same reason: browsing the supply catalogue is a read a lapsed clinic keeps, but
// placing an order commits it to paying a delivery driver in cash and must stay behind the gate.
const supplyOrders = readFileSync(join(apiDir, "store/orders/route.ts"), "utf8");
assert.equal(
  (supplyOrders.match(/allowInactive/g) || []).length,
  1,
  "store/orders may exempt only its GET, never the POST that places a real order"
);
// Reviews: reading is exempt, writing and deleting are not. A review is published under the
// clinic's name to every other clinic on the platform — a lapsed clinic may read the shelf,
// not speak from it.
const supplyReviews = readFileSync(join(apiDir, "store/reviews/route.ts"), "utf8");
assert.equal(
  (supplyReviews.match(/allowInactive/g) || []).length,
  1,
  "store/reviews may exempt only its GET, never the POST or DELETE that publish"
);
// And again for invite links: a lapsed clinic may look at the links it already has, but minting a
// new one is how a clinic grows its team, which is a write and stays behind the gate.
const invites = readFileSync(join(apiDir, "invites/route.ts"), "utf8");
assert.equal(
  (invites.match(/allowInactive/g) || []).length,
  1,
  "invites may exempt only its GET, never the POST that mints a new link"
);
// AI connector keys: the GET that lists them and the DELETE that revokes one are both exempt —
// see the reason beside the entry above — but the POST that mints a key must stay gated, so the
// count alone cannot hold this. Read the POST handler itself.
const mcpKeys = readFileSync(join(apiDir, "admin/mcp-keys/route.ts"), "utf8");
const mcpPost = mcpKeys.slice(mcpKeys.indexOf("export async function POST"));
assert.ok(
  !mcpPost.slice(0, mcpPost.indexOf("export async function DELETE")).includes("allowInactive: true"),
  "minting an AI connector key must stay behind the expiry gate"
);

// Stock: one handler serves reads and writes alike, so the exemption is a list of action names
// rather than a verb. The list is pinned here. An action added to it has to be added here too,
// which is the moment to check that it writes nothing.
const stockRoute = readFileSync(join(apiDir, "stock/route.ts"), "utf8");
assert.equal(
  (stockRoute.match(/allowInactive/g) || []).length,
  1,
  "stock may waive the expiry gate in one place only: the read-only actions"
);
assert.ok(
  stockRoute.includes("{ allowInactive: readOnly }"),
  "stock must waive the expiry gate for its read-only actions and for nothing else"
);
const stockReadOnly = /const readOnly = ([^;]+);/.exec(stockRoute)?.[1] ?? "";
assert.deepEqual(
  [...stockReadOnly.matchAll(/action === "([^"]+)"/g)].map((m) => m[1]).sort(),
  ["count-compare", "counts", "history", "lookup-barcode", "snapshot"],
  "the stock actions exempt from the expiry gate changed. Only an action that writes nothing may be on this list."
);

// Nobody should be hand-rolling this decision again. The two local copies that existed read
// `status` alone and let a date-expired clinic delete freely, which is why they were removed.
for (const file of walkRoutes(apiDir)) {
  const text = readFileSync(file, "utf8");
  assert.ok(
    !/\.status\s*\?\?\s*["']Active["']/.test(text),
    `${file.slice(apiDir.length + 1).split(sep).join("/")} tests clinic status by hand — use the shared gate, which also checks expiresAt`
  );
}

// --- finance.pricelist: choosing a different price list. On for everyone until switched off for a person. ---
{
  const id = "finance.pricelist";
  assert.ok(getDefaultOnPermissionIds().includes(id), "on by default: nobody's work changes the day it ships");
  assert.equal(listHoldsPermission(["appointments.add"], id), true, "nothing stored = allowed");
  assert.equal(listHoldsPermission(withPermission(["appointments.add"], id, false), id), false, "switched off for one person");
  assert.deepEqual(withPermission(["appointments.add"], id, false), ["appointments.add", denyMarker(id)]);
}

// --- finance.see: "See patient money". On by default, off per person, per clinic. ---
{
  const id = "finance.see";
  const group = PERMISSIONS_CATALOG.find((g) => g.items.some((i) => i.id === id));
  assert.equal(group?.id, "finance", "finance.see sits in the finance group");
  const item = group!.items.find((i) => i.id === id)!;
  assert.equal(item.labelEn, "See patient money");
  assert.equal(item.labelAr, "يشوف حسابات المرضى");
  assert.equal(item.hintEn, "On for everyone unless you switch it off. Patient Money tab (read only), lab prices and own earnings on the phone app.");
  assert.equal(item.hintAr, "شغّالة للكل إلا لو قفلتها. تبويب الحسابات للمريض (قراءة فقط)، أسعار المعمل، ومستحقاته على تطبيق الموبايل.");
  // On by default (owner, 2026-12-09): every dentist sees money until switched off for them.
  assert.equal(item.defaultOn, true, "on by default");
  assert.ok(getDefaultOnPermissionIds().includes(id), "on by default");
  assert.ok(rolePreset("Owner").includes(id));
  assert.equal(seesPatientMoney("Dentist", []), true, "nothing stored = on");
  assert.equal(seesPatientMoney("Dentist", undefined), true, "nothing stored = on");
  assert.equal(seesPatientMoney("Dentist", ["finance.see"]), true);
  assert.deepEqual(withPermission(["clinical.edit"], id, false), ["clinical.edit", denyMarker(id)], "switching off stores the marker");
  assert.equal(seesPatientMoney("Owner", []), true);
  assert.equal(seesPatientMoney("Admin", []), true);
  assert.equal(seesPatientMoney("Dentist", ["no:finance.see"]), false);
  assert.equal(seesPatientMoney(undefined, []), true, "default-on holds for anyone with nothing stored");
  assert.deepEqual(sanitizePermissionList(["finance.see"]), ["finance.see"], "update-user stores it");

  // The browser's list for THIS clinic: the per-clinic map first, the flat legacy list only when
  // the map has no entry (the same order requireStaffUser uses on the server).
  const doc = { permissions: ["no:finance.see"], clinicPermissions: { A: ["no:finance.see"], B: ["clinical.edit"] } };
  assert.deepEqual(permissionsInClinic(doc, "B"), ["clinical.edit"], "clinic B's own list, not the flat copy");
  assert.equal(listHoldsPermission(permissionsInClinic(doc, "B"), id), true, "switch OFF at A does not leak into B");
  assert.equal(listHoldsPermission(permissionsInClinic(doc, "A"), id), false);
  assert.deepEqual(permissionsInClinic({ permissions: ["x.y"] }, "A"), ["x.y"], "no map: the flat list");
  assert.deepEqual(permissionsInClinic({ permissions: ["x.y"], clinicPermissions: { A: "junk" } }, "A"), ["x.y"]);
  assert.equal(permissionsInClinic(null, "A"), undefined);
  assert.deepEqual(permissionsInClinic(doc, null), ["no:finance.see"], "no clinic yet: the flat list");
}

console.log(
  `✓ permissions: ${ids.length} catalogue ids, ${enforced.size} enforced in code, ` +
    `${excluded.size} collections held out of the blanket write grant, ` +
    `${readFromUserDoc.size} user-doc fields read by the rules and written by the server, ` +
    `${optedOut.length} routes exempt from the expiry gate`
);
