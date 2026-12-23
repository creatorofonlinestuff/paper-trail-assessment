/**
 * Text extraction for downloaded PDFs in E2E assertions.
 *
 * Prefers pdfjs-dist (already a runtime dependency) so compressed object
 * streams, font encodings and CID text are decoded properly. A dependency-free
 * FlateDecode + text-operator parser is kept as a fallback for environments
 * where the legacy pdfjs build cannot load.
 */

import fs from 'node:fs';
import zlib from 'node:zlib';

function decodeLiteral(value: string): string {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

/** Dependency-free extraction from uncompressed or FlateDecode content streams. */
export function extractPdfTextRaw(buffer: Uint8Array): string {
  const latin = Buffer.from(buffer).toString('latin1');
  const chunks: string[] = [];
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let stream: RegExpExecArray | null;

  while ((stream = streamPattern.exec(latin)) !== null) {
    const raw = Buffer.from(stream[1], 'latin1');
    let decoded = '';
    try {
      decoded = zlib.inflateSync(raw).toString('latin1');
    } catch {
      try {
        decoded = zlib.inflateRawSync(raw).toString('latin1');
      } catch {
        decoded = stream[1];
      }
    }

    const literalPattern = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let literal: RegExpExecArray | null;
    while ((literal = literalPattern.exec(decoded)) !== null) {
      chunks.push(decodeLiteral(literal[1]));
    }

    const hexPattern = /<([0-9A-Fa-f]{4,})>/g;
    let hex: RegExpExecArray | null;
    while ((hex = hexPattern.exec(decoded)) !== null) {
      if (hex[1].length % 2 !== 0) continue;
      const bytes = Buffer.from(hex[1], 'hex');
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        const swapped = Buffer.alloc(bytes.length - 2);
        for (let index = 2; index + 1 < bytes.length; index += 2) {
          swapped[index - 2] = bytes[index + 1];
          swapped[index - 1] = bytes[index];
        }
        chunks.push(swapped.toString('utf16le'));
      } else {
        const ascii = bytes.toString('latin1');
        if (/^[\x20-\x7E\r\n]+$/.test(ascii)) chunks.push(ascii);
      }
    }
  }

  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

async function extractWithPdfJs(buffer: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
    disableFontFace: true,
    verbosity: 0,
  });
  const document = await loadingTask.promise;

  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim(),
      );
    }
    return pages.filter(Boolean).join('\n');
  } finally {
    await loadingTask.destroy();
  }
}

/** Extracts readable text from a PDF file, with a raw-parser fallback. */
export async function extractPdfText(filePath: string): Promise<string> {
  const buffer = fs.readFileSync(filePath);
  try {
    const text = await extractWithPdfJs(buffer);
    if (text.trim()) return text;
  } catch {
    // Fall through to the dependency-free parser.
  }
  return extractPdfTextRaw(buffer);
}
