/**
 * The clinic's history: one row for every change to a business record, every sign-in, export,
 * print and patient-file open. Spec: docs/superpowers/specs/2026-12-10-record-everything-design.md.
 *
 * This file is the PURE half, shared by the server and the browser: it builds a row and checks
 * what a browser may send. It imports nothing from Firebase. The writers live in
 * lib/server/history.ts; the browser sender in lib/historySignal.ts; the sentences in
 * lib/historyText.ts.
 *
 * WHERE ROWS LIVE: `clinic_history/{clinicId}/rows/{rowId}`, a ROOT collection. No rule in
 * firestore.rules matches it, so every browser is refused by default and only the Admin SDK writes
 * or reads it (tests/firestore.rules.test.mjs proves it). Nobody can edit or delete a row.
 *
 * THE RULES OF A ROW
 *   - Only the fields that changed, at most MAX_CHANGES of them.
 *   - A value longer than MAX_VALUE characters is cut, and the change says `cut: true`.
 *   - A big map or array (a teeth chart, an approval's lines) lists the keys that changed instead
 *     of carrying the whole thing twice.
 *   - Never a secret (a field whose name looks like a password, token or key, at any depth), and
 *     nothing at all from `clinic_secrets`.
 *   - Never `undefined`, anywhere: Firestore rejects the whole write for one.
 *   - `day` is the Cairo calendar day. A UTC day files an action at 1 a.m. under yesterday.
 */

export const HISTORY_ROOT = "clinic_history";
export const HISTORY_ROWS = "rows";

export const MAX_CHANGES = 40;
export const MAX_VALUE = 500;
const MAX_LABEL = 120;
const MAX_NAME = 80;
const MAX_KEYS = 40;

export type HistoryKind = "change" | "login" | "export" | "print" | "open";
export type HistorySource = "server" | "watcher" | "beacon";
export type HistoryValue = string | number | boolean | null;

export type HistoryChange = {
  field: string;
  from: HistoryValue;
  to: HistoryValue;
  /** Present (true) only when a value was cut at MAX_VALUE characters. */
  cut?: true;
  /** Present only for a big map/array: the keys (or indexes) whose value changed. */
  keys?: string[];
};

export type HistoryActor = { uid?: string | null; name?: string | null; role?: string | null };

export type HistoryInput = {
  clinicId: string;
  kind: HistoryKind;
  /** change: create | update | delete | restore | purge. Others: a short stable id. */
  action: string;
  /** Stable id of the kind of record: patient, payment, insurance_approval, permissions… */
  area: string;
  collection?: string | null;
  docId?: string | null;
  patientId?: string | null;
  patientName?: string | null;
  label?: string | null;
  /** The money the record is about (a payment's amount, a treatment's price), in EGP. */
  amount?: number | null;
  by: HistoryActor;
  /** The route or screen that did it, e.g. "insurance/claims:status". */
  via: string;
  source: HistorySource;
  /** Diffed field by field when given. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /**
   * Both `before` and `after` are whole documents (read back after the save), so a field missing
   * from `after` was removed. Without this, an update's `after` is taken to be only the patch.
   */
  wholeDocs?: boolean;
  /** Changes the route already knows; used instead of a before/after diff when given. */
  changes?: Array<{ field: string; from: unknown; to: unknown }>;
  device?: string | null;
  now?: Date;
};

export type HistoryRow = {
  clinicId: string;
  day: string;
  kind: HistoryKind;
  action: string;
  area: string;
  collection: string | null;
  docId: string | null;
  patientId: string | null;
  patientName: string | null;
  label: string | null;
  amount: number | null;
  byUid: string;
  byName: string;
  byRole: string | null;
  via: string;
  source: HistorySource;
  changes: HistoryChange[];
  /** True when more than MAX_CHANGES fields changed and the rest were left out. */
  changesCut: boolean;
  device: string | null;
};

/** The calendar day in Cairo, YYYY-MM-DD. */
export function cairoDay(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/**
 * The instant a Cairo calendar day starts, or null for a malformed day. Cairo is UTC+2 or UTC+3
 * (summer time), so both are tried and the one that lands exactly on midnight wins.
 */
export function cairoDayStart(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const utcMidnight = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  for (const hours of [2, 3]) {
    const at = new Date(utcMidnight - hours * 3600_000);
    if (cairoDay(at) === day && cairoDay(new Date(at.getTime() - 1)) !== day) return at;
  }
  return null;
}

/** The start of the Cairo day after `day`. */
export function cairoNextDayStart(day: string): Date | null {
  const start = cairoDayStart(day);
  if (!start) return null;
  const next = cairoDay(new Date(start.getTime() + 26 * 3600_000));
  return cairoDayStart(next);
}

/** Fields that change on every save and say nothing about what the person did. */
const NOISE_FIELDS = new Set([
  "updatedAt", "updated_at", "updatedBy", "updatedByUid", "updatedByName", "lastUpdated", "lastModified", "_at", "_by", "phoneKeys",
]);

/** A field name that could hold a secret. Matched at every depth; the value is never kept. */
const SECRET_FIELD = /pass(word|code)?$|password|token|secret|api_?key|private_?key|credential|^pin$|^otp$/i;

export function isSecretField(name: string): boolean {
  return SECRET_FIELD.test(name);
}

function oneLine(value: string, max: number): string {
  return value.replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

function cap(value: unknown, max: number): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = oneLine(String(value), max);
  return text ? text : null;
}

type Sentinel = { methodName: string; operand?: unknown; elements?: unknown[] };
function sentinelOf(value: unknown): Sentinel | null {
  if (!value || typeof value !== "object") return null;
  const name = (value as { methodName?: unknown }).methodName;
  return typeof name === "string" && name.startsWith("FieldValue.") ? (value as Sentinel) : null;
}

function isTimestampLike(value: unknown): value is { toDate: () => Date } {
  return !!value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function";
}

/**
 * A plain, comparable copy: timestamps as ISO strings, secrets removed, undefined dropped,
 * object keys sorted. Returns undefined only for a value that should not be recorded at all.
 */
function plain(value: unknown, depth = 0): unknown {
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
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (isSecretField(key)) continue;
      const v = plain((value as Record<string, unknown>)[key], depth + 1);
      if (v !== undefined) out[key] = v;
    }
    return out;
  }
  return null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A plain value as it is stored on a change: a scalar, cut at MAX_VALUE. */
function stored(value: unknown): { value: HistoryValue; cut: boolean } {
  if (value === undefined || value === null) return { value: null, cut: false };
  if (typeof value === "number" || typeof value === "boolean") return { value, cut: false };
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > MAX_VALUE ? { value: text.slice(0, MAX_VALUE), cut: true } : { value: text, cut: false };
}

function changedKeys(from: unknown, to: unknown): string[] {
  const a = (from && typeof from === "object" ? from : {}) as Record<string, unknown>;
  const b = (to && typeof to === "object" ? to : {}) as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
  if (Array.isArray(from) || Array.isArray(to)) keys.sort((x, y) => Number(x) - Number(y));
  else keys.sort();
  return keys.filter((k) => !same(a[k], b[k])).slice(0, MAX_KEYS);
}

/** One change entry, or null when the two values are the same. */
function changeOf(field: string, rawFrom: unknown, rawTo: unknown): HistoryChange | null {
  const from = plain(rawFrom);
  const to = plain(rawTo);
  if (same(from ?? null, to ?? null)) return null;
  const isBig = (v: unknown) => !!v && typeof v === "object" && JSON.stringify(v).length > MAX_VALUE;
  if (isBig(from) || isBig(to)) {
    return { field: field.slice(0, 100), from: null, to: null, keys: changedKeys(from, to) };
  }
  const f = stored(from);
  const t = stored(to);
  const change: HistoryChange = { field: field.slice(0, 100), from: f.value, to: t.value };
  if (f.cut || t.cut) change.cut = true;
  return change;
}

/**
 * Field by field. On an update, `after` is often only the patch that was written, so a field
 * absent from it was not touched — only its keys are compared. A create or delete compares all.
 */
function diff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  patchOnly: boolean
): HistoryChange[] {
  const a = before || {};
  const b = after || {};
  const fields = (patchOnly ? Object.keys(b) : Array.from(new Set([...Object.keys(a), ...Object.keys(b)]))).sort();
  const out: HistoryChange[] = [];
  for (const field of fields) {
    if (NOISE_FIELDS.has(field) || isSecretField(field)) continue;
    // A field the action never touched is absent from `after` on a partial update; only a field
    // present on the side that matters counts. Undefined on both sides is nothing.
    if (a[field] === undefined && b[field] === undefined) continue;
    const change = changeOf(field, a[field], b[field]);
    if (change) out.push(change);
  }
  return out;
}

export function buildHistoryRow(input: HistoryInput): HistoryRow {
  let changes: HistoryChange[] = [];
  if (input.collection !== "clinic_secrets") {
    if (input.changes) {
      changes = input.changes
        .filter((c) => c && typeof c.field === "string" && !isSecretField(c.field))
        .map((c) => changeOf(c.field, c.from, c.to))
        .filter((c): c is HistoryChange => c !== null);
    } else if (input.before !== undefined || input.after !== undefined) {
      const patchOnly = !input.wholeDocs && !!input.before && !!input.after && input.action !== "create" && input.action !== "delete";
      changes = diff(input.before, input.after, patchOnly);
    }
  }
  const changesCut = changes.length > MAX_CHANGES;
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
    byUid: cap(input.by.uid, 128) || "unknown",
    byName: cap(input.by.name, MAX_NAME) || "Unknown",
    byRole: cap(input.by.role, 40),
    via: oneLine(String(input.via || ""), 80) || "unknown",
    source: input.source,
    changes: changes.slice(0, MAX_CHANGES),
    changesCut,
    device: cap(input.device, 60),
  };
}

/** The history's area for a ledger row, by its type. */
export function ledgerArea(doc: Record<string, unknown> | null | undefined): string {
  switch (doc?.type) {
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

/** The money a ledger row is about: a treatment's price, an expense's cost, otherwise the cash it moved. */
export function ledgerMoney(doc: Record<string, unknown> | null | undefined): number | null {
  const d = doc || {};
  const candidates = d.type === "procedure" ? [d.cost, d.amount, d.paid] : [d.type === "expense" ? d.cost : d.paid, d.amount, d.cost];
  for (const c of candidates) {
    const n = Number(c ?? 0) || 0;
    if (n !== 0) return n;
  }
  return null;
}

/**
 * What names a record in a history sentence, in no language: a treatment's or drug's stored name,
 * an approval's number. Null when the sentence's own words (and the patient) say it all.
 */
export function neutralLabel(collection: string, doc: Record<string, unknown> | null | undefined): string | null {
  const d = doc || {};
  const s = (key: string) => (typeof d[key] === "string" && (d[key] as string).trim() ? (d[key] as string).trim() : null);
  switch (collection) {
    case "insurance_claims":
      return s("approvalNumber");
    case "clinical_notes":
      return s("procedure");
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

/** The history's area for a document in one of the clinic's collections. */
export function areaForCollection(collection: string, doc?: Record<string, unknown> | null): string {
  switch (collection) {
    case "patients":
      return "patient";
    case "appointments":
      return "appointment";
    case "ledger":
      return ledgerArea(doc);
    case "prescriptions":
      return "prescription";
    case "treatment_plans":
      return "treatment_plan";
    case "xray_reports":
      return "xray_report";
    case "patient_media":
      return "photo";
    case "diagnosis_chats":
      return "diagnosis";
    case "ortho_cases":
    case "ortho_sessions":
    case "ortho_ai_reports":
      return "ortho";
    case "services":
      return "price";
    case "leads":
      return "lead";
    case "attendance":
      return "attendance";
    case "clinical_notes":
      return "treatment";
    case "insurance_claims":
      return "insurance_approval";
    case "lab_cases":
    case "lab_orders":
    case "lab_payments":
      return "lab";
    case "expenses":
      return "expense";
    case "staff":
      return "staff";
    case "call_reminders":
      return "call_reminder";
    default:
      return "record";
  }
}

/** The patient a document belongs to: the patient file itself, or its `patientId`. */
export function patientOfDoc(collection: string, documentId: string, doc: Record<string, unknown> | null | undefined): { id: string | null; name: string | null } {
  const d = doc || {};
  if (collection === "patients") return { id: documentId, name: typeof d.name === "string" ? d.name : null };
  return {
    id: typeof d.patientId === "string" && d.patientId ? d.patientId : null,
    name: typeof d.patientName === "string" && d.patientName ? d.patientName : null,
  };
}

// --- Deterministic ids -----------------------------------------------------------------------------

const OPEN_BUCKET_MS = 10 * 60 * 1000;

/** One patient-file open per person per patient per ten minutes: a refresh does not write twice. */
export function openRowId(uid: string, patientId: string, at: Date = new Date()): string {
  return `open_${uid}_${patientId}_${Math.floor(at.getTime() / OPEN_BUCKET_MS)}`;
}

/** One "opened the app" per person per Cairo day (rows are already per clinic). */
export function appOpenRowId(uid: string, day: string): string {
  return `app_open_${uid}_${day}`;
}

// --- What a browser may send to /api/history/event -------------------------------------------------

export type HistoryEvent = {
  clinicId: string;
  kind: Exclude<HistoryKind, "change">;
  action: string;
  patientId: string | null;
  label: string | null;
};

const EVENT_KINDS = new Set(["login", "export", "print", "open"]);
const LOGIN_ACTIONS = new Set(["sign_in", "app_open"]);
const ACTION_ID = /^[a-z][a-z0-9_]{0,47}$/;
const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Only kind, action, patient and label are taken from a browser. Who sent it, their name and
 * their role come from the token and the user's profile on the server, never from the body.
 * A browser may never send a `change`: changes are written by the server that made them.
 */
export function validateHistoryEvent(body: unknown): { ok: true; value: HistoryEvent } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "no body" };
  const b = body as Record<string, unknown>;
  const clinicId = typeof b.clinicId === "string" ? b.clinicId.trim() : "";
  if (!clinicId || !DOC_ID.test(clinicId)) return { ok: false, error: "clinicId" };
  const kind = typeof b.kind === "string" ? b.kind : "";
  if (!EVENT_KINDS.has(kind)) return { ok: false, error: "kind" };
  const action = typeof b.action === "string" ? b.action : "";
  if (!ACTION_ID.test(action)) return { ok: false, error: "action" };
  if (kind === "login" && !LOGIN_ACTIONS.has(action)) return { ok: false, error: "action" };
  let patientId: string | null = null;
  if (b.patientId !== undefined && b.patientId !== null && b.patientId !== "") {
    if (typeof b.patientId !== "string" || !DOC_ID.test(b.patientId)) return { ok: false, error: "patientId" };
    patientId = b.patientId;
  }
  if (kind === "open" && !patientId) return { ok: false, error: "patientId" };
  const label = typeof b.label === "string" ? oneLine(b.label, MAX_LABEL) || null : null;
  return { ok: true, value: { clinicId, kind: kind as HistoryEvent["kind"], action, patientId, label } };
}

// --- Device -------------------------------------------------------------------------------------

/** "Chrome on Windows" from a user agent; null when there is nothing to go on. */
export function deviceLabel(userAgent: string | null | undefined): string | null {
  const ua = String(userAgent || "");
  if (!ua) return null;
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /Linux/.test(ua)
              ? "Linux"
              : "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /SamsungBrowser/.test(ua)
      ? "Samsung Internet"
      : /OPR\//.test(ua)
        ? "Opera"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "";
  if (!os && !browser) return null;
  if (!browser) return os;
  if (!os) return browser;
  return `${browser} on ${os}`;
}

/**
 * Whether a history row is shown to the person reading. Rows a platform superadmin wrote while
 * working inside a clinic stay recorded, but only another superadmin sees them (owner's ruling,
 * 2026-12-10). Pure, so the History screen's route and the Sara tool share one rule.
 */
export function visibleToCaller(row: { byRole?: unknown }, callerIsSuperAdmin: boolean): boolean {
  return callerIsSuperAdmin || row.byRole !== "superadmin";
}
