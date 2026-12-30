import { createHmac } from 'node:crypto';
import path from 'node:path';
import { PNG } from 'pngjs';
import { extractText, getDocumentProxy } from 'unpdf';
import { createWorker, type Worker as TesseractWorker } from 'tesseract.js';
import { screenAndRedactTranscript } from '@/domain/redaction';
import { detectUntrustedSourceInjection } from '@/knowledge/chunkerAndParser';
import type { AtomicProviderBudgetService } from '@/server/budget';
import { getGlobalProviderSpy } from '@/providers/spy';

export type ClassifiedDocumentKind =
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

export interface ImageQualityInspection {
  width: number;
  height: number;
  isPortraitRotatedLandscape: boolean;
  topEdgeClipped: boolean;
  lowContrastOrBlurry: boolean;
  contrastSpread: number;
}

export interface ExtractedDocumentCandidate {
  candidateId: string;
  pageStart: number;
  pageEnd: number;
  parsingMethod:
    | 'digital_pdf_text'
    | 'scanned_pdf_no_text'
    | 'local_tesseract_ocr'
    | 'image_ocr_unreadable'
    | 'image_header_only'
    | 'consented_remote_page';
  extractionQuality: 'high_digital' | 'local_ocr_usable' | 'needs_retake_or_manual';
  lifecycleStatus?: 'reviewed_on_device' | 'selected_for_form';
  observedSummaryEn?: string;
  observedSummaryHi?: string;
  documentKind: ClassifiedDocumentKind;
  alternativeKinds: ClassifiedDocumentKind[];
  holderNameMasked: string | null;
  // Ephemeral normalized tokens retained ONLY inside private session memory for D07 discrepancy check
  holderNameComparisonValue: string | null;
  issueDate: string | null;
  billingPeriod: string | null;
  dobPresent: boolean;
  ambiguousDateNotice: {
    rawDate: string;
    interpretationA: string;
    interpretationB: string;
    requiresConfirmation: boolean;
  } | null;
  qualityWarnings: string[];
  containsUntrustedText: boolean;
  userConfirmed: boolean;
  userOverrides: Record<string, string>;
}

export interface DocumentProcessingResult {
  documentId: string;
  fileName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  pageCount: number;
  duplicateOfDocumentId: string | null;
  digitalPagesParsed: number[];
  ocrPagesProcessed: number[];
  failedPages: number[];
  paidCallsDispatched: number;
  candidates: ExtractedDocumentCandidate[];
  discrepancies: NameDiscrepancyWarning[];
}

export interface NameDiscrepancyWarning {
  leftCandidateId: string;
  rightCandidateId: string;
  leftMasked: string;
  rightMasked: string;
  relationship: 'exact_normalized_match' | 'initial_vs_expanded_review' | 'different_names_review';
  reviewQuestionEn: string;
  reviewQuestionHi: string;
}

export class DocumentValidationError extends Error {
  public readonly code:
    | 'UNSUPPORTED_FILE_FORMAT'
    | 'FILE_TOO_LARGE'
    | 'ENCRYPTED_PDF_UNSUPPORTED'
    | 'ACTIVE_PDF_CONTENT_REJECTED'
    | 'MALFORMED_CONTAINER'
    | 'IMAGE_DIMENSIONS_EXCEEDED'
    | 'PAGE_LIMIT_EXCEEDED'
    | 'REMOTE_CONSENT_OR_PAGE_SCOPE_INVALID'
    | 'REMOTE_DOCUMENT_AI_DISABLED'
    | 'BUDGET_DENIED';
  constructor(code: DocumentValidationError['code'], message: string) {
    super(message);
    this.name = 'DocumentValidationError';
    this.code = code;
  }
}

const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_IMAGE_PIXELS = 20_000_000; // 20 MP
const MAX_PDF_PAGES = 10;

export function validateRawDocumentBuffer(
  buffer: Buffer,
  maxBytes = MAX_DOCUMENT_BYTES,
): 'application/pdf' | 'image/png' | 'image/jpeg' {
  if (buffer.byteLength === 0) {
    throw new DocumentValidationError('MALFORMED_CONTAINER', 'Uploaded file is empty.');
  }
  if (buffer.byteLength > maxBytes) {
    throw new DocumentValidationError(
      'FILE_TOO_LARGE',
      `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
    );
  }

  // Reject Windows PE / ELF / Mach-O / ZIP executables immediately
  if (
    (buffer[0] === 0x4d && buffer[1] === 0x5a) || // MZ
    (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) // ELF
  ) {
    throw new DocumentValidationError(
      'UNSUPPORTED_FILE_FORMAT',
      'Executable files are prohibited. Select a PDF, PNG, or JPEG.',
    );
  }

  // Check PDF magic header %PDF-
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    const asciiScan = buffer.toString('latin1');
    if (/\/Encrypt\b/.test(asciiScan)) {
      throw new DocumentValidationError(
        'ENCRYPTED_PDF_UNSUPPORTED',
        'This PDF is password-protected. Export an unencrypted copy locally on your device or type the document details manually—never share your PDF password in chat.',
      );
    }
    if (/\/(?:JavaScript|JS|Launch|RichMedia)\b/.test(asciiScan)) {
      throw new DocumentValidationError(
        'ACTIVE_PDF_CONTENT_REJECTED',
        'PDFs containing embedded scripts or active actions are rejected for security.',
      );
    }
    return 'application/pdf';
  }

  // Check PNG magic bytes 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.byteLength >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width <= 0 || height <= 0 || width * height > MAX_IMAGE_PIXELS) {
      throw new DocumentValidationError(
        'IMAGE_DIMENSIONS_EXCEEDED',
        'PNG image dimensions are invalid or exceed the 20-megapixel safety limit.',
      );
    }
    return 'image/png';
  }

  // Check JPEG magic bytes FF D8 FF
  if (buffer.byteLength >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  throw new DocumentValidationError(
    'UNSUPPORTED_FILE_FORMAT',
    'Unsupported file format. Please select a PDF, PNG, or JPEG, or enter details manually.',
  );
}

/**
 * Inspects a PNG buffer locally for clipping at the top edge, low contrast/blur, and rotation (D03).
 */
export function inspectPngQualityAndClipping(pngBuffer: Buffer): ImageQualityInspection {
  let decoded: PNG;
  try {
    decoded = PNG.sync.read(pngBuffer);
  } catch {
    throw new DocumentValidationError('MALFORMED_CONTAINER', 'PNG image data is corrupted.');
  }

  const { width, height, data } = decoded;
  let minLum = 255;
  let maxLum = 0;
  let borderDarkPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (width * y + x) << 2;
      const r = data[idx] ?? 255;
      const g = data[idx + 1] ?? 255;
      const b = data[idx + 2] ?? 255;
      const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      if ((y < 2 || y >= height - 2 || x < 2 || x >= width - 2) && lum < 110) {
        borderDarkPixels++;
      }
    }
  }

  const contrastSpread = maxLum - minLum;
  return {
    width,
    height,
    // A 90-degree rotated horizontal text strip becomes tall & narrow (height > width * 2.4)
    isPortraitRotatedLandscape: height > width * 2.4,
    topEdgeClipped: borderDarkPixels >= 4,
    lowContrastOrBlurry: contrastSpread < 45,
    contrastSpread,
  };
}

export function rotatePng90CounterClockwise(pngBuffer: Buffer): Buffer {
  const src = PNG.sync.read(pngBuffer);
  const dst = new PNG({ width: src.height, height: src.width });
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const srcIdx = (src.width * y + x) << 2;
      const dstX = y;
      const dstY = src.width - 1 - x;
      const dstIdx = (dst.width * dstY + dstX) << 2;
      dst.data[dstIdx] = src.data[srcIdx]!;
      dst.data[dstIdx + 1] = src.data[srcIdx + 1]!;
      dst.data[dstIdx + 2] = src.data[srcIdx + 2]!;
      dst.data[dstIdx + 3] = 255;
    }
  }
  return PNG.sync.write(dst);
}

// Offline singleton Tesseract worker using bundled @tesseract.js-data/eng and @tesseract.js-data/hin
let sharedTesseractWorkerPromise: Promise<TesseractWorker> | null = null;

function resolveOfflineTessdataDir(): string {
  // Both @tesseract.js-data/eng/4.0.0 and @tesseract.js-data/hin/4.0.0 store eng.traineddata.gz and hin.traineddata.gz
  // Create/use a local combined directory or pass eng langPath when English/ASCII or hin langPath when Devanagari
  return path.join(process.cwd(), 'node_modules', '@tesseract.js-data', 'eng', '4.0.0');
}

export async function runRealOfflineTesseractOcr(
  imageBuffer: Buffer,
  lang: 'eng' | 'hin' = 'eng',
): Promise<{ text: string; confidence: number }> {
  const langDir = path.join(
    process.cwd(),
    'node_modules',
    '@tesseract.js-data',
    lang,
    '4.0.0',
  );

  if (lang === 'eng') {
    if (!sharedTesseractWorkerPromise) {
      sharedTesseractWorkerPromise = createWorker('eng', 1, {
        langPath: resolveOfflineTessdataDir(),
        cacheMethod: 'none',
        gzip: true,
      });
    }
    const worker = await sharedTesseractWorkerPromise;
    getGlobalProviderSpy().record({
      vendor: 'local',
      kind: 'local_ocr',
      outcome: 'local_zero_cost',
      causation: 'document_review',
      pages: 1,
      estimatedMicroInr: 0,
      deliveredToUser: true,
    });
    const res = await worker.recognize(imageBuffer);
    return {
      text: res.data.text ?? '',
      confidence: res.data.confidence ?? 0,
    };
  }

  // Dedicated offline Devanagari worker
  const hinWorker = await createWorker('hin', 1, {
    langPath: langDir,
    cacheMethod: 'none',
    gzip: true,
  });
  try {
    getGlobalProviderSpy().record({
      vendor: 'local',
      kind: 'local_ocr',
      outcome: 'local_zero_cost',
      causation: 'document_review',
      pages: 1,
      estimatedMicroInr: 0,
      deliveredToUser: true,
    });
    const res = await hinWorker.recognize(imageBuffer);
    return {
      text: res.data.text ?? '',
      confidence: res.data.confidence ?? 0,
    };
  } finally {
    await hinWorker.terminate();
  }
}

export async function terminateSharedOcrWorker(): Promise<void> {
  if (sharedTesseractWorkerPromise) {
    const w = await sharedTesseractWorkerPromise;
    sharedTesseractWorkerPromise = null;
    await w.terminate();
  }
}

export function maskPersonName(rawName: string): string {
  return rawName
    .trim()
    .split(/\s+/)
    .map((part) => {
      const clean = part.replace(/\./g, '');
      if (clean.length <= 2) return part;
      return `${clean[0]}${'*'.repeat(Math.min(4, clean.length - 2))}${clean[clean.length - 1]}`;
    })
    .join(' ');
}

function classifyTextToDocumentKind(text: string): {
  primary: ClassifiedDocumentKind;
  alternatives: ClassifiedDocumentKind[];
} {
  const norm = text.toLowerCase();
  if (/\b(attendance\s+note|attendance\s+slip|उपस्थिति\s+पर्ची)\b/iu.test(norm)) {
    return { primary: 'attendance_note', alternatives: ['school_completion_certificate'] };
  }
  if (/\b(completion\s+certificate|पूर्णता\s+प्रमाणपत्र)\b/iu.test(norm)) {
    return { primary: 'school_completion_certificate', alternatives: ['class10_certificate'] };
  }
  if (/\b(matriculation|school\s+leaving|class\s*10|high\s+school|मैट्रिक|दसवीं)\b/iu.test(norm)) {
    return { primary: 'class10_certificate', alternatives: ['school_completion_certificate'] };
  }
  if (/\b(electricity\s+bill|water\s+bill|utility\s+bill|billing\s+period|बिजली\s+बिल|पानी\s+बिल)\b/iu.test(norm)) {
    return { primary: 'utility_bill', alternatives: [] };
  }
  if (/\b(lease\s+agreement|rent\s+agreement|lease\s+deed|किरायानामा|लीज़)\b/iu.test(norm)) {
    return { primary: 'rent_agreement', alternatives: [] };
  }
  if (/\b(signed\s+residence\s+note|residence\s+note|निवास\s+नोट)\b/iu.test(norm)) {
    return { primary: 'signed_residence_note', alternatives: [] };
  }
  if (/\b(partner\s+card|पार्टनर\s+कार्ड)\b/iu.test(norm)) {
    return { primary: 'library_partner_card', alternatives: [] };
  }
  if (/\b(marriage\s+certificate|विवाह\s+प्रमाणपत्र)\b/iu.test(norm)) {
    return { primary: 'marriage_certificate', alternatives: [] };
  }
  if (/\b(birth\s+certificate|जन्म\s+प्रमाणपत्र)\b/iu.test(norm)) {
    return { primary: 'birth_certificate', alternatives: [] };
  }
  if (/\b(death\s+certificate|मृत्यु\s+प्रमाणपत्र)\b/iu.test(norm)) {
    return { primary: 'death_certificate', alternatives: [] };
  }
  if (/\b(income\s+tax\s+department|permanent\s+account|pan\s+card|पैन\s+कार्ड)\b/iu.test(norm)) {
    return { primary: 'pan_card', alternatives: [] };
  }
  if (/\b(aadhaar|unique\s+identification|आधार)\b/iu.test(norm)) {
    return { primary: 'aadhaar_card', alternatives: [] };
  }
  return { primary: 'unknown_document', alternatives: [] };
}

function extractAllowlistedFieldsFromText(
  rawPageText: string,
  options?: { referenceTodayIso?: string; validityWindowDays?: number },
): {
  documentKind: ClassifiedDocumentKind;
  alternativeKinds: ClassifiedDocumentKind[];
  holderNameMasked: string | null;
  holderNameComparisonValue: string | null;
  issueDate: string | null;
  billingPeriod: string | null;
  dobPresent: boolean;
  ambiguousDateNotice: ExtractedDocumentCandidate['ambiguousDateNotice'];
  containsUntrustedText: boolean;
} {
  const containsUntrustedText = detectUntrustedSourceInjection(rawPageText);
  // Strip raw ID numbers immediately so Aadhaar/PAN/account digits never enter candidate fields
  const sanitized = screenAndRedactTranscript(rawPageText).sanitizedText;
  const { primary, alternatives } = classifyTextToDocumentKind(sanitized);

  const holderMatch = rawPageText.match(
    /\b(?:(?:HOLDER|APPLICANT|CONSUMER)[ \t]+[A-Za-z]{3,5}|NAME)[ \t]*[:=-]?[ \t]*([A-Za-z][A-Za-z., -]{1,40}?)(?=[ \t]+(?:ISSUE|BILL|BILLING|SERVICE|DATE|DOB|DATED|ADDRESS)\b|\r|\n|$)/i,
  );
  const rawHolder = holderMatch?.[1]?.trim() ?? null;

  // D04: Extract issue date SEPARATELY from billing period!
  const isoIssueMatch = rawPageText.match(
    /\b(?:ISSUE[ \t]+DATE|BILL[ \t]+DATE|DATED)[ \t]*[:=-]?[ \t]*(\d{4}-\d{2}-\d{2})/i,
  );
  const slashDateMatch = rawPageText.match(
    /\b(?:ISSUE[ \t]+DATE|BILL[ \t]+DATE|DATED)[ \t]*[:=-]?[ \t]*(\d{2})\/(\d{2})\/(\d{4})/i,
  );
  const billingPeriodMatch = rawPageText.match(
    /\b(?:BILLING[ \t]+PERIOD|SERVICE[ \t]+PERIOD|PERIOD)[ \t]*[:=-]?[ \t]*([0-9A-Za-z /-]+?[ \t]+(?:to|-)[ \t]+[0-9A-Za-z /-]+?)(?:\r|\n|$)/i,
  );

  let issueDate = isoIssueMatch?.[1] ?? null;
  let ambiguousDateNotice: ExtractedDocumentCandidate['ambiguousDateNotice'] = null;

  if (!issueDate && slashDateMatch) {
    const p1 = Number.parseInt(slashDateMatch[1]!, 10);
    const p2 = Number.parseInt(slashDateMatch[2]!, 10);
    const yr = slashDateMatch[3]!;

    if (p1 <= 12 && p2 <= 12 && p1 !== p2) {
      // Ambiguous DD/MM/YYYY vs MM/DD/YYYY (Section 8.4 Page review example: "03/04/2026")
      const ddMmIso = `${yr}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
      const mmDdIso = `${yr}-${String(p1).padStart(2, '0')}-${String(p2).padStart(2, '0')}`;

      let requiresConfirmation = true;
      if (options?.referenceTodayIso && options?.validityWindowDays) {
        const refMs = Date.parse(options.referenceTodayIso);
        const ageA = Math.floor((refMs - Date.parse(ddMmIso)) / 86_400_000);
        const ageB = Math.floor((refMs - Date.parse(mmDdIso)) / 86_400_000);
        const okA = ageA >= 0 && ageA <= options.validityWindowDays;
        const okB = ageB >= 0 && ageB <= options.validityWindowDays;
        // Interrupt for precision ONLY when one interpretation crosses the validity window!
        requiresConfirmation = okA !== okB;
      }

      ambiguousDateNotice = {
        rawDate: slashDateMatch[0]!,
        interpretationA: ddMmIso,
        interpretationB: mmDdIso,
        requiresConfirmation,
      };
      issueDate = requiresConfirmation ? null : ddMmIso;
    } else if (p1 > 12 && p2 <= 12) {
      issueDate = `${yr}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
    }
  }

  const dobPresent = /\b(?:DATE\s+OF\s+BIRTH|DOB|जन्मतिथि)\s*[:=-]?\s*\d/iu.test(rawPageText);

  return {
    documentKind: primary,
    alternativeKinds: alternatives,
    holderNameMasked: rawHolder ? maskPersonName(rawHolder) : null,
    holderNameComparisonValue: rawHolder,
    issueDate,
    billingPeriod: billingPeriodMatch?.[1]?.trim() ?? null,
    dobPresent,
    ambiguousDateNotice,
    containsUntrustedText,
  };
}

const HONORIFIC_TOKENS = new Set(['shri', 'smt', 'mr', 'mrs', 'ms', 'kumari', 'dr', 'late']);

function normalizeNameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z\s.]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/\./g, '').trim())
    .filter((t) => t.length > 0 && !HONORIFIC_TOKENS.has(t));
}

/**
 * Conservative name discrepancy comparator (Section 8.1 step 8, D07 & Discrepancy example).
 * Never declares documents invalid, never changes a legal name, and never fabricates an affidavit rule!
 */
export function compareExtractedNamesConservatively(
  leftName: string,
  rightName: string,
  leftCandidateId = 'cand_1',
  rightCandidateId = 'cand_2',
): NameDiscrepancyWarning | null {
  const aTokens = normalizeNameTokens(leftName);
  const bTokens = normalizeNameTokens(rightName);
  if (aTokens.length === 0 || bTokens.length === 0) return null;

  if (aTokens.join(' ') === bTokens.join(' ')) {
    return null;
  }

  // Check if tokens match up to initial expansion or omitted middle name
  // (e.g. "Rahul K Sharma" vs "Rahul Kumar Sharma", "R. Mehta" vs "Riya Mehta", or "Rahul Sharma" vs "Rahul Kumar Sharma")
  let isInitialExpansion = false;
  if (aTokens.length === bTokens.length) {
    isInitialExpansion = aTokens.every((tokA, i) => {
      const tokB = bTokens[i]!;
      if (tokA === tokB) return true;
      if (tokA.length === 1 && tokB.startsWith(tokA)) return true;
      if (tokB.length === 1 && tokA.startsWith(tokB)) return true;
      return false;
    });
  } else if (
    (aTokens.length === 2 && bTokens.length === 3) ||
    (aTokens.length === 3 && bTokens.length === 2)
  ) {
    const shorter = aTokens.length === 2 ? aTokens : bTokens;
    const longer = aTokens.length === 3 ? aTokens : bTokens;
    const firstMatches =
      shorter[0] === longer[0] ||
      (shorter[0]!.length === 1 && longer[0]!.startsWith(shorter[0]!));
    const lastMatches = shorter[1] === longer[2];
    isInitialExpansion = firstMatches && lastMatches;
  }

  const leftMasked = maskPersonName(leftName);
  const rightMasked = maskPersonName(rightName);

  if (isInitialExpansion) {
    return {
      leftCandidateId,
      rightCandidateId,
      leftMasked,
      rightMasked,
      relationship: 'initial_vs_expanded_review',
      reviewQuestionEn: `One document shows initials (${leftMasked}) while another shows an expanded name (${rightMasked}). Do both papers belong to the same person?`,
      reviewQuestionHi: `एक दस्तावेज़ पर संक्षिप्त अक्षर (${leftMasked}) और दूसरे पर पूरा नाम (${rightMasked}) है। क्या दोनों कागज़ एक ही व्यक्ति के हैं?`,
    };
  }

  return {
    leftCandidateId,
    rightCandidateId,
    leftMasked,
    rightMasked,
    relationship: 'different_names_review',
    reviewQuestionEn: `These documents list different names (${leftMasked} vs ${rightMasked}). Do both papers belong to the applicant, or is one a family member's document?`,
    reviewQuestionHi: `इन कागज़ों पर अलग-अलग नाम (${leftMasked} बनाम ${rightMasked}) दर्ज हैं। क्या ये दोनों आवेदक के हैं या किसी परिवार के सदस्य के?`,
  };
}

export type LocalOcrRunner = (
  imageBuffer: Buffer,
  lang: 'eng' | 'hin',
) => Promise<{ text: string; confidence: number }>;

export type RemotePageExtractorRunner = (
  pageNumber: number,
  pageBytes: Buffer,
) => Promise<{ text: string }>;

export interface SessionDocumentFactLink {
  factKey: string;
  documentId: string;
  hasIndependentUserConfirmation: boolean;
}

/**
 * Ephemeral per-session document review manager enforcing D01–D12, session-only duplicate hashes,
 * mid-job removal cleanup (D09), and independent-confirmation checks on file deletion (Story J).
 */
export class SessionDocumentManager {
  private readonly sessionScopeSecret: string;
  private readonly seenFingerprints = new Map<string, string>(); // session-scoped HMAC -> documentId
  private readonly processedDocs = new Map<string, DocumentProcessingResult>();
  private readonly removedDocIds = new Set<string>();
  private readonly factLinks: SessionDocumentFactLink[] = [];

  constructor(sessionHash: string) {
    this.sessionScopeSecret = `doc_scope_${sessionHash}`;
  }

  private computeSessionScopedFingerprint(buffer: Buffer): string {
    return createHmac('sha256', this.sessionScopeSecret).update(buffer).digest('hex');
  }

  public linkConfirmedFactToDocument(link: SessionDocumentFactLink): void {
    this.factLinks.push(link);
  }

  /**
   * Removes a document immediately (even mid-job, D09) and determines whether linked facts
   * remain backed by independent user confirmation or must be unset/asked (Section 8.4 & Story J).
   */
  public removeDocument(documentId: string): {
    removed: boolean;
    factsUnsetAutomatically: string[];
    factsWithIndependentConfirmationPrompt: string[];
  } {
    this.removedDocIds.add(documentId);
    const existed = this.processedDocs.delete(documentId);
    for (const [fp, id] of this.seenFingerprints.entries()) {
      if (id === documentId) this.seenFingerprints.delete(fp);
    }

    const factsUnsetAutomatically: string[] = [];
    const factsWithIndependentConfirmationPrompt: string[] = [];

    for (let i = this.factLinks.length - 1; i >= 0; i--) {
      const link = this.factLinks[i]!;
      if (link.documentId !== documentId) continue;
      this.factLinks.splice(i, 1);
      if (link.hasIndependentUserConfirmation) {
        factsWithIndependentConfirmationPrompt.push(link.factKey);
      } else {
        factsUnsetAutomatically.push(link.factKey);
      }
    }

    return {
      removed: existed || this.removedDocIds.has(documentId),
      factsUnsetAutomatically,
      factsWithIndependentConfirmationPrompt,
    };
  }

  public applyUserManualCorrection(params: {
    documentId: string;
    candidateId: string;
    overrides: Record<string, string>;
  }): ExtractedDocumentCandidate | null {
    if (this.removedDocIds.has(params.documentId)) return null;
    const doc = this.processedDocs.get(params.documentId);
    if (!doc) return null;
    const cand = doc.candidates.find((c) => c.candidateId === params.candidateId);
    if (!cand) return null;

    cand.userOverrides = { ...cand.userOverrides, ...params.overrides };
    if (params.overrides.issueDate) {
      cand.issueDate = params.overrides.issueDate;
      cand.ambiguousDateNotice = null;
    }
    if (params.overrides.documentKind) {
      cand.documentKind = params.overrides.documentKind as ClassifiedDocumentKind;
    }
    cand.userConfirmed = true;
    return cand;
  }

  public listActiveDocuments(): DocumentProcessingResult[] {
    return [...this.processedDocs.values()].filter(
      (d) => !this.removedDocIds.has(d.documentId),
    );
  }

  /**
   * Processes a PDF, PNG, or JPEG locally first (0 paid calls, D01–D11),
   * extracting embedded PDF text page-by-page before invoking local OCR ONLY on scanned pages.
   */
  public async processDocument(params: {
    documentId: string;
    fileName: string;
    buffer: Buffer;
    lang?: 'eng' | 'hin';
    ocrRunner?: LocalOcrRunner;
    scannedPageRasters?: ReadonlyMap<number, Buffer>;
    referenceTodayIso?: string;
    validityWindowDays?: number;
    onBeforeOcrHook?: () => Promise<void> | void;
  }): Promise<DocumentProcessingResult | null> {
    const mimeType = validateRawDocumentBuffer(params.buffer);
    const ocrRunner = params.ocrRunner ?? runRealOfflineTesseractOcr;
    const lang = params.lang ?? 'eng';

    // D05: Session-scoped duplicate detection (never shared globally!)
    const fingerprint = this.computeSessionScopedFingerprint(params.buffer);
    const existingDupId = this.seenFingerprints.get(fingerprint) ?? null;
    if (existingDupId && this.processedDocs.has(existingDupId)) {
      const existingDoc = this.processedDocs.get(existingDupId)!;
      return {
        documentId: params.documentId,
        fileName: params.fileName,
        mimeType,
        pageCount: existingDoc.pageCount,
        duplicateOfDocumentId: existingDupId,
        digitalPagesParsed: [],
        ocrPagesProcessed: [],
        failedPages: [],
        paidCallsDispatched: 0,
        candidates: [],
        discrepancies: [],
      };
    }

    const candidates: ExtractedDocumentCandidate[] = [];
    const digitalPagesParsed: number[] = [];
    const ocrPagesProcessed: number[] = [];
    const failedPages: number[] = [];

    if (mimeType === 'application/pdf') {
      const proxy = await getDocumentProxy(new Uint8Array(params.buffer));
      const numPages = proxy.numPages;
      if (numPages > MAX_PDF_PAGES) {
        throw new DocumentValidationError(
          'PAGE_LIMIT_EXCEEDED',
          `PDF has ${numPages} pages (limit is ${MAX_PDF_PAGES} pages).`,
        );
      }

      const extracted = await extractText(proxy, { mergePages: false });
      const pageTexts = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];

      for (let pIdx = 0; pIdx < numPages; pIdx++) {
        if (this.removedDocIds.has(params.documentId)) {
          return null; // D09: Discarded mid-job!
        }

        const pageNumber = pIdx + 1;
        const digitalText = (pageTexts[pIdx] ?? '')
          .replace(/SYNTHETIC PRACTICE DOCUMENT - NOT AN OFFICIAL RECORD/gi, '')
          .trim();

        if (digitalText.length >= 18) {
          // D01 & D02 Page 1: Usable digital text -> ZERO OCR and ZERO paid calls!
          getGlobalProviderSpy().record({
            vendor: 'local',
            kind: 'local_pdf_text',
            outcome: 'local_zero_cost',
            causation: 'document_review',
            pages: 1,
            estimatedMicroInr: 0,
            deliveredToUser: true,
          });
          digitalPagesParsed.push(pageNumber);

          const fields = extractAllowlistedFieldsFromText(digitalText, {
            referenceTodayIso: params.referenceTodayIso,
            validityWindowDays: params.validityWindowDays,
          });

          // D06: Merge consecutive pages of the same document UNLESS page starts a distinct second document!
          const prevCand = candidates[candidates.length - 1];
          const startsNewDocument =
            !prevCand ||
            /DOCUMENT\s+2\b/i.test(digitalText) ||
            (fields.documentKind !== 'unknown_document' &&
              prevCand.documentKind !== 'unknown_document' &&
              fields.documentKind !== prevCand.documentKind);

          if (!startsNewDocument && prevCand) {
            prevCand.pageEnd = pageNumber;
          } else {
            candidates.push({
              candidateId: `${params.documentId}_p${pageNumber}`,
              pageStart: pageNumber,
              pageEnd: pageNumber,
              parsingMethod: 'digital_pdf_text',
              extractionQuality: 'high_digital',
              ...fields,
              qualityWarnings: [],
              userConfirmed: false,
              userOverrides: {},
            });
          }
        } else {
          // D02 Page 2: Scanned PDF page with no usable digital text -> render ONLY this page to local OCR!
          if (params.onBeforeOcrHook) {
            await params.onBeforeOcrHook();
          }
          if (this.removedDocIds.has(params.documentId)) {
            return null; // D09: Removed while waiting for OCR!
          }

          const pageRaster = params.scannedPageRasters?.get(pageNumber);
          if (!pageRaster) {
            failedPages.push(pageNumber);
            continue;
          }

          const ocrRes = await ocrRunner(pageRaster, lang);
          if (this.removedDocIds.has(params.documentId)) {
            return null; // D09: Removed during OCR execution -> discard & clean up!
          }
          ocrPagesProcessed.push(pageNumber);

          if (ocrRes.text.trim().length < 6) {
            failedPages.push(pageNumber);
            continue;
          }

          const fields = extractAllowlistedFieldsFromText(ocrRes.text, {
            referenceTodayIso: params.referenceTodayIso,
            validityWindowDays: params.validityWindowDays,
          });
          candidates.push({
            candidateId: `${params.documentId}_ocr_p${pageNumber}`,
            pageStart: pageNumber,
            pageEnd: pageNumber,
            parsingMethod: 'local_tesseract_ocr',
            extractionQuality: 'local_ocr_usable',
            ...fields,
            qualityWarnings: [],
            userConfirmed: false,
            userOverrides: {},
          });
        }
      }

      return this.finalizeAndStoreResult({
        documentId: params.documentId,
        fileName: params.fileName,
        mimeType,
        pageCount: numPages,
        fingerprint,
        digitalPagesParsed,
        ocrPagesProcessed,
        failedPages,
        candidates,
      });
    }

    // PNG / JPEG image branch (D03, D11)
    let workingImage = params.buffer;
    const qualityWarnings: string[] = [];

    if (mimeType === 'image/png') {
      let inspection = inspectPngQualityAndClipping(workingImage);
      if (inspection.isPortraitRotatedLandscape) {
        // D03: Correct 90-degree rotation locally before OCR!
        workingImage = rotatePng90CounterClockwise(workingImage);
        inspection = inspectPngQualityAndClipping(workingImage);
        qualityWarnings.push('Corrected 90-degree page orientation locally.');
      }
      if (inspection.topEdgeClipped) {
        // D03: Clipped upper edge -> warn and ask for retake/manual entry; NEVER pay a second engine to guess missing pixels!
        qualityWarnings.push(
          'Upper edge of the image is clipped; verify or type any cut-off header/date manually.',
        );
      }
      if (inspection.lowContrastOrBlurry) {
        qualityWarnings.push(
          'Image has very low contrast or blur; retake in clear lighting or type details manually.',
        );
        failedPages.push(1);
        return this.finalizeAndStoreResult({
          documentId: params.documentId,
          fileName: params.fileName,
          mimeType,
          pageCount: 1,
          fingerprint,
          digitalPagesParsed: [],
          ocrPagesProcessed: [],
          failedPages,
          candidates: [
            {
              candidateId: `${params.documentId}_p1`,
              pageStart: 1,
              pageEnd: 1,
              parsingMethod: 'local_tesseract_ocr',
              extractionQuality: 'needs_retake_or_manual',
              documentKind: 'unknown_document',
              alternativeKinds: [],
              holderNameMasked: null,
              holderNameComparisonValue: null,
              issueDate: null,
              billingPeriod: null,
              dobPresent: false,
              ambiguousDateNotice: null,
              qualityWarnings,
              containsUntrustedText: false,
              userConfirmed: false,
              userOverrides: {},
            },
          ],
        });
      }
    }

    if (params.onBeforeOcrHook) {
      await params.onBeforeOcrHook();
    }
    if (this.removedDocIds.has(params.documentId)) {
      return null; // D09
    }

    const ocrRes = await ocrRunner(workingImage, lang);
    if (this.removedDocIds.has(params.documentId)) {
      return null; // D09
    }
    ocrPagesProcessed.push(1);

    const fields = extractAllowlistedFieldsFromText(ocrRes.text, {
      referenceTodayIso: params.referenceTodayIso,
      validityWindowDays: params.validityWindowDays,
    });

    const isClipped = qualityWarnings.some((w) => w.includes('clipped'));
    if (ocrRes.text.trim().length < 5) {
      failedPages.push(1);
    }

    candidates.push({
      candidateId: `${params.documentId}_p1`,
      pageStart: 1,
      pageEnd: 1,
      parsingMethod: 'local_tesseract_ocr',
      extractionQuality:
        isClipped || failedPages.length > 0 ? 'needs_retake_or_manual' : 'local_ocr_usable',
      ...fields,
      qualityWarnings,
      userConfirmed: false,
      userOverrides: {},
    });

    return this.finalizeAndStoreResult({
      documentId: params.documentId,
      fileName: params.fileName,
      mimeType,
      pageCount: 1,
      fingerprint,
      digitalPagesParsed,
      ocrPagesProcessed,
      failedPages,
      candidates,
    });
  }

  /**
   * D11 & D12: Optional consented single-page remote extraction when local reading fails on one page.
   * Rejects whole-file upload when only a single failed page is approved, requires separate user consent,
   * and atomically reserves & rechecks budget + active revision immediately before dispatch!
   */
  public async escalateSinglePageWithConsent(params: {
    documentId: string;
    totalDocumentPages: number;
    approvedPageNumber: number;
    submittedPageCount: number;
    pageBuffer: Buffer;
    explicitUserConsent: boolean;
    enableRemoteDocumentAi: boolean;
    sessionAuthorized: boolean;
    revisionCurrent: boolean;
    caseBudgetHandle: string;
    budgetService: AtomicProviderBudgetService;
    remoteRunner: RemotePageExtractorRunner;
  }): Promise<ExtractedDocumentCandidate> {
    if (!params.enableRemoteDocumentAi) {
      throw new DocumentValidationError(
        'REMOTE_DOCUMENT_AI_DISABLED',
        'External document extraction is disabled. Please enter the field manually or replace the image (0 paid calls).',
      );
    }
    if (
      !params.explicitUserConsent ||
      params.submittedPageCount !== 1 ||
      params.approvedPageNumber < 1 ||
      params.approvedPageNumber > params.totalDocumentPages
    ) {
      throw new DocumentValidationError(
        'REMOTE_CONSENT_OR_PAGE_SCOPE_INVALID',
        'Remote extraction requires explicit separate consent and accepts ONLY the single approved failed page—whole-file escalation is rejected.',
      );
    }
    if (this.removedDocIds.has(params.documentId)) {
      throw new DocumentValidationError(
        'REMOTE_CONSENT_OR_PAGE_SCOPE_INVALID',
        'Document was removed before remote extraction.',
      );
    }

    const opId = `doc_ext_${params.documentId}_p${params.approvedPageNumber}`;
    const reservation = await params.budgetService.reserve({
      operationId: opId,
      payloadFingerprint: `${params.documentId}:p${params.approvedPageNumber}:${params.pageBuffer.byteLength}`,
      vendor: 'sarvam',
      feature: 'doc_extract',
      caseBudgetHandle: params.caseBudgetHandle,
      sarvamUnits: { extractionPages: 1 },
    });

    if (!reservation.admitted) {
      throw new DocumentValidationError(
        'BUDGET_DENIED',
        reservation.freeFallbackHint ?? 'Budget cap reached; continue via manual typed entry.',
      );
    }

    const preCheck = await params.budgetService.confirmDispatchOrCancel(opId, {
      killSwitchActive: false,
      paidFeatureEnabled: params.enableRemoteDocumentAi,
      sessionAuthorized: params.sessionAuthorized && !this.removedDocIds.has(params.documentId),
      revisionCurrent: params.revisionCurrent,
    });
    if (!preCheck.proceed) {
      throw new DocumentValidationError(
        'BUDGET_DENIED',
        `Remote dispatch cancelled (${preCheck.reason ?? 'pre-dispatch guard'}).`,
      );
    }

    const remoteRes = await params.remoteRunner(params.approvedPageNumber, params.pageBuffer);
    const stillValid = !this.removedDocIds.has(params.documentId) && params.sessionAuthorized;

    await params.budgetService.settle(opId, {
      sarvamUnits: { extractionPages: 1 },
      deliveredToUser: stillValid,
      wastedStaleOrCancelled: !stillValid,
    });

    const fields = extractAllowlistedFieldsFromText(remoteRes.text);
    const cand: ExtractedDocumentCandidate = {
      candidateId: `${params.documentId}_remote_p${params.approvedPageNumber}`,
      pageStart: params.approvedPageNumber,
      pageEnd: params.approvedPageNumber,
      parsingMethod: 'consented_remote_page',
      extractionQuality: 'local_ocr_usable',
      ...fields,
      qualityWarnings: [],
      userConfirmed: false,
      userOverrides: {},
    };

    if (stillValid) {
      const existing = this.processedDocs.get(params.documentId);
      if (existing) {
        existing.paidCallsDispatched += 1;
        existing.candidates.push(cand);
      }
    }
    return cand;
  }

  private finalizeAndStoreResult(input: {
    documentId: string;
    fileName: string;
    mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
    pageCount: number;
    fingerprint: string;
    digitalPagesParsed: number[];
    ocrPagesProcessed: number[];
    failedPages: number[];
    candidates: ExtractedDocumentCandidate[];
  }): DocumentProcessingResult | null {
    if (this.removedDocIds.has(input.documentId)) {
      return null;
    }

    this.seenFingerprints.set(input.fingerprint, input.documentId);

    // Compare names across all active documents + this document's candidates (D07)
    const allCandidates: ExtractedDocumentCandidate[] = [
      ...this.listActiveDocuments().flatMap((d) => d.candidates),
      ...input.candidates,
    ];
    const discrepancies: NameDiscrepancyWarning[] = [];

    for (let i = 0; i < allCandidates.length; i++) {
      for (let j = i + 1; j < allCandidates.length; j++) {
        const left = allCandidates[i]!;
        const right = allCandidates[j]!;
        if (left.holderNameComparisonValue && right.holderNameComparisonValue) {
          const warn = compareExtractedNamesConservatively(
            left.holderNameComparisonValue,
            right.holderNameComparisonValue,
            left.candidateId,
            right.candidateId,
          );
          if (warn) {
            discrepancies.push(warn);
          }
        }
      }
    }

    const result: DocumentProcessingResult = {
      documentId: input.documentId,
      fileName: input.fileName,
      mimeType: input.mimeType,
      pageCount: input.pageCount,
      duplicateOfDocumentId: null,
      digitalPagesParsed: input.digitalPagesParsed,
      ocrPagesProcessed: input.ocrPagesProcessed,
      failedPages: input.failedPages,
      paidCallsDispatched: 0,
      candidates: input.candidates,
      discrepancies,
    };

    this.processedDocs.set(input.documentId, result);
    return result;
  }
}
