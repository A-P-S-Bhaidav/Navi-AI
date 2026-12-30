import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  applyExtractedTurn,
  commitPendingProposal,
  createInitialCaseState,
  dismissPendingProposal,
} from '@/domain/engine';
import {
  confirmUniversalTaskPending,
  createMultiTaskContainer,
  grantCrossTaskEvidenceConsent,
  returnToParentTask,
} from '@/domain/multiTaskEngine';
import { getActiveProviderBudgetService } from '@/server/budget';
import { getActivePortalAssistanceManager } from '@/portal/portalAdapter';
import { getActiveAgenticPortalRuntime } from '@/portal/agenticTools';
import { purgeSessionDocumentManager } from '@/app/api/v1/documents/route';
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
  z
    .object({
      action: z.literal('keep_working'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('switch_service'),
      serviceId: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('return_parent_task'),
      baseRevision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('consent_cross_task_reuse'),
      itemIds: z.array(z.string().min(1)).min(1),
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
    purgeSessionDocumentManager(ctx.sessionHash);
    getActivePortalAssistanceManager().revokePairingsForSession(ctx.sessionHash);
    getActiveAgenticPortalRuntime().purgeSessionOperations(ctx.sessionHash);
    await getActiveProviderBudgetService(ctx.config).unlinkCase(ctx.sessionHash);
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

  // L04 & L09: Deliberate "Keep working" extends idle deadline up to absolute ceiling without speech synthesis
  if (body.action === 'keep_working') {
    const refreshed = await ctx.store.touchDeliberateActivity(ctx.sessionHash);
    if (!refreshed) {
      return jsonError(401, 'SESSION_EXPIRED', 'Session is no longer active.', ctx.requestId, {
        retryable: false,
      });
    }
    return NextResponse.json(
      buildClientSessionPayload(refreshed, ctx.packModule, ctx.config, ctx.csrfToken),
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      },
    );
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
  let nextMultiTask = ctx.session.multiTask ? structuredClone(ctx.session.multiTask) : undefined;
  let effectivePackModule = ctx.packModule;

  switch (body.action) {
    case 'switch_service': {
      if (!ctx.capabilities.allowMultiService || !ctx.registry) {
        return jsonError(
          403,
          'MULTI_SERVICE_FORBIDDEN',
          'Service switching is disabled in competition policy mode.',
          ctx.requestId,
          { retryable: false },
        );
      }
      const targetMod = ctx.registry.resolve({ serviceId: body.serviceId });
      if (!targetMod) {
        return jsonError(404, 'SERVICE_NOT_FOUND', 'Requested service pack is not available.', ctx.requestId, {
          retryable: false,
        });
      }
      effectivePackModule = targetMod;
      if (targetMod.pack.id === 'delhi-wcd-widow-new') {
        const freshDelhi = createInitialCaseState(targetMod, nextState.locale);
        freshDelhi.revision = nextState.revision + 1;
        freshDelhi.responseId = `resp_r${freshDelhi.revision}_${Date.now().toString(36)}`;
        nextState = freshDelhi;
        nextMultiTask = undefined;
      } else {
        const container = nextMultiTask ?? createMultiTaskContainer(nextState.locale);
        const taskId = `task_${Object.keys(container.tasks).length + 1}`;
        const freshTask = createMultiTaskContainer(nextState.locale).tasks.task_1!;
        freshTask.taskId = taskId;
        freshTask.serviceKey = ctx.registry.toServiceKey(targetMod);
        freshTask.intent = 'checklist_preparation';
        freshTask.caseRevision = 1;
        freshTask.headlineEn = `${targetMod.serviceTitleEn} · ${targetMod.metadata.variantLabelEn}`;
        freshTask.headlineHi = `${targetMod.serviceTitleHi} · ${targetMod.metadata.variantLabelHi}`;
        freshTask.spokenReplyEn = `Tell me which documents you already have for ${targetMod.serviceTitleEn}, or ask a specific question.`;
        freshTask.spokenReplyHi = `${targetMod.serviceTitleHi} के लिए आपके पास कौन से कागज़ हैं, बताएँ या कोई सवाल पूछें।`;
        freshTask.conciseReplyEn = freshTask.spokenReplyEn;
        freshTask.conciseReplyHi = freshTask.spokenReplyHi;
        container.tasks[taskId] = freshTask;
        container.activeTaskId = taskId;
        nextMultiTask = container;
        nextState.packId = targetMod.pack.id;
        nextState.packVersion = targetMod.pack.version;
        nextState.packChecksum = targetMod.checksum;
        nextState.mode = targetMod.pack.mode;
        nextState.revision += 1;
        nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
      }
      break;
    }

    case 'return_parent_task': {
      if (!nextMultiTask || !ctx.registry) {
        return jsonError(400, 'NO_PARENT_TASK', 'No parent task is active.', ctx.requestId, {
          retryable: false,
        });
      }
      nextMultiTask = returnToParentTask(nextMultiTask);
      const parentTask = nextMultiTask.tasks[nextMultiTask.activeTaskId];
      if (parentTask?.serviceKey) {
        const parentMod = ctx.registry.resolve({ serviceId: parentTask.serviceKey.serviceId });
        if (parentMod) {
          effectivePackModule = parentMod;
          nextState.packId = parentMod.pack.id;
          nextState.packVersion = parentMod.pack.version;
          nextState.packChecksum = parentMod.checksum;
          nextState.mode = parentMod.pack.mode;
        }
      }
      nextState.revision += 1;
      nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
      break;
    }

    case 'consent_cross_task_reuse': {
      if (!nextMultiTask || !ctx.registry) {
        return jsonError(400, 'NO_ACTIVE_MULTITASK', 'No cross-task items pending.', ctx.requestId, {
          retryable: false,
        });
      }
      nextMultiTask = grantCrossTaskEvidenceConsent({
        container: nextMultiTask,
        registry: ctx.registry,
        itemIds: body.itemIds,
      });
      nextState.revision += 1;
      nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
      break;
    }

    case 'confirm': {
      const activeUniv = nextMultiTask?.tasks[nextMultiTask.activeTaskId];
      if (nextMultiTask && ctx.registry && activeUniv?.pending?.id === body.pendingId) {
        const res = confirmUniversalTaskPending({
          container: nextMultiTask,
          registry: ctx.registry,
          pendingId: body.pendingId,
          actionId: ctx.requestId,
          expectedBaseRevision: activeUniv.caseRevision,
        });
        if (!res.ok) {
          return jsonError(409, 'PENDING_MISMATCH', 'That confirmation is no longer pending.', ctx.requestId, {
            retryable: false,
          });
        }
        nextMultiTask = res.container;
        const newActive = nextMultiTask.tasks[nextMultiTask.activeTaskId];
        if (newActive?.serviceKey) {
          const newMod = ctx.registry.resolve({ serviceId: newActive.serviceKey.serviceId });
          if (newMod) {
            effectivePackModule = newMod;
            nextState.packId = newMod.pack.id;
            nextState.packVersion = newMod.pack.version;
            nextState.packChecksum = newMod.checksum;
            nextState.mode = newMod.pack.mode;
          }
        }
        nextState.revision += 1;
        nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
        break;
      }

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
        purgeSessionDocumentManager(ctx.sessionHash);
        getActivePortalAssistanceManager().revokePairingsForSession(ctx.sessionHash);
        getActiveAgenticPortalRuntime().purgeSessionOperations(ctx.sessionHash);
        await getActiveProviderBudgetService(ctx.config).unlinkCase(ctx.sessionHash);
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
      const activeUniv = nextMultiTask?.tasks[nextMultiTask.activeTaskId];
      if (nextMultiTask && activeUniv?.pending?.id === body.pendingId) {
        activeUniv.pending = null;
        activeUniv.exportBlocked = activeUniv.intent === 'cited_only_inquiry';
        activeUniv.caseRevision += 1;
        nextState.revision += 1;
        nextState.responseId = `resp_r${nextState.revision}_${Date.now().toString(36)}`;
        break;
      }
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

  const nextChatThread = ctx.session.chatThread
    ? structuredClone(ctx.session.chatThread)
    : undefined;
  if (body.action === 'language' && nextChatThread?.overrideProjection) {
    nextChatThread.overrideProjection.locale = body.locale;
  }

  const taskMutatingActions = new Set([
    'confirm',
    'deny',
    'undo',
    'switch_service',
    'return_parent_task',
    'consent_cross_task_reuse',
  ]);
  if (nextChatThread && taskMutatingActions.has(body.action)) {
    nextChatThread.taskRevision = (nextChatThread.taskRevision ?? 1) + 1;
  }

  const updatedRecord: StoredSessionRecord = {
    ...ctx.session,
    state: nextState,
    multiTask: nextMultiTask,
    chatThread: nextChatThread,
  };
  const proj = registerPermittedResponse(updatedRecord, effectivePackModule, ctx.config);

  const threadAppendingActions = new Set([
    'confirm',
    'deny',
    'undo',
    'referral',
    'switch_service',
    'return_parent_task',
    'consent_cross_task_reuse',
  ]);
  if (
    updatedRecord.chatThread &&
    updatedRecord.chatThread.messages.length > 0 &&
    threadAppendingActions.has(body.action)
  ) {
    updatedRecord.chatThread.messages.push({
      id: `msg_act_${nextState.revision}`,
      role: 'assistant',
      revision: nextState.revision,
      responseId: proj.responseId,
      decisionKind: 'case_update',
      textEn: `${proj.headlineEn}${proj.subtextEn ? `\n\n${proj.subtextEn}` : ''}`,
      textHi: `${proj.headlineHi}${proj.subtextHi ? `\n\n${proj.subtextHi}` : ''}`,
      conciseSpeechEn: proj.conciseSpokenReplyEn,
      conciseSpeechHi: proj.conciseSpokenReplyHi,
      detailSpeechEn: proj.spokenReplyEn,
      detailSpeechHi: proj.spokenReplyHi,
      hasChecklist: true,
      officialPortalUrl: effectivePackModule.metadata.officialPortal?.url ?? null,
      createdAtMs: Date.now(),
    });
  }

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
    buildClientSessionPayload(updatedRecord, effectivePackModule, ctx.config, ctx.csrfToken),
    {
      status: 200,
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
      },
    },
  );
}
