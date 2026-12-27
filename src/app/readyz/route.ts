import { NextResponse } from 'next/server';
import { loadActiveServicePack } from '@/services/packLoader';
import { getServerConfig } from '@/server/config';
import { getActiveSessionStore } from '@/server/store';

export const dynamic = 'force-dynamic';

// Minimal readiness probe: checks local pack integrity and session store ping without leaking metadata or calling paid providers!
export async function GET() {
  try {
    const cfg = getServerConfig();
    loadActiveServicePack({ packMode: cfg.packMode, appOrigin: cfg.appOrigin });
    const store = getActiveSessionStore(cfg);
    const storeReady = await store.ping();
    if (!storeReady) {
      return NextResponse.json(
        { status: 'unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      { status: 'ready' },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { status: 'unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
