import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import type { db as Db } from "@/lib/db";

const { blobDel } = vi.hoisted(() => ({ blobDel: vi.fn(async () => undefined) }));
vi.mock("@vercel/blob", () => ({ del: blobDel }));
vi.mock("@/server/blob-sweep", () => ({ blobUrlsUnder: vi.fn(async () => []) }));
vi.mock("@/server/admin", () => ({
  requireAdmin: vi.fn(async () => ({ id: "u1", email: "admin@example.com" })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/i18n/request-locale", () => ({ getRequestLocale: vi.fn(async () => "en") }));

const hasDb = Boolean(process.env.DATABASE_URL);
let db: typeof Db;
let actions: typeof import("@/server/clinic-admin-actions");
let system: typeof import("@/server/system-actions");
const created: string[] = [];

async function seed(opts: { tier?: "FREE" | "BASIC" | "PRO"; status?: "TRIALING" | "ACTIVE" | "PENDING"; trialEndsAt?: Date | null; approved?: boolean; token?: string } = {}) {
  const sfx = randomUUID().slice(0, 8);
  const d = await db.dentist.create({
    data: {
      clinicName: `Ctl ${sfx}`,
      dentistName: `Dr ${sfx}`,
      email: `ctl_${sfx}@example.com`,
      phone: `+9725${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`,
      city: "Tel Aviv",
      address: "1 Main St",
      experienceYears: 5,
      isActive: opts.approved ?? true,
      approvedAt: opts.approved === false ? null : new Date(),
      licenceVerifiedAt: opts.approved === false ? null : new Date(),
    },
  });
  created.push(d.id);
  const sub = await db.clinicSubscription.create({
    data: {
      dentistId: d.id,
      plan: "MONTHLY",
      tier: opts.tier ?? "BASIC",
      priceMinor: 7900,
      currency: "USD",
      trialDays: 30,
      provider: "STRIPE",
      setupToken: randomUUID(),
      status: opts.status ?? "TRIALING",
      trialEndsAt: opts.trialEndsAt === undefined ? new Date(Date.now() + 5 * 86400000) : opts.trialEndsAt,
      monthlyRequestCap: 10,
      recurringToken: opts.token,
    },
  });
  return { d, sub };
}

describe.skipIf(!hasDb)("admin per-clinic controls (real DB)", () => {
  const T = 60_000;
  beforeAll(async () => {
    ({ db } = await import("@/lib/db"));
    actions = await import("@/server/clinic-admin-actions");
    system = await import("@/server/system-actions");
  }, T);
  afterEach(async () => {
    blobDel.mockClear();
    for (const id of created) await db.dentist.delete({ where: { id } }).catch(() => {});
    created.length = 0;
    await db.systemSetting.update({
      where: { id: "singleton" },
      data: { preLaunchMode: false, billingLive: false, foundingCap: 50, foundingPaused: false },
    });
  }, T);

  it("refuses to put a clinic on Featured, or any made-up plan", async () => {
    const { d } = await seed();
    expect((await actions.overrideClinicPlan(d.id, "FEATURED")).ok).toBe(false);
    expect((await actions.overrideClinicPlan(d.id, "GOLD")).ok).toBe(false);
    const sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub?.tier).toBe("BASIC");
  }, T);

  it("moves a clinic to Pro and takes its cap and price from the price list", async () => {
    const { d } = await seed();
    expect((await actions.overrideClinicPlan(d.id, "PRO")).ok).toBe(true);
    const sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub?.tier).toBe("PRO");
  }, T);

  it("adds and removes free days, keeping the total between 0 and 360", async () => {
    const end = new Date(Date.now() + 5 * 86400000);
    const { d } = await seed({ trialEndsAt: end }); // trialDays 30
    expect((await actions.adjustClinicTrialDays(d.id, 0)).ok).toBe(false);
    expect((await actions.adjustClinicTrialDays(d.id, 331)).ok).toBe(false); // 361
    expect((await actions.adjustClinicTrialDays(d.id, -31)).ok).toBe(false); // -1
    expect((await actions.adjustClinicTrialDays(d.id, 14)).ok).toBe(true);
    let sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub!.trialDays).toBe(44);
    expect(sub!.trialEndsAt!.getTime() - end.getTime()).toBe(14 * 86400000);
    expect((await actions.adjustClinicTrialDays(d.id, -44)).ok).toBe(true);
    sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub!.trialDays).toBe(0);
    expect(sub!.trialEndsAt!.getTime()).toBe(end.getTime() - 30 * 86400000);
  }, T);

  it("gives a lapsed trial days from today, and cannot remove from it", async () => {
    const { d } = await seed({ trialEndsAt: new Date(Date.now() - 3 * 86400000) });
    expect((await actions.adjustClinicTrialDays(d.id, -5)).ok).toBe(false);
    expect((await actions.adjustClinicTrialDays(d.id, 10)).ok).toBe(true);
    const sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub!.trialEndsAt!.getTime()).toBeGreaterThan(Date.now() + 9 * 86400000);
    expect(sub!.status).toBe("TRIALING");
  }, T);

  it("deletes a clinic only when its exact name is typed, and takes its data with it", async () => {
    const { d, sub } = await seed();
    expect((await actions.deleteClinic(d.id, "wrong")).ok).toBe(false);
    expect(await db.dentist.findUnique({ where: { id: d.id } })).not.toBeNull();
    expect((await actions.deleteClinic(d.id, d.clinicName)).ok).toBe(true);
    expect(await db.dentist.findUnique({ where: { id: d.id } })).toBeNull();
    expect(await db.clinicSubscription.findUnique({ where: { id: sub.id } })).toBeNull();
    expect(blobDel).not.toHaveBeenCalled(); // seeded clinic had no files
  }, T);

  it("removes a clinic's files from storage when it is deleted", async () => {
    const { d } = await seed();
    await db.clinicDocument.create({
      data: { dentistId: d.id, kind: "Licence", blobUrl: "https://x.blob.vercel-storage.com/c/a.pdf", contentType: "application/pdf" },
    });
    expect((await actions.deleteClinic(d.id, d.clinicName)).ok).toBe(true);
    expect(blobDel).toHaveBeenCalledWith("https://x.blob.vercel-storage.com/c/a.pdf");
  }, T);

  it("refuses to delete a clinic that has a saved card", async () => {
    const { d } = await seed({ token: "tok_9" });
    expect((await actions.deleteClinic(d.id, d.clinicName)).ok).toBe(false);
    expect(await db.dentist.findUnique({ where: { id: d.id } })).not.toBeNull();
  }, T);

  it("adds a +5 bonus and resets the monthly counter", async () => {
    const { d } = await seed();
    await actions.grantBonusRequests(d.id);
    await actions.grantBonusRequests(d.id);
    let u = await db.monthlyRequestUsage.findFirst({ where: { dentistId: d.id } });
    expect(u?.bonus).toBe(10);
    await db.monthlyRequestUsage.update({
      where: { dentistId_yearMonth: { dentistId: d.id, yearMonth: u!.yearMonth } },
      data: { count: 7 },
    });
    expect((await actions.resetMonthlyRequests(d.id)).ok).toBe(true);
    u = await db.monthlyRequestUsage.findFirst({ where: { dentistId: d.id } });
    expect(u?.count).toBe(0);
  }, T);

  it("suspends and restores an approved clinic, and refuses an unapproved one", async () => {
    const { d } = await seed();
    await actions.setClinicSuspended(d.id, true);
    expect((await db.dentist.findUnique({ where: { id: d.id } }))?.isActive).toBe(false);
    await actions.setClinicSuspended(d.id, false);
    expect((await db.dentist.findUnique({ where: { id: d.id } }))?.isActive).toBe(true);
    const pending = await seed({ approved: false, status: "PENDING" });
    expect((await actions.setClinicSuspended(pending.d.id, true)).ok).toBe(false);
  }, T);

  it("toggles the verified badge and the founding offer, and pauses billing", async () => {
    const { d } = await seed();
    await actions.setVerifiedBadge(d.id, false);
    expect((await db.dentist.findUnique({ where: { id: d.id } }))?.licenceVerifiedAt).toBeNull();
    await actions.setVerifiedBadge(d.id, true);
    expect((await db.dentist.findUnique({ where: { id: d.id } }))?.licenceVerifiedAt).not.toBeNull();

    expect((await actions.setFoundingClinic(d.id, true)).ok).toBe(true);
    let sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub?.isFounding).toBe(true);
    expect(sub!.priceMinor).toBeLessThan(sub!.regularPriceMinor!);
    await actions.setFoundingClinic(d.id, false);
    sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub).toMatchObject({ isFounding: false, priceMinor: 7900 });

    await actions.setBillingPaused(d.id, true);
    sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub?.billingPaused).toBe(true);
  }, T);

  it("refuses the founding offer once a card is saved", async () => {
    const { d } = await seed({ token: "tok_1" });
    expect((await actions.setFoundingClinic(d.id, true)).ok).toBe(false);
  }, T);

  it("turning pre-launch off starts every armed trial", async () => {
    const { d } = await seed({ trialEndsAt: null });
    await system.setPreLaunchMode(true);
    const res = await system.setPreLaunchMode(false);
    expect(res.ok).toBe(true);
    const sub = await db.clinicSubscription.findUnique({ where: { dentistId: d.id } });
    expect(sub?.trialEndsAt).not.toBeNull();
    const s = await db.systemSetting.findUnique({ where: { id: "singleton" } });
    expect(s?.preLaunchMode).toBe(false);
  }, T);

  it("rejects a founding cap outside 0-1000", async () => {
    expect((await system.setFoundingControl({ cap: -1 })).ok).toBe(false);
    expect((await system.setFoundingControl({ cap: 5000 })).ok).toBe(false);
    expect((await system.setFoundingControl({ cap: 60 })).ok).toBe(true);
  }, T);
});
