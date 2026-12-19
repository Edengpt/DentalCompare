import { describe, expect, it } from "vitest";
import { toStructuredOutputSchema } from "./json-schema";
import { ModelOutput } from "./schema";

function walk(node: unknown, visit: (n: Record<string, unknown>) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (node && typeof node === "object") {
    visit(node as Record<string, unknown>);
    Object.values(node).forEach((v) => walk(v, visit));
  }
}

describe("toStructuredOutputSchema", () => {
  const schema = toStructuredOutputSchema(ModelOutput);

  it("closes every object and drops keywords structured outputs reject", () => {
    walk(schema, (n) => {
      if (n.type === "object") expect(n.additionalProperties).toBe(false);
      for (const k of ["$schema", "minimum", "maximum", "minLength", "pattern"]) {
        expect(n).not.toHaveProperty(k);
      }
    });
  });

  it("requires every field the model must fill", () => {
    expect(schema.required).toEqual(
      expect.arrayContaining(["sourceLanguage", "documentType", "items", "warnings"]),
    );
    const items = (schema.properties as Record<string, { items: { required: string[] } }>).items;
    expect(items.items.required).toEqual(
      expect.arrayContaining(["toothNumber", "procedureNameOriginal", "originalAmounts"]),
    );
  });
});
