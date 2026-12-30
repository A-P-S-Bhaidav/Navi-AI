import type { ConversationThreadState, ThreadCitationLink } from './turnOrchestrator';
import type { DeploymentCapabilities } from './policy';
import { resolveAuthoritativeSessionCapabilities } from '@/portal/agenticTools';

export type GuideKey = 'pan' | 'aadhaar';
export type GuideControl =
  | GuideKey
  | 'verifyPair'
  | 'pickRecord'
  | 'confirmPanTarget'
  | 'confirmAadhaarTarget';

export interface FilingHelpResolution {
  en: string;
  hi: string;
  control?: GuideControl;
  info?: boolean;
  setGuidanceOnlyLock?: boolean;
  activateGuide?: GuideKey | null;
  closeActiveGuide?: boolean;
  withdrawPreviousTarget?: GuideKey | null;
  referenceDocConfirmed?: 'aadhaar' | 'pan' | null;
  citations?: ThreadCitationLink[];
  leaveCorrectionForProcedure?: 'new_pan' | 'pan_aadhaar_link' | 'aadhaar_address' | null;
}

export const GUIDE_STEP_SPEECH: Record<GuideKey, ReadonlyArray<readonly [string, string]>> = {
  pan: [
    [
      'Step 1 of 6. Open UTIITSL PAN services and choose Apply for Changes or Correction in PAN Data.',
      'चरण 1। UTIITSL पैन पृष्ठ खोलें और पैन डेटा सुधार विकल्प चुनें।',
    ],
    [
      'Step 2 of 6. Complete the portal identity check privately. Never enter PAN, Aadhaar or OTP in this chat.',
      'चरण 2। पहचान सत्यापन पोर्टल पर ही करें। पैन, आधार या ओटीपी चैट में न लिखें।',
    ],
    [
      'Step 3 of 6. Match the name field carefully against your supporting identity document before continuing.',
      'चरण 3। नाम की वर्तनी अपने सहायक पहचान प्रमाण से ध्यानपूर्वक मिलाएँ।',
    ],
    [
      'Step 4 of 6. Upload only the supporting proofs requested by the official portal.',
      'चरण 4। पोर्टल पर माँगे गए सहायक दस्तावेज़ वहीं अपलोड करें।',
    ],
    [
      'Step 5 of 6. Verify the preview, fee and signature on the portal yourself. Check status before retrying if frozen.',
      'चरण 5। पोर्टल पर प्रीव्यू और शुल्क जाँचकर स्वयं सबमिट करें।',
    ],
    [
      'Step 6 of 6. Save your official acknowledgement reference privately on your device.',
      'चरण 6। आधिकारिक पावती संख्या अपने पास सुरक्षित रखें।',
    ],
  ],
  aadhaar: [
    [
      'Step 1 of 3. Open UIDAI and check current name update instructions. Document refresh and name change are separate.',
      'चरण 1। UIDAI खोलें और नाम अपडेट के ताज़ा निर्देश देखें।',
    ],
    [
      'Step 2 of 3. Confirm whether UIDAI requires an Aadhaar Seva Kendra visit and check accepted proof documents.',
      'चरण 2। जाँचें कि क्या आधार सेवा केंद्र जाना आवश्यक है और मान्य दस्तावेज़ सूची देखें।',
    ],
    [
      'Step 3 of 3. Complete verification directly with UIDAI or an authorized centre and keep your receipt private.',
      'चरण 3। सत्यापन केवल UIDAI या अधिकृत केंद्र पर पूरा करें और रसीद सुरक्षित रखें।',
    ],
  ],
};

const PAN_RULE114_CITATIONS: Record<'dob' | 'poi' | 'change', ThreadCitationLink> = {
  dob: {
    id: 'PAN_DOB_DOCS',
    label: 'Income Tax Dept · Rule 114(4) Proof of Date of Birth',
    issuer: 'Income Tax Department, Government of India',
    section: 'Rule 114(4) — Proof of Date of Birth',
    url: 'https://www.incometaxindia.gov.in/documents/d/guest/form-for-changes-in-pan-pdf',
    checkedDate: '2026-12-30',
    excerpt:
      'Proof of Date of Birth for individuals includes Birth certificate issued by Municipal Authority, Matriculation certificate or Mark sheet of recognised board, Passport, Driving Licence, Aadhaar Card stating date of birth, or Domicile certificate.',
  },
  poi: {
    id: 'PAN_POI_POA',
    label: 'Income Tax Dept · Rule 114(4) Proof of Identity & Address',
    issuer: 'Income Tax Department, Government of India',
    section: 'Rule 114(4) — Proof of Identity (POI) and Proof of Address (POA)',
    url: 'https://www.incometaxindia.gov.in/documents/d/guest/form-for-changes-in-pan-pdf',
    checkedDate: '2026-12-30',
    excerpt:
      "For individuals, acceptable Proof of Identity and Proof of Address carrying the applicant's correct particulars include Aadhaar Card issued by UIDAI, Elector's photo identity card, Driving Licence, or Passport.",
  },
  change: {
    id: 'PAN_CHANGE_EVIDENCE',
    label: 'Income Tax Dept · Proof in Support of Change Requested',
    issuer: 'Income Tax Department, Government of India',
    section: 'Documentary Proof in Support of Change Requested (Minor vs Significant Name Change)',
    url: 'https://www.incometaxindia.gov.in/documents/d/guest/form-for-changes-in-pan-pdf',
    checkedDate: '2026-12-30',
    excerpt:
      "Requests for minor corrections in spelling or expansion of initials in applicant's or father's name must be supported by Proof of Identity containing the corrected name; requests for complete/substantial change of name require publication in Official Gazette, certificate from a Gazetted Officer, or for married women, marriage certificate.",
  },
};

function isCapabilityQuestion(normalized: string): boolean {
  return /^(?:(?:hey|hi|hello)[, ]+)?(?:navi(?: ai)?[, ]+)?(?:what(?: all)? can you (?:do|help (?:me )?with)(?: for me)?|what are your (?:features|capabilities)|how can you help(?: me)?|तुम क्या कर सकते हो|आप क्या(?: क्या)? कर सकते हैं|aap kya (?:kya )?kar sakte (?:ho|hain))$/u.test(
    normalized,
  );
}

/**
 * Analyzes which document (PAN vs Aadhaar) is explicitly described as RIGHT/CORRECT
 * versus WRONG/TO-CHANGE across English, Hindi Devanagari, and Hinglish clauses.
 */
function analyzePanAadhaarPolarity(rawText: string): {
  aadhaarRight: boolean;
  panRight: boolean;
  aadhaarWrongOrTarget: boolean;
  panWrongOrTarget: boolean;
} {
  let aadhaarRight = false;
  let panRight = false;
  let aadhaarWrongOrTarget = false;
  let panWrongOrTarget = false;

  const clauses = rawText
    .normalize('NFKC')
    .toLowerCase()
    .split(/(?:[.?!।;]+|,\s*(?:but|par|lekin|magar|and|aur|और|पर|लेकिन)\s+|,\s+)/iu)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const cl of clauses) {
    const hasPan = /\bpan(?:\s+card)?\b|(?<![\p{L}\p{N}\p{M}])पैन(?:\s+कार्ड)?(?![\p{L}\p{N}\p{M}])/iu.test(cl);
    const hasAadhaar = /\baadh?aar?\b|\baadhar\b|(?<![\p{L}\p{N}\p{M}])आधार(?![\p{L}\p{N}\p{M}])/iu.test(cl);

    const isRightPhrase =
      (/\b(?:is|has|looks)\s+(?:the\s+)?(?:right|correct|accurate|fine|ok|okay|good)\b|\b(?:carries|shows|has)\s+(?:my\s+|the\s+)?(?:right|correct|proper|intended)\s+(?:name|spelling)\b|\bspelling\s+is\s+(?:right|correct|fine)\b|\bsahi\s+hai\b|\btheek\s+hai\b|सही\s+है|ठीक\s+है/iu.test(
        cl,
      ) && !/\bnot\s+(?:right|correct)\b|\bgalat\b|गलत|नहीं/iu.test(cl));

    const isWrongPhrase =
      /\b(?:is|has|carries|shows)\s+(?:the\s+|my\s+|a\s+|an\s+)?(?:wrong|incorrect|misspelled|mistake|error|bad)\b|\bhas\s+(?:a\s+|an\s+|the\s+)?(?:typo|mistake|misspelling|error)\b|\bgalat\s+hai\b|\bgalti\s+hai\b|\bmistake\b|गलत\s+है|गलती\s+है|त्रुटि/iu.test(
        cl,
      );

    const isImperativeTarget =
      /\b(?:correct|change|fix|update)\s+(?:my\s+|the\s+)?(?:name\s+(?:on|in)\s+(?:my\s+)?)?(?:pan|aadhaar|aadhar)\b|(?:पैन|आधार)\s+(?:ठीक|सुधार|अपडेट|बदल)/iu.test(
        cl,
      );

    if (hasAadhaar && !hasPan) {
      if (isRightPhrase && !isImperativeTarget) aadhaarRight = true;
      if (isWrongPhrase || isImperativeTarget) aadhaarWrongOrTarget = true;
    } else if (hasPan && !hasAadhaar) {
      if (isRightPhrase && !isImperativeTarget) panRight = true;
      if (isWrongPhrase || isImperativeTarget) panWrongOrTarget = true;
    } else if (hasPan && hasAadhaar) {
      // Single-clause contrast like "PAN is correct, change Aadhaar" or "Aadhaar sahi hai par PAN galat hai"
      if (/\baadh?aar?\b[^,.;]{0,25}\b(?:is\s+(?:right|correct)|sahi\s+hai)\b|आधार[^,।]{0,20}सही\s+है/iu.test(cl)) {
        aadhaarRight = true;
      }
      if (/\bpan\b[^,.;]{0,25}\b(?:is\s+(?:right|correct)|sahi\s+hai)\b|पैन[^,।]{0,20}सही\s+है/iu.test(cl)) {
        panRight = true;
      }
      if (
        /\b(?:change|correct|fix|update)\s+(?:my\s+)?aadh?aar?\b|\baadh?aar?\b[^,.;]{0,25}\b(?:is\s+wrong|galat|galti)\b|आधार[^,।]{0,25}(?:गलत|गलती|ठीक\s+कर|सुधार)/iu.test(
          cl,
        )
      ) {
        aadhaarWrongOrTarget = true;
      }
      if (
        /\b(?:change|correct|fix|update)\s+(?:my\s+)?pan\b|\bpan\b[^,.;]{0,25}\b(?:is\s+wrong|galat|galti)\b|पैन[^,।]{0,25}(?:गलत|गलती|ठीक\s+कर|सुधार)/iu.test(
          cl,
        )
      ) {
        panWrongOrTarget = true;
      }
    }
  }

  return { aadhaarRight, panRight, aadhaarWrongOrTarget, panWrongOrTarget };
}

// A request for assistance grants no portal access. Server enforces deterministic capability boundaries.
export function filingHelp(
  text: string,
  thread: ConversationThreadState,
  caps: DeploymentCapabilities,
  portalIntent: boolean,
): FilingHelpResolution | null {
  if (caps.policy === 'competition') return null;

  const t = text.normalize('NFKC').trim().toLowerCase().replace(/[?!।.]+$/u, '').trim();
  const last = thread.messages.at(-1);
  const previousControl = last?.role === 'assistant' ? last.helpControl : undefined;
  const activeGuideKey: GuideKey | null =
    thread.activeGuide && !thread.activeGuide.closed && (thread.activeGuide.guideKey === 'pan' || thread.activeGuide.guideKey === 'aadhaar')
      ? thread.activeGuide.guideKey
      : previousControl === 'pan' || previousControl === 'aadhaar'
        ? previousControl
        : null;

  // In simulation mode, handle capability questions dynamically (before/after pairing!) while leaving River Library turns to the simulator path.
  if (caps.policy === 'simulation' && !isCapabilityQuestion(t)) {
    return null;
  }

  // 1. Authoritative capability answer ("What all can you do?" / "आप क्या कर सकते हैं?")
  if (isCapabilityQuestion(t)) {
    const activeServiceId =
      activeGuideKey === 'pan'
        ? 'in-pan-individual-correction'
        : activeGuideKey === 'aadhaar'
          ? 'uidai-aadhaar-name-update'
          : thread.activeGoal?.id ?? null;

    const auth = resolveAuthoritativeSessionCapabilities({
      environment: caps.policy,
      allowLocalDocumentReview: caps.allowLocalDocumentReview,
      allowPortalGuidance: caps.allowPortalGuidance,
      allowExtensionPairing: caps.allowExtensionPairing,
      allowPracticePortalSimulator: caps.allowPracticePortalSimulator,
      activeServiceId,
      activeServiceLabelEn: thread.activeGoal?.labelEn ?? null,
      activeServiceLabelHi: thread.activeGoal?.labelHi ?? null,
      hasActivePreparationDraft: Boolean(thread.activeDraft && thread.activeDraft.status === 'active'),
      guidanceOnlyLocked: Boolean(thread.guidanceOnlyLock),
      pairedTabConnected: Boolean(thread.livePortalState?.connected),
      pairedTabOriginMatches: Boolean(thread.livePortalState?.originMatches),
      pairedFormVersionMatches: Boolean(thread.livePortalState?.formVersionMatches),
      hasApprovedFieldPreview: Boolean(thread.livePortalState?.hasApprovedFieldPreview),
    });

    let en = auth.summaryEn;
    let hi = auth.summaryHi;
    if (thread.activeGuide && !thread.activeGuide.closed) {
      const stepNum = thread.activeGuide.stepIndex + 1;
      const tot = thread.activeGuide.totalSteps;
      const gNameEn = thread.activeGuide.guideKey === 'pan' ? 'PAN name correction' : 'Aadhaar update check';
      const gNameHi = thread.activeGuide.guideKey === 'pan' ? 'पैन नाम सुधार' : 'आधार अपडेट जाँच';
      en += ` Your ${gNameEn} guide is still open on Step ${stepNum} of ${tot} below—resume whenever you’re ready.`;
      hi += ` नीचे आपकी ${gNameHi} गाइड चरण ${stepNum} / ${tot} पर खुली है—जब चाहें वहीं से जारी रखें।`;
    }

    const selecting =
      previousControl === 'verifyPair' ||
      previousControl === 'pickRecord' ||
      previousControl === 'confirmPanTarget' ||
      previousControl === 'confirmAadhaarTarget';
    return {
      en,
      hi,
      info: true,
      control: caps.allowPortalGuidance && selecting ? previousControl : undefined,
    };
  }

  if (!caps.allowPortalGuidance) return null;

  // 2. Guidance-only lock ("Only explain this. Don't touch anything.", "Only tell me how, don't submit")
  if (
    /\b(?:only\s+(?:explain|tell\s+me\s+how)|don['’]?t\s+(?:touch\s+anything|fill\s+anything|submit\s+anything|connect)|do\s+not\s+(?:touch|fill|submit)\s+anything)\b|सिर्फ\s+समझाओ|कुछ\s+मत\s+(?:भरना|छूना|जमा\s+करना)/iu.test(
      t,
    )
  ) {
    return {
      en: 'Understood—I will stay in read-only guidance and will not connect to, fill, or submit anything unless you explicitly ask me to re-enable assisted actions.',
      hi: 'समझ गया—मैं केवल मार्गदर्शन दूँगा और किसी फ़ॉर्म से जुड़ने, भरने या जमा करने की कोई क्रिया नहीं करूँगा जब तक आप स्वयं उसे चालू न करें।',
      info: true,
      setGuidanceOnlyLock: true,
    };
  }

  // Re-enable assisted actions if previously locked
  if (
    thread.guidanceOnlyLock &&
    /\b(?:you\s+can\s+help\s+fill|re-?enable\s+assistance|turn\s+on\s+form\s+help)\b|अब\s+फ़ॉर्म\s+में\s+मदद\s+करो/iu.test(
      t,
    )
  ) {
    return {
      en: 'Form assistance permissions are unlocked again. You still review and approve every action before anything runs.',
      hi: 'फ़ॉर्म सहायता फिर से चालू कर दी गई है। हर कदम आपकी समीक्षा और अनुमति के बाद ही चलेगा।',
      info: true,
      setGuidanceOnlyLock: false,
    };
  }

  // 3. Do not hijack unrelated services (Passport, Pension, Driving Licence, general writing help)
  if (
    /\b(?:passport|pension|scholarship|licen[cs]e|correct\s+my\s+english|complete\s+a\s+paragraph|translate)\b|पासपोर्ट|पेंशन|लाइसेंस/iu.test(
      t,
    )
  ) {
    return null;
  }

  // 4. Leaving active PAN/Aadhaar name correction for a different PAN/Aadhaar goal (new PAN, PAN-Aadhaar linking, address/phone/DOB update)
  const mentionsNewPan = /\b(?:i\s+meant\s+a?\s*new\s+pan|new\s+pan|first\s+pan|never\s+had\s+pan|form\s*49a)\b|नया\s+पैन|पहली\s+बार\s+पैन/iu.test(
    t,
  );
  const mentionsPanLinking = /\b(?:link(?:ing)?\s+pan|pan\s+(?:and|with)\s+aadhaar\s+link|link\s+aadhaar)\b|पैन.*आधार.*लिंक/iu.test(
    t,
  );
  const mentionsNonNameField = /\b(?:address|phone|email|mobile|birth|dob|lost\s+pan|reprint)\b|पता|मोबाइल|जन्म/iu.test(
    t,
  );

  if (mentionsNewPan || mentionsPanLinking || mentionsNonNameField) {
    // Only intercept and withdraw when the user is actively inside a name-correction flow (or explicitly correcting with "I meant a new PAN" / "I need to link PAN with Aadhaar")
    const isExplicitGoalShiftFromActive =
      Boolean(activeGuideKey) ||
      Boolean(thread.activeDraft) ||
      /\bi\s+meant\s+a?\s*new\s+pan\b|\bi\s+need\s+to\s+link\s+pan\s+with\s+aadhaar\b/iu.test(t);

    if (!isExplicitGoalShiftFromActive) {
      return null;
    }

    if (mentionsNewPan) {
      return {
        en: 'Switched from PAN name correction to first-time PAN allotment (Form 49A / Instant e-PAN on www.incometax.gov.in). Your previous name-correction guide and draft have been closed—first-time PAN does not require Proof of Existing PAN.',
        hi: 'पैन नाम सुधार बंद कर पहली बार नया पैन (www.incometax.gov.in पर Form 49A / Instant e-PAN) चुना गया है। पुरानी नाम-सुधार गाइड बंद कर दी गई है।',
        closeActiveGuide: true,
        withdrawPreviousTarget: activeGuideKey ?? 'pan',
        leaveCorrectionForProcedure: 'new_pan',
      };
    }
    if (mentionsPanLinking) {
      return {
        en: 'Switched from name correction to PAN–Aadhaar linking (www.incometax.gov.in → Link Aadhaar). Note that demographic details (name, DOB, gender) must match before linking succeeds; your name-correction guide has been closed.',
        hi: 'नाम सुधार से पैन–आधार लिंकिंग (www.incometax.gov.in → Link Aadhaar) पर बदला गया है। लिंक करने से पहले दोनों दस्तावेज़ों में नाम व जन्मतिथि मेल खानी चाहिए।',
        closeActiveGuide: true,
        withdrawPreviousTarget: activeGuideKey ?? 'pan',
        leaveCorrectionForProcedure: 'pan_aadhaar_link',
      };
    }
    return {
      en: 'Closed the name-correction guide so we do not mix rules. Tell me which exact record and detail (such as Aadhaar address or PAN date of birth) you want to update.',
      hi: 'नियमों को मिलाने से बचाने के लिए नाम-सुधार गाइड बंद कर दी गई है। कृपया बताएँ कि किस दस्तावेज़ में कौन सा विवरण (जैसे पता या जन्मतिथि) अपडेट करना है।',
      closeActiveGuide: true,
      withdrawPreviousTarget: activeGuideKey,
      leaveCorrectionForProcedure: 'aadhaar_address',
    };
  }

  // 5. Mid-guide contextual questions that MUST preserve the active guide & current step!
  if (
    /\backnowledg(?:e)?ment\s+number\b|पावती\s+संख्या|acknowledgement/iu.test(t)
  ) {
    return {
      en: 'Have you already started an application, or are you filing a new one? An acknowledgement or token number is only for resuming or tracking an existing request—please keep that number private.',
      hi: 'क्या आपने पहले ही आवेदन शुरू कर दिया है, या नया फ़ॉर्म भर रहे हैं? पावती (Acknowledgement) संख्या केवल पुराने आवेदन को खोलने या ट्रैक करने के लिए होती है—कृपया वह संख्या यहाँ साझा न करें।',
      info: true,
    };
  }

  if (
    /\b(?:already\s+applied|submitted)\b.*\b(?:froze|frozen|crashed|stuck|timed?\s+out|blank|hang)\b|\bsite\s+(?:froze|crashed|hung)\b|साइट\s+(?:अटक|बंद|हैंग)/iu.test(
      t,
    )
  ) {
    return {
      en: 'Please check your application or payment status on the official portal first—do not submit a duplicate request until the first outcome is resolved. Keep any token or transaction reference private.',
      hi: 'कृपया पहले आधिकारिक पोर्टल पर अपने आवेदन या भुगतान का स्टेटस जांचें—पहला परिणाम स्पष्ट होने तक दोबारा नया आवेदन जमा न करें।',
      info: true,
    };
  }

  // School certificate evidence check during PAN correction (Section 3 line 75)
  if (
    (activeGuideKey === 'pan' || thread.activeGoal?.id === 'in-pan-individual-correction') &&
    /\b(?:only\s+have|what\s+if)\b.*\b(?:school\s+certificate|matriculation|10th|class\s*10|marksheet)\b|(?:सिर्फ|केवल).*(?:स्कूल|दसवीं|मैट्रिक|मार्कशीट)/iu.test(
      t,
    )
  ) {
    return {
      en: 'Under Income-tax Rule 114(4), a recognised board Matriculation / Class 10 certificate or marksheet is accepted as Proof of Date of Birth (PAN_DOB_DOCS). However, for Proof of Identity and Proof of Address carrying your corrected name (PAN_POI_POA, PAN_CHANGE_EVIDENCE), Rule 114(4) lists records such as Aadhaar, Voter ID, Passport, or Driving Licence—a school certificate alone is not listed as general adult Proof of Identity. Check the portal’s current document dropdown before proceeding; your current PAN step remains open below.',
      hi: 'आयकर नियम 114(4) के तहत मान्यता प्राप्त बोर्ड का मैट्रिक / दसवीं प्रमाणपत्र या मार्कशीट जन्मतिथि के प्रमाण (PAN_DOB_DOCS) में मान्य है, लेकिन सही नाम वाले पहचान और पते के प्रमाण (PAN_POI_POA) के लिए आधार, वोटर आईडी, पासपोर्ट या ड्राइविंग लाइसेंस सूचीबद्ध हैं। आगे बढ़ने से पहले पोर्टल की दस्तावेज़ सूची जांचें; नीचे आपका वर्तमान चरण खुला है।',
      info: true,
      citations: [
        PAN_RULE114_CITATIONS.dob,
        PAN_RULE114_CITATIONS.poi,
        PAN_RULE114_CITATIONS.change,
      ],
    };
  }

  // User asks to open the page or asks about a field / problem during an active guide
  if (activeGuideKey && /^(?:open\s+(?:the\s+)?(?:page|portal|site|link)|पोर्टल\s+खोलें|पेज\s+खोलो)$/iu.test(t)) {
    const isPan = activeGuideKey === 'pan';
    return {
      en: isPan
        ? 'Open UTIITSL’s PAN correction page using the verified link in your guide below (https://www.pan.utiitsl.com/csf.html). You’ll sign in and enter private details there while I stay beside you.'
        : 'Open UIDAI using the verified link in your guide below (https://uidai.gov.in/). Check current name-update options before sharing documents.',
      hi: isPan
        ? 'नीचे गाइड में दिए गए सत्यापित लिंक से UTIITSL पैन सुधार पृष्ठ खोलें। निजी जानकारी और लॉग-इन आप वहीं करेंगे, मैं आपके साथ रहूँगा।'
        : 'नीचे गाइड में दिए गए लिंक से UIDAI खोलें और दस्तावेज़ साझा करने से पहले वर्तमान नियम जांचें।',
      info: true,
    };
  }

  if (
    activeGuideKey &&
    /\b(?:ao\s+code|assessing\s+officer|proof\s+of\s+pan|category\s+of\s+applicant|field\s+label|what\s+does\s+this\s+field\s+mean|different\s+step|i\s+have\s+a\s+problem|portal\s+error|503|500|not\s+opening)\b|यह\s+फ़ील्ड\s+क्या\s+है|अलग\s+चरण|समस्या\s+है/iu.test(
      t,
    )
  ) {
    if (/\bao\s+code|assessing\s+officer\b/iu.test(t)) {
      return {
        en: 'For an existing PAN correction, you normally leave AO Code unchanged unless moving jurisdiction; if requested on the official form, select your city’s Ward/Circle from the portal’s official AO directory without sharing your PAN here.',
        hi: 'मौजूदा पैन सुधार में सामान्यतः AO Code बदलने की आवश्यकता नहीं होती; यदि पोर्टल मांगे तो आधिकारिक AO सूची से अपना शहर चुनें।',
        info: true,
      };
    }
    if (/\bproof\s+of\s+pan\b/iu.test(t)) {
      return {
        en: '“Proof of PAN” means a copy of your existing PAN card or PAN allotment letter showing the PAN number you want corrected. Upload it directly on the official portal—do not share it in chat.',
        hi: '“Proof of PAN” का अर्थ आपके मौजूदा पैन कार्ड या आवंटन पत्र की कॉपी है। इसे सीधे आधिकारिक पोर्टल पर अपलोड करें।',
        info: true,
      };
    }
    if (/\bcategory\s+of\s+applicant\b/iu.test(t)) {
      return {
        en: 'For a personal PAN card in your own name, “Category of Applicant” is “Individual”. Your active guide step remains open below.',
        hi: 'स्वयं के व्यक्तिगत पैन कार्ड के लिए “Category of Applicant” में “Individual” चुनें। नीचे आपका चरण खुला है।',
        info: true,
      };
    }
    if (/\b503|500|not\s+opening|portal\s+error\b/iu.test(t)) {
      return {
        en: 'If the official portal returns an error or temporary outage (such as HTTP 500/503 on UIDAI), pause and retry the official domain directly later—never use lookalike third-party sites. Your preparation progress here stays saved during your active session.',
        hi: 'यदि आधिकारिक पोर्टल अस्थायी रूप से उपलब्ध न हो (जैसे HTTP 500/503), तो रुकें और बाद में केवल आधिकारिक डोमेन पर प्रयास करें—किसी अनधिकृत वेबसाइट का उपयोग न करें।',
        info: true,
      };
    }
    return {
      en: 'Tell me the non-sensitive heading or field label shown on the official screen (never paste your PAN, Aadhaar, or OTP), or choose your matching step directly in the guide below.',
      hi: 'आधिकारिक स्क्रीन पर दिख रहा फ़ील्ड का नाम या शीर्षक बताएँ (पैन, आधार या OTP कभी न लिखें), या नीचे गाइड में अपना चरण चुनें।',
      info: true,
    };
  }

  const pending = thread.pendingClarification?.topic;
  const docs = thread.pendingClarification?.mentionedDocs ?? [];
  const pairKnown =
    (pending === 'name_mismatch_which_goal' &&
      docs.includes('pan_card') &&
      docs.includes('aadhaar_card')) ||
    previousControl === 'pickRecord' ||
    previousControl === 'confirmPanTarget' ||
    previousControl === 'confirmAadhaarTarget';
  const mismatch = pending === 'name_mismatch_which_docs' || pairKnown;

  const filing =
    /\b(?:can|will|could|would)\s+you\s+(?:please\s+)?(?:help (?:me )?(?:to )?)?(?:file|submit|upload)\b|\b(?:submit|file|upload)\b.*\b(?:for me|on my behalf|my (?:form|application|documents?))\b|\bdo\s+it\s+with\s+me\b|(?:जमा|अपलोड)\s*कर|फॉर्म\s*भर|(?:jama|submit)\s*kar|आप\s+जमा\s+कर/iu.test(
      t,
    );
  const help =
    /\b(?:walk me through|guide me|stay with me|do it with me|help me (?:apply|file|submit|fill|correct|update)|can you (?:fill|apply|complete)|mere saath form bhar)\b/iu.test(
      t,
    );
  const paperwork =
    /\b(?:form|application|documents?|paperwork|portal|correction|pan|aadhaar|aadhar)\b|आधार|पैन|आवेदन/iu.test(
      t,
    );
  const request =
    portalIntent || filing || (help && (paperwork || /^(?:please )?guide me$/u.test(t)));

  const pan = /\bpan(?:\s+card)?\b|(?<![\p{L}\p{N}\p{M}])पैन(?![\p{L}\p{N}\p{M}])/iu.test(t);
  const aadhaar = /\baadh?aar?\b|\baadhar\b|(?<![\p{L}\p{N}\p{M}])आधार(?![\p{L}\p{N}\p{M}])/iu.test(t);
  const pair = pan && aadhaar;
  const maybePair =
    /\b(?:adhar|adhaar|aadhr|a+dh?a+r+t?|a+dhart|aadaar|aadharr)\b/iu.test(t) &&
    /\b(?:pan[o0]?|p[. ]a[. ]n)\b/iu.test(t);

  const choose: FilingHelpResolution = {
    en: 'Which record needs the name correction? I can guide you while you use the official site. Please keep your actual name and ID numbers private.',
    hi: 'किस दस्तावेज़ में नाम ठीक करना है? आधिकारिक साइट पर मैं आपको हर चरण समझा सकता हूँ। अपना नाम या पहचान संख्या यहाँ न लिखें।',
    control: 'pickRecord',
  };
  const verify: FilingHelpResolution = {
    en: 'Did you mean Aadhaar and PAN? I can guide you through the correction. Please confirm the documents first.',
    hi: 'क्या आपका मतलब आधार और पैन से है? मैं सुधार के चरण समझा सकता हूँ। पहले दोनों दस्तावेज़ों की पुष्टि करें।',
    control: 'verifyPair',
  };

  // 6. Fuzzy typo pair check ("Aadhart and PANO")
  if ((mismatch || request) && maybePair && !pair) return verify;

  if (previousControl === 'verifyPair') {
    if (
      /^(?:yes(?:,? (?:that['’]?s right|aadhaar and pan))?|correct|right|haan|han|हाँ|हां|सही)$/iu.test(
        t,
      ) ||
      pair
    ) {
      return choose;
    }
    if (request) {
      return {
        ...verify,
        en: 'I can stay with you while you submit on the official site. Please confirm first. Did you mean Aadhaar and PAN?',
        hi: 'आवेदन आप आधिकारिक साइट पर जमा करेंगे। मैं हर चरण में आपके साथ रह सकता हूँ। पहले पुष्टि करें कि आपका मतलब आधार और पैन से है।',
      };
    }
    if (/^(?:no|nahin|nahi|नहीं)$/iu.test(t)) {
      return {
        en: 'Which two documents did you mean? Just the types are enough.',
        hi: 'कौन से दो दस्तावेज़ हैं? सिर्फ़ उनके प्रकार बताएँ।',
      };
    }
  }

  // 7. Uncertainty about which record is right ("I don't know which name is correct.", "I'm not sure")
  if (
    /\b(?:don['’]?t\s+know|do\s+not\s+know|not\s+sure|unsure)\b.*\b(?:which|name|right|correct|spelling)\b|^(?:i['’]?m\s+not\s+sure|not\s+sure|पता\s+नहीं|निश्चित\s+नहीं)$/iu.test(
      t,
    )
  ) {
    return {
      en: 'Which application are you preparing for, and which supporting documents (such as a birth certificate, Class 10 certificate, passport, or voter ID) do you have? Tell me the document types only—I will not guess your legal name or choose an authority on your behalf.',
      hi: 'आप किस सेवा के लिए आवेदन कर रहे हैं और आपके पास कौन से सहायक कागज़ (जैसे जन्म प्रमाणपत्र, दसवीं सर्टिफिकेट, पासपोर्ट या वोटर आईडी) हैं? केवल दस्तावेज़ों के प्रकार बताएँ—मैं आपका कानूनी नाम तय नहीं करूँगा।',
    };
  }

  // 8. Confirmation of pending single-target proposals ("confirmPanTarget" / "confirmAadhaarTarget")
  if (previousControl === 'confirmPanTarget') {
    if (/^(?:yes|correct|right|haan|han|हाँ|हां|पैन\s+ठीक\s+करें|correct\s+pan)$/iu.test(t)) {
      return {
        control: 'pan',
        activateGuide: 'pan',
        referenceDocConfirmed: 'aadhaar',
        withdrawPreviousTarget: activeGuideKey === 'aadhaar' ? 'aadhaar' : null,
        en: 'I have prepared your PAN name correction draft below—nothing has been sent. You enter private details, attach files and submit on UTIITSL’s portal while I guide you step by step.',
        hi: 'मैंने नीचे पैन नाम सुधार की निजी तैयारी सूची बना दी है—अभी कुछ नहीं भेजा गया है। निजी विवरण और सबमिशन आप आधिकारिक पोर्टल पर करेंगे, मैं साथ में मार्गदर्शन करूँगा।',
      };
    }
    if (/^(?:no|nahi|nahin|नहीं|check\s+aadhaar|आधार\s+ठीक\s+करें)$/iu.test(t)) {
      return {
        control: 'aadhaar',
        activateGuide: 'aadhaar',
        withdrawPreviousTarget: activeGuideKey === 'pan' ? 'pan' : null,
        en: 'I can help you check how UIDAI handles a name update. Check the current options with UIDAI before sharing any documents. An in-person step may be required.',
        hi: 'आधार में नाम बदलने के लिए पहले UIDAI के वर्तमान विकल्प जाँचें। आपको केंद्र पर जाना पड़ सकता है। मैं रास्ता समझा सकता हूँ।',
      };
    }
  }

  if (previousControl === 'confirmAadhaarTarget') {
    if (/^(?:yes|correct|right|haan|han|हाँ|हां|आधार\s+ठीक\s+करें|correct\s+aadhaar)$/iu.test(t)) {
      return {
        control: 'aadhaar',
        activateGuide: 'aadhaar',
        referenceDocConfirmed: 'pan',
        withdrawPreviousTarget: 'pan',
        en: 'Switched to Aadhaar name update options—your earlier PAN correction draft and actions were withdrawn. Check UIDAI’s current options below before sharing any documents.',
        hi: 'आधार नाम अपडेट विकल्प चालू किए गए—पुराना पैन सुधार मसौदा निरस्त कर दिया गया है। दस्तावेज़ साझा करने से पहले नीचे UIDAI के वर्तमान विकल्प जांचें।',
      };
    }
  }

  // 9. Handle "No, the other one" / "Ruko, maine ulta bola. PAN sahi hai."
  if (
    (activeGuideKey || previousControl === 'confirmPanTarget' || previousControl === 'confirmAadhaarTarget') &&
    (/\bno,?\s+the\s+other\s+one\b|\bulta\s+bola\b|नहीं,?\s*दूसरा\s*वाला|उल्टा\s+बोला/iu.test(t))
  ) {
    const wasPan = activeGuideKey === 'pan' || previousControl === 'confirmPanTarget';
    if (wasPan) {
      return {
        control: 'confirmAadhaarTarget',
        closeActiveGuide: true,
        withdrawPreviousTarget: 'pan',
        en: 'So do you need to correct your Aadhaar name instead? Until you confirm, I have paused and withdrawn the PAN correction draft.',
        hi: 'तो क्या आधार में नाम ठीक करना है? पुष्टि होने तक मैंने पैन वाला काम रोक दिया है।',
      };
    }
    return {
      control: 'confirmPanTarget',
      closeActiveGuide: true,
      withdrawPreviousTarget: 'aadhaar',
      en: 'So do you need to correct your PAN name instead? Until you confirm, I have paused the Aadhaar guide.',
      hi: 'तो क्या पैन में नाम ठीक करना है? पुष्टि होने तक मैंने आधार वाली गाइड रोक दी है।',
    };
  }

  // 10. Analyze document polarity ("My Aadhaar spelling is right", "My PAN is correct, Aadhaar is wrong", "PAN is wrong. Do it with me.")
  const polarity = analyzePanAadhaarPolarity(text);

  if (polarity.panWrongOrTarget && !polarity.aadhaarWrongOrTarget) {
    return {
      control: 'pan',
      activateGuide: 'pan',
      referenceDocConfirmed: polarity.aadhaarRight ? 'aadhaar' : null,
      withdrawPreviousTarget: activeGuideKey === 'aadhaar' ? 'aadhaar' : null,
      en: 'I can guide you step by step. You enter details, attach files and submit on the portal. Nothing has been sent.',
      hi: 'मैं पैन सुधार फ़ॉर्म के साथ हर चरण समझा सकता हूँ। निजी जानकारी, दस्तावेज़ अपलोड और अंतिम सबमिशन आप पोर्टल पर करेंगे। अभी कुछ नहीं भेजा गया है।',
    };
  }

  if (polarity.aadhaarWrongOrTarget && !polarity.panWrongOrTarget) {
    const hadPanContext =
      activeGuideKey === 'pan' || thread.activeDraft?.serviceId === 'in-pan-individual-correction';
    return {
      control: 'aadhaar',
      activateGuide: 'aadhaar',
      referenceDocConfirmed: polarity.panRight ? 'pan' : null,
      withdrawPreviousTarget: hadPanContext ? 'pan' : null,
      en: hadPanContext
        ? 'Confirmed target change to Aadhaar—your earlier PAN correction guide, draft, exports and actions have been closed and withdrawn. Nothing has been sent. Check UIDAI’s current online vs Aadhaar Seva Kendra name-update options below before sharing any documents.'
        : 'I can help you check how UIDAI handles a name update. Check the current options with UIDAI before sharing any documents. An in-person step may be required.',
      hi: hadPanContext
        ? 'लक्ष्य बदलकर आधार की पुष्टि की गई—पैन सुधार की पुरानी गाइड, मसौदा और क्रियाएँ निरस्त कर दी गई हैं। अभी कुछ नहीं भेजा गया है। दस्तावेज़ साझा करने से पहले नीचे UIDAI पर वर्तमान नाम अपडेट विकल्प जांचें।'
        : 'आधार में नाम बदलने के लिए पहले UIDAI के वर्तमान विकल्प जाँचें। आपको केंद्र पर जाना पड़ सकता है। मैं रास्ता समझा सकता हूँ।',
    };
  }

  // Single record stated as RIGHT without naming the wrong record yet ("My Aadhaar spelling is right." / "PAN sahi hai")
  if (polarity.aadhaarRight && !polarity.panRight && (pairKnown || mismatch || activeGuideKey)) {
    return {
      control: 'confirmPanTarget',
      en: 'Since your Aadhaar spelling is right, do you want to correct your PAN? Please confirm before we open the PAN preparation steps.',
      hi: 'चूँकि आपके आधार की वर्तनी सही है, क्या आप अपने पैन में नाम सुधारना चाहते हैं? कृपया पुष्टि करें।',
    };
  }

  if (polarity.panRight && !polarity.aadhaarRight && (pairKnown || mismatch || activeGuideKey)) {
    return {
      control: 'confirmAadhaarTarget',
      closeActiveGuide: activeGuideKey === 'pan',
      withdrawPreviousTarget: activeGuideKey === 'pan' ? 'pan' : null,
      en:
        activeGuideKey === 'pan'
          ? 'So do you need to correct your Aadhaar name instead? Until you confirm, I have paused the PAN correction.'
          : 'Since your PAN spelling is right, do you want to check Aadhaar name update options? Please confirm.',
      hi:
        activeGuideKey === 'pan'
          ? 'तो क्या आधार में नाम ठीक करना है? पुष्टि होने तक मैंने पैन वाला काम रोक दिया है।'
          : 'चूँकि आपके पैन की वर्तनी सही है, क्या आप आधार में नाम सुधारना चाहते हैं? कृपया पुष्टि करें।',
    };
  }

  const choosing = previousControl === 'pickRecord' || pairKnown;
  const nameChange = /\b(?:name|spelling|misspell(?:ed|ing)?|naam)\b|नाम|वर्तनी/iu.test(t);

  if ((pair && (mismatch || nameChange || choosing)) || (choosing && request && !aadhaar && !pan)) {
    return choose;
  }

  const explicit = /\b(?:correction|correct|fix|change|update)\b|सुधार|बदल|ठीक/iu.test(t);
  const onlyType = /^(?:my )?(?:pan(?: card)?|aadhaar|aadhar|आधार|पैन(?: कार्ड)?)$/iu.test(t);
  const activePan = thread.activeGoal?.id === 'in-pan-individual-correction';
  const followUp =
    request &&
    !pan &&
    !aadhaar &&
    !mismatch &&
    (/\b(?:it|this|that|changes|for me|my documents|my form)\b|इसे|जमा करें/iu.test(t));

  const target: GuideKey | undefined = pan
    ? 'pan'
    : aadhaar
      ? 'aadhaar'
      : followUp && activeGuideKey
        ? activeGuideKey
        : followUp && activePan
          ? 'pan'
          : undefined;

  const selectingRecord = choosing && (onlyType || explicit || request);
  if (
    !pair &&
    (selectingRecord || (nameChange && (request || explicit)) || (request && (explicit || followUp)))
  ) {
    if (target === 'aadhaar') {
      return {
        control: 'aadhaar',
        activateGuide: 'aadhaar',
        withdrawPreviousTarget: activeGuideKey === 'pan' ? 'pan' : null,
        en: 'I can help you check how UIDAI handles a name update. Check the current options with UIDAI before sharing any documents. An in-person step may be required.',
        hi: 'आधार में नाम बदलने के लिए पहले UIDAI के वर्तमान विकल्प जाँचें। आपको केंद्र पर जाना पड़ सकता है। मैं रास्ता समझा सकता हूँ।',
      };
    }
    if (target === 'pan') {
      return {
        control: 'pan',
        activateGuide: 'pan',
        withdrawPreviousTarget: activeGuideKey === 'aadhaar' ? 'aadhaar' : null,
        en: 'I can guide you step by step. You enter details, attach files and submit on the portal. Nothing has been sent.',
        hi: 'मैं पैन सुधार फ़ॉर्म के साथ हर चरण समझा सकता हूँ। निजी जानकारी, दस्तावेज़ अपलोड और अंतिम सबमिशन आप पोर्टल पर करेंगे। अभी कुछ नहीं भेजा गया है।',
      };
    }
  }

  if (request && choosing) return choose;
  if (request && mismatch) {
    return {
      en: 'Which two documents need checking? Please give only the document types.',
      hi: 'कौन से दो दस्तावेज़ जाँचने हैं? केवल उनके प्रकार बताएँ।',
    };
  }
  if (request && (pan || aadhaar)) {
    return {
      en: 'Which service do you need? I can guide you through a name correction. For another service, tell me what you want to change or apply for. Please leave out ID numbers.',
      hi: 'कौन सी सेवा चाहिए? मैं नाम सुधार के चरण समझा सकता हूँ। अन्य सेवा के लिए बताएँ कि क्या बदलना है या किसका आवेदन करना है। पहचान संख्या न लिखें।',
    };
  }
  if (request && !thread.activeGoal && !activeGuideKey) {
    return {
      en: 'Which application are you working on? I can help you prepare it and explain the steps you need to complete yourself. Nothing has been sent.',
      hi: 'आप कौन सा आवेदन भर रहे हैं? मैं तैयारी और अगला चरण समझा सकता हूँ। अभी कुछ नहीं भेजा गया है।',
    };
  }
  return null;
}
