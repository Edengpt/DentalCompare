import {
  ModelOutput,
  SCHEMA_VERSION,
  type ItemReviewReason,
  type ModelItem,
  type PlanReviewReason,
  type TranslatedItem,
  type TranslatedPlan,
} from "./schema";
import { checkToothReference } from "./tooth-numbering";

/** Below this, a line is shown to the clinic as "check against the original". */
export const LOW_CONFIDENCE = 0.7;

export class InvalidModelOutputError extends Error {
  constructor() {
    // No detail from the payload: it is medical content and must not reach logs.
    super("model output did not match the treatment-plan schema");
    this.name = "InvalidModelOutputError";
  }
}

function itemReasons(item: ModelItem): ItemReviewReason[] {
  const reasons: ItemReviewReason[] = [];
  if (item.confidence < LOW_CONFIDENCE) reasons.push("low_confidence");
  if (item.illegible) reasons.push("illegible");
  if (item.toothNumber !== null && item.toothNumber.trim() !== "") {
    const check = checkToothReference(item.toothNumber, item.numberingSystem);
    if (check === "invalid") reasons.push("invalid_tooth_number");
    if (check === "unknown_system") reasons.push("unknown_numbering");
  }
  if (item.ambiguityNote && item.ambiguityNote.trim() !== "") reasons.push("ambiguous");
  return reasons;
}

/**
 * Turns whatever the model returned into a plan we are willing to show.
 *
 * Throws InvalidModelOutputError when the shape is wrong. Everything past the
 * shape is judged here rather than trusted: confidence is clamped, every tooth
 * number is checked against its numbering system, and the plan as a whole is
 * flagged for review whenever any part of it is.
 *
 * Pure, with no I/O, so every rule can be tested against fixture outputs.
 */
export function validateModelOutput(raw: unknown, targetLanguage: string): TranslatedPlan {
  const parsed = ModelOutput.safeParse(raw);
  if (!parsed.success) throw new InvalidModelOutputError();
  const out = parsed.data;

  const items: TranslatedItem[] = out.items.map((item) => {
    const clamped = { ...item, confidence: Math.min(1, Math.max(0, item.confidence)) };
    const reviewReasons = itemReasons(clamped);
    return { ...clamped, reviewReasons, needsReview: reviewReasons.length > 0 };
  });

  const planReasons: PlanReviewReason[] = [];
  if (!out.isReadable) planReasons.push("unreadable");
  if (out.documentType === "unknown" || out.documentType === "xray_report") {
    planReasons.push("not_a_treatment_plan");
  }
  if (out.isReadable && items.length === 0) planReasons.push("no_items");
  if (items.some((i) => i.needsReview)) planReasons.push("items_need_review");

  return {
    schemaVersion: SCHEMA_VERSION,
    sourceLanguage: out.sourceLanguage,
    targetLanguage,
    documentType: out.documentType,
    items,
    rawSummaryTranslated: out.rawSummaryTranslated,
    warnings: out.warnings,
    requiresHumanReview: planReasons.length > 0,
    reviewReasons: planReasons,
  };
}
