/**
 * Pure client-safe browser document reader (NAVI-REPAIR.md Section 9, R18 & R19).
 * Contains ZERO Node.js imports (`node:fs`, `node:crypto`, etc.) so original document bytes
 * never leave the browser when ENABLE_PERSONAL_UPLOADS=false.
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

export interface BrowserLocalDocumentCandidate {
  documentId: string;
  candidateId: string;
  fileName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  byteLength: number;
  processingLocation: 'on_device_browser_only';
  parsingMethod: 'browser_pdf_text' | 'browser_image_inspection' | 'browser_local_ocr';
  documentKind: BrowserClassifiedDocKind;
  holderNameMasked: string | null;
  /** Kept strictly in volatile browser memory for cross-file mismatch checks; NEVER sent to server */
  ephemeralNormalizedName: string | null;
  issueDate: string | null;
  dobPresent: boolean;
  ownership: 'applicant' | 'father' | 'mother' | 'other';
  qualityWarnings: string[];
  containsUntrustedPromptText: boolean;
  userConfirmed: boolean;
}

export interface BrowserNameDiscrepancy {
  leftDocumentId: string;
  rightDocumentId: string;
  leftFileName: string;
  rightFileName: string;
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
        leftFileName: a.fileName,
        rightFileName: b.fileName,
        leftMasked: a.holderNameMasked!,
        rightMasked: b.holderNameMasked!,
        category,
        promptEn:
          category === 'initial_vs_full_name'
            ? `On-device check noticed an initial vs expanded name between ${a.fileName} (${a.holderNameMasked}) and ${b.fileName} (${b.holderNameMasked}). Which document carries your official target spelling?`
            : `On-device check noticed different name spellings between ${a.fileName} (${a.holderNameMasked}) and ${b.fileName} (${b.holderNameMasked}). Confirm which document has the correct spelling.`,
        promptHi: `डिवाइस पर जाँच में ${a.fileName} (${a.holderNameMasked}) और ${b.fileName} (${b.holderNameMasked}) के नाम की स्पेलिंग में अंतर दिखा। कृपया पुष्टि करें कि किस कागज़ पर सही नाम लिखा है।`,
      });
    }
  }
  return warnings;
}

function classifyTextContent(
  extractedText: string,
  fileName: string,
): {
  kind: BrowserClassifiedDocKind;
  holderNameMasked: string | null;
  ephemeralNormalizedName: string | null;
  issueDate: string | null;
  dobPresent: boolean;
  containsUntrustedPromptText: boolean;
} {
  const combined = `${fileName.replace(/[_-]+/g, ' ')}\n${extractedText}`;
  const lower = combined.toLowerCase();

  let kind: BrowserClassifiedDocKind = 'unknown_document';
  if (/\battendance\s+(?:note|slip|record)|उपस्थिति\s+पर्ची\b/iu.test(combined)) {
    kind = 'attendance_note';
  } else if (/\bschool\s+completion\s+certificate\b/i.test(combined)) {
    kind = 'school_completion_certificate';
  } else if (/\b(matriculation|class\s*10|secondary\s+school|school\s+leaving|marksheet|mark\s+sheet|दसवीं|मैट्रिक)\b/iu.test(combined)) {
    kind = 'class10_certificate';
  } else if (/\b(electricity\s+bill|water\s+bill|utility\s+bill|telephone\s+bill|consumer\s+bill|बिजली\s+बिल)\b/iu.test(combined)) {
    kind = 'utility_bill';
  } else if (/\b(rent\s+agreement|lease\s+agreement|किरायानामा)\b/iu.test(combined)) {
    kind = 'rent_agreement';
  } else if (/\b(income\s+tax\s+department|permanent\s+account\s+number|pan\s+card)\b/i.test(combined)) {
    kind = 'pan_card';
  } else if (/\b(unique\s+identification|aadhaar|ई-आधार|आधार)\b/iu.test(combined)) {
    kind = 'aadhaar_card';
  } else if (/\b(birth\s+certificate|जन्म\s+प्रमाणपत्र)\b/iu.test(combined)) {
    kind = 'birth_certificate';
  } else if (/\b(death\s+certificate|मृत्यु\s+प्रमाणपत्र)\b/iu.test(combined)) {
    kind = 'death_certificate';
  } else if (/\b(marriage\s+certificate|विवाह\s+प्रमाणपत्र)\b/iu.test(combined)) {
    kind = 'marriage_certificate';
  } else if (/\b(partner\s+card|library\s+card)\b/i.test(combined)) {
    kind = 'library_partner_card';
  }

  const nameMatch = extractedText.match(
    /(?:HOLDER\s+NAME|APPLICANT\s+NAME|STUDENT\s+NAME|NAME)\s*[:=-]\s*([A-Za-z][A-Za-z. ]{2,48}?)(?=\s+(?:DATE\s+OF|ISSUE\s+DATE|BILL\s+DATE|DOB\b|ADDRESS\b)|[\r\n]|$)/i,
  );
  const rawHolder = nameMatch?.[1]?.trim() ?? null;

  const isoDateMatch = extractedText.match(
    /(?:ISSUE\s+DATE|DATE\s+OF\s+ISSUE|BILL\s+DATE|DATE)\s*[:=-]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})/i,
  );
  const issueDate = isoDateMatch?.[1] ?? null;

  const dobPresent =
    /\b(date\s+of\s+birth|d\.?o\.?b\.?|जन्मतिथि)\b/iu.test(extractedText) ||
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
  // 1. Extract PDF parenthesized strings (...) in Tj and [(...)] TJ arrays
  for (const m of latin1Chunk.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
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
  // 2. Extract PDF hex strings <5343484F4F4C...> emitted by pdf-lib / StandardFonts Tj & TJ
  for (const m of latin1Chunk.matchAll(/<([0-9A-Fa-f\s]{4,})>\s*(?:Tj|TJ|\])/g)) {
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
      // Try next deflate framing or ignore non-text binary stream
    }
  }
  return '';
}

async function extractPdfTextInBrowser(bytes: Uint8Array): Promise<{
  text: string;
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

  // Also decompress up to 12 FlateDecode streams using Web DecompressionStream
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
  const warnings: string[] = [];
  if (combined.length < 12) {
    warnings.push(
      'This PDF appears to be a scanned image without selectable text. Confirm the document type below or enter its key dates manually.',
    );
  }
  return { text: combined, qualityWarnings: warnings };
}

function inspectPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.byteLength < 24) {
    throw new BrowserDocumentError('CORRUPT_IMAGE', 'PNG header is truncated or unreadable.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (!width || !height) {
    throw new BrowserDocumentError('CORRUPT_IMAGE', 'PNG image has invalid zero dimensions.');
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw new BrowserDocumentError(
      'IMAGE_TOO_LARGE',
      'Image dimensions exceed 6000×6000 px. Resize or crop the scan first.',
    );
  }
  return { width, height };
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

/**
 * Reads a PDF, PNG, or JPEG completely inside the browser tab with zero network requests.
 */
export async function readDocumentLocallyInBrowser(
  file: Blob & { name?: string },
  options?: { runLocalBrowserOcr?: boolean; lang?: 'eng' | 'hin' },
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

  const fileName = typeof file.name === 'string' && file.name ? file.name : 'document';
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

  const docId = `local_doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const candId = `cand_${docId}`;

  if (isPdf) {
    const { text, qualityWarnings } = await extractPdfTextInBrowser(bytes);
    const classified = classifyTextContent(text, fileName);
    return {
      documentId: docId,
      candidateId: candId,
      fileName,
      mimeType: 'application/pdf',
      byteLength: bytes.byteLength,
      processingLocation: 'on_device_browser_only',
      parsingMethod: 'browser_pdf_text',
      documentKind: classified.kind,
      holderNameMasked: classified.holderNameMasked,
      ephemeralNormalizedName: classified.ephemeralNormalizedName,
      issueDate: classified.issueDate,
      dobPresent: classified.dobPresent,
      ownership: 'applicant',
      qualityWarnings,
      containsUntrustedPromptText: classified.containsUntrustedPromptText,
      userConfirmed: false,
    };
  }

  const dims = isPng ? inspectPngDimensions(bytes) : inspectJpegDimensions(bytes);
  const warnings: string[] = [];
  if (dims.width > dims.height * 1.45) {
    warnings.push('Image is landscape—check that the document is not rotated sideways.');
  }
  if (dims.width < 420 || dims.height < 420) {
    warnings.push('Low image resolution—small dates or spellings may need manual confirmation.');
  }

  let ocrText = '';
  let parsingMethod: BrowserLocalDocumentCandidate['parsingMethod'] = 'browser_image_inspection';
  if (options?.runLocalBrowserOcr && typeof window !== 'undefined') {
    try {
      const tesseract = await import('tesseract.js');
      const worker = await tesseract.createWorker(options.lang ?? 'eng');
      try {
        const res = await worker.recognize(new Blob([bytes], { type: isPng ? 'image/png' : 'image/jpeg' }));
        ocrText = res.data.text ?? '';
        parsingMethod = 'browser_local_ocr';
      } finally {
        await worker.terminate();
      }
    } catch {
      warnings.push('On-device OCR unavailable—confirm the document type and details below.');
    }
  }

  const classified = classifyTextContent(ocrText, fileName);
  if (!ocrText) {
    warnings.push('Please confirm the detected document type and relevant fields below.');
  }

  return {
    documentId: docId,
    candidateId: candId,
    fileName,
    mimeType: isPng ? 'image/png' : 'image/jpeg',
    byteLength: bytes.byteLength,
    processingLocation: 'on_device_browser_only',
    parsingMethod,
    documentKind: classified.kind,
    holderNameMasked: classified.holderNameMasked,
    ephemeralNormalizedName: classified.ephemeralNormalizedName,
    issueDate: classified.issueDate,
    dobPresent: classified.dobPresent,
    ownership: 'applicant',
    qualityWarnings: warnings,
    containsUntrustedPromptText: classified.containsUntrustedPromptText,
    userConfirmed: false,
  };
}
