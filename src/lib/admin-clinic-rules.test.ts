import { describe, it, expect } from "vitest";
import {
  effectiveCap,
  extendedTrialEnd,
  foundingOff,
  foundingOn,
  isOverridableTier,
  isTrialExtension,
} from "./admin-clinic-rules";

describe("admin clinic rules", () => {
  it("never lets Featured be chosen as a plan", () => {
    expect(isOverridableTier("FEATURED")).toBe(false);
    expect(isOverridableTier("featured")).toBe(false);
    expect(isOverridableTier(undefined)).toBe(false);
    for (const t of ["FREE", "BASIC", "PRO"]) expect(isOverridableTier(t)).toBe(true);
  });

  it("accepts only +14 and +30 trial days", () => {
    expect(isTrialExtension(14)).toBe(true);
    expect(isTrialExtension(30)).toBe(true);
    for (const n of [0, 1, 15, 365, -14, "14", null]) expect(isTrialExtension(n)).toBe(false);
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
