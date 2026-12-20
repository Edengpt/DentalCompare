import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import type { db as Db } from "@/lib/db";

const { deleteUser, blobDel } = vi.hoisted(() => ({
  deleteUser: vi.fn(async () => undefined),
  blobDel: vi.fn(async () => undefined),
}));
vi.mock("@clerk/nextjs/server", () => ({ clerkClient: async () => ({ users: { deleteUser } }) }));
vi.mock("@vercel/blob", () => ({ del: blobDel, list: vi.fn(async () => ({ blobs: [], hasMore: false })) }));
vi.mock("@/server/blob-sweep", () => ({ blobUrlsUnder: vi.fn(async () => []) }));
vi.mock("@/server/admin", () => ({
  requireAdmin: vi.fn(async () => ({ id: "u1", email: "admin@example.com" })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/i18n/request-locale", () => ({ getRequestLocale: vi.fn(async () => "en") }));

const hasDb = Boolean(process.env.DATABASE_URL);
let db: typeof Db;
let deletePatient: typeof import("@/server/patient-admin-actions").deletePatient;
const users: string[] = [];
const requests: string[] = [];

async function seed() {
  const sfx = randomUUID().slice(0, 8);
  const user = await db.user.create({
    data: { clerkUserId: `pd_${sfx}`, fullName: "Pat", email: `pd_${sfx}@example.com` },
  });
  users.push(user.id);
  const req = await db.request.create({
    data: {
      userId: user.id,
      treatmentFileUrl: `https://blob/t_${sfx}`,
      xrayFileUrl: `https://blob/x_${sfx}`,
      patientNotes: "my teeth hurt",
    },
  });
  requests.push(req.id);
  return { user, req };
}

describe.skipIf(!hasDb)("deletePatient (real DB)", () => {
  const T = 60_000;
  beforeAll(async () => {
    ({ db } = await import("@/lib/db"));
    ({ deletePatient } = await import("@/server/patient-admin-actions"));
  }, T);
  afterEach(async () => {
    for (const id of requests) await db.request.delete({ where: { id } }).catch(() => {});
    for (const id of users) await db.user.delete({ where: { id } }).catch(() => {});
    requests.length = 0;
    users.length = 0;
    vi.clearAllMocks();
  }, T);

  it("refuses when the typed email does not match, touching nothing", async () => {
    const { user } = await seed();
    expect((await deletePatient(user.id, "someone@else.com")).ok).toBe(false);
    expect(await db.user.findUnique({ where: { id: user.id } })).not.toBeNull();
    expect(deleteUser).not.toHaveBeenCalled();
    expect(blobDel).not.toHaveBeenCalled();
  }, T);

  it("removes files and sign-in account, deletes the patient, keeps a detached empty request", async () => {
    const { user, req } = await seed();
    const res = await deletePatient(user.id, user.email.toUpperCase());
    expect(res.ok).toBe(true);
    expect(deleteUser).toHaveBeenCalledWith(user.clerkUserId);
    expect(blobDel).toHaveBeenCalled();
    expect(await db.user.findUnique({ where: { id: user.id } })).toBeNull();
    const kept = await db.request.findUnique({ where: { id: req.id } });
    expect(kept?.userId).toBeNull();
    expect(kept?.patientNotes).toBeNull();
  }, T);

  it("stops before deleting the row when the sign-in account cannot be deleted", async () => {
    const { user } = await seed();
    deleteUser.mockRejectedValueOnce(new Error("clerk down"));
    expect((await deletePatient(user.id, user.email)).ok).toBe(false);
    expect(await db.user.findUnique({ where: { id: user.id } })).not.toBeNull();
  }, T);

  it("says so when the patient does not exist", async () => {
    expect((await deletePatient(randomUUID(), "x@y.z")).ok).toBe(false);
  }, T);
});
