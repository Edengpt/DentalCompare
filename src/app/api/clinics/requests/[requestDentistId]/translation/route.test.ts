import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getClinic: vi.fn(),
  getTranslation: vi.fn(),
  requestRetry: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("@/server/clinic-account", () => ({ getClinicForCurrentUser: h.getClinic }));
vi.mock("@/server/treatment-translation", () => ({
  getTranslationForClinic: h.getTranslation,
  requestRetryForClinic: h.requestRetry,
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

describe("POST retry", () => {
  it("is rate limited per clinic", async () => {
    h.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 5000 });
    const res = await POST(new Request("http://x", { method: "POST" }), params("rd1"));
    expect(res.status).toBe(429);
    expect(h.requestRetry).not.toHaveBeenCalled();
  });

  it("404s for another clinic's request", async () => {
    h.requestRetry.mockResolvedValue(false);
    expect((await POST(new Request("http://x"), params("rd1"))).status).toBe(404);
  });

  it("accepts a retry", async () => {
    h.requestRetry.mockResolvedValue(true);
    expect((await POST(new Request("http://x"), params("rd1"))).status).toBe(202);
  });
});
