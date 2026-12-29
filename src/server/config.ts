export type ProviderMode = 'fixture' | 'live';
export type StoreMode = 'memory' | 'redis';
export type PackMode = 'demo' | 'approved';
export type DeploymentPolicyMode = 'competition' | 'general' | 'simulation';
export type ReplyVerbosity = 'concise' | 'standard';

export const MICRO_INR_PER_INR = 1_000_000;

export interface SarvamBudgetConfig {
  projectBudgetMicroInr: number;
  judgingReserveMicroInr: number;
  unlockJudgingReserve: boolean;
  confirmedWalletBalanceMicroInr: number | null;
  devDailyCapMicroInr: number;
  caseWarnMicroInr: number;
  caseCapMicroInr: number;
  timezone: string;
  rateCard: string;
  defaultReply: ReplyVerbosity;
  staticCatalogVersion: string;
}

export interface FeatureGatesConfig {
  paidProviderKillSwitch: boolean;
  enablePaidSarvam: boolean;
  enableRemoteDocumentAi: boolean;
  enablePersonalUploads: boolean;
  enablePublicRetrieval: boolean;
  enablePortalExtension: boolean;
  allowApprovedUploads: boolean;
}

export interface ServerConfig {
  deploymentPolicy: DeploymentPolicyMode;
  packMode: PackMode;
  providerMode: ProviderMode;
  storeMode: StoreMode;
  appOrigin: string;
  practicePortalOrigin: string;
  databaseUrl: string;
  sessionSecret: string;
  sessionIdleTtlSeconds: number;
  sessionAbsoluteTtlSeconds: number;
  redisUrl: string;
  trustedProxyHops: number;
  gates: FeatureGatesConfig;
  sarvamBudget: SarvamBudgetConfig;
  sarvam: {
    apiKey: string;
    baseUrl: string;
    sttModel: string;
    sttMode: 'codemix' | 'transcribe' | 'verbatim' | 'translate' | 'translit';
    ttsModel: string;
    ttsSpeakerHi: string;
    ttsSpeakerEn: string;
    allowStaticPromptCache: boolean;
  };
  extractor: {
    vendor: 'gemini' | 'openai';
    geminiApiKey: string;
    geminiModel: string;
    geminiBaseUrl: string;
    openaiApiKey: string;
    openaiModel: string;
    openaiBaseUrl: string;
  };
  timeouts: {
    sttMs: number;
    extractMs: number;
    ttsMs: number;
    pdfMs: number;
    turnDeadlineMs: number;
  };
  limits: {
    maxAudioSecondsPerTurn: number;
    maxAudioBytesPerTurn: number;
    maxTextChars: number;
    maxSessionAudioSeconds: number;
    maxSessionTtsChars: number;
    maxSessionModelTokens: number;
    maxConcurrentPdfJobs: number;
    dailySpendCapInr: number;
    paidProviderKillSwitch: boolean;
  };
}

export class ConfigValidationError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ConfigValidationError';
    this.code = code;
  }
}

function cleanEnv(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^["']+|["']+$/g, '').trim();
}

export function parseStrictBoolean(raw: string | undefined, defaultValue: boolean): boolean {
  const val = cleanEnv(raw).toLowerCase();
  if (!val) return defaultValue;
  if (val === 'true' || val === '1' || val === 'yes') return true;
  if (val === 'false' || val === '0' || val === 'no') return false;
  throw new ConfigValidationError(
    'INVALID_BOOLEAN_CONFIG',
    `Invalid boolean configuration value "${val}". Expected "true" or "false".`,
  );
}

function intEnvFromSource(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  opts?: { min?: number; rejectInvalid?: boolean },
): number {
  const raw = cleanEnv(env[name]);
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) {
    if (opts?.rejectInvalid) {
      throw new ConfigValidationError(
        'INVALID_NUMERIC_CONFIG',
        `${name} must be a non-negative integer.`,
      );
    }
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < (opts?.min ?? 0)) {
    if (opts?.rejectInvalid) {
      throw new ConfigValidationError(
        'INVALID_NUMERIC_CONFIG',
        `${name} must be >= ${opts?.min ?? 0}.`,
      );
    }
    return fallback;
  }
  return parsed;
}

function inrToMicroInrEnv(
  env: Record<string, string | undefined>,
  name: string,
  defaultInr: number,
  opts?: { allowEmptyNull?: boolean },
): number | null {
  const raw = cleanEnv(env[name]);
  if (!raw) {
    return opts?.allowEmptyNull ? null : Math.round(defaultInr * MICRO_INR_PER_INR);
  }
  // Invalid or negative budget strings NEVER mean unlimited (Section 10.6)
  if (!/^\d+(?:\.\d{1,6})?$/.test(raw)) {
    throw new ConfigValidationError(
      'INVALID_BUDGET_CONFIG',
      `${name} must be a valid non-negative rupee number (received "${raw}"). Invalid budget fields never mean unlimited.`,
    );
  }
  const val = Number.parseFloat(raw);
  if (!Number.isFinite(val) || val < 0) {
    throw new ConfigValidationError(
      'INVALID_BUDGET_CONFIG',
      `${name} must be a finite non-negative rupee amount.`,
    );
  }
  return Math.round(val * MICRO_INR_PER_INR);
}

function normalizeGeminiModel(raw: string | undefined): string {
  const cleaned = cleanEnv(raw);
  if (!cleaned || cleaned === 'gemini-2.5-flash') {
    return 'gemini-3.5-flash-lite';
  }
  return cleaned;
}

function normalizeRedisUrl(raw: string): string {
  let cleaned = cleanEnv(raw);
  const cliMatch = cleaned.match(/-u\s+(rediss?:\/\/\S+)/i);
  if (cliMatch?.[1]) {
    cleaned = cliMatch[1];
  }
  if (cleaned.startsWith('redis://') && cleaned.includes('.upstash.io')) {
    cleaned = 'rediss://' + cleaned.slice('redis://'.length);
  }
  return cleaned;
}

export function getServerConfig(envOverride?: Record<string, string | undefined>): ServerConfig {
  const env: Record<string, string | undefined> = envOverride
    ? { ...process.env, ...envOverride }
    : process.env;

  const packMode = (cleanEnv(env.PACK_MODE) || 'demo') as PackMode;
  if (packMode !== 'demo' && packMode !== 'approved') {
    throw new ConfigValidationError('INVALID_PACK_MODE', 'PACK_MODE must be "demo" or "approved".');
  }

  const rawPolicy = cleanEnv(env.DEPLOYMENT_POLICY);
  let deploymentPolicy: DeploymentPolicyMode =
    rawPolicy === 'competition' || rawPolicy === 'general' || rawPolicy === 'simulation'
      ? rawPolicy
      : packMode === 'approved'
        ? 'competition'
        : 'general';

  if (rawPolicy && !['competition', 'general', 'simulation'].includes(rawPolicy)) {
    throw new ConfigValidationError(
      'INVALID_DEPLOYMENT_POLICY',
      'DEPLOYMENT_POLICY must be "competition", "general", or "simulation".',
    );
  }

  // PACK_MODE=approved always enforces competition policy — never general or simulation
  if (packMode === 'approved' && deploymentPolicy !== 'competition') {
    throw new ConfigValidationError(
      'POLICY_CONFLICT_APPROVED_PACK',
      'PACK_MODE=approved cannot run under general or simulation deployment policy.',
    );
  }

  const providerMode = (cleanEnv(env.PROVIDER_MODE) || 'fixture') as ProviderMode;
  if (providerMode !== 'fixture' && providerMode !== 'live') {
    throw new ConfigValidationError(
      'INVALID_PROVIDER_MODE',
      'PROVIDER_MODE must be "fixture" or "live".',
    );
  }

  const storeMode = (cleanEnv(env.STORE_MODE) || 'memory') as StoreMode;
  if (storeMode !== 'memory' && storeMode !== 'redis') {
    throw new ConfigValidationError('INVALID_STORE_MODE', 'STORE_MODE must be "memory" or "redis".');
  }

  const isBuildPhase = env.BUILD_PHASE === 'true' || env.NEXT_PHASE === 'phase-production-build';
  const isProdRuntime =
    env.NODE_ENV === 'production' && !isBuildPhase && env.ALLOW_DEMO_IN_START !== 'true';

  if (packMode === 'approved') {
    if (storeMode === 'memory') {
      throw new ConfigValidationError(
        'MEMORY_STORE_FORBIDDEN_IN_APPROVED',
        'Approved mode rejects STORE_MODE=memory. Configure Redis.',
      );
    }
    if (providerMode === 'fixture') {
      throw new ConfigValidationError(
        'FIXTURE_FORBIDDEN_IN_APPROVED',
        'Approved mode rejects PROVIDER_MODE=fixture.',
      );
    }
  }

  if (isProdRuntime && storeMode === 'memory') {
    throw new ConfigValidationError(
      'MEMORY_STORE_FORBIDDEN_IN_PRODUCTION',
      'Production server rejects STORE_MODE=memory unless explicitly started via start:demo.',
    );
  }

  // Eliminate demo secret fallback in non-demo or production builds (Section 11.2)
  const sessionSecret = cleanEnv(
    env.SESSION_SECRET ??
      (packMode === 'demo' && providerMode === 'fixture' && !isProdRuntime
        ? 'local-dev-demo-only-ephemeral-secret-32chars'
        : ''),
  );

  if (sessionSecret.length < 32) {
    throw new ConfigValidationError(
      'WEAK_SESSION_SECRET',
      'SESSION_SECRET must be configured with at least 32 characters.',
    );
  }

  const vercelAutoOrigin = env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${cleanEnv(env.VERCEL_PROJECT_PRODUCTION_URL)}`
    : env.VERCEL_URL
      ? `https://${cleanEnv(env.VERCEL_URL)}`
      : undefined;
  const appOrigin = (cleanEnv(env.APP_ORIGIN) || vercelAutoOrigin || 'http://127.0.0.1:3000').replace(
    /\/+$/,
    '',
  );

  // Global kill switch defaults to false ONLY when PROVIDER_MODE=live AND PAID_PROVIDER_KILL_SWITCH is not set to true;
  // if PAID_PROVIDER_KILL_SWITCH=true is set, it ALWAYS wins over everything (Section 10.6)!
  const paidProviderKillSwitch = parseStrictBoolean(env.PAID_PROVIDER_KILL_SWITCH, false);
  const enablePaidSarvam = paidProviderKillSwitch
    ? false
    : parseStrictBoolean(env.ENABLE_PAID_SARVAM, providerMode === 'live');
  const enableRemoteDocumentAi =
    paidProviderKillSwitch || deploymentPolicy === 'competition'
      ? false
      : parseStrictBoolean(env.ENABLE_REMOTE_DOCUMENT_AI, false);
  const allowApprovedUploads = parseStrictBoolean(env.ALLOW_APPROVED_UPLOADS, false);
  const enablePersonalUploads =
    deploymentPolicy === 'competition'
      ? allowApprovedUploads
      : parseStrictBoolean(env.ENABLE_PERSONAL_UPLOADS, false);
  const enablePublicRetrieval =
    deploymentPolicy === 'competition'
      ? false
      : parseStrictBoolean(env.ENABLE_PUBLIC_RETRIEVAL, true);
  const enablePortalExtension =
    deploymentPolicy === 'competition'
      ? false
      : parseStrictBoolean(env.ENABLE_PORTAL_EXTENSION, true);

  const sarvamApiKey = cleanEnv(env.SARVAM_API_KEY);
  const extractorVendor = (cleanEnv(env.EXTRACTOR_VENDOR) === 'openai'
    ? 'openai'
    : 'gemini') as 'gemini' | 'openai';
  const geminiApiKey = cleanEnv(env.GEMINI_API_KEY);
  const openaiApiKey = cleanEnv(env.OPENAI_API_KEY);

  if (providerMode === 'live' && !isBuildPhase && !paidProviderKillSwitch) {
    if (enablePaidSarvam && !sarvamApiKey) {
      throw new ConfigValidationError(
        'MISSING_SARVAM_API_KEY',
        'PROVIDER_MODE=live with ENABLE_PAID_SARVAM=true requires SARVAM_API_KEY.',
      );
    }
    if (extractorVendor === 'gemini' && !geminiApiKey) {
      throw new ConfigValidationError(
        'MISSING_GEMINI_API_KEY',
        'PROVIDER_MODE=live with EXTRACTOR_VENDOR=gemini requires GEMINI_API_KEY.',
      );
    }
    if (extractorVendor === 'openai' && !openaiApiKey) {
      throw new ConfigValidationError(
        'MISSING_OPENAI_API_KEY',
        'PROVIDER_MODE=live with EXTRACTOR_VENDOR=openai requires OPENAI_API_KEY.',
      );
    }
  }

  // Default 10-minute idle timeout (600s) for general private conversations (Section 2 & 6)
  const defaultIdleTtl = 600;
  const sessionIdleTtlSeconds = intEnvFromSource(
    env,
    'SESSION_IDLE_TTL_SECONDS',
    defaultIdleTtl,
    { min: 60, rejectInvalid: true },
  );
  const sessionAbsoluteTtlSeconds = intEnvFromSource(
    env,
    'SESSION_ABSOLUTE_TTL_SECONDS',
    3600,
    { min: sessionIdleTtlSeconds, rejectInvalid: true },
  );

  const projectBudgetMicroInr = inrToMicroInrEnv(env, 'SARVAM_PROJECT_BUDGET_INR', 1000)!;
  const judgingReserveMicroInr = inrToMicroInrEnv(env, 'SARVAM_JUDGING_RESERVE_INR', 200)!;
  const confirmedWalletBalanceMicroInr = inrToMicroInrEnv(
    env,
    'SARVAM_CONFIRMED_WALLET_BALANCE_INR',
    0,
    { allowEmptyNull: true },
  );
  const devDailyCapMicroInr = inrToMicroInrEnv(env, 'SARVAM_DEV_DAILY_CAP_INR', 25)!;
  const caseWarnMicroInr = inrToMicroInrEnv(env, 'SARVAM_CASE_WARN_INR', 5)!;
  const caseCapMicroInr = inrToMicroInrEnv(env, 'SARVAM_CASE_CAP_INR', 8)!;
  const dailySpendCapMicroInr = inrToMicroInrEnv(env, 'DAILY_SPEND_CAP_INR', 250)!;

  const rawDefaultReply = cleanEnv(env.SARVAM_DEFAULT_REPLY) || 'concise';
  if (rawDefaultReply !== 'concise' && rawDefaultReply !== 'standard') {
    throw new ConfigValidationError(
      'INVALID_DEFAULT_REPLY',
      'SARVAM_DEFAULT_REPLY must be "concise" or "standard".',
    );
  }

  return {
    deploymentPolicy,
    packMode,
    providerMode,
    storeMode,
    appOrigin,
    practicePortalOrigin: (
      cleanEnv(env.PRACTICE_PORTAL_ORIGIN) || 'http://127.0.0.1:3200'
    ).replace(/\/+$/, ''),
    databaseUrl: cleanEnv(env.DATABASE_URL),
    sessionSecret,
    sessionIdleTtlSeconds,
    sessionAbsoluteTtlSeconds,
    redisUrl: normalizeRedisUrl(env.REDIS_URL ?? 'redis://127.0.0.1:6379'),
    trustedProxyHops: intEnvFromSource(env, 'TRUSTED_PROXY_HOPS', 0),
    gates: {
      paidProviderKillSwitch,
      enablePaidSarvam,
      enableRemoteDocumentAi,
      enablePersonalUploads,
      enablePublicRetrieval,
      enablePortalExtension,
      allowApprovedUploads,
    },
    sarvamBudget: {
      projectBudgetMicroInr,
      judgingReserveMicroInr,
      unlockJudgingReserve: parseStrictBoolean(env.UNLOCK_JUDGING_RESERVE, false),
      confirmedWalletBalanceMicroInr,
      devDailyCapMicroInr,
      caseWarnMicroInr,
      caseCapMicroInr,
      timezone: cleanEnv(env.SARVAM_BUDGET_TIMEZONE) || 'Asia/Kolkata',
      rateCard: cleanEnv(env.SARVAM_RATE_CARD) || 'payg-voice-v1',
      defaultReply: rawDefaultReply,
      staticCatalogVersion: cleanEnv(env.SARVAM_STATIC_CATALOG_VERSION) || 'v1',
    },
    sarvam: {
      apiKey: sarvamApiKey,
      baseUrl: (cleanEnv(env.SARVAM_API_BASE_URL) || 'https://api.sarvam.ai').replace(/\/+$/, ''),
      sttModel: cleanEnv(env.SARVAM_STT_MODEL) || 'saaras:v4',
      sttMode:
        ((cleanEnv(env.SARVAM_STT_MODE) || 'codemix') as
          | 'codemix'
          | 'transcribe'
          | 'verbatim'
          | 'translate'
          | 'translit') || 'codemix',
      ttsModel: cleanEnv(env.SARVAM_TTS_MODEL) || 'bulbul:v4-flash',
      ttsSpeakerHi: cleanEnv(env.SARVAM_TTS_SPEAKER_HI) || 'kavya_hi_conversational',
      ttsSpeakerEn: cleanEnv(env.SARVAM_TTS_SPEAKER_EN) || 'simran_en_customer',
      allowStaticPromptCache: parseStrictBoolean(env.SARVAM_ALLOW_STATIC_PROMPT_CACHE, false),
    },
    extractor: {
      vendor: extractorVendor,
      geminiApiKey,
      geminiModel: normalizeGeminiModel(env.GEMINI_MODEL),
      geminiBaseUrl: (
        cleanEnv(env.GEMINI_BASE_URL) || 'https://generativelanguage.googleapis.com'
      ).replace(/\/+$/, ''),
      openaiApiKey,
      openaiModel: cleanEnv(env.OPENAI_MODEL) || 'gpt-4o-mini',
      openaiBaseUrl: (cleanEnv(env.OPENAI_BASE_URL) || 'https://api.openai.com').replace(
        /\/+$/,
        '',
      ),
    },
    timeouts: {
      sttMs: intEnvFromSource(env, 'STT_TIMEOUT_MS', 8000),
      extractMs: intEnvFromSource(env, 'EXTRACT_TIMEOUT_MS', 6500),
      ttsMs: intEnvFromSource(env, 'TTS_TIMEOUT_MS', 8000),
      pdfMs: intEnvFromSource(env, 'PDF_TIMEOUT_MS', 10000),
      turnDeadlineMs: intEnvFromSource(env, 'TURN_DEADLINE_MS', 16000),
    },
    limits: {
      maxAudioSecondsPerTurn: intEnvFromSource(env, 'MAX_AUDIO_SECONDS_PER_TURN', 25),
      maxAudioBytesPerTurn: intEnvFromSource(env, 'MAX_AUDIO_BYTES_PER_TURN', 4 * 1024 * 1024),
      maxTextChars: 1000,
      maxSessionAudioSeconds: intEnvFromSource(env, 'MAX_SESSION_AUDIO_SECONDS', 300),
      maxSessionTtsChars: intEnvFromSource(env, 'MAX_SESSION_TTS_CHARS', 12000),
      maxSessionModelTokens: intEnvFromSource(env, 'MAX_SESSION_MODEL_TOKENS', 25000),
      maxConcurrentPdfJobs: intEnvFromSource(env, 'MAX_CONCURRENT_PDF_JOBS', 2),
      dailySpendCapInr: dailySpendCapMicroInr / MICRO_INR_PER_INR,
      paidProviderKillSwitch,
    },
  };
}
