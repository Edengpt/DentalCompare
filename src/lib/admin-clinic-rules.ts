import { foundingPriceMinor } from "@/lib/founding";

/** Tiers an admin may put a clinic on. FEATURED is deliberately not here: it is not for sale. */
export const OVERRIDABLE_TIERS = ["FREE", "BASIC", "PRO"] as const;
export type OverridableTier = (typeof OVERRIDABLE_TIERS)[number];

export function isOverridableTier(value: unknown): value is OverridableTier {
  return typeof value === "string" && (OVERRIDABLE_TIERS as readonly string[]).includes(value);
}

/** The only trial extensions offered, so a typo cannot hand out a year. */
export const TRIAL_EXTENSION_DAYS = [14, 30] as const;
export type TrialExtensionDays = (typeof TRIAL_EXTENSION_DAYS)[number];

export function isTrialExtension(value: unknown): value is TrialExtensionDays {
  return value === 14 || value === 30;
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
