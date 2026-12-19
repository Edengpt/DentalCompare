import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";

type Row = {
  id: string;
  requestId: string;
  fileUrl: string;
  language: string;
  attempts: number;
  lockedAt: Date | null;
  errorCode: string | null;
  resultBlobUrl: string | null;
  model: string | null;
  createdAt: Date;
};

const h = vi.hoisted(() => ({
  rows: [] as Row[],
  blobs: new Map<string, Buffer>(),
  putFails: false,
  readPrivateFile: vi.fn(),
  rateLimit: vi.fn(),
  logs: [] as string[],
}));

vi.mock("@/server/sealed-files", () => ({ readPrivateFile: h.readPrivateFile }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: h.rateLimit }));
vi.mock("@/lib/log", () => ({
  logEvent: (_level: string, event: string, fields: object) =>
    h.logs.push(JSON.stringify({ event, ...fields })),
}));
vi.mock("@vercel/blob", () => ({
  put: vi.fn(async (path: string, body: Buffer) => {
    if (h.putFails) throw new Error("blob down");
    const url = `https://blob/${path}`;
    h.blobs.set(url, body);
    return { url };
  }),
  get: vi.fn(async (url: string) => {
    const body = h.blobs.get(url);
    if (!body) return null;
    return { statusCode: 200, stream: new Response(new Uint8Array(body)).body };
  }),
}));

type Key = { requestId: string; fileUrl: string; language: string };
const keyOf = (w: { requestId_fileUrl_language: Key }) => w.requestId_fileUrl_language;

vi.mock("@/lib/db", () => ({
  db: {
    treatmentExplanation: {
      findUnique: vi.fn(async ({ where }: { where: { requestId_fileUrl_language: Key } }) => {
        const k = keyOf(where);
        return (
          h.rows.find(
            (r) =>
              r.requestId === k.requestId && r.fileUrl === k.fileUrl && r.language === k.language,
          ) ?? null
        );
      }),
      upsert: vi.fn(
        async ({ where, create }: { where: { requestId_fileUrl_language: Key }; create: Key }) => {
          const k = keyOf(where);
          let row = h.rows.find(
            (r) =>
              r.requestId === k.requestId && r.fileUrl === k.fileUrl && r.language === k.language,
          );
          if (!row) {
            row = {
              id: `row${h.rows.length + 1}`,
              attempts: 0,
              lockedAt: null,
              errorCode: null,
              resultBlobUrl: null,
              model: null,
              createdAt: new Date(),
              ...create,
            };
            h.rows.push(row);
          }
          return row;
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: {
            id: string;
            resultBlobUrl: null;
            OR: [{ lockedAt: null }, { lockedAt: { lt: Date } }];
          };
          data: { lockedAt: Date; attempts: { increment: number } };
        }) => {
          const row = h.rows.find((r) => r.id === where.id);
          const staleBefore = where.OR[1].lockedAt.lt;
          const free = row && row.lockedAt === null;
          const stale = row && row.lockedAt !== null && row.lockedAt < staleBefore;
          if (!row || row.resultBlobUrl !== null || !(free || stale)) return { count: 0 };
          row.lockedAt = data.lockedAt;
          row.attempts += data.attempts.increment;
          return { count: 1 };
        },
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = h.rows.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
      aggregate: vi.fn(async ({ where }: { where: { createdAt: { gte: Date } } }) => ({
        _sum: {
          attempts: h.rows
            .filter((r) => r.createdAt >= where.createdAt.gte)
            .reduce((n, r) => n + r.attempts, 0),
        },
      })),
    },
  },
}));

import {
  DEFAULT_EXPLAIN_MONTHLY_LIMIT,
  EXPLAIN_MAX_PDF_PAGES,
  EXPLAIN_STALE_LOCK_MS,
  explainAvailable,
  explainForPatient,
  explainMonthlyLimit,
  explainMonthlyUsage,
  getCachedExplanation,
} from "./treatment-explanation";
import { isEncryptedFile } from "@/lib/file-crypto";
import type { ExplainRun } from "./explain-treatment";

const SECRET_WORD = "Zirconia-crown-secret";
const RUN_RESULT: ExplainRun = {
  explanation: {
    treatments: [{ name: SECRET_WORD, explanation: "A cap that covers a tooth." }],
    questions: ["What does the price include?"],
    isReadable: true,
  },
  model: "claude-test",
  inputTokens: 1200,
  outputTokens: 400,
};

const IMAGE = { data: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), contentType: "image/jpeg" };

function makeRun(result: ExplainRun = RUN_RESULT) {
  return vi.fn(async () => result);
}

async function pdfOfPages(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return { data: Buffer.from(await doc.save()), contentType: "application/pdf" };
}

const request = (over: Partial<{ id: string; status: string; treatmentFileUrl: string }> = {}) => ({
  id: "r1",
  status: "SENT",
  treatmentFileUrl: "https://blob/requests/r1/treatment.jpg",
  ...over,
});

const ask = (over: Partial<Parameters<typeof explainForPatient>[0]> = {}) =>
  explainForPatient({
    request: request(),
    userId: "u1",
    language: "en",
    run: makeRun(),
    ...over,
  });

beforeEach(() => {
  h.rows.length = 0;
  h.blobs.clear();
  h.logs.length = 0;
  h.putFails = false;
  h.readPrivateFile.mockReset().mockResolvedValue(IMAGE);
  h.rateLimit.mockReset().mockResolvedValue({ allowed: true });
  process.env.ANTHROPIC_API_KEY = "test";
  process.env.FILE_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  delete process.env.EXPLAIN_MONTHLY_LIMIT;
});

describe("which requests can be explained", () => {
  it("refuses a draft before doing anything", async () => {
    const run = makeRun();
    const out = await ask({ request: request({ status: "DRAFT" }), run });
    expect(out).toEqual({ ok: false, reason: "not_sent" });
    expect(h.readPrivateFile).not.toHaveBeenCalled();
    expect(h.rateLimit).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it.each(["SUBMITTED", "SENT", "FAILED"])("explains a request that was sent (%s)", async (s) => {
    expect((await ask({ request: request({ status: s }) })).ok).toBe(true);
  });

  it("refuses a request with no file", async () => {
    expect(await ask({ request: request({ treatmentFileUrl: "" }) })).toEqual({
      ok: false,
      reason: "no_file",
    });
  });
});

describe("saved explanations", () => {
  it("pays once per file and language, and stores the answer encrypted", async () => {
    const run = makeRun();
    const first = await ask({ run });
    expect(first).toMatchObject({ ok: true, cached: false });

    const stored = h.blobs.get(h.rows[0].resultBlobUrl!)!;
    expect(isEncryptedFile(stored)).toBe(true);
    expect(stored.toString("utf8")).not.toContain(SECRET_WORD);
    expect(h.rows[0].resultBlobUrl).toMatch(/^https:\/\/blob\/requests\/r1\/explanations\//);

    const second = await ask({ run });
    expect(second).toMatchObject({ ok: true, cached: true, explanation: RUN_RESULT.explanation });
    expect(run).toHaveBeenCalledTimes(1);
    expect(h.rows[0].attempts).toBe(1);
  });

  it("does not use up the daily allowance, or the cap, on a saved answer", async () => {
    await ask();
    h.rateLimit.mockClear();
    process.env.EXPLAIN_MONTHLY_LIMIT = "0";
    process.env.ANTHROPIC_API_KEY = "";
    expect((await ask()).ok).toBe(true);
    expect(h.rateLimit).not.toHaveBeenCalled();
  });

  it("explains again for another language, and for a replaced file", async () => {
    const run = makeRun();
    await ask({ run });
    await ask({ run, language: "he" });
    await ask({ run, request: request({ treatmentFileUrl: "https://blob/requests/r1/new.jpg" }) });
    expect(run).toHaveBeenCalledTimes(3);
    expect(h.rows).toHaveLength(3);
  });

  it("finds nothing for a file that was never explained", async () => {
    expect(await getCachedExplanation("r1", "https://blob/x", "en")).toBeNull();
    expect(await getCachedExplanation("r1", "", "en")).toBeNull();
  });
});

describe("configuration", () => {
  it("does nothing without an API key, but still shows a saved answer", async () => {
    const run = makeRun();
    process.env.ANTHROPIC_API_KEY = "";
    expect(await ask({ run })).toEqual({ ok: false, reason: "unavailable" });
    expect(run).not.toHaveBeenCalled();

    process.env.ANTHROPIC_API_KEY = "test";
    await ask({ run });
    process.env.ANTHROPIC_API_KEY = "";
    expect(await ask({ run })).toMatchObject({ ok: true, cached: true });
  });
});

describe("page limit", () => {
  it(`reads up to ${EXPLAIN_MAX_PDF_PAGES} pages and refuses more, before spending anything`, async () => {
    const run = makeRun();
    h.readPrivateFile.mockResolvedValue(await pdfOfPages(EXPLAIN_MAX_PDF_PAGES));
    expect((await ask({ run })).ok).toBe(true);

    h.rows.length = 0;
    h.readPrivateFile.mockResolvedValue(await pdfOfPages(EXPLAIN_MAX_PDF_PAGES + 1));
    h.rateLimit.mockClear();
    run.mockClear();
    expect(await ask({ run })).toEqual({ ok: false, reason: "too_long" });
    expect(run).not.toHaveBeenCalled();
    expect(h.rateLimit).not.toHaveBeenCalled();
    expect(h.rows).toHaveLength(0);
  });

  it("refuses a PDF it cannot open, and a file it cannot read", async () => {
    h.readPrivateFile.mockResolvedValue({
      data: Buffer.from("%PDF-1.7 not really"),
      contentType: "application/pdf",
    });
    expect(await ask()).toEqual({ ok: false, reason: "unreadable_file" });
    h.readPrivateFile.mockResolvedValue(null);
    expect(await ask()).toEqual({ ok: false, reason: "unreadable_file" });
  });

  it("does not count pages of an image", async () => {
    expect((await ask()).ok).toBe(true);
  });
});

describe("monthly limit", () => {
  it("reads the limit from the environment and ignores nonsense", () => {
    expect(explainMonthlyLimit(undefined)).toBe(DEFAULT_EXPLAIN_MONTHLY_LIMIT);
    expect(DEFAULT_EXPLAIN_MONTHLY_LIMIT).toBe(100);
    expect(explainMonthlyLimit("abc")).toBe(DEFAULT_EXPLAIN_MONTHLY_LIMIT);
    expect(explainMonthlyLimit("0")).toBe(0);
    expect(explainMonthlyLimit("7")).toBe(7);
  });

  it("lets exactly the allowed number of calls through, then stops without paying", async () => {
    process.env.EXPLAIN_MONTHLY_LIMIT = "2";
    const run = makeRun();
    const files = ["a", "b", "c"].map((n) => `https://blob/requests/r1/${n}.jpg`);
    const outs = [];
    for (const f of files) outs.push(await ask({ run, request: request({ treatmentFileUrl: f }) }));

    expect(outs.map((o) => (o.ok ? "ok" : o.reason))).toEqual(["ok", "ok", "monthly_limit"]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(h.logs.join("\n")).toContain("explain.monthly_limit_reached");
  });

  it("does not use up the daily allowance when the cap refuses", async () => {
    process.env.EXPLAIN_MONTHLY_LIMIT = "0";
    await ask();
    expect(h.rateLimit).not.toHaveBeenCalled();
  });

  it("counts failed calls, and only this calendar month (UTC)", async () => {
    const now = new Date("2027-03-15T12:00:00Z");
    const seed = (attempts: number, createdAt: Date) =>
      h.rows.push({
        id: `s${h.rows.length}`,
        requestId: "r1",
        fileUrl: `u${h.rows.length}`,
        language: "en",
        attempts,
        lockedAt: null,
        errorCode: null,
        resultBlobUrl: null,
        model: null,
        createdAt,
      });
    seed(3, new Date("2027-03-01T00:00:00Z"));
    seed(2, new Date("2027-03-14T09:00:00Z"));
    seed(9, new Date("2027-02-28T23:59:59Z"));
    expect(await explainMonthlyUsage(now)).toBe(5);
  });

  it("hides the button when it could not work", async () => {
    expect(await explainAvailable()).toBe(true);
    process.env.ANTHROPIC_API_KEY = "";
    expect(await explainAvailable()).toBe(false);
    process.env.ANTHROPIC_API_KEY = "test";
    process.env.EXPLAIN_MONTHLY_LIMIT = "0";
    expect(await explainAvailable()).toBe(false);
  });
});

describe("daily allowance", () => {
  it("stops a patient who has used it, with when to come back", async () => {
    h.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 3_600_000 });
    const run = makeRun();
    expect(await ask({ run })).toEqual({
      ok: false,
      reason: "rate_limited",
      retryAfterMs: 3_600_000,
    });
    expect(run).not.toHaveBeenCalled();
    expect(h.rows).toHaveLength(0);
    expect(h.rateLimit).toHaveBeenCalledWith("explain:u1", 3, 24 * 60 * 60 * 1000);
  });
});

describe("one call at a time", () => {
  it("answers busy while another call for the same file is running", async () => {
    await ask();
    const row = h.rows[0];
    row.resultBlobUrl = null;
    row.lockedAt = new Date();
    const run = makeRun();
    expect(await ask({ run })).toEqual({ ok: false, reason: "busy" });
    expect(run).not.toHaveBeenCalled();
  });

  it("takes over a call that was abandoned", async () => {
    await ask();
    const row = h.rows[0];
    row.resultBlobUrl = null;
    row.lockedAt = new Date(Date.now() - EXPLAIN_STALE_LOCK_MS - 1000);
    const run = makeRun();
    expect((await ask({ run })).ok).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(row.attempts).toBe(2);
  });

  it("lets two simultaneous clicks pay once", async () => {
    const run = makeRun();
    const [a, b] = await Promise.all([ask({ run }), ask({ run })]);
    expect(run).toHaveBeenCalledTimes(1);
    // Exactly one of them paid; the other waited or was handed the saved answer.
    expect([a, b].filter((o) => o.ok && !o.cached)).toHaveLength(1);
  });
});

describe("failures", () => {
  it("records a failed call, counts it, releases the lock and lets a retry through", async () => {
    const failing = vi.fn(async () => {
      throw Object.assign(new Error("overloaded"), { status: 529 });
    });
    expect(await ask({ run: failing })).toEqual({ ok: false, reason: "failed" });
    expect(h.rows[0]).toMatchObject({ attempts: 1, lockedAt: null, errorCode: "http_529" });
    expect(await explainMonthlyUsage()).toBe(1);

    expect((await ask()).ok).toBe(true);
    expect(h.rows[0]).toMatchObject({ attempts: 2, errorCode: null });
  });

  it("still gives the patient the answer when it cannot be saved", async () => {
    h.putFails = true;
    const out = await ask();
    expect(out).toMatchObject({ ok: true, cached: false });
    expect(h.rows[0]).toMatchObject({ errorCode: "store_failed", lockedAt: null });
    expect(h.logs.join("\n")).toContain("explain.store_failed");
  });
});

describe("logs", () => {
  it("record ids, language and token counts, never the document or the answer", async () => {
    await ask();
    const all = h.logs.join("\n");
    expect(all).toContain("explain.completed");
    expect(all).toContain('"inputTokens":1200');
    expect(all).toContain('"outputTokens":400');
    expect(all).not.toContain(SECRET_WORD);
    expect(all).not.toContain(IMAGE.data.toString("base64"));
  });
});
