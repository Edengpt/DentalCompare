/**
 * Helpers for a cap on paid model calls per calendar month (UTC).
 *
 * Shared by the translation job and the patient's "explain my plan" button, so
 * both read their limit the same way and count the month the same way.
 */

/**
 * A limit from an environment value. Anything that is not a whole number of
 * zero or more falls back to the default, so a typo in the dashboard can never
 * turn the cap off by accident. `0` is valid and means "none allowed".
 */
export function parseMonthlyLimit(raw: string | undefined, fallback: number): number {
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** The first instant of the month `now` falls in, UTC. */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** The first instant of the month after the one `now` falls in, UTC. */
export function nextMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
