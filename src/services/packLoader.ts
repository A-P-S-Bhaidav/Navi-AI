import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  ServicePackSchema,
  type ServicePack,
  type Passage,
  type SourceDocument,
  type ChecklistRowDef,
} from './schema';

export type PackMode = 'demo' | 'approved';

export interface LoadedServiceModule {
  pack: ServicePack;
  checksum: string;
  loadedAt: number;
  passageMap: ReadonlyMap<string, Passage>;
  documentMap: ReadonlyMap<string, SourceDocument>;
  checklistMap: ReadonlyMap<string, ChecklistRowDef>;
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
  expectedMode: PackMode,
  options?: { approvedExpectedId?: string; appOrigin?: string },
): LoadedServiceModule {
  const parsed = ServicePackSchema.safeParse(rawObj);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ServicePackError('INVALID_PACK_SCHEMA', `Service pack validation failed: ${details}`);
  }

  const pack = parsed.data;
  if (pack.mode !== expectedMode) {
    throw new ServicePackError(
      'PACK_MODE_MISMATCH',
      `Expected pack mode "${expectedMode}" but manifest has mode "${pack.mode}". Never falling back.`,
    );
  }

  if (isPackVersionWithdrawn(pack.id, pack.version)) {
    throw new ServicePackError(
      'PACK_VERSION_WITHDRAWN',
      `Service pack ${pack.id}@${pack.version} has been withdrawn.`,
    );
  }

  if (expectedMode === 'approved') {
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
    // Guarantee zero leakage of Delhi demo documents or URLs in an unrelated approved pack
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

  const serviceTitleEn =
    pack.mode === 'approved' && pack.approvedManifest
      ? pack.approvedManifest.serviceNameEn
      : 'Delhi widow pension';
  const serviceTitleHi =
    pack.mode === 'approved' && pack.approvedManifest
      ? pack.approvedManifest.serviceNameHi
      : 'दिल्ली विधवा पेंशन';

  const officeNameEn =
    pack.mode === 'approved' && pack.approvedManifest
      ? `${pack.approvedManifest.jurisdiction} designated office`
      : 'District Women and Child Development (WCD) office';
  const officeNameHi =
    pack.mode === 'approved' && pack.approvedManifest
      ? `${pack.approvedManifest.jurisdiction} संबंधित कार्यालय`
      : 'ज़िला महिला एवं बाल विकास (WCD) कार्यालय';

  return {
    pack,
    checksum,
    loadedAt: Date.now(),
    passageMap,
    documentMap,
    checklistMap,
    serviceTitleEn,
    serviceTitleHi,
    officeNameEn,
    officeNameHi,
  };
}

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
    // Fail closed immediately — never touch delhi-demo.json in approved mode!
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
