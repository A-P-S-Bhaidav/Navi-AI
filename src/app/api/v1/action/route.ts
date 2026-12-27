import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  applyExtractedTurn,
  commitPendingProposal,
  dismissPendingProposal,
} from '@/domain/engine';
import { resolveCitation } from '@/services/sourceResolver';
import {
  buildClientSessionPayload,
  guardAuthenticatedRoute,
  registerPermittedResponse,
} from '@/server/apiHelpers';
import { expireSessionCookie, jsonError, logOperationalEvent } from '@/server/security';
import {
  RevisionConflictError,
  SessionRevokedOrExpiredError,
  type StoredSessionRecord,
} from '@/server/store';

export const dynamic = 'force-dynamic';

// Strictly typed controls only — arbitrary field assignments are rejected by Zod .strict()!
const ActionBodySchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('confirm'),
      pendingId: z.string().min(1),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('deny'),
      pendingId: z.string().min(1),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('undo'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('repeat'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('language'),
      locale: z.enum(['hi', 'en']),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('referral'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('clear_confirm'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('source_inspect'),
      passageId: z.string().regex(/^[A-Z][A-Z0-9_-]*$/),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('teach_back_skip'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('teach_back_finish'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('set_low_bandwidth'),
      enabled: z.boolean(),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
]);

export async function POST(req: NextRequest) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: true,
    rateLimitOp: 'action_or_source',
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  const contentType = req.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return jsonError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json.', ctx.requestId, {
      retryable: false,
    });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return jsonError(400, 'MALFORMED_JSON', 'Invalid JSON body.', ctx.requestId, {
      retryable: false,
    });
  }

  const parsed = ActionBodySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      400,
      'INVALID_ACTION_PAYLOAD',
      'Unsupported control action or unexpected field assignment.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const body = parsed.data;
  if (ctx.session.state.revision !== body.baseRevision) {
    return jsonError(
      409,
      'STALE_REVISION',
      'Case state has advanced. Refreshing canonical state.',
      ctx.requestId,
      { retryable: false },
    );
  }

  // Handle full clear confirmation cleanly
  if (body.action === 'clear_confirm') {
    await ctx.store.deleteSession(ctx.sessionHash);
    const res = NextResponse.json(
      { cleared: true, serverDeleted: true },
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      },
    );
    expireSessionCookie(res, ctx.config);
    return res;
  }

  // Source inspection preserves exact pending question and revision without mutating facts (Test 23)
  if (body.action === 'source_inspect') {
    const citation = resolveCitation(ctx.packModule, body.passageId, ctx.session.state.locale);
    if (!citation) {
      return jsonError(404, 'SOURCE_NOT_FOUND', 'Requested passage not found in active pack.', ctx.requestId, {
        retryable: false,
      });
    }
    return NextResponse.json(
      buildClientSessionPayload(ctx.session, ctx.packModule, ctx.config, ctx.csrfToken, {
        inspectedCitation: citation,
      }),
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      },
    );
  }

  let nextState = structuredClone(ctx.session.state);

  switch (body.action) {
    case 'confirm': {
      if (!nextState.pending || nextState.pending.id !== body.pendingId) {
        return jsonError(
          409,
          'PENDING_MISMATCH',
          'That confirmation is no longer pending.',
          ctx.requestId,
          { retryable: false },
        );
      }
      if (nextState.pending.kind === 'clear_session') {
        await ctx.store.deleteSession(ctx.sessionHash);
        const res = NextResponse.json(
          { cleared: true, serverDeleted: true },
          {
            status: 200,
            headers: {
              'Cache-Control': 'private, no-store, no-cache, must-revalidate',
              'X-Request-Id': ctx.requestId,
            },
          },
        );
        expireSessionCookie(res, ctx.config);
        return res;
      }
      nextState = commitPendingProposal(
        ctx.packModule,
        nextState,
        body.pendingId,
        `ACT_${nextState.revision + 1}`,
      );
      break;
    }

    case 'deny': {
      if (!nextState.pending || nextState.pending.id !== body.pendingId) {
        return jsonError(
          409,
          'PENDING_MISMATCH',
          'That confirmation is no longer pending.',
          ctx.requestId,
          { retryable: false },
        );
      }
      nextState = dismissPendingProposal(nextState, body.pendingId);
      break;
    }

    case 'undo': {
      nextState = applyExtractedTurn(
        ctx.packModule,
        nextState,
        {
          sanitizedText: 'undo',
          piiDetected: false,
          piiCategories: [],
          intent: 'undo',
          candidates: [],
          ambiguities: [],
        },
        `UNDO_${nextState.revision + 1}`,
      );
      break;
    }

    case 'repeat': {
      nextState.phase = 'speaking';
      break;
    }

    case 'language': {
      nextState.locale = body.locale;
      nextState.revision = nextState.revision + 1;
      nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
      break;
    }

    case 'referral': {
      nextState = applyExtractedTurn(
        ctx.packModule,
        nextState,
        {
          sanitizedText: 'help',
          piiDetected: false,
          piiCategories: [],
          intent: 'help',
          candidates: [],
          ambiguities: [],
        },
        `REF_${nextState.revision + 1}`,
      );
      break;
    }

    case 'teach_back_skip': {
      nextState.teachBack = {
        status: 'skipped',
        repairCount: nextState.teachBack.repairCount,
        feedbackHi: null,
        feedbackEn: null,
      };
      nextState.revision = nextState.revision + 1;
      nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
      break;
    }

    case 'teach_back_finish': {
      nextState.teachBack = {
        ...nextState.teachBack,
        status: nextState.teachBack.status === 'offered' ? 'skipped' : nextState.teachBack.status,
      };
      nextState.phase = 'review';
      nextState.revision = nextState.revision + 1;
      nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
      break;
    }

    case 'set_low_bandwidth': {
      nextState.lowBandwidthMode = body.enabled;
      nextState.lowBandwidthOffered = true;
      nextState.revision = nextState.revision + 1;
      nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
      break;
    }
  }

  const updatedRecord: StoredSessionRecord = {
    ...ctx.session,
    state: nextState,
  };
  registerPermittedResponse(updatedRecord, ctx.packModule, ctx.config);

  try {
    await ctx.store.saveSessionCAS(ctx.sessionHash, body.baseRevision, updatedRecord);
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      return jsonError(
        409,
        'STALE_REVISION',
        'Concurrent modification detected. Refreshing canonical state.',
        ctx.requestId,
        { retryable: false },
      );
    }
    if (err instanceof SessionRevokedOrExpiredError) {
      return jsonError(401, 'SESSION_EXPIRED', 'Session is no longer active.', ctx.requestId, {
        retryable: false,
      });
    }
    throw err;
  }

  logOperationalEvent({
    requestId: ctx.requestId,
    route: '/api/v1/action',
    method: 'POST',
    statusCode: 200,
    latencyMs: performance.now() - startMs,
  });

  return NextResponse.json(
    buildClientSessionPayload(updatedRecord, ctx.packModule, ctx.config, ctx.csrfToken),
    {
      status: 200,
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
      },
    },
  );
}
