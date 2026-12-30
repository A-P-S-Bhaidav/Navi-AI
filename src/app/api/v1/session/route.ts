import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { loadActiveServicePack, ServicePackError } from '@/services/packLoader';
import { createInitialCaseState } from '@/domain/engine';
import { getServerConfig, ConfigValidationError } from '@/server/config';
import { resolveDeploymentCapabilities } from '@/server/policy';
import {
  attachSessionCookie,
  deriveCsrfToken,
  derivePseudonymousNetworkKey,
  expireSessionCookie,
  generateOpaqueSessionToken,
  hashSessionToken,
  jsonError,
  logOperationalEvent,
  readSessionTokenFromRequest,
  verifyCsrfToken,
  verifySameOriginRequest,
} from '@/server/security';
import {
  getActiveSessionStore,
  StoreUnavailableError,
  type StoredSessionRecord,
} from '@/server/store';
import { getActiveProviderBudgetService } from '@/server/budget';
import { getActivePortalAssistanceManager } from '@/portal/portalAdapter';
import { getActiveAgenticPortalRuntime } from '@/portal/agenticTools';
import { purgeSessionDocumentManager } from '@/app/api/v1/documents/route';
import {
  buildClientSessionPayload,
  createRequestId,
  guardAuthenticatedRoute,
  registerPermittedResponse,
} from '@/server/apiHelpers';
import { createInitialConversationThread } from '@/server/turnOrchestrator';

export const dynamic = 'force-dynamic';

const CreateSessionBodySchema = z
  .object({
    consent: z.boolean(),
    locale: z.enum(['hi', 'en']).default('hi'),
  })
  .strict();

export async function POST(req: NextRequest) {
  const startMs = performance.now();
  const requestId = createRequestId();

  let config;
  let packModule;
  try {
    config = getServerConfig();
    packModule = loadActiveServicePack({
      packMode: config.packMode,
      appOrigin: config.appOrigin,
    });
  } catch (err) {
    const code =
      err instanceof ConfigValidationError || err instanceof ServicePackError
        ? err.code
        : 'SERVICE_UNAVAILABLE';
    return jsonError(503, code, 'Service pack or configuration unavailable.', requestId, {
      retryable: false,
    });
  }

  if (!verifySameOriginRequest(req, config)) {
    return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin session creation denied.', requestId, {
      retryable: false,
    });
  }

  const contentType = req.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return jsonError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json body.', requestId, {
      retryable: false,
    });
  }

  let bodyRaw: unknown;
  try {
    bodyRaw = await req.json();
  } catch {
    return jsonError(400, 'MALFORMED_JSON', 'Invalid JSON body.', requestId, { retryable: false });
  }

  const parsed = CreateSessionBodySchema.safeParse(bodyRaw);
  if (!parsed.success) {
    return jsonError(400, 'INVALID_REQUEST', 'Valid consent and locale are required.', requestId, {
      retryable: false,
    });
  }

  if (!parsed.data.consent) {
    return jsonError(
      400,
      'CONSENT_REQUIRED',
      'Explicit privacy consent is required before starting a session.',
      requestId,
      { retryable: false },
    );
  }

  const store = getActiveSessionStore(config);
  const networkKey = derivePseudonymousNetworkKey(req, config);

  try {
    const rl = await store.checkRateLimit('session_create', null, networkKey);
    if (!rl.allowed) {
      return jsonError(
        429,
        'RATE_LIMITED',
        `Please wait ${rl.retryAfterSeconds} seconds before starting a new session.`,
        requestId,
        { retryable: true, retryAfterSeconds: rl.retryAfterSeconds },
      );
    }

    // Rotate/revoke any pre-existing session cookie in this browser so old state never leaks!
    const oldToken = readSessionTokenFromRequest(req, config);
    if (oldToken) {
      const oldHash = hashSessionToken(oldToken, config.sessionSecret);
      await store.deleteSession(oldHash);
      purgeSessionDocumentManager(oldHash);
      getActivePortalAssistanceManager().revokePairingsForSession(oldHash);
      getActiveAgenticPortalRuntime().purgeSessionOperations(oldHash);
      await getActiveProviderBudgetService(config).unlinkCase(oldHash);
    }

    const token = generateOpaqueSessionToken();
    const sessionHash = hashSessionToken(token, config.sessionSecret);
    const csrfToken = deriveCsrfToken(sessionHash, config.sessionSecret);
    const now = Date.now();
    const initialState = createInitialCaseState(packModule, parsed.data.locale);

    const capabilities = resolveDeploymentCapabilities(config);
    const record: StoredSessionRecord = {
      sessionHash,
      createdAtMs: now,
      lastActiveAtMs: now,
      absoluteExpiresAtMs: now + config.sessionAbsoluteTtlSeconds * 1000,
      consentAcceptedAtMs: now,
      state: initialState,
      chatThread:
        capabilities.policy !== 'competition' ? createInitialConversationThread() : undefined,
      permittedResponses: {},
      usage: {
        cumulativeAudioSeconds: 0,
        cumulativeTtsChars: 0,
        cumulativeModelTokens: 0,
        estimatedSpendInr: 0,
      },
    };

    registerPermittedResponse(record, packModule, config);
    await store.createSession(record);

    const payload = buildClientSessionPayload(record, packModule, config, csrfToken);
    const res = NextResponse.json(payload, {
      status: 201,
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': requestId,
      },
    });
    attachSessionCookie(res, token, config);

    logOperationalEvent({
      requestId,
      route: '/api/v1/session',
      method: 'POST',
      statusCode: 201,
      latencyMs: performance.now() - startMs,
    });
    return res;
  } catch (err) {
    if (err instanceof StoreUnavailableError) {
      return jsonError(
        503,
        'STORE_UNAVAILABLE',
        'Session storage is temporarily unavailable. Please try again shortly.',
        requestId,
        { retryable: true, retryAfterSeconds: 10 },
      );
    }
    return jsonError(500, 'SESSION_CREATE_FAILED', 'Could not start session.', requestId);
  }
}

export async function GET(req: NextRequest) {
  const startMs = performance.now();
  try {
    const cfg = getServerConfig();
    loadActiveServicePack({ packMode: cfg.packMode, appOrigin: cfg.appOrigin });
    if (!readSessionTokenFromRequest(req, cfg)) {
      const requestId = createRequestId();
      const caps = resolveDeploymentCapabilities(cfg);
      return NextResponse.json(
        {
          active: false,
          deploymentPolicy: caps.policy,
          audioLimits: {
            maxAudioSecondsPerTurn: cfg.limits.maxAudioSecondsPerTurn,
            maxAudioBytesPerTurn: cfg.limits.maxAudioBytesPerTurn,
          },
          capabilities: {
            allowMultiService: caps.allowMultiService,
            allowCitedPublicResearch: caps.allowCitedPublicResearch,
            allowLocalDocumentReview: caps.allowLocalDocumentReview,
            allowServerPersonalUploads: caps.allowServerPersonalUploads,
            allowPortalGuidance: caps.allowPortalGuidance,
            allowExtensionPairing: caps.allowExtensionPairing,
            allowPracticePortalSimulator: caps.allowPracticePortalSimulator,
          },
          isSimulatedProvider:
            cfg.providerMode === 'fixture' ||
            cfg.gates.paidProviderKillSwitch ||
            !cfg.gates.enablePaidSarvam,
          isDemoPack: cfg.packMode === 'demo',
        },
        {
          status: 200,
          headers: {
            'Cache-Control': 'private, no-store, no-cache, must-revalidate',
            'X-Request-Id': requestId,
          },
        },
      );
    }
  } catch (err) {
    if (err instanceof ConfigValidationError || err instanceof ServicePackError) {
      return jsonError(
        503,
        err.code,
        'Service configuration or approved pack is unavailable. Failing closed.',
        createRequestId(),
        { retryable: false },
      );
    }
    // Fall through to guardAuthenticatedRoute for canonical 503 error response
  }

  const guarded = await guardAuthenticatedRoute(req, {
    mutating: false,
    rateLimitOp: 'action_or_source',
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  const payload = buildClientSessionPayload(
    ctx.session,
    ctx.packModule,
    ctx.config,
    ctx.csrfToken,
  );

  logOperationalEvent({
    requestId: ctx.requestId,
    route: '/api/v1/session',
    method: 'GET',
    statusCode: 200,
    latencyMs: performance.now() - startMs,
  });

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      'X-Request-Id': ctx.requestId,
    },
  });
}

/**
 * DELETE /api/v1/session — Idempotent revocation & erasure.
 * Deliberately bypasses turn/export rate limits so a citizen can ALWAYS stop and erase their case!
 */
export async function DELETE(req: NextRequest) {
  const startMs = performance.now();
  const requestId = createRequestId();

  let config;
  try {
    config = getServerConfig();
  } catch {
    return jsonError(503, 'CONFIG_UNAVAILABLE', 'Server configuration unavailable.', requestId);
  }

  if (!verifySameOriginRequest(req, config)) {
    return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin delete denied.', requestId, {
      retryable: false,
    });
  }

  const rawToken = readSessionTokenFromRequest(req, config);
  if (rawToken) {
    const sessionHash = hashSessionToken(rawToken, config.sessionSecret);
    const providedCsrf = req.headers.get('x-csrf-token');
    const store = getActiveSessionStore(config);

    // If a live session exists, enforce CSRF before deleting; if already expired, still expire cookie idempotently
    try {
      const existing = await store.getSession(sessionHash, false);
      if (existing && !verifyCsrfToken(providedCsrf, sessionHash, config.sessionSecret)) {
        return jsonError(403, 'INVALID_CSRF', 'Security token mismatch.', requestId, {
          retryable: false,
        });
      }
      await store.deleteSession(sessionHash);
      purgeSessionDocumentManager(sessionHash);
      getActivePortalAssistanceManager().revokePairingsForSession(sessionHash);
      getActiveAgenticPortalRuntime().purgeSessionOperations(sessionHash);
      await getActiveProviderBudgetService(config).unlinkCase(sessionHash);
    } catch (err) {
      if (err instanceof StoreUnavailableError) {
        const failRes = jsonError(
          503,
          'STORE_UNAVAILABLE_DURING_CLEAR',
          'Local browser state can be cleared now, but the server store could not be reached to confirm remote deletion yet.',
          requestId,
          { retryable: true, retryAfterSeconds: 5 },
        );
        expireSessionCookie(failRes, config);
        return failRes;
      }
    }
  }

  const res = NextResponse.json(
    { cleared: true, serverDeleted: true },
    {
      status: 200,
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': requestId,
      },
    },
  );
  expireSessionCookie(res, config);

  logOperationalEvent({
    requestId,
    route: '/api/v1/session',
    method: 'DELETE',
    statusCode: 200,
    latencyMs: performance.now() - startMs,
  });
  return res;
}
