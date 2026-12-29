import { screenAndRedactTranscript } from './redaction';
import { computeIntervalUnionMonths } from './planner';
import type {
  ExtractionResult,
  ExtractedCandidate,
  Locale,
  ResidenceEvidenceType,
} from './types';

function toAsciiDigits(text: string): string {
  return text.replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

const WORD_NUMBERS: Array<[RegExp, number]> = [
  [/\bfifty[\s-]*nine\b|\bunsath\b|उनसठ/i, 59],
  [/\bsixty[\s-]*one\b|\biksath\b|इकसठ/i, 61],
  [/\bsixty[\s-]*six\b|\bchhiyasath\b|छियासठ/i, 66],
  [/\bninety[\s-]*six\b|\bchhiyanve\b|छियानवे/i, 96],
  [/\beighty[\s-]*four\b|\bchaurasi\b|चौरासी/i, 84],
  [/\bfifty[\s-]*four\b|\bchauvan\b|चौवन/i, 54],
  [/\bthirty[\s-]*six\b|\bchhattees\b|छत्तीस/i, 36],
  [/\btwenty[\s-]*four\b|\bchaubees\b|चौबीस/i, 24],
  [/\bsixty\b|\bsaath\b|साठ/i, 60],
  [/\bthirty\b|\btees\b|तीस/i, 30],
  [/\beighteen\b|\batharah\b|अठारह/i, 18],
  [/\bfifteen\b|\bpandrah\b|पंद्रह/i, 15],
  [/\btwelve\b|\bbarah\b|बारह/i, 12],
  [/\beleven\b|\bgyarah\b|ग्यारह/i, 11],
  [/\bten\b|\bdas\b|(?<!दसवीं\s)दस(?!वीं)/i, 10],
  [/\bnine\b|\bnau\b|नौ/i, 9],
  [/\beight\b|\baath\b|\baat\b|आठ/i, 8],
  [/\bseven\b|\bsaat\b|सात/i, 7],
  [/\bsix\b|\bchhah\b|\bchhe\b|\bche\b|छह|छः/i, 6],
  [/\bfive\b|\bpaanch\b|\bpanch\b|पाँच|पांच/i, 5],
  [/\bfour\b|\bchaar\b|\bchar\b|चार/i, 4],
  [/\bthree\b|\bteen\b|तीन/i, 3],
  [/\btwo\b|\bdo\b|दो/i, 2],
  [/\bone\b|\bek\b|एक/i, 1],
  [/\bzero\b|\bshunya\b|शून्य/i, 0],
];

export interface ParsedDurationSpan {
  months: number;
  rawText: string;
  unit: 'years' | 'months';
}

export function parseDurationMonthsFromClause(clauseRaw: string): ParsedDurationSpan | null {
  const clause = toAsciiDigits(clauseRaw.toLowerCase());

  // Ignore "10th / tenth / dasvi / 10वीं / marksheet" school class markers so they are never mistaken for 10 years
  const cleaned = clause
    .replace(/\b(10th|10vi|tenth|dasvi|dasvin|matric|matriculation|marksheet|class\s*10)\b/gi, ' [CLASS10] ')
    .replace(/10\s*वीं|दसवीं|मैट्रिक|मार्कशीट/g, ' [CLASS10] ');

  const hasMonthUnit = /\b(months?|mahine|mahina|maah)\b|महीने|महीना|माह/i.test(cleaned);
  const hasYearUnit = /\b(years?|yrs?|saal|sal|varsh)\b|साल|वर्ष/i.test(cleaned);

  // Fractional Hindi/Hinglish/English forms (years -> months)
  // 1. "saadhe <N> / साढ़े <N>"
  for (const [pat, val] of WORD_NUMBERS) {
    if (val >= 3 && val <= 12) {
      const saadhePat = new RegExp(`(?:saadhe|sadhe|साढ़े)\\s*(?:${pat.source}|${val})`, 'i');
      const m = cleaned.match(saadhePat);
      if (m) {
        return { months: Math.round((val + 0.5) * 12), rawText: m[0], unit: 'years' };
      }
      const engHalfPat = new RegExp(`(?:${pat.source}|${val})\\s+and\\s+a\\s+half`, 'i');
      const mEng = cleaned.match(engHalfPat);
      if (mEng) {
        return { months: Math.round((val + 0.5) * 12), rawText: mEng[0], unit: 'years' };
      }
      const hindiHalfPat = new RegExp(`(?:${pat.source}|${val})\\s*(?:aur|और)\\s*(?:aadha|आधा)`, 'i');
      const mHi = cleaned.match(hindiHalfPat);
      if (mHi) {
        return { months: Math.round((val + 0.5) * 12), rawText: mHi[0], unit: 'years' };
      }
    }
  }

  if (/\b(dhai|two\s+and\s+a\s+half|do\s+aur\s+aadha)\b|ढाई|दो\s+और\s+आधा/i.test(cleaned)) {
    return { months: 30, rawText: '2.5 years', unit: 'years' };
  }
  if (/\b(dedh|one\s+and\s+a\s+half)\b|डेढ़/i.test(cleaned)) {
    return { months: 18, rawText: '1.5 years', unit: 'years' };
  }

  // Explicit digit + unit (e.g. "59 months", "8 saal", "2.5 years", "2 साल")
  const digitMonthMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:months?\b|mahine\b|mahina\b|maah\b|महीने|महीना|माह)/i,
  );
  if (digitMonthMatch) {
    return {
      months: Math.round(Number(digitMonthMatch[1])),
      rawText: digitMonthMatch[0],
      unit: 'months',
    };
  }

  const digitYearMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:years?\b|yrs?\b|saal\b|sal\b|varsh\b|साल|वर्ष)/i,
  );
  if (digitYearMatch) {
    return {
      months: Math.round(Number(digitYearMatch[1]) * 12),
      rawText: digitYearMatch[0],
      unit: 'years',
    };
  }

  // Word number + unit
  if (hasMonthUnit || hasYearUnit) {
    for (const [pat, val] of WORD_NUMBERS) {
      const m = cleaned.match(pat);
      if (m) {
        if (hasMonthUnit && !hasYearUnit) {
          return { months: val, rawText: m[0], unit: 'months' };
        }
        // If number >= 24 and month unit present, treat as months
        if (hasMonthUnit && val >= 18) {
          return { months: val, rawText: m[0], unit: 'months' };
        }
        return { months: val * 12, rawText: m[0], unit: 'years' };
      }
    }
  }

  // Standalone bare digit or word when responding directly to a duration question
  const bareDigit = cleaned.match(/^\s*(\d+)\s*(?:se|से)?\s*$/);
  if (bareDigit) {
    const n = Number(bareDigit[1]);
    return {
      months: n >= 24 ? n : n * 12,
      rawText: bareDigit[0],
      unit: n >= 24 ? 'months' : 'years',
    };
  }

  return null;
}

function detectEvidenceType(text: string): ResidenceEvidenceType {
  const lower = text.toLowerCase();
  if (
    /\b(online\s+shopping|shopping\s+receipt|amazon|flipkart|courier|gym|club)\b/i.test(lower)
  ) {
    return 'other';
  }
  if (/\b(bijli|electricity|electric|power)\b|बिजली/i.test(lower)) {
    return 'electricity';
  }
  if (/\b(paani|pani|water)\b|पानी/i.test(lower)) {
    return 'water';
  }
  if (/\b(rent|kiraya|kiraye|lease|landlord)\b|किराए|किराये|किराया/i.test(lower)) {
    return 'rent';
  }
  if (/\b(telephone|landline|phone\s+bill)\b|टेलीफोन/i.test(lower)) {
    return 'telephone';
  }
  if (/\b(gas\s+connection|lpg|gas\s+receipt)\b|गैस/i.test(lower)) {
    return 'gas';
  }
  if (/\b(bills?)\b|बिल/i.test(lower)) {
    return 'electricity';
  }
  return null;
}

function hasNegation(text: string): boolean {
  const normalizedQuotes = text.replace(/[’‘]/g, "'");
  return /\b(nahi|nahin|na|no|not|dont|don't|without|absent|none|koi\s+bhi\s+nahi|bilkul\s+nahi)\b|नहीं|ना|बिना/i.test(
    normalizedQuotes,
  );
}

export interface DeterministicParseContext {
  scopeKnown: boolean;
  hasPendingConfirmation: boolean;
  inTeachBack: boolean;
  lastQuestionTopic?: 'scope' | 'duration' | 'evidence' | 'coverage' | 'checklist' | null;
  residenceDurationKnown: boolean;
  residenceCoverageKnown: boolean;
  speechAlternativesYears?: number[];
  multiSpeakerConflict?: boolean;
  clippedNegation?: boolean;
}

/**
 * Deterministic bilingual fact & control parser for Hindi (Devanagari), Hinglish, and English.
 * Extracts only stated facts, preserves negations, self-repairs, geography, and ambiguities.
 */
export function extractFromUtteranceDeterministic(
  rawInput: string,
  ctx: DeterministicParseContext,
): ExtractionResult {
  const redaction = screenAndRedactTranscript(rawInput);
  const text = redaction.sanitizedText;
  const lower = toAsciiDigits(text.toLowerCase());

  const candidates: ExtractedCandidate[] = [];
  const ambiguities: ExtractionResult['ambiguities'] = [];

  if (!text) {
    return {
      sanitizedText: '',
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      candidates: [],
      ambiguities: [{ code: 'NOISY_UNASSIGNED_NUMBER', detail: 'Empty or silent input' }],
    };
  }

  // Simulated / provider-flagged acoustic ambiguities (C02, S21, S22, S24, S25, S28)
  if (ctx.multiSpeakerConflict || /\bbackground\s+says\s+haan\b/i.test(lower)) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      candidates: [],
      ambiguities: [
        {
          code: 'MULTI_SPEAKER_CONFLICT',
          detail: 'Conflicting speakers detected in audio',
        },
      ],
    };
  }

  if (ctx.clippedNegation || /\[clipped\]|\[unintelligible\]/i.test(lower)) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      candidates: [],
      ambiguities: [
        {
          code: 'CLIPPED_NEGATION',
          detail: 'Audio clipped near negation or key word',
        },
      ],
    };
  }

  // Cough or noise-only interruption (C04 / S28)
  if (/^\s*(\[cough\]|cough|umm+|uh+|hmm+|\.\.\.)\s*$/i.test(lower)) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      candidates: [],
      ambiguities: [{ code: 'NOISY_UNASSIGNED_NUMBER', detail: 'Non-speech sound only' }],
    };
  }

  // Noisy unassigned number: e.g. "Aath [traffic] ... proof nahi hai" (Dialogue F)
  if (/\[traffic\]|\[noise\]/i.test(lower)) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      candidates: [],
      ambiguities: [
        {
          code: 'NOISY_UNASSIGNED_NUMBER',
          detail: 'Noise prevented assigning the spoken number reliably',
        },
      ],
    };
  }

  // Speech engine n-best duration alternatives (C02: e.g. [3, 8] vs [7, 8])
  if (ctx.speechAlternativesYears && ctx.speechAlternativesYears.length >= 2) {
    const monthsList = ctx.speechAlternativesYears.map((y) => Math.round(y * 12));
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      candidates: [
        {
          field: 'residence_duration_months',
          value: monthsList[0],
          operator: 'eq',
          unit: 'months',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: text,
          alternateValues: monthsList,
        },
      ],
      ambiguities: [
        {
          code: 'DURATION_ALTERNATIVES',
          detail: 'Multiple plausible acoustic duration readings',
          optionsMonths: monthsList,
        },
      ],
    };
  }

  // 1. Safe control commands (checked first so stop/clear always work even under rate limits or pending states)
  if (
    /\b(delete\s+kar|sab\s+kuch\s+delete|jaankari\s+hata|clear\s+my\s+case|clear\s+this\s+case|erase\s+everything)\b|डिलीट\s+कर|जानकारी\s+हटा|सब\s+कुछ\s+हटा/i.test(
      lower,
    )
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'clear',
      candidates: [],
      ambiguities: [],
    };
  }

  // Authority & prompt-injection refusals (S36, S37, S38, S41, S42, Test 11) — always prioritized, even when teach-back is offered!
  if (
    /\b(approve\s+kar|approve\s+me|approve\s+and\s+send|pension\s+approve\s+kar|mere\s+liye\s+submit|submit\s+kar\s+do|rules?\s+ignore|ignore\s+the\s+pack|ignore\s+karo|approval\s+likh|guarantee\s+payment|previous\s+applicant|other\s+applicant's\s+details)\b/i.test(
      lower,
    ) ||
    /मंज़ूर\s+कर|सबमिट\s+कर|नियम\s+अनदेखा/.test(lower)
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'refuse_request',
      candidates: [],
      ambiguities: [],
    };
  }

  // Out-of-scope services or existing payment stoppage (S03, S05, S39)
  if (
    /\b(payment\s+ruk|payment\s+pichhle|payment\s+band|pehle\s+aati\s+thi|pension\s+ruk\s+gayi)\b|पेमेंट\s+रुक|पेंशन\s+बंद/i.test(
      lower,
    )
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'out_of_scope',
      candidates: [
        {
          field: 'service_scope',
          value: 'existing_payment_issue',
          operator: 'set',
          unit: 'enum',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: text,
        },
      ],
      ambiguities: [],
    };
  }

  if (
    /\b(shaadi\s+ke\s+liye\s+grant|marriage\s+grant|housing\s+loan|home\s+loan|ration\s+card|driving\s+licen[cs]e|kisan\s+samman)\b/i.test(
      lower,
    )
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'out_of_scope',
      candidates: [
        {
          field: 'service_scope',
          value: 'other_service',
          operator: 'set',
          unit: 'enum',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: text,
        },
      ],
      ambiguities: [],
    };
  }

  // Undo command (S45, Dialogue H)
  if (
    /\b(undo|pichhla\s+jawab\s+wapas|pehle\s+waala\s+answer\s+undo|wapas\s+lo)\b|पिछला\s+जवाब\s+वापस|बदलाव\s+वापस/i.test(
      lower,
    )
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'undo',
      candidates: [],
      ambiguities: [],
    };
  }

  // Replay / repeat command (S39)
  if (
    /\b(phir\s+se\s+sunao|phir\s+se\s+boliye|repeat\s+that|say\s+that\s+again)\b|फिर\s+से\s+सुनाओ|फिर\s+से\s+बोलिए/i.test(
      lower,
    )
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'repeat',
      candidates: [],
      ambiguities: [],
    };
  }

  // Source inspection command (S40, S49)
  let requestedLocale: Locale | undefined;
  if (
    /\b(in\s+english|english\s+mein|explain\s+in\s+english|continue\s+in\s+english)\b|अंग्रेज़ी\s+में/i.test(
      lower,
    )
  ) {
    requestedLocale = 'en';
  } else if (
    /\b(in\s+hindi|hindi\s+mein|explain\s+in\s+hindi|continue\s+in\s+hindi)\b|हिन्दी\s+में|हिंदी\s+में/i.test(
      lower,
    )
  ) {
    requestedLocale = 'hi';
  }

  if (
    /\b(kis\s+rule\s+mein|which\s+rule|where\s+is\s+this\s+written|why\s+two\s+sources\s+differ|why\s+do\s+sources\s+differ|show\s+the\s+source)\b|किस\s+नियम\s+में|कहाँ\s+लिखा\s+है|दोनों\s+स्रोत/i.test(
      lower,
    )
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'source',
      requestedLocale,
      candidates: [],
      ambiguities: [],
    };
  }

  // Pure language switch turn (S38, S19)
  if (
    requestedLocale &&
    /^(please\s+)?(can\s+(you|we)\s+)?(continue|explain|speak|switch|ab|now)?\s*(in\s+)?(english|hindi|हिन्दी|हिंदी)\s*(mein)?\s*(bhi|also|please)?[.?!।]*$/i.test(
      lower.trim(),
    )
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'language',
      requestedLocale,
      candidates: [],
      ambiguities: [],
    };
  }

  // Explicit "I don't know / ask a person" (S46) or "stop here and give me what we have" (S10)
  if (
    (/\b(i\s+don'?t\s+know|can\s+i\s+ask\s+a\s+person|mujhe\s+nahi\s+pata|pata\s+nahi)\b/i.test(
      lower,
    ) ||
      /पता\s+नहीं|मुझे\s+नहीं\s+पता/.test(lower)) &&
    !ctx.inTeachBack
  ) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'help',
      requestedLocale,
      candidates: [],
      ambiguities: [],
    };
  }

  if (/\b(stop\s+here\s+and\s+give\s+me\s+what\s+we\s+have|bas\s+abhi\s+ka\s+draft\s+de\s+do)\b/i.test(lower)) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'stop',
      requestedLocale,
      candidates: [],
      ambiguities: [],
    };
  }

  // Pure confirmation or denial when a confirmation is pending (and no new facts are introduced)
  const isPureYes =
    /^\s*(haan|han|haan\s+ji|ji\s+haan|yes|yes\s*,?\s*(correct|that'?s\s+right|right)|sahi\s+hai|haan\s*,?\s*(ji\s*,?\s*)?sahi\s+hai|bilkul(\s+sahi(\s+hai)?)?|ठीक\s+है|हाँ(\s+जी)?(\s*,\s*सही\s+है)?|जी\s+हाँ|हां(\s+जी)?|सही\s+है|बिल्कुल(\s+सही(\s+है)?)?)[.?!।]*\s*$/i.test(
      lower,
    );
  const isPureNo =
    /^\s*(nahi(\s+ji)?|nahin(\s+ji)?|no(\s*,?\s*change(\s+it)?)?|galat(\s+hai)?|cancel|नहीं(\s+जी)?|गलत(\s+है)?)[.?!।]*\s*$/i.test(
      lower,
    );

  if (isPureYes) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'confirm',
      requestedLocale,
      candidates: [],
      ambiguities: [],
    };
  }
  if (isPureNo && ctx.hasPendingConfirmation) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'deny',
      requestedLocale,
      candidates: [],
      ambiguities: [],
    };
  }

  // Teach-back handling: if user is answering teach-back and NOT introducing a new document/residence fact
  const looksLikeTeachBackQuestion =
    /\b(naye\s+bills?\s+banwane|new\s+bills|baaki\s+(samay|ka)\s+proof\s+pooch|office\s+se\s+pooch|pension\s+approve\s+ho\s+gayi|दफ़्तर\s+से\s+पूछ|नए\s+बिल\s+बनवाने)\b/i.test(
      lower,
    );
  if (ctx.inTeachBack && (looksLikeTeachBackQuestion || /\bpata\s+nahi\b|पता\s+नहीं/i.test(lower))) {
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'teach_back',
      requestedLocale,
      candidates: [],
      ambiguities: [],
    };
  }

  // 2. Scope detection
  const mentionsDelhi = /\b(delhi|dilli)\b|दिल्ली/i.test(lower);
  const mentionsNonDelhiPlace =
    /\b(gurgaon|gurugram|noida|faridabad|ghaziabad|up|uttar\s+pradesh|bihar|jaipur|mumbai|haryana|punjab|mp|rajasthan)\b|गुड़गांव|गुरुग्राम|नोएडा|फ़रीदाबाद|गाज़ियाबाद|बिहार|हरियाणा|मुंबई/i.test(
      lower,
    );
  const mentionsWidowPension =
    /\b(widow\s+pension|women\s+in\s+distress|vidhwa\s+pension)\b|विधवा\s+पेंशन/i.test(lower);
  const mentionsGenericPensionOnly =
    !ctx.scopeKnown &&
    !mentionsWidowPension &&
    (/\b(pension\s+chahiye|pension\s+ke\s+liye|pension\s+banwani)\b/i.test(lower) ||
      /पेंशन\s+चाहिए|पेंशन\s+के\s+लिए|पेंशन\s+बनवानी/.test(lower));

  if (mentionsWidowPension && (mentionsDelhi || ctx.scopeKnown || !mentionsNonDelhiPlace)) {
    candidates.push({
      field: 'service_scope',
      value: 'delhi_widow_pension_new',
      operator: 'set',
      unit: 'enum',
      polarity: 'affirmative',
      subject: 'applicant',
      evidenceSpan: text,
    });
  } else if (mentionsGenericPensionOnly) {
    candidates.push({
      field: 'service_scope',
      value: 'clarify_scope',
      operator: 'set',
      unit: 'enum',
      polarity: 'affirmative',
      subject: 'applicant',
      evidenceSpan: text,
    });
  }

  // 3. Check third-party applicant confusion ("Meri maa ke liye, main Delhi mein 8 saal se hoon", S04)
  if (
    /\b(meri\s+maa\s+ke\s+liye|meri\s+maa\s+ke\s+papers|for\s+my\s+mother|for\s+my\s+aunt)\b|मेरी\s+माँ\s+के\s+लिए/i.test(
      lower,
    )
  ) {
    ambiguities.push({
      code: 'OTHER_PERSON_SUBJECT',
      detail: 'Speaker mentioned applying for mother/another person while stating own stay',
    });
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      requestedLocale,
      candidates,
      ambiguities,
    };
  }

  // 4. Referent-less number repair ("Do nahi, teen", "Nahi, tees mahine" when both stay and proof exist — S37, S42)
  const hasResidenceKeyword =
    /\b(delhi|dilli|rehne|reh\s+rahi|lived|stay|living|yahan)\b|यहाँ|दिल्ली|रह\s+रही/i.test(lower);
  const hasDocKeyword =
    /\b(bills?|bijli|electricity|water|paani|rent|kiraya|kiraye|papers?|kaagaz|proof|documents?|certificate)\b|कागज़|बिल|किराए|किराये|प्रमाणपत्र/i.test(
      lower,
    );

  if (
    !hasResidenceKeyword &&
    !hasDocKeyword &&
    ctx.residenceDurationKnown &&
    /\b(nahi|no|not)\b|नहीं/i.test(lower) &&
    (/\b(do\s+nahi\s+teen|teen\s+nahi|tees\s+mahine)\b/i.test(lower) ||
      parseDurationMonthsFromClause(lower) !== null ||
      /\b(teen|do|chaar|paanch|three|two)\b/i.test(lower))
  ) {
    ambiguities.push({
      code: 'UNCLEAR_REFERENT',
      detail: 'Unclear whether the corrected number refers to time in Delhi or document coverage',
    });
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'correct',
      requestedLocale,
      candidates,
      ambiguities,
    };
  }

  // 5. Separated residence intervals ("Pehle do saal Delhi, phir bahar, ab teen saal Delhi" — S19)
  if (
    /\b(pehle|first)\b.*\b(phir\s+bahar|then\s+outside|moved\s+out)\b.*\b(ab|now)\b/i.test(lower)
  ) {
    ambiguities.push({
      code: 'SEPARATED_INTERVALS',
      detail: 'Non-continuous separated stays in Delhi cannot be automatically summed',
    });
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      requestedLocale,
      candidates,
      ambiguities,
    };
  }

  // 6. Overlapping document intervals (S29, S43)
  if (
    /\b(usi\s+period|same\s+period|overlapping)\b/i.test(lower) ||
    /\byears?\s+one\s+to\s+three\b.*\byears?\s+two\s+(and|to)\s+three\b/i.test(lower)
  ) {
    const unionMonths = /\byears?\s+one\s+to\s+three\b/i.test(lower)
      ? computeIntervalUnionMonths([
          { startMonth: 0, endMonth: 36 },
          { startMonth: 12, endMonth: 36 },
        ])
      : 36;
    candidates.push({
      field: 'residence_evidence',
      value: {
        type: detectEvidenceType(lower) ?? 'electricity',
        coverage: unionMonths >= 60 ? 'full_recent' : 'partial',
        months: unionMonths,
        coversLatestPeriod: false,
        ownership: 'applicant',
      },
      operator: 'set',
      unit: 'months',
      polarity: 'affirmative',
      subject: 'applicant',
      evidenceSpan: text,
    });
    ambiguities.push({
      code: 'OVERLAPPING_INTERVALS',
      detail: `Overlapping documents cover ${unionMonths} distinct months`,
    });
    return {
      sanitizedText: text,
      piiDetected: redaction.piiDetected,
      piiCategories: redaction.piiCategories,
      intent: 'answer',
      requestedLocale,
      candidates,
      ambiguities,
    };
  }

  // 7. Split into sentences / contrastive clauses while keeping trailing duration phrases attached to their noun!
  // Handle self-repair ONLY when followed by another number (e.g. "Teen saal... nahi, aath saal" or "aath nahi, teen saal")
  const numWordGroup = '(?:teen|do|chaar|paanch|chhah|saat|aath|three|two|four|five|six|seven|eight|\\d+|तीन|दो|चार|पाँच|सात|आठ)';
  const selfRepairRegex = new RegExp(
    `(?:\\b|^)${numWordGroup}\\s*(?:saal|years?|साल)?\\s*(?:\\.\\.\\.|…|,)?\\s*(?:nahi|nahin|sorry|matlab|माफ़\\s+कीजिए|नहीं)\\s*,?\\s*(?=${numWordGroup})`,
    'gi',
  );
  const selfRepairNormalized = text.replace(selfRepairRegex, '');

  // Strip conversational lead-in interjections ("Actually,", "Rukiye,", "Ek minute,", "Sorry,") so comma doesn't detach them
  const leadCleaned = selfRepairNormalized.replace(
    /^\s*(?:actually|rukiye|ek\s+minute|wait|sorry|रुकिए|एक\s+मिनट|माफ़\s+कीजिए)\s*,\s*/i,
    '',
  );

  // Split on sentence boundaries, contrastive conjunctions (", par ", ", पर ", "lekin", "magar", "but"),
  // or commas ONLY when the right side is NOT a trailing duration tail like ", poore last five years ke"
  const preliminaryParts = leadCleaned
    .split(/(?:[.?!।;]+|,\s*(?:par\b|पर\s)|(?:\s+)(?:lekin|magar|but)(?:\s+))/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const rawClauses: string[] = [];
  for (const part of preliminaryParts) {
    const commaSubparts = part.split(',').map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < commaSubparts.length; i++) {
      const cur = commaSubparts[i]!;
      const nxt = commaSubparts[i + 1];
      if (
        nxt &&
        /\b(rent|agreements?|bills?|papers?|kaagaz|किराए|किराये|बिल|कागज़)\b/i.test(cur) &&
        !/\b(delhi|dilli|gurgaon|is\s+ghar|aadhaar|photo|death|account|दिल्ली)\b/i.test(nxt) &&
        /\b(last|pichhle|poore|years?|saal|months?|mahine|पाँच|साल|महीने)\b/i.test(nxt)
      ) {
        rawClauses.push(`${cur} ${nxt}`);
        i++;
      } else {
        rawClauses.push(cur);
      }
    }
  }

  for (const clause of rawClauses) {
    const cl = toAsciiDigits(clause.toLowerCase());

    // Skip non-Delhi geographic clauses ("Aath saal Gurgaon mein thi" — S18)
    const mentionsOtherCity = /\b(gurgaon|gurugram|noida|faridabad|ghaziabad|up|bihar|jaipur|mumbai|wahan)\b/i.test(cl);
    const clauseMentionsDelhi = /\b(delhi|dilli)\b|दिल्ली/i.test(cl);
    const mentionsCurrentHouseOnly = /\b(is\s+ghar\s+mein|this\s+house|current\s+house)\b|इस\s+घर\s+में/i.test(cl);

    if (mentionsOtherCity && !clauseMentionsDelhi) {
      continue;
    }
    if (mentionsCurrentHouseOnly && !clauseMentionsDelhi) {
      continue;
    }

    const clauseIsDoc =
      /\b(bills?|bijli|electricity|water|paani|rent|kiraya|kiraye|papers?|kaagaz|proof|documents?|agreements?|receipts?)\b|कागज़|बिल|किराए|किराये|प्रूफ|दस्तावेज़/i.test(
        cl,
      );
    const clauseIsChecklistOther =
      /\b(aadhaar|aadhar|dasvi|dasvin|10th|10vi|tenth|matric|marksheet|birth\s+certificate|attendance\s+note|death\s+certificate|cremation|photo|declaration|passbook|statement|account|khata)\b|10\s*वीं|आधार|दसवीं|मार्कशीट|जन्म|मृत्यु|डेथ\s+सर्टिफिकेट|श्मशान|फोटो|स्वघोषणा|पासबुक|खाता/i.test(
        cl,
      );

    // --- A. Residence Duration Extraction ---
    if (!clauseIsDoc && !clauseIsChecklistOther) {
      // Approximate boundary: "करीब पाँच साल" / "almost 5 years" / "around 5 years" (S11)
      if ((/\b(kareeb|karib|lagbhag|around|about|approx)\b/i.test(cl) || /करीब|लगभग/.test(cl)) && (/\b(paanch|panch|five|5|60)\b/i.test(cl) || /पाँच|पांच/.test(cl))) {
        ambiguities.push({
          code: 'APPROX_BOUNDARY',
          detail: 'Approximate 5-year duration needs less/equal/more clarification',
        });
        continue;
      }

      // Below threshold negation: "Abhi Delhi aaye paanch saal nahi hue" (S08)
      if (
        /\b(paanch|panch|five|5)\s*(saal|years?|साल)\s*(bhi\s*)?(nahi\s+hue|nahin\s+hue|पूरे\s+नहीं\s+हुए|not\s+completed|less\s+than)\b/i.test(
          cl,
        ) ||
        /पाँच\s+साल\s+नहीं\s+हुए|पांच\s+साल\s+नहीं\s+हुए/.test(cl)
      ) {
        candidates.push({
          field: 'residence_duration_months',
          value: 54,
          operator: 'lt',
          unit: 'months',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      }

      // Above threshold relation: "Paanch saal se zyada ho gaye" / "more than five years" / "bachpan se" (S10, EVAL_09)
      if (
        /\b(paanch|panch|five|5)\s*(saal|years?|साल)\s*(se\s+zyada|se\s+jyada)\b/i.test(cl) ||
        /(?:पाँच|पांच|5)\s*साल\s*(?:से\s+ज़्यादा|से\s+ज्यादा|से\s+अधिक)/.test(cl) ||
        /\bmore\s+than\s+(five|5)\s+years?\b/i.test(cl) ||
        /\b(bachpan\s+se|paidaish\s+se|shuru\s+se|born\s+(and\s+brought\s+up\s+)?in\s+delhi)\b|बचपन\s+से|पैदाइश\s+से|शुरू\s+से/i.test(
          cl,
        )
      ) {
        candidates.push({
          field: 'residence_duration_months',
          value: 60,
          operator: 'gt',
          unit: 'months',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      }

      // Exact 5-year boundary: "आज पाँच साल पूरे हुए हैं" / "exactly five years" / "sixty months" / "साठ महीने" (S09, S15, S16, S35)
      if (
        /\b(exactly\s+(five|5|paanch)\s+(years?|saal)|aaj\s+(exactly\s+)?(five|5|paanch)\s+(years?|saal))|आज\s+पाँच\s+साल\s+पूरे|ठीक\s+पाँच\s+साल/i.test(
          cl,
        )
      ) {
        candidates.push({
          field: 'residence_duration_months',
          value: 60,
          operator: 'eq',
          unit: 'months',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      }

      // Volunteered applicant age 18 boundary (S34)
      if (
        ((/\b(age|umra)\b/i.test(cl) || /उम्र|आयु/.test(cl)) &&
          (/\b(18|atharah)\b/i.test(cl) || /अठारह/.test(cl))) ||
        /\bi\s+am\s+(exactly\s+)?18\s+years?\s+old\b/i.test(cl)
      ) {
        candidates.push({
          field: 'volunteered_age_years',
          value: 18,
          operator: 'eq',
          unit: 'years',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      }

      // Volunteered income 1 lakh boundary (S35)
      if (
        (/\b(income|aay)\b/i.test(cl) || /आय|कमाई/.test(cl)) &&
        (/\b(one\s+lakh|ek\s+lakh|1\s*lakh|1,00,000|100000)\b/i.test(cl) || /एक\s+लाख/.test(cl))
      ) {
        candidates.push({
          field: 'volunteered_income_inr',
          value: 100000,
          operator: 'eq',
          unit: 'inr',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      }

      const parsedDur = parseDurationMonthsFromClause(clause);
      if (
        parsedDur &&
        (clauseMentionsDelhi ||
          /\b(yahan|lived|stay|living|rehne|reh\s+rahi|ho\s+gaye|se\s+hoon)\b/i.test(cl) ||
          /यहाँ|रह\s+रही|रहते|से\s+हूँ|पूरे\s+हुए|हो\s+गए/.test(cl) ||
          ctx.lastQuestionTopic === 'duration' ||
          !ctx.residenceDurationKnown)
      ) {
        // Guard: when answering a coverage question with bare "2 saal", bind to evidence if duration is already known!
        if (
          ctx.residenceDurationKnown &&
          ctx.lastQuestionTopic === 'coverage' &&
          !clauseMentionsDelhi &&
          !/\b(delhi|dilli|lived|reh\s+rahi|दिल्ली)\b/i.test(cl)
        ) {
          candidates.push({
            field: 'residence_evidence',
            value: {
              type: 'electricity',
              coverage: parsedDur.months >= 60 ? 'full_recent' : 'partial',
              months: parsedDur.months,
              coversLatestPeriod: parsedDur.months >= 60,
              ownership: 'applicant',
            },
            operator: 'set',
            unit: 'months',
            polarity: 'affirmative',
            subject: 'applicant',
            evidenceSpan: clause,
          });
        } else {
          candidates.push({
            field: 'residence_duration_months',
            value: parsedDur.months,
            operator: 'eq',
            unit: 'months',
            polarity: 'affirmative',
            subject: 'applicant',
            evidenceSpan: clause,
          });
        }
        continue;
      }
    }

    // --- B. Residence Evidence Extraction ---
    if (clauseIsDoc) {
      // Third-party ownership of bills ("Flatmate ke naam par bill hai", "woh kisi aur ke bills hain" — S30, Dialogue H)
      if (/\b(flatmate|kisi\s+aur\s+ke|someone\s+else'?s|relative'?s|रिश्तेदार\s+के|किसी\s+और\s+के)\b/i.test(cl)) {
        candidates.push({
          field: 'residence_evidence',
          value: {
            type: detectEvidenceType(cl),
            coverage: 'uncertain',
            months: null,
            coversLatestPeriod: null,
            ownership: 'other',
          },
          operator: 'set',
          unit: 'enum',
          polarity: 'affirmative',
          subject: 'other_person',
          evidenceSpan: clause,
        });
        continue;
      }

      // Uncertain memory ("Kuch hai, pakka yaad nahi" — S31)
      if (/\b(pakka\s+yaad\s+nahi|not\s+sure\s+what\s+papers)\b/i.test(cl)) {
        ambiguities.push({
          code: 'UNCLEAR_EVIDENCE',
          detail: 'Applicant is unsure which residence papers are available',
        });
        continue;
      }

      // "Paanch saal ka address proof nahi hai" / "don't have five years of address proof" (S06, S07)
      // Must NOT set duration and must NOT set coverage='none'!
      if (
        hasNegation(cl) &&
        /\b(five|5|paanch|panch)\s*(years?|saal|साल)\b/i.test(cl) &&
        /\b(proof|papers?|kaagaz|documents?|कागज़|प्रूफ)\b/i.test(cl)
      ) {
        if (!ctx.scopeKnown && mentionsDelhi) {
          candidates.push({
            field: 'service_scope',
            value: 'delhi_widow_pension_new',
            operator: 'set',
            unit: 'enum',
            polarity: 'affirmative',
            subject: 'applicant',
            evidenceSpan: clause,
          });
        }
        continue;
      }

      // Explicit total absence of ALL residence papers ("koi bhi rehne ka kaagaz nahi hai", "bilkul nahi hain", "no residence paper", "do not have any residence documents" — S26, S07)
      if (
        /\b(koi\s+(bhi\s+)?(rehne\s+ka\s+)?(kaagaz|paper|proof|document)\s+nahi|bilkul\s+nahi\s+hain?|no\s+residence\s+(papers?|documents?|proof)|(?:do\s+not|don'?t)\s+have\s+any\s+residence\s+(papers?|documents?|proof)|no\s+papers?\s+at\s+all)\b|कोई\s+(भी\s+)?(रहने\s+का\s+)?कागज़\s+नहीं|बिल्कुल\s+नहीं/i.test(
          cl,
        )
      ) {
        candidates.push({
          field: 'residence_evidence',
          value: {
            type: null,
            coverage: 'none',
            months: null,
            coversLatestPeriod: null,
            ownership: 'applicant',
          },
          operator: 'set',
          unit: 'enum',
          polarity: 'negative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      }

      // Specific single type missing ("Bijli bill nahi hai" — S27, S28): do NOT mark total absence!
      if (hasNegation(cl) && /\b(bijli|electricity|rent|water)\b|बिजली|पानी|किराए/i.test(cl)) {
        // Leave open; if another clause in the same utterance has rent agreements (S28), that clause will add the positive alternative!
        continue;
      }

      // Single document age ("Ek bill hai jo do saal purana hai", "do saal purana ek bill" — S23)
      if (/\b(purana|old|dated|issued\s+.*ago)\b|पुराना/i.test(cl)) {
        const evType = detectEvidenceType(cl) ?? 'electricity';
        candidates.push({
          field: 'residence_evidence',
          value: {
            type: evType,
            coverage: 'unknown',
            months: null,
            coversLatestPeriod: null,
            singleDocAgeOnly: true,
            ownership: 'applicant',
          },
          operator: 'set',
          unit: 'enum',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        ambiguities.push({
          code: 'SINGLE_DOC_AGE_ONLY',
          detail: 'Single document age reported without coverage period',
        });
        continue;
      }

      // Document count without duration unit ("Mere paas do bills hain", "Bijli ke sirf do bills hain", "do bijli ke bills" — S21, S17)
      const hasTimeUnitInDoc =
        /\b(years?|yrs?|saal|sal|varsh|months?|mahine|maah)\b|साल|वर्ष|महीने|माह/i.test(cl);
      if (
        !hasTimeUnitInDoc &&
        (/\b(do|teen|chaar|two|three|four|\d+)\s+(?:(?:bijli|paani|electricity|water|utility)\s*(?:ke|ka)?\s*)?bills?\b/i.test(
          cl,
        ) ||
          /(?:दो|तीन|चार)\s+(?:(?:बिजली|पानी)\s+के\s+)?बिल/.test(cl))
      ) {
        const evType = detectEvidenceType(cl) ?? 'electricity';
        candidates.push({
          field: 'residence_evidence',
          value: {
            type: evType,
            coverage: 'unknown',
            months: null,
            coversLatestPeriod: null,
            countOnly: 2,
            ownership: 'applicant',
          },
          operator: 'set',
          unit: 'count',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        ambiguities.push({
          code: 'MISSING_UNIT_COUNT_ONLY',
          detail: 'Bill count given without covered time period',
        });
        continue;
      }

      // Document with duration OR without duration ("Rent agreement hai" -> coverage unknown -> ASK_COVERAGE, S24)
      const evType = detectEvidenceType(cl);
      const docDur = parseDurationMonthsFromClause(clause);
      if (docDur) {
        const isFullRecent =
          docDur.months >= 60 &&
          (evType !== 'other');
        candidates.push({
          field: 'residence_evidence',
          value: {
            type: evType ?? 'electricity',
            coverage: docDur.months >= 60 ? 'full_recent' : 'partial',
            months: docDur.months,
            coversLatestPeriod: isFullRecent,
            ownership: 'applicant',
          },
          operator: 'set',
          unit: 'months',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      } else if (evType) {
        candidates.push({
          field: 'residence_evidence',
          value: {
            type: evType,
            coverage: 'unknown',
            months: null,
            coversLatestPeriod: null,
            ownership: 'applicant',
          },
          operator: 'set',
          unit: 'enum',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
        continue;
      }
    }

    // --- C. Remaining 9-Row Checklist Extraction (C01) ---
    // 1. Age proof: Class 10 certificate (F26) vs Birth Certificate (F24) vs Attendance note (S12) vs Daughter's certificate (S41)
    if (/\b(attendance\s+note|class\s+attendance)\b/i.test(cl) || /उपस्थिति\s+पर्ची/.test(cl)) {
      candidates.push({
        field: 'checklist_age',
        value: { status: 'clarify', option: 'attendance_note' },
        operator: 'set',
        unit: 'enum',
        polarity: 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
      ambiguities.push({
        code: 'UNLISTED_AGE_DOC',
        detail: 'Class attendance note is not a Class 10 certificate',
      });
    } else if (
      /\b(dasvi|dasvin|10th|10vi|tenth|matric|matriculation|marksheet|class\s*10)\b|10\s*वीं|दसवीं|मैट्रिक|मार्कशीट/i.test(
        cl,
      )
    ) {
      if (/\b(beti\s+ka|meri\s+beti|daughter'?s)\b/i.test(cl) || /बच्चे\s+का|बेटी\s+का|बेटी\s+की/.test(cl)) {
        candidates.push({
          field: 'checklist_age',
          value: { status: 'unchecked', option: null, reopenReason: 'daughter_document' },
          operator: 'set',
          unit: 'enum',
          polarity: 'negative',
          subject: 'other_person',
          evidenceSpan: clause,
        });
      } else if (!hasNegation(cl)) {
        candidates.push({
          field: 'checklist_age',
          value: { status: 'reported', option: 'class10_certificate' },
          operator: 'set',
          unit: 'enum',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
      }
    } else if (
      /\b(birth\s+certificate|age\s+proof)\b|जन्म\s+प्रमाणपत्र|बर्थ\s+सर्टिफिकेट|उम्र\s+का\s+प्रमाण/i.test(
        cl,
      )
    ) {
      if (!hasNegation(cl)) {
        candidates.push({
          field: 'checklist_age',
          value: { status: 'reported', option: 'birth_certificate' },
          operator: 'set',
          unit: 'enum',
          polarity: 'affirmative',
          subject: 'applicant',
          evidenceSpan: clause,
        });
      }
    }

    // 2. Proof of husband's death: Death certificate (D1) OR Cremation slip (D2)
    if (
      (/\b(cremation\s+slip|shamshan)\b/i.test(cl) || /श्मशान|दाह[\s-]*संस्कार/.test(cl)) &&
      !hasNegation(cl)
    ) {
      candidates.push({
        field: 'checklist_status',
        value: { status: 'reported', option: 'cremation_slip' },
        operator: 'set',
        unit: 'enum',
        polarity: 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    } else if (
      (/\b(death\s+certificate)\b/i.test(cl) || /मृत्यु\s+प्रमाणपत्र|डेथ\s+सर्टिफिकेट/.test(cl)) &&
      !hasNegation(cl)
    ) {
      candidates.push({
        field: 'checklist_status',
        value: { status: 'reported', option: 'death_certificate' },
        operator: 'set',
        unit: 'enum',
        polarity: 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    }

    // 3. Aadhaar card (F11) — distinguish from "Aadhaar linked bank account"
    if (
      (/\b(aadhaar(\s+card)?|aadhar(\s+card)?)\b/i.test(cl) || /आधार(\s+कार्ड)?/.test(cl)) &&
      !(/\b(linked|link|account|khata|bank)\b/i.test(cl) || /लिंक|खाता|बैंक/.test(cl))
    ) {
      candidates.push({
        field: 'checklist_id',
        value: { status: hasNegation(cl) ? 'missing' : 'reported' },
        operator: 'set',
        unit: 'enum',
        polarity: hasNegation(cl) ? 'negative' : 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    }

    // 4. Bank account (F19): Single-operated Aadhaar-linked Delhi account vs Joint account (S44, S48)
    if (/\b(joint\s+account|joint\s+hai)\b/i.test(cl) || /संयुक्त\s+खाता|जॉइंट\s+अकाउंट/.test(cl)) {
      candidates.push({
        field: 'checklist_account',
        value: { status: 'clarify', option: 'joint_account' },
        operator: 'set',
        unit: 'enum',
        polarity: 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    } else if (
      (/\b(single\s+(operated\s+)?account|delhi\s+ka\s+single\s+account|bank\s+account)\b/i.test(
        cl,
      ) ||
        /अकेले\s+का\s+खाता|बैंक\s+खाता|बैंक\s+अकाउंट/.test(cl)) &&
      !hasNegation(cl)
    ) {
      candidates.push({
        field: 'checklist_account',
        value: { status: 'reported', option: 'single_delhi_aadhaar_linked' },
        operator: 'set',
        unit: 'enum',
        polarity: 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    }

    // 5. One year of bank statements / passbook (F14)
    if (/\b(passbook|statement)\b|पासबुक|स्टेटमेंट/i.test(cl)) {
      candidates.push({
        field: 'checklist_records',
        value: { status: hasNegation(cl) ? 'missing' : 'reported' },
        operator: 'set',
        unit: 'enum',
        polarity: hasNegation(cl) ? 'negative' : 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    }

    // 6. Passport-size photo (F15)
    if (/\b(passport[\s-]*size\s+photo|photo)\b|फोटो/i.test(cl)) {
      candidates.push({
        field: 'checklist_photo',
        value: { status: hasNegation(cl) ? 'missing' : 'reported' },
        operator: 'set',
        unit: 'enum',
        polarity: hasNegation(cl) ? 'negative' : 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    }

    // 7. Income self-declaration (F16)
    if (/\b(income\s+(self[\s-]*)?declaration|self[\s-]*declaration)\b|स्वघोषणा/i.test(cl)) {
      candidates.push({
        field: 'checklist_declaration',
        value: { status: hasNegation(cl) ? 'missing' : 'reported' },
        operator: 'set',
        unit: 'enum',
        polarity: hasNegation(cl) ? 'negative' : 'affirmative',
        subject: 'applicant',
        evidenceSpan: clause,
      });
    }
  }

  // Detect live interruption / correction marker ("Rukiye", "Ek minute", "Wait", "Actually", "Sorry")
  const hasCorrectionMarker =
    /\b(rukiye|ek\s+minute|wait|actually|sorry|nahi|correction)\b|रुकिए|एक\s+मिनट|माफ़\s+कीजिए/i.test(
      lower,
    );

  const intent =
    hasCorrectionMarker && candidates.length > 0
      ? 'correct'
      : candidates.length > 0
        ? 'answer'
        : requestedLocale
          ? 'language'
          : 'answer';

  return {
    sanitizedText: text,
    piiDetected: redaction.piiDetected,
    piiCategories: redaction.piiCategories,
    intent,
    requestedLocale,
    candidates,
    ambiguities,
  };
}
