import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { projectCaseState } from '@/domain/engine';
import { ProviderOperationError, synthesizePermittedSpeech } from '@/providers/adapters';
import { guardAuthenticatedRoute } from '@/server/apiHelpers';
import { jsonError, logOperationalEvent } from '@/server/security';

export const dynamic = 'force-dynamic';

/**
 * C07 — Downloadable Audio Instructions (`POST /api/v1/case/audio`).
 * Requires current revision, locale, explicit per-download consent, and a server-chosen neutral template.
 * NEVER accepts free text or embeds scheme category / personal identifiers in audio or filename!
 */
const AudioExportSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    locale: z.enum(['hi', 'en']),
    consent: z.boolean(),
    template: z.literal('neutral_next_step'),
  })
  .strict();

export async function POST(req: NextRequest) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: true,
    rateLimitOp: 'audio_export',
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

  const parsed = AudioExportSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      400,
      'INVALID_AUDIO_EXPORT_REQUEST',
      'Requires revision, locale, explicit consent, and server template "neutral_next_step". Free-text scripts are rejected.',
      ctx.requestId,
      { retryable: false },
    );
  }

  if (!parsed.data.consent) {
    return jsonError(
      400,
      'CONSENT_REQUIRED',
      'Explicit opt-in consent is required before saving an audio reminder to a device.',
      ctx.requestId,
      { retryable: false },
    );
  }

  // Also counts against speech synthesis rate limit (Section 6.2)
  const speechRl = await ctx.store.checkRateLimit('voice_tts', ctx.sessionHash, ctx.networkKey);
  if (!speechRl.allowed) {
    return jsonError(
      429,
      'RATE_LIMITED',
      `Please wait ${speechRl.retryAfterSeconds} seconds before generating audio.`,
      ctx.requestId,
      { retryable: true, retryAfterSeconds: speechRl.retryAfterSeconds },
    );
  }

  if (ctx.session.state.revision !== parsed.data.revision) {
    return jsonError(
      409,
      'STALE_REVISION',
      'Your case changed after that audio download was requested. Refreshing current instructions.',
      ctx.requestId,
      { retryable: false },
    );
  }

  if (ctx.session.state.pending !== null) {
    return jsonError(
      409,
      'PENDING_CONFIRMATION_BLOCKS_AUDIO_EXPORT',
      'Confirm or cancel the pending correction before saving audio instructions.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const projection = projectCaseState(
    ctx.packModule,
    ctx.session.state,
    ctx.config.providerMode === 'fixture',
  );

  if (!projection.c07AudioSummary.available || projection.exportBlocked) {
    return jsonError(
      409,
      'AUDIO_EXPORT_BLOCKED',
      projection.c07AudioSummary.blockedReasonEn ?? 'Audio reminder is not ready yet.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const scriptText =
    parsed.data.locale === 'hi'
      ? projection.c07AudioSummary.neutralScriptHi
      : projection.c07AudioSummary.neutralScriptEn;

  const slotAcquired = await ctx.store.acquireExportSlot(ctx.sessionHash, 'audio');
  if (!slotAcquired) {
    return jsonError(
      429,
      'CONCURRENT_AUDIO_EXPORT_IN_PROGRESS',
      'An audio reminder is already being prepared. Please wait a moment.',
      ctx.requestId,
      { retryable: true, retryAfterSeconds: 3 },
    );
  }

  try {
    const synth = await synthesizePermittedSpeech(ctx.config, {
      text: scriptText,
      locale: parsed.data.locale,
      packVersion: ctx.packModule.pack.version,
      signal: req.signal,
    });

    // Re-check canonical revision immediately before serving attachment (C06)
    const freshSession = await ctx.store.getSession(ctx.sessionHash, false);
    if (!freshSession) {
      return jsonError(
        401,
        'SESSION_CLEARED_DURING_AUDIO_EXPORT',
        'Session was cleared before audio download completed.',
        ctx.requestId,
        { retryable: false },
      );
    }
    if (
      freshSession.state.revision !== parsed.data.revision ||
      freshSession.state.pending !== null
    ) {
      return jsonError(
        409,
        'STALE_REVISION_DURING_AUDIO_EXPORT',
        'Your case changed while generating the audio reminder. Download suppressed.',
        ctx.requestId,
        { retryable: false },
      );
    }

    if (synth.estimatedCostInr > 0) {
      await ctx.store.recordDailySpend(synth.estimatedCostInr);
    }

    logOperationalEvent({
      requestId: ctx.requestId,
      route: '/api/v1/case/audio',
      method: 'POST',
      statusCode: 200,
      latencyMs: performance.now() - startMs,
      providerTimingMs: synth.providerLatencyMs,
      estimatedSpendInr: synth.estimatedCostInr,
    });

    return new NextResponse(new Uint8Array(synth.audioBuffer), {
      status: 200,
      headers: {
        'Content-Type': synth.contentType,
        'Content-Length': String(synth.audioBuffer.byteLength),
        // Neutral filename with zero scheme name, personal attributes, or identifiers!
        'Content-Disposition': 'attachment; filename="preparation-next-step.wav"',
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
        'X-Case-Revision': String(projection.revision),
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
      'AUDIO_EXPORT_FAILED',
      'Could not prepare the audio file. Your written instructions remain intact.',
      ctx.requestId,
      { retryable: true },
    );
  } finally {
    await ctx.store.releaseExportSlot(ctx.sessionHash, 'audio');
  }
}
