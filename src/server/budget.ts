import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, closeSync, unlinkSync, readFileSync, writeFileSync, renameSync, constants as fsConstants } from 'node:fs';
import path from 'node:path';
import Redis from 'ioredis';
import {
  getServerConfig,
  MICRO_INR_PER_INR,
  type SarvamBudgetConfig,
  type ServerConfig,
} from './config';

export type BudgetVendor = 'sarvam' | 'gemini' | 'openai';

export type BudgetFeature =
  | 'stt'
  | 'tts'
  | 'doc_parse'
  | 'doc_extract'
  | 'llm_extract'
  | 'tts_static_catalog'
  | 'tts_neutral_export';

export type BudgetOperationStatus =
  | 'reserved'
  | 'dispatched'
  | 'settled'
  | 'cancelled_before_dispatch'
  | 'released_zero_bill'
  | 'unresolved_hold';

export interface SarvamBillableUnits {
  sttSeconds?: number;
  ttsChars?: number;
  parsePages?: number;
  extractionPages?: number;
}

export interface RateCardDefinition {
  version: string;
  sttMicroInrPerMinute: number;
  ttsMicroInrPer1000Chars: number;
  parseMicroInrPerPage: number;
  extractionMicroInrPerPage: number;
}

export const SARVAM_RATE_CARDS: Record<string, RateCardDefinition> = {
  'payg-voice-v1': {
    version: 'payg-voice-v1',
    sttMicroInrPerMinute: 490_000, // ₹0.49 / minute
    ttsMicroInrPer1000Chars: 2_000_000, // ₹2.00 / 1,000 chars (2,000 microINR / char)
    parseMicroInrPerPage: 500_000, // ₹0.50 / page
    extractionMicroInrPerPage: 1_000_000, // ₹1.00 / page
  },
};

export class BudgetConfigurationError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BudgetConfigurationError';
    this.code = code;
  }
}

/**
 * Exact integer micro-rupee billing calculator for Sarvam AI (Section 10.2 & 10.8).
 * Never uses test vector outputs; computes deterministically from versioned rate cards
 * with conservative ceiling rounding so tiny non-zero operations never round down to 0.
 */
export function computeSarvamChargeMicroInr(
  units: SarvamBillableUnits,
  rateCardVersion = 'payg-voice-v1',
): number {
  const card = SARVAM_RATE_CARDS[rateCardVersion];
  if (!card) {
    throw new BudgetConfigurationError(
      'UNKNOWN_RATE_CARD',
      `Unrecognized Sarvam rate card "${rateCardVersion}". Refusing to guess pricing.`,
    );
  }

  const sttSec = Math.max(0, units.sttSeconds ?? 0);
  const ttsChars = Math.max(0, units.ttsChars ?? 0);
  const parsePages = Math.max(0, Math.ceil(units.parsePages ?? 0));
  const extractionPages = Math.max(0, Math.ceil(units.extractionPages ?? 0));

  // Integer numerator before ceiling division prevents float inaccuracy:
  // 60s * 490_000 / 60 = 490_000; 6s * 490_000 / 60 = 49_000; 90s * 490_000 / 60 = 735_000
  const sttMicro = sttSec === 0 ? 0 : Math.ceil((sttSec * card.sttMicroInrPerMinute) / 60);
  const ttsMicro =
    ttsChars === 0 ? 0 : Math.ceil((ttsChars * card.ttsMicroInrPer1000Chars) / 1000);
  const parseMicro = parsePages * card.parseMicroInrPerPage;
  const extractMicro = extractionPages * card.extractionMicroInrPerPage;

  return sttMicro + ttsMicro + parseMicro + extractMicro;
}

export function computeExtractorChargeMicroInr(
  vendor: 'gemini' | 'openai',
  estimatedTokens: number,
): number {
  const toks = Math.max(0, estimatedTokens);
  if (toks === 0) return 0;
  // Conservative planning estimate: ₹0.05 per 1,000 tokens = 50,000 microINR / 1,000 tokens = 50 microINR / token
  const per1kMicro = vendor === 'openai' ? 60_000 : 50_000;
  return Math.ceil((toks * per1kMicro) / 1000);
}

/**
 * Formats UTC timestamp into YYYY-MM-DD in the configured budget timezone (default Asia/Kolkata).
 */
export function formatBudgetAdmissionDay(utcMs: number, timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(utcMs));
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

/**
 * Counts actual UTF-16 code units / Unicode characters sent to Sarvam TTS after normalization.
 */
export function countBillableTtsCharacters(finalTextSentToProvider: string): number {
  return finalTextSentToProvider.normalize('NFC').length;
}

export interface LedgerOperationRecord {
  operationId: string;
  payloadFingerprint: string;
  vendor: BudgetVendor;
  feature: BudgetFeature;
  caseBudgetHandle: string | null; // null after private session unlinking on expiry/delete
  originalCaseHandleHash: string; // one-way non-identifying scope key while active
  environment: string;
  admittedAtUtcMs: number;
  settledAtUtcMs: number | null;
  admissionDay: string;
  rateVersion: string;
  estimatedUnits: SarvamBillableUnits & { tokens?: number };
  actualUnits: (SarvamBillableUnits & { tokens?: number }) | null;
  reservedMicroInr: number;
  settledMicroInr: number;
  wastedMicroInr: number;
  status: BudgetOperationStatus;
  deliveredToUser: boolean;
  overageDetected: boolean;
  retryCount: number;
}

export interface LedgerAdjustmentRecord {
  adjustmentId: string;
  operationId: string;
  vendor: BudgetVendor;
  deltaMicroInr: number;
  reason: string;
  createdAtUtcMs: number;
}

export interface BudgetLedgerSnapshot {
  operations: Record<string, LedgerOperationRecord>;
  adjustments: LedgerAdjustmentRecord[];
  warnedCases: Record<string, boolean>;
  suspendedScopes: Record<string, string>;
}

export interface ReserveBudgetInput {
  operationId: string;
  payloadFingerprint: string;
  vendor: BudgetVendor;
  feature: BudgetFeature;
  caseBudgetHandle: string;
  sarvamUnits?: SarvamBillableUnits;
  extractorTokens?: number;
  rateCardVersion?: string;
  environment?: string;
}

export type BudgetDenialReason =
  | 'KILL_SWITCH_ACTIVE'
  | 'PAID_SARVAM_DISABLED'
  | 'REMOTE_DOC_AI_DISABLED'
  | 'LEDGER_UNAVAILABLE'
  | 'SCOPE_SUSPENDED_ON_OVERAGE'
  | 'CASE_CAP_EXCEEDED'
  | 'DAILY_CAP_EXCEEDED'
  | 'PROJECT_BUDGET_OR_RESERVE_EXCEEDED'
  | 'WALLET_BALANCE_RESERVE_EXCEEDED'
  | 'AGGREGATE_DAILY_CAP_EXCEEDED'
  | 'OPERATION_KEY_CONFLICT'
  | 'UNRESOLVED_HOLD_BLOCKS_RETRY';

export interface ReserveBudgetResult {
  admitted: boolean;
  operationId: string;
  reservedMicroInr: number;
  admissionDay: string;
  joinedExisting: boolean;
  existingStatus?: BudgetOperationStatus;
  softWarningEmitted: boolean;
  denialReason?: BudgetDenialReason;
  freeFallbackHint?: string;
}

export interface PreDispatchCheckInput {
  killSwitchActive: boolean;
  paidFeatureEnabled: boolean;
  sessionAuthorized: boolean;
  revisionCurrent: boolean;
}

export interface OperatorBudgetSummary {
  admissionDay: string;
  rateVersion: string;
  isProjectEstimate: boolean;
  sarvam: {
    settledMicroInr: number;
    activeHoldsMicroInr: number;
    unresolvedHoldsMicroInr: number;
    wastedMicroInr: number;
    daySettledAndHeldMicroInr: number;
    dayRemainingMicroInr: number;
    projectDevLimitMicroInr: number;
    judgingReserveMicroInr: number;
    projectRemainingUsableMicroInr: number;
    sttRequests: number;
    billedSttSeconds: number;
    ttsRequests: number;
    newlySynthesizedChars: number;
    paidParsePages: number;
    paidExtractionPages: number;
    cancelledBeforeDispatch: number;
    staleBillableCalls: number;
    unresolvedHoldCount: number;
  };
  otherProviders: {
    settledMicroInr: number;
    activeHoldsMicroInr: number;
  };
  aggregateSettledAndHeldMicroInr: number;
}

export interface BudgetStorageDriver {
  runExclusive<T>(fn: (state: BudgetLedgerSnapshot) => T | Promise<T>): Promise<T>;
}

/**
 * Single-process serialized mutex driver (zero race conditions across concurrent async requests).
 */
export class InMemoryBudgetDriver implements BudgetStorageDriver {
  private state: BudgetLedgerSnapshot = {
    operations: {},
    adjustments: [],
    warnedCases: {},
    suspendedScopes: {},
  };
  private queue: Promise<void> = Promise.resolve();

  public async runExclusive<T>(fn: (state: BudgetLedgerSnapshot) => T | Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.queue;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn(this.state);
    } finally {
      release();
    }
  }
}

/**
 * Multi-process durable file-locked ledger driver (uses atomic O_CREAT|O_EXCL lockfile + temp rename).
 * Guarantees two separate Node processes cannot overspend a shared cap even without Postgres running.
 */
export class FileLockedBudgetDriver implements BudgetStorageDriver {
  private readonly filePath: string;
  private readonly lockPath: string;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
    this.lockPath = `${this.filePath}.lock`;
    mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  private async acquireFileLock(timeoutMs = 4000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const fd = openSync(
          this.lockPath,
          fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
        );
        closeSync(fd);
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 8 + Math.floor(Math.random() * 12)));
      }
    }
    throw new Error('Timed out acquiring cross-process budget lock.');
  }

  private releaseFileLock(): void {
    try {
      if (existsSync(this.lockPath)) {
        unlinkSync(this.lockPath);
      }
    } catch {
      // ignore
    }
  }

  public async runExclusive<T>(fn: (state: BudgetLedgerSnapshot) => T | Promise<T>): Promise<T> {
    await this.acquireFileLock();
    try {
      let snap: BudgetLedgerSnapshot = {
        operations: {},
        adjustments: [],
        warnedCases: {},
        suspendedScopes: {},
      };
      if (existsSync(this.filePath)) {
        try {
          snap = JSON.parse(readFileSync(this.filePath, 'utf8')) as BudgetLedgerSnapshot;
        } catch {
          throw new Error('Corrupted durable budget ledger file.');
        }
      }
      const result = await fn(snap);
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmpPath, JSON.stringify(snap), 'utf8');
      renameSync(tmpPath, this.filePath);
      return result;
    } finally {
      this.releaseFileLock();
    }
  }
}

export class RedisBudgetDriver implements BudgetStorageDriver {
  private readonly client: Redis;
  private readonly ledgerKey: string;
  private readonly lockKey: string;

  constructor(redisUrl: string, keyPrefix = 'navi:budget:v3') {
    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      lazyConnect: true,
    });
    this.ledgerKey = `${keyPrefix}:ledger`;
    this.lockKey = `${keyPrefix}:lock`;
  }

  public async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  public async runExclusive<T>(fn: (state: BudgetLedgerSnapshot) => T | Promise<T>): Promise<T> {
    if (this.client.status === 'wait') {
      await this.client.connect();
    }
    const token = randomBytes(12).toString('hex');
    const deadline = Date.now() + 3500;
    let locked = false;

    while (Date.now() < deadline) {
      const ok = await this.client.set(this.lockKey, token, 'PX', 4500, 'NX');
      if (ok === 'OK') {
        locked = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 12 + Math.floor(Math.random() * 16)));
    }

    if (!locked) {
      throw new Error('REDIS_BUDGET_LOCK_TIMEOUT');
    }

    try {
      const raw = await this.client.get(this.ledgerKey);
      let snap: BudgetLedgerSnapshot = {
        operations: {},
        adjustments: [],
        warnedCases: {},
        suspendedScopes: {},
      };
      if (raw) {
        snap = JSON.parse(raw) as BudgetLedgerSnapshot;
      }
      const result = await fn(snap);
      await this.client.set(this.ledgerKey, JSON.stringify(snap));
      return result;
    } finally {
      const unlockLua =
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
      try {
        await this.client.eval(unlockLua, 1, this.lockKey, token);
      } catch {
        // Lock expires automatically after PX TTL
      }
    }
  }
}

export interface ProviderBudgetGateOptions {
  sarvamBudget: SarvamBudgetConfig;
  aggregateDailyCapMicroInr: number;
  killSwitchActive: boolean;
  enablePaidSarvam: boolean;
  enableRemoteDocumentAi: boolean;
  clock?: () => number;
}

export class AtomicProviderBudgetService {
  private readonly driver: BudgetStorageDriver;
  private opts: ProviderBudgetGateOptions;
  private simulatedOffline = false;
  private operatorWarnings: Array<{ tsMs: number; code: string; detail: string }> = [];

  constructor(opts: ProviderBudgetGateOptions, driver?: BudgetStorageDriver) {
    this.opts = opts;
    this.driver = driver ?? new InMemoryBudgetDriver();
  }

  public updateOptions(patch: Partial<ProviderBudgetGateOptions>): void {
    this.opts = { ...this.opts, ...patch };
  }

  public setSimulatedOfflineForTests(offline: boolean): void {
    this.simulatedOffline = offline;
  }

  public getOperatorWarnings(): ReadonlyArray<{ tsMs: number; code: string; detail: string }> {
    return this.operatorWarnings;
  }

  private nowMs(): number {
    return this.opts.clock ? this.opts.clock() : Date.now();
  }

  private computeActiveOperationOccupancy(op: LedgerOperationRecord): number {
    if (op.status === 'reserved' || op.status === 'dispatched' || op.status === 'unresolved_hold') {
      return op.reservedMicroInr;
    }
    if (op.status === 'settled') {
      return op.settledMicroInr;
    }
    return 0;
  }

  public async reserve(input: ReserveBudgetInput): Promise<ReserveBudgetResult> {
    const now = this.nowMs();
    const rateVersion = input.rateCardVersion ?? this.opts.sarvamBudget.rateCard;
    const admissionDay = formatBudgetAdmissionDay(now, this.opts.sarvamBudget.timezone);

    const estimatedMicroInr =
      input.vendor === 'sarvam'
        ? computeSarvamChargeMicroInr(input.sarvamUnits ?? {}, rateVersion)
        : computeExtractorChargeMicroInr(input.vendor, input.extractorTokens ?? 0);

    // Zero-cost operations require no paid reservation
    if (estimatedMicroInr === 0) {
      return {
        admitted: true,
        operationId: input.operationId,
        reservedMicroInr: 0,
        admissionDay,
        joinedExisting: false,
        softWarningEmitted: false,
      };
    }

    // Fail closed if ledger is unavailable before any paid dispatch (COST35)
    if (this.simulatedOffline) {
      return {
        admitted: false,
        operationId: input.operationId,
        reservedMicroInr: 0,
        admissionDay,
        joinedExisting: false,
        softWarningEmitted: false,
        denialReason: 'LEDGER_UNAVAILABLE',
        freeFallbackHint: 'Paid ledger is unavailable. Continue with typed or reviewed local guidance.',
      };
    }

    if (this.opts.killSwitchActive) {
      return {
        admitted: false,
        operationId: input.operationId,
        reservedMicroInr: 0,
        admissionDay,
        joinedExisting: false,
        softWarningEmitted: false,
        denialReason: 'KILL_SWITCH_ACTIVE',
        freeFallbackHint: 'Paid calls are paused by kill switch. Written guidance remains active.',
      };
    }

    if (input.vendor === 'sarvam') {
      const isDocFeature = input.feature === 'doc_parse' || input.feature === 'doc_extract';
      if (isDocFeature && !this.opts.enableRemoteDocumentAi) {
        return {
          admitted: false,
          operationId: input.operationId,
          reservedMicroInr: 0,
          admissionDay,
          joinedExisting: false,
          softWarningEmitted: false,
          denialReason: 'REMOTE_DOC_AI_DISABLED',
          freeFallbackHint: 'Remote document AI is disabled. Use local reading or manual entry.',
        };
      }
      if (!isDocFeature && !this.opts.enablePaidSarvam) {
        return {
          admitted: false,
          operationId: input.operationId,
          reservedMicroInr: 0,
          admissionDay,
          joinedExisting: false,
          softWarningEmitted: false,
          denialReason: 'PAID_SARVAM_DISABLED',
          freeFallbackHint: 'Live voice is disabled. Use typed input or local answers.',
        };
      }
    }

    try {
      return await this.driver.runExclusive((state) => {
        // 1. Check existing operation ID for idempotent join or conflict (COST21, COST36, COST38)
        const existing = state.operations[input.operationId];
        if (existing) {
          if (existing.payloadFingerprint !== input.payloadFingerprint) {
            return {
              admitted: false,
              operationId: input.operationId,
              reservedMicroInr: 0,
              admissionDay: existing.admissionDay,
              joinedExisting: false,
              softWarningEmitted: false,
              denialReason: 'OPERATION_KEY_CONFLICT',
            };
          }
          if (existing.status === 'unresolved_hold') {
            return {
              admitted: false,
              operationId: input.operationId,
              reservedMicroInr: 0,
              admissionDay: existing.admissionDay,
              joinedExisting: false,
              existingStatus: existing.status,
              softWarningEmitted: false,
              denialReason: 'UNRESOLVED_HOLD_BLOCKS_RETRY',
              freeFallbackHint:
                'Previous provider outcome is still unconfirmed. Automatic paid retry is disabled.',
            };
          }
          if (
            existing.status === 'reserved' ||
            existing.status === 'dispatched' ||
            existing.status === 'settled'
          ) {
            return {
              admitted: true,
              operationId: existing.operationId,
              reservedMicroInr: this.computeActiveOperationOccupancy(existing),
              admissionDay: existing.admissionDay,
              joinedExisting: true,
              existingStatus: existing.status,
              softWarningEmitted: false,
            };
          }
        }

        // 2. Check overage-suspended scopes
        if (
          state.suspendedScopes[`vendor:${input.vendor}`] ||
          state.suspendedScopes[`case:${input.caseBudgetHandle}`]
        ) {
          return {
            admitted: false,
            operationId: input.operationId,
            reservedMicroInr: 0,
            admissionDay,
            joinedExisting: false,
            softWarningEmitted: false,
            denialReason: 'SCOPE_SUSPENDED_ON_OVERAGE',
            freeFallbackHint: 'Paid operations paused after an actual-cost overage.',
          };
        }

        // 3. Aggregate totals across settled + active holds + unresolved holds + adjustments
        let sarvamProjectTotal = 0;
        let sarvamActiveHoldsOnly = 0;
        let sarvamDayTotal = 0;
        let sarvamCaseTotal = 0;
        let aggregateDayTotal = 0;

        for (const op of Object.values(state.operations)) {
          const occ = this.computeActiveOperationOccupancy(op);
          if (occ === 0) continue;
          if (op.admissionDay === admissionDay) {
            aggregateDayTotal += occ;
          }
          if (op.vendor === 'sarvam') {
            sarvamProjectTotal += occ;
            if (op.status !== 'settled') {
              sarvamActiveHoldsOnly += occ;
            }
            if (op.admissionDay === admissionDay) {
              sarvamDayTotal += occ;
            }
            if (op.originalCaseHandleHash === input.caseBudgetHandle) {
              sarvamCaseTotal += occ;
            }
          }
        }

        for (const adj of state.adjustments) {
          if (adj.vendor === 'sarvam') {
            sarvamProjectTotal = Math.max(0, sarvamProjectTotal + adj.deltaMicroInr);
          }
        }

        const sb = this.opts.sarvamBudget;
        let softWarningEmitted = false;

        if (input.vendor === 'sarvam') {
          // 3a. Case hard cap (₹8 default, COST31)
          if (sarvamCaseTotal + estimatedMicroInr > sb.caseCapMicroInr) {
            return {
              admitted: false,
              operationId: input.operationId,
              reservedMicroInr: 0,
              admissionDay,
              joinedExisting: false,
              softWarningEmitted: false,
              denialReason: 'CASE_CAP_EXCEEDED',
              freeFallbackHint:
                'Voice allowance for this session is complete. Continue by typing or replay existing audio.',
            };
          }

          // 3b. Daily vendor cap in Asia/Kolkata (₹25 default, COST30)
          if (sarvamDayTotal + estimatedMicroInr > sb.devDailyCapMicroInr) {
            return {
              admitted: false,
              operationId: input.operationId,
              reservedMicroInr: 0,
              admissionDay,
              joinedExisting: false,
              softWarningEmitted: false,
              denialReason: 'DAILY_CAP_EXCEEDED',
              freeFallbackHint:
                'Daily voice budget reached. Written checklist and previously loaded audio remain available.',
            };
          }

          // 3c. Project allowance & ₹200 judging reserve (COST33)
          const reserveToHold = sb.unlockJudgingReserve ? 0 : sb.judgingReserveMicroInr;
          const allowedProjectDevPool = Math.max(0, sb.projectBudgetMicroInr - reserveToHold);
          if (sarvamProjectTotal + estimatedMicroInr > allowedProjectDevPool) {
            return {
              admitted: false,
              operationId: input.operationId,
              reservedMicroInr: 0,
              admissionDay,
              joinedExisting: false,
              softWarningEmitted: false,
              denialReason: 'PROJECT_BUDGET_OR_RESERVE_EXCEEDED',
              freeFallbackHint:
                'Development voice budget reached (judging reserve protected). Continue via text.',
            };
          }

          // 3d. Confirmed live wallet balance check (never subtract reserve twice or deduct already-reflected past invoices!)
          if (sb.confirmedWalletBalanceMicroInr !== null) {
            const usableFromWallet = Math.max(
              0,
              sb.confirmedWalletBalanceMicroInr - reserveToHold - sarvamActiveHoldsOnly,
            );
            if (estimatedMicroInr > usableFromWallet) {
              return {
                admitted: false,
                operationId: input.operationId,
                reservedMicroInr: 0,
                admissionDay,
                joinedExisting: false,
                softWarningEmitted: false,
                denialReason: 'WALLET_BALANCE_RESERVE_EXCEEDED',
                freeFallbackHint:
                  'Confirmed wallet headroom after reserve is insufficient. Using written fallback.',
              };
            }
          }

          // 3e. Soft warning at ₹5 per case (emit once to operator only, COST32)
          if (
            sarvamCaseTotal + estimatedMicroInr >= sb.caseWarnMicroInr &&
            !state.warnedCases[input.caseBudgetHandle]
          ) {
            state.warnedCases[input.caseBudgetHandle] = true;
            softWarningEmitted = true;
            this.operatorWarnings.push({
              tsMs: now,
              code: 'SARVAM_CASE_SOFT_WARN',
              detail: `Case handle reached soft threshold (${((sarvamCaseTotal + estimatedMicroInr) / MICRO_INR_PER_INR).toFixed(2)} INR).`,
            });
          }
        }

        // 3f. Aggregate system daily cap across all providers
        if (aggregateDayTotal + estimatedMicroInr > this.opts.aggregateDailyCapMicroInr) {
          return {
            admitted: false,
            operationId: input.operationId,
            reservedMicroInr: 0,
            admissionDay,
            joinedExisting: false,
            softWarningEmitted: false,
            denialReason: 'AGGREGATE_DAILY_CAP_EXCEEDED',
            freeFallbackHint: 'System daily AI cap reached. Using deterministic local flow.',
          };
        }

        // 4. Persist atomic reservation
        state.operations[input.operationId] = {
          operationId: input.operationId,
          payloadFingerprint: input.payloadFingerprint,
          vendor: input.vendor,
          feature: input.feature,
          caseBudgetHandle: input.caseBudgetHandle,
          originalCaseHandleHash: input.caseBudgetHandle,
          environment: input.environment ?? (process.env.NODE_ENV || 'development'),
          admittedAtUtcMs: now,
          settledAtUtcMs: null,
          admissionDay,
          rateVersion,
          estimatedUnits: {
            ...(input.sarvamUnits ?? {}),
            ...(input.extractorTokens !== undefined ? { tokens: input.extractorTokens } : {}),
          },
          actualUnits: null,
          reservedMicroInr: estimatedMicroInr,
          settledMicroInr: 0,
          wastedMicroInr: 0,
          status: 'reserved',
          deliveredToUser: false,
          overageDetected: false,
          retryCount: 0,
        };

        return {
          admitted: true,
          operationId: input.operationId,
          reservedMicroInr: estimatedMicroInr,
          admissionDay,
          joinedExisting: false,
          softWarningEmitted,
        };
      });
    } catch {
      // Fail closed if storage driver throws during reservation (COST35)
      return {
        admitted: false,
        operationId: input.operationId,
        reservedMicroInr: 0,
        admissionDay,
        joinedExisting: false,
        softWarningEmitted: false,
        denialReason: 'LEDGER_UNAVAILABLE',
        freeFallbackHint: 'Budget store error. Falling back to zero-cost path.',
      };
    }
  }

  /**
   * Rechecks kill switch, feature permission, session & revision immediately prior to network dispatch (COST09, COST34).
   * If no longer permitted, releases the hold completely with ₹0 charge.
   */
  public async confirmDispatchOrCancel(
    operationId: string,
    check: PreDispatchCheckInput,
  ): Promise<{ proceed: boolean; reason?: string }> {
    if (this.simulatedOffline) {
      return { proceed: false, reason: 'LEDGER_UNAVAILABLE' };
    }
    try {
      return await this.driver.runExclusive((state) => {
      const op = state.operations[operationId];
      if (!op) return { proceed: false, reason: 'UNKNOWN_OPERATION' };
      if (op.status === 'settled') return { proceed: false, reason: 'ALREADY_SETTLED' };

      const blocked =
        this.opts.killSwitchActive ||
        check.killSwitchActive ||
        !check.paidFeatureEnabled ||
        !check.sessionAuthorized ||
        !check.revisionCurrent;

      if (blocked) {
        if (op.status === 'reserved') {
          op.status = 'cancelled_before_dispatch';
          op.reservedMicroInr = 0;
          op.settledMicroInr = 0;
        }
        return {
          proceed: false,
          reason:
            this.opts.killSwitchActive || check.killSwitchActive
              ? 'KILL_SWITCH_ACTIVE'
              : !check.revisionCurrent
                ? 'STALE_REVISION_BEFORE_DISPATCH'
                : 'CANCELLED_BEFORE_DISPATCH',
        };
      }

      op.status = 'dispatched';
      return { proceed: true };
    });
    } catch {
      return { proceed: false, reason: 'LEDGER_UNAVAILABLE' };
    }
  }

  /**
   * Idempotently settles confirmed provider usage once (COST10, COST11, COST37).
   * Even if the output was stale/interrupted and not delivered to the user, confirmed vendor work is settled once.
   */
  public async settle(
    operationId: string,
    actual: {
      sarvamUnits?: SarvamBillableUnits;
      extractorTokens?: number;
      deliveredToUser: boolean;
      wastedStaleOrCancelled?: boolean;
    },
  ): Promise<{ settledMicroInr: number; alreadySettled: boolean; overageDetected: boolean }> {
    const now = this.nowMs();
    return this.driver.runExclusive((state) => {
      const op = state.operations[operationId];
      if (!op) {
        return { settledMicroInr: 0, alreadySettled: false, overageDetected: false };
      }
      if (op.status === 'settled') {
        return {
          settledMicroInr: op.settledMicroInr,
          alreadySettled: true,
          overageDetected: op.overageDetected,
        };
      }

      const actualMicroInr =
        op.vendor === 'sarvam'
          ? computeSarvamChargeMicroInr(
              actual.sarvamUnits ?? op.estimatedUnits,
              op.rateVersion,
            )
          : computeExtractorChargeMicroInr(
              op.vendor,
              actual.extractorTokens ?? op.estimatedUnits.tokens ?? 0,
            );

      const overageDetected = actualMicroInr > op.reservedMicroInr;
      const isWasted = Boolean(actual.wastedStaleOrCancelled || !actual.deliveredToUser);

      op.actualUnits = {
        ...(actual.sarvamUnits ?? {}),
        ...(actual.extractorTokens !== undefined ? { tokens: actual.extractorTokens } : {}),
      };
      op.settledMicroInr = actualMicroInr;
      op.wastedMicroInr = isWasted ? actualMicroInr : 0;
      op.reservedMicroInr = 0;
      op.settledAtUtcMs = now;
      op.status = 'settled';
      op.deliveredToUser = actual.deliveredToUser;
      op.overageDetected = overageDetected;

      if (overageDetected) {
        state.suspendedScopes[`vendor:${op.vendor}`] = `Overage on ${operationId}`;
        state.suspendedScopes[`case:${op.originalCaseHandleHash}`] = `Overage on ${operationId}`;
        this.operatorWarnings.push({
          tsMs: now,
          code: 'ACTUAL_EXCEEDED_ESTIMATE',
          detail: `Operation ${operationId} settled above reservation. Paid scope suspended for estimator review.`,
        });
      }

      return { settledMicroInr: actualMicroInr, alreadySettled: false, overageDetected };
    });
  }

  public async releaseZeroBillFailure(operationId: string): Promise<void> {
    await this.driver.runExclusive((state) => {
      const op = state.operations[operationId];
      if (!op || op.status === 'settled') return;
      op.status = 'released_zero_bill';
      op.reservedMicroInr = 0;
      op.settledMicroInr = 0;
    });
  }

  /**
   * Retains unresolved hold on post-dispatch timeout/crash so unknown charges cannot be double-spent (COST36).
   */
  public async markUnknownTimeout(operationId: string): Promise<void> {
    await this.driver.runExclusive((state) => {
      const op = state.operations[operationId];
      if (!op || op.status === 'settled' || op.status === 'cancelled_before_dispatch') return;
      op.status = 'unresolved_hold';
    });
  }

  public async reconcileUnresolvedHold(
    operationId: string,
    resolution:
      | { outcome: 'confirmed_zero_bill' }
      | {
          outcome: 'confirmed_billed';
          sarvamUnits?: SarvamBillableUnits;
          extractorTokens?: number;
        },
  ): Promise<void> {
    if (resolution.outcome === 'confirmed_zero_bill') {
      await this.releaseZeroBillFailure(operationId);
      return;
    }
    await this.settle(operationId, {
      sarvamUnits: resolution.sarvamUnits,
      extractorTokens: resolution.extractorTokens,
      deliveredToUser: false,
      wastedStaleOrCancelled: true,
    });
  }

  public async recordAdjustment(
    adjustmentId: string,
    operationId: string,
    deltaMicroInr: number,
    reason: string,
  ): Promise<void> {
    const now = this.nowMs();
    await this.driver.runExclusive((state) => {
      if (state.adjustments.some((a) => a.adjustmentId === adjustmentId)) return;
      const op = state.operations[operationId];
      if (!op) return;
      state.adjustments.push({
        adjustmentId,
        operationId,
        vendor: op.vendor,
        deltaMicroInr,
        reason,
        createdAtUtcMs: now,
      });
    });
  }

  /**
   * Unlinks transient case pointer on session expiry/deletion without erasing financial spend or active holds!
   */
  public async unlinkExpiredCase(caseBudgetHandle: string): Promise<void> {
    await this.driver.runExclusive((state) => {
      for (const op of Object.values(state.operations)) {
        if (op.caseBudgetHandle === caseBudgetHandle) {
          op.caseBudgetHandle = null;
        }
      }
    });
  }

  public async unlinkCase(caseBudgetHandle: string): Promise<void> {
    await this.unlinkExpiredCase(caseBudgetHandle);
  }

  public async getCaseSpendMicroInr(caseBudgetHandle: string): Promise<number> {
    return this.driver.runExclusive((state) => {
      let total = 0;
      for (const op of Object.values(state.operations)) {
        if (op.vendor === 'sarvam' && op.originalCaseHandleHash === caseBudgetHandle) {
          total += this.computeActiveOperationOccupancy(op);
        }
      }
      return total;
    });
  }

  public async getOperatorSummary(forDay?: string): Promise<OperatorBudgetSummary> {
    const now = this.nowMs();
    const day = forDay ?? formatBudgetAdmissionDay(now, this.opts.sarvamBudget.timezone);
    const sb = this.opts.sarvamBudget;

    return this.driver.runExclusive((state) => {
      let sarvamSettled = 0;
      let sarvamActiveHolds = 0;
      let sarvamUnresolvedHolds = 0;
      let sarvamWasted = 0;
      let sarvamDayTotal = 0;

      let sttRequests = 0;
      let billedSttSeconds = 0;
      let ttsRequests = 0;
      let newlySynthesizedChars = 0;
      let paidParsePages = 0;
      let paidExtractionPages = 0;
      let cancelledBeforeDispatch = 0;
      let staleBillableCalls = 0;
      let unresolvedHoldCount = 0;

      let otherSettled = 0;
      let otherActiveHolds = 0;

      for (const op of Object.values(state.operations)) {
        if (op.vendor === 'sarvam') {
          if (op.status === 'cancelled_before_dispatch') {
            cancelledBeforeDispatch++;
            continue;
          }
          if (op.status === 'settled') {
            sarvamSettled += op.settledMicroInr;
            sarvamWasted += op.wastedMicroInr;
            if (op.wastedMicroInr > 0) staleBillableCalls++;

            const u = op.actualUnits ?? op.estimatedUnits;
            if (op.feature === 'stt') {
              sttRequests++;
              billedSttSeconds += u.sttSeconds ?? 0;
            } else if (
              op.feature === 'tts' ||
              op.feature === 'tts_static_catalog' ||
              op.feature === 'tts_neutral_export'
            ) {
              ttsRequests++;
              newlySynthesizedChars += u.ttsChars ?? 0;
            } else if (op.feature === 'doc_parse') {
              paidParsePages += u.parsePages ?? 0;
            } else if (op.feature === 'doc_extract') {
              paidExtractionPages += u.extractionPages ?? 0;
            }
          } else if (op.status === 'unresolved_hold') {
            sarvamActiveHolds += op.reservedMicroInr;
            sarvamUnresolvedHolds += op.reservedMicroInr;
            unresolvedHoldCount++;
          } else if (op.status === 'reserved' || op.status === 'dispatched') {
            sarvamActiveHolds += op.reservedMicroInr;
          }

          const occ = this.computeActiveOperationOccupancy(op);
          if (op.admissionDay === day) {
            sarvamDayTotal += occ;
          }
        } else {
          if (op.status === 'settled') {
            otherSettled += op.settledMicroInr;
          } else if (
            op.status === 'reserved' ||
            op.status === 'dispatched' ||
            op.status === 'unresolved_hold'
          ) {
            otherActiveHolds += op.reservedMicroInr;
          }
        }
      }

      for (const adj of state.adjustments) {
        if (adj.vendor === 'sarvam') {
          sarvamSettled = Math.max(0, sarvamSettled + adj.deltaMicroInr);
        } else {
          otherSettled = Math.max(0, otherSettled + adj.deltaMicroInr);
        }
      }

      const reserve = sb.unlockJudgingReserve ? 0 : sb.judgingReserveMicroInr;
      const projectDevLimit = Math.max(0, sb.projectBudgetMicroInr - reserve);
      const ledgerRemaining = Math.max(
        0,
        projectDevLimit - (sarvamSettled + sarvamActiveHolds),
      );
      const walletRemaining =
        sb.confirmedWalletBalanceMicroInr !== null
          ? Math.max(0, sb.confirmedWalletBalanceMicroInr - reserve - sarvamActiveHolds)
          : null;

      return {
        admissionDay: day,
        rateVersion: sb.rateCard,
        isProjectEstimate: sb.confirmedWalletBalanceMicroInr === null,
        sarvam: {
          settledMicroInr: sarvamSettled,
          activeHoldsMicroInr: sarvamActiveHolds,
          unresolvedHoldsMicroInr: sarvamUnresolvedHolds,
          wastedMicroInr: sarvamWasted,
          daySettledAndHeldMicroInr: sarvamDayTotal,
          dayRemainingMicroInr: Math.max(0, sb.devDailyCapMicroInr - sarvamDayTotal),
          projectDevLimitMicroInr: projectDevLimit,
          judgingReserveMicroInr: sb.judgingReserveMicroInr,
          projectRemainingUsableMicroInr:
            walletRemaining !== null ? Math.min(ledgerRemaining, walletRemaining) : ledgerRemaining,
          sttRequests,
          billedSttSeconds,
          ttsRequests,
          newlySynthesizedChars,
          paidParsePages,
          paidExtractionPages,
          cancelledBeforeDispatch,
          staleBillableCalls,
          unresolvedHoldCount,
        },
        otherProviders: {
          settledMicroInr: otherSettled,
          activeHoldsMicroInr: otherActiveHolds,
        },
        aggregateSettledAndHeldMicroInr:
          sarvamSettled + sarvamActiveHolds + otherSettled + otherActiveHolds,
      };
    });
  }
}

export function buildBudgetGateOptionsFromConfig(
  config: ServerConfig,
  clock?: () => number,
): ProviderBudgetGateOptions {
  return {
    sarvamBudget: config.sarvamBudget,
    aggregateDailyCapMicroInr: Math.round(config.limits.dailySpendCapInr * MICRO_INR_PER_INR),
    killSwitchActive: config.gates.paidProviderKillSwitch,
    enablePaidSarvam: config.gates.enablePaidSarvam,
    enableRemoteDocumentAi: config.gates.enableRemoteDocumentAi,
    clock,
  };
}

declare global {
  // eslint-disable-next-line no-var
  var __NAVI_AI_PROVIDER_BUDGET__: AtomicProviderBudgetService | undefined;
  // eslint-disable-next-line no-var
  var __NAVI_AI_PROVIDER_BUDGET_DRIVER_KEY__: string | undefined;
}

export function getActiveProviderBudgetService(
  overrideConfig?: ServerConfig,
): AtomicProviderBudgetService {
  const cfg = overrideConfig ?? getServerConfig();
  const sharedFile = (process.env.SHARED_BUDGET_FILE_PATH ?? '').trim();
  const desiredDriverKey =
    cfg.storeMode === 'redis'
      ? `redis:${cfg.redisUrl}`
      : sharedFile
        ? `file:${sharedFile}`
        : 'memory';

  if (
    !globalThis.__NAVI_AI_PROVIDER_BUDGET__ ||
    globalThis.__NAVI_AI_PROVIDER_BUDGET_DRIVER_KEY__ !== desiredDriverKey
  ) {
    const driver: BudgetStorageDriver =
      cfg.storeMode === 'redis'
        ? new RedisBudgetDriver(cfg.redisUrl)
        : sharedFile
          ? new FileLockedBudgetDriver(sharedFile)
          : new InMemoryBudgetDriver();

    globalThis.__NAVI_AI_PROVIDER_BUDGET__ = new AtomicProviderBudgetService(
      buildBudgetGateOptionsFromConfig(cfg),
      driver,
    );
    globalThis.__NAVI_AI_PROVIDER_BUDGET_DRIVER_KEY__ = desiredDriverKey;
  } else {
    globalThis.__NAVI_AI_PROVIDER_BUDGET__.updateOptions(buildBudgetGateOptionsFromConfig(cfg));
  }
  return globalThis.__NAVI_AI_PROVIDER_BUDGET__;
}

export function resetProviderBudgetServiceForTests(
  custom?: AtomicProviderBudgetService,
): void {
  globalThis.__NAVI_AI_PROVIDER_BUDGET__ = custom;
  globalThis.__NAVI_AI_PROVIDER_BUDGET_DRIVER_KEY__ = custom ? 'custom_test' : undefined;
}
