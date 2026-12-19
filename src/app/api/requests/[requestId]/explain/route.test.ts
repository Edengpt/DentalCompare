import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  userFind: vi.fn(),
  requestFind: vi.fn(),
  explain: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: h.auth }));
vi.mock("@/lib/db", () => ({
  db: { user: { findUnique: h.userFind }, request: { findUnique: h.requestFind } },
}));
vi.mock("@/server/treatment-explanation", () => ({ explainForPatient: h.explain }));
vi.mock("@/i18n/request-locale", () => ({ getRequestLocale: async () => "en" }));

import { POST } from "./route";

const call = (body?: unknown) =>
  POST(
    new Request("http://x", {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ requestId: "r1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.auth.mockResolvedValue({ userId: "clerk1" });
  h.userFind.mockResolvedValue({ id: "u1" });
  h.requestFind.mockResolvedValue({
    id: "r1",
    userId: "u1",
    status: "SENT",
    treatmentFileUrl: "https://blob/t.pdf",
  });
});

describe("POST /api/requests/[requestId]/explain", () => {
  it("rejects a visitor who is not signed in", async () => {
    h.auth.mockResolvedValue({ userId: null });
    expect((await call()).status).toBe(401);
    expect(h.explain).not.toHaveBeenCalled();
  });

  it("answers 404, and spends nothing, for someone else's request", async () => {
    h.requestFind.mockResolvedValue({
      id: "r1",
      userId: "other",
      status: "SENT",
      treatmentFileUrl: "x",
    });
    expect((await call()).status).toBe(404);
    expect(h.explain).not.toHaveBeenCalled();
  });

  it("returns the explanation, in the language the page sent", async () => {
    h.explain.mockResolvedValue({
      ok: true,
      cached: false,
      explanation: { treatments: [], questions: [], isReadable: true },
    });
    const res = await call({ locale: "he" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ treatments: [], questions: [], isReadable: true });
    expect(h.explain).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", language: "he" }),
    );
  });

  it("falls back to the visitor's language when the body names none, or a bad one", async () => {
    h.explain.mockResolvedValue({ ok: false, reason: "failed" });
    await call();
    expect(h.explain).toHaveBeenLastCalledWith(expect.objectContaining({ language: "en" }));
    await call({ locale: "xx" });
    expect(h.explain).toHaveBeenLastCalledWith(expect.objectContaining({ language: "en" }));
  });

  it.each([
    ["not_sent", 400],
    ["no_file", 400],
    ["unavailable", 503],
    ["unreadable_file", 400],
    ["too_long", 400],
    ["monthly_limit", 503],
    ["rate_limited", 429],
    ["busy", 409],
    ["failed", 500],
  ])("maps %s to %i with a message in the dictionary", async (reason, status) => {
    h.explain.mockResolvedValue({ ok: false, reason });
    const res = await call();
    expect(res.status).toBe(status);
    const body = (await res.json()) as { error: string };
    expect(typeof body.error).toBe("string");
    expect(body.error.length).toBeGreaterThan(5);
  });

  it("tells a rate-limited patient when to come back", async () => {
    h.explain.mockResolvedValue({ ok: false, reason: "rate_limited", retryAfterMs: 90_500 });
    expect((await call()).headers.get("retry-after")).toBe("91");
  });
});
