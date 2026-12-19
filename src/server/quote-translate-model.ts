import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { Locale } from "@/i18n/config";
import { QuoteModelOutput } from "@/lib/quote-translation/schema";
import { USER_INSTRUCTION, systemPrompt } from "@/lib/quote-translation/prompt";
import { toStructuredOutputSchema } from "@/lib/treatment-translation/json-schema";
import {
  DEFAULT_TRANSLATION_MODEL,
  classifyAnthropicError,
} from "@/server/llm/anthropic-extractor";
import { ExtractorError } from "@/server/llm/types";
import type { PrivateFile } from "@/server/explain-treatment";

/**
 * The one paid call that reads a clinic's quote in the patient's language.
 *
 * It is told nothing about whether the call should happen: the page limits,
 * the caps and the saved answer all live in quote-translation.ts.
 */

export type QuoteTranslateInput = {
  language: Locale;
  note: string | null;
  warrantyNote: string | null;
  /** Treatment names the clinic typed by hand, with their position in the quote. */
  labels: { index: number; text: string }[];
  documents: { id: string; file: PrivateFile }[];
};

export type QuoteTranslateRun = {
  output: QuoteModelOutput;
  /** The model that actually answered. */
  model: string;
  inputTokens: number;
  outputTokens: number;
};

const OUTPUT_SCHEMA = toStructuredOutputSchema(QuoteModelOutput);

function documentBlock(file: PrivateFile): Anthropic.ContentBlockParam {
  const data = file.data.toString("base64");
  if (file.contentType === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  }
  if (file.contentType === "image/png" || file.contentType === "image/jpeg") {
    return { type: "image", source: { type: "base64", media_type: file.contentType, data } };
  }
  throw new ExtractorError("permanent", "unsupported_content_type");
}

/** The request's content: the text fields, then each document under its id. */
export function buildContent(input: QuoteTranslateInput): Anthropic.ContentBlockParam[] {
  const fields = {
    note: input.note,
    warrantyNote: input.warrantyNote,
    itemLabels: input.labels,
  };
  const content: Anthropic.ContentBlockParam[] = [
    { type: "text", text: `Text fields (JSON):\n${JSON.stringify(fields)}` },
  ];
  for (const doc of input.documents) {
    // Only the id, never the clinic's file name: a name is text the clinic chose.
    content.push({ type: "text", text: `Document id: ${doc.id}` }, documentBlock(doc.file));
  }
  content.push({ type: "text", text: USER_INSTRUCTION });
  return content;
}

export async function translateQuoteContent(
  input: QuoteTranslateInput,
  client: Anthropic = new Anthropic(),
  model: string = process.env.TRANSLATION_MODEL || DEFAULT_TRANSLATION_MODEL,
): Promise<QuoteTranslateRun> {
  let message: Anthropic.Message;
  try {
    // Streamed so a few pages of documents cannot hit the HTTP timeout.
    message = await client.messages
      .stream({
        model,
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: {
          effort: "high",
          format: { type: "json_schema", schema: OUTPUT_SCHEMA },
        },
        system: systemPrompt(input.language),
        messages: [{ role: "user", content: buildContent(input) }],
      })
      .finalMessage();
  } catch (err) {
    throw classifyAnthropicError(err);
  }

  if (message.stop_reason === "refusal") throw new ExtractorError("refused", "refusal");
  if (message.stop_reason === "max_tokens")
    throw new ExtractorError("permanent", "output_truncated");
  const text = message.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new ExtractorError("permanent", "no_output");

  let raw: unknown;
  try {
    raw = JSON.parse(text.text);
  } catch {
    throw new ExtractorError("permanent", "invalid_json");
  }
  const parsed = QuoteModelOutput.safeParse(raw);
  // No detail from the payload: it is the clinic's text about the patient.
  if (!parsed.success) throw new ExtractorError("permanent", "invalid_output");
  return {
    output: parsed.data,
    model: message.model,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  };
}
