import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  DocumentValidationError,
  SessionDocumentManager,
  type DocumentProcessingResult,
} from '@/documents/documentReader';
import { guardAuthenticatedRoute } from '@/server/apiHelpers';
import { jsonError, logOperationalEvent } from '@/server/security';

export const dynamic = 'force-dynamic';

// Ephemeral in-memory map keyed strictly by sessionHash; purged on session delete/expiry
declare global {
  // eslint-disable-next-line no-var
  var __NAVI_AI_DOC_MANAGERS__: Map<string, SessionDocumentManager> | undefined;
}

function getSessionDocumentManager(sessionHash: string): SessionDocumentManager {
  if (!globalThis.__NAVI_AI_DOC_MANAGERS__) {
    globalThis.__NAVI_AI_DOC_MANAGERS__ = new Map<string, SessionDocumentManager>();
  }
  let mgr = globalThis.__NAVI_AI_DOC_MANAGERS__.get(sessionHash);
  if (!mgr) {
    mgr = new SessionDocumentManager(sessionHash);
    globalThis.__NAVI_AI_DOC_MANAGERS__.set(sessionHash, mgr);
  }
  return mgr;
}

export function purgeSessionDocumentManager(sessionHash: string): void {
  globalThis.__NAVI_AI_DOC_MANAGERS__?.delete(sessionHash);
}

const DocumentActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('manual_correct'),
      documentId: z.string().min(1),
      candidateId: z.string().min(1),
      overrides: z.record(z.string(), z.string()),
    })
    .strict(),
  z
    .object({
      action: z.literal('remove'),
      documentId: z.string().min(1),
    })
    .strict(),
]);

function stripInternalComparisonValues(doc: DocumentProcessingResult) {
  return {
    ...doc,
    candidates: doc.candidates.map(({ holderNameComparisonValue: _omitted, ...rest }) => rest),
  };
}

export async function POST(req: NextRequest) {
  const startMs = performance.now();
  const guarded = await guardAuthenticatedRoute(req, {
    mutating: true,
    rateLimitOp: 'turn',
  });
  if (!guarded.ok) return guarded.response;

  const { ctx } = guarded;
  if (!ctx.capabilities.allowLocalDocumentReview) {
    return jsonError(
      403,
      'DOCUMENT_REVIEW_DISABLED_BY_POLICY',
      'Document uploads and OCR are disabled in competition mode.',
      ctx.requestId,
      { retryable: false },
    );
  }

  const mgr = getSessionDocumentManager(ctx.sessionHash);
  const contentType = req.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return jsonError(400, 'MALFORMED_JSON', 'Invalid JSON body.', ctx.requestId, {
        retryable: false,
      });
    }
    const parsed = DocumentActionSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError(400, 'INVALID_DOCUMENT_ACTION', 'Invalid document action.', ctx.requestId, {
        retryable: false,
      });
    }

    if (parsed.data.action === 'remove') {
      const res = mgr.removeDocument(parsed.data.documentId);
      return NextResponse.json(
        {
          ok: true,
          ...res,
          activeDocuments: mgr.listActiveDocuments().map(stripInternalComparisonValues),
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

    const updated = mgr.applyUserManualCorrection(parsed.data);
    if (!updated) {
      return jsonError(404, 'CANDIDATE_NOT_FOUND', 'Document candidate not found.', ctx.requestId, {
        retryable: false,
      });
    }
    return NextResponse.json(
      {
        ok: true,
        activeDocuments: mgr.listActiveDocuments().map(stripInternalComparisonValues),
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

  if (!contentType.includes('multipart/form-data')) {
    return jsonError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Send multipart/form-data with a PDF, PNG, or JPEG file.',
      ctx.requestId,
      { retryable: false },
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonError(400, 'MALFORMED_FORMDATA', 'Invalid multipart payload.', ctx.requestId, {
      retryable: false,
    });
  }

  const fileField = formData.get('file');
  if (!(fileField instanceof Blob)) {
    return jsonError(400, 'MISSING_DOCUMENT_FILE', 'Select a PDF, PNG, or JPEG file.', ctx.requestId, {
      retryable: false,
    });
  }

  const langField = formData.get('lang') === 'hin' ? 'hin' : 'eng';
  const fileName =
    'name' in fileField && typeof fileField.name === 'string'
      ? fileField.name
      : 'document.pdf';
  const documentId = `doc_${randomUUID().slice(0, 10)}`;

  try {
    let rawBuffer: Buffer | null = Buffer.from(await fileField.arrayBuffer());
    const result = await mgr.processDocument({
      documentId,
      fileName,
      buffer: rawBuffer,
      lang: langField,
    });
    // Immediately release raw original file buffer after extraction (Section 6 & 8.1 step 9)!
    rawBuffer = null;

    logOperationalEvent({
      requestId: ctx.requestId,
      route: '/api/v1/documents',
      method: 'POST',
      statusCode: 200,
      latencyMs: performance.now() - startMs,
    });

    return NextResponse.json(
      {
        ok: true,
        result: result ? stripInternalComparisonValues(result) : null,
        activeDocuments: mgr.listActiveDocuments().map(stripInternalComparisonValues),
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Request-Id': ctx.requestId,
        },
      },
    );
  } catch (err) {
    if (err instanceof DocumentValidationError) {
      const status = err.code === 'FILE_TOO_LARGE' ? 413 : 400;
      return jsonError(status, err.code, err.message, ctx.requestId, {
        retryable: false,
      });
    }
    return jsonError(
      500,
      'DOCUMENT_PROCESSING_FAILED',
      'Could not read that file locally. You can continue by typing the document details manually.',
      ctx.requestId,
      { retryable: false },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const guarded = await guardAuthenticatedRoute(req, { mutating: true });
  if (!guarded.ok) return guarded.response;
  purgeSessionDocumentManager(guarded.ctx.sessionHash);
  return NextResponse.json(
    { cleared: true },
    {
      status: 200,
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Request-Id': guarded.ctx.requestId,
      },
    },
  );
}
