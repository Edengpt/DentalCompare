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
 * Translates a request's treatment plan into a clinic's language, on demand.
 *
 * Lifecycle of one TreatmentTranslation row (a "job"):
 *
 *   PENDING -> PROCESSING -> COMPLETED | NEEDS_REVIEW
 *                         -> PENDING again (retryable error, exponential backoff)
 *                         -> FAILED (permanent error, or MAX_ATTEMPTS used up)
 *
 * Nothing is translated until a clinic asks. Opening a request only shows the
 * original file and, if one is allowed, a button; pressing it creates the job
 * and runs it after the response (after()), so the response is not held up.
 * A clinic that never presses costs nothing. The retry cron and later page
 * views carry on a job that was pressed and then failed, timed out or came
 * due again. Every transition into PROCESSING is an atomic claim, so they can
 * never run the same job at once.
 *
 * Spend is capped twice. At most TRANSLATION_MONTHLY_LIMIT model calls per
 * calendar month (UTC) for everyone, and at most TRANSLATION_CLINIC_MONTHLY_LIMIT
 * translations per clinic per month. A translation is charged to the clinic
 * whose press made it; a second clinic in the same language reuses the result
 * for free. Over a cap the clinic sees the original file and a message, and can
 * press again once there is room.
 *
 * Privacy: nothing from the document is logged, only ids, codes, counts and
 * timings. The result is medical content and is stored encrypted under the
 * request's blob folder, where retention and deletion already sweep.
 */

export const MAX_ATTEMPTS = 5;
export const MONTHLY_LIMIT_CODE = "monthly_limit_reached";
/**
 * Model calls allowed per month when TRANSLATION_MONTHLY_LIMIT is unset.
 * At roughly 0.13 USD a translation that is about 13 USD a month.
 */
export const DEFAULT_MONTHLY_LIMIT = 100;
/** Translations one clinic may start per month when the variable is unset. */
export const DEFAULT_CLINIC_MONTHLY_LIMIT = 10;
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
  | "retries_exhausted"
  | typeof MONTHLY_LIMIT_CODE;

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

/** The monthly cap on model calls. Invalid values fall back to the default. */
export function monthlyLimit(raw: string | undefined = process.env.TRANSLATION_MONTHLY_LIMIT) {
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MONTHLY_LIMIT;
}

function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Model calls made this month: the attempts of every job created since the
 * month began. Attempts are counted when a job is claimed, so a run that fails
 * before reaching the model counts too. That errs towards spending less, which
 * is the right side to err on. Jobs run at the same moment can overshoot the
 * cap by a few calls.
 */
export async function monthlyUsage(now: Date = new Date()): Promise<number> {
  const sum = await db.treatmentTranslation.aggregate({
    where: { createdAt: { gte: monthStart(now) } },
    _sum: { attempts: true },
  });
  return sum._sum.attempts ?? 0;
}

/** The cap on translations one clinic may start per month. */
export function clinicMonthlyLimit(
  raw: string | undefined = process.env.TRANSLATION_CLINIC_MONTHLY_LIMIT,
) {
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_CLINIC_MONTHLY_LIMIT;
}

/**
 * Translations this clinic has started and been given this calendar month,
 * plus one being made right now. A call that failed is not counted: it gave the
 * clinic nothing, so a fault on our side does not cost it its allowance. The
 * overall monthly cap still counts it, which is what bounds a loop of failures.
 */
export async function clinicMonthlyUsage(
  clinicId: string,
  now: Date = new Date(),
): Promise<number> {
  return db.treatmentTranslation.count({
    where: {
      startedByDentistId: clinicId,
      OR: [
        { completedAt: { gte: monthStart(now) } },
        {
          completedAt: null,
          status: "PROCESSING",
          lockedAt: { gte: new Date(now.getTime() - STALE_LOCK_MS) },
        },
      ],
    },
  });
}

type EnsuredJob = { id: string; status: string; file: LoadedFile };

/**
 * Finds or creates the job for this request's current treatment file in one
 * language, charged to `startedBy` when it is new. Null when the file cannot be
 * read. Idempotent: the unique (request, file hash, language, schema) key means
 * a second call finds the same row, and a finished job is never re-run.
 */
async function ensureJob(
  requestId: string,
  targetLanguage: Locale,
  startedBy: string | null,
): Promise<EnsuredJob | null> {
  const request = await db.request.findUnique({
    where: { id: requestId },
    select: { treatmentFileUrl: true },
  });
  if (!request?.treatmentFileUrl) return null;

  const file = await readPrivateFile(request.treatmentFileUrl);
  if (!file) {
    logEvent("warn", "translation.file_unreadable", { requestId });
    return null;
  }
  const fileSha256 = sha256(file.data);
  const job = await db.treatmentTranslation.upsert({
    where: {
      requestId_fileSha256_targetLanguage_schemaVersion: {
        requestId,
        fileSha256,
        targetLanguage,
        schemaVersion: SCHEMA_VERSION,
      },
    },
    create: {
      requestId,
      fileSha256,
      targetLanguage,
      schemaVersion: SCHEMA_VERSION,
      startedByDentistId: startedBy,
    },
    update: {},
    select: { id: true, status: true },
  });
  return { ...job, file };
}

/** Creates the job if needed and runs it now, if it is waiting. */
export async function runTranslationForLanguage(
  requestId: string,
  targetLanguage: Locale,
  extractor?: DocumentExtractor,
  startedBy: string | null = null,
): Promise<void> {
  const job = await ensureJob(requestId, targetLanguage, startedBy);
  if (job?.status === "PENDING") {
    await processTranslationJob(job.id, { file: job.file, extractor });
  }
}

/** Runs a task after the current response is sent, so the response is not held up. */
function afterResponse(task: () => Promise<void>, context: Record<string, unknown>): void {
  const run = async () => {
    try {
      await task();
    } catch (err) {
      // The retry cron picks up whatever this left unfinished.
      logEvent("error", "translation.schedule_failed", {
        ...context,
        error: err instanceof Error ? err.name : "unknown",
      });
    }
  };
  try {
    after(run);
  } catch {
    // Outside a request (a script, a test): leave it to the retry cron rather
    // than block the caller on a model call.
    logEvent("warn", "translation.schedule_deferred", context);
  }
}

/**
 * Carries on a job that already exists: a retry that has come due, or one
 * abandoned mid-way. Never starts a translation nobody pressed for.
 */
function scheduleJob(jobId: string): void {
  // Optional feature (env.ts): without a key every attempt would fail and burn
  // its retries, so nothing is started and nothing is marked failed.
  if (!process.env.ANTHROPIC_API_KEY) return;
  afterResponse(async () => void (await processTranslationJob(jobId)), { jobId });
}

/**
 * A clinic's press. The job is created before this returns, so the page sees it
 * at once, and runs after the response.
 */
export async function startTranslation(
  requestId: string,
  targetLanguage: Locale,
  startedBy: string,
): Promise<"started" | "file_missing"> {
  const job = await ensureJob(requestId, targetLanguage, startedBy);
  if (!job) return "file_missing";
  if (job.status === "PENDING") {
    afterResponse(async () => void (await processTranslationJob(job.id, { file: job.file })), {
      requestId,
      jobId: job.id,
    });
  }
  return "started";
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

export type ProcessOutcome =
  "skipped" | "limited" | "completed" | "needs_review" | "retry" | "failed";

/**
 * Runs one job if it can be claimed. Never throws: every failure ends in a
 * recorded state the clinic page and the cron can act on.
 */
export async function processTranslationJob(
  jobId: string,
  opts: { file?: LoadedFile; extractor?: DocumentExtractor; now?: Date } = {},
): Promise<ProcessOutcome> {
  const now = opts.now ?? new Date();

  // The cap is checked before the claim, so a job over the limit costs nothing
  // and keeps its attempt count. Only waiting jobs are stopped; one already
  // being worked on is allowed to finish.
  const limit = monthlyLimit();
  const used = await monthlyUsage(now);
  if (used >= limit) {
    const stopped = await db.treatmentTranslation.updateMany({
      where: { id: jobId, status: "PENDING" },
      data: { status: "FAILED", errorCode: MONTHLY_LIMIT_CODE, lockedAt: null },
    });
    if (stopped.count > 0) {
      // "error" so it reaches Sentry: someone should know translation paused.
      logEvent("error", "translation.monthly_limit_reached", { jobId, used, limit });
      return "limited";
    }
    return "skipped";
  }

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
        completedAt: now,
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
 * The cron's work: retries whose backoff has run out and jobs abandoned
 * mid-way. It never starts a translation nobody has asked for. Bounded per
 * run so one tick stays inside the function's time limit.
 */
export async function retryDueTranslations(
  opts: { now?: Date; limit?: number } = {},
): Promise<{ jobs: number }> {
  const now = opts.now ?? new Date();
  const due = await db.treatmentTranslation.findMany({
    where: {
      OR: [
        { status: "PENDING", nextAttemptAt: { lte: now } },
        { status: "PROCESSING", lockedAt: { lt: new Date(now.getTime() - STALE_LOCK_MS) } },
      ],
    },
    orderBy: { nextAttemptAt: "asc" },
    take: opts.limit ?? 5,
    select: { id: true },
  });
  for (const job of due) await processTranslationJob(job.id, { now });
  return { jobs: due.length };
}

// --- Reading, and asking, for the clinic ----------------------------------------

/** Why a press would not start a translation. */
export type StartBlock = "unavailable" | "monthly_limit" | "clinic_limit";

export type ClinicTranslationView = {
  status: "NONE" | "PENDING" | "PROCESSING" | "COMPLETED" | "NEEDS_REVIEW" | "FAILED";
  errorCode: string | null;
  plan: TranslatedPlan | null;
  /** Pressing now would start a translation. Only ever true for NONE and FAILED. */
  canStart: boolean;
  /** Why it would not, when it would not and pressing could ever help. */
  blocked: StartBlock | null;
  /** Translations this clinic may still start this month, when it could start one. */
  remaining: number | null;
};

/** A failure that pressing again cannot fix. */
const PERMANENT_ERRORS = new Set<string>([
  "file_missing",
  "file_replaced",
  "invalid_pdf",
  "too_many_pages",
  "unsupported_content_type",
  "model_refused",
]);

/**
 * Whether this clinic may start a translation now, and if so how many it has
 * left. Checks the cheapest things first and reads the database only as needed.
 */
async function startGate(
  clinicId: string,
  now: Date = new Date(),
): Promise<{ ok: true; remaining: number } | { ok: false; reason: StartBlock }> {
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, reason: "unavailable" };
  if ((await monthlyUsage(now)) >= monthlyLimit()) return { ok: false, reason: "monthly_limit" };
  const limit = clinicMonthlyLimit();
  const used = await clinicMonthlyUsage(clinicId, now);
  if (used >= limit) return { ok: false, reason: "clinic_limit" };
  return { ok: true, remaining: limit - used };
}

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

  // Looking never starts a translation. It only carries on one that was pressed
  // for and is due or stuck.
  if (job && isDueOrStale(job)) scheduleJob(job.id);

  const status = job?.status ?? "NONE";
  const plan = job?.resultBlobUrl ? await readResult(job.resultBlobUrl) : null;
  const view = {
    status,
    errorCode: job?.errorCode ?? null,
    plan,
    canStart: false,
    blocked: null,
    remaining: null,
  } satisfies ClinicTranslationView;

  const startable =
    status === "NONE" || (status === "FAILED" && !PERMANENT_ERRORS.has(job?.errorCode ?? ""));
  if (!startable) return view;

  const gate = await startGate(clinicId);
  return gate.ok
    ? { ...view, canStart: true, remaining: gate.remaining }
    : { ...view, blocked: gate.reason };
}

/** Back to waiting, with a full set of attempts, charged to the clinic asking. */
async function requeue(jobId: string, startedBy: string) {
  await db.treatmentTranslation.updateMany({
    where: { id: jobId, status: "FAILED" },
    data: {
      status: "PENDING",
      attempts: 0,
      nextAttemptAt: new Date(),
      errorCode: null,
      startedByDentistId: startedBy,
      completedAt: null,
    },
  });
}

/**
 * Whether a job is waiting on nobody: a retry whose time has come, or a run
 * abandoned mid-way. Safe to check on every poll, because a job can only be
 * claimed once.
 */
function isDueOrStale(job: { status: string; nextAttemptAt: Date; lockedAt: Date | null }) {
  const now = Date.now();
  if (job.status === "PENDING") return job.nextAttemptAt.getTime() <= now;
  if (job.status === "PROCESSING") {
    return job.lockedAt !== null && job.lockedAt.getTime() < now - STALE_LOCK_MS;
  }
  return false;
}

export type StartOutcome =
  { ok: true } | { ok: false; reason: "not_found" | "file_missing" | StartBlock };

/**
 * A clinic's press on "translate": the first translation of this plan in the
 * clinic's language, or a new try after one failed. Callers rate-limit.
 *
 * Costs nothing, and uses none of the clinic's allowance, when the translation
 * already exists or is being made: a second clinic in the same language reads
 * the first one's. Only a press that starts a call is charged.
 */
export async function requestTranslationForClinic(
  requestDentistId: string,
  clinicId: string,
): Promise<StartOutcome> {
  const rd = await deliveredRow(requestDentistId, clinicId);
  if (!rd) return { ok: false, reason: "not_found" };
  const locale = asLocale(rd.dentist.locale);
  const job = await latestJob(rd.requestId, locale);
  if (job && job.status !== "FAILED") return { ok: true };
  if (job && PERMANENT_ERRORS.has(job.errorCode ?? "")) return { ok: true };

  const gate = await startGate(clinicId);
  if (!gate.ok) return { ok: false, reason: gate.reason };

  if (job) {
    await requeue(job.id, clinicId);
    scheduleJob(job.id);
    return { ok: true };
  }
  const started = await startTranslation(rd.requestId, locale, clinicId);
  return started === "started" ? { ok: true } : { ok: false, reason: "file_missing" };
}
