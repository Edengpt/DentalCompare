import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  userFind: vi.fn(),
  requestFind: vi.fn(),
  translate: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: h.auth }));
vi.mock("@/lib/db", () => ({
  db: { user: { findUnique: h.userFind }, request: { findUnique: h.requestFind } },
}));
vi.mock("@/server/quote-translation", () => ({ translateQuotesForPatient: h.translate }));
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
  h.requestFind.mockResolvedValue({ userId: "u1", status: "SENT" });
});

describe("POST /api/requests/[requestId]/translate-quotes", () => {
  it("rejects a visitor who is not signed in", async () => {
    h.auth.mockResolvedValue({ userId: null });
    expect((await call()).status).toBe(401);
    expect(h.translate).not.toHaveBeenCalled();
  });

  it("answers 404, and spends nothing, for someone else's request", async () => {
    h.requestFind.mockResolvedValue({ userId: "other", status: "SENT" });
    expect((await call()).status).toBe(404);
    h.requestFind.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
    expect(h.translate).not.toHaveBeenCalled();
  });

  it("refuses a draft before doing anything", async () => {
    h.requestFind.mockResolvedValue({ userId: "u1", status: "DRAFT" });
    const res = await call();
    expect(res.status).toBe(400);
    expect(h.translate).not.toHaveBeenCalled();
  });

  it("translates into the language the page sent, falling back to the visitor's", async () => {
    h.translate.mockResolvedValue({ ok: true, translated: 2, failed: 0, busy: 0, stopped: null });
    const res = await call({ locale: "he" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ translated: 2, failed: 0, stopped: null });
    expect(h.translate).toHaveBeenLastCalledWith(
      expect.objectContaining({ requestId: "r1", userId: "u1", language: "he" }),
    );
    await call({ locale: "xx" });
    expect(h.translate).toHaveBeenLastCalledWith(expect.objectContaining({ language: "en" }));
  });

  it.each([
    ["unavailable", 503],
    ["monthly_limit", 503],
    ["patient_limit", 429],
  ])("maps a refusal for %s to %i with a message", async (reason, status) => {
    h.translate.mockResolvedValue({ ok: false, reason });
    const res = await call();
    expect(res.status).toBe(status);
    expect(((await res.json()) as { error: string }).error.length).toBeGreaterThan(5);
  });

  it("tells the patient what did not happen when only some quotes were done", async () => {
    h.translate.mockResolvedValue({ ok: true, translated: 1, failed: 1, busy: 0, stopped: null });
    expect(((await (await call()).json()) as { message?: string }).message).toBeTruthy();

    h.translate.mockResolvedValue({
      ok: true,
      translated: 2,
      failed: 0,
      busy: 0,
      stopped: "patient_limit",
    });
    expect(((await (await call()).json()) as { message?: string }).message).toBeTruthy();

    h.translate.mockResolvedValue({ ok: true, translated: 0, failed: 0, busy: 1, stopped: null });
    expect(((await (await call()).json()) as { message?: string }).message).toBeTruthy();
  });

  it("says nothing extra when everything was translated", async () => {
    h.translate.mockResolvedValue({ ok: true, translated: 3, failed: 0, busy: 0, stopped: null });
    expect(((await (await call()).json()) as { message?: string }).message).toBeUndefined();
  });
});
