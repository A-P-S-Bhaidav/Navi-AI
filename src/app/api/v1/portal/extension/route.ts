import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getActivePortalAssistanceManager } from '@/portal/portalAdapter';
import { getActiveAgenticPortalRuntime } from '@/portal/agenticTools';
import { getServerConfig } from '@/server/config';
import { resolveDeploymentCapabilities } from '@/server/policy';
import { getActiveSessionStore } from '@/server/store';
import { createInitialConversationThread } from '@/server/turnOrchestrator';

export const dynamic = 'force-dynamic';

const CuesSchema = z
  .object({
    screenId: z.enum(['signin', 'step_1', 'step_2', 'practice_receipt', 'unrecognized']),
    formVersion: z.string().max(16).nullable(),
    publicErrorCode: z.enum(['branch_required']).nullable(),
    pausedReason: z
      .enum([
        'signin',
        'otp_or_token',
        'declaration',
        'payment',
        'captcha',
        'origin_or_version_mismatch',
      ])
      .nullable(),
    dirtyFieldKeys: z.array(z.enum(['applicationType', 'branchPreference'])).max(4),
  })
  .strict();

const ExtensionSyncSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('connect_tab'),
      nonce: z.string().min(12).max(128),
      tabId: z.number().int().positive(),
      tabOrigin: z.string().url(),
      cues: CuesSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('report_cues'),
      nonce: z.string().min(12).max(128),
      tabId: z.number().int().positive(),
      tabOrigin: z.string().url(),
      cues: CuesSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('propose_preview'),
      nonce: z.string().min(12).max(128),
      fields: z.record(z.string(), z.string()),
    })
    .strict(),
  z
    .object({
      action: z.literal('authorize_fill'),
      nonce: z.string().min(12).max(128),
      tabId: z.number().int().positive(),
      tabOrigin: z.string().url(),
    })
    .strict(),
  z
    .object({
      action: z.literal('revoke_tab'),
      nonce: z.string().min(12).max(128),
    })
    .strict(),
]);

function buildExtensionCorsHeaders(req: NextRequest, appOrigin: string): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const headers: Record<string, string> = {
    'Cache-Control': 'private, no-store, no-cache, must-revalidate',
    Vary: 'Origin',
  };
  if (/^chrome-extension:\/\/[a-p]{32}$/.test(origin) || origin === appOrigin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return headers;
}

export async function OPTIONS(req: NextRequest) {
  const config = getServerConfig();
  return new NextResponse(null, {
    status: 204,
    headers: buildExtensionCorsHeaders(req, config.appOrigin),
  });
}

export async function POST(req: NextRequest) {
  const config = getServerConfig();
  const caps = resolveDeploymentCapabilities(config);
  const corsHeaders = buildExtensionCorsHeaders(req, config.appOrigin);

  if (caps.policy !== 'simulation' || !caps.allowExtensionPairing || !caps.allowPracticePortalSimulator) {
    return NextResponse.json(
      {
        ok: false,
        code: 'EXTENSION_PAIRING_DISABLED',
        message: 'Scoped tab pairing is permitted only in local practice simulation mode.',
      },
      { status: 403, headers: corsHeaders },
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, code: 'MALFORMED_JSON', message: 'Invalid JSON payload.' },
      { status: 400, headers: corsHeaders },
    );
  }

  const parsed = ExtensionSyncSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        code: 'INVALID_EXTENSION_PAYLOAD',
        message: 'Payload rejected: only structured allowlisted page cues are permitted.',
      },
      { status: 400, headers: corsHeaders },
    );
  }

  const body = parsed.data;
  const mgr = getActivePortalAssistanceManager();
  const runtime = getActiveAgenticPortalRuntime();
  const store = getActiveSessionStore(config);

  const grant = mgr.getPairingGrant(body.nonce);
  if (!grant || grant.revoked) {
    return NextResponse.json(
      {
        ok: false,
        revoked: true,
        code: 'PAIRING_REVOKED_OR_EXPIRED',
        message: 'Pairing code is no longer active.',
      },
      { status: 401, headers: corsHeaders },
    );
  }

  // touchIdle = false so background extension step observation NEVER extends the 10-minute session inactivity timeout!
  const session = await store.getSession(grant.sessionHash, false);
  if (!session) {
    mgr.revokePairingsForSession(grant.sessionHash);
    runtime.purgeSessionOperations(grant.sessionHash);
    return NextResponse.json(
      {
        ok: false,
        revoked: true,
        code: 'SESSION_EXPIRED',
        message: 'Private Navi session expired or was cleared. Helper disconnected.',
      },
      { status: 401, headers: corsHeaders },
    );
  }

  const currentTaskRevision = session.chatThread?.taskRevision ?? session.state.revision;

  if (body.action === 'revoke_tab') {
    mgr.revokeNonce(body.nonce);
    runtime.cancelActiveGrantsForSession(grant.sessionHash);
    const thread = structuredClone(session.chatThread ?? createInitialConversationThread());
    thread.livePortalState = null;
    await store.saveSessionCAS(
      grant.sessionHash,
      session.state.revision,
      { ...session, chatThread: thread },
      { extendIdle: false },
    );
    return NextResponse.json({ ok: true, revoked: true }, { status: 200, headers: corsHeaders });
  }

  if (body.action === 'propose_preview') {
    try {
      const { approvedPreviewFields } = mgr.proposeExtensionFieldPreview({
        nonce: body.nonce,
        currentCaseRevision: currentTaskRevision,
        fields: body.fields,
      });
      const thread = structuredClone(session.chatThread ?? createInitialConversationThread());
      if (thread.livePortalState) {
        thread.livePortalState = {
          ...thread.livePortalState,
          hasApprovedFieldPreview: Object.keys(approvedPreviewFields).length > 0,
          dirtyFieldKeys: [],
          nextInstructionEn:
            'Step 1 of 2: Field preview approved. Click "Fill reviewed fields" in the helper to enter these values, or edit directly on the form.',
          nextInstructionHi:
            'चरण 1 / 2: फ़ील्ड प्रीव्यू स्वीकृत है। समीक्षित फ़ील्ड भरने के लिए सहायक में पुष्टि करें।',
          updatedAtMs: Date.now(),
        };
      }
      await store.saveSessionCAS(
        grant.sessionHash,
        session.state.revision,
        { ...session, chatThread: thread },
        { extendIdle: true },
      );
      return NextResponse.json(
        { ok: true, approvedPreviewFields, livePortalState: thread.livePortalState },
        { status: 200, headers: corsHeaders },
      );
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          code: err instanceof Error ? err.message : 'PREVIEW_REJECTED',
          message: err instanceof Error ? err.message : 'Field preview rejected.',
        },
        { status: 409, headers: corsHeaders },
      );
    }
  }

  if (body.action === 'authorize_fill') {
    try {
      const { approvedFields } = mgr.authorizeExtensionFieldFill({
        nonce: body.nonce,
        tabId: body.tabId,
        tabOrigin: body.tabOrigin,
        currentCaseRevision: currentTaskRevision,
      });
      const thread = structuredClone(session.chatThread ?? createInitialConversationThread());
      if (thread.livePortalState) {
        thread.livePortalState = {
          ...thread.livePortalState,
          hasApprovedFieldPreview: false,
          nextInstructionEn:
            'Step 1 of 2: Reviewed fields filled. Verify the selections on the portal (your edits always win) and click "Continue to Step 2" on the page.',
          nextInstructionHi:
            'चरण 1 / 2: समीक्षित फ़ील्ड भर दिए गए हैं। पोर्टल पर जाँच लें और "Continue to Step 2" दबाएँ।',
          updatedAtMs: Date.now(),
        };
      }
      await store.saveSessionCAS(
        grant.sessionHash,
        session.state.revision,
        { ...session, chatThread: thread },
        { extendIdle: true },
      );
      return NextResponse.json(
        { ok: true, approvedFields, livePortalState: thread.livePortalState },
        { status: 200, headers: corsHeaders },
      );
    } catch (err) {
      const code = err instanceof Error ? err.message : 'FILL_REJECTED';
      return NextResponse.json(
        {
          ok: false,
          code,
          message:
            code === 'UPDATED_PREVIEW_REQUIRED_AFTER_USER_EDIT'
              ? 'You edited a field on the form after previewing. Please click "Preview fields" again before filling.'
              : code,
        },
        { status: 409, headers: corsHeaders },
      );
    }
  }

  // connect_tab or report_cues
  const observed = mgr.bindAndObserveExtensionCues({
    nonce: body.nonce,
    tabId: body.tabId,
    tabOrigin: body.tabOrigin,
    currentCaseRevision: currentTaskRevision,
    guidanceOnlyLock: Boolean(session.chatThread?.guidanceOnlyLock),
    cues: body.cues,
  });

  if (observed.liveState) {
    const thread = structuredClone(session.chatThread ?? createInitialConversationThread());
    thread.livePortalState = observed.liveState;
    if (!thread.activeGoal) {
      thread.activeGoal = {
        type: 'pack',
        id: 'river-library-membership',
        labelEn: 'River Library Membership (Practice)',
        labelHi: 'रिवर लाइब्रेरी सदस्यता (अभ्यास)',
      };
    }
    await store.saveSessionCAS(
      grant.sessionHash,
      session.state.revision,
      { ...session, chatThread: thread },
      { extendIdle: body.action === 'connect_tab' },
    );
  }

  if (!observed.ok) {
    return NextResponse.json(
      {
        ok: false,
        revoked:
          observed.code === 'PAIRING_REVOKED_OR_EXPIRED' ||
          observed.code === 'UNTRUSTED_ORIGIN' ||
          observed.code === 'DRAFT_REVISION_CHANGED' ||
          observed.code === 'GUIDANCE_ONLY_LOCKED',
        code: observed.code,
        message: observed.messageEn,
        livePortalState: observed.liveState,
      },
      { status: observed.status, headers: corsHeaders },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      livePortalState: observed.liveState,
    },
    { status: 200, headers: corsHeaders },
  );
}
