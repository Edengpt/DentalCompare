import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/log";
import { monthStart, nextMonthStart, parseMonthlyLimit } from "@/lib/monthly-limit";
import { requestBlobDir } from "@/lib/storage";
import { pdfPageCount } from "@/lib/treatment-translation/pdf";
import type { Locale } from "@/i18n/config";
import { readEncryptedJson, storeEncryptedJson } from "@/server/encrypted-json";
import { readPrivateFile } from "@/server/sealed-files";
import {
  explainTreatment,
  type ExplainRun,
  type TreatmentExplanation,
} from "@/server/explain-treatment";

/**
 * The patient's "explain my treatment plan" button, with its limits.
 *
 * Each call to the model is paid for, so a click goes through these gates, in
 * this order. The first that stops it decides the answer:
 *
 *  1. The request must have been sent. A draft is not explained.
 *  2. Already explained? The saved answer is returned: free, and it does not use
 *     up the patient's daily allowance.
 *  3. The feature must be configured (an API key).
 *  4. The file must be short: at most EXPLAIN_MAX_PDF_PAGES pages for a PDF.
 *  5. The monthly cap on model calls (EXPLAIN_MONTHLY_LIMIT) must have room.
 *  6. The patient's own allowance for the month (EXPLAIN_PATIENT_MONTHLY_LIMIT,
 *     default 1) must have room.
 *  7. Only one call per file at a time.
 *
 * The answer is medical content, so it is stored encrypted in the private blob
 * store under the request's folder (retention and deletion sweep it); the
 * database row holds only bookkeeping.
 */

/** Longest PDF the button will read. A treatment plan is one to three pages. */
export const EXPLAIN_MAX_PDF_PAGES = 3;
/** Model calls allowed per month when EXPLAIN_MONTHLY_LIMIT is unset. */
export const DEFAULT_EXPLAIN_MONTHLY_LIMIT = 100;
/** Explanations one patient may have per calendar month when the variable is unset. */
export const DEFAULT_EXPLAIN_PATIENT_MONTHLY_LIMIT = 1;
/** A call still marked running after this long was abandoned. */
export const EXPLAIN_STALE_LOCK_MS = 5 * 60 * 1000;

export function explainMonthlyLimit(raw: string | undefined = process.env.EXPLAIN_MONTHLY_LIMIT) {
  return parseMonthlyLimit(raw, DEFAULT_EXPLAIN_MONTHLY_LIMIT);
}

export function explainPatientLimit(
  raw: string | undefined = process.env.EXPLAIN_PATIENT_MONTHLY_LIMIT,
) {
  return parseMonthlyLimit(raw, DEFAULT_EXPLAIN_PATIENT_MONTHLY_LIMIT);
}

/**
 * Explanations this patient has had this calendar month, across all their
 * requests and languages: the ones they were given, plus one being made right
 * now. A call that failed is not counted (it did not give them anything), so a
 * fault on our side does not cost the patient their allowance. The cap above
 * still counts it, which is what bounds a loop of failures.
 *
 * `except` leaves out the file being asked about, so a second click on a call
 * already running is answered "busy" rather than "used up". Two clicks at the
 * same moment on different requests can both get through.
 */
export async function explainPatientUsage(
  userId: string,
  now: Date = new Date(),
  except?: { requestId: string; fileUrl: string; language: string },
): Promise<number> {
  return db.treatmentExplanation.count({
    where: {
      request: { userId },
      ...(except ? { NOT: except } : {}),
      OR: [
        { completedAt: { gte: monthStart(now) } },
        { completedAt: null, lockedAt: { gte: new Date(now.getTime() - EXPLAIN_STALE_LOCK_MS) } },
      ],
    },
  });
}

/**
 * Model calls made this month: the attempts of every row created since the
 * month began, failed ones included, because a failed call can still be billed.
 * Calls running at the same moment can overshoot the cap by a few.
 */
export async function explainMonthlyUsage(now: Date = new Date()): Promise<number> {
  const sum = await db.treatmentExplanation.aggregate({
    where: { createdAt: { gte: monthStart(now) } },
    _sum: { attempts: true },
  });
  return sum._sum.attempts ?? 0;
}

/** Whether a click could start a paid call right now. Used to hide the button. */
export async function explainAvailable(): Promise<boolean> {
  if (!process.env.ANTHROPIC_API_KEY) return false;
  return (await explainMonthlyUsage()) < explainMonthlyLimit();
}

const StoredExplanation = z.object({
  treatments: z.array(z.object({ name: z.string(), explanation: z.string() })),
  questions: z.array(z.string()),
  isReadable: z.boolean(),
});

/** The saved explanation of this file in this language, if there is one. */
export async function getCachedExplanation(
  requestId: string,
  fileUrl: string,
  language: Locale,
): Promise<TreatmentExplanation | null> {
  if (!fileUrl) return null;
  const row = await db.treatmentExplanation.findUnique({
    where: { requestId_fileUrl_language: { requestId, fileUrl, language } },
    select: { resultBlobUrl: true },
  });
  if (!row?.resultBlobUrl) return null;
  const parsed = StoredExplanation.safeParse(await readEncryptedJson(row.resultBlobUrl));
  return parsed.success ? parsed.data : null;
}

export type ExplainStop =
  | "not_sent"
  | "no_file"
  | "unavailable"
  | "unreadable_file"
  | "too_long"
  | "monthly_limit"
  | "rate_limited"
  | "busy"
  | "failed";

export type ExplainOutcome =
  | { ok: true; explanation: TreatmentExplanation; cached: boolean }
  | { ok: false; reason: ExplainStop; retryAfterMs?: number };

type ExplainRequest = { id: string; status: string; treatmentFileUrl: string };

function errorCodeOf(err: unknown): string {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" ? `http_${status}` : "error";
}

export async function explainForPatient(args: {
  request: ExplainRequest;
  userId: string;
  language: Locale;
  /** Test seam: the paid call. */
  run?: typeof explainTreatment;
  now?: Date;
}): Promise<ExplainOutcome> {
  const { request, userId, language } = args;
  const now = args.now ?? new Date();
  const run = args.run ?? explainTreatment;

  if (request.status === "DRAFT") return { ok: false, reason: "not_sent" };
  if (!request.treatmentFileUrl) return { ok: false, reason: "no_file" };
  const fileUrl = request.treatmentFileUrl;

  const cached = await getCachedExplanation(request.id, fileUrl, language);
  if (cached) return { ok: true, explanation: cached, cached: true };

  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, reason: "unavailable" };

  const file = await readPrivateFile(fileUrl);
  if (!file) return { ok: false, reason: "unreadable_file" };
  if (file.contentType === "application/pdf") {
    const pages = await pdfPageCount(file.data);
    if (pages === null) return { ok: false, reason: "unreadable_file" };
    if (pages > EXPLAIN_MAX_PDF_PAGES) return { ok: false, reason: "too_long" };
  }

  const limit = explainMonthlyLimit();
  const used = await explainMonthlyUsage(now);
  if (used >= limit) {
    // "error" so it reaches Sentry: someone should know the button went dark.
    logEvent("error", "explain.monthly_limit_reached", { used, limit });
    return { ok: false, reason: "monthly_limit" };
  }

  // The patient's own allowance. Counted from what they were actually given,
  // so a refused or failed click never uses it up.
  const patientUsed = await explainPatientUsage(userId, now, {
    requestId: request.id,
    fileUrl,
    language,
  });
  if (patientUsed >= explainPatientLimit()) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfterMs: nextMonthStart(now).getTime() - now.getTime(),
    };
  }

  const row = await db.treatmentExplanation.upsert({
    where: { requestId_fileUrl_language: { requestId: request.id, fileUrl, language } },
    create: { requestId: request.id, fileUrl, language },
    update: {},
    select: { id: true },
  });
  const claim = await db.treatmentExplanation.updateMany({
    where: {
      id: row.id,
      resultBlobUrl: null,
      OR: [
        { lockedAt: null },
        { lockedAt: { lt: new Date(now.getTime() - EXPLAIN_STALE_LOCK_MS) } },
      ],
    },
    data: { lockedAt: now, attempts: { increment: 1 } },
  });
  if (claim.count === 0) {
    // Another click got there first. If it has finished, that is the answer.
    const done = await getCachedExplanation(request.id, fileUrl, language);
    return done ? { ok: true, explanation: done, cached: true } : { ok: false, reason: "busy" };
  }

  const started = Date.now();
  let result: ExplainRun;
  try {
    result = await run(file, language);
  } catch (err) {
    const code = errorCodeOf(err);
    await db.treatmentExplanation.update({
      where: { id: row.id },
      data: { lockedAt: null, errorCode: code },
    });
    // Ids, a code and a time. Never the file, never the model's words.
    logEvent("error", "explain.failed", {
      requestId: request.id,
      language,
      code,
      ms: Date.now() - started,
    });
    return { ok: false, reason: "failed" };
  }

  try {
    const name = createHash("sha256").update(fileUrl).digest("hex").slice(0, 16);
    const resultBlobUrl = await storeEncryptedJson(
      `${requestBlobDir(request.id)}explanations/${name}-${language}.json`,
      result.explanation,
    );
    await db.treatmentExplanation.update({
      where: { id: row.id },
      data: {
        resultBlobUrl,
        model: result.model,
        lockedAt: null,
        errorCode: null,
        completedAt: now,
      },
    });
  } catch (err) {
    // The model answered and was paid for, but the answer could not be kept.
    // The patient still gets it; the next click pays again, which is why this
    // is logged loudly.
    logEvent("error", "explain.store_failed", {
      requestId: request.id,
      error: err instanceof Error ? err.name : "unknown",
    });
    await db.treatmentExplanation
      .update({
        where: { id: row.id },
        // The patient was given the answer, so it counts against their allowance.
        data: { lockedAt: null, errorCode: "store_failed", completedAt: now },
      })
      .catch(() => undefined);
    return { ok: true, explanation: result.explanation, cached: false };
  }

  logEvent("info", "explain.completed", {
    requestId: request.id,
    language,
    model: result.model,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    treatments: result.explanation.treatments.length,
    ms: Date.now() - started,
  });
  return { ok: true, explanation: result.explanation, cached: false };
}
