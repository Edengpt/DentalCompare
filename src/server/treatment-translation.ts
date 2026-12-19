import "server-only";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { get, put } from "@vercel/blob";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/log";
import { decryptFile, encryptFile, fileEncryptionKey } from "@/lib/file-crypto";
import { requestBlobDir } from "@/lib/storage";
import { asLocale, type Locale } from "@/i18n/config";
import { readPrivateFile } from "@/server/sealed-files";
import { getExtractor, ExtractorError, type DocumentExtractor } from "@/server/llm";
import { SCHEMA_VERSION, TranslatedPlan } from "@/lib/treatment-translation/schema";
import { InvalidModelOutputError, validateModelOutput } from "@/lib/treatment-translation/validate";
import { MAX_PDF_PAGES, pdfPageCount } from "@/lib/treatment-translation/pdf";

/**
 * Translates a request's treatment plan into each delivered clinic's language.
 *
 * Lifecycle of one TreatmentTranslation row (a "job"):
 *
 *   PENDING -> PROCESSING -> COMPLETED | NEEDS_REVIEW
 *                         -> PENDING again (retryable error, exponential backoff)
 *                         -> FAILED (permanent error, or MAX_ATTEMPTS used up)
 *
 * Started right after delivery (fulfillment.ts schedules it with after()), and
 * picked up by the retry cron when a run failed, timed out or never started.
 * Every transition into PROCESSING is an atomic claim, so the cron and an
 * after() callback can never run the same job at once.
 *
 * Privacy: nothing from the document is logged, only ids, codes, counts and
 * timings. The result is medical content and is stored encrypted under the
 * request's blob folder, where retention and deletion already sweep.
 */

export const MAX_ATTEMPTS = 5;
/** A PROCESSING job older than this was abandoned (function timeout, crash). */
export const STALE_LOCK_MS = 15 * 60 * 1000;

/** Backoff before attempt n+1: 2, 4, 8, 16 minutes. */
export function backoffMs(attempts: number): number {
  return 2 ** attempts * 60 * 1000;
}

export type TranslationErrorCode =
  | "file_missing"
  | "file_replaced"
  | "invalid_pdf"
  | "too_many_pages"
  | "unsupported_content_type"
  | "invalid_model_output"
  | "model_refused"
  | "provider_error"
  | "retries_exhausted";

class JobError extends Error {
  constructor(
    readonly code: TranslationErrorCode,
    readonly retryable: boolean,
    readonly detail?: string,
  ) {
    super(code);
  }
}

type LoadedFile = { data: Buffer; contentType: string };

export function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** The clinic languages a request was delivered in, deduplicated. */
async function deliveredLocales(requestId: string): Promise<Locale[]> {
  const rows = await db.requestDentist.findMany({
    where: { requestId, emailSent: true },
    select: { dentist: { select: { locale: true } } },
  });
  return [...new Set(rows.map((r) => asLocale(r.dentist.locale)))];
}

/**
 * Creates (or finds) one job per clinic language for the request's current
 * treatment file, then runs the ones still waiting.
 *
 * Idempotent: the unique (request, file hash, language, schema) key means a
 * second call finds the same rows, and a finished job is never re-run.
 */
export async function runTranslationsForRequest(
  requestId: string,
  extractor?: DocumentExtractor,
): Promise<void> {
  const request = await db.request.findUnique({
    where: { id: requestId },
    select: { treatmentFileUrl: true },
  });
  if (!request?.treatmentFileUrl) return;

  const locales = await deliveredLocales(requestId);
  if (locales.length === 0) return;

  const file = await readPrivateFile(request.treatmentFileUrl);
  if (!file) {
    logEvent("warn", "translation.file_unreadable", { requestId });
    return;
  }
  const fileSha256 = sha256(file.data);

  for (const targetLanguage of locales) {
    const job = await db.treatmentTranslation.upsert({
      where: {
        requestId_fileSha256_targetLanguage_schemaVersion: {
          requestId,
          fileSha256,
          targetLanguage,
          schemaVersion: SCHEMA_VERSION,
        },
      },
      create: { requestId, fileSha256, targetLanguage, schemaVersion: SCHEMA_VERSION },
      update: {},
      select: { id: true, status: true },
    });
    if (job.status === "PENDING") {
      await processTranslationJob(job.id, { file, extractor });
    }
  }
}

/** Schedules runTranslationsForRequest after the current response is sent. */
export function scheduleTranslations(requestId: string): void {
  // Optional feature (env.ts): without a key every attempt would fail and burn
  // its retries, so nothing is started and nothing is marked failed.
  if (!process.env.ANTHROPIC_API_KEY) return;
  const run = async () => {
    try {
      await runTranslationsForRequest(requestId);
    } catch (err) {
      // The retry cron picks up whatever this left unfinished.
      logEvent("error", "translation.schedule_failed", {
        requestId,
        error: err instanceof Error ? err.name : "unknown",
      });
    }
  };
  try {
    after(run);
  } catch {
    // Outside a request (a script, a test): leave it to the retry cron rather
    // than block the caller on a model call.
    logEvent("warn", "translation.schedule_deferred", { requestId });
  }
}

/** Turns any failure into a job error with a fixed code. */
function toJobError(err: unknown): JobError {
  if (err instanceof JobError) return err;
  if (err instanceof InvalidModelOutputError) return new JobError("invalid_model_output", true);
  if (err instanceof ExtractorError) {
    if (err.kind === "refused") return new JobError("model_refused", false, err.code);
    if (err.code === "unsupported_content_type") {
      return new JobError("unsupported_content_type", false);
    }
    return new JobError("provider_error", err.kind === "retryable", err.code);
  }
  return new JobError("provider_error", true, err instanceof Error ? err.name : "unknown");
}

async function checkDocument(file: LoadedFile): Promise<void> {
  if (file.contentType !== "application/pdf") return;
  const pages = await pdfPageCount(file.data);
  if (pages === null) throw new JobError("invalid_pdf", false);
  if (pages > MAX_PDF_PAGES) throw new JobError("too_many_pages", false);
}

async function storeResult(
  requestId: string,
  fileSha256: string,
  targetLanguage: string,
  plan: TranslatedPlan,
): Promise<string> {
  const json = Buffer.from(JSON.stringify(plan), "utf8");
  const key = fileEncryptionKey();
  // Without a key (local dev, CI) the result is stored as it is, as uploads
  // are; production cannot start without one (see env.ts).
  const body = key ? encryptFile(json, key) : json;
  const path = `${requestBlobDir(requestId)}translations/${fileSha256.slice(0, 16)}-${targetLanguage}-v${SCHEMA_VERSION}.json`;
  const blob = await put(path, body, {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: true,
  });
  return blob.url;
}

export type ProcessOutcome = "skipped" | "completed" | "needs_review" | "retry" | "failed";

/**
 * Runs one job if it can be claimed. Never throws: every failure ends in a
 * recorded state the clinic page and the cron can act on.
 */
export async function processTranslationJob(
  jobId: string,
  opts: { file?: LoadedFile; extractor?: DocumentExtractor; now?: Date } = {},
): Promise<ProcessOutcome> {
  const now = opts.now ?? new Date();
  const claim = await db.treatmentTranslation.updateMany({
    where: {
      id: jobId,
      OR: [
        { status: "PENDING", nextAttemptAt: { lte: now } },
        { status: "PROCESSING", lockedAt: { lt: new Date(now.getTime() - STALE_LOCK_MS) } },
      ],
    },
    data: { status: "PROCESSING", lockedAt: now, attempts: { increment: 1 } },
  });
  if (claim.count === 0) return "skipped";

  const job = await db.treatmentTranslation.findUnique({
    where: { id: jobId },
    select: {
      requestId: true,
      fileSha256: true,
      targetLanguage: true,
      attempts: true,
      request: { select: { treatmentFileUrl: true } },
    },
  });
  if (!job) return "skipped";

  const started = Date.now();
  const base = { jobId, requestId: job.requestId, targetLanguage: job.targetLanguage };

  try {
    let file = opts.file;
    if (!file) {
      const url = job.request.treatmentFileUrl;
      file = (url ? await readPrivateFile(url) : null) ?? undefined;
    }
    if (!file) throw new JobError("file_missing", false);
    if (sha256(file.data) !== job.fileSha256) throw new JobError("file_replaced", false);
    await checkDocument(file);

    const extractor = opts.extractor ?? getExtractor();
    const result = await extractor.extract({
      bytes: file.data,
      contentType: file.contentType,
      targetLanguage: asLocale(job.targetLanguage),
    });
    const plan = validateModelOutput(result.raw, job.targetLanguage);
    const resultBlobUrl = await storeResult(
      job.requestId,
      job.fileSha256,
      job.targetLanguage,
      plan,
    );

    const status = plan.requiresHumanReview ? "NEEDS_REVIEW" : "COMPLETED";
    await db.treatmentTranslation.update({
      where: { id: jobId },
      data: {
        status,
        resultBlobUrl,
        sourceLanguage: plan.sourceLanguage,
        requiresHumanReview: plan.requiresHumanReview,
        model: result.model,
        errorCode: null,
        lockedAt: null,
      },
    });
    logEvent("info", "translation.completed", {
      ...base,
      status,
      items: plan.items.length,
      itemsNeedingReview: plan.items.filter((i) => i.needsReview).length,
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      ms: Date.now() - started,
    });
    return status === "COMPLETED" ? "completed" : "needs_review";
  } catch (err) {
    const e = toJobError(err);
    const exhausted = job.attempts >= MAX_ATTEMPTS;
    const retry = e.retryable && !exhausted;
    await db.treatmentTranslation.update({
      where: { id: jobId },
      data: retry
        ? {
            status: "PENDING",
            nextAttemptAt: new Date(now.getTime() + backoffMs(job.attempts)),
            errorCode: e.code,
            lockedAt: null,
          }
        : {
            status: "FAILED",
            errorCode: e.retryable ? "retries_exhausted" : e.code,
            lockedAt: null,
          },
    });
    logEvent(retry ? "warn" : "error", "translation.failed", {
      ...base,
      code: e.code,
      detail: e.detail,
      attempt: job.attempts,
      willRetry: retry,
      ms: Date.now() - started,
    });
    return retry ? "retry" : "failed";
  }
}

/**
 * The cron's work: due retries, abandoned jobs, and delivered requests that
 * never got a job at all (after() cut short, or delivered before this existed).
 * Bounded per run so one tick stays inside the function's time limit.
 */
export async function retryDueTranslations(
  opts: { now?: Date; limit?: number } = {},
): Promise<{ jobs: number; requests: number }> {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 5;

  const due = await db.treatmentTranslation.findMany({
    where: {
      OR: [
        { status: "PENDING", nextAttemptAt: { lte: now } },
        { status: "PROCESSING", lockedAt: { lt: new Date(now.getTime() - STALE_LOCK_MS) } },
      ],
    },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
    select: { id: true },
  });
  for (const job of due) await processTranslationJob(job.id, { now });

  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const untouched = await db.request.findMany({
    where: {
      status: "SENT",
      sentAt: { gte: weekAgo },
      treatmentFileUrl: { not: "" },
      translations: { none: {} },
    },
    take: Math.max(0, limit - due.length),
    select: { id: true },
  });
  for (const r of untouched) await runTranslationsForRequest(r.id);

  return { jobs: due.length, requests: untouched.length };
}

// --- Reading, for the clinic --------------------------------------------------

export type ClinicTranslationView = {
  status: "NONE" | "PENDING" | "PROCESSING" | "COMPLETED" | "NEEDS_REVIEW" | "FAILED";
  errorCode: string | null;
  plan: TranslatedPlan | null;
};

/**
 * The request-delivery row, if this clinic may see it. Same rule as the
 * clinic request page and /api/files: delivered to this clinic, or nothing.
 */
async function deliveredRow(requestDentistId: string, clinicId: string) {
  const rd = await db.requestDentist.findUnique({
    where: { id: requestDentistId },
    select: {
      requestId: true,
      dentistId: true,
      emailSent: true,
      dentist: { select: { locale: true } },
    },
  });
  if (!rd || rd.dentistId !== clinicId || !rd.emailSent) return null;
  return rd;
}

async function latestJob(requestId: string, targetLanguage: string) {
  return db.treatmentTranslation.findFirst({
    where: { requestId, targetLanguage, schemaVersion: SCHEMA_VERSION },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      status: true,
      errorCode: true,
      resultBlobUrl: true,
      nextAttemptAt: true,
      lockedAt: true,
    },
  });
}

async function readResult(url: string): Promise<TranslatedPlan | null> {
  const blob = await get(url, { access: "private" });
  if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
  const stored = Buffer.from(await new Response(blob.stream).arrayBuffer());
  const parsed = TranslatedPlan.safeParse(JSON.parse(decryptFile(stored).toString("utf8")));
  return parsed.success ? parsed.data : null;
}

/** null = not this clinic's request (answer 404). */
export async function getTranslationForClinic(
  requestDentistId: string,
  clinicId: string,
): Promise<ClinicTranslationView | null> {
  const rd = await deliveredRow(requestDentistId, clinicId);
  if (!rd) return null;
  const job = await latestJob(rd.requestId, asLocale(rd.dentist.locale));
  if (!job) {
    // Delivery's after() never got to it. Start it now rather than make the
    // clinic wait for the daily cron.
    scheduleTranslations(rd.requestId);
    return { status: "NONE", errorCode: null, plan: null };
  }
  if (isDueOrStale(job)) scheduleTranslations(rd.requestId);
  const plan = job.resultBlobUrl ? await readResult(job.resultBlobUrl) : null;
  return { status: job.status, errorCode: job.errorCode, plan };
}

/**
 * Whether a job is waiting on nobody: a retry whose time has come, or a run
 * abandoned mid-way. Viewing the page restarts it. Safe to fire on every poll,
 * because a job can only be claimed once.
 */
function isDueOrStale(job: { status: string; nextAttemptAt: Date; lockedAt: Date | null }) {
  const now = Date.now();
  if (job.status === "PENDING") return job.nextAttemptAt.getTime() <= now;
  if (job.status === "PROCESSING") {
    return job.lockedAt !== null && job.lockedAt.getTime() < now - STALE_LOCK_MS;
  }
  return false;
}

/**
 * A clinic's "try again" on a failed (or never started) translation. Resets
 * the attempt count, so it buys a full new set of retries. Callers rate-limit.
 * Returns false when the request is not this clinic's.
 */
export async function requestRetryForClinic(
  requestDentistId: string,
  clinicId: string,
): Promise<boolean> {
  const rd = await deliveredRow(requestDentistId, clinicId);
  if (!rd) return false;
  const job = await latestJob(rd.requestId, asLocale(rd.dentist.locale));
  if (job && job.status !== "FAILED") return true; // already done or under way

  if (job) {
    await db.treatmentTranslation.updateMany({
      where: { id: job.id, status: "FAILED" },
      data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), errorCode: null },
    });
  }
  scheduleTranslations(rd.requestId);
  return true;
}
