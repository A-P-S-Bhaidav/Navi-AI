import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { loadActiveServicePack, ServicePackError, type LoadedServiceModule } from '@/services/packLoader';
import { projectCaseState } from '@/domain/engine';
import { DEMO_SIMULATED_CLIPS } from '@/providers/adapters';
import { getServerConfig, ConfigValidationError, type ServerConfig } from './config';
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
  getActiveSessionStore,
  StoreUnavailableError,
  type RateLimitOperation,
  type SessionStore,
  type StoredSessionRecord,
} from './store';

export interface AuthenticatedContext {
  requestId: string;
  config: ServerConfig;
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

export function registerPermittedResponse(
  record: StoredSessionRecord,
  packModule: LoadedServiceModule,
  config: ServerConfig,
) {
  const proj = projectCaseState(
    packModule,
    record.state,
    config.providerMode === 'fixture',
  );
  record.permittedResponses[proj.responseId] = {
    revision: proj.revision,
    textHi: proj.spokenReplyHi,
    textEn: proj.spokenReplyEn,
    conciseHi: proj.conciseSpokenReplyHi,
    conciseEn: proj.conciseSpokenReplyEn,
    createdAtMs: Date.now(),
  };
  return proj;
}

export function buildClientSessionPayload(
  record: StoredSessionRecord,
  packModule: LoadedServiceModule,
  config: ServerConfig,
  csrfToken: string,
  extra?: Record<string, unknown>,
) {
  const projection = projectCaseState(
    packModule,
    record.state,
    config.providerMode === 'fixture',
  );
  return {
    revision: projection.revision,
    responseId: projection.responseId,
    csrfToken,
    projection,
    // Expose selectable simulated clips ONLY in demo + fixture mode (Section 5.4)
    simulatedClips:
      config.packMode === 'demo' && config.providerMode === 'fixture'
        ? DEMO_SIMULATED_CLIPS.map((c) => ({
            id: c.id,
            labelEn: c.labelEn,
            labelHi: c.labelHi,
          }))
        : undefined,
    ...extra,
  };
}

export async function guardAuthenticatedRoute(
  req: NextRequest,
  options: {
    mutating: boolean;
    rateLimitOp?: RateLimitOperation;
  },
): Promise<{ ok: true; ctx: AuthenticatedContext } | { ok: false; response: ReturnType<typeof jsonError> }> {
  const requestId = createRequestId();

  let config: ServerConfig;
  let packModule: LoadedServiceModule;
  try {
    config = getServerConfig();
    packModule = loadActiveServicePack({
      packMode: config.packMode,
      appOrigin: config.appOrigin,
    });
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
        response: jsonError(403, 'INVALID_CSRF', 'Security token mismatch. Refresh the page.', requestId, {
          retryable: false,
        }),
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

    const session = await store.getSession(sessionHash, options.mutating);
    if (!session) {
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

    // Verify pinned pack version matches current loaded pack (Section 2: "Pin each session to a version. If withdrawn, stop the session and offer a clean restart.")
    if (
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
      response: jsonError(503, 'INTERNAL_ERROR', 'Temporary server issue. Please try again.', requestId),
    };
  }
}
