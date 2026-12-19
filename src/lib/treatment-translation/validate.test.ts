import { describe, expect, it } from "vitest";
import { InvalidModelOutputError, validateModelOutput } from "./validate";
import { SCHEMA_VERSION, TranslatedPlan } from "./schema";
import multipage from "./__fixtures__/multipage-pdf.json";
import rtl from "./__fixtures__/rtl-hebrew.json";
import scanned from "./__fixtures__/scanned-low-confidence.json";
import ambiguous from "./__fixtures__/ambiguous-illegible.json";

describe("validateModelOutput", () => {
  it("passes a clean multi-page plan through untouched, with no review flags", () => {
    const plan = validateModelOutput(multipage, "en");
    expect(TranslatedPlan.parse(plan)).toEqual(plan);
    expect(plan.schemaVersion).toBe(SCHEMA_VERSION);
    expect(plan.items).toHaveLength(6);
    expect(plan.requiresHumanReview).toBe(false);
    expect(plan.reviewReasons).toEqual([]);
    expect(plan.items.every((i) => !i.needsReview)).toBe(true);
    // Prices stay as printed, in their own currency. Nothing converted or summed.
    expect(plan.items[0].originalAmounts).toEqual([
      { amount: 1450, currency: "EUR", rawText: "1.450,00 €" },
    ]);
  });

  it("keeps right-to-left originals byte for byte", () => {
    const plan = validateModelOutput(rtl, "en");
    expect(plan.sourceLanguage).toBe("he");
    expect(plan.items.map((i) => i.procedureNameOriginal)).toEqual([
      "כתר חרסינה מתכת",
      "טיפול שורש",
      "שתל לסת עליונה",
    ]);
    expect(plan.items[0].originalAmounts[0].rawText).toBe("₪3,200");
    // A whole-arch item with no tooth number is fine as it is.
    expect(plan.items[2].needsReview).toBe(false);
    expect(plan.requiresHumanReview).toBe(false);
  });

  it("flags a low-confidence line from a scan and the plan with it", () => {
    const plan = validateModelOutput(scanned, "en");
    expect(plan.items[0].needsReview).toBe(false);
    expect(plan.items[1].reviewReasons).toEqual(["low_confidence"]);
    expect(plan.requiresHumanReview).toBe(true);
    expect(plan.reviewReasons).toEqual(["items_need_review"]);
    expect(plan.warnings).toEqual(["The bottom of the scan is cut off."]);
  });

  it("flags ambiguous numbering, impossible teeth and illegible handwriting", () => {
    const plan = validateModelOutput(ambiguous, "en");
    expect(plan.items[0].reviewReasons).toEqual(["unknown_numbering", "ambiguous"]);
    expect(plan.items[1].reviewReasons).toEqual(["invalid_tooth_number"]);
    expect(plan.items[2].reviewReasons).toEqual([
      "low_confidence",
      "illegible",
      "invalid_tooth_number",
    ]);
    expect(plan.requiresHumanReview).toBe(true);
  });

  it("flags an unreadable document and one that is not a plan", () => {
    const unreadable = validateModelOutput(
      { ...multipage, isReadable: false, items: [], documentType: "unknown" },
      "en",
    );
    expect(unreadable.reviewReasons).toEqual(["unreadable", "not_a_treatment_plan"]);

    const empty = validateModelOutput({ ...multipage, items: [] }, "en");
    expect(empty.reviewReasons).toEqual(["no_items"]);

    const xray = validateModelOutput({ ...multipage, documentType: "xray_report" }, "en");
    expect(xray.reviewReasons).toContain("not_a_treatment_plan");
  });

  it("clamps confidence into 0..1", () => {
    const item = { ...multipage.items[0], confidence: 7 };
    expect(validateModelOutput({ ...multipage, items: [item] }, "en").items[0].confidence).toBe(1);
  });

  it("rejects output of the wrong shape without echoing it", () => {
    const bad = { ...multipage, items: [{ toothNumber: 16 }] };
    expect(() => validateModelOutput(bad, "en")).toThrow(InvalidModelOutputError);
    try {
      validateModelOutput(bad, "en");
    } catch (err) {
      expect(String(err)).not.toContain("16");
    }
  });
});
