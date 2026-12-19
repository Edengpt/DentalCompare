import { PDFDocument } from "pdf-lib";

/**
 * The most pages we send for translation. A treatment plan is one to three
 * pages. Anything far longer is a scanned record or the wrong file, and paying
 * to translate it would only bury the plan.
 */
export const MAX_PDF_PAGES = 10;

/** Pages in a PDF, or null when the file cannot be parsed as one. */
export async function pdfPageCount(bytes: Uint8Array): Promise<number | null> {
  try {
    // ignoreEncryption: a PDF with an owner password (print/copy restrictions)
    // still has readable pages. Only the count is read here, nothing else.
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  } catch {
    return null;
  }
}
