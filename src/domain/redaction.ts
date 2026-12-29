export interface RedactionResult {
  /** User-facing safe text preserving punctuation, casing, script, and negations with natural labels */
  visibleText: string;
  /** Intent-preserving representation with typed/redacted placeholders for downstream routing & models */
  intentText: string;
  /** Backward-compatible alias for intentText */
  sanitizedText: string;
  piiDetected: boolean;
  piiCategories: string[];
}

// Convert Devanagari digits to ASCII 1:1 for span-accurate digit detection across scripts
function normalizeDigits1To1(input: string): string {
  return input.replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

const AADHAAR_PATTERN = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const LONG_DIGIT_PATTERN = /\b\d[\d\s-]{7,18}\d\b/g;
const PHONE_PATTERN = /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g;
const PAN_PATTERN = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const IFSC_PATTERN = /\b[A-Z]{4}0[A-Z0-9]{6}\b/gi;
const OTP_CONTEXT_PATTERN =
  /(?:^|[^\p{L}\p{N}])(otp|pin|passcode|code|ओटीपी|पिन|कोड)(?=$|[^\p{L}\p{N}])([^\d]{0,18})(\d{3,8}|\[fictional code\])/giu;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const HOUSE_ADDRESS_PATTERN =
  /\b(house\s*no\.?|h\.?\s*no\.?|flat\s*no\.?|plot\s*no\.?|मकान\s*नंबर|गली\s*नंबर)\s*[A-Z0-9/-]+/gi;

// Non-name predicate adjectives, negations, prepositions, articles, pronouns & document nouns
// across English, Romanized Hindi (Hinglish), and Devanagari Hindi (NAVI-REPAIR.md Section 5.4).
const NON_NAME_PREDICATE_OR_GRAMMAR_TOKENS = new Set<string>([
  // English predicates, negations, articles, prepositions, adverbs & document words
  'a', 'an', 'the', 'not', 'no', 'never', 'neither', 'nor',
  'different', 'differing', 'differs', 'differ', 'missing', 'absent', 'blank', 'empty',
  'wrong', 'incorrect', 'misspelled', 'misspelt', 'spelled', 'spelt', 'spelling',
  'printed', 'written', 'listed', 'shown', 'mentioned', 'recorded', 'entered', 'typed',
  'truncated', 'clipped', 'cut', 'changed', 'updated', 'corrected', 'modified',
  'reversed', 'swapped', 'inverted', 'abbreviated', 'shortened', 'omitted', 'misprinted',
  'smudged', 'garbled', 'corrupted', 'unmatched', 'left', 'half',
  'same', 'similar', 'identical', 'unclear', 'blurred', 'blurry', 'faded', 'illegible',
  'mismatch', 'mismatched', 'correct', 'right', 'okay', 'ok', 'fine', 'valid', 'invalid',
  'slightly', 'completely', 'partially', 'partly', 'totally', 'entirely', 'somewhat',
  'really', 'actually', 'currently', 'barely', 'nearly', 'almost',
  'on', 'in', 'at', 'from', 'for', 'with', 'without', 'to', 'by', 'of', 'as', 'into',
  'and', 'or', 'but', 'because', 'if', 'when', 'while', 'where', 'which', 'that',
  'my', 'our', 'your', 'his', 'her', 'their', 'its', 'this', 'these', 'those',
  'one', 'two', 'three', 'both', 'all', 'each', 'other', 'another', 'here', 'there',
  'also', 'only', 'still', 'already', 'just', 'very', 'too',
  'paper', 'papers', 'document', 'documents', 'card', 'cards', 'form', 'forms',
  'pan', 'aadhaar', 'aadhar', 'passport', 'bill', 'bills', 'certificate', 'marksheet',
  'licence', 'license', 'voter', 'ration', 'bank', 'account', 'father', 'mother', 'spouse',
  // Romanized Hindi / Hinglish predicates, negations, adverbs, postpositions & document words
  'alag', 'galat', 'galt', 'nahi', 'nahin', 'na', 'mat', 'gayab', 'chhuta', 'chhoota',
  'adhura', 'aspasht', 'sahi', 'theek', 'thik', 'barabar', 'ek', 'do', 'dono', 'teen',
  'thoda', 'bilkul', 'poora', 'aadha', 'ulta', 'kata',
  'kaagaz', 'kagaz', 'dastavez', 'par', 'pe', 'mein', 'me', 'se', 'ka', 'ki', 'ke', 'ko',
  'hai', 'hain', 'tha', 'thi', 'the', 'ho', 'hua', 'hui', 'likha', 'likhi', 'chhapa', 'chhapi',
  'darj', 'badla', 'aur', 'lekin', 'parantu', 'magar', 'kyunki', 'mera', 'meri', 'mere',
  // Devanagari Hindi predicates, negations, adverbs, postpositions, copulas & document words
  'अलग', 'अलग-अलग', 'गलत', 'ग़लत', 'नहीं', 'नही', 'ना', 'मत', 'गायब', 'छूटा', 'छूटी',
  'अधूरा', 'अधूरी', 'अस्पष्ट', 'सही', 'ठीक', 'समान', 'बराबर', 'एक', 'दो', 'दोनों',
  'थोड़ा', 'थोड़ी', 'बिल्कुल', 'पूरा', 'पूरी', 'आधा', 'आधी', 'उल्टा', 'कटा', 'कटी',
  'कागज़', 'कागज़ों', 'कागज', 'दस्तावेज़', 'दस्तावेज़ों', 'कार्ड', 'पैन', 'आधार', 'पासपोर्ट',
  'बिल', 'प्रमाणपत्र', 'मार्कशीट', 'फॉर्म', 'फ़ॉर्म', 'खाता',
  'पर', 'पे', 'में', 'से', 'का', 'की', 'के', 'को', 'ने', 'तक', 'साथ', 'बिना',
  'है', 'हैं', 'था', 'थी', 'थे', 'हो', 'हुआ', 'हुई', 'लिखा', 'लिखी', 'छपा', 'छपी',
  'दर्ज', 'बदला', 'बदली', 'और', 'लेकिन', 'परंतु', 'मगर', 'क्योंकि', 'मेरा', 'मेरी', 'मेरे',
]);

const CLAUSE_STOP_TOKENS = new Set<string>([
  'but', 'and', 'or', 'because', 'while', 'where', 'which', 'though', 'however',
  'on', 'in', 'at', 'from', 'for', 'with', 'without',
  'aur', 'lekin', 'magar', 'kyunki', 'hai', 'hain', 'tha', 'thi',
  'है', 'हैं', 'था', 'थी', 'लेकिन', 'मगर', 'पर', 'और', 'क्योंकि', 'जबकि',
]);

function maskSpan(str: string, start: number, end: number, token: string): string {
  return str.slice(0, start) + token + str.slice(end);
}

/**
 * Finds likely personal-name spans immediately following explicit identity-disclosure prefixes
 * ("My name is ...", "I am called ...", "mera naam ...", "मेरा नाम ..."), stopping at clause
 * boundaries and rejecting predicate descriptions ("My name is different...", "मेरा नाम अलग है").
 */
function findVolunteeredNameSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const prefixRegex =
    /(?:^|[^\p{L}\p{N}])(my\s+(?:(?:father|mother|husband|wife|spouse)['’]?s\s+)?name\s+is|i\s+am\s+called|mera\s+naam(?:\s+hai)?|(?:मेरा|मेरे\s+(?:पिता|पापा|पति|माता)\s+का)\s+नाम)(\s+)/giu;

  for (const match of text.matchAll(prefixRegex)) {
    const fullMatch = match[0];
    const leadCharLen = fullMatch.length - (match[1]!.length + match[2]!.length);
    const candidateStart = (match.index ?? 0) + leadCharLen + match[1]!.length + match[2]!.length;
    const remainder = text.slice(candidateStart);

    // Cut at the first punctuation/clause delimiter
    const clauseCut = remainder.search(/[,.;:?!।/\\()[\]{}"“”'—–\n\r]/u);
    const clauseSlice = clauseCut >= 0 ? remainder.slice(0, clauseCut) : remainder;

    // Tokenize whitespace-separated words with exact character offsets
    const wordMatches = [...clauseSlice.matchAll(/\S+/gu)];
    if (wordMatches.length === 0) continue;

    const acceptedWords: Array<{ word: string; startOffset: number; endOffset: number }> = [];
    let rejectedAsPredicate = false;

    for (let idx = 0; idx < wordMatches.length && acceptedWords.length < 4; idx++) {
      const wm = wordMatches[idx]!;
      const rawWord = wm[0];
      const cleanLower = rawWord.replace(/^[.'’-]+|[.'’-]+$/gu, '').toLowerCase();

      if (!cleanLower) break;

      // Stop before trailing copula/conjunction once at least 1 valid name token was collected
      if (acceptedWords.length > 0 && CLAUSE_STOP_TOKENS.has(cleanLower)) {
        break;
      }

      // If any token inside the immediate predicate phrase (before a clause stop token) is a
      // predicate adjective, negation, article, preposition, or document noun, this sentence
      // describes a name-field condition (e.g. "My name is slightly different") rather than disclosing a name.
      if (NON_NAME_PREDICATE_OR_GRAMMAR_TOKENS.has(cleanLower)) {
        rejectedAsPredicate = true;
        break;
      }

      // Name tokens must consist of Unicode letters/combining marks (and optional initials/hyphens), never digits
      if (!/^[\p{L}\p{M}][\p{L}\p{M}.'-]*$/u.test(rawWord) || /\p{N}/u.test(rawWord)) {
        if (acceptedWords.length === 0) {
          rejectedAsPredicate = true;
        }
        break;
      }

      acceptedWords.push({
        word: rawWord,
        startOffset: wm.index ?? 0,
        endOffset: (wm.index ?? 0) + rawWord.length,
      });
    }

    if (!rejectedAsPredicate && acceptedWords.length > 0) {
      const first = acceptedWords[0]!;
      const last = acceptedWords[acceptedWords.length - 1]!;
      spans.push({
        start: candidateStart + first.startOffset,
        end: candidateStart + last.endOffset,
      });
    }
  }

  return spans;
}

export function screenAndRedactTranscript(rawInput: string): RedactionResult {
  const trimmed = rawInput.trim().slice(0, 1000);
  if (!trimmed) {
    return {
      visibleText: '',
      intentText: '',
      sanitizedText: '',
      piiDetected: false,
      piiCategories: [],
    };
  }

  const categories = new Set<string>();
  let visible = trimmed;
  let intent = trimmed;

  // 1. OTP / PIN codes in both ASCII and Devanagari scripts (e.g. "OTP 123456" & "ओटीपी १२३४५६")
  const applyOtpMask = (source: string, label: string): string => {
    const ascii = normalizeDigits1To1(source);
    const matches = [...ascii.matchAll(OTP_CONTEXT_PATTERN)];
    if (matches.length === 0) return source;
    categories.add('otp_or_pin');
    let out = source;
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]!;
      const fullStart = m.index ?? 0;
      const codeLen = m[3]!.length;
      const codeEnd = fullStart + m[0].length;
      const codeStart = codeEnd - codeLen;
      out = maskSpan(out, codeStart, codeEnd, label);
    }
    return out;
  };

  visible = applyOtpMask(visible, '[Code hidden]');
  intent = applyOtpMask(intent, '[REDACTED]');

  if (/\[fictional code\]/i.test(intent)) {
    categories.add('otp_or_pin');
    visible = visible.replace(/\[fictional code\]/gi, '[Code hidden]');
    intent = intent.replace(/\[fictional code\]/gi, '[REDACTED]');
  }

  // 2. Digit-sequence checks supporting both ASCII and Devanagari digits
  const replaceDigitsDual = (
    regex: RegExp,
    category: string,
    visibleToken: string,
    intentToken: string,
  ) => {
    const applyOne = (src: string, tok: string): string => {
      const asciiView = normalizeDigits1To1(src);
      const matches = [...asciiView.matchAll(regex)];
      if (matches.length === 0) return src;
      categories.add(category);
      let res = src;
      for (let i = matches.length - 1; i >= 0; i--) {
        const m = matches[i]!;
        if (m.index !== undefined) {
          res = maskSpan(res, m.index, m.index + m[0].length, tok);
        }
      }
      return res;
    };
    visible = applyOne(visible, visibleToken);
    intent = applyOne(intent, intentToken);
  };

  replaceDigitsDual(AADHAAR_PATTERN, 'id_number', '[Number hidden]', '[REDACTED]');
  replaceDigitsDual(PHONE_PATTERN, 'phone_number', '[Phone hidden]', '[REDACTED]');
  replaceDigitsDual(LONG_DIGIT_PATTERN, 'account_or_id_number', '[Number hidden]', '[REDACTED]');

  const partialIdPattern =
    /\b(aadhaar|aadhar|account|khata|खाता|आधार)\s*(number|no\.?|नंबर|संख्या)?\s*[:=-]?\s*(\d[\d\s-]{3,})/gi;
  const applyPartialId = (src: string, tok: string): string => {
    const asciiView = normalizeDigits1To1(src);
    const matches = [...asciiView.matchAll(partialIdPattern)];
    if (matches.length === 0) return src;
    categories.add('id_number');
    let res = src;
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]!;
      const digitsPart = m[3]!;
      const fullEnd = (m.index ?? 0) + m[0].length;
      const digitsStart = fullEnd - digitsPart.length;
      res = maskSpan(res, digitsStart, fullEnd, tok);
    }
    return res;
  };
  visible = applyPartialId(visible, '[Number hidden]');
  intent = applyPartialId(intent, '[REDACTED]');

  // 3. Alphanumeric government/bank codes & emails
  if (PAN_PATTERN.test(intent)) {
    categories.add('pan_number');
    visible = visible.replace(PAN_PATTERN, '[PAN hidden]');
    intent = intent.replace(PAN_PATTERN, '[REDACTED]');
  }
  if (IFSC_PATTERN.test(intent)) {
    categories.add('ifsc_code');
    visible = visible.replace(IFSC_PATTERN, '[IFSC hidden]');
    intent = intent.replace(IFSC_PATTERN, '[REDACTED]');
  }
  if (EMAIL_PATTERN.test(intent)) {
    categories.add('email');
    visible = visible.replace(EMAIL_PATTERN, '[Email hidden]');
    intent = intent.replace(EMAIL_PATTERN, '[REDACTED]');
  }

  // 4. Street / house address specifics
  if (HOUSE_ADDRESS_PATTERN.test(intent)) {
    categories.add('street_address');
    visible = visible.replace(HOUSE_ADDRESS_PATTERN, '[Address hidden]');
    intent = intent.replace(HOUSE_ADDRESS_PATTERN, '[REDACTED ADDRESS]');
  }

  // 5. Volunteered personal name disclosures (preserving harmless descriptions like "My name is different on two papers.")
  const visibleNameSpans = findVolunteeredNameSpans(visible);
  const intentNameSpans = findVolunteeredNameSpans(intent);
  if (intentNameSpans.length > 0) {
    categories.add('personal_name');
    for (let i = visibleNameSpans.length - 1; i >= 0; i--) {
      const sp = visibleNameSpans[i]!;
      visible = maskSpan(visible, sp.start, sp.end, '[Name hidden]');
    }
    for (let i = intentNameSpans.length - 1; i >= 0; i--) {
      const sp = intentNameSpans[i]!;
      intent = maskSpan(intent, sp.start, sp.end, '[REDACTED]');
    }
  }

  const normalizedIntent = intent.replace(/\s+/g, ' ').trim();
  const normalizedVisible = visible.replace(/\s+/g, ' ').trim();

  return {
    visibleText: normalizedVisible,
    intentText: normalizedIntent,
    sanitizedText: normalizedIntent,
    piiDetected: categories.size > 0,
    piiCategories: [...categories],
  };
}
