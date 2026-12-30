import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import {
  loadActiveServicePack,
  ServicePackError,
  type LoadedServiceModule,
} from '@/services/packLoader';
import { ServiceRegistry } from '@/services/registry';
import { projectCaseState } from '@/domain/engine';
import { buildCompactSpeechPlan } from '@/domain/speechPlan';
import { projectUniversalTaskToCaseProjection } from '@/domain/multiTaskEngine';
import { DEMO_SIMULATED_CLIPS } from '@/providers/adapters';
import { getActivePortalAssistanceManager } from '@/portal/portalAdapter';
import { getActiveAgenticPortalRuntime } from '@/portal/agenticTools';
import { buildEmptyGeneralWelcomeProjection } from './turnOrchestrator';
import { GUIDE_STEP_SPEECH } from './filingHelp';
import { getServerConfig, ConfigValidationError, type ServerConfig } from './config';
import { resolveDeploymentCapabilities, type DeploymentCapabilities } from './policy';
import {
  deriveCsrfToken,
  derivePseudonymousNetworkKey,
  getSessionCookieName,
  hashSessionToken,
  jsonError,
  readSessionTokenFromRequest,
  verifyCsrfToken,
  verifySameOriginRequest,
} from './security';
import {
  computeSessionLifecycleStatus,
  getActiveSessionStore,
  StoreUnavailableError,
  type RateLimitOperation,
  type SessionStore,
  type StoredSessionRecord,
} from './store';

export interface AuthenticatedContext {
  requestId: string;
  config: ServerConfig;
  capabilities: DeploymentCapabilities;
  registry: ServiceRegistry | null;
  store: SessionStore;
  packModule: LoadedServiceModule;
  sessionHash: string;
  session: StoredSessionRecord;
  csrfToken: string;
  networkKey: string;
}

export function createRequestId(): string {
  return `req_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function isUniversalMultiTaskActive(record: StoredSessionRecord): boolean {
  if (!record.multiTask) return false;
  const active = record.multiTask.tasks[record.multiTask.activeTaskId];
  if (!active) return false;
  if (active.intent === 'cited_only_inquiry') return true;
  return Boolean(
    active.serviceKey && active.serviceKey.serviceId !== 'delhi-wcd-widow-new',
  );
}

export function computeEffectiveProjection(
  record: StoredSessionRecord,
  packModule: LoadedServiceModule,
  config: ServerConfig,
) {
  const isSimulated =
    config.providerMode === 'fixture' ||
    config.gates.paidProviderKillSwitch ||
    !config.gates.enablePaidSarvam;

  if (
    record.chatThread?.overrideProjection &&
    record.chatThread.overrideProjection.revision === record.state.revision
  ) {
    return {
      ...record.chatThread.overrideProjection,
      locale: record.state.locale,
      lowBandwidthMode: record.state.lowBandwidthMode,
    };
  }

  if (isUniversalMultiTaskActive(record) && record.multiTask) {
    const activeTask = record.multiTask.tasks[record.multiTask.activeTaskId];
    const effectiveMod =
      activeTask?.intent === 'cited_only_inquiry' ? null : packModule;
    return projectUniversalTaskToCaseProjection(
      effectiveMod,
      record.multiTask,
      record.state,
      isSimulated,
    );
  }

  if (
    config.deploymentPolicy === 'general' &&
    !record.chatThread?.activeGoal &&
    record.state.snapshot.scopeStatus === 'unknown' &&
    record.state.revision === 0
  ) {
    return buildEmptyGeneralWelcomeProjection(record.state, isSimulated);
  }

  return projectCaseState(packModule, record.state, isSimulated);
}

export function registerPermittedResponse(
  record: StoredSessionRecord,
  packModule: LoadedServiceModule,
  config: ServerConfig,
) {
  const proj = computeEffectiveProjection(record, packModule, config);
  const speechPlan = buildCompactSpeechPlan(record.state, proj);
  record.permittedResponses[proj.responseId] = {
    revision: proj.revision,
    textHi: speechPlan.detailedHi,
    textEn: speechPlan.detailedEn,
    conciseHi:
      config.sarvamBudget.defaultReply === 'concise'
        ? speechPlan.compactHi
        : proj.conciseSpokenReplyHi,
    conciseEn:
      config.sarvamBudget.defaultReply === 'concise'
        ? speechPlan.compactEn
        : proj.conciseSpokenReplyEn,
    createdAtMs: Date.now(),
  };

  // Register neutral, identifier-free spoken step prompts for any open self-paced guide at the current revision
  const openGuide = record.chatThread?.activeGuide;
  if (openGuide && !openGuide.closed) {
    const steps = GUIDE_STEP_SPEECH[openGuide.guideKey];
    steps.forEach((pair, idx) => {
      record.permittedResponses[`resp_guide_${openGuide.guideKey}_step_${idx + 1}`] = {
        revision: proj.revision,
        textEn: pair[0],
        textHi: pair[1],
        conciseEn: pair[0],
        conciseHi: pair[1],
        createdAtMs: Date.now(),
      };
    });
  }
  return proj;
}

export function buildClientSessionPayload(
  record: StoredSessionRecord,
  packModule: LoadedServiceModule,
  config: ServerConfig,
  csrfToken: string,
  extra?: Record<string, unknown>,
) {
  const capabilities = resolveDeploymentCapabilities(config);
  const projection = computeEffectiveProjection(record, packModule, config);
  const speechPlan = buildCompactSpeechPlan(record.state, projection);
  const lifecycle = computeSessionLifecycleStatus(
    record,
    capabilities.idleTtlSeconds * 1000,
  );

  let availableServices:
    | Array<{
        serviceId: string;
        version: string;
        titleEn: string;
        titleHi: string;
        variantLabelEn: string;
        variantLabelHi: string;
        isSyntheticFictional: boolean;
      }>
    | undefined;

  if (capabilities.allowMultiService) {
    const reg = new ServiceRegistry(config);
    availableServices = reg.listAvailableServices().map((m) => ({
      serviceId: m.pack.id,
      version: m.pack.version,
      titleEn: m.serviceTitleEn,
      titleHi: m.serviceTitleHi,
      variantLabelEn: m.metadata.variantLabelEn,
      variantLabelHi: m.metadata.variantLabelHi,
      isSyntheticFictional: m.metadata.isSyntheticFictional,
    }));
  }

  const activeUniversalTask = record.multiTask
    ? record.multiTask.tasks[record.multiTask.activeTaskId] ?? null
    : null;

  return {
    revision: projection.revision,
    responseId: projection.responseId,
    csrfToken,
    projection,
    speechPlan,
    lifecycle,
    deploymentPolicy: capabilities.policy,
    audioLimits: {
      maxAudioSecondsPerTurn: config.limits.maxAudioSecondsPerTurn,
      maxAudioBytesPerTurn: config.limits.maxAudioBytesPerTurn,
    },
    capabilities: {
      allowMultiService: capabilities.allowMultiService,
      allowCitedPublicResearch: capabilities.allowCitedPublicResearch,
      allowLocalDocumentReview: capabilities.allowLocalDocumentReview,
      allowServerPersonalUploads: capabilities.allowServerPersonalUploads,
      allowPortalGuidance: capabilities.allowPortalGuidance,
      allowExtensionPairing: capabilities.allowExtensionPairing,
      allowPracticePortalSimulator: capabilities.allowPracticePortalSimulator,
    },
    availableServices,
    multiTaskSummary: activeUniversalTask
      ? {
          activeTaskId: activeUniversalTask.taskId,
          parentTaskId: activeUniversalTask.parentTaskId,
          coverageLevel: activeUniversalTask.coverageLevel,
          intent: activeUniversalTask.intent,
          pendingCrossTaskConsentItems:
            activeUniversalTask.plan?.pendingCrossTaskConsentItems ?? [],
          portalGuidance: packModule.metadata.officialPortal ?? null,
        }
      : {
          activeTaskId: 'primary',
          parentTaskId: null,
          coverageLevel: 'supported_preparation' as const,
          intent: 'checklist_preparation' as const,
          pendingCrossTaskConsentItems: [],
          portalGuidance: capabilities.allowPortalGuidance
            ? packModule.metadata.officialPortal ?? null
            : null,
        },
    // Expose selectable simulated clips ONLY in demo + fixture mode (Section 5.4)
    simulatedClips:
      config.packMode === 'demo' && config.providerMode === 'fixture' && capabilities.policy !== 'general'
        ? DEMO_SIMULATED_CLIPS.map((c) => ({
            id: c.id,
            labelEn: c.labelEn,
            labelHi: c.labelHi,
          }))
        : undefined,
    chatThread: record.chatThread
      ? {
          messages: record.chatThread.messages,
          activeGoal: record.chatThread.activeGoal,
          pausedGoals: record.chatThread.pausedGoals.map((g) => ({
            type: g.type,
            id: g.id,
            labelEn: g.labelEn,
            labelHi: g.labelHi,
            variant: g.variant ?? null,
          })),
          voiceMutedByCommand: record.chatThread.voiceMutedByCommand,
          guidanceOnlyLock: Boolean(record.chatThread.guidanceOnlyLock),
          activeGuide: record.chatThread.activeGuide ?? null,
          activeDraft: record.chatThread.activeDraft ?? null,
          livePortalState: record.chatThread.livePortalState ?? null,
        }
      : undefined,
    ...extra,
  };
}

export async function guardAuthenticatedRoute(
  req: NextRequest,
  options: {
    mutating: boolean;
    touchIdleOnRead?: boolean;
    rateLimitOp?: RateLimitOperation;
  },
): Promise<
  | { ok: true; ctx: AuthenticatedContext }
  | { ok: false; response: ReturnType<typeof jsonError> }
> {
  const requestId = createRequestId();

  let config: ServerConfig;
  let capabilities: DeploymentCapabilities;
  let registry: ServiceRegistry | null = null;
  let defaultPackModule: LoadedServiceModule;
  try {
    config = getServerConfig();
    capabilities = resolveDeploymentCapabilities(config);
    if (capabilities.allowMultiService) {
      registry = new ServiceRegistry(config);
      defaultPackModule = loadActiveServicePack({
        packMode: config.packMode,
        appOrigin: config.appOrigin,
      });
    } else {
      defaultPackModule = loadActiveServicePack({
        packMode: config.packMode,
        appOrigin: config.appOrigin,
      });
    }
  } catch (err) {
    if (err instanceof ConfigValidationError || err instanceof ServicePackError) {
      return {
        ok: false,
        response: jsonError(
          503,
          err.code,
          'Service configuration or pack is unavailable. Failing closed.',
          requestId,
          { retryable: false },
        ),
      };
    }
    return {
      ok: false,
      response: jsonError(503, 'SERVICE_UNAVAILABLE', 'Service is unavailable.', requestId),
    };
  }

  if (options.mutating && !verifySameOriginRequest(req, config)) {
    return {
      ok: false,
      response: jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin write rejected.', requestId, {
        retryable: false,
      }),
    };
  }

  const rawToken = readSessionTokenFromRequest(req, config);
  if (!rawToken) {
    return {
      ok: false,
      response: jsonError(
        401,
        'SESSION_REQUIRED',
        'Your session has ended. Start a new session to continue.',
        requestId,
        { retryable: false },
      ),
    };
  }

  const sessionHash = hashSessionToken(rawToken, config.sessionSecret);
  if (options.mutating) {
    const providedCsrf = req.headers.get('x-csrf-token');
    if (!verifyCsrfToken(providedCsrf, sessionHash, config.sessionSecret)) {
      return {
        ok: false,
        response: jsonError(
          403,
          'INVALID_CSRF',
          'Security token mismatch. Refresh the page.',
          requestId,
          { retryable: false },
        ),
      };
    }
  }

  const store = getActiveSessionStore(config);
  const networkKey = derivePseudonymousNetworkKey(req, config);

  try {
    if (options.rateLimitOp) {
      const rl = await store.checkRateLimit(options.rateLimitOp, sessionHash, networkKey);
      if (!rl.allowed) {
        return {
          ok: false,
          response: jsonError(
            429,
            'RATE_LIMITED',
            `Please wait ${rl.retryAfterSeconds} seconds before trying again.`,
            requestId,
            { retryable: true, retryAfterSeconds: rl.retryAfterSeconds },
          ),
        };
      }
    }

    const touchIdle = options.touchIdleOnRead ?? options.mutating;
    const session = await store.getSession(sessionHash, touchIdle);
    if (!session) {
      getActivePortalAssistanceManager().revokePairingsForSession(sessionHash);
      getActiveAgenticPortalRuntime().purgeSessionOperations(sessionHash);
      return {
        ok: false,
        response: jsonError(
          401,
          'SESSION_EXPIRED',
          'Your session expired or was cleared. Start a new session.',
          requestId,
          { retryable: false, clearCookieName: getSessionCookieName(config) },
        ),
      };
    }

    let packModule: LoadedServiceModule | null = null;
    try {
      if (registry && capabilities.allowMultiService) {
        packModule = registry.resolve({
          serviceId: session.state.packId,
          version: session.state.packVersion,
        });
      } else {
        packModule =
          session.state.packId === defaultPackModule.pack.id ? defaultPackModule : null;
      }
    } catch (err) {
      if (err instanceof ServicePackError) {
        packModule = null;
      } else {
        throw err;
      }
    }

    // Verify pinned pack version & checksum match loaded pack (Section 2 & 5.3)
    if (
      !packModule ||
      session.state.packId !== packModule.pack.id ||
      session.state.packVersion !== packModule.pack.version ||
      session.state.packChecksum !== packModule.checksum
    ) {
      await store.deleteSession(sessionHash);
      return {
        ok: false,
        response: jsonError(
          409,
          'PACK_VERSION_CHANGED',
          'The service rule pack was updated or withdrawn. Please start a fresh session.',
          requestId,
          { retryable: false, clearCookieName: getSessionCookieName(config) },
        ),
      };
    }

    return {
      ok: true,
      ctx: {
        requestId,
        config,
        capabilities,
        registry,
        store,
        packModule,
        sessionHash,
        session,
        csrfToken: deriveCsrfToken(sessionHash, config.sessionSecret),
        networkKey,
      },
    };
  } catch (err) {
    if (err instanceof StoreUnavailableError) {
      return {
        ok: false,
        response: jsonError(
          503,
          'STORE_UNAVAILABLE',
          'Temporary storage is unavailable. No new paid requests were sent. You can stop recording locally.',
          requestId,
          { retryable: true, retryAfterSeconds: 10 },
        ),
      };
    }
    return {
      ok: false,
      response: jsonError(
        503,
        'INTERNAL_ERROR',
        'Temporary server issue. Please try again.',
        requestId,
      ),
    };
  }
}
