import type { NextConfig } from 'next';

const isProdHttps =
  process.env.NODE_ENV === 'production' &&
  ((process.env.APP_ORIGIN?.startsWith('https://') ?? false) || Boolean(process.env.VERCEL));

const cspDirectives = [
  "default-src 'self'",
  process.env.NODE_ENV === 'development'
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  logging: {
    fetches: {
      fullUrl: false,
    },
  },
  async rewrites() {
    const backendOrigin = process.env.BACKEND_ORIGIN?.trim().replace(/\/+$/, '');
    if (backendOrigin) {
      return {
        beforeFiles: [
          { source: '/api/v1/:path*', destination: `${backendOrigin}/api/v1/:path*` },
          { source: '/healthz', destination: `${backendOrigin}/healthz` },
          { source: '/readyz', destination: `${backendOrigin}/readyz` },
          { source: '/api/healthz', destination: `${backendOrigin}/healthz` },
          { source: '/api/readyz', destination: `${backendOrigin}/readyz` },
        ],
      };
    }
    return [
      { source: '/api/healthz', destination: '/healthz' },
      { source: '/api/readyz', destination: '/readyz' },
    ];
  },
  async headers() {
    const securityHeaders = [
      { key: 'Content-Security-Policy', value: cspDirectives },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      {
        key: 'Permissions-Policy',
        value: 'microphone=(self), camera=(), geolocation=(), payment=()',
      },
    ];
    if (isProdHttps) {
      securityHeaders.push({
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload',
      });
    }
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        source: '/api/:path*',
        headers: [
          ...securityHeaders,
          { key: 'Cache-Control', value: 'private, no-store, no-cache, must-revalidate' },
          { key: 'Pragma', value: 'no-cache' },
        ],
      },
    ];
  },
};

export default nextConfig;
