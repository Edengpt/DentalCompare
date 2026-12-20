import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import type { db as Db } from "@/lib/db";
import type { startPayment as StartPaymentFn } from "@/server/billing-actions";

vi.mock("@/lib/payplus", async (orig) => {
  const actual = await orig<typeof import("@/lib/payplus")>();
  return {
    ...actual,
    isPayPlusConfigured: () => true,
    createSubscriptionPaymentPage: vi.fn(async () => ({
      url: "https://payments.payplus.co.il/test-page",
      pageRequestUid: "test-page-request-uid",
    })),
  };
});

const hasDb = Boolean(process.env.DATABASE_URL);
let db: typeof Db;
let startPayment: typeof StartPaymentFn;
const created = { dentistIds: [] as string[] };

async function seedPendingSubscription(
  provider: "PAYPLUS" | "STRIPE",
  overrides: {
    status?: "PENDING" | "TRIALING" | "ACTIVE";
    recurringToken?: string | null;
    free?: boolean;
  } = {},
) {
  const sfx = randomUUID().slice(0, 8);
  const dentist = await db.dentist.create({
    data: {
      clinicName: `Clinic ${sfx}`,
      dentistName: `Dr ${sfx}`,
      email: `bill_${sfx}@example.com`,
      phone: `+9725${Math.floor(Math.random() * 1e8)
        .toString()
        .padStart(8, "0")}`,
      city: "Tel Aviv",
      address: "1 Main St",
      experienceYears: 5,
    },
  });
  created.dentistIds.push(dentist.id);
  const setupToken = randomUUID();
  await db.clinicSubscription.create({
    data: {
      dentistId: dentist.id,
      plan: "MONTHLY",
      priceMinor: provider === "PAYPLUS" ? 29900 : 7900,
      currency: provider === "PAYPLUS" ? "ILS" : "USD",
      trialDays: 60,
      provider,
      setupToken,
      status: overrides.status ?? "PENDING",
      recurringToken: overrides.recurringToken,
      ...(overrides.free ? { tier: "FREE" as const, priceMinor: 0 } : {}),
    },
  });
  return setupToken;
}

describe.skipIf(!hasDb)("startPayment provider branching", () => {
  const DB_TIMEOUT = 60_000;

  beforeAll(async () => {
    ({ db } = await import("@/lib/db"));
    ({ startPayment } = await import("@/server/billing-actions"));
    // Billing is off until an admin switches it on; these tests are about what
    // happens once it is.
    await db.systemSetting.upsert({
      where: { id: "singleton" },
      create: { id: "singleton", billingLive: true },
      update: { billingLive: true },
    });
  }, DB_TIMEOUT);

  afterAll(async () => {
    await db.systemSetting.update({ where: { id: "singleton" }, data: { billingLive: false } });
  }, DB_TIMEOUT);

  afterEach(async () => {
    for (const id of created.dentistIds) await db.dentist.delete({ where: { id } }).catch(() => {});
    created.dentistIds = [];
    vi.clearAllMocks();
  }, DB_TIMEOUT);

  it("never opens a payment page for the free tier", async () => {
    const { createSubscriptionPaymentPage } = await import("@/lib/payplus");
    const setupToken = await seedPendingSubscription("PAYPLUS", { status: "ACTIVE", free: true });
    const result = await startPayment(setupToken);
    expect(result.ok).toBe(false);
    expect(createSubscriptionPaymentPage).not.toHaveBeenCalled();
  });

  it("returns the soft not-configured error for an international (USD) subscription: no processor is connected yet", async () => {
    const { createSubscriptionPaymentPage } = await import("@/lib/payplus");
    const setupToken = await seedPendingSubscription("STRIPE");
    const result = await startPayment(setupToken);
    expect(result.ok).toBe(false);
    expect(createSubscriptionPaymentPage).not.toHaveBeenCalled();
  });

  it("routes a PAYPLUS subscription to createSubscriptionPaymentPage and persists pageRequestUid", async () => {
    const setupToken = await seedPendingSubscription("PAYPLUS");
    const result = await startPayment(setupToken);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.url).toBe("https://payments.payplus.co.il/test-page");

    const sub = await db.clinicSubscription.findUnique({ where: { setupToken } });
    expect(sub?.pageRequestUid).toBe("test-page-request-uid");
  });

  // Regression (fix wave 2): an ACTIVE PayPlus row can have a null
  // recurringToken — the return page's own fallback-activation path never
  // receives one, and an admin-created complimentary subscription is created
  // this way directly (see src/server/admin-actions.ts). hasCompletedPaymentSetup
  // alone would say "not set up" here and let the clinic be charged again;
  // status === "ACTIVE" alone must still be sufficient to refuse re-payment.
  it("refuses a PAYPLUS subscription that is ACTIVE with no recurringToken (complimentary/fallback-activated)", async () => {
    const setupToken = await seedPendingSubscription("PAYPLUS", {
      status: "ACTIVE",
      recurringToken: null,
    });
    const result = await startPayment(setupToken);
    expect(result.ok).toBe(false);
  });
});
