import { describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicExtractor } from "./anthropic-extractor";
import { FallbackExtractor } from "./index";
import { ExtractorError, type DocumentExtractor } from "./types";
import multipage from "@/lib/treatment-translation/__fixtures__/multipage-pdf.json";

function fakeClient(result: Partial<Anthropic.Message> | Error) {
  const stream = vi.fn(() => ({
    finalMessage: async () => {
      if (result instanceof Error) throw result;
      return {
        model: "claude-test",
        stop_reason: "end_turn",
        usage: { input_tokens: 100, output_tokens: 50 },
        content: [{ type: "text", text: JSON.stringify(multipage) }],
        ...result,
      };
    },
  }));
  return { client: { messages: { stream } } as unknown as Anthropic, stream };
}

const input = {
  bytes: Buffer.from("%PDF-1.7"),
  contentType: "application/pdf",
  targetLanguage: "en" as const,
};

describe("AnthropicExtractor", () => {
  it("sends a PDF as a document block with a JSON-schema output format", async () => {
    const { client, stream } = fakeClient({});
    const out = await new AnthropicExtractor("claude-test", client).extract(input);
    expect(out.raw).toEqual(multipage);
    expect(out.inputTokens).toBe(100);

    const params = (stream.mock.calls[0] as unknown[])[0] as Anthropic.MessageCreateParams;
    const content = params.messages[0].content as Anthropic.ContentBlockParam[];
    expect(content[0]).toMatchObject({
      type: "document",
      source: { media_type: "application/pdf" },
    });
    expect(params.output_config?.format?.type).toBe("json_schema");
    expect(params.tool_choice).toBeUndefined();
    expect(String(params.system)).toContain("English");
  });

  it("sends an image as an image block", async () => {
    const { client, stream } = fakeClient({});
    await new AnthropicExtractor("m", client).extract({ ...input, contentType: "image/webp" });
    const params = (stream.mock.calls[0] as unknown[])[0] as Anthropic.MessageCreateParams;
    const content = params.messages[0].content as Anthropic.ContentBlockParam[];
    expect(content[0]).toMatchObject({ type: "image", source: { media_type: "image/webp" } });
  });

  it("maps refusals, truncation and bad JSON to typed errors", async () => {
    const cases: [Partial<Anthropic.Message>, string, string][] = [
      [{ stop_reason: "refusal" }, "refused", "refusal"],
      [{ stop_reason: "max_tokens" }, "permanent", "output_truncated"],
      [
        { content: [{ type: "text", text: "not json", citations: null }] },
        "permanent",
        "invalid_json",
      ],
    ];
    for (const [msg, kind, code] of cases) {
      const { client } = fakeClient(msg);
      await expect(new AnthropicExtractor("m", client).extract(input)).rejects.toMatchObject({
        kind,
        code,
      });
    }
  });

  it("rejects file types it cannot send", async () => {
    const { client, stream } = fakeClient({});
    await expect(
      new AnthropicExtractor("m", client).extract({ ...input, contentType: "text/html" }),
    ).rejects.toMatchObject({ kind: "permanent", code: "unsupported_content_type" });
    expect(stream).not.toHaveBeenCalled();
  });

  it("classifies transport errors as retryable", async () => {
    const { client } = fakeClient(new Anthropic.APIConnectionError({ message: "reset" }));
    await expect(new AnthropicExtractor("m", client).extract(input)).rejects.toMatchObject({
      kind: "retryable",
    });
  });
});

describe("FallbackExtractor", () => {
  const ok: DocumentExtractor = {
    name: "ok",
    extract: vi.fn(async () => ({ raw: {}, model: "b", inputTokens: 0, outputTokens: 0 })),
  };

  it("moves to the next model only on a refusal", async () => {
    const refusing: DocumentExtractor = {
      name: "a",
      extract: async () => {
        throw new ExtractorError("refused", "refusal");
      },
    };
    expect((await new FallbackExtractor([refusing, ok]).extract(input)).model).toBe("b");

    const down: DocumentExtractor = {
      name: "a",
      extract: async () => {
        throw new ExtractorError("retryable", "server_error");
      },
    };
    vi.mocked(ok.extract).mockClear();
    await expect(new FallbackExtractor([down, ok]).extract(input)).rejects.toMatchObject({
      code: "server_error",
    });
    expect(ok.extract).not.toHaveBeenCalled();
  });
});
