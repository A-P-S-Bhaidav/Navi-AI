import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  buildPortalGuidanceForService,
  getActivePortalAssistanceManager,
} from '@/portal/portalAdapter';
import { getActiveAgenticPortalRuntime } from '@/portal/agenticTools';
import { guardAuthenticatedRoute } from '@/server/apiHelpers';
import { jsonError } from '@/server/security';
import { createInitialConversationThread } from '@/server/turnOrchestrator';

export const dynamic = 'force-dynamic';

const PortalRequestSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('guidance'),
    })
    .strict(),
  z
    .object({
      action: z.literal('create_pairing'),
      tabOrigin: z.string().url(),
      selectedFields: z.record(z.string(), z.string()),
      attachmentGuideNames: z.array(z.string()).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('revoke_pairing'),
      nonce: z.string().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('practice_preview'),
      nonce: z.string().min(8),
    })
    .strict(),
  z
    .object({
      action: z.literal('practice_submit'),
      nonce: z.string().min(8),
      operationId: z.string().min(4),
      explicitPracticeButtonClick: z.boolean(),
      simulatePostDispatchTimeout: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('practice_status'),
      operationId: z.string().min(4),
    })
    .strict(),
  z
    .object({
      action: z.literal('capabilities'),
      serviceId: z.string().min(1).max(80).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('prepare_draft'),
      serviceId: z.string().min(1).max(80).optional(),
      knownFields: z.record(z.string(), z.string()).default({}),
      missingItems: z.array(z.string()).default([]),
    })
    .strict(),
  z
    .object({
      action: z.literal('save_guide_step'),
      stepIndex: z.number().int().min(0).max(20).optional(),
      closed: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('agentic_preview_submission'),
      fields: z.record(z.string(), z.string()),
      attachmentNames: z.array(z.string()).default([]),
      attachmentDigests: z.array(z.string()).default([]),
    })
    .strict(),
  z
    .object({
      action: z.literal('agentic_cancel_grant'),
      grantId: z.string().min(8).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal('agentic_submit'),
      grantId: z.string().min(8).max(128),
      operationId: z.string().min(4).max(128),
      fields: z.record(z.string(), z.string()),
      attachmentNames: z.array(z.string()).default([]),
      attachmentDigests: z.array(z.string()).default([]),
      explicitFinalConfirmationClick: z.boolean(),
      simulatePostSendTimeout: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('agentic_check_receipt'),
      operationId: z.string().min(4).max(128),
    })
    .strict(),
]);

/**
 * Read-only observer poll for live paired-tab step synchronization.
 * Critically uses touchIdleOnRead: false so background observation NEVER extends the 10-minute session inactivity timeout!
 */
export async function GET(req: NextRequest) {
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: false,
    touchIdleOnRead: false,
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  return NextResponse.json(
    {
      ok: true,
      revision: ctx.session.state.revision,
      practicePortalOrigin: ctx.config.practicePortalOrigin,
      guidanceOnlyLock: Boolean(ctx.session.chatThread?.guidanceOnlyLock),
      livePortalState: ctx.session.chatThread?.livePortalState ?? null,
      activeGuide: ctx.session.chatThread?.activeGuide ?? null,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
      },
    },
  );
}

export async function POST(req: NextRequest) {
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: true,
    rateLimitOp: 'action_or_source',
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  if (!ctx.capabilities.allowPortalGuidance) {
    return jsonError(
      403,
      'PORTAL_ASSISTANCE_DISABLED_IN_COMPETITION',
      'Portal handoff and extension pairing are disabled in competition mode.',
      ctx.requestId,
      { retryable: false },
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return jsonError(400, 'MALFORMED_JSON', 'Invalid JSON body.', ctx.requestId, {
      retryable: false,
    });
  }

  const parsed = PortalRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(400, 'INVALID_PORTAL_ACTION', 'Invalid portal action.', ctx.requestId, {
      retryable: false,
    });
  }

  const mgr = getActivePortalAssistanceManager();
  const runtime = getActiveAgenticPortalRuntime();
  const body = parsed.data;

  if (body.action === 'capabilities') {
    const svcId =
      body.serviceId ??
      ctx.session.chatThread?.activeGoal?.id ??
      ctx.packModule.pack.id;
    const cap = runtime.getPortalCapabilities({
      serviceId: svcId,
      environment: ctx.capabilities.policy,
      overridePracticeOrigin: ctx.config.practicePortalOrigin,
    });
    return NextResponse.json(
      { ok: true, capabilities: cap },
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      },
    );
  }

  if (body.action === 'prepare_draft') {
    const svcId =
      body.serviceId ??
      ctx.session.chatThread?.activeGoal?.id ??
      ctx.packModule.pack.id;
    const draft = runtime.prepareDraft({
      serviceId: svcId,
      environment: ctx.capabilities.policy,
      taskRevision: ctx.session.state.revision,
      knownFields: body.knownFields,
      missingItems: body.missingItems,
      overridePracticeOrigin: ctx.config.practicePortalOrigin,
    });
    return NextResponse.json(
      { ok: true, draft },
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      },
    );
  }

  if (body.action === 'save_guide_step') {
    const existingGuide = ctx.session.chatThread?.activeGuide;
    if (ctx.session.chatThread && existingGuide) {
      const clampedStep =
        body.stepIndex !== undefined
          ? Math.min(Math.max(0, body.stepIndex), Math.max(0, existingGuide.totalSteps - 1))
          : existingGuide.stepIndex;
      const updatedRecord = {
        ...ctx.session,
        chatThread: {
          ...ctx.session.chatThread,
          activeGuide: {
            ...existingGuide,
            stepIndex: clampedStep,
            closed: body.closed ?? existingGuide.closed,
            updatedAtMs: Date.now(),
          },
        },
      };
      await ctx.store.saveSessionCAS(
        ctx.sessionHash,
        ctx.session.state.revision,
        updatedRecord,
      );
      return NextResponse.json(
        { ok: true, activeGuide: updatedRecord.chatThread.activeGuide },
        {
          status: 200,
          headers: {
            'Cache-Control': 'private, no-store, no-cache, must-revalidate',
            'X-Request-Id': ctx.requestId,
          },
        },
      );
    }
    return NextResponse.json({ ok: true, activeGuide: null }, { status: 200 });
  }

  if (body.action === 'guidance') {
    const view = buildPortalGuidanceForService(ctx.packModule, {
      serviceVariant: ctx.packModule.metadata.variantLabelEn,
    });
    return NextResponse.json(
      { ok: true, guidance: view },
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      },
    );
  }

  if (!ctx.capabilities.allowPracticePortalSimulator) {
    return jsonError(
      403,
      'PRACTICE_PORTAL_DISABLED',
      'Extension pairing and practice portal simulation are enabled only in simulation/practice mode.',
      ctx.requestId,
      { retryable: false },
    );
  }

  try {
    const currentTaskRevision =
      ctx.session.chatThread?.taskRevision ?? ctx.session.state.revision;

    if (body.action === 'create_pairing') {
      if (ctx.session.chatThread?.guidanceOnlyLock) {
        return jsonError(
          403,
          'GUIDANCE_ONLY_LOCKED',
          'Read-only guidance lock is active. Ask Navi to re-enable form help before connecting a tab.',
          ctx.requestId,
          { retryable: false },
        );
      }
      mgr.revokePairingsForSession(ctx.sessionHash);
      const grant = mgr.createPairingGrant({
        appOrigin: ctx.config.appOrigin,
        tabOrigin: body.tabOrigin,
        sessionHash: ctx.sessionHash,
        taskId: ctx.session.multiTask?.activeTaskId ?? 'primary',
        caseRevision: currentTaskRevision,
        selectedFields: body.selectedFields,
        attachmentGuideNames: body.attachmentGuideNames,
        permittedOriginOverride: ctx.config.practicePortalOrigin,
      });
      const thread = structuredClone(
        ctx.session.chatThread ?? createInitialConversationThread(),
      );
      thread.livePortalState = {
        connected: false,
        nonce: grant.nonce,
        pairedTabId: null,
        tabOrigin: grant.tabOrigin,
        originMatches: true,
        formVersion: null,
        formVersionMatches: false,
        screenId: null,
        observedStepIndex: null,
        pausedReason: null,
        publicErrorCode: null,
        dirtyFieldKeys: [],
        hasApprovedFieldPreview: false,
        nextInstructionEn:
          'Pairing code ready (authorizes 0 writes). Enter it in the Navi AI Practice Helper side panel on the practice portal tab.',
        nextInstructionHi:
          'पेयरिंग कोड तैयार है (0 राइट्स)। अभ्यास पोर्टल टैब पर Navi AI साइड पैनल में कोड दर्ज कर जोड़ें।',
        updatedAtMs: Date.now(),
      };
      await ctx.store.saveSessionCAS(ctx.sessionHash, ctx.session.state.revision, {
        ...ctx.session,
        chatThread: thread,
      });
      return NextResponse.json(
        { ok: true, grant, livePortalState: thread.livePortalState },
        { status: 200 },
      );
    }

    if (body.action === 'revoke_pairing') {
      if (body.nonce) {
        mgr.revokeNonce(body.nonce);
      } else {
        mgr.revokePairingsForSession(ctx.sessionHash);
      }
      runtime.cancelActiveGrantsForSession(ctx.sessionHash);
      if (ctx.session.chatThread) {
        const thread = structuredClone(ctx.session.chatThread);
        thread.livePortalState = null;
        await ctx.store.saveSessionCAS(ctx.sessionHash, ctx.session.state.revision, {
          ...ctx.session,
          chatThread: thread,
        });
      }
      return NextResponse.json({ ok: true, revoked: true }, { status: 200 });
    }

    if (body.action === 'agentic_preview_submission') {
      if (ctx.session.chatThread?.guidanceOnlyLock) {
        return jsonError(
          403,
          'GUIDANCE_ONLY_LOCKED',
          'Submission review is disabled while read-only guidance lock is active.',
          ctx.requestId,
          { retryable: false },
        );
      }
      const preview = runtime.previewSubmission({
        serviceId: 'river-library-membership',
        environment: ctx.capabilities.policy,
        taskRevision: currentTaskRevision,
        fields: body.fields,
        attachmentNames: body.attachmentNames,
        attachmentDigests: body.attachmentDigests,
        overridePracticeOrigin: ctx.config.practicePortalOrigin,
      });
      if (!preview.canSubmit) {
        return NextResponse.json({ ok: true, preview, grant: null }, { status: 200 });
      }
      const grant = runtime.issueOneUseGrant({
        sessionHash: ctx.sessionHash,
        serviceId: 'river-library-membership',
        environment: ctx.capabilities.policy,
        action: 'submit_application',
        taskRevision: currentTaskRevision,
        fields: body.fields,
        attachmentDigests: body.attachmentDigests,
        overridePracticeOrigin: ctx.config.practicePortalOrigin,
      });
      return NextResponse.json({ ok: true, preview, grant }, { status: 200 });
    }

    if (body.action === 'agentic_cancel_grant') {
      const result = runtime.cancelGrant(body.grantId, ctx.sessionHash);
      return NextResponse.json({ ok: true, result }, { status: 200 });
    }

    if (body.action === 'agentic_submit') {
      const operation = await runtime.submitAuthorizedApplication({
        operationId: body.operationId,
        grantId: body.grantId,
        sessionHash: ctx.sessionHash,
        serviceId: 'river-library-membership',
        environment: ctx.capabilities.policy,
        currentTaskRevision,
        fields: body.fields,
        attachmentNames: body.attachmentNames,
        attachmentDigests: body.attachmentDigests,
        explicitFinalConfirmationClick: body.explicitFinalConfirmationClick,
        simulatePostSendTimeout: body.simulatePostSendTimeout,
        overridePracticeOrigin: ctx.config.practicePortalOrigin,
      });
      if (operation.status === 'unknown') {
        operation.messageEn =
          "I couldn’t confirm receipt. Let’s check the status before trying again.";
      }
      return NextResponse.json({ ok: true, operation }, { status: 200 });
    }

    if (body.action === 'agentic_check_receipt') {
      const operation = await runtime.checkReceipt({
        operationId: body.operationId,
        sessionHash: ctx.sessionHash,
      });
      if (!operation) {
        return jsonError(
          404,
          'OPERATION_NOT_FOUND',
          'Unknown practice operation ID.',
          ctx.requestId,
          { retryable: false },
        );
      }
      return NextResponse.json({ ok: true, operation }, { status: 200 });
    }

    if (body.action === 'practice_preview') {
      const preview = mgr.buildThreeLinePracticePreview(body.nonce, currentTaskRevision);
      return NextResponse.json({ ok: true, preview }, { status: 200 });
    }

    if (body.action === 'practice_submit') {
      const receipt = mgr.submitPracticeApplication({
        nonce: body.nonce,
        operationId: body.operationId,
        currentCaseRevision: currentTaskRevision,
        explicitPracticeButtonClick: body.explicitPracticeButtonClick,
        simulatePostDispatchTimeout: body.simulatePostDispatchTimeout,
      });
      return NextResponse.json({ ok: true, receipt }, { status: 200 });
    }

    const status = mgr.checkPracticeSubmissionStatus(body.operationId);
    if (!status) {
      return jsonError(404, 'OPERATION_NOT_FOUND', 'Unknown practice operation ID.', ctx.requestId, {
        retryable: false,
      });
    }
    return NextResponse.json({ ok: true, receipt: status }, { status: 200 });
  } catch (err) {
    return jsonError(
      400,
      'PORTAL_CONTRACT_REJECTED',
      err instanceof Error ? err.message : 'Portal action rejected.',
      ctx.requestId,
      { retryable: false },
    );
  }
}
