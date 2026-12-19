import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { explainTreatment } from "./explain-treatment";

function client(content: unknown[]) {
  const create = vi.fn(async () => ({
    model: "claude-sonnet-5",
    content,
    usage: { input_tokens: 900, output_tokens: 300 },
  }));
  return { client: { messages: { create } } as unknown as Anthropic, create };
}

const toolUse = (input: object) => ({ type: "tool_use", name: "provide_explanation", input });

describe("explainTreatment", () => {
  it("returns the explanation with the model and the tokens it used", async () => {
    const { client: c } = client([
      toolUse({
        is_readable: true,
        treatments: [{ name: "Crown", explanation: "A cap." }],
        questions: ["What is included?"],
      }),
    ]);
    const out = await explainTreatment(
      { data: Buffer.from("x"), contentType: "image/png" },
      "en",
      c,
    );
    expect(out).toEqual({
      explanation: {
        treatments: [{ name: "Crown", explanation: "A cap." }],
        questions: ["What is included?"],
        isReadable: true,
      },
      model: "claude-sonnet-5",
      inputTokens: 900,
      outputTokens: 300,
    });
  });

  it("sends a PDF as a document and an image as an image", async () => {
    const pdf = client([toolUse({ is_readable: true })]);
    await explainTreatment(
      { data: Buffer.from("%PDF"), contentType: "application/pdf" },
      "he",
      pdf.client,
    );
    const pdfBlock = (pdf.create.mock.calls[0] as unknown[])[0] as Anthropic.MessageCreateParams;
    expect((pdfBlock.messages[0].content as Anthropic.ContentBlockParam[])[0]).toMatchObject({
      type: "document",
      source: { media_type: "application/pdf" },
    });

    const img = client([toolUse({ is_readable: true })]);
    await explainTreatment({ data: Buffer.from("x"), contentType: "image/png" }, "en", img.client);
    const imgBlock = (img.create.mock.calls[0] as unknown[])[0] as Anthropic.MessageCreateParams;
    expect((imgBlock.messages[0].content as Anthropic.ContentBlockParam[])[0]).toMatchObject({
      type: "image",
      source: { media_type: "image/png" },
    });
  });

  it("uses the prompt of the patient's language and caps the answer's length", async () => {
    const he = client([toolUse({ is_readable: true })]);
    await explainTreatment({ data: Buffer.from("x"), contentType: "image/jpeg" }, "he", he.client);
    const params = (he.create.mock.calls[0] as unknown[])[0] as Anthropic.MessageCreateParams;
    expect(String(params.system)).toContain("בעברית");
    expect(params.max_tokens).toBe(4000);
  });

  it("treats a missing or empty reply as unreadable rather than inventing content", async () => {
    const empty = client([toolUse({})]);
    const out = await explainTreatment(
      { data: Buffer.from("x"), contentType: "image/jpeg" },
      "en",
      empty.client,
    );
    expect(out.explanation).toEqual({ treatments: [], questions: [], isReadable: false });

    const none = client([{ type: "text", text: "hello" }]);
    await expect(
      explainTreatment({ data: Buffer.from("x"), contentType: "image/jpeg" }, "en", none.client),
    ).rejects.toThrow("structured output");
  });
});
