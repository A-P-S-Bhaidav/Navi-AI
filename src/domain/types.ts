export type Locale = 'hi' | 'en';

export type Phase =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'clarifying'
  | 'confirming'
  | 'speaking'
  | 'review'
  | 'ended';

export type OutputType = 'incomplete' | 'checklist' | 'mock_summary' | 'mock_referral';

export type FactStatus = 'unknown' | 'proposed' | 'confirmed' | 'disputed' | 'withheld';

export type Coverage = 'unknown' | 'none' | 'partial' | 'full_recent' | 'uncertain';

export type ChecklistState = 'unchecked' | 'reported' | 'missing' | 'clarify' | 'conditional';

export type ResidenceEvidenceType =
  | 'electricity'
  | 'water'
  | 'rent'
  | 'telephone'
  | 'gas'
  | 'other'
  | null;

export type Intent =
  | 'begin'
  | 'answer'
  | 'correct'
  | 'confirm'
  | 'deny'
  | 'undo'
  | 'repeat'
  | 'source'
  | 'language'
  | 'stop'
  | 'help'
  | 'refuse_request'
  | 'clear'
  | 'out_of_scope'
  | 'teach_back';

export type ScopeStatus = 'unknown' | 'confirmed_in_scope' | 'clarify_scope' | 'out_of_scope';

export interface DurationValue {
  relation: 'lt' | 'eq' | 'gt' | 'approx';
  months: number;
  exactKnown: boolean;
  separatedIntervals?: boolean;
}

export interface Fact<T> {
  value: T | null;
  status: FactStatus;
  turnId: string;
  updatedAtRevision: number;
}

export interface EvidenceRecord {
  id: string;
  type: ResidenceEvidenceType;
  coverage: Coverage;
  months: number | null;
  coversLatestPeriod: boolean | null;
  startYearOffset?: number | null;
  endYearOffset?: number | null;
  countOnly?: number | null;
  singleDocAgeOnly?: boolean;
  ownership: 'applicant' | 'other' | 'unclear';
}

export interface ChecklistItemState {
  id: string;
  status: ChecklistState;
  selectedOption: string | null;
  detailEn: string | null;
  detailHi: string | null;
  sourceIds: string[];
  turnId: string | null;
  updatedAtRevision: number;
}

export type BoundaryConflictKind =
  | 'residence_60m'
  | 'age_18y'
  | 'income_1lakh'
  | 'joint_account'
  | 'parallel_assistance';

export interface ActiveBoundaryFlag {
  kind: BoundaryConflictKind;
  passageIds: string[];
  questionHi: string;
  questionEn: string;
  explanationHi: string;
  explanationEn: string;
  turnId: string;
}

export type TeachBackStatus =
  | 'idle'
  | 'offered'
  | 'skipped'
  | 'understood'
  | 'incomplete'
  | 'uncertain'
  | 'repaired';

export interface TeachBackState {
  status: TeachBackStatus;
  repairCount: number;
  feedbackHi: string | null;
  feedbackEn: string | null;
}

export interface CaseFactsSnapshot {
  scopeStatus: ScopeStatus;
  applicantSubject: 'self' | 'other_person' | 'unclear';
  duration: Fact<DurationValue>;
  evidence: Fact<EvidenceRecord>;
  evidenceItems: EvidenceRecord[];
  items: Record<string, ChecklistItemState>;
  boundaryFlags: ActiveBoundaryFlag[];
  proceedWithChecklistAfterReferral: boolean;
}

export interface PendingProposal {
  id: string;
  basedOnRevision: number;
  kind: 'fact_change' | 'undo' | 'clear_session';
  proposedSnapshot: CaseFactsSnapshot;
  disputedKeys: string[];
  changedSummaryEn: string;
  changedSummaryHi: string;
  confirmationQuestionEn: string;
  confirmationQuestionHi: string;
  alternativesPromptEn?: string | null;
  alternativesPromptHi?: string | null;
}

export interface AuditEvent {
  turnId: string;
  revision: number;
  timestampIso: string;
  stageEn: string;
  stageHi: string;
  eventType:
    | 'fact_confirmed'
    | 'correction_committed'
    | 'advice_withdrawn'
    | 'undo_committed'
    | 'refusal'
    | 'boundary_flagged';
  statusTag: 'active' | 'superseded';
  whatChangedEn: string;
  whatChangedHi: string;
  changedFields: string[];
  beforeAction: string | null;
  afterAction: string;
  ruleIds: string[];
  passageIds: string[];
  supersededRevision: number | null;
  timingMs: number;
  reasonCode: string;
}

export interface CaseState {
  version: string;
  packId: string;
  packVersion: string;
  packChecksum: string;
  mode: 'demo' | 'approved' | 'reviewed' | 'synthetic';
  phase: Phase;
  locale: Locale;
  revision: number;
  responseId: string;
  lowBandwidthMode: boolean;
  slowTurnCount: number;
  lowBandwidthOffered: boolean;
  snapshot: CaseFactsSnapshot;
  pending: PendingProposal | null;
  undoStack: CaseFactsSnapshot[];
  questionsAsked: string[];
  retryCounts: Record<string, number>;
  auditHistory: AuditEvent[];
  teachBack: TeachBackState;
  lastNoticeCode:
    | null
    | 'REFUSED_AUTHORITY'
    | 'OUT_OF_SCOPE_SERVICE'
    | 'EXISTING_PAYMENT_ISSUE'
    | 'PII_REDACTED_WARNING'
    | 'NOISY_AUDIO_RETRY'
    | 'AMBIGUOUS_REFERENT'
    | 'CLARIFY_SUBJECT'
    | 'SEPARATED_INTERVALS'
    | 'OVERLAPPING_INTERVALS'
    | 'SINGLE_DOC_AGE_ONLY'
    | 'COUNT_WITHOUT_PERIOD'
    | 'OTHER_PERSON_DOCUMENT'
    | 'SOURCE_EXPLANATION';
  lastRefusalHi: string | null;
  lastRefusalEn: string | null;
  correctionNoticeEn: string | null;
  correctionNoticeHi: string | null;
  lastMaskedUtterance: string | null;
}

export interface SourceConflictComparison {
  conflictId: string;
  titleEn: string;
  titleHi: string;
  leftPassageId: string;
  leftHighlightSubstring: string;
  rightPassageId: string;
  rightHighlightSubstring: string;
  officeQuestionHi: string;
  officeQuestionEn: string;
  summaryEn: string;
  summaryHi: string;
}

export interface ProjectedChecklistRow {
  id: string;
  labelEn: string;
  labelHi: string;
  status: ChecklistState;
  statusLabelEn: string;
  statusLabelHi: string;
  selectedOption: string | null;
  noteEn: string | null;
  noteHi: string | null;
  otherListedOptionsEn: string[];
  otherListedOptionsHi: string[];
  sourceIds: string[];
  conditional: boolean;
  privateDisclosure: boolean;
}

export interface ProjectedFactRow {
  key: string;
  labelEn: string;
  labelHi: string;
  valueEn: string;
  valueHi: string;
  turnId: string;
  isUpdatedAtCurrentRevision: boolean;
  sourceIds: string[];
}

export interface CaseProjection {
  packId: string;
  packVersion: string;
  mode: 'demo' | 'approved' | 'reviewed' | 'synthetic';
  isSimulatedProvider: boolean;
  serviceTitleEn: string;
  serviceTitleHi: string;
  officeNameEn: string;
  officeNameHi: string;
  locale: Locale;
  phase: Phase;
  revision: number;
  responseId: string;
  residenceAction: string;
  currentOutput: OutputType;
  overlineEn: string;
  overlineHi: string;
  headlineEn: string;
  headlineHi: string;
  subtextEn: string;
  subtextHi: string;
  spokenReplyHi: string;
  spokenReplyEn: string;
  conciseSpokenReplyHi: string;
  conciseSpokenReplyEn: string;
  maySuggestWitnesses: boolean;
  exportBlocked: boolean;
  exportBlockedReasonEn: string | null;
  exportBlockedReasonHi: string | null;
  hasFacts: boolean;
  correctionBanner: {
    badgeEn: string;
    badgeHi: string;
    textEn: string;
    textHi: string;
  } | null;
  nextAction: {
    overlineEn: string;
    overlineHi: string;
    textEn: string;
    textHi: string;
    officeQuestionHi: string | null;
    officeQuestionEn: string | null;
    explanationEn: string;
    explanationHi: string;
    sourceIds: string[];
    sourceLinkLabelEn: string;
    sourceLinkLabelHi: string;
  };
  pendingConfirmation: {
    id: string;
    basedOnRevision: number;
    kind: PendingProposal['kind'];
    questionEn: string;
    questionHi: string;
    summaryEn: string;
    summaryHi: string;
    alternativesPromptEn: string | null;
    alternativesPromptHi: string | null;
  } | null;
  activeConflict: SourceConflictComparison | null;
  reportedFacts: ProjectedFactRow[];
  checklist: ProjectedChecklistRow[];
  openQuestionsEn: string[];
  openQuestionsHi: string[];
  activeSourceIds: string[];
  auditHistory: AuditEvent[];
  teachBack: {
    available: boolean;
    status: TeachBackStatus;
    promptHi: string;
    promptEn: string;
    feedbackHi: string | null;
    feedbackEn: string | null;
  };
  c07AudioSummary: {
    available: boolean;
    blockedReasonEn: string | null;
    blockedReasonHi: string | null;
    neutralScriptHi: string;
    neutralScriptEn: string;
    estimatedDurationSeconds: number;
  };
  lowBandwidthMode: boolean;
  shouldOfferLowBandwidth: boolean;
  lastMaskedUtterance: string | null;
  planLabel: 'minimum' | 'supported_suggestion';
  noticeEn: string;
  noticeHi: string;
  printWarningEn: string;
  printWarningHi: string;
}

export interface ExtractedCandidate {
  field:
    | 'service_scope'
    | 'residence_duration_months'
    | 'residence_evidence'
    | 'checklist_id'
    | 'checklist_age'
    | 'checklist_status'
    | 'checklist_account'
    | 'checklist_records'
    | 'checklist_photo'
    | 'checklist_declaration'
    | 'volunteered_age_years'
    | 'volunteered_income_inr'
    | 'parallel_assistance';
  value: unknown;
  operator: 'lt' | 'eq' | 'gt' | 'approx' | 'set';
  unit: 'months' | 'years' | 'count' | 'inr' | 'boolean' | 'enum' | null;
  polarity: 'affirmative' | 'negative';
  subject: 'applicant' | 'other_person' | 'unclear';
  evidenceSpan: string;
  alternateValues?: unknown[];
}

export interface ExtractionResult {
  sanitizedText: string;
  piiDetected: boolean;
  piiCategories: string[];
  intent: Intent;
  requestedLocale?: Locale;
  candidates: ExtractedCandidate[];
  ambiguities: Array<{
    code:
      | 'DURATION_ALTERNATIVES'
      | 'MISSING_UNIT_COUNT_ONLY'
      | 'SINGLE_DOC_AGE_ONLY'
      | 'APPROX_BOUNDARY'
      | 'SEPARATED_INTERVALS'
      | 'OVERLAPPING_INTERVALS'
      | 'UNCLEAR_REFERENT'
      | 'NOISY_UNASSIGNED_NUMBER'
      | 'MULTI_SPEAKER_CONFLICT'
      | 'CLIPPED_NEGATION'
      | 'OTHER_PERSON_SUBJECT'
      | 'UNLISTED_AGE_DOC'
      | 'UNCLEAR_EVIDENCE';
    detail: string;
    optionsMonths?: number[];
  }>;
}
