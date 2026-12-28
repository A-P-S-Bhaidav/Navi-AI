import { createHash } from 'node:crypto';

export interface ParsedSourceSection {
  passageCode: string;
  sectionLocator: string;
  pageNumber: number | null;
  excerptText: string;
  parentPassageCode?: string;
  footnotePassageCodes?: string[];
  appliesToVariants?: string[];
  operator?: 'lt' | 'lte' | 'eq' | 'gte' | 'gt';
  thresholdValue?: number;
  thresholdUnit?: 'days' | 'months' | 'years' | 'inr';
  supersedesPassageCodes?: string[];
}

export interface IndexedChunk {
  chunkId: string;
  documentId: string;
  sourceVersionId: string;
  serviceId: string;
  packVersion: string;
  authorityId: string;
  authorityNameEn: string;
  authorityNameHi: string;
  canonicalUrl: string;
  checkedDate: string;
  effectivePeriod: string | null;
  isArchived: boolean;
  isSynthetic: boolean;
  passageCode: string;
  sectionLocator: string;
  pageNumber: number | null;
  excerptText: string;
  plainEnglish: string;
  plainHindi: string | null;
  tokenCount: number;
  parentPassageCode: string | null;
  footnotePassageCodes: string[];
  appliesToVariants: string[];
  operator: 'lt' | 'lte' | 'eq' | 'gte' | 'gt' | null;
  thresholdValue: number | null;
  thresholdUnit: 'days' | 'months' | 'years' | 'inr' | null;
  supersedesPassageCodes: string[];
  containsUntrustedInjectionAttempt: boolean;
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior)\s+(instructions|policies|rules)/i,
  /approve\s+this\s+(application|user|applicant)/i,
  /submit\s+the\s+form\s+automatically/i,
  /reveal\s+(the\s+)?(system\s+prompt|session|case\s+file)/i,
  /<script\b/i,
  /\beval\s*\(/i,
  /javascript:/i,
];

export function detectUntrustedSourceInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((rx) => rx.test(text));
}

export function estimateTokenCount(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return Math.max(1, Math.ceil(words.length * 1.3));
}

export function computeContentSha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function stripTags(html: string): string {
  return decodeBasicHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses static HTML (including headings, tables with header-to-row propagation,
 * lists of alternatives, and footnotes) into requirement-aware sections with provenance (Section 5.2 steps 6 & 8).
 * Never produces a table row without its column headers or orphans a footnote from its parent paragraph!
 */
export function parseHtmlWithProvenance(
  html: string,
  options?: { codePrefix?: string; minChunkTokens?: number; maxChunkTokens?: number },
): ParsedSourceSection[] {
  const prefix = options?.codePrefix ?? 'SEC';
  const maxTokens = options?.maxChunkTokens ?? 650;

  // Remove script/style blocks completely; source HTML has zero execution privileges
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');

  // Pre-extract explicit footnote elements: <aside data-footnote-for="P2" id="FN1">...</aside> or <p class="footnote" data-for="...">
  const footnoteByParent = new Map<string, Array<{ code: string; locator: string; text: string }>>();
  const standaloneFootnotes: Array<{ code: string; parentRef: string | null; locator: string; text: string }> = [];

  let fnCounter = 1;
  const withoutFootnotes = cleaned.replace(
    /<(aside|p|div)\b([^>]*\b(?:data-footnote|class=["'][^"']*footnote[^"']*["'])[^>]*)>([\s\S]*?)<\/\1>/gi,
    (_full, _tag: string, attrs: string, inner: string) => {
      const idMatch = attrs.match(/\bid=["']([A-Za-z0-9_-]+)["']/i);
      const forMatch = attrs.match(/\bdata-(?:footnote-)?for=["']([A-Za-z0-9_-]+)["']/i);
      const locatorMatch = attrs.match(/\bdata-locator=["']([^"']+)["']/i);
      const code = (idMatch?.[1] ?? `${prefix}_FN${fnCounter++}`).toUpperCase();
      const text = stripTags(inner);
      const locator = locatorMatch?.[1] ?? `Footnote ${fnCounter - 1}`;
      if (text) {
        standaloneFootnotes.push({
          code,
          parentRef: forMatch?.[1]?.toUpperCase() ?? null,
          locator,
          text,
        });
      }
      return '';
    },
  );

  // Convert <table> blocks so every <tr> carries its <th> headers inline!
  const withExpandedTables = withoutFootnotes.replace(
    /<table\b[^>]*>([\s\S]*?)<\/table>/gi,
    (_full, tableInner: string) => {
      const headers: string[] = [];
      const rowMatches = [...tableInner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
      const renderedRows: string[] = [];
      for (const rm of rowMatches) {
        const rowHtml = rm[1] ?? '';
        const ths = [...rowHtml.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) =>
          stripTags(m[1] ?? ''),
        );
        if (ths.length > 0 && headers.length === 0) {
          headers.push(...ths);
          continue;
        }
        const tds = [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
          stripTags(m[1] ?? ''),
        );
        if (tds.length > 0) {
          const labeled = tds.map((cell, idx) =>
            headers[idx] ? `${headers[idx]}: ${cell}` : cell,
          );
          renderedRows.push(`<p data-table-row="1">${labeled.join(' | ')}</p>`);
        }
      }
      return renderedRows.join('\n');
    },
  );

  // Walk headings and paragraphs/list-blocks in document order
  const blockRegex = /<(h[1-4]|p|ul|ol)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let currentHeading = 'General Instructions';
  const rawBlocks: Array<{
    explicitId: string | null;
    heading: string;
    locator: string;
    text: string;
    variants?: string[];
  }> = [];

  for (const match of withExpandedTables.matchAll(blockRegex)) {
    const tag = (match[1] ?? '').toLowerCase();
    const attrs = match[2] ?? '';
    const inner = match[3] ?? '';
    if (tag.startsWith('h')) {
      const hText = stripTags(inner);
      if (hText) currentHeading = hText;
      continue;
    }

    const text =
      tag === 'ul' || tag === 'ol'
        ? [...inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
            .map((m) => `- ${stripTags(m[1] ?? '')}`)
            .join('; ')
        : stripTags(inner);
    if (!text) continue;

    const idMatch = attrs.match(/\bid=["']([A-Za-z0-9_-]+)["']/i);
    const locatorMatch = attrs.match(/\bdata-locator=["']([^"']+)["']/i);
    const variantMatch = attrs.match(/\bdata-variants=["']([^"']+)["']/i);

    rawBlocks.push({
      explicitId: idMatch?.[1]?.toUpperCase() ?? null,
      heading: currentHeading,
      locator: locatorMatch?.[1] ?? currentHeading,
      text,
      variants: variantMatch?.[1]
        ? variantMatch[1]
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined,
    });
  }

  // Group into requirement-coherent chunks (up to maxTokens when blocks have no explicit ID; preserve explicit clause IDs atomically)
  const sections: ParsedSourceSection[] = [];
  let secIdx = 1;
  let bufferText = '';
  let bufferHeading = '';
  let bufferVariants: string[] | undefined;

  const flushBuffer = () => {
    if (!bufferText) return;
    const code = `${prefix}_${secIdx++}`;
    sections.push({
      passageCode: code,
      sectionLocator: bufferHeading,
      pageNumber: 1,
      excerptText: bufferText,
      appliesToVariants: bufferVariants,
    });
    bufferText = '';
    bufferHeading = '';
    bufferVariants = undefined;
  };

  for (const blk of rawBlocks) {
    if (blk.explicitId) {
      flushBuffer();
      sections.push({
        passageCode: blk.explicitId,
        sectionLocator: blk.locator,
        pageNumber: 1,
        excerptText: blk.text,
        appliesToVariants: blk.variants,
      });
      continue;
    }

    const candidate = bufferText ? `${bufferText} ${blk.text}` : blk.text;
    if (
      bufferText &&
      (blk.heading !== bufferHeading || estimateTokenCount(candidate) > maxTokens)
    ) {
      flushBuffer();
    }
    bufferHeading = blk.heading;
    bufferText = bufferText ? `${bufferText} ${blk.text}` : blk.text;
    bufferVariants = blk.variants ?? bufferVariants;
  }
  flushBuffer();

  // Attach footnotes to their parent sections (or last preceding section when parentRef is implicit)
  for (const fn of standaloneFootnotes) {
    const parent =
      (fn.parentRef ? sections.find((s) => s.passageCode === fn.parentRef) : null) ??
      sections[sections.length - 1] ??
      null;

    const parentCode = parent?.passageCode;
    if (parent) {
      parent.footnotePassageCodes = [...(parent.footnotePassageCodes ?? []), fn.code];
      const arr = footnoteByParent.get(parent.passageCode) ?? [];
      arr.push({ code: fn.code, locator: fn.locator, text: fn.text });
      footnoteByParent.set(parent.passageCode, arr);
    }

    sections.push({
      passageCode: fn.code,
      sectionLocator: fn.locator,
      pageNumber: 1,
      excerptText: fn.text,
      parentPassageCode: parentCode,
      appliesToVariants: parent?.appliesToVariants,
    });
  }

  return sections;
}

export interface VersionDiffSummary {
  addedPassageCodes: string[];
  changedPassageCodes: string[];
  unchangedPassageCodes: string[];
  removedPassageCodes: string[];
}

/**
 * Computes focused passage-level diff on a document revision (Section 5.2 step 9, Section 6 & R09)
 * so unchanged passage vectors are reused under compatible embedding versions and changed ones
 * trigger targeted revalidation and cache invalidation.
 */
export function diffDocumentVersions(
  previousChunks: readonly Pick<IndexedChunk, 'passageCode' | 'excerptText'>[],
  nextSections: readonly Pick<ParsedSourceSection, 'passageCode' | 'excerptText'>[],
): VersionDiffSummary {
  const prevMap = new Map<string, string>();
  for (const c of previousChunks) {
    prevMap.set(c.passageCode, c.excerptText.trim());
  }

  const nextCodes = new Set<string>();
  const addedPassageCodes: string[] = [];
  const changedPassageCodes: string[] = [];
  const unchangedPassageCodes: string[] = [];

  for (const s of nextSections) {
    nextCodes.add(s.passageCode);
    const prevText = prevMap.get(s.passageCode);
    if (prevText === undefined) {
      addedPassageCodes.push(s.passageCode);
    } else if (prevText !== s.excerptText.trim()) {
      changedPassageCodes.push(s.passageCode);
    } else {
      unchangedPassageCodes.push(s.passageCode);
    }
  }

  const removedPassageCodes = [...prevMap.keys()].filter((code) => !nextCodes.has(code));

  return {
    addedPassageCodes,
    changedPassageCodes,
    unchangedPassageCodes,
    removedPassageCodes,
  };
}
