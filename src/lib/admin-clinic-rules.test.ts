import { describe, it, expect } from "vitest";
import {
  effectiveCap,
  extendedTrialEnd,
  foundingOff,
  foundingOn,
  isOverridableTier,
  adjustedTrialDays,
} from "./admin-clinic-rules";

describe("admin clinic rules", () => {
  it("never lets Featured be chosen as a plan", () => {
    expect(isOverridableTier("FEATURED")).toBe(false);
    expect(isOverridableTier("featured")).toBe(false);
    expect(isOverridableTier(undefined)).toBe(false);
    for (const t of ["FREE", "BASIC", "PRO"]) expect(isOverridableTier(t)).toBe(true);
  });

  it("keeps the free-day total between 0 and 360", () => {
    expect(adjustedTrialDays(100, 50)).toBe(150);
    expect(adjustedTrialDays(100, -100)).toBe(0);
    expect(adjustedTrialDays(100, 260)).toBe(360);
    expect(adjustedTrialDays(100, 261)).toBeNull();
    expect(adjustedTrialDays(100, -101)).toBeNull();
    expect(adjustedTrialDays(0, -1)).toBeNull();
  });

  it("rejects a zero, fractional or non-numeric change", () => {
    for (const d of [0, 1.5, NaN, Infinity, "10", null, undefined]) {
      expect(adjustedTrialDays(100, d)).toBeNull();
    }
  });

  it("extends from the later of now and the current end", () => {
    const now = new Date("2026-12-20T00:00:00Z");
    const future = new Date("2026-12-30T00:00:00Z");
    const past = new Date("2026-12-01T00:00:00Z");
    expect(extendedTrialEnd(now, future, 14).toISOString()).toBe("2027-01-13T00:00:00.000Z");
    expect(extendedTrialEnd(now, past, 14).toISOString()).toBe("2027-01-03T00:00:00.000Z");
    expect(extendedTrialEnd(now, null, 30).toISOString()).toBe("2027-01-19T00:00:00.000Z");
  });

  it("adds the bonus to a cap and leaves unlimited alone", () => {
    expect(effectiveCap(10, 5)).toBe(15);
    expect(effectiveCap(10, 0)).toBe(10);
    expect(effectiveCap(10, -3)).toBe(10);
    expect(effectiveCap(null, 5)).toBeNull();
  });

  it("founding on keeps the list price as the lock; off restores it", () => {
    const on = foundingOn(7900, "USD");
    expect(on.isFounding).toBe(true);
    expect(on.regularPriceMinor).toBe(7900);
    expect(on.priceMinor).toBeLessThan(7900);
    const off = foundingOff({ priceMinor: on.priceMinor, regularPriceMinor: on.regularPriceMinor });
    expect(off).toMatchObject({ isFounding: false, priceMinor: 7900, regularPriceMinor: null });
  });
});
