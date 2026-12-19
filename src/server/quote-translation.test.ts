import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";

type Row = {
  id: string;
  requestDentistId: string;
  language: string;
  contentHash: string;
  attempts: number;
  lockedAt: Date | null;
  completedAt: Date | null;
  errorCode: string | null;
  resultBlobUrl: string | null;
  model: string | null;
  createdAt: Date;
};

type Quote = {
  id: string;
  quote: {
    note: string | null;
    warrantyNote: string | null;
    items: { customLabel: string | null }[];
  } | null;
  attachments: { id: string; contentType: string; blobUrl: string }[];
};

const h = vi.hoisted(() => ({
  rows: [] as Row[],
  quotes: [] as Quote[],
  owners: {} as Record<string, string>,
  files: {} as Record<string, { data: Buffer; contentType: string } | null>,
  blobs: new Map<string, Buffer>(),
  putFails: false,
  logs: [] as string[],
  /** The test's clock: what a row's createdAt is, so the month cap sees it. */
  clock: new Date(),
}));

vi.mock("@/server/sealed-files", () => ({
  readPrivateFile: vi.fn(async (url: string) => h.files[url] ?? null),
}));
vi.mock("@/lib/log", () => ({
  logEvent: (_l: string, event: string, fields: object) =>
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

type Key = { requestDentistId: string; language: string; contentHash: string };

vi.mock("@/lib/db", () => ({
  db: {
    requestDentist: {
      findMany: vi.fn(async () => h.quotes),
    },
    quoteTranslation: {
      findMany: vi.fn(
        async ({ where }: { where: { requestDentistId: { in: string[] }; language: string } }) =>
          h.rows.filter(
            (r) =>
              where.requestDentistId.in.includes(r.requestDentistId) &&
              r.language === where.language &&
              r.completedAt !== null,
          ),
      ),
      upsert: vi.fn(
        async ({
          where,
          create,
        }: {
          where: { requestDentistId_language_contentHash: Key };
          create: Key;
        }) => {
          const k = where.requestDentistId_language_contentHash;
          let row = h.rows.find(
            (r) =>
              r.requestDentistId === k.requestDentistId &&
              r.language === k.language &&
              r.contentHash === k.contentHash,
          );
          if (!row) {
            row = {
              id: `row${h.rows.length + 1}`,
              attempts: 0,
              lockedAt: null,
              completedAt: null,
              errorCode: null,
              resultBlobUrl: null,
              model: null,
              createdAt: new Date(h.clock.getTime()),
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
            completedAt: null;
            OR: [{ lockedAt: null }, { lockedAt: { lt: Date } }];
          };
          data: { lockedAt: Date; attempts: { increment: number } };
        }) => {
          const row = h.rows.find((r) => r.id === where.id);
          const staleBefore = where.OR[1].lockedAt.lt;
          const free = row && row.lockedAt === null;
          const stale = row && row.lockedAt !== null && row.lockedAt < staleBefore;
          if (!row || row.completedAt !== null || !(free || stale)) return { count: 0 };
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
      count: vi.fn(
        async ({
          where,
        }: {
          where: {
            requestDentist: { request: { userId: string } };
            OR: [{ completedAt: { gte: Date } }, { completedAt: null; lockedAt: { gte: Date } }];
          };
        }) => {
          const [done, running] = where.OR;
          return h.rows.filter((r) => {
            if (h.owners[r.requestDentistId] !== where.requestDentist.request.userId) return false;
            const finished = r.completedAt !== null && r.completedAt >= done.completedAt.gte;
            const inFlight =
              r.completedAt === null && r.lockedAt !== null && r.lockedAt >= running.lockedAt.gte;
            return finished || inFlight;
          }).length;
        },
      ),
    },
  },
}));

import {
  DEFAULT_MONTHLY_LIMIT,
  DEFAULT_PATIENT_MONTHLY_LIMIT,
  MAX_DOCUMENTS,
  MAX_PDF_PAGES,
  STALE_LOCK_MS,
  getQuoteTranslations,
  quoteTranslationAvailability,
  quoteTranslationMonthlyLimit,
  quoteTranslationMonthlyUsage,
  quoteTranslationPatientLimit,
  quoteTranslationPatientUsage,
  translatableOf,
  translateQuotesForPatient,
} from "./quote-translation";
import { isEncryptedFile } from "@/lib/file-crypto";
import { ExtractorError } from "@/server/llm/types";
import type { QuoteTranslateInput, QuoteTranslateRun } from "./quote-translate-model";

const SECRET = "Garantie-secret-wording";

/** A model that answers every field with "EN:" + the original. */
function makeRun() {
  return vi.fn(async (input: QuoteTranslateInput): Promise<QuoteTranslateRun> => ({
    output: {
      sourceLanguage: "de",
      note: input.note ? `EN:${input.note}` : null,
      warrantyNote: input.warrantyNote ? `EN:${input.warrantyNote}` : null,
      itemLabels: input.labels.map((l) => ({ index: l.index, text: `EN:${l.text}` })),
      documents: input.documents.map((d) => ({ id: d.id, hasText: true, text: `EN:doc ${d.id}` })),
    },
    model: "claude-test",
    inputTokens: 500,
    outputTokens: 200,
  }));
}

const quote = (
  id: string,
  over: Partial<NonNullable<Quote["quote"]>> = {},
  attachments: Quote["attachments"] = [],
): Quote => ({
  id,
  quote: { note: `Nota ${SECRET} ${id}`, warrantyNote: null, items: [], ...over },
  attachments,
});

const attachment = (id: string, contentType = "image/jpeg") => ({
  id,
  contentType,
  blobUrl: `https://blob/quote-attachments/${id}`,
});

const IMAGE = { data: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), contentType: "image/jpeg" };

async function pdfOfPages(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return { data: Buffer.from(await doc.save()), contentType: "application/pdf" };
}

const MARCH = new Date("2027-03-15T12:00:00Z");
const go = (over: Partial<Parameters<typeof translateQuotesForPatient>[0]> = {}) =>
  translateQuotesForPatient({
    requestId: "r1",
    userId: "u1",
    language: "he",
    run: makeRun(),
    now: MARCH,
    ...over,
  });

beforeEach(() => {
  h.clock = MARCH;
  h.rows.length = 0;
  h.blobs.clear();
  h.logs.length = 0;
  h.putFails = false;
  h.files = {};
  h.quotes = [quote("rdA"), quote("rdB"), quote("rdC")];
  h.owners = { rdA: "u1", rdB: "u1", rdC: "u1", rdD: "u2" };
  process.env.ANTHROPIC_API_KEY = "test";
  process.env.FILE_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  delete process.env.QUOTE_TRANSLATION_MONTHLY_LIMIT;
  delete process.env.QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT;
});

describe("what in a quote is translated", () => {
  const rd = (over: Partial<Quote>): Quote => ({ ...quote("rdX"), ...over });

  it("is only what the clinic wrote itself, trimmed", () => {
    const t = translatableOf(
      rd({
        quote: {
          note: "  hello  ",
          warrantyNote: "  ",
          items: [{ customLabel: null }, { customLabel: " Custom CT " }],
        },
        attachments: [attachment("a1")],
      }),
    );
    expect(t).toMatchObject({
      note: "hello",
      warrantyNote: null,
      labels: [{ index: 1, text: "Custom CT" }],
      attachments: [{ id: "a1" }],
    });
  });

  it("is nothing for a quote with no free text and no documents", () => {
    expect(
      translatableOf(
        rd({ quote: { note: null, warrantyNote: "", items: [{ customLabel: null }] } }),
      ),
    ).toBeNull();
  });

  it("is nothing before the clinic has submitted its quote, documents included", () => {
    expect(translatableOf(rd({ quote: null, attachments: [attachment("a1")] }))).toBeNull();
  });

  it("changes its hash exactly when what is translated changes", () => {
    const base = translatableOf(rd({}))!;
    expect(translatableOf(rd({}))!.hash).toBe(base.hash);
    expect(
      translatableOf(rd({ quote: { note: "other", warrantyNote: null, items: [] } }))!.hash,
    ).not.toBe(base.hash);
    expect(translatableOf(rd({ attachments: [attachment("a1")] }))!.hash).not.toBe(base.hash);
  });
});

describe("translating a request's quotes", () => {
  it("translates every quote that has text, once, and saves the result encrypted", async () => {
    const run = makeRun();
    const out = await go({ run });
    expect(out).toEqual({ ok: true, translated: 3, failed: 0, busy: 0, stopped: null });
    expect(run).toHaveBeenCalledTimes(3);

    const row = h.rows[0];
    expect(row.completedAt).toEqual(MARCH);
    expect(row.model).toBe("claude-test");
    const stored = h.blobs.get(row.resultBlobUrl!)!;
    expect(isEncryptedFile(stored)).toBe(true);
    expect(stored.toString("utf8")).not.toContain("EN:");
    expect(row.resultBlobUrl).toMatch(/^https:\/\/blob\/requests\/r1\/quote-translations\//);
  });

  it("asks for the patient's language and sends only the clinic's own words", async () => {
    h.quotes = [
      quote("rdA", {
        warrantyNote: "5 Jahre",
        items: [{ customLabel: null }, { customLabel: "Spezial-CT" }],
      }),
    ];
    const run = makeRun();
    await go({ run });
    expect(run.mock.calls[0][0]).toMatchObject({
      language: "he",
      note: `Nota ${SECRET} rdA`,
      warrantyNote: "5 Jahre",
      labels: [{ index: 1, text: "Spezial-CT" }],
      documents: [],
    });
  });

  it("is a cache: a second click calls no model, and the page shows what was saved", async () => {
    const run = makeRun();
    await go({ run });
    expect(await go({ run })).toEqual({
      ok: true,
      translated: 0,
      failed: 0,
      busy: 0,
      stopped: null,
    });
    expect(run).toHaveBeenCalledTimes(3);

    const { views, pending } = await getQuoteTranslations("r1", "he");
    expect(pending).toBe(0);
    expect(views.rdA).toMatchObject({ sourceLanguage: "de", note: `EN:Nota ${SECRET} rdA` });
  });

  it("reports quotes still waiting, and nothing for another language", async () => {
    expect((await getQuoteTranslations("r1", "he")).pending).toBe(3);
    await go();
    expect((await getQuoteTranslations("r1", "he")).pending).toBe(0);
    expect((await getQuoteTranslations("r1", "ru")).pending).toBe(3);
  });

  it("translates again, and only that quote, when a clinic edits its quote", async () => {
    const run = makeRun();
    await go({ run });
    h.quotes[1] = quote("rdB", { note: "Changed note" });
    const { pending, views } = await getQuoteTranslations("r1", "he");
    expect(pending).toBe(1);
    expect(views.rdB).toBeUndefined();
    expect(views.rdA).toBeDefined();

    await go({ run });
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("does nothing, and says why, without an API key", async () => {
    process.env.ANTHROPIC_API_KEY = "";
    const run = makeRun();
    expect(await go({ run })).toEqual({ ok: false, reason: "unavailable" });
    expect(run).not.toHaveBeenCalled();
    expect(h.rows).toHaveLength(0);
  });

  it("passes over a quote with nothing to translate", async () => {
    h.quotes = [quote("rdA", { note: null }), quote("rdB")];
    const run = makeRun();
    await go({ run });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps only what it asked for from the model's answer", async () => {
    h.quotes = [
      quote("rdA", { note: null, warrantyNote: null, items: [{ customLabel: "CT" }] }, [
        attachment("a1"),
      ]),
    ];
    h.files["https://blob/quote-attachments/a1"] = IMAGE;
    const run = vi.fn(async (): Promise<QuoteTranslateRun> => ({
      output: {
        sourceLanguage: "hu",
        note: "invented note", // there was none to translate
        warrantyNote: "invented warranty",
        itemLabels: [
          { index: 0, text: "CT scan" },
          { index: 7, text: "made up" },
        ],
        documents: [
          { id: "a1", hasText: true, text: "doc text" },
          { id: "zzz", hasText: true, text: "not ours" },
        ],
      },
      model: "m",
      inputTokens: 1,
      outputTokens: 1,
    }));
    await go({ run });
    const { views } = await getQuoteTranslations("r1", "he");
    expect(views.rdA).toEqual({
      sourceLanguage: "hu",
      note: null,
      warrantyNote: null,
      itemLabels: { 0: "CT scan" },
      documents: { a1: { text: "doc text", skipped: null } },
    });
  });
});

describe("documents", () => {
  const withDocs = (...atts: ReturnType<typeof attachment>[]) => {
    h.quotes = [quote("rdA", {}, atts)];
  };

  it("are sent to the model along with the text", async () => {
    withDocs(attachment("a1"), attachment("a2"));
    h.files["https://blob/quote-attachments/a1"] = IMAGE;
    h.files["https://blob/quote-attachments/a2"] = await pdfOfPages(MAX_PDF_PAGES);
    const run = makeRun();
    await go({ run });
    expect(run.mock.calls[0][0].documents.map((d) => d.id)).toEqual(["a1", "a2"]);
    expect((await getQuoteTranslations("r1", "he")).views.rdA.documents.a2.text).toBe("EN:doc a2");
  });

  it("over the page limit are left out and say so, and the rest is still translated", async () => {
    withDocs(attachment("a1", "application/pdf"), attachment("a2"));
    h.files["https://blob/quote-attachments/a1"] = await pdfOfPages(MAX_PDF_PAGES + 1);
    h.files["https://blob/quote-attachments/a2"] = IMAGE;
    const run = makeRun();
    await go({ run });
    expect(run.mock.calls[0][0].documents.map((d) => d.id)).toEqual(["a2"]);
    const { views } = await getQuoteTranslations("r1", "he");
    expect(views.rdA.documents.a1).toEqual({ text: null, skipped: "too_long" });
    expect(views.rdA.documents.a2.skipped).toBeNull();
    expect(views.rdA.note).toBeTruthy();
  });

  it("that cannot be read are left out", async () => {
    withDocs(attachment("a1", "application/pdf"), attachment("a2"));
    h.files["https://blob/quote-attachments/a1"] = {
      data: Buffer.from("%PDF-1.7 not really"),
      contentType: "application/pdf",
    };
    // a2 is not in storage at all
    await go();
    const { views } = await getQuoteTranslations("r1", "he");
    expect(views.rdA.documents.a1.skipped).toBe("unreadable");
    expect(views.rdA.documents.a2.skipped).toBe("unreadable");
  });

  it(`beyond ${MAX_DOCUMENTS} a quote are left out`, async () => {
    const ids = ["a1", "a2", "a3", "a4"];
    withDocs(...ids.map((i) => attachment(i)));
    for (const i of ids) h.files[`https://blob/quote-attachments/${i}`] = IMAGE;
    const run = makeRun();
    await go({ run });
    expect(run.mock.calls[0][0].documents).toHaveLength(MAX_DOCUMENTS);
    expect((await getQuoteTranslations("r1", "he")).views.rdA.documents.a4.skipped).toBe(
      "too_many",
    );
  });

  it("past the total size are left out", async () => {
    withDocs(attachment("a1"), attachment("a2"));
    const big = { data: Buffer.alloc(11 * 1024 * 1024), contentType: "image/jpeg" };
    h.files["https://blob/quote-attachments/a1"] = big;
    h.files["https://blob/quote-attachments/a2"] = big;
    const run = makeRun();
    await go({ run });
    expect(run.mock.calls[0][0].documents.map((d) => d.id)).toEqual(["a1"]);
    expect((await getQuoteTranslations("r1", "he")).views.rdA.documents.a2.skipped).toBe(
      "too_large",
    );
  });

  it("alone, with every one left out, cost no model call", async () => {
    h.quotes = [quote("rdA", { note: null }, [attachment("a1", "application/pdf")])];
    h.files["https://blob/quote-attachments/a1"] = await pdfOfPages(MAX_PDF_PAGES + 1);
    const run = makeRun();
    expect(await go({ run })).toMatchObject({ translated: 1, failed: 0 });
    expect(run).not.toHaveBeenCalled();
    expect((await getQuoteTranslations("r1", "he")).pending).toBe(0);
  });
});

describe("monthly cap", () => {
  it("reads its limit from the environment and ignores nonsense", () => {
    expect(quoteTranslationMonthlyLimit(undefined)).toBe(DEFAULT_MONTHLY_LIMIT);
    expect(DEFAULT_MONTHLY_LIMIT).toBe(100);
    expect(quoteTranslationMonthlyLimit("x")).toBe(DEFAULT_MONTHLY_LIMIT);
    expect(quoteTranslationMonthlyLimit("0")).toBe(0);
    expect(quoteTranslationMonthlyLimit("5")).toBe(5);
  });

  it("lets exactly the allowed number of calls through and stops without paying more", async () => {
    process.env.QUOTE_TRANSLATION_MONTHLY_LIMIT = "2";
    const run = makeRun();
    const out = await go({ run });
    expect(out).toEqual({ ok: true, translated: 2, failed: 0, busy: 0, stopped: "monthly_limit" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(h.logs.join("\n")).toContain("quote_translation.monthly_limit_reached");
  });

  it("refuses the whole click when nothing is left", async () => {
    process.env.QUOTE_TRANSLATION_MONTHLY_LIMIT = "0";
    const run = makeRun();
    expect(await go({ run })).toEqual({ ok: false, reason: "monthly_limit" });
    expect(run).not.toHaveBeenCalled();
  });

  it("counts failed calls, and only this calendar month (UTC)", async () => {
    const seed = (attempts: number, createdAt: Date) =>
      h.rows.push({
        id: `s${h.rows.length}`,
        requestDentistId: "rdA",
        language: "he",
        contentHash: `h${h.rows.length}`,
        attempts,
        lockedAt: null,
        completedAt: null,
        errorCode: null,
        resultBlobUrl: null,
        model: null,
        createdAt,
      });
    seed(3, new Date("2027-03-01T00:00:00Z"));
    seed(2, new Date("2027-03-14T09:00:00Z"));
    seed(9, new Date("2027-02-28T23:59:59Z"));
    expect(await quoteTranslationMonthlyUsage(MARCH)).toBe(5);
  });
});

describe("the patient's allowance", () => {
  it("is six quotes a month by default, and can be changed", () => {
    expect(DEFAULT_PATIENT_MONTHLY_LIMIT).toBe(6);
    expect(quoteTranslationPatientLimit(undefined)).toBe(6);
    expect(quoteTranslationPatientLimit("-1")).toBe(6);
    expect(quoteTranslationPatientLimit("2")).toBe(2);
    expect(quoteTranslationPatientLimit("0")).toBe(0);
  });

  it("stops once the patient has had their quotes translated", async () => {
    process.env.QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT = "2";
    const run = makeRun();
    expect(await go({ run })).toEqual({
      ok: true,
      translated: 2,
      failed: 0,
      busy: 0,
      stopped: "patient_limit",
    });
    expect(run).toHaveBeenCalledTimes(2);
    expect(await quoteTranslationPatientUsage("u1", MARCH)).toBe(2);
    // Another click the same month gets nothing more.
    expect(await go({ run })).toEqual({ ok: false, reason: "patient_limit" });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("is per patient, and starts again each calendar month", async () => {
    process.env.QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT = "3";
    await go();
    expect(await quoteTranslationPatientUsage("u1", MARCH)).toBe(3);
    expect(await quoteTranslationPatientUsage("u2", MARCH)).toBe(0);
    expect(await quoteTranslationPatientUsage("u1", new Date("2027-04-01T00:00:00Z"))).toBe(0);
  });

  it("is not used up by a call that failed", async () => {
    const failing = vi.fn(async () => {
      throw new ExtractorError("retryable", "server_error");
    });
    expect(await go({ run: failing })).toMatchObject({ translated: 0, failed: 3 });
    expect(await quoteTranslationPatientUsage("u1", MARCH)).toBe(0);
    expect(await go()).toMatchObject({ translated: 3, failed: 0 });
  });

  it("is reported for the page, with the monthly cap", async () => {
    expect(await quoteTranslationAvailability("u1", MARCH)).toEqual({
      configured: true,
      patientLimitReached: false,
    });
    process.env.QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT = "0";
    expect(await quoteTranslationAvailability("u1", MARCH)).toMatchObject({
      patientLimitReached: true,
    });
    process.env.ANTHROPIC_API_KEY = "";
    expect(await quoteTranslationAvailability("u1", MARCH)).toMatchObject({ configured: false });
  });
});

describe("one call per quote at a time", () => {
  it("skips a quote another click is already translating", async () => {
    await go();
    const row = h.rows[0];
    row.completedAt = null;
    row.resultBlobUrl = null;
    row.lockedAt = MARCH;
    const run = makeRun();
    expect(await go({ run })).toEqual({
      ok: true,
      translated: 0,
      failed: 0,
      busy: 1,
      stopped: null,
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("takes over a call that was abandoned", async () => {
    await go();
    const row = h.rows[0];
    row.completedAt = null;
    row.resultBlobUrl = null;
    row.lockedAt = new Date(MARCH.getTime() - STALE_LOCK_MS - 1000);
    const run = makeRun();
    expect(await go({ run })).toMatchObject({ translated: 1, busy: 0 });
    expect(row.attempts).toBe(2);
  });

  it("lets two simultaneous clicks pay once per quote", async () => {
    const run = makeRun();
    await Promise.all([go({ run }), go({ run })]);
    expect(run).toHaveBeenCalledTimes(3);
  });
});

describe("failures", () => {
  it("record a code, release the lock, count towards the cap and can be retried", async () => {
    h.quotes = [quote("rdA")];
    const failing = vi.fn(async () => {
      throw new ExtractorError("retryable", "rate_limited");
    });
    expect(await go({ run: failing })).toMatchObject({ translated: 0, failed: 1 });
    expect(h.rows[0]).toMatchObject({ attempts: 1, lockedAt: null, errorCode: "rate_limited" });
    expect(h.rows[0].completedAt).toBeNull();
    expect(await quoteTranslationMonthlyUsage(MARCH)).toBe(1);

    expect(await go()).toMatchObject({ translated: 1, failed: 0 });
    expect(h.rows[0]).toMatchObject({ attempts: 2, errorCode: null });
  });

  it("when the result cannot be saved, give the patient nothing and no allowance used", async () => {
    h.quotes = [quote("rdA")];
    h.putFails = true;
    expect(await go()).toMatchObject({ translated: 0, failed: 1 });
    expect(h.rows[0].completedAt).toBeNull();
    expect(await quoteTranslationPatientUsage("u1", MARCH)).toBe(0);
  });
});

describe("logs", () => {
  it("record ids, language and token counts, never the clinic's words", async () => {
    h.quotes = [quote("rdA", {}, [attachment("a1")])];
    h.files["https://blob/quote-attachments/a1"] = IMAGE;
    await go();
    const all = h.logs.join("\n");
    expect(all).toContain("quote_translation.completed");
    expect(all).toContain('"inputTokens":500');
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain("EN:");
    expect(all).not.toContain(IMAGE.data.toString("base64"));
  });
});
