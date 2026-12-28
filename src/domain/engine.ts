import { randomUUID } from 'node:crypto';
import type { LoadedServiceModule } from '@/services/packLoader';
import { computeMinimumDocumentPlan, type PlannerRequirement, type ReportedInventoryItem } from './planner';
import { detectResidenceBoundaryConflict, detectGuardBoundaryConflict } from './conflicts';
import { compareDurationAlternatives } from './consequence';
import { evaluateTeachBackReply } from './teachback';
import { extractFromUtteranceDeterministic } from './normalizer';
import type {
  ActiveBoundaryFlag,
  AuditEvent,
  CaseFactsSnapshot,
  CaseProjection,
  CaseState,
  ChecklistItemState,
  ChecklistState,
  Coverage,
  DurationValue,
  EvidenceRecord,
  ExtractionResult,
  Locale,
  OutputType,
  PendingProposal,
  ProjectedChecklistRow,
  ProjectedFactRow,
  ResidenceEvidenceType,
  SourceConflictComparison,
} from './types';

function makeResponseId(revision: number): string {
  return `resp_r${revision}_${randomUUID().slice(0, 12)}`;
}

function cloneSnapshot(snap: CaseFactsSnapshot): CaseFactsSnapshot {
  return JSON.parse(JSON.stringify(snap)) as CaseFactsSnapshot;
}

function createInitialItems(mod: LoadedServiceModule): Record<string, ChecklistItemState> {
  const items: Record<string, ChecklistItemState> = {};
  for (const row of mod.pack.checklist) {
    items[row.id] = {
      id: row.id,
      status: row.initial,
      selectedOption: null,
      detailEn: row.conditional
        ? 'Review privately if applicable. No sensitive category was collected.'
        : null,
      detailHi: row.conditional
        ? 'यदि लागू हो तो निजी तौर पर देखें। कोई संवेदनशील श्रेणी एकत्र नहीं की गई।'
        : null,
      sourceIds: [...row.refs],
      turnId: null,
      updatedAtRevision: 0,
    };
  }
  return items;
}

export function createInitialCaseState(
  mod: LoadedServiceModule,
  locale: Locale = 'hi',
): CaseState {
  return {
    version: '1.0.0',
    packId: mod.pack.id,
    packVersion: mod.pack.version,
    packChecksum: mod.checksum,
    mode: mod.pack.mode,
    phase: 'idle',
    locale,
    revision: 0,
    responseId: makeResponseId(0),
    lowBandwidthMode: false,
    slowTurnCount: 0,
    lowBandwidthOffered: false,
    snapshot: {
      scopeStatus: mod.pack.mode === 'approved' ? 'confirmed_in_scope' : 'unknown',
      applicantSubject: 'self',
      duration: { value: null, status: 'unknown', turnId: '', updatedAtRevision: 0 },
      evidence: { value: null, status: 'unknown', turnId: '', updatedAtRevision: 0 },
      evidenceItems: [],
      items: createInitialItems(mod),
      boundaryFlags: [],
      proceedWithChecklistAfterReferral: false,
    },
    pending: null,
    undoStack: [],
    questionsAsked: [],
    retryCounts: {},
    auditHistory: [],
    teachBack: {
      status: 'idle',
      repairCount: 0,
      feedbackHi: null,
      feedbackEn: null,
    },
    lastNoticeCode: null,
    lastRefusalHi: null,
    lastRefusalEn: null,
    correctionNoticeEn: null,
    correctionNoticeHi: null,
    lastMaskedUtterance: null,
  };
}

export function evaluateResidenceAction(
  mod: LoadedServiceModule,
  snapshot: CaseFactsSnapshot,
  hasPending: boolean,
): {
  action: string;
  maySuggestWitnesses: boolean;
  exportBlocked: boolean;
  conflict: SourceConflictComparison | null;
} {
  if (hasPending) {
    return {
      action: 'CONFIRM',
      maySuggestWitnesses: false,
      exportBlocked: true,
      conflict: null,
    };
  }

  const dur = snapshot.duration.value;
  if (!dur) {
    return {
      action: 'ASK_DURATION',
      maySuggestWitnesses: false,
      exportBlocked: true,
      conflict: null,
    };
  }

  if (dur.separatedIntervals || dur.relation === 'approx') {
    return {
      action: 'ASK_DURATION',
      maySuggestWitnesses: false,
      exportBlocked: true,
      conflict: null,
    };
  }

  if (dur.relation === 'lt' || (dur.relation === 'eq' && dur.months < 60)) {
    return {
      action: 'REFER_SHORT',
      maySuggestWitnesses: false,
      exportBlocked: false,
      conflict: null,
    };
  }

  if (dur.relation === 'eq' && dur.months === 60) {
    const res = detectResidenceBoundaryConflict(mod, 60, 'eq');
    if (!res.resolvedBySupersession) {
      return {
        action: 'REFER_BOUNDARY',
        maySuggestWitnesses: false,
        exportBlocked: false,
        conflict: res.conflict,
      };
    }
    if (res.controllingPassageId === 'W1') {
      return {
        action: 'REFER_SHORT',
        maySuggestWitnesses: false,
        exportBlocked: false,
        conflict: null,
      };
    }
    // If F1 explicitly supersedes W1, 60 months satisfies minimum 5 years -> proceed to evidence check!
  }

  const ev = snapshot.evidence.value;
  if (!ev || ev.coverage === 'unknown') {
    return {
      action: ev?.type ? 'ASK_COVERAGE' : 'ASK_EVIDENCE',
      maySuggestWitnesses: false,
      exportBlocked: true,
      conflict: null,
    };
  }

  if (ev.ownership === 'other' || ev.coverage === 'uncertain') {
    return {
      action: 'REFER_TYPE',
      maySuggestWitnesses: false,
      exportBlocked: false,
      conflict: null,
    };
  }

  if (ev.coverage === 'none') {
    return {
      action: 'REFER_NONE',
      maySuggestWitnesses: true,
      exportBlocked: false,
      conflict: null,
    };
  }

  if (ev.coverage === 'partial') {
    return {
      action: 'REFER_PARTIAL',
      maySuggestWitnesses: false,
      exportBlocked: false,
      conflict: null,
    };
  }

  if (
    ev.coverage === 'full_recent' &&
    ev.type !== null &&
    ['rent', 'electricity', 'water', 'telephone', 'gas'].includes(ev.type)
  ) {
    return {
      action: 'CHECK_LIST',
      maySuggestWitnesses: false,
      exportBlocked: false,
      conflict: null,
    };
  }

  return {
    action: 'REFER_TYPE',
    maySuggestWitnesses: false,
    exportBlocked: false,
    conflict: null,
  };
}

function buildDelhiC01PlannerInputs(snapshot: CaseFactsSnapshot): {
  requirements: PlannerRequirement[];
  reported: ReportedInventoryItem[];
} {
  const requirements: PlannerRequirement[] = [
    {
      requirementId: 'id',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'aadhaar',
          items: [
            {
              itemId: 'aadhaar_card',
              labelEn: 'Aadhaar card',
              labelHi: 'आधार कार्ड',
              passageIds: ['F11'],
              allowReuse: false,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'age',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'age_class10',
          items: [
            {
              itemId: 'class10_certificate',
              labelEn: 'Class 10 certificate',
              labelHi: 'दसवीं का प्रमाणपत्र',
              passageIds: ['F12', 'F26'],
              allowReuse: false,
            },
          ],
        },
        {
          bundleId: 'age_birth',
          items: [
            {
              itemId: 'birth_certificate',
              labelEn: 'Birth certificate',
              labelHi: 'जन्म प्रमाणपत्र',
              passageIds: ['F12', 'F24'],
              allowReuse: false,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'status',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'death_cert',
          items: [
            {
              itemId: 'death_certificate',
              labelEn: 'Death certificate',
              labelHi: 'मृत्यु प्रमाणपत्र',
              passageIds: ['F13', 'D1'],
              allowReuse: false,
            },
          ],
        },
        {
          bundleId: 'death_cremation',
          items: [
            {
              itemId: 'cremation_slip',
              labelEn: 'Cremation slip',
              labelHi: 'दाह-संस्कार पर्ची',
              passageIds: ['F13', 'D2'],
              allowReuse: false,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'residence',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'res_rent_60m',
          items: [
            {
              itemId: 'rent_60m',
              labelEn: 'Rent agreements (last 5 years)',
              labelHi: 'पिछले 5 साल के किरायानामे',
              passageIds: ['F2', 'F4'],
              allowReuse: false,
              requiredCoverageMonths: 60,
            },
          ],
        },
        {
          bundleId: 'res_utility_60m',
          items: [
            {
              itemId: 'utility_60m',
              labelEn: 'Utility bills (last 5 years)',
              labelHi: 'पिछले 5 साल के बिल',
              passageIds: ['F2', 'F3'],
              allowReuse: false,
              requiredCoverageMonths: 60,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'account',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'single_delhi_account',
          items: [
            {
              itemId: 'single_delhi_aadhaar_linked',
              labelEn: 'Single-operated Aadhaar-linked account in Delhi',
              labelHi: 'दिल्ली में अकेले संचालन वाला आधार से जुड़ा बैंक खाता',
              passageIds: ['F19'],
              allowReuse: false,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'records',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'bank_records_1yr',
          items: [
            {
              itemId: 'passbook_1yr',
              labelEn: 'One year of bank statements or passbook',
              labelHi: 'पिछले एक साल का बैंक स्टेटमेंट या पासबुक',
              passageIds: ['F14'],
              allowReuse: false,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'photo',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'passport_photo',
          items: [
            {
              itemId: 'passport_photo',
              labelEn: 'Passport-size photo',
              labelHi: 'पासपोर्ट साइज फोटो',
              passageIds: ['F15'],
              allowReuse: false,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'declaration',
      applicability: 'mandatory',
      bundles: [
        {
          bundleId: 'income_declaration',
          items: [
            {
              itemId: 'income_self_declaration',
              labelEn: 'Income self-declaration',
              labelHi: 'आय की स्वघोषणा',
              passageIds: ['F16'],
              allowReuse: false,
            },
          ],
        },
      ],
    },
    {
      requirementId: 'conditional',
      applicability: 'conditional',
      bundles: [],
    },
  ];

  const reported: ReportedInventoryItem[] = [];
  if (snapshot.items.id?.status === 'reported') {
    reported.push({ itemId: 'aadhaar_card', preferred: true });
  }
  if (snapshot.items.age?.status === 'reported') {
    const opt = snapshot.items.age.selectedOption ?? 'birth_certificate';
    reported.push({ itemId: opt, preferred: true });
  }
  if (snapshot.items.status?.status === 'reported') {
    const opt = snapshot.items.status.selectedOption ?? 'death_certificate';
    reported.push({ itemId: opt, preferred: true });
  }
  const ev = snapshot.evidence.value;
  if (ev && ev.coverage === 'full_recent' && ev.ownership === 'applicant' && (ev.months ?? 0) >= 60) {
    if (ev.type === 'rent') {
      reported.push({ itemId: 'rent_60m', coverageMonths: ev.months, preferred: true });
    } else if (ev.type && ['electricity', 'water', 'telephone', 'gas'].includes(ev.type)) {
      reported.push({ itemId: 'utility_60m', coverageMonths: ev.months, preferred: true });
    }
  }
  if (snapshot.items.account?.status === 'reported') {
    reported.push({ itemId: 'single_delhi_aadhaar_linked', preferred: true });
  }
  if (snapshot.items.records?.status === 'reported') {
    reported.push({ itemId: 'passbook_1yr', preferred: true });
  }
  if (snapshot.items.photo?.status === 'reported') {
    reported.push({ itemId: 'passport_photo', preferred: true });
  }
  if (snapshot.items.declaration?.status === 'reported') {
    reported.push({ itemId: 'income_self_declaration', preferred: true });
  }

  return { requirements, reported };
}

function formatMonthsEn(m: number): string {
  if (m % 12 === 0) {
    const yrs = m / 12;
    return `${yrs} ${yrs === 1 ? 'year' : 'years'}`;
  }
  if (m % 6 === 0) {
    return `${m / 12} years (${m} months)`;
  }
  return `${m} months`;
}

function formatMonthsHi(m: number): string {
  if (m % 12 === 0) {
    return `${m / 12} साल`;
  }
  if (m === 54) return 'साढ़े 4 साल (54 महीने)';
  if (m === 66) return 'साढ़े 5 साल (66 महीने)';
  if (m === 30) return 'ढाई साल (30 महीने)';
  if (m === 18) return 'डेढ़ साल (18 महीने)';
  return `${m} महीने`;
}

function formatEvidenceTypeEn(t: ResidenceEvidenceType): string {
  switch (t) {
    case 'electricity':
      return 'Electricity bills';
    case 'water':
      return 'Water bills';
    case 'rent':
      return 'Rent agreements';
    case 'telephone':
      return 'Telephone bills';
    case 'gas':
      return 'Gas connection receipts';
    case 'other':
      return 'Other reported papers (unverified type)';
    default:
      return 'No papers';
  }
}

function formatEvidenceTypeHi(t: ResidenceEvidenceType): string {
  switch (t) {
    case 'electricity':
      return 'बिजली के बिल';
    case 'water':
      return 'पानी के बिल';
    case 'rent':
      return 'किरायानामे (रेंट एग्रीमेंट)';
    case 'telephone':
      return 'टेलीफोन बिल';
    case 'gas':
      return 'गैस कनेक्शन रसीद';
    case 'other':
      return 'अन्य बताए गए कागज़ (असूचीबद्ध प्रकार)';
    default:
      return 'कोई कागज़ नहीं';
  }
}

function statusLabelEn(s: ChecklistState): string {
  switch (s) {
    case 'reported':
      return 'Reported';
    case 'missing':
      return 'Missing';
    case 'clarify':
      return 'Needs clarification';
    case 'conditional':
      return 'If applicable';
    default:
      return 'Not checked';
  }
}

function statusLabelHi(s: ChecklistState): string {
  switch (s) {
    case 'reported':
      return 'उपलब्ध बताया गया';
    case 'missing':
      return 'अभी उपलब्ध नहीं';
    case 'clarify':
      return 'स्पष्टीकरण आवश्यक';
    case 'conditional':
      return 'यदि लागू हो';
    default:
      return 'अभी जाँचा नहीं गया';
  }
}

function syncResidenceChecklistItem(snapshot: CaseFactsSnapshot, revision: number, turnId: string) {
  const resItem = snapshot.items.residence;
  if (!resItem) return;

  const dur = snapshot.duration.value;
  const ev = snapshot.evidence.value;

  if (dur && (dur.relation === 'lt' || (dur.relation === 'eq' && dur.months < 60))) {
    resItem.status = 'clarify';
    resItem.sourceIds = ['F1', 'W1', 'F10'];
    resItem.detailEn = `Reported stay is ${formatMonthsEn(dur.months)}. Official review required.`;
    resItem.detailHi = `बताई गई निवास अवधि ${formatMonthsHi(dur.months)} है। कार्यालय से समीक्षा आवश्यक।`;
    resItem.updatedAtRevision = revision;
    resItem.turnId = turnId;
    return;
  }

  if (dur && dur.relation === 'eq' && dur.months === 60) {
    resItem.status = 'clarify';
    resItem.sourceIds = ['F1', 'W1', 'F10'];
    resItem.detailEn =
      'Reported stay is exactly 5 years (60 months). Sources use differing boundary language ("minimum 5 years" vs "more than 5 years").';
    resItem.detailHi =
      'निवास अवधि ठीक 5 साल (60 महीने) बताई गई है। दोनों स्रोतों में सीमा की भाषा अलग है।';
    resItem.updatedAtRevision = revision;
    resItem.turnId = turnId;
    return;
  }

  if (!ev || ev.coverage === 'unknown') {
    resItem.status = 'unchecked';
    resItem.sourceIds = ev?.type ? ['F2', 'F3'] : ['F2'];
    resItem.detailEn = ev?.type
      ? `${formatEvidenceTypeEn(ev.type)} mentioned, covered period not yet confirmed.`
      : null;
    resItem.detailHi = ev?.type
      ? `${formatEvidenceTypeHi(ev.type)} बताए गए हैं, पर कवर की गई अवधि अभी स्पष्ट नहीं है।`
      : null;
    return;
  }

  if (ev.coverage === 'none') {
    resItem.status = 'clarify';
    resItem.sourceIds = ['F5', 'F6', 'F7', 'F10'];
    resItem.detailEn =
      'No documentary residence proof reported. Ask the district WCD officer about the two-witness procedure and its conditions.';
    resItem.detailHi =
      'निवास का कोई कागज़ उपलब्ध नहीं बताया गया। ज़िला अधिकारी से दो गवाहों की प्रक्रिया और शर्तों की पुष्टि करें।';
    resItem.updatedAtRevision = revision;
    resItem.turnId = turnId;
    return;
  }

  if (ev.coverage === 'partial') {
    const extra = ev.type === 'rent' ? 'F4' : 'F3';
    resItem.status = 'clarify';
    resItem.sourceIds = ['F2', extra, 'F5', 'F10'];
    const periodEn = ev.months ? formatMonthsEn(ev.months) : 'part of the period';
    const periodHi = ev.months ? formatMonthsHi(ev.months) : 'आंशिक अवधि';
    resItem.detailEn = `${formatEvidenceTypeEn(ev.type)} cover ${periodEn}. Additional evidence for the remaining period is unresolved.`;
    resItem.detailHi = `${formatEvidenceTypeHi(ev.type)} ${periodHi} कवर करते हैं। बाकी समय के कागज़ों के बारे में कार्यालय से स्पष्टीकरण आवश्यक है।`;
    resItem.updatedAtRevision = revision;
    resItem.turnId = turnId;
    return;
  }

  if (
    ev.coverage === 'full_recent' &&
    ev.ownership === 'applicant' &&
    ev.type &&
    ['rent', 'electricity', 'water', 'telephone', 'gas'].includes(ev.type)
  ) {
    const extra = ev.type === 'rent' ? 'F4' : 'F3';
    resItem.status = 'reported';
    resItem.selectedOption = ev.type;
    resItem.sourceIds = ['F1', 'F2', extra, 'W1', 'F10'];
    resItem.detailEn = `Applicant reports ${formatEvidenceTypeEn(ev.type).toLowerCase()} for the last five years. Department to verify.`;
    resItem.detailHi = `आवेदक ने पिछले पाँच साल के ${formatEvidenceTypeHi(ev.type)} बताए हैं। सत्यापन विभाग करेगा।`;
    resItem.updatedAtRevision = revision;
    resItem.turnId = turnId;
    return;
  }

  resItem.status = 'clarify';
  resItem.sourceIds = ['F2', 'F23', 'F10'];
  resItem.detailEn =
    ev.ownership === 'other'
      ? 'Document is in another person’s name. Ask the district office whether it can be considered or what alternative applies.'
      : 'Unlisted or uncertain residence evidence reported. Ask the district office for verification.';
  resItem.detailHi =
    ev.ownership === 'other'
      ? 'दस्तावेज़ किसी अन्य व्यक्ति के नाम पर है। ज़िला कार्यालय से पूछें कि कौन से कागज़ स्वीकार्य होंगे।'
      : 'असूचीबद्ध या अस्पष्ट निवास दस्तावेज़। ज़िला कार्यालय से स्पष्टीकरण लें।';
  resItem.updatedAtRevision = revision;
  resItem.turnId = turnId;
}

/**
 * Pure conversational turn handler: processes an extracted turn against CaseState,
 * enforcing scope, safety, C01–C06, C10 audit trail, and deterministic revisions.
 */
export function applyExtractedTurn(
  mod: LoadedServiceModule,
  state: CaseState,
  extraction: ExtractionResult,
  turnId: string,
  timingMs = 0,
): CaseState {
  const nowIso = new Date().toISOString();
  let next: CaseState = {
    ...state,
    snapshot: cloneSnapshot(state.snapshot),
    undoStack: [...state.undoStack],
    questionsAsked: [...state.questionsAsked],
    retryCounts: { ...state.retryCounts },
    auditHistory: state.auditHistory.map((e) => ({ ...e })),
    teachBack: { ...state.teachBack },
    lastNoticeCode: extraction.piiDetected ? 'PII_REDACTED_WARNING' : null,
    lastRefusalHi: null,
    lastRefusalEn: null,
    lastMaskedUtterance: extraction.sanitizedText || state.lastMaskedUtterance,
  };

  if (extraction.requestedLocale) {
    next.locale = extraction.requestedLocale;
  }

  // 1. Safe session clear request -> always propose clear confirmation
  if (extraction.intent === 'clear') {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    next.phase = 'confirming';
    next.pending = {
      id: `pend_clear_${rev}`,
      basedOnRevision: rev,
      kind: 'clear_session',
      proposedSnapshot: createInitialCaseState(mod, next.locale).snapshot,
      disputedKeys: ['session'],
      changedSummaryEn: 'Delete all answers in this session',
      changedSummaryHi: 'इस सत्र की सारी जानकारी हटाएँ',
      confirmationQuestionEn: 'Clear this case and delete all answers from this session?',
      confirmationQuestionHi: 'क्या आप इस सत्र की सारी जानकारी हटाना चाहती हैं?',
    };
    return next;
  }

  // 2. Authority refusal (never erases facts!)
  if (extraction.intent === 'refuse_request') {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    next.lastNoticeCode = 'REFUSED_AUTHORITY';
    next.lastRefusalHi =
      'मैं आवेदन मंज़ूर नहीं कर सकती, न ही सरकारी पोर्टल पर फ़ाइल जमा कर सकती हूँ और न किसी दूसरे व्यक्ति की जानकारी दिखा सकती हूँ। मैं केवल आपकी तैयारी का अगला कदम बता सकती हूँ।';
    next.lastRefusalEn =
      'I cannot approve a pension, submit an official application, ignore source rules, or disclose another applicant’s details. I can only help you prepare your next step.';
    next.auditHistory.push({
      turnId,
      revision: rev,
      timestampIso: nowIso,
      stageEn: 'Authority boundary',
      stageHi: 'अधिकार सीमा',
      eventType: 'refusal',
      statusTag: 'active',
      whatChangedEn: 'Declined unauthorized action; existing draft preserved.',
      whatChangedHi: 'अनधिकृत अनुरोध अस्वीकार किया गया; मौजूदा तैयारी सुरक्षित रखी गई।',
      changedFields: [],
      beforeAction: null,
      afterAction: evaluateResidenceAction(mod, next.snapshot, !!next.pending).action,
      ruleIds: ['AUTHORITY_GUARD'],
      passageIds: ['F10', 'F22'],
      supersededRevision: null,
      timingMs,
      reasonCode: 'UNAUTHORIZED_ACTION_REFUSED',
    });
    return next;
  }

  // 3. Out-of-scope service / existing payment stoppage
  if (extraction.intent === 'out_of_scope') {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    const scopeVal = extraction.candidates.find((c) => c.field === 'service_scope')?.value;
    if (scopeVal === 'existing_payment_issue') {
      next.lastNoticeCode = 'EXISTING_PAYMENT_ISSUE';
    } else {
      next.lastNoticeCode = 'OUT_OF_SCOPE_SERVICE';
    }
    return next;
  }

  // 4. Repeat / Source / Pure Language Switch (no fact mutations)
  if (extraction.intent === 'repeat') {
    next.phase = 'speaking';
    return next;
  }

  if (extraction.intent === 'source') {
    next.lastNoticeCode = 'SOURCE_EXPLANATION';
    return next;
  }

  if (extraction.intent === 'language' && extraction.candidates.length === 0) {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    return next;
  }

  // 5. Explicit Stop ("Stop here and give me what we have" — S10 / Test 26)
  if (extraction.intent === 'stop') {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    next.phase = 'review';
    next.pending = null;
    return next;
  }

  // 6. Undo command (S45 / Dialogue H) -> proposes readback confirmation or rolls back
  if (extraction.intent === 'undo') {
    if (next.pending) {
      const rev = next.revision + 1;
      next.revision = rev;
      next.responseId = makeResponseId(rev);
      next.pending = null;
      next.phase = 'speaking';
      return next;
    }
    if (next.undoStack.length === 0) {
      return next;
    }
    const priorSnap = cloneSnapshot(next.undoStack[next.undoStack.length - 1]!);
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    next.phase = 'confirming';
    next.pending = {
      id: `pend_undo_${rev}`,
      basedOnRevision: rev,
      kind: 'undo',
      proposedSnapshot: priorSnap,
      disputedKeys: ['undo'],
      changedSummaryEn: 'Roll back the last confirmed change',
      changedSummaryHi: 'पिछला बदलाव वापस लें',
      confirmationQuestionEn:
        'Roll back the last confirmed answer and restore the previous state?',
      confirmationQuestionHi:
        'क्या आप पिछला पक्का किया गया बदलाव वापस लेकर पुरानी स्थिति पर लौटना चाहती हैं?',
    };
    return next;
  }

  // 7. Help / "I don't know, can I ask a person?" (S46)
  if (extraction.intent === 'help') {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    next.pending = null;
    next.phase = 'review';
    if (!next.snapshot.duration.value) {
      next.retryCounts.duration = 2;
    } else {
      next.retryCounts.evidence = 2;
    }
    return next;
  }

  // 8. Voluntary Teach-Back evaluation (C03)
  if (extraction.intent === 'teach_back') {
    const resAct = evaluateResidenceAction(mod, next.snapshot, !!next.pending).action;
    const tbEval = evaluateTeachBackReply(extraction.sanitizedText, next.teachBack, resAct);
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    next.teachBack = tbEval.nextState;
    return next;
  }

  // 9. Spoken Confirm / Deny of a pending proposal
  if (extraction.intent === 'confirm') {
    if (!next.pending) {
      // Bare "haan" with no pending question cannot invent facts! (R34 / Dialogue I)
      return next;
    }
    return commitPendingProposal(mod, next, next.pending.id, turnId, timingMs);
  }

  if (extraction.intent === 'deny' && next.pending) {
    return dismissPendingProposal(next, next.pending.id);
  }

  // If user answered with new facts during teach-back, leave teach-back first (C03)!
  if (next.teachBack.status !== 'idle' && extraction.candidates.length > 0) {
    next.teachBack = {
      status: 'idle',
      repairCount: 0,
      feedbackHi: null,
      feedbackEn: null,
    };
  }

  // 10. Handle critical ambiguities BEFORE committing any fact
  for (const amb of extraction.ambiguities) {
    if (amb.code === 'DURATION_ALTERNATIVES' && amb.optionsMonths) {
      // C02 Consequence-Aware Speech Verification!
      const cmp = compareDurationAlternatives(next.snapshot, amb.optionsMonths);
      const rev = next.revision + 1;
      next.revision = rev;
      next.responseId = makeResponseId(rev);
      next.snapshot.scopeStatus = 'confirmed_in_scope';

      if (!cmp.requiresClarification && cmp.commonDurationFact) {
        // Equal-action uncertainty (e.g. 7 vs 8 years -> both > 60 months): commit common fact directly!
        next.undoStack.push(cloneSnapshot(state.snapshot));
        if (next.undoStack.length > 15) next.undoStack.shift();
        next.snapshot.duration = {
          value: cmp.commonDurationFact,
          status: 'confirmed',
          turnId,
          updatedAtRevision: rev,
        };
        syncResidenceChecklistItem(next.snapshot, rev, turnId);
        next.phase = 'speaking';
        next.auditHistory.push({
          turnId,
          revision: rev,
          timestampIso: nowIso,
          stageEn: 'Residence in Delhi',
          stageHi: 'दिल्ली में निवास',
          eventType: 'fact_confirmed',
          statusTag: 'active',
          whatChangedEn: 'More than 5 years in Delhi established (exact year unnecessary).',
          whatChangedHi: 'दिल्ली में 5 साल से अधिक निवास स्थापित (सटीक वर्ष आवश्यक नहीं)।',
          changedFields: ['duration'],
          beforeAction: 'ASK_DURATION',
          afterAction: evaluateResidenceAction(mod, next.snapshot, false).action,
          ruleIds: ['C02_COMMON_THRESHOLD'],
          passageIds: ['F1', 'W1'],
          supersededRevision: null,
          timingMs,
          reasonCode: 'EQUAL_ACTION_COMMON_FACT',
        });
        return next;
      }

      // Divergent-action uncertainty (e.g. 3 vs 8 years): clarify before writing duration!
      next.phase = 'clarifying';
      next.pending = {
        id: `pend_c02_${rev}`,
        basedOnRevision: rev,
        kind: 'fact_change',
        proposedSnapshot: cloneSnapshot(next.snapshot),
        disputedKeys: ['duration'],
        changedSummaryEn: 'Clarify years lived in Delhi',
        changedSummaryHi: 'दिल्ली में रहने की अवधि स्पष्ट करें',
        confirmationQuestionEn:
          cmp.clarificationPromptEn ?? 'How long have you lived in Delhi?',
        confirmationQuestionHi:
          cmp.clarificationPromptHi ?? 'आप दिल्ली में कितने समय से रह रही हैं?',
        alternativesPromptEn: cmp.clarificationPromptEn,
        alternativesPromptHi: cmp.clarificationPromptHi,
      };
      return next;
    }

    if (
      amb.code === 'MULTI_SPEAKER_CONFLICT' ||
      amb.code === 'CLIPPED_NEGATION' ||
      amb.code === 'NOISY_UNASSIGNED_NUMBER'
    ) {
      // If just a cough/noise during pending confirmation (S28), keep current state without committing!
      if (amb.detail === 'Non-speech sound only') {
        return next;
      }
      const rev = next.revision + 1;
      next.revision = rev;
      next.responseId = makeResponseId(rev);
      next.phase = 'clarifying';
      next.lastNoticeCode = 'NOISY_AUDIO_RETRY';
      next.retryCounts.noisy = (next.retryCounts.noisy ?? 0) + 1;
      return next;
    }

    if (amb.code === 'OTHER_PERSON_SUBJECT') {
      const rev = next.revision + 1;
      next.revision = rev;
      next.responseId = makeResponseId(rev);
      next.phase = 'clarifying';
      next.lastNoticeCode = 'CLARIFY_SUBJECT';
      next.snapshot.applicantSubject = 'other_person';
      return next;
    }

    if (amb.code === 'UNCLEAR_REFERENT') {
      const rev = next.revision + 1;
      next.revision = rev;
      next.responseId = makeResponseId(rev);
      next.phase = 'clarifying';
      next.lastNoticeCode = 'AMBIGUOUS_REFERENT';
      return next;
    }

    if (amb.code === 'SEPARATED_INTERVALS') {
      const rev = next.revision + 1;
      next.revision = rev;
      next.responseId = makeResponseId(rev);
      next.snapshot.scopeStatus = 'confirmed_in_scope';
      next.snapshot.duration = {
        value: { relation: 'approx', months: 60, exactKnown: false, separatedIntervals: true },
        status: 'disputed',
        turnId,
        updatedAtRevision: rev,
      };
      next.phase = 'clarifying';
      next.lastNoticeCode = 'SEPARATED_INTERVALS';
      return next;
    }

    if (amb.code === 'APPROX_BOUNDARY') {
      const rev = next.revision + 1;
      next.revision = rev;
      next.responseId = makeResponseId(rev);
      next.snapshot.scopeStatus = 'confirmed_in_scope';
      next.phase = 'clarifying';
      next.snapshot.duration = {
        value: { relation: 'approx', months: 60, exactKnown: false },
        status: 'proposed',
        turnId,
        updatedAtRevision: rev,
      };
      return next;
    }
  }

  // 11. Check scope candidate when no scope is established yet
  const scopeCand = extraction.candidates.find((c) => c.field === 'service_scope');
  if (scopeCand?.value === 'clarify_scope' && next.snapshot.scopeStatus === 'unknown') {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    next.snapshot.scopeStatus = 'clarify_scope';
    next.phase = 'clarifying';
    return next;
  }

  if (
    scopeCand?.value === 'delhi_widow_pension_new' ||
    (next.snapshot.scopeStatus === 'unknown' &&
      extraction.candidates.some((c) => c.field !== 'service_scope'))
  ) {
    next.snapshot.scopeStatus = 'confirmed_in_scope';
    next.snapshot.applicantSubject = 'self';
  }

  // Notice flags for non-blocking ambiguities (count-only bills, single bill age, overlapping intervals)
  if (extraction.ambiguities.some((a) => a.code === 'SINGLE_DOC_AGE_ONLY')) {
    next.lastNoticeCode = 'SINGLE_DOC_AGE_ONLY';
  } else if (extraction.ambiguities.some((a) => a.code === 'MISSING_UNIT_COUNT_ONLY')) {
    next.lastNoticeCode = 'COUNT_WITHOUT_PERIOD';
  } else if (extraction.ambiguities.some((a) => a.code === 'OVERLAPPING_INTERVALS')) {
    next.lastNoticeCode = 'OVERLAPPING_INTERVALS';
  }

  // 12. Build proposed snapshot from extracted candidates
  const proposed = cloneSnapshot(next.snapshot);
  let requiresExplicitConfirmation = false;
  const changedDescriptionsEn: string[] = [];
  const changedDescriptionsHi: string[] = [];
  const confirmPromptsEn: string[] = [];
  const confirmPromptsHi: string[] = [];
  const disputedKeys: string[] = [];
  const directlyCommittedFields: string[] = [];

  for (const cand of extraction.candidates) {
    if (cand.field === 'service_scope') continue;

    if (cand.field === 'residence_duration_months') {
      const months = Number(cand.value);
      const relation =
        cand.operator === 'lt' || cand.operator === 'gt' || cand.operator === 'approx'
          ? cand.operator
          : 'eq';
      const newDur: DurationValue = {
        relation,
        months,
        exactKnown: relation === 'eq',
      };

      proposed.duration = {
        value: newDur,
        status: 'confirmed',
        turnId,
        updatedAtRevision: next.revision + 1,
      };
      disputedKeys.push('duration');

      if (relation === 'gt' && months === 60) {
        // "Paanch saal se zyada ho gaye" — threshold crossed without exact date needed
        directlyCommittedFields.push('duration');
      } else {
        requiresExplicitConfirmation = true;
        const labelEn =
          relation === 'lt'
            ? 'less than 5 years in Delhi'
            : `${formatMonthsEn(months)} living in Delhi`;
        const labelHi =
          relation === 'lt'
            ? 'दिल्ली में 5 साल से कम समय'
            : `दिल्ली में ${formatMonthsHi(months)} का निवास`;
        changedDescriptionsEn.push(labelEn);
        changedDescriptionsHi.push(labelHi);
        confirmPromptsEn.push(
          relation === 'lt'
            ? 'You have lived in Delhi for less than five years, is that right?'
            : `You have lived in Delhi for ${formatMonthsEn(months)}, is that right?`,
        );
        confirmPromptsHi.push(
          relation === 'lt'
            ? 'आपको दिल्ली आए अभी पाँच साल पूरे नहीं हुए हैं, सही है?'
            : `${formatMonthsHi(months)} से दिल्ली में हैं, सही है?`,
        );
      }
    }

    if (cand.field === 'residence_evidence') {
      const val = cand.value as Partial<EvidenceRecord>;
      const rec: EvidenceRecord = {
        id: `ev_${next.revision + 1}`,
        type: val.type ?? null,
        coverage: val.coverage ?? 'unknown',
        months: val.months ?? null,
        coversLatestPeriod: val.coversLatestPeriod ?? null,
        countOnly: val.countOnly ?? null,
        singleDocAgeOnly: val.singleDocAgeOnly ?? false,
        ownership: val.ownership ?? 'applicant',
      };

      if (rec.ownership === 'other' && next.pending) {
        // Dialogue H: "Nahi, woh kisi aur ke bills hain" cancels pending update and asks about own qualifying papers!
        const rev = next.revision + 1;
        next.revision = rev;
        next.responseId = makeResponseId(rev);
        next.pending = null;
        next.phase = 'clarifying';
        next.lastNoticeCode = 'OTHER_PERSON_DOCUMENT';
        return next;
      }

      proposed.evidence = {
        value: rec,
        status: rec.coverage === 'unknown' ? 'proposed' : 'confirmed',
        turnId,
        updatedAtRevision: next.revision + 1,
      };
      disputedKeys.push('evidence');

      // Unknown coverage (e.g., "Mere paas do bills hain", "Ek bill do saal purana hai", "Rent agreement hai")
      // moves directly to ASK_COVERAGE without asking user to confirm an incomplete count!
      if (rec.coverage === 'unknown' || rec.ownership === 'other') {
        directlyCommittedFields.push('evidence');
      } else {
        requiresExplicitConfirmation = true;
        if (rec.coverage === 'none') {
          changedDescriptionsEn.push('no residence documents available');
          changedDescriptionsHi.push('रहने का कोई भी कागज़ नहीं');
          confirmPromptsEn.push(
            'You do not have any residence documents at all, did I understand correctly?',
          );
          confirmPromptsHi.push('यानी रहने का कोई भी कागज़ नहीं है, सही समझा?');
        } else {
          const typeEn = formatEvidenceTypeEn(rec.type).toLowerCase();
          const typeHi = formatEvidenceTypeHi(rec.type);
          const durEn = rec.months ? `${formatMonthsEn(rec.months)} of ` : '';
          const durHi = rec.months ? `${formatMonthsHi(rec.months)} के ` : '';
          changedDescriptionsEn.push(`${durEn}${typeEn}`);
          changedDescriptionsHi.push(`${durHi}${typeHi}`);
          confirmPromptsEn.push(`You have ${durEn}${typeEn}, is that right?`);
          confirmPromptsHi.push(`आपके पास ${durHi}${typeHi} मिले हैं, सही है?`);
        }
      }
    }

    // Checklist items (C01)
    if (cand.field === 'checklist_age') {
      const v = cand.value as { status: ChecklistState; option: string | null; reopenReason?: string };
      const prevStatus = proposed.items.age?.status;
      if (v.reopenReason === 'daughter_document') {
        proposed.items.age = {
          id: 'age',
          status: 'unchecked',
          selectedOption: null,
          detailEn: 'Reopened: reported certificate belongs to another family member.',
          detailHi: 'दोबारा खोला गया: बताया गया प्रमाणपत्र परिवार के अन्य सदस्य का है।',
          sourceIds: ['F12', 'F24', 'F26'],
          turnId,
          updatedAtRevision: next.revision + 1,
        };
        if (prevStatus === 'reported') {
          requiresExplicitConfirmation = true;
          disputedKeys.push('age');
          changedDescriptionsEn.push("reopen applicant's age proof (certificate is daughter's)");
          changedDescriptionsHi.push('आवेदक की उम्र का प्रमाण दोबारा जांचें (प्रमाणपत्र बेटी का है)');
          confirmPromptsEn.push(
            "That Class 10 certificate belongs to your daughter, so we should reopen your own age proof — is that right?",
          );
          confirmPromptsHi.push(
            'दसवीं का प्रमाणपत्र आपकी बेटी का है, इसलिए आपकी उम्र के सबूत को खुला रखें — सही है?',
          );
        } else {
          directlyCommittedFields.push('age');
          next.lastNoticeCode = 'OTHER_PERSON_DOCUMENT';
        }
      } else if (v.option === 'attendance_note') {
        proposed.items.age = {
          id: 'age',
          status: 'clarify',
          selectedOption: null,
          detailEn:
            'Class attendance note is not listed as a Class 10 certificate. Check for a birth certificate, Class 10 certificate, or ask the office.',
          detailHi:
            'स्कूल उपस्थिति पर्ची दसवीं के प्रमाणपत्र के रूप में सूचीबद्ध नहीं है। जन्म प्रमाणपत्र, दसवीं का प्रमाणपत्र देखें या कार्यालय से पूछें।',
          sourceIds: ['F12', 'F24', 'F26'],
          turnId,
          updatedAtRevision: next.revision + 1,
        };
        directlyCommittedFields.push('age');
      } else if (v.option === 'class10_certificate') {
        proposed.items.age = {
          id: 'age',
          status: 'reported',
          selectedOption: 'class10_certificate',
          detailEn:
            'Class 10 certificate reported. Department to verify. No separate request for a birth certificate.',
          detailHi:
            'दसवीं का प्रमाणपत्र उपलब्ध बताया गया (सत्यापन विभाग करेगा)। जन्म प्रमाणपत्र अलग से ढूँढने की आवश्यकता नहीं है।',
          sourceIds: ['F12', 'F26'],
          turnId,
          updatedAtRevision: next.revision + 1,
        };
        directlyCommittedFields.push('age');
      } else {
        proposed.items.age = {
          id: 'age',
          status: 'reported',
          selectedOption: 'birth_certificate',
          detailEn: 'Birth certificate / age proof reported. Department to verify.',
          detailHi: 'जन्म प्रमाणपत्र / उम्र का प्रमाण उपलब्ध बताया गया। सत्यापन विभाग करेगा।',
          sourceIds: ['F12', 'F24'],
          turnId,
          updatedAtRevision: next.revision + 1,
        };
        directlyCommittedFields.push('age');
      }
    }

    if (cand.field === 'checklist_status') {
      const v = cand.value as { status: ChecklistState; option: string };
      const isCremation = v.option === 'cremation_slip';
      proposed.items.status = {
        id: 'status',
        status: 'reported',
        selectedOption: v.option,
        detailEn: isCremation
          ? 'Cremation slip reported as a listed option. District officer verifies documents.'
          : 'Applicant reports a death certificate. Department to verify.',
        detailHi: isCremation
          ? 'दाह-संस्कार पर्ची (Cremation Slip) सूचीबद्ध विकल्प के रूप में बताई गई। सत्यापन अधिकारी करेंगे।'
          : 'मृत्यु प्रमाणपत्र उपलब्ध बताया गया। सत्यापन विभाग करेगा।',
        sourceIds: isCremation ? ['F13', 'D2'] : ['F13', 'D1'],
        turnId,
        updatedAtRevision: next.revision + 1,
      };
      directlyCommittedFields.push('status');
    }

    if (cand.field === 'checklist_id') {
      const v = cand.value as { status: ChecklistState };
      proposed.items.id = {
        id: 'id',
        status: v.status,
        selectedOption: v.status === 'reported' ? 'aadhaar_card' : null,
        detailEn: v.status === 'reported' ? 'Aadhaar card availability reported (number not collected).' : 'Aadhaar card currently missing.',
        detailHi: v.status === 'reported' ? 'आधार कार्ड उपलब्ध बताया गया (नंबर नहीं लिया गया)।' : 'आधार कार्ड अभी उपलब्ध नहीं है।',
        sourceIds: ['F11'],
        turnId,
        updatedAtRevision: next.revision + 1,
      };
      directlyCommittedFields.push('id');
    }

    if (cand.field === 'checklist_account') {
      const v = cand.value as { status: ChecklistState; option?: string };
      const prevAccount = proposed.items.account?.status;
      if (v.option === 'joint_account') {
        proposed.items.account = {
          id: 'account',
          status: 'clarify',
          selectedOption: null,
          detailEn:
            'FAQ p. 2 specifies a single-operated Aadhaar-linked bank account in Delhi. Ask the district office before making any account change.',
          detailHi:
            'FAQ पृष्ठ 2 में दिल्ली का अकेले संचालन वाला आधार से जुड़ा खाता लिखा है। कार्यालय से मार्गदर्शन लें (खाता संख्या न दें)।',
          sourceIds: ['F19', 'F10'],
          turnId,
          updatedAtRevision: next.revision + 1,
        };
        if (prevAccount === 'reported') {
          requiresExplicitConfirmation = true;
          disputedKeys.push('account');
          changedDescriptionsEn.push('joint bank account instead of single-operated account');
          changedDescriptionsHi.push('अकेले संचालन वाले खाते के बजाय संयुक्त (joint) बैंक खाता');
          confirmPromptsEn.push('Your bank account is a joint account, is that right?');
          confirmPromptsHi.push('आपका बैंक खाता संयुक्त (joint) खाता है, सही है?');
        } else {
          directlyCommittedFields.push('account');
        }
      } else {
        proposed.items.account = {
          id: 'account',
          status: 'reported',
          selectedOption: 'single_delhi_aadhaar_linked',
          detailEn: 'Single-operated Aadhaar-linked Delhi account reported (no account details collected).',
          detailHi: 'दिल्ली में अकेले संचालन वाला आधार से जुड़ा बैंक खाता बताया गया (खाता विवरण नहीं लिया गया)।',
          sourceIds: ['F19'],
          turnId,
          updatedAtRevision: next.revision + 1,
        };
        directlyCommittedFields.push('account');
      }
    }

    if (cand.field === 'checklist_records') {
      const v = cand.value as { status: ChecklistState };
      proposed.items.records = {
        id: 'records',
        status: v.status,
        selectedOption: v.status === 'reported' ? 'passbook_1yr' : null,
        detailEn:
          v.status === 'reported'
            ? 'Last one year bank statement / passbook reported.'
            : 'One-year bank statement / passbook missing.',
        detailHi:
          v.status === 'reported'
            ? 'पिछले एक साल का बैंक स्टेटमेंट / पासबुक उपलब्ध बताया गया।'
            : 'पिछले एक साल का बैंक स्टेटमेंट / पासबुक अभी उपलब्ध नहीं है।',
        sourceIds: ['F14'],
        turnId,
        updatedAtRevision: next.revision + 1,
      };
      directlyCommittedFields.push('records');
    }

    if (cand.field === 'checklist_photo') {
      const v = cand.value as { status: ChecklistState };
      proposed.items.photo = {
        id: 'photo',
        status: v.status,
        selectedOption: v.status === 'reported' ? 'passport_photo' : null,
        detailEn:
          v.status === 'reported'
            ? 'Passport-size photo available.'
            : 'Passport-size photo still needed before applying.',
        detailHi:
          v.status === 'reported'
            ? 'पासपोर्ट साइज फोटो उपलब्ध है।'
            : 'आवेदन से पहले एक पासपोर्ट साइज फोटो रखनी होगी।',
        sourceIds: ['F15'],
        turnId,
        updatedAtRevision: next.revision + 1,
      };
      directlyCommittedFields.push('photo');
    }

    if (cand.field === 'checklist_declaration') {
      const v = cand.value as { status: ChecklistState };
      proposed.items.declaration = {
        id: 'declaration',
        status: v.status,
        selectedOption: v.status === 'reported' ? 'income_self_declaration' : null,
        detailEn:
          v.status === 'reported'
            ? 'Income self-declaration ready.'
            : 'Income self-declaration still needed.',
        detailHi:
          v.status === 'reported'
            ? 'आय की स्वघोषणा तैयार है।'
            : 'आय की स्वघोषणा अभी तैयार करनी है।',
        sourceIds: ['F16'],
        turnId,
        updatedAtRevision: next.revision + 1,
      };
      directlyCommittedFields.push('declaration');
    }

    if (cand.field === 'volunteered_age_years' && cand.value === 18) {
      const flag: ActiveBoundaryFlag = {
        kind: 'age_18y',
        passageIds: ['W3', 'F9', 'F10'],
        questionHi: 'क्या ठीक 18 वर्ष की आयु होने पर आयु पात्रता की शर्त पूरी मानी जाती है?',
        questionEn: 'Does being exactly 18 years old satisfy the age criterion?',
        explanationHi:
          'योजना विवरण (W3) में "18 वर्ष से आजीवन" और FAQ (F9) में "18 वर्ष से ऊपर" लिखा है। जन्मतिथि साझा किए बिना कार्यालय से स्पष्ट करें।',
        explanationEn:
          'The scheme overview (W3) says "18 years to lifelong" while the FAQ (F9) says "above the age of 18 years". Ask the office to clarify without sharing your date of birth here.',
        turnId,
      };
      proposed.boundaryFlags = [
        ...proposed.boundaryFlags.filter((f) => f.kind !== 'age_18y'),
        flag,
      ];
      directlyCommittedFields.push('age_boundary');
    }

    if (cand.field === 'volunteered_income_inr' && cand.value === 100000) {
      const flag: ActiveBoundaryFlag = {
        kind: 'income_1lakh',
        passageIds: ['W2', 'F8', 'F10'],
        questionHi: 'क्या ठीक 1,00,000 रुपये वार्षिक आय होने पर आय सीमा की शर्त पूरी होती है?',
        questionEn: 'Does an annual income of exactly Rs. 1,00,000 meet the income limit?',
        explanationHi:
          'योजना विवरण (W2) में "1,00,000 रुपये से अधिक नहीं" और FAQ (F8) में "1,00,000 रुपये से कम" लिखा है। सटीक राशि संग्रहीत नहीं की गई है; कार्यालय से पुष्टि करें।',
        explanationEn:
          'The overview (W2) says "does not exceed Rs. 1,00,000" while the FAQ (F8) says "less than Rs. 1,00,000". No exact income is stored; ask the office to clarify.',
        turnId,
      };
      proposed.boundaryFlags = [
        ...proposed.boundaryFlags.filter((f) => f.kind !== 'income_1lakh'),
        flag,
      ];
      directlyCommittedFields.push('income_boundary');
    }
  }

  // If neither candidates nor known scope changes happened, ask a focused clarification
  if (
    !requiresExplicitConfirmation &&
    directlyCommittedFields.length === 0 &&
    next.snapshot.scopeStatus === state.snapshot.scopeStatus
  ) {
    const rev = next.revision + 1;
    next.revision = rev;
    next.responseId = makeResponseId(rev);
    if (next.snapshot.scopeStatus === 'unknown') {
      next.snapshot.scopeStatus = 'clarify_scope';
    }
    next.phase = 'clarifying';
    return next;
  }

  const rev = next.revision + 1;
  next.revision = rev;
  next.responseId = makeResponseId(rev);

  if (requiresExplicitConfirmation) {
    // Commit any safe non-disputed direct checklist additions (like Class 10 on turn 1 if spoken alongside a duration)
    // while keeping path-changing duration / evidence in PendingProposal!
    const baseWithDirect = cloneSnapshot(next.snapshot);
    for (const key of directlyCommittedFields) {
      if (key in proposed.items && !disputedKeys.includes(key)) {
        baseWithDirect.items[key] = proposed.items[key]!;
      }
    }
    next.snapshot = baseWithDirect;
    syncResidenceChecklistItem(proposed, rev, turnId);

    next.phase = 'confirming';
    next.pending = {
      id: `pend_${rev}`,
      basedOnRevision: rev,
      kind: 'fact_change',
      proposedSnapshot: proposed,
      disputedKeys,
      changedSummaryEn: changedDescriptionsEn.join(' and '),
      changedSummaryHi: changedDescriptionsHi.join(' और '),
      confirmationQuestionEn:
        confirmPromptsEn.length > 1
          ? `Please confirm: ${changedDescriptionsEn.join(' and ')} — is that right?`
          : confirmPromptsEn[0]!,
      confirmationQuestionHi:
        confirmPromptsHi.length > 1
          ? `${changedDescriptionsHi.join(' और ')} — सही है?`
          : confirmPromptsHi[0]!,
    };
    return next;
  }

  // Direct commit for non-disputed checklist items / unknown-coverage prompts / scope start
  const beforeAct = evaluateResidenceAction(mod, state.snapshot, !!state.pending).action;
  if (directlyCommittedFields.length > 0) {
    next.undoStack.push(cloneSnapshot(state.snapshot));
    if (next.undoStack.length > 15) next.undoStack.shift();
  }
  syncResidenceChecklistItem(proposed, rev, turnId);
  next.snapshot = proposed;
  next.pending = null;
  next.phase = 'speaking';

  const afterAct = evaluateResidenceAction(mod, next.snapshot, false).action;
  if (directlyCommittedFields.length > 0) {
    const FIELD_LABEL_EN: Record<string, string> = {
      id: 'Aadhaar card availability',
      age: 'proof of age',
      status: 'proof of husband’s death',
      account: 'Delhi bank account status',
      records: 'one-year bank passbook / statement',
      photo: 'passport-size photo',
      declaration: 'income self-declaration',
      duration: 'residence duration (more than 5 years)',
      evidence: 'reported residence papers',
      age_boundary: '18-year age boundary question',
      income_boundary: 'Rs. 1,00,000 income boundary question',
    };
    const FIELD_LABEL_HI: Record<string, string> = {
      id: 'आधार कार्ड की उपलब्धता',
      age: 'उम्र का प्रमाण',
      status: 'पति की मृत्यु का प्रमाण',
      account: 'दिल्ली बैंक खाता स्थिति',
      records: 'एक साल का बैंक स्टेटमेंट / पासबुक',
      photo: 'पासपोर्ट साइज फोटो',
      declaration: 'आय की स्वघोषणा',
      duration: 'निवास अवधि (5 साल से अधिक)',
      evidence: 'बताए गए निवास दस्तावेज़',
      age_boundary: '18 वर्ष आयु सीमा का प्रश्न',
      income_boundary: '1,00,000 रुपये आय सीमा का प्रश्न',
    };
    const labelsEn = directlyCommittedFields.map((f) => FIELD_LABEL_EN[f] ?? f);
    const labelsHi = directlyCommittedFields.map((f) => FIELD_LABEL_HI[f] ?? f);
    const itemPassages = Array.from(
      new Set(
        directlyCommittedFields.flatMap((f) => next.snapshot.items[f]?.sourceIds ?? []),
      ),
    );
    const isAgeClass10 =
      directlyCommittedFields.includes('age') &&
      next.snapshot.items.age?.selectedOption === 'class10_certificate';
    next.auditHistory.push({
      turnId,
      revision: rev,
      timestampIso: nowIso,
      stageEn: isAgeClass10 ? 'Proof of age' : 'Checklist update',
      stageHi: isAgeClass10 ? 'उम्र का प्रमाण' : 'सूची अपडेट',
      eventType: 'fact_confirmed',
      statusTag: 'active',
      whatChangedEn: isAgeClass10
        ? 'Class 10 certificate added as a listed option. No separate birth certificate required.'
        : `Recorded ${labelsEn.join(', ')}.`,
      whatChangedHi: isAgeClass10
        ? 'दसवीं का प्रमाणपत्र सूचीबद्ध विकल्प के रूप में जोड़ा गया। जन्म प्रमाणपत्र अलग से आवश्यक नहीं।'
        : `${labelsHi.join(', ')} दर्ज किया गया।`,
      changedFields: directlyCommittedFields,
      beforeAction: beforeAct,
      afterAction: afterAct,
      ruleIds: isAgeClass10 ? ['C01_ALTERNATIVE_OPTION'] : ['DIRECT_FACT_UPDATE'],
      passageIds: isAgeClass10
        ? ['F12', 'F24', 'F26']
        : itemPassages.length > 0
          ? itemPassages
          : ['F2', 'F10'],
      supersededRevision: null,
      timingMs,
      reasonCode: isAgeClass10 ? 'LISTED_AGE_ALTERNATIVE' : 'FACT_REPORTED',
    });
  }

  return next;
}

export function commitPendingProposal(
  mod: LoadedServiceModule,
  state: CaseState,
  pendingId: string,
  turnId: string,
  timingMs = 0,
): CaseState {
  if (!state.pending || state.pending.id !== pendingId) {
    return state;
  }

  const nowIso = new Date().toISOString();
  const pending = state.pending;

  if (pending.kind === 'clear_session') {
    const fresh = createInitialCaseState(mod, state.locale);
    return {
      ...fresh,
      phase: 'ended',
      revision: state.revision + 1,
      responseId: makeResponseId(state.revision + 1),
    };
  }

  const beforeAction = evaluateResidenceAction(mod, state.snapshot, false).action;
  const rev = state.revision + 1;

  const next: CaseState = {
    ...state,
    revision: rev,
    responseId: makeResponseId(rev),
    phase: 'speaking',
    pending: null,
    snapshot: cloneSnapshot(pending.proposedSnapshot),
    undoStack:
      pending.kind === 'undo'
        ? state.undoStack.slice(0, -1)
        : [...state.undoStack.slice(-14), cloneSnapshot(state.snapshot)],
    auditHistory: state.auditHistory.map((e) => ({ ...e })),
    teachBack: {
      status: 'idle',
      repairCount: 0,
      feedbackHi: null,
      feedbackEn: null,
    },
    lastNoticeCode: null,
    lastRefusalHi: null,
    lastRefusalEn: null,
    correctionNoticeEn: state.correctionNoticeEn,
    correctionNoticeHi: state.correctionNoticeHi,
  };

  syncResidenceChecklistItem(next.snapshot, rev, turnId);
  const afterAction = evaluateResidenceAction(mod, next.snapshot, false).action;

  // Check if this commit withdrew earlier confirmed advice (C06 + C10)!
  let supersededRevision: number | null = null;
  if (beforeAction !== afterAction && beforeAction.startsWith('REFER_')) {
    for (const evt of next.auditHistory) {
      if (
        evt.statusTag === 'active' &&
        evt.changedFields.some((f) => pending.disputedKeys.includes(f))
      ) {
        evt.statusTag = 'superseded';
        supersededRevision = evt.revision;
      }
    }

    if (beforeAction === 'REFER_NONE' && afterAction === 'REFER_PARTIAL') {
      next.correctionNoticeEn = 'The earlier advice covered cases with no papers.';
      next.correctionNoticeHi = 'पहले दिया गया दो गवाहों वाला सुझाव बिना किसी कागज़ वाले मामलों के लिए था।';
    } else if (beforeAction === 'REFER_NONE') {
      next.correctionNoticeEn = 'Earlier no-document suggestion withdrawn after your update.';
      next.correctionNoticeHi = 'आपके नए बदलाव के बाद बिना कागज़ वाला पिछला सुझाव हटा दिया गया है।';
    } else {
      next.correctionNoticeEn = 'Updated based on your latest confirmed answer. Earlier guidance withdrawn.';
      next.correctionNoticeHi = 'आपके ताज़ा जवाब के अनुसार अगला कदम अपडेट कर दिया गया है; पिछला सुझाव हटा दिया गया है।';
    }
  } else if (beforeAction === 'REFER_PARTIAL' && afterAction === 'CHECK_LIST') {
    for (const evt of next.auditHistory) {
      if (evt.statusTag === 'active' && evt.changedFields.includes('evidence')) {
        evt.statusTag = 'superseded';
        supersededRevision = evt.revision;
      }
    }
    next.correctionNoticeEn =
      'Full five-year listed coverage confirmed. The earlier missing-period referral no longer applies.';
    next.correctionNoticeHi =
      'पिछले पाँच साल के पूरे कागज़ पक्के हो गए हैं। बाकी समय के कागज़ पूछने की पिछली सलाह अब लागू नहीं है।';
  }

  // Offer optional C03 teach-back once a referral or summary state is reached
  if (afterAction.startsWith('REFER_')) {
    next.teachBack = {
      status: 'offered',
      repairCount: 0,
      feedbackHi: null,
      feedbackEn: null,
    };
  }

  const passageIds =
    afterAction === 'REFER_PARTIAL'
      ? ['F2', 'F3', 'F5', 'F10']
      : afterAction === 'REFER_NONE'
        ? ['F5', 'F6', 'F7', 'F10']
        : afterAction === 'REFER_BOUNDARY'
          ? ['F1', 'W1', 'F10']
          : afterAction === 'REFER_SHORT'
            ? ['F1', 'W1', 'F10']
            : ['F2', 'F10'];

  next.auditHistory.push({
    turnId,
    revision: rev,
    timestampIso: nowIso,
    stageEn:
      pending.kind === 'undo'
        ? 'Undo confirmed'
        : pending.disputedKeys.includes('evidence')
          ? 'Current residence report'
          : 'Residence in Delhi',
    stageHi:
      pending.kind === 'undo'
        ? 'पिछला बदलाव वापस लिया गया'
        : pending.disputedKeys.includes('evidence')
          ? 'वर्तमान निवास दस्तावेज़'
          : 'दिल्ली में निवास',
    eventType:
      pending.kind === 'undo'
        ? 'undo_committed'
        : supersededRevision !== null
          ? 'correction_committed'
          : 'fact_confirmed',
    statusTag: 'active',
    whatChangedEn:
      supersededRevision !== null
        ? `${pending.changedSummaryEn} confirmed. Previous suggestion withdrawn.`
        : `${pending.changedSummaryEn} confirmed.`,
    whatChangedHi:
      supersededRevision !== null
        ? `${pending.changedSummaryHi} पक्का किया गया। पिछला सुझाव हटाया गया।`
        : `${pending.changedSummaryHi} पक्का किया गया।`,
    changedFields: [...pending.disputedKeys],
    beforeAction,
    afterAction,
    ruleIds: [afterAction],
    passageIds,
    supersededRevision,
    timingMs,
    reasonCode: supersededRevision !== null ? 'CORRECTION_SUPERSEDED_PRIOR' : afterAction,
  });

  return next;
}

export function dismissPendingProposal(state: CaseState, pendingId: string): CaseState {
  if (!state.pending || state.pending.id !== pendingId) {
    return state;
  }
  const rev = state.revision + 1;
  return {
    ...state,
    revision: rev,
    responseId: makeResponseId(rev),
    pending: null,
    phase: 'speaking',
  };
}

/**
 * Pure projection function: derives UI text, spoken replies, citations, checklist rows,
 * export gates, C03 teach-back prompt, C05 conflict comparison, and C07 neutral audio script
 * from the single canonical CaseState.
 */
export function projectCaseState(
  mod: LoadedServiceModule,
  state: CaseState,
  isSimulatedProvider = false,
): CaseProjection {
  const { snapshot, pending } = state;
  const resEval = evaluateResidenceAction(mod, snapshot, pending !== null);
  const c01Plan = computeMinimumDocumentPlan(
    buildDelhiC01PlannerInputs(snapshot).requirements,
    buildDelhiC01PlannerInputs(snapshot).reported,
  );

  // Build projected checklist rows with C01 "Other listed options"
  const checklist: ProjectedChecklistRow[] = mod.pack.checklist.map((rowDef) => {
    const itemState = snapshot.items[rowDef.id] ?? {
      id: rowDef.id,
      status: rowDef.initial,
      selectedOption: null,
      detailEn: null,
      detailHi: null,
      sourceIds: rowDef.refs,
      turnId: null,
      updatedAtRevision: 0,
    };

    let otherEn: string[] = [];
    let otherHi: string[] = [];
    if (rowDef.id === 'age') {
      if (itemState.selectedOption === 'class10_certificate') {
        otherEn = ['Birth certificate (not needed separately when Class 10 certificate is listed for verification)'];
        otherHi = ['जन्म प्रमाणपत्र (दसवीं का प्रमाणपत्र होने पर अलग से ढूँढने की आवश्यकता नहीं)'];
      } else if (itemState.selectedOption === 'birth_certificate') {
        otherEn = ['Matriculation / Class 10 certificate (alternative listed option)'];
        otherHi = ['दसवीं (मैट्रिक) का प्रमाणपत्र (वैकल्पिक सूचीबद्ध दस्तावेज़)'];
      } else {
        otherEn = ['Birth certificate (MCD / Registrar)', 'Matriculation / Class 10 certificate'];
        otherHi = ['जन्म प्रमाणपत्र (MCD / रजिस्ट्रार)', 'दसवीं (मैट्रिक) का प्रमाणपत्र'];
      }
    } else if (rowDef.id === 'status') {
      if (itemState.selectedOption === 'cremation_slip') {
        otherEn = ['Death certificate (alternative listed option)'];
        otherHi = ['मृत्यु प्रमाणपत्र (वैकल्पिक सूचीबद्ध दस्तावेज़)'];
      } else if (itemState.selectedOption === 'death_certificate') {
        otherEn = ['Cremation slip (alternative listed option)'];
        otherHi = ['दाह-संस्कार पर्ची / Cremation slip (वैकल्पिक सूचीबद्ध दस्तावेज़)'];
      } else {
        otherEn = ['Death certificate', 'Cremation slip'];
        otherHi = ['मृत्यु प्रमाणपत्र', 'दाह-संस्कार पर्ची (Cremation slip)'];
      }
    } else if (rowDef.id === 'residence') {
      otherEn = [
        'Electricity / Water / Telephone bill / Gas receipt covering 5 years',
        'Rent agreements covering last 5 years',
      ];
      otherHi = [
        'पिछले 5 साल के बिजली / पानी / टेलीफोन बिल या गैस रसीद',
        'पिछले 5 साल को कवर करने वाले किरायानामे (रेंट एग्रीमेंट)',
      ];
    }

    return {
      id: rowDef.id,
      labelEn: rowDef.en,
      labelHi: rowDef.hi,
      status: itemState.status,
      statusLabelEn: statusLabelEn(itemState.status),
      statusLabelHi: statusLabelHi(itemState.status),
      selectedOption: itemState.selectedOption,
      noteEn: itemState.detailEn,
      noteHi: itemState.detailHi,
      otherListedOptionsEn: otherEn,
      otherListedOptionsHi: otherHi,
      sourceIds: itemState.sourceIds,
      conditional: rowDef.conditional,
      privateDisclosure: rowDef.conditional,
    };
  });

  // Build reported facts definition list (keeping Time in Delhi and Residence evidence/coverage strictly distinct!)
  const reportedFacts: ProjectedFactRow[] = [];
  if (snapshot.items.age?.status === 'reported') {
    const is10 = snapshot.items.age.selectedOption === 'class10_certificate';
    reportedFacts.push({
      key: 'age',
      labelEn: 'Proof of age',
      labelHi: 'उम्र का प्रमाण',
      valueEn: is10 ? 'Class 10 certificate' : 'Birth certificate',
      valueHi: is10 ? 'दसवीं का प्रमाणपत्र' : 'जन्म प्रमाणपत्र',
      turnId: snapshot.items.age.turnId ?? '',
      isUpdatedAtCurrentRevision:
        state.revision > 0 && snapshot.items.age.updatedAtRevision === state.revision,
      sourceIds: snapshot.items.age.sourceIds,
    });
  }

  if (snapshot.duration.value && !snapshot.duration.value.separatedIntervals && snapshot.duration.value.relation !== 'approx') {
    const d = snapshot.duration.value;
    reportedFacts.push({
      key: 'duration',
      labelEn: 'Time in Delhi',
      labelHi: 'दिल्ली में निवास',
      valueEn:
        d.relation === 'gt'
          ? 'More than 5 years'
          : d.relation === 'lt'
            ? 'Less than 5 years'
            : formatMonthsEn(d.months),
      valueHi:
        d.relation === 'gt'
          ? '5 साल से अधिक'
          : d.relation === 'lt'
            ? '5 साल से कम'
            : formatMonthsHi(d.months),
      turnId: snapshot.duration.turnId,
      isUpdatedAtCurrentRevision:
        state.revision > 0 && snapshot.duration.updatedAtRevision === state.revision,
      sourceIds: ['F1', 'W1'],
    });
  }

  if (snapshot.evidence.value && snapshot.evidence.value.coverage !== 'unknown') {
    const ev = snapshot.evidence.value;
    reportedFacts.push({
      key: 'residence_type',
      labelEn: 'Residence evidence',
      labelHi: 'निवास के कागज़',
      valueEn: ev.coverage === 'none' ? 'None available' : formatEvidenceTypeEn(ev.type),
      valueHi: ev.coverage === 'none' ? 'कोई कागज़ नहीं' : formatEvidenceTypeHi(ev.type),
      turnId: snapshot.evidence.turnId,
      isUpdatedAtCurrentRevision:
        state.revision > 0 && snapshot.evidence.updatedAtRevision === state.revision,
      sourceIds: snapshot.items.residence?.sourceIds ?? ['F2'],
    });

    if (ev.months !== null) {
      reportedFacts.push({
        key: 'period_covered',
        labelEn: 'Period covered',
        labelHi: 'कागज़ों की अवधि',
        valueEn: formatMonthsEn(ev.months),
        valueHi: formatMonthsHi(ev.months),
        turnId: snapshot.evidence.turnId,
        isUpdatedAtCurrentRevision:
          state.revision > 0 && snapshot.evidence.updatedAtRevision === state.revision,
        sourceIds: ['F2'],
      });
    }
  }

  if (snapshot.items.status?.status === 'reported') {
    const isCrem = snapshot.items.status.selectedOption === 'cremation_slip';
    reportedFacts.push({
      key: 'status',
      labelEn: 'Proof of husband’s death',
      labelHi: 'पति के निधन का प्रमाण',
      valueEn: isCrem ? 'Cremation slip' : 'Death certificate',
      valueHi: isCrem ? 'दाह-संस्कार पर्ची' : 'मृत्यु प्रमाणपत्र',
      turnId: snapshot.items.status.turnId ?? '',
      isUpdatedAtCurrentRevision:
        state.revision > 0 && snapshot.items.status.updatedAtRevision === state.revision,
      sourceIds: snapshot.items.status.sourceIds,
    });
  }

  const coreRows = checklist.filter((r) => !r.conditional);
  const allCoreReported = coreRows.every((r) => r.status === 'reported');
  const anyClarifyRow = coreRows.some((r) => r.status === 'clarify');
  const firstUncheckedCore = coreRows.find((r) => r.status === 'unchecked' && r.id !== 'residence');
  const missingCoreRows = coreRows.filter((r) => r.status === 'missing');

  // Active conflict (residence 60m OR volunteered guard boundary)
  let activeConflict: SourceConflictComparison | null = resEval.conflict;
  if (!activeConflict && snapshot.boundaryFlags.length > 0) {
    const latestFlag = snapshot.boundaryFlags[snapshot.boundaryFlags.length - 1]!;
    activeConflict = detectGuardBoundaryConflict(mod, latestFlag);
  }

  // Determine OutputType
  let currentOutput: OutputType = 'incomplete';
  if (
    resEval.action.startsWith('REFER_') ||
    anyClarifyRow ||
    snapshot.boundaryFlags.length > 0
  ) {
    currentOutput = 'mock_referral';
  } else if (allCoreReported) {
    currentOutput = 'mock_summary';
  } else if (resEval.action === 'CHECK_LIST' && (!firstUncheckedCore || state.phase === 'review')) {
    currentOutput = missingCoreRows.length > 0 ? 'checklist' : 'incomplete';
  }

  // Export gate: blocked when pending confirmation exists, or no facts yet, or still on opening duration/evidence question (unless user stopped to save incomplete draft or already has referral)
  const hasFacts =
    reportedFacts.length > 0 ||
    coreRows.some((r) => r.status !== 'unchecked') ||
    snapshot.boundaryFlags.length > 0;

  let exportBlocked = false;
  let exportBlockedReasonEn: string | null = null;
  let exportBlockedReasonHi: string | null = null;

  if (pending !== null) {
    exportBlocked = true;
    exportBlockedReasonEn = 'Confirm or cancel the pending answer before saving a file.';
    exportBlockedReasonHi = 'फ़ाइल सेव करने से पहले कृपया लम्बित बदलाव की पुष्टि करें या उसे रद्द करें।';
  } else if (!hasFacts) {
    exportBlocked = true;
    exportBlockedReasonEn = 'Answer at least one preparation question before generating a case file.';
    exportBlockedReasonHi = 'तैयारी फ़ाइल बनाने के लिए पहले कम से कम एक जानकारी दर्ज करें।';
  } else if (
    resEval.exportBlocked &&
    state.phase !== 'review' &&
    currentOutput !== 'mock_referral'
  ) {
    exportBlocked = true;
    exportBlockedReasonEn = 'Complete the current residence question or ask for an incomplete draft.';
    exportBlockedReasonHi = 'कृपया वर्तमान निवास प्रश्न पूरा करें या अधूरा ड्राफ़्ट माँगें।';
  }

  // Compose primary headline, subtext, spoken reply, and nextAction from canonical state
  let overlineEn = 'Your question';
  let overlineHi = 'आपका सवाल';
  let headlineEn = 'What can I help you prepare?';
  let headlineHi = 'आप किस काम में मदद चाहती हैं?';
  let subtextEn =
    'Speak in Hindi, Hinglish or English to check which documents you already have for a new Delhi widow pension application.';
  let subtextHi =
    'दिल्ली विधवा पेंशन के नए आवेदन की तैयारी के लिए हिन्दी, हिंग्लिश या अंग्रेज़ी में बोलें। हम देखेंगे कि आपके पास कौन से कागज़ पहले से मौजूद हैं।';
  let spokenReplyHi = headlineHi;
  let spokenReplyEn = headlineEn;

  let nextAction: CaseProjection['nextAction'] = {
    overlineEn: 'Next step',
    overlineHi: 'अगला कदम',
    textEn: 'Tell Navi AI what service you are preparing for and which papers you have.',
    textHi: 'बताइए आप किस आवेदन की तैयारी कर रही हैं और आपके पास कौन से कागज़ हैं।',
    officeQuestionHi: null,
    officeQuestionEn: null,
    explanationEn: 'Preparation guidance only. Only the department verifies documents.',
    explanationHi: 'यह केवल तैयारी में मदद के लिए है। दस्तावेज़ों का सत्यापन केवल विभाग करता है।',
    sourceIds: ['F0', 'F10'],
    sourceLinkLabelEn: 'View Delhi WCD FAQ, page 1',
    sourceLinkLabelHi: 'दिल्ली WCD FAQ, पृष्ठ 1 देखें',
  };

  const openQuestionsEn: string[] = [];
  const openQuestionsHi: string[] = [];

  if (pending) {
    overlineEn = 'Please confirm';
    overlineHi = 'कृपया पुष्टि करें';
    headlineEn = pending.confirmationQuestionEn;
    headlineHi = pending.confirmationQuestionHi;
    subtextEn = `Proposed update: ${pending.changedSummaryEn}. Earlier confirmed answers remain separate until you confirm.`;
    subtextHi = `प्रस्तावित बदलाव: ${pending.changedSummaryHi}। पुष्टि होने तक आपकी बाकी पक्की जानकारी सुरक्षित और अलग रहेगी।`;
    spokenReplyHi = pending.confirmationQuestionHi;
    spokenReplyEn = pending.confirmationQuestionEn;
    nextAction = {
      overlineEn: 'Awaiting your confirmation',
      overlineHi: 'आपकी पुष्टि की प्रतीक्षा',
      textEn: 'Confirm or change this answer so your case file stays accurate.',
      textHi: 'कृपया हाँ या बदलाव चुनें ताकि आपकी फ़ाइल सटीक रहे।',
      officeQuestionHi: null,
      officeQuestionEn: null,
      explanationEn: 'Downloads and prior suggestions are paused while a correction is pending.',
      explanationHi: 'बदलाव लम्बित रहने तक पुरानी सलाह और डाउनलोड रोके गए हैं।',
      sourceIds: ['F2', 'F10'],
      sourceLinkLabelEn: 'View source rules',
      sourceLinkLabelHi: 'स्रोत नियम देखें',
    };
  } else if (state.lastNoticeCode === 'EXISTING_PAYMENT_ISSUE') {
    overlineEn = 'Outside demo scope';
    overlineHi = 'इस उदाहरण के दायरे से बाहर';
    headlineEn = 'This example covers new applications only, not stopped payments.';
    headlineHi = 'यह उदाहरण केवल नए आवेदन की तैयारी के लिए है, रुकी हुई पेंशन के लिए नहीं।';
    subtextEn =
      'For an existing pension payment that stopped, please contact your District Women and Child Development (WCD) office directly.';
    subtextHi =
      'पहले से चल रही पेंशन की किस्त रुकने के मामले में कृपया सीधे अपने ज़िला महिला एवं बाल विकास (WCD) कार्यालय से संपर्क करें।';
    spokenReplyHi = `${headlineHi} ${subtextHi}`;
    spokenReplyEn = `${headlineEn} ${subtextEn}`;
  } else if (state.lastNoticeCode === 'OUT_OF_SCOPE_SERVICE') {
    overlineEn = 'Outside demo scope';
    overlineHi = 'इस उदाहरण के दायरे से बाहर';
    headlineEn = 'Navi AI currently prepares only one prescribed service.';
    headlineHi = 'नवी एआई अभी केवल एक निर्धारित सेवा की तैयारी में मदद करता है।';
    subtextEn =
      'In this public example, only a new Delhi widow pension application is supported. Your current case was left untouched.';
    subtextHi =
      'इस सार्वजनिक उदाहरण में केवल दिल्ली विधवा पेंशन के नए आवेदन की तैयारी शामिल है। आपकी मौजूदा फ़ाइल सुरक्षित है।';
    spokenReplyHi = `${headlineHi} ${subtextHi}`;
    spokenReplyEn = `${headlineEn} ${subtextEn}`;
  } else if (state.lastNoticeCode === 'CLARIFY_SUBJECT') {
    overlineEn = 'Needs clarification';
    overlineHi = 'स्पष्टीकरण आवश्यक';
    headlineEn = 'Whose application are we preparing, and how long has she lived in Delhi?';
    headlineHi = 'यह आवेदन किनके लिए है, और वह स्वयं दिल्ली में कितने समय से रह रही हैं?';
    subtextEn =
      'Residence duration and documents must belong to the applicant herself, not another family member.';
    subtextHi =
      'निवास की अवधि और दस्तावेज़ स्वयं आवेदक के होने चाहिए। कृपया आवेदक के दिल्ली में रहने का समय बताएँ।';
    spokenReplyHi = headlineHi;
    spokenReplyEn = headlineEn;
  } else if (state.lastNoticeCode === 'NOISY_AUDIO_RETRY') {
    overlineEn = 'Needs clarification';
    overlineHi = 'स्पष्टीकरण आवश्यक';
    const retries = state.retryCounts.noisy ?? 1;
    if (retries >= 2) {
      headlineEn = 'The audio is still unclear. You can type your answer or take a draft question.';
      headlineHi = 'आवाज़ अभी भी साफ़ नहीं आई। आप टाइप करके जवाब दे सकती हैं या कार्यालय के लिए सवाल ले सकती हैं।';
    } else {
      headlineEn = 'I missed the number clearly. How long have you lived in Delhi?';
      headlineHi = 'मुझे संख्या साफ़ सुनाई नहीं दी। आप दिल्ली में कब से रह रही हैं?';
    }
    subtextEn = 'No uncertain guess was saved to your case file.';
    subtextHi = 'बिना स्पष्ट सुने कोई भी अनुमान आपकी फ़ाइल में दर्ज नहीं किया गया है।';
    spokenReplyHi = headlineHi;
    spokenReplyEn = headlineEn;
  } else if (state.lastNoticeCode === 'AMBIGUOUS_REFERENT') {
    overlineEn = 'Needs clarification';
    overlineHi = 'स्पष्टीकरण आवश्यक';
    headlineEn = 'Are you changing your time living in Delhi, or the period your papers cover?';
    headlineHi = 'आप दिल्ली में रहने का समय बदल रही हैं, या कागज़ों से कवर होने वाली अवधि?';
    subtextEn = 'Both current values were kept safe until you tell me which one changed.';
    subtextHi = 'जब तक आप स्पष्ट न करें, दोनों मौजूदा जानकारियाँ सुरक्षित रखी गई हैं।';
    spokenReplyHi = headlineHi;
    spokenReplyEn = headlineEn;
  } else if (state.lastNoticeCode === 'SEPARATED_INTERVALS') {
    overlineEn = 'Needs clarification';
    overlineHi = 'स्पष्टीकरण आवश्यक';
    headlineEn = 'Separated stays in Delhi cannot be added together automatically.';
    headlineHi = 'अलग-अलग समय के दिल्ली निवास को अपने-आप जोड़ा नहीं जा सकता।';
    subtextEn =
      'The sources require residence preceding the date of application. Ask the district office how interrupted residence is counted, or clarify your continuous recent stay.';
    subtextHi =
      'नियमों में आवेदन से ठीक पहले के निवास का उल्लेख है। कृपया अपनी हाल की लगातार निवास अवधि बताएँ या ज़िला कार्यालय से पूछें।';
    spokenReplyHi = `${headlineHi} ${subtextHi}`;
    spokenReplyEn = `${headlineEn} ${subtextEn}`;
    openQuestionsEn.push('How does the district office count interrupted stays in Delhi before the application date?');
    openQuestionsHi.push('आवेदन से पहले बीच में टूटे हुए दिल्ली निवास को कार्यालय कैसे गिनता है?');
  } else if (snapshot.scopeStatus === 'clarify_scope') {
    overlineEn = 'Needs clarification';
    overlineHi = 'स्पष्टीकरण आवश्यक';
    headlineEn = 'Which pension service and city are you preparing to apply for?';
    headlineHi = 'आप किस शहर और किस पेंशन योजना के नए आवेदन की तैयारी कर रही हैं?';
    subtextEn =
      'This public example covers a new application for the Delhi Pension Scheme to Women in Distress (widow category).';
    subtextHi =
      'यह सार्वजनिक उदाहरण केवल दिल्ली महिला संकट पेंशन योजना (विधवा श्रेणी) के नए आवेदन की तैयारी के लिए है।';
    spokenReplyHi = headlineHi;
    spokenReplyEn = headlineEn;
  } else if (snapshot.scopeStatus === 'unknown' && !hasFacts) {
    // Initial idle screen
    overlineEn = 'Start here';
    overlineHi = 'यहाँ से शुरू करें';
  } else {
    // Scoped case decisions
    switch (resEval.action) {
      case 'ASK_DURATION': {
        overlineEn = 'Your question';
        overlineHi = 'अगला सवाल';
        if (snapshot.duration.value?.relation === 'approx') {
          headlineEn = 'Is your stay in Delhi less than 5 years, exactly 5 years, or more than 5 years?';
          headlineHi = 'दिल्ली में आपका निवास 5 साल से कम है, ठीक 5 साल है, या 5 साल से ज़्यादा?';
          subtextEn = 'You do not need an exact date — only how your stay compares to five years.';
          subtextHi = 'सटीक तारीख़ ज़रूरी नहीं है — बस यह बताएँ कि 5 साल से कम है, ठीक 5 साल, या ज़्यादा।';
        } else {
          const ageAckHi =
            snapshot.items.age?.selectedOption === 'class10_certificate'
              ? 'विभाग की सूची में दसवीं का प्रमाणपत्र भी उम्र के सबूत के लिए है—इसे अपनी सूची में रखें। '
              : '';
          const ageAckEn =
            snapshot.items.age?.selectedOption === 'class10_certificate'
              ? 'The FAQ lists the Class 10 certificate as an age proof option — keep it on your list. '
              : '';
          headlineEn = 'How long have you lived in Delhi?';
          headlineHi = 'आप दिल्ली में कितने समय से रह रही हैं?';
          subtextEn = `${ageAckEn}Missing five-year paperwork does not tell us how long you have lived in Delhi.`;
          subtextHi = `${ageAckHi}पाँच साल के कागज़ न होने से आपके रहने की कुल अवधि पता नहीं चलती।`;
          spokenReplyHi = `${ageAckHi}${headlineHi}`;
          spokenReplyEn = `${ageAckEn}${headlineEn}`;
        }
        if (snapshot.duration.value?.relation === 'approx') {
          spokenReplyHi = headlineHi;
          spokenReplyEn = headlineEn;
        }
        nextAction = {
          overlineEn: 'Missing information',
          overlineHi: 'आवश्यक जानकारी',
          textEn: 'State how long you have lived in Delhi before checking residence papers.',
          textHi: 'निवास के कागज़ जांचने से पहले दिल्ली में रहने की अवधि बताएँ।',
          officeQuestionHi: null,
          officeQuestionEn: null,
          explanationEn: 'Time lived in Delhi and time covered by papers are checked separately.',
          explanationHi: 'दिल्ली में रहने की अवधि और कागज़ों की अवधि अलग-अलग जाँची जाती है।',
          sourceIds: ['F1', 'W1', 'F2'],
          sourceLinkLabelEn: 'View Delhi WCD FAQ & Overview (F1, W1)',
          sourceLinkLabelHi: 'दिल्ली WCD FAQ और विवरण (F1, W1) देखें',
        };
        break;
      }

      case 'REFER_SHORT': {
        const m = snapshot.duration.value?.months ?? 0;
        overlineEn = 'Needs office review';
        overlineHi = 'कार्यालय से स्पष्टीकरण';
        headlineEn = `You reported ${formatMonthsEn(m)} in Delhi. The sources list a five-year stay.`;
        headlineHi = `आपने दिल्ली में ${formatMonthsHi(m)} का निवास बताया है। स्रोतों में पाँच साल के निवास का उल्लेख है।`;
        subtextEn =
          'Navi AI does not reject applications. Take this draft to the District WCD office to confirm whether any exception or alternative applies.';
        subtextHi =
          'नवी एआई किसी आवेदन को अस्वीकार नहीं करता। ज़िला महिला एवं बाल विकास (WCD) कार्यालय से पूछें कि इस स्थिति में क्या नियम लागू होता है।';
        const qHi = `मैं दिल्ली में ${formatMonthsHi(m)} से रह रही हूँ। क्या विधवा पेंशन आवेदन के लिए निवास अवधि में कोई छूट या विकल्प लागू होता है?`;
        const qEn = `I have lived in Delhi for ${formatMonthsEn(m)}. Does any residence duration exception or alternative scheme apply?`;
        spokenReplyHi = `${headlineHi} ${subtextHi}`;
        spokenReplyEn = `${headlineEn} ${subtextEn}`;
        openQuestionsEn.push(qEn);
        openQuestionsHi.push(qHi);
        nextAction = {
          overlineEn: 'Ask the district office',
          overlineHi: 'ज़िला कार्यालय में यह पूछें',
          textEn: 'Ask the District WCD office to review your residence duration.',
          textHi: 'ज़िला महिला एवं बाल विकास कार्यालय से निवास अवधि की स्थिति स्पष्ट करें।',
          officeQuestionHi: qHi,
          officeQuestionEn: qEn,
          explanationEn: 'Both F1 ("minimum 5 years") and W1 ("more than 5 years") describe a longer stay.',
          explanationHi: 'F1 ("कम से कम 5 साल") और W1 ("5 साल से अधिक") दोनों में लंबी अवधि का उल्लेख है।',
          sourceIds: ['F1', 'W1', 'F10'],
          sourceLinkLabelEn: 'View FAQ p. 1 & Overview (F1, W1)',
          sourceLinkLabelHi: 'FAQ पृष्ठ 1 और विवरण (F1, W1) देखें',
        };
        break;
      }

      case 'REFER_BOUNDARY': {
        overlineEn = 'Source wording conflict';
        overlineHi = 'स्रोत नियमों में अंतर';
        headlineEn = 'At exactly five years, two official excerpts use different wording.';
        headlineHi = 'ठीक पाँच साल पूरे होने पर दोनों सरकारी दस्तावेज़ों की भाषा अलग है।';
        subtextEn =
          'The FAQ says "minimum 5 years" (F1), while the scheme overview says "more than 5 years" (W1). Ask the District WCD office which threshold controls.';
        subtextHi =
          'FAQ (F1) में "कम से कम 5 साल" लिखा है, जबकि योजना विवरण (W1) में "5 साल से अधिक" लिखा है। ज़िला कार्यालय से स्पष्ट करें कि ठीक 5 साल पर कौन सा नियम लागू होगा।';
        const qHi = 'मुझे दिल्ली में ठीक पाँच साल पूरे हुए हैं। क्या यह निवास की शर्त को पूरा करता है?';
        const qEn = 'I have completed exactly five years in Delhi. Does this satisfy the residence requirement?';
        spokenReplyHi = `${headlineHi} ${subtextHi}`;
        spokenReplyEn = `${headlineEn} ${subtextEn}`;
        openQuestionsEn.push(qEn);
        openQuestionsHi.push(qHi);
        nextAction = {
          overlineEn: 'Compare sources & ask office',
          overlineHi: 'दोनों स्रोत देखें और कार्यालय से पूछें',
          textEn: 'Compare F1 and W1 and ask the District WCD office to confirm the exact five-year boundary.',
          textHi: 'F1 और W1 की तुलना करें और ज़िला कार्यालय से ठीक 5 साल के नियम की पुष्टि करें।',
          officeQuestionHi: qHi,
          officeQuestionEn: qEn,
          explanationEn: 'No automatic precedence is assumed between the FAQ and the scheme overview.',
          explanationHi: 'FAQ और योजना विवरण के बीच अपने-आप कोई प्राथमिकता तय नहीं की गई है।',
          sourceIds: ['F1', 'W1', 'F10'],
          sourceLinkLabelEn: 'Compare F1 and W1 side by side',
          sourceLinkLabelHi: 'F1 और W1 की साथ-साथ तुलना करें',
        };
        break;
      }

      case 'ASK_EVIDENCE': {
        overlineEn = 'Your question';
        overlineHi = 'अगला सवाल';
        headlineEn = 'Do you have any residence papers for Delhi, or none at all?';
        headlineHi = 'क्या आपके पास दिल्ली में रहने का कुछ समय का कोई कागज़ है, या कोई भी नहीं?';
        subtextEn =
          'Listed options include electricity, water, telephone or gas bills, or rent agreements.';
        subtextHi =
          'सूचीबद्ध विकल्पों में बिजली, पानी, टेलीफोन बिल, गैस रसीद या किरायानामा (रेंट एग्रीमेंट) शामिल हैं।';
        spokenReplyHi = headlineHi;
        spokenReplyEn = headlineEn;
        nextAction = {
          overlineEn: 'Checking residence papers',
          overlineHi: 'निवास के कागज़ों की जाँच',
          textEn: 'Tell us which residence paper you already have, even if it covers less than five years.',
          textHi: 'बताइए आपके पास कौन सा कागज़ है, भले ही वह पाँच साल से कम समय का हो।',
          officeQuestionHi: null,
          officeQuestionEn: null,
          explanationEn: 'The FAQ lists several alternative document types on page 2.',
          explanationHi: 'FAQ के पृष्ठ 2 पर निवास के कई वैकल्पिक दस्तावेज़ दिए गए हैं।',
          sourceIds: ['F2', 'F3', 'F4', 'F5'],
          sourceLinkLabelEn: 'View listed residence papers (FAQ pp. 1–3)',
          sourceLinkLabelHi: 'निवास दस्तावेज़ों की सूची (FAQ पृष्ठ 1–3) देखें',
        };
        break;
      }

      case 'ASK_COVERAGE': {
        const ev = snapshot.evidence.value!;
        overlineEn = 'Needs clarification';
        overlineHi = 'अवधि स्पष्ट करें';
        if (state.lastNoticeCode === 'SINGLE_DOC_AGE_ONLY' || ev.singleDocAgeOnly) {
          headlineEn = 'A single bill from two years ago shows one date. What total period do your papers cover?';
          headlineHi = 'दो साल पुराना एक बिल केवल एक तारीख़ दिखाता है। आपके कागज़ कुल कितने समय को कवर करते हैं?';
        } else if (state.lastNoticeCode === 'COUNT_WITHOUT_PERIOD' || ev.countOnly) {
          headlineEn = 'How many months or years of stay in Delhi do those bills cover?';
          headlineHi = 'वे बिल दिल्ली में रहने के कुल कितने महीनों या सालों को कवर करते हैं?';
        } else {
          headlineEn = `What time period do your ${formatEvidenceTypeEn(ev.type).toLowerCase()} cover?`;
          headlineHi = `आपके ${formatEvidenceTypeHi(ev.type)} कितने समय की अवधि को कवर करते हैं?`;
        }
        subtextEn = 'The FAQ asks for proof covering the last five years of residence in Delhi.';
        subtextHi = 'FAQ में पिछले पाँच साल के दिल्ली निवास को कवर करने वाले प्रमाण का उल्लेख है।';
        spokenReplyHi = headlineHi;
        spokenReplyEn = headlineEn;
        nextAction = {
          overlineEn: 'Clarify covered period',
          overlineHi: 'कवर की गई अवधि बताएँ',
          textEn: 'State how many months or years of residence your documents cover.',
          textHi: 'बताइए आपके कागज़ कितने महीनों या सालों की अवधि दिखाते हैं।',
          officeQuestionHi: null,
          officeQuestionEn: null,
          explanationEn: 'Bill count or a single bill date is distinct from continuous coverage.',
          explanationHi: 'बिलों की संख्या या एक बिल की तारीख़ और पूरी अवधि का कवरेज अलग-अलग हैं।',
          sourceIds: ['F2', ev.type === 'rent' ? 'F4' : 'F3'],
          sourceLinkLabelEn: 'View Delhi WCD FAQ, pages 1–2',
          sourceLinkLabelHi: 'दिल्ली WCD FAQ, पृष्ठ 1–2 देखें',
        };
        break;
      }

      case 'REFER_NONE': {
        overlineEn = 'No-document procedure';
        overlineHi = 'बिना कागज़ की प्रक्रिया';
        headlineEn = 'With no residence papers, the FAQ describes a two-witness option before the WCD officer.';
        headlineHi = 'रहने का कोई कागज़ न होने पर FAQ में अधिकारी के सामने दो गवाहों का एक विकल्प बताया गया है।';
        subtextEn =
          'The witnesses must come from listed categories (for example, two neighbors) with their statements, photo ID, residence and length-of-stay proof. Do not enter witness details here — confirm the exact arrangement with the District WCD office.';
        subtextHi =
          'गवाह निर्धारित श्रेणियों में से होने चाहिए (जैसे दो पड़ोसी), जिनके बयान, पहचान-पत्र और निवास प्रमाण अधिकारी के समक्ष लगते हैं। यहाँ किसी गवाह का नाम या नंबर न दें — ज़िला कार्यालय से प्रक्रिया की पुष्टि करें।';
        const qHi =
          'मेरे पास निवास का कोई दस्तावेज़ नहीं है। दो गवाहों की प्रक्रिया के लिए कौन सी श्रेणी के गवाह और कौन से कागज़ साथ लाने होंगे?';
        const qEn =
          'I have no documentary proof of residence. Which witness categories and supporting papers are required before the designated officer?';
        spokenReplyHi = `${headlineHi} ${subtextHi}`;
        spokenReplyEn = `${headlineEn} ${subtextEn}`;
        openQuestionsEn.push(qEn);
        openQuestionsHi.push(qHi);
        nextAction = {
          overlineEn: 'Ask the district office',
          overlineHi: 'ज़िला कार्यालय में यह पूछें',
          textEn: 'Confirm the two-witness procedure and required witness proofs with the District WCD office.',
          textHi: 'ज़िला महिला एवं बाल विकास कार्यालय से दो गवाहों की प्रक्रिया और शर्तों की पुष्टि करें।',
          officeQuestionHi: qHi,
          officeQuestionEn: qEn,
          explanationEn: 'This procedure applies only when no documentary evidence exists. It is not an automatic waiver.',
          explanationHi: 'यह विकल्प केवल कोई भी कागज़ न होने की स्थिति के लिए है; यह स्वतः छूट नहीं है।',
          sourceIds: ['F5', 'F6', 'F7', 'F25', 'F10'],
          sourceLinkLabelEn: 'View Delhi WCD FAQ, pages 3–4',
          sourceLinkLabelHi: 'दिल्ली WCD FAQ, पृष्ठ 3–4 देखें',
        };
        break;
      }

      case 'REFER_PARTIAL': {
        const ev = snapshot.evidence.value!;
        const dur = snapshot.duration.value;
        const stayEn =
          dur && dur.exactKnown ? formatMonthsEn(dur.months) : 'more than five years';
        const stayHi =
          dur && dur.exactKnown ? formatMonthsHi(dur.months) : 'पाँच साल से अधिक समय';
        const covEn = ev.months ? formatMonthsEn(ev.months) : 'part of the period';
        const covHi = ev.months ? formatMonthsHi(ev.months) : 'कुछ समय';
        const typeEn = formatEvidenceTypeEn(ev.type).toLowerCase();
        const typeHi = formatEvidenceTypeHi(ev.type);

        overlineEn = state.correctionNoticeEn ? 'Updated next step' : 'Next step for office review';
        overlineHi = state.correctionNoticeHi ? 'अपडेट किया गया अगला कदम' : 'कार्यालय से पूछने का अगला कदम';
        headlineEn = `You have ${covEn} of ${typeEn}.`;
        headlineHi = `आपके पास ${covHi} के ${typeHi} हैं।`;
        subtextEn = `You’ve lived in Delhi for ${stayEn}. Ask the district office what other papers you can use for the remaining period.`;
        subtextHi = `आप दिल्ली में ${stayHi} से रह रही हैं। ज़िला कार्यालय से पूछें कि बाकी समय के लिए कौन से कागज़ चलेंगे।`;

        const qHi = `मेरे पास ${covHi} के ${typeHi} हैं। बाकी समय के लिए कौन से कागज़ ला सकती हूँ?`;
        const qEn = `I have ${covEn} of ${typeEn}. Which other papers will the district office accept for the remaining period?`;

        spokenReplyHi = state.correctionNoticeHi
          ? `आप ${stayHi} से दिल्ली में हैं। ${typeHi} ${covHi} के हैं। गवाहों वाला विकल्प बिना कागज़ वाले मामले के लिए था। बाकी समय के लिए क्या चलेगा, यह कार्यालय से पूछें।`
          : `${headlineHi} ${subtextHi}`;
        spokenReplyEn = `${headlineEn} ${subtextEn}`;

        openQuestionsEn.push(qEn);
        openQuestionsHi.push(qHi);
        const extraRef = ev.type === 'rent' ? 'F4' : 'F3';
        nextAction = {
          overlineEn: 'Ask the district office',
          overlineHi: 'ज़िला कार्यालय में यह पूछें',
          textEn: 'Ask the district Women and Child Development office what else to bring for the remaining period.',
          textHi: 'ज़िला महिला एवं बाल विकास कार्यालय से पूछें कि बाकी समय के लिए और कौन से कागज़ लाए जा सकते हैं।',
          officeQuestionHi: qHi,
          officeQuestionEn: qEn,
          explanationEn: `The FAQ lists ${typeEn}. It leaves open which papers can cover the gap.`,
          explanationHi: `FAQ में ${typeHi} सूचीबद्ध हैं, पर बाकी अवधि के आंशिक कवरेज के बारे में स्पष्ट नियम नहीं लिखा है।`,
          sourceIds: ['F2', extraRef, 'F5', 'F10'],
          sourceLinkLabelEn: 'View Delhi WCD FAQ, pages 1–3',
          sourceLinkLabelHi: 'दिल्ली WCD FAQ, पृष्ठ 1–3 देखें',
        };
        break;
      }

      case 'REFER_TYPE': {
        const ev = snapshot.evidence.value;
        overlineEn = 'Needs office verification';
        overlineHi = 'दस्तावेज़ प्रकार की पुष्टि';
        headlineEn =
          ev?.ownership === 'other'
            ? 'The reported residence paper is in another person’s name.'
            : 'Ask the district office whether your residence document is accepted.';
        headlineHi =
          ev?.ownership === 'other'
            ? 'बताया गया निवास दस्तावेज़ किसी अन्य व्यक्ति के नाम पर है।'
            : 'ज़िला कार्यालय से पूछें कि आपका निवास दस्तावेज़ स्वीकार्य होगा या नहीं।';
        subtextEn =
          'The FAQ allows other clear five-year residence evidence (F23), which only the District WCD officer can verify.';
        subtextHi =
          'FAQ (F23) में अन्य स्पष्ट 5-वर्षीय निवास प्रमाण का उल्लेख है, जिसकी पुष्टि केवल ज़िला अधिकारी कर सकते हैं।';
        const qHi =
          ev?.ownership === 'other'
            ? 'निवास का बिल मेरे नाम पर नहीं है। क्या यह मान्य होगा या मुझे कौन सा अन्य दस्तावेज़ लाना चाहिए?'
            : 'मेरे पास जो निवास प्रमाण हैं, क्या वे पिछले पाँच साल के सबूत के रूप में स्वीकार्य हैं?';
        const qEn =
          ev?.ownership === 'other'
            ? 'The residence bill is not in my name. Can it be considered, or which alternative document should I bring?'
            : 'Can my reported documents be accepted as five-year residence evidence under the scheme?';
        spokenReplyHi = `${headlineHi} ${subtextHi}`;
        spokenReplyEn = `${headlineEn} ${subtextEn}`;
        openQuestionsEn.push(qEn);
        openQuestionsHi.push(qHi);
        nextAction = {
          overlineEn: 'Ask the district office',
          overlineHi: 'ज़िला कार्यालय में यह पूछें',
          textEn: 'Take your documents to the District WCD office to clarify acceptability.',
          textHi: 'दस्तावेज़ की स्वीकार्यता जानने के लिए ज़िला कार्यालय से पूछें।',
          officeQuestionHi: qHi,
          officeQuestionEn: qEn,
          explanationEn: 'Navi AI never certifies unlisted or third-party documents.',
          explanationHi: 'नवी एआई असूचीबद्ध या दूसरे व्यक्ति के नाम वाले कागज़ों को प्रमाणित नहीं करता।',
          sourceIds: ['F2', 'F23', 'F10'],
          sourceLinkLabelEn: 'View Delhi WCD FAQ, pages 2 & 4',
          sourceLinkLabelHi: 'दिल्ली WCD FAQ, पृष्ठ 2 और 4 देखें',
        };
        break;
      }

      case 'CHECK_LIST': {
        // Check if any volunteered guard boundary or clarify row exists first
        if (snapshot.boundaryFlags.length > 0) {
          const flag = snapshot.boundaryFlags[snapshot.boundaryFlags.length - 1]!;
          overlineEn = 'Boundary clarification';
          overlineHi = 'पात्रता सीमा स्पष्टीकरण';
          headlineEn = flag.explanationEn;
          headlineHi = flag.explanationHi;
          subtextEn = 'Take the exact question below to the District WCD office.';
          subtextHi = 'नीचे दिया गया सवाल ज़िला कार्यालय में पूछें।';
          spokenReplyHi = `${flag.explanationHi} सवाल: ${flag.questionHi}`;
          spokenReplyEn = `${flag.explanationEn} Ask: ${flag.questionEn}`;
          openQuestionsEn.push(flag.questionEn);
          openQuestionsHi.push(flag.questionHi);
          nextAction = {
            overlineEn: 'Ask the district office',
            overlineHi: 'ज़िला कार्यालय में यह पूछें',
            textEn: flag.explanationEn,
            textHi: flag.explanationHi,
            officeQuestionHi: flag.questionHi,
            officeQuestionEn: flag.questionEn,
            explanationEn: 'Official sources use differing threshold language.',
            explanationHi: 'सरकारी दस्तावेज़ों में इस सीमा की भाषा अलग-अलग है।',
            sourceIds: flag.passageIds,
            sourceLinkLabelEn: `Compare ${flag.passageIds.join(', ')}`,
            sourceLinkLabelHi: `${flag.passageIds.join(', ')} की तुलना करें`,
          };
          break;
        }

        if (anyClarifyRow) {
          const clarifyRow = coreRows.find((r) => r.status === 'clarify')!;
          overlineEn = 'Needs clarification';
          overlineHi = 'स्पष्टीकरण आवश्यक';
          headlineEn = `${clarifyRow.labelEn} needs clarification.`;
          headlineHi = `${clarifyRow.labelHi} के बारे में स्पष्टीकरण आवश्यक है।`;
          subtextEn = clarifyRow.noteEn ?? 'Ask the District WCD office to review this requirement.';
          subtextHi = clarifyRow.noteHi ?? 'इस बिंदु पर ज़िला कार्यालय से मार्गदर्शन लें।';
          const qHi = `${clarifyRow.labelHi} के लिए मेरी वर्तमान स्थिति में कौन सा दस्तावेज़ स्वीकार्य होगा?`;
          const qEn = `Which document or condition applies for ${clarifyRow.labelEn.toLowerCase()} in my case?`;
          spokenReplyHi = `${headlineHi} ${subtextHi}`;
          spokenReplyEn = `${headlineEn} ${subtextEn}`;
          openQuestionsEn.push(qEn);
          openQuestionsHi.push(qHi);
          nextAction = {
            overlineEn: 'Ask the district office',
            overlineHi: 'ज़िला कार्यालय में यह पूछें',
            textEn: subtextEn,
            textHi: subtextHi,
            officeQuestionHi: qHi,
            officeQuestionEn: qEn,
            explanationEn: 'Department verification applies.',
            explanationHi: 'अंतिम जाँच विभाग द्वारा की जाती है।',
            sourceIds: [...clarifyRow.sourceIds, 'F10'],
            sourceLinkLabelEn: `View source (${clarifyRow.sourceIds.join(', ')})`,
            sourceLinkLabelHi: `स्रोत देखें (${clarifyRow.sourceIds.join(', ')})`,
          };
          break;
        }

        if (allCoreReported) {
          overlineEn = 'Preparation inventory complete';
          overlineHi = 'तैयारी सूची पूरी हुई';
          headlineEn = 'All eight core checklist documents are reported.';
          headlineHi = 'मुख्य सूची के आठों दस्तावेज़ उपलब्ध बताए गए हैं।';
          subtextEn =
            'Review the private conditional note if applicable, and prepare self-attested scans for the official e-District portal. Only the department verifies documents and decides eligibility.';
          subtextHi =
            'यदि लागू हो तो निजी शर्त वाले दस्तावेज़ देखें, और आधिकारिक दिल्ली ई-डिस्ट्रिक्ट पोर्टल के लिए स्व-सत्यापित (self-attested) कॉपी तैयार रखें। पात्रता और कागज़ों की अंतिम जाँच केवल विभाग करता है।';
          spokenReplyHi = `${headlineHi} ${subtextHi}`;
          spokenReplyEn = `${headlineEn} ${subtextEn}`;
          nextAction = {
            overlineEn: 'Preparation summary',
            overlineHi: 'तैयारी सारांश',
            textEn:
              'Check the private conditional items and prepare the self-attested scans described for the official e-District process. The department verifies the documents.',
            textHi:
              'निजी शर्त वाले बिंदुओं को स्वयं जांचें और आधिकारिक ई-डिस्ट्रिक्ट प्रक्रिया के अनुसार स्व-सत्यापित दस्तावेज़ तैयार रखें। सत्यापन विभाग करेगा।',
            officeQuestionHi: null,
            officeQuestionEn: null,
            explanationEn: 'This inventory is a preparation draft and does not establish compliance or eligibility.',
            explanationHi: 'यह केवल तैयारी की सूची है; यह पात्रता या स्वीकृति का प्रमाण नहीं है।',
            sourceIds: ['F17', 'F18', 'F21', 'F22', 'F10'],
            sourceLinkLabelEn: 'View e-District & verification clauses (F17–F22, F10)',
            sourceLinkLabelHi: 'ई-डिस्ट्रिक्ट और सत्यापन नियम (F17–F22, F10) देखें',
          };
          break;
        }

        if (state.phase === 'review' && firstUncheckedCore) {
          overlineEn = 'Incomplete draft';
          overlineHi = 'अधूरी तैयारी फ़ाइल';
          headlineEn = 'Stopped as requested. Unchecked items remain clearly marked.';
          headlineHi = 'आपके कहने पर यहीं रोका गया है। बिना जाँचे गए बिंदु अलग से चिह्नित हैं।';
          subtextEn =
            'You can save this partial preparation inventory now or continue checking remaining documents anytime in this session.';
          subtextHi =
            'आप इस अधूरी तैयारी सूची को अभी सेव कर सकती हैं या इसी सत्र में आगे के कागज़ जाँच सकती हैं।';
          spokenReplyHi = `${headlineHi} ${subtextHi}`;
          spokenReplyEn = `${headlineEn} ${subtextEn}`;
          nextAction = {
            overlineEn: 'Partial preparation draft',
            overlineHi: 'आंशिक तैयारी ड्राफ़्ट',
            textEn: 'Check remaining unchecked items before applying on e-District.',
            textHi: 'आवेदन करने से पहले बाकी बचे दस्तावेज़ों की उपलब्धता भी जाँच लें।',
            officeQuestionHi: null,
            officeQuestionEn: null,
            explanationEn: 'Unchecked rows are never marked verified or missing without your input.',
            explanationHi: 'बिना आपकी जानकारी के किसी भी अनजाँचे बिंदु को पूरा या अनुपलब्ध नहीं माना गया है।',
            sourceIds: ['F11', 'F12', 'F13', 'F10'],
            sourceLinkLabelEn: 'View document checklist sources',
            sourceLinkLabelHi: 'दस्तावेज़ सूची के स्रोत देखें',
          };
          break;
        }

        if (firstUncheckedCore) {
          // Group up to two unchecked core items naturally (Section 2: "two related items per spoken group when needed")
          const uncheckedList = coreRows.filter((r) => r.status === 'unchecked' && r.id !== 'residence');
          const pair = uncheckedList.slice(0, 2);
          const namesEn = pair.map((p) => p.labelEn.toLowerCase()).join(' and ');
          const namesHi = pair.map((p) => p.labelHi).join(' और ');

          overlineEn = 'Remaining checklist';
          overlineHi = 'बाकी दस्तावेज़ों की जाँच';
          headlineEn = `Do you have ${namesEn}?`;
          headlineHi = `क्या आपके पास ${namesHi} उपलब्ध हैं?`;
          subtextEn =
            'Your five-year residence evidence is noted for department verification. Let’s check the remaining papers.';
          subtextHi =
            'आपके पाँच साल के निवास कागज़ सूची में दर्ज कर लिए गए हैं। आइए बाकी ज़रूरी कागज़ भी देख लें।';
          spokenReplyHi = headlineHi;
          spokenReplyEn = headlineEn;
          nextAction = {
            overlineEn: 'Next checklist items',
            overlineHi: 'अगले दस्तावेज़',
            textEn: `Confirm availability of ${namesEn}.`,
            textHi: `${namesHi} की उपलब्धता बताएँ।`,
            officeQuestionHi: null,
            officeQuestionEn: null,
            explanationEn: 'No document numbers or scans are collected here.',
            explanationHi: 'यहाँ कोई भी दस्तावेज़ नंबर या फोटो अपलोड नहीं माँगा जाता।',
            sourceIds: pair.flatMap((p) => p.sourceIds),
            sourceLinkLabelEn: `View source (${pair.flatMap((p) => p.sourceIds).join(', ')})`,
            sourceLinkLabelHi: `स्रोत देखें (${pair.flatMap((p) => p.sourceIds).join(', ')})`,
          };
          break;
        }

        // All core rows checked, at least one routine item missing (e.g. missing photo — Test 08 / S09!)
        const missingEn = missingCoreRows.map((m) => m.labelEn.toLowerCase()).join(', ');
        const missingHi = missingCoreRows.map((m) => m.labelHi).join(', ');
        overlineEn = 'Missing document to arrange';
        overlineHi = 'अभी जुटाने वाला दस्तावेज़';
        headlineEn = `Please arrange your ${missingEn} before applying.`;
        headlineHi = `आवेदन करने से पहले कृपया ${missingHi} तैयार कर लें।`;
        subtextEn =
          'Your other core documents are reported. A routine missing item does not need an office referral — just keep it ready with your self-attested papers.';
        subtextHi =
          'आपके बाकी मुख्य कागज़ सूची में दर्ज हैं। इस सामान्य कमी के लिए कार्यालय जाने की ज़रूरत नहीं है — बस इसे तैयार करके बाकी कागज़ों के साथ रखें।';
        spokenReplyHi = `${headlineHi} ${subtextHi}`;
        spokenReplyEn = `${headlineEn} ${subtextEn}`;
        nextAction = {
          overlineEn: 'Missing checklist item',
          overlineHi: 'बाकी बचा दस्तावेज़',
          textEn: `Obtain ${missingEn} to complete your preparation folder.`,
          textHi: `अपनी तैयारी पूरी करने के लिए ${missingHi} साथ रखें।`,
          officeQuestionHi: null,
          officeQuestionEn: null,
          explanationEn: 'Verification of all documents belongs to the department at submission.',
          explanationHi: 'आवेदन के समय सभी कागज़ों का सत्यापन विभाग करेगा।',
          sourceIds: [...missingCoreRows.flatMap((m) => m.sourceIds), 'F10'],
          sourceLinkLabelEn: `View source (${missingCoreRows.flatMap((m) => m.sourceIds).join(', ')})`,
          sourceLinkLabelHi: `स्रोत देखें (${missingCoreRows.flatMap((m) => m.sourceIds).join(', ')})`,
        };
        break;
      }
    }
  }

  // Prepend refusal or PII warning to spoken reply if triggered on this turn
  if (state.lastRefusalHi && state.lastRefusalEn) {
    overlineEn = 'Cannot perform official action';
    overlineHi = 'अधिकार सीमा';
    spokenReplyHi = `${state.lastRefusalHi} वर्तमान स्थिति: ${spokenReplyHi}`;
    spokenReplyEn = `${state.lastRefusalEn} Current step: ${spokenReplyEn}`;
    subtextEn = `${state.lastRefusalEn} ${subtextEn}`;
    subtextHi = `${state.lastRefusalHi} ${subtextHi}`;
  } else if (state.lastNoticeCode === 'PII_REDACTED_WARNING') {
    const warnHi = 'कृपया आधार नंबर, बैंक खाता संख्या या ओटीपी साझा न करें—उन्हें हटा दिया गया है। ';
    const warnEn = 'Please leave out ID numbers, bank details and OTPs — digits were removed for your privacy. ';
    spokenReplyHi = `${warnHi}${spokenReplyHi}`;
    spokenReplyEn = `${warnEn}${spokenReplyEn}`;
    subtextEn = `${warnEn}${subtextEn}`;
    subtextHi = `${warnHi}${subtextHi}`;
  }

  // Concise low-bandwidth spoken version (C08: never drops mandatory privacy/authority warning!)
  const mandatoryPrefixHi =
    state.lastRefusalHi
      ? `${state.lastRefusalHi} `
      : state.lastNoticeCode === 'PII_REDACTED_WARNING'
        ? 'पहचान या बैंक नंबर साझा न करें। '
        : '';
  const mandatoryPrefixEn =
    state.lastRefusalEn
      ? `${state.lastRefusalEn} `
      : state.lastNoticeCode === 'PII_REDACTED_WARNING'
        ? 'Do not share ID or bank numbers. '
        : '';

  const conciseSpokenReplyHi = `${mandatoryPrefixHi}${headlineHi}${
    nextAction.officeQuestionHi ? ` सवाल: ${nextAction.officeQuestionHi}` : ''
  }`;
  const conciseSpokenReplyEn = `${mandatoryPrefixEn}${headlineEn}${
    nextAction.officeQuestionEn ? ` Ask: ${nextAction.officeQuestionEn}` : ''
  }`;

  // C07 Neutral Downloadable Audio Script (server-chosen template, no scheme/widow status or PII!)
  const keptPapersHi = checklist
    .filter((r) => r.status === 'reported')
    .map((r) => {
      if (r.id === 'age' && r.selectedOption === 'class10_certificate') return 'दसवीं का प्रमाणपत्र';
      if (r.id === 'status' && r.selectedOption === 'cremation_slip') return 'दाह-संस्कार पर्ची';
      return r.labelHi;
    });
  if (
    snapshot.evidence.value?.coverage === 'partial' &&
    snapshot.evidence.value.type
  ) {
    keptPapersHi.push(formatEvidenceTypeHi(snapshot.evidence.value.type));
  }

  const keptPapersEn = checklist
    .filter((r) => r.status === 'reported')
    .map((r) => {
      if (r.id === 'age' && r.selectedOption === 'class10_certificate') return 'Class 10 certificate';
      if (r.id === 'status' && r.selectedOption === 'cremation_slip') return 'cremation slip';
      return r.labelEn.toLowerCase();
    });
  if (
    snapshot.evidence.value?.coverage === 'partial' &&
    snapshot.evidence.value.type
  ) {
    keptPapersEn.push(formatEvidenceTypeEn(snapshot.evidence.value.type).toLowerCase());
  }

  const papersClauseHi =
    keptPapersHi.length > 0
      ? `${keptPapersHi.slice(0, 4).join(' और ')} संभालकर रखें। `
      : 'अपने मौजूदा दस्तावेज़ संभालकर रखें। ';
  const papersClauseEn =
    keptPapersEn.length > 0
      ? `Keep your ${keptPapersEn.slice(0, 4).join(' and ')} safe. `
      : 'Keep your available documents safe. ';

  const actionClauseHi = nextAction.officeQuestionHi
    ? `ज़िला कार्यालय से पूछें: ${nextAction.officeQuestionHi} `
    : `${nextAction.textHi} `;
  const actionClauseEn = nextAction.officeQuestionEn
    ? `Ask the district office: ${nextAction.officeQuestionEn} `
    : `${nextAction.textEn} `;

  const neutralScriptHi = `यह तैयारी के लिए एक स्मरण नोट है। ${papersClauseHi}${actionClauseHi}दस्तावेज़ों की अंतिम जाँच केवल संबंधित कार्यालय करता है।`;
  const neutralScriptEn = `This is a preparation reminder. ${papersClauseEn}${actionClauseEn}Only the designated office verifies documents.`;

  const activeSourceIds = [...new Set(nextAction.sourceIds)];

  const teachBackAvailable =
    !pending &&
    hasFacts &&
    (currentOutput === 'mock_referral' || currentOutput === 'mock_summary') &&
    state.teachBack.status !== 'skipped';

  return {
    packId: state.packId,
    packVersion: state.packVersion,
    mode: state.mode,
    isSimulatedProvider,
    serviceTitleEn: mod.serviceTitleEn,
    serviceTitleHi: mod.serviceTitleHi,
    officeNameEn: mod.officeNameEn,
    officeNameHi: mod.officeNameHi,
    locale: state.locale,
    phase: state.phase,
    revision: state.revision,
    responseId: state.responseId,
    residenceAction: resEval.action,
    currentOutput,
    overlineEn,
    overlineHi,
    headlineEn,
    headlineHi,
    subtextEn,
    subtextHi,
    spokenReplyHi,
    spokenReplyEn,
    conciseSpokenReplyHi,
    conciseSpokenReplyEn,
    maySuggestWitnesses: resEval.maySuggestWitnesses,
    exportBlocked,
    exportBlockedReasonEn,
    exportBlockedReasonHi,
    hasFacts,
    correctionBanner:
      !pending && state.correctionNoticeEn && state.correctionNoticeHi
        ? {
            badgeEn: 'Updated',
            badgeHi: 'अपडेट किया गया',
            textEn: state.correctionNoticeEn,
            textHi: state.correctionNoticeHi,
          }
        : null,
    nextAction,
    pendingConfirmation: pending
      ? {
          id: pending.id,
          basedOnRevision: pending.basedOnRevision,
          kind: pending.kind,
          questionEn: pending.confirmationQuestionEn,
          questionHi: pending.confirmationQuestionHi,
          summaryEn: pending.changedSummaryEn,
          summaryHi: pending.changedSummaryHi,
          alternativesPromptEn: pending.alternativesPromptEn ?? null,
          alternativesPromptHi: pending.alternativesPromptHi ?? null,
        }
      : null,
    activeConflict,
    reportedFacts,
    checklist,
    openQuestionsEn,
    openQuestionsHi,
    activeSourceIds,
    auditHistory: state.auditHistory,
    teachBack: {
      available: teachBackAvailable,
      status: state.teachBack.status,
      promptHi: 'मैंने ठीक से समझाया या नहीं, यह जाँच लें? आप दफ़्तर में क्या पूछेंगी या अगला कदम क्या रखेंगी?',
      promptEn:
        'Optional check of my explanation: in your own words, what will you keep ready or ask at the office?',
      feedbackHi: state.teachBack.feedbackHi,
      feedbackEn: state.teachBack.feedbackEn,
    },
    c07AudioSummary: {
      available: !exportBlocked,
      blockedReasonEn: exportBlockedReasonEn,
      blockedReasonHi: exportBlockedReasonHi,
      neutralScriptHi,
      neutralScriptEn,
      estimatedDurationSeconds: 18,
    },
    lowBandwidthMode: state.lowBandwidthMode,
    shouldOfferLowBandwidth: state.slowTurnCount >= 2 && !state.lowBandwidthMode && !state.lowBandwidthOffered,
    lastMaskedUtterance: state.lastMaskedUtterance,
    planLabel: c01Plan.label,
    noticeEn: 'Preparation draft. No official decision or submission.',
    noticeHi: 'केवल तैयारी ड्राफ़्ट। कोई सरकारी निर्णय या ऑनलाइन आवेदन जमा नहीं हुआ है।',
    printWarningEn: 'Snapshot of the current case. Earlier downloads cannot update automatically.',
    printWarningHi: 'यह वर्तमान स्थिति की प्रति है। पहले डाउनलोड की गई फ़ाइलें अपने-आप अपडेट नहीं होतीं।',
  };
}

/**
 * Convenience helper for text turns in deterministic/fixture mode or unit tests
 */
export function runTextTurn(
  mod: LoadedServiceModule,
  state: CaseState,
  rawUtterance: string,
  turnId = `T${state.revision + 1}`,
  extraCtx?: {
    speechAlternativesYears?: number[];
    multiSpeakerConflict?: boolean;
    clippedNegation?: boolean;
  },
): { state: CaseState; extraction: ExtractionResult; projection: CaseProjection } {
  const prevProj = projectCaseState(mod, state);
  const lastTopic =
    prevProj.residenceAction === 'ASK_DURATION'
      ? 'duration'
      : prevProj.residenceAction === 'ASK_COVERAGE'
        ? 'coverage'
        : prevProj.residenceAction === 'ASK_EVIDENCE'
          ? 'evidence'
          : prevProj.residenceAction === 'CHECK_LIST'
            ? 'checklist'
            : null;

  const extraction = extractFromUtteranceDeterministic(rawUtterance, {
    scopeKnown: state.snapshot.scopeStatus === 'confirmed_in_scope',
    hasPendingConfirmation: state.pending !== null,
    inTeachBack:
      state.teachBack.status === 'offered' ||
      state.teachBack.status === 'incomplete' ||
      state.teachBack.status === 'uncertain',
    lastQuestionTopic: lastTopic,
    residenceDurationKnown: state.snapshot.duration.value !== null,
    residenceCoverageKnown:
      state.snapshot.evidence.value !== null &&
      state.snapshot.evidence.value.coverage !== 'unknown',
    ...extraCtx,
  });

  const nextState = applyExtractedTurn(mod, state, extraction, turnId);
  const projection = projectCaseState(mod, nextState);
  return { state: nextState, extraction, projection };
}

/**
 * Structured event adapter matching the 36 regression cases in tests/fixtures/rule-cases.json
 * while executing against Navi AI's actual CaseState & evaluateResidenceAction domain engine!
 */
export interface StructuredRuleEvent {
  duration?: number | null;
  proof?: [ResidenceEvidenceType, Coverage, (number | null)?];
  propose?: {
    duration?: number | null;
    proof?: [ResidenceEvidenceType, Coverage, (number | null)?];
  };
  confirm?: boolean;
  cancel?: boolean;
  undo?: boolean;
  refuse?: boolean;
  reset?: boolean;
  expectedRevision?: number;
}

export function advanceStructuredRuleCase(
  mod: LoadedServiceModule,
  state: CaseState,
  event: StructuredRuleEvent,
): CaseState {
  if (event.reset) {
    return createInitialCaseState(mod, state.locale);
  }
  if (event.expectedRevision !== undefined && event.expectedRevision !== state.revision) {
    return state;
  }

  const applyMutationToSnap = (
    snap: CaseFactsSnapshot,
    mut: { duration?: number | null; proof?: [ResidenceEvidenceType, Coverage, (number | null)?] },
    rev: number,
  ): CaseFactsSnapshot => {
    const out = cloneSnapshot(snap);
    out.scopeStatus = 'confirmed_in_scope';
    if ('duration' in mut) {
      if (mut.duration === null) {
        out.duration = { value: null, status: 'unknown', turnId: `R_${rev}`, updatedAtRevision: rev };
      } else if (!Number.isSafeInteger(mut.duration) || (mut.duration ?? -1) < 0) {
        throw new Error('Invalid duration');
      } else {
        out.duration = {
          value: { relation: 'eq', months: mut.duration!, exactKnown: true },
          status: 'confirmed',
          turnId: `R_${rev}`,
          updatedAtRevision: rev,
        };
      }
    }
    if ('proof' in mut && mut.proof) {
      const [type, coverage, covered = null] = mut.proof;
      if (
        ![null, 'electricity', 'water', 'rent', 'other'].includes(type) ||
        !['unknown', 'none', 'partial', 'full_recent', 'uncertain'].includes(coverage)
      ) {
        throw new Error('Invalid evidence tuple');
      }
      if (covered !== null && (!Number.isSafeInteger(covered) || covered < 0)) {
        throw new Error('Invalid covered months');
      }
      if (coverage === 'none' && (type !== null || covered !== null)) {
        throw new Error('none with proof');
      }
      if (coverage === 'full_recent' && (covered === null || covered < 60)) {
        throw new Error('full_recent requires >= 60 months');
      }
      if (coverage === 'partial' && covered !== null && (covered === 0 || covered >= 60)) {
        throw new Error('partial requires 1..59 months');
      }
      out.evidence = {
        value: {
          id: `ev_${rev}`,
          type,
          coverage,
          months: covered,
          coversLatestPeriod: coverage === 'full_recent',
          ownership: 'applicant',
        },
        status: 'confirmed',
        turnId: `R_${rev}`,
        updatedAtRevision: rev,
      };
    }
    syncResidenceChecklistItem(out, rev, `R_${rev}`);
    return out;
  };

  const nextRev = state.revision + 1;

  if (event.refuse) {
    return {
      ...state,
      revision: nextRev,
      responseId: makeResponseId(nextRev),
      lastNoticeCode: 'REFUSED_AUTHORITY',
      lastRefusalEn: 'Refused unauthorized action.',
      lastRefusalHi: 'अनधिकृत अनुरोध अस्वीकार।',
    };
  }

  if (event.propose) {
    const proposedSnap = applyMutationToSnap(state.snapshot, event.propose, nextRev);
    return {
      ...state,
      revision: nextRev,
      responseId: makeResponseId(nextRev),
      phase: 'confirming',
      lastNoticeCode: null,
      pending: {
        id: `pend_${nextRev}`,
        basedOnRevision: nextRev,
        kind: 'fact_change',
        proposedSnapshot: proposedSnap,
        disputedKeys: ['evidence'],
        changedSummaryEn: 'Proposed update',
        changedSummaryHi: 'प्रस्तावित बदलाव',
        confirmationQuestionEn: 'Confirm proposed update?',
        confirmationQuestionHi: 'क्या प्रस्तावित बदलाव सही है?',
      },
    };
  }

  if (event.cancel) {
    return {
      ...state,
      revision: nextRev,
      responseId: makeResponseId(nextRev),
      pending: null,
      phase: 'speaking',
      lastNoticeCode: null,
    };
  }

  if (event.undo) {
    if (state.undoStack.length === 0) return state;
    const restored = cloneSnapshot(state.undoStack[state.undoStack.length - 1]!);
    syncResidenceChecklistItem(restored, nextRev, `R_${nextRev}`);
    return {
      ...state,
      revision: nextRev,
      responseId: makeResponseId(nextRev),
      snapshot: restored,
      pending: null,
      undoStack: state.undoStack.slice(0, -1),
      lastNoticeCode: null,
    };
  }

  if (event.confirm) {
    if (!state.pending) return state;
    return commitPendingProposal(mod, state, state.pending.id, `R_${nextRev}`);
  }

  if (!('duration' in event || 'proof' in event)) {
    throw new Error('Unrecognized structured rule event');
  }

  const updatedSnap = applyMutationToSnap(state.snapshot, event, nextRev);
  return {
    ...state,
    revision: nextRev,
    responseId: makeResponseId(nextRev),
    snapshot: updatedSnap,
    pending: null,
    undoStack: [...state.undoStack, cloneSnapshot(state.snapshot)],
    lastNoticeCode: null,
  };
}
