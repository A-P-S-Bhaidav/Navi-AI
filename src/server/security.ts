import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import type { ServerConfig } from './config';

export const SESSION_COOKIE_PROD = '__Host-navi_session';
export const SESSION_COOKIE_DEV = 'navi_session';

export function getSessionCookieName(config: ServerConfig): string {
  const isHttpsProd =
    process.env.NODE_ENV === 'production' && config.appOrigin.startsWith('https://');
  return isHttpsProd ? SESSION_COOKIE_PROD : SESSION_COOKIE_DEV;
}

export function generateOpaqueSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(`sess:${token}`, 'utf8').digest('hex');
}

export function deriveCsrfToken(sessionHash: string, secret: string): string {
  return createHmac('sha256', secret).update(`csrf:${sessionHash}`, 'utf8').digest('base64url');
}

export function verifyCsrfToken(
  providedToken: string | null,
  sessionHash: string,
  secret: string,
): boolean {
  if (!providedToken) return false;
  const expected = deriveCsrfToken(sessionHash, secret);
  const a = Buffer.from(providedToken, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function derivePseudonymousNetworkKey(req: NextRequest, config: ServerConfig): string {
  let rawClientIp = '127.0.0.1';
  if (config.trustedProxyHops > 0) {
    const xff = req.headers.get('x-forwarded-for');
    if (xff) {
      const parts = xff
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const idx = Math.max(0, parts.length - config.trustedProxyHops);
      rawClientIp = parts[idx] ?? '127.0.0.1';
    }
  }
  // Rotate pseudonymous bucket salt hourly; never store or log raw IP!
  const hourBucket = Math.floor(Date.now() / 3_600_000);
  return createHmac('sha256', config.sessionSecret)
    .update(`net:${hourBucket}:${rawClientIp}`, 'utf8')
    .digest('hex')
    .slice(0, 24);
}

export function computePayloadFingerprint(payload: string | Buffer): string {
  return createHash('sha256').update(payload).digest('hex');
}

export function verifySameOriginRequest(req: NextRequest, config: ServerConfig): boolean {
  const origin = req.headers.get('origin');
  const allowedOrigins = new Set<string>([config.appOrigin]);

  // On Vercel in demo mode, automatically permit the deployment's own VERCEL_URL / production alias
  if (config.packMode === 'demo') {
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
      allowedOrigins.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
    }
    if (process.env.VERCEL_URL) {
      allowedOrigins.add(`https://${process.env.VERCEL_URL.trim()}`);
    }
  }

  // Allow localhost <-> 127.0.0.1 equivalence ONLY in non-production local dev on matching port
  if (process.env.NODE_ENV !== 'production') {
    try {
      const parsed = new URL(config.appOrigin);
      if (parsed.hostname === '127.0.0.1') {
        allowedOrigins.add(`${parsed.protocol}//localhost:${parsed.port || '3000'}`);
      } else if (parsed.hostname === 'localhost') {
        allowedOrigins.add(`${parsed.protocol}//127.0.0.1:${parsed.port || '3000'}`);
      }
      // Also match actual host header in local dev / dynamic Playwright port
      const host = req.headers.get('host');
      if (host && /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
        allowedOrigins.add(`http://${host}`);
      }
    } catch {
      // keep strict allowlist
    }
  }

  if (!origin) {
    // Same-origin fetch in modern browsers always sends Origin on POST/DELETE.
    // Check Sec-Fetch-Site if Origin is omitted in programmatic same-origin tests.
    const secSite = req.headers.get('sec-fetch-site');
    if (secSite && secSite !== 'same-origin') {
      return false;
    }
    const forwardedHost =
      config.trustedProxyHops > 0
        ? req.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
        : undefined;
    const host = forwardedHost || req.headers.get('host');
    if (!host) return false;
    return [...allowedOrigins].some((o) => {
      try {
        return new URL(o).host === host;
      } catch {
        return false;
      }
    });
  }

  return allowedOrigins.has(origin);
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    retryable: boolean;
    requestId: string;
    retryAfterSeconds?: number;
  };
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  requestId: string,
  opts?: { retryable?: boolean; retryAfterSeconds?: number; clearCookieName?: string },
): NextResponse<ApiErrorBody> {
  const headers = new Headers({
    'Cache-Control': 'private, no-store, no-cache, must-revalidate',
    'X-Request-Id': requestId,
  });
  if (opts?.retryAfterSeconds !== undefined) {
    headers.set('Retry-After', String(Math.ceil(opts.retryAfterSeconds)));
  }

  const res = NextResponse.json<ApiErrorBody>(
    {
      error: {
        code,
        message,
        retryable: opts?.retryable ?? (status === 429 || status >= 500),
        requestId,
        ...(opts?.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: Math.ceil(opts.retryAfterSeconds) }
          : {}),
      },
    },
    { status, headers },
  );

  if (opts?.clearCookieName) {
    res.cookies.set({
      name: opts.clearCookieName,
      value: '',
      httpOnly: true,
      sameSite: 'strict',
      secure: opts.clearCookieName.startsWith('__Host-'),
      path: '/',
      maxAge: 0,
    });
  }

  return res;
}

export function attachSessionCookie(
  res: NextResponse,
  token: string,
  config: ServerConfig,
): void {
  const cookieName = getSessionCookieName(config);
  const isSecure = cookieName.startsWith('__Host-');
  res.cookies.set({
    name: cookieName,
    value: token,
    httpOnly: true,
    sameSite: 'strict',
    secure: isSecure,
    path: '/',
    maxAge: config.sessionAbsoluteTtlSeconds,
  });
}

export function expireSessionCookie(res: NextResponse, config: ServerConfig): void {
  const cookieName = getSessionCookieName(config);
  const isSecure = cookieName.startsWith('__Host-');
  res.cookies.set({
    name: cookieName,
    value: '',
    httpOnly: true,
    sameSite: 'strict',
    secure: isSecure,
    path: '/',
    maxAge: 0,
  });
}

export function readSessionTokenFromRequest(
  req: NextRequest,
  config: ServerConfig,
): string | null {
  const primary = req.cookies.get(getSessionCookieName(config))?.value;
  if (primary) return primary;
  return req.cookies.get(SESSION_COOKIE_DEV)?.value ?? null;
}

export interface OperationalLogEvent {
  requestId: string;
  route: string;
  method: string;
  statusCode: number;
  latencyMs: number;
  errorCategory?: string;
  providerTimingMs?: number;
  cacheHit?: boolean;
  estimatedSpendInr?: number;
}

/**
 * Privacy-safe operational telemetry logger (Section 6.3).
 * Emits ONLY allowlisted operational fields — never logs transcripts, cookies, audio, IPs, or user facts.
 */
export function logOperationalEvent(evt: OperationalLogEvent): void {
  if (process.env.VITEST) return;
  const safePayload = {
    ts: new Date().toISOString(),
    requestId: evt.requestId,
    route: evt.route,
    method: evt.method,
    status: evt.statusCode,
    latencyMs: Math.round(evt.latencyMs),
    ...(evt.errorCategory ? { errorCategory: evt.errorCategory } : {}),
    ...(evt.providerTimingMs !== undefined
      ? { providerTimingMs: Math.round(evt.providerTimingMs) }
      : {}),
    ...(evt.cacheHit !== undefined ? { cacheHit: evt.cacheHit } : {}),
    ...(evt.estimatedSpendInr !== undefined
      ? { estimatedSpendInr: Number(evt.estimatedSpendInr.toFixed(4)) }
      : {}),
  };
  console.info('[navi-ai:ops]', JSON.stringify(safePayload));
}
