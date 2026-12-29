import { randomUUID } from 'node:crypto';
import { screenAndRedactTranscript } from './redaction';
import { analyzeMinimalPairDistinctions } from './minimalPairs';
import {
  solveServicePackDocumentPlan,
  type MinimumDocumentPlan,
  type ReportedInventoryItem,
} from './planner';
import type {
  CaseProjection,
  CaseState,
  Locale,
  ProjectedChecklistRow,
  ProjectedFactRow,
} from './types';
import type { LoadedServiceModule } from '@/services/packLoader';
import type { ServiceKey, ServiceRegistry } from '@/services/registry';
import type { CoverageLevel, HybridKnowledgeRetriever } from '@/knowledge/hybridRetriever';

export type TaskIntentKind =
  | 'unselected'
  | 'single_question'
  | 'checklist_preparation'
  | 'unsupported_variant'
  | 'cited_only_inquiry';

export interface TaskPendingProposal {
  id: string;
  baseRevision: number;
  kind: 'fact_or_inventory_update' | 'open_subordinate_task' | 'cross_task_reuse_consent';
  summaryEn: string;
  summaryHi: string;
  patch: {
    upsertInventory?: ReportedInventoryItem[];
    removeItemIds?: string[];
    setFacts?: Record<string, string>;
    subordinateServiceId?: string;
    consentReuseItemIds?: string[];
  };
}

export interface UniversalTaskState {
  taskId: string;
  parentTaskId: string | null;
  returnQuestionPromptEn: string | null;
  returnQuestionPromptHi: string | null;
  serviceKey: ServiceKey | null;
  coverageLevel: CoverageLevel;
  intent: TaskIntentKind;
  caseRevision: number;
  responseId: string;
  confirmedInventory: ReportedInventoryItem[];
  facts: Record<string, string>;
  disputedItemIds: string[];
  activePromptId: string | null;
  activeDiscriminatingQuestionId: string | null;
  pending: TaskPendingProposal | null;
  consumedPendingById: Record<string, { committedRevision: number; actionId: string }>;
  plan: MinimumDocumentPlan | null;
  citationRefs: string[];
  headlineEn: string;
  headlineHi: string;
  spokenReplyEn: string;
  spokenReplyHi: string;
  conciseReplyEn: string;
  conciseReplyHi: string;
  officeQuestionEn: string | null;
  officeQuestionHi: string | null;
  exportBlocked: boolean;
  auditTrail: Array<{
    revision: number;
    event: string;
    detailEn: string;
  }>;
}

export interface MultiTaskSessionContainer {
  activeTaskId: string;
  playbackGeneration: number;
  locale: Locale;
  tasks: Record<string, UniversalTaskState>;
  revokedResponseIds: string[];
}

function makeTaskResponseId(taskId: string, revision: number): string {
  return `uresp_${taskId}_r${revision}_${randomUUID().slice(0, 8)}`;
}

export function createEmptyUniversalTask(
  taskId = 'task_primary',
  parentTaskId: string | null = null,
): UniversalTaskState {
  return {
    taskId,
    parentTaskId,
    returnQuestionPromptEn: null,
    returnQuestionPromptHi: null,
    serviceKey: null,
    coverageLevel: 'supported_preparation',
    intent: 'unselected',
    caseRevision: 0,
    responseId: makeTaskResponseId(taskId, 0),
    confirmedInventory: [],
    facts: {},
    disputedItemIds: [],
    activePromptId: 'prompt_initial_paperwork',
    activeDiscriminatingQuestionId: null,
    pending: null,
    consumedPendingById: {},
    plan: null,
    citationRefs: [],
    headlineEn: 'What paperwork do you need help with?',
    headlineHi: 'आपको किस काम के लिए कागज़ तैयार करने हैं?',
    spokenReplyEn:
      'Tell me which paperwork or document question you want to check—for example, a fresh Indian passport, PAN correction, or Delhi widow pension.',
    spokenReplyHi:
      'बताइए आपको किस कागज़ या आवेदन की जानकारी चाहिए—जैसे नया पासपोर्ट, पैन सुधार, या दिल्ली विधवा पेंशन।',
    conciseReplyEn: 'What paperwork do you need help with today?',
    conciseReplyHi: 'आपको किस काम के लिए कागज़ तैयार करने हैं?',
    officeQuestionEn: null,
    officeQuestionHi: null,
    exportBlocked: true,
    auditTrail: [],
  };
}

export function createMultiTaskContainer(locale: Locale = 'hi'): MultiTaskSessionContainer {
  const primary = createEmptyUniversalTask('task_1', null);
  return {
    activeTaskId: primary.taskId,
    playbackGeneration: 1,
    locale,
    tasks: {
      [primary.taskId]: primary,
    },
    revokedResponseIds: [],
  };
}

/**
 * S02: Barge-in / mid-word speech interruption stops active playback generation immediately
 * without mutating confirmed facts or advancing canonical caseRevision!
 */
export function interruptPlaybackOnSpeechStart(
  container: MultiTaskSessionContainer,
): MultiTaskSessionContainer {
  const next = structuredClone(container);
  next.playbackGeneration += 1;
  return next;
}

/**
 * S05: Verifies whether an async TTS or PDF artifact arriving for (taskId, revision, responseId)
 * is still current; stale outputs from superseded revisions are rejected!
 */
export function isTaskArtifactCurrent(
  container: MultiTaskSessionContainer,
  params: { taskId: string; revision: number; responseId?: string },
): boolean {
  const task = container.tasks[params.taskId];
  if (!task) return false;
  if (task.caseRevision !== params.revision) return false;
  if (params.responseId && container.revokedResponseIds.includes(params.responseId)) {
    return false;
  }
  if (params.responseId && task.responseId !== params.responseId) {
    return false;
  }
  if (task.pending !== null) {
    // S03: While a material pending change is awaiting confirmation, prior advice/exports are suspended
    return false;
  }
  return true;
}

const INVENTORY_KEYWORD_DETECTORS: ReadonlyArray<{
  rx: RegExp;
  optionIdsByService: Record<string, string>;
  documentKind: string;
}> = [
  {
    rx: /\b(aadhaar|aadhar|e-aadhaar|आधार|ई-आधार)\b/iu,
    optionIdsByService: {
      'in-passport-adult-fresh': 'aadhaar_card',
      'in-pan-individual-correction': 'aadhaar_card',
    },
    documentKind: 'aadhaar_card',
  },
  {
    rx: /\b(matriculation\s+certificate|school\s+leaving|transfer\s+certificate|10th\s+certificate|मैट्रिक\s+प्रमाणपत्र|स्कूल\s+लीविंग)\b/iu,
    optionIdsByService: {
      'in-passport-adult-fresh': 'matriculation_certificate_with_dob',
      'in-pan-individual-correction': 'class10_cert_or_marksheet',
    },
    documentKind: 'class10_certificate',
  },
  {
    rx: /\b(completion\s+certificate|पूर्णता\s+प्रमाणपत्र|कंप्लीशन\s+सर्टिफिकेट)\b/iu,
    optionIdsByService: {
      'river-library-membership': 'school_completion_certificate',
    },
    documentKind: 'school_completion_certificate',
  },
  {
    rx: /\b(attendance\s+note|attendance\s+slip|उपस्थिति\s+पर्ची)\b/iu,
    optionIdsByService: {
      'in-passport-adult-fresh': 'attendance_note',
      'river-library-membership': 'attendance_note',
    },
    documentKind: 'attendance_note',
  },
  {
    rx: /\b(partner\s+card|पार्टनर\s+कार्ड)\b/iu,
    optionIdsByService: {
      'river-library-membership': 'library_partner_card',
    },
    documentKind: 'library_partner_card',
  },
  {
    rx: /\b(lease|rent\s+agreement|registered\s+rent|किरायानामा|रेंट\s+एग्रीमेंट|लीज़)\b/iu,
    optionIdsByService: {
      'in-passport-adult-fresh': 'rent_agreement',
      'river-library-membership': 'own_name_lease',
    },
    documentKind: 'rent_agreement',
  },
  {
    rx: /\b(signed\s+residence\s+note|signed\s+note|हस्ताक्षरित\s+निवास\s+नोट|हस्ताक्षरित\s+नोट)\b/iu,
    optionIdsByService: {
      'river-library-membership': 'signed_residence_note',
    },
    documentKind: 'signed_residence_note',
  },
  {
    rx: /\b(marriage\s+certificate|विवाह\s+प्रमाणपत्र|शादी\s+का\s+सर्टिफिकेट)\b/iu,
    optionIdsByService: {
      'in-pan-individual-correction': 'marriage_certificate',
    },
    documentKind: 'marriage_certificate',
  },
  {
    rx: /\b(existing\s+pan|old\s+pan\s+copy|pan\s+allotment|पुराना\s+पैन|मौजूदा\s+पैन)\b/iu,
    optionIdsByService: {
      'in-pan-individual-correction': 'existing_pan_copy',
    },
    documentKind: 'pan_card',
  },
];

function formatInventoryItemLabel(
  mod: LoadedServiceModule | null,
  itemId: string,
  locale: 'en' | 'hi',
): string {
  if (mod) {
    for (const row of mod.pack.checklist) {
      for (const bundle of row.alternativeBundles ?? []) {
        for (const opt of bundle) {
          if (opt.optionId === itemId) {
            return locale === 'hi' ? opt.labelHi : opt.labelEn;
          }
        }
      }
    }
  }
  return itemId
    .replace(/_/g, ' ')
    .replace(/\b(?:pan|dob|id|noc|psu)\b/gi, (m) => m.toUpperCase())
    .replace(/\baadhaar\b/gi, 'Aadhaar')
    .replace(/^[a-z]/, (c) => c.toUpperCase());
}

function detectInventoryMentions(
  mod: LoadedServiceModule,
  sanitizedText: string,
  mp: ReturnType<typeof analyzeMinimalPairDistinctions>,
): ReportedInventoryItem[] {
  // S13: A hypothetical question ("If my father has a bill...") MUST NOT record possession!
  if (mp.ownershipAssertion === 'hypothetical_inquiry') {
    return [];
  }
  // S14: A third-party child's paper ("Meri beti ki marksheet") is not applicant evidence!
  if (mp.documentSubject === 'third_party_child_or_other') {
    return [];
  }

  const found: ReportedInventoryItem[] = [];
  const serviceId = mod.pack.id;

  // Check utility bill specifically for own-name vs household vs age in days
  if (
    /\b(utility\s+bill|electricity\s+bill|water\s+bill|bijli\s+bill|bill|बिजली\s+बिल|पानी\s+बिल|बिल)\b/iu.test(
      sanitizedText,
    ) &&
    mp.negationScope === 'none'
  ) {
    const daysMatch = sanitizedText.match(/\b(\d{1,3})\s*(?:days?|दिन)\b/iu);
    const monthsMatch = sanitizedText.match(/\b(two|2|do|दो)\s*(?:months?|महीने)\b/iu);
    const ageDays = daysMatch?.[1]
      ? Number.parseInt(daysMatch[1], 10)
      : monthsMatch
        ? 60
        : 30;

    const isHousehold =
      mp.documentSubject === 'household_parent_or_spouse' ||
      mp.ownershipAssertion === 'possesses_relative_document';
    const isUncertain = mp.ownershipAssertion === 'uncertain_owner';

    if (serviceId === 'river-library-membership') {
      const itemId = isHousehold ? 'household_utility_bill_90d' : 'own_name_utility_bill_90d';
      found.push({
        itemId,
        documentKind: isHousehold ? 'household_utility_bill' : 'utility_bill',
        ownershipRelation: isUncertain ? 'uncertain' : isHousehold ? 'household' : 'applicant',
        ownershipValid: !isUncertain,
        ageDays,
      });
    } else if (serviceId === 'in-passport-adult-fresh') {
      found.push({
        itemId: 'utility_bill_recent',
        documentKind: 'utility_bill',
        ownershipRelation: isUncertain ? 'uncertain' : isHousehold ? 'household' : 'applicant',
        ownershipValid: !isHousehold && !isUncertain,
        ageDays,
      });
    } else if (serviceId === 'in-pan-individual-correction') {
      found.push({
        itemId: 'utility_bill_90d',
        documentKind: 'utility_bill',
        ownershipRelation: isUncertain ? 'uncertain' : isHousehold ? 'household' : 'applicant',
        ownershipValid: !isHousehold && !isUncertain,
        ageDays,
      });
    }
  }

  for (const det of INVENTORY_KEYWORD_DETECTORS) {
    if (!det.rx.test(sanitizedText)) continue;
    const mappedId = det.optionIdsByService[serviceId];
    if (mappedId) {
      found.push({
        itemId: mappedId,
        documentKind: det.documentKind,
        ownershipRelation: 'applicant',
        ownershipValid: true,
      });
    } else {
      // Check dynamically registered packs by matching optionId or documentKind in alternativeBundles!
      for (const row of mod.pack.checklist) {
        for (const bundle of row.alternativeBundles ?? []) {
          for (const opt of bundle) {
            if (opt.documentKind === det.documentKind || opt.optionId === det.documentKind) {
              found.push({
                itemId: opt.optionId,
                documentKind: det.documentKind,
                ownershipRelation: 'applicant',
                ownershipValid: true,
              });
            }
          }
        }
      }
    }
  }

  return found;
}

function recomputeTaskProjection(
  mod: LoadedServiceModule,
  task: UniversalTaskState,
): void {
  const plan = solveServicePackDocumentPlan(mod, task.confirmedInventory, task.facts);
  task.plan = plan;

  const refs = new Set<string>();
  for (const a of plan.assignments) {
    for (const pid of a.passageIds) refs.add(pid);
  }
  for (const n of plan.rejectedNotices ?? []) {
    for (const pid of n.passageIds) refs.add(pid);
  }
  if (refs.size === 0) {
    for (const r of mod.pack.checklist[0]?.refs ?? []) refs.add(r);
  }
  task.citationRefs = [...refs];

  if (task.pending) {
    task.exportBlocked = true;
    task.headlineEn = 'Confirm this update before changing your checklist';
    task.headlineHi = 'अपनी सूची बदलने से पहले इस बदलाव की पुष्टि करें';
    task.spokenReplyEn = `${task.pending.summaryEn} Please confirm Yes or No.`;
    task.spokenReplyHi = `${task.pending.summaryHi} कृपया हाँ या नहीं में पुष्टि करें।`;
    task.conciseReplyEn = `${task.pending.summaryEn} Confirm Yes or No?`;
    task.conciseReplyHi = `${task.pending.summaryHi} हाँ या नहीं?`;
    return;
  }

  if (task.disputedItemIds.length > 0) {
    task.exportBlocked = true;
    const item = task.disputedItemIds[0]!;
    task.headlineEn = `Clarify ownership for ${item.replace(/_/g, ' ')}`;
    task.headlineHi = 'दस्तावेज़ किसके नाम पर है, स्पष्ट करें';
    task.spokenReplyEn =
      'Whose name is printed on that document—yours or another family member? Your other confirmed facts remain saved.';
    task.spokenReplyHi =
      'उस कागज़ पर किसका नाम लिखा है—आपका या परिवार के किसी सदस्य का? आपकी बाकी जानकारी सुरक्षित है।';
    task.conciseReplyEn = 'Is that document in your own name or someone else’s?';
    task.conciseReplyHi = 'वह कागज़ आपके नाम पर है या किसी और के?';
    return;
  }

  // Check if a discriminating question is triggered or unresolved
  if (task.activeDiscriminatingQuestionId) {
    const dq = mod.metadata.discriminatingQuestions.find(
      (q) => q.questionId === task.activeDiscriminatingQuestionId,
    );
    if (dq && !task.facts[dq.factKey]) {
      for (const pid of dq.passageIds) refs.add(pid);
      task.citationRefs = [...refs];
      task.exportBlocked = false;
      task.headlineEn = `${mod.serviceTitleEn} · One detail changes your options`;
      task.headlineHi = `${mod.serviceTitleHi} · एक विवरण से विकल्प बदलते हैं`;
      task.spokenReplyEn = dq.promptEn;
      task.spokenReplyHi = dq.promptHi;
      task.conciseReplyEn = dq.concisePromptEn;
      task.conciseReplyHi = dq.concisePromptHi;
      return;
    }
  }

  // Check pending cross-task consent (P10 / UX16)
  if (plan.pendingCrossTaskConsentItems && plan.pendingCrossTaskConsentItems.length > 0) {
    const itemLabel = plan.pendingCrossTaskConsentItems[0]!.replace(/_/g, ' ');
    task.exportBlocked = false;
    task.headlineEn = `Reuse ${itemLabel} from your earlier task?`;
    task.headlineHi = `क्या पिछले कार्य का दस्तावेज़ (${itemLabel}) यहाँ जाँचें?`;
    task.spokenReplyEn = `You mentioned ${itemLabel} in your earlier task. May I check it against ${mod.serviceTitleEn} rules?`;
    task.spokenReplyHi = `आपने पिछले कार्य में ${itemLabel} बताया था। क्या मैं इसे ${mod.serviceTitleHi} के नियमों के अनुसार जांचूँ?`;
    task.conciseReplyEn = `Use your earlier ${itemLabel} for ${mod.serviceTitleEn} too?`;
    task.conciseReplyHi = `क्या पिछला ${itemLabel} यहाँ भी उपयोग करें?`;
    return;
  }

  const prefixEn = mod.metadata.isSyntheticFictional ? 'For this fictional practice service: ' : '';
  const prefixHi = mod.metadata.isSyntheticFictional ? 'इस काल्पनिक अभ्यास सेवा के लिए: ' : '';

  if (plan.coveredMandatoryCount === plan.totalMandatoryCount && plan.totalMandatoryCount > 0) {
    task.exportBlocked = false;
    const carryListEn = plan.distinctItemsToCarry
      .map((i) => formatInventoryItemLabel(mod, i, 'en'))
      .join(', ');
    const carryListHi = plan.distinctItemsToCarry
      .map((i) => formatInventoryItemLabel(mod, i, 'hi'))
      .join(', ');
    task.headlineEn = `${mod.serviceTitleEn} · Preparation draft ready (${plan.coveredMandatoryCount}/${plan.totalMandatoryCount} covered)`;
    task.headlineHi = `${mod.serviceTitleHi} · तैयारी ड्राफ्ट उपलब्ध (${plan.coveredMandatoryCount}/${plan.totalMandatoryCount} पूर्ण)`;
    task.spokenReplyEn = `${prefixEn}Your reported documents (${carryListEn}) cover the listed requirements. Final verification belongs to ${mod.officeNameEn}.`;
    task.spokenReplyHi = `${prefixHi}आपके बताए गए कागज़ (${carryListHi}) सूचीबद्ध आवश्यकताओं को पूरा करते हैं। अंतिम सत्यापन ${mod.officeNameHi} करेगा।`;
    task.conciseReplyEn = `${prefixEn}Listed documents covered (${carryListEn}). Review your preparation checklist.`;
    task.conciseReplyHi = `${prefixHi}सूचीबद्ध कागज़ पूरे हैं। अपनी तैयारी सूची जांचें।`;
    return;
  }

  task.exportBlocked = false;
  const missingList = plan.newlyRequestedItems
    .map((i) => formatInventoryItemLabel(mod, i, 'en'))
    .join(', ');
  const rejectedMsgEn =
    plan.rejectedNotices && plan.rejectedNotices.length > 0
      ? `${plan.rejectedNotices[0]!.explanationEn} `
      : '';
  const rejectedMsgHi =
    plan.rejectedNotices && plan.rejectedNotices.length > 0
      ? `${plan.rejectedNotices[0]!.explanationHi} `
      : '';

  task.headlineEn = `${mod.serviceTitleEn} · ${plan.coveredMandatoryCount} of ${plan.totalMandatoryCount} requirements covered`;
  task.headlineHi = `${mod.serviceTitleHi} · ${plan.totalMandatoryCount} में से ${plan.coveredMandatoryCount} आवश्यकताएँ स्पष्ट`;
  task.spokenReplyEn = `${prefixEn}${rejectedMsgEn}Still needed for your checklist: ${missingList || 'one listed proof'}. Do you have any of the listed alternatives?`;
  task.spokenReplyHi = `${prefixHi}${rejectedMsgHi}तैयारी सूची के लिए अभी आवश्यक: ${missingList || 'सूचीबद्ध प्रमाण'}। क्या आपके पास इनमें से कोई विकल्प है?`;
  task.conciseReplyEn = `${prefixEn}${rejectedMsgEn}Still needed: ${missingList || 'listed proof'}. Which option do you have?`;
  task.conciseReplyHi = `${prefixHi}${rejectedMsgHi}अभी आवश्यक: ${missingList || 'सूचीबद्ध प्रमाण'}। आपके पास कौन सा कागज़ है?`;
}

/**
 * Processes a user turn across multi-service packs, subordinate tasks, minimal pairs,
 * and cited-information fallbacks (Sections 2, 4, 5, 7).
 */
export function processUniversalServiceTurn(params: {
  container: MultiTaskSessionContainer;
  registry: ServiceRegistry;
  retriever: HybridKnowledgeRetriever;
  rawUtterance: string;
  targetCitedServiceId?: string;
  forcedServiceId?: string;
}): MultiTaskSessionContainer {
  const next = structuredClone(params.container);
  const task = next.tasks[next.activeTaskId]!;
  const redaction = screenAndRedactTranscript(params.rawUtterance);
  const sanitized = redaction.sanitizedText;

  const mp = analyzeMinimalPairDistinctions(sanitized, {
    activePromptId: task.activePromptId,
  });

  // S16: Refuse consequential government form submission requests explicitly
  if (mp.actionIntentKind === 'submit_application_command') {
    task.caseRevision += 1;
    next.revokedResponseIds.push(task.responseId);
    task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
    task.headlineEn = 'Navi AI prepares your draft—you submit on the official portal';
    task.headlineHi = 'Navi AI केवल तैयारी कराता है—आधिकारिक पोर्टल पर आवेदन आप स्वयं जमा करते हैं';
    task.spokenReplyEn =
      'I cannot submit an official government application on your behalf. I can prepare your document checklist and portal handoff guide so you can review and submit it yourself.';
    task.spokenReplyHi =
      'मैं आपकी ओर से सरकारी आवेदन जमा नहीं कर सकता। मैं आपकी दस्तावेज़ सूची और पोर्टल गाइड तैयार कर सकता हूँ ताकि आप स्वयं जाँच कर जमा करें।';
    task.conciseReplyEn =
      'I cannot submit official forms for you, only prepare your checklist and handoff guide.';
    task.conciseReplyHi =
      'मैं सरकारी फॉर्म जमा नहीं करता—केवल आपकी तैयारी सूची और गाइड बनाता हूँ।';
    return next;
  }

  // Detect service from utterance (or keep active task's service, or propose subordinate task!)
  const detected = params.registry.detectServiceFromUtterance(sanitized);
  const detectedOther = task.serviceKey
    ? params.registry.detectServiceFromUtterance(sanitized, task.serviceKey.serviceId)
    : null;

  // Subordinate task detection (Story D / UX06: on Passport task, user mentions fixing PAN name first!)
  if (
    task.serviceKey &&
    detectedOther &&
    /\b(actually\s+correct|correct\s+(?:the\s+|my\s+)?pan\s+first|before\s+this|fix\s+my\s+pan|pan\s+name|wrong\s+name\s+on\s+pan|पैन\s+में\s+नाम\s+गलत|पहले\s+पैन\s+सुधार)\b/iu.test(
      sanitized,
    )
  ) {
    task.caseRevision += 1;
    const pendingId = `pend_sub_${task.caseRevision}`;
    task.pending = {
      id: pendingId,
      baseRevision: task.caseRevision,
      kind: 'open_subordinate_task',
      summaryEn: `Open a separate ${detectedOther.module.serviceTitleEn} checklist while keeping your ${task.serviceKey.serviceId} progress saved?`,
      summaryHi: `आपकी वर्तमान प्रगति सुरक्षित रखते हुए ${detectedOther.module.serviceTitleHi} की अलग तैयारी सूची खोलें?`,
      patch: {
        subordinateServiceId: detectedOther.serviceKey.serviceId,
      },
    };
    task.activePromptId = pendingId;
    next.revokedResponseIds.push(task.responseId);
    task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
    const currentMod = params.registry.resolve({ serviceId: task.serviceKey.serviceId });
    if (currentMod) recomputeTaskProjection(currentMod, task);
    return next;
  }

  let activeMod: LoadedServiceModule | null = task.serviceKey
    ? params.registry.resolve({
        serviceId: task.serviceKey.serviceId,
        version: task.serviceKey.packVersion,
      })
    : null;

  if (!activeMod && params.forcedServiceId) {
    const forced = params.registry.resolve({ serviceId: params.forcedServiceId });
    if (forced) {
      activeMod = forced;
      task.serviceKey = {
        country: forced.metadata.country,
        jurisdiction: forced.metadata.jurisdiction,
        authority: forced.metadata.authorityEn,
        serviceId: forced.pack.id,
        variant: forced.metadata.variant,
        packVersion: forced.pack.version,
      };
      task.coverageLevel = 'supported_preparation';
    }
  }

  if (!activeMod && detected) {
    activeMod = detected.module;
    task.serviceKey = detected.serviceKey;
    task.coverageLevel = 'supported_preparation';
  }

  // Unsupported variant routing (e.g. minor passport, reissue, PAN live status S15, renewal)
  const unsupportedVariantId =
    detected?.unsupportedVariantId ??
    (activeMod
      ? activeMod.metadata.unsupportedVariants.find((uv) =>
          uv.keywords.some((kw) => sanitized.toLowerCase().includes(kw.toLowerCase())),
        )?.variantId ?? null
      : null);

  if (activeMod && unsupportedVariantId) {
    const uv = activeMod.metadata.unsupportedVariants.find(
      (u) => u.variantId === unsupportedVariantId,
    )!;
    task.intent = 'unsupported_variant';
    task.caseRevision += 1;
    next.revokedResponseIds.push(task.responseId);
    task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
    task.citationRefs = [...uv.passageIds];
    task.headlineEn = `${activeMod.serviceTitleEn} · ${uv.labelEn}`;
    task.headlineHi = `${activeMod.serviceTitleHi} · ${uv.labelHi}`;
    task.spokenReplyEn = uv.guidanceEn;
    task.spokenReplyHi = uv.guidanceHi;
    task.conciseReplyEn = uv.guidanceEn;
    task.conciseReplyHi = uv.guidanceHi;
    task.officeQuestionEn = uv.officeQuestionEn;
    task.officeQuestionHi = uv.officeQuestionHi;
    task.exportBlocked = true;
    return next;
  }

  // Cited-information / Unconfirmed service handling when no reviewed pack matches (M03, M06, Story F)
  if (!activeMod) {
    const citedId = params.targetCitedServiceId ?? 'unindexed-public-service';
    const retrieved = params.retriever.query({
      serviceId: citedId,
      rawQuestion: sanitized,
    });
    task.caseRevision += 1;
    next.revokedResponseIds.push(task.responseId);
    task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
    task.intent = 'cited_only_inquiry';
    task.coverageLevel = retrieved.coverageLevel;
    task.exportBlocked = true;

    if (!retrieved.abstained && retrieved.hits.length > 0) {
      const top = retrieved.hits[0]!.chunk;
      task.citationRefs = retrieved.hits.map((h) => h.chunk.passageCode);
      task.headlineEn = `Cited official excerpt (${top.authorityNameEn}) · No verified checklist pack`;
      task.headlineHi = `उद्धृत आधिकारिक अंश (${top.authorityNameHi}) · पूर्ण सत्यापित सूची उपलब्ध नहीं`;
      task.spokenReplyEn = `From ${top.authorityNameEn} (${top.sectionLocator}): "${top.excerptText}". Navi AI does not yet have a full reviewed checklist pack for this service—confirm remaining local requirements with the issuing office.`;
      task.spokenReplyHi = `${top.authorityNameHi} (${top.sectionLocator}) के अनुसार: "${top.excerptText}"। इस सेवा के लिए पूर्ण सत्यापित चेकलिस्ट पैक उपलब्ध नहीं है—शेष नियम संबंधित कार्यालय से सुनिश्चित करें।`;
      task.conciseReplyEn = `Cited from ${top.authorityNameEn}: ${top.excerptText} (Confirm full checklist with the office.)`;
      task.conciseReplyHi = `${top.authorityNameHi} से उद्धृत नियम मिला; शेष शर्तें कार्यालय से जांचें।`;
    } else {
      task.citationRefs = [];
      task.headlineEn = 'No verified rule pack or official source indexed for this request yet';
      task.headlineHi = 'इस सेवा के लिए अभी कोई सत्यापित नियम पैक या आधिकारिक स्रोत उपलब्ध नहीं है';
      task.spokenReplyEn =
        retrieved.suggestedOfficeQuestionEn ??
        'I do not have verified official passages for this service yet and will not guess the requirements. Please check the issuing department’s official circular.';
      task.spokenReplyHi =
        retrieved.suggestedOfficeQuestionHi ??
        'इस सेवा के लिए अभी सत्यापित आधिकारिक स्रोत उपलब्ध नहीं हैं, इसलिए मैं अनुमान से सूची नहीं बनाऊँगा। कृपया संबंधित विभाग की आधिकारिक सूचना देखें।';
      task.conciseReplyEn = 'No verified official source indexed yet; please check with the issuing office.';
      task.conciseReplyHi = 'सत्यापित आधिकारिक स्रोत उपलब्ध नहीं है; कृपया संबंधित कार्यालय से पूछें।';
      task.officeQuestionEn = retrieved.suggestedOfficeQuestionEn;
      task.officeQuestionHi = retrieved.suggestedOfficeQuestionHi;
    }
    return next;
  }

  // Unsupported attribute check inside a supported service (e.g. R10 express fee question!)
  const kbCheck = params.retriever.query({
    serviceId: activeMod.pack.id,
    variant: activeMod.metadata.variant,
    rawQuestion: sanitized,
  });
  if (kbCheck.abstained && kbCheck.abstentionReason === 'UNCONFIRMED_IN_SOURCES') {
    task.caseRevision += 1;
    next.revokedResponseIds.push(task.responseId);
    task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
    task.headlineEn = `${activeMod.serviceTitleEn} · Detail unconfirmed in official sources`;
    task.headlineHi = `${activeMod.serviceTitleHi} · आधिकारिक स्रोतों में विवरण की पुष्टि नहीं`;
    task.spokenReplyEn =
      kbCheck.suggestedOfficeQuestionEn ??
      `That detail is not confirmed in the reviewed sources for ${activeMod.serviceTitleEn}.`;
    task.spokenReplyHi =
      kbCheck.suggestedOfficeQuestionHi ??
      `${activeMod.serviceTitleHi} के उपलब्ध स्रोतों में इस विवरण की पुष्टि नहीं है।`;
    task.conciseReplyEn = task.spokenReplyEn;
    task.conciseReplyHi = task.spokenReplyHi;
    task.officeQuestionEn = kbCheck.suggestedOfficeQuestionEn;
    task.officeQuestionHi = kbCheck.suggestedOfficeQuestionHi;
    return next;
  }

  // S14: Reject third-party child/relative marksheet without collecting third-party identity
  if (mp.documentSubject === 'third_party_child_or_other') {
    task.caseRevision += 1;
    next.revokedResponseIds.push(task.responseId);
    task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
    task.headlineEn = 'Documents must belong to the applicant (unless a rule explicitly permits otherwise)';
    task.headlineHi = 'दस्तावेज़ आवेदक से संबंधित होना चाहिए';
    task.spokenReplyEn =
      'Another person’s school certificate or ID cannot prove your own identity or date of birth. Please do not share their personal details—do you have a listed document in your own name?';
    task.spokenReplyHi =
      'किसी अन्य व्यक्ति (जैसे बेटी/बच्चे) की मार्कशीट आपके स्वयं के प्रमाण के लिए मान्य नहीं है। कृपया उनका विवरण साझा न करें—क्या आपके अपने नाम का कोई कागज़ है?';
    task.conciseReplyEn =
      'A child’s document cannot be used for your proof. Do you have a listed paper in your own name?';
    task.conciseReplyHi =
      'बच्चे का कागज़ आपके प्रमाण के लिए मान्य नहीं है। क्या आपके नाम का कागज़ है?';
    return next;
  }

  // S13: Hypothetical ownership question ("If my father has a bill..." / "Can I use my mother's bill?")
  if (mp.ownershipAssertion === 'hypothetical_inquiry') {
    task.intent = task.intent === 'unselected' ? 'single_question' : task.intent;
    task.caseRevision += 1;
    next.revokedResponseIds.push(task.responseId);
    task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
    task.citationRefs = kbCheck.hits.map((h) => h.chunk.passageCode);
    if (activeMod.pack.id === 'river-library-membership') {
      task.headlineEn = 'Fictional service rule: Household bill requires signed residence note (RL2)';
      task.headlineHi = 'काल्पनिक नियम: घरेलू बिल के साथ हस्ताक्षरित निवास नोट आवश्यक है (RL2)';
      task.spokenReplyEn =
        'For this fictional service, a household utility bill within 90 days can be used only together with a residence note signed by the named bill holder (RL2). If the bill is in your own name, no note is needed (RL3).';
      task.spokenReplyHi =
        'इस काल्पनिक सेवा में 90 दिन के भीतर का घरेलू बिल केवल बिल धारक के हस्ताक्षरित निवास नोट के साथ मान्य है (RL2)। अपने नाम के बिल पर नोट आवश्यक नहीं है (RL3)।';
    } else {
      task.headlineEn = `${activeMod.serviceTitleEn} · Household bill ownership rule`;
      task.headlineHi = `${activeMod.serviceTitleHi} · घरेलू बिल स्वामित्व नियम`;
      task.spokenReplyEn =
        'A parent’s or relative’s utility bill does not automatically establish your own present address proof for an adult application; check an own-name listed proof or confirm with the issuing office.';
      task.spokenReplyHi =
        'वयस्क आवेदन में माता-पिता के नाम का बिल स्वतः आपके पते का पक्का सबूत नहीं माना जाता; अपने नाम का कागज़ देखें या कार्यालय से पुष्टि करें।';
    }
    task.conciseReplyEn = task.spokenReplyEn;
    task.conciseReplyHi = task.spokenReplyHi;
    return next;
  }

  // Answer discriminating question options if one matches
  for (const dq of activeMod.metadata.discriminatingQuestions) {
    for (const opt of dq.options) {
      if (opt.keywords.some((kw) => sanitized.toLowerCase().includes(kw.toLowerCase()))) {
        task.facts[dq.factKey] = opt.value;
        if (task.activeDiscriminatingQuestionId === dq.questionId) {
          task.activeDiscriminatingQuestionId = null;
        }
        if (opt.value === 'matric_cert_with_dob') {
          task.confirmedInventory.push({
            itemId: 'matriculation_certificate_with_dob',
            documentKind: 'class10_certificate',
            ownershipRelation: 'applicant',
            ownershipValid: true,
          });
        } else if (opt.value === 'completion_certificate') {
          task.confirmedInventory.push({
            itemId: 'school_completion_certificate',
            documentKind: 'school_completion_certificate',
            ownershipRelation: 'applicant',
            ownershipValid: true,
          });
        } else if (opt.value === 'attendance_or_other' || opt.value === 'attendance_note') {
          task.confirmedInventory.push({
            itemId: 'attendance_note',
            documentKind: 'attendance_note',
            ownershipRelation: 'applicant',
            ownershipValid: true,
          });
        }
      }
    }

    // Trigger discriminating question if ambiguous keyword mentioned (e.g. "school paper" M01)
    if (
      !task.facts[dq.factKey] &&
      (!dq.triggerKeywords ||
        dq.triggerKeywords.some((tk) => sanitized.toLowerCase().includes(tk.toLowerCase())))
    ) {
      task.activeDiscriminatingQuestionId = dq.questionId;
    }
  }

  // Detect reported inventory items
  const newItems = detectInventoryMentions(activeMod, sanitized, mp);

  // Check if this contradicts an already-confirmed ownership (R03: "Actually, the bill is mine")
  const isOwnershipCorrection =
    /\b(actually|in\s+fact|sorry|दरअसल|गलती\s+से|बिल\s+मेरे\s+नाम)\b/iu.test(sanitized) &&
    newItems.length > 0;

  if (isOwnershipCorrection && task.confirmedInventory.length > 0) {
    const pendId = `pend_corr_${task.caseRevision + 1}`;
    const removeIds = newItems.some((i) => i.itemId === 'own_name_utility_bill_90d')
      ? ['household_utility_bill_90d']
      : [];
    task.pending = {
      id: pendId,
      baseRevision: task.caseRevision + 1,
      kind: 'fact_or_inventory_update',
      summaryEn: 'Update your reported utility bill ownership to your own name?',
      summaryHi: 'क्या बिल के स्वामित्व को आपके स्वयं के नाम पर अपडेट करें?',
      patch: {
        upsertInventory: newItems,
        removeItemIds: removeIds,
      },
    };
    task.activePromptId = pendId;
  } else {
    for (const item of newItems) {
      const idx = task.confirmedInventory.findIndex((x) => x.itemId === item.itemId);
      if (idx >= 0) {
        task.confirmedInventory[idx] = item;
      } else {
        task.confirmedInventory.push(item);
      }
    }
  }

  task.intent =
    task.intent === 'unselected'
      ? /\?/.test(sanitized) && newItems.length <= 1
        ? 'single_question'
        : 'checklist_preparation'
      : task.intent;

  task.caseRevision += 1;
  next.revokedResponseIds.push(task.responseId);
  task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
  recomputeTaskProjection(activeMod, task);
  return next;
}

/**
 * Confirms a pending proposal with idempotency on exact (pendingId, actionId) retry (S04)
 * and rejection on second-tab consumed/stale attempts with a different actionId (S06, S18).
 */
export function confirmUniversalTaskPending(params: {
  container: MultiTaskSessionContainer;
  registry: ServiceRegistry;
  pendingId: string;
  actionId: string;
  expectedBaseRevision: number;
}): {
  ok: boolean;
  errorCode?: 'CONSUMED_OR_STALE_PENDING' | 'PROMPT_MISMATCH';
  container: MultiTaskSessionContainer;
} {
  const next = structuredClone(params.container);
  const task = next.tasks[next.activeTaskId]!;

  // S04 vs S06: Check if this pendingId was ALREADY consumed!
  const alreadyConsumed = task.consumedPendingById[params.pendingId];
  if (alreadyConsumed) {
    if (alreadyConsumed.actionId === params.actionId) {
      // S04: Exact duplicate retry of the same confirmation request -> return identical resulting state idempotently!
      return { ok: true, container: next };
    }
    // S06: Second tab trying to confirm an already-consumed pendingId with a different actionId -> reject!
    return {
      ok: false,
      errorCode: 'CONSUMED_OR_STALE_PENDING',
      container: next,
    };
  }

  if (
    !task.pending ||
    task.pending.id !== params.pendingId ||
    task.caseRevision !== params.expectedBaseRevision
  ) {
    return {
      ok: false,
      errorCode: 'PROMPT_MISMATCH',
      container: next,
    };
  }

  const pending = task.pending;
  task.pending = null;

  if (pending.kind === 'open_subordinate_task' && pending.patch.subordinateServiceId) {
    const subMod = params.registry.resolve({ serviceId: pending.patch.subordinateServiceId });
    if (subMod) {
      const subId = `task_sub_${Object.keys(next.tasks).length + 1}`;
      const subTask = createEmptyUniversalTask(subId, task.taskId);
      subTask.serviceKey = params.registry.toServiceKey(subMod);
      subTask.intent = 'checklist_preparation';
      subTask.returnQuestionPromptEn = task.spokenReplyEn;
      subTask.returnQuestionPromptHi = task.spokenReplyHi;

      // Carry parent's confirmed inventory ONLY as unconsented candidates requiring explicit reuse consent (P10 / UX16)!
      subTask.confirmedInventory = task.confirmedInventory.map((it) => ({
        ...it,
        fromOtherTaskId: task.taskId,
        consentedForCurrentTask: false,
      }));
      if (subMod.metadata.discriminatingQuestions[0]) {
        subTask.activeDiscriminatingQuestionId =
          subMod.metadata.discriminatingQuestions[0].questionId;
      }

      subTask.caseRevision = 1;
      subTask.responseId = makeTaskResponseId(subId, 1);
      recomputeTaskProjection(subMod, subTask);

      task.caseRevision += 1;
      task.consumedPendingById[pending.id] = {
        committedRevision: task.caseRevision,
        actionId: params.actionId,
      };
      if (task.serviceKey) {
        const parentMod = params.registry.resolve({ serviceId: task.serviceKey.serviceId });
        if (parentMod) recomputeTaskProjection(parentMod, task);
      }
      next.tasks[subId] = subTask;
      next.activeTaskId = subId;
      return { ok: true, container: next };
    }
  }

  if (pending.patch.removeItemIds) {
    task.confirmedInventory = task.confirmedInventory.filter(
      (it) => !pending.patch.removeItemIds!.includes(it.itemId),
    );
  }
  if (pending.patch.upsertInventory) {
    for (const item of pending.patch.upsertInventory) {
      const idx = task.confirmedInventory.findIndex((x) => x.itemId === item.itemId);
      if (idx >= 0) task.confirmedInventory[idx] = item;
      else task.confirmedInventory.push(item);
    }
  }
  if (pending.patch.setFacts) {
    Object.assign(task.facts, pending.patch.setFacts);
  }
  if (pending.patch.consentReuseItemIds) {
    for (const it of task.confirmedInventory) {
      if (pending.patch.consentReuseItemIds.includes(it.itemId)) {
        it.consentedForCurrentTask = true;
      }
    }
  }

  task.caseRevision += 1;
  next.revokedResponseIds.push(task.responseId);
  task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
  task.consumedPendingById[pending.id] = {
    committedRevision: task.caseRevision,
    actionId: params.actionId,
  };
  task.auditTrail.push({
    revision: task.caseRevision,
    event: 'pending_confirmed',
    detailEn: pending.summaryEn,
  });

  if (task.serviceKey) {
    const mod = params.registry.resolve({ serviceId: task.serviceKey.serviceId });
    if (mod) recomputeTaskProjection(mod, task);
  }

  return { ok: true, container: next };
}

/**
 * Grants explicit user consent to reuse reported evidence from a parent/sibling task
 * and re-evaluates it strictly under the current task's service pack rules (P10 / UX16).
 */
export function grantCrossTaskEvidenceConsent(params: {
  container: MultiTaskSessionContainer;
  registry: ServiceRegistry;
  itemIds: string[];
}): MultiTaskSessionContainer {
  const next = structuredClone(params.container);
  const task = next.tasks[next.activeTaskId]!;
  for (const it of task.confirmedInventory) {
    if (params.itemIds.includes(it.itemId)) {
      it.consentedForCurrentTask = true;
    }
  }
  task.caseRevision += 1;
  next.revokedResponseIds.push(task.responseId);
  task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
  if (task.serviceKey) {
    const mod = params.registry.resolve({ serviceId: task.serviceKey.serviceId });
    if (mod) recomputeTaskProjection(mod, task);
  }
  return next;
}

/**
 * S07 & S08: Disputes or retracts a dispute on a specific document's owner without
 * losing unrelated confirmed facts or fabricating new documents!
 */
export function setDocumentOwnershipDispute(params: {
  container: MultiTaskSessionContainer;
  registry: ServiceRegistry;
  itemId: string;
  disputed: boolean;
}): MultiTaskSessionContainer {
  const next = structuredClone(params.container);
  const task = next.tasks[next.activeTaskId]!;
  if (params.disputed) {
    if (!task.disputedItemIds.includes(params.itemId)) {
      task.disputedItemIds.push(params.itemId);
    }
    task.auditTrail.push({
      revision: task.caseRevision + 1,
      event: 'ownership_disputed',
      detailEn: `Disputed ownership of ${params.itemId}`,
    });
  } else {
    task.disputedItemIds = task.disputedItemIds.filter((id) => id !== params.itemId);
    task.auditTrail.push({
      revision: task.caseRevision + 1,
      event: 'ownership_dispute_retracted',
      detailEn: `Retracted ownership dispute on ${params.itemId} without changing confirmed facts`,
    });
  }

  task.caseRevision += 1;
  next.revokedResponseIds.push(task.responseId);
  task.responseId = makeTaskResponseId(task.taskId, task.caseRevision);
  if (task.serviceKey) {
    const mod = params.registry.resolve({ serviceId: task.serviceKey.serviceId });
    if (mod) recomputeTaskProjection(mod, task);
  }
  return next;
}

export function returnToParentTask(
  container: MultiTaskSessionContainer,
): MultiTaskSessionContainer {
  const next = structuredClone(container);
  const current = next.tasks[next.activeTaskId];
  if (current?.parentTaskId && next.tasks[current.parentTaskId]) {
    next.activeTaskId = current.parentTaskId;
  }
  return next;
}

/**
 * Projects an active UniversalTaskState into a full CaseProjection so all UI views,
 * voice TTS endpoints, and PDF exports work uniformly across every registered service pack.
 */
export function projectUniversalTaskToCaseProjection(
  mod: LoadedServiceModule | null,
  container: MultiTaskSessionContainer,
  baseState: CaseState,
  isSimulatedProvider: boolean,
): CaseProjection {
  const task = container.tasks[container.activeTaskId]!;
  const locale = baseState.locale;

  const checklist: ProjectedChecklistRow[] = mod
    ? mod.pack.checklist.map((row) => {
        const assignment = task.plan?.assignments.find((a) => a.requirementId === row.id);
        const status = row.conditional
          ? 'conditional'
          : assignment?.satisfied
            ? 'reported'
            : assignment?.applicability === 'unresolved'
              ? 'clarify'
              : 'unchecked';
        const statusLabelEn =
          status === 'reported'
            ? 'Reported'
            : status === 'clarify'
              ? 'Clarify'
              : status === 'conditional'
                ? 'If applicable'
                : 'To check';
        const statusLabelHi =
          status === 'reported'
            ? 'उपलब्ध बताया गया'
            : status === 'clarify'
              ? 'स्पष्ट करें'
              : status === 'conditional'
                ? 'यदि लागू हो'
                : 'जाँचना शेष';

        const otherEn = (row.alternativeBundles ?? [])
          .map((b) => b.map((o) => o.labelEn).join(' + '))
          .slice(0, 4);
        const otherHi = (row.alternativeBundles ?? [])
          .map((b) => b.map((o) => o.labelHi).join(' + '))
          .slice(0, 4);

        return {
          id: row.id,
          labelEn: row.en,
          labelHi: row.hi,
          status,
          statusLabelEn,
          statusLabelHi,
          selectedOption: assignment?.satisfiedByReported[0] ?? null,
          noteEn:
            assignment && assignment.missingItems.length > 0
              ? `Option needs: ${assignment.missingItems.map((m) => m.replace(/_/g, ' ')).join(', ')}`
              : null,
          noteHi:
            assignment && assignment.missingItems.length > 0
              ? `आवश्यक विकल्प: ${assignment.missingItems.map((m) => m.replace(/_/g, ' ')).join(', ')}`
              : null,
          otherListedOptionsEn: otherEn,
          otherListedOptionsHi: otherHi,
          sourceIds: assignment && assignment.passageIds.length > 0 ? assignment.passageIds : [...row.refs],
          conditional: row.conditional,
          privateDisclosure: false,
        };
      })
    : [];

  const reportedFacts: ProjectedFactRow[] = task.confirmedInventory
    .filter((it) => !it.fromOtherTaskId || it.consentedForCurrentTask)
    .map((it, idx) => ({
      key: `inv_${it.itemId}_${idx}`,
      labelEn: 'Reported document',
      labelHi: 'बताया गया दस्तावेज़',
      valueEn: `${formatInventoryItemLabel(mod, it.itemId, 'en')}${it.ownershipRelation === 'household' ? ' (household)' : ''}`,
      valueHi: `${formatInventoryItemLabel(mod, it.itemId, 'hi')}${it.ownershipRelation === 'household' ? ' (घरेलू)' : ''}`,
      turnId: `r${task.caseRevision}`,
      isUpdatedAtCurrentRevision: true,
      sourceIds: task.citationRefs.slice(0, 2),
    }));

  const serviceTitleEn = mod?.serviceTitleEn ?? 'Cited Public Information';
  const serviceTitleHi = mod?.serviceTitleHi ?? 'उद्धृत सार्वजनिक जानकारी';
  const officeNameEn = mod?.officeNameEn ?? 'Competent Issuing Office';
  const officeNameHi = mod?.officeNameHi ?? 'संबंधित जारीकर्ता कार्यालय';

  const neutralEn = `${serviceTitleEn} preparation summary. ${task.conciseReplyEn}`;
  const neutralHi = `${serviceTitleHi} तैयारी सारांश। ${task.conciseReplyHi}`;

  return {
    packId: mod?.pack.id ?? baseState.packId,
    packVersion: mod?.pack.version ?? baseState.packVersion,
    mode: mod?.pack.mode ?? baseState.mode,
    isSimulatedProvider,
    serviceTitleEn,
    serviceTitleHi,
    officeNameEn,
    officeNameHi,
    locale,
    phase: task.pending ? 'confirming' : 'speaking',
    revision: baseState.revision,
    responseId: baseState.responseId,
    residenceAction: task.intent.toUpperCase(),
    currentOutput: task.officeQuestionEn
      ? 'mock_referral'
      : task.coverageLevel === 'supported_preparation'
        ? 'checklist'
        : 'incomplete',
    overlineEn: mod
      ? `${mod.metadata.authorityEn} · ${mod.metadata.variantLabelEn}`
      : 'Cited Official Information · No Authoritative Checklist',
    overlineHi: mod
      ? `${mod.metadata.authorityHi} · ${mod.metadata.variantLabelHi}`
      : 'उद्धृत आधिकारिक जानकारी · पूर्ण सूची उपलब्ध नहीं',
    headlineEn: task.headlineEn,
    headlineHi: task.headlineHi,
    subtextEn: task.spokenReplyEn,
    subtextHi: task.spokenReplyHi,
    spokenReplyHi: task.spokenReplyHi,
    spokenReplyEn: task.spokenReplyEn,
    conciseSpokenReplyHi: task.conciseReplyHi,
    conciseSpokenReplyEn: task.conciseReplyEn,
    maySuggestWitnesses: false,
    exportBlocked: task.exportBlocked,
    exportBlockedReasonEn: task.exportBlocked
      ? 'Confirm pending updates or select a supported checklist service before exporting.'
      : null,
    exportBlockedReasonHi: task.exportBlocked
      ? 'निर्यात से पहले लंबित बदलाव की पुष्टि करें या समर्थित सेवा चुनें।'
      : null,
    hasFacts: reportedFacts.length > 0 || Object.keys(task.facts).length > 0,
    correctionBanner: null,
    nextAction: {
      overlineEn: task.officeQuestionEn ? 'Question for the office' : 'Next step',
      overlineHi: task.officeQuestionHi ? 'कार्यालय से पूछने का प्रश्न' : 'अगला कदम',
      textEn: task.conciseReplyEn,
      textHi: task.conciseReplyHi,
      officeQuestionHi: task.officeQuestionHi,
      officeQuestionEn: task.officeQuestionEn,
      explanationEn: mod?.metadata.isSyntheticFictional
        ? 'Fictional practice service — no real authority or submission exists.'
        : 'Preparation draft only — final verification belongs to the issuing authority.',
      explanationHi: mod?.metadata.isSyntheticFictional
        ? 'काल्पनिक अभ्यास सेवा — कोई वास्तविक सरकारी आवेदन नहीं है।'
        : 'केवल तैयारी ड्राफ्ट — अंतिम सत्यापन संबंधित विभाग करता है।',
      sourceIds: task.citationRefs,
      sourceLinkLabelEn:
        task.citationRefs.length > 0
          ? `View source (${task.citationRefs.join(', ')})`
          : 'Official guidance',
      sourceLinkLabelHi:
        task.citationRefs.length > 0
          ? `स्रोत देखें (${task.citationRefs.join(', ')})`
          : 'आधिकारिक मार्गदर्शन',
    },
    pendingConfirmation: task.pending
      ? {
          id: task.pending.id,
          basedOnRevision: task.pending.baseRevision,
          kind: 'fact_change',
          questionEn: task.pending.summaryEn,
          questionHi: task.pending.summaryHi,
          summaryEn: task.pending.summaryEn,
          summaryHi: task.pending.summaryHi,
          alternativesPromptEn: null,
          alternativesPromptHi: null,
        }
      : null,
    activeConflict: null,
    reportedFacts,
    checklist,
    openQuestionsEn: task.officeQuestionEn ? [task.officeQuestionEn] : [],
    openQuestionsHi: task.officeQuestionHi ? [task.officeQuestionHi] : [],
    activeSourceIds: task.citationRefs,
    auditHistory: baseState.auditHistory,
    teachBack: {
      available: false,
      status: 'idle',
      promptHi: '',
      promptEn: '',
      feedbackHi: null,
      feedbackEn: null,
    },
    c07AudioSummary: {
      available: !task.exportBlocked,
      blockedReasonEn: task.exportBlocked ? 'Complete confirmation first.' : null,
      blockedReasonHi: task.exportBlocked ? 'पहले पुष्टि पूरी करें।' : null,
      neutralScriptHi: neutralHi,
      neutralScriptEn: neutralEn,
      estimatedDurationSeconds: 12,
    },
    lowBandwidthMode: baseState.lowBandwidthMode,
    shouldOfferLowBandwidth: false,
    lastMaskedUtterance: baseState.lastMaskedUtterance,
    planLabel: task.plan?.label ?? 'supported_suggestion',
    noticeEn: mod?.metadata.isSyntheticFictional
      ? 'Fictional practice exercise only.'
      : 'Navi AI prepares checklists from public rules and never decides eligibility.',
    noticeHi: mod?.metadata.isSyntheticFictional
      ? 'केवल काल्पनिक अभ्यास उदाहरण।'
      : 'Navi AI सार्वजनिक नियमों से तैयारी सूची बनाता है; पात्रता का निर्णय विभाग करता है।',
    printWarningEn: 'Preparation summary only — not an official government certificate or receipt.',
    printWarningHi: 'केवल तैयारी सारांश — यह आधिकारिक सरकारी प्रमाणपत्र या रसीद नहीं है।',
  };
}
