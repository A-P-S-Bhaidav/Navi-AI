import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  buildPortalGuidanceForService,
  getActivePortalAssistanceManager,
} from '@/portal/portalAdapter';
import { getActiveAgenticPortalRuntime } from '@/portal/agenticTools';
import { guardAuthenticatedRoute } from '@/server/apiHelpers';
import { jsonError } from '@/server/security';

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
]);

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
    if (body.action === 'create_pairing') {
      const grant = mgr.createPairingGrant({
        appOrigin: ctx.config.appOrigin,
        tabOrigin: body.tabOrigin,
        sessionHash: ctx.sessionHash,
        taskId: ctx.session.multiTask?.activeTaskId ?? 'primary',
        caseRevision: ctx.session.state.revision,
        selectedFields: body.selectedFields,
        attachmentGuideNames: body.attachmentGuideNames,
      });
      return NextResponse.json({ ok: true, grant }, { status: 200 });
    }

    if (body.action === 'revoke_pairing') {
      if (body.nonce) {
        mgr.revokeNonce(body.nonce);
      } else {
        mgr.revokePairingsForSession(ctx.sessionHash);
      }
      return NextResponse.json({ ok: true, revoked: true }, { status: 200 });
    }

    if (body.action === 'practice_preview') {
      const preview = mgr.buildThreeLinePracticePreview(body.nonce, ctx.session.state.revision);
      return NextResponse.json({ ok: true, preview }, { status: 200 });
    }

    if (body.action === 'practice_submit') {
      const receipt = mgr.submitPracticeApplication({
        nonce: body.nonce,
        operationId: body.operationId,
        currentCaseRevision: ctx.session.state.revision,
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
