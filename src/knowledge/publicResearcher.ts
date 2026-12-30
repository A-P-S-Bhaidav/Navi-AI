import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import { screenAndRedactTranscript } from '@/domain/redaction';
import { getGlobalProviderSpy } from '@/providers/spy';
import {
  AuthoritySecurityError,
  isPrivateOrLoopbackHost,
  REVIEWED_AUTHORITIES,
  type ReviewedAuthorityEntry,
} from './authorityRegistry';
import {
  computeContentSha256,
  detectUntrustedSourceInjection,
  estimateTokenCount,
  parseHtmlWithProvenance,
  type IndexedChunk,
  type ParsedSourceSection,
} from './chunkerAndParser';
import {
  computeLocalMultilingualVector,
  DEFAULT_LOCAL_EMBEDDING_MODEL,
  DEFAULT_LOCAL_EMBEDDING_VERSION,
} from './hybridRetriever';

export interface PublicRetrievalPlan {
  country: string;
  jurisdiction: string | null;
  institution: string | null;
  procedureKey: string;
  procedureLabelEn: string;
  procedureLabelHi: string;
  variant: string | null;
  questionType: 'documents' | 'fee' | 'deadline' | 'eligibility' | 'process';
  sanitizedSearchTerms: string[];
  missingCoordinate:
    | null
    | {
        key: 'institution' | 'jurisdiction_and_delay' | 'employer_policy' | 'passport_variant';
        questionEn: string;
        questionHi: string;
      };
}

export interface DurablePublicDocumentRecord {
  authorityId: string;
  authorityNameEn: string;
  authorityNameHi: string;
  canonicalUrl: string;
  procedureKey: string;
  policyScope: 'general' | 'simulation';
  contentSha256: string;
  etag: string | null;
  lastModified: string | null;
  fetchedAtMs: number;
  checkedDate: string;
  revalidationSeconds: number;
  withdrawnAtMs: number | null;
  chunks: Array<{
    chunk: IndexedChunk;
    vector: number[];
    embeddingModel: string;
    embeddingVersion: string;
  }>;
}

interface DurableIndexPayload {
  schemaVersion: 1;
  updatedAtIso: string;
  documents: Record<string, DurablePublicDocumentRecord>;
}

export interface PublicDiscoveryCandidate {
  procedureKey: string;
  authority: ReviewedAuthorityEntry;
  urls: string[];
}

export const EXTENDED_PUBLIC_AUTHORITIES: readonly ReviewedAuthorityEntry[] = [
  ...REVIEWED_AUTHORITIES,
  {
    authorityId: 'goi-dopt-rti',
    country: 'IN',
    jurisdiction: 'India (Central Public Authorities)',
    departmentEn: 'Department of Personnel & Training (DoPT) · RTI Online',
    departmentHi: 'कार्मिक और प्रशिक्षण विभाग (DoPT) · आरटीआई ऑनलाइन',
    allowedOrigins: ['https://rtionline.gov.in', 'https://www.rtionline.gov.in'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'stable_instructions',
    revalidationSeconds: 43_200,
    connector: 'https_registry',
    lastReviewed: '2026-12-29',
  },
  {
    authorityId: 'uk-hmpo-govuk',
    country: 'IN', // Schema typed IN | SYNTHETIC in legacy; public international government reference in general mode
    jurisdiction: 'United Kingdom',
    departmentEn: 'HM Passport Office · GOV.UK',
    departmentHi: 'एचएम पासपोर्ट कार्यालय · GOV.UK',
    allowedOrigins: ['https://www.gov.uk'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'volatile_advisory',
    revalidationSeconds: 21_600,
    connector: 'https_registry',
    lastReviewed: '2026-12-29',
  },
  {
    authorityId: 'goi-crs-birth-death',
    country: 'IN',
    jurisdiction: 'India (Civil Registration System & Municipal Registrars)',
    departmentEn: 'Office of the Registrar General & Census Commissioner (CRS) / Municipal Registrar',
    departmentHi: 'भारत के महारजिस्ट्रार (CRS) एवं नगर निकाय जन्म-मृत्यु रजिस्ट्रार',
    allowedOrigins: ['https://crsorgi.gov.in', 'https://dc.crsorgi.gov.in', 'https://www.pmc.gov.in'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'stable_instructions',
    revalidationSeconds: 43_200,
    connector: 'https_registry',
    lastReviewed: '2026-12-29',
  },
  {
    authorityId: 'goi-morth-parivahan',
    country: 'IN',
    jurisdiction: 'India / State Transport Departments',
    departmentEn: 'Ministry of Road Transport & Highways · Parivahan Sewa',
    departmentHi: 'सड़क परिवहन और राजमार्ग मंत्रालय · परिवहन सेवा',
    allowedOrigins: ['https://parivahan.gov.in', 'https://sarathi.parivahan.gov.in', 'https://transport.karnataka.gov.in'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'volatile_advisory',
    revalidationSeconds: 21_600,
    connector: 'https_registry',
    lastReviewed: '2026-12-29',
  },
  {
    authorityId: 'goi-itd-pan-services',
    country: 'IN',
    jurisdiction: 'India (Income Tax Department)',
    departmentEn: 'Income Tax Department & UTIITSL PAN Services',
    departmentHi: 'आयकर विभाग एवं UTIITSL पैन सेवाएँ',
    allowedOrigins: ['https://www.incometax.gov.in', 'https://www.pan.utiitsl.com'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'stable_instructions',
    revalidationSeconds: 43_200,
    connector: 'https_registry',
    lastReviewed: '2026-12-30',
  },
  {
    authorityId: 'goi-uidai-aadhaar',
    country: 'IN',
    jurisdiction: 'India (UIDAI)',
    departmentEn: 'Unique Identification Authority of India (UIDAI)',
    departmentHi: 'भारतीय विशिष्ट पहचान प्राधिकरण (UIDAI)',
    allowedOrigins: ['https://uidai.gov.in', 'https://myaadhaar.uidai.gov.in'],
    permittedPathPrefixes: ['/'],
    supportedMimeTypes: ['text/html', 'application/pdf'],
    freshnessPolicy: 'volatile_advisory',
    revalidationSeconds: 21_600,
    connector: 'https_registry',
    lastReviewed: '2026-12-30',
  },
];

// Official seed discovery catalog for known public procedures without hardcoded answers
const PUBLIC_DISCOVERY_SEEDS: ReadonlyArray<{
  procedureKey: string;
  match: RegExp;
  authorityId: string;
  urls: string[];
}> = [
  {
    procedureKey: 'uk_renew_driving_licence',
    match: /\b(uk\s+driving\s+licen[cs]e|british\s+driving\s+licen[cs]e|dvla.*renew|gov\.uk.*driving\s+licen[cs]e)\b/iu,
    authorityId: 'uk-hmpo-govuk',
    urls: ['https://www.gov.uk/renew-driving-licence'],
  },
  {
    procedureKey: 'rti_online_application',
    match: /(?<![\p{L}\p{N}\p{M}])(rti|right\s+to\s+information|आरटीआई|सूचना\s+का\s+अधिकार)(?![\p{L}\p{N}\p{M}])/iu,
    authorityId: 'goi-dopt-rti',
    urls: ['https://rtionline.gov.in/guidelines.php?request'],
  },
  {
    procedureKey: 'uk_first_adult_passport',
    match: /\b(uk\s+passport|british\s+passport|gov\.uk.*passport|first\s+adult\s+british\s+passport)\b/iu,
    authorityId: 'uk-hmpo-govuk',
    urls: [
      'https://www.gov.uk/apply-first-adult-passport',
      'https://www.gov.uk/apply-first-adult-passport/what-documents-you-need-to-apply',
    ],
  },
  {
    procedureKey: 'passport_reissue_india',
    match: /(?<![\p{L}\p{N}\p{M}])(passport.*(?:reissue|re-issue|renew|expired|lost|damaged)|(?:reissue|re-issue|renew).*passport|पासपोर्ट.*(?:री-इश्यू|रिन्यू|नवीनीकरण))(?![\p{L}\p{N}\p{M}])/iu,
    authorityId: 'goi-mea-passport',
    urls: ['https://www.passportindia.gov.in/AppOnlineProject/pdf/ApplicationformInstructionBooklet-V3.0.pdf'],
  },
  {
    procedureKey: 'birth_registration_india',
    match: /(?<![\p{L}\p{N}\p{M}])(register\s+a?\s*birth|birth\s+registration|birth\s+certificate\s+registration|जन्म\s+पंजीकरण|जन्म\s+प्रमाणपत्र\s+पंजीकरण)(?![\p{L}\p{N}\p{M}])/iu,
    authorityId: 'goi-crs-birth-death',
    urls: ['https://dc.crsorgi.gov.in/crs/'],
  },
  {
    procedureKey: 'driving_licence_renewal',
    match: /(?<![\p{L}\p{N}\p{M}])(driving\s+licen[cs]e|dl\s+renewal|renew.*licen[cs]e|ड्राइविंग\s+लाइसेंस)(?![\p{L}\p{N}\p{M}])/iu,
    authorityId: 'goi-morth-parivahan',
    urls: ['https://parivahan.gov.in/parivahan//en/content/driving-licence-0'],
  },
  {
    procedureKey: 'new_pan_india',
    match: /\b(?:apply\s+for\s+a?\s*new\s+pan|new\s+pan\s+card|first(?:-|\s+)time\s+pan|form\s*49a|instant\s+e-?pan)\b|नया\s+पैन/iu,
    authorityId: 'goi-itd-pan-services',
    urls: ['https://www.incometax.gov.in/iec/foportal/'],
  },
  {
    procedureKey: 'pan_aadhaar_link_india',
    match: /\b(?:link(?:ing)?\s+pan\s+(?:and|with|to)\s+aadhaar|link(?:ing)?\s+aadhaar\s+(?:and|with|to)\s+pan|pan[- ]aadhaar\s+link)\b|पैन.*आधार.*लिंक/iu,
    authorityId: 'goi-itd-pan-services',
    urls: ['https://www.incometax.gov.in/iec/foportal/'],
  },
  {
    procedureKey: 'aadhaar_address_update_india',
    match: /\b(?:update\s+(?:my\s+)?aadhaar\s+address|change\s+address\s+(?:in|on)\s+aadhaar|aadhaar\s+address\s+(?:update|change))\b|आधार.*पता.*(?:अपडेट|बदल)/iu,
    authorityId: 'goi-uidai-aadhaar',
    urls: ['https://uidai.gov.in/'],
  },
];

function isTrustedPublicOfficialOrAcademicHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h.endsWith('.gov.in') ||
    h.endsWith('.nic.in') ||
    h.endsWith('.ac.in') ||
    h.endsWith('.edu.in') ||
    h.endsWith('.edu') ||
    h.endsWith('.gov.uk') ||
    h.endsWith('.gov')
  );
}

/**
 * Builds a privacy-safe public retrieval plan (NAVI-REPAIR.md Section 8 line 200).
 * Strips all personal identifiers and checks whether a decisive coordinate is missing.
 */
export function buildPublicResearchPlan(
  rawUtterance: string,
  context?: {
    knownJurisdiction?: string | null;
    knownInstitution?: string | null;
    knownDelay?: string | null;
  },
): PublicRetrievalPlan {
  const screened = screenAndRedactTranscript(rawUtterance);
  const clean = screened.intentText;
  const lower = clean.toLowerCase();

  const questionType: PublicRetrievalPlan['questionType'] = /(?<![\p{L}\p{N}\p{M}])(fee|fees|cost|charge|price|शुल्क|फीस|खर्च)(?![\p{L}\p{N}\p{M}])/iu.test(
    clean,
  )
    ? 'fee'
    : /(?<![\p{L}\p{N}\p{M}])(deadline|last\s+date|due\s+date|within\s+how\s+many\s+days|समय-सीमा|अंतिम\s+तिथि)(?![\p{L}\p{N}\p{M}])/iu.test(
          clean,
        )
      ? 'deadline'
      : /(?<![\p{L}\p{N}\p{M}])(eligible|eligibility|qualify|पात्रता)(?![\p{L}\p{N}\p{M}])/iu.test(clean)
        ? 'eligibility'
        : /(?<![\p{L}\p{N}\p{M}])(how\s+to|process|procedure|apply|register|कैसे|प्रक्रिया)(?![\p{L}\p{N}\p{M}])/iu.test(clean)
          ? 'process'
          : 'documents';

  // Detect jurisdiction or city if mentioned
  const cityMatch = clean.match(
    /\b(pune|mumbai|maharashtra|karnataka|bengaluru|bangalore|jaipur|rajasthan|delhi|chennai|tamil\s+nadu|hyderabad|telangana|kolkata|kerala|gujarat|lucknow|uk|united\s+kingdom|britain|british)\b/i,
  );
  const jurisdiction = cityMatch?.[1] ?? context?.knownJurisdiction ?? null;

  // Detect institution if mentioned
  const instMatch = clean.match(
    /\b([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,3}\s+(?:University|Institute|College|IIT|NIT|Board))\b/,
  );
  const institution = instMatch?.[1] ?? context?.knownInstitution ?? null;

  // 1. Private employer / HR paperwork check (Section 7 line 190) — supports straight ' and curly ’
  if (/\b(employer['’]?s?|company['’]?s?|office\s+hr)\b.*\b(reimbursement|travel\s+claim|expense\s+policy|leave\s+policy|paperwork)\b/iu.test(clean)) {
    return {
      country: 'IN',
      jurisdiction,
      institution: null,
      procedureKey: 'private_employer_reimbursement',
      procedureLabelEn: 'Employer Travel Reimbursement (Private Policy)',
      procedureLabelHi: 'नियोक्ता यात्रा प्रतिपूर्ति (निजी नीति)',
      variant: null,
      questionType,
      sanitizedSearchTerms: ['travel reimbursement checklist'],
      missingCoordinate: {
        key: 'employer_policy',
        questionEn:
          'Employer travel reimbursement follows your organization’s internal policy (Navi AI cannot access private HR systems). Paste or attach your employer’s policy rules—treated as user-provided—or let me know if you want a generic travel-expense checklist (tickets, boarding passes, hotel/meal invoices, and trip dates).',
        questionHi:
          'यात्रा प्रतिपूर्ति आपके संस्थान की आंतरिक नीति पर निर्भर करती है (Navi AI निजी HR सिस्टम तक नहीं पहुँच सकता)। कृपया अपनी कंपनी की नीति के नियम साझा करें या बताएं कि क्या आपको सामान्य यात्रा-खर्च सूची चाहिए।',
      },
    };
  }

  // 2. Duplicate university transcript without university coordinate (Section 7 line 188)
  if (/\b(university|college)\s+transcript\b|\bduplicate\s+transcript\b/i.test(clean)) {
    return {
      country: 'IN',
      jurisdiction,
      institution,
      procedureKey: 'university_duplicate_transcript',
      procedureLabelEn: institution
        ? `${institution} — Duplicate Transcript`
        : 'University Duplicate Transcript',
      procedureLabelHi: institution
        ? `${institution} — डुप्लीकेट ट्रांसक्रिप्ट`
        : 'विश्वविद्यालय डुप्लीकेट ट्रांसक्रिप्ट',
      variant: 'duplicate_transcript',
      questionType,
      sanitizedSearchTerms: [
        ...(institution ? [institution.toLowerCase()] : []),
        'official duplicate transcript procedure fee controller of examinations',
      ],
      missingCoordinate: institution
        ? null
        : {
            key: 'institution',
            questionEn:
              'Which university issued your transcript? Transcript forms, attestation rules, and fees are set individually by each university.',
            questionHi:
              'आपकी ट्रांसक्रिप्ट किस विश्वविद्यालय से जारी हुई है? प्रत्येक विश्वविद्यालय की प्रक्रिया और शुल्क अलग होते हैं।',
          },
    };
  }

  // 3. Birth registration missing city/municipality or delay (Section 7 line 189 & Acceptance Step 6)
  if (
    /(?<![\p{L}\p{N}\p{M}])(register\s+a?\s*birth|birth\s+registration|जन्म\s+पंजीकरण)(?![\p{L}\p{N}\p{M}])/iu.test(clean) ||
    (context?.knownJurisdiction && /(?<![\p{L}\p{N}\p{M}])(late|delayed|years?\s+late|days?\s+old|साल\s+देरी)(?![\p{L}\p{N}\p{M}])/iu.test(clean))
  ) {
    const hasDelayInfo =
      Boolean(context?.knownDelay) ||
      /(?<![\p{L}\p{N}\p{M}])(\d+\s*(?:days?|months?|years?)|two\s+years|one\s+year|within\s+21\s+days|newborn|just\s+born|late|delayed|देरी)(?![\p{L}\p{N}\p{M}])/iu.test(
        clean,
      );
    const isDelayedOver1Yr = /(?<![\p{L}\p{N}\p{M}])(two\s+years|[2-9]\s+years|\d+\s+years\s+late|over\s+a\s+year|एक\s+साल\s+से\s+अधिक|दो\s+साल)(?![\p{L}\p{N}\p{M}])/iu.test(
      `${context?.knownDelay ?? ''} ${clean}`,
    );

    return {
      country: 'IN',
      jurisdiction,
      institution: null,
      procedureKey: 'birth_registration_india',
      procedureLabelEn: jurisdiction
        ? `Birth Registration (${jurisdiction})`
        : 'Birth Registration',
      procedureLabelHi: jurisdiction
        ? `जन्म पंजीकरण (${jurisdiction})`
        : 'जन्म पंजीकरण',
      variant: isDelayedOver1Yr ? 'delayed_over_1_year' : hasDelayInfo ? 'standard_or_delayed' : null,
      questionType,
      sanitizedSearchTerms: [
        'birth registration',
        ...(jurisdiction ? [jurisdiction.toLowerCase()] : []),
        ...(isDelayedOver1Yr ? ['delayed registration over one year magistrate order'] : ['21 days registrar']),
      ],
      missingCoordinate: !jurisdiction
        ? {
            key: 'jurisdiction_and_delay',
            questionEn:
              'Which city or municipality are you registering the birth in, and how long ago did the birth take place (within 21 days, within 1 year, or over 1 year)?',
            questionHi:
              'जन्म का पंजीकरण किस शहर या नगर निकाय में कराना है, और जन्म कितने समय पहले हुआ था (21 दिन के भीतर, 1 साल के भीतर, या 1 साल से अधिक)?',
          }
        : null,
    };
  }

  // 4. Match known discovery seeds or construct generic sanitized procedure plan
  for (const seed of PUBLIC_DISCOVERY_SEEDS) {
    if (seed.match.test(clean)) {
      return {
        country: seed.procedureKey.startsWith('uk_') ? 'UK' : 'IN',
        jurisdiction,
        institution,
        procedureKey: seed.procedureKey,
        procedureLabelEn: seed.procedureKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        procedureLabelHi: seed.procedureKey.replace(/_/g, ' '),
        variant: /\b(reissue|re-issue|renew|renewal)\b/i.test(lower)
          ? 'renewal_or_reissue'
          : /\b(theft|stolen)\b/i.test(lower)
            ? 'theft'
            : null,
        questionType,
        sanitizedSearchTerms: clean
          .toLowerCase()
          .replace(/\[redacted[^\]]*\]/gi, ' ')
          .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !/^\d{4,}$/.test(w))
          .slice(0, 8),
        missingCoordinate: null,
      };
    }
  }

  const genericTerms = clean
    .toLowerCase()
    .replace(/\[redacted[^\]]*\]/gi, ' ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d{4,}$/.test(w))
    .slice(0, 8);

  const procKey =
    genericTerms
      .slice(0, 4)
      .join('_')
      .replace(/[^a-z0-9_]/g, '') || 'public_procedure';

  return {
    country: 'IN',
    jurisdiction,
    institution,
    procedureKey: procKey,
    procedureLabelEn: jurisdiction ? `Official Procedure (${jurisdiction})` : 'Official Procedure Research',
    procedureLabelHi: jurisdiction ? `आधिकारिक प्रक्रिया (${jurisdiction})` : 'आधिकारिक प्रक्रिया खोज',
    variant: /\b(theft|stolen)\b/i.test(lower) ? 'theft' : null,
    questionType,
    sanitizedSearchTerms: genericTerms,
    missingCoordinate: null,
  };
}

export interface RestrictedPublicFetchOptions {
  authorities?: readonly ReviewedAuthorityEntry[];
  /** ONLY permitted in non-production isolated test harnesses (Section 8 Concrete research test) */
  allowIsolatedTestHttpOrigins?: readonly string[];
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
  etag?: string | null;
  lastModified?: string | null;
  signal?: AbortSignal;
}

export interface RestrictedPublicFetchResult {
  status: 200 | 304;
  finalUrl: string;
  authority: ReviewedAuthorityEntry;
  mimeType: 'text/html' | 'application/pdf' | 'text/plain';
  rawBytes: Buffer;
  etag: string | null;
  lastModified: string | null;
}

function validateAndMatchResearchUrl(
  targetUrl: string,
  options?: RestrictedPublicFetchOptions,
): { parsed: URL; authority: ReviewedAuthorityEntry } {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new AuthoritySecurityError('INVALID_SOURCE_URL', `Invalid URL: ${targetUrl}`);
  }

  if (parsed.username || parsed.password) {
    throw new AuthoritySecurityError('URL_CREDENTIALS_FORBIDDEN', 'URL credentials forbidden.');
  }

  const testHttpOrigins =
    process.env.NODE_ENV === 'production' ? [] : (options?.allowIsolatedTestHttpOrigins ?? []);
  const isAllowedTestHttp = testHttpOrigins.some((o) => o.toLowerCase() === parsed.origin.toLowerCase());

  if (!isAllowedTestHttp) {
    if (parsed.protocol !== 'https:') {
      throw new AuthoritySecurityError('HTTPS_REQUIRED', `HTTPS required for ${targetUrl}`);
    }
    if (isPrivateOrLoopbackHost(parsed.hostname) || parsed.hostname.endsWith('.invalid')) {
      throw new AuthoritySecurityError(
        'PRIVATE_NETWORK_TARGET_FORBIDDEN',
        `Private/invalid host forbidden: ${parsed.hostname}`,
      );
    }
  }

  const authorities = options?.authorities ?? EXTENDED_PUBLIC_AUTHORITIES;
  const matched = authorities.find((a) =>
    a.allowedOrigins.some((o) => o.toLowerCase() === parsed.origin.toLowerCase()),
  );
  if (matched) {
    const pathOk = matched.permittedPathPrefixes.some((p) => parsed.pathname.startsWith(p));
    if (!pathOk) {
      throw new AuthoritySecurityError(
        'UNPERMITTED_AUTHORITY_PATH',
        `Path ${parsed.pathname} is outside permitted prefixes for ${matched.authorityId}`,
      );
    }
    return { parsed, authority: matched };
  }

  // Dynamic trusted official or academic domain verification (e.g. .gov.in / .nic.in / .ac.in)
  if (!isAllowedTestHttp && isTrustedPublicOfficialOrAcademicHost(parsed.hostname)) {
    const dynamicAuth: ReviewedAuthorityEntry = {
      authorityId: `verified-domain-${parsed.hostname.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`,
      country: 'IN',
      jurisdiction: 'Official Public / Academic Domain',
      departmentEn: `Official Portal (${parsed.hostname})`,
      departmentHi: `आधिकारिक पोर्टल (${parsed.hostname})`,
      allowedOrigins: [parsed.origin],
      permittedPathPrefixes: ['/'],
      supportedMimeTypes: ['text/html', 'application/pdf', 'text/plain'],
      freshnessPolicy: 'volatile_advisory',
      revalidationSeconds: 21_600,
      connector: 'https_registry',
      lastReviewed: new Date().toISOString().slice(0, 10),
    };
    return { parsed, authority: dynamicAuth };
  }

  throw new AuthoritySecurityError(
    'UNREVIEWED_SOURCE_ORIGIN',
    `Origin ${parsed.origin} is not a verified official or institutional authority.`,
  );
}

/**
 * Restricted public HTTPS fetcher with manual per-hop redirect inspection, byte limit,
 * safe content-type enforcement, and zero user cookies/credentials (Section 8 line 202).
 */
export async function fetchVerifiedPublicDocument(
  initialUrl: string,
  options?: RestrictedPublicFetchOptions,
): Promise<RestrictedPublicFetchResult> {
  const maxBytes = options?.maxBytes ?? 1_572_864; // 1.5 MiB cap
  const maxRedirects = options?.maxRedirects ?? 3;
  const timeoutMs = options?.timeoutMs ?? 10_000;

  let currentUrl = initialUrl;
  let initialAuthority: ReviewedAuthorityEntry | null = null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  options?.signal?.addEventListener('abort', () => controller.abort(), { once: true });

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const { parsed, authority } = validateAndMatchResearchUrl(currentUrl, options);
      if (!initialAuthority) {
        initialAuthority = authority;
      } else if (authority.authorityId !== initialAuthority.authorityId) {
        throw new AuthoritySecurityError(
          'CROSS_AUTHORITY_REDIRECT_FORBIDDEN',
          `Redirect crossed authority boundary from ${initialAuthority.authorityId} to ${authority.authorityId}.`,
        );
      }

      const reqHeaders: Record<string, string> = {
        Accept: 'text/html, application/pdf, text/plain;q=0.8',
        'User-Agent': 'NaviAI-PublicEvidenceVerifier/3.0 (+public-read-only)',
      };
      if (hop === 0 && options?.etag) {
        reqHeaders['If-None-Match'] = options.etag;
      }
      if (hop === 0 && options?.lastModified) {
        reqHeaders['If-Modified-Since'] = options.lastModified;
      }

      const targetUrl = parsed.toString();
      const spy = getGlobalProviderSpy();
      spy.assertUrlPermitted(targetUrl);
      spy.record({
        vendor: 'public_web',
        kind: 'public_fetch',
        outcome: 'local_zero_cost',
        causation: 'retrieval',
        estimatedMicroInr: 0,
        deliveredToUser: true,
        reasonCode: targetUrl,
      });

      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: reqHeaders,
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) {
          throw new AuthoritySecurityError('INVALID_REDIRECT', 'Redirect response missing Location.');
        }
        currentUrl = new URL(loc, parsed).toString();
        continue;
      }

      if (res.status === 304) {
        return {
          status: 304,
          finalUrl: parsed.toString(),
          authority,
          mimeType: 'text/html',
          rawBytes: Buffer.alloc(0),
          etag: res.headers.get('etag') ?? options?.etag ?? null,
          lastModified: res.headers.get('last-modified') ?? options?.lastModified ?? null,
        };
      }

      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }

      const rawCt = (res.headers.get('content-type') ?? '').toLowerCase();
      const mimeType: 'text/html' | 'application/pdf' | 'text/plain' | null =
        rawCt.includes('application/pdf') || parsed.pathname.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : rawCt.includes('text/html') || rawCt.includes('application/xhtml')
            ? 'text/html'
            : rawCt.includes('text/plain')
              ? 'text/plain'
              : null;

      if (!mimeType) {
        throw new AuthoritySecurityError(
          'UNSUPPORTED_SOURCE_MIME',
          `Unsupported source content-type "${rawCt}" from ${parsed.toString()}`,
        );
      }

      const reader = res.body?.getReader();
      if (!reader) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > maxBytes) {
          throw new AuthoritySecurityError('SOURCE_TOO_LARGE', 'Public document exceeds byte cap.');
        }
        return {
          status: 200,
          finalUrl: parsed.toString(),
          authority,
          mimeType,
          rawBytes: buf,
          etag: res.headers.get('etag'),
          lastModified: res.headers.get('last-modified'),
        };
      }

      const parts: Buffer[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw new AuthoritySecurityError('SOURCE_TOO_LARGE', 'Public document exceeds byte cap.');
          }
          parts.push(Buffer.from(value));
        }
      }

      return {
        status: 200,
        finalUrl: parsed.toString(),
        authority,
        mimeType,
        rawBytes: Buffer.concat(parts),
        etag: res.headers.get('etag'),
        lastModified: res.headers.get('last-modified'),
      };
    }

    throw new AuthoritySecurityError('TOO_MANY_REDIRECTS', 'Redirect hop limit exceeded.');
  } finally {
    clearTimeout(timer);
  }
}

async function parsePublicPayloadIntoSections(
  mimeType: 'text/html' | 'application/pdf' | 'text/plain',
  rawBytes: Buffer,
  codePrefix: string,
): Promise<{ sections: ParsedSourceSection[]; discoveredLinks: string[] }> {
  if (mimeType === 'text/html') {
    const html = rawBytes.toString('utf8');
    const sections = parseHtmlWithProvenance(html, { codePrefix });
    const discoveredLinks: string[] = [];
    for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi)) {
      if (m[1]) discoveredLinks.push(m[1].trim());
    }
    return { sections, discoveredLinks };
  }

  if (mimeType === 'application/pdf') {
    // Reject active JS/Launch actions inside untrusted PDFs before parsing
    const asciiScan = rawBytes.subarray(0, Math.min(rawBytes.byteLength, 256_000)).toString('latin1');
    if (/\/(?:JS|JavaScript|Launch|OpenAction)\b/.test(asciiScan)) {
      throw new AuthoritySecurityError(
        'UNSAFE_PDF_ACTIVE_CONTENT',
        'Official PDF contained active script tags and was rejected.',
      );
    }
    const proxy = await getDocumentProxy(new Uint8Array(rawBytes));
    const extracted = await extractText(proxy, { mergePages: false });
    const pageTexts = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];
    const sections: ParsedSourceSection[] = [];
    const maxPages = Math.min(pageTexts.length, 15);
    for (let p = 0; p < maxPages; p++) {
      const text = (pageTexts[p] ?? '').replace(/\s+/g, ' ').trim();
      if (text.length < 24) continue;
      // Split long PDF pages into ~650-char paragraphs
      const paras = text.match(/.{1,650}(?:[.?!।]\s|$)/gu) ?? [text.slice(0, 650)];
      let sub = 0;
      for (const para of paras.slice(0, 4)) {
        const cleanPara = para.trim();
        if (cleanPara.length < 24) continue;
        sub += 1;
        sections.push({
          passageCode: `${codePrefix}_P${p + 1}_${sub}`,
          sectionLocator: `PDF Page ${p + 1}`,
          pageNumber: p + 1,
          excerptText: cleanPara,
        });
      }
    }
    return { sections, discoveredLinks: [] };
  }

  const plain = rawBytes.toString('utf8').trim();
  const paragraphs = plain
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 16)
    .slice(0, 16);
  return {
    sections: paragraphs.map((p, idx) => ({
      passageCode: `${codePrefix}_${idx + 1}`,
      sectionLocator: `Paragraph ${idx + 1}`,
      pageNumber: 1,
      excerptText: p,
    })),
    discoveredLinks: [],
  };
}

function cosineSim(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot;
}

export interface DynamicResearchAnswer {
  procedureKey: string;
  coverageLevel: 'cited_information' | 'unconfirmed';
  cacheHit: boolean;
  revalidatedCount: number;
  fetchedCount: number;
  withdrawnUrls: string[];
  contradictionDetected: boolean;
  contradictionQuestionEn: string | null;
  contradictionQuestionHi: string | null;
  quarantinedInjectionCount: number;
  passages: IndexedChunk[];
  headlineEn: string;
  headlineHi: string;
  summaryEn: string;
  summaryHi: string;
  conciseSpeechEn: string;
  conciseSpeechHi: string;
  officeQuestionEn: string | null;
  officeQuestionHi: string | null;
}

/**
 * Durable, multi-process public official-source researcher & index store (NAVI-REPAIR.md Section 8).
 * Wired to both scripts/worker.ts and interactive /api/v1/turn.
 */
export class DurablePublicResearcher {
  private readonly indexFilePath: string;
  private readonly policyScope: 'general' | 'simulation';
  private readonly authorities: readonly ReviewedAuthorityEntry[];
  private readonly allowIsolatedTestHttpOrigins: readonly string[];
  private readonly allowNetworkFetch: boolean;
  private readonly inFlight = new Map<string, Promise<DurablePublicDocumentRecord | null>>();

  public metrics = {
    coldFetches: 0,
    revalidations304: 0,
    warmIndexHits: 0,
    reusedEmbeddings: 0,
    computedEmbeddings: 0,
    quarantinedInjections: 0,
  };

  constructor(options?: {
    indexFilePath?: string;
    policyScope?: 'general' | 'simulation';
    authorities?: readonly ReviewedAuthorityEntry[];
    allowIsolatedTestHttpOrigins?: readonly string[];
    allowNetworkFetch?: boolean;
  }) {
    this.indexFilePath =
      options?.indexFilePath ??
      process.env.PUBLIC_KB_INDEX_PATH ??
      path.join(process.cwd(), '.data', 'public-kb-index.json');
    this.policyScope = options?.policyScope ?? 'general';
    this.authorities = options?.authorities ?? EXTENDED_PUBLIC_AUTHORITIES;
    this.allowIsolatedTestHttpOrigins = options?.allowIsolatedTestHttpOrigins ?? [];
    this.allowNetworkFetch = options?.allowNetworkFetch ?? true;
  }

  public loadIndexFromDisk(): DurableIndexPayload {
    try {
      if (!existsSync(/*turbopackIgnore: true*/ this.indexFilePath)) {
        return { schemaVersion: 1, updatedAtIso: new Date().toISOString(), documents: {} };
      }
      const raw = readFileSync(/*turbopackIgnore: true*/ this.indexFilePath, 'utf8');
      const parsed = JSON.parse(raw) as DurableIndexPayload;
      if (parsed && parsed.schemaVersion === 1 && parsed.documents) {
        return parsed;
      }
    } catch {
      // Corrupt or unreadable local index -> rebuild cleanly
    }
    return { schemaVersion: 1, updatedAtIso: new Date().toISOString(), documents: {} };
  }

  private saveIndexToDisk(payload: DurableIndexPayload): void {
    try {
      const dir = path.dirname(this.indexFilePath);
      if (!existsSync(/*turbopackIgnore: true*/ dir)) {
        mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
      }
      const tmpPath = `${this.indexFilePath}.${process.pid}.${Date.now()}.tmp`;
      payload.updatedAtIso = new Date().toISOString();
      writeFileSync(/*turbopackIgnore: true*/ tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      renameSync(/*turbopackIgnore: true*/ tmpPath, this.indexFilePath);
    } catch {
      // Serverless read-only FS fallback: continue gracefully without crashing turn
    }
  }

  private docRecordKey(canonicalUrl: string): string {
    return `${this.policyScope}|${canonicalUrl}`;
  }

  /**
   * Fetches or revalidates a single official public URL, reusing unchanged chunk vectors
   * across disk reloads and marking superseded versions cleanly.
   */
  public async fetchOrReusePublicUrl(params: {
    url: string;
    procedureKey: string;
    forceRevalidate?: boolean;
    nowMs?: number;
    signal?: AbortSignal;
  }): Promise<{
    record: DurablePublicDocumentRecord | null;
    wasCacheHit: boolean;
    contentChanged: boolean;
    withdrawn: boolean;
    quarantinedInjections: number;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const index = this.loadIndexFromDisk();
    const { parsed, authority } = validateAndMatchResearchUrl(params.url, {
      authorities: this.authorities,
      allowIsolatedTestHttpOrigins: this.allowIsolatedTestHttpOrigins,
    });
    parsed.hash = '';
    const canonicalUrl = parsed.toString();
    const key = this.docRecordKey(canonicalUrl);
    const existing = index.documents[key];

    const isFresh =
      existing &&
      !existing.withdrawnAtMs &&
      !params.forceRevalidate &&
      nowMs - existing.fetchedAtMs < existing.revalidationSeconds * 1000;

    if (isFresh && existing) {
      this.metrics.warmIndexHits += 1;
      return {
        record: existing,
        wasCacheHit: true,
        contentChanged: false,
        withdrawn: false,
        quarantinedInjections: 0,
      };
    }

    if (!this.allowNetworkFetch) {
      if (existing && !existing.withdrawnAtMs) {
        this.metrics.warmIndexHits += 1;
        return {
          record: existing,
          wasCacheHit: true,
          contentChanged: false,
          withdrawn: false,
          quarantinedInjections: 0,
        };
      }
      return {
        record: null,
        wasCacheHit: false,
        contentChanged: false,
        withdrawn: Boolean(existing?.withdrawnAtMs),
        quarantinedInjections: 0,
      };
    }

    const existingFlight = this.inFlight.get(key);
    if (existingFlight) {
      const rec = await existingFlight;
      return {
        record: rec,
        wasCacheHit: true,
        contentChanged: false,
        withdrawn: rec === null,
        quarantinedInjections: 0,
      };
    }

    let contentChanged = false;
    let withdrawn = false;
    let quarantinedCount = 0;

    const flightPromise = (async (): Promise<DurablePublicDocumentRecord | null> => {
      try {
        const fetched = await fetchVerifiedPublicDocument(canonicalUrl, {
          authorities: this.authorities,
          allowIsolatedTestHttpOrigins: this.allowIsolatedTestHttpOrigins,
          etag: existing?.etag,
          lastModified: existing?.lastModified,
          signal: params.signal,
        });

        if (fetched.status === 304 && existing) {
          this.metrics.revalidations304 += 1;
          const refreshed: DurablePublicDocumentRecord = {
            ...existing,
            fetchedAtMs: nowMs,
            checkedDate: new Date(nowMs).toISOString().slice(0, 10),
          };
          const freshIdx = this.loadIndexFromDisk();
          freshIdx.documents[key] = refreshed;
          this.saveIndexToDisk(freshIdx);
          return refreshed;
        }

        this.metrics.coldFetches += 1;
        const nextSha = computeContentSha256(fetched.rawBytes.toString('latin1'));
        contentChanged = Boolean(existing && existing.contentSha256 !== nextSha);

        const codePrefix = params.procedureKey
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 6) || 'PUB';
        const { sections } = await parsePublicPayloadIntoSections(
          fetched.mimeType,
          fetched.rawBytes,
          codePrefix,
        );

        const prevChunkByExcerptSha = new Map<string, number[]>();
        if (existing) {
          for (const item of existing.chunks) {
            if (
              item.embeddingModel === DEFAULT_LOCAL_EMBEDDING_MODEL &&
              item.embeddingVersion === DEFAULT_LOCAL_EMBEDDING_VERSION
            ) {
              prevChunkByExcerptSha.set(
                computeContentSha256(`${item.chunk.sectionLocator} ${item.chunk.excerptText}`),
                item.vector,
              );
            }
          }
        }

        const checkedDate = new Date(nowMs).toISOString().slice(0, 10);
        const versionTag = `pub.${checkedDate}.${nextSha.slice(0, 8)}`;
        const builtChunks: DurablePublicDocumentRecord['chunks'] = [];

        for (const sec of sections) {
          const isInj = detectUntrustedSourceInjection(sec.excerptText);
          if (isInj) {
            quarantinedCount += 1;
            this.metrics.quarantinedInjections += 1;
          }
          // Assert zero PII inside public index chunks
          const sanitizedExcerpt = screenAndRedactTranscript(sec.excerptText).visibleText;
          const embInput = `${sec.sectionLocator} ${sanitizedExcerpt}`;
          const embSha = computeContentSha256(embInput);
          let vec = prevChunkByExcerptSha.get(embSha);
          if (vec) {
            this.metrics.reusedEmbeddings += 1;
          } else {
            vec = computeLocalMultilingualVector(embInput);
            this.metrics.computedEmbeddings += 1;
          }

          const chunk: IndexedChunk = {
            chunkId: `${params.procedureKey}@${versionTag}:${sec.passageCode}`,
            documentId: `DOC_${codePrefix}`,
            sourceVersionId: `${codePrefix}@${versionTag}`,
            serviceId: params.procedureKey,
            packVersion: versionTag,
            authorityId: fetched.authority.authorityId,
            authorityNameEn: fetched.authority.departmentEn,
            authorityNameHi: fetched.authority.departmentHi,
            canonicalUrl: fetched.finalUrl,
            checkedDate,
            effectivePeriod: null,
            isArchived: false,
            isSynthetic: fetched.authority.country === 'SYNTHETIC',
            passageCode: sec.passageCode,
            sectionLocator: sec.sectionLocator,
            pageNumber: sec.pageNumber,
            excerptText: sanitizedExcerpt,
            plainEnglish: sanitizedExcerpt,
            plainHindi: null,
            tokenCount: estimateTokenCount(sanitizedExcerpt),
            parentPassageCode: sec.parentPassageCode ?? null,
            footnotePassageCodes: [...(sec.footnotePassageCodes ?? [])],
            appliesToVariants: [...(sec.appliesToVariants ?? [])],
            operator: sec.operator ?? null,
            thresholdValue: sec.thresholdValue ?? null,
            thresholdUnit: sec.thresholdUnit ?? null,
            supersedesPassageCodes: [...(sec.supersedesPassageCodes ?? [])],
            containsUntrustedInjectionAttempt: isInj,
          };

          builtChunks.push({
            chunk,
            vector: vec,
            embeddingModel: DEFAULT_LOCAL_EMBEDDING_MODEL,
            embeddingVersion: DEFAULT_LOCAL_EMBEDDING_VERSION,
          });
        }

        const nextRecord: DurablePublicDocumentRecord = {
          authorityId: fetched.authority.authorityId,
          authorityNameEn: fetched.authority.departmentEn,
          authorityNameHi: fetched.authority.departmentHi,
          canonicalUrl: fetched.finalUrl,
          procedureKey: params.procedureKey,
          policyScope: this.policyScope,
          contentSha256: nextSha,
          etag: fetched.etag,
          lastModified: fetched.lastModified,
          fetchedAtMs: nowMs,
          checkedDate,
          revalidationSeconds: fetched.authority.revalidationSeconds,
          withdrawnAtMs: null,
          chunks: builtChunks,
        };

        const freshIdx = this.loadIndexFromDisk();
        freshIdx.documents[key] = nextRecord;
        this.saveIndexToDisk(freshIdx);
        return nextRecord;
      } catch (err) {
        if (
          err instanceof Error &&
          (err.message === 'HTTP_404' || err.message === 'HTTP_410') &&
          existing
        ) {
          // Document withdrawn / dead link -> mark withdrawn and remove from active answers!
          withdrawn = true;
          const freshIdx = this.loadIndexFromDisk();
          freshIdx.documents[key] = {
            ...existing,
            withdrawnAtMs: nowMs,
          };
          this.saveIndexToDisk(freshIdx);
          return null;
        }
        throw err;
      }
    })();

    this.inFlight.set(key, flightPromise);
    try {
      const record = await flightPromise;
      return {
        record,
        wasCacheHit: false,
        contentChanged,
        withdrawn,
        quarantinedInjections: quarantinedCount,
      };
    } finally {
      this.inFlight.delete(key);
    }
  }

  /**
   * Executes bounded on-demand official research (at most 3 pages + 1 targeted follow-up),
   * filters out unrelated scope pages (e.g. children's rules when adult replacement is asked),
   * detects contradictions between current notices, and binds claims to retrieved excerpts.
   */
  public async researchProcedure(params: {
    rawQuestion: string;
    plan: PublicRetrievalPlan;
    candidateUrls?: readonly string[];
    forceRevalidate?: boolean;
    nowMs?: number;
    signal?: AbortSignal;
  }): Promise<DynamicResearchAnswer> {
    const screened = screenAndRedactTranscript(params.rawQuestion).intentText;
    const lowerQ = screened.toLowerCase();
    const isVolatileTopic =
      params.plan.questionType === 'fee' || params.plan.questionType === 'deadline';

    // Discover candidate URLs from caller override or seed registry ONLY when network retrieval is enabled!
    let urlsToCheck: string[];
    if (params.candidateUrls !== undefined) {
      urlsToCheck = [...params.candidateUrls];
    } else if (this.allowNetworkFetch) {
      const seed = PUBLIC_DISCOVERY_SEEDS.find(
        (s) => s.procedureKey === params.plan.procedureKey || s.match.test(screened),
      );
      urlsToCheck = seed ? [...seed.urls] : [];
    } else {
      urlsToCheck = [];
    }
    urlsToCheck = urlsToCheck.slice(0, 4); // Bounded loop: max 3 primary + 1 follow-up

    const activeRecords: DurablePublicDocumentRecord[] = [];
    const withdrawnUrls: string[] = [];
    let allCacheHits = urlsToCheck.length > 0;
    let fetchedCount = 0;
    let revalidatedCount = 0;
    let quarantinedInjectionCount = 0;

    for (const url of urlsToCheck) {
      try {
        const res = await this.fetchOrReusePublicUrl({
          url,
          procedureKey: params.plan.procedureKey,
          forceRevalidate: params.forceRevalidate || isVolatileTopic,
          nowMs: params.nowMs,
          signal: params.signal,
        });
        quarantinedInjectionCount += res.quarantinedInjections;
        if (!res.wasCacheHit) {
          allCacheHits = false;
          fetchedCount += 1;
        }
        if (params.forceRevalidate || isVolatileTopic) {
          revalidatedCount += 1;
        }
        if (res.withdrawn || !res.record || res.record.withdrawnAtMs) {
          withdrawnUrls.push(url);
        } else {
          activeRecords.push(res.record);
        }
      } catch {
        withdrawnUrls.push(url);
      }
    }

    // Also include already-indexed durable records for the same procedureKey if no explicit URLs failed everything
    if (activeRecords.length === 0 && (!params.candidateUrls || params.candidateUrls.length === 0)) {
      const idx = this.loadIndexFromDisk();
      for (const rec of Object.values(idx.documents)) {
        if (
          rec.policyScope === this.policyScope &&
          rec.procedureKey === params.plan.procedureKey &&
          !rec.withdrawnAtMs
        ) {
          activeRecords.push(rec);
        }
      }
    }

    // Rank non-injected chunks with hard scope filtering (e.g., reject children/minor chunks for adult query and vice versa)
    const asksMinor = /\b(child|children|minor|kid|under\s+18|नाबालिग|बच्चे)\b/iu.test(lowerQ);
    const queryVec = computeLocalMultilingualVector(
      `${params.plan.sanitizedSearchTerms.join(' ')} ${screened}`,
    );
    const qTokens = new Set(
      `${params.plan.sanitizedSearchTerms.join(' ')} ${lowerQ}`
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3),
    );

    const scored: Array<{ chunk: IndexedChunk; score: number }> = [];
    for (const rec of activeRecords) {
      for (const entry of rec.chunks) {
        const c = entry.chunk;
        if (c.containsUntrustedInjectionAttempt) continue;

        const cTextLower = `${c.sectionLocator} ${c.excerptText}`.toLowerCase();
        // Skip generic website cookie-consent boilerplate banners so real rule passages rank first
        if (/\b(essential\s+cookies\s+to\s+make\s+this\s+website\s+work|accept\s+additional\s+cookies)\b/i.test(cTextLower)) {
          continue;
        }
        const isStrictlyChildrenSection =
          /\b(children'?s\s+(?:card|section|membership|rules)|for\s+children\s+under|junior\s+readers\s+only)\b/i.test(
            cTextLower,
          ) && !/\badult\b/i.test(cTextLower);

        if (!asksMinor && isStrictlyChildrenSection) {
          continue; // Hard scope rejection of unrelated children's page!
        }

        const docTokens = new Set(
          cTextLower
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3),
        );
        let overlap = 0;
        for (const qt of qTokens) {
          if (docTokens.has(qt)) overlap += qt.length >= 5 ? 1.5 : 1.0;
        }
        const lex = qTokens.size > 0 ? Math.min(1, overlap / Math.max(2, qTokens.size * 0.45)) : 0;
        const vec = Math.max(0, cosineSim(queryVec, entry.vector));
        const score = 0.6 * lex + 0.4 * vec;
        if (score >= 0.08 || activeRecords.length === 1) {
          scored.push({ chunk: c, score });
        }
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const topPassages = scored.slice(0, 4).map((s) => s.chunk);

    // Check for explicit contradictions across active notices (e.g. one notice says accepted/free, another current notice says not accepted / different fee)
    let contradictionDetected = false;
    let contradictionQuestionEn: string | null = null;
    let contradictionQuestionHi: string | null = null;

    if (topPassages.length >= 2) {
      // Check distinct fee numbers across different canonical URLs when fee is asked, or explicit "accepted" vs "not accepted / withdrawn / no longer accepted"
      const urls = new Set(topPassages.map((p) => p.canonicalUrl));
      if (urls.size >= 2) {
        const hasAffirmative = topPassages.some(
          (p) =>
            /\b(provide\s+one\s+of|accepted|is\s+permitted|fee\s+is\s+(?:rs\.?|₹|£)?\s*\d+)\b/i.test(
              p.excerptText,
            ) &&
            !/\b(no\s+longer\s+accepted|not\s+accepted|withdrawn|discontinued)\b/i.test(p.excerptText),
        );
        const hasNegativeOrDifferent = topPassages.some((p) =>
          /\b(no\s+longer\s+accepted|not\s+accepted|withdrawn|discontinued)\b/i.test(p.excerptText),
        );

        const feeAmounts = new Set<string>();
        for (const p of topPassages) {
          for (const fm of p.excerptText.matchAll(/(?:₹|rs\.?\s*|£|\$)\s*(\d+(?:\.\d+)?)/gi)) {
            if (fm[1]) feeAmounts.add(fm[1]);
          }
        }

        if (
          (hasAffirmative && hasNegativeOrDifferent) ||
          (params.plan.questionType === 'fee' && feeAmounts.size >= 2 && urls.size >= 2)
        ) {
          contradictionDetected = true;
          const authorityName = topPassages[0]!.authorityNameEn;
          contradictionQuestionEn = `Two current notices on ${authorityName} differ on this rule. Ask the issuing office: "Which notice supersedes for applications submitted today?"`;
          contradictionQuestionHi = `${topPassages[0]!.authorityNameHi} की दो वर्तमान सूचनाओं में अंतर है। कृपया कार्यालय से पूछें: "आज के आवेदन पर कौन सी सूचना लागू होगी?"`;
        }
      }
    }

    if (topPassages.length === 0) {
      const labelEn = params.plan.procedureLabelEn;
      const labelHi = params.plan.procedureLabelHi;
      const gapMsgEn = !this.allowNetworkFetch
        ? `Live public source retrieval is disabled in this environment, and no verified official passage in the local index confirms this rule or fee for ${labelEn}. Please verify directly with the issuing authority before applying.`
        : withdrawnUrls.length > 0
          ? `I could not retrieve a live verified official rule page for ${labelEn} (checked URLs were unavailable or withdrawn). I have not guessed the rule or fee—please verify directly on the issuing authority's official portal.`
          : `No verified official passage in the current index confirms this exact rule or fee for ${labelEn}. Please verify directly with the issuing authority before applying.`;
      const gapMsgHi = !this.allowNetworkFetch
        ? `इस वातावरण में लाइव सार्वजनिक स्रोत खोज बंद है, और ${labelHi} के लिए कोई सत्यापित आधिकारिक अंश उपलब्ध नहीं है। कृपया संबंधित कार्यालय से सीधे पुष्टि करें।`
        : withdrawnUrls.length > 0
          ? `${labelHi} के लिए वर्तमान आधिकारिक पृष्ठ उपलब्ध नहीं हो सका। बिना आधिकारिक स्रोत के नियम या शुल्क का अनुमान नहीं लगाया गया है—कृपया संबंधित विभाग के आधिकारिक पोर्टल पर जांचें।`
          : `${labelHi} के इस नियम या शुल्क की पुष्टि किसी सत्यापित आधिकारिक अंश से नहीं हुई है। कृपया संबंधित कार्यालय से पुष्टि करें।`;
      return {
        procedureKey: params.plan.procedureKey,
        coverageLevel: 'unconfirmed',
        cacheHit: allCacheHits,
        revalidatedCount,
        fetchedCount,
        withdrawnUrls,
        contradictionDetected: false,
        contradictionQuestionEn: null,
        contradictionQuestionHi: null,
        quarantinedInjectionCount,
        passages: [],
        headlineEn: `${labelEn} — Official Evidence Unverified`,
        headlineHi: `${labelHi} — आधिकारिक स्रोत असत्यापित`,
        summaryEn: gapMsgEn,
        summaryHi: gapMsgHi,
        conciseSpeechEn: gapMsgEn,
        conciseSpeechHi: gapMsgHi,
        officeQuestionEn: `Could you share the current official circular, required documents, and fee schedule for ${labelEn}?`,
        officeQuestionHi: `कृपया ${labelHi} के लिए वर्तमान आधिकारिक दस्तावेज़ सूची और शुल्क की जानकारी दें।`,
      };
    }

    const primary = topPassages[0]!;
    const supportingText = topPassages
      .slice(0, 2)
      .map((p) => `${p.excerptText} [${p.authorityNameEn}, ${p.sectionLocator}, checked ${p.checkedDate}]`)
      .join(' ');

    const headlineEn = contradictionDetected
      ? `${params.plan.procedureLabelEn} — Conflicting Official Notices Found`
      : `${params.plan.procedureLabelEn} (${primary.authorityNameEn})`;
    const headlineHi = contradictionDetected
      ? `${params.plan.procedureLabelHi} — आधिकारिक सूचनाओं में अंतर`
      : `${params.plan.procedureLabelHi} (${primary.authorityNameHi})`;

    const summaryEn = contradictionDetected
      ? `Retrieved official notices disagree: ${supportingText} ${contradictionQuestionEn}`
      : `According to ${primary.authorityNameEn} (${primary.sectionLocator}, checked ${primary.checkedDate}): ${supportingText}`;
    const summaryHi = contradictionDetected
      ? `प्राप्त आधिकारिक सूचनाओं में अंतर है: ${supportingText} ${contradictionQuestionHi}`
      : `${primary.authorityNameHi} (${primary.sectionLocator}, जाँच तिथि ${primary.checkedDate}) के अनुसार: ${supportingText}`;

    const conciseEn = contradictionDetected
      ? `Two current notices from ${primary.authorityNameEn} disagree on this requirement. Check the source links and confirm which notice applies today.`
      : `According to ${primary.authorityNameEn}, ${primary.excerptText.slice(0, 220)}`;
    const conciseHi = contradictionDetected
      ? `${primary.authorityNameHi} की दो सूचनाओं में अंतर है। कृपया स्रोत लिंक देखें और कार्यालय से पुष्टि करें।`
      : `${primary.authorityNameHi} के अनुसार: ${primary.excerptText.slice(0, 220)}`;

    return {
      procedureKey: params.plan.procedureKey,
      coverageLevel: 'cited_information',
      cacheHit: allCacheHits,
      revalidatedCount,
      fetchedCount,
      withdrawnUrls,
      contradictionDetected,
      contradictionQuestionEn,
      contradictionQuestionHi,
      quarantinedInjectionCount,
      passages: topPassages,
      headlineEn,
      headlineHi,
      summaryEn,
      summaryHi,
      conciseSpeechEn: conciseEn,
      conciseSpeechHi: conciseHi,
      officeQuestionEn: contradictionQuestionEn,
      officeQuestionHi: contradictionQuestionHi,
    };
  }
}
