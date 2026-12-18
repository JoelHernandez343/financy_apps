import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractImageMaskTextItems, normalizeBancanetText } from "./bancanet-glyphs.ts";

export interface PdfTextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfLine {
  y: number;
  items: PdfTextItem[];
  text: string;
}

export interface PdfPage {
  pageNumber: number;
  width: number;
  height: number;
  items: PdfTextItem[];
  lines: PdfLine[];
  text: string;
}

export interface ExtractedPdf {
  sourceFile: string;
  pages: PdfPage[];
  fullText: string;
}

const LINE_Y_TOLERANCE = 2.5;

function isTextItem(item: unknown): item is { str: string; transform: number[]; width: number; height: number } {
  return (
    typeof item === "object" &&
    item !== null &&
    "str" in item &&
    typeof item.str === "string" &&
    "transform" in item &&
    Array.isArray(item.transform) &&
    item.transform.length >= 6
  );
}

/** Group positioned text items into visual lines (top-to-bottom, left-to-right). */
export function groupItemsIntoLines(items: readonly PdfTextItem[], yTolerance: number = LINE_Y_TOLERANCE): PdfLine[] {
  const nonEmpty = items.filter((item) => item.text.trim().length > 0);
  const sorted = nonEmpty.toSorted((a, b) => b.y - a.y || a.x - b.x);

  const buckets: { y: number; items: PdfTextItem[] }[] = [];
  for (const item of sorted) {
    const existing = buckets.find((bucket) => Math.abs(bucket.y - item.y) <= yTolerance);
    if (existing) {
      existing.items.push(item);
    } else {
      buckets.push({ y: item.y, items: [item] });
    }
  }

  return buckets
    .toSorted((a, b) => b.y - a.y)
    .map((bucket) => {
      const ordered = bucket.items.toSorted((a, b) => a.x - b.x);
      const text = ordered
        .map((item) => item.text.trim())
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      return { y: bucket.y, items: ordered, text };
    });
}

const BANCANET_BROKEN_ACCENTS = /[•©¥ì£]/;

function needsBancanetGlyphDecoding(rawStrings: readonly string[]): boolean {
  const joined = rawStrings.join(" ");
  return (
    BANCANET_BROKEN_ACCENTS.test(joined) ||
    (joined.includes("Estado de Cuenta Mensual") && !joined.includes("Tarjeta de Crédito"))
  );
}

/** Extract all pages, positioned text items, and grouped lines from a PDF file. */
export async function extractPdf(filePath: string): Promise<ExtractedPdf> {
  const bytes = await readFile(filePath);
  const loadingTask = getDocument({
    data: new Uint8Array(bytes),
    verbosity: VerbosityLevel.ERRORS,
    useSystemFonts: true,
  });

  const doc = await loadingTask.promise;
  try {
    // Check page 1 first to avoid calling getOperatorList() on standard native-text PDFs
    const firstPage = await doc.getPage(1);
    const firstContent = await firstPage.getTextContent();
    const firstStrings = firstContent.items.flatMap((item) => (isTextItem(item) ? [item.str] : []));
    const decodeImageMasks = needsBancanetGlyphDecoding(firstStrings);

    const pageNumbers = Array.from({ length: doc.numPages }, (_, index) => index + 1);
    const pages = await Promise.all(
      pageNumbers.map(async (pageNumber): Promise<PdfPage> => {
        const page = pageNumber === 1 ? firstPage : await doc.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const content = pageNumber === 1 ? firstContent : await page.getTextContent();

        const maskItems = decodeImageMasks
          ? await page
              .getOperatorList()
              .then((opList) => extractImageMaskTextItems(opList.fnArray, opList.argsArray, (id) => page.objs.get(id)))
          : [];

        const textItems: PdfTextItem[] = content.items.flatMap((raw) => {
          if (!isTextItem(raw)) return [];
          return [
            {
              text: decodeImageMasks ? normalizeBancanetText(raw.str) : raw.str,
              x: raw.transform[4] ?? 0,
              y: raw.transform[5] ?? 0,
              width: raw.width,
              height: raw.height,
            },
          ];
        });
        const items = [...textItems, ...maskItems];

        const lines = groupItemsIntoLines(items);
        const text = lines.map((line) => line.text).join("\n");
        return {
          pageNumber,
          width: viewport.width,
          height: viewport.height,
          items,
          lines,
          text,
        };
      }),
    );

    return {
      sourceFile: path.basename(filePath),
      pages,
      fullText: pages.map((page) => page.text).join("\n\n"),
    };
  } finally {
    await loadingTask.destroy();
  }
}
