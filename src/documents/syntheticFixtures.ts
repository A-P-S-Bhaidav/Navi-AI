import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PNG } from 'pngjs';

/**
 * Visibly fictional synthetic document generator for offline local PDF & OCR tests (NAVI-UPGRADE.md Section 8.2–8.4).
 * Zero real identity documents, zero government seals, zero official layouts, and zero scannable ID numbers.
 */

// Compact 5x7 uppercase/digit/symbol bitmap font for crisp offline Tesseract OCR rendering
const GLYPHS_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00110', '00110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/**
 * Generates a synthetic scanned PNG image containing crisp uppercase text lines.
 * Supports simulated rotation (90 / 180 degrees), top-edge clipping (D03), and low-contrast blur.
 */
export function createSyntheticScanPng(options: {
  lines: string[];
  scale?: number;
  rotateDegrees?: 0 | 90 | 180;
  clipTopEdge?: boolean;
  lowContrastBlur?: boolean;
}): Buffer {
  const scale = options.scale ?? 5;
  const charW = 7 * scale;
  const lineH = 12 * scale;
  const maxCols = Math.max(24, ...options.lines.map((l) => l.length));
  const marginX = 28;
  const marginY = options.clipTopEdge ? 0 : 36;

  const baseW = marginX * 2 + maxCols * charW;
  const baseH = marginY + 36 + options.lines.length * lineH;

  const bg = options.lowContrastBlur ? 210 : 250;
  const fg = options.lowContrastBlur ? 185 : 16;

  const base = new PNG({ width: baseW, height: baseH });
  for (let y = 0; y < baseH; y++) {
    for (let x = 0; x < baseW; x++) {
      const idx = (baseW * y + x) << 2;
      base.data[idx] = bg;
      base.data[idx + 1] = bg;
      base.data[idx + 2] = bg;
      base.data[idx + 3] = 255;
    }
  }

  options.lines.forEach((rawLine, lineIdx) => {
    const line = rawLine.toUpperCase();
    // If clipTopEdge is true, start first line at y = -3*scale so upper pixels touch y=0 border!
    const startY = options.clipTopEdge
      ? lineIdx * lineH - Math.floor(2 * scale)
      : marginY + lineIdx * lineH;

    for (let c = 0; c < line.length; c++) {
      const ch = line[c] ?? ' ';
      const glyph = GLYPHS_5X7[ch] ?? GLYPHS_5X7[' ']!;
      const startX = marginX + c * charW;

      for (let gy = 0; gy < 7; gy++) {
        const rowBits = glyph[gy] ?? '00000';
        for (let gx = 0; gx < 5; gx++) {
          if (rowBits[gx] !== '1') continue;
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = startX + gx * scale + sx;
              const py = startY + gy * scale + sy;
              if (px < 0 || py < 0 || px >= baseW || py >= baseH) continue;
              const idx = (baseW * py + px) << 2;
              base.data[idx] = fg;
              base.data[idx + 1] = fg;
              base.data[idx + 2] = fg;
              base.data[idx + 3] = 255;
            }
          }
        }
      }
    }
  });

  const rot = options.rotateDegrees ?? 0;
  if (rot === 0) {
    return PNG.sync.write(base);
  }

  if (rot === 180) {
    const out = new PNG({ width: baseW, height: baseH });
    for (let y = 0; y < baseH; y++) {
      for (let x = 0; x < baseW; x++) {
        const srcIdx = (baseW * y + x) << 2;
        const dstIdx = (baseW * (baseH - 1 - y) + (baseW - 1 - x)) << 2;
        out.data[dstIdx] = base.data[srcIdx]!;
        out.data[dstIdx + 1] = base.data[srcIdx + 1]!;
        out.data[dstIdx + 2] = base.data[srcIdx + 2]!;
        out.data[dstIdx + 3] = 255;
      }
    }
    return PNG.sync.write(out);
  }

  // 90 degrees clockwise
  const out = new PNG({ width: baseH, height: baseW });
  for (let y = 0; y < baseH; y++) {
    for (let x = 0; x < baseW; x++) {
      const srcIdx = (baseW * y + x) << 2;
      const dstX = baseH - 1 - y;
      const dstY = x;
      const dstIdx = (baseH * dstY + dstX) << 2;
      out.data[dstIdx] = base.data[srcIdx]!;
      out.data[dstIdx + 1] = base.data[srcIdx + 1]!;
      out.data[dstIdx + 2] = base.data[srcIdx + 2]!;
      out.data[dstIdx + 3] = 255;
    }
  }
  return PNG.sync.write(out);
}

/**
 * Generates a synthetic multi-page digital or mixed (digital + scanned PNG page) PDF via pdf-lib.
 */
export async function createSyntheticPdf(
  pages: ReadonlyArray<
    | { kind: 'digital'; lines: string[] }
    | { kind: 'scanned_png'; pngBuffer: Buffer }
  >,
): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);

  for (const p of pages) {
    const page = pdf.addPage([595, 842]);
    if (p.kind === 'digital') {
      page.drawText('SYNTHETIC PRACTICE DOCUMENT - NOT AN OFFICIAL RECORD', {
        x: 48,
        y: 800,
        size: 10,
        font,
        color: rgb(0.4, 0.4, 0.4),
      });
      p.lines.forEach((line, idx) => {
        page.drawText(line, {
          x: 48,
          y: 760 - idx * 24,
          size: 13,
          font,
          color: rgb(0.06, 0.06, 0.06),
        });
      });
    } else {
      const img = await pdf.embedPng(p.pngBuffer);
      const dims = img.scaleToFit(500, 720);
      page.drawImage(img, {
        x: 48,
        y: 800 - dims.height,
        width: dims.width,
        height: dims.height,
      });
    }
  }

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

/**
 * Creates synthetic malformed / encrypted / active-JS PDF buffers for security rejection tests (D10, A08).
 */
export function createSimulatedEncryptedPdfBuffer(): Buffer {
  return Buffer.from(
    '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n2 0 obj << /Filter /Standard /Encrypt >> endobj\n%%EOF',
    'utf8',
  );
}

export function createSimulatedActiveJsPdfBuffer(): Buffer {
  return Buffer.from(
    '%PDF-1.7\n1 0 obj << /Type /Catalog /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF',
    'utf8',
  );
}
