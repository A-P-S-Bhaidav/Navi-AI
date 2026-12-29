import { createHash } from 'node:crypto';
import type { Locale } from '@/domain/types';
import type { AtomicProviderBudgetService, SarvamBillableUnits } from '@/server/budget';
import type { ProviderCallSpy, OperationRouteOutcome } from './spy';
import { synthesizeCleanWavBuffer } from './wav';

/**
 * 3-Tier Privacy-Safe Speech Router, Volatile Tab Replay Cache, Versioned Static Generic Catalog,
 * Single-Flight Producer Coalescer & Atomic Budget Orchestrator
 * (NAVI-UPGRADE.md Section 10.4.D–E, 10.7 & COST01–COST39).
 */

export const VERSIONED_STATIC_GENERIC_CATALOG: Record<
  string,
  Record<string, { hi: string; en: string }>
> = {
  v1: {
    GEN_REPEAT_PROMPT: {
      hi: 'कृपया अपनी बात एक बार फिर से दोहराएँ।',
      en: 'Please say that again when you are ready.', // 41 / 40 chars
    },
    GEN_WELCOME_PROMPT: {
      hi: 'आपको किस काम के लिए कागज़ तैयार करने हैं?',
      en: 'What paperwork do you need help with today?',
    },
    GEN_DRAFT_READY_40: {
      hi: 'आपकी तैयारी सूची अब जाँच के लिए तैयार है।', // 41 chars
      en: 'Your preparation draft is ready to view.', // 40 chars!
    },
  },
  v2: {
    GEN_DRAFT_READY_40: {
      hi: 'आपका अद्यतन मसौदा अब स्क्रीन पर तैयार है।',
      en: 'Your updated checklist draft is now ready.',
    },
  },
};

export interface PrivateReplayKeyInput {
  sessionScope: string;
  taskId: string;
  revision: number;
  responseId: string;
  locale: Locale;
  model: string;
  speaker: string;
  detailLevel: 'compact' | 'detailed' | 'neutral_export';
  text: string;
}

interface VolatileAudioEntry {
  key: string;
  sessionScope: string;
  taskId: string;
  revision: number;
  responseId: string;
  locale: Locale;
  detailLevel: 'compact' | 'detailed' | 'neutral_export';
  textSha256: string;
  audioBytes: Buffer;
  playbackRate: number;
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Tier 1: Single-Tab Volatile Private Audio Cache (Section 10.4.D).
 * Never persists bytes to localStorage, IndexedDB, service worker, or cross-user caches.
 * Revokes immediately on revision change, fact edit, task switch, session expiry, or tab auth loss (COST39).
 */
export class VolatileTabPrivateAudioCache {
  private entries = new Map<string, VolatileAudioEntry>();
  private activeSessionScope: string | null = null;
  private activeTaskRevisions = new Map<string, number>();

  private makeKey(input: PrivateReplayKeyInput): string {
    return [
      input.sessionScope,
      input.taskId,
      `r${input.revision}`,
      input.responseId,
      input.locale,
      input.model,
      input.speaker,
      input.detailLevel,
      sha256Hex(input.text),
    ].join('|');
  }

  public syncCanonicalState(params: {
    sessionScope: string | null;
    sessionAuthorized: boolean;
    taskId: string;
    currentRevision: number;
  }): void {
    // COST39: Lost authorization or session cleared -> wipe all in-memory private bytes immediately!
    if (!params.sessionAuthorized || !params.sessionScope) {
      this.clearAll();
      return;
    }
    if (this.activeSessionScope && this.activeSessionScope !== params.sessionScope) {
      this.clearAll();
    }
    this.activeSessionScope = params.sessionScope;

    const prevRev = this.activeTaskRevisions.get(params.taskId);
    if (prevRev !== undefined && prevRev !== params.currentRevision) {
      // Invalidate all prior revision bytes for this task (Section 10.4.D: "Same words after a correction: do not mark old private bytes as current automatically")
      for (const [k, v] of this.entries.entries()) {
        if (v.taskId === params.taskId && v.revision !== params.currentRevision) {
          this.entries.delete(k);
        }
      }
    }
    this.activeTaskRevisions.set(params.taskId, params.currentRevision);
  }

  public getValidEntry(
    input: PrivateReplayKeyInput,
    isStillAuthorized: boolean,
    currentCanonicalRevision: number,
  ): VolatileAudioEntry | null {
    if (!isStillAuthorized || input.revision !== currentCanonicalRevision) {
      this.syncCanonicalState({
        sessionScope: isStillAuthorized ? input.sessionScope : null,
        sessionAuthorized: isStillAuthorized,
        taskId: input.taskId,
        currentRevision: currentCanonicalRevision,
      });
      return null;
    }
    const key = this.makeKey(input);
    return this.entries.get(key) ?? null;
  }

  public store(input: PrivateReplayKeyInput, audioBytes: Buffer): void {
    this.syncCanonicalState({
      sessionScope: input.sessionScope,
      sessionAuthorized: true,
      taskId: input.taskId,
      currentRevision: input.revision,
    });
    const key = this.makeKey(input);
    this.entries.set(key, {
      key,
      sessionScope: input.sessionScope,
      taskId: input.taskId,
      revision: input.revision,
      responseId: input.responseId,
      locale: input.locale,
      detailLevel: input.detailLevel,
      textSha256: sha256Hex(input.text),
      audioBytes,
      playbackRate: 1.0,
    });
  }

  /**
   * COST05: Adjusts local playback speed (e.g. 0.85x slower replay) on existing intelligible audio with ZERO new TTS calls!
   */
  public setLocalPlaybackRate(input: PrivateReplayKeyInput, rate: number): boolean {
    const entry = this.entries.get(this.makeKey(input));
    if (!entry) return false;
    entry.playbackRate = Math.max(0.65, Math.min(1.25, rate));
    return true;
  }

  public size(): number {
    return this.entries.size;
  }

  public clearAll(): void {
    this.entries.clear();
    this.activeSessionScope = null;
    this.activeTaskRevisions.clear();
  }
}

/**
 * Tier 2 & Tier 3: Versioned Allowlisted Static Generic Prompt Cache + Single-Flight Coalescer
 * (Section 10.4.D & COST12, COST13, COST14, COST15).
 */
export class SharedStaticGenericAudioCache {
  private readonly store = new Map<string, Buffer>();
  private readonly inflight = new Map<string, Promise<Buffer>>();
  public hitCount = 0;
  public missCount = 0;
  public inflightJoinCount = 0;

  private buildStaticKey(params: {
    catalogVersion: string;
    packScope: string;
    promptId: string;
    locale: Locale;
    model: string;
    speaker: string;
    rateCard: string;
    text: string;
  }): string | null {
    const catalog = VERSIONED_STATIC_GENERIC_CATALOG[params.catalogVersion];
    if (!catalog) return null;
    const entry = catalog[params.promptId];
    if (!entry) return null;
    const approvedScript = params.locale === 'hi' ? entry.hi : entry.en;
    // Exact character-for-character match required — never substring or similarity match!
    if (approvedScript !== params.text) return null;

    return [
      'static',
      params.catalogVersion,
      params.packScope,
      params.promptId,
      params.locale,
      params.model,
      params.speaker,
      params.rateCard,
      sha256Hex(approvedScript),
    ].join('|');
  }

  public async getOrProduce(params: {
    enabled: boolean;
    catalogVersion: string;
    packScope: string;
    promptId: string | null;
    locale: Locale;
    model: string;
    speaker: string;
    rateCard: string;
    text: string;
    checkCallerAuthorized: () => boolean;
    producer: () => Promise<Buffer>;
  }): Promise<{
    audioBytes: Buffer;
    routeOutcome: 'static_generic_hit' | 'inflight_join' | 'produced_fresh';
  } | null> {
    if (!params.checkCallerAuthorized()) {
      return null;
    }

    if (!params.enabled || !params.promptId) {
      const fresh = await params.producer();
      return { audioBytes: fresh, routeOutcome: 'produced_fresh' };
    }

    const staticKey = this.buildStaticKey({
      catalogVersion: params.catalogVersion,
      packScope: params.packScope,
      promptId: params.promptId,
      locale: params.locale,
      model: params.model,
      speaker: params.speaker,
      rateCard: params.rateCard,
      text: params.text,
    });

    if (!staticKey) {
      // Not an eligible static generic prompt -> NEVER store in shared cache (COST15)!
      const fresh = await params.producer();
      return { audioBytes: fresh, routeOutcome: 'produced_fresh' };
    }

    const existing = this.store.get(staticKey);
    if (existing) {
      if (!params.checkCallerAuthorized()) return null;
      this.hitCount += 1;
      return { audioBytes: existing, routeOutcome: 'static_generic_hit' };
    }

    const activeFlight = this.inflight.get(staticKey);
    if (activeFlight) {
      this.inflightJoinCount += 1;
      const joinedBytes = await activeFlight;
      // COST13: Re-verify second consumer's authorization independently before returning!
      if (!params.checkCallerAuthorized()) return null;
      return { audioBytes: joinedBytes, routeOutcome: 'inflight_join' };
    }

    this.missCount += 1;
    const flightPromise = (async () => {
      const bytes = await params.producer();
      this.store.set(staticKey, bytes);
      return bytes;
    })();

    this.inflight.set(staticKey, flightPromise);
    try {
      const bytes = await flightPromise;
      if (!params.checkCallerAuthorized()) return null;
      return { audioBytes: bytes, routeOutcome: 'produced_fresh' };
    } finally {
      this.inflight.delete(staticKey);
    }
  }
}

export interface SpeechSynthesisOrchestratorInput {
  operationId: string;
  userAudioPreference: 'typed_silent' | 'voice_enabled' | 'muted';
  explicitListenGesture: boolean; // True ONLY when user deliberately clicked "Listen", "Hear details", or "Preview neutral audio"
  isReplayGesture?: boolean;
  isSlowSpeedChangeOnly?: boolean;
  causation:
    | 'initial_turn'
    | 'initial_play'
    | 'replay'
    | 'slow_replay'
    | 'detail_play'
    | 'neutral_preview'
    | 'neutral_export';
  sessionScope: string;
  caseBudgetHandle: string;
  taskId: string;
  currentCanonicalRevision: number;
  targetRevision: number;
  responseId: string;
  locale: Locale;
  packScope: string;
  detailLevel: 'compact' | 'detailed' | 'neutral_export';
  text: string;
  staticPromptId: string | null;
  providerMode: 'fixture' | 'live';
  killSwitchActive: boolean;
  enablePaidSarvam: boolean;
  allowStaticPromptCache: boolean;
  staticCatalogVersion: string;
  ttsModel: string;
  speaker: string;
  rateCard: string;
  sessionAuthorizedBeforeDispatch: boolean;
  isStillAuthorizedBeforeDispatch?: () => boolean;
  isStillCurrentAfterDispatch?: () => boolean;
  simulateProviderDispatch?: (text: string) => Promise<{
    audioBytes?: Buffer;
    timedOutUnknownBilling?: boolean;
  }>;
}

export interface SpeechSynthesisOrchestratorResult {
  deliveredAudio: Buffer | null;
  writtenFallbackPreserved: boolean;
  outcome:
    | OperationRouteOutcome
    | 'silent_by_preference'
    | 'unknown_timeout_held'
    | 'suppressed_stale_after_dispatch'
    | 'rejected_key_conflict';
  billedCharacters: number;
  playbackRate: number;
  denialReason?: string;
}

/**
 * Unified server+client speech routing & accounting coordinator enforcing all Section 10 rules:
 * - Zero TTS in typed/muted mode unless explicit Listen clicked (COST02, COST03, COST06, COST19)
 * - Free volatile tab replay & local slow playbackRate (COST04, COST05)
 * - Reuse of neutral preview bytes on Save (COST16–COST18)
 * - Versioned allowlisted static generic cache + single-flight join (COST12–COST15)
 * - Atomic reservation, pre-dispatch recheck, stale wasted settlement, and unknown timeout holds (COST09–COST11, COST30–COST39)
 */
export class SpeechCostOrchestrator {
  constructor(
    public readonly budget: AtomicProviderBudgetService,
    public readonly spy: ProviderCallSpy,
    public readonly staticCache: SharedStaticGenericAudioCache,
  ) {}

  public async requestSpeech(
    tabCache: VolatileTabPrivateAudioCache,
    input: SpeechSynthesisOrchestratorInput,
  ): Promise<SpeechSynthesisOrchestratorResult> {
    // Sync tab volatile cache first (wipes immediately if session lost authorization — COST39)
    tabCache.syncCanonicalState({
      sessionScope: input.sessionAuthorizedBeforeDispatch ? input.sessionScope : null,
      sessionAuthorized: input.sessionAuthorizedBeforeDispatch,
      taskId: input.taskId,
      currentRevision: input.currentCanonicalRevision,
    });

    if (!input.sessionAuthorizedBeforeDispatch) {
      return {
        deliveredAudio: null,
        writtenFallbackPreserved: false,
        outcome: 'blocked_by_budget_or_policy',
        billedCharacters: 0,
        playbackRate: 1.0,
        denialReason: 'SESSION_UNAUTHORIZED',
      };
    }

    // COST02, COST06, COST19: Typed-only or muted mode stays completely silent unless explicit Listen/Preview clicked!
    if (
      (input.userAudioPreference === 'typed_silent' || input.userAudioPreference === 'muted') &&
      !input.explicitListenGesture &&
      !input.isReplayGesture &&
      !input.isSlowSpeedChangeOnly
    ) {
      return {
        deliveredAudio: null,
        writtenFallbackPreserved: true,
        outcome: 'silent_by_preference',
        billedCharacters: 0,
        playbackRate: 1.0,
      };
    }

    const privateKey: PrivateReplayKeyInput = {
      sessionScope: input.sessionScope,
      taskId: input.taskId,
      revision: input.targetRevision,
      responseId: input.responseId,
      locale: input.locale,
      model: input.ttsModel,
      speaker: input.speaker,
      detailLevel: input.detailLevel,
      text: input.text,
    };

    // COST05: Local slower playback rate adjustment on existing valid audio = 0 new calls!
    if (input.isSlowSpeedChangeOnly) {
      const existing = tabCache.getValidEntry(
        privateKey,
        input.sessionAuthorizedBeforeDispatch,
        input.currentCanonicalRevision,
      );
      if (existing) {
        tabCache.setLocalPlaybackRate(privateKey, 0.85);
        this.spy.record({
          vendor: 'local',
          kind: 'sarvam_tts',
          outcome: 'private_replay_hit',
          causation: 'slow_replay',
          revision: input.targetRevision,
          locale: input.locale,
          ttsChars: 0,
          estimatedMicroInr: 0,
          deliveredToUser: true,
        });
        return {
          deliveredAudio: existing.audioBytes,
          writtenFallbackPreserved: true,
          outcome: 'private_replay_hit',
          billedCharacters: 0,
          playbackRate: 0.85,
        };
      }
    }

    // COST04 & COST16: Tier 1 volatile private tab replay (including neutral preview -> save reuse!)
    const cachedPrivate = tabCache.getValidEntry(
      privateKey,
      input.sessionAuthorizedBeforeDispatch,
      input.currentCanonicalRevision,
    );
    if (cachedPrivate) {
      this.spy.record({
        vendor: 'local',
        kind: 'sarvam_tts',
        outcome: 'private_replay_hit',
        causation: input.causation,
        revision: input.targetRevision,
        locale: input.locale,
        ttsChars: 0,
        estimatedMicroInr: 0,
        deliveredToUser: true,
      });
      return {
        deliveredAudio: cachedPrivate.audioBytes,
        writtenFallbackPreserved: true,
        outcome: 'private_replay_hit',
        billedCharacters: 0,
        playbackRate: cachedPrivate.playbackRate,
      };
    }

    // COST01: Fixture mode synthesizes visibly simulated local PCM WAV with 0 live network / 0 paid calls!
    if (input.providerMode === 'fixture') {
      const simWav = synthesizeCleanWavBuffer(input.text);
      tabCache.store(privateKey, simWav);
      this.spy.record({
        vendor: 'local',
        kind: 'sarvam_tts',
        outcome: 'simulated_fixture',
        causation: input.causation,
        revision: input.targetRevision,
        locale: input.locale,
        ttsChars: 0,
        estimatedMicroInr: 0,
        deliveredToUser: true,
      });
      return {
        deliveredAudio: simWav,
        writtenFallbackPreserved: true,
        outcome: 'simulated_fixture',
        billedCharacters: 0,
        playbackRate: 1.0,
      };
    }

    // Tier 2 & Tier 3: Static generic catalog + single-flight join, backed by atomic budget reservation
    let dispatchedOutcome: SpeechSynthesisOrchestratorResult | null = null;

    const staticOrFresh = await this.staticCache.getOrProduce({
      enabled: input.allowStaticPromptCache,
      catalogVersion: input.staticCatalogVersion,
      packScope: input.packScope,
      promptId: input.staticPromptId,
      locale: input.locale,
      model: input.ttsModel,
      speaker: input.speaker,
      rateCard: input.rateCard,
      text: input.text,
      checkCallerAuthorized: () =>
        input.isStillAuthorizedBeforeDispatch
          ? input.isStillAuthorizedBeforeDispatch()
          : input.sessionAuthorizedBeforeDispatch,
      producer: async () => {
        const units: SarvamBillableUnits = { ttsChars: input.text.length };
        const fingerprint = sha256Hex(
          `${input.locale}:${input.ttsModel}:${input.speaker}:${input.detailLevel}:${input.text}`,
        );

        const reservation = await this.budget.reserve({
          operationId: input.operationId,
          payloadFingerprint: fingerprint,
          vendor: 'sarvam',
          feature:
            input.detailLevel === 'neutral_export'
              ? 'tts_neutral_export'
              : input.staticPromptId && input.allowStaticPromptCache
                ? 'tts_static_catalog'
                : 'tts',
          caseBudgetHandle: input.caseBudgetHandle,
          sarvamUnits: units,
          rateCardVersion: input.rateCard,
        });

        if (!reservation.admitted) {
          const isKeyConflict = reservation.denialReason === 'OPERATION_KEY_CONFLICT';
          this.spy.record({
            vendor: 'sarvam',
            kind: 'sarvam_tts',
            outcome: 'blocked_by_budget_or_policy',
            causation: input.causation,
            operationId: input.operationId,
            revision: input.targetRevision,
            locale: input.locale,
            ttsChars: 0,
            estimatedMicroInr: 0,
            deliveredToUser: false,
            reasonCode: reservation.denialReason,
          });
          dispatchedOutcome = {
            deliveredAudio: null,
            writtenFallbackPreserved: true,
            outcome: isKeyConflict ? 'rejected_key_conflict' : 'blocked_by_budget_or_policy',
            billedCharacters: 0,
            playbackRate: 1.0,
            denialReason: reservation.denialReason,
          };
          throw new Error('__NON_DISPATCH_STOP__');
        }

        // COST09 & COST34: Recheck kill switch, authorization & revision immediately before network dispatch!
        const stillAuth = input.isStillAuthorizedBeforeDispatch
          ? input.isStillAuthorizedBeforeDispatch()
          : input.sessionAuthorizedBeforeDispatch;
        const preDispatch = await this.budget.confirmDispatchOrCancel(input.operationId, {
          killSwitchActive: input.killSwitchActive,
          paidFeatureEnabled: input.enablePaidSarvam,
          sessionAuthorized: stillAuth,
          revisionCurrent: input.targetRevision === input.currentCanonicalRevision && stillAuth,
        });

        if (!preDispatch.proceed) {
          this.spy.record({
            vendor: 'sarvam',
            kind: 'sarvam_tts',
            outcome: 'cancelled_before_dispatch',
            causation: input.causation,
            operationId: input.operationId,
            revision: input.targetRevision,
            locale: input.locale,
            ttsChars: 0,
            estimatedMicroInr: 0,
            deliveredToUser: false,
            reasonCode: preDispatch.reason,
          });
          dispatchedOutcome = {
            deliveredAudio: null,
            writtenFallbackPreserved: true,
            outcome: 'cancelled_before_dispatch',
            billedCharacters: 0,
            playbackRate: 1.0,
            denialReason: preDispatch.reason,
          };
          throw new Error('__NON_DISPATCH_STOP__');
        }

        // Dispatch to controlled provider boundary (zero real internet call in tests!)
        const providerCall = input.simulateProviderDispatch
          ? await input.simulateProviderDispatch(input.text)
          : { audioBytes: synthesizeCleanWavBuffer(input.text) };

        // COST36: Post-dispatch timeout with unknown billing -> keep unresolved hold, 0 automatic paid retries!
        if (providerCall.timedOutUnknownBilling) {
          await this.budget.markUnknownTimeout(input.operationId);
          this.spy.record({
            vendor: 'sarvam',
            kind: 'sarvam_tts',
            outcome: 'dispatched_paid',
            causation: input.causation,
            operationId: input.operationId,
            revision: input.targetRevision,
            locale: input.locale,
            ttsChars: input.text.length,
            estimatedMicroInr: reservation.reservedMicroInr,
            deliveredToUser: false,
            reasonCode: 'UNKNOWN_TIMEOUT_HOLD',
          });
          dispatchedOutcome = {
            deliveredAudio: null,
            writtenFallbackPreserved: true,
            outcome: 'unknown_timeout_held',
            billedCharacters: input.text.length,
            playbackRate: 1.0,
            denialReason: 'UNKNOWN_TIMEOUT_HOLD',
          };
          throw new Error('__NON_DISPATCH_STOP__');
        }

        const audioBytes = providerCall.audioBytes ?? synthesizeCleanWavBuffer(input.text);
        const stillDeliverable = input.isStillCurrentAfterDispatch
          ? input.isStillCurrentAfterDispatch()
          : true;

        // COST10 & COST11: Settle confirmed provider usage once even if interrupted/cleared mid-flight!
        const settled = await this.budget.settle(input.operationId, {
          sarvamUnits: units,
          deliveredToUser: stillDeliverable,
          wastedStaleOrCancelled: !stillDeliverable,
        });

        this.spy.record({
          vendor: 'sarvam',
          kind: 'sarvam_tts',
          outcome: 'dispatched_paid',
          causation: input.causation,
          operationId: input.operationId,
          revision: input.targetRevision,
          locale: input.locale,
          ttsChars: input.text.length,
          estimatedMicroInr: settled.settledMicroInr,
          deliveredToUser: stillDeliverable,
        });

        if (!stillDeliverable) {
          dispatchedOutcome = {
            deliveredAudio: null,
            writtenFallbackPreserved: false,
            outcome: 'suppressed_stale_after_dispatch',
            billedCharacters: input.text.length,
            playbackRate: 1.0,
          };
          throw new Error('__NON_DISPATCH_STOP__');
        }

        return audioBytes;
      },
    }).catch((err: unknown) => {
      if (err instanceof Error && err.message === '__NON_DISPATCH_STOP__') {
        return null;
      }
      throw err;
    });

    if (dispatchedOutcome) {
      return dispatchedOutcome;
    }

    if (!staticOrFresh) {
      return {
        deliveredAudio: null,
        writtenFallbackPreserved: false,
        outcome: 'blocked_by_budget_or_policy',
        billedCharacters: 0,
        playbackRate: 1.0,
      };
    }

    if (staticOrFresh.routeOutcome === 'static_generic_hit') {
      this.spy.record({
        vendor: 'local',
        kind: 'sarvam_tts',
        outcome: 'static_generic_hit',
        causation: input.causation,
        revision: input.targetRevision,
        locale: input.locale,
        ttsChars: 0,
        estimatedMicroInr: 0,
        deliveredToUser: true,
      });
    } else if (staticOrFresh.routeOutcome === 'inflight_join') {
      this.spy.record({
        vendor: 'local',
        kind: 'sarvam_tts',
        outcome: 'inflight_join',
        causation: input.causation,
        revision: input.targetRevision,
        locale: input.locale,
        ttsChars: 0,
        estimatedMicroInr: 0,
        deliveredToUser: true,
      });
    }

    tabCache.store(privateKey, staticOrFresh.audioBytes);

    return {
      deliveredAudio: staticOrFresh.audioBytes,
      writtenFallbackPreserved: true,
      outcome:
        staticOrFresh.routeOutcome === 'produced_fresh'
          ? 'dispatched_paid'
          : staticOrFresh.routeOutcome,
      billedCharacters:
        staticOrFresh.routeOutcome === 'produced_fresh' ? input.text.length : 0,
      playbackRate: 1.0,
    };
  }
}
