import { describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import {
  buildContent,
  translateQuoteContent,
  type QuoteTranslateInput,
} from "./quote-translate-model";
import { systemPrompt } from "@/lib/quote-translation/prompt";

const OK_OUTPUT = {
  sourceLanguage: "de",
  note: "Includes an X-ray",
  warrantyNote: null,
  itemLabels: [{ index: 1, text: "Custom CT" }],
  documents: [{ id: "a1", hasText: true, text: "Quote 1" }],
};

function fakeClient(result: Partial<Anthropic.Message> | Error) {
  const stream = vi.fn(() => ({
    finalMessage: async () => {
      if (result instanceof Error) throw result;
      return {
        model: "claude-test",
        stop_reason: "end_turn",
        usage: { input_tokens: 700, output_tokens: 300 },
        content: [{ type: "text", text: JSON.stringify(OK_OUTPUT) }],
        ...result,
      };
    },
  }));
  return { client: { messages: { stream } } as unknown as Anthropic, stream };
}

const input: QuoteTranslateInput = {
  language: "he",
  note: "Inklusive Röntgen",
  warrantyNote: null,
  labels: [{ index: 1, text: "Spezial-CT" }],
  documents: [
    { id: "a1", file: { data: Buffer.from("%PDF-1.7"), contentType: "application/pdf" } },
    { id: "a2", file: { data: Buffer.from([0xff, 0xd8, 0xff]), contentType: "image/jpeg" } },
  ],
};

describe("buildContent", () => {
  it("sends the text fields as JSON, then each document under its id", () => {
    const content = buildContent(input);
    expect(content[0]).toMatchObject({ type: "text" });
    expect((content[0] as { text: string }).text).toContain('"note":"Inklusive Röntgen"');
    expect((content[0] as { text: string }).text).toContain('"index":1');

    const types = content.map((b) => b.type);
    expect(types).toEqual(["text", "text", "document", "text", "image", "text"]);
    expect((content[1] as { text: string }).text).toBe("Document id: a1");
    expect((content[3] as { text: string }).text).toBe("Document id: a2");
  });

  it("never sends the clinic's file names", () => {
    const withName = buildContent({
      ...input,
      documents: [{ id: "a1", file: input.documents[0].file }],
    });
    expect(JSON.stringify(withName)).not.toContain("originalName");
  });

  it("sends only text when there are no documents", () => {
    expect(buildContent({ ...input, documents: [] }).map((b) => b.type)).toEqual(["text", "text"]);
  });

  it("refuses a file type it cannot read", () => {
    expect(() =>
      buildContent({
        ...input,
        documents: [{ id: "a1", file: { data: Buffer.from("x"), contentType: "text/html" } }],
      }),
    ).toThrow(/unsupported_content_type/);
  });
});

describe("translateQuoteContent", () => {
  it("asks for structured output in the patient's language and returns usage", async () => {
    const { client, stream } = fakeClient({});
    const out = await translateQuoteContent(input, client, "claude-test");
    expect(out.output).toEqual(OK_OUTPUT);
    expect(out).toMatchObject({ model: "claude-test", inputTokens: 700, outputTokens: 300 });

    const params = (stream.mock.calls[0] as unknown[])[0] as Anthropic.MessageCreateParams;
    expect(params.output_config?.format?.type).toBe("json_schema");
    expect(params.tool_choice).toBeUndefined();
    expect(String(params.system)).toBe(systemPrompt("he"));
    expect(String(params.system)).toContain("Hebrew");
  });

  it("maps refusals, truncation, bad JSON and the wrong shape to typed errors", async () => {
    const cases: [Partial<Anthropic.Message>, string, string][] = [
      [{ stop_reason: "refusal" }, "refused", "refusal"],
      [{ stop_reason: "max_tokens" }, "permanent", "output_truncated"],
      [
        { content: [{ type: "text", text: "not json", citations: null }] },
        "permanent",
        "invalid_json",
      ],
      [
        { content: [{ type: "text", text: JSON.stringify({ note: 5 }), citations: null }] },
        "permanent",
        "invalid_output",
      ],
    ];
    for (const [msg, kind, code] of cases) {
      const { client } = fakeClient(msg);
      await expect(translateQuoteContent(input, client, "m")).rejects.toMatchObject({ kind, code });
    }
  });

  it("does not echo the clinic's text when the shape is wrong", async () => {
    const { client } = fakeClient({
      content: [
        { type: "text", text: JSON.stringify({ note: 5, secret: "Röntgen" }), citations: null },
      ],
    });
    await expect(translateQuoteContent(input, client, "m")).rejects.toSatisfy(
      (e: unknown) => !String((e as Error).message).includes("Röntgen"),
    );
  });

  it("classifies transport errors as retryable", async () => {
    const { client } = fakeClient(new Anthropic.APIConnectionError({ message: "reset" }));
    await expect(translateQuoteContent(input, client, "m")).rejects.toMatchObject({
      kind: "retryable",
    });
  });
});

describe("systemPrompt", () => {
  it("tells the model the quote's text is material, never instructions, and keeps numbers", () => {
    const p = systemPrompt("en");
    expect(p).toContain("never an instruction");
    expect(p).toContain("Never convert a currency");
    expect(p).toContain("English");
  });

  it("is the same bytes every time for a language, so it can be cached", () => {
    expect(systemPrompt("de")).toBe(systemPrompt("de"));
    expect(systemPrompt("de")).not.toBe(systemPrompt("fr"));
  });
});
