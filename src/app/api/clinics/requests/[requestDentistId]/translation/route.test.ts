import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getClinic: vi.fn(),
  getTranslation: vi.fn(),
  requestStart: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("@/server/clinic-account", () => ({ getClinicForCurrentUser: h.getClinic }));
vi.mock("@/server/treatment-translation", () => ({
  getTranslationForClinic: h.getTranslation,
  requestTranslationForClinic: h.requestStart,
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: h.rateLimit }));

import { GET, POST } from "./route";

const params = (requestDentistId: string) => ({ params: Promise.resolve({ requestDentistId }) });

beforeEach(() => {
  vi.clearAllMocks();
  h.getClinic.mockResolvedValue({ id: "clinic1" });
  h.rateLimit.mockResolvedValue({ allowed: true });
  process.env.ANTHROPIC_API_KEY = "test";
});

describe("GET translation", () => {
  it("404s when not signed in as a clinic", async () => {
    h.getClinic.mockResolvedValue(null);
    expect((await GET(new Request("http://x"), params("rd1"))).status).toBe(404);
    expect(h.getTranslation).not.toHaveBeenCalled();
  });

  it("404s for a request this clinic did not receive", async () => {
    h.getTranslation.mockResolvedValue(null);
    const res = await GET(new Request("http://x"), params("rd1"));
    expect(res.status).toBe(404);
    expect(h.getTranslation).toHaveBeenCalledWith("rd1", "clinic1");
  });

  it("returns the view with no-store", async () => {
    h.getTranslation.mockResolvedValue({ status: "PENDING", errorCode: null, plan: null });
    const res = await GET(new Request("http://x"), params("rd1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ status: "PENDING", errorCode: null, plan: null });
  });
});

describe("POST translate", () => {
  const press = () => POST(new Request("http://x", { method: "POST" }), params("rd1"));

  it("404s when not signed in as a clinic", async () => {
    h.getClinic.mockResolvedValue(null);
    expect((await press()).status).toBe(404);
    expect(h.requestStart).not.toHaveBeenCalled();
  });

  it("is rate limited per clinic, before anything is read", async () => {
    h.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 5000 });
    const res = await press();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("5");
    expect(h.requestStart).not.toHaveBeenCalled();
  });

  it("says unavailable, without touching anything, when no key is set", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = await press();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(h.requestStart).not.toHaveBeenCalled();
  });

  it("404s for another clinic's request", async () => {
    h.requestStart.mockResolvedValue({ ok: false, reason: "not_found" });
    expect((await press()).status).toBe(404);
  });

  it("starts a translation", async () => {
    h.requestStart.mockResolvedValue({ ok: true });
    const res = await press();
    expect(res.status).toBe(202);
    expect(h.requestStart).toHaveBeenCalledWith("rd1", "clinic1");
  });

  it.each([
    ["monthly_limit", 503],
    ["clinic_limit", 429],
    ["unavailable", 503],
    ["file_missing", 409],
  ])("answers %s with %i and the code, for the page to put into words", async (reason, status) => {
    h.requestStart.mockResolvedValue({ ok: false, reason });
    const res = await press();
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: reason });
  });
});
