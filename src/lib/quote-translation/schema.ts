import { z } from "zod";

/**
 * A clinic's quote, read in the patient's language.
 *
 * Only what the clinic wrote itself needs this: its note, its warranty note,
 * the names of treatments it typed by hand, and the documents it attached. The
 * rest of a quote (categories, treatments, what is included, transfers) is a set
 * of keys the interface already shows in every language.
 *
 * Client-safe: no database or server imports.
 */

/** Why a document was left out of the translation. Codes, not prose. */
export const DOCUMENT_SKIPS = ["too_long", "unreadable", "too_large", "too_many"] as const;
export type DocumentSkip = (typeof DOCUMENT_SKIPS)[number];

/** What the model is asked to return. */
export const QuoteModelOutput = z.object({
  /** ISO 639-1 code of the main language of what it read. */
  sourceLanguage: z.string(),
  /** Null when the field was empty, or is already in the patient's language. */
  note: z.string().nullable(),
  warrantyNote: z.string().nullable(),
  itemLabels: z.array(z.object({ index: z.number().int(), text: z.string() })),
  documents: z.array(
    z.object({
      id: z.string(),
      /** False for an x-ray, a photo, or a page with no readable text. */
      hasText: z.boolean(),
      /** The document's text in the patient's language. Null when there is no
       * text, or when it is already in the patient's language. */
      text: z.string().nullable(),
    }),
  ),
});
export type QuoteModelOutput = z.infer<typeof QuoteModelOutput>;

/** What is stored, encrypted, once the model's answer has been checked. */
export const StoredQuoteTranslation = z.object({
  sourceLanguage: z.string(),
  note: z.string().nullable(),
  warrantyNote: z.string().nullable(),
  itemLabels: z.array(z.object({ index: z.number().int(), text: z.string() })),
  documents: z.array(
    z.object({
      id: z.string(),
      text: z.string().nullable(),
      skipped: z.enum(DOCUMENT_SKIPS).nullable(),
    }),
  ),
});
export type StoredQuoteTranslation = z.infer<typeof StoredQuoteTranslation>;

/** What the comparison table needs to show one quote's translation. */
export type QuoteTranslationView = {
  sourceLanguage: string;
  note: string | null;
  warrantyNote: string | null;
  /** Translated treatment names, by position in the quote's items. */
  itemLabels: Record<number, string>;
  /** By attachment id. */
  documents: Record<string, { text: string | null; skipped: DocumentSkip | null }>;
};

export function toView(stored: StoredQuoteTranslation): QuoteTranslationView {
  return {
    sourceLanguage: stored.sourceLanguage,
    note: stored.note,
    warrantyNote: stored.warrantyNote,
    itemLabels: Object.fromEntries(stored.itemLabels.map((l) => [l.index, l.text])),
    documents: Object.fromEntries(
      stored.documents.map((d) => [d.id, { text: d.text, skipped: d.skipped }]),
    ),
  };
}
