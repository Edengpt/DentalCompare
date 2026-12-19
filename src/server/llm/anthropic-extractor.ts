import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { ModelOutput } from "@/lib/treatment-translation/schema";
import { toStructuredOutputSchema } from "@/lib/treatment-translation/json-schema";
import { USER_INSTRUCTION, systemPrompt } from "@/lib/treatment-translation/prompt";
import { ExtractorError, type DocumentExtractor, type ExtractInput } from "./types";

export const DEFAULT_TRANSLATION_MODEL = "claude-opus-5-5";

const OUTPUT_SCHEMA = toStructuredOutputSchema(ModelOutput);

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function documentBlock(input: ExtractInput): Anthropic.ContentBlockParam {
  const data = input.bytes.toString("base64");
  if (input.contentType === "application/pdf") {
    // Claude reads a PDF as both its text layer and an image of every page, so
    // a scanned PDF needs no rendering step on our side.
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  }
  if (IMAGE_TYPES.has(input.contentType)) {
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: input.contentType as "image/jpeg" | "image/png" | "image/webp" | "image/gif",
        data,
      },
    };
  }
  throw new ExtractorError("permanent", "unsupported_content_type");
}

/** Maps SDK errors to codes the job understands, most specific first. */
export function classifyAnthropicError(err: unknown): ExtractorError {
  if (err instanceof ExtractorError) return err;
  if (err instanceof Anthropic.RateLimitError)
    return new ExtractorError("retryable", "rate_limited");
  if (err instanceof Anthropic.AuthenticationError) return new ExtractorError("permanent", "auth");
  if (err instanceof Anthropic.BadRequestError)
    return new ExtractorError("permanent", "bad_request");
  if (err instanceof Anthropic.APIConnectionTimeoutError)
    return new ExtractorError("retryable", "timeout");
  if (err instanceof Anthropic.APIConnectionError)
    return new ExtractorError("retryable", "connection");
  if (err instanceof Anthropic.InternalServerError)
    return new ExtractorError("retryable", "server_error");
  if (err instanceof Anthropic.APIError) {
    const status = err.status ?? 0;
    return status === 429 || status >= 500
      ? new ExtractorError("retryable", `http_${status}`)
      : new ExtractorError("permanent", `http_${status}`);
  }
  return new ExtractorError("retryable", "unknown");
}

/**
 * Claude, with structured outputs.
 *
 * Structured outputs (output_config.format) rather than a forced tool call:
 * current models reject a forced tool_choice, and the JSON schema does the
 * same job. It is generated from the Zod schema validate.ts parses with.
 */
export class AnthropicExtractor implements DocumentExtractor {
  readonly name: string;

  constructor(
    private readonly model: string = process.env.TRANSLATION_MODEL || DEFAULT_TRANSLATION_MODEL,
    private readonly client: Anthropic = new Anthropic(),
  ) {
    this.name = `anthropic:${model}`;
  }

  async extract(input: ExtractInput) {
    const doc = documentBlock(input);
    let message: Anthropic.Message;
    try {
      // Streamed so a long multi-page plan cannot hit the HTTP timeout.
      message = await this.client.messages
        .stream({
          model: this.model,
          max_tokens: 32000,
          thinking: { type: "adaptive" },
          // Accuracy matters more than speed here: a misread tooth is the failure.
          output_config: {
            effort: "high",
            format: { type: "json_schema", schema: OUTPUT_SCHEMA },
          },
          system: systemPrompt(input.targetLanguage),
          messages: [{ role: "user", content: [doc, { type: "text", text: USER_INSTRUCTION }] }],
        })
        .finalMessage();
    } catch (err) {
      throw classifyAnthropicError(err);
    }

    if (message.stop_reason === "refusal") throw new ExtractorError("refused", "refusal");
    if (message.stop_reason === "max_tokens") {
      throw new ExtractorError("permanent", "output_truncated");
    }
    const text = message.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") throw new ExtractorError("permanent", "no_output");

    let raw: unknown;
    try {
      raw = JSON.parse(text.text);
    } catch {
      throw new ExtractorError("permanent", "invalid_json");
    }
    return {
      raw,
      model: message.model,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
  }
}
