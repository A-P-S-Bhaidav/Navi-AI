import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { applyExtractedTurn, projectCaseState } from '@/domain/engine';
import {
  createMultiTaskContainer,
  processUniversalServiceTurn,
} from '@/domain/multiTaskEngine';
import { screenAndRedactTranscript } from '@/domain/redaction';
import { HybridKnowledgeRetriever } from '@/knowledge/hybridRetriever';
import { inspectAndValidateAudioBuffer } from '@/providers/wav';
import {
  trimWavSilenceConservatively,
  validateAuthoritativeAudioForPaidStt,
  verifyTrimPreservesSoftSpeechOnset,
} from '@/providers/vad';
import { getActiveProviderBudgetService } from '@/server/budget';
import {
  extractStructuredTurn,
  ProviderOperationError,
  transcribeAudioTurn,
} from '@/providers/adapters';
import {
  buildClientSessionPayload,
  guardAuthenticatedRoute,
  registerPermittedResponse,
} from '@/server/apiHelpers';
import {
  computePayloadFingerprint,
  jsonError,
  logOperationalEvent,
} from '@/server/security';
import {
  RevisionConflictError,
  SessionRevokedOrExpiredError,
  StoreUnavailableError,
  type StoredSessionRecord,
} from '@/server/store';

export const dynamic = 'force-dynamic';

const TextTurnSchema = z
  .object({
    requestId: z.string().min(4).max(128),
    baseRevision: z.number().int().nonnegative(),
    text: z.string().min(1).max(1000),
  })
  .strict();

export async function POST(req: NextRequest) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: true,
    rateLimitOp: 'turn',
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  const contentType = req.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const isMultipart = contentType.includes('multipart/form-data');

  if ((isJson && isMultipart) || (!isJson && !isMultipart)) {
    return jsonError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Send either multipart/form-data audio or application/json text fallback.',
      ctx.requestId,
      { retryable: false },
    );
  }

  let clientRequestId = '';
  let baseRevision = -1;
  let fingerprint = '';
  let textInput: string | null = null;
  let audioBuffer: Buffer | null = null;
  let audioMime = '';
  let audioDurationSec = 0;
  let fixtureClipId: string | null = null;

  if (isJson) {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return jsonError(400, 'MALFORMED_JSON', 'Invalid JSON request.', ctx.requestId, {
        retryable: false,
      });
    }
    const parsed = TextTurnSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError(
        400,
        'INVALID_TURN_BODY',
        'Please enter up to 1,000 characters with a valid request ID and revision.',
        ctx.requestId,
        { retryable: false },
      );
    }
    clientRequestId = parsed.data.requestId;
    baseRevision = parsed.data.baseRevision;
    textInput = parsed.data.text.trim();
    if (!textInput) {
      return jsonError(400, 'EMPTY_INPUT', 'Please type an answer before sending.', ctx.requestId, {
        retryable: false,
      });
    }
    fingerprint = computePayloadFingerprint(`json:${baseRevision}:${textInput}`);
  } else {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return jsonError(400, 'MALFORMED_FORMDATA', 'Invalid multipart form data.', ctx.requestId, {
        retryable: false,
      });
    }

    if (formData.has('text')) {
      return jsonError(
        400,
        'MULTIPLE_INPUTS_FORBIDDEN',
        'Provide either audio or text in a single turn, never both.',
        ctx.requestId,
        { retryable: false },
      );
    }

    const reqIdField = formData.get('requestId');
    const revField = formData.get('baseRevision');
    const audioField = formData.get('audio');
    const fixtureField = formData.get('fixtureClipId');

    if (
      typeof reqIdField !== 'string' ||
      reqIdField.length < 4 ||
      reqIdField.length > 128 ||
      typeof revField !== 'string' ||
      !/^\d+$/.test(revField)
    ) {
      return jsonError(
        400,
        'INVALID_TURN_FIELDS',
        'Missing or invalid requestId or baseRevision.',
        ctx.requestId,
        { retryable: false },
      );
    }

    clientRequestId = reqIdField;
    baseRevision = Number.parseInt(revField, 10);

    if (typeof fixtureField === 'string' && fixtureField.length > 0) {
      // Fixture clips are permitted ONLY in demo + fixture mode (Section 5.4)
      if (ctx.config.packMode !== 'demo' || ctx.config.providerMode !== 'fixture') {
        return jsonError(
          403,
          'FIXTURE_FORBIDDEN',
          'Simulated speech fixtures are disabled outside local demo fixture mode.',
          ctx.requestId,
          { retryable: false },
        );
      }
      fixtureClipId = fixtureField;
      audioBuffer = Buffer.alloc(0);
      fingerprint = computePayloadFingerprint(`fixture:${baseRevision}:${fixtureClipId}`);
    } else {
      if (!(audioField instanceof Blob)) {
        return jsonError(400, 'MISSING_AUDIO_FILE', 'No audio clip attached.', ctx.requestId, {
          retryable: false,
        });
      }
      const arrBuf = await audioField.arrayBuffer();
      audioBuffer = Buffer.from(arrBuf);
      const inspection = inspectAndValidateAudioBuffer(
        audioBuffer,
        ctx.config.limits.maxAudioBytesPerTurn,
        ctx.config.limits.maxAudioSecondsPerTurn,
      );

      if (!inspection.valid || !inspection.detectedMime) {
        const status =
          inspection.errorCode === 'PAYLOAD_TOO_LARGE' ||
          inspection.errorCode === 'AUDIO_DURATION_EXCEEDED'
            ? 413
            : inspection.errorCode === 'UNSUPPORTED_MEDIA_TYPE'
              ? 415
              : 400;
        return jsonError(
          status,
          inspection.errorCode ?? 'INVALID_AUDIO',
          inspection.errorMessage ?? 'Invalid audio recording.',
          ctx.requestId,
          { retryable: false },
        );
      }

      if (
        ctx.config.providerMode === 'live' &&
        !ctx.config.gates.paidProviderKillSwitch &&
        ctx.config.gates.enablePaidSarvam
      ) {
        const authVal = validateAuthoritativeAudioForPaidStt({
          buffer: audioBuffer,
          maxBytes: ctx.config.limits.maxAudioBytesPerTurn,
          maxSeconds: ctx.config.limits.maxAudioSecondsPerTurn,
        });
        if (!authVal.ok || !authVal.detectedMime || !authVal.conservativeBillableSeconds) {
          const st =
            authVal.errorCode === 'PAYLOAD_TOO_LARGE' ||
            authVal.errorCode === 'DURATION_LIMIT_EXCEEDED'
              ? 413
              : authVal.errorCode === 'UNSUPPORTED_CODEC'
                ? 415
                : 400;
          return jsonError(
            st,
            authVal.errorCode ?? 'INVALID_AUDIO',
            'Audio duration or codec could not be verified within turn limits.',
            ctx.requestId,
            { retryable: false },
          );
        }
        audioMime = authVal.detectedMime;
        audioDurationSec = authVal.conservativeBillableSeconds;
      } else {
        audioMime = inspection.detectedMime;
        audioDurationSec = inspection.estimatedDurationSeconds ?? 1;
      }

      // Conservative WAV silence trimming with negation-clipping safety fallback (Section 10.4.C & COST24)
      if (audioMime === 'audio/wav') {
        try {
          const trimmed = trimWavSilenceConservatively(audioBuffer);
          if (trimmed.isEmptyOrSilent) {
            return jsonError(
              400,
              'SILENT_OR_EMPTY_AUDIO',
              'No speech was detected in that recording. Please try speaking again or type your answer.',
              ctx.requestId,
              { retryable: false },
            );
          }
          const quality = verifyTrimPreservesSoftSpeechOnset(audioBuffer, trimmed);
          if (quality.passed) {
            audioBuffer = trimmed.trimmedWavBuffer;
            audioDurationSec = trimmed.trimmedDurationSeconds;
          }
        } catch {
          // Non-16bit-mono WAV variants retain original validated buffer safely
        }
      }

      fingerprint = computePayloadFingerprint(
        Buffer.concat([Buffer.from(`audio:${baseRevision}:`), audioBuffer]),
      );
    }
  }

  // 1. Check idempotency cache BEFORE acquiring paid resources (Section 6.1)
  const existingIdem = await ctx.store.getIdempotency(ctx.sessionHash, clientRequestId);
  if (existingIdem) {
    if (existingIdem.fingerprint !== fingerprint) {
      return jsonError(
        409,
        'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
        'Duplicate request ID was sent with different content. Refreshing your current case.',
        ctx.requestId,
        { retryable: false },
      );
    }
    return new NextResponse(existingIdem.responseJson, {
      status: existingIdem.statusCode,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
        'X-Idempotent-Replay': 'true',
      },
    });
  }

  // 2. Check expected revision BEFORE paid provider work
  if (ctx.session.state.revision !== baseRevision) {
    return jsonError(
      409,
      'STALE_REVISION',
      'Your case was updated in another step or tab. Refreshing current state.',
      ctx.requestId,
      { retryable: false },
    );
  }

  // 3. Enforce cumulative session & daily spend caps BEFORE paid work (Section 6.2)
  if (ctx.config.providerMode === 'live') {
    if (
      ctx.session.usage.cumulativeAudioSeconds + audioDurationSec >
      ctx.config.limits.maxSessionAudioSeconds
    ) {
      return jsonError(
        429,
        'SESSION_AUDIO_BUDGET_EXHAUSTED',
        'Audio limit for this session reached. You can continue using "Type instead" or save your current file.',
        ctx.requestId,
        { retryable: false },
      );
    }
    if (ctx.session.usage.cumulativeModelTokens >= ctx.config.limits.maxSessionModelTokens) {
      return jsonError(
        429,
        'SESSION_TOKEN_BUDGET_EXHAUSTED',
        'Session processing limit reached. You can review and save your current case file.',
        ctx.requestId,
        { retryable: false },
      );
    }
    const dailySpend = await ctx.store.getDailySpend();
    if (dailySpend >= ctx.config.limits.dailySpendCapInr) {
      return jsonError(
        503,
        'DAILY_BUDGET_EXHAUSTED',
        'Daily live speech budget reached. Your existing draft remains available.',
        ctx.requestId,
        { retryable: false },
      );
    }
  }

  // 4. Acquire single in-flight turn fencing lock per session
  const lockToken = await ctx.store.acquireTurnLock(
    ctx.sessionHash,
    ctx.config.timeouts.turnDeadlineMs + 2000,
  );
  if (!lockToken) {
    return jsonError(
      409,
      'TURN_IN_FLIGHT',
      'Another answer is currently being checked. Please wait a moment.',
      ctx.requestId,
      { retryable: true, retryAfterSeconds: 2 },
    );
  }

  const deadlineController = new AbortController();
  const deadlineTimer = setTimeout(
    () => deadlineController.abort(),
    ctx.config.timeouts.turnDeadlineMs,
  );
  req.signal.addEventListener('abort', () => deadlineController.abort(), { once: true });

  try {
    let rawTranscript = textInput ?? '';
    let speechAlternativesYears: number[] | undefined;
    let multiSpeakerConflict: boolean | undefined;
    let turnCostInr = 0;

    if (!isJson) {
      const budget = getActiveProviderBudgetService(ctx.config);
      const isPaidStt =
        ctx.config.providerMode === 'live' &&
        !ctx.config.gates.paidProviderKillSwitch &&
        ctx.config.gates.enablePaidSarvam &&
        !fixtureClipId;
      const sttOpId = `stt_${ctx.sessionHash.slice(0, 12)}_${clientRequestId}`;

      if (isPaidStt) {
        const resv = await budget.reserve({
          operationId: sttOpId,
          payloadFingerprint: fingerprint,
          vendor: 'sarvam',
          feature: 'stt',
          caseBudgetHandle: ctx.sessionHash,
          sarvamUnits: { sttSeconds: audioDurationSec },
        });
        if (!resv.admitted) {
          return jsonError(
            429,
            resv.denialReason ?? 'SARVAM_BUDGET_CAP_REACHED',
            resv.freeFallbackHint ?? 'Voice budget reached; continue using "Type instead".',
            ctx.requestId,
            { retryable: false },
          );
        }
        const pre = await budget.confirmDispatchOrCancel(sttOpId, {
          killSwitchActive: ctx.config.gates.paidProviderKillSwitch,
          paidFeatureEnabled: ctx.config.gates.enablePaidSarvam,
          sessionAuthorized: true,
          revisionCurrent: ctx.session.state.revision === baseRevision,
        });
        if (!pre.proceed) {
          return jsonError(
            503,
            pre.reason ?? 'STT_CANCELLED',
            'Voice recognition paused before dispatch. Continue via typed input.',
            ctx.requestId,
            { retryable: false },
          );
        }
      }

      const sttRes = await transcribeAudioTurn(ctx.config, {
        audioBuffer: audioBuffer ?? Buffer.alloc(0),
        mimeType: audioMime || 'audio/wav',
        durationSeconds: audioDurationSec,
        fixtureClipId,
        signal: deadlineController.signal,
      });
      if (isPaidStt) {
        await budget.settle(sttOpId, {
          sarvamUnits: { sttSeconds: audioDurationSec },
          deliveredToUser: true,
        });
      }
      // Immediately release audio buffer reference after STT completes (never persist raw clips!)
      audioBuffer = null;
      rawTranscript = sttRes.transcript;
      speechAlternativesYears = sttRes.speechAlternativesYears;
      multiSpeakerConflict = sttRes.multiSpeakerConflict;
      turnCostInr += sttRes.estimatedCostInr;
    }

    // Multi-service general/simulation routing (Passport, PAN, River Library, or 4th+ packs)
    const activeUnivTask = ctx.session.multiTask
      ? ctx.session.multiTask.tasks[ctx.session.multiTask.activeTaskId]
      : undefined;
    const detectedMultiService =
      ctx.capabilities.allowMultiService && ctx.registry && !fixtureClipId
        ? ctx.registry.detectServiceFromUtterance(rawTranscript)
        : null;

    const shouldUseUniversalMultiService =
      ctx.capabilities.allowMultiService &&
      ctx.registry &&
      !fixtureClipId &&
      ((activeUnivTask?.serviceKey &&
        activeUnivTask.serviceKey.serviceId !== 'delhi-wcd-widow-new') ||
        (detectedMultiService &&
          detectedMultiService.serviceKey.serviceId !== 'delhi-wcd-widow-new'));

    if (shouldUseUniversalMultiService && ctx.registry) {
      const retriever = new HybridKnowledgeRetriever({
        allowSyntheticMock: ctx.capabilities.allowSyntheticFictionalPacks,
      });
      for (const m of ctx.registry.listAvailableServices()) {
        retriever.indexLoadedServiceModule(m);
      }

      const baseContainer =
        ctx.session.multiTask ?? createMultiTaskContainer(ctx.session.state.locale);
      const updatedContainer = processUniversalServiceTurn({
        container: baseContainer,
        registry: ctx.registry,
        retriever,
        rawUtterance: rawTranscript,
      });

      const nowActiveTask = updatedContainer.tasks[updatedContainer.activeTaskId]!;
      const resolvedMod = nowActiveTask.serviceKey
        ? ctx.registry.resolve({ serviceId: nowActiveTask.serviceKey.serviceId }) ?? ctx.packModule
        : ctx.packModule;

      const redacted = screenAndRedactTranscript(rawTranscript);
      const nextRev = ctx.session.state.revision + 1;
      const updatedState = {
        ...ctx.session.state,
        packId: resolvedMod.pack.id,
        packVersion: resolvedMod.pack.version,
        packChecksum: resolvedMod.checksum,
        mode: resolvedMod.pack.mode,
        revision: nextRev,
        responseId: nowActiveTask.responseId,
        lastMaskedUtterance: redacted.sanitizedText,
      };

      const updatedRecord: StoredSessionRecord = {
        ...ctx.session,
        state: updatedState,
        multiTask: updatedContainer,
        usage: {
          cumulativeAudioSeconds: ctx.session.usage.cumulativeAudioSeconds + audioDurationSec,
          cumulativeTtsChars: ctx.session.usage.cumulativeTtsChars,
          cumulativeModelTokens: ctx.session.usage.cumulativeModelTokens,
          estimatedSpendInr: ctx.session.usage.estimatedSpendInr + turnCostInr,
        },
      };

      const proj = registerPermittedResponse(updatedRecord, resolvedMod, ctx.config);
      await ctx.store.saveSessionCAS(ctx.sessionHash, baseRevision, updatedRecord);
      if (turnCostInr > 0) {
        await ctx.store.recordDailySpend(turnCostInr);
      }

      const responseObj = buildClientSessionPayload(
        updatedRecord,
        resolvedMod,
        ctx.config,
        ctx.csrfToken,
        {
          sanitizedTranscript: redacted.sanitizedText,
          spokenText:
            proj.locale === 'hi' ? proj.conciseSpokenReplyHi : proj.conciseSpokenReplyEn,
          sourceIds: proj.activeSourceIds,
        },
      );
      const responseJson = JSON.stringify(responseObj);
      await ctx.store.setIdempotency(ctx.sessionHash, clientRequestId, {
        fingerprint,
        statusCode: 200,
        responseJson,
        createdAtMs: Date.now(),
      });

      return new NextResponse(responseJson, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      });
    }

    const prevProj = projectCaseState(
      ctx.packModule,
      ctx.session.state,
      ctx.config.providerMode === 'fixture',
    );
    const lastTopic =
      prevProj.residenceAction === 'ASK_DURATION'
        ? 'duration'
        : prevProj.residenceAction === 'ASK_COVERAGE'
          ? 'coverage'
          : prevProj.residenceAction === 'ASK_EVIDENCE'
            ? 'evidence'
            : prevProj.residenceAction === 'CHECK_LIST'
              ? 'checklist'
              : null;

    const extRes = await extractStructuredTurn(
      ctx.config,
      rawTranscript,
      {
        scopeKnown: ctx.session.state.snapshot.scopeStatus === 'confirmed_in_scope',
        hasPendingConfirmation: ctx.session.state.pending !== null,
        inTeachBack:
          ctx.session.state.teachBack.status === 'offered' ||
          ctx.session.state.teachBack.status === 'incomplete' ||
          ctx.session.state.teachBack.status === 'uncertain',
        lastQuestionTopic: lastTopic,
        residenceDurationKnown: ctx.session.state.snapshot.duration.value !== null,
        residenceCoverageKnown:
          ctx.session.state.snapshot.evidence.value !== null &&
          ctx.session.state.snapshot.evidence.value.coverage !== 'unknown',
        speechAlternativesYears,
        multiSpeakerConflict,
      },
      { signal: deadlineController.signal },
    );
    turnCostInr += extRes.estimatedCostInr;

    const elapsedMs = Math.round(performance.now() - startMs);
    const turnId = `T${String(ctx.session.state.revision + 1).padStart(2, '0')}`;
    const updatedState = applyExtractedTurn(
      ctx.packModule,
      ctx.session.state,
      extRes.extraction,
      turnId,
      elapsedMs,
    );

    // Track repeated slow turns (> 3500 ms) for C08 one-time low-bandwidth offer
    if (elapsedMs > 3500) {
      updatedState.slowTurnCount = (updatedState.slowTurnCount ?? 0) + 1;
    }

    const updatedRecord: StoredSessionRecord = {
      ...ctx.session,
      state: updatedState,
      usage: {
        cumulativeAudioSeconds: ctx.session.usage.cumulativeAudioSeconds + audioDurationSec,
        cumulativeTtsChars: ctx.session.usage.cumulativeTtsChars,
        cumulativeModelTokens: ctx.session.usage.cumulativeModelTokens + extRes.tokensUsed,
        estimatedSpendInr: ctx.session.usage.estimatedSpendInr + turnCostInr,
      },
    };

    const proj = registerPermittedResponse(updatedRecord, ctx.packModule, ctx.config);

    // Final atomic CAS commit (verifies session wasn't deleted or updated concurrently during STT/LLM call!)
    await ctx.store.saveSessionCAS(ctx.sessionHash, baseRevision, updatedRecord);
    if (turnCostInr > 0) {
      await ctx.store.recordDailySpend(turnCostInr);
    }

    const responseObj = buildClientSessionPayload(
      updatedRecord,
      ctx.packModule,
      ctx.config,
      ctx.csrfToken,
      {
        sanitizedTranscript: extRes.extraction.sanitizedText,
        spokenText:
          proj.locale === 'hi'
            ? updatedState.lowBandwidthMode
              ? proj.conciseSpokenReplyHi
              : proj.spokenReplyHi
            : updatedState.lowBandwidthMode
              ? proj.conciseSpokenReplyEn
              : proj.spokenReplyEn,
        sourceIds: proj.activeSourceIds,
      },
    );

    const responseJson = JSON.stringify(responseObj);
    await ctx.store.setIdempotency(ctx.sessionHash, clientRequestId, {
      fingerprint,
      statusCode: 200,
      responseJson,
      createdAtMs: Date.now(),
    });

    logOperationalEvent({
      requestId: ctx.requestId,
      route: '/api/v1/turn',
      method: 'POST',
      statusCode: 200,
      latencyMs: performance.now() - startMs,
      estimatedSpendInr: turnCostInr,
    });

    return new NextResponse(responseJson, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
      },
    });
  } catch (err) {
    if (err instanceof ProviderOperationError) {
      logOperationalEvent({
        requestId: ctx.requestId,
        route: '/api/v1/turn',
        method: 'POST',
        statusCode: err.statusCode,
        latencyMs: performance.now() - startMs,
        errorCategory: err.code,
      });
      return jsonError(err.statusCode, err.code, err.message, ctx.requestId, {
        retryable: err.retryable,
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
    if (err instanceof RevisionConflictError) {
      return jsonError(
        409,
        'STALE_REVISION',
        'Another update completed first. Refreshing your latest case state.',
        ctx.requestId,
        { retryable: false },
      );
    }
    if (err instanceof SessionRevokedOrExpiredError) {
      return jsonError(
        401,
        'SESSION_CLEARED_DURING_TURN',
        'This session was cleared while processing. Nothing was saved.',
        ctx.requestId,
        { retryable: false },
      );
    }
    if (err instanceof StoreUnavailableError) {
      return jsonError(
        503,
        'STORE_UNAVAILABLE',
        'Your last answer hasn’t been saved because storage is unavailable. Try again shortly.',
        ctx.requestId,
        { retryable: true, retryAfterSeconds: 5 },
      );
    }
    return jsonError(
      500,
      'TURN_FAILED',
      'Your last answer hasn’t been saved. Confirmed facts are intact — please try again.',
      ctx.requestId,
      { retryable: true },
    );
  } finally {
    clearTimeout(deadlineTimer);
    await ctx.store.releaseTurnLock(ctx.sessionHash, lockToken);
  }
}
