/**
 * History, part 2: the PURE half of the watcher (functions/historyWatch.js wires it to Firestore).
 *
 * What it does: a person saves something straight from the browser or the phone app (a booking
 * edit, a patient's details, a price) and no server route sees it. A Firestore trigger with auth
 * context does: it is told WHO wrote (`authType`, `authId`). This file turns that event into one
 * row of the clinic's history, in exactly the shape part 1's server routes write
 * (src/lib/history.ts `buildHistoryRow`), at `clinic_history/{clinicId}/rows/{rowId}`.
 *
 * Three halves, all without Firebase:
 *   1. A plain-JS PORT of part 1's row builder. functions/ cannot import TypeScript from src/, so
 *      the builder is copied here. tests/historyWatchParity.test.mts feeds the same fixtures to
 *      both and fails on any difference: change one, change the other.
 *   2. WATCH_TABLE, the one list of what is watched, and how each record is named.
 *   3. The event handler (`handleWatchEvent`), with every database touch passed in, so the unit
 *      tests (functions/test-historyWatch.js) run it on fake events and a fake store.
 *
 * Rules the handler keeps:
 *   - A write by our own server (authType service_account or system) is SKIPPED: part 1's routes
 *     record themselves, so watching them too would write every change twice.
 *   - It writes ONLY under clinic_history/{clinicId}/ (the row, and a tiny marker when a merge
 *     leaves nothing). Never anything else. It never throws.
 *   - Writes by one person on one record within the same two-minute window merge into ONE row,
 *     keeping the earliest "from" and the latest "to". Events arrive at least once and in any
 *     order, so each event's id is kept on the row and a repeat is ignored.
 */

"use strict";

// =================================================================================================
// 1. The port of src/lib/history.ts (buildHistoryRow and the helpers it uses). Keep in step.
// =================================================================================================

/**
 * What the watcher does with an event.
 *   "observe"  classify it and log ONE line through deps.observe, with no personal data; write
 *              nothing at all, and read at most users/{authId} once. Lets the identity question
 *              (what authType / authId production really sends) be answered with zero writes.
 *   "record"   the only other value: write the history row (and merge), as designed.
 */
// "record" since 2026-12-11: three hours of observe lines on production showed every person write
// as api_key + a uid that resolves in users/, and every server write as a service-account email
// (caught by isServerWrite). Set it back to "observe" to stop all writes.
const WATCH_MODE = "record";

const HISTORY_ROOT = "clinic_history";
const HISTORY_ROWS = "rows";
const MAX_CHANGES = 40;
const MAX_VALUE = 500;
const MAX_LABEL = 120;
const MAX_NAME = 80;
const MAX_KEYS = 40;

/** The calendar day in Cairo, YYYY-MM-DD. */
function cairoDay(at) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(at || new Date());
}

/** Fields that change on every save and say nothing about what the person did. */
const NOISE_FIELDS = new Set([
  "updatedAt", "updated_at", "updatedBy", "updatedByUid", "updatedByName", "lastUpdated", "lastModified", "_at", "_by", "phoneKeys",
]);

/** A field name that could hold a secret. Matched at every depth; the value is never kept. */
const SECRET_FIELD = /pass(word|code)?$|password|token|secret|api_?key|private_?key|credential|^pin$|^otp$/i;

function isSecretField(name) {
  return SECRET_FIELD.test(name);
}

function oneLine(value, max) {
  return value
    .replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

function cap(value, max) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = oneLine(String(value), max);
  return text ? text : null;
}

function sentinelOf(value) {
  if (!value || typeof value !== "object") return null;
  const name = value.methodName;
  return typeof name === "string" && name.startsWith("FieldValue.") ? value : null;
}

function isTimestampLike(value) {
  return !!value && typeof value === "object" && typeof value.toDate === "function";
}

function plain(value, depth = 0) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (isTimestampLike(value)) {
    try {
      return value.toDate().toISOString();
    } catch {
      return null;
    }
  }
  const sentinel = sentinelOf(value);
  if (sentinel) {
    switch (sentinel.methodName) {
      case "FieldValue.delete":
        return null;
      case "FieldValue.increment":
        return `+${String(sentinel.operand ?? "")}`;
      case "FieldValue.serverTimestamp":
        return "(now)";
      case "FieldValue.arrayUnion":
        return `+${JSON.stringify(plain(sentinel.elements ?? [], depth + 1))}`;
      case "FieldValue.arrayRemove":
        return `-${JSON.stringify(plain(sentinel.elements ?? [], depth + 1))}`;
      default:
        return null;
    }
  }
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.map((v) => plain(v, depth + 1) ?? null);
  if (typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (isSecretField(key)) continue;
      const v = plain(value[key], depth + 1);
      if (v !== undefined) out[key] = v;
    }
    return out;
  }
  return null;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function stored(value) {
  if (value === undefined || value === null) return { value: null, cut: false };
  if (typeof value === "number" || typeof value === "boolean") return { value, cut: false };
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > MAX_VALUE ? { value: text.slice(0, MAX_VALUE), cut: true } : { value: text, cut: false };
}

function changedKeys(from, to) {
  const a = from && typeof from === "object" ? from : {};
  const b = to && typeof to === "object" ? to : {};
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
  if (Array.isArray(from) || Array.isArray(to)) keys.sort((x, y) => Number(x) - Number(y));
  else keys.sort();
  return keys.filter((k) => !same(a[k], b[k])).slice(0, MAX_KEYS);
}

function changeOf(field, rawFrom, rawTo) {
  const from = plain(rawFrom);
  const to = plain(rawTo);
  if (same(from ?? null, to ?? null)) return null;
  const isBig = (v) => !!v && typeof v === "object" && JSON.stringify(v).length > MAX_VALUE;
  if (isBig(from) || isBig(to)) {
    return { field: field.slice(0, 100), from: null, to: null, keys: changedKeys(from, to) };
  }
  const f = stored(from);
  const t = stored(to);
  const change = { field: field.slice(0, 100), from: f.value, to: t.value };
  if (f.cut || t.cut) change.cut = true;
  return change;
}

function diff(before, after, patchOnly) {
  const a = before || {};
  const b = after || {};
  const fields = (patchOnly ? Object.keys(b) : Array.from(new Set([...Object.keys(a), ...Object.keys(b)]))).sort();
  const out = [];
  for (const field of fields) {
    if (NOISE_FIELDS.has(field) || isSecretField(field)) continue;
    if (a[field] === undefined && b[field] === undefined) continue;
    const change = changeOf(field, a[field], b[field]);
    if (change) out.push(change);
  }
  return out;
}

function buildHistoryRow(input) {
  let changes = [];
  if (input.collection !== "clinic_secrets") {
    if (input.changes) {
      changes = input.changes
        .filter((c) => c && typeof c.field === "string" && !isSecretField(c.field))
        .map((c) => changeOf(c.field, c.from, c.to))
        .filter((c) => c !== null);
    } else if (input.before !== undefined || input.after !== undefined) {
      const patchOnly = !input.wholeDocs && !!input.before && !!input.after && input.action !== "create" && input.action !== "delete";
      changes = diff(input.before, input.after, patchOnly);
    }
  }
  const changesCut = changes.length > MAX_CHANGES;
  const by = input.by || {};
  return {
    clinicId: input.clinicId,
    day: cairoDay(input.now ?? new Date()),
    kind: input.kind,
    action: oneLine(String(input.action || ""), 48) || "unknown",
    area: oneLine(String(input.area || ""), 48) || "other",
    collection: cap(input.collection, 80),
    docId: cap(input.docId, 200),
    patientId: cap(input.patientId, 64),
    patientName: cap(input.patientName, MAX_NAME),
    label: cap(input.label, MAX_LABEL),
    amount: typeof input.amount === "number" && Number.isFinite(input.amount) && input.amount !== 0 ? Math.round(input.amount * 100) / 100 : null,
    byUid: cap(by.uid, 128) || "unknown",
    byName: cap(by.name, MAX_NAME) || "Unknown",
    byRole: cap(by.role, 40),
    via: oneLine(String(input.via || ""), 80) || "unknown",
    source: input.source,
    changes: changes.slice(0, MAX_CHANGES),
    changesCut,
    device: cap(input.device, 60),
  };
}

/** The history's area for a ledger row, by its type (port of ledgerArea). */
function ledgerArea(doc) {
  switch (doc && doc.type) {
    case "payment":
    case "income":
      return "payment";
    case "procedure":
      return "treatment";
    case "expense":
      return "expense";
    case "refund":
      return "refund";
    case "discount":
      return "discount";
    default:
      return "money";
  }
}

/** The money a ledger row is about (port of ledgerMoney). */
function ledgerMoney(doc) {
  const d = doc || {};
  const candidates = d.type === "procedure" ? [d.cost, d.amount, d.paid] : [d.type === "expense" ? d.cost : d.paid, d.amount, d.cost];
  for (const c of candidates) {
    const n = Number(c ?? 0) || 0;
    if (n !== 0) return n;
  }
  return null;
}

/** What names a record, in no language (port of neutralLabel, for the collections watched here). */
function neutralLabel(collection, doc) {
  const d = doc || {};
  const s = (key) => (typeof d[key] === "string" && d[key].trim() ? d[key].trim() : null);
  switch (collection) {
    case "ledger":
      return d.type === "procedure" ? s("procedureName") || s("procedure") || s("description") : d.type === "expense" ? s("category") || s("description") : null;
    case "prescriptions":
      return s("drugName") || s("name");
    case "treatment_plans":
      return s("title") || s("name");
    case "services":
    case "drugs":
    case "inventory":
    case "leads":
      return s("name");
    case "attendance":
      return s("staffName");
    case "appointments":
      return [s("date"), s("time")].filter(Boolean).join(" ") || null;
    default:
      return null;
  }
}

// =================================================================================================
// 2. What is watched. ONE table; historyWatch.js makes one trigger per line, and nothing else.
// =================================================================================================

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const first = (d, ...keys) => {
  for (const k of keys) {
    const v = str(d && d[k]);
    if (v) return v;
  }
  return null;
};
const patientFromDoc = (d) => ({ id: first(d, "patientId"), name: first(d, "patientName") });

/**
 * Each line:
 *   key      the trigger's name inside the `historyWatch` group (deployed as historyWatch-<key>)
 *   path     the Firestore document pattern. Never a wildcard collection.
 *   area     the history's area: a string, or (doc) => string
 *   label    (doc, params) => short neutral name, or null
 *   patient  (doc, params) => { id, name } (the patient file itself, or the record's patientId)
 *   amount   (doc) => number | null
 *   noise    fields that change on their own and say nothing about what the person did
 *   only     when set, the ONLY fields that count (everything else is ignored)
 *   skipDoc  (params) => true for a document on this path that is not a business record
 *   clinics  for a root document: (doc, params) => the clinic ids whose history it belongs in
 *   strict   true: settings-like documents, where any field that looks like a key, token,
 *            password or signature is dropped as well (on top of part 1's SECRET_FIELD)
 *   teeth    true: the `teethData` map is summarised as the teeth that changed
 */
const WATCH_TABLE = [
  {
    key: "patients",
    path: "clinics/{clinicId}/patients/{docId}",
    area: "patient",
    label: (d) => first(d, "name"),
    patient: (d, p) => ({ id: p.docId, name: first(d, "name") }),
    noise: ["phoneKeysV", "medicalNotesBy", "medicalNotesAt", "searchName", "nameLower", "lastSeenAt"],
    teeth: true,
  },
  {
    key: "appointments",
    path: "clinics/{clinicId}/appointments/{docId}",
    area: "appointment",
    label: (d) => neutralLabel("appointments", d),
    patient: patientFromDoc,
    noise: ["changeNoticePendingAt", "modifiedBy", "modifiedAt", "previousDate", "previousTime", "rescheduledAt", "rescheduledVia", "lastReadAtMs"],
  },
  {
    key: "ledger",
    path: "clinics/{clinicId}/ledger/{docId}",
    area: (d) => ledgerArea(d),
    label: (d) => neutralLabel("ledger", d),
    patient: patientFromDoc,
    amount: (d) => ledgerMoney(d),
    noise: [],
  },
  {
    key: "plans",
    path: "clinics/{clinicId}/treatment_plans/{docId}",
    area: "treatment_plan",
    label: (d) => neutralLabel("treatment_plans", d),
    patient: patientFromDoc,
    noise: [],
  },
  {
    key: "prescriptions",
    path: "clinics/{clinicId}/prescriptions/{docId}",
    area: "prescription",
    label: (d) => neutralLabel("prescriptions", d),
    patient: patientFromDoc,
    noise: [],
  },
  {
    key: "photos",
    path: "clinics/{clinicId}/patient_media/{docId}",
    area: "photo",
    label: (d) => first(d, "category", "title"),
    patient: patientFromDoc,
    noise: ["thumbUrl", "thumbnailUrl", "storagePath", "width", "height", "size", "contentType"],
  },
  {
    key: "ortho",
    path: "clinics/{clinicId}/ortho_cases/{docId}",
    area: "ortho",
    label: () => null,
    // An ortho case is keyed by its patient's id.
    patient: (d, p) => ({ id: first(d, "patientId") || p.docId, name: first(d, "patientName") }),
    noise: [],
  },
  {
    key: "prices",
    path: "clinics/{clinicId}/services/{docId}",
    area: "price",
    label: (d) => neutralLabel("services", d),
    patient: () => ({ id: null, name: null }),
    noise: ["sortIndex", "usageCount"],
  },
  {
    key: "drugs",
    path: "clinics/{clinicId}/drugs/{docId}",
    area: "drug",
    label: (d) => neutralLabel("drugs", d),
    patient: () => ({ id: null, name: null }),
    noise: [],
  },
  {
    key: "staff",
    path: "clinics/{clinicId}/staff/{docId}",
    area: "staff",
    label: (d) => first(d, "name", "email"),
    patient: () => ({ id: null, name: null }),
    noise: ["lastSeen", "lastSeenAt", "lastActiveAt", "fcmTokens", "pushTokens"],
  },
  {
    key: "attendance",
    path: "clinics/{clinicId}/attendance/{docId}",
    // A shift opened or closed by the person themself reads as clocking in or out (as part 1's
    // punch route writes it); anything else (an admin fixing a time, overtime) is "attendance".
    area: (d, ctx) => (ctx && ctx.selfPunch ? "punch" : "attendance"),
    label: (d, p, ctx) => (ctx && ctx.selfPunch ? first(d, ctx.action === "create" ? "checkInBranchName" : "checkOutBranchName") : first(d, "staffName", "userName")),
    patient: () => ({ id: null, name: null }),
    noise: [],
  },
  {
    key: "leads",
    path: "clinics/{clinicId}/leads/{docId}",
    area: "lead",
    label: (d) => neutralLabel("leads", d),
    patient: (d) => ({ id: first(d, "patientId"), name: first(d, "patientName") }),
    noise: ["phoneKeysV", "gradedAt", "lastSyncedAt"],
  },
  {
    key: "labCases",
    path: "clinics/{clinicId}/lab_cases/{docId}",
    area: "lab",
    label: (d) => first(d, "code"),
    patient: patientFromDoc,
    noise: ["codeNumber"],
  },
  {
    key: "labPayments",
    path: "clinics/{clinicId}/lab_payments/{docId}",
    area: "lab_payment",
    label: (d) => first(d, "labName"),
    patient: () => ({ id: null, name: null }),
    amount: (d) => (Number(d && d.amount) || null),
    noise: ["createdBy"],
  },
  {
    key: "stock",
    path: "clinics/{clinicId}/inventory/{docId}",
    area: "stock",
    label: (d) => neutralLabel("inventory", d),
    patient: () => ({ id: null, name: null }),
    noise: ["lastAlertAt", "lowStockNotifiedAt"],
  },
  {
    key: "debtFollowups",
    path: "clinics/{clinicId}/recovery_followups/{docId}",
    area: "debt_followup",
    label: () => null,
    // Keyed by the patient's id.
    patient: (d, p) => ({ id: first(d, "patientId") || p.docId, name: first(d, "patientName") }),
    noise: [],
  },
  {
    key: "settings",
    path: "clinics/{clinicId}/settings/{docId}",
    area: "settings",
    label: (d, p) => p.docId,
    patient: () => ({ id: null, name: null }),
    noise: ["setupWizardAt", "configuredAt", "editedAt"],
    // Counters move on every new patient or receipt; they are not settings anybody changed.
    skipDoc: (p) => SETTINGS_NOT_WATCHED.has(p.docId),
    strict: true,
  },
  {
    key: "marketingSettings",
    path: "clinics/{clinicId}/marketing_settings/{docId}",
    area: "marketing_settings",
    label: (d, p) => p.docId,
    patient: () => ({ id: null, name: null }),
    noise: [],
    strict: true,
  },
  {
    key: "botAnswers",
    path: "clinics/{clinicId}/bot_knowledge/{docId}",
    area: "bot_answer",
    label: (d) => first(d, "question", "title"),
    patient: () => ({ id: null, name: null }),
    noise: ["approvedAt", "approvedBy", "hits", "lastUsedAt", "useCount"],
  },
  {
    key: "quickReplies",
    path: "clinics/{clinicId}/whatsapp_quick_replies/{docId}",
    area: "quick_reply",
    label: (d) => first(d, "title", "name", "shortcut"),
    patient: () => ({ id: null, name: null }),
    noise: [],
  },
  {
    key: "botMedia",
    path: "clinics/{clinicId}/bot_media/{docId}",
    area: "bot_media",
    label: (d) => first(d, "name", "title", "caption"),
    patient: () => ({ id: null, name: null }),
    noise: [],
  },
  {
    key: "clinic",
    path: "clinics/{clinicId}",
    area: "clinic",
    label: () => null,
    patient: () => ({ id: null, name: null }),
    noise: ["lastActivityAt", "lastSeenAt", "usage"],
    strict: true,
  },
  {
    key: "users",
    path: "users/{docId}",
    area: "profile",
    label: (d) => first(d, "name", "displayName", "email"),
    patient: () => ({ id: null, name: null }),
    noise: [],
    // A person's own profile document also holds their language, theme, screen preferences and
    // notification mutes: only these fields are history.
    only: ["name", "displayName", "phone", "phoneNumber", "photoURL", "email", "isSuperAdmin"],
    clinics: (d) => Object.keys((d && d.clinicRoles && typeof d.clinicRoles === "object" && d.clinicRoles) || {}).slice(0, 10),
    strict: true,
  },
  {
    key: "joinRequests",
    path: "join_requests/{docId}",
    area: "join_request",
    label: (d) => first(d, "name", "userName", "email"),
    patient: () => ({ id: null, name: null }),
    noise: [],
    clinics: (d) => (str(d && d.clinicId) ? [str(d.clinicId)] : []),
  },
];

const SETTINGS_NOT_WATCHED = new Set(["counters", "receipt_counter"]);

/** On settings-like documents, also drop anything that looks like a key, a signature or a session. */
const STRICT_SECRET = /key$|keys$|auth|bearer|signature|cookie|session|webhook|verify/i;

// =================================================================================================
// 3. Turning one event into a row, and merging rows.
// =================================================================================================

const MERGE_WINDOW_MS = 2 * 60 * 1000;
const MAX_EVENT_IDS = 30;
/** Our own server's identities. Their writes are recorded by part 1's routes, never here. */
const SERVER_AUTH_TYPES = new Set(["service_account", "system"]);

/**
 * Our own server's write. By the docs that is authType service_account (or system). A service
 * account's id is its email, so an id ending in gserviceaccount.com counts as the server too,
 * whatever type came with it: a duplicate of every server-route row is the worse mistake.
 */
function isServerWrite(authType, authId) {
  if (SERVER_AUTH_TYPES.has(String(authType || ""))) return true;
  return typeof authId === "string" && /gserviceaccount\.com$/i.test(authId.trim());
}

/** A value that must never be copied into history whole: file bytes, a data: URL, base64. */
function isBlob(value) {
  if (value && typeof value === "object") {
    if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) return true;
    if (value instanceof Uint8Array) return true;
    if (typeof value.toBase64 === "function" && typeof value.toUint8Array === "function") return true; // Firestore Bytes
    return false;
  }
  if (typeof value !== "string") return false;
  if (/^data:[^,]{0,100},/i.test(value)) return true;
  // Raw base64 has no spaces, and mixes digits with both cases; prose never looks like that.
  return value.length > 1000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value) && /\d/.test(value) && /[a-z]/.test(value) && /[A-Z]/.test(value);
}

/**
 * Plain copies for the builder: Firestore references and geo points as short text, blobs as
 * "(file)", the entry's noise and (when `strict`) key-like fields dropped, `only` applied.
 */
function cleanValue(value, strict, depth) {
  if (value === null || value === undefined) return value;
  if (isBlob(value)) return "(file)";
  if (typeof value !== "object") return value;
  if (value instanceof Date || isTimestampLike(value)) return value;
  if (typeof value.path === "string" && value.firestore) return value.path; // DocumentReference
  if (typeof value.latitude === "number" && typeof value.longitude === "number" && Object.keys(value).length <= 2) {
    return `${value.latitude},${value.longitude}`; // GeoPoint
  }
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.map((v) => cleanValue(v, strict, depth + 1));
  const out = {};
  for (const key of Object.keys(value)) {
    if (strict && STRICT_SECRET.test(key)) continue;
    out[key] = cleanValue(value[key], strict, depth + 1);
  }
  return out;
}

function prepare(entry, doc) {
  if (!doc) return null;
  const noise = new Set(entry.noise || []);
  const only = entry.only ? new Set(entry.only) : null;
  const out = {};
  for (const key of Object.keys(doc)) {
    if (noise.has(key)) continue;
    if (only && !only.has(key)) continue;
    if (entry.teeth && key === "teethData") continue;
    if (entry.strict && STRICT_SECRET.test(key)) continue;
    out[key] = cleanValue(doc[key], !!entry.strict, 0);
  }
  return out;
}

/** "Teeth: changed 16, 26": the chart's teeth whose entry differs, never the whole map. */
function teethChange(before, after) {
  const a = before && before.teethData && typeof before.teethData === "object" ? before.teethData : {};
  const b = after && after.teethData && typeof after.teethData === "object" ? after.teethData : {};
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]))
    .filter((k) => !same(plain(a[k]) ?? null, plain(b[k]) ?? null))
    .sort((x, y) => (Number(x) - Number(y)) || (x < y ? -1 : x > y ? 1 : 0));
  if (keys.length === 0) return null;
  return { field: "teeth", from: null, to: null, keys: keys.slice(0, MAX_KEYS) };
}

/** Fills `{clinicId}` and `{docId}` from a concrete document path, or null when it does not fit. */
function matchPath(pattern, path) {
  const p = pattern.split("/");
  const d = String(path || "").split("/");
  if (p.length !== d.length) return null;
  const params = {};
  for (let i = 0; i < p.length; i++) {
    const m = /^\{(\w+)\}$/.exec(p[i]);
    if (m) params[m[1]] = d[i];
    else if (p[i] !== d[i]) return null;
  }
  return params;
}

/** The deterministic id: one person, one record, one two-minute window. */
function rowIdFor(entryKey, docId, actorKey, timeMs) {
  const safe = (s, n) => String(s || "x").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, n);
  return `w_${safe(entryKey, 24)}_${safe(docId, 120)}_${safe(actorKey, 64)}_${Math.floor(timeMs / MERGE_WINDOW_MS)}`;
}

/**
 * The actor, from the profile of `authId` (as /api/history/event does): name from the profile,
 * role from clinicRoles[clinicId], "superadmin" for a platform superadmin (so visibleToCaller hides
 * the row from the clinic). A profile we cannot find is "an unknown person", never an error.
 */
function actorFrom(authId, profile, clinicId) {
  if (!profile) return { uid: authId || null, name: null, role: null, resolved: false };
  const isSuperAdmin = profile.isSuperAdmin === true || profile.isSuperAdmin === "true";
  const roles = profile.clinicRoles && typeof profile.clinicRoles === "object" ? profile.clinicRoles : {};
  const role = isSuperAdmin ? "superadmin" : typeof roles[clinicId] === "string" ? roles[clinicId] : null;
  const name = String(profile.name || profile.displayName || profile.email || "").trim() || null;
  return { uid: authId, name, role, resolved: true };
}

/**
 * One event -> the row it would write alone (before any merge), or null when there is nothing to
 * record (a no-op, or only noise changed).
 */
function buildWatchRow({ entry, params, before, after, clinicId, actor, authType, authId, eventId, timeMs }) {
  const action = before && after ? "update" : after ? "create" : "delete";
  const doc = after || before;
  const ctx = {
    action,
    // Clocking in or out: the person's own shift, opened or closed by them.
    selfPunch:
      entry.key === "attendance" &&
      !!actor.uid &&
      str(doc && doc.userId) === actor.uid &&
      (action === "create" || (action === "update" && !(before && before.checkOut) && !!(after && after.checkOut))),
  };
  const a = prepare(entry, before);
  const b = prepare(entry, after);
  const area = typeof entry.area === "function" ? entry.area(doc, ctx) : entry.area;
  const patient = entry.patient(doc, params);
  const row = buildHistoryRow({
    clinicId,
    kind: "change",
    action,
    area,
    collection: collectionOf(entry.path),
    docId: params.docId || params.clinicId || null,
    patientId: patient.id,
    patientName: patient.name,
    label: entry.label(doc, params, ctx),
    amount: entry.amount ? entry.amount(doc) : null,
    by: { uid: actor.uid, name: actor.name, role: actor.role },
    via: "client",
    source: "watcher",
    before: a,
    after: b,
    wholeDocs: true,
    device: null,
    now: new Date(timeMs),
  });
  if (entry.teeth) {
    const teeth = teethChange(before, after);
    if (teeth) {
      row.changesCut = row.changesCut || row.changes.length + 1 > MAX_CHANGES;
      row.changes = [teeth, ...row.changes].slice(0, MAX_CHANGES);
    }
  }
  if (action === "update" && row.changes.length === 0) return null;
  const t = {};
  for (const c of row.changes) t[c.field] = [timeMs, timeMs];
  row.watch = {
    authType: String(authType || "unknown"),
    ...(actor.resolved ? {} : { authId: authId ? String(authId).slice(0, 128) : null }),
    events: [String(eventId)],
    firstAt: timeMs,
    lastAt: timeMs,
    firstAction: action,
    lastAction: action,
    t,
  };
  return row;
}

function collectionOf(path) {
  const parts = path.split("/");
  return parts.length % 2 === 0 ? parts[parts.length - 2] : parts[0];
}

/**
 * Two rows for the same person, record and window -> one. Each change keeps the "from" of the
 * earliest event and the "to" of the latest; a field that ended where it started is dropped.
 * Returns { row, empty } — `empty` when nothing is left and it was neither a create nor a delete.
 */
function mergeRows(existing, incoming) {
  const ew = existing.watch || {};
  const iw = incoming.watch || {};
  const byField = new Map();
  const times = { ...(ew.t || {}) };
  for (const c of existing.changes || []) byField.set(c.field, { ...c });
  for (const c of incoming.changes || []) {
    const [inFrom, inTo] = (iw.t && iw.t[c.field]) || [iw.firstAt, iw.lastAt];
    const prev = byField.get(c.field);
    if (!prev) {
      byField.set(c.field, { ...c });
      times[c.field] = [inFrom, inTo];
      continue;
    }
    const [pFrom, pTo] = times[c.field] || [ew.firstAt, ew.lastAt];
    const next = { ...prev };
    if (prev.keys || c.keys) {
      next.from = null;
      next.to = null;
      next.keys = Array.from(new Set([...(prev.keys || []), ...(c.keys || [])])).slice(0, MAX_KEYS);
    } else {
      if (inFrom < pFrom) next.from = c.from;
      // A tie (the same millisecond) goes to the event that arrived last.
      if (inTo >= pTo) next.to = c.to;
      if (c.cut) next.cut = true;
    }
    times[c.field] = [Math.min(pFrom, inFrom), Math.max(pTo, inTo)];
    byField.set(c.field, next);
  }
  const changes = [];
  for (const [field, c] of byField) {
    if (!c.keys && same(c.from, c.to)) {
      delete times[field];
      continue;
    }
    if (c.cut === undefined) delete c.cut;
    changes.push(c);
  }
  changes.sort((x, y) => (x.field === "teeth" ? -1 : y.field === "teeth" ? 1 : x.field < y.field ? -1 : x.field > y.field ? 1 : 0));

  const incomingIsLater = (iw.lastAt ?? 0) >= (ew.lastAt ?? 0);
  const firstAction = (iw.firstAt ?? Infinity) < (ew.firstAt ?? Infinity) ? iw.firstAction : ew.firstAction;
  const lastAction = incomingIsLater ? iw.lastAction : ew.lastAction;
  const action = lastAction === "delete" ? "delete" : firstAction === "create" ? "create" : "update";
  const later = incomingIsLater ? incoming : existing;
  const earlier = incomingIsLater ? existing : incoming;
  const pick = (k) => (later[k] !== null && later[k] !== undefined ? later[k] : earlier[k] ?? null);

  const events = Array.from(new Set([...(ew.events || []), ...(iw.events || [])])).slice(-MAX_EVENT_IDS);
  const row = {
    ...existing,
    action,
    label: pick("label"),
    patientId: pick("patientId"),
    patientName: pick("patientName"),
    amount: pick("amount"),
    area: later.area || existing.area,
    byName: existing.byName !== "Unknown" ? existing.byName : incoming.byName,
    byRole: existing.byRole ?? incoming.byRole ?? null,
    changes: changes.slice(0, MAX_CHANGES),
    changesCut: !!(existing.changesCut || incoming.changesCut || changes.length > MAX_CHANGES),
    watch: {
      ...ew,
      events,
      firstAt: Math.min(ew.firstAt ?? Infinity, iw.firstAt ?? Infinity),
      lastAt: Math.max(ew.lastAt ?? 0, iw.lastAt ?? 0),
      firstAction,
      lastAction,
      t: times,
    },
  };
  const empty = row.changes.length === 0 && action === "update";
  return { row, empty };
}

/**
 * What the transaction does, given the row and the "nothing left" marker as they stand. Pure, so
 * the tests check it; historyWatch.js only carries out the steps.
 *   { outcome, ops: [{ op: "set" | "delete", target: "row" | "marker", data? }] }
 * Only ever the row and the marker of THIS rowId: nothing else can be named.
 */
function planMerge(rowData, markerData, decide) {
  const existing = rowData || markerData || null;
  const result = decide(existing);
  if (!result || result.skip) return { outcome: "repeat", ops: [] };
  if (result.empty) {
    // Everything changed back: the row goes, and the marker keeps the merge state (and the event
    // ids, so a repeat of an earlier event cannot bring the row back).
    const ops = [{ op: "set", target: "marker", data: result.empty }];
    if (rowData) ops.push({ op: "delete", target: "row" });
    return { outcome: "emptied", ops };
  }
  const ops = [{ op: "set", target: "row", data: result.write }];
  if (markerData) ops.push({ op: "delete", target: "marker" });
  return { outcome: existing ? "merged" : "written", ops };
}

/** Strips any `undefined` (Firestore refuses the whole write for one). */
function noUndefined(value) {
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : noUndefined(v)));
  if (value && typeof value === "object" && !(value instanceof Date) && !isTimestampLike(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = noUndefined(v);
    return out;
  }
  return value;
}

/**
 * The whole handler, database passed in:
 *   deps.readUser(uid)                      -> profile data or null      (may throw: caught)
 *   deps.readPatientName(clinicId, pid)     -> name or null              (may throw: caught)
 *   deps.mergeInto(clinicId, rowId, fn)     -> in a transaction, reads the row and its marker and
 *                                              carries out planMerge(row, marker, fn); fn returns
 *                                              { write: row } | { empty: row } | { skip: true }
 *   deps.log(message, extra)                -> reporting, never throws
 * Returns a short outcome string for tests and logs. NEVER throws.
 */
/** The shape of an id, never the id: "none" | "service-account-email" | "other-email" | "uid-like" | "other". */
function idKindOf(authId) {
  if (typeof authId !== "string" || !authId) return "none";
  const id = authId.trim();
  if (/gserviceaccount\.com$/i.test(id)) return "service-account-email";
  if (/^[^@\s]+@[^@\s]+$/.test(id)) return "other-email";
  if (/^[A-Za-z0-9]{20,40}$/.test(id)) return "uid-like";
  return "other";
}

/**
 * Observe mode: one log line, no personal data (no ids, names, emails, clinic or document ids,
 * field values). Never calls deps.mergeInto or deps.readPatientName; reads users/{authId} at most
 * once, and only when the id looks like a uid.
 */
async function observeWatchEvent(entry, event, deps) {
  const line = { key: entry && entry.key, authType: null, idKind: "none", idLen: 0, resolved: false, roleKind: null, server: false, op: null, wouldRecord: false };
  try {
    if (!event) return "observed";
    const authType = typeof event.authType === "string" ? event.authType : null;
    const authId = typeof event.authId === "string" && event.authId ? event.authId : null;
    line.authType = authType;
    line.idKind = idKindOf(authId);
    line.idLen = authId ? authId.length : 0;
    line.server = isServerWrite(authType, authId);
    const params = event.params || {};
    const beforeSnap = event.data && event.data.before;
    const afterSnap = event.data && event.data.after;
    const before = beforeSnap && beforeSnap.exists ? beforeSnap.data() || {} : null;
    const after = afterSnap && afterSnap.exists ? afterSnap.data() || {} : null;
    line.op = before && after ? "update" : after ? "create" : before ? "delete" : null;
    const clinicIds = entry.clinics
      ? Array.from(new Set([...(entry.clinics(after, params) || []), ...(entry.clinics(before, params) || [])])).slice(0, 10)
      : params.clinicId
        ? [params.clinicId]
        : [];

    let profile = null;
    if (line.idKind === "uid-like" && deps.readUser) {
      try {
        profile = await deps.readUser(authId);
      } catch {
        profile = null;
      }
    }
    line.resolved = !!profile;
    if (profile && clinicIds.length > 0) {
      const role = actorFrom(authId, profile, clinicIds[0]).role;
      line.roleKind = role === "superadmin" ? "superadmin" : role ? "member" : "not-member";
    }

    if (!line.server && line.op && clinicIds.length > 0 && !(entry.skipDoc && entry.skipDoc(params))) {
      const timeMs = Number.isFinite(Date.parse(event.time)) ? Date.parse(event.time) : Date.now();
      line.wouldRecord = clinicIds.some(
        (clinicId) =>
          !!buildWatchRow({ entry, params, before, after, clinicId, actor: actorFrom(authId, profile, clinicId), authType, authId, eventId: "observe", timeMs }),
      );
    }
  } catch {
    /* the line still goes out with what was learnt */
  }
  try {
    deps.observe && deps.observe(line);
  } catch {
    /* never */
  }
  return "observed";
}

async function handleWatchEvent(entry, event, deps, mode = WATCH_MODE) {
  // Observe mode returns HERE, before any path that can write: nothing below runs.
  if (mode !== "record") return observeWatchEvent(entry, event, deps);
  const log = (m, x) => {
    try {
      deps.log && deps.log(m, x);
    } catch {
      /* never */
    }
  };
  try {
    if (!event) return "no-event";
    const authType = event.authType;
    if (isServerWrite(authType, event.authId)) return "server";
    const params = event.params || {};
    if (entry.skipDoc && entry.skipDoc(params)) return "not-watched";
    const beforeSnap = event.data && event.data.before;
    const afterSnap = event.data && event.data.after;
    const before = beforeSnap && beforeSnap.exists ? beforeSnap.data() || {} : null;
    const after = afterSnap && afterSnap.exists ? afterSnap.data() || {} : null;
    if (!before && !after) return "nothing";
    const doc = after || before;
    const timeMs = Number.isFinite(Date.parse(event.time)) ? Date.parse(event.time) : Date.now();
    const eventId = String(event.id || `${params.docId || ""}_${timeMs}`);
    const authId = typeof event.authId === "string" && event.authId ? event.authId : null;

    const clinicIds = entry.clinics
      ? Array.from(new Set([...(entry.clinics(after, params) || []), ...(entry.clinics(before, params) || [])])).slice(0, 10)
      : params.clinicId
        ? [params.clinicId]
        : [];
    if (clinicIds.length === 0) return "no-clinic";

    let profile = null;
    if (authId) {
      try {
        profile = await deps.readUser(authId);
      } catch (error) {
        log("history watch: could not read the person", { error: String(error), authType });
      }
    }

    const outcomes = [];
    for (const clinicId of clinicIds) {
      const actor = actorFrom(authId, profile, clinicId);
      const row = buildWatchRow({ entry, params, before, after, clinicId, actor, authType, authId, eventId, timeMs });
      if (!row) {
        outcomes.push("noise");
        continue;
      }
      if (row.patientId && !row.patientName && deps.readPatientName) {
        try {
          const name = await deps.readPatientName(clinicId, row.patientId);
          if (name) row.patientName = cap(name, MAX_NAME);
        } catch (error) {
          log("history watch: could not read the patient", { error: String(error) });
        }
      }
      const actorKey = actor.uid || `anon-${authType || "unknown"}`;
      const rowId = rowIdFor(entry.key, params.docId || clinicId, actorKey, timeMs);
      try {
        const outcome = await deps.mergeInto(clinicId, rowId, (existing) => {
          if (!existing) return { write: noUndefined(row) };
          if ((existing.watch && existing.watch.events || []).includes(eventId)) return { skip: true };
          const merged = mergeRows(existing, row);
          return merged.empty ? { empty: noUndefined(merged.row) } : { write: noUndefined(merged.row) };
        });
        outcomes.push(outcome || "written");
      } catch (error) {
        log("history watch: could not write the row", { error: String(error), clinicId, key: entry.key });
        outcomes.push("error");
      }
    }
    return outcomes.join(",");
  } catch (error) {
    log("history watch: failed", { error: String(error), key: entry && entry.key });
    return "error";
  }
}

module.exports = {
  HISTORY_ROOT,
  HISTORY_ROWS,
  MAX_CHANGES,
  MAX_VALUE,
  MERGE_WINDOW_MS,
  NOISE_FIELDS,
  SETTINGS_NOT_WATCHED,
  WATCH_MODE,
  WATCH_TABLE,
  actorFrom,
  buildHistoryRow,
  buildWatchRow,
  cairoDay,
  handleWatchEvent,
  idKindOf,
  isSecretField,
  isServerWrite,
  ledgerArea,
  ledgerMoney,
  matchPath,
  mergeRows,
  neutralLabel,
  planMerge,
  rowIdFor,
  teethChange,
};
