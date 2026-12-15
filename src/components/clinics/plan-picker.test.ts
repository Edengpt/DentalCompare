import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN, planField } from "./plan-picker";

describe("clinic plan choice", () => {
  it("starts on the free plan, so no clinic lands on a paid plan by default", () => {
    expect(DEFAULT_PLAN.tier).toBe("FREE");
    expect(planField(DEFAULT_PLAN)).toBe("FREE");
  });

  it("sends the billing period of a paid plan the clinic picked", () => {
    expect(planField({ tier: "BASIC", billing: "MONTHLY" })).toBe("MONTHLY");
    expect(planField({ tier: "PRO", billing: "YEARLY" })).toBe("YEARLY");
  });
});
