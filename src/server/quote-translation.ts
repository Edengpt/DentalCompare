import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/log";
import { monthStart, parseMonthlyLimit } from "@/lib/monthly-limit";
import { requestBlobDir } from "@/lib/storage";
import { pdfPageCount } from "@/lib/treatment-translation/pdf";
import {
  StoredQuoteTranslation,
  toView,
  type DocumentSkip,
  type QuoteTranslationView,
} from "@/lib/quote-translation/schema";
import type { Locale } from "@/i18n/config";
import { readEncryptedJson, storeEncryptedJson } from "@/server/encrypted-json";
import { readPrivateFile } from "@/server/sealed-files";
import { ExtractorError } from "@/server/llm/types";
import type { PrivateFile } from "@/server/explain-treatment";
import { translateQuoteContent, type QuoteTranslateRun } from "@/server/quote-translate-model";

/**
 * Reads a clinic's quote in the patient's language, on the patient's request.
 *
 * What is translated is only what the clinic wrote itself: its note, its
 * warranty note, treatment names it typed by hand, and the documents it
 * attached (read as text, never converted into another file). The result is
 * plain text shown in the comparison table beside the original.
 *
 * Every quote is translated at most once per language: the saved translation
 * is matched against a hash of exactly what was translated, so it is reused for
 * free until the clinic changes its quote.
 *
 * Gates, in order. Each translation is one paid call, so a quote that would
 * pass none of them is never sent:
 *
 *  1. The feature must be configured (an API key).
 *  2. Only quotes with something to translate, and not translated already.
 *  3. The monthly cap on model calls, for everyone (QUOTE_TRANSLATION_MONTHLY_LIMIT).
 *  4. The patient's own allowance for the month (QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT).
 *  5. One call per quote at a time.
 *  6. Per document: a PDF of at most 3 pages, at most 3 documents a quote and
 *     20 MB in all. A document over a limit is left out and says so; the rest
 *     of the quote is still translated.
 *
 * Gates 3 to 5 are checked and reserved one quote at a time, before any model
 * call starts, so a click can never start more calls than the limits allow.
 */

export const MAX_PDF_PAGES = 3;
export const MAX_DOCUMENTS = 3;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
/** Model calls allowed per month, for everyone, when the variable is unset. */
export const DEFAULT_MONTHLY_LIMIT = 100;
/** Quotes one patient may have translated per month when the variable is unset. */
export const DEFAULT_PATIENT_MONTHLY_LIMIT = 6;
/** A call still marked running after this long was abandoned. */
export const STALE_LOCK_MS = 5 * 60 * 1000;

export function quoteTranslationMonthlyLimit(
  raw: string | undefined = process.env.QUOTE_TRANSLATION_MONTHLY_LIMIT,
) {
  return parseMonthlyLimit(raw, DEFAULT_MONTHLY_LIMIT);
}

export function quoteTranslationPatientLimit(
  raw: string | undefined = process.env.QUOTE_TRANSLATION_PATIENT_MONTHLY_LIMIT,
) {
  return parseMonthlyLimit(raw, DEFAULT_PATIENT_MONTHLY_LIMIT);
}

/** Model calls made this month, failed ones included. */
export async function quoteTranslationMonthlyUsage(now: Date = new Date()): Promise<number> {
  const sum = await db.quoteTranslation.aggregate({
    where: { createdAt: { gte: monthStart(now) } },
    _sum: { attempts: true },
  });
  return sum._sum.attempts ?? 0;
}

/**
 * Quotes this patient has had translated this calendar month, plus ones being
 * translated right now. A call that failed is not counted: it gave them
 * nothing, so a fault on our side does not cost them their allowance. The
 * monthly cap still counts it, which is what bounds a loop of failures.
 */
export async function quoteTranslationPatientUsage(
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  return db.quoteTranslation.count({
    where: {
      requestDentist: { request: { userId } },
      OR: [
        { completedAt: { gte: monthStart(now) } },
        { completedAt: null, lockedAt: { gte: new Date(now.getTime() - STALE_LOCK_MS) } },
      ],
    },
  });
}

export type QuoteTranslationAvailability = {
  /** A key is set and the month has room: a click could start a call. */
  configured: boolean;
  /** This patient has had all the translations they are allowed this month. */
  patientLimitReached: boolean;
};

export async function quoteTranslationAvailability(
  userId: string,
  now: Date = new Date(),
): Promise<QuoteTranslationAvailability> {
  const keyed = Boolean(process.env.ANTHROPIC_API_KEY);
  const configured =
    keyed && (await quoteTranslationMonthlyUsage(now)) < quoteTranslationMonthlyLimit();
  const patientLimitReached =
    (await quoteTranslationPatientUsage(userId, now)) >= quoteTranslationPatientLimit();
  return { configured, patientLimitReached };
}

// --- What there is to translate ------------------------------------------------

const QUOTE_SELECT = {
  id: true,
  quote: {
    select: {
      note: true,
      warrantyNote: true,
      items: { orderBy: { position: "asc" as const }, select: { customLabel: true } },
    },
  },
  attachments: {
    orderBy: { uploadedAt: "asc" as const },
    select: { id: true, contentType: true, blobUrl: true },
  },
} as const;

type LoadedQuote = {
  id: string;
  quote: {
    note: string | null;
    warrantyNote: string | null;
    items: { customLabel: string | null }[];
  } | null;
  attachments: { id: string; contentType: string; blobUrl: string }[];
};

export type Translatable = {
  requestDentistId: string;
  note: string | null;
  warrantyNote: string | null;
  labels: { index: number; text: string }[];
  attachments: { id: string; blobUrl: string }[];
  /** A hash of exactly what is translated. */
  hash: string;
};

const clean = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

/** What a quote holds that a patient may need translated, or null if nothing. */
export function translatableOf(rd: LoadedQuote): Translatable | null {
  // A document is the clinic's draft until its quote is submitted.
  if (!rd.quote) return null;
  const note = clean(rd.quote.note);
  const warrantyNote = clean(rd.quote.warrantyNote);
  const labels = rd.quote.items.flatMap((item, index) => {
    const text = clean(item.customLabel);
    return text ? [{ index, text }] : [];
  });
  const attachments = rd.attachments.map((a) => ({ id: a.id, blobUrl: a.blobUrl }));
  if (!note && !warrantyNote && labels.length === 0 && attachments.length === 0) return null;

  const hash = createHash("sha256")
    .update(JSON.stringify({ note, warrantyNote, labels, documents: attachments.map((a) => a.id) }))
    .digest("hex");
  return { requestDentistId: rd.id, note, warrantyNote, labels, attachments, hash };
}

async function loadTranslatables(requestId: string): Promise<Translatable[]> {
  const rows = await db.requestDentist.findMany({
    where: { requestId, emailSent: true, quote: { isNot: null } },
    select: QUOTE_SELECT,
  });
  return rows.flatMap((rd) => {
    const t = translatableOf(rd as LoadedQuote);
    return t ? [t] : [];
  });
}

async function completedRows(ids: string[], language: Locale) {
  if (ids.length === 0) return [];
  return db.quoteTranslation.findMany({
    where: { requestDentistId: { in: ids }, language, completedAt: { not: null } },
    select: { requestDentistId: true, contentHash: true, resultBlobUrl: true },
  });
}

export type QuoteTranslations = {
  /** By requestDentistId. Only quotes whose current content has been translated. */
  views: Record<string, QuoteTranslationView>;
  /** Quotes with something to translate and no translation of their current content. */
  pending: number;
};

/** The saved translations of a request's quotes, and how many are still to do. */
export async function getQuoteTranslations(
  requestId: string,
  language: Locale,
): Promise<QuoteTranslations> {
  const translatables = await loadTranslatables(requestId);
  const rows = await completedRows(
    translatables.map((t) => t.requestDentistId),
    language,
  );
  const views: Record<string, QuoteTranslationView> = {};
  let pending = 0;
  for (const t of translatables) {
    const row = rows.find(
      (r) => r.requestDentistId === t.requestDentistId && r.contentHash === t.hash,
    );
    const stored = row?.resultBlobUrl
      ? StoredQuoteTranslation.safeParse(await readEncryptedJson(row.resultBlobUrl))
      : null;
    if (stored?.success) views[t.requestDentistId] = toView(stored.data);
    else pending += 1;
  }
  return { views, pending };
}

// --- Translating -----------------------------------------------------------------

export type TranslateStop = "unavailable" | "monthly_limit" | "patient_limit";

export type TranslateOutcome =
  | {
      ok: true;
      /** Quotes translated by this click. */
      translated: number;
      /** Quotes that failed and can be tried again. */
      failed: number;
      /** Quotes skipped because another click was already translating them. */
      busy: number;
      /** Why some quotes were not attempted, if they were not. */
      stopped: TranslateStop | null;
    }
  | { ok: false; reason: TranslateStop };

type Reserved = Translatable & { rowId: string };

/** Reads a quote's documents under the limits; a document over one is left out. */
async function prepareDocuments(attachments: { id: string; blobUrl: string }[]) {
  const send: { id: string; file: PrivateFile }[] = [];
  const skipped: { id: string; skipped: DocumentSkip }[] = [];
  let bytes = 0;
  for (const [i, a] of attachments.entries()) {
    if (i >= MAX_DOCUMENTS) {
      skipped.push({ id: a.id, skipped: "too_many" });
      continue;
    }
    const file = await readPrivateFile(a.blobUrl);
    if (!file) {
      skipped.push({ id: a.id, skipped: "unreadable" });
      continue;
    }
    if (file.contentType === "application/pdf") {
      const pages = await pdfPageCount(file.data);
      if (pages === null) {
        skipped.push({ id: a.id, skipped: "unreadable" });
        continue;
      }
      if (pages > MAX_PDF_PAGES) {
        skipped.push({ id: a.id, skipped: "too_long" });
        continue;
      }
    }
    if (bytes + file.data.length > MAX_TOTAL_BYTES) {
      skipped.push({ id: a.id, skipped: "too_large" });
      continue;
    }
    bytes += file.data.length;
    send.push({ id: a.id, file });
  }
  return { send, skipped };
}

function errorCodeOf(err: unknown): string {
  return err instanceof ExtractorError ? err.code : "error";
}

async function translateOne(
  requestId: string,
  q: Reserved,
  language: Locale,
  run: typeof translateQuoteContent,
  now: Date,
): Promise<boolean> {
  const started = Date.now();
  const base = { requestDentistId: q.requestDentistId, language };
  try {
    const docs = await prepareDocuments(q.attachments);
    const hasText = q.note || q.warrantyNote || q.labels.length > 0;

    // Nothing the model could read (every document left out, no text): no call.
    let result: QuoteTranslateRun | null = null;
    if (hasText || docs.send.length > 0) {
      result = await run({
        language,
        note: q.note,
        warrantyNote: q.warrantyNote,
        labels: q.labels,
        documents: docs.send,
      });
    }

    const out = result?.output;
    const knownIndexes = new Set(q.labels.map((l) => l.index));
    const stored: StoredQuoteTranslation = {
      sourceLanguage: out?.sourceLanguage ?? "und",
      note: q.note ? (out?.note ?? null) : null,
      warrantyNote: q.warrantyNote ? (out?.warrantyNote ?? null) : null,
      itemLabels: (out?.itemLabels ?? []).filter((l) => knownIndexes.has(l.index)),
      documents: [
        ...docs.send.map((d) => ({
          id: d.id,
          text: out?.documents.find((x) => x.id === d.id)?.text ?? null,
          skipped: null,
        })),
        ...docs.skipped.map((d) => ({ id: d.id, text: null, skipped: d.skipped })),
      ],
    };

    const name = createHash("sha256")
      .update(q.requestDentistId + q.hash)
      .digest("hex")
      .slice(0, 16);
    const resultBlobUrl = await storeEncryptedJson(
      `${requestBlobDir(requestId)}quote-translations/${name}-${language}.json`,
      stored,
    );
    await db.quoteTranslation.update({
      where: { id: q.rowId },
      data: {
        resultBlobUrl,
        model: result?.model ?? null,
        lockedAt: null,
        errorCode: null,
        completedAt: now,
      },
    });
    logEvent("info", "quote_translation.completed", {
      ...base,
      model: result?.model ?? null,
      inputTokens: result?.inputTokens ?? 0,
      outputTokens: result?.outputTokens ?? 0,
      documentsSent: docs.send.length,
      documentsSkipped: docs.skipped.length,
      ms: Date.now() - started,
    });
    return true;
  } catch (err) {
    const code = errorCodeOf(err);
    await db.quoteTranslation
      .update({ where: { id: q.rowId }, data: { lockedAt: null, errorCode: code } })
      .catch(() => undefined);
    // Ids, a code and a time. Never the clinic's text, never a provider message.
    logEvent("error", "quote_translation.failed", { ...base, code, ms: Date.now() - started });
    return false;
  }
}

export async function translateQuotesForPatient(args: {
  requestId: string;
  userId: string;
  language: Locale;
  /** Test seam: the paid call. */
  run?: typeof translateQuoteContent;
  now?: Date;
}): Promise<TranslateOutcome> {
  const { requestId, userId, language } = args;
  const now = args.now ?? new Date();
  const run = args.run ?? translateQuoteContent;

  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, reason: "unavailable" };

  const translatables = await loadTranslatables(requestId);
  const done = await completedRows(
    translatables.map((t) => t.requestDentistId),
    language,
  );
  const todo = translatables.filter(
    (t) => !done.some((r) => r.requestDentistId === t.requestDentistId && r.contentHash === t.hash),
  );
  if (todo.length === 0) return { ok: true, translated: 0, failed: 0, busy: 0, stopped: null };

  // Reserve one quote at a time, so each check sees the ones reserved before it.
  const reserved: Reserved[] = [];
  let busy = 0;
  let stopped: TranslateStop | null = null;
  for (const t of todo) {
    const used = await quoteTranslationMonthlyUsage(now);
    const limit = quoteTranslationMonthlyLimit();
    if (used >= limit) {
      stopped = "monthly_limit";
      // "error" so it reaches Sentry: someone should know translation went dark.
      logEvent("error", "quote_translation.monthly_limit_reached", { used, limit });
      break;
    }
    if ((await quoteTranslationPatientUsage(userId, now)) >= quoteTranslationPatientLimit()) {
      stopped = "patient_limit";
      break;
    }
    const row = await db.quoteTranslation.upsert({
      where: {
        requestDentistId_language_contentHash: {
          requestDentistId: t.requestDentistId,
          language,
          contentHash: t.hash,
        },
      },
      create: { requestDentistId: t.requestDentistId, language, contentHash: t.hash },
      update: {},
      select: { id: true },
    });
    const claim = await db.quoteTranslation.updateMany({
      where: {
        id: row.id,
        completedAt: null,
        OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - STALE_LOCK_MS) } }],
      },
      data: { lockedAt: now, attempts: { increment: 1 } },
    });
    if (claim.count === 0) {
      busy += 1;
      continue;
    }
    reserved.push({ ...t, rowId: row.id });
  }

  if (reserved.length === 0 && stopped && busy === 0) return { ok: false, reason: stopped };

  const results = await Promise.all(
    reserved.map((q) => translateOne(requestId, q, language, run, now)),
  );
  const translated = results.filter(Boolean).length;
  return { ok: true, translated, failed: results.length - translated, busy, stopped };
}
