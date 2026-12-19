import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { pdfPageCount } from "./pdf";

async function pdfWith(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return doc.save();
}

describe("pdfPageCount", () => {
  it("counts the pages of a multi-page PDF", async () => {
    expect(await pdfPageCount(await pdfWith(3))).toBe(3);
    expect(await pdfPageCount(await pdfWith(12))).toBe(12);
  });

  it("returns null for bytes that are not a PDF", async () => {
    expect(await pdfPageCount(new TextEncoder().encode("%PDF-1.7 not really"))).toBeNull();
  });
});
