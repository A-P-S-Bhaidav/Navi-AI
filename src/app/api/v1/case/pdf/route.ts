import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { renderCasePdfBuffer } from '@/print/pdfGenerator';
import { computeEffectiveProjection, guardAuthenticatedRoute } from '@/server/apiHelpers';
import { jsonError, logOperationalEvent } from '@/server/security';

export const dynamic = 'force-dynamic';

const PdfExportSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    outputType: z.enum(['incomplete', 'checklist', 'mock_summary', 'mock_referral']),
    locale: z.enum(['hi', 'en']).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: true,
    rateLimitOp: 'pdf_export',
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

  const parsed = PdfExportSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      400,
      'INVALID_PDF_REQUEST',
      'Requested revision and outputType are required.',
      ctx.requestId,
      { retryable: false },
    );
  }

  // C06 check #1: verify revision and no unresolved pending change BEFORE rendering
  if (ctx.session.state.revision !== parsed.data.revision) {
    return jsonError(
      409,
      'STALE_REVISION',
      'Your case changed after that export was requested. Refreshing to generate from current facts.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const activeUniversalPending =
    ctx.session.multiTask?.tasks[ctx.session.multiTask.activeTaskId]?.pending ?? null;

  if (ctx.session.state.pending !== null || activeUniversalPending !== null) {
    return jsonError(
      409,
      'PENDING_CONFIRMATION_BLOCKS_EXPORT',
      'Please confirm or cancel your pending correction before saving the PDF.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const recordForLocale = parsed.data.locale
    ? {
        ...ctx.session,
        state: { ...ctx.session.state, locale: parsed.data.locale },
        multiTask: ctx.session.multiTask
          ? { ...ctx.session.multiTask, locale: parsed.data.locale }
          : undefined,
      }
    : ctx.session;
  const projection = computeEffectiveProjection(
    recordForLocale,
    ctx.packModule,
    ctx.config,
  );

  if (projection.exportBlocked) {
    return jsonError(
      409,
      'EXPORT_BLOCKED',
      projection.exportBlockedReasonEn ?? 'Complete at least one fact before exporting.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const slotAcquired = await ctx.store.acquireExportSlot(ctx.sessionHash, 'pdf');
  if (!slotAcquired) {
    return jsonError(
      429,
      'CONCURRENT_PDF_IN_PROGRESS',
      'A PDF is already being prepared for your session. Please wait a moment.',
      ctx.requestId,
      { retryable: true, retryAfterSeconds: 3 },
    );
  }

  try {
    const rendered = await renderCasePdfBuffer(
      ctx.packModule,
      projection,
      ctx.config.timeouts.pdfMs,
    );

    // C06 check #2: re-check canonical session immediately before serving PDF stream!
    const freshSession = await ctx.store.getSession(ctx.sessionHash, false);
    if (!freshSession) {
      return jsonError(
        401,
        'SESSION_CLEARED_DURING_EXPORT',
        'Session was cleared before PDF download completed.',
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
        'STALE_REVISION_DURING_EXPORT',
        'Your case changed while generating the PDF. Please download the updated revision.',
        ctx.requestId,
        { retryable: false },
      );
    }

    logOperationalEvent({
      requestId: ctx.requestId,
      route: '/api/v1/case/pdf',
      method: 'POST',
      statusCode: 200,
      latencyMs: performance.now() - startMs,
    });

    return new NextResponse(new Uint8Array(rendered.pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(rendered.pdfBuffer.byteLength),
        'Content-Disposition': 'attachment; filename="navi-ai-preparation-draft.pdf"',
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': ctx.requestId,
        'X-Case-Revision': String(projection.revision),
        'X-Pdf-Renderer': rendered.renderer,
      },
    });
  } finally {
    await ctx.store.releaseExportSlot(ctx.sessionHash, 'pdf');
  }
}
