import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import multipage from "@/lib/treatment-translation/__fixtures__/multipage-pdf.json";
import scanned from "@/lib/treatment-translation/__fixtures__/scanned-low-confidence.json";

// --- An in-memory TreatmentTranslation table, enough for the job's queries ----

type Row = {
  id: string;
  requestId: string;
  fileSha256: string;
  targetLanguage: string;
  schemaVersion: number;
  status: string;
  attempts: number;
  nextAttemptAt: Date;
  lockedAt: Date | null;
  errorCode: string | null;
  resultBlobUrl: string | null;
  sourceLanguage: string | null;
  requiresHumanReview: boolean;
  model: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const h = vi.hoisted(() => ({
  rows: [] as Row[],
  request: { treatmentFileUrl: "https://blob/requests/r1/treatment.pdf" } as {
    treatmentFileUrl: string;
  } | null,
  delivered: [] as { dentist: { locale: string } }[],
  blobs: new Map<string, Buffer>(),
  readPrivateFile: vi.fn(),
  after: vi.fn(),
  getExtractor: vi.fn(),
  logs: [] as string[],
}));

type Where = Record<string, unknown>;
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (k === "OR") return (cond as Where[]).some((w) => matches(row, w));
    const value = row[k as keyof Row];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { lte?: Date; lt?: Date };
      if (value === null) return false;
      if (c.lte) return (value as Date) <= c.lte;
      if (c.lt) return (value as Date) < c.lt;
    }
    return value === cond;
  });
}
function apply(row: Row, data: Record<string, unknown>) {
  for (const [k, v] of Object.entries(data)) {
    (row as Record<string, unknown>)[k] =
      v && typeof v === "object" && "increment" in v
        ? (row[k as keyof Row] as number) + (v as { increment: number }).increment
        : v;
  }
  row.updatedAt = new Date();
}

vi.mock("next/server", () => ({ after: h.after }));
// A test that forgets to pass an extractor must not reach the real API.
vi.mock("@/server/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/llm")>()),
  getExtractor: h.getExtractor,
}));
vi.mock("@/server/sealed-files", () => ({ readPrivateFile: h.readPrivateFile }));
vi.mock("@/lib/log", () => ({
  logEvent: (_l: string, event: string, fields: object) =>
    h.logs.push(JSON.stringify({ event, ...fields })),
}));
vi.mock("@vercel/blob", () => ({
  put: vi.fn(async (path: string, body: Buffer) => {
    const url = `https://blob/${path}`;
    h.blobs.set(url, body);
    return { url };
  }),
  get: vi.fn(async (url: string) => {
    const body = h.blobs.get(url);
    if (!body) return null;
    return {
      statusCode: 200,
      stream: new Response(new Uint8Array(body)).body,
      blob: { contentType: "application/json" },
    };
  }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    request: {
      findUnique: vi.fn(async () => h.request),
      findMany: vi.fn(async () => []),
    },
    requestDentist: {
      findMany: vi.fn(async () => h.delivered),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === "rd1"
          ? { requestId: "r1", dentistId: "clinic1", emailSent: true, dentist: { locale: "en" } }
          : null,
      ),
    },
    treatmentTranslation: {
      upsert: vi.fn(
        async ({
          where,
          create,
        }: {
          where: { requestId_fileSha256_targetLanguage_schemaVersion: Where };
          create: Pick<Row, "requestId" | "fileSha256" | "targetLanguage" | "schemaVersion">;
        }) => {
          const key = where.requestId_fileSha256_targetLanguage_schemaVersion;
          let row = h.rows.find((r) => matches(r, key));
          if (!row) {
            row = {
              ...create,
              id: `job${h.rows.length + 1}`,
              status: "PENDING",
              attempts: 0,
              nextAttemptAt: new Date(0),
              lockedAt: null,
              errorCode: null,
              resultBlobUrl: null,
              sourceLanguage: null,
              requiresHumanReview: false,
              model: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            h.rows.push(row);
          }
          return row;
        },
      ),
      updateMany: vi.fn(
        async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
          const hit = h.rows.filter((r) => matches(r, where));
          hit.forEach((r) => apply(r, data));
          return { count: hit.length };
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = h.rows.find((r) => r.id === where.id)!;
          apply(row, data);
          return row;
        },
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const row = h.rows.find((r) => r.id === where.id);
        return row
          ? { ...row, request: { treatmentFileUrl: h.request?.treatmentFileUrl ?? "" } }
          : null;
      }),
      findFirst: vi.fn(async ({ where }: { where: Where }) => {
        return [...h.rows].reverse().find((r) => matches(r, where)) ?? null;
      }),
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        h.rows.filter((r) => matches(r, where)),
      ),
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
  MAX_ATTEMPTS,
  backoffMs,
  DEFAULT_MONTHLY_LIMIT,
  getTranslationForClinic,
  monthlyLimit,
  monthlyUsage,
  processTranslationJob,
  requestRetryForClinic,
  retryDueTranslations,
  runTranslationForLanguage,
  sha256,
} from "./treatment-translation";
import { ExtractorError, type DocumentExtractor } from "@/server/llm";
import { isEncryptedFile } from "@/lib/file-crypto";

const IMAGE = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function extractorReturning(raw: unknown) {
  const extract = vi.fn(async () => ({
    raw,
    model: "claude-test",
    inputTokens: 10,
    outputTokens: 20,
  }));
  return { name: "fake", extract } satisfies DocumentExtractor;
}
function extractorFailing(err: Error) {
  const extract = vi.fn(async () => {
    throw err;
  });
  return { name: "fake", extract } satisfies DocumentExtractor;
}

beforeEach(() => {
  h.rows.length = 0;
  h.blobs.clear();
  h.logs.length = 0;
  h.request = { treatmentFileUrl: "https://blob/requests/r1/treatment.jpg" };
  h.delivered = [{ dentist: { locale: "en" } }];
  h.readPrivateFile.mockResolvedValue({ data: IMAGE, contentType: "image/jpeg" });
  process.env.FILE_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  delete process.env.TRANSLATION_MONTHLY_LIMIT;
  process.env.ANTHROPIC_API_KEY = "test";
  h.after.mockClear();
  h.getExtractor.mockImplementation(() =>
    extractorFailing(new ExtractorError("retryable", "no_real_calls_in_tests")),
  );
});

describe("runTranslationForLanguage", () => {
  it("translates one language and stores the result encrypted", async () => {
    const extractor = extractorReturning(multipage);
    await runTranslationForLanguage("r1", "en", extractor);
    await runTranslationForLanguage("r1", "de", extractor);

    expect(extractor.extract).toHaveBeenCalledTimes(2);
    expect(h.rows.map((r) => [r.targetLanguage, r.status])).toEqual([
      ["en", "COMPLETED"],
      ["de", "COMPLETED"],
    ]);
    expect(h.rows[0].fileSha256).toBe(sha256(IMAGE));
    const stored = h.blobs.get(h.rows[0].resultBlobUrl!)!;
    expect(isEncryptedFile(stored)).toBe(true);
    expect(stored.toString("utf8")).not.toContain("Implant");
    expect(h.rows[0].resultBlobUrl).toMatch(/^https:\/\/blob\/requests\/r1\/translations\//);
  });

  it("is a cache: a second run for the same file and language calls no model", async () => {
    const extractor = extractorReturning(multipage);
    await runTranslationForLanguage("r1", "en", extractor);
    await runTranslationForLanguage("r1", "en", extractor);
    expect(extractor.extract).toHaveBeenCalledTimes(1);
    expect(h.rows).toHaveLength(1);
  });

  it("starts a fresh translation when the file changes", async () => {
    const extractor = extractorReturning(multipage);
    await runTranslationForLanguage("r1", "en", extractor);
    h.readPrivateFile.mockResolvedValue({
      data: Buffer.from([0xff, 0xd8, 0xff, 9]),
      contentType: "image/jpeg",
    });
    await runTranslationForLanguage("r1", "en", extractor);
    expect(extractor.extract).toHaveBeenCalledTimes(2);
    expect(new Set(h.rows.map((r) => r.fileSha256)).size).toBe(2);
  });

  it("marks a plan with flagged lines NEEDS_REVIEW", async () => {
    await runTranslationForLanguage("r1", "en", extractorReturning(scanned));
    expect(h.rows[0].status).toBe("NEEDS_REVIEW");
    expect(h.rows[0].requiresHumanReview).toBe(true);
  });

  it("does nothing when the request has no treatment file", async () => {
    h.request = { treatmentFileUrl: "" };
    const extractor = extractorReturning(multipage);
    await runTranslationForLanguage("r1", "en", extractor);
    expect(extractor.extract).not.toHaveBeenCalled();
    expect(h.rows).toHaveLength(0);
  });
});

describe("processTranslationJob", () => {
  async function seedJob() {
    await runTranslationForLanguage(
      "r1",
      "en",
      extractorFailing(new ExtractorError("retryable", "rate_limited")),
    );
    return h.rows[0];
  }

  it("retries a provider outage with exponential backoff, then fails", async () => {
    const t0 = new Date("2027-01-01T00:00:00Z");
    const job = await seedJob();
    expect(job.status).toBe("PENDING");
    expect(job.attempts).toBe(1);
    expect(job.errorCode).toBe("provider_error");

    const failing = extractorFailing(new ExtractorError("retryable", "server_error"));
    let now = t0;
    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
      job.nextAttemptAt = now; // due
      const before = now.getTime();
      const outcome = await processTranslationJob(job.id, { extractor: failing, now });
      if (attempt < MAX_ATTEMPTS) {
        expect(outcome).toBe("retry");
        expect(job.nextAttemptAt.getTime() - before).toBe(backoffMs(attempt));
      } else {
        expect(outcome).toBe("failed");
        expect(job.status).toBe("FAILED");
        expect(job.errorCode).toBe("retries_exhausted");
      }
      now = new Date(before + 60 * 60 * 1000);
    }
  });

  it("does not run a job before its retry time, or twice at once", async () => {
    const job = await seedJob();
    const extractor = extractorReturning(multipage);
    job.nextAttemptAt = new Date(Date.now() + 60_000);
    expect(await processTranslationJob(job.id, { extractor })).toBe("skipped");

    job.nextAttemptAt = new Date(0);
    const [a, b] = await Promise.all([
      processTranslationJob(job.id, { extractor }),
      processTranslationJob(job.id, { extractor }),
    ]);
    expect([a, b].sort()).toEqual(["completed", "skipped"]);
    expect(extractor.extract).toHaveBeenCalledTimes(1);
  });

  it("reclaims a job abandoned mid-run", async () => {
    const job = await seedJob();
    job.status = "PROCESSING";
    job.lockedAt = new Date(Date.now() - 60 * 60 * 1000);
    expect(await processTranslationJob(job.id, { extractor: extractorReturning(multipage) })).toBe(
      "completed",
    );
  });

  it("fails permanently on a refusal, a too-long PDF, or a replaced file", async () => {
    let job = await seedJob();
    job.nextAttemptAt = new Date(0);
    await processTranslationJob(job.id, {
      extractor: extractorFailing(new ExtractorError("refused", "refusal")),
    });
    expect([job.status, job.errorCode]).toEqual(["FAILED", "model_refused"]);

    h.rows.length = 0;
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    for (let i = 0; i < 11; i++) doc.addPage();
    h.readPrivateFile.mockResolvedValue({
      data: Buffer.from(await doc.save()),
      contentType: "application/pdf",
    });
    const extractor = extractorReturning(multipage);
    await runTranslationForLanguage("r1", "en", extractor);
    expect([h.rows[0].status, h.rows[0].errorCode]).toEqual(["FAILED", "too_many_pages"]);
    expect(extractor.extract).not.toHaveBeenCalled();

    h.rows.length = 0;
    h.readPrivateFile.mockResolvedValue({ data: IMAGE, contentType: "image/jpeg" });
    job = await seedJob();
    job.nextAttemptAt = new Date(0);
    h.readPrivateFile.mockResolvedValue({ data: Buffer.from("other"), contentType: "image/jpeg" });
    await processTranslationJob(job.id, { extractor });
    expect([job.status, job.errorCode]).toEqual(["FAILED", "file_replaced"]);
  });

  it("retries a reply of the wrong shape rather than storing it", async () => {
    const job = await seedJob();
    job.nextAttemptAt = new Date(0);
    await processTranslationJob(job.id, { extractor: extractorReturning({ nonsense: true }) });
    expect([job.status, job.errorCode, job.resultBlobUrl]).toEqual([
      "PENDING",
      "invalid_model_output",
      null,
    ]);
  });

  it("never logs document content", async () => {
    await runTranslationForLanguage("r1", "en", extractorReturning(multipage));
    await seedJob();
    const all = h.logs.join("\n");
    expect(all).not.toContain("Implant");
    expect(all).not.toContain(IMAGE.toString("base64"));
    expect(all).toContain("translation.completed");
  });
});

describe("retryDueTranslations", () => {
  it("runs due jobs only", async () => {
    await runTranslationForLanguage(
      "r1",
      "en",
      extractorFailing(new ExtractorError("retryable", "timeout")),
    );
    const job = h.rows[0];
    job.nextAttemptAt = new Date(Date.now() + 60_000);
    expect(await retryDueTranslations()).toEqual({ jobs: 0 });
    job.nextAttemptAt = new Date(0);
    expect((await retryDueTranslations()).jobs).toBe(1);
  });
});

describe("getTranslationForClinic", () => {
  it("returns the decrypted plan to the clinic it was delivered to", async () => {
    await runTranslationForLanguage("r1", "en", extractorReturning(multipage));
    const view = await getTranslationForClinic("rd1", "clinic1");
    expect(view?.status).toBe("COMPLETED");
    expect(view?.plan?.items).toHaveLength(6);
  });

  it("returns null to any other clinic", async () => {
    await runTranslationForLanguage("r1", "en", extractorReturning(multipage));
    expect(await getTranslationForClinic("rd1", "clinic2")).toBeNull();
    expect(await getTranslationForClinic("rd-unknown", "clinic1")).toBeNull();
  });
});

describe("translating only when asked for", () => {
  it("starts nothing until a clinic looks, and then starts it once", async () => {
    expect(h.rows).toHaveLength(0);
    expect(h.after).not.toHaveBeenCalled();

    const view = await getTranslationForClinic("rd1", "clinic1");
    expect(view).toEqual({ status: "NONE", errorCode: null, plan: null });
    expect(h.after).toHaveBeenCalledTimes(1);
  });

  it("does not start anything for a clinic that is not the recipient", async () => {
    await getTranslationForClinic("rd1", "clinic2");
    expect(h.after).not.toHaveBeenCalled();
  });

  it("starts nothing at all without an API key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    await getTranslationForClinic("rd1", "clinic1");
    expect(h.after).not.toHaveBeenCalled();
  });

  it("leaves the cron nothing to start when no job exists", async () => {
    expect(await retryDueTranslations()).toEqual({ jobs: 0 });
    expect(h.rows).toHaveLength(0);
  });
});

describe("monthly limit", () => {
  const seed = (attempts: number, createdAt: Date): Row => {
    const row: Row = {
      id: `seed${h.rows.length + 1}`,
      requestId: "r1",
      fileSha256: `h${h.rows.length}`,
      targetLanguage: "en",
      schemaVersion: 1,
      status: "COMPLETED",
      attempts,
      nextAttemptAt: new Date(0),
      lockedAt: null,
      errorCode: null,
      resultBlobUrl: null,
      sourceLanguage: null,
      requiresHumanReview: false,
      model: null,
      createdAt,
      updatedAt: new Date(),
    };
    h.rows.push(row);
    return row;
  };

  it("reads the limit from the environment and ignores nonsense", () => {
    expect(monthlyLimit(undefined)).toBe(DEFAULT_MONTHLY_LIMIT);
    expect(monthlyLimit("")).toBe(DEFAULT_MONTHLY_LIMIT);
    expect(monthlyLimit("abc")).toBe(DEFAULT_MONTHLY_LIMIT);
    expect(monthlyLimit("-4")).toBe(DEFAULT_MONTHLY_LIMIT);
    expect(monthlyLimit("2.5")).toBe(DEFAULT_MONTHLY_LIMIT);
    expect(monthlyLimit("0")).toBe(0);
    expect(monthlyLimit("50")).toBe(50);
  });

  it("counts this calendar month's attempts, UTC, and nothing older", async () => {
    const now = new Date("2027-03-15T12:00:00Z");
    seed(3, new Date("2027-03-01T00:00:00Z"));
    seed(2, new Date("2027-03-14T09:00:00Z"));
    seed(9, new Date("2027-02-28T23:59:59Z"));
    expect(await monthlyUsage(now)).toBe(5);
  });

  it("stops a job over the limit without calling the model or using an attempt", async () => {
    process.env.TRANSLATION_MONTHLY_LIMIT = "0";
    const extractor = extractorReturning(multipage);
    await runTranslationForLanguage("r1", "en", extractor);

    const job = h.rows[0];
    expect([job.status, job.errorCode, job.attempts]).toEqual([
      "FAILED",
      "monthly_limit_reached",
      0,
    ]);
    expect(extractor.extract).not.toHaveBeenCalled();
    expect(h.logs.join("\n")).toContain("translation.monthly_limit_reached");
  });

  it("lets exactly the allowed number of translations through", async () => {
    process.env.TRANSLATION_MONTHLY_LIMIT = "2";
    const extractor = extractorReturning(multipage);
    await runTranslationForLanguage("r1", "en", extractor);
    await runTranslationForLanguage("r1", "de", extractor);
    await runTranslationForLanguage("r1", "fr", extractor);

    expect(extractor.extract).toHaveBeenCalledTimes(2);
    expect(h.rows.map((r) => r.status)).toEqual(["COMPLETED", "COMPLETED", "FAILED"]);
  });

  it("tells the clinic why, and does not retry while the limit holds", async () => {
    process.env.TRANSLATION_MONTHLY_LIMIT = "0";
    await runTranslationForLanguage("r1", "en", extractorReturning(multipage));

    const view = await getTranslationForClinic("rd1", "clinic1");
    expect(view).toMatchObject({ status: "FAILED", errorCode: "monthly_limit_reached" });
    expect(await requestRetryForClinic("rd1", "clinic1")).toBe(true);
    expect(h.rows[0].status).toBe("FAILED");
    expect(h.after).not.toHaveBeenCalled();
  });

  it("starts again by itself once there is room", async () => {
    process.env.TRANSLATION_MONTHLY_LIMIT = "0";
    await runTranslationForLanguage("r1", "en", extractorReturning(multipage));
    expect(h.rows[0].status).toBe("FAILED");

    process.env.TRANSLATION_MONTHLY_LIMIT = "10"; // a raised limit, or a new month
    const view = await getTranslationForClinic("rd1", "clinic1");
    expect(view).toMatchObject({ status: "PENDING", errorCode: null });
    expect(h.rows[0].status).toBe("PENDING");
    expect(h.after).toHaveBeenCalledTimes(1);

    expect(
      await processTranslationJob(h.rows[0].id, { extractor: extractorReturning(multipage) }),
    ).toBe("completed");
  });
});
