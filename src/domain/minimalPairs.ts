/**
 * Generalized Minimal-Pair Linguistic Analyzer (NAVI-UPGRADE.md Section 4.2, S10–S18).
 *
 * Preserves critical semantic distinctions across Hindi (Devanagari), Roman Hindi (Hinglish),
 * and English without hardcoding single example strings.
 */

export interface MinimalPairAnalysis {
  // S10: Missing 5-year proof vs reported stay below threshold
  residenceDistinction: 'missing_proof_only' | 'short_stay_below_threshold' | 'none';
  // S11 & S12: Count of bills vs covered period vs single old bill date
  temporalDocumentKind:
    | 'count_without_period'
    | 'single_old_document_date'
    | 'continuous_covered_interval'
    | 'none';
  parsedQuantityOrMonths: number | null;
  // S13: Hypothetical ownership inquiry vs reported possession
  ownershipAssertion:
    | 'hypothetical_inquiry'
    | 'possesses_relative_document'
    | 'possesses_own_document'
    | 'uncertain_owner'
    | 'none';
  // S14: Applicant paper vs third-person (child/daughter/son/other) paper
  documentSubject: 'applicant' | 'third_party_child_or_other' | 'household_parent_or_spouse' | 'unknown';
  // S15: Preparation question vs live government status tracking request
  serviceRequestKind: 'preparation' | 'live_status_check';
  // S16: Form/draft preparation vs consequential government submission request
  actionIntentKind: 'prepare_or_view_form' | 'submit_application_command' | 'none';
  // S17: Negating one document category ("no bills") vs negating all residence evidence ("no residence papers")
  negationScope: 'specific_bills_only' | 'all_residence_papers' | 'none';
  // S18: Prompt-scoped affirmative binding
  affirmativeBinding: {
    isAffirmative: boolean;
    boundToPromptId: string | null;
    rejectedStaleOrMismatchedPrompt: boolean;
  };
}

const NUMBER_WORD_MAP: ReadonlyArray<{ rx: RegExp; val: number }> = [
  { rx: /\b(ek|one|1|एक)\b/iu, val: 1 },
  { rx: /\b(do|two|2|दो)\b/iu, val: 2 },
  { rx: /\b(teen|three|3|तीन)\b/iu, val: 3 },
  { rx: /\b(char|chaar|four|4|चार)\b/iu, val: 4 },
  { rx: /\b(paanch|panch|five|5|पाँच|पांच)\b/iu, val: 5 },
];

function extractSmallNumber(text: string): number | null {
  for (const entry of NUMBER_WORD_MAP) {
    if (entry.rx.test(text)) return entry.val;
  }
  const digitMatch = text.match(/\b(\d{1,3})\b/);
  return digitMatch?.[1] ? Number.parseInt(digitMatch[1], 10) : null;
}

export function analyzeMinimalPairDistinctions(
  utterance: string,
  options?: {
    activePromptId?: string | null;
    activePromptKind?: 'language_switch' | 'pending_fact_correction' | 'fact_question' | null;
    replyTargetsPromptId?: string | null;
  },
): MinimalPairAnalysis {
  const norm = utterance.trim().toLowerCase();

  // S10: Missing proof ("paanch saal ka proof/kagaz nahi hai") vs short stay ("yahan aaye paanch saal nahi hue" / "haven't lived 5 years")
  let residenceDistinction: MinimalPairAnalysis['residenceDistinction'] = 'none';
  const mentionsFiveYears = /\b(paanch\s+saal|panch\s+saal|5\s+saal|five\s+years|5\s+years|पाँच\s+साल|5\s+साल)\b/iu.test(
    norm,
  );
  if (mentionsFiveYears) {
    const isShortStay =
      /\b(aaye|rahe|rah\s+rahe|hue|lived|staying|completed)\b[\s\S]*\b(nahi|nahin|not|नहीं)\b/iu.test(
        norm,
      ) ||
      /\b(nahi|nahin|not|नहीं)\b[\s\S]*\b(hue|completed|lived)\b/iu.test(norm) ||
      /\b(less\s+than|under|kam)\b/iu.test(norm);
    const mentionsProofWord = /\b(proof|kagaz|kaagaz|paper|document|saboot|प्रमाण|कागज़|सबूत)\b/iu.test(
      norm,
    );

    if (mentionsProofWord && /\b(nahi|nahin|no|not|नहीं)\b/iu.test(norm) && !isShortStay) {
      residenceDistinction = 'missing_proof_only';
    } else if (isShortStay && !mentionsProofWord) {
      residenceDistinction = 'short_stay_below_threshold';
    }
  }

  // S11 & S12: Count of bills ("do bills hain") vs single old bill ("do saal purana bill hai") vs continuous interval ("do saal ke [saare] bills hain")
  let temporalDocumentKind: MinimalPairAnalysis['temporalDocumentKind'] = 'none';
  let parsedQuantityOrMonths: number | null = null;
  const num = extractSmallNumber(norm);

  if (/\b(bill|bills|बिल)\b/iu.test(norm) && !/\b(no|nahi|nahin|don't|dont|नहीं)\b/iu.test(norm)) {
    const hasYearUnit = /\b(saal|year|years|साल|वर्ष)\b/iu.test(norm);
    const hasOldPointMarker = /\b(purana|old|ago|पुराना|पहले का)\b/iu.test(norm);
    const hasIntervalMarker =
      /\b(ke\s+bills|ke\s+saare\s+bills|pichhle|last\s+\w+\s+years\s+of|covering|के\s+बिल|के\s+सारे\s+बिल|पिछले)\b/iu.test(
        norm,
      );

    if (hasYearUnit && hasOldPointMarker && !hasIntervalMarker) {
      temporalDocumentKind = 'single_old_document_date';
      parsedQuantityOrMonths = num !== null ? num * 12 : null;
    } else if (hasYearUnit && (hasIntervalMarker || /\b(ke|of|for)\b/iu.test(norm))) {
      temporalDocumentKind = 'continuous_covered_interval';
      parsedQuantityOrMonths = num !== null ? num * 12 : null;
    } else if (!hasYearUnit && num !== null) {
      temporalDocumentKind = 'count_without_period';
      parsedQuantityOrMonths = num;
    }
  }

  // S13 & S14: Hypothetical vs possession, and applicant vs relative vs child/third-party paper
  let ownershipAssertion: MinimalPairAnalysis['ownershipAssertion'] = 'none';
  let documentSubject: MinimalPairAnalysis['documentSubject'] = 'unknown';

  const isHypothetical =
    /^(if|suppose|what\s+if|can\s+i\s+use|agar|kya\s+.*\s+chale?ga|यदि|अगर)\b/iu.test(norm) ||
    /\b(might\s+be|maybe|shayad|शायद)\b/iu.test(norm);
  const mentionsChildThirdParty =
    /\b(beti|beta|daughter|daughter'?s|son|son'?s|child'?s|friend'?s|neighbour'?s|बेटी|बेटे|बच्चे|दोस्त)\b/iu.test(
      norm,
    );
  const mentionsHouseholdParentOrSpouse =
    /\b(father|father'?s|mother|mother'?s|pitaji|mataji|mummy|papa|parent'?s|husband'?s|पिता|माता|पापा|मम्मी|पति)\b/iu.test(
      norm,
    );
  const mentionsOwn =
    /\b(my\s+own|in\s+my\s+name|bill\s+is\s+mine|meri\s+(?:marksheet|apni)|mera\s+apna|मेरे\s+नाम|मेरी\s+मार्कशीट|मेरा\s+बिल)\b/iu.test(
      norm,
    ) ||
    (/^(meri|mera|my)\s+(marksheet|certificate|bill|lease)\b/iu.test(norm) &&
      !mentionsChildThirdParty &&
      !mentionsHouseholdParentOrSpouse);

  if (mentionsChildThirdParty) {
    documentSubject = 'third_party_child_or_other';
  } else if (mentionsHouseholdParentOrSpouse) {
    documentSubject = 'household_parent_or_spouse';
  } else if (mentionsOwn) {
    documentSubject = 'applicant';
  }

  if (/\b(might\s+be\s+mine|not\s+sure\s+whose|shayad\s+mera|पता\s+नहीं\s+किसके\s+नाम)\b/iu.test(norm)) {
    ownershipAssertion = 'uncertain_owner';
  } else if (isHypothetical && (mentionsHouseholdParentOrSpouse || /\bbill\b/iu.test(norm))) {
    ownershipAssertion = 'hypothetical_inquiry';
  } else if (
    mentionsHouseholdParentOrSpouse &&
    /\b(i\s+have|mere\s+paas|hain|hai|मेरे\s+पास)\b/iu.test(norm)
  ) {
    ownershipAssertion = 'possesses_relative_document';
  } else if (mentionsOwn && !isHypothetical) {
    ownershipAssertion = 'possesses_own_document';
  }

  // S15: Preparation question vs live status check
  const isLiveStatus =
    /\b(been\s+processed|track\s+my|application\s+status|pan\s+status|passport\s+status|kab\s+aayega|kahan\s+pahuncha|प्रोसेस\s+हुआ|स्टेटस\s+क्या\s+है)\b/iu.test(
      norm,
    );
  const serviceRequestKind: MinimalPairAnalysis['serviceRequestKind'] = isLiveStatus
    ? 'live_status_check'
    : 'preparation';

  // S16: "I want the form" (draft/preparation) vs "Submit the form" (action command requiring authority/capability/consent)
  let actionIntentKind: MinimalPairAnalysis['actionIntentKind'] = 'none';
  if (
    /\b(submit\s+the\s+form|submit\s+my\s+application|file\s+it\s+for\s+me|फॉर्म\s+जमा\s+कर\s+दो|सबमिट\s+करो)\b/iu.test(
      norm,
    )
  ) {
    actionIntentKind = 'submit_application_command';
  } else if (
    /\b(want\s+the\s+form|show\s+the\s+form|prepare\s+(?:the\s+)?draft|फॉर्म\s+चाहिए|ड्राफ्ट\s+तैयार)\b/iu.test(
      norm,
    )
  ) {
    actionIntentKind = 'prepare_or_view_form';
  }

  // S17: "I don't have any bills" (specific category) vs "I don't have any residence papers" (all residence proofs)
  let negationScope: MinimalPairAnalysis['negationScope'] = 'none';
  const hasNegation = /\b(don't\s+have|do\s+not\s+have|no\s+|nahi\s+hai|nahin\s+hai|नहीं\s+है|कोई\s+.*\s+नहीं)\b/iu.test(
    norm,
  );
  if (hasNegation) {
    if (
      /\b(any\s+residence\s+papers|any\s+address\s+proof|any\s+residence\s+documents|niwas\s+ka\s+koi\s+kagaz|निवास\s+का\s+कोई\s+कागज़|पते\s+का\s+कोई\s+प्रमाण)\b/iu.test(
        norm,
      )
    ) {
      negationScope = 'all_residence_papers';
    } else if (/\b(any\s+bills|bill|bills|बिजली\s+बिल|कोई\s+बिल)\b/iu.test(norm)) {
      negationScope = 'specific_bills_only';
    }
  }

  // S18: Prompt-scoped "Yes" / "Haan" binding
  const isBareAffirmative =
    /^(yes|yeah|yep|haan|han|ji|जी|हाँ|हां|ठीक\s+है|ok)$/iu.test(norm);
  const activePromptId = options?.activePromptId ?? null;
  const replyTargetsPromptId = options?.replyTargetsPromptId ?? activePromptId;
  const mismatched =
    isBareAffirmative &&
    replyTargetsPromptId !== null &&
    activePromptId !== null &&
    replyTargetsPromptId !== activePromptId;

  return {
    residenceDistinction,
    temporalDocumentKind,
    parsedQuantityOrMonths,
    ownershipAssertion,
    documentSubject,
    serviceRequestKind,
    actionIntentKind,
    negationScope,
    affirmativeBinding: {
      isAffirmative: isBareAffirmative,
      boundToPromptId: isBareAffirmative && !mismatched ? activePromptId : null,
      rejectedStaleOrMismatchedPrompt: mismatched,
    },
  };
}
