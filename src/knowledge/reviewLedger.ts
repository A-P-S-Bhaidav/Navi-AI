import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FORBIDDEN_RULE_CODE_PATTERN =
  /(\beval\s*\(|\bnew\s+Function\s*\(|<script\b|javascript:|=>|\$\{|process\.env|child_process)/i;

export interface CandidateRuleRecord {
  candidateId: string;
  serviceId: string;
  sourceVersionId: string;
  proposedVersion: string;
  extractedBy: string;
  createdAt: string;
  evidenceChunkIds: string[];
  unresolvedAmbiguities: string[];
  typedRule: Record<string, unknown>;
  status: 'pending_review' | 'promoted' | 'rejected' | 'rolled_back';
}

export interface PublicationReviewEntry {
  reviewId: string;
  candidateId: string;
  action: 'promoted' | 'rejected' | 'rolled_back';
  reviewer: string;
  reviewedAt: string;
  packVersion: string;
  scopeSummary: string;
  diffSummary: string;
  testSuiteRef: string;
  rollbackOfReviewId: string | null;
}

export interface KnowledgeReviewLedgerData {
  activePromotedByService: Record<string, { candidateId: string; reviewId: string; packVersion: string }>;
  candidates: CandidateRuleRecord[];
  reviews: PublicationReviewEntry[];
}

export class CandidateRuleReviewError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CandidateRuleReviewError';
    this.code = code;
  }
}

export class OfflineKnowledgeReviewManager {
  private readonly ledgerPath: string;

  constructor(ledgerPath?: string) {
    this.ledgerPath =
      ledgerPath ?? path.join(process.cwd(), '.data', 'knowledge-reviews.json');
  }

  private load(): KnowledgeReviewLedgerData {
    if (!existsSync(this.ledgerPath)) {
      return {
        activePromotedByService: {},
        candidates: [],
        reviews: [],
      };
    }
    return JSON.parse(readFileSync(this.ledgerPath, 'utf8')) as KnowledgeReviewLedgerData;
  }

  private save(data: KnowledgeReviewLedgerData): void {
    mkdirSync(path.dirname(this.ledgerPath), { recursive: true });
    writeFileSync(this.ledgerPath, JSON.stringify(data, null, 2), 'utf8');
  }

  /**
   * Registers an extracted candidate rule.
   * Rejects executable code in rules and NEVER auto-promotes (Section 5.2 step 10).
   */
  public proposeCandidate(input: {
    candidateId: string;
    serviceId: string;
    sourceVersionId: string;
    proposedVersion: string;
    extractedBy: string;
    evidenceChunkIds: string[];
    unresolvedAmbiguities?: string[];
    typedRule: Record<string, unknown>;
  }): CandidateRuleRecord {
    const serialized = JSON.stringify(input.typedRule);
    if (FORBIDDEN_RULE_CODE_PATTERN.test(serialized)) {
      throw new CandidateRuleReviewError(
        'EXECUTABLE_CODE_IN_RULE_FORBIDDEN',
        'Candidate rule contains prohibited executable expressions or script syntax.',
      );
    }
    if (input.evidenceChunkIds.length === 0) {
      throw new CandidateRuleReviewError(
        'MISSING_EVIDENCE_LINKS',
        'Candidate rule must link at least one primary source passage chunk.',
      );
    }

    const ledger = this.load();
    if (ledger.candidates.some((c) => c.candidateId === input.candidateId)) {
      throw new CandidateRuleReviewError(
        'DUPLICATE_CANDIDATE_ID',
        `Candidate ${input.candidateId} already exists.`,
      );
    }

    const record: CandidateRuleRecord = {
      candidateId: input.candidateId,
      serviceId: input.serviceId,
      sourceVersionId: input.sourceVersionId,
      proposedVersion: input.proposedVersion,
      extractedBy: input.extractedBy,
      createdAt: new Date().toISOString(),
      evidenceChunkIds: [...input.evidenceChunkIds],
      unresolvedAmbiguities: [...(input.unresolvedAmbiguities ?? [])],
      typedRule: input.typedRule,
      // Mandatory invariant: newly extracted candidates CANNOT approve themselves!
      status: 'pending_review',
    };

    ledger.candidates.push(record);
    this.save(ledger);
    return record;
  }

  public diffCandidate(candidateId: string): {
    candidate: CandidateRuleRecord;
    currentActive: CandidateRuleRecord | null;
    diffLines: string[];
  } {
    const ledger = this.load();
    const candidate = ledger.candidates.find((c) => c.candidateId === candidateId);
    if (!candidate) {
      throw new CandidateRuleReviewError('CANDIDATE_NOT_FOUND', `Unknown candidate ${candidateId}`);
    }

    const activePtr = ledger.activePromotedByService[candidate.serviceId];
    const currentActive = activePtr
      ? ledger.candidates.find((c) => c.candidateId === activePtr.candidateId) ?? null
      : null;

    const prevKeys = currentActive ? Object.keys(currentActive.typedRule) : [];
    const nextKeys = Object.keys(candidate.typedRule);
    const allKeys = [...new Set([...prevKeys, ...nextKeys])].sort();

    const diffLines: string[] = [];
    for (const k of allKeys) {
      const prevVal = JSON.stringify(currentActive?.typedRule[k]);
      const nextVal = JSON.stringify(candidate.typedRule[k]);
      if (prevVal !== nextVal) {
        diffLines.push(`key "${k}": ${prevVal ?? '(none)'} -> ${nextVal ?? '(removed)'}`);
      }
    }

    return { candidate, currentActive, diffLines };
  }

  public promoteCandidate(params: {
    candidateId: string;
    reviewer: string;
    scopeSummary: string;
    testSuiteRef: string;
  }): PublicationReviewEntry {
    const reviewer = params.reviewer.trim();
    if (!reviewer || reviewer.toLowerCase().includes('auto') || reviewer.toLowerCase().includes('extractor')) {
      throw new CandidateRuleReviewError(
        'SELF_APPROVAL_FORBIDDEN',
        'A human reviewer identifier is required; automated extractors cannot self-approve rules.',
      );
    }
    if (!params.testSuiteRef.trim()) {
      throw new CandidateRuleReviewError(
        'MISSING_TEST_REFERENCE',
        'Promotion requires a passing test suite reference.',
      );
    }

    const ledger = this.load();
    const candidate = ledger.candidates.find((c) => c.candidateId === params.candidateId);
    if (!candidate) {
      throw new CandidateRuleReviewError(
        'CANDIDATE_NOT_FOUND',
        `Unknown candidate ${params.candidateId}`,
      );
    }
    if (candidate.extractedBy.trim().toLowerCase() === reviewer.toLowerCase()) {
      throw new CandidateRuleReviewError(
        'SELF_APPROVAL_FORBIDDEN',
        'Candidate extractor and reviewer must not be the same automated actor.',
      );
    }

    const { diffLines } = this.diffCandidate(params.candidateId);
    candidate.status = 'promoted';

    const review: PublicationReviewEntry = {
      reviewId: `rev_${Date.now()}_${candidate.candidateId}`,
      candidateId: candidate.candidateId,
      action: 'promoted',
      reviewer,
      reviewedAt: new Date().toISOString(),
      packVersion: candidate.proposedVersion,
      scopeSummary: params.scopeSummary,
      diffSummary: diffLines.join('; ') || 'Initial rule publication',
      testSuiteRef: params.testSuiteRef,
      rollbackOfReviewId: null,
    };

    ledger.reviews.push(review);
    ledger.activePromotedByService[candidate.serviceId] = {
      candidateId: candidate.candidateId,
      reviewId: review.reviewId,
      packVersion: candidate.proposedVersion,
    };
    this.save(ledger);
    return review;
  }

  public rejectCandidate(params: {
    candidateId: string;
    reviewer: string;
    reason: string;
  }): PublicationReviewEntry {
    const ledger = this.load();
    const candidate = ledger.candidates.find((c) => c.candidateId === params.candidateId);
    if (!candidate) {
      throw new CandidateRuleReviewError(
        'CANDIDATE_NOT_FOUND',
        `Unknown candidate ${params.candidateId}`,
      );
    }

    candidate.status = 'rejected';
    const review: PublicationReviewEntry = {
      reviewId: `rev_${Date.now()}_${candidate.candidateId}`,
      candidateId: candidate.candidateId,
      action: 'rejected',
      reviewer: params.reviewer.trim(),
      reviewedAt: new Date().toISOString(),
      packVersion: candidate.proposedVersion,
      scopeSummary: candidate.serviceId,
      diffSummary: `Rejected: ${params.reason}`,
      testSuiteRef: 'none',
      rollbackOfReviewId: null,
    };
    ledger.reviews.push(review);
    this.save(ledger);
    return review;
  }

  public rollbackService(params: {
    serviceId: string;
    reviewer: string;
    reason: string;
  }): PublicationReviewEntry {
    const ledger = this.load();
    const currentPtr = ledger.activePromotedByService[params.serviceId];
    if (!currentPtr) {
      throw new CandidateRuleReviewError(
        'NO_ACTIVE_PROMOTION',
        `Service ${params.serviceId} has no active promoted rule to roll back.`,
      );
    }

    const currentCandidate = ledger.candidates.find(
      (c) => c.candidateId === currentPtr.candidateId,
    )!;
    currentCandidate.status = 'rolled_back';

    // Find prior promoted review for this service, if any
    const priorPromotions = ledger.reviews.filter(
      (r) =>
        r.action === 'promoted' &&
        r.reviewId !== currentPtr.reviewId &&
        ledger.candidates.find((c) => c.candidateId === r.candidateId)?.serviceId ===
          params.serviceId &&
        ledger.candidates.find((c) => c.candidateId === r.candidateId)?.status === 'promoted',
    );
    const fallbackReview = priorPromotions[priorPromotions.length - 1] ?? null;

    if (fallbackReview) {
      ledger.activePromotedByService[params.serviceId] = {
        candidateId: fallbackReview.candidateId,
        reviewId: fallbackReview.reviewId,
        packVersion: fallbackReview.packVersion,
      };
    } else {
      delete ledger.activePromotedByService[params.serviceId];
    }

    const review: PublicationReviewEntry = {
      reviewId: `rev_rollback_${Date.now()}_${currentCandidate.candidateId}`,
      candidateId: currentCandidate.candidateId,
      action: 'rolled_back',
      reviewer: params.reviewer.trim(),
      reviewedAt: new Date().toISOString(),
      packVersion: fallbackReview?.packVersion ?? 'none',
      scopeSummary: params.serviceId,
      diffSummary: `Rolled back ${currentPtr.packVersion}: ${params.reason}`,
      testSuiteRef: 'rollback',
      rollbackOfReviewId: currentPtr.reviewId,
    };

    ledger.reviews.push(review);
    this.save(ledger);
    return review;
  }

  public listState(): KnowledgeReviewLedgerData {
    return this.load();
  }
}
