import { z } from "zod";

/**
 * The shape of a translated treatment plan.
 *
 * Two layers, on purpose:
 *  - ModelOutput is what the model is asked to return. It describes the
 *    document and nothing else. The model does not decide what a clinic must
 *    double-check, because a model that misread a tooth number is the last one
 *    to notice.
 *  - TranslatedPlan is what we store and show. It is ModelOutput after
 *    validate.ts has checked it, and it carries our own review flags.
 *
 * Bump SCHEMA_VERSION on any change a stored plan could be misread under. The
 * version is part of the cache key, so old plans are re-run, not reinterpreted.
 */
export const SCHEMA_VERSION = 1;

export const DOCUMENT_TYPES = ["treatment_plan", "xray_report", "mixed", "unknown"] as const;
export const NUMBERING_SYSTEMS = ["FDI", "Universal", "Palmer", "unknown"] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export type NumberingSystem = (typeof NUMBERING_SYSTEMS)[number];

/**
 * A price as it appears in the document. Never converted, never totalled: the
 * clinic quotes its own price, and a patient's old quote is context, not input.
 */
const OriginalAmount = z.object({
  /** The number as written, or null when the text could not be read as one. */
  amount: z.number().nullable(),
  /** ISO 4217 code if the document makes it clear, otherwise null. */
  currency: z.string().nullable(),
  /** The amount exactly as printed, symbols and separators included. */
  rawText: z.string(),
});
export type OriginalAmount = z.infer<typeof OriginalAmount>;

export const ModelItem = z.object({
  /** Exactly as written ("16", "UR6", "11-13"); null for whole-mouth items. */
  toothNumber: z.string().nullable(),
  numberingSystem: z.enum(NUMBERING_SYSTEMS),
  /** Surface codes as written (e.g. "MOD", "B"); null if none. */
  surfaces: z.string().nullable(),
  /** Arch or quadrant when the document gives one instead of a tooth. */
  archOrQuadrant: z.string().nullable(),
  /** The procedure in the document's own words and script. */
  procedureNameOriginal: z.string(),
  procedureNameTranslated: z.string(),
  notesTranslated: z.string().nullable(),
  quantity: z.number().int().nullable(),
  originalAmounts: z.array(OriginalAmount),
  /** 0..1, how sure the model is it read this line correctly. */
  confidence: z.number(),
  /** Handwriting or print the model could not make out. */
  illegible: z.boolean(),
  /** Free text, in the target language, on anything ambiguous about this line. */
  ambiguityNote: z.string().nullable(),
});
export type ModelItem = z.infer<typeof ModelItem>;

export const ModelOutput = z.object({
  /** BCP-47-ish code of the document's language ("he", "ar", "en"). */
  sourceLanguage: z.string(),
  documentType: z.enum(DOCUMENT_TYPES),
  isReadable: z.boolean(),
  items: z.array(ModelItem),
  rawSummaryTranslated: z.string(),
  warnings: z.array(z.string()),
});
export type ModelOutput = z.infer<typeof ModelOutput>;

/** Why a line (or the whole plan) needs a human to check it. Codes, not prose. */
export const ITEM_REVIEW_REASONS = [
  "low_confidence",
  "illegible",
  "invalid_tooth_number",
  "unknown_numbering",
  "ambiguous",
] as const;
export type ItemReviewReason = (typeof ITEM_REVIEW_REASONS)[number];

export const PLAN_REVIEW_REASONS = [
  "unreadable",
  "not_a_treatment_plan",
  "no_items",
  "items_need_review",
] as const;
export type PlanReviewReason = (typeof PLAN_REVIEW_REASONS)[number];

export const TranslatedItem = ModelItem.extend({
  needsReview: z.boolean(),
  reviewReasons: z.array(z.enum(ITEM_REVIEW_REASONS)),
});
export type TranslatedItem = z.infer<typeof TranslatedItem>;

export const TranslatedPlan = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  sourceLanguage: z.string(),
  targetLanguage: z.string(),
  documentType: z.enum(DOCUMENT_TYPES),
  items: z.array(TranslatedItem),
  rawSummaryTranslated: z.string(),
  warnings: z.array(z.string()),
  requiresHumanReview: z.boolean(),
  reviewReasons: z.array(z.enum(PLAN_REVIEW_REASONS)),
});
export type TranslatedPlan = z.infer<typeof TranslatedPlan>;
