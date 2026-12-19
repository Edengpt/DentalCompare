import type { Locale } from "@/i18n/config";

export type ExtractInput = {
  /** The document's plaintext bytes. Never logged. */
  bytes: Buffer;
  contentType: string;
  targetLanguage: Locale;
};

export type ExtractResult = {
  /** The model's JSON, unvalidated. validate.ts decides what it is worth. */
  raw: unknown;
  /** Which model actually answered, fallbacks included. */
  model: string;
  inputTokens: number;
  outputTokens: number;
};

/**
 * Why a provider call failed, as a code the job can act on.
 *  - retryable: rate limits, overload, timeouts, 5xx. Try again later.
 *  - refused: the model declined. A fallback provider may answer.
 *  - permanent: bad input or configuration. Retrying will not help.
 */
export type ExtractorFailure = "retryable" | "refused" | "permanent";

export class ExtractorError extends Error {
  constructor(
    readonly kind: ExtractorFailure,
    readonly code: string,
  ) {
    // A code, never provider text: error messages can echo the request.
    super(`extractor failed: ${code}`);
    this.name = "ExtractorError";
  }
}

/**
 * Reads a document and returns structured, translated content.
 *
 * The one seam between the translation pipeline and any model provider. Swap
 * the provider, add a fallback or route by language here, and nothing else
 * changes.
 */
export interface DocumentExtractor {
  readonly name: string;
  extract(input: ExtractInput): Promise<ExtractResult>;
}
