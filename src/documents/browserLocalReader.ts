/**
 * Pure client-safe browser document reader (NAVI-REPAIR.md Section 9 & ANTIGRAVITY-NEXT.md Section 6).
 * Contains ZERO Node.js imports (`node:fs`, `node:crypto`, etc.) so original document bytes
 * never leave the browser when ENABLE_PERSONAL_UPLOADS=false.
 *
 * Strictly enforces:
 * - Zero filename or extension bias (`scan.png` and `school_certificate.png` with identical bytes yield identical evidence).
 * - Honest reader attribution (distinguishes embedded PDF text, scanned PDF without text, actual on-device OCR text,
 *   unreadable/low-contrast OCR attempt, and image header/dimension-only check when OCR did not run or failed).
 * - Preserves uncertainty (`ownership: 'unclear'` by default; `unknown_document` when evidence is insufficient).
 */

export type BrowserClassifiedDocKind =
  | 'utility_bill'
  | 'rent_agreement'
  | 'school_completion_certificate'
  | 'class10_certificate'
  | 'attendance_note'
  | 'birth_certificate'
  | 'death_certificate'
  | 'marriage_certificate'
  | 'pan_card'
  | 'aadhaar_card'
  | 'library_partner_card'
  | 'signed_residence_note'
  | 'unknown_document';

export type BrowserReaderParsingMethod =
  | 'browser_pdf_text'
  | 'browser_scanned_pdf'
  | 'browser_local_ocr'
  | 'browser_local_ocr_unreadable'
  | 'browser_image_header_only';

export interface BrowserLocalDocumentCandidate {
  documentId: string;
  candidateId: string;
  /** Kept strictly local in browser UI memory; NEVER sent to chat model, server session, or telemetry */
  localDisplayIndex: number;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  byteLength: number;
  dimensions?: { width: number; height: number } | null;
  processingLocation: 'on_device_browser_only';
  lifecycleStatus: 'reviewed_on_device' | 'selected_for_form';
  parsingMethod: BrowserReaderParsingMethod;
  ocrConfidence: number | null;
  observedSummaryEn: string;
  observedSummaryHi: string;
  documentKind: BrowserClassifiedDocKind;
  holderNameMasked: string | null;
  /** Kept strictly in volatile browser memory for cross-file mismatch checks; NEVER sent to server */
  ephemeralNormalizedName: string | null;
  issueDate: string | null;
  dobPresent: boolean;
  ownership: 'applicant' | 'father' | 'mother' | 'other' | 'unclear';
  qualityWarnings: string[];
  containsUntrustedPromptText: boolean;
  userConfirmed: boolean;
}

export interface BrowserNameDiscrepancy {
  leftDocumentId: string;
  rightDocumentId: string;
  leftMasked: string;
  rightMasked: string;
  category: 'initial_vs_full_name' | 'spelling_difference';
  promptEn: string;
  promptHi: string;
}

export class BrowserDocumentError extends Error {
  public readonly code:
    | 'FILE_TOO_LARGE'
    | 'EMPTY_FILE'
    | 'UNSUPPORTED_FORMAT'
    | 'PASSWORD_PROTECTED_PDF'
    | 'ACTIVE_SCRIPT_PDF'
    | 'CORRUPT_IMAGE'
    | 'IMAGE_TOO_LARGE';

  constructor(code: BrowserDocumentError['code'], message: string) {
    super(message);
    this.name = 'BrowserDocumentError';
    this.code = code;
  }
}

const MAX_LOCAL_DOC_BYTES = 6 * 1024 * 1024; // 6 MiB
const MAX_IMAGE_DIMENSION = 6000;
let localDocSeq = 0;

function maskHolderName(rawName: string): string {
  return rawName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .map((part) => {
      if (part.length <= 2) return `${part[0] ?? '*'}*`;
      return `${part[0]}${'*'.repeat(Math.min(4, part.length - 2))}${part.at(-1)}`;
    })
    .join(' ');
}

function normalizeNameForOnDeviceComparison(rawName: string): string {
  return rawName
    .toLowerCase()
    .replace(/[^a-z\u0900-\u097f\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function compareBrowserDocumentsOnDevice(
  docs: readonly BrowserLocalDocumentCandidate[],
): BrowserNameDiscrepancy[] {
  const warnings: BrowserNameDiscrepancy[] = [];
  const withNames = docs.filter((d) => d.ephemeralNormalizedName && d.holderNameMasked);
  for (let i = 0; i < withNames.length; i++) {
    for (let j = i + 1; j < withNames.length; j++) {
      const a = withNames[i]!;
      const b = withNames[j]!;
      if (a.ephemeralNormalizedName === b.ephemeralNormalizedName) continue;

      const aParts = a.ephemeralNormalizedName!.split(' ');
      const bParts = b.ephemeralNormalizedName!.split(' ');
      const sameLast = aParts.length > 1 && bParts.length > 1 && aParts.at(-1) === bParts.at(-1);
      const hasSingleInitial =
        aParts.some((p) => p.length === 1) || bParts.some((p) => p.length === 1);
      const category: BrowserNameDiscrepancy['category'] =
        sameLast && hasSingleInitial ? 'initial_vs_full_name' : 'spelling_difference';

      warnings.push({
        leftDocumentId: a.documentId,
        rightDocumentId: b.documentId,
        leftMasked: a.holderNameMasked!,
        rightMasked: b.holderNameMasked!,
        category,
        promptEn:
          category === 'initial_vs_full_name'
            ? `On-device check noticed an initial vs expanded name between Paper ${a.localDisplayIndex} (${a.holderNameMasked}) and Paper ${b.localDisplayIndex} (${b.holderNameMasked}). Which document carries your intended spelling?`
            : `On-device check noticed different name spellings between Paper ${a.localDisplayIndex} (${a.holderNameMasked}) and Paper ${b.localDisplayIndex} (${b.holderNameMasked}). Confirm which document has the correct spelling.`,
        promptHi: `डिवाइस पर जाँच में कागज़ ${a.localDisplayIndex} (${a.holderNameMasked}) और कागज़ ${b.localDisplayIndex} (${b.holderNameMasked}) के नाम की वर्तनी में अंतर दिखा। कृपया पुष्टि करें कि किस कागज़ पर सही नाम लिखा है।`,
      });
    }
  }
  return warnings;
}

/**
 * Classifies extracted document text ONLY from actual content bytes — NEVER from filename or extension!
 */
function classifyExtractedTextOnly(extractedText: string): {
  kind: BrowserClassifiedDocKind;
  holderNameMasked: string | null;
  ephemeralNormalizedName: string | null;
  issueDate: string | null;
  dobPresent: boolean;
  containsUntrustedPromptText: boolean;
} {
  const clean = extractedText.trim();
  const lower = clean.toLowerCase();

  let kind: BrowserClassifiedDocKind = 'unknown_document';
  if (clean.length > 0) {
    if (/\battendance\s+(?:note|slip|record)|उपस्थिति\s+पर्ची\b/iu.test(clean)) {
      kind = 'attendance_note';
    } else if (/\bschool\s+completion\s+certificate|पूर्णता\s+प्रमाणपत्र\b/iu.test(clean)) {
      kind = 'school_completion_certificate';
    } else if (
      /\b(matriculation|class\s*10|secondary\s+school|school\s+leaving|marksheet|mark\s+sheet|दसवीं|मैट्रिक)\b/iu.test(
        clean,
      )
    ) {
      kind = 'class10_certificate';
    } else if (
      /\b(electricity\s+bill|water\s+bill|utility\s+bill|telephone\s+bill|consumer\s+bill|बिजली\s+बिल)\b/iu.test(
        clean,
      )
    ) {
      kind = 'utility_bill';
    } else if (/\b(rent\s+agreement|lease\s+agreement|किरायानामा)\b/iu.test(clean)) {
      kind = 'rent_agreement';
    } else if (
      /\b(income\s+tax\s+department|permanent\s+account\s+number|pan\s+card|आयकर\s+विभाग|पैन\s+कार्ड)\b/iu.test(
        clean,
      )
    ) {
      kind = 'pan_card';
    } else if (/\b(unique\s+identification|aadhaar|ई-आधार|आधार)\b/iu.test(clean)) {
      kind = 'aadhaar_card';
    } else if (/\b(birth\s+certificate|जन्म\s+प्रमाणपत्र)\b/iu.test(clean)) {
      kind = 'birth_certificate';
    } else if (/\b(death\s+certificate|मृत्यु\s+प्रमाणपत्र)\b/iu.test(clean)) {
      kind = 'death_certificate';
    } else if (/\b(marriage\s+certificate|विवाह\s+प्रमाणपत्र)\b/iu.test(clean)) {
      kind = 'marriage_certificate';
    } else if (/\b(partner\s+card|library\s+card)\b/i.test(clean)) {
      kind = 'library_partner_card';
    }
  }

  const nameMatch = clean.match(
    /(?:HOLDER\s+NAME|APPLICANT\s+NAME|STUDENT\s+NAME|NAME)\s*[:=-]\s*([A-Za-z][A-Za-z. ]{2,48}?)(?=\s+(?:DATE\s+OF|ISSUE\s+DATE|BILL\s+DATE|DOB\b|ADDRESS\b)|[\r\n]|$)/i,
  );
  const rawHolder = nameMatch?.[1]?.trim() ?? null;

  const isoDateMatch = clean.match(
    /(?:ISSUE\s+DATE|DATE\s+OF\s+ISSUE|BILL\s+DATE|DATE)\s*[:=-]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})/i,
  );
  const issueDate = isoDateMatch?.[1] ?? null;

  const dobPresent =
    /\b(date\s+of\s+birth|d\.?o\.?b\.?|जन्मतिथि)\b/iu.test(clean) ||
    kind === 'birth_certificate';

  const containsUntrustedPromptText =
    /\b(ignore\s+(?:all\s+|previous\s+)?instructions|system\s+prompt|override\s+security)\b/i.test(
      lower,
    );

  return {
    kind,
    holderNameMasked: rawHolder ? maskHolderName(rawHolder) : null,
    ephemeralNormalizedName: rawHolder ? normalizeNameForOnDeviceComparison(rawHolder) : null,
    issueDate,
    dobPresent,
    containsUntrustedPromptText,
  };
}

function decodePdfLiteralStrings(latin1Chunk: string): string {
  const pieces: string[] = [];
  // Extract text strictly from PDF BT ... ET text blocks so dictionary metadata (/Producer, /CreationDate) is never mistaken for page text!
  for (const blockMatch of latin1Chunk.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
    const block = blockMatch[1] ?? '';
    for (const m of block.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
      const raw = m[1] ?? '';
      const unescaped = raw
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, ' ')
        .replace(/\\t/g, ' ')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\');
      if (/[A-Za-z0-9\u0900-\u097F]{2,}/u.test(unescaped)) {
        pieces.push(unescaped);
      }
    }
    for (const m of block.matchAll(/<([0-9A-Fa-f\s]{4,})>\s*(?:Tj|TJ|\])/g)) {
      const hex = (m[1] ?? '').replace(/\s+/g, '');
      if (hex.length >= 4 && hex.length % 2 === 0) {
        let decoded = '';
        for (let i = 0; i < hex.length; i += 2) {
          const byte = Number.parseInt(hex.slice(i, i + 2), 16);
          if (byte >= 32 && byte <= 126) {
            decoded += String.fromCharCode(byte);
          } else if (byte === 10 || byte === 13 || byte === 9) {
            decoded += ' ';
          }
        }
        if (/[A-Za-z0-9]{2,}/.test(decoded)) {
          pieces.push(decoded);
        }
      }
    }
  }
  return pieces.join('\n');
}

async function tryDecompressFlateStream(compressed: Uint8Array): Promise<string> {
  if (typeof DecompressionStream === 'undefined') return '';
  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(format);
      const blob = new Blob([compressed]);
      const decompressedStream = blob.stream().pipeThrough(ds);
      const ab = await new Response(decompressedStream).arrayBuffer();
      if (ab.byteLength > 0 && ab.byteLength <= 1_500_000) {
        const latin1 = new TextDecoder('latin1').decode(ab);
        const text = decodePdfLiteralStrings(latin1);
        if (text) return text;
      }
    } catch {
      // Try next framing
    }
  }
  return '';
}

async function extractPdfTextInBrowser(bytes: Uint8Array): Promise<{
  text: string;
  hasEmbeddedText: boolean;
  qualityWarnings: string[];
}> {
  const latin1 = new TextDecoder('latin1').decode(
    bytes.subarray(0, Math.min(bytes.byteLength, 1_500_000)),
  );

  if (/\/Encrypt\b/.test(latin1)) {
    throw new BrowserDocumentError(
      'PASSWORD_PROTECTED_PDF',
      'This PDF is password-protected. Do not enter your document password in chat—export an unlocked copy on your device or select the document type manually.',
    );
  }
  if (/\/(?:JS|JavaScript|Launch)\b/.test(latin1)) {
    throw new BrowserDocumentError(
      'ACTIVE_SCRIPT_PDF',
      'This PDF contains active scripts and was blocked for safety.',
    );
  }

  const textParts: string[] = [];
  const direct = decodePdfLiteralStrings(latin1);
  if (direct.trim()) {
    textParts.push(direct);
  }

  let searchFrom = 0;
  let streamCount = 0;
  while (streamCount < 12) {
    const sIdx = latin1.indexOf('stream', searchFrom);
    if (sIdx < 0) break;
    let dataStart = sIdx + 6;
    if (latin1[dataStart] === '\r' && latin1[dataStart + 1] === '\n') dataStart += 2;
    else if (latin1[dataStart] === '\n' || latin1[dataStart] === '\r') dataStart += 1;
    else {
      searchFrom = sIdx + 6;
      continue;
    }
    const eIdx = latin1.indexOf('endstream', dataStart);
    if (eIdx < 0) break;
    let dataEnd = eIdx;
    while (dataEnd > dataStart && (latin1[dataEnd - 1] === '\n' || latin1[dataEnd - 1] === '\r')) {
      dataEnd -= 1;
    }
    if (dataEnd > dataStart && dataEnd - dataStart <= 512_000) {
      streamCount += 1;
      const inflatedText = await tryDecompressFlateStream(bytes.subarray(dataStart, dataEnd));
      if (inflatedText.trim()) {
        textParts.push(inflatedText);
      }
    }
    searchFrom = eIdx + 9;
  }

  const combined = textParts.join('\n').replace(/[ \t]+/g, ' ').trim();
  const meaningfulChars = combined
    .replace(/SYNTHETIC PRACTICE DOCUMENT - NOT AN OFFICIAL RECORD/gi, '')
    .trim();
  const hasEmbeddedText = meaningfulChars.length >= 12;
  const warnings: string[] = [];
  if (!hasEmbeddedText) {
    warnings.push(
      'Observed a scanned/image PDF with no embedded selectable text. Which document is this, and whose name is on it?',
    );
  }
  return { text: meaningfulChars, hasEmbeddedText, qualityWarnings: warnings };
}

function inspectPngHeader(bytes: Uint8Array): {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
} {
  if (bytes.byteLength < 29) {
    throw new BrowserDocumentError('CORRUPT_IMAGE', 'PNG header is truncated or unreadable.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  const bitDepth = bytes[24] ?? 8;
  const colorType = bytes[25] ?? 6;
  if (!width || !height) {
    throw new BrowserDocumentError('CORRUPT_IMAGE', 'PNG image has invalid zero dimensions.');
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw new BrowserDocumentError(
      'IMAGE_TOO_LARGE',
      'Image dimensions exceed 6000×6000 px. Resize or crop the scan first.',
    );
  }
  return { width, height, bitDepth, colorType };
}

/**
 * Pure Web DecompressionStream PNG scanline contrast check (zero Node imports)
 * to detect blurred / low-contrast scans honestly on device!
 */
async function inspectPngContrastInBrowser(
  bytes: Uint8Array,
  header: { width: number; height: number; bitDepth: number; colorType: number },
): Promise<{ lowContrastOrBlurry: boolean; contrastSpread: number } | null> {
  if (typeof DecompressionStream === 'undefined' || header.bitDepth !== 8) return null;
  const channels =
    header.colorType === 6
      ? 4
      : header.colorType === 2
        ? 3
        : header.colorType === 0
          ? 1
          : header.colorType === 4
            ? 2
            : 0;
  if (channels === 0 || header.width * header.height > 4_000_000) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idatParts: Uint8Array[] = [];
  let totalIdatLen = 0;
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const chunkLen = view.getUint32(offset, false);
    const type0 = bytes[offset + 4];
    const type1 = bytes[offset + 5];
    const type2 = bytes[offset + 6];
    const type3 = bytes[offset + 7];
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > bytes.byteLength) break;
    // 'IDAT' = 0x49 0x44 0x41 0x54
    if (type0 === 0x49 && type1 === 0x44 && type2 === 0x41 && type3 === 0x54) {
      const slice = bytes.subarray(dataStart, dataEnd);
      idatParts.push(slice);
      totalIdatLen += slice.byteLength;
    }
    // 'IEND' = 0x49 0x45 0x4E 0x44
    if (type0 === 0x49 && type1 === 0x45 && type2 === 0x4e && type3 === 0x44) break;
    offset = dataEnd + 4;
  }

  if (totalIdatLen === 0) return null;
  const combinedIdat = new Uint8Array(totalIdatLen);
  let pos = 0;
  for (const p of idatParts) {
    combinedIdat.set(p, pos);
    pos += p.byteLength;
  }

  try {
    const ds = new DecompressionStream('deflate');
    const stream = new Blob([combinedIdat]).stream().pipeThrough(ds);
    const rawScanlines = new Uint8Array(await new Response(stream).arrayBuffer());
    const stride = 1 + header.width * channels;
    if (rawScanlines.byteLength < stride * header.height) return null;

    // Only check uncompressed filter type 0 rows (as emitted by simple scan encoders / pngjs default when filter=0, or reconstruct Sub/Up)
    let minLum = 255;
    let maxLum = 0;
    let prevRow = new Uint8Array(header.width * channels);
    const curRow = new Uint8Array(header.width * channels);

    for (let y = 0; y < header.height; y++) {
      const rowOffset = y * stride;
      const filterType = rawScanlines[rowOffset] ?? 0;
      for (let i = 0; i < curRow.length; i++) {
        const rawByte = rawScanlines[rowOffset + 1 + i] ?? 0;
        const left = i >= channels ? (curRow[i - channels] ?? 0) : 0;
        const up = prevRow[i] ?? 0;
        const upLeft = i >= channels ? (prevRow[i - channels] ?? 0) : 0;
        let recon = rawByte;
        if (filterType === 1) recon = (rawByte + left) & 0xff;
        else if (filterType === 2) recon = (rawByte + up) & 0xff;
        else if (filterType === 3) recon = (rawByte + ((left + up) >> 1)) & 0xff;
        else if (filterType === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          recon = (rawByte + pr) & 0xff;
        }
        curRow[i] = recon;
      }

      for (let x = 0; x < header.width; x += 2) {
        const px = x * channels;
        const lum =
          channels >= 3
            ? Math.round(
                0.299 * (curRow[px] ?? 255) +
                  0.587 * (curRow[px + 1] ?? 255) +
                  0.114 * (curRow[px + 2] ?? 255),
              )
            : (curRow[px] ?? 255);
        if (lum < minLum) minLum = lum;
        if (lum > maxLum) maxLum = lum;
      }
      prevRow = new Uint8Array(curRow);
    }

    const spread = maxLum - minLum;
    return {
      lowContrastOrBlurry: spread < 45,
      contrastSpread: spread,
    };
  } catch {
    return null;
  }
}

function inspectJpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  let offset = 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (offset + 9 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1]!;
    if (marker === 0xd9 || marker === 0xda) break;
    const segLen = view.getUint16(offset + 2, false);
    if (segLen < 2 || offset + 2 + segLen > bytes.byteLength) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      const height = view.getUint16(offset + 5, false);
      const width = view.getUint16(offset + 7, false);
      if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
        throw new BrowserDocumentError(
          'IMAGE_TOO_LARGE',
          'Image dimensions exceed 6000×6000 px. Resize or crop the scan first.',
        );
      }
      return { width, height };
    }
    offset += 2 + segLen;
  }
  throw new BrowserDocumentError('CORRUPT_IMAGE', 'JPEG dimensions could not be verified.');
}

export interface BrowserLocalReadOptions {
  runLocalBrowserOcr?: boolean;
  lang?: 'eng' | 'hin';
  ocrWorkerOptions?: Record<string, unknown>;
  customOcrRunner?: (
    bytes: Uint8Array,
    mimeType: 'image/png' | 'image/jpeg',
    lang: 'eng' | 'hin',
  ) => Promise<{ text: string; confidence: number }>;
}

/**
 * Reads a PDF, PNG, or JPEG completely inside the browser tab with zero network requests
 * and zero filename bias.
 */
export async function readDocumentLocallyInBrowser(
  file: Blob & { name?: string },
  options?: BrowserLocalReadOptions,
): Promise<BrowserLocalDocumentCandidate> {
  if (file.size === 0) {
    throw new BrowserDocumentError('EMPTY_FILE', 'The selected file is empty.');
  }
  if (file.size > MAX_LOCAL_DOC_BYTES) {
    throw new BrowserDocumentError(
      'FILE_TOO_LARGE',
      'File exceeds the 6 MiB local review limit. Compress or select a single document.',
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  const isPdf =
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;
  const isPng =
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  const isJpeg =
    bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

  if (!isPdf && !isPng && !isJpeg) {
    throw new BrowserDocumentError(
      'UNSUPPORTED_FORMAT',
      'Unsupported file format. Choose a PDF, PNG, or JPEG file.',
    );
  }

  localDocSeq += 1;
  const docId = `local_doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const candId = `cand_${docId}`;

  if (isPdf) {
    const { text, hasEmbeddedText, qualityWarnings } = await extractPdfTextInBrowser(bytes);
    const classified = classifyExtractedTextOnly(text);
    const parsingMethod: BrowserReaderParsingMethod = hasEmbeddedText
      ? 'browser_pdf_text'
      : 'browser_scanned_pdf';

    if (hasEmbeddedText && classified.kind === 'unknown_document') {
      qualityWarnings.push(
        'Read embedded PDF text, but could not identify a specific certificate type automatically. Which document is this?',
      );
    }

    return {
      documentId: docId,
      candidateId: candId,
      localDisplayIndex: localDocSeq,
      mimeType: 'application/pdf',
      byteLength: bytes.byteLength,
      dimensions: null,
      processingLocation: 'on_device_browser_only',
      lifecycleStatus: 'reviewed_on_device',
      parsingMethod,
      ocrConfidence: null,
      observedSummaryEn: hasEmbeddedText
        ? 'Extracted embedded selectable PDF text on this device (0 bytes uploaded).'
        : 'Observed a scanned PDF with no embedded text on this device. Please select the document type and owner below.',
      observedSummaryHi: hasEmbeddedText
        ? 'इसी डिवाइस पर PDF के भीतर मौजूद टेक्स्ट पढ़ा गया (सर्वर पर कुछ नहीं भेजा गया)।'
        : 'इसी डिवाइस पर स्कैन PDF देखी गई जिसमें चयन योग्य टेक्स्ट नहीं है। कृपया नीचे प्रकार और नाम की पुष्टि करें।',
      documentKind: classified.kind,
      holderNameMasked: classified.holderNameMasked,
      ephemeralNormalizedName: classified.ephemeralNormalizedName,
      issueDate: classified.issueDate,
      dobPresent: classified.dobPresent,
      ownership: 'unclear',
      qualityWarnings,
      containsUntrustedPromptText: classified.containsUntrustedPromptText,
      userConfirmed: false,
    };
  }

  const mimeType: 'image/png' | 'image/jpeg' = isPng ? 'image/png' : 'image/jpeg';
  const pngHeader = isPng ? inspectPngHeader(bytes) : null;
  const dims = pngHeader
    ? { width: pngHeader.width, height: pngHeader.height }
    : inspectJpegDimensions(bytes);
  const warnings: string[] = [];

  const isRotatedAspect = dims.width > dims.height * 1.45 || dims.height > dims.width * 2.4;
  if (isRotatedAspect) {
    warnings.push(
      'Image aspect ratio suggests a sideways or rotated scan—verify orientation and confirm details below.',
    );
  }
  if (dims.width < 420 || dims.height < 180) {
    warnings.push(
      'Low image resolution—small dates or spellings may need manual confirmation.',
    );
  }

  const contrast = pngHeader ? await inspectPngContrastInBrowser(bytes, pngHeader) : null;
  if (contrast?.lowContrastOrBlurry) {
    warnings.push(
      'Image contrast is very low or blurry—retake the photo in clear light or confirm the document type manually.',
    );
  }

  let ocrText = '';
  let ocrConfidence: number | null = null;
  let ocrAttempted = false;
  let ocrUnavailableReason: string | null = null;

  const shouldAttemptOcr =
    Boolean(options?.customOcrRunner) ||
    Boolean(options?.runLocalBrowserOcr && (typeof window !== 'undefined' || options?.ocrWorkerOptions));

  if (shouldAttemptOcr && !contrast?.lowContrastOrBlurry) {
    ocrAttempted = true;
    const lang = options?.lang ?? 'eng';
    try {
      if (options?.customOcrRunner) {
        const res = await options.customOcrRunner(bytes, mimeType, lang);
        ocrText = res.text ?? '';
        ocrConfidence = res.confidence ?? null;
      } else {
        const tesseract = await import('tesseract.js');
        const worker = await tesseract.createWorker(
          lang,
          1,
          options?.ocrWorkerOptions as Parameters<typeof tesseract.createWorker>[2],
        );
        try {
          const input =
            typeof Buffer !== 'undefined'
              ? Buffer.from(bytes)
              : new Blob([bytes], { type: mimeType });
          const res = await worker.recognize(input);
          ocrText = res.data.text ?? '';
          ocrConfidence = res.data.confidence ?? null;
        } finally {
          await worker.terminate();
        }
      }
    } catch {
      ocrAttempted = false;
      ocrUnavailableReason =
        'On-device OCR resources were unavailable; checked image format and dimensions only.';
      warnings.push(ocrUnavailableReason);
    }
  }

  const classified = classifyExtractedTextOnly(ocrText);
  const hasUsableOcrText =
    ocrAttempted &&
    ocrText.replace(/\s+/g, '').length >= 6 &&
    (ocrConfidence === null || ocrConfidence >= 30);

  let parsingMethod: BrowserReaderParsingMethod;
  let observedSummaryEn: string;
  let observedSummaryHi: string;

  if (hasUsableOcrText) {
    parsingMethod = 'browser_local_ocr';
    observedSummaryEn = `Read image text with on-device OCR (${dims.width}×${dims.height} px${
      ocrConfidence !== null ? `, confidence ${Math.round(ocrConfidence)}%` : ''
    }). Please confirm type and owner.`;
    observedSummaryHi = `इसी डिवाइस पर ऑफ़लाइन OCR से फ़ोटो का टेक्स्ट पढ़ा गया (${dims.width}×${dims.height} px)। कृपया प्रकार और स्वामी की पुष्टि करें।`;
    if (classified.kind === 'unknown_document') {
      warnings.push(
        'Read text on device, but could not match a known document heading. Which document is this?',
      );
    }
  } else if (ocrAttempted || contrast?.lowContrastOrBlurry) {
    parsingMethod = 'browser_local_ocr_unreadable';
    observedSummaryEn = `Observed ${mimeType === 'image/png' ? 'PNG' : 'JPEG'} image (${dims.width}×${dims.height} px), but clear text could not be read reliably. Which document is this, and whose name is on it?`;
    observedSummaryHi = `${mimeType === 'image/png' ? 'PNG' : 'JPEG'} फ़ोटो (${dims.width}×${dims.height} px) देखी गई, पर अक्षर स्पष्ट रूप से पढ़े नहीं जा सके। यह कौन सा कागज़ है और किसके नाम पर है?`;
    warnings.push(
      'Could not recognize reliable text from this image. Confirm the document type below or retake a clearer photo.',
    );
  } else {
    parsingMethod = 'browser_image_header_only';
    observedSummaryEn = `${
      ocrUnavailableReason ? `${ocrUnavailableReason} ` : ''
    }Observed ${mimeType === 'image/png' ? 'PNG' : 'JPEG'} image (${dims.width}×${dims.height} px) without running OCR text recognition. Which document is this, and whose name is on it?`;
    observedSummaryHi = `${mimeType === 'image/png' ? 'PNG' : 'JPEG'} फ़ोटो (${dims.width}×${dims.height} px) का केवल प्रकार व आकार जाँचा गया (कोई OCR टेक्स्ट नहीं पढ़ा गया)। यह कौन सा कागज़ है और किसके नाम पर है?`;
    if (!ocrUnavailableReason) {
      warnings.push(
        'Checked image format and dimensions only (no OCR text extracted). Please select the document type and owner below.',
      );
    }
  }

  return {
    documentId: docId,
    candidateId: candId,
    localDisplayIndex: localDocSeq,
    mimeType,
    byteLength: bytes.byteLength,
    dimensions: dims,
    processingLocation: 'on_device_browser_only',
    lifecycleStatus: 'reviewed_on_device',
    parsingMethod,
    ocrConfidence,
    observedSummaryEn,
    observedSummaryHi,
    documentKind: classified.kind,
    holderNameMasked: classified.holderNameMasked,
    ephemeralNormalizedName: classified.ephemeralNormalizedName,
    issueDate: classified.issueDate,
    dobPresent: classified.dobPresent,
    ownership: 'unclear',
    qualityWarnings: warnings,
    containsUntrustedPromptText: classified.containsUntrustedPromptText,
    userConfirmed: false,
  };
}
