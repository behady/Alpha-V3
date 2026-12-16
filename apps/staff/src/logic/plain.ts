/**
 * Firestore values → something JSON can hold, and back to a moment in time.
 *
 * The last day list is kept on the phone for when there is no signal. A Firestore Timestamp does
 * not survive JSON (it comes back as a bare object with no methods), so it is stored as `{ __ms }`
 * and the app's readers of a time go through `msOf`, which accepts both the live and the saved form.
 * `seconds` rides along because the shared website readers (noteLines) understand that field.
 */

type TimestampLike = { toMillis: () => number };

function isTimestamp(v: unknown): v is TimestampLike {
  return !!v && typeof v === "object" && typeof (v as TimestampLike).toMillis === "function";
}

const stamp = (ms: number) => ({ __ms: ms, seconds: ms / 1000 });

export function toPlain(value: unknown): unknown {
  if (isTimestamp(value)) return stamp(value.toMillis());
  if (value instanceof Date) return stamp(value.getTime());
  if (Array.isArray(value)) return value.map(toPlain);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = toPlain(v);
    }
    return out;
  }
  return value;
}

/** Milliseconds of a Timestamp, a Date, a saved `{ __ms }`, a raw `{ seconds, nanoseconds }` or a number. */
export function msOf(value: unknown): number | null {
  let ms: unknown = null;
  if (typeof value === "number") ms = value;
  else if (isTimestamp(value)) ms = value.toMillis();
  else if (value instanceof Date) ms = value.getTime();
  else if (value && typeof value === "object") {
    const o = value as { __ms?: unknown; seconds?: unknown; nanoseconds?: unknown };
    if (typeof o.__ms === "number") ms = o.__ms;
    else if (typeof o.seconds === "number") ms = o.seconds * 1000 + (typeof o.nanoseconds === "number" ? Math.round(o.nanoseconds / 1e6) : 0);
  }
  return typeof ms === "number" && Number.isFinite(ms) ? ms : null;
}
