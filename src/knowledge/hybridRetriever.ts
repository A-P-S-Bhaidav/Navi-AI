import {
  AuthoritySecurityError,
  buildPublicRetrievalQuery,
  REVIEWED_AUTHORITIES,
  validateOfficialSourceUrl,
  type ReviewedAuthorityEntry,
} from './authorityRegistry';
import {
  computeContentSha256,
  detectUntrustedSourceInjection,
  diffDocumentVersions,
  estimateTokenCount,
  parseHtmlWithProvenance,
  type IndexedChunk,
  type ParsedSourceSection,
  type VersionDiffSummary,
} from './chunkerAndParser';
import type { LoadedServiceModule } from '@/services/packLoader';

export type RetrievalMode = 'hybrid' | 'lexical_only' | 'vector_only';
export type CoverageLevel = 'supported_preparation' | 'cited_information' | 'unconfirmed';

const VECTOR_DIMENSIONS = 64;
export const DEFAULT_LOCAL_EMBEDDING_MODEL = 'local-multilingual-concept-v1';
export const DEFAULT_LOCAL_EMBEDDING_VERSION = 'v1';

/**
 * Aligned bilingual/trilingual civic concept dimensions (0..31) + hashed character 3-gram dimensions (32..63).
 * Ensures Hindi (Devanagari), Roman-Hindi (Hinglish), and English queries align in vector space
 * with zero external paid embedding calls when cloud embeddings are disabled.
 */
const MULTILINGUAL_CONCEPT_AXES: ReadonlyArray<RegExp> = [
  /\b(identity|id|poi|पहचान|शिनाख्त|pehchan)\b/iu,
  /\b(address|residence|poa|stay|living|पता|निवास|रहने|pata|niwas)\b/iu,
  /\b(birth|dob|age|born|जन्म|जन्मतिथि|उम्र|आयु|janam|umr)\b/iu,
  /\b(utility|electricity|water|telephone|gas|bill|बिजली|पानी|टेलीफोन|गैस|बिल|bijli|pani)\b/iu,
  /\b(lease|rent|agreement|tenant|किरायानामा|रेंट|किराया|लीज़|kirayanama|kiraya)\b/iu,
  /\b(household|mother|father|parent|family|holder|घरेलू|माता|पिता|मम्मी|पापा|परिवार|घर|mata|pita|ghar)\b/iu,
  /\b(signed|note|declaration|consent|letter|हस्ताक्षरित|हस्ताक्षर|नोट|घोषणा|सहमति|hastakshar)\b/iu,
  /\b(own\s+name|applicant'?s\s+own|self|mine|अपने\s+नाम|स्वयं\s+के\s+नाम|मेरा|मेरी|apne\s+naam|mera)\b/iu,
  /\b(school|matriculation|10th|class\s*10|completion|स्कूल|मैट्रिक|दसवीं|पूर्णता|कंप्लीशन|dasvi)\b/iu,
  /\b(marksheet|mark\s+sheet|marks|अंकतालिका|मार्कशीट)\b/iu,
  /\b(attendance|slip|उपस्थिति|पर्ची|upasthiti)\b/iu,
  /\b(partner\s+card|library\s+card|membership|पार्टनर\s+कार्ड|लाइब्रेरी\s+कार्ड|सदस्यता|sadasyata)\b/iu,
  /\b(renewal|renew|expiring|unchanged|नवीनीकरण|रिन्यू|पुराना\s+कार्ड|बिना\s+बदलाव|navinikaran)\b/iu,
  /\b(new|fresh|first\s+time|नया|नई|प्रथम|naya)\b/iu,
  /\b(adult|वयस्क|बालिग|vayask)\b/iu,
  /\b(minor|child|under\s*18|नाबालिग|बच्चा|बच्चे|nabalig)\b/iu,
  /\b(passport|psk|mea|पासपोर्ट)\b/iu,
  /\b(pan|rule\s*114|form\s*49a|allotment|पैन|नियम\s*114|आवंटन)\b/iu,
  /\b(marriage|married|spouse|husband|gazette|विवाह|शादी|पति|राजपत्र|गजट|shadi|vivah)\b/iu,
  /\b(spelling|initial|correction|change|स्पेलिंग|सुधार|संशोधन|बदलाव|sudhar)\b/iu,
  /\b(widow|pension|distress|wcd|विधवा|पेंशन|vidhwa)\b/iu,
  /\b(death|deceased|cremation|मृत्यु|निधन|श्मशान|दाह|mrityu)\b/iu,
  /\b(bank|passbook|statement|account|बैंक|पासबुक|खाता|khata)\b/iu,
  /\b(aadhaar|uidai|आधार|aadhar)\b/iu,
  /\b(voter|epic|driving|licence|license|वोटर|ड्राइविंग|लाइसेंस)\b/iu,
  /\b(days|months|years|recent|within|दिन|महीने|साल|वर्ष|हालिया|भीतर|din|mahine|saal)\b/iu,
  /\b(90|ninety|three\s+months|तीन\s+महीने|नब्बे)\b/iu,
  /\b(30|thirty|one\s+month|एक\s+महीना|तीस)\b/iu,
  /\b(5\s+years|five\s+years|60\s+months|पाँच\s+साल|5\s+साल|paanch\s+saal)\b/iu,
  /\b(fee|fees|cost|charge|rupees|express|शुल्क|फीस|रुपये|तत्काल|shulk)\b/iu,
  /\b(witness|neighbour|neighbor|गवाह|पड़ोसी|gawah)\b/iu,
  /\b(original|photocopy|self-attested|मूल|फोटोकॉपी|स्व-सत्यापित)\b/iu,
];

export function computeLocalMultilingualVector(text: string): number[] {
  const vec = new Array<number>(VECTOR_DIMENSIONS).fill(0);
  const normalized = text.toLowerCase().trim();
  if (!normalized) return vec;

  for (let i = 0; i < MULTILINGUAL_CONCEPT_AXES.length && i < 32; i++) {
    const axis = MULTILINGUAL_CONCEPT_AXES[i];
    if (axis && axis.test(normalized)) {
      vec[i] = 1.0;
    }
  }

  // Character 3-grams hashed into slots 32..63 for script-agnostic morphological similarity
  const compact = normalized.replace(/\s+/g, ' ');
  for (let i = 0; i <= compact.length - 3; i++) {
    const trigram = compact.slice(i, i + 3);
    let h = 2166136261;
    for (let c = 0; c < trigram.length; c++) {
      h ^= trigram.charCodeAt(c);
      h = Math.imul(h, 16777619);
    }
    const bucket = 32 + (Math.abs(h) % 32);
    vec[bucket] = (vec[bucket] ?? 0) + 0.25;
  }

  let normSq = 0;
  for (const v of vec) normSq += v * v;
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) {
      vec[i] = (vec[i] ?? 0) / norm;
    }
  }
  return vec;
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return dot;
}

function tokenizeLexical(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export interface RetrievalMetricsCounters {
  outboundFetchCount: number;
  parseCount: number;
  embeddingChunkCount: number;
  reusedVectorChunkCount: number;
  publicCacheHitCount: number;
  publicCacheMissCount: number;
}

export interface RetrievedChunkHit {
  chunk: IndexedChunk;
  lexicalScore: number;
  vectorScore: number;
  combinedScore: number;
  expandedVia: 'direct' | 'footnote' | 'parent' | 'supersession_notice';
}

export interface ThresholdConflictAssessment {
  status: 'no_conflict' | 'satisfied_under_all' | 'rejected_under_all' | 'material_conflict';
  conflictingChunks: IndexedChunk[];
  officeQuestionEn: string | null;
  officeQuestionHi: string | null;
}

export interface KnowledgeQueryResult {
  coverageLevel: CoverageLevel;
  embeddingMode: 'local_multilingual_hybrid' | 'lexical_only' | 'vector_only';
  publicQueryUsed: string;
  publicCacheKey: string;
  cacheHit: boolean;
  hits: RetrievedChunkHit[];
  evidentiaryGaps: string[];
  abstained: boolean;
  abstentionReason: 'NONE' | 'UNCONFIRMED_IN_SOURCES' | 'NO_MATCHING_AUTHORITY';
  suggestedOfficeQuestionEn: string | null;
  suggestedOfficeQuestionHi: string | null;
  elapsedMs: number;
}

export interface PublicConnectorResponse {
  url: string;
  mimeType: 'text/html' | 'text/plain';
  body: string;
  etag?: string;
  lastModified?: string;
  effectivePeriod?: string;
}

export type PublicDocumentConnector = (
  validatedUrl: string,
  authority: ReviewedAuthorityEntry,
  signal?: AbortSignal,
) => Promise<PublicConnectorResponse>;

interface StoredEmbeddingEntry {
  vector: number[];
  model: string;
  version: string;
  excerptSha256: string;
}

export class HybridKnowledgeRetriever {
  private readonly chunksByService = new Map<string, IndexedChunk[]>();
  private readonly serviceCoverage = new Map<string, 'supported_preparation' | 'cited_information'>();
  private readonly embeddingStore = new Map<string, StoredEmbeddingEntry>();
  private readonly publicAnswerCache = new Map<string, Omit<KnowledgeQueryResult, 'cacheHit' | 'elapsedMs'>>();
  private readonly invalidatedCallbacks: Array<(serviceId: string, newVersion: string) => void> = [];
  private readonly inFlightFetches = new Map<string, Promise<IndexedChunk[]>>();
  private readonly allowSyntheticMock: boolean;
  private readonly authorities: readonly ReviewedAuthorityEntry[];

  public readonly metrics: RetrievalMetricsCounters = {
    outboundFetchCount: 0,
    parseCount: 0,
    embeddingChunkCount: 0,
    reusedVectorChunkCount: 0,
    publicCacheHitCount: 0,
    publicCacheMissCount: 0,
  };

  constructor(options?: {
    allowSyntheticMock?: boolean;
    authorities?: readonly ReviewedAuthorityEntry[];
  }) {
    this.allowSyntheticMock = options?.allowSyntheticMock ?? false;
    this.authorities = options?.authorities ?? REVIEWED_AUTHORITIES;
  }

  public onServiceVersionInvalidated(cb: (serviceId: string, newVersion: string) => void): void {
    this.invalidatedCallbacks.push(cb);
  }

  private computeOrReuseVector(
    chunkKey: string,
    textForEmbedding: string,
    embeddingVersion = DEFAULT_LOCAL_EMBEDDING_VERSION,
  ): number[] {
    const sha = computeContentSha256(textForEmbedding);
    const existing = this.embeddingStore.get(chunkKey);
    if (
      existing &&
      existing.excerptSha256 === sha &&
      existing.model === DEFAULT_LOCAL_EMBEDDING_MODEL &&
      existing.version === embeddingVersion
    ) {
      this.metrics.reusedVectorChunkCount += 1;
      return existing.vector;
    }

    const vector = computeLocalMultilingualVector(textForEmbedding);
    this.embeddingStore.set(chunkKey, {
      vector,
      model: DEFAULT_LOCAL_EMBEDDING_MODEL,
      version: embeddingVersion,
      excerptSha256: sha,
    });
    this.metrics.embeddingChunkCount += 1;
    return vector;
  }

  /**
   * Indexes a validated LoadedServiceModule into the public knowledge store.
   */
  public indexLoadedServiceModule(mod: LoadedServiceModule): void {
    const chunks: IndexedChunk[] = [];
    const authorityId = mod.metadata.isSyntheticFictional
      ? 'synthetic-river-library'
      : mod.pack.id;

    for (const p of mod.pack.passages) {
      const doc = mod.documentMap.get(p.document);
      if (!doc) continue;
      const chunkId = `${mod.pack.id}@${mod.pack.version}:${p.id}`;
      const chunk: IndexedChunk = {
        chunkId,
        documentId: doc.id,
        sourceVersionId: `${doc.id}@${mod.pack.version}`,
        serviceId: mod.pack.id,
        packVersion: mod.pack.version,
        authorityId,
        authorityNameEn: mod.metadata.authorityEn,
        authorityNameHi: mod.metadata.authorityHi,
        canonicalUrl: doc.url,
        checkedDate: doc.checked,
        effectivePeriod: doc.effectivePeriod ?? null,
        isArchived: doc.isArchived === true,
        isSynthetic: mod.metadata.isSyntheticFictional,
        passageCode: p.id,
        sectionLocator: p.section,
        pageNumber: p.page,
        excerptText: p.excerpt,
        plainEnglish: p.plainEnglish,
        plainHindi: p.plainHindi ?? mod.metadata.passageHindiNotes?.[p.id] ?? null,
        tokenCount: estimateTokenCount(p.excerpt),
        parentPassageCode: p.parentPassageId ?? null,
        footnotePassageCodes: [...(p.footnotePassageIds ?? [])],
        appliesToVariants: [...(p.appliesToVariants ?? [])],
        operator: p.operator ?? null,
        thresholdValue: p.thresholdValue ?? null,
        thresholdUnit: p.unit ?? null,
        supersedesPassageCodes: [...(p.supersedesPassageIds ?? [])],
        containsUntrustedInjectionAttempt: detectUntrustedSourceInjection(p.excerpt),
      };

      this.computeOrReuseVector(
        `${mod.pack.id}:${p.id}`,
        `${chunk.sectionLocator} ${chunk.excerptText} ${chunk.plainEnglish} ${chunk.plainHindi ?? ''}`,
      );
      chunks.push(chunk);
    }

    this.chunksByService.set(mod.pack.id, chunks);
    this.serviceCoverage.set(mod.pack.id, 'supported_preparation');
  }

  /**
   * Registers cited-only official public sections (Section 5.1 "Cited information", e.g. Municipal Trade Licence Story F)
   * without creating an unreviewed authoritative checklist or submission workflow!
   */
  public registerCitedOfficialSections(params: {
    serviceId: string;
    version: string;
    sourceUrl: string;
    documentId: string;
    checkedDate: string;
    effectivePeriod?: string;
    isArchived?: boolean;
    sections: ParsedSourceSection[];
  }): IndexedChunk[] {
    const { authority, canonicalUrl } = validateOfficialSourceUrl(params.sourceUrl, {
      allowSyntheticMock: this.allowSyntheticMock,
      authorities: this.authorities,
    });

    const existing = this.chunksByService.get(params.serviceId) ?? [];
    const created: IndexedChunk[] = [];

    for (const sec of params.sections) {
      const chunkId = `${params.serviceId}@${params.version}:${sec.passageCode}`;
      const chunk: IndexedChunk = {
        chunkId,
        documentId: params.documentId,
        sourceVersionId: `${params.documentId}@${params.version}`,
        serviceId: params.serviceId,
        packVersion: params.version,
        authorityId: authority.authorityId,
        authorityNameEn: authority.departmentEn,
        authorityNameHi: authority.departmentHi,
        canonicalUrl,
        checkedDate: params.checkedDate,
        effectivePeriod: params.effectivePeriod ?? null,
        isArchived: params.isArchived === true,
        isSynthetic: authority.country === 'SYNTHETIC',
        passageCode: sec.passageCode,
        sectionLocator: sec.sectionLocator,
        pageNumber: sec.pageNumber,
        excerptText: sec.excerptText,
        plainEnglish: sec.excerptText,
        plainHindi: null,
        tokenCount: estimateTokenCount(sec.excerptText),
        parentPassageCode: sec.parentPassageCode ?? null,
        footnotePassageCodes: [...(sec.footnotePassageCodes ?? [])],
        appliesToVariants: [...(sec.appliesToVariants ?? [])],
        operator: sec.operator ?? null,
        thresholdValue: sec.thresholdValue ?? null,
        thresholdUnit: sec.thresholdUnit ?? null,
        supersedesPassageCodes: [...(sec.supersedesPassageCodes ?? [])],
        containsUntrustedInjectionAttempt: detectUntrustedSourceInjection(sec.excerptText),
      };

      this.computeOrReuseVector(
        `${params.serviceId}:${sec.passageCode}`,
        `${chunk.sectionLocator} ${chunk.excerptText}`,
      );
      created.push(chunk);
    }

    this.chunksByService.set(params.serviceId, [...existing, ...created]);
    if (!this.serviceCoverage.has(params.serviceId)) {
      this.serviceCoverage.set(params.serviceId, 'cited_information');
    }
    return created;
  }

  /**
   * Single-flight cold public document ingestion with crash-safe cleanup (Section 5.2 step 5 & Section 5.5).
   * Ten simultaneous requests for the same (serviceId, url, version) trigger ONLY ONE fetch,
   * ONE HTML parse, and ONE vector computation per unique chunk!
   */
  public async ingestFromConnectorSingleFlight(params: {
    serviceId: string;
    version: string;
    documentId: string;
    targetUrl: string;
    checkedDate: string;
    connector: PublicDocumentConnector;
    codePrefix?: string;
    signal?: AbortSignal;
  }): Promise<IndexedChunk[]> {
    const { authority, canonicalUrl } = validateOfficialSourceUrl(params.targetUrl, {
      allowSyntheticMock: this.allowSyntheticMock,
      authorities: this.authorities,
    });

    const flightKey = `${authority.authorityId}|${params.serviceId}|${canonicalUrl}|${params.version}`;
    const active = this.inFlightFetches.get(flightKey);
    if (active) {
      return active;
    }

    const promise = (async () => {
      this.metrics.outboundFetchCount += 1;
      const resp = await params.connector(canonicalUrl, authority, params.signal);

      // Re-validate final response URL against deceptive redirects (Section 5.2 step 4)
      const finalTarget = validateOfficialSourceUrl(resp.url, {
        allowSyntheticMock: this.allowSyntheticMock,
        authorities: this.authorities,
      });
      if (finalTarget.authority.authorityId !== authority.authorityId) {
        throw new AuthoritySecurityError(
          'CROSS_AUTHORITY_REDIRECT_FORBIDDEN',
          `Redirect from ${authority.authorityId} to ${finalTarget.authority.authorityId} was blocked.`,
        );
      }

      this.metrics.parseCount += 1;
      const parsedSections =
        resp.mimeType === 'text/html'
          ? parseHtmlWithProvenance(resp.body, { codePrefix: params.codePrefix ?? 'DOC' })
          : [
              {
                passageCode: `${params.codePrefix ?? 'DOC'}_1`,
                sectionLocator: 'Section 1',
                pageNumber: 1,
                excerptText: resp.body.trim(),
              },
            ];

      return this.registerCitedOfficialSections({
        serviceId: params.serviceId,
        version: params.version,
        sourceUrl: finalTarget.canonicalUrl,
        documentId: params.documentId,
        checkedDate: params.checkedDate,
        effectivePeriod: resp.effectivePeriod,
        sections: parsedSections,
      });
    })();

    this.inFlightFetches.set(flightKey, promise);
    try {
      return await promise;
    } catch (err) {
      // Safe crash recovery: evict failed flight immediately without publishing partial chunks
      this.inFlightFetches.delete(flightKey);
      throw err;
    } finally {
      this.inFlightFetches.delete(flightKey);
    }
  }

  /**
   * Publishes a reviewed revision of a service's document, reusing unchanged chunk embeddings
   * under compatible embedding versions and invalidating dependent caches atomically (Example R09).
   */
  public publishReviewedRevision(params: {
    serviceId: string;
    newVersion: string;
    documentId: string;
    sourceUrl: string;
    checkedDate: string;
    effectivePeriod?: string;
    nextSections: ParsedSourceSection[];
    embeddingVersion?: string;
  }): VersionDiffSummary {
    const { authority, canonicalUrl } = validateOfficialSourceUrl(params.sourceUrl, {
      allowSyntheticMock: this.allowSyntheticMock,
      authorities: this.authorities,
    });

    const previous = this.chunksByService.get(params.serviceId) ?? [];
    const prevSameDoc = previous.filter((c) => c.documentId === params.documentId);
    const otherDocs = previous.filter((c) => c.documentId !== params.documentId);

    const diff = diffDocumentVersions(prevSameDoc, params.nextSections);
    const embVer = params.embeddingVersion ?? DEFAULT_LOCAL_EMBEDDING_VERSION;

    const updatedDocChunks: IndexedChunk[] = params.nextSections.map((sec) => {
      const prevMatch = prevSameDoc.find((p) => p.passageCode === sec.passageCode);
      const isExcerptUnchanged =
        prevMatch !== undefined && prevMatch.excerptText.trim() === sec.excerptText.trim();
      const chunk: IndexedChunk = {
        chunkId: `${params.serviceId}@${params.newVersion}:${sec.passageCode}`,
        documentId: params.documentId,
        sourceVersionId: `${params.documentId}@${params.newVersion}`,
        serviceId: params.serviceId,
        packVersion: params.newVersion,
        authorityId: authority.authorityId,
        authorityNameEn: prevMatch?.authorityNameEn ?? authority.departmentEn,
        authorityNameHi: prevMatch?.authorityNameHi ?? authority.departmentHi,
        canonicalUrl,
        checkedDate: params.checkedDate,
        effectivePeriod: params.effectivePeriod ?? null,
        isArchived: false,
        isSynthetic: authority.country === 'SYNTHETIC',
        passageCode: sec.passageCode,
        sectionLocator: sec.sectionLocator,
        pageNumber: sec.pageNumber,
        excerptText: sec.excerptText,
        plainEnglish: isExcerptUnchanged ? prevMatch.plainEnglish : sec.excerptText,
        plainHindi: isExcerptUnchanged ? prevMatch.plainHindi : null,
        tokenCount: estimateTokenCount(sec.excerptText),
        parentPassageCode: sec.parentPassageCode ?? prevMatch?.parentPassageCode ?? null,
        footnotePassageCodes: [
          ...(sec.footnotePassageCodes ?? prevMatch?.footnotePassageCodes ?? []),
        ],
        appliesToVariants: [...(sec.appliesToVariants ?? prevMatch?.appliesToVariants ?? [])],
        operator: sec.operator ?? prevMatch?.operator ?? null,
        thresholdValue: sec.thresholdValue ?? prevMatch?.thresholdValue ?? null,
        thresholdUnit: sec.thresholdUnit ?? prevMatch?.thresholdUnit ?? null,
        supersedesPassageCodes: [
          ...(sec.supersedesPassageCodes ?? prevMatch?.supersedesPassageCodes ?? []),
        ],
        containsUntrustedInjectionAttempt: detectUntrustedSourceInjection(sec.excerptText),
      };

      this.computeOrReuseVector(
        `${params.serviceId}:${sec.passageCode}`,
        `${chunk.sectionLocator} ${chunk.excerptText} ${chunk.plainEnglish} ${chunk.plainHindi ?? ''}`,
        embVer,
      );
      return chunk;
    });

    // Atomic replacement for this serviceId only
    this.chunksByService.set(
      params.serviceId,
      [...otherDocs, ...updatedDocChunks].map((c) => ({
        ...c,
        packVersion: params.newVersion,
      })),
    );

    // Invalidate ONLY public cache entries for this serviceId (unrelated authorities stay warm!)
    for (const key of [...this.publicAnswerCache.keys()]) {
      if (key.startsWith(`svc:${params.serviceId}|`)) {
        this.publicAnswerCache.delete(key);
      }
    }

    for (const cb of this.invalidatedCallbacks) {
      cb(params.serviceId, params.newVersion);
    }

    return diff;
  }

  /**
   * Force-removes a passage for evidentiary-gap testing (Example R04 second test).
   */
  public removePassageForTest(serviceId: string, passageCode: string): void {
    const existing = this.chunksByService.get(serviceId) ?? [];
    this.chunksByService.set(
      serviceId,
      existing.filter((c) => c.passageCode !== passageCode),
    );
    for (const key of [...this.publicAnswerCache.keys()]) {
      if (key.startsWith(`svc:${serviceId}|`)) {
        this.publicAnswerCache.delete(key);
      }
    }
  }

  /**
   * Evaluates whether active retrieved chunks exhibit a credible threshold conflict (Example R07).
   */
  public evaluateThresholdConflict(params: {
    serviceId: string;
    variant?: string;
    unit: 'days' | 'months' | 'years' | 'inr';
    reportedValue: number;
    explicitPrecedenceDocIds?: readonly string[];
  }): ThresholdConflictAssessment {
    const all = this.getActiveChunksForService(params.serviceId, params.variant);
    let candidates = all.filter(
      (c) => c.thresholdUnit === params.unit && c.thresholdValue !== null && c.operator !== null,
    );

    if (candidates.length <= 1) {
      return {
        status: 'no_conflict',
        conflictingChunks: [],
        officeQuestionEn: null,
        officeQuestionHi: null,
      };
    }

    // Apply explicit recognized authority/precedence order ONLY when configured
    if (params.explicitPrecedenceDocIds && params.explicitPrecedenceDocIds.length > 0) {
      const topDoc = params.explicitPrecedenceDocIds.find((docId) =>
        candidates.some((c) => c.documentId === docId),
      );
      if (topDoc) {
        const prioritized = candidates.filter((c) => c.documentId === topDoc);
        if (prioritized.length === 1) {
          candidates = prioritized;
        }
      }
    }

    const distinctThresholds = new Set(candidates.map((c) => `${c.operator}:${c.thresholdValue}`));
    if (distinctThresholds.size <= 1) {
      return {
        status: 'no_conflict',
        conflictingChunks: [],
        officeQuestionEn: null,
        officeQuestionHi: null,
      };
    }

    const satisfies = (c: IndexedChunk, val: number): boolean => {
      const t = c.thresholdValue!;
      switch (c.operator) {
        case 'lt':
          return val < t;
        case 'lte':
          return val <= t;
        case 'eq':
          return val === t;
        case 'gte':
          return val >= t;
        case 'gt':
          return val > t;
        default:
          return false;
      }
    };

    const verdicts = candidates.map((c) => satisfies(c, params.reportedValue));
    if (verdicts.every(Boolean)) {
      return {
        status: 'satisfied_under_all',
        conflictingChunks: candidates,
        officeQuestionEn: null,
        officeQuestionHi: null,
      };
    }
    if (verdicts.every((v) => !v)) {
      return {
        status: 'rejected_under_all',
        conflictingChunks: candidates,
        officeQuestionEn: null,
        officeQuestionHi: null,
      };
    }

    const summaryList = candidates
      .map((c) => `${c.passageCode} (${c.sectionLocator}: ${c.thresholdValue} ${params.unit})`)
      .join(' vs ');

    return {
      status: 'material_conflict',
      conflictingChunks: candidates,
      officeQuestionEn: `Current sources disagree (${summaryList}): is a document at ${params.reportedValue} ${params.unit} accepted for this application?`,
      officeQuestionHi: `वर्तमान स्रोतों में भिन्न सीमाएँ हैं (${summaryList}): क्या ${params.reportedValue} ${params.unit} का दस्तावेज़ इस आवेदन के लिए मान्य होगा?`,
    };
  }

  private getActiveChunksForService(serviceId: string, variant?: string): IndexedChunk[] {
    const raw = this.chunksByService.get(serviceId) ?? [];
    // Collect all passage codes superseded by non-archived chunks
    const supersededCodes = new Set<string>();
    for (const c of raw) {
      if (!c.isArchived) {
        for (const sup of c.supersedesPassageCodes) {
          supersededCodes.add(sup);
        }
      }
    }

    return raw.filter((c) => {
      if (c.isArchived) return false;
      if (supersededCodes.has(c.passageCode)) return false;
      if (c.containsUntrustedInjectionAttempt) return false;
      if (variant && c.appliesToVariants.length > 0 && !c.appliesToVariants.includes(variant)) {
        return false;
      }
      return true;
    });
  }

  /**
   * Executes privacy-safe hybrid (lexical + multilingual vector) retrieval with
   * metadata filtering, parent/footnote/supersession expansion, and unsupported-fact abstention.
   */
  public query(params: {
    serviceId: string;
    variant?: string;
    rawQuestion: string;
    mode?: RetrievalMode;
    topK?: number;
    expandRelations?: boolean;
  }): KnowledgeQueryResult {
    const startMs = performance.now();
    const mode = params.mode ?? 'hybrid';
    const topK = params.topK ?? 4;
    const expandRelations = params.expandRelations ?? true;

    const allServiceChunks = this.chunksByService.get(params.serviceId) ?? [];
    if (allServiceChunks.length === 0) {
      return {
        coverageLevel: 'unconfirmed',
        embeddingMode:
          mode === 'lexical_only'
            ? 'lexical_only'
            : mode === 'vector_only'
              ? 'vector_only'
              : 'local_multilingual_hybrid',
        publicQueryUsed: '',
        publicCacheKey: '',
        cacheHit: false,
        hits: [],
        evidentiaryGaps: ['Service has no indexed official passages.'],
        abstained: true,
        abstentionReason: 'NO_MATCHING_AUTHORITY',
        suggestedOfficeQuestionEn:
          'Which official department circular lists the required documents for this application?',
        suggestedOfficeQuestionHi:
          'इस आवेदन के लिए आवश्यक दस्तावेज़ों की आधिकारिक सूची किस विभागीय परिपत्र में दी गई है?',
        elapsedMs: performance.now() - startMs,
      };
    }

    const activeVersion = allServiceChunks[0]?.packVersion ?? 'v1';
    const serviceTitleEn = allServiceChunks[0]?.authorityNameEn ?? params.serviceId;
    const { publicQuery, normalizedIntentKey } = buildPublicRetrievalQuery({
      rawQuestion: params.rawQuestion,
      serviceTitleEn: params.serviceId,
      variant: params.variant,
    });

    // Anonymous public cache key ONLY — zero personal names, dates, relatives, or transcripts (Section 6.2 & R02)
    const publicCacheKey = `svc:${params.serviceId}|ver:${activeVersion}|var:${params.variant ?? 'any'}|mode:${mode}|exp:${expandRelations ? '1' : '0'}|intent:${normalizedIntentKey}`;

    const cached = this.publicAnswerCache.get(publicCacheKey);
    if (cached) {
      this.metrics.publicCacheHitCount += 1;
      return {
        ...cached,
        cacheHit: true,
        elapsedMs: performance.now() - startMs,
      };
    }
    this.metrics.publicCacheMissCount += 1;

    const activeChunks = this.getActiveChunksForService(params.serviceId, params.variant);

    // Unsupported fee / timing / processing-days abstention check (Example R10)
    const asksAboutFee = /\b(fee|fees|cost|charge|price|express\s+membership|शुल्क|फीस|खर्च|तत्काल\s+शुल्क)\b/iu.test(
      params.rawQuestion,
    );
    if (asksAboutFee) {
      const anyChunkMentionsFee = activeChunks.some((c) =>
        /\b(fee|fees|rupees|inr|rs\.?|charge|cost|शुल्क|फीस|रुपये)\b/iu.test(
          `${c.excerptText} ${c.plainEnglish}`,
        ),
      );
      if (!anyChunkMentionsFee) {
        const authorityEn = allServiceChunks[0]?.authorityNameEn ?? 'the issuing office';
        const authorityHi = allServiceChunks[0]?.authorityNameHi ?? 'संबंधित कार्यालय';
        const abstainedResult: Omit<KnowledgeQueryResult, 'cacheHit' | 'elapsedMs'> = {
          coverageLevel: 'unconfirmed',
          embeddingMode:
            mode === 'lexical_only'
              ? 'lexical_only'
              : mode === 'vector_only'
                ? 'vector_only'
                : 'local_multilingual_hybrid',
          publicQueryUsed: publicQuery,
          publicCacheKey,
          hits: [],
          evidentiaryGaps: ['Official fee schedule is not present in the indexed sources.'],
          abstained: true,
          abstentionReason: 'UNCONFIRMED_IN_SOURCES',
          suggestedOfficeQuestionEn: `The exact fee is unconfirmed in our indexed sources. Please ask ${authorityEn}: "What is the current official fee schedule for this category?"`,
          suggestedOfficeQuestionHi: `हमारे उपलब्ध स्रोतों में सटीक शुल्क की पुष्टि नहीं है। कृपया ${authorityHi} से पूछें: "इस श्रेणी के लिए वर्तमान आधिकारिक शुल्क कितना है?"`,
        };
        this.publicAnswerCache.set(publicCacheKey, abstainedResult);
        return {
          ...abstainedResult,
          cacheHit: false,
          elapsedMs: performance.now() - startMs,
        };
      }
    }

    // Score active chunks via lexical BM25-like term overlap + local multilingual vector cosine
    const queryTokens = new Set([
      ...tokenizeLexical(publicQuery),
      ...tokenizeLexical(params.rawQuestion),
    ]);
    const queryVector =
      mode === 'lexical_only'
        ? []
        : computeLocalMultilingualVector(`${publicQuery} ${params.rawQuestion}`);

    const scored: RetrievedChunkHit[] = [];
    for (const chunk of activeChunks) {
      const docTokens = tokenizeLexical(
        `${chunk.passageCode} ${chunk.sectionLocator} ${chunk.excerptText} ${chunk.plainEnglish} ${chunk.plainHindi ?? ''}`,
      );
      let lexMatches = 0;
      const seenDocTokens = new Set(docTokens);
      for (const qt of queryTokens) {
        if (seenDocTokens.has(qt)) {
          lexMatches += qt.length >= 5 || /\d/.test(qt) ? 1.5 : 1.0;
        }
      }
      const lexicalScore =
        queryTokens.size > 0 ? Math.min(1, lexMatches / Math.max(2, queryTokens.size * 0.5)) : 0;

      let vectorScore = 0;
      if (mode !== 'lexical_only') {
        const stored = this.embeddingStore.get(`${params.serviceId}:${chunk.passageCode}`);
        const chunkVec =
          stored?.vector ??
          computeLocalMultilingualVector(
            `${chunk.sectionLocator} ${chunk.excerptText} ${chunk.plainEnglish}`,
          );
        vectorScore = cosineSimilarity(queryVector, chunkVec);
      }

      const combinedScore =
        mode === 'lexical_only'
          ? lexicalScore
          : mode === 'vector_only'
            ? vectorScore
            : lexicalScore * 0.55 + vectorScore * 0.45;

      if (combinedScore > 0.05) {
        scored.push({
          chunk,
          lexicalScore,
          vectorScore,
          combinedScore,
          expandedVia: 'direct',
        });
      }
    }

    scored.sort((a, b) => b.combinedScore - a.combinedScore);
    const primaryHits = scored.slice(0, topK);
    const resultMap = new Map<string, RetrievedChunkHit>();
    for (const h of primaryHits) {
      resultMap.set(h.chunk.passageCode, h);
    }

    const evidentiaryGaps: string[] = [];

    // Parent / Child / Footnote / Supersession expansion (Section 5.3 & Example R04)
    if (expandRelations) {
      const byCode = new Map<string, IndexedChunk>();
      for (const c of activeChunks) {
        byCode.set(c.passageCode, c);
      }

      for (const hit of primaryHits) {
        // Expand footnotes attached to a matched main clause (e.g. RL2 -> RL3)
        for (const fnCode of hit.chunk.footnotePassageCodes) {
          const fnChunk = byCode.get(fnCode);
          if (!fnChunk) {
            evidentiaryGaps.push(
              `Referenced qualifying footnote/exception ${fnCode} on ${hit.chunk.passageCode} is unavailable; cannot assume the main condition applies without exception.`,
            );
          } else if (!resultMap.has(fnCode)) {
            resultMap.set(fnCode, {
              chunk: fnChunk,
              lexicalScore: 0,
              vectorScore: 0,
              combinedScore: hit.combinedScore * 0.9,
              expandedVia: 'footnote',
            });
          }
        }

        // Expand parent clause if a footnote matched first (e.g. RL3 -> RL2)
        if (hit.chunk.parentPassageCode) {
          const parentChunk = byCode.get(hit.chunk.parentPassageCode);
          if (parentChunk && !resultMap.has(parentChunk.passageCode)) {
            resultMap.set(parentChunk.passageCode, {
              chunk: parentChunk,
              lexicalScore: 0,
              vectorScore: 0,
              combinedScore: hit.combinedScore * 0.9,
              expandedVia: 'parent',
            });
          }
        }

        // Include active supersession notice if this clause or another notice supersedes archived rules (e.g. RL6 Bulletin 2)
        if (hit.chunk.supersedesPassageCodes.length > 0) {
          for (const c of activeChunks) {
            if (
              c.passageCode !== hit.chunk.passageCode &&
              c.supersedesPassageCodes.some((s) => hit.chunk.supersedesPassageCodes.includes(s)) &&
              !resultMap.has(c.passageCode)
            ) {
              resultMap.set(c.passageCode, {
                chunk: c,
                lexicalScore: 0,
                vectorScore: 0,
                combinedScore: hit.combinedScore * 0.85,
                expandedVia: 'supersession_notice',
              });
            }
          }
        }
      }
    }

    const finalHits = [...resultMap.values()];
    const baseCoverage = this.serviceCoverage.get(params.serviceId) ?? 'cited_information';
    const coverageLevel: CoverageLevel = finalHits.length === 0 ? 'unconfirmed' : baseCoverage;

    const toStore: Omit<KnowledgeQueryResult, 'cacheHit' | 'elapsedMs'> = {
      coverageLevel,
      embeddingMode:
        mode === 'lexical_only'
          ? 'lexical_only'
          : mode === 'vector_only'
            ? 'vector_only'
            : 'local_multilingual_hybrid',
      publicQueryUsed: publicQuery,
      publicCacheKey,
      hits: finalHits,
      evidentiaryGaps,
      abstained: finalHits.length === 0,
      abstentionReason: finalHits.length === 0 ? 'UNCONFIRMED_IN_SOURCES' : 'NONE',
      suggestedOfficeQuestionEn:
        finalHits.length === 0
          ? `Please confirm the exact requirement directly with ${serviceTitleEn}.`
          : null,
      suggestedOfficeQuestionHi:
        finalHits.length === 0
          ? 'कृपया संबंधित कार्यालय से इस नियम की सीधे पुष्टि करें।'
          : null,
    };

    this.publicAnswerCache.set(publicCacheKey, toStore);
    return {
      ...toStore,
      cacheHit: false,
      elapsedMs: performance.now() - startMs,
    };
  }
}
