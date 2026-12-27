import { NextResponse, type NextRequest } from 'next/server';
import { resolveCitation } from '@/services/sourceResolver';
import { projectCaseState } from '@/domain/engine';
import { guardAuthenticatedRoute } from '@/server/apiHelpers';
import { jsonError, logOperationalEvent } from '@/server/security';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ passageId: string }> },
) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: false,
    rateLimitOp: 'action_or_source',
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  const { passageId } = await context.params;

  // Strictly disallow arbitrary URLs, traversal, or unreviewed identifiers
  if (!/^[A-Z][A-Z0-9_-]*$/.test(passageId)) {
    return jsonError(400, 'INVALID_PASSAGE_ID', 'Invalid source passage identifier.', ctx.requestId, {
      retryable: false,
    });
  }

  const localeParam = req.nextUrl.searchParams.get('locale');
  const locale =
    localeParam === 'hi' || localeParam === 'en' ? localeParam : ctx.session.state.locale;

  const citation = resolveCitation(ctx.packModule, passageId, locale);
  if (!citation) {
    return jsonError(
      404,
      'PASSAGE_NOT_FOUND',
      'Requested passage does not exist in the active service pack.',
      ctx.requestId,
      { retryable: false },
    );
  }

  // Also attach active conflict pair when passage is part of an active C05 boundary conflict
  const projection = projectCaseState(
    ctx.packModule,
    ctx.session.state,
    ctx.config.providerMode === 'fixture',
  );

  let conflictPartner = null;
  if (
    projection.activeConflict &&
    (projection.activeConflict.leftPassageId === passageId ||
      projection.activeConflict.rightPassageId === passageId)
  ) {
    const partnerId =
      projection.activeConflict.leftPassageId === passageId
        ? projection.activeConflict.rightPassageId
        : projection.activeConflict.leftPassageId;
    conflictPartner = resolveCitation(ctx.packModule, partnerId, locale);
  }

  logOperationalEvent({
    requestId: ctx.requestId,
    route: `/api/v1/sources/${passageId}`,
    method: 'GET',
    statusCode: 200,
    latencyMs: performance.now() - startMs,
  });

  return NextResponse.json(
    {
      citation,
      conflict: conflictPartner ? projection.activeConflict : null,
      conflictPartner,
      revision: projection.revision,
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
