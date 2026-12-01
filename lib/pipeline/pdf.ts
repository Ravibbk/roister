import { extractText } from "unpdf";

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

export class PdfValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfValidationError";
  }
}

export async function extractIcpPdfText(buffer: Buffer, filename: string): Promise<string> {
  if (buffer.byteLength === 0) {
    throw new PdfValidationError(`"${filename}" is empty.`);
  }
  if (buffer.byteLength > MAX_PDF_BYTES) {
    throw new PdfValidationError(`"${filename}" exceeds the 10 MB PDF size limit.`);
  }

  const header = buffer.subarray(0, 5).toString("ascii");
  if (!header.startsWith("%PDF-")) {
    throw new PdfValidationError(`"${filename}" is not a valid PDF file.`);
  }

  let rawText = "";
  try {
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    rawText = Array.isArray(result.text) ? result.text.join("\n\n") : String(result.text ?? "");
  } catch (err) {
    throw new PdfValidationError(
      `Could not read "${filename}". Make sure it is an unencrypted, valid PDF (${err instanceof Error ? err.message : "parse error"}).`,
    );
  }

  const normalized = rawText
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (normalized.length < 20) {
    throw new PdfValidationError(
      `No readable text could be extracted from "${filename}". Please upload a text-based PDF rather than a scanned image.`,
    );
  }

  return normalized;
}
