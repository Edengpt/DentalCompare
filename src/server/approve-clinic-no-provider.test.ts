import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Approving a clinic must work while no payment provider is connected (before
 * Tranzila, or any other, is live). Nothing here is a real database or a real
 * mail service: the provider and mail environment is left empty on purpose.
 */
const { calls, dentistRow, mail, settingsRow } = vi.hoisted(() => ({
  settingsRow: { current: null as null | Record<string, unknown> },
  mail: { setup: vi.fn(async () => true), free: vi.fn(async () => true) },
  calls: { subUpdate: [] as unknown[], dentistUpdate: [] as unknown[] },
  dentistRow: {
    current: null as null | Record<string, unknown>,
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    dentist: {
      findUnique: vi.fn(async () => dentistRow.current),
      updateMany: vi.fn(async (a: unknown) => a),
      update: vi.fn(async (a: unknown) => {
        calls.dentistUpdate.push(a);
        return a;
      }),
    },
    clinicSubscription: {
      updateMany: vi.fn(async (a: unknown) => {
        calls.subUpdate.push(a);
        return a;
      }),
    },
    systemSetting: { findUnique: vi.fn(async () => settingsRow.current) },
    $transaction: vi.fn(async (ops: unknown[]) => Promise.all(ops)),
  },
}));
vi.mock("@/server/admin", () => ({
  requireAdmin: vi.fn(async () => ({ id: "u1", email: "admin@example.com" })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@vercel/blob", () => ({ del: vi.fn() }));
vi.mock("@/server/subscription-notifications", () => ({
  sendPaymentSetupEmail: mail.setup,
  sendFreeClinicLiveEmail: mail.free,
  sendDocumentsRejectedEmail: vi.fn(),
  sendClinicRejectedEmail: vi.fn(),
}));
vi.mock("@/i18n/request-locale", () => ({ getRequestLocale: vi.fn(async () => "en") }));

const PROVIDER_ENV = [
  "PAYPLUS_API_KEY",
  "PAYPLUS_SECRET_KEY",
  "PAYPLUS_PAYMENT_PAGE_UID",
  "PAYPLUS_WEBHOOK_SECRET",
  "TRANZILA_TERMINAL",
  "RESEND_API_KEY",
  "PAYPLUS_API_BASE",
  "PATIENT_LAUNCH_AT",
];
const saved: Record<string, string | undefined> = {};

function clinic(tier: "FREE" | "BASIC" | "PRO", provider: "PAYPLUS" | "STRIPE" = "PAYPLUS") {
  return {
    id: "d1",
    email: "clinic@example.com",
    contactName: "Dr Test",
    clinicName: "Test Clinic",
    locale: "en",
    subscription: { id: "s1", setupToken: "tok", status: "PENDING", trialDays: 30, tier, provider },
  };
}

beforeEach(() => {
  for (const k of PROVIDER_ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  calls.subUpdate.length = 0;
  calls.dentistUpdate.length = 0;
  settingsRow.current = null;
  mail.setup.mockClear();
  mail.free.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  for (const k of PROVIDER_ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

const DAY = 24 * 60 * 60 * 1000;
type Data = { status: string; trialEndsAt?: Date };
const subData = () => (calls.subUpdate[0] as { data: Data }).data;

describe("approveClinic with no payment provider connected", () => {
  it("approves a paid clinic into a 30-day trial without throwing", async () => {
    dentistRow.current = clinic("BASIC");
    const { approveClinic } = await import("./admin-actions");
    const before = Date.now();
    const res = await approveClinic("d1");
    expect(res).toEqual({ ok: true });
    expect(subData().status).toBe("TRIALING");
    const ends = new Date(subData().trialEndsAt!).getTime();
    expect(ends - before).toBeGreaterThanOrEqual(30 * DAY - 5000);
    expect(ends - before).toBeLessThanOrEqual(30 * DAY + 5000);
  });

  it("does not send the payment-setup email while no provider is connected", async () => {
    dentistRow.current = clinic("BASIC", "PAYPLUS");
    const { approveClinic } = await import("./admin-actions");
    expect(await approveClinic("d1")).toEqual({ ok: true });
    expect(mail.setup).not.toHaveBeenCalled();
    expect(mail.free).not.toHaveBeenCalled();
  });

  it("does not send it while billing is off, even with the provider configured", async () => {
    process.env.PAYPLUS_API_KEY = "k";
    process.env.PAYPLUS_SECRET_KEY = "s";
    process.env.PAYPLUS_PAYMENT_PAGE_UID = "uid";
    process.env.PAYPLUS_API_BASE = "https://restapidev.payplus.co.il/api/v1.0";
    dentistRow.current = clinic("BASIC", "PAYPLUS");
    const { approveClinic } = await import("./admin-actions");
    expect(await approveClinic("d1")).toEqual({ ok: true });
    expect(mail.setup).not.toHaveBeenCalled();
  });

  it("arms the trial instead of starting it while the site is in pre-launch mode", async () => {
    settingsRow.current = { preLaunchMode: true, billingLive: false, foundingCap: 50, foundingPaused: false };
    dentistRow.current = clinic("BASIC");
    const { approveClinic } = await import("./admin-actions");
    expect(await approveClinic("d1")).toEqual({ ok: true });
    expect(subData().status).toBe("TRIALING");
    expect(subData().trialEndsAt).toBeNull();
  });

  it("sends it once the clinic's provider is connected and billing is live", async () => {
    settingsRow.current = { preLaunchMode: false, billingLive: true, foundingCap: 50, foundingPaused: false };
    process.env.PAYPLUS_API_KEY = "k";
    process.env.PAYPLUS_SECRET_KEY = "s";
    process.env.PAYPLUS_PAYMENT_PAGE_UID = "uid";
    process.env.PAYPLUS_API_BASE = "https://restapidev.payplus.co.il/api/v1.0";
    dentistRow.current = clinic("BASIC", "PAYPLUS");
    const { approveClinic } = await import("./admin-actions");
    expect(await approveClinic("d1")).toEqual({ ok: true });
    expect(mail.setup).toHaveBeenCalledTimes(1);
  });

  it("approves a Pro clinic the same way", async () => {
    dentistRow.current = clinic("PRO");
    const { approveClinic } = await import("./admin-actions");
    expect(await approveClinic("d1")).toEqual({ ok: true });
    expect(subData().status).toBe("TRIALING");
  });

  it("approves a free clinic straight to ACTIVE", async () => {
    dentistRow.current = clinic("FREE");
    const { approveClinic } = await import("./admin-actions");
    expect(await approveClinic("d1")).toEqual({ ok: true });
    expect(subData()).toEqual({ status: "ACTIVE" });
  });

  it("starts the trial at the launch when the launch is still ahead", async () => {
    const launch = new Date(Date.now() + 40 * DAY);
    process.env.PATIENT_LAUNCH_AT = launch.toISOString();
    dentistRow.current = clinic("BASIC");
    const { approveClinic } = await import("./admin-actions");
    expect(await approveClinic("d1")).toEqual({ ok: true });
    expect(new Date(subData().trialEndsAt!).getTime()).toBe(launch.getTime() + 30 * DAY);
  });
});
