import Redis from 'ioredis';
import type { CaseState } from '@/domain/types';
import { getServerConfig, type ServerConfig } from './config';

export interface SessionUsageBudget {
  cumulativeAudioSeconds: number;
  cumulativeTtsChars: number;
  cumulativeModelTokens: number;
  estimatedSpendInr: number;
}

export interface StoredSessionRecord {
  sessionHash: string;
  createdAtMs: number;
  lastActiveAtMs: number;
  absoluteExpiresAtMs: number;
  consentAcceptedAtMs: number;
  state: CaseState;
  multiTask?: import('@/domain/multiTaskEngine').MultiTaskSessionContainer;
  chatThread?: import('@/server/turnOrchestrator').ConversationThreadState;
  permittedResponses: Record<
    string,
    {
      revision: number;
      textHi: string;
      textEn: string;
      conciseHi: string;
      conciseEn: string;
      createdAtMs: number;
    }
  >;
  usage: SessionUsageBudget;
}

export interface SessionLifecycleStatus {
  nowMs: number;
  idleExpiresAtMs: number;
  absoluteExpiresAtMs: number;
  effectiveExpiresAtMs: number;
  idleWarningAtMs: number;
  isIdleWarningActive: boolean;
  isExpired: boolean;
  remainingSeconds: number;
}

export function computeSessionLifecycleStatus(
  record: Pick<StoredSessionRecord, 'lastActiveAtMs' | 'absoluteExpiresAtMs'>,
  idleTtlMs: number,
  nowMs = Date.now(),
  warningLeadMs = 60_000,
): SessionLifecycleStatus {
  const idleExpiresAtMs = Math.min(record.absoluteExpiresAtMs, record.lastActiveAtMs + idleTtlMs);
  const effectiveExpiresAtMs = idleExpiresAtMs;
  const idleWarningAtMs = Math.max(record.lastActiveAtMs, effectiveExpiresAtMs - warningLeadMs);
  const isExpired = nowMs >= effectiveExpiresAtMs;
  const isIdleWarningActive = !isExpired && nowMs >= idleWarningAtMs;
  const remainingSeconds = isExpired ? 0 : Math.ceil((effectiveExpiresAtMs - nowMs) / 1000);

  return {
    nowMs,
    idleExpiresAtMs,
    absoluteExpiresAtMs: record.absoluteExpiresAtMs,
    effectiveExpiresAtMs,
    idleWarningAtMs,
    isIdleWarningActive,
    isExpired,
    remainingSeconds,
  };
}

export interface IdempotencyRecord {
  fingerprint: string;
  statusCode: number;
  responseJson: string;
  createdAtMs: number;
}

export type RateLimitOperation =
  | 'session_create'
  | 'turn'
  | 'action_or_source'
  | 'voice_tts'
  | 'pdf_export'
  | 'audio_export';

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export class StoreUnavailableError extends Error {
  constructor(message = 'Session store is temporarily unavailable.') {
    super(message);
    this.name = 'StoreUnavailableError';
  }
}

export class RevisionConflictError extends Error {
  public readonly currentRevision: number;
  constructor(currentRevision: number, message = 'Stale session revision.') {
    super(message);
    this.name = 'RevisionConflictError';
    this.currentRevision = currentRevision;
  }
}

export class SessionRevokedOrExpiredError extends Error {
  constructor(message = 'Session has expired or was cleared.') {
    super(message);
    this.name = 'SessionRevokedOrExpiredError';
  }
}

export interface SessionStore {
  readonly mode: 'memory' | 'redis';
  ping(): Promise<boolean>;
  createSession(record: StoredSessionRecord): Promise<void>;
  getSession(sessionHash: string, touchIdle?: boolean): Promise<StoredSessionRecord | null>;
  touchDeliberateActivity(sessionHash: string): Promise<StoredSessionRecord | null>;
  saveSessionCAS(
    sessionHash: string,
    expectedRevision: number,
    updated: StoredSessionRecord,
    options?: { extendIdle?: boolean },
  ): Promise<void>;
  deleteSession(sessionHash: string): Promise<void>;
  isRevoked(sessionHash: string): Promise<boolean>;
  acquireTurnLock(sessionHash: string, ttlMs?: number): Promise<string | null>;
  releaseTurnLock(sessionHash: string, lockToken: string): Promise<void>;
  acquireExportSlot(sessionHash: string, kind: 'pdf' | 'audio'): Promise<boolean>;
  releaseExportSlot(sessionHash: string, kind: 'pdf' | 'audio'): Promise<void>;
  getIdempotency(sessionHash: string, requestId: string): Promise<IdempotencyRecord | null>;
  setIdempotency(
    sessionHash: string,
    requestId: string,
    record: IdempotencyRecord,
  ): Promise<void>;
  checkRateLimit(
    op: RateLimitOperation,
    sessionHash: string | null,
    networkKey: string,
  ): Promise<RateLimitDecision>;
  recordDailySpend(amountInr: number): Promise<number>;
  getDailySpend(): Promise<number>;
}

interface BucketPolicy {
  sessionCapacity?: number;
  sessionRefillPerSec?: number;
  networkCapacity: number;
  networkRefillPerSec: number;
}

// Section 6.2 Rate-limiting policies
const RATE_POLICIES: Record<RateLimitOperation, BucketPolicy> = {
  session_create: {
    networkCapacity: 12,
    networkRefillPerSec: 12 / 600, // 12 per 10 minutes
  },
  turn: {
    sessionCapacity: 20, // 20 per minute (handles bursts safely)
    sessionRefillPerSec: 20 / 60,
    networkCapacity: 90,
    networkRefillPerSec: 90 / 60,
  },
  action_or_source: {
    sessionCapacity: 90,
    sessionRefillPerSec: 90 / 60,
    networkCapacity: 300,
    networkRefillPerSec: 300 / 60,
  },
  voice_tts: {
    sessionCapacity: 25,
    sessionRefillPerSec: 25 / 60,
    networkCapacity: 120,
    networkRefillPerSec: 120 / 60,
  },
  pdf_export: {
    sessionCapacity: 3,
    sessionRefillPerSec: 3 / 300, // 3 per 5 minutes
    networkCapacity: 20,
    networkRefillPerSec: 20 / 300,
  },
  audio_export: {
    sessionCapacity: 3,
    sessionRefillPerSec: 3 / 300, // 3 per 5 minutes (C07)
    networkCapacity: 20,
    networkRefillPerSec: 20 / 300,
  },
};

interface TokenBucketState {
  tokens: number;
  lastRefillMs: number;
}

export class MemorySessionStore implements SessionStore {
  public readonly mode = 'memory' as const;
  private readonly maxSessions = 500;
  private readonly idleTtlMs: number;
  private readonly clock: () => number;
  private readonly sessions = new Map<string, StoredSessionRecord>();
  private readonly revoked = new Map<string, number>(); // sessionHash -> expiresAtMs
  private readonly locks = new Map<string, { token: string; expiresAtMs: number }>();
  private readonly exportLocks = new Map<string, number>();
  private readonly idempotency = new Map<string, { rec: IdempotencyRecord; expiresAtMs: number }>();
  private readonly buckets = new Map<string, TokenBucketState>();
  private dailySpend = { dayKey: '', totalInr: 0 };
  private simulatedOutage = false;

  constructor(config: ServerConfig, clock: () => number = () => Date.now()) {
    this.idleTtlMs = config.sessionIdleTtlSeconds * 1000;
    this.clock = clock;
  }

  public setSimulatedOutageForTests(offline: boolean): void {
    this.simulatedOutage = offline;
  }

  private assertHealthy(): void {
    if (this.simulatedOutage) {
      throw new StoreUnavailableError('Session store is unreachable.');
    }
  }

  private pruneNow(): void {
    const now = this.clock();
    for (const [k, s] of this.sessions) {
      if (now >= s.absoluteExpiresAtMs || now - s.lastActiveAtMs >= this.idleTtlMs) {
        this.sessions.delete(k);
      }
    }
    for (const [k, exp] of this.revoked) {
      if (now >= exp) this.revoked.delete(k);
    }
    for (const [k, l] of this.locks) {
      if (now >= l.expiresAtMs) this.locks.delete(k);
    }
    for (const [k, idem] of this.idempotency) {
      if (now >= idem.expiresAtMs) this.idempotency.delete(k);
    }
  }

  async ping(): Promise<boolean> {
    return !this.simulatedOutage;
  }

  async isRevoked(sessionHash: string): Promise<boolean> {
    this.pruneNow();
    return this.revoked.has(sessionHash);
  }

  async createSession(record: StoredSessionRecord): Promise<void> {
    this.assertHealthy();
    this.pruneNow();
    if (this.sessions.size >= this.maxSessions) {
      // Evict oldest idle session
      let oldestKey: string | null = null;
      let oldestActive = Infinity;
      for (const [k, v] of this.sessions) {
        if (v.lastActiveAtMs < oldestActive) {
          oldestActive = v.lastActiveAtMs;
          oldestKey = k;
        }
      }
      if (oldestKey) this.sessions.delete(oldestKey);
    }
    this.sessions.set(record.sessionHash, structuredClone(record));
  }

  async getSession(sessionHash: string, touchIdle = false): Promise<StoredSessionRecord | null> {
    this.assertHealthy();
    this.pruneNow();
    if (this.revoked.has(sessionHash)) {
      return null;
    }
    const existing = this.sessions.get(sessionHash);
    if (!existing) return null;
    const now = this.clock();
    if (now >= existing.absoluteExpiresAtMs || now - existing.lastActiveAtMs >= this.idleTtlMs) {
      this.sessions.delete(sessionHash);
      return null;
    }
    if (touchIdle) {
      existing.lastActiveAtMs = Math.min(now, existing.absoluteExpiresAtMs);
    }
    return structuredClone(existing);
  }

  async touchDeliberateActivity(sessionHash: string): Promise<StoredSessionRecord | null> {
    return this.getSession(sessionHash, true);
  }

  async saveSessionCAS(
    sessionHash: string,
    expectedRevision: number,
    updated: StoredSessionRecord,
    options?: { extendIdle?: boolean },
  ): Promise<void> {
    this.assertHealthy();
    this.pruneNow();
    if (this.revoked.has(sessionHash)) {
      throw new SessionRevokedOrExpiredError('Cannot update a cleared session.');
    }
    const current = this.sessions.get(sessionHash);
    if (!current) {
      throw new SessionRevokedOrExpiredError('Session expired during processing.');
    }
    const now = this.clock();
    if (now >= current.absoluteExpiresAtMs || now - current.lastActiveAtMs >= this.idleTtlMs) {
      this.sessions.delete(sessionHash);
      throw new SessionRevokedOrExpiredError('Session expired at boundary.');
    }
    if (current.state.revision !== expectedRevision) {
      throw new RevisionConflictError(current.state.revision);
    }
    const copy = structuredClone(updated);
    const shouldExtendIdle = options?.extendIdle ?? true;
    copy.lastActiveAtMs = shouldExtendIdle
      ? Math.min(now, copy.absoluteExpiresAtMs)
      : current.lastActiveAtMs;

    // Bound stored permittedResponses to latest 6 revisions
    const respKeys = Object.keys(copy.permittedResponses);
    if (respKeys.length > 6) {
      const sorted = respKeys.sort(
        (a, b) =>
          (copy.permittedResponses[a]?.revision ?? 0) -
          (copy.permittedResponses[b]?.revision ?? 0),
      );
      for (const oldKey of sorted.slice(0, respKeys.length - 6)) {
        delete copy.permittedResponses[oldKey];
      }
    }

    this.sessions.set(sessionHash, copy);
  }

  async deleteSession(sessionHash: string): Promise<void> {
    // Note: deleteSession intentionally works locally even if simulatedOutage is flagged for paid routes
    this.sessions.delete(sessionHash);
    this.locks.delete(sessionHash);
    this.exportLocks.delete(`${sessionHash}:pdf`);
    this.exportLocks.delete(`${sessionHash}:audio`);
    for (const key of this.idempotency.keys()) {
      if (key.startsWith(`${sessionHash}:`)) {
        this.idempotency.delete(key);
      }
    }
    this.revoked.set(sessionHash, this.clock() + 3_600_000);
  }

  async acquireTurnLock(sessionHash: string, ttlMs = 14000): Promise<string | null> {
    this.assertHealthy();
    const now = Date.now();
    const cur = this.locks.get(sessionHash);
    if (cur && cur.expiresAtMs > now) {
      return null;
    }
    const token = `fencing_${now}_${Math.random().toString(36).slice(2, 10)}`;
    this.locks.set(sessionHash, { token, expiresAtMs: now + ttlMs });
    return token;
  }

  async releaseTurnLock(sessionHash: string, lockToken: string): Promise<void> {
    const cur = this.locks.get(sessionHash);
    if (cur && cur.token === lockToken) {
      this.locks.delete(sessionHash);
    }
  }

  async acquireExportSlot(sessionHash: string, kind: 'pdf' | 'audio'): Promise<boolean> {
    this.assertHealthy();
    const key = `${sessionHash}:${kind}`;
    const now = Date.now();
    const exp = this.exportLocks.get(key);
    if (exp && exp > now) return false;
    this.exportLocks.set(key, now + 15000);
    return true;
  }

  async releaseExportSlot(sessionHash: string, kind: 'pdf' | 'audio'): Promise<void> {
    this.exportLocks.delete(`${sessionHash}:${kind}`);
  }

  async getIdempotency(sessionHash: string, requestId: string): Promise<IdempotencyRecord | null> {
    this.assertHealthy();
    this.pruneNow();
    const entry = this.idempotency.get(`${sessionHash}:${requestId}`);
    return entry ? structuredClone(entry.rec) : null;
  }

  async setIdempotency(
    sessionHash: string,
    requestId: string,
    record: IdempotencyRecord,
  ): Promise<void> {
    this.assertHealthy();
    const sess = this.sessions.get(sessionHash);
    if (!sess || this.revoked.has(sessionHash)) return;
    const ttl = Math.min(120_000, Math.max(1000, sess.absoluteExpiresAtMs - Date.now()));
    this.idempotency.set(`${sessionHash}:${requestId}`, {
      rec: structuredClone(record),
      expiresAtMs: Date.now() + ttl,
    });
  }

  private consumeBucket(key: string, capacity: number, refillPerSec: number): RateLimitDecision {
    const now = Date.now();
    const existing = this.buckets.get(key) ?? { tokens: capacity, lastRefillMs: now };
    const elapsedSec = Math.max(0, (now - existing.lastRefillMs) / 1000);
    const replenished = Math.min(capacity, existing.tokens + elapsedSec * refillPerSec);

    if (replenished < 1) {
      this.buckets.set(key, { tokens: replenished, lastRefillMs: now });
      const needed = 1 - replenished;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(needed / refillPerSec)),
      };
    }

    this.buckets.set(key, { tokens: replenished - 1, lastRefillMs: now });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  async checkRateLimit(
    op: RateLimitOperation,
    sessionHash: string | null,
    networkKey: string,
  ): Promise<RateLimitDecision> {
    this.assertHealthy();
    const policy = RATE_POLICIES[op];

    if (sessionHash && policy.sessionCapacity && policy.sessionRefillPerSec) {
      const sessDecision = this.consumeBucket(
        `rl:s:${op}:${sessionHash}`,
        policy.sessionCapacity,
        policy.sessionRefillPerSec,
      );
      if (!sessDecision.allowed) return sessDecision;
    }

    return this.consumeBucket(
      `rl:n:${op}:${networkKey}`,
      policy.networkCapacity,
      policy.networkRefillPerSec,
    );
  }

  async recordDailySpend(amountInr: number): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);
    if (this.dailySpend.dayKey !== today) {
      this.dailySpend = { dayKey: today, totalInr: 0 };
    }
    this.dailySpend.totalInr += Math.max(0, amountInr);
    return this.dailySpend.totalInr;
  }

  async getDailySpend(): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);
    return this.dailySpend.dayKey === today ? this.dailySpend.totalInr : 0;
  }
}

// Atomic Lua script for Compare-And-Set session revision updates in Redis
const LUA_CAS_SESSION = `
local sessKey = KEYS[1]
local revKey = KEYS[2]
if redis.call('EXISTS', revKey) == 1 then
  return -2
end
local raw = redis.call('GET', sessKey)
if not raw then
  return -1
end
local decoded = cjson.decode(raw)
local currentRev = decoded.state.revision
local expectedRev = tonumber(ARGV[1])
if currentRev ~= expectedRev then
  return currentRev
end
redis.call('SET', sessKey, ARGV[2], 'PX', tonumber(ARGV[3]))
return -100
`;

// Atomic Lua token bucket in Redis
const LUA_TOKEN_BUCKET = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refillPerSec = tonumber(ARGV[2])
local nowMs = tonumber(ARGV[3])
local ttlSec = tonumber(ARGV[4])

local data = redis.call('HMGET', key, 'tokens', 'lastRefillMs')
local tokens = tonumber(data[1])
local lastMs = tonumber(data[2])
if tokens == nil or lastMs == nil then
  tokens = capacity
  lastMs = nowMs
else
  local elapsed = math.max(0, (nowMs - lastMs) / 1000.0)
  tokens = math.min(capacity, tokens + elapsed * refillPerSec)
  lastMs = nowMs
end

if tokens < 1.0 then
  redis.call('HMSET', key, 'tokens', tokens, 'lastRefillMs', lastMs)
  redis.call('EXPIRE', key, ttlSec)
  local retrySec = math.ceil((1.0 - tokens) / refillPerSec)
  return {0, math.max(1, retrySec)}
end

tokens = tokens - 1.0
redis.call('HMSET', key, 'tokens', tokens, 'lastRefillMs', lastMs)
redis.call('EXPIRE', key, ttlSec)
return {1, 0}
`;

export class RedisSessionStore implements SessionStore {
  public readonly mode = 'redis' as const;
  private readonly client: Redis;
  private readonly idleTtlMs: number;

  constructor(config: ServerConfig) {
    this.idleTtlMs = config.sessionIdleTtlSeconds * 1000;
    this.client = new Redis(config.redisUrl, {
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      commandTimeout: 4000,
      lazyConnect: true,
      enableOfflineQueue: false,
    });
    this.client.on('error', () => {
      // Handled explicitly per operation so no unhandled error crashes Node
    });
  }

  private async ensureConnected(): Promise<void> {
    try {
      if (
        this.client.status === 'wait' ||
        this.client.status === 'close' ||
        this.client.status === 'end'
      ) {
        await this.client.connect();
      }
    } catch {
      throw new StoreUnavailableError('Redis store connection failed. Declining new stateful work.');
    }
  }

  async ping(): Promise<boolean> {
    try {
      await this.ensureConnected();
      const res = await this.client.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  async isRevoked(sessionHash: string): Promise<boolean> {
    await this.ensureConnected();
    try {
      return (await this.client.exists(`navi:rev:${sessionHash}`)) === 1;
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async createSession(record: StoredSessionRecord): Promise<void> {
    await this.ensureConnected();
    const now = Date.now();
    const ttlMs = Math.min(this.idleTtlMs, Math.max(1000, record.absoluteExpiresAtMs - now));
    try {
      await this.client.set(
        `navi:sess:${record.sessionHash}`,
        JSON.stringify(record),
        'PX',
        ttlMs,
      );
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async getSession(sessionHash: string, touchIdle = false): Promise<StoredSessionRecord | null> {
    await this.ensureConnected();
    try {
      const [revoked, raw] = await this.client.mget(
        `navi:rev:${sessionHash}`,
        `navi:sess:${sessionHash}`,
      );
      if (revoked || !raw) return null;
      const parsed = JSON.parse(raw) as StoredSessionRecord;
      const now = Date.now();
      if (now >= parsed.absoluteExpiresAtMs) {
        await this.client.del(`navi:sess:${sessionHash}`);
        return null;
      }
      if (touchIdle) {
        parsed.lastActiveAtMs = now;
        const remainingMs = Math.min(
          this.idleTtlMs,
          Math.max(1000, parsed.absoluteExpiresAtMs - now),
        );
        await this.client.set(
          `navi:sess:${sessionHash}`,
          JSON.stringify(parsed),
          'PX',
          remainingMs,
        );
      }
      return parsed;
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async touchDeliberateActivity(sessionHash: string): Promise<StoredSessionRecord | null> {
    return this.getSession(sessionHash, true);
  }

  async saveSessionCAS(
    sessionHash: string,
    expectedRevision: number,
    updated: StoredSessionRecord,
    options?: { extendIdle?: boolean },
  ): Promise<void> {
    await this.ensureConnected();
    const now = Date.now();
    const copy = structuredClone(updated);
    const shouldExtendIdle = options?.extendIdle ?? true;
    if (shouldExtendIdle) {
      copy.lastActiveAtMs = Math.min(now, copy.absoluteExpiresAtMs);
    }
    const effectiveIdleRemaining = Math.max(1, copy.lastActiveAtMs + this.idleTtlMs - now);
    const ttlMs = Math.min(
      effectiveIdleRemaining,
      Math.max(1, copy.absoluteExpiresAtMs - now),
    );

    let res: number;
    try {
      res = (await this.client.eval(
        LUA_CAS_SESSION,
        2,
        `navi:sess:${sessionHash}`,
        `navi:rev:${sessionHash}`,
        String(expectedRevision),
        JSON.stringify(copy),
        String(ttlMs),
      )) as number;
    } catch {
      throw new StoreUnavailableError();
    }

    if (res === -2 || res === -1) {
      throw new SessionRevokedOrExpiredError();
    }
    if (res !== -100) {
      throw new RevisionConflictError(res);
    }
  }

  async deleteSession(sessionHash: string): Promise<void> {
    try {
      await this.ensureConnected();
      await this.client
        .multi()
        .set(`navi:rev:${sessionHash}`, '1', 'EX', 3600)
        .del(
          `navi:sess:${sessionHash}`,
          `navi:lock:${sessionHash}`,
          `navi:exp:${sessionHash}:pdf`,
          `navi:exp:${sessionHash}:audio`,
        )
        .exec();
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async acquireTurnLock(sessionHash: string, ttlMs = 14000): Promise<string | null> {
    await this.ensureConnected();
    const token = `fencing_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    try {
      const ok = await this.client.set(`navi:lock:${sessionHash}`, token, 'PX', ttlMs, 'NX');
      return ok === 'OK' ? token : null;
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async releaseTurnLock(sessionHash: string, lockToken: string): Promise<void> {
    try {
      await this.ensureConnected();
      const luaRelease = `
        if redis.call('GET', KEYS[1]) == ARGV[1] then
          return redis.call('DEL', KEYS[1])
        end
        return 0
      `;
      await this.client.eval(luaRelease, 1, `navi:lock:${sessionHash}`, lockToken);
    } catch {
      // ignore on disconnect
    }
  }

  async acquireExportSlot(sessionHash: string, kind: 'pdf' | 'audio'): Promise<boolean> {
    await this.ensureConnected();
    try {
      const ok = await this.client.set(
        `navi:exp:${sessionHash}:${kind}`,
        '1',
        'PX',
        15000,
        'NX',
      );
      return ok === 'OK';
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async releaseExportSlot(sessionHash: string, kind: 'pdf' | 'audio'): Promise<void> {
    try {
      await this.ensureConnected();
      await this.client.del(`navi:exp:${sessionHash}:${kind}`);
    } catch {
      // ignore
    }
  }

  async getIdempotency(sessionHash: string, requestId: string): Promise<IdempotencyRecord | null> {
    await this.ensureConnected();
    try {
      const raw = await this.client.get(`navi:idem:${sessionHash}:${requestId}`);
      return raw ? (JSON.parse(raw) as IdempotencyRecord) : null;
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async setIdempotency(
    sessionHash: string,
    requestId: string,
    record: IdempotencyRecord,
  ): Promise<void> {
    await this.ensureConnected();
    try {
      await this.client.set(
        `navi:idem:${sessionHash}:${requestId}`,
        JSON.stringify(record),
        'EX',
        120,
      );
    } catch {
      throw new StoreUnavailableError();
    }
  }

  private async runRedisBucket(
    key: string,
    capacity: number,
    refillPerSec: number,
  ): Promise<RateLimitDecision> {
    const ttlSec = Math.max(60, Math.ceil(capacity / refillPerSec) + 30);
    try {
      const res = (await this.client.eval(
        LUA_TOKEN_BUCKET,
        1,
        key,
        String(capacity),
        String(refillPerSec),
        String(Date.now()),
        String(ttlSec),
      )) as [number, number];
      return {
        allowed: res[0] === 1,
        retryAfterSeconds: res[1] ?? 0,
      };
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async checkRateLimit(
    op: RateLimitOperation,
    sessionHash: string | null,
    networkKey: string,
  ): Promise<RateLimitDecision> {
    await this.ensureConnected();
    const policy = RATE_POLICIES[op];
    if (sessionHash && policy.sessionCapacity && policy.sessionRefillPerSec) {
      const s = await this.runRedisBucket(
        `navi:rl:s:${op}:${sessionHash}`,
        policy.sessionCapacity,
        policy.sessionRefillPerSec,
      );
      if (!s.allowed) return s;
    }
    return this.runRedisBucket(
      `navi:rl:n:${op}:${networkKey}`,
      policy.networkCapacity,
      policy.networkRefillPerSec,
    );
  }

  async recordDailySpend(amountInr: number): Promise<number> {
    await this.ensureConnected();
    const day = new Date().toISOString().slice(0, 10);
    const key = `navi:spend:${day}`;
    try {
      const val = await this.client.incrbyfloat(key, Math.max(0, amountInr));
      await this.client.expire(key, 172800);
      return Number(val);
    } catch {
      throw new StoreUnavailableError();
    }
  }

  async getDailySpend(): Promise<number> {
    await this.ensureConnected();
    const day = new Date().toISOString().slice(0, 10);
    try {
      const raw = await this.client.get(`navi:spend:${day}`);
      return raw ? Number(raw) : 0;
    } catch {
      throw new StoreUnavailableError();
    }
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __NAVI_AI_SESSION_STORE__: SessionStore | undefined;
}

export function getActiveSessionStore(overrideConfig?: ServerConfig): SessionStore {
  const cfg = overrideConfig ?? getServerConfig();
  if (
    globalThis.__NAVI_AI_SESSION_STORE__ &&
    globalThis.__NAVI_AI_SESSION_STORE__.mode === cfg.storeMode
  ) {
    return globalThis.__NAVI_AI_SESSION_STORE__;
  }
  // Never silently downgrade from redis to memory!
  const store: SessionStore =
    cfg.storeMode === 'redis' ? new RedisSessionStore(cfg) : new MemorySessionStore(cfg);
  globalThis.__NAVI_AI_SESSION_STORE__ = store;
  return store;
}

export function resetSessionStoreForTests(customStore?: SessionStore): void {
  globalThis.__NAVI_AI_SESSION_STORE__ = customStore;
}
