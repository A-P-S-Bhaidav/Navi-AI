import type { CaseProjection, CaseState, Locale } from '@/domain/types';
import { screenAndRedactTranscript } from '@/domain/redaction';
import {
  answerGeneralQuestion,
  tryAnswerDeterministicMathOrUnit,
  type GeneralChatHistoryTurn,
} from '@/providers/generalAnswer';
import {
  buildPublicResearchPlan,
  DurablePublicResearcher,
  type DynamicResearchAnswer,
} from '@/knowledge/publicResearcher';
import type { ServerConfig } from './config';
import type { DeploymentCapabilities } from './policy';
import type { ServiceRegistry } from '@/services/registry';
import type { LoadedServiceModule } from '@/services/packLoader';
import {
  resolveAuthoritativeSessionCapabilities,
  type PreparationDraftArtifact,
} from '@/portal/agenticTools';

export type TurnDecision =
  | {
      kind: 'control';
      controlAction:
        | 'mute_voice'
        | 'stop_or_pause'
        | 'repeat_last_reply'
        | 'resume_previous_case'
        | 'switch_language'
        | 'clear_hint';
      targetLocale?: Locale;
      targetGoal?: string | null;
    }
  | {
      kind: 'general_answer';
      reason: string;
    }
  | {
      kind: 'clarify';
      topic:
        | 'name_mismatch_which_docs'
        | 'name_mismatch_which_goal'
        | 'passport_variant'
        | 'missing_referent_for_document'
        | 'father_bill_missing_goal'
        | 'missing_research_coordinate';
      questionEn: string;
      questionHi: string;
      pendingGoal?: string | null;
      mentionedDocs?: string[];
    }
  | {
      kind: 'paperwork_research';
      procedureKey: string;
      invalidatesServiceVariant?: string | null;
    }
  | {
      kind: 'case_update';
      targetServiceId: 'delhi-wcd-widow-new' | 'in-passport-adult-fresh' | 'in-pan-individual-correction' | string;
      isHypotheticalQuestion?: boolean;
      reportedDiscrepancyDocs?: string[];
    }
  | {
      kind: 'document_review';
      reason: string;
    }
  | {
      kind: 'portal_action';
      requestedAction: 'prepare_or_file' | 'check_capabilities' | 'open_portal';
    };

export interface ThreadCitationLink {
  id: string;
  label: string;
  issuer: string;
  section: string;
  url: string | null;
  checkedDate: string;
  excerpt: string;
}

export interface ThreadChatMessage {
  id: string;
  role: 'user' | 'assistant';
  revision: number;
  responseId?: string;
  inputMethod?: 'typed' | 'voice';
  piiProtected?: boolean;
  textEn: string;
  textHi: string;
  conciseSpeechEn?: string;
  conciseSpeechHi?: string;
  detailSpeechEn?: string | null;
  detailSpeechHi?: string | null;
  decisionKind?: TurnDecision['kind'];
  helpControl?: import('./filingHelp').GuideControl;
  citations?: ThreadCitationLink[];
  whySummaryEn?: string | null;
  whySummaryHi?: string | null;
  hasChecklist?: boolean;
  canResumeGoalLabelEn?: string | null;
  canResumeGoalLabelHi?: string | null;
  officialPortalUrl?: string | null;
  isSimulatedProvider?: boolean;
  createdAtMs: number;
}

export interface ScopedDocumentMention {
  docType: string;
  owner: 'applicant' | 'father' | 'mother' | 'spouse' | 'other' | 'unclear';
  status: 'asserted' | 'negated' | 'hypothetical';
  spellingNote?: 'correct' | 'mismatched' | 'unknown';
  updatedAtRevision: number;
}

export interface ActiveGuideState {
  guideKey: 'pan' | 'aadhaar';
  stepIndex: number;
  totalSteps: number;
  closed: boolean;
  taskRevision: number;
  updatedAtMs: number;
}

export interface LivePortalSyncState {
  connected: boolean;
  nonce: string | null;
  pairedTabId: number | null;
  tabOrigin: string | null;
  originMatches: boolean;
  formVersion: string | null;
  formVersionMatches: boolean;
  screenId: 'signin' | 'step_1' | 'step_2' | 'practice_receipt' | 'unrecognized' | null;
  observedStepIndex: number | null;
  pausedReason: 'signin' | 'otp_or_token' | 'declaration' | 'payment' | 'captcha' | 'origin_or_version_mismatch' | null;
  publicErrorCode: 'branch_required' | null;
  dirtyFieldKeys: string[];
  hasApprovedFieldPreview: boolean;
  nextInstructionEn: string | null;
  nextInstructionHi: string | null;
  updatedAtMs: number;
}

export interface ConversationThreadState {
  messages: ThreadChatMessage[];
  /** Currently active built-in or researched goal, or null when in plain general chat */
  activeGoal:
    | null
    | {
        type: 'pack' | 'research';
        id: string;
        labelEn: string;
        labelHi: string;
        variant?: string | null;
      };
  /** Stack of paused goals so topic changes never lose case progress */
  pausedGoals: Array<{
    type: 'pack' | 'research';
    id: string;
    labelEn: string;
    labelHi: string;
    variant?: string | null;
    savedProjection?: CaseProjection;
  }>;
  pendingClarification:
    | null
    | {
        topic:
          | 'name_mismatch_which_docs'
          | 'name_mismatch_which_goal'
          | 'passport_variant'
          | 'missing_referent_for_document'
          | 'father_bill_missing_goal'
          | 'missing_research_coordinate';
        pendingGoal?: string | null;
        mentionedDocs?: string[];
        knownJurisdiction?: string | null;
      };
  scopedFacts: Record<string, ScopedDocumentMention>;
  voiceMutedByCommand: boolean;
  /** Monotonic task/draft/fact revision (unaffected by language switches, capability checks, or unrelated general questions) */
  taskRevision?: number;
  /** Respects "Only explain this. Don't touch anything." across all turns until explicitly unlocked */
  guidanceOnlyLock?: boolean;
  /** Persistent task-scoped guide state surviving follow-ups, language switches, and pop-outs */
  activeGuide?: ActiveGuideState | null;
  /** Real task-scoped reviewable preparation draft artifact (never claimed ready before created) */
  activeDraft?: PreparationDraftArtifact | null;
  /** Live paired portal tab observation state in controlled environments */
  livePortalState?: LivePortalSyncState | null;
  /** Override projection when last turn was general chat, clarification, or dynamic research */
  overrideProjection: CaseProjection | null;
}

export function createInitialConversationThread(): ConversationThreadState {
  return {
    messages: [],
    activeGoal: null,
    pausedGoals: [],
    pendingClarification: null,
    scopedFacts: {},
    voiceMutedByCommand: false,
    taskRevision: 1,
    guidanceOnlyLock: false,
    activeGuide: null,
    activeDraft: null,
    livePortalState: null,
    overrideProjection: null,
  };
}

export function buildEmptyGeneralWelcomeProjection(
  baseState: CaseState,
  isSimulatedProvider: boolean,
): CaseProjection {
  return {
    packId: 'general-assistant',
    packVersion: 'rev3.general',
    mode: baseState.mode,
    isSimulatedProvider,
    serviceTitleEn: 'Navi AI',
    serviceTitleHi: 'Navi AI',
    officeNameEn: '',
    officeNameHi: '',
    locale: baseState.locale,
    phase: 'idle',
    revision: baseState.revision,
    responseId: baseState.responseId,
    residenceAction: 'GENERAL_IDLE',
    currentOutput: 'incomplete',
    overlineEn: 'NAVI AI',
    overlineHi: 'NAVI AI',
    headlineEn: 'What can I help you with?',
    headlineHi: 'मैं आपकी क्या मदद करूँ?',
    subtextEn: 'Ask any question, check official paperwork rules, or review your documents.',
    subtextHi: 'कोई भी सवाल पूछें, सरकारी दस्तावेज़ों के नियम जानें, या अपने कागज़ जांचें।',
    spokenReplyEn: 'What can I help you with?',
    spokenReplyHi: 'मैं आपकी क्या मदद करूँ?',
    conciseSpokenReplyEn: 'What can I help you with?',
    conciseSpokenReplyHi: 'मैं आपकी क्या मदद करूँ?',
    maySuggestWitnesses: false,
    exportBlocked: true,
    exportBlockedReasonEn: 'Start an application checklist first to export a preparation file.',
    exportBlockedReasonHi: 'तैयारी फ़ाइल डाउनलोड करने के लिए पहले किसी आवेदन की जाँच शुरू करें।',
    hasFacts: false,
    correctionBanner: null,
    nextAction: {
      overlineEn: 'READY',
      overlineHi: 'तैयार',
      textEn: 'Type or speak a question below.',
      textHi: 'नीचे टाइप करें या बोलकर पूछें।',
      officeQuestionEn: null,
      officeQuestionHi: null,
      explanationEn: '',
      explanationHi: '',
      sourceIds: [],
      sourceLinkLabelEn: '',
      sourceLinkLabelHi: '',
    },
    pendingConfirmation: null,
    activeConflict: null,
    reportedFacts: [],
    checklist: [],
    openQuestionsEn: [],
    openQuestionsHi: [],
    activeSourceIds: [],
    auditHistory: [],
    teachBack: {
      available: false,
      status: 'idle',
      promptEn: '',
      promptHi: '',
      feedbackEn: null,
      feedbackHi: null,
    },
    c07AudioSummary: {
      available: false,
      blockedReasonEn: 'No active checklist yet.',
      blockedReasonHi: 'अभी कोई सक्रिय सूची नहीं है।',
      neutralScriptEn: '',
      neutralScriptHi: '',
      estimatedDurationSeconds: 0,
    },
    lowBandwidthMode: baseState.lowBandwidthMode,
    shouldOfferLowBandwidth: false,
    lastMaskedUtterance: null,
    planLabel: 'minimum',
    noticeEn: 'Personal identifiers are automatically hidden before processing.',
    noticeHi: 'व्यक्तिगत पहचान संख्याएँ प्रोसेसिंग से पहले स्वतः छिपा दी जाती हैं।',
    printWarningEn: 'Preparation summary only — not an official government receipt.',
    printWarningHi: 'केवल तैयारी सारांश — आधिकारिक सरकारी रसीद नहीं।',
  };
}

function extractDocumentTypesMentioned(text: string): string[] {
  const docs = new Set<string>();
  const checks: Array<[string, RegExp]> = [
    ['pan_card', /(?<![\p{L}\p{N}\p{M}])(pan(?:\s+card)?|पैन(?:\s+कार्ड)?)(?![\p{L}\p{N}\p{M}])/iu],
    ['aadhaar_card', /(?<![\p{L}\p{N}\p{M}])(aadhaar|aadhar|आधार)(?![\p{L}\p{N}\p{M}])/iu],
    ['passport', /(?<![\p{L}\p{N}\p{M}])(passport|पासपोर्ट)(?![\p{L}\p{N}\p{M}])/iu],
    ['school_certificate', /(?<![\p{L}\p{N}\p{M}])(school\s+(?:certificate|paper|leaving|document)|matriculation|10th|class\s*10|marksheet|mark\s+sheet|स्कूल|मैट्रिक|दसवीं|मार्कशीट)(?![\p{L}\p{N}\p{M}])/iu],
    ['birth_certificate', /(?<![\p{L}\p{N}\p{M}])(birth\s+certificate|जन्म\s+प्रमाणपत्र)(?![\p{L}\p{N}\p{M}])/iu],
    ['electricity_bill', /(?<![\p{L}\p{N}\p{M}])(electricity\s+bill|utility\s+bill|power\s+bill|bijli\s+(?:ka\s+)?bill|बिजली\s+(?:का\s+)?बिल)(?![\p{L}\p{N}\p{M}])/iu],
    ['bank_statement', /(?<![\p{L}\p{N}\p{M}])(bank\s+(?:statement|passbook)|बैंक\s+(?:स्टेटमेंट|पासबुक))(?![\p{L}\p{N}\p{M}])/iu],
    ['driving_licence', /(?<![\p{L}\p{N}\p{M}])(driving\s+licen[cs]e|ड्राइविंग\s+लाइसेंस)(?![\p{L}\p{N}\p{M}])/iu],
    ['voter_id', /(?<![\p{L}\p{N}\p{M}])(voter\s+id|epic|वोटर\s+आईडी)(?![\p{L}\p{N}\p{M}])/iu],
    ['rent_agreement', /(?<![\p{L}\p{N}\p{M}])(rent\s+agreement|lease|किरायानामा)(?![\p{L}\p{N}\p{M}])/iu],
  ];
  for (const [kind, rx] of checks) {
    if (rx.test(text)) docs.add(kind);
  }
  return [...docs];
}

function humanDocLabel(docKind: string, locale: Locale): string {
  const map: Record<string, [string, string]> = {
    pan_card: ['PAN card', 'पैन कार्ड'],
    aadhaar_card: ['Aadhaar card', 'आधार कार्ड'],
    passport: ['Passport', 'पासपोर्ट'],
    school_certificate: ['School certificate / marksheet', 'स्कूल प्रमाणपत्र / मार्कशीट'],
    birth_certificate: ['Birth certificate', 'जन्म प्रमाणपत्र'],
    electricity_bill: ['Electricity bill', 'बिजली बिल'],
    bank_statement: ['Bank statement / passbook', 'बैंक स्टेटमेंट / पासबुक'],
    driving_licence: ['Driving licence', 'ड्राइविंग लाइसेंस'],
    voter_id: ['Voter ID', 'वोटर आईडी'],
    rent_agreement: ['Rent agreement', 'किरायानामा'],
  };
  const entry = map[docKind];
  if (!entry) return docKind.replace(/_/g, ' ');
  return locale === 'hi' ? entry[1] : entry[0];
}

/**
 * Distinguishes explicit application goal ("I need a passport", "apply for widow pension", "correct my PAN")
 * from documents mentioned merely as evidence ("I have PAN and school certificate. I need a passport.").
 */
function detectExplicitApplicationGoal(intentText: string): {
  goalId:
    | null
    | 'in-passport-adult-fresh'
    | 'passport_unspecified'
    | 'passport_reissue'
    | 'in-pan-individual-correction'
    | 'delhi-wcd-widow-new'
    | 'river-library-membership';
  isReissueCorrection: boolean;
} {
  const lower = intentText.toLowerCase();

  // Explicit interruption/correction to passport reissue ("Wait, I meant a reissue")
  if (
    /(?<![\p{L}\p{N}\p{M}])(meant\s+a?\s*re-?issue|actually\s+a?\s*re-?issue|passport\s+re-?issue|renew\s+(?:my\s+)?passport|expired\s+passport|पासपोर्ट\s+री-?इश्यू|पासपोर्ट\s+रिन्यू)(?![\p{L}\p{N}\p{M}])/iu.test(
      intentText,
    )
  ) {
    return { goalId: 'passport_reissue', isReissueCorrection: true };
  }

  // Explicit widow pension goal
  if (/(?<![\p{L}\p{N}\p{M}])(widow\s+pension|vidhwa\s+pension|women\s+in\s+distress|विधवा\s+पेंशन|दिल्ली\s+विधवा\s+पेंशन)(?![\p{L}\p{N}\p{M}])/iu.test(intentText)) {
    return { goalId: 'delhi-wcd-widow-new', isReissueCorrection: false };
  }

  // Explicit River Library practice goal
  if (/(?<![\p{L}\p{N}\p{M}])(river\s+library|library\s+membership\s+card|रिवर\s+लाइब्रेरी)(?![\p{L}\p{N}\p{M}])/iu.test(intentText)) {
    return { goalId: 'river-library-membership', isReissueCorrection: false };
  }

  // Explicit PAN correction goal ("correct my PAN", "fix PAN spelling", "PAN correction", "update name on PAN")
  if (
    /\b(?:correct|fix|change|update)\s+(?:my\s+|the\s+)?(?:name\s+on\s+(?:my\s+)?)?pan\b|\bpan\s+(?:data\s+)?(?:correction|update|name\s+change)\b|(?<![\p{L}\p{N}\p{M}])पैन\s+(?:कार्ड\s+)?(?:में\s+)?सुधार(?![\p{L}\p{N}\p{M}])/iu.test(
      intentText,
    )
  ) {
    return { goalId: 'in-pan-individual-correction', isReissueCorrection: false };
  }

  // Explicit Passport goal ("need a passport", "apply for a passport", "want a fresh passport", "for my passport", "submit my passport form")
  if (
    /\b(?:need|want|apply(?:ing)?\s+for|get(?:ting)?|for\s+my|make|banwana|file|submit)\s+(?:a\s+|an\s+|my\s+)?(?:fresh\s+|new\s+|first\s+)?passport(?:\s+(?:form|application))?\b|\b(?:fresh|first|new)\s+passport\b|(?<![\p{L}\p{N}\p{M}])पासपोर्ट\s+(?:बनवाना|चाहिए|के\s+लिए|आवेदन|फ़ॉर्म)(?![\p{L}\p{N}\p{M}])/iu.test(
      intentText,
    )
  ) {
    if (/(?<![\p{L}\p{N}\p{M}])(fresh|first|new|नया|पहला)(?![\p{L}\p{N}\p{M}])/iu.test(lower)) {
      return { goalId: 'in-passport-adult-fresh', isReissueCorrection: false };
    }
    return { goalId: 'passport_unspecified', isReissueCorrection: false };
  }

  return { goalId: null, isReissueCorrection: false };
}

export function isImmediateVoiceMuteCommand(intentText: string): boolean {
  return /(?<![\p{L}\p{N}\p{M}])(shared\s+phone|don'?t\s+read\s+(?:it\s+)?out|do\s+not\s+read\s+aloud|mute\s+voice|quiet\s+mode|stop\s+speaking|turn\s+off\s+voice|आवाज़\s+बंद|बोलो\s+मत|मत\s+पढ़ो)(?![\p{L}\p{N}\p{M}])/iu.test(
    intentText,
  );
}

/**
 * Classifies a general-mode turn into the 7-way discriminated union (NAVI-REPAIR.md Section 7).
 */
export function classifyGeneralModeTurn(params: {
  intentText: string;
  thread: ConversationThreadState;
  capabilities: DeploymentCapabilities;
}): TurnDecision {
  const text = params.intentText.trim();
  const lower = text.toLowerCase();
  const { thread } = params;

  // 1. Immediate voice mute / privacy control & short voice interruptions ("Stop", "Read that again")
  if (isImmediateVoiceMuteCommand(text)) {
    return { kind: 'control', controlAction: 'mute_voice' };
  }
  if (/^(?:stop(?:\s+(?:it|that|now|speaking|talking))?|रोकें|रुकें|बस\s+करो)$/iu.test(text)) {
    return { kind: 'control', controlAction: 'stop_or_pause' };
  }
  if (
    /^(?:read\s+(?:that|it)\s+again|repeat\s+(?:that|it|the\s+last\s+(?:step|reply|answer))|say\s+(?:that|it)\s+again|फिर\s+से\s+(?:पढ़ो|सुनाओ|बोलो)|दोबारा\s+(?:सुनाओ|पढ़ो))$/iu.test(
      text,
    )
  ) {
    return { kind: 'control', controlAction: 'repeat_last_reply' };
  }

  // 2. Resume paused / previous case ("Continue my previous case", "Now continue with my passport", "Back to passport")
  if (
    /(?<![\p{L}\p{N}\p{M}])(continue\s+(?:with\s+)?(?:my\s+)?(?:previous\s+case|passport|pan|pension|application|earlier\s+case)|back\s+to\s+(?:my\s+)?(?:passport|pan|pension|case)|resume\s+(?:my\s+)?(?:previous\s+|earlier\s+)?(?:case|passport|application)|पुराना\s+केस\s+जारी|पासपोर्ट\s+पर\s+वापस)(?![\p{L}\p{N}\p{M}])/iu.test(
      text,
    )
  ) {
    const wantsPassport = /(?<![\p{L}\p{N}\p{M}])(passport|पासपोर्ट)(?![\p{L}\p{N}\p{M}])/iu.test(text);
    const wantsPan = /(?<![\p{L}\p{N}\p{M}])(pan|पैन)(?![\p{L}\p{N}\p{M}])/iu.test(text);
    return {
      kind: 'control',
      controlAction: 'resume_previous_case',
      targetGoal: wantsPassport ? 'passport' : wantsPan ? 'in-pan-individual-correction' : null,
    };
  }

  // 3. Portal / filing request ("Can you file this?", "Submit it for me", "Open official portal")
  if (
    /(?<![\p{L}\p{N}\p{M}])(can\s+you\s+(?:file|submit)\s+(?:this|it)|submit\s+(?:it|this)\s+for\s+me|file\s+(?:this|my)\s+application|fill\s+the\s+portal|आवेदन\s+जमा\s+कर\s+देंगे|फॉर्म\s+सबमिट\s+करें)(?![\p{L}\p{N}\p{M}])/iu.test(
      text,
    )
  ) {
    return { kind: 'portal_action', requestedAction: 'prepare_or_file' };
  }

  // 4. Jurisdiction invalidation ("This is not for Delhi. It is Jaipur.")
  if (
    (/\bnot\s+for\s+delhi\b.*\b([a-z]{3,})\b/i.test(text) || /(?<![\p{L}\p{N}\p{M}])यह\s+दिल्ली\s+के\s+लिए\s+नहीं(?![\p{L}\p{N}\p{M}])/u.test(text)) &&
    (thread.activeGoal?.id === 'delhi-wcd-widow-new' || /\bjaipur|rajasthan|pune|maharashtra|karnataka\b/i.test(text))
  ) {
    return {
      kind: 'paperwork_research',
      procedureKey: 'regional_pension_or_scheme_lookup',
      invalidatesServiceVariant: 'delhi-wcd-widow-new',
    };
  }

  // 4.5. Father's / parent's utility bill address proof question without active goal
  if (
    /(?<![\p{L}\p{N}\p{M}])(father['’]?s?|mother['’]?s?|parent['’]?s?|papa\s+ke\s+naam|mummy\s+ke\s+naam|पिता\s+के\s+नाम|पापा\s+के\s+नाम|माता\s+के\s+नाम)(?![\p{L}\p{N}\p{M}])/iu.test(
      text,
    ) &&
    /(?<![\p{L}\p{N}\p{M}])(bill|bijli|electricity|address\s+proof|पता|निवास|बिल)(?![\p{L}\p{N}\p{M}])/iu.test(text) &&
    !detectExplicitApplicationGoal(text).goalId &&
    (!thread.activeGoal || thread.activeGoal.type !== 'pack')
  ) {
    return {
      kind: 'clarify',
      topic: 'father_bill_missing_goal',
      mentionedDocs: ['electricity_bill'],
      questionEn:
        'Because the electricity bill is in your father’s name rather than your own, whether it counts as your address proof depends on the specific application and whether relationship/co-residence proof is permitted. Which application are you preparing (for example, Passport, Aadhaar update, or a state scheme)?',
      questionHi:
        'चूँकि बिजली का बिल आपके पिता के नाम पर है, यह आपके पते के प्रमाण के रूप में मान्य होगा या नहीं, यह संबंधित आवेदन के नियमों और संबंध-प्रमाण की शर्त पर निर्भर करता है। आप किस सेवा के लिए आवेदन कर रहे हैं (जैसे पासपोर्ट, आधार अपडेट, या कोई राज्य योजना)?',
    };
  }

  // 5. Explicit arithmetic / unit conversion -> deterministic general_answer immediately
  if (tryAnswerDeterministicMathOrUnit(text) !== null) {
    return { kind: 'general_answer', reason: 'deterministic_math_or_unit' };
  }

  // 6. Pause + general question ("Pause this. What does DPI mean?") or pure general chat / explanations / email drafting / follow-up translation
  const startsWithPause = /^pause\s+this[.!,]?\s*/i.test(text);
  const strippedPause = text.replace(/^pause\s+this[.!,]?\s*/i, '').trim();
  if (
    startsWithPause ||
    /\b(explain\s+|photosynthesis|compress\s+a?\s*pdf|what\s+does\s+[a-z]{2,6}\s+(?:mean|stand\s+for)|induction\s+stove|draft\s+(?:a\s+)?(?:polite\s+|formal\s+)?(?:email|letter|message)|write\s+(?:a\s+)?(?:polite\s+)?email|now\s+in\s+(?:hindi|english)|in\s+(?:two|2|three|3)\s+lines)\b/iu.test(
      strippedPause,
    )
  ) {
    return { kind: 'general_answer', reason: 'open_general_question' };
  }

  // 7. Check pending clarification state before free-form classification!
  if (thread.pendingClarification) {
    const pc = thread.pendingClarification;
    const docs = extractDocumentTypesMentioned(text);
    const goalInfo = detectExplicitApplicationGoal(text);

    if (pc.topic === 'name_mismatch_which_docs') {
      if (goalInfo.goalId === 'in-passport-adult-fresh') {
        return {
          kind: 'case_update',
          targetServiceId: 'in-passport-adult-fresh',
          reportedDiscrepancyDocs: docs,
        };
      }
      if (goalInfo.goalId === 'passport_unspecified') {
        return {
          kind: 'clarify',
          topic: 'passport_variant',
          pendingGoal: 'passport',
          mentionedDocs: docs,
          questionEn: 'Is this your first passport or a reissue?',
          questionHi: 'क्या यह आपका पहला (नया) पासपोर्ट है या री-इश्यू (नवीनीकरण)?',
        };
      }
      if (goalInfo.goalId === 'passport_reissue') {
        return { kind: 'paperwork_research', procedureKey: 'passport_reissue_india' };
      }
      if (goalInfo.goalId === 'in-pan-individual-correction') {
        return {
          kind: 'case_update',
          targetServiceId: 'in-pan-individual-correction',
          reportedDiscrepancyDocs: docs,
        };
      }
      if (docs.length >= 2) {
        const d1 = humanDocLabel(docs[0]!, 'en');
        const d2 = humanDocLabel(docs[1]!, 'en');
        const d1Hi = humanDocLabel(docs[0]!, 'hi');
        const d2Hi = humanDocLabel(docs[1]!, 'hi');
        return {
          kind: 'clarify',
          topic: 'name_mismatch_which_goal',
          mentionedDocs: docs,
          questionEn: `You mentioned ${d1} and ${d2}. Which document carries the correct spelling, and what application or correction are you preparing for?`,
          questionHi: `आपने ${d1Hi} और ${d2Hi} बताए हैं। इनमें से किस कागज़ पर सही नाम लिखा है, और आप किस आवेदन या सुधार की तैयारी कर रहे हैं?`,
        };
      }
    }

    if (pc.topic === 'passport_variant') {
      if (/(?<![\p{L}\p{N}\p{M}])(first|fresh|new|नया|पहला|पहली\s+बार)(?![\p{L}\p{N}\p{M}])/iu.test(text) && !/\b(re-?issue|renew)\b/i.test(text)) {
        return {
          kind: 'case_update',
          targetServiceId: 'in-passport-adult-fresh',
          reportedDiscrepancyDocs: pc.mentionedDocs,
        };
      }
      if (/(?<![\p{L}\p{N}\p{M}])(re-?issue|renew|expired|lost|damaged|री-?इश्यू|रिन्यू|पुराना)(?![\p{L}\p{N}\p{M}])/iu.test(text)) {
        return {
          kind: 'paperwork_research',
          procedureKey: 'passport_reissue_india',
          invalidatesServiceVariant: 'in-passport-adult-fresh',
        };
      }
    }

    if (pc.topic === 'missing_research_coordinate') {
      const plan = buildPublicResearchPlan(text, {
        knownJurisdiction: pc.knownJurisdiction ?? undefined,
      });
      if (plan.missingCoordinate) {
        return {
          kind: 'clarify',
          topic: 'missing_research_coordinate',
          pendingGoal: plan.procedureKey,
          questionEn: plan.missingCoordinate.questionEn,
          questionHi: plan.missingCoordinate.questionHi,
        };
      }
      return {
        kind: 'paperwork_research',
        procedureKey:
          plan.procedureKey !== 'public_procedure' && plan.procedureKey !== pc.pendingGoal
            ? plan.procedureKey
            : pc.pendingGoal || plan.procedureKey,
      };
    }
  }

  // 8. Check explicit goal interruption (e.g. Step 5: "Wait, I meant a reissue.")
  const explicitGoal = detectExplicitApplicationGoal(text);
  if (explicitGoal.isReissueCorrection || explicitGoal.goalId === 'passport_reissue') {
    return {
      kind: 'paperwork_research',
      procedureKey: 'passport_reissue_india',
      invalidatesServiceVariant:
        thread.activeGoal?.id === 'in-passport-adult-fresh' ? 'in-passport-adult-fresh' : null,
    };
  }

  // 9. Name mismatch description without documents named yet ("My name is different on two papers", "मेरा नाम अलग है")
  const isNameMismatchStatement =
    /(?<![\p{L}\p{N}\p{M}])(name\s+is\s+(?:slightly\s+|completely\s+)?(?:different|not\s+the\s+same|spelled\s+wrong|misspelled|wrong|missing)|spellings?\s+differ|नाम\s+अलग(?:-अलग)?\s+है|नाम\s+गलत\s+(?:छपा|लिखा)|naam\s+alag\s+hai)(?![\p{L}\p{N}\p{M}])/iu.test(
      text,
    );
  const mentionedDocs = extractDocumentTypesMentioned(text);
  if (isNameMismatchStatement && mentionedDocs.length < 2 && !explicitGoal.goalId) {
    return {
      kind: 'clarify',
      topic: 'name_mismatch_which_docs',
      mentionedDocs,
      questionEn:
        mentionedDocs.length === 1
          ? `Which other document has a different name spelling from your ${humanDocLabel(mentionedDocs[0]!, 'en')}? (No need to share your actual name.)`
          : 'Which two documents show different names? (You do not need to share your actual name.)',
      questionHi:
        mentionedDocs.length === 1
          ? `${humanDocLabel(mentionedDocs[0]!, 'hi')} के अलावा किस दूसरे दस्तावेज़ में नाम अलग है? (अपना वास्तविक नाम बताने की आवश्यकता नहीं है।)`
          : 'किन दो दस्तावेज़ों में नाम अलग-अलग लिखा है? (अपना वास्तविक नाम साझा करने की आवश्यकता नहीं है।)',
    };
  }

  // 10. Father's / parent's utility bill address proof question without active goal ("Mere papa ke naam par bijli ka bill hai. Kya mera address proof banega?")
  if (
    /(?<![\p{L}\p{N}\p{M}])(father['’]?s?|mother['’]?s?|parent['’]?s?|papa\s+ke\s+naam|mummy\s+ke\s+naam|पिता\s+के\s+नाम|पापा\s+के\s+नाम|माता\s+के\s+नाम)(?![\p{L}\p{N}\p{M}])/iu.test(
      text,
    ) &&
    /(?<![\p{L}\p{N}\p{M}])(bill|bijli|electricity|address\s+proof|पता|निवास|बिल)(?![\p{L}\p{N}\p{M}])/iu.test(text) &&
    !explicitGoal.goalId &&
    (!thread.activeGoal || thread.activeGoal.type !== 'pack')
  ) {
    return {
      kind: 'clarify',
      topic: 'father_bill_missing_goal',
      mentionedDocs: ['electricity_bill'],
      questionEn:
        'Because the electricity bill is in your father’s name rather than your own, whether it counts as your address proof depends on the specific application and whether relationship/co-residence proof is permitted. Which application are you preparing (for example, Passport, Aadhaar update, or a state scheme)?',
      questionHi:
        'चूँकि बिजली का बिल आपके पिता के नाम पर है, यह आपके पते के प्रमाण के रूप में मान्य होगा या नहीं, यह संबंधित आवेदन के नियमों और संबंध-प्रमाण की शर्त पर निर्भर करता है। आप किस सेवा के लिए आवेदन कर रहे हैं (जैसे पासपोर्ट, आधार अपडेट, या कोई राज्य योजना)?',
    };
  }

  // 11. Ambiguous pronoun referent ("I have Aadhaar. Can I get it?") with no active goal
  if (
    !explicitGoal.goalId &&
    !thread.activeGoal &&
    (/\bcan\s+i\s+(?:get|apply\s+for|obtain)\s+it\b/i.test(text) || /(?<![\p{L}\p{N}\p{M}])क्या\s+मुझे\s+यह\s+मिल\s+सकता\s+है(?![\p{L}\p{N}\p{M}])/u.test(text))
  ) {
    return {
      kind: 'clarify',
      topic: 'missing_referent_for_document',
      mentionedDocs,
      questionEn:
        mentionedDocs.length > 0
          ? `You mentioned having ${humanDocLabel(mentionedDocs[0]!, 'en')}. Which application or document are you trying to apply for?`
          : 'Which application or document are you trying to apply for?',
      questionHi:
        mentionedDocs.length > 0
          ? `आपने ${humanDocLabel(mentionedDocs[0]!, 'hi')} बताया है। आप किस सेवा या दस्तावेज़ के लिए आवेदन करना चाहते हैं?`
          : 'आप किस सेवा या दस्तावेज़ के लिए आवेदन करना चाहते हैं?',
    };
  }

  // 12. Explicit built-in goals
  if (explicitGoal.goalId === 'passport_unspecified') {
    return {
      kind: 'clarify',
      topic: 'passport_variant',
      pendingGoal: 'passport',
      mentionedDocs,
      questionEn: 'Is this your first passport or a reissue?',
      questionHi: 'क्या यह आपका पहला (नया) पासपोर्ट है या री-इश्यू (नवीनीकरण)?',
    };
  }
  if (
    explicitGoal.goalId === 'in-passport-adult-fresh' ||
    explicitGoal.goalId === 'in-pan-individual-correction' ||
    explicitGoal.goalId === 'delhi-wcd-widow-new' ||
    (explicitGoal.goalId === 'river-library-membership' && params.capabilities.allowSyntheticFictionalPacks)
  ) {
    return {
      kind: 'case_update',
      targetServiceId: explicitGoal.goalId,
      reportedDiscrepancyDocs: mentionedDocs,
    };
  }

  // 13. Hypothetical document question ("Would one help if I did?", "If I had a bank statement...")
  if (/(?<![\p{L}\p{N}\p{M}])(would\s+(?:one|it|that)\s+help\s+if\s+i\s+did|if\s+i\s+had\s+a|मान\s+लीजिए\s+अगर\s+मेरे\s+पास)(?![\p{L}\p{N}\p{M}])/iu.test(text)) {
    if (thread.activeGoal?.type === 'pack') {
      return {
        kind: 'case_update',
        targetServiceId: thread.activeGoal.id,
        isHypotheticalQuestion: true,
      };
    }
    return { kind: 'general_answer', reason: 'hypothetical_without_active_pack' };
  }

  // 14. Unfamiliar public paperwork / regional scheme / official process research!
  const looksLikePaperworkResearch =
    /(?<![\p{L}\p{N}\p{M}])(renew|licence|license|register\s+a?\s*birth|birth\s+registration|transcript|rti|right\s+to\s+information|british\s+passport|uk\s+passport|gov\.uk|employer['’]?s?\s+travel|reimbursement|certificate|municipal|replacement\s+library\s+card|library\s+card|fee|cost\s+today|new\s+pan|first(?:-|\s+)time\s+pan|form\s*49a|link(?:ing)?\s+pan|pan[- ]aadhaar\s+link|update\s+(?:my\s+)?aadhaar\s+address|aadhaar\s+address|पंजीकरण|लाइसेंस|ट्रांसक्रिप्ट|आरटीआई|नया\s+पैन)(?![\p{L}\p{N}\p{M}])/iu.test(
      text,
    );

  if (looksLikePaperworkResearch) {
    const namesDifferentService =
      /\b(driving\s+licen[cs]e|karnataka|birth|pune|jaipur|university\s+transcript|rti|uk\s+passport|british\s+passport|employer['’]?s?\s+travel|library\s+card|new\s+pan|form\s*49a|link(?:ing)?\s+pan|aadhaar\s+address)\b/iu.test(
        text,
      );
    if (!thread.activeGoal || thread.activeGoal.type === 'research' || namesDifferentService) {
      const plan = buildPublicResearchPlan(text);
      if (plan.missingCoordinate) {
        return {
          kind: 'clarify',
          topic: 'missing_research_coordinate',
          pendingGoal: plan.procedureKey,
          questionEn: plan.missingCoordinate.questionEn,
          questionHi: plan.missingCoordinate.questionHi,
        };
      }
      return {
        kind: 'paperwork_research',
        procedureKey: plan.procedureKey,
      };
    }
  }

  // 15. If there is an active built-in pack goal and user is supplying/negating facts or answering a pending confirmation
  if (thread.activeGoal?.type === 'pack') {
    return {
      kind: 'case_update',
      targetServiceId: thread.activeGoal.id,
    };
  }

  // 16. Standalone negative document statement with no active pack ("I don't have a bank statement.")
  if (/(?<![\p{L}\p{N}\p{M}])(i\s+don'?t\s+have|i\s+do\s+not\s+have|मेरे\s+पास\s+.*\s+नहीं\s+है)(?![\p{L}\p{N}\p{M}])/iu.test(text) && mentionedDocs.length > 0) {
    return {
      kind: 'clarify',
      topic: 'missing_referent_for_document',
      mentionedDocs,
      questionEn: `Noted that you do not have a ${humanDocLabel(mentionedDocs[0]!, 'en')}. Which application are you preparing so I can check valid alternatives?`,
      questionHi: `नोट किया गया कि आपके पास ${humanDocLabel(mentionedDocs[0]!, 'hi')} नहीं है। आप किस आवेदन की तैयारी कर रहे हैं ताकि मैं मान्य विकल्प देख सकूँ?`,
    };
  }

  // 17. Default in general mode: answer as an open general question (NEVER silently fall into Delhi Widow Pension!)
  return { kind: 'general_answer', reason: 'default_general_conversation' };
}

/**
 * Projects a general answer, clarification, or dynamic official research result into a clean CaseProjection
 * so every existing route (/api/v1/turn, /api/v1/voice, /api/v1/session, /api/v1/case) shares one envelope!
 */
export function buildNonPackProjection(params: {
  baseState: CaseState;
  revision: number;
  responseId: string;
  locale: Locale;
  isSimulatedProvider: boolean;
  overlineEn: string;
  overlineHi: string;
  headlineEn: string;
  headlineHi: string;
  subtextEn: string;
  subtextHi: string;
  conciseSpeechEn: string;
  conciseSpeechHi: string;
  detailSpeechEn?: string;
  detailSpeechHi?: string;
  nextStepEn?: string;
  nextStepHi?: string;
  officeQuestionEn?: string | null;
  officeQuestionHi?: string | null;
  maskedUtterance: string;
  researchAnswer?: DynamicResearchAnswer;
  correctionBanner?: CaseProjection['correctionBanner'];
}): CaseProjection {
  const base = buildEmptyGeneralWelcomeProjection(params.baseState, params.isSimulatedProvider);
  return {
    ...base,
    packId: params.researchAnswer ? `research:${params.researchAnswer.procedureKey}` : 'general-assistant',
    packVersion: params.researchAnswer ? 'dynamic.public.v3' : 'rev3.general',
    locale: params.locale,
    phase: 'clarifying',
    revision: params.revision,
    responseId: params.responseId,
    residenceAction: params.researchAnswer ? 'DYNAMIC_PUBLIC_RESEARCH' : 'GENERAL_CONVERSATION',
    overlineEn: params.overlineEn,
    overlineHi: params.overlineHi,
    headlineEn: params.headlineEn,
    headlineHi: params.headlineHi,
    subtextEn: params.subtextEn,
    subtextHi: params.subtextHi,
    spokenReplyEn: params.detailSpeechEn ?? params.subtextEn,
    spokenReplyHi: params.detailSpeechHi ?? params.subtextHi,
    conciseSpokenReplyEn: params.conciseSpeechEn,
    conciseSpokenReplyHi: params.conciseSpeechHi,
    correctionBanner: params.correctionBanner ?? null,
    nextAction: {
      overlineEn: params.officeQuestionEn ? 'ASK THE ISSUING OFFICE' : 'NEXT STEP',
      overlineHi: params.officeQuestionHi ? 'संबंधित कार्यालय से पूछें' : 'अगला कदम',
      textEn: params.nextStepEn ?? 'Ask a follow-up question or continue an application.',
      textHi: params.nextStepHi ?? 'अगला सवाल पूछें या किसी आवेदन की तैयारी जारी रखें।',
      officeQuestionEn: params.officeQuestionEn ?? null,
      officeQuestionHi: params.officeQuestionHi ?? null,
      explanationEn: '',
      explanationHi: '',
      sourceIds: params.researchAnswer?.passages.map((p) => p.passageCode) ?? [],
      sourceLinkLabelEn: params.researchAnswer?.passages[0]?.authorityNameEn ?? '',
      sourceLinkLabelHi: params.researchAnswer?.passages[0]?.authorityNameHi ?? '',
    },
    activeSourceIds: params.researchAnswer?.passages.map((p) => p.passageCode) ?? [],
    lastMaskedUtterance: params.maskedUtterance,
  };
}

/**
 * Shared singleton helper for creating a configured DurablePublicResearcher.
 */
export function createServerPublicResearcher(
  config: ServerConfig,
  capabilities: DeploymentCapabilities,
  registry?: ServiceRegistry | null,
  packModule?: LoadedServiceModule,
): DurablePublicResearcher {
  void registry;
  void packModule;
  return new DurablePublicResearcher({
    policyScope: capabilities.policy === 'simulation' ? 'simulation' : 'general',
    allowNetworkFetch: Boolean(
      capabilities.allowPublicWebFetch &&
        capabilities.allowCitedPublicResearch &&
        config.gates.enablePublicRetrieval,
    ),
  });
}

/**
 * Executes a `general_answer` turn and returns structured bilingual reply + speech.
 */
export async function runGeneralAnswerDecision(params: {
  config: ServerConfig;
  capabilities?: DeploymentCapabilities;
  intentText: string;
  locale: Locale;
  thread: ConversationThreadState;
  signal?: AbortSignal;
}) {
  const cleanPrompt = params.intentText.replace(/^pause\s+this[.!,]?\s*/i, '').trim() || params.intentText;
  const recentHistory: GeneralChatHistoryTurn[] = params.thread.messages.slice(-6).map((m) => ({
    role: m.role,
    textEn: m.textEn,
    textHi: m.textHi,
  }));
  const capSummary = params.capabilities
    ? resolveAuthoritativeSessionCapabilities({
        environment: params.capabilities.policy,
        allowLocalDocumentReview: params.capabilities.allowLocalDocumentReview,
        allowPortalGuidance: params.capabilities.allowPortalGuidance,
        allowExtensionPairing: params.capabilities.allowExtensionPairing,
        allowPracticePortalSimulator: params.capabilities.allowPracticePortalSimulator,
        activeServiceId: params.thread.activeGoal?.id ?? null,
        hasActivePreparationDraft: Boolean(
          params.thread.activeDraft && params.thread.activeDraft.status === 'active',
        ),
        guidanceOnlyLocked: Boolean(params.thread.guidanceOnlyLock),
        pairedTabConnected: Boolean(params.thread.livePortalState?.connected),
        pairedTabOriginMatches: Boolean(params.thread.livePortalState?.originMatches),
        pairedFormVersionMatches: Boolean(params.thread.livePortalState?.formVersionMatches),
        hasApprovedFieldPreview: Boolean(params.thread.livePortalState?.hasApprovedFieldPreview),
      }).summaryEn
    : undefined;

  return answerGeneralQuestion(params.config, cleanPrompt, {
    locale: params.locale,
    recentHistory,
    capabilityContextEn: capSummary,
    signal: params.signal,
  });
}
