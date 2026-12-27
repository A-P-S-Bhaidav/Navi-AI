import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Minimal liveness probe: no credentials, deployment metadata, private pack contents, user data, or paid calls!
export async function GET() {
  return NextResponse.json(
    { status: 'ok' },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
