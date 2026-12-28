import { screenAndRedactTranscript } from '@/domain/redaction';

export interface ReviewedAuthorityEntry {
  authorityId: string;
  country: 'IN' | 'SYNTHETIC';
  jurisdiction: string;
  departmentEn: string;
  departmentHi: string;
  allowedOrigins: string[];
  permittedPathPrefixes: string[];
  supportedMimeTypes: ('text/html' | 'application/pdf' | 'text/plain')[];
  freshnessPolicy: 'stable_instructions' | 'volatile_advisory';
  revalidationSeconds: number;
  connector: 'https_registry' | 'mock_synthetic_only';
  lastReviewed: string;
}

export const REVIEWED_AUTHORITIES: readonly ReviewedAuthorityEntry[] = [
  {
    authorityId: 'gnctd-wcd',
    country: 'IN',
    jurisdiction: 'Delhi',
    departmentEn: 'Department of Women and Child Development, GNCTD',
    departmentHi: 'महिला एवं बाल विकास विभाग, दिल्ली सरकार',
    allowedOrigins: ['https://wcd.delhi.gov.in', 'https://edistrict.delhigovt.nic.in'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'stable_instructions',
    revalidationSeconds: 86_400,
    connector: 'https_registry',
    lastReviewed: '2026-12-28',
  },
  {
    authorityId: 'goi-mea-passport',
    country: 'IN',
    jurisdiction: 'India',
    departmentEn: 'Ministry of External Affairs (CPV Division) · Passport Seva',
    departmentHi: 'विदेश मंत्रालय (CPV प्रभाग) · पासपोर्ट सेवा',
    allowedOrigins: [
      'https://www.passportindia.gov.in',
      'https://passportindia.gov.in',
      'https://www.mea.gov.in',
    ],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'stable_instructions',
    revalidationSeconds: 86_400,
    connector: 'https_registry',
    lastReviewed: '2026-12-28',
  },
  {
    authorityId: 'goi-itd-pan',
    country: 'IN',
    jurisdiction: 'India',
    departmentEn: 'Income Tax Department, Government of India',
    departmentHi: 'आयकर विभाग, भारत सरकार',
    allowedOrigins: ['https://www.incometax.gov.in', 'https://incometaxindia.gov.in'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'stable_instructions',
    revalidationSeconds: 86_400,
    connector: 'https_registry',
    lastReviewed: '2026-12-28',
  },
  {
    authorityId: 'in-municipal-trade-cited',
    country: 'IN',
    jurisdiction: 'Municipal / State Urban Local Body',
    departmentEn: 'Municipal Corporation Licensing Department',
    departmentHi: 'नगर निगम लाइसेंसिंग विभाग',
    allowedOrigins: ['https://mcdonline.nic.in'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'volatile_advisory',
    revalidationSeconds: 14_400,
    connector: 'https_registry',
    lastReviewed: '2026-12-28',
  },
  {
    authorityId: 'synthetic-river-library',
    country: 'SYNTHETIC',
    jurisdiction: 'River District (Practice Example)',
    departmentEn: 'River Public Library Board (Fictional Practice Service)',
    departmentHi: 'रिवर पब्लिक लाइब्रेरी बोर्ड (काल्पनिक अभ्यास सेवा)',
    allowedOrigins: ['https://river-library.invalid'],
    permittedPathPrefixes: ['/guides/', '/bulletins/', '/notices/'],
    supportedMimeTypes: ['text/html', 'text/plain'],
    freshnessPolicy: 'volatile_advisory',
    revalidationSeconds: 3_600,
    connector: 'mock_synthetic_only',
    lastReviewed: '2026-12-28',
  },
];

export class AuthoritySecurityError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'AuthoritySecurityError';
    this.code = code;
  }
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fc00:/i,
  /^\[?fe80:/i,
  /\.local$/i,
  /\.internal$/i,
];

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  return PRIVATE_HOST_PATTERNS.some((rx) => rx.test(clean));
}

export interface ValidatedAuthorityTarget {
  authority: ReviewedAuthorityEntry;
  canonicalUrl: string;
}

/**
 * Validates a candidate source URL against the reviewed authority registry (Section 5.2 step 4 & R08).
 * Arbitrary user-supplied URLs, unofficial blogs, HTTP URLs, private network targets,
 * credentials-in-URL, and .invalid URLs on public network connectors are rejected.
 */
export function validateOfficialSourceUrl(
  rawUrl: string,
  options?: { allowSyntheticMock?: boolean; authorities?: readonly ReviewedAuthorityEntry[] },
): ValidatedAuthorityTarget {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AuthoritySecurityError('INVALID_SOURCE_URL', 'Source URL is malformed.');
  }

  if (parsed.protocol !== 'https:') {
    throw new AuthoritySecurityError(
      'HTTPS_REQUIRED',
      `Official source URL must use HTTPS (got ${parsed.protocol}).`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new AuthoritySecurityError(
      'URL_CREDENTIALS_FORBIDDEN',
      'Credentials inside official source URLs are forbidden.',
    );
  }

  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new AuthoritySecurityError(
      'PRIVATE_NETWORK_TARGET_FORBIDDEN',
      `Private or loopback target "${parsed.hostname}" is forbidden in public knowledge ingestion.`,
    );
  }

  const isReservedInvalid = parsed.hostname.toLowerCase().endsWith('.invalid');
  if (isReservedInvalid && !options?.allowSyntheticMock) {
    throw new AuthoritySecurityError(
      'RESERVED_INVALID_HOST_ON_PUBLIC_CONNECTOR',
      `Reserved .invalid host "${parsed.hostname}" must never be resolved on the public network.`,
    );
  }

  const registry = options?.authorities ?? REVIEWED_AUTHORITIES;
  const origin = parsed.origin.toLowerCase();
  const matchedAuthority = registry.find((auth) =>
    auth.allowedOrigins.some((o) => o.toLowerCase() === origin),
  );

  if (!matchedAuthority) {
    throw new AuthoritySecurityError(
      'UNREVIEWED_SOURCE_ORIGIN',
      `Origin "${origin}" is not in the reviewed issuing-authority registry. Unofficial blogs and user URLs cannot become authority.`,
    );
  }

  if (matchedAuthority.connector === 'mock_synthetic_only' && !options?.allowSyntheticMock) {
    throw new AuthoritySecurityError(
      'SYNTHETIC_AUTHORITY_FORBIDDEN',
      `Synthetic authority "${matchedAuthority.authorityId}" is disabled in non-simulation mode.`,
    );
  }

  const pathAllowed = matchedAuthority.permittedPathPrefixes.some((prefix) =>
    parsed.pathname.startsWith(prefix),
  );
  if (!pathAllowed) {
    throw new AuthoritySecurityError(
      'UNPERMITTED_AUTHORITY_PATH',
      `Path "${parsed.pathname}" is outside permitted paths for authority "${matchedAuthority.authorityId}".`,
    );
  }

  parsed.hash = '';
  return {
    authority: matchedAuthority,
    canonicalUrl: parsed.toString(),
  };
}

// Common relative/personal tokens and Hindi/English conversational filler stripped before any public search query
const PERSONAL_CONVERSATIONAL_STOPWORDS = new Set([
  'my',
  'mine',
  'me',
  'i',
  'am',
  'im',
  'we',
  'our',
  'mother',
  "mother's",
  'mothers',
  'father',
  "father's",
  'fathers',
  'husband',
  "husband's",
  'wife',
  'sister',
  "sister's",
  'brother',
  'daughter',
  'son',
  'uncle',
  'aunt',
  'naam',
  'name',
  'named',
  'mera',
  'meri',
  'mere',
  'pitaji',
  'mataji',
  'mummy',
  'papa',
  'pati',
  'beti',
  'beta',
  'behen',
  'bhai',
  'please',
  'can',
  'bring',
  'it',
  'have',
  'has',
  'is',
  'are',
  'the',
  'a',
  'an',
  'for',
  'in',
  'on',
  'at',
  'to',
  'of',
]);

const CIVIC_QUERY_WHITELIST_MAP: ReadonlyArray<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b(passport|पासपोर्ट|psk)\b/i, canonical: 'passport' },
  { pattern: /\b(fresh|new|नया|नई)\b/i, canonical: 'new' },
  { pattern: /\b(adult|वयस्क)\b/i, canonical: 'adult' },
  { pattern: /\b(minor|child|नाबालिग|बच्चे)\b/i, canonical: 'minor' },
  { pattern: /\b(renewal|renew|reissue|re-issue|नवीनीकरण|रिन्यू)\b/i, canonical: 'renewal' },
  { pattern: /\b(pan|पैन)\b/i, canonical: 'pan' },
  { pattern: /\b(correction|change|spelling|सुधार|बदलाव|स्पेलिंग)\b/i, canonical: 'correction' },
  { pattern: /\b(river\s+library|library|लाइब्रेरी)\b/i, canonical: 'library membership' },
  { pattern: /\b(trade\s+licen[cs]e|ट्रेड\s+लाइसेंस|दुकान\s+लाइसेंस)\b/i, canonical: 'municipal trade licence' },
  { pattern: /\b(widow\s+pension|vidhwa\s+pension|विधवा\s+पेंशन)\b/i, canonical: 'delhi widow pension' },
  {
    pattern: /\b(mother'?s|father'?s|sister'?s|parent'?s|household|family|माता|पिता|मम्मी|पापा|घर|परिवार)\b/i,
    canonical: 'household',
  },
  {
    pattern: /\b(bill|electricity|water|utility|बिजली|पानी|बिल)\b/i,
    canonical: 'utility bill',
  },
  { pattern: /\b(lease|rent|किरायानामा|रेंट|लीज़)\b/i, canonical: 'lease rent agreement' },
  { pattern: /\b(note|signed|declaration|हस्ताक्षरित|नोट|घोषणा)\b/i, canonical: 'signed residence note' },
  {
    pattern: /\b(school|marksheet|matriculation|completion|certificate|स्कूल|मार्कशीट|सर्टिफिकेट|प्रमाणपत्र)\b/i,
    canonical: 'school certificate marksheet',
  },
  { pattern: /\b(attendance|उपस्थिति)\b/i, canonical: 'attendance note' },
  { pattern: /\b(identity|id|पहचान)\b/i, canonical: 'identity proof' },
  { pattern: /\b(address|residence|पता|निवास)\b/i, canonical: 'address proof' },
  { pattern: /\b(dob|birth|age|जन्मतिथि|जन्म|उम्र|आयु)\b/i, canonical: 'date of birth proof' },
  { pattern: /\b(fee|cost|charge|express|शुल्क|फीस)\b/i, canonical: 'official fee schedule' },
  { pattern: /\b(marriage|married|शादी|विवाह)\b/i, canonical: 'marriage name change' },
];

/**
 * Builds a short, privacy-safe public retrieval query containing ZERO applicant identifiers,
 * private transcripts, phone/Aadhaar/PAN numbers, addresses, or relative names (Section 5.2 step 3 & R01).
 */
export function buildPublicRetrievalQuery(params: {
  rawQuestion: string;
  serviceTitleEn?: string;
  variant?: string;
}): { publicQuery: string; normalizedIntentKey: string } {
  const redacted = screenAndRedactTranscript(params.rawQuestion).sanitizedText;
  const terms = new Set<string>();

  if (params.serviceTitleEn) {
    terms.add(params.serviceTitleEn.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').trim());
  }
  if (params.variant) {
    terms.add(params.variant.toLowerCase().replace(/_/g, ' '));
  }

  for (const entry of CIVIC_QUERY_WHITELIST_MAP) {
    if (entry.pattern.test(redacted)) {
      terms.add(entry.canonical);
    }
  }

  // Extract only non-identifying civic keywords (never capitalized proper names or raw numbers >= 4 digits)
  if (terms.size === 0) {
    const safeWords = redacted
      .toLowerCase()
      .replace(/\[redacted[^\]]*\]/gi, ' ')
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((w: string) => w.length >= 3 && !PERSONAL_CONVERSATIONAL_STOPWORDS.has(w))
      .slice(0, 6);
    for (const w of safeWords) {
      terms.add(w);
    }
  }

  const ordered = [...terms].filter(Boolean);
  const publicQuery = ordered.join(' ').replace(/\s+/g, ' ').trim() || 'official document requirements';
  const normalizedIntentKey = ordered
    .map((t) => t.replace(/\s+/g, '_'))
    .sort()
    .join('|');

  return {
    publicQuery,
    normalizedIntentKey: normalizedIntentKey || 'general_requirements',
  };
}
