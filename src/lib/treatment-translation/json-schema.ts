import { z } from "zod";

/** Keywords Claude's structured outputs reject; Zod re-checks them on our side. */
const UNSUPPORTED = new Set([
  "$schema",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "pattern",
]);

function sanitize(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(sanitize);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED.has(key)) continue;
    out[key] = sanitize(value);
  }
  // Structured outputs require every object to be closed.
  if (out.type === "object") out.additionalProperties = false;
  return out;
}

/**
 * A Zod schema as the JSON schema Claude's structured outputs accept.
 *
 * Generated rather than hand-written so the schema the model is held to and
 * the one validate.ts parses with can never drift apart.
 */
export function toStructuredOutputSchema(schema: z.ZodType): Record<string, unknown> {
  return sanitize(z.toJSONSchema(schema, { io: "input" })) as Record<string, unknown>;
}
