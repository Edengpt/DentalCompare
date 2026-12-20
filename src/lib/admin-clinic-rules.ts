import { foundingPriceMinor } from "@/lib/founding";

/** Tiers an admin may put a clinic on. FEATURED is deliberately not here: it is not for sale. */
export const OVERRIDABLE_TIERS = ["FREE", "BASIC", "PRO"] as const;
export type OverridableTier = (typeof OVERRIDABLE_TIERS)[number];

export function isOverridableTier(value: unknown): value is OverridableTier {
  return typeof value === "string" && (OVERRIDABLE_TIERS as readonly string[]).includes(value);
}

/** A clinic's whole free period may be anything from none to a year (less five days). */
export const MIN_TRIAL_DAYS = 0;
export const MAX_TRIAL_DAYS = 360;

/**
 * The new total after adding (positive) or removing (negative) days, or null
 * when the change is not a whole number of days or would leave the total
 * outside 0-360. Zero is not a change.
 */
export function adjustedTrialDays(current: number, delta: unknown): number | null {
  if (typeof delta !== "number" || !Number.isInteger(delta) || delta === 0) return null;
  if (!Number.isInteger(current)) return null;
  const next = current + delta;
  return next >= MIN_TRIAL_DAYS && next <= MAX_TRIAL_DAYS ? next : null;
}

/** One-off requests added by "+5 bonus". */
export const BONUS_REQUESTS = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The new trial end: `days` after the later of now and the current end. A trial
 * that has already lapsed is extended from today, not from a date in the past,
 * so "+14 days" always means two more weeks.
 */
export function extendedTrialEnd(now: Date, currentEnd: Date | null, days: number): Date {
  const from = currentEnd && currentEnd.getTime() > now.getTime() ? currentEnd : now;
  return new Date(from.getTime() + days * DAY_MS);
}

/** Requests a clinic may receive this month: its plan's cap plus any one-off bonus. Null cap means unlimited. */
export function effectiveCap(cap: number | null, bonus: number): number | null {
  return cap === null ? null : cap + Math.max(0, bonus);
}

/**
 * Prices for turning the founding offer ON for a subscription: the list price
 * is kept as the lock, and the clinic pays the discounted price until the
 * founding year ends.
 */
export function foundingOn(listPriceMinor: number, currency: string) {
  return {
    isFounding: true,
    regularPriceMinor: listPriceMinor,
    priceMinor: foundingPriceMinor(listPriceMinor, currency),
    foundingEndsAt: null,
  };
}

/** Turning it OFF returns the clinic to the price it would have paid anyway. */
export function foundingOff(sub: { priceMinor: number; regularPriceMinor: number | null }) {
  return {
    isFounding: false,
    priceMinor: sub.regularPriceMinor ?? sub.priceMinor,
    regularPriceMinor: null,
    foundingEndsAt: null,
    foundingNoticeSentAt: null,
  };
}
