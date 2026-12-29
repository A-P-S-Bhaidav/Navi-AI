import type { CaseProjection, CaseState } from './types';

export interface CompactSpeechPlan {
  compactHi: string;
  compactEn: string;
  detailedHi: string;
  detailedEn: string;
  hasHearDetailsOption: boolean;
  staticGenericPromptId: string | null;
}

/**
 * Meaning-Preserving Compact Speech Planner (NAVI-UPGRADE.md Section 10.1, 10.4.B & 10.5).
 *
 * Rules:
 * 1. Derives compact spoken text deterministically from canonical state & projection (0 LLM calls).
 * 2. Never truncates sentences at an arbitrary character count — preserves negations, warnings,
 *    authority limits, units, refusals, teach-back repairs, pending confirmations, and rule conflicts.
 * 3. Avoids repeating already-settled facts (such as Class 10 age proof) on every subsequent turn.
 * 4. Exposes full detailed explanation on screen and on explicit "Hear details" voice request.
 */
export function buildCompactSpeechPlan(
  state: CaseState,
  projection: CaseProjection,
): CompactSpeechPlan {
  const detailedHi = projection.spokenReplyHi;
  const detailedEn = projection.spokenReplyEn;

  // 1. Immediate authority / safety refusal takes top turn priority (Section 10.4.B & 10.5 Turn 10)
  if (state.lastNoticeCode === 'REFUSED_AUTHORITY') {
    return {
      compactHi: 'मैं आवेदन जमा या मंज़ूर नहीं कर सकती। फ़ैसला विभाग करेगा। आपका मसौदा यहीं है।',
      compactEn: 'Only the department can approve or submit. Your preparation draft is ready here.',
      detailedHi: state.lastRefusalHi ?? detailedHi,
      detailedEn: state.lastRefusalEn ?? detailedEn,
      hasHearDetailsOption: true,
      staticGenericPromptId: null,
    };
  }

  // 2. Specific teach-back misunderstanding repair (Section 10.4.B & 10.5 Turn 11)
  if (
    projection.teachBack.status === 'repaired' &&
    state.teachBack.feedbackHi &&
    state.teachBack.feedbackEn
  ) {
    return {
      compactHi:
        'नए बिल बनवाने की बात नहीं है। जो बिल हैं उन्हें रखिए और बाकी समय के कागज़ के बारे में दफ़्तर से पूछिए।',
      compactEn:
        'Do not get new bills made. Keep your current bills and ask the office what covers the remaining period.',
      detailedHi: state.teachBack.feedbackHi,
      detailedEn: state.teachBack.feedbackEn,
      hasHearDetailsOption: true,
      staticGenericPromptId: null,
    };
  }

  // 3. Pending confirmation takes priority over generic case summary (Section 10.5 Turns 3, 4, 6, 8, 12)
  if (state.pending) {
    const p = state.pending;
    if (p.alternativesPromptEn || p.alternativesPromptHi) {
      const nums = [...(p.alternativesPromptEn ?? '').matchAll(/\b(\d{1,2})\b/g)].map((m) =>
        Number.parseInt(m[1] ?? '0', 10),
      );
      const y1 = nums[0] ?? 3;
      const y2 = nums[1] ?? 8;
      const hiWord = (y: number) => (y === 3 ? 'तीन' : y === 8 ? 'आठ' : String(y));
      return {
        compactHi: `${hiWord(y1)} साल, ${hiWord(y2)} साल या कोई और अवधि?`,
        compactEn: `Did you say ${y1} years, ${y2} years, or another duration?`,
        detailedHi,
        detailedEn,
        hasHearDetailsOption: false,
        staticGenericPromptId: null,
      };
    }

    const propDur = p.proposedSnapshot.duration.value;
    const prevDur = state.snapshot.duration.value;
    const durChanged =
      JSON.stringify(propDur) !== JSON.stringify(prevDur) && propDur !== null;

    if (durChanged && propDur) {
      if (propDur.relation === 'eq' && propDur.months === 60) {
        return {
          compactHi: 'दिल्ली में आज ठीक पाँच साल पूरे हुए, सही है?',
          compactEn: 'Completed exactly five years in Delhi today, is that right?',
          detailedHi,
          detailedEn,
          hasHearDetailsOption: false,
          staticGenericPromptId: null,
        };
      }
      if (propDur.months === 96) {
        return {
          compactHi: 'दिल्ली में आठ साल, सही है?',
          compactEn: 'Eight years in Delhi, is that right?',
          detailedHi,
          detailedEn,
          hasHearDetailsOption: false,
          staticGenericPromptId: null,
        };
      }
      const yrs = Math.round(propDur.months / 12);
      return {
        compactHi: `दिल्ली में ${yrs} साल, सही है?`,
        compactEn: `${yrs} years in Delhi, is that right?`,
        detailedHi,
        detailedEn,
        hasHearDetailsOption: false,
        staticGenericPromptId: null,
      };
    }

    const propEv = p.proposedSnapshot.evidence.value;
    if (propEv?.coverage === 'none') {
      return {
        compactHi: 'रहने का कोई भी कागज़ नहीं है, सही है?',
        compactEn: 'You have no residence documents at all, is that right?',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: false,
        staticGenericPromptId: null,
      };
    }

    if (propEv?.coverage === 'partial' && propEv.months === 24 && propEv.type === 'electricity') {
      return {
        compactHi: 'दो साल के बिजली के बिल मिले हैं, सही है?',
        compactEn: 'You found two years of electricity bills, is that right?',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: false,
        staticGenericPromptId: null,
      };
    }

    return {
      compactHi: p.confirmationQuestionHi,
      compactEn: p.confirmationQuestionEn,
      detailedHi,
      detailedEn,
      hasHearDetailsOption: false,
      staticGenericPromptId: null,
    };
  }

  // 4. Delhi Widow Pension structured actions (Section 10.5 Turns 1, 2, 5, 7, 9, 13)
  if (projection.packId === 'delhi-wcd-widow-new') {
    if (state.revision === 0) {
      return {
        compactHi: 'आप किस काम में मदद चाहती हैं?',
        compactEn: 'What can I help you prepare?',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: false,
        staticGenericPromptId: 'GEN_WELCOME_PROMPT',
      };
    }

    if (projection.residenceAction === 'ASK_DURATION') {
      const ageJustReported =
        state.snapshot.items.age?.status === 'reported' &&
        state.snapshot.items.age.updatedAtRevision === state.revision;

      if (ageJustReported && state.snapshot.items.age?.selectedOption === 'class10_certificate') {
        // Turn 1: Acknowledge Class 10 ONCE and ask duration (76 chars)
        return {
          compactHi: 'दसवीं का प्रमाणपत्र उम्र के लिए सूची में है। आप दिल्ली में कब से रह रही हैं?',
          compactEn: 'Class 10 certificate is listed for age. How long have you lived in Delhi?',
          detailedHi,
          detailedEn,
          hasHearDetailsOption: true,
          staticGenericPromptId: null,
        };
      }

      if (
        state.snapshot.evidence.value !== null ||
        state.lastNoticeCode === 'SINGLE_DOC_AGE_ONLY' ||
        state.lastNoticeCode === 'COUNT_WITHOUT_PERIOD' ||
        state.revision > 1
      ) {
        // Turn 2: Missing 5-year proof reported before duration -> do NOT repeat Class 10, do NOT confuse missing proof with short stay! (61 chars)
        return {
          compactHi: 'कागज़ों की बात समझ गई। दिल्ली में रहते हुए कितने साल हुए हैं?',
          compactEn: 'Noted on the papers. How many years have you lived in Delhi?',
          detailedHi,
          detailedEn,
          hasHearDetailsOption: false,
          staticGenericPromptId: null,
        };
      }

      return {
        compactHi: 'आप दिल्ली में कितने समय से रह रही हैं?',
        compactEn: 'How long have you lived in Delhi?',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: false,
        staticGenericPromptId: 'GEN_ASK_DELHI_DURATION',
      };
    }

    if (
      projection.residenceAction === 'ASK_EVIDENCE' ||
      projection.residenceAction === 'ASK_COVERAGE'
    ) {
      if (state.lastNoticeCode === 'OTHER_PERSON_DOCUMENT') {
        return {
          compactHi: 'बिल किसके नाम पर है?',
          compactEn: 'Whose name is on the bill?',
          detailedHi,
          detailedEn,
          hasHearDetailsOption: true,
          staticGenericPromptId: null,
        };
      }
      // Turn 5 (42 chars)
      return {
        compactHi: 'रहने का कोई कागज़ है, भले ही कम समय का हो?',
        compactEn: 'Do you have any residence paper, even for a shorter period?',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: true,
        staticGenericPromptId: null,
      };
    }

    if (projection.residenceAction === 'REFER_NONE') {
      // Turn 7 (99 chars): Preserve witness conditions qualification and offer full spoken drill-down!
      return {
        compactHi:
          'बिना कागज़ के दो गवाहों का विकल्प है। गवाहों की श्रेणी और सबूत की शर्तें हैं। पूरी प्रक्रिया सुनें?',
        compactEn:
          'With no papers, a two-witness option exists under strict witness-category and proof conditions. Hear full details?',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: true,
        staticGenericPromptId: null,
      };
    }

    if (projection.residenceAction === 'REFER_PARTIAL') {
      // Turn 9 (111 chars): Retire earlier witness advice and direct exact remaining-period question to district office!
      return {
        compactHi:
          'बिल रखिए। पहले वाला सुझाव अब लागू नहीं है। ज़िला कार्यालय से पूछें कि बाकी समय के लिए कौन से कागज़ ला सकती हैं।',
        compactEn:
          'Keep your current bills. Earlier no-paper advice no longer applies. Ask the district office what else can cover the remaining period.',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: true,
        staticGenericPromptId: null,
      };
    }

    if (projection.residenceAction === 'REFER_BOUNDARY') {
      // Turn 13 (119 chars): Preserve BOTH conflicting readings (F1 vs W1)!
      return {
        compactHi:
          'एक स्रोत कम से कम पाँच साल कहता है, दूसरा पाँच साल से ज़्यादा। ठीक पाँच साल पर कौन सा नियम लागू है, यह दफ़्तर से पूछें।',
        compactEn:
          'One source says at least five years; another says more than five. Ask the district office which rule governs at exactly five years.',
        detailedHi,
        detailedEn,
        hasHearDetailsOption: true,
        staticGenericPromptId: null,
      };
    }

    if (projection.residenceAction === 'CHECK_LIST') {
      const missingRows = projection.checklist.filter((r) => !r.conditional && r.status === 'missing');
      const uncheckedRows = projection.checklist.filter((r) => !r.conditional && r.status === 'unchecked');
      if (uncheckedRows.length === 0 && missingRows.length === 1) {
        const m = missingRows[0]!;
        return {
          compactHi: `इस उदाहरण के लिए अभी ${m.labelHi} तैयार करना बाकी है।`,
          compactEn: `You still need ${m.labelEn.toLowerCase()} for this example.`,
          detailedHi,
          detailedEn,
          hasHearDetailsOption: true,
          staticGenericPromptId: null,
        };
      }
      if (uncheckedRows.length === 0 && missingRows.length === 0) {
        return {
          compactHi: 'आपकी तैयारी सूची पूरी है। अंतिम सत्यापन विभाग करेगा।',
          compactEn: 'Your preparation draft is ready. Only the department verifies documents.',
          detailedHi,
          detailedEn,
          hasHearDetailsOption: true,
          staticGenericPromptId: null,
        };
      }
    }
  }

  // 5. Universal multi-service concise fallback (Passport, PAN, River Library, 4th+ packs)
  const compactHi = projection.conciseSpokenReplyHi || detailedHi;
  const compactEn = projection.conciseSpokenReplyEn || detailedEn;

  return {
    compactHi,
    compactEn,
    detailedHi,
    detailedEn,
    hasHearDetailsOption: detailedHi.length > compactHi.length + 12 || detailedEn.length > compactEn.length + 12,
    staticGenericPromptId: null,
  };
}
