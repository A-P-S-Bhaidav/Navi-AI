import type { LoadedServiceModule } from '@/services/packLoader';
import type { SourceConflictComparison, ActiveBoundaryFlag } from './types';

export interface PrecedenceResolution {
  resolvedBySupersession: boolean;
  controllingPassageId: string | null;
  conflict: SourceConflictComparison | null;
}

function checkPassageSupersession(
  mod: LoadedServiceModule,
  passageAId: string,
  passageBId: string,
): string | null {
  const pA = mod.passageMap.get(passageAId);
  const pB = mod.passageMap.get(passageBId);
  if (!pA || !pB) return null;

  if (pA.supersedesPassageIds?.includes(passageBId)) return passageAId;
  if (pB.supersedesPassageIds?.includes(passageAId)) return passageBId;

  const dA = mod.documentMap.get(pA.document);
  const dB = mod.documentMap.get(pB.document);
  if (dA?.supersedesDocumentIds?.includes(pB.document)) return passageAId;
  if (dB?.supersedesDocumentIds?.includes(pA.document)) return passageBId;

  const order = mod.pack.explicitPrecedenceOrder;
  if (order && order.length > 0 && pA.document !== pB.document) {
    const idxA = order.indexOf(pA.document);
    const idxB = order.indexOf(pB.document);
    if (idxA !== -1 && idxB !== -1 && idxA !== idxB) {
      return idxA < idxB ? passageAId : passageBId;
    }
  }

  return null;
}

export function detectResidenceBoundaryConflict(
  mod: LoadedServiceModule,
  durationMonths: number | null,
  relation: 'lt' | 'eq' | 'gt' | 'approx' | null,
): PrecedenceResolution {
  if (durationMonths !== 60 || relation !== 'eq') {
    return { resolvedBySupersession: false, controllingPassageId: null, conflict: null };
  }

  if (!mod.passageMap.has('F1') || !mod.passageMap.has('W1')) {
    return { resolvedBySupersession: false, controllingPassageId: null, conflict: null };
  }

  const controlling = checkPassageSupersession(mod, 'F1', 'W1');
  if (controlling) {
    return {
      resolvedBySupersession: true,
      controllingPassageId: controlling,
      conflict: null,
    };
  }

  return {
    resolvedBySupersession: false,
    controllingPassageId: null,
    conflict: {
      conflictId: 'residence_60m_F1_vs_W1',
      titleEn: 'Source wording differs at exactly 5 years (60 months)',
      titleHi: 'ठीक 5 साल (60 महीने) पर दोनों स्रोतों की भाषा अलग है',
      leftPassageId: 'F1',
      leftHighlightSubstring: 'minimum 5 years',
      rightPassageId: 'W1',
      rightHighlightSubstring: 'more than 5 years',
      officeQuestionHi: 'क्या ठीक पाँच साल पूरे होने पर निवास की यह शर्त पूरी होती है?',
      officeQuestionEn: 'Does completing exactly five years satisfy the residence duration requirement?',
      summaryEn:
        'The FAQ states "minimum 5 years" while the scheme overview states "more than 5 years". No precedence is supplied between these two excerpts.',
      summaryHi:
        'FAQ में "कम से कम 5 साल" (minimum 5 years) लिखा है, जबकि योजना विवरण में "5 साल से अधिक" (more than 5 years) लिखा है। दोनों उद्धरणों के बीच कोई प्राथमिकता तय नहीं है।',
    },
  };
}

export function detectGuardBoundaryConflict(
  mod: LoadedServiceModule,
  flag: ActiveBoundaryFlag,
): SourceConflictComparison | null {
  if (flag.kind === 'age_18y' && mod.passageMap.has('W3') && mod.passageMap.has('F9')) {
    const controlling = checkPassageSupersession(mod, 'W3', 'F9');
    if (controlling) return null;
    return {
      conflictId: 'age_18y_W3_vs_F9',
      titleEn: 'Source wording differs at exactly age 18',
      titleHi: 'ठीक 18 वर्ष की आयु पर दोनों स्रोतों की भाषा अलग है',
      leftPassageId: 'W3',
      leftHighlightSubstring: '18 years to lifelong',
      rightPassageId: 'F9',
      rightHighlightSubstring: 'above the age of 18 years',
      officeQuestionHi: flag.questionHi,
      officeQuestionEn: flag.questionEn,
      summaryEn: flag.explanationEn,
      summaryHi: flag.explanationHi,
    };
  }

  if (flag.kind === 'income_1lakh' && mod.passageMap.has('W2') && mod.passageMap.has('F8')) {
    const controlling = checkPassageSupersession(mod, 'W2', 'F8');
    if (controlling) return null;
    return {
      conflictId: 'income_1lakh_W2_vs_F8',
      titleEn: 'Source wording differs at annual income of Rs. 1,00,000',
      titleHi: 'ठीक 1,00,000 रुपये वार्षिक आय पर दोनों स्रोतों की भाषा अलग है',
      leftPassageId: 'W2',
      leftHighlightSubstring: 'does not exceed than Rs. 1,00,000/-',
      rightPassageId: 'F8',
      rightHighlightSubstring: 'less than Rs 1,00,000/-',
      officeQuestionHi: flag.questionHi,
      officeQuestionEn: flag.questionEn,
      summaryEn: flag.explanationEn,
      summaryHi: flag.explanationHi,
    };
  }

  return null;
}
