export type ProviderMode = 'fixture' | 'live';
export type StoreMode = 'memory' | 'redis';
export type PackMode = 'demo' | 'approved';

export interface ServerConfig {
  packMode: PackMode;
  providerMode: ProviderMode;
  storeMode: StoreMode;
  appOrigin: string;
  sessionSecret: string;
  sessionIdleTtlSeconds: number;
  sessionAbsoluteTtlSeconds: number;
  redisUrl: string;
  trustedProxyHops: number;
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
    openaiApiKey: string;
    openaiModel: string;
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

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function cleanEnv(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^["']+|["']+$/g, '').trim();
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
  // Upstash requires TLS (rediss://); auto-upgrade redis://*.upstash.io to rediss://
  if (cleaned.startsWith('redis://') && cleaned.includes('.upstash.io')) {
    cleaned = 'rediss://' + cleaned.slice('redis://'.length);
  }
  return cleaned;
}

function floatEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function getServerConfig(envOverride?: Record<string, string | undefined>): ServerConfig {
  const env = envOverride ? { ...process.env, ...envOverride } : process.env;

  const packMode = (env.PACK_MODE ?? 'demo').trim() as PackMode;
  if (packMode !== 'demo' && packMode !== 'approved') {
    throw new ConfigValidationError('INVALID_PACK_MODE', 'PACK_MODE must be "demo" or "approved".');
  }

  const providerMode = (env.PROVIDER_MODE ?? 'fixture').trim() as ProviderMode;
  if (providerMode !== 'fixture' && providerMode !== 'live') {
    throw new ConfigValidationError(
      'INVALID_PROVIDER_MODE',
      'PROVIDER_MODE must be "fixture" or "live".',
    );
  }

  const storeMode = (env.STORE_MODE ?? 'memory').trim() as StoreMode;
  if (storeMode !== 'memory' && storeMode !== 'redis') {
    throw new ConfigValidationError('INVALID_STORE_MODE', 'STORE_MODE must be "memory" or "redis".');
  }

  const isBuildPhase = env.BUILD_PHASE === 'true' || env.NEXT_PHASE === 'phase-production-build';
  const isProdRuntime =
    env.NODE_ENV === 'production' && !isBuildPhase && env.ALLOW_DEMO_IN_START !== 'true';

  // Fail-closed invariants (Section 0.1 & Section 2)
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
    ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
    : env.VERCEL_URL
      ? `https://${env.VERCEL_URL.trim()}`
      : undefined;
  const appOrigin = (env.APP_ORIGIN ?? vercelAutoOrigin ?? 'http://127.0.0.1:3000')
    .trim()
    .replace(/\/+$/, '');

  const sarvamApiKey = cleanEnv(env.SARVAM_API_KEY);
  const extractorVendor = (cleanEnv(env.EXTRACTOR_VENDOR) === 'openai'
    ? 'openai'
    : 'gemini') as 'gemini' | 'openai';
  const geminiApiKey = cleanEnv(env.GEMINI_API_KEY);
  const openaiApiKey = cleanEnv(env.OPENAI_API_KEY);

  if (providerMode === 'live' && !isBuildPhase) {
    if (!sarvamApiKey) {
      throw new ConfigValidationError(
        'MISSING_SARVAM_API_KEY',
        'PROVIDER_MODE=live requires SARVAM_API_KEY.',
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

  return {
    packMode,
    providerMode,
    storeMode,
    appOrigin,
    sessionSecret,
    sessionIdleTtlSeconds: intEnv('SESSION_IDLE_TTL_SECONDS', 1200),
    sessionAbsoluteTtlSeconds: intEnv('SESSION_ABSOLUTE_TTL_SECONDS', 3600),
    redisUrl: normalizeRedisUrl(env.REDIS_URL ?? 'redis://127.0.0.1:6379'),
    trustedProxyHops: intEnv('TRUSTED_PROXY_HOPS', 0),
    sarvam: {
      apiKey: sarvamApiKey,
      baseUrl: (env.SARVAM_API_BASE_URL ?? 'https://api.sarvam.ai').trim().replace(/\/+$/, ''),
      sttModel: (env.SARVAM_STT_MODEL ?? 'saaras:v4').trim(),
      sttMode: ((env.SARVAM_STT_MODE ?? 'codemix').trim() as 'codemix') || 'codemix',
      ttsModel: (env.SARVAM_TTS_MODEL ?? 'bulbul:v4-flash').trim(),
      ttsSpeakerHi: (env.SARVAM_TTS_SPEAKER_HI ?? 'kavya_hi_conversational').trim(),
      ttsSpeakerEn: (env.SARVAM_TTS_SPEAKER_EN ?? 'simran_en_customer').trim(),
      allowStaticPromptCache: env.SARVAM_ALLOW_STATIC_PROMPT_CACHE === 'true',
    },
    extractor: {
      vendor: extractorVendor,
      geminiApiKey,
      geminiModel: normalizeGeminiModel(env.GEMINI_MODEL),
      openaiApiKey,
      openaiModel: cleanEnv(env.OPENAI_MODEL) || 'gpt-4o-mini',
    },
    timeouts: {
      sttMs: intEnv('STT_TIMEOUT_MS', 8000),
      extractMs: intEnv('EXTRACT_TIMEOUT_MS', 6500),
      ttsMs: intEnv('TTS_TIMEOUT_MS', 8000),
      pdfMs: intEnv('PDF_TIMEOUT_MS', 10000),
      turnDeadlineMs: intEnv('TURN_DEADLINE_MS', 16000),
    },
    limits: {
      maxAudioSecondsPerTurn: intEnv('MAX_AUDIO_SECONDS_PER_TURN', 25),
      maxAudioBytesPerTurn: intEnv('MAX_AUDIO_BYTES_PER_TURN', 4 * 1024 * 1024),
      maxTextChars: 1000,
      maxSessionAudioSeconds: intEnv('MAX_SESSION_AUDIO_SECONDS', 300),
      maxSessionTtsChars: intEnv('MAX_SESSION_TTS_CHARS', 12000),
      maxSessionModelTokens: intEnv('MAX_SESSION_MODEL_TOKENS', 25000),
      maxConcurrentPdfJobs: intEnv('MAX_CONCURRENT_PDF_JOBS', 2),
      dailySpendCapInr: floatEnv('DAILY_SPEND_CAP_INR', 250),
      paidProviderKillSwitch: env.PAID_PROVIDER_KILL_SWITCH === 'true',
    },
  };
}
