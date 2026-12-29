import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  ServicePackSchema,
  type ServicePack,
  type Passage,
  type SourceDocument,
  type ChecklistRowDef,
  type ServiceMetadata,
} from './schema';

export type PackMode = 'demo' | 'approved' | 'reviewed' | 'synthetic';

export interface LoadedServiceModule {
  pack: ServicePack;
  checksum: string;
  loadedAt: number;
  passageMap: ReadonlyMap<string, Passage>;
  documentMap: ReadonlyMap<string, SourceDocument>;
  checklistMap: ReadonlyMap<string, ChecklistRowDef>;
  metadata: ServiceMetadata;
  serviceTitleEn: string;
  serviceTitleHi: string;
  officeNameEn: string;
  officeNameHi: string;
}

export class ServicePackError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ServicePackError';
    this.code = code;
  }
}

export interface LoadPackOptions {
  packMode?: string;
  approvedPackPath?: string;
  approvedExpectedId?: string;
  appOrigin?: string;
  rawPackOverride?: unknown;
}

const LEGACY_DELHI_HINDI_NOTES: Record<string, string> = {
  W1: 'योजना विवरण में आवेदन से पहले 5 साल से अधिक रहने का उल्लेख है। ठीक 5 साल के मामले में F1 भी देखें।',
  W2: 'योजना विवरण में वार्षिक आय 1,00,000 रुपये से अधिक न होने का उल्लेख है।',
  W3: 'योजना विवरण में आयु सीमा 18 वर्ष से आजीवन लिखी है। F9 से तुलना करें।',
  F0: 'इस योजना में कई श्रेणियाँ हैं; यह उदाहरण केवल विधवा श्रेणी के नए आवेदन की तैयारी के लिए है।',
  F1: 'FAQ में दिल्ली में कम से कम 5 साल के निवास का उल्लेख है। W1 से तुलना करें।',
  F2: 'दिल्ली में रहने की अवधि और कागज़ों द्वारा कवर की गई अवधि दो अलग-अलग बातें हैं।',
  F3: 'बिजली, पानी, टेलीफोन बिल या गैस कनेक्शन रसीद सूचीबद्ध विकल्प हैं, पर अवधि भी स्पष्ट होनी चाहिए।',
  F4: 'पिछले 5 साल को कवर करने वाले किरायानामे (रेंट एग्रीमेंट) सूचीबद्ध विकल्प हैं।',
  F5: 'यह विकल्प केवल तब के लिए लिखा है जब निवास का कोई भी दस्तावेज़ उपलब्ध न हो।',
  F6: 'कोई कागज़ न होने पर सूचीबद्ध श्रेणियों में से दो गवाहों की प्रक्रिया विभाग के अधिकारी के समक्ष बताई गई है।',
  F7: 'गवाहों के पहचान-पत्र, निवास व अवधि के प्रमाण आवश्यक हैं; ऐप में गवाहों का विवरण न दें।',
  F8: 'FAQ में वार्षिक आय 1,00,000 रुपये से कम लिखी है। ऐप में सटीक आय न दें।',
  F9: 'FAQ में आयु 18 वर्ष से ऊपर लिखी है। जन्मतिथि साझा करने की आवश्यकता नहीं है।',
  F10: 'दस्तावेज़ों की जाँच और अंतिम निर्णय केवल ज़िला अधिकारी (WCD) करते हैं।',
  F11: 'केवल यह देखा जाता है कि आधार कार्ड उपलब्ध है या नहीं; नंबर कभी न बताएं।',
  F12: 'उम्र का प्रमाण तैयारी सूची का एक आवश्यक बिंदु है।',
  F13: 'पति के निधन का प्रमाण आवश्यक है; मृत्यु प्रमाणपत्र एकमात्र सूचीबद्ध विकल्प नहीं है।',
  F14: 'पिछले एक साल की बैंक पासबुक या स्टेटमेंट अलग से रखें।',
  F15: 'आवेदक की एक पासपोर्ट साइज फोटो आवश्यक सूची में है।',
  F16: 'आय की स्वघोषणा (सेल्फ-डिक्लेरेशन) की उपलब्धता जांचें।',
  F17: 'यदि लागू हो तो निजी तौर पर जांचें। ऐप जाति से जुड़ी जानकारी नहीं मांगता।',
  F18: 'यदि लागू हो तो निजी तौर पर जांचें। ऐप धर्म से जुड़ी जानकारी नहीं मांगता।',
  F19: 'दिल्ली की किसी बैंक में अकेले संचालन वाला आधार से जुड़ा खाता आवश्यक बताया गया है। खाता संख्या न दें।',
  F20: 'अन्य पेंशन या वित्तीय सहायता से जुड़े नियम की स्थिति अस्पष्ट होने पर कार्यालय से पूछें।',
  F21: 'आधिकारिक प्रक्रिया में स्व-सत्यापित स्कैन अपलोड करने का उल्लेख है; यहाँ कोई दस्तावेज़ अपलोड नहीं होता।',
  F22: 'आधिकारिक आवेदन दिल्ली ई-डिस्ट्रिक्ट पोर्टल पर होता है; यह ऐप केवल तैयारी के लिए है।',
  F23: 'सूची में अन्य स्पष्ट 5-वर्षीय निवास दस्तावेज़ का उल्लेख है, जिसकी पुष्टि केवल अधिकारी कर सकते हैं।',
  F24: 'जन्म प्रमाणपत्र उम्र के सबूत का एक सूचीबद्ध उदाहरण है।',
  F25: 'दो पड़ोसी एक सूचीबद्ध गवाह श्रेणी हैं; उनके नाम या नंबर यहाँ साझा न करें।',
  F26: 'दसवीं (मैट्रिक) का प्रमाणपत्र भी उम्र के सबूत के लिए सूचीबद्ध विकल्प है। सत्यापन विभाग करेगा।',
  D1: 'मृत्यु प्रमाणपत्र सूचीबद्ध विकल्पों में से एक है।',
  D2: 'श्मशान/दाह-संस्कार पर्ची (Cremation Slip) भी सूचीबद्ध विकल्प है; सत्यापन अधिकारी करते हैं।',
};

/**
 * Backward-compatible Delhi / Approved metadata importer (Section 1.2).
 * Preserves delhi-demo.json byte-for-byte while populating normalized ServiceMetadata.
 */
function buildEffectiveMetadata(pack: ServicePack): ServiceMetadata {
  if (pack.serviceMetadata) {
    return pack.serviceMetadata;
  }

  if (pack.mode === 'approved' && pack.approvedManifest) {
    return {
      country: 'IN',
      jurisdiction: pack.approvedManifest.jurisdiction,
      authorityEn: `${pack.approvedManifest.jurisdiction} competent authority`,
      authorityHi: `${pack.approvedManifest.jurisdiction} सक्षम प्राधिकरण`,
      serviceTitleEn: pack.approvedManifest.serviceNameEn,
      serviceTitleHi: pack.approvedManifest.serviceNameHi,
      officeNameEn: `${pack.approvedManifest.jurisdiction} designated office`,
      officeNameHi: `${pack.approvedManifest.jurisdiction} संबंधित कार्यालय`,
      variant: 'approved_primary',
      variantLabelEn: pack.approvedManifest.serviceNameEn,
      variantLabelHi: pack.approvedManifest.serviceNameHi,
      isSyntheticFictional: false,
      allowCombiningDocumentIntervals: false,
      detectionKeywords: [
        pack.approvedManifest.serviceNameEn.toLowerCase(),
        pack.approvedManifest.serviceNameHi,
      ],
      allowedPublicUrlPrefixes: [],
      unsupportedVariants: [],
      discriminatingQuestions: [],
    };
  }

  return {
    country: 'IN',
    jurisdiction: 'Delhi',
    authorityEn: 'Department of Women and Child Development, GNCTD',
    authorityHi: 'महिला एवं बाल विकास विभाग, दिल्ली सरकार',
    serviceTitleEn: 'Delhi widow pension',
    serviceTitleHi: 'दिल्ली विधवा पेंशन',
    officeNameEn: 'District Women and Child Development (WCD) office',
    officeNameHi: 'ज़िला महिला एवं बाल विकास (WCD) कार्यालय',
    variant: 'widow_new',
    variantLabelEn: 'New application · Widow category',
    variantLabelHi: 'नया आवेदन · विधवा श्रेणी',
    isSyntheticFictional: false,
    allowCombiningDocumentIntervals: true,
    detectionKeywords: [
      'widow pension',
      'vidhwa pension',
      'women in distress',
      'delhi pension',
      'विधवा पेंशन',
      'दिल्ली विधवा पेंशन',
    ],
    allowedPublicUrlPrefixes: ['https://wcd.delhi.gov.in/', 'https://edistrict.delhigovt.nic.in/'],
    passageHindiNotes: LEGACY_DELHI_HINDI_NOTES,
    unsupportedVariants: [],
    discriminatingQuestions: [],
    officialPortal: {
      verifiedHost: 'edistrict.delhigovt.nic.in',
      url: 'https://edistrict.delhigovt.nic.in/',
      isFictionalSimulator: false,
      naviHelpsWithEn:
        'Checking listed age, death-proof, and 5-year Delhi residence options and writing exact questions for the district WCD office.',
      naviHelpsWithHi:
        'आयु, मृत्यु प्रमाण और 5-वर्षीय दिल्ली निवास के विकल्पों की जाँच तथा ज़िला WCD कार्यालय से पूछने का सटीक प्रश्न।',
      userCompletesEn:
        'Signing in on Delhi e-District, uploading self-attested scans, and submitting the official application.',
      userCompletesHi:
        'दिल्ली ई-डिस्ट्रिक्ट पोर्टल पर साइन-इन, स्व-सत्यापित स्कैन अपलोड और आधिकारिक आवेदन जमा करना।',
      stepsEn: [
        'Clarify any unresolved residence gap with the District WCD Office first.',
        'Open edistrict.delhigovt.nic.in and sign in yourself.',
        'Upload self-attested copies of your verified documents and complete submission on the official portal.',
      ],
      stepsHi: [
        'किसी भी अस्पष्ट निवास अवधि के बारे में पहले ज़िला WCD कार्यालय से पुष्टि करें।',
        'edistrict.delhigovt.nic.in खोलें और स्वयं साइन-इन करें।',
        'स्व-सत्यापित दस्तावेज़ अपलोड कर आधिकारिक पोर्टल पर आवेदन पूरा करें।',
      ],
    },
  };
}

let cachedModule: LoadedServiceModule | null = null;
let cachedCacheKey: string | null = null;
const withdrawnVersions = new Set<string>();

export function computePackChecksum(rawJson: string): string {
  return createHash('sha256').update(rawJson, 'utf8').digest('hex');
}

export function withdrawPackVersion(packId: string, version: string): void {
  withdrawnVersions.add(`${packId}@${version}`);
  if (cachedModule && cachedModule.pack.id === packId && cachedModule.pack.version === version) {
    cachedModule = null;
    cachedCacheKey = null;
  }
}

export function isPackVersionWithdrawn(packId: string, version: string): boolean {
  return withdrawnVersions.has(`${packId}@${version}`);
}

export function clearPackCacheForTests(): void {
  cachedModule = null;
  cachedCacheKey = null;
  withdrawnVersions.clear();
}

export function validateAndIndexPack(
  rawObj: unknown,
  rawJsonForChecksum: string,
  expectedMode: PackMode | PackMode[],
  options?: { approvedExpectedId?: string; appOrigin?: string },
): LoadedServiceModule {
  const parsed = ServicePackSchema.safeParse(rawObj);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ServicePackError('INVALID_PACK_SCHEMA', `Service pack validation failed: ${details}`);
  }

  const pack = parsed.data;
  const allowedModes = Array.isArray(expectedMode) ? expectedMode : [expectedMode];
  if (!allowedModes.includes(pack.mode)) {
    throw new ServicePackError(
      'PACK_MODE_MISMATCH',
      `Expected pack mode "${allowedModes.join('|')}" but manifest has mode "${pack.mode}". Never falling back.`,
    );
  }

  if (isPackVersionWithdrawn(pack.id, pack.version)) {
    throw new ServicePackError(
      'PACK_VERSION_WITHDRAWN',
      `Service pack ${pack.id}@${pack.version} has been withdrawn.`,
    );
  }

  // NAVI-REPAIR.md Section 8: Reject placeholder snapshot hashes and future-dated checks in reviewed & approved modes
  if (pack.mode === 'reviewed' || pack.mode === 'approved') {
    const todayUtc = new Date().toISOString().slice(0, 10);
    for (const doc of pack.documents) {
      if (/^(?:([0-9a-f])\1{15,}|(?:deadbeef|cafebabe|12345678)+)$/i.test(doc.snapshotSHA256)) {
        throw new ServicePackError(
          'PLACEHOLDER_SNAPSHOT_HASH',
          `Document ${doc.id} in ${pack.id} uses a placeholder snapshotSHA256 digest.`,
        );
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.checked) || doc.checked > todayUtc) {
        throw new ServicePackError(
          'FUTURE_OR_INVALID_CHECKED_DATE',
          `Document ${doc.id} in ${pack.id} has an invalid or future checked date "${doc.checked}".`,
        );
      }
    }
  }

  if (allowedModes.length === 1 && allowedModes[0] === 'approved') {
    if (options?.approvedExpectedId && pack.id !== options.approvedExpectedId) {
      throw new ServicePackError(
        'PACK_ID_MISMATCH',
        `Approved pack ID "${pack.id}" does not match expected ID "${options.approvedExpectedId}".`,
      );
    }
    const origin = options?.appOrigin;
    if (!origin || !pack.approvedManifest?.deploymentAllowlist.includes(origin)) {
      throw new ServicePackError(
        'PACK_ORIGIN_NOT_ALLOWLISTED',
        `Current APP_ORIGIN is not authorized in approvedManifest.deploymentAllowlist.`,
      );
    }
    for (const doc of pack.documents) {
      if (
        pack.id !== 'delhi-wcd-widow-new' &&
        doc.scope.toLowerCase().includes('public illustration')
      ) {
        throw new ServicePackError(
          'DEMO_CONTENT_IN_APPROVED_PACK',
          `Approved pack contains unapproved public illustration document ${doc.id}.`,
        );
      }
    }
  }

  const checksum = computePackChecksum(rawJsonForChecksum);
  const passageMap = new Map<string, Passage>();
  for (const p of pack.passages) {
    passageMap.set(p.id, p);
  }
  const documentMap = new Map<string, SourceDocument>();
  for (const d of pack.documents) {
    documentMap.set(d.id, d);
  }
  const checklistMap = new Map<string, ChecklistRowDef>();
  for (const c of pack.checklist) {
    checklistMap.set(c.id, c);
  }

  const metadata = buildEffectiveMetadata(pack);

  return {
    pack,
    checksum,
    loadedAt: Date.now(),
    passageMap,
    documentMap,
    checklistMap,
    metadata,
    serviceTitleEn: metadata.serviceTitleEn,
    serviceTitleHi: metadata.serviceTitleHi,
    officeNameEn: metadata.officeNameEn,
    officeNameHi: metadata.officeNameHi,
  };
}

export function loadBundledPackFile(
  fileName: string,
  allowedModes: PackMode[],
): LoadedServiceModule {
  const targetPath = path.join(process.cwd(), 'src', 'services', 'packs', fileName);
  if (!existsSync(/*turbopackIgnore: true*/ targetPath)) {
    throw new ServicePackError('PACK_FILE_NOT_FOUND', `Bundled pack ${fileName} not found.`);
  }
  const rawJson = readFileSync(/*turbopackIgnore: true*/ targetPath, 'utf8');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    throw new ServicePackError('INVALID_PACK_JSON', `Pack file ${fileName} is not valid JSON.`);
  }
  return validateAndIndexPack(parsedJson, rawJson, allowedModes);
}

/**
 * Loads the primary competition / default demo service pack (retains 100% compatibility with existing callers).
 */
export function loadActiveServicePack(opts?: LoadPackOptions): LoadedServiceModule {
  const rawMode = (opts?.packMode ?? process.env.PACK_MODE ?? 'demo').trim();
  if (rawMode !== 'demo' && rawMode !== 'approved') {
    throw new ServicePackError(
      'UNKNOWN_PACK_MODE',
      `Invalid PACK_MODE "${rawMode}". Must be "demo" or "approved".`,
    );
  }

  if (opts?.rawPackOverride) {
    const rawStr = JSON.stringify(opts.rawPackOverride);
    return validateAndIndexPack(opts.rawPackOverride, rawStr, rawMode, {
      approvedExpectedId: opts.approvedExpectedId ?? process.env.APPROVED_PACK_EXPECTED_ID,
      appOrigin: opts.appOrigin ?? process.env.APP_ORIGIN,
    });
  }

  const approvedPath = (opts?.approvedPackPath ?? process.env.APPROVED_PACK_PATH ?? '').trim();
  const expectedId = (
    opts?.approvedExpectedId ??
    process.env.APPROVED_PACK_EXPECTED_ID ??
    ''
  ).trim();
  const appOrigin = (
    opts?.appOrigin ??
    process.env.APP_ORIGIN ??
    'http://127.0.0.1:3000'
  ).trim();

  const cacheKey = `${rawMode}:${approvedPath}:${expectedId}:${appOrigin}`;
  if (cachedModule && cachedCacheKey === cacheKey) {
    if (isPackVersionWithdrawn(cachedModule.pack.id, cachedModule.pack.version)) {
      cachedModule = null;
      cachedCacheKey = null;
      throw new ServicePackError('PACK_VERSION_WITHDRAWN', 'Active service pack was withdrawn.');
    }
    return cachedModule;
  }

  let targetPath: string;
  if (rawMode === 'approved') {
    if (!approvedPath) {
      throw new ServicePackError(
        'APPROVED_PACK_MISSING',
        'PACK_MODE=approved requires APPROVED_PACK_PATH. Failing closed without demo fallback.',
      );
    }
    targetPath = path.isAbsolute(approvedPath)
      ? approvedPath
      : path.resolve(/*turbopackIgnore: true*/ process.cwd(), approvedPath);
    if (!existsSync(/*turbopackIgnore: true*/ targetPath)) {
      throw new ServicePackError(
        'APPROVED_PACK_NOT_FOUND',
        'Configured APPROVED_PACK_PATH does not exist. Failing closed.',
      );
    }
  } else {
    targetPath = path.join(process.cwd(), 'src', 'services', 'packs', 'delhi-demo.json');
    if (!existsSync(/*turbopackIgnore: true*/ targetPath)) {
      throw new ServicePackError('DEMO_PACK_NOT_FOUND', 'Bundled delhi-demo.json not found.');
    }
  }

  const rawJson = readFileSync(/*turbopackIgnore: true*/ targetPath, 'utf8');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    throw new ServicePackError('INVALID_PACK_JSON', 'Service pack file is not valid JSON.');
  }

  const loaded = validateAndIndexPack(parsedJson, rawJson, rawMode, {
    approvedExpectedId: expectedId || undefined,
    appOrigin,
  });

  cachedModule = loaded;
  cachedCacheKey = cacheKey;
  return loaded;
}
