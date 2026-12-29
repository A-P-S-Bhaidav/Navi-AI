import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { ProviderOperationError, synthesizePermittedSpeech } from '@/providers/adapters';
import { guardAuthenticatedRoute } from '@/server/apiHelpers';
import { getActiveProviderBudgetService } from '@/server/budget';
import { computePayloadFingerprint, jsonError, logOperationalEvent } from '@/server/security';

export const dynamic = 'force-dynamic';

// Accepts ONLY server-issued responseId, locale, revision, and safe playback options — NEVER free text!
const VoiceBodySchema = z
  .object({
    responseId: z.string().min(4).max(128),
    locale: z.enum(['hi', 'en']),
    revision: z.number().int().nonnegative(),
    concise: z.boolean().optional(),
    slowPace: z.boolean().optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: true,
    rateLimitOp: 'voice_tts',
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

  const parsed = VoiceBodySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      400,
      'INVALID_VOICE_REQUEST',
      'Valid server responseId, locale, and current revision are required. Free-text TTS is prohibited.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const { responseId, locale, revision, concise, slowPace } = parsed.data;

  // C06 Stale-advice check #1: verify revision matches canonical session BEFORE synthesis
  if (ctx.session.state.revision !== revision || ctx.session.state.responseId !== responseId) {
    return jsonError(
      409,
      'STALE_REVISION',
      'This spoken response has been superseded by a newer update.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const permitted = ctx.session.permittedResponses[responseId];
  if (!permitted || permitted.revision !== revision) {
    return jsonError(
      403,
      'UNPERMITTED_RESPONSE_ID',
      'Requested responseId does not belong to the active revision of this session.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const useConcise =
    concise ??
    (ctx.session.state.lowBandwidthMode || ctx.config.sarvamBudget.defaultReply === 'concise');
  const textToSpeak =
    locale === 'hi'
      ? useConcise
        ? permitted.conciseHi
        : permitted.textHi
      : useConcise
        ? permitted.conciseEn
        : permitted.textEn;

  const isPaidLive =
    ctx.config.providerMode === 'live' &&
    !ctx.config.gates.paidProviderKillSwitch &&
    ctx.config.gates.enablePaidSarvam;

  if (
    isPaidLive &&
    ctx.session.usage.cumulativeTtsChars + textToSpeak.length >
      ctx.config.limits.maxSessionTtsChars
  ) {
    return jsonError(
      429,
      'SESSION_SPEECH_BUDGET_EXHAUSTED',
      'Spoken audio limit reached for this session. Read your updated instructions on screen.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const budget = getActiveProviderBudgetService(ctx.config);
  const opId = `voice_${ctx.sessionHash.slice(0, 12)}_${responseId}_${locale}_${useConcise ? 'c' : 'd'}`;

  if (isPaidLive) {
    const resv = await budget.reserve({
      operationId: opId,
      payloadFingerprint: computePayloadFingerprint(`${locale}:${useConcise}:${textToSpeak}`),
      vendor: 'sarvam',
      feature: 'tts',
      caseBudgetHandle: ctx.sessionHash,
      sarvamUnits: { ttsChars: textToSpeak.length },
    });
    if (!resv.admitted) {
      return jsonError(
        429,
        resv.denialReason ?? 'SARVAM_BUDGET_CAP_REACHED',
        resv.freeFallbackHint ?? 'Audio budget reached. Read your current instructions on screen.',
        ctx.requestId,
        { retryable: false },
      );
    }
    const pre = await budget.confirmDispatchOrCancel(opId, {
      killSwitchActive: ctx.config.gates.paidProviderKillSwitch,
      paidFeatureEnabled: ctx.config.gates.enablePaidSarvam,
      sessionAuthorized: true,
      revisionCurrent: ctx.session.state.revision === revision,
    });
    if (!pre.proceed) {
      return jsonError(
        503,
        pre.reason ?? 'DISPATCH_CANCELLED',
        'Audio synthesis paused before dispatch. Read your instructions on screen.',
        ctx.requestId,
        { retryable: false },
      );
    }
  }

  try {
    const synth = await synthesizePermittedSpeech(ctx.config, {
      text: textToSpeak,
      locale,
      packVersion: ctx.packModule.pack.version,
      slowPace,
      signal: req.signal,
    });

    // C06 Stale-advice check #2: re-read canonical session immediately before serving audio!
    const freshSession = await ctx.store.getSession(ctx.sessionHash, false);
    const isStillCurrent =
      Boolean(freshSession) &&
      freshSession!.state.revision === revision &&
      freshSession!.state.responseId === responseId;

    if (isPaidLive) {
      await budget.settle(opId, {
        sarvamUnits: { ttsChars: synth.cacheHit ? 0 : textToSpeak.length },
        deliveredToUser: isStillCurrent,
        wastedStaleOrCancelled: !isStillCurrent,
      });
    }

    if (!freshSession) {
      return jsonError(
        401,
        'SESSION_CLEARED_DURING_TTS',
        'Session ended before audio playback.',
        ctx.requestId,
        { retryable: false },
      );
    }
    if (!isStillCurrent) {
      return jsonError(
        409,
        'STALE_REVISION_AFTER_SYNTHESIS',
        'Discarded obsolete speech because your case was updated.',
        ctx.requestId,
        { retryable: false },
      );
    }

    if (synth.estimatedCostInr > 0) {
      await ctx.store.recordDailySpend(synth.estimatedCostInr);
    }

    logOperationalEvent({
      requestId: ctx.requestId,
      route: '/api/v1/voice',
      method: 'POST',
      statusCode: 200,
      latencyMs: performance.now() - startMs,
      providerTimingMs: synth.providerLatencyMs,
      cacheHit: synth.cacheHit,
      estimatedSpendInr: synth.estimatedCostInr,
    });

    return new NextResponse(new Uint8Array(synth.audioBuffer), {
      status: 200,
      headers: {
        'Content-Type': synth.contentType,
        'Content-Length': String(synth.audioBuffer.byteLength),
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
        'X-Case-Revision': String(revision),
        'X-Response-Id': responseId,
      },
    });
  } catch (err) {
    if (err instanceof ProviderOperationError) {
      return jsonError(err.statusCode, err.code, err.message, ctx.requestId, {
        retryable: err.retryable,
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
    return jsonError(
      503,
      'TTS_FAILED',
      'Audio playback failed, but your current written guidance is preserved.',
      ctx.requestId,
      { retryable: true },
    );
  }
}
