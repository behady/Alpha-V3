/** One counting window: when it began and how many were let through since. */
export type RateState = { start: number; count: number };

/** Count one more attempt. Pure, so the arithmetic is tested without a database. */
export function nextHit(
  prev: RateState | null,
  now: number,
  max: number,
  windowMs: number
): { allowed: boolean; state: RateState } {
  const live = prev && Number.isFinite(prev.start) && now - prev.start < windowMs ? prev : null;
  if (!live) return { allowed: true, state: { start: now, count: 1 } };
  if (live.count >= max) return { allowed: false, state: { start: live.start, count: live.count } };
  return { allowed: true, state: { start: live.start, count: live.count + 1 } };
}
