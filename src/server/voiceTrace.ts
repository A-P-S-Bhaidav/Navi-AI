import { randomBytes } from 'node:crypto';

/**
 * Privacy-Safe Voice Pipeline Diagnostic Trace (NAVI-REPAIR.md Section 4 line 103).
 *
 * Tracks capture -> normalization -> route_validation -> budget -> stt -> routing ->
 * answer_registration -> tts -> decode -> playback with a random per-request reference,
 * phase, duration, byte count, normalized MIME, model family, sanitized error class,
 * HTTP status, whether a provider call was dispatched, and playback result.
 *
 * NEVER logs payloads, audio bytes, transcripts, document text, tokens, keys, cookies,
 * identifiers, or raw provider errors.
 */

export type VoiceTracePhase =
  | 'capture'
  | 'normalization'
  | 'route_validation'
  | 'budget'
  | 'stt'
  | 'routing'
  | 'answer_registration'
  | 'tts'
  | 'decode'
  | 'playback';

export interface VoiceDiagnosticTraceEntry {
  traceRef: string;
  timestampIso: string;
  phase: VoiceTracePhase;
  durationMs: number;
  byteCount: number;
  audioDurationSeconds?: number;
  normalizedMime: string | null;
  modelFamily: string | null;
  errorClass: string | null;
  httpStatus: number;
  providerDispatched: boolean;
  cacheHit?: boolean;
  playbackOutcome?: 'started' | 'ended' | 'autoplay_blocked' | 'aborted' | 'failed' | 'n/a';
}

const MAX_TRACE_RING_SIZE = 200;

declare global {
  // eslint-disable-next-line no-var
  var __NAVI_VOICE_TRACE_RING__: VoiceDiagnosticTraceEntry[] | undefined;
}

export function createVoiceTraceRef(): string {
  return `vtr_${randomBytes(6).toString('hex')}`;
}

export function recordVoiceTrace(
  entry: Omit<VoiceDiagnosticTraceEntry, 'timestampIso'> & { timestampIso?: string },
): void {
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEV_VOICE_TRACE !== 'true') {
    return;
  }
  if (!globalThis.__NAVI_VOICE_TRACE_RING__) {
    globalThis.__NAVI_VOICE_TRACE_RING__ = [];
  }
  const ring = globalThis.__NAVI_VOICE_TRACE_RING__;
  ring.push({
    ...entry,
    timestampIso: entry.timestampIso ?? new Date().toISOString(),
  });
  if (ring.length > MAX_TRACE_RING_SIZE) {
    ring.splice(0, ring.length - MAX_TRACE_RING_SIZE);
  }
}

export function getRecentVoiceTraces(): readonly VoiceDiagnosticTraceEntry[] {
  return globalThis.__NAVI_VOICE_TRACE_RING__ ?? [];
}

export function clearVoiceTracesForTests(): void {
  globalThis.__NAVI_VOICE_TRACE_RING__ = [];
}
