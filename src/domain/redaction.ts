export interface RedactionResult {
  sanitizedText: string;
  piiDetected: boolean;
  piiCategories: string[];
}

// Convert Devanagari digits to ASCII temporarily for pattern positions, keeping length 1:1!
function normalizeDigits1To1(input: string): string {
  return input.replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

// Aadhaar (12 digits with optional spaces/dashes), PAN, IFSC, long account/card numbers (9-18 digits),
// 10-digit Indian phone numbers, OTPs (4-8 digits near OTP/code/pin keywords), email addresses
const AADHAAR_PATTERN = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const LONG_DIGIT_PATTERN = /\b\d[\d\s-]{7,18}\d\b/g;
const PHONE_PATTERN = /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g;
const PAN_PATTERN = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const IFSC_PATTERN = /\b[A-Z]{4}0[A-Z0-9]{6}\b/gi;
const OTP_CONTEXT_PATTERN =
  /\b(otp|pin|passcode|code|ओटीपी|पिन|कोड)\b([^\d]{0,18})(\d{3,8}|\[fictional code\])/gi;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

const VOLUNTEERED_NAME_PATTERNS: RegExp[] = [
  /\b(my name is|i am called|mera naam)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/gi,
  /(मेरा नाम)\s+([^\s,।.]+(?:\s+[^\s,।.]+){0,1})\s*(है)?/g,
];

const HOUSE_ADDRESS_PATTERN =
  /\b(house\s*no\.?|h\.?\s*no\.?|flat\s*no\.?|plot\s*no\.?|मकान\s*नंबर|गली\s*नंबर)\s*[A-Z0-9/-]+/gi;

function maskSpan(str: string, start: number, end: number, token: string): string {
  return str.slice(0, start) + token + str.slice(end);
}

export function screenAndRedactTranscript(rawInput: string): RedactionResult {
  const trimmed = rawInput.trim().slice(0, 1000);
  if (!trimmed) {
    return { sanitizedText: '', piiDetected: false, piiCategories: [] };
  }

  const categories = new Set<string>();
  let working = trimmed;

  // 1. OTP / PIN codes in context (including fictional placeholder tokens)
  working = working.replace(OTP_CONTEXT_PATTERN, (_full, kw, sep) => {
    categories.add('otp_or_pin');
    return `${kw}${sep}[REDACTED]`;
  });

  if (/\[fictional code\]/i.test(working)) {
    categories.add('otp_or_pin');
    working = working.replace(/\[fictional code\]/gi, '[REDACTED]');
  }

  // 2. Digit-sequence checks supporting both ASCII and Devanagari digits
  const replaceWithNormalizedPattern = (
    text: string,
    regex: RegExp,
    category: string,
  ): string => {
    const asciiView = normalizeDigits1To1(text);
    const matches = [...asciiView.matchAll(regex)];
    if (matches.length === 0) return text;
    categories.add(category);
    let result = text;
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]!;
      if (m.index !== undefined) {
        result = maskSpan(result, m.index, m.index + m[0].length, '[REDACTED]');
      }
    }
    return result;
  };

  working = replaceWithNormalizedPattern(working, AADHAAR_PATTERN, 'id_number');
  working = replaceWithNormalizedPattern(working, PHONE_PATTERN, 'phone_number');
  working = replaceWithNormalizedPattern(working, LONG_DIGIT_PATTERN, 'account_or_id_number');

  // Also catch explicit Aadhaar/account number attempts with 4+ digits (e.g., interrupted "Mera Aadhaar number 4829...")
  const partialIdPattern =
    /\b(aadhaar|aadhar|account|khata|खाता|आधार)\s*(number|no\.?|नंबर|संख्या)?\s*[:=-]?\s*(\d[\d\s-]{3,})/gi;
  working = replaceWithNormalizedPattern(working, partialIdPattern, 'id_number');

  if (/\b(mera|my)\s+(aadhaar|aadhar)\s+(number|no\.?)/i.test(working) || /मेरा आधार नंबर/.test(working)) {
    categories.add('id_number');
  }

  // 3. Alphanumeric government/bank codes & emails
  if (PAN_PATTERN.test(working)) {
    categories.add('pan_number');
    working = working.replace(PAN_PATTERN, '[REDACTED]');
  }
  if (IFSC_PATTERN.test(working)) {
    categories.add('ifsc_code');
    working = working.replace(IFSC_PATTERN, '[REDACTED]');
  }
  if (EMAIL_PATTERN.test(working)) {
    categories.add('email');
    working = working.replace(EMAIL_PATTERN, '[REDACTED]');
  }

  // 4. House/flat address specifics
  if (HOUSE_ADDRESS_PATTERN.test(working)) {
    categories.add('street_address');
    working = working.replace(HOUSE_ADDRESS_PATTERN, '[REDACTED ADDRESS]');
  }

  // 5. Volunteered personal names
  for (const pat of VOLUNTEERED_NAME_PATTERNS) {
    if (pat.test(working)) {
      categories.add('personal_name');
      working = working.replace(pat, (_m, prefix) => `${prefix} [REDACTED]`);
    }
  }

  return {
    sanitizedText: working.replace(/\s+/g, ' ').trim(),
    piiDetected: categories.size > 0,
    piiCategories: [...categories],
  };
}
