import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The agreed list prices, checked in the two places that write them to the
 * database: the seed (a fresh database) and the migration (an existing one).
 * They are read as text because both are run by tooling, not imported.
 */
const ROOT = process.cwd();
const seed = readFileSync(join(ROOT, "prisma/seed.ts"), "utf8");
const migration = readFileSync(
  join(ROOT, "prisma/migrations/20261220120000_founding_pricing_update/migration.sql"),
  "utf8",
);

// Basic and Pro, monthly price in minor units; a year is ten months.
const EXPECTED = [
  { provider: "STRIPE", tier: "BASIC", monthly: 7900 },
  { provider: "STRIPE", tier: "PRO", monthly: 12900 },
  { provider: "PAYPLUS", tier: "BASIC", monthly: 28900 },
  { provider: "PAYPLUS", tier: "PRO", monthly: 46900 },
] as const;

describe("seed prices", () => {
  it.each(EXPECTED)("$provider/$tier monthly, yearly = ten months, 100-day trial", (row) => {
    const line = seed
      .split("\n")
      .find((l) => l.includes(`provider: "${row.provider}", tier: "${row.tier}"`));
    expect(line, "seed row exists").toBeDefined();
    expect(line).toContain(`monthlyPriceMinor: ${row.monthly}`);
    expect(line).toContain(`yearlyPriceMinor: ${row.monthly * 10}`);
    expect(line).toContain("trialDays: 100");
  });

  it("gives every seeded row a 100-day trial", () => {
    const rows = seed.split("\n").filter((l) => /provider: "(PAYPLUS|STRIPE)", tier:/.test(l));
    expect(rows).toHaveLength(8);
    for (const r of rows) expect(r).toContain("trialDays: 100");
  });
});

describe("migration prices", () => {
  it.each(EXPECTED)("$provider/$tier monthly and yearly", (row) => {
    const re = new RegExp(
      `'${row.provider}'::"SubscriptionProvider", '${row.tier}'::"SubscriptionTier", ${row.monthly}, ${row.monthly * 10}`,
    );
    expect(migration).toMatch(re);
  });

  it("does not touch Featured or the trial length", () => {
    expect(migration).not.toContain("FEATURED");
    expect(migration).not.toContain("trialDays");
  });
});
