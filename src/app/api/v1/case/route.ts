import { NextResponse, type NextRequest } from 'next/server';
import { resolveCitations } from '@/services/sourceResolver';
import { projectCaseState } from '@/domain/engine';
import { guardAuthenticatedRoute } from '@/server/apiHelpers';
import { logOperationalEvent } from '@/server/security';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: false,
    rateLimitOp: 'action_or_source',
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  const projection = projectCaseState(
    ctx.packModule,
    ctx.session.state,
    ctx.config.providerMode === 'fixture',
  );

  const allSourceIds = new Set<string>(projection.activeSourceIds);
  for (const row of projection.checklist) {
    for (const sid of row.sourceIds) allSourceIds.add(sid);
  }
  const citations = resolveCitations(ctx.packModule, [...allSourceIds], projection.locale);

  logOperationalEvent({
    requestId: ctx.requestId,
    route: '/api/v1/case',
    method: 'GET',
    statusCode: 200,
    latencyMs: performance.now() - startMs,
  });

  return NextResponse.json(
    {
      revision: projection.revision,
      csrfToken: ctx.csrfToken,
      projection,
      citations,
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
