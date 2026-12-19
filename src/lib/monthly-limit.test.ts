import { describe, expect, it } from "vitest";
import { monthStart, nextMonthStart, parseMonthlyLimit } from "./monthly-limit";

describe("parseMonthlyLimit", () => {
  it("takes a whole number of zero or more", () => {
    expect(parseMonthlyLimit("0", 100)).toBe(0);
    expect(parseMonthlyLimit("50", 100)).toBe(50);
    expect(parseMonthlyLimit(" 7 ", 100)).toBe(7);
  });

  it("falls back to the default for anything else, so a typo cannot lift the cap", () => {
    for (const bad of [undefined, "", "  ", "abc", "-1", "2.5", "1e9x", "NaN", "Infinity"]) {
      expect(parseMonthlyLimit(bad, 100)).toBe(100);
    }
  });
});

describe("monthStart", () => {
  it("is the first instant of the month in UTC", () => {
    expect(monthStart(new Date("2027-03-15T12:00:00Z")).toISOString()).toBe(
      "2027-03-01T00:00:00.000Z",
    );
    expect(monthStart(new Date("2027-03-31T23:59:59Z")).toISOString()).toBe(
      "2027-03-01T00:00:00.000Z",
    );
    expect(monthStart(new Date("2027-04-01T00:00:00Z")).toISOString()).toBe(
      "2027-04-01T00:00:00.000Z",
    );
  });
});

describe("nextMonthStart", () => {
  it("is the first instant of the following month, including across a year end", () => {
    expect(nextMonthStart(new Date("2027-03-15T12:00:00Z")).toISOString()).toBe(
      "2027-04-01T00:00:00.000Z",
    );
    expect(nextMonthStart(new Date("2027-12-31T23:59:59Z")).toISOString()).toBe(
      "2028-01-01T00:00:00.000Z",
    );
  });
});
