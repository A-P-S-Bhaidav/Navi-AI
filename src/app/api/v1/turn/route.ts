import { filingHelp } from '@/server/filingHelp';
import { getActivePortalAssistanceManager } from '@/portal/portalAdapter';
import {
  buildCorrectionPreparationDraft,
  buildServicePreparationDraft,
  getActiveAgenticPortalRuntime,
} from '@/portal/agenticTools';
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
  verifyTrimPreservesSoftSpeechOnset,
} from '@/providers/vad';
import { createVoiceTraceRef, recordVoiceTrace } from '@/server/voiceTrace';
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
  buildNonPackProjection,
  classifyGeneralModeTurn,
  createInitialConversationThread,
  createServerPublicResearcher,
  runGeneralAnswerDecision,
  type ThreadChatMessage,
  type ThreadCitationLink,
} from '@/server/turnOrchestrator';
import { buildPublicResearchPlan } from '@/knowledge/publicResearcher';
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
    correctedMessageId: z.string().min(1).max(64).optional(),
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
  let correctedMessageId: string | null = null;
  let audioBuffer: Buffer | null = null;
  let audioMime = '';
  let rawAudioDurationSec = 0;
  let audioDurationSec = 0;
  let languageHint: 'hi' | 'en' | 'unknown' | undefined;
  let fixtureClipId: string | null = null;
  const traceRef = createVoiceTraceRef();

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
    correctedMessageId = parsed.data.correctedMessageId ?? null;
    if (!textInput) {
      return jsonError(400, 'EMPTY_INPUT', 'Please type an answer before sending.', ctx.requestId, {
        retryable: false,
      });
    }
    fingerprint = computePayloadFingerprint(`json:${baseRevision}:${textInput}`);
  } else {
    // Enforce bounded multipart payload bytes BEFORE buffering in memory (NAVI-REPAIR.md Section 3 step 6)
    const declaredLengthHeader = req.headers.get('content-length');
    if (declaredLengthHeader) {
      const declaredBytes = Number.parseInt(declaredLengthHeader, 10);
      if (
        Number.isFinite(declaredBytes) &&
        declaredBytes > ctx.config.limits.maxAudioBytesPerTurn + 32_768
      ) {
        return jsonError(
          413,
          'PAYLOAD_TOO_LARGE',
          'Recording exceeds the 4 MiB per-turn limit. Try two shorter messages.',
          ctx.requestId,
          { retryable: false },
        );
      }
    }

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
    const langHintField = formData.get('languageHint');
    if (langHintField === 'hi' || langHintField === 'en' || langHintField === 'unknown') {
      languageHint = langHintField;
    }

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
      if (audioField.size > ctx.config.limits.maxAudioBytesPerTurn) {
        return jsonError(
          413,
          'PAYLOAD_TOO_LARGE',
          'Recording exceeds the 4 MiB per-turn limit. Try two shorter messages.',
          ctx.requestId,
          { retryable: false },
        );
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
            : inspection.errorCode === 'UNSUPPORTED_MEDIA_TYPE' ||
                inspection.errorCode === 'DIRECT_COMPRESSED_DECODE_UNSUPPORTED'
              ? 415
              : 400;
        recordVoiceTrace({
          traceRef,
          phase: 'route_validation',
          durationMs: Math.round(performance.now() - startMs),
          byteCount: audioBuffer.byteLength,
          normalizedMime: inspection.detectedMime,
          modelFamily: null,
          errorClass: inspection.errorCode ?? 'INVALID_AUDIO',
          httpStatus: status,
          providerDispatched: false,
        });
        return jsonError(
          status,
          inspection.errorCode ?? 'INVALID_AUDIO',
          inspection.errorMessage ?? 'Invalid audio recording.',
          ctx.requestId,
          { retryable: false },
        );
      }

      audioMime = inspection.detectedMime;
      if (inspection.canonicalWavBuffer) {
        audioBuffer = inspection.canonicalWavBuffer;
      }
      rawAudioDurationSec = inspection.estimatedDurationSeconds ?? 0;
      audioDurationSec = rawAudioDurationSec;

      // Measure duration BEFORE trimming, then conservatively trim WAV silence while protecting soft negations (Section 3 step 8)
      if (audioMime === 'audio/wav') {
        try {
          const trimmed = trimWavSilenceConservatively(audioBuffer);
          if (trimmed.isEmptyOrSilent) {
            recordVoiceTrace({
              traceRef,
              phase: 'route_validation',
              durationMs: Math.round(performance.now() - startMs),
              byteCount: audioBuffer.byteLength,
              audioDurationSeconds: rawAudioDurationSec,
              normalizedMime: 'audio/wav',
              modelFamily: null,
              errorClass: 'SILENT_OR_EMPTY_AUDIO',
              httpStatus: 400,
              providerDispatched: false,
            });
            return jsonError(
              400,
              'SILENT_OR_EMPTY_AUDIO',
              "I couldn't hear speech. Record again or type below.",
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
          // Retain validated canonical buffer if trim confidence is low
        }
      }

      recordVoiceTrace({
        traceRef,
        phase: 'route_validation',
        durationMs: Math.round(performance.now() - startMs),
        byteCount: audioBuffer.byteLength,
        audioDurationSeconds: audioDurationSec,
        normalizedMime: audioMime,
        modelFamily: null,
        errorClass: null,
        httpStatus: 200,
        providerDispatched: false,
      });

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
        languageHint: languageHint ?? 'unknown',
        traceRef,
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

    // Revision 3 General-Mode & Simulation Turn Orchestrator (Sections 5, 7 & 8)
    const isSimulatedSpeechEnv =
      ctx.config.providerMode === 'fixture' ||
      ctx.config.gates.paidProviderKillSwitch ||
      !ctx.config.gates.enablePaidSarvam;

    if (ctx.capabilities.policy !== 'competition' && !fixtureClipId) {
      const screened = screenAndRedactTranscript(rawTranscript);
      const baseThread = structuredClone(
        ctx.session.chatThread ?? createInitialConversationThread(),
      );
      const decision = classifyGeneralModeTurn({
        intentText: screened.intentText,
        thread: baseThread,
        capabilities: ctx.capabilities,
      });

      // Resolve declared abilities and user-led guidance before calling a general model.
      const guide = decision.kind === 'control' ? null : filingHelp(
        screened.intentText, baseThread, ctx.capabilities, decision.kind === 'portal_action',
      );
      const routeKind = guide
        ? (guide.info ? 'general_answer' : guide.control === 'pan' || guide.control === 'aadhaar'
          ? 'portal_action' : 'clarify')
        : decision.kind;

      recordVoiceTrace({
        traceRef,
        phase: 'routing',
        durationMs: Math.round(performance.now() - startMs),
        byteCount: Buffer.byteLength(screened.intentText, 'utf8'),
        normalizedMime: isJson ? 'application/json' : audioMime || 'audio/wav',
        modelFamily: routeKind,
        errorClass: null,
        httpStatus: 200,
        providerDispatched: false,
      });

      const nextRev = ctx.session.state.revision + 1;
      const nowMs = Date.now();
      const userMsgId = `msg_u_${nextRev}`;
      const asstMsgId = `msg_a_${nextRev}`;
      const nextRespId = `resp_gen_${nextRev}`;

      if (correctedMessageId) {
        const idx = baseThread.messages.findIndex(
          (m) => m.id === correctedMessageId && m.role === 'user',
        );
        if (idx >= 0) {
          baseThread.messages[idx] = {
            ...baseThread.messages[idx]!,
            textEn: `${screened.visibleText} (Edited)`,
            textHi: `${screened.visibleText} (संशोधित)`,
          };
        }
      }

      const userBubble: ThreadChatMessage = {
        id: userMsgId,
        role: 'user',
        revision: nextRev,
        inputMethod: isJson ? 'typed' : 'voice',
        piiProtected: screened.piiDetected,
        textEn: screened.visibleText,
        textHi: screened.visibleText,
        createdAtMs: nowMs,
      };
      baseThread.messages.push(userBubble);

      // Helper to finalize and persist any non-Delhi-engine turn
      const commitOrchestratedTurn = async (params: {
        updatedState: StoredSessionRecord['state'];
        updatedMultiTask?: StoredSessionRecord['multiTask'];
        resolvedPackModule: typeof ctx.packModule;
        assistantMessage: Omit<ThreadChatMessage, 'id' | 'role' | 'revision' | 'createdAtMs'>;
        tokensAdded?: number;
        revokeOldPermittedResponses?: boolean;
        extraPayload?: Record<string, unknown>;
      }) => {
        baseThread.messages.push({
          id: asstMsgId,
          role: 'assistant',
          revision: nextRev,
          createdAtMs: Date.now(),
          ...params.assistantMessage,
        });

        const updatedRecord: StoredSessionRecord = {
          ...ctx.session,
          state: params.updatedState,
          multiTask: params.updatedMultiTask ?? ctx.session.multiTask,
          chatThread: baseThread,
          permittedResponses: params.revokeOldPermittedResponses
            ? {}
            : { ...ctx.session.permittedResponses },
          usage: {
            cumulativeAudioSeconds: ctx.session.usage.cumulativeAudioSeconds + audioDurationSec,
            cumulativeTtsChars: ctx.session.usage.cumulativeTtsChars,
            cumulativeModelTokens:
              ctx.session.usage.cumulativeModelTokens + (params.tokensAdded ?? 0),
            estimatedSpendInr: ctx.session.usage.estimatedSpendInr + turnCostInr,
          },
        };

        const proj = registerPermittedResponse(
          updatedRecord,
          params.resolvedPackModule,
          ctx.config,
        );
        // Ensure override concise/detail speech strings are authoritative in permittedResponses
        if (params.assistantMessage.responseId) {
          updatedRecord.permittedResponses[params.assistantMessage.responseId] = {
            revision: nextRev,
            textEn: params.assistantMessage.detailSpeechEn ?? params.assistantMessage.textEn,
            textHi: params.assistantMessage.detailSpeechHi ?? params.assistantMessage.textHi,
            conciseEn:
              params.assistantMessage.conciseSpeechEn ?? proj.conciseSpokenReplyEn,
            conciseHi:
              params.assistantMessage.conciseSpeechHi ?? proj.conciseSpokenReplyHi,
            createdAtMs: Date.now(),
          };
        }

        recordVoiceTrace({
          traceRef,
          phase: 'answer_registration',
          durationMs: Math.round(performance.now() - startMs),
          byteCount: 0,
          normalizedMime: null,
          modelFamily: routeKind,
          errorClass: null,
          httpStatus: 200,
          providerDispatched: false,
        });

        await ctx.store.saveSessionCAS(ctx.sessionHash, baseRevision, updatedRecord);
        if (turnCostInr > 0) {
          await ctx.store.recordDailySpend(turnCostInr);
        }

        const responseObj = buildClientSessionPayload(
          updatedRecord,
          params.resolvedPackModule,
          ctx.config,
          ctx.csrfToken,
          {
            decisionKind: routeKind,
            visibleUserText: screened.visibleText,
            piiProtected: screened.piiDetected,
            sanitizedTranscript: screened.visibleText,
            spokenText: baseThread.voiceMutedByCommand
              ? ''
              : proj.locale === 'hi'
                ? proj.conciseSpokenReplyHi
                : proj.conciseSpokenReplyEn,
            voiceMutedByCommand: baseThread.voiceMutedByCommand,
            sourceIds: proj.activeSourceIds,
            ...(params.extraPayload ?? {}),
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
      };

      // --- 1. CONTROL ---
      if (decision.kind === 'control') {
        if (decision.controlAction === 'stop_or_pause') {
          const enText =
            'Stopped. Your current progress is saved—let me know when you want to continue.';
          const hiText =
            'रोक दिया गया है। आपकी मौजूदा प्रगति सुरक्षित है—जब चाहें आगे बढ़ें।';
          const override = buildNonPackProjection({
            baseState: ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            locale: ctx.session.state.locale,
            isSimulatedProvider: isSimulatedSpeechEnv,
            overlineEn: 'PAUSED',
            overlineHi: 'रोका गया',
            headlineEn: enText,
            headlineHi: hiText,
            subtextEn: '',
            subtextHi: '',
            conciseSpeechEn: '',
            conciseSpeechHi: '',
            maskedUtterance: screened.visibleText,
          });
          baseThread.overrideProjection = override;
          return commitOrchestratedTurn({
            updatedState: {
              ...ctx.session.state,
              revision: nextRev,
              responseId: nextRespId,
              lastMaskedUtterance: screened.visibleText,
            },
            resolvedPackModule: ctx.packModule,
            assistantMessage: {
              responseId: nextRespId,
              decisionKind: 'control',
              textEn: enText,
              textHi: hiText,
              conciseSpeechEn: '',
              conciseSpeechHi: '',
            },
          });
        }

        if (decision.controlAction === 'repeat_last_reply') {
          // Find the most recent assistant message before this user turn (0 LLM calls!)
          const prevAssistant = [...baseThread.messages]
            .slice(0, -1)
            .reverse()
            .find((m) => m.role === 'assistant');
          const enText =
            prevAssistant?.textEn ??
            'No earlier reply in this session yet—ask a question or tell me which paperwork you need help with.';
          const hiText =
            prevAssistant?.textHi ??
            'इस सत्र में अभी कोई पिछला उत्तर नहीं है—कृपया अपना सवाल पूछें।';
          const speechEn = prevAssistant?.conciseSpeechEn || enText;
          const speechHi = prevAssistant?.conciseSpeechHi || hiText;
          const override = buildNonPackProjection({
            baseState: ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            locale: ctx.session.state.locale,
            isSimulatedProvider: isSimulatedSpeechEnv,
            overlineEn: 'REPEATED REPLY',
            overlineHi: 'दोहराया गया उत्तर',
            headlineEn: enText.slice(0, 140),
            headlineHi: hiText.slice(0, 140),
            subtextEn: enText,
            subtextHi: hiText,
            conciseSpeechEn: speechEn,
            conciseSpeechHi: speechHi,
            maskedUtterance: screened.visibleText,
          });
          baseThread.overrideProjection = override;
          return commitOrchestratedTurn({
            updatedState: {
              ...ctx.session.state,
              revision: nextRev,
              responseId: nextRespId,
              lastMaskedUtterance: screened.visibleText,
            },
            resolvedPackModule: ctx.packModule,
            assistantMessage: {
              responseId: nextRespId,
              decisionKind: 'control',
              textEn: enText,
              textHi: hiText,
              conciseSpeechEn: speechEn,
              conciseSpeechHi: speechHi,
              helpControl: prevAssistant?.helpControl,
            },
          });
        }

        if (decision.controlAction === 'mute_voice') {
          baseThread.voiceMutedByCommand = true;
          const enText =
            'Voice replies are now off. I will respond in text only until you turn Voice replies back on.';
          const hiText =
            'आवाज़ बंद कर दी गई है। जब तक आप Voice replies दोबारा चालू नहीं करते, उत्तर केवल लिखित रूप में दिखेंगे।';
          const override = buildNonPackProjection({
            baseState: ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            locale: ctx.session.state.locale,
            isSimulatedProvider: isSimulatedSpeechEnv,
            overlineEn: 'PRIVACY · VOICE MUTED',
            overlineHi: 'गोपनीयता · आवाज़ बंद',
            headlineEn: 'Voice replies turned off',
            headlineHi: 'आवाज़ उत्तर बंद किए गए',
            subtextEn: enText,
            subtextHi: hiText,
            conciseSpeechEn: '',
            conciseSpeechHi: '',
            maskedUtterance: screened.visibleText,
          });
          baseThread.overrideProjection = override;
          return commitOrchestratedTurn({
            updatedState: {
              ...ctx.session.state,
              revision: nextRev,
              responseId: nextRespId,
              lastMaskedUtterance: screened.visibleText,
            },
            resolvedPackModule: ctx.packModule,
            revokeOldPermittedResponses: true,
            assistantMessage: {
              responseId: nextRespId,
              decisionKind: 'control',
              textEn: enText,
              textHi: hiText,
              conciseSpeechEn: '',
              conciseSpeechHi: '',
            },
          });
        }

        if (decision.controlAction === 'resume_previous_case') {
          // Restore from pausedGoals if matching or top of stack, else uncover activeGoal!
          let restoredGoal = baseThread.activeGoal;
          let savedProj: ReturnType<typeof buildNonPackProjection> | undefined;
          if (baseThread.pausedGoals.length > 0) {
            const matchIdx = decision.targetGoal
              ? baseThread.pausedGoals.findIndex((g) =>
                  g.id.toLowerCase().includes(decision.targetGoal!.toLowerCase()) ||
                  g.labelEn.toLowerCase().includes(decision.targetGoal!.toLowerCase()),
                )
              : baseThread.pausedGoals.length - 1;
            const pickIdx = matchIdx >= 0 ? matchIdx : baseThread.pausedGoals.length - 1;
            const picked = baseThread.pausedGoals.splice(pickIdx, 1)[0];
            if (picked) {
              if (baseThread.activeGoal && baseThread.activeGoal.id !== picked.id) {
                baseThread.pausedGoals.push({ ...baseThread.activeGoal });
              }
              restoredGoal = {
                type: picked.type,
                id: picked.id,
                labelEn: picked.labelEn,
                labelHi: picked.labelHi,
                variant: picked.variant,
              };
              savedProj = picked.savedProjection;
            }
          }

          baseThread.activeGoal = restoredGoal;
          baseThread.pendingClarification = null;

          if (restoredGoal?.type === 'pack') {
            baseThread.overrideProjection = null;
            const mod =
              ctx.registry?.resolve({ serviceId: restoredGoal.id }) ?? ctx.packModule;
            const resumeEn = `Resumed your ${restoredGoal.labelEn} case with your earlier confirmed facts preserved.`;
            const resumeHi = `आपका ${restoredGoal.labelHi} केस पहले के पुष्ट तथ्यों के साथ पुनः चालू कर दिया गया है।`;
            return commitOrchestratedTurn({
              updatedState: {
                ...ctx.session.state,
                revision: nextRev,
                responseId: `resp_resume_${nextRev}`,
                lastMaskedUtterance: screened.visibleText,
              },
              resolvedPackModule: mod,
              assistantMessage: {
                responseId: `resp_resume_${nextRev}`,
                decisionKind: 'control',
                textEn: resumeEn,
                textHi: resumeHi,
                conciseSpeechEn: resumeEn,
                conciseSpeechHi: resumeHi,
                hasChecklist: true,
                officialPortalUrl: mod.metadata.officialPortal?.url ?? null,
              },
            });
          }

          if (restoredGoal) {
            const enText =
              savedProj?.subtextEn ??
              `Resumed your ${restoredGoal.labelEn} research context. What would you like to check next?`;
            const hiText =
              savedProj?.subtextHi ??
              `आपकी ${restoredGoal.labelHi} जानकारी पुनः खोल दी गई है। आगे क्या जानना चाहते हैं?`;
            const override = buildNonPackProjection({
              baseState: ctx.session.state,
              revision: nextRev,
              responseId: nextRespId,
              locale: ctx.session.state.locale,
              isSimulatedProvider: isSimulatedSpeechEnv,
              overlineEn: 'RESUMED TOPIC',
              overlineHi: 'पुनः प्रारंभ विषय',
              headlineEn: restoredGoal.labelEn,
              headlineHi: restoredGoal.labelHi,
              subtextEn: enText,
              subtextHi: hiText,
              conciseSpeechEn: `Resumed ${restoredGoal.labelEn}.`,
              conciseSpeechHi: `${restoredGoal.labelHi} पुनः चालू है।`,
              maskedUtterance: screened.visibleText,
            });
            baseThread.overrideProjection = override;
            return commitOrchestratedTurn({
              updatedState: {
                ...ctx.session.state,
                revision: nextRev,
                responseId: nextRespId,
                lastMaskedUtterance: screened.visibleText,
              },
              resolvedPackModule: ctx.packModule,
              assistantMessage: {
                responseId: nextRespId,
                decisionKind: 'control',
                textEn: enText,
                textHi: hiText,
                conciseSpeechEn: `Resumed ${restoredGoal.labelEn}.`,
                conciseSpeechHi: `${restoredGoal.labelHi} पुनः चालू है।`,
              },
            });
          }
        }
      }

      if (guide) {
        let correctionBanner: ReturnType<typeof buildNonPackProjection>['correctionBanner'] = null;
        let revokeOldResponses = false;
        let updatedMultiTask = ctx.session.multiTask;

        if (guide.setGuidanceOnlyLock !== undefined) {
          baseThread.guidanceOnlyLock = guide.setGuidanceOnlyLock;
          if (guide.setGuidanceOnlyLock) {
            getActivePortalAssistanceManager().revokePairingsForSession(ctx.sessionHash);
            getActiveAgenticPortalRuntime().cancelActiveGrantsForSession(ctx.sessionHash);
            if (baseThread.livePortalState) {
              baseThread.livePortalState = {
                ...baseThread.livePortalState,
                connected: false,
                hasApprovedFieldPreview: false,
              };
            }
          }
        }

        if (guide.withdrawPreviousTarget) {
          baseThread.taskRevision = (baseThread.taskRevision ?? 1) + 1;
          revokeOldResponses = true;
          getActivePortalAssistanceManager().revokePairingsForSession(ctx.sessionHash);
          getActiveAgenticPortalRuntime().cancelActiveGrantsForSession(ctx.sessionHash);
          baseThread.livePortalState = null;
          if (baseThread.activeDraft) {
            baseThread.activeDraft = { ...baseThread.activeDraft, status: 'withdrawn' };
          }
          if (updatedMultiTask) {
            updatedMultiTask = structuredClone(updatedMultiTask);
            const activeT = updatedMultiTask.tasks[updatedMultiTask.activeTaskId];
            if (activeT) activeT.exportBlocked = true;
          }
          correctionBanner = {
            badgeEn: 'PREVIOUS ADVICE WITHDRAWN',
            badgeHi: 'पुरानी सलाह वापस ली गई',
            textEn:
              guide.withdrawPreviousTarget === 'pan'
                ? 'Earlier PAN name-correction guide, draft, audio and actions were withdrawn.'
                : 'Earlier Aadhaar guide and draft were withdrawn.',
            textHi:
              guide.withdrawPreviousTarget === 'pan'
                ? 'पैन नाम सुधार की पुरानी गाइड, मसौदा, ऑडियो और क्रियाएँ निरस्त कर दी गई हैं।'
                : 'पुरानी आधार गाइड और मसौदा निरस्त कर दिए गए हैं।',
          };
        }

        if (guide.closeActiveGuide) {
          baseThread.activeGuide = null;
        }

        if (guide.activateGuide === 'pan' || guide.activateGuide === 'aadhaar') {
          const gKey = guide.activateGuide;
          const keepSameOpenGuide =
            baseThread.activeGuide &&
            !baseThread.activeGuide.closed &&
            baseThread.activeGuide.guideKey === gKey &&
            !guide.withdrawPreviousTarget;

          if (!keepSameOpenGuide && !guide.withdrawPreviousTarget) {
            baseThread.taskRevision = (baseThread.taskRevision ?? 1) + 1;
          }
          baseThread.activeGuide = {
            guideKey: gKey,
            stepIndex: keepSameOpenGuide ? baseThread.activeGuide!.stepIndex : 0,
            totalSteps: gKey === 'pan' ? 6 : 3,
            closed: false,
            taskRevision: keepSameOpenGuide ? baseThread.activeGuide!.taskRevision : nextRev,
            updatedAtMs: nowMs,
          };
          baseThread.activeDraft = buildCorrectionPreparationDraft({
            target: gKey,
            taskRevision: nextRev,
            referenceDocConfirmed: guide.referenceDocConfirmed ?? null,
          });
          baseThread.activeGoal =
            gKey === 'pan'
              ? {
                  type: 'pack',
                  id: 'in-pan-individual-correction',
                  labelEn: 'PAN name correction',
                  labelHi: 'पैन में नाम सुधार',
                  variant: 'individual_correction',
                }
              : {
                  type: 'research',
                  id: 'uidai-aadhaar-name-update',
                  labelEn: 'Aadhaar name update options',
                  labelHi: 'आधार नाम अपडेट के विकल्प',
                  variant: 'name_update_route_verification',
                };
          baseThread.pendingClarification = null;
        }

        if (guide.leaveCorrectionForProcedure) {
          if (!guide.withdrawPreviousTarget) {
            baseThread.taskRevision = (baseThread.taskRevision ?? 1) + 1;
          }
          baseThread.activeDraft = null;
          baseThread.pendingClarification = null;
          // Retain only facts confirmed relevant (clear name-mismatch tags)
          for (const key of Object.keys(baseThread.scopedFacts)) {
            const fact = baseThread.scopedFacts[key];
            if (fact && fact.spellingNote === 'mismatched') {
              delete baseThread.scopedFacts[key];
            }
          }
          baseThread.activeGoal =
            guide.leaveCorrectionForProcedure === 'new_pan'
              ? {
                  type: 'research',
                  id: 'new_pan_india',
                  labelEn: 'First-time PAN application (Form 49A)',
                  labelHi: 'पहली बार नया पैन आवेदन (Form 49A)',
                }
              : guide.leaveCorrectionForProcedure === 'pan_aadhaar_link'
                ? {
                    type: 'research',
                    id: 'pan_aadhaar_link_india',
                    labelEn: 'PAN–Aadhaar linking',
                    labelHi: 'पैन–आधार लिंकिंग',
                  }
                : {
                    type: 'research',
                    id: 'aadhaar_address_update_india',
                    labelEn: 'Record update',
                    labelHi: 'दस्तावेज़ विवरण अपडेट',
                  };
        }

        baseThread.overrideProjection = buildNonPackProjection({
          baseState: ctx.session.state,
          revision: nextRev,
          responseId: nextRespId,
          locale: ctx.session.state.locale,
          isSimulatedProvider: isSimulatedSpeechEnv,
          overlineEn: 'Navi AI',
          overlineHi: 'Navi AI',
          headlineEn: guide.en,
          headlineHi: guide.hi,
          subtextEn: '',
          subtextHi: '',
          conciseSpeechEn: guide.en,
          conciseSpeechHi: guide.hi,
          maskedUtterance: screened.visibleText,
          correctionBanner,
        });
        return commitOrchestratedTurn({
          updatedState: {
            ...ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            lastMaskedUtterance: screened.visibleText,
          },
          updatedMultiTask,
          resolvedPackModule: ctx.packModule,
          revokeOldPermittedResponses: revokeOldResponses,
          assistantMessage: {
            responseId: nextRespId,
            decisionKind: routeKind,
            textEn: guide.en,
            textHi: guide.hi,
            conciseSpeechEn: guide.en,
            conciseSpeechHi: guide.hi,
            helpControl: guide.control,
            citations: guide.citations,
            hasChecklist: false,
          },
        });
      }

      // --- 2. GENERAL ANSWER ---
      if (decision.kind === 'general_answer') {
        const genRes = await runGeneralAnswerDecision({
          config: ctx.config,
          capabilities: ctx.capabilities,
          intentText: screened.intentText,
          locale: ctx.session.state.locale,
          thread: baseThread,
          signal: deadlineController.signal,
        });
        turnCostInr += genRes.estimatedCostInr;

        const resumeGoal = baseThread.activeGoal ?? baseThread.pausedGoals.at(-1) ?? null;
        const firstLineEn = genRes.answerEn.split('\n')[0] ?? genRes.answerEn;
        const firstLineHi = genRes.answerHi.split('\n')[0] ?? genRes.answerHi;
        const override = buildNonPackProjection({
          baseState: ctx.session.state,
          revision: nextRev,
          responseId: nextRespId,
          locale: ctx.session.state.locale,
          isSimulatedProvider: genRes.isSimulatedProvider || isSimulatedSpeechEnv,
          overlineEn:
            genRes.providerUsed === 'deterministic_tool'
              ? 'DIRECT ANSWER'
              : genRes.isSimulatedProvider
                ? 'GENERAL ANSWER · LOCAL TEST PROVIDER'
                : 'GENERAL ANSWER',
          overlineHi:
            genRes.providerUsed === 'deterministic_tool'
              ? 'सीधा उत्तर'
              : genRes.isSimulatedProvider
                ? 'सामान्य उत्तर · लोकल टेस्ट प्रदाता'
                : 'सामान्य उत्तर',
          headlineEn: firstLineEn.slice(0, 140),
          headlineHi: firstLineHi.slice(0, 140),
          subtextEn: genRes.answerEn,
          subtextHi: genRes.answerHi,
          conciseSpeechEn: genRes.conciseSpeechEn,
          conciseSpeechHi: genRes.conciseSpeechHi,
          detailSpeechEn:
            genRes.answerEn.length > genRes.conciseSpeechEn.length + 24
              ? genRes.answerEn
              : undefined,
          detailSpeechHi:
            genRes.answerHi.length > genRes.conciseSpeechHi.length + 24
              ? genRes.answerHi
              : undefined,
          nextStepEn: resumeGoal
            ? `Ask another question or return to ${resumeGoal.labelEn}.`
            : 'Ask a follow-up question anytime.',
          nextStepHi: resumeGoal
            ? `अगला सवाल पूछें या ${resumeGoal.labelHi} पर वापस जाएँ।`
            : 'कोई भी अगला सवाल पूछें।',
          maskedUtterance: screened.visibleText,
        });
        baseThread.overrideProjection = override;

        return commitOrchestratedTurn({
          updatedState: {
            ...ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            lastMaskedUtterance: screened.visibleText,
          },
          resolvedPackModule: ctx.packModule,
          tokensAdded: genRes.tokensUsed,
          assistantMessage: {
            responseId: nextRespId,
            decisionKind: 'general_answer',
            textEn: genRes.answerEn,
            textHi: genRes.answerHi,
            conciseSpeechEn: genRes.conciseSpeechEn,
            conciseSpeechHi: genRes.conciseSpeechHi,
            detailSpeechEn:
              genRes.answerEn.length > genRes.conciseSpeechEn.length + 24
                ? genRes.answerEn
                : null,
            detailSpeechHi:
              genRes.answerHi.length > genRes.conciseSpeechHi.length + 24
                ? genRes.answerHi
                : null,
            whySummaryEn:
              genRes.limitationNoteEn ??
              'Answered directly without creating or modifying any paperwork case.',
            whySummaryHi:
              genRes.limitationNoteHi ??
              'बिना किसी आवेदन केस में बदलाव किए सीधा उत्तर दिया गया।',
            canResumeGoalLabelEn: resumeGoal ? `Back to ${resumeGoal.labelEn}` : null,
            canResumeGoalLabelHi: resumeGoal ? `${resumeGoal.labelHi} पर वापस जाएँ` : null,
            isSimulatedProvider: genRes.isSimulatedProvider,
          },
        });
      }

      // --- 3. CLARIFY ---
      if (decision.kind === 'clarify') {
        baseThread.pendingClarification = {
          topic: decision.topic,
          pendingGoal: decision.pendingGoal ?? null,
          mentionedDocs: decision.mentionedDocs ?? [],
        };

        if (decision.mentionedDocs) {
          const isNegated = /\b(don'?t\s+have|do\s+not\s+have|नहीं\s+है|nahi\s+hai)\b/iu.test(
            screened.intentText,
          );
          const isFather = /\b(father'?s?|papa|पिता|पापा)\b/iu.test(screened.intentText);
          for (const d of decision.mentionedDocs) {
            baseThread.scopedFacts[d] = {
              docType: d,
              owner: isFather ? 'father' : 'applicant',
              status: isNegated ? 'negated' : 'asserted',
              spellingNote:
                decision.topic === 'name_mismatch_which_docs' ||
                decision.topic === 'name_mismatch_which_goal' ||
                (decision.topic === 'passport_variant' && (decision.mentionedDocs?.length ?? 0) >= 2)
                  ? 'mismatched'
                  : 'unknown',
              updatedAtRevision: nextRev,
            };
          }
        }

        const override = buildNonPackProjection({
          baseState: ctx.session.state,
          revision: nextRev,
          responseId: nextRespId,
          locale: ctx.session.state.locale,
          isSimulatedProvider: isSimulatedSpeechEnv,
          overlineEn: 'ONE QUICK QUESTION',
          overlineHi: 'एक आवश्यक स्पष्टीकरण',
          headlineEn: decision.questionEn,
          headlineHi: decision.questionHi,
          subtextEn: decision.questionEn,
          subtextHi: decision.questionHi,
          conciseSpeechEn: decision.questionEn,
          conciseSpeechHi: decision.questionHi,
          maskedUtterance: screened.visibleText,
        });
        baseThread.overrideProjection = override;

        return commitOrchestratedTurn({
          updatedState: {
            ...ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            lastMaskedUtterance: screened.visibleText,
          },
          resolvedPackModule: ctx.packModule,
          assistantMessage: {
            responseId: nextRespId,
            decisionKind: 'clarify',
            textEn: decision.questionEn,
            textHi: decision.questionHi,
            conciseSpeechEn: decision.questionEn,
            conciseSpeechHi: decision.questionHi,
            whySummaryEn:
              'Asked one high-impact clarifying question before assuming an application type or rule.',
            whySummaryHi:
              'किसी नियम या सेवा का अनुमान लगाने से पहले एक मुख्य प्रश्न पूछा गया।',
          },
        });
      }

      // --- 4. PAPERWORK RESEARCH (Dynamic Official-Source Retrieval & Goal Invalidation) ---
      if (decision.kind === 'paperwork_research') {
        baseThread.taskRevision = (baseThread.taskRevision ?? 1) + 1;
        const plan = buildPublicResearchPlan(screened.intentText, {
          knownJurisdiction: baseThread.pendingClarification?.knownJurisdiction ?? undefined,
        });
        if (decision.procedureKey && decision.procedureKey !== plan.procedureKey) {
          plan.procedureKey = decision.procedureKey;
          if (decision.procedureKey === 'passport_reissue_india') {
            plan.procedureLabelEn = 'Indian Passport Re-issue';
            plan.procedureLabelHi = 'भारतीय पासपोर्ट री-इश्यू (नवीनीकरण)';
          }
        }

        let correctionBanner: ReturnType<typeof buildNonPackProjection>['correctionBanner'] = null;
        let updatedMultiTask = ctx.session.multiTask;

        if (decision.invalidatesServiceVariant) {
          getActivePortalAssistanceManager().revokePairingsForSession(ctx.sessionHash);
          getActiveAgenticPortalRuntime().cancelActiveGrantsForSession(ctx.sessionHash);
          baseThread.activeGuide = null;
          if (baseThread.activeDraft) {
            baseThread.activeDraft = { ...baseThread.activeDraft, status: 'withdrawn' };
          }
          correctionBanner = {
            badgeEn: 'PREVIOUS ADVICE WITHDRAWN',
            badgeHi: 'पुरानी सलाह वापस ली गई',
            textEn:
              decision.invalidatesServiceVariant === 'in-passport-adult-fresh'
                ? 'Fresh-passport checklist and audio were invalidated because you switched to Passport Re-issue.'
                : `Previous ${decision.invalidatesServiceVariant} claims were withdrawn for the updated jurisdiction.`,
            textHi:
              decision.invalidatesServiceVariant === 'in-passport-adult-fresh'
                ? 'पासपोर्ट री-इश्यू चुनने के कारण नए पासपोर्ट की पुरानी सलाह और ऑडियो निरस्त कर दिए गए हैं।'
                : 'नए क्षेत्राधिकार के कारण पुरानी दिल्ली-विशिष्ट सलाह वापस ले ली गई है।',
          };
          if (updatedMultiTask) {
            updatedMultiTask = structuredClone(updatedMultiTask);
            const activeT = updatedMultiTask.tasks[updatedMultiTask.activeTaskId];
            if (activeT) {
              activeT.exportBlocked = true;
            }
          }
        } else if (
          baseThread.activeGoal &&
          baseThread.activeGoal.id !== plan.procedureKey
        ) {
          // Save current active goal to pausedGoals so user can resume it later (Step 6)!
          baseThread.pausedGoals.push({
            ...baseThread.activeGoal,
            savedProjection: baseThread.overrideProjection ?? undefined,
          });
        }

        const researcher = createServerPublicResearcher(
          ctx.config,
          ctx.capabilities,
          ctx.registry,
          ctx.packModule,
        );
        const researchAns = await researcher.researchProcedure({
          rawQuestion: screened.intentText,
          plan,
          candidateUrls: ctx.config.gates.enablePublicRetrieval ? undefined : [],
          signal: deadlineController.signal,
        });

        baseThread.activeGoal = {
          type: 'research',
          id: researchAns.procedureKey,
          labelEn: plan.procedureLabelEn,
          labelHi: plan.procedureLabelHi,
          variant: plan.variant,
        };
        baseThread.pendingClarification = null;

        const citations: ThreadCitationLink[] = researchAns.passages.map((p) => ({
          id: p.passageCode,
          label: `${p.authorityNameEn} · ${p.sectionLocator}`,
          issuer: p.authorityNameEn,
          section: p.sectionLocator,
          url: p.canonicalUrl.includes('.invalid') ? null : p.canonicalUrl,
          checkedDate: p.checkedDate,
          excerpt: p.excerptText,
        }));

        const override = buildNonPackProjection({
          baseState: ctx.session.state,
          revision: nextRev,
          responseId: nextRespId,
          locale: ctx.session.state.locale,
          isSimulatedProvider: isSimulatedSpeechEnv,
          overlineEn:
            researchAns.coverageLevel === 'cited_information'
              ? 'CITED OFFICIAL GUIDANCE'
              : 'EVIDENCE UNVERIFIED · CHECK OFFICIAL PORTAL',
          overlineHi:
            researchAns.coverageLevel === 'cited_information'
              ? 'उद्धृत आधिकारिक मार्गदर्शन'
              : 'स्रोत असत्यापित · आधिकारिक पोर्टल जांचें',
          headlineEn: researchAns.headlineEn,
          headlineHi: researchAns.headlineHi,
          subtextEn: researchAns.summaryEn,
          subtextHi: researchAns.summaryHi,
          conciseSpeechEn: researchAns.conciseSpeechEn,
          conciseSpeechHi: researchAns.conciseSpeechHi,
          detailSpeechEn: researchAns.summaryEn,
          detailSpeechHi: researchAns.summaryHi,
          officeQuestionEn: researchAns.officeQuestionEn,
          officeQuestionHi: researchAns.officeQuestionHi,
          maskedUtterance: screened.visibleText,
          researchAnswer: researchAns,
          correctionBanner,
        });
        baseThread.overrideProjection = override;

        const prevPaused = baseThread.pausedGoals.at(-1) ?? null;

        return commitOrchestratedTurn({
          updatedState: {
            ...ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            lastMaskedUtterance: screened.visibleText,
          },
          updatedMultiTask,
          resolvedPackModule: ctx.packModule,
          revokeOldPermittedResponses: Boolean(decision.invalidatesServiceVariant),
          assistantMessage: {
            responseId: nextRespId,
            decisionKind: 'paperwork_research',
            textEn: correctionBanner
              ? `${correctionBanner.textEn}\n\n${researchAns.summaryEn}`
              : researchAns.summaryEn,
            textHi: correctionBanner
              ? `${correctionBanner.textHi}\n\n${researchAns.summaryHi}`
              : researchAns.summaryHi,
            conciseSpeechEn: researchAns.conciseSpeechEn,
            conciseSpeechHi: researchAns.conciseSpeechHi,
            detailSpeechEn: researchAns.summaryEn,
            detailSpeechHi: researchAns.summaryHi,
            citations,
            whySummaryEn:
              citations.length > 0
                ? `Grounded in ${citations.length} official passage(s) from ${citations[0]!.issuer} (checked ${citations[0]!.checkedDate}).`
                : 'No live verified passage confirmed this exact detail, so Navi reported the evidentiary gap without guessing.',
            whySummaryHi:
              citations.length > 0
                ? `${citations[0]!.issuer} के ${citations.length} आधिकारिक अंशों पर आधारित।`
                : 'सत्यापित आधिकारिक अंश उपलब्ध न होने के कारण बिना अनुमान लगाए सीमा स्पष्ट की गई।',
            canResumeGoalLabelEn: prevPaused ? `Back to ${prevPaused.labelEn}` : null,
            canResumeGoalLabelHi: prevPaused ? `${prevPaused.labelHi} पर वापस जाएँ` : null,
            officialPortalUrl: citations[0]?.url ?? null,
          },
        });
      }

      // --- 5. PORTAL ACTION ("Can you file this?" / "Submit it for me") ---
      if (decision.kind === 'portal_action') {
        const activeGoal = baseThread.activeGoal;
        if (!activeGoal) {
          const askEn =
            'Which application are you working on? Tell me the service first—I can help prepare a private checklist and explain the official portal steps. Nothing has been sent.';
          const askHi =
            'आप कौन सा आवेदन भर रहे हैं? पहले सेवा बताएँ—मैं निजी तैयारी सूची बनाने और आधिकारिक पोर्टल के चरण समझाने में मदद कर सकता हूँ। अभी कुछ नहीं भेजा गया है।';
          baseThread.overrideProjection = buildNonPackProjection({
            baseState: ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            locale: ctx.session.state.locale,
            isSimulatedProvider: isSimulatedSpeechEnv,
            overlineEn: 'ONE QUICK QUESTION',
            overlineHi: 'एक आवश्यक स्पष्टीकरण',
            headlineEn: askEn,
            headlineHi: askHi,
            subtextEn: askEn,
            subtextHi: askHi,
            conciseSpeechEn: askEn,
            conciseSpeechHi: askHi,
            maskedUtterance: screened.visibleText,
          });
          return commitOrchestratedTurn({
            updatedState: {
              ...ctx.session.state,
              revision: nextRev,
              responseId: nextRespId,
              lastMaskedUtterance: screened.visibleText,
            },
            resolvedPackModule: ctx.packModule,
            assistantMessage: {
              responseId: nextRespId,
              decisionKind: 'clarify',
              textEn: askEn,
              textHi: askHi,
              conciseSpeechEn: askEn,
              conciseSpeechHi: askHi,
            },
          });
        }

        const activeMod =
          activeGoal.type === 'pack' && ctx.registry
            ? ctx.registry.resolve({ serviceId: activeGoal.id }) ?? ctx.packModule
            : activeGoal.id === 'in-passport-adult-fresh' ||
                activeGoal.id === 'passport_reissue_india'
              ? ctx.registry?.resolve({ serviceId: 'in-passport-adult-fresh' }) ?? ctx.packModule
              : null;

        const officialUrl =
          activeMod?.metadata.officialPortal?.url ??
          (activeGoal.id.includes('passport') ? 'https://www.passportindia.gov.in/' : null);
        const userStepEn =
          activeMod?.metadata.officialPortal?.userCompletesEn ??
          'Sign in on the official government portal yourself, verify your form entries and attachments, and complete final submission.';
        const userStepHi =
          activeMod?.metadata.officialPortal?.userCompletesHi ??
          'आधिकारिक सरकारी पोर्टल पर स्वयं साइन-इन करें, विवरण व दस्तावेज़ जांचें और अंतिम आवेदन जमा करें।';
        const labelEn = activeGoal.labelEn;
        const labelHi = activeGoal.labelHi;

        const assertedDocsEn = Object.values(baseThread.scopedFacts)
          .filter((f) => f.status === 'asserted')
          .map((f) => `${f.docType.replace(/_/g, ' ')} (${f.owner})`);

        baseThread.activeDraft = buildServicePreparationDraft({
          serviceId: activeGoal.id,
          serviceTitleEn: labelEn,
          serviceTitleHi: labelHi,
          environment: ctx.capabilities.policy,
          taskRevision: nextRev,
          documentsAvailableEn: assertedDocsEn,
          overridePracticeOrigin: ctx.config.practicePortalOrigin,
        });

        const enMsg = `Your private preparation draft for ${labelEn} is ready below—nothing has been sent. Direct government filing is not enabled for this authority (0 portal writes). Next step you complete on the verified portal${officialUrl ? ` (${officialUrl})` : ''}: ${userStepEn}`;
        const hiMsg = `${labelHi} के लिए आपका निजी तैयारी मसौदा नीचे तैयार है—कहीं भी कुछ भेजा नहीं गया है। इस सरकारी पोर्टल पर सीधा थर्ड-पार्टी सबमिशन समर्थित नहीं है (0 पोर्टल राइट्स)। आधिकारिक पोर्टल${officialUrl ? ` (${officialUrl})` : ''} पर आपका अगला कदम: ${userStepHi}`;

        const override = buildNonPackProjection({
          baseState: ctx.session.state,
          revision: nextRev,
          responseId: nextRespId,
          locale: ctx.session.state.locale,
          isSimulatedProvider: isSimulatedSpeechEnv,
          overlineEn: 'CAPABILITY: DRAFT & VERIFIED HANDOFF',
          overlineHi: 'क्षमता: ड्राफ्ट और सत्यापित पोर्टल गाइड',
          headlineEn: 'Your draft is ready. Nothing has been sent.',
          headlineHi: 'आपका ड्राफ्ट तैयार है। कुछ भी भेजा नहीं गया है।',
          subtextEn: enMsg,
          subtextHi: hiMsg,
          conciseSpeechEn: `Your draft for ${labelEn} is ready and nothing has been sent. Open the official portal to sign in and submit it yourself.`,
          conciseSpeechHi: `${labelHi} का ड्राफ्ट तैयार है और कुछ भी भेजा नहीं गया है। आधिकारिक पोर्टल खोलकर स्वयं साइन-इन और सबमिट करें।`,
          nextStepEn: userStepEn,
          nextStepHi: userStepHi,
          maskedUtterance: screened.visibleText,
        });
        baseThread.overrideProjection = override;

        return commitOrchestratedTurn({
          updatedState: {
            ...ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            lastMaskedUtterance: screened.visibleText,
          },
          resolvedPackModule: activeMod ?? ctx.packModule,
          assistantMessage: {
            responseId: nextRespId,
            decisionKind: 'portal_action',
            textEn: enMsg,
            textHi: hiMsg,
            conciseSpeechEn: override.conciseSpokenReplyEn,
            conciseSpeechHi: override.conciseSpokenReplyHi,
            hasChecklist: activeGoal?.type === 'pack',
            officialPortalUrl: officialUrl,
            whySummaryEn:
              'Checked the authority adapter capability registry: highest permitted level is Draft + Verified Handoff (0 external writes).',
            whySummaryHi:
              'प्राधिकरण क्षमता रजिस्ट्री की जाँच की गई: अधिकतम अनुमत स्तर ड्राफ्ट और आधिकारिक पोर्टल हैंडऑफ़ है (0 बाहरी सबमिशन)।',
          },
          extraPayload: {
            portalCapabilityCheck: {
              highestCapability: 'draft',
              externalWritesPerformed: 0,
              officialPortalUrl: officialUrl,
              userStepEn,
              userStepHi,
            },
          },
        });
      }

      // --- 6. CASE UPDATE (Hypothetical guard, Non-Delhi Universal Packs, or Explicit Delhi Widow Pension) ---
      if (decision.kind === 'case_update') {
        baseThread.pendingClarification = null;

        if (decision.isHypotheticalQuestion) {
          const hypEn =
            'Hypothetically: if you had a qualifying bank passbook or statement in the required format, it is one of the listed options—however, I have NOT added a bank statement to your confirmed documents, so your current checklist still shows only what you actually hold.';
          const hypHi =
            'काल्पनिक रूप से: यदि आपके पास निर्धारित प्रारूप में बैंक पासबुक/स्टेटमेंट होता तो वह सूचीबद्ध विकल्पों में आता—लेकिन मैंने इसे आपके दस्तावेज़ों में नहीं जोड़ा है।';
          const override = buildNonPackProjection({
            baseState: ctx.session.state,
            revision: nextRev,
            responseId: nextRespId,
            locale: ctx.session.state.locale,
            isSimulatedProvider: isSimulatedSpeechEnv,
            overlineEn: 'HYPOTHETICAL RULE CHECK · FACTS UNCHANGED',
            overlineHi: 'काल्पनिक नियम जाँच · तथ्य अपरिवर्तित',
            headlineEn: 'Explained hypothetical option without adding it to your case',
            headlineHi: 'बिना केस में जोड़े काल्पनिक विकल्प समझाया गया',
            subtextEn: hypEn,
            subtextHi: hypHi,
            conciseSpeechEn: hypEn,
            conciseSpeechHi: hypHi,
            maskedUtterance: screened.visibleText,
          });
          baseThread.overrideProjection = override;
          return commitOrchestratedTurn({
            updatedState: {
              ...ctx.session.state,
              revision: nextRev,
              responseId: nextRespId,
              lastMaskedUtterance: screened.visibleText,
            },
            resolvedPackModule: ctx.packModule,
            assistantMessage: {
              responseId: nextRespId,
              decisionKind: 'case_update',
              textEn: hypEn,
              textHi: hypHi,
              conciseSpeechEn: hypEn,
              conciseSpeechHi: hypHi,
              hasChecklist: true,
            },
          });
        }

        baseThread.overrideProjection = null;
        baseThread.taskRevision = (baseThread.taskRevision ?? 1) + 1;

        if (
          decision.targetServiceId !== 'delhi-wcd-widow-new' &&
          ctx.capabilities.allowMultiService &&
          ctx.registry
        ) {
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
            rawUtterance: screened.intentText,
            forcedServiceId: decision.targetServiceId,
          });

          const nowActiveTask = updatedContainer.tasks[updatedContainer.activeTaskId]!;
          const resolvedMod = nowActiveTask.serviceKey
            ? ctx.registry.resolve({ serviceId: nowActiveTask.serviceKey.serviceId }) ??
              ctx.packModule
            : ctx.packModule;

          if (
            baseThread.activeGoal &&
            baseThread.activeGoal.id !== resolvedMod.pack.id
          ) {
            baseThread.pausedGoals.push({ ...baseThread.activeGoal });
          }
          baseThread.activeGoal = {
            type: 'pack',
            id: resolvedMod.pack.id,
            labelEn: resolvedMod.serviceTitleEn,
            labelHi: resolvedMod.serviceTitleHi,
            variant: resolvedMod.metadata.variant,
          };

          const hasPriorMismatch =
            (decision.reportedDiscrepancyDocs?.length ?? 0) >= 2 ||
            Object.values(baseThread.scopedFacts).some((f) => f.spellingNote === 'mismatched') ||
            /\b(correct\s+spelling|different\s+spelling|mismatch|सही\s+स्पेलिंग|नाम\s+अलग)\b/iu.test(
              screened.intentText,
            );

          const mismatchCautionEn = hasPriorMismatch
            ? ' Important on name discrepancy: official rules do not assume a mismatched document is accepted—originals are verified against your application name, so rely only on listed documents carrying your exact correct spelling or correct the mismatched record first.'
            : '';
          const mismatchCautionHi = hasPriorMismatch
            ? ' नाम के अंतर पर आवश्यक सावधानी: आधिकारिक नियमों में अलग स्पेलिंग स्वतः स्वीकार्य नहीं मानी जाती—केवल सही स्पेलिंग वाले मान्य दस्तावेज़ का उपयोग करें या गलत कार्ड में पहले सुधार कराएँ।'
            : '';

          const updatedState = {
            ...ctx.session.state,
            packId: resolvedMod.pack.id,
            packVersion: resolvedMod.pack.version,
            packChecksum: resolvedMod.checksum,
            mode: resolvedMod.pack.mode,
            revision: nextRev,
            responseId: nowActiveTask.responseId,
            lastMaskedUtterance: screened.visibleText,
          };

          const citations: ThreadCitationLink[] = nowActiveTask.citationRefs
            .map((pid) => {
              const p = resolvedMod.passageMap.get(pid);
              const d = p ? resolvedMod.documentMap.get(p.document) : undefined;
              if (!p || !d) return null;
              return {
                id: p.id,
                label: `${resolvedMod.metadata.authorityEn} · ${p.section}`,
                issuer: d.issuer,
                section: p.section,
                url: d.url.includes('.invalid') ? null : d.url,
                checkedDate: d.checked,
                excerpt: p.excerpt,
              };
            })
            .filter((x): x is ThreadCitationLink => x !== null);

          const displayEn = `${nowActiveTask.spokenReplyEn}${mismatchCautionEn}`;
          const displayHi = `${nowActiveTask.spokenReplyHi}${mismatchCautionHi}`;
          const conciseEn = `${nowActiveTask.conciseReplyEn}${
            hasPriorMismatch
              ? ' Do not rely on an uncorrected mismatched document without official confirmation.'
              : ''
          }`;
          const conciseHi = `${nowActiveTask.conciseReplyHi}${
            hasPriorMismatch ? ' बिना सुधार के अलग नाम वाले कागज़ पर निर्भर न रहें।' : ''
          }`;

          return commitOrchestratedTurn({
            updatedState,
            updatedMultiTask: updatedContainer,
            resolvedPackModule: resolvedMod,
            assistantMessage: {
              responseId: nowActiveTask.responseId,
              decisionKind: 'case_update',
              textEn: displayEn,
              textHi: displayHi,
              conciseSpeechEn: conciseEn,
              conciseSpeechHi: conciseHi,
              detailSpeechEn: displayEn,
              detailSpeechHi: displayHi,
              citations,
              hasChecklist: true,
              officialPortalUrl: resolvedMod.metadata.officialPortal?.url ?? null,
              whySummaryEn: `Checked ${resolvedMod.serviceTitleEn} (${resolvedMod.metadata.variantLabelEn}) rules.`,
              whySummaryHi: `${resolvedMod.serviceTitleHi} (${resolvedMod.metadata.variantLabelHi}) के नियमों की जाँच की गई।`,
            },
          });
        }

        // Otherwise targetServiceId === 'delhi-wcd-widow-new' -> mark activeGoal and fall through to proven Delhi deterministic engine below!
        baseThread.activeGoal = {
          type: 'pack',
          id: 'delhi-wcd-widow-new',
          labelEn: 'Delhi widow pension',
          labelHi: 'दिल्ली विधवा पेंशन',
        };
        ctx.session.chatThread = baseThread;
      }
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
    if (updatedRecord.chatThread) {
      updatedRecord.chatThread.taskRevision = (updatedRecord.chatThread.taskRevision ?? 1) + 1;
      updatedRecord.chatThread.messages.push({
        id: `msg_a_${updatedState.revision}`,
        role: 'assistant',
        revision: updatedState.revision,
        responseId: proj.responseId,
        decisionKind: 'case_update',
        textEn: `${proj.headlineEn}${proj.subtextEn ? `\n\n${proj.subtextEn}` : ''}`,
        textHi: `${proj.headlineHi}${proj.subtextHi ? `\n\n${proj.subtextHi}` : ''}`,
        conciseSpeechEn: proj.conciseSpokenReplyEn,
        conciseSpeechHi: proj.conciseSpokenReplyHi,
        detailSpeechEn: proj.spokenReplyEn,
        detailSpeechHi: proj.spokenReplyHi,
        hasChecklist: true,
        officialPortalUrl: ctx.packModule.metadata.officialPortal?.url ?? null,
        createdAtMs: Date.now(),
      });
    }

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
